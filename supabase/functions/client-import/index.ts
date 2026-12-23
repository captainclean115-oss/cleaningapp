// client-import: turns one chunk of an owner's exported client files into
// clean client records for the onboarding importer (index.html,
// PentaClientImport). Nothing is saved here; the owner reviews the result
// in the app and saves it with their own login (row-level security).
//
// POST { file_name, part, text, kind? }   owner / admin / manager JWT only
//   kind: "clients" (default) or "staff" (onboarding staff import; returns
//   { staff: ImportedStaff[], codes_removed }; Social Security, bank and
//   license numbers are never returned).
//   text: up to 40,000 characters of plain text the browser pulled from a
//   PDF or CSV.
// 200  { clients: ImportedClient[], codes_removed: number }
//
// Key / alarm / gate codes are never returned: the model is told to leave
// them out, and extract.ts cuts anything code-like from every field anyway.
// The file text is not stored or logged.
//
// Deploy with verify_jwt true:
//   supabase functions deploy client-import --project-ref wymoezilyjmyibmuqqmr
import { createClient } from "npm:@supabase/supabase-js@2.39.3";
import Anthropic from "npm:@anthropic-ai/sdk@1.18.0";
import { CLIENT_SCHEMA, SYSTEM_PROMPT, STAFF_PROMPT, STAFF_SCHEMA, cleanClient, cleanStaff } from "./extract.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") || "";
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const MODEL = "claude-opus-5-5";
const MAX_TEXT = 40_000;
const MANAGER_ROLES = new Set(["owner", "admin", "manager"]);
const anthropic = new Anthropic({ apiKey: Deno.env.get("ANTHROPIC_API_KEY") || "", timeout: 120_000, maxRetries: 1 });

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, apikey, x-client-info",
};
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json(405, { error: "Method not allowed" });

  const jwt = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "").trim();
  if (!jwt) return json(401, { error: "Sign in first" });
  const { data: who, error: whoErr } = await createClient(SUPABASE_URL, ANON_KEY).auth.getUser(jwt);
  if (whoErr || !who.user) return json(401, { error: "Sign in first" });

  const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: me } = await admin.from("users").select("business_id, role, deleted_at")
    .eq("auth_user_id", who.user.id).maybeSingle();
  if (!me?.business_id || me.deleted_at || !MANAGER_ROLES.has(String(me.role))) {
    return json(403, { error: "Only an owner or manager can import clients" });
  }

  // 400 chunks an hour per business is ~16,000 pages of client lists.
  const { data: rateOk, error: rateErr } = await admin.rpc("check_rate_limit", {
    p_key: `client-import:${me.business_id}`, p_max_calls: 400, p_window_seconds: 3600,
  });
  if (rateErr) return json(503, { error: "Try again in a minute" });
  if (rateOk !== true) return json(429, { error: "Too many files at once. Wait an hour and try the rest." });

  let body: { file_name?: unknown; part?: unknown; text?: unknown; kind?: unknown };
  try { body = await req.json(); } catch { return json(400, { error: "Bad request" }); }
  const text = typeof body.text === "string" ? body.text : "";
  if (!text.trim()) return json(400, { error: "That part of the file had no text" });
  if (text.length > MAX_TEXT) return json(413, { error: "Part too large" });
  const fileName = String(body.file_name || "file").replace(/[^\w .\-()]/g, "").slice(0, 80);
  const staffMode = body.kind === "staff";
  const part = Number.isFinite(Number(body.part)) ? Math.max(1, Math.floor(Number(body.part))) : 1;

  let resp;
  try {
    // deno-lint-ignore no-explicit-any
    resp = await anthropic.beta.messages.create({
      model: MODEL,
      max_tokens: 32000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      thinking: { type: "adaptive" },
      output_config: { effort: "low", format: { type: "json_schema", schema: staffMode ? STAFF_SCHEMA : CLIENT_SCHEMA } },
      system: staffMode ? STAFF_PROMPT : SYSTEM_PROMPT,
      messages: [{
        role: "user",
        content: `File: ${fileName} (part ${part})\n<file_text>\n${text}\n</file_text>`,
      }],
    // deno-lint-ignore no-explicit-any
    } as any);
  } catch (e) {
    console.error("[client-import] model call failed:", (e as Error).message);
    return json(502, { error: "Claire couldn't read this part. Try again." });
  }
  // deno-lint-ignore no-explicit-any
  const r: any = resp;
  if (r.stop_reason === "refusal") return json(422, { error: "Claire couldn't read this part." });
  if (r.stop_reason === "max_tokens") return json(413, { error: "Part too large" });
  // deno-lint-ignore no-explicit-any
  const out = (r.content || []).filter((b: any) => b.type === "text").map((b: any) => b.text).join("");
  let parsed: { clients?: unknown; staff?: unknown };
  try { parsed = JSON.parse(out); } catch { return json(502, { error: "Claire's answer was incomplete. Try again." }); }

  if (staffMode) {
    const staff = [];
    let cut = 0;
    for (const raw of Array.isArray(parsed.staff) ? parsed.staff : []) {
      if (!raw || typeof raw !== "object") continue;
      const c = cleanStaff(raw as Record<string, unknown>);
      if (!c) continue;
      if (c.cut) cut++;
      staff.push(c.staff);
    }
    console.log(`[client-import] staff business=${me.business_id} part=${part} staff=${staff.length} numbers_removed=${cut}`);
    return json(200, { staff, codes_removed: cut });
  }

  const clients = [];
  let codesRemoved = 0;
  for (const raw of Array.isArray(parsed.clients) ? parsed.clients : []) {
    if (!raw || typeof raw !== "object") continue;
    const c = cleanClient(raw as Record<string, unknown>);
    if (!c) continue;
    if (c.codesCut) codesRemoved++;
    clients.push(c.client);
  }
  console.log(`[client-import] business=${me.business_id} part=${part} clients=${clients.length} codes_removed=${codesRemoved}`);
  return json(200, { clients, codes_removed: codesRemoved });
});
