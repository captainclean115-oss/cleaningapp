// Edge Function: claire-chat
//
// Server-side proxy for the Anthropic Messages API. Holds
// ANTHROPIC_API_KEY as a Supabase secret so the key never ships in the
// browser bundle. Replaces every browser-side direct fetch to
// api.anthropic.com/v1/messages in index.html (8 sites — Claire's
// tool-use loop, AI reply drafting, video caption generation, employee
// AI assistant, translate paths).
//
// Allowlisted proxy: the upstream body is REBUILT from the browser's
// (model, max_tokens, system, tools, messages) through buildUpstreamBody
// -- fixed model set, capped max_tokens, custom tools + web_search only,
// size-capped prompts -- plus the x-api-key + anthropic-version + anthropic-beta
// headers we attach server-side. Whatever Anthropic returns — JSON
// body or SSE stream — is piped back to the browser.
//
// Streaming: `stream` is not on the allowlist (no call site uses it;
// _claireApi parses the response as JSON), so upstream is always
// non-streaming JSON.
//
// Tool loop runs CLIENT-SIDE. Anthropic returns tool_use blocks; the
// browser executes the tool locally; sends a tool_result block back
// on the next round. The EF is stateless — every round is a separate
// invoke call.
//
// Rate limit: 300/hour per caller via check_rate_limit. Claire's tool
// loop can fire up to MAX_TOOL_ROUNDS=10 rounds per user message, so
// 300/hr = ~30 user messages per hour per manager. Well above
// legitimate use, tight enough to catch a runaway loop within seconds.
//
// Required secrets:
//   ANTHROPIC_API_KEY — set in Supabase Dashboard → Project Settings →
//                       Edge Functions → Secrets. Get from
//                       console.anthropic.com → API keys.
//
// Request shape (pass-through):
//   POST { model, max_tokens, system?, tools?, messages, stream? }
// Response (pass-through):
//   200 — Anthropic JSON body (or SSE stream if stream: true)
//   400 — bad body
//   401 — missing/invalid Supabase JWT
//   429 — local rate limit OR Anthropic upstream rate limit
//   502 — Anthropic returned non-2xx (status forwarded in body)

import { serve }       from "https://deno.land/std@0.208.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.3";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const ANON_KEY     = Deno.env.get("SUPABASE_ANON_KEY") || "";
if (!ANON_KEY) throw new Error("Missing SUPABASE_ANON_KEY env var");
const SERVICE_KEY  = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ANTHROPIC_KEY = Deno.env.get("ANTHROPIC_API_KEY") || "";
if (!ANTHROPIC_KEY) console.warn("[claire-chat] ANTHROPIC_API_KEY env var not set — every request will 502");

const ANTHROPIC_VERSION = "2023-06-01";

const corsHeaders = {
  "Access-Control-Allow-Origin":  "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, apikey, x-client-info",
};

// ── Upstream request allowlist (security hardening) ──
// The EF used to forward the browser's body verbatim, so any signed-in
// user could pick any model, any max_tokens, server-side tools (code
// execution, web fetch, ...) and arbitrarily large prompts on the
// business's Anthropic key. Now the upstream body is REBUILT from an
// allowlist. Values below match every index.html call site (grep
// `_claireApi(`): Sonnet 4.6 for Claire's tool loop / AI drafts, Haiku 4.5
// for translations, captions and the employee chat assistant; max_tokens
// up to 3000; the only server tool sent is web_search_20250305.
const ALLOWED_MODELS = new Set(["claude-sonnet-4-6", "claude-haiku-4-5-20251001"]);
const EMPLOYEE_MODELS = new Set(["claude-haiku-4-5-20251001"]);
const MAX_TOKENS_CAP = 4096;
const EMPLOYEE_MAX_TOKENS_CAP = 1024;
const MAX_TEXT_BYTES = 400 * 1024;           // system + messages, excluding image data
const MAX_IMAGE_B64_BYTES = 7 * 1024 * 1024; // per image (Anthropic caps images at 5MB raw)
const MAX_BODY_BYTES = 12 * 1024 * 1024;
const MAX_TOOLS = 64;
const WEB_SEARCH_TOOL = { type: "web_search_20250305", name: "web_search", max_uses: 5 };

