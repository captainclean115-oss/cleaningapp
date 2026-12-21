// MaidsCore through a cloud browser (Claude browser use toolset).
//
// Week 1 ships the plumbing that must be right before any browser runs:
//   * BrowserDriver: provider-neutral interface the cloud browser plugs into.
//     Browserbase (browserbase.ts) is used when the Supabase secrets
//     BROWSER_PROVIDER=browserbase and BROWSERBASE_API_KEY are set
//     (BROWSERBASE_PROJECT_ID optional).
//   * maidscoreLogin(): the login is done by CODE, never typed by Claude, so
//     the password never enters a prompt, a tool result or a log. One attempt
//     only; a failure blocks further tries and raises an alert for Claire.
//   * BROWSER_TOOLSET: the tools entry for the Claude browser toolset
//     (browser_toolset_20260801), used once a driver exists.
import type { RunContext, ToolDef } from "./framework.ts";
import { BrowserbaseDriver } from "./browserbase.ts";

export const BROWSER_TOOLSET = {
  type: "browser_toolset_20260801",
  // file_upload / javascript_exec / read_console / read_network stay off
  // (default). javascript_exec would run with the logged-in MaidsCore session.
} as const;

export interface BrowserDriver {
  // Fill the login form and submit. Returns ok=false with a short reason
  // (no secrets) when MaidsCore rejects the login.
  // attempted=false: nothing was submitted to MaidsCore (cloud browser
  // problem, page didn't load). That doesn't use up the one login try.
  login(url: string, username: string, password: string): Promise<{ ok: boolean; error?: string; attempted?: boolean }>;
  // Execute one browser toolset member call (navigate, read_page, left_click, ...).
  run(member: string, input: Record<string, unknown>): Promise<{ content: unknown[]; isError?: boolean }>;
  close(): Promise<void>;
}

// Hosts the browser may visit. Enforced again in the driver's navigate handler.
export function maidscoreHostAllowed(url: string, loginUrl: string): boolean {
  try {
    const u = new URL(/^[a-z]+:/i.test(url) ? url : `https://${url}`);
    if (u.protocol !== "https:") return false;
    const base = new URL(loginUrl).hostname.split(".").slice(-2).join(".");
    return u.hostname === base || u.hostname.endsWith(`.${base}`);
  } catch {
    return false;
  }
}

export function getDriver(): BrowserDriver | null {
  const provider = Deno.env.get("BROWSER_PROVIDER");
  if (!provider) return null;
  if (provider === "browserbase") {
    const key = Deno.env.get("BROWSERBASE_API_KEY");
    if (!key) return null;
    return new BrowserbaseDriver(key, Deno.env.get("BROWSERBASE_PROJECT_ID") || null);
  }
  return null;
}

export async function maidscoreLogin(ctx: RunContext, driver: BrowserDriver): Promise<{ ok: boolean; reason?: string }> {
  const { data, error } = await ctx.db.rpc("agent_get_maidscore_login", { p_business_id: ctx.businessId });
  if (error) return { ok: false, reason: "could not read login" };
  // deno-lint-ignore no-explicit-any
  const cred = data as any;
  if (!cred?.ok) return { ok: false, reason: cred?.reason || "not_configured" };
  let res: { ok: boolean; error?: string; attempted?: boolean };
  try {
    res = await driver.login(cred.login_url, cred.username, cred.password);
  } catch (e) {
    res = { ok: false, error: (e as Error).message };
  }
  // Scrub anything that might echo the password back.
  const err = (res.error || "").split(String(cred.password)).join("[redacted]").slice(0, 300);
  if (!res.ok && res.attempted === false) {
    console.error("[penta-agents] cloud browser problem before login:", err);
    return { ok: false, reason: "cloud_browser_error" };
  }
  await ctx.db.rpc("agent_record_maidscore_login", { p_business_id: ctx.businessId, p_ok: res.ok, p_error: res.ok ? null : err || "login rejected" });
  return res.ok ? { ok: true } : { ok: false, reason: "login_failed" };
}

export const maidscoreStatusTool: ToolDef = {
  name: "get_maidscore_status",
  description: "Whether the MaidsCore login is set up, working, blocked after a failure, or expiring, and whether the cloud browser is connected yet.",
  input_schema: { type: "object", additionalProperties: false, properties: {} },
  run: async (_i, ctx) => {
    const { data, error } = await ctx.db.rpc("get_maidscore_status", { p_business_id: ctx.businessId });
    if (error) throw new Error(error.message);
    return {
      ...(data as Record<string, unknown>),
      cloud_browser_connected: getDriver() !== null,
      blocked_office_ids: ctx.settings.maidscore_blocked_office_ids,
      note: getDriver() ? undefined : "The cloud browser is not connected yet (Browserbase keys not saved). MaidsCore reads and writes are proposals only.",
    };
  },
};
