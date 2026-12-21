// penta-agents: server-side Claude agents (Claire + Scheduling, Client, Sales).
//
// POST { op: "ask", message, conversation_id? }          (owner/manager JWT)
//   Tom talks to Claire. Claire routes to specialists by direct function
//   call, every intended action is gated (shadow / approval / blocked), and
//   the reply says exactly what is waiting for Tom.
// POST { op: "run_agent", agent, task }                  (owner JWT)
//   Test runs of one agent in shadow mode, for the caller's own company.
// POST { op: "health" }                                    (any signed-in manager)
// POST { op: "maidscore_test_login" }                      (owner JWT, Maids plan)
//   Opens the cloud browser, logs in to MaidsCore ONCE with the saved login,
//   reports the page it landed on, and closes. A failure blocks further
//   tries until Tom fixes it (same one-attempt rule as the agents).
import { createClient } from "npm:@supabase/supabase-js@2.39.3";
import { MODEL, REGISTRY, runAgent, type RunContext } from "./framework.ts";
import "./agents.ts";
import { type AgentName, type Mode, mergeSettings } from "./policy.ts";
import { getDriver, maidscoreLogin } from "./browser.ts";
import type Anthropic from "npm:@anthropic-ai/sdk@1.18.0";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") || "";
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, apikey, x-client-info",
};
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_MESSAGE = 8000;
// Supabase Edge Functions: 150s wall clock on the free plan, 400s on paid.
const RUN_BUDGET_MS = Number(Deno.env.get("AGENT_RUN_BUDGET_MS") || 140_000);

const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });

async function loadContext(businessId: string, requestedBy: string | null, trigger: RunContext["trigger"], conversationId: string | null): Promise<RunContext> {
  const [{ data: biz }, { data: st }, { data: cfg, error: cfgErr }] = await Promise.all([
    admin.rpc("agent_business_name", { p_business_id: businessId }),
    admin.from("business_agent_settings").select("settings").eq("business_id", businessId).maybeSingle(),
    admin.from("business_agent_config").select("agent, capability, mode").eq("business_id", businessId),
  ]);
  if (cfgErr) throw new Error(`could not load agent config: ${cfgErr.message}`);
  const modes = new Map<string, Mode>();
  for (const r of cfg || []) modes.set(`${r.agent}.${r.capability}`, r.mode as Mode);
  return {
    db: admin, businessId, businessName: (biz as string) || "the business",
    settings: mergeSettings(st?.settings), modes, requestedBy, trigger, conversationId,
    now: new Date(), actions: [], deadline: Date.now() + RUN_BUDGET_MS,
  };
}

