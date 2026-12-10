// Agent framework: one Claude instance per agent, server-side tool loop,
// direct agent-to-agent calls, and the action gate every write goes through.
import Anthropic from "npm:@anthropic-ai/sdk@1.18.0";
import type { SupabaseClient } from "npm:@supabase/supabase-js@2.39.3";
import {
  type AgentName, type AgentSettings, type Mode,
  AGENT_CAPABILITIES, OUTBOUND_CAPABILITIES, canCall, decideDisposition,
} from "./policy.ts";

export const MODEL = "claude-opus-5-5";
const MAX_TURNS = 10;          // model round trips per agent run
const MAX_TOKENS = 16000;

// Edge Functions are killed at the platform wall-clock limit, so every call
// has a timeout and every run a deadline (RunContext.deadline).
const anthropic = new Anthropic({ apiKey: Deno.env.get("ANTHROPIC_API_KEY") || "", timeout: 90_000, maxRetries: 1 });

export interface RunContext {
  db: SupabaseClient;          // service_role client
  businessId: string;
  businessName: string;
  settings: AgentSettings;
  modes: Map<string, Mode>;    // "agent.capability" -> mode
  requestedBy: string | null;  // users.id of Tom (or null for cron)
  trigger: "tom" | "cron" | "webhook" | "agent" | "test";
  conversationId: string | null;
  now: Date;
  actions: ProposedAction[];   // everything proposed during this request
  deadline: number;            // epoch ms; stop cleanly before the platform kills us
}

export interface ProposedAction {
  id: string; agent: AgentName; capability: string; kind: string; summary: string; status: string; reason?: string;
}

export interface ToolDef {
  name: string;
  description: string;
  input_schema: Record<string, unknown>;
  run: (input: Record<string, unknown>, ctx: RunContext, self: AgentRun) => Promise<unknown>;
}

export interface AgentDef {
  name: AgentName;
  system: string;
  effort: "low" | "medium" | "high";
  tools: ToolDef[];
}

export interface AgentRun {
  id: string;
  agent: AgentName;
  depth: number;
}

// Registry is filled by agents.ts (avoids an import cycle).
export const REGISTRY = new Map<AgentName, AgentDef>();

function clip(v: unknown, max = 60000): string {
  const s = typeof v === "string" ? v : JSON.stringify(v);
  return s.length > max ? s.slice(0, max) + `\n[truncated ${s.length - max} chars]` : s;
}

// ── action gate ───────────────────────────────────────────────────────
export async function proposeAction(
  ctx: RunContext, run: AgentRun,
  a: { capability: string; kind: string; summary: string; payload?: Record<string, unknown>;
       target_type?: string; target_id?: string; to_phone?: string; to_email?: string; message_text?: string },
): Promise<ProposedAction> {
  let suppressed = false;
  if (OUTBOUND_CAPABILITIES.has(a.capability)) {
    if (!a.to_phone && !a.to_email) {
      suppressed = false;
    } else {
      const { data, error } = await ctx.db.rpc("is_contact_suppressed", {
        p_business_id: ctx.businessId, p_phone: a.to_phone ?? null, p_email: a.to_email ?? null,
      });
      // Fail closed: if we can't check the STOP list we treat it as suppressed.
      suppressed = error ? true : !!data;
    }
  }
  const mode = ctx.modes.get(`${run.agent}.${a.capability}`);
  const texts = [a.summary, a.message_text ?? "", JSON.stringify(a.payload ?? {})];
  const d = decideDisposition({ agent: run.agent, capability: a.capability, mode, texts, suppressed, hasExecutor: false });
  const payload = { ...(a.payload ?? {}) } as Record<string, unknown>;
  if (a.message_text) payload.message_text = a.message_text;
  if (a.to_phone) payload.to_phone = a.to_phone;
  if (a.to_email) payload.to_email = a.to_email;
  const { data, error } = await ctx.db.from("agent_actions").insert({
    business_id: ctx.businessId, run_id: run.id, agent: run.agent, capability: a.capability,
    kind: String(a.kind).slice(0, 60), summary: String(a.summary).slice(0, 500),
    payload, target_type: a.target_type ?? null, target_id: a.target_id ?? null,
    mode_at_proposal: mode ?? "shadow", status: d.status, block_reason: d.reason ?? null,
  }).select("id").single();
  if (error) throw new Error(`could not log action: ${error.message}`);
  const out: ProposedAction = { id: data.id, agent: run.agent, capability: a.capability, kind: a.kind,
    summary: a.summary, status: d.status, reason: d.reason };
  ctx.actions.push(out);
  return out;
}

