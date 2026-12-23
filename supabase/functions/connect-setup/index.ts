// connect-setup: the owner's guided setup for texting and GPS
// (Admin -> Connections). Checks each login with the provider BEFORE
// saving, lets the owner pick the line / number instead of typing it, and
// is the only way credentials are written. Passwords, keys and secrets are
// never sent back to the browser (migration 156 hides those columns).
//
// POST { action, ... }   owner / admin JWT only (same as the tables' RLS)
//   status                                  -> { phone, gps } summaries, no secrets
//   textrequest_lines   { api_key }         -> { lines: [{ id, name, phone }] }
//   ringcentral_numbers { client_id, client_secret, jwt } -> { numbers: [{ phone, sms }] }
//   save_phone { provider: "native_sms" }
//              { provider: "text_request", api_key, dashboard_id }
//              { provider: "ringcentral", client_id, client_secret, jwt, phone }
//   save_geotab { server?, database, username, password }
//   disconnect_phone | disconnect_geotab
//
// Deploy with verify_jwt true.
import { createClient } from "npm:@supabase/supabase-js@2.39.3";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") || "";
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const SETUP_ROLES = new Set(["owner", "admin"]);
const TR = "https://api.textrequest.com/api/v3";
const RC = "https://platform.ringcentral.com";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, apikey, x-client-info",
};
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const str = (v: unknown, max = 4000) => String(v ?? "").trim().slice(0, max);
export const toE164 = (p: string) => {
  const d = String(p || "").replace(/\D/g, "");
  if (d.length === 10) return "+1" + d;
  if (d.length === 11 && d[0] === "1") return "+" + d;
  return "";
};
const fetchT = (url: string, init: RequestInit = {}) => fetch(url, { ...init, signal: AbortSignal.timeout(15000) });

// --- providers ---------------------------------------------------------------
export async function textRequestLines(apiKey: string) {
  const r = await fetchT(`${TR}/dashboards?page=0&page_size=100`, { headers: { "x-api-key": apiKey, Accept: "application/json" } });
  if (r.status === 401 || r.status === 403) throw new Error("Text Request did not accept that API key");
  if (!r.ok) throw new Error(`Text Request answered ${r.status}`);
  const d = await r.json().catch(() => ({}));
  // deno-lint-ignore no-explicit-any
  return ((d && (d as any).items) || []).map((x: any) => ({ id: String(x.id), name: str(x.name, 100), phone: toE164(str(x.phone, 30)) }))
    .filter((x: { id: string }) => /^\d{1,12}$/.test(x.id));
}

async function rcToken(clientId: string, clientSecret: string, jwt: string) {
  const r = await fetchT(`${RC}/restapi/oauth/token`, {
    method: "POST",
    headers: { Authorization: `Basic ${btoa(`${clientId}:${clientSecret}`)}`, "Content-Type": "application/x-www-form-urlencoded" },
    body: `grant_type=${encodeURIComponent("urn:ietf:params:oauth:grant-type:jwt-bearer")}&assertion=${encodeURIComponent(jwt)}`,
  });
  if (!r.ok) throw new Error(r.status === 400 || r.status === 401 ? "RingCentral did not accept those details" : `RingCentral answered ${r.status}`);
  const d = await r.json();
  if (!d.access_token) throw new Error("RingCentral gave no access token");
  return d.access_token as string;
}
export async function ringCentralNumbers(clientId: string, clientSecret: string, jwt: string) {
  const tok = await rcToken(clientId, clientSecret, jwt);
  const r = await fetchT(`${RC}/restapi/v1.0/account/~/extension/~/phone-number?perPage=100`, { headers: { Authorization: `Bearer ${tok}` } });
  if (!r.ok) throw new Error(`RingCentral answered ${r.status} for the phone numbers`);
  const d = await r.json();
  // deno-lint-ignore no-explicit-any
  return ((d && d.records) || []).map((x: any) => ({ phone: toE164(str(x.phoneNumber, 30)), sms: Array.isArray(x.features) && x.features.includes("SmsSender") }))
    .filter((x: { phone: string }) => !!x.phone);
}