async function conversationHistory(businessId: string, conversationId: string): Promise<Anthropic.Beta.BetaMessageParam[]> {
  const { data } = await admin.from("agent_runs").select("input, output")
    .eq("business_id", businessId).eq("conversation_id", conversationId).eq("agent", "claire")
    .eq("status", "done").order("started_at", { ascending: false }).limit(8);
  const out: Anthropic.Beta.BetaMessageParam[] = [];
  for (const r of (data || []).reverse()) {
    if (!r.input || !r.output) continue;
    out.push({ role: "user", content: r.input }, { role: "assistant", content: r.output });
  }
  return out;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json(405, { error: "Method not allowed" });
  if (!Deno.env.get("ANTHROPIC_API_KEY")) return json(502, { error: "ANTHROPIC_API_KEY not set" });

  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return json(400, { error: "Invalid JSON body" }); }
  const op = String(body.op || "");

  // Security review Dec 2026: the shared-secret path (x-agents-secret +
  // business_id from the request body) is removed. Every call now needs a
  // signed-in owner/manager, and the company always comes from that login.

  // ── Tom / managers (JWT) ──
  const jwt = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "").trim();
  if (!jwt) return json(401, { error: "Missing Authorization" });
  const { data: authData, error: authErr } = await createClient(SUPABASE_URL, ANON_KEY).auth.getUser(jwt);
  if (authErr || !authData.user) return json(401, { error: "Invalid JWT" });
  const { data: user } = await admin.from("users").select("id, business_id, role")
    .eq("auth_user_id", authData.user.id).is("deleted_at", null).maybeSingle();
  if (!user?.business_id) return json(403, { error: "No business for caller" });
  if (!["owner", "manager"].includes(String(user.role))) return json(403, { error: "Owners and managers only" });

  if (op === "health") {
    return json(200, { ok: true, model: MODEL, agents: [...REGISTRY.keys()], cloud_browser_connected: getDriver() !== null });
  }
  if (op === "maidscore_test_login") {
    if (String(user.role) !== "owner") return json(403, { error: "Owners only" });
    const { data: biz } = await admin.from("businesses").select("plan").eq("id", user.business_id).maybeSingle();
    if (biz?.plan !== "maids") return json(200, { ok: false, reason: "not_maids_plan" });
    const driver = getDriver();
    if (!driver) return json(200, { ok: false, reason: "no_cloud_browser" });
    try {
      const ctx = await loadContext(user.business_id, user.id, "tom", null);
      const r = await maidscoreLogin(ctx, driver);
      if (!r.ok) return json(200, { ok: false, reason: r.reason });
      const page = await driver.run("read_page", {});
      const title = String((page.content[0] as { text?: string })?.text || "").split("\n")[0].slice(0, 120);
      return json(200, { ok: true, page_title: title });
    } catch (e) {
      console.error("[penta-agents] maidscore_test_login failed:", (e as Error).message.slice(0, 200));
      return json(200, { ok: false, reason: "cloud_browser_error" });
    } finally {
      await driver.close();
    }
  }
  if (op === "draft_text_replies") {
    // Messages screen button: the Client agent reads unanswered texts and
    // drafts replies. Every draft waits for Tom (approve / edit / reject);
    // nothing is sent here.
    const days = Math.max(1, Math.min(7, Number(body.days) || 2));
    try {
      const ctx = await loadContext(user.business_id, user.id, "tom", null);
      const r = await runAgent(ctx, "client",
        `Tom pressed "Draft replies" on the Messages screen. Read the unanswered customer texts from the last ${days} day(s) ` +
        `and draft a reply for each one that needs it, following your drafting rules. Then list in one line each what you drafted or skipped and why.`,
        { trigger: "tom" });
      return json(200, { run_id: r.runId, reply: r.text, actions: ctx.actions });
    } catch (e) {
      console.error("[penta-agents] draft_text_replies failed:", (e as Error).message);
      return json(500, { error: "Claire could not draft replies right now. Try again in a minute." });
    }
  }
  if (op === "run_agent") {
    // Test / manual runs of one agent, shadow mode, for the caller's own company only.
    if (String(user.role) !== "owner") return json(403, { error: "Owners only" });
    const agent = String(body.agent || "") as AgentName;
    const task = String(body.task || "").slice(0, MAX_MESSAGE);
    if (!REGISTRY.has(agent) || !task) return json(400, { error: "agent and task are required" });
    try {
      const ctx = await loadContext(user.business_id, user.id, "test", null);
      const r = await runAgent(ctx, agent, task, { trigger: ctx.trigger });
      return json(200, { run_id: r.runId, reply: r.text, actions: r.actions });
    } catch (e) {
      console.error("[penta-agents] run_agent failed:", (e as Error).message);
      return json(500, { error: "Agent run failed" });
    }
  }
  if (op !== "ask") return json(400, { error: "Unknown op" });

  const message = String(body.message || "").trim();
  if (!message) return json(400, { error: "Missing message" });
  if (message.length > MAX_MESSAGE) return json(400, { error: "Message too long" });
  const conversationId = UUID_RE.test(String(body.conversation_id || "")) ? String(body.conversation_id) : crypto.randomUUID();

  try {
    const ctx = await loadContext(user.business_id, user.id, "tom", conversationId);
    const history = await conversationHistory(user.business_id, conversationId);
    const r = await runAgent(ctx, "claire", message, { history, trigger: "tom" });
    return json(200, { conversation_id: conversationId, run_id: r.runId, reply: r.text, actions: ctx.actions });
  } catch (e) {
    console.error("[penta-agents] ask failed:", (e as Error).message);
    return json(500, { error: "Claire could not finish that. Try again in a minute." });
  }
});