// ── shared tools every specialist gets ────────────────────────────────
export function proposeActionTool(agent: AgentName): ToolDef {
  const caps = AGENT_CAPABILITIES[agent];
  return {
    name: "propose_action",
    description:
      "Record an action you want taken (a schedule change, a reply draft, a STOP-list add, a quote, ...). " +
      "Nothing is executed by you directly. Depending on Tom's settings the action is logged in shadow mode, " +
      "queued for Tom's approval, or blocked. The result tells you which. Customer texts/emails are always " +
      "queued for Tom; include the exact message_text and to_phone/to_email. Never include key, alarm, gate or " +
      "lockbox codes anywhere.",
    input_schema: {
      type: "object",
      additionalProperties: false,
      required: ["capability", "kind", "summary"],
      properties: {
        capability: { type: "string", enum: caps },
        kind: { type: "string", description: "Short machine label, e.g. move_job, sms_reply, stop_add, quote" },
        summary: { type: "string", description: "One plain sentence Tom will read in the review queue" },
        target_type: { type: "string", description: "client | job | lead | team | day" },
        target_id: { type: "string" },
        to_phone: { type: "string" },
        to_email: { type: "string" },
        message_text: { type: "string", description: "Exact text for outbound messages" },
        payload: { type: "object", description: "Structured details needed to carry the action out" },
      },
    },
    run: async (input, ctx, self) => {
      const r = await proposeAction(ctx, self, input as never);
      const what = r.status === "shadow_logged" ? "Logged in SHADOW mode only. Nothing was done."
        : r.status === "pending_approval" ? "Queued for Tom's approval. Nothing has been done yet."
        : r.status === "blocked" ? `BLOCKED: ${r.reason}`
        : `Status: ${r.status}`;
      return { action_id: r.id, status: r.status, note: what };
    },
  };
}

export function callAgentTool(from: AgentName, to: AgentName, description: string): ToolDef {
  return {
    name: `ask_${to}_agent`,
    description,
    input_schema: {
      type: "object", additionalProperties: false, required: ["task"],
      properties: {
        task: { type: "string", description: "What you need, with every fact the other agent needs (names, dates, ids)." },
      },
    },
    run: async (input, ctx, self) => {
      if (!canCall(from, to, self.depth)) return { error: `${from} may not call ${to} here` };
      const r = await runAgent(ctx, to, String(input.task || ""), { parentRunId: self.id, depth: self.depth + 1, trigger: "agent" });
      return { agent: to, answer: r.text, actions: r.actions };
    },
  };
}

// ── the loop ──────────────────────────────────────────────────────────
export interface RunResult { runId: string; text: string; actions: ProposedAction[] }

