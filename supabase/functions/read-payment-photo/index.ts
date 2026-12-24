// read-payment-photo: Claire reads a photo of a check or cash, works out
// what it pays for, and records the result (migration 158).
//
// Two ways in:
//   POST { payment_id }            a crew member's "Receive payment" photo for
//                                  one clean (the payment row already exists as
//                                  'reading'). Their own payment, or a manager.
//   POST { payment_id, job_id | job_ids }  owner / admin / manager "Fix": move a
//                                  payment that needs checking to another
//                                  clean (or client) and check it again
//                                  against that clean, from what Claire
//                                  already read (no new read).
//   POST { photo_path, job_id? | job_ids? }  owner / admin / manager "$ Scan checks":
//                                  photo uploaded to <business>/scan/<id>.jpg.
//                                  Claire finds the client and clean from the
//                                  name and amount; job_id when the manager
//                                  picked the clean from her list.
//
// Result status:
//   matched       amount = the clean's price, and for a check: dated today or
//                 earlier (not stale), name fits the client, signed, words
//                 match the number. Counts as received; the payments trigger
//                 sends it to Grokbot (MaidsCore).
//   needs_review  anything else: alert raised, shows in Open Items > Payments.
//   duplicate     this check / cash was already logged: the new photo (and
//                 the new crew payment) is deleted, nothing is saved twice.
//   pick          (scan only) Claire can't tell which clean: candidates[] to
//                 choose from; call again with job_id.
//
// Photos stay in the private payment-photos bucket and are deleted after 90
// days (payments.photo_expires_at); scans never matched to a clean are
// deleted after 2 days. Each call tidies up to 100 of those for the business.
// Routing / account numbers are never asked for or stored. Photos aren't logged.
//
// Deploy with verify_jwt true:
//   supabase functions deploy read-payment-photo --project-ref wymoezilyjmyibmuqqmr
import { createClient } from "npm:@supabase/supabase-js@2.39.3";
import Anthropic from "npm:@anthropic-ai/sdk@1.18.0";
import {
  AHEAD_DAYS, READ_SCHEMA, SYSTEM_PROMPT, cleanRead, confidenceNumber, decide, findDuplicate, pickClean,
  type ClientLite, type JobLite, type PaymentLite, type PhotoRead, type Pick,
} from "./match.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") || "";
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const MODEL = "claude-opus-5-5";
const BUCKET = "payment-photos";
const MAX_BYTES = 5 * 1024 * 1024;
const MANAGER_ROLES = new Set(["owner", "admin", "manager"]);
const anthropic = new Anthropic({ apiKey: Deno.env.get("ANTHROPIC_API_KEY") || "", timeout: 90_000, maxRetries: 1 });

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, apikey, x-client-info",
};
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MEDIA: Record<string, string> = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp" };
// deno-lint-ignore no-explicit-any
type Db = any;

function b64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
const fullName = (c: { first_name?: string | null; last_name?: string | null } | null) =>
  [c?.first_name, c?.last_name].filter(Boolean).join(" ") || "A client";
const dateLabel = (d: string) => new Date(d + "T12:00:00Z").toLocaleDateString("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" });

// Claire reads the photo. null read + why when she can't.
async function readPhoto(admin: Db, path: string): Promise<{ read: PhotoRead | null; why?: string }> {
  const media = MEDIA[String(path).split(".").pop()!.toLowerCase()];
  if (!media) return { read: null, why: "The photo is in a format Claire can't read." };
  const dl = await admin.storage.from(BUCKET).download(path);
  const bytes = dl?.data ? new Uint8Array(await dl.data.arrayBuffer()) : null;
  if (!bytes || bytes.length === 0 || bytes.length > MAX_BYTES) return { read: null, why: "Claire couldn't open the photo." };
  // deno-lint-ignore no-explicit-any
  const r: any = await anthropic.beta.messages.create({
    model: MODEL,
    max_tokens: 4000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    thinking: { type: "adaptive" },
    output_config: { effort: "medium", format: { type: "json_schema", schema: READ_SCHEMA } },
    system: SYSTEM_PROMPT,
    messages: [{
      role: "user",
      content: [
        { type: "image", source: { type: "base64", media_type: media, data: b64(bytes) } },
        { type: "text", text: "Read this payment photo." },
      ],
    }],
  // deno-lint-ignore no-explicit-any
  } as any);
  if (r.stop_reason === "refusal") return { read: null, why: "Claire couldn't read the photo." };
  // deno-lint-ignore no-explicit-any
  const out = (r.content || []).filter((b: any) => b.type === "text").map((b: any) => b.text).join("");
  try { return { read: cleanRead(JSON.parse(out)) }; } catch { return { read: null, why: "Claire couldn't read the photo." }; }
}

