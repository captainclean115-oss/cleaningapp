// Edge Function: geocode-clients
//
// Finds map coordinates for clients that don't have any yet, on the
// server, so nobody has to keep the app open while hundreds of addresses
// are looked up one per second.
//
// Callers:
//   - pg_cron (every 10 min, via public.trigger_geocode_clients()): every
//     business. It sends an x-cron-secret header; the secret lives only in
//     Vault and is checked by asking the database
//     (public._verify_geocode_cron_secret), so it never needs copying
//     into function settings. A service-role bearer token also works.
//   - A manager tapping "Re-geocode all missing" (their own JWT): their
//     own business only.
//
// Each run works for up to ~110 s, then returns. The next cron tick picks
// up where it stopped, so any number of clients eventually get done.
//
// Lookup order per client: US Census geocoder (free, no key, US street
// addresses), then Nominatim, then Photon. A result is only accepted if it
// is within 120 miles of one of the business's offices -- a same-named
// town in another state (Jefferson, MA -> Jefferson County, NY) is
// rejected.
//
// Deploy with verify_jwt false (the cron call carries no user JWT; this
// function checks every caller itself, below):
//   supabase functions deploy geocode-clients --project-ref wymoezilyjmyibmuqqmr

import { serve } from "https://deno.land/std@0.208.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.3";

// Supabase Edge Runtime: keeps background work alive after the response.
declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void } | undefined;

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") || "";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, apikey, x-client-info, x-cron-secret",
};

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

const MANAGER_ROLES = new Set(["owner", "admin", "manager", "dispatcher"]);
const RUN_BUDGET_MS = 110_000;      // stay well under the platform limit
const BATCH_SIZE = 60;              // clients fetched per query
const NEAR_OFFICE_MILES = 120;
const MIN_GAP_MS = 1100;            // Nominatim / Photon: ~1 request/sec
const USER_AGENT = "Penta-cleaning-app/1.0 (server geocoder)";

// ---------- auth helpers (same approach as poll-geotab-clocks) ----------

function timingSafeEqual(a: string, b: string): boolean {
  if (!a || !b) return false;
  const enc = new TextEncoder();
  const ab = enc.encode(a), bb = enc.encode(b);
  const len = Math.max(ab.length, bb.length);
  let diff = ab.length ^ bb.length;
  for (let i = 0; i < len; i++) diff |= (ab[i] ?? 0) ^ (bb[i] ?? 0);
  return diff === 0;
}

async function isServiceRoleToken(token: string): Promise<boolean> {
  if (timingSafeEqual(token, SERVICE_KEY)) return true;
  let claimedRole = "";
  try {
    claimedRole = JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))).role || "";
  } catch {
    return false;
  }
  if (claimedRole !== "service_role") return false;
  try {
    const resp = await fetch(`${SUPABASE_URL}/auth/v1/admin/users?page=1&per_page=1`, {
      headers: { Authorization: `Bearer ${token}`, apikey: token },
    });
    await resp.body?.cancel();
    return resp.ok;
  } catch {
    return false;
  }
}

// ---------- geocoding ----------

type Coords = { lat: number; lng: number };
type Office = { lat: number; lng: number };
type Result = { status: "ok"; lat: number; lng: number; provider: string } | { status: "failed" | "busy" };

function milesBetween(a: Coords, b: Coords): number {
  const R = 3959, toR = Math.PI / 180;
  const dLat = (b.lat - a.lat) * toR, dLng = (b.lng - a.lng) * toR;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * toR) * Math.cos(b.lat * toR) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(x), Math.sqrt(1 - x));
}

function nearOffices(c: Coords, offices: Office[]): boolean {
  if (!isFinite(c.lat) || !isFinite(c.lng)) return false;
  if (!offices.length) return true;
  return offices.some((o) => milesBetween(c, o) <= NEAR_OFFICE_MILES);
}

const nextSlot: Record<string, number> = { nominatim: 0, photon: 0 };
async function waitTurn(service: string) {
  const now = Date.now();
  const at = Math.max(now, nextSlot[service] || 0);
  nextSlot[service] = at + MIN_GAP_MS;
  if (at > now) await new Promise((r) => setTimeout(r, at - now));
}