export async function runAgent(
  ctx: RunContext, agent: AgentName, input: string,
  opts: { parentRunId?: string | null; depth?: number; trigger?: RunContext["trigger"]; history?: Anthropic.Beta.BetaMessageParam[] } = {},
): Promise<RunResult> {
  const def = REGISTRY.get(agent);
  if (!def) throw new Error(`unknown agent ${agent}`);
  const depth = opts.depth ?? 0;
  const before = ctx.actions.length;

  const { data: runRow, error: runErr } = await ctx.db.from("agent_runs").insert({
    business_id: ctx.businessId, agent, parent_run_id: opts.parentRunId ?? null,
    trigger: opts.trigger ?? ctx.trigger, requested_by: ctx.requestedBy,
    conversation_id: depth === 0 ? ctx.conversationId : null, input: input.slice(0, 20000), model: MODEL,
  }).select("id").single();
  if (runErr) throw new Error(`could not start run: ${runErr.message}`);
  const run: AgentRun = { id: runRow.id, agent, depth };

  const tools = def.tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.input_schema }));
  // Stable system prompt (cached); per-request facts go in the first user turn.
  const system = [{ type: "text" as const, text: def.system, cache_control: { type: "ephemeral" as const } }];
  const preamble =
    `Business: ${ctx.businessName}\nNow: ${ctx.now.toLocaleString("en-US", { timeZone: ctx.settings.timezone })} (${ctx.settings.timezone})\n` +
    `Arrival window rule: scheduled time minus ${ctx.settings.arrival_window_before_min} min to plus ${ctx.settings.arrival_window_after_min} min.\n` +
    `Your capability modes: ${AGENT_CAPABILITIES[agent].map((c) => `${c}=${ctx.modes.get(`${agent}.${c}`) ?? "shadow"}`).join(", ")}\n\n`;
  const messages: Anthropic.Beta.BetaMessageParam[] = [
    ...(opts.history ?? []),
    { role: "user", content: preamble + input },
  ];

  let inTok = 0, outTok = 0, cacheTok = 0, toolCalls = 0, finalText = "";
  try {
    for (let turn = 0; turn < MAX_TURNS; turn++) {
      if (Date.now() > ctx.deadline - 20_000) {
        finalText = finalText || "I ran out of time before finishing. Ask me again with a narrower request.";
        break;
      }
      const t0 = Date.now();
      // deno-lint-ignore no-explicit-any
      const resp: any = await anthropic.beta.messages.create({
        model: MODEL,
        max_tokens: MAX_TOKENS,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        thinking: { type: "adaptive" },
        output_config: { effort: def.effort },
        system,
        tools,
        messages,
      // deno-lint-ignore no-explicit-any
      } as any, { timeout: Math.max(10_000, Math.min(90_000, ctx.deadline - Date.now() - 5_000)), maxRetries: 0 });
      console.log(`[penta-agents] ${agent} d${depth} turn ${turn}: ${resp.stop_reason} in ${Date.now() - t0}ms`);
      inTok += resp.usage?.input_tokens ?? 0;
      outTok += resp.usage?.output_tokens ?? 0;
      cacheTok += resp.usage?.cache_read_input_tokens ?? 0;
      messages.push({ role: "assistant", content: resp.content });

      const text = (resp.content as { type: string; text?: string }[])
        .filter((b) => b.type === "text").map((b) => b.text).join("\n").trim();
      if (text) finalText = text;

      if (resp.stop_reason === "refusal") { finalText = finalText || "I can't help with that request."; break; }
      if (resp.stop_reason !== "tool_use") break;

      const results: Anthropic.Beta.BetaToolResultBlockParam[] = [];
      for (const block of resp.content as { type: string; id: string; name: string; input: Record<string, unknown> }[]) {
        if (block.type !== "tool_use") continue;
        toolCalls++;
        const tool = def.tools.find((t) => t.name === block.name);
        try {
          if (!tool) throw new Error(`unknown tool ${block.name}`);
          const out = await tool.run(block.input || {}, ctx, run);
          results.push({ type: "tool_result", tool_use_id: block.id, content: clip(out) });
        } catch (e) {
          results.push({ type: "tool_result", tool_use_id: block.id, is_error: true, content: `Error: ${(e as Error).message}` });
        }
      }
      messages.push({ role: "user", content: results });
      if (turn === MAX_TURNS - 1) finalText = finalText || "I ran out of steps before finishing. Ask me again with a narrower request.";
    }
    await ctx.db.from("agent_runs").update({
      status: "done", output: finalText.slice(0, 20000), input_tokens: inTok, output_tokens: outTok,
      cache_read_tokens: cacheTok, tool_calls: toolCalls, ended_at: new Date().toISOString(),
    }).eq("id", run.id);
  } catch (e) {
    await ctx.db.from("agent_runs").update({
      status: "error", error: String((e as Error).message).slice(0, 2000), input_tokens: inTok,
      output_tokens: outTok, tool_calls: toolCalls, ended_at: new Date().toISOString(),
    }).eq("id", run.id);
    throw e;
  }
  return { runId: run.id, text: finalText, actions: ctx.actions.slice(before) };
}