// The API returns at most 1,000 rows a call: read every page.
// deno-lint-ignore no-explicit-any
async function allRows(make: () => any, max = 20000): Promise<any[]> {
  // deno-lint-ignore no-explicit-any
  const out: any[] = [];
  for (let from = 0; from < max; from += 1000) {
    const { data, error } = await make().order("id").range(from, from + 999);
    if (error) throw error;
    out.push(...(data || []));
    if (!data || data.length < 1000) break;
  }
  return out;
}

async function livePayments(admin: Db, bid: string, exceptId: string | null): Promise<PaymentLite[]> {
  const since = new Date(Date.now() - 180 * 86400000).toISOString();
  return (await allRows(() => {
    const q = admin.from("payments").select("id, client_id, job_id, job_ids, amount, method, check_number, check_date")
      .eq("business_id", bid).eq("voided", false).gte("created_at", since).or("review_status.is.null,review_status.neq.reading");
    return exceptId ? q.neq("id", exceptId) : q;
  })) as PaymentLite[];
}

// Photos past their 90 days, and scans never matched to a clean (2 days).
async function tidy(admin: Db, bid: string) {
  try {
    const { data: old } = await admin.from("payments").select("id, photo_path").eq("business_id", bid)
      .not("photo_path", "is", null).lt("photo_expires_at", new Date().toISOString()).limit(100);
    if (old?.length) {
      await admin.storage.from(BUCKET).remove(old.map((p: { photo_path: string }) => p.photo_path));
      await admin.from("payments").update({ photo_path: null, photo_url: null })
        .in("id", old.map((p: { id: string }) => p.id)).eq("business_id", bid);
    }
    const { data: scans } = await admin.storage.from(BUCKET).list(`${bid}/scan`, { limit: 100, sortBy: { column: "created_at", order: "asc" } });
    const cutoff = Date.now() - 2 * 86400000;
    const stale = (scans || []).filter((f: { name: string; created_at?: string }) => f.created_at && Date.parse(f.created_at) < cutoff)
      .map((f: { name: string }) => `${bid}/scan/${f.name}`);
    if (stale.length) {
      const { data: used } = await admin.from("payments").select("photo_path").eq("business_id", bid).in("photo_path", stale);
      const keep = new Set((used || []).map((p: { photo_path: string }) => p.photo_path));
      const gone = stale.filter((p: string) => !keep.has(p));
      if (gone.length) await admin.storage.from(BUCKET).remove(gone);
    }
  } catch (e) {
    console.error("[read-payment-photo] tidy failed:", (e as Error).message);
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json(405, { error: "Method not allowed" });

  const jwt = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "").trim();
  if (!jwt) return json(401, { error: "Sign in first" });
  const { data: who, error: whoErr } = await createClient(SUPABASE_URL, ANON_KEY).auth.getUser(jwt);
  if (whoErr || !who.user) return json(401, { error: "Sign in first" });

  let body: { payment_id?: unknown; photo_path?: unknown; job_id?: unknown; job_ids?: unknown };
  try { body = await req.json(); } catch { return json(400, { error: "Bad request" }); }

  const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: me } = await admin.from("users").select("id, business_id, role, deleted_at")
    .eq("auth_user_id", who.user.id).maybeSingle();
  if (!me?.business_id || me.deleted_at) return json(403, { error: "No account" });
  const bid = me.business_id as string;
  const isManager = MANAGER_ROLES.has(String(me.role));

  const paymentId = typeof body.payment_id === "string" ? body.payment_id : "";
  const scanPath = typeof body.photo_path === "string" ? body.photo_path : "";
  // One clean (job_id) or several paid by one check (job_ids, first = job_id).
  const pickedJobs: string[] = Array.isArray(body.job_ids)
    ? body.job_ids.filter((x): x is string => typeof x === "string").slice(0, 12)
    : typeof body.job_id === "string" && body.job_id ? [body.job_id] : [];
  const pickedJob = pickedJobs[0] || "";
  if (paymentId && !UUID.test(paymentId)) return json(400, { error: "Bad payment_id" });
  if (paymentId && pickedJob) {
    if (!isManager) return json(403, { error: "Only an owner or manager can move a payment" });
    if (!pickedJobs.every((x) => UUID.test(x))) return json(400, { error: "Bad job_id" });
  }
  if (!paymentId) {
    if (!isManager) return json(403, { error: "Only an owner or manager can scan checks" });
    if (!new RegExp(`^${bid}/scan/[0-9a-f-]{36}\\.(jpg|jpeg|png|webp)$`, "i").test(scanPath)) return json(400, { error: "photo_path required" });
    if (!pickedJobs.every((x) => UUID.test(x))) return json(400, { error: "Bad job_id" });
  }

  // 200 photos an hour per business.
  const { data: rateOk, error: rateErr } = await admin.rpc("check_rate_limit", {
    p_key: `read-payment-photo:${bid}`, p_max_calls: 200, p_window_seconds: 3600,
  });
  if (rateErr) return json(503, { error: "Try again in a minute" });
  if (rateOk !== true) return json(429, { error: "Too many photos at once. Try again later." });

  const { data: biz } = await admin.from("businesses").select("timezone").eq("id", bid).maybeSingle();
  const tz = (biz?.timezone as string) || "America/New_York";
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

  async function alert(id: string, name: string, reasons: string[]) {
    await admin.rpc("agent_raise_alert", {
      p_business_id: bid, p_agent: "claire", p_severity: "medium", p_kind: "payment_review",
      p_title: "A payment needs checking",
      p_body: `${name}: ${reasons[0] || "check the photo."} Open Items > Payments.`,
      p_dedupe_key: "payment_review_" + id,
    });
  }
  function readFields(read: PhotoRead, price: number | null, fallbackMethod: string) {
    const method = read.kind === "check" || read.kind === "cash" ? read.kind : fallbackMethod;
    const f: Record<string, unknown> = {
      ocr_results: { ...read, expected_price: price, model: MODEL },
      ocr_confidence: confidenceNumber(read.confidence),
      ocr_processed_at: new Date().toISOString(),
      method,
      check_number: method === "check" ? read.check_number : null,
      check_date: method === "check" ? read.check_date : null,
    };
    if (read.amount != null) f.amount = read.amount;
    return f;
  }

  // The cleans a manager picked: all in this business, all one client.
  async function loadPicked(): Promise<{ jobs: { id: string; client_id: string; date: string; time: string | null; price: number | null }[] } | { error: string }> {
    const { data } = await admin.from("jobs").select("id, client_id, date, time, price").in("id", pickedJobs).eq("business_id", bid);
    const list = (data || []).map((j: { id: string; client_id: string; date: string; time: string | null; price: number | null }) =>
      ({ ...j, price: j.price != null ? Number(j.price) : null }));
    if (list.length !== pickedJobs.length) return { error: "That clean wasn't found" };
    if (new Set(list.map((j) => j.client_id)).size !== 1) return { error: "Pick cleans for one client" };
    list.sort((a, b) => a.date.localeCompare(b.date) || String(a.time).localeCompare(String(b.time)));
    return { jobs: list };
  }
  const total = (js: { price: number | null }[]) => js.some((j) => j.price == null) ? null : Math.round(js.reduce((t, j) => t + (j.price as number), 0) * 100) / 100;
  const datesLabel = (js: { date: string }[]) => js.length === 1 ? dateLabel(js[0].date) : js.map((j) => dateLabel(j.date).replace(/^\w+, /, "")).join(", ");

  try {
    // ───────── manager: move a flagged payment to another clean ─────────
    if (paymentId && pickedJob) {
      const { data: pay } = await admin.from("payments").select("id, amount, review_status, voided, ocr_results")
        .eq("id", paymentId).eq("business_id", bid).maybeSingle();
      if (!pay) return json(404, { error: "Payment not found" });
      if (pay.voided) return json(409, { error: "This payment was voided" });
      if (pay.review_status !== "needs_review") return json(409, { error: "Only a payment that needs checking can be moved" });
      const got = await loadPicked();
      if ("error" in got) return json(404, { error: got.error });
      const j = got.jobs[0];
      const { data: cs } = await admin.from("clients").select("id, first_name, last_name")
        .eq("business_id", bid).eq("external_id", j.client_id).is("deleted_at", null).limit(1);
      const c = cs?.[0];
      if (!c) return json(404, { error: "That clean's client wasn't found" });
      const price = total(got.jobs);
      const read = pay.ocr_results ? cleanRead(pay.ocr_results as Record<string, unknown>) : null;
      const { status, reasons } = read
        ? decide(read, { price, cleans: got.jobs.length, firstName: c.first_name, lastName: c.last_name, today })
        : { status: "needs_review" as const, reasons: ["Claire hasn't read this photo yet. Tap Read again."] };
      const { error: upErr } = await admin.from("payments").update({
        client_id: c.id, job_id: j.id, job_ids: got.jobs.length > 1 ? got.jobs.map((x) => x.id) : null, expected_amount: price,
        review_status: status, review_reasons: reasons.length ? reasons : null,
        ocr_status: status === "matched" ? "verified" : "mismatch",
      }).eq("id", pay.id).eq("business_id", bid);
      if (upErr) throw upErr;
      console.log(`[read-payment-photo] moved business=${bid} payment=${pay.id} status=${status}`);
      return json(200, { status, reasons, payment_id: pay.id, job_id: j.id, job_ids: got.jobs.map((x) => x.id), client_id: c.id, amount: Number(pay.amount), client_name: fullName(c), date_label: datesLabel(got.jobs), cleans: got.jobs.length, price });
    }

    // ───────── crew photo for one clean ─────────
    if (paymentId) {
      const { data: pay } = await admin.from("payments")
        .select("id, client_id, job_id, recorded_by, method, amount, photo_path, review_status, voided")
        .eq("id", paymentId).eq("business_id", bid).maybeSingle();
      if (!pay) return json(404, { error: "Payment not found" });
      if (!isManager && pay.recorded_by !== me.id) return json(403, { error: "Not your payment" });
      if (pay.voided) return json(409, { error: "This payment was voided" });
      if (pay.review_status !== "reading" && !(isManager && pay.review_status === "needs_review")) return json(409, { error: "Already read" });
      if (!pay.photo_path || !String(pay.photo_path).startsWith(bid + "/")) return json(400, { error: "No photo" });

      const [{ data: job }, { data: client }] = await Promise.all([
        pay.job_id ? admin.from("jobs").select("price").eq("id", pay.job_id).eq("business_id", bid).maybeSingle() : Promise.resolve({ data: null }),
        admin.from("clients").select("first_name, last_name").eq("id", pay.client_id).eq("business_id", bid).maybeSingle(),
      ]);
      const price = job?.price != null ? Number(job.price) : null;
      const { read, why } = await readPhoto(admin, pay.photo_path);
      if (!read) {
        const reasons = [why!];
        await admin.from("payments").update({ review_status: "needs_review", review_reasons: reasons, ocr_status: "mismatch", ocr_processed_at: new Date().toISOString() }).eq("id", pay.id).eq("business_id", bid);
        await alert(pay.id, fullName(client), reasons);
        return json(200, { status: "needs_review", amount: pay.amount, method: pay.method, reasons });
      }
      const dup = findDuplicate(read, pay.client_id, pay.job_id, await livePayments(admin, bid, pay.id));
      if (dup) {
        await admin.storage.from(BUCKET).remove([pay.photo_path]);
        await admin.from("payments").delete().eq("id", pay.id).eq("business_id", bid);
        return json(200, { status: "duplicate", amount: Number(dup.amount), method: dup.method, reasons: [] });
      }
      const { status, reasons } = decide(read, { price, firstName: client?.first_name || null, lastName: client?.last_name || null, today });
      await admin.from("payments").update({
        review_status: status, review_reasons: reasons.length ? reasons : null,
        ocr_status: status === "matched" ? "verified" : "mismatch", ...readFields(read, price, pay.method),
      }).eq("id", pay.id).eq("business_id", bid);
      if (status === "needs_review") await alert(pay.id, fullName(client), reasons);
      console.log(`[read-payment-photo] crew business=${bid} payment=${pay.id} status=${status}`);
      return json(200, { status, amount: read.amount ?? pay.amount, method: readFields(read, price, pay.method).method, reasons });
    }

    // ───────── manager scan ─────────
    const { read, why } = await readPhoto(admin, scanPath);
    if (!read) return json(200, { status: "unreadable", reasons: [why] });

    const since = new Date(Date.parse(today + "T00:00:00Z") - 45 * 86400000).toISOString().slice(0, 10);
    const until = new Date(Date.parse(today + "T00:00:00Z") + AHEAD_DAYS * 86400000).toISOString().slice(0, 10);
    const [cl, jb, existing] = await Promise.all([
      allRows(() => admin.from("clients").select("id, external_id, first_name, last_name, address").eq("business_id", bid).is("deleted_at", null)),
      allRows(() => admin.from("jobs").select("id, client_id, date, time, price, status").eq("business_id", bid).gte("date", since).lte("date", until)),
      livePayments(admin, bid, null),
    ]);
    const clients = (cl || []) as ClientLite[];
    const paidJobs = new Set(existing.flatMap((p) => [p.job_id, ...(p.job_ids || [])]).filter(Boolean));
    const jobs: JobLite[] = (jb || []).filter((j: { status: string }) => j.status !== "cancelled")
      .map((j: { id: string; client_id: string; date: string; time: string; price: number }) =>
        ({ id: j.id, client_id: j.client_id, date: j.date, time: j.time, price: j.price != null ? Number(j.price) : null, paid: paidJobs.has(j.id) }));
    const seen = { amount: read.amount, kind: read.kind, payer_name: read.payer_name, check_number: read.check_number, check_date: read.check_date, memo: read.memo };

    let pick: Pick | null = null;
    if (pickedJobs.length) {
      const got = await loadPicked();
      if ("error" in got) return json(404, { error: got.error });
      const c = clients.find((x) => x.external_id === got.jobs[0].client_id);
      if (!c) return json(404, { error: "That clean wasn't found" });
      const js = got.jobs.map((j) => ({ ...j, paid: paidJobs.has(j.id) }));
      pick = { client: c, job: js[0], jobs: js };
    } else {
      const found = pickClean(read, clients, jobs, today);
      pick = found.pick;
      if (!pick) {
        // Logged already under a client we can't name from the check?
        const dup = findDuplicate(read, null, null, existing);
        if (dup) {
          await admin.storage.from(BUCKET).remove([scanPath]);
          const c = clients.find((x) => x.id === dup.client_id) || null;
          return json(200, { status: "duplicate", seen, client_name: fullName(c), amount: Number(dup.amount) });
        }
        return json(200, {
          status: "pick", seen,
          candidates: found.candidates.map((p) => ({ job_id: p.job.id, job_ids: p.jobs.map((j) => j.id), client_name: fullName(p.client), date_label: datesLabel(p.jobs), cleans: p.jobs.length, price: total(p.jobs) })),
        });
      }
    }

    const dup = findDuplicate(read, pick.client.id, pick.job.id, existing);
    if (dup) {
      await admin.storage.from(BUCKET).remove([scanPath]);
      return json(200, { status: "duplicate", seen, client_name: fullName(pick.client), amount: Number(dup.amount) });
    }
    const price = total(pick.jobs);
    const { status, reasons } = decide(read, { price, cleans: pick.jobs.length, firstName: pick.client.first_name, lastName: pick.client.last_name, today });
    const row = {
      business_id: bid, client_id: pick.client.id, job_id: pick.job.id, job_ids: pick.jobs.length > 1 ? pick.jobs.map((j) => j.id) : null, recorded_by: me.id,
      amount: read.amount ?? price ?? 0.01, method: "check", photo_path: scanPath,
      received_at: new Date().toISOString(), expected_amount: price,
      review_status: status, review_reasons: reasons.length ? reasons : null,
      ocr_status: status === "matched" ? "verified" : "mismatch",
      memo: "Scanned by a manager",
      ...readFields(read, price, "check"),
    };
    const { data: ins, error: insErr } = await admin.from("payments").insert(row).select("id").single();
    if (insErr) throw insErr;
    if (status === "needs_review") await alert(ins.id, fullName(pick.client), reasons);
    console.log(`[read-payment-photo] scan business=${bid} payment=${ins.id} status=${status}`);
    return json(200, {
      status, seen, reasons, payment_id: ins.id, job_id: pick.job.id, job_ids: pick.jobs.map((j) => j.id), client_id: pick.client.id, amount: row.amount, client_name: fullName(pick.client),
      date_label: datesLabel(pick.jobs), cleans: pick.jobs.length, price,
    });
  } catch (e) {
    console.error("[read-payment-photo] failed:", (e as Error).message);
    return json(502, { error: "Claire couldn't read it right now. Try again." });
  } finally {
    await tidy(admin, bid);
  }
});