async function fetchJson(url: string): Promise<{ busy: boolean; data: any }> {
  const resp = await fetch(url, { headers: { "User-Agent": USER_AGENT, Accept: "application/json" }, signal: AbortSignal.timeout(15000) });
  if (resp.status === 429 || resp.status === 503) { await resp.body?.cancel(); return { busy: true, data: null }; }
  if (!resp.ok) { await resp.body?.cancel(); return { busy: false, data: null }; }
  return { busy: false, data: await resp.json() };
}

async function tryCensus(street: string, city: string, zip: string, state: string): Promise<Coords | null | "busy"> {
  const p = new URLSearchParams({ street, city, state, zip, benchmark: "Public_AR_Current", format: "json" });
  const { busy, data } = await fetchJson(`https://geocoding.geo.census.gov/geocoder/locations/address?${p}`);
  if (busy) return "busy";
  const m = data?.result?.addressMatches?.[0]?.coordinates;
  return m && isFinite(m.x) && isFinite(m.y) ? { lat: Number(m.y), lng: Number(m.x) } : null;
}

async function tryNominatim(query: string): Promise<Coords | null | "busy"> {
  await waitTurn("nominatim");
  const { busy, data } = await fetchJson(
    `https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=us&q=${encodeURIComponent(query)}`,
  );
  if (busy) return "busy";
  return data?.[0] ? { lat: parseFloat(data[0].lat), lng: parseFloat(data[0].lon) } : null;
}

async function tryPhoton(query: string): Promise<Coords | null | "busy"> {
  await waitTurn("photon");
  const { busy, data } = await fetchJson(`https://photon.komoot.io/api/?limit=1&q=${encodeURIComponent(query)}`);
  if (busy) return "busy";
  const c = data?.features?.[0]?.geometry?.coordinates;
  return c && c.length >= 2 ? { lat: Number(c[1]), lng: Number(c[0]) } : null;
}

async function geocode(addr: string, city: string, zip: string, state: string, offices: Office[]): Promise<Result> {
  const street = addr.trim();
  let busy = false;
  const ok = (c: Coords | null | "busy", provider: string): Result | null => {
    if (c === "busy") { busy = true; return null; }
    if (c && nearOffices(c, offices)) return { status: "ok", lat: c.lat, lng: c.lng, provider };
    return null;
  };
  try {
    // 1. US Census: structured address. Needs a city or a zip.
    if (city || zip) {
      // A Census hiccup isn't a reason to stop the run: just fall through.
      const cr = await tryCensus(street, city, zip, state).catch(() => null);
      const r = cr === "busy" ? null : ok(cr, "census");
      if (r) return r;
    }
    // 2/3. Nominatim then Photon: full address, then street + zip only
    // (villages such as Jefferson, MA aren't always known by name).
    const queries = [[street, city, zip, state].filter(Boolean).join(", ")];
    if (zip) queries.push([street, zip, state].join(", "));
    for (const q of queries) {
      const n = ok(await tryNominatim(q), "nominatim");
      if (n) return n;
      const p = ok(await tryPhoton(q), "photon");
      if (p) return p;
    }
  } catch (e) {
    console.warn("[geocode-clients] lookup error:", (e as Error).message);
    busy = true; // network trouble: retry on a later run instead of marking failed
  }
  return { status: busy ? "busy" : "failed" };
}