type BuildResult = { ok: boolean; body?: Record<string, unknown>; error?: string };

// deno-lint-ignore no-explicit-any
function buildUpstreamBody(raw: any, isEmployee: boolean): BuildResult {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, error: "Invalid request body" };
  const model = raw.model;
  if (typeof model !== "string" || !(isEmployee ? EMPLOYEE_MODELS : ALLOWED_MODELS).has(model)) {
    return { ok: false, error: "Model not allowed" };
  }
  const cap = isEmployee ? EMPLOYEE_MAX_TOKENS_CAP : MAX_TOKENS_CAP;
  const mt = Number(raw.max_tokens);
  const max_tokens = Number.isFinite(mt) && mt >= 1 ? Math.min(Math.floor(mt), cap) : Math.min(1024, cap);
  if (!Array.isArray(raw.messages) || raw.messages.length === 0) return { ok: false, error: "Missing messages" };
  if (raw.system !== undefined && typeof raw.system !== "string" && !Array.isArray(raw.system)) {
    return { ok: false, error: "Invalid system" };
  }

  // Size check: everything except base64 image payloads counts toward the
  // 400KB text budget; each image payload has its own cap.
  let imageBytes = 0;
  let imageTooBig = false;
  const textBytes = JSON.stringify([raw.system ?? null, raw.messages], (k, v) => {
    if (k === "data" && typeof v === "string") {
      if (v.length > MAX_IMAGE_B64_BYTES) imageTooBig = true;
      imageBytes += v.length;
      return "";
    }
    return v;
  }).length;
  if (imageTooBig || textBytes > MAX_TEXT_BYTES || imageBytes > MAX_BODY_BYTES) {
    return { ok: false, error: "Request too large" };
  }

  const body: Record<string, unknown> = { model, max_tokens, messages: raw.messages };
  if (raw.system !== undefined) body.system = raw.system;
  if (typeof raw.temperature === "number") body.temperature = Math.max(0, Math.min(1, raw.temperature));
  if (Array.isArray(raw.stop_sequences)) body.stop_sequences = raw.stop_sequences.slice(0, 4).map(String);

  if (Array.isArray(raw.tools) && raw.tools.length) {
    if (isEmployee) return { ok: false, error: "Tools not allowed" };
    const tools: unknown[] = [];
    for (const t of raw.tools.slice(0, MAX_TOOLS)) {
      if (!t || typeof t !== "object") continue;
      if (t.type === undefined || t.type === "custom") {
        // Client-side (custom) tool: forward only the defining fields.
        if (typeof t.name !== "string" || !t.input_schema || typeof t.input_schema !== "object") continue;
        tools.push({
          name: t.name,
          ...(typeof t.description === "string" ? { description: t.description } : {}),
          input_schema: t.input_schema,
        });
      } else if (t.type === WEB_SEARCH_TOOL.type) {
        // The one server-side tool Claire legitimately uses (research mode).
        tools.push({ ...WEB_SEARCH_TOOL });
      }
      // Every other server-side tool type (code execution, web fetch,
      // computer use, ...) is dropped.
    }
    if (tools.length) {
      body.tools = tools;
      const tc = raw.tool_choice;
      if (tc && typeof tc === "object" && ["auto", "any", "tool", "none"].includes(tc.type)) {
        body.tool_choice = tc.type === "tool" ? { type: "tool", name: String(tc.name || "") } : { type: tc.type };
      }
    }
  }
  return { ok: true, body };
}

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST")    return json(405, { error: "Method not allowed" });

  // Auth (verify_jwt:true already gates at gateway; we surface a friendlier 401)
  const authHeader = req.headers.get("Authorization");
  if (!authHeader) return json(401, { error: "Missing Authorization header" });
  const jwt = authHeader.replace(/^Bearer\s+/i, "").trim();
  if (!jwt) return json(401, { error: "Empty bearer token" });
  const caller = createClient(SUPABASE_URL, ANON_KEY);
  const { data: callerData, error: callerErr } = await caller.auth.getUser(jwt);
  if (callerErr) {
    console.error("[claire-chat] auth getUser failed:", callerErr.message);
    return json(401, { error: "Invalid JWT" });
  }
  if (!callerData.user) return json(401, { error: "Invalid JWT (no user)" });
  const callerAuthId = callerData.user.id;

  const admin = createClient(SUPABASE_URL, SERVICE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // Caller must be a real user of some business (public.users row). Every
  // role may use the proxy (employees use it for the chat assistant and
  // note translation), but plain employees get the restricted allowlist
  // (Haiku only, no tools, lower max_tokens) -- see buildUpstreamBody.
  const { data: userRow, error: userErr } = await admin
    .from("users").select("business_id, role").eq("auth_user_id", callerAuthId).maybeSingle();
  if (userErr) {
    console.error("[claire-chat] users lookup failed:", userErr.message);
    return json(500, { error: "Could not verify caller" });
  }
  if (!userRow || !userRow.business_id || !userRow.role) {
    return json(403, { error: "Caller has no business" });
  }
  const isEmployee = userRow.role === "employee";

  // Rate limit: 300/hr per user. Fail CLOSED on RPC error -- this endpoint
  // spends money on the business's Anthropic key.
  const { data: rateOk, error: rateErr } = await admin.rpc("check_rate_limit", {
    p_key:            `claire-chat:${callerAuthId}`,
    p_max_calls:      300,
    p_window_seconds: 3600,
  });
  if (rateErr) {
    console.error("[claire-chat] rate limit RPC failed:", rateErr);
    return json(503, { error: "Rate limiter unavailable, try again shortly" });
  } else if (rateOk !== true) {
    return json(429, {
      error: "Rate limit exceeded",
      hint:  "300/hour Claire-chat limit reached. Wait before retrying.",
    });
  }

  // Read + parse the body, then rebuild the upstream request from the
  // allowlist (never forwarded verbatim).
  const contentLength = Number(req.headers.get("content-length") || "0");
  if (contentLength > MAX_BODY_BYTES) return json(413, { error: "Request too large" });
  let bodyText: string;
  try {
    bodyText = await req.text();
  } catch (e) {
    console.error("[claire-chat] could not read body:", (e as Error).message);
    return json(400, { error: "Could not read request body" });
  }
  if (bodyText.length > MAX_BODY_BYTES) return json(413, { error: "Request too large" });
  let parsed: unknown;
  try {
    parsed = JSON.parse(bodyText);
  } catch {
    return json(400, { error: "Invalid JSON body" });
  }
  const built = buildUpstreamBody(parsed, isEmployee);
  if (!built.ok) return json(built.error === "Request too large" ? 413 : 400, { error: built.error });

  if (!ANTHROPIC_KEY) {
    return json(502, { error: "ANTHROPIC_API_KEY not configured server-side" });
  }

  // Forward to Anthropic. Whatever they return (JSON or SSE) gets
  // piped back as-is. Caller decides streaming via `stream: true` in
  // the request body.
  let upstream: Response;
  try {
    upstream = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type":      "application/json",
        "x-api-key":         ANTHROPIC_KEY,
        "anthropic-version": ANTHROPIC_VERSION,
      },
      body: JSON.stringify(built.body),
    });
  } catch (e) {
    const msg = (e as Error).message || String(e);
    console.error("[claire-chat] upstream fetch threw:", msg);
    return json(502, { error: "Anthropic fetch failed" });
  }

  // Anthropic non-2xx: log the body server-side, forward only the status
  // (the browser builds its message from error + status).
  if (!upstream.ok) {
    const detail = await upstream.text();
    console.error(`[claire-chat] Anthropic ${upstream.status}:`, detail.slice(0, 300));
    // 429 stays 429 (caller can back off). Everything else folded to 502
    // since they're upstream failures rather than our config.
    const outStatus = upstream.status === 429 ? 429 : 502;
    return json(outStatus, {
      error:  "Anthropic error",
      status: upstream.status,
    });
  }

  // Success: stream the body through (works for both JSON + SSE).
  const upstreamCt = upstream.headers.get("Content-Type") || "application/json";
  return new Response(upstream.body, {
    status: 200,
    headers: {
      ...corsHeaders,
      "Content-Type": upstreamCt,
      // Surface anthropic request id for tracing if upstream provided one.
      ...(upstream.headers.get("request-id")
          ? { "x-anthropic-request-id": upstream.headers.get("request-id") as string }
          : {}),
    },
  });
});