async function geotabCheck(server: string, database: string, username: string, password: string) {
  const r = await fetchT(`https://${server}/apiv1`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ method: "Authenticate", params: { userName: username, password, database }, id: -1 }),
  });
  if (!r.ok) throw new Error(`MyGeotab answered ${r.status}`);
  const d = await r.json();
  if (d.error || !d.result?.credentials?.sessionId) throw new Error("MyGeotab did not accept that database, user name and password");
}

// --- handler -----------------------------------------------------------------
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json(405, { error: "Method not allowed" });
  const jwt = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "").trim();
  if (!jwt) return json(401, { error: "Sign in first" });
  const { data: who, error: whoErr } = await createClient(SUPABASE_URL, ANON_KEY).auth.getUser(jwt);
  if (whoErr || !who.user) return json(401, { error: "Sign in first" });
  const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: me } = await admin.from("users").select("business_id, role, deleted_at").eq("auth_user_id", who.user.id).maybeSingle();
  if (!me?.business_id || me.deleted_at || !SETUP_ROLES.has(String(me.role))) return json(403, { error: "Only the owner can change connections" });
  const bid = me.business_id as string;

  // deno-lint-ignore no-explicit-any
  let b: any;
  try { b = await req.json(); } catch { return json(400, { error: "Bad request" }); }
  const action = str(b?.action, 40);
  if (action !== "status") {
    const { data: ok, error } = await admin.rpc("check_rate_limit", { p_key: `connect-setup:${bid}`, p_max_calls: 60, p_window_seconds: 3600 });
    if (error) return json(503, { error: "Try again in a minute" });
    if (ok !== true) return json(429, { error: "Too many tries. Wait an hour and try again." });
  }

  const phoneSummary = async () => {
    const { data } = await admin.from("business_phone_integrations").select("provider, phone_number_e164, status, last_used_at, last_error, credentials")
      .eq("business_id", bid).is("deleted_at", null).order("updated_at", { ascending: false }).limit(1).maybeSingle();
    if (!data) return null;
    // deno-lint-ignore no-explicit-any
    const c = (data.credentials || {}) as any;
    return { provider: data.provider, phone: data.phone_number_e164, status: data.status, last_used_at: data.last_used_at, last_error: data.last_error,
      auth_method: data.provider === "ringcentral" ? (c.auth_method === "jwt" ? "jwt" : "oauth") : null,
      line_name: data.provider === "text_request" ? str(c.line_name, 100) : null };
  };
  const gpsSummary = async () => {
    const { data } = await admin.from("business_geotab_integrations").select("server, database, username, status, last_used_at, last_error")
      .eq("business_id", bid).is("deleted_at", null).maybeSingle();
    return data ? { provider: "geotab", ...data } : null;
  };
  // One phone connection per business: retire the others first.
  const replacePhone = async (row: Record<string, unknown>) => {
    const now = new Date().toISOString();
    const off = await admin.from("business_phone_integrations").update({ deleted_at: now, status: "disconnected" }).eq("business_id", bid).is("deleted_at", null);
    if (off.error) throw new Error("Could not save");
    const ins = await admin.from("business_phone_integrations").insert({ business_id: bid, status: "active", ...row });
    if (ins.error) throw new Error("Could not save");
  };

  try {
    switch (action) {
      case "status":
        return json(200, { phone: await phoneSummary(), gps: await gpsSummary() });
      case "textrequest_lines": {
        const key = str(b.api_key, 300);
        if (key.length < 10) return json(400, { error: "Paste the API key from Text Request" });
        return json(200, { lines: await textRequestLines(key) });
      }
      case "ringcentral_numbers": {
        const id = str(b.client_id, 200), secret = str(b.client_secret, 200), jw = str(b.jwt, 4000);
        if (!id || !secret || jw.length < 20) return json(400, { error: "Paste the Client ID, Client Secret and JWT" });
        return json(200, { numbers: await ringCentralNumbers(id, secret, jw) });
      }
      case "save_phone": {
        const p = str(b.provider, 30);
        if (p === "native_sms") {
          // phone_number_e164 is required; the owner's own phone is used to send.
          await replacePhone({ provider: "native_sms", phone_number_e164: toE164(str(b.phone, 30)) || "+10000000000", credentials: {} });
        } else if (p === "text_request") {
          const key = str(b.api_key, 300), dash = str(b.dashboard_id, 20);
          const line = (await textRequestLines(key)).find((l: { id: string }) => l.id === dash);
          if (!line) return json(400, { error: "That line isn't on this Text Request account" });
          await replacePhone({ provider: "text_request", phone_number_e164: line.phone || "+10000000000",
            credentials: { api_key: key, dashboard_id: line.id, line_name: line.name } });
        } else if (p === "ringcentral") {
          const id = str(b.client_id, 200), secret = str(b.client_secret, 200), jw = str(b.jwt, 4000), phone = toE164(str(b.phone, 30));
          const nums = await ringCentralNumbers(id, secret, jw);
          const hit = nums.find((n: { phone: string }) => n.phone === phone);
          if (!hit) return json(400, { error: "That number isn't on this RingCentral login" });
          if (!hit.sms) return json(400, { error: "That RingCentral number can't send texts. Pick one marked \"can text\"." });
          await replacePhone({ provider: "ringcentral", phone_number_e164: phone,
            credentials: { auth_method: "jwt", client_id: id, client_secret: secret, jwt_credential: jw } });
        } else return json(400, { error: "Pick a texting option" });
        return json(200, { ok: true, phone: await phoneSummary() });
      }
      case "save_geotab": {
        const server = (str(b.server, 100) || "my.geotab.com").toLowerCase();
        if (!/^[a-z0-9-]+(\.[a-z0-9-]+)*\.geotab\.com$/.test(server)) return json(400, { error: "The server should end in geotab.com" });
        const database = str(b.database, 100), username = str(b.username, 200), password = str(b.password, 200);
        if (!database || !username || !password) return json(400, { error: "Fill in the database, user name and password" });
        await geotabCheck(server, database, username, password);
        const now = new Date().toISOString();
        const off = await admin.from("business_geotab_integrations").update({ deleted_at: now, status: "disconnected" }).eq("business_id", bid).is("deleted_at", null);
        if (off.error) throw new Error("Could not save");
        const ins = await admin.from("business_geotab_integrations").insert({ business_id: bid, server, database, username, password, status: "active" });
        if (ins.error) throw new Error("Could not save");
        await admin.rpc("delete_geotab_session", { p_business_id: bid });
        return json(200, { ok: true, gps: await gpsSummary() });
      }
      case "disconnect_phone": {
        await admin.from("business_phone_integrations").update({ deleted_at: new Date().toISOString(), status: "disconnected" }).eq("business_id", bid).is("deleted_at", null);
        return json(200, { ok: true, phone: null });
      }
      case "disconnect_geotab": {
        await admin.from("business_geotab_integrations").update({ deleted_at: new Date().toISOString(), status: "disconnected" }).eq("business_id", bid).is("deleted_at", null);
        await admin.rpc("delete_geotab_session", { p_business_id: bid });
        return json(200, { ok: true, gps: null });
      }
      default:
        return json(400, { error: "Unknown action" });
    }
  } catch (e) {
    // Never echo secrets: provider messages above are our own wording.
    const msg = (e as Error).message || "Something went wrong";
    console.log(`[connect-setup] business=${bid} action=${action} failed: ${msg.slice(0, 120)}`);
    return json(502, { error: msg.slice(0, 200) });
  }
});