// ---------- handler ----------

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json(405, { error: "Method not allowed" });

  const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  const jwt = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "").trim();
  const cronSecret = (req.headers.get("x-cron-secret") || "").trim();

  let isCron = false;
  if (cronSecret) {
    const { data: okSecret, error: secretErr } = await admin.rpc("_verify_geocode_cron_secret", { p_secret: cronSecret });
    if (secretErr) console.error("[geocode-clients] cron secret check failed:", secretErr.message);
    if (okSecret !== true) return json(401, { error: "Not authorized" });
    isCron = true;
  } else if (!jwt) {
    return json(401, { error: "Missing Authorization header" });
  } else {
    isCron = await isServiceRoleToken(jwt);
  }

  let scopedBusinessId: string | null = null;
  if (!isCron) {
    const caller = createClient(SUPABASE_URL, ANON_KEY);
    const { data: callerData, error: callerErr } = await caller.auth.getUser(jwt);
    if (callerErr || !callerData.user) return json(401, { error: "Invalid JWT" });
    const { data: userRow } = await admin.from("users").select("business_id, role, deleted_at")
      .eq("id", callerData.user.id).maybeSingle();
    if (!userRow?.business_id || userRow.deleted_at || !MANAGER_ROLES.has(String(userRow.role))) {
      return json(403, { error: "Manager access required" });
    }
    scopedBusinessId = userRow.business_id as string;
  }

  // One run at a time per scope: a cron tick and a button tap landing
  // together would otherwise look up the same clients twice.
  const lockKey = `geocode-clients:${scopedBusinessId || "all"}`;
  const { data: lockOk, error: lockErr } = await admin.rpc("check_rate_limit", {
    p_key: lockKey, p_max_calls: 1, p_window_seconds: 120,
  });
  if (lockErr) {
    console.error("[geocode-clients] rate limit RPC failed:", lockErr.message);
    return json(503, { error: "Try again shortly" });
  }

  // Remaining count for the caller's scope (cheap, always returned).
  // service_role has no table grants on clients / business_offices in this
  // project, so all reads and writes go through narrow RPCs (mig 136).
  async function remaining(): Promise<number | null> {
    const { data, error } = await admin.rpc("geocode_clients_remaining", { p_business_id: scopedBusinessId });
    if (error) { console.error("[geocode-clients] remaining failed:", error.message); return null; }
    return Number(data);
  }

  if (lockOk !== true) {
    return json(200, { started: false, already_running: true, remaining: await remaining() });
  }

  const officesByBusiness = new Map<string, Office[]>();
  async function officesFor(businessId: string): Promise<Office[]> {
    if (!officesByBusiness.has(businessId)) {
      const { data, error } = await admin.rpc("geocode_business_offices", { p_business_id: businessId });
      if (error) throw new Error("offices lookup failed: " + error.message);
      officesByBusiness.set(businessId, (data || [])
        .map((o: any) => ({ lat: Number(o.lat), lng: Number(o.lng) }))
        .filter((o: Office) => isFinite(o.lat) && isFinite(o.lng) && o.lat !== 0));
    }
    return officesByBusiness.get(businessId)!;
  }

  // Answer right away (pg_cron and the app both hang up after a few
  // seconds) and keep working in the background for up to ~2 minutes.
  const work = (async () => {
    const started = Date.now();
    const counts = { ok: 0, failed: 0, busy: 0 };
    const tried = new Set<string>();
    let stoppedBusy = false;

    outer:
    while (Date.now() - started < RUN_BUDGET_MS) {
      const { data: rows, error } = await admin.rpc("geocode_clients_todo", {
        p_business_id: scopedBusinessId, p_limit: BATCH_SIZE, p_exclude: [...tried],
      });
      if (error) { console.error("[geocode-clients] select failed:", error.message); break; }
      const todo = (rows || []).filter((r: any) => !tried.has(r.id));
      if (!todo.length) break;

      for (const c of todo) {
        if (Date.now() - started > RUN_BUDGET_MS) break outer;
        tried.add(c.id);
        const res = await geocode(
          String(c.address || ""), String(c.city || "").trim(), String(c.zip_code || "").trim(),
          String(c.state || "").trim() || "MA", await officesFor(c.business_id),
        );
        if (res.status === "ok") {
          const { error: saveErr } = await admin.rpc("geocode_client_save", { p_client_id: c.id, p_lat: res.lat, p_lng: res.lng, p_status: "ok" });
          if (saveErr) { console.error("[geocode-clients] save failed:", saveErr.message); break outer; }
          counts.ok++;
        } else if (res.status === "failed") {
          const { error: saveErr } = await admin.rpc("geocode_client_save", { p_client_id: c.id, p_lat: null, p_lng: null, p_status: "failed" });
          if (saveErr) { console.error("[geocode-clients] save failed:", saveErr.message); break outer; }
          counts.failed++;
        } else {
          // Services busy: leave it pending and stop; the next run retries.
          counts.busy++;
          stoppedBusy = true;
          break outer;
        }
      }
    }

    const left = await remaining();
    console.log(`[geocode-clients] scope=${scopedBusinessId || "all"} ok=${counts.ok} failed=${counts.failed} busy=${counts.busy} remaining=${left}`);
  })().catch((e) => console.error("[geocode-clients] run failed:", (e as Error).message));

  const before = await remaining();
  if (typeof EdgeRuntime !== "undefined" && EdgeRuntime?.waitUntil) {
    EdgeRuntime.waitUntil(work);
    return json(200, { started: true, remaining: before });
  }
  await work;  // local/dev runtime without waitUntil
  return json(200, { started: true, remaining: await remaining() });
});
