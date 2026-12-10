// Pure policy rules for the Penta agent layer. No imports, so node tests
// can load this file directly (node --experimental-strip-types).
//
// These rules are the LOCKED architectural decisions, in code:
//   #2 no outbound customer touch without Tom's approval in Phase 1
//   #3 shadow mode: log the intended action, take no real action
//   #6 arrival window = scheduled time -60/+60 min
//   #7 STOP list enforced before anything outbound is even queued
//   #8 key/alarm/gate codes never travel through an agent

export type AgentName = "claire" | "scheduling" | "client" | "sales";
export type Mode = "off" | "shadow" | "approval" | "live";
export type ActionStatus =
  | "shadow_logged" | "pending_approval" | "approved" | "rejected"
  | "executed" | "failed" | "blocked" | "expired";

export const AGENT_CAPABILITIES: Record<AgentName, string[]> = {
  claire: ["route", "report"],
  scheduling: ["schedule_suggest", "app_schedule_write", "maidscore_read", "maidscore_write", "gps_timesheet", "card_run"],
  client: ["inbound_triage", "draft_reply", "outbound_sms", "outbound_email", "stop_list_write", "churn_log"],
  sales: ["lead_qualify", "quote_draft", "outbound_sms", "booking_handoff"],
};

export const OUTBOUND_CAPABILITIES = new Set(["outbound_sms", "outbound_email"]);

// Agent-to-agent calls allowed (direct function calls, not through Claire).
// Claire may call every specialist; specialists may hand off to each other;
// nobody calls Claire, and nobody but Claire talks to Tom.
export const ALLOWED_CALLS: Record<AgentName, AgentName[]> = {
  claire: ["scheduling", "client", "sales"],
  scheduling: ["client"],
  client: ["scheduling", "sales"],
  sales: ["scheduling", "client"],
};
export const MAX_CALL_DEPTH = 2;

export function canCall(from: AgentName, to: AgentName, depth: number): boolean {
  return depth < MAX_CALL_DEPTH && (ALLOWED_CALLS[from] || []).includes(to);
}

// Matches text that looks like it carries an actual access code.
const SECRET_CODE_RE =
  /\b(alarm|key\s*code|keycode|lock\s*box|lockbox|keypad|gate\s*code|garage\s*code|door\s*code|passcode|pin|combo|combination)\b[^\n]{0,25}?\d{3,}/i;
export function containsSecretCode(text: string): boolean {
  return SECRET_CODE_RE.test(text || "");
}

export interface Disposition {
  status: ActionStatus;
  reason?: string;
}

export interface DispositionInput {
  agent: AgentName;
  capability: string;
  mode: Mode | undefined;
  texts: string[];           // every free-text field of the action
  suppressed?: boolean;      // recipient on STOP list
  hasExecutor?: boolean;     // a live executor exists for this kind
}

// Decide what happens to an action an agent wants to take.
export function decideDisposition(i: DispositionInput): Disposition {
  if (!(AGENT_CAPABILITIES[i.agent] || []).includes(i.capability)) {
    return { status: "blocked", reason: `${i.agent} has no capability ${i.capability}` };
  }
  if (i.texts.some(containsSecretCode)) {
    return { status: "blocked", reason: "contains what looks like a key/alarm/gate code; codes stay in MaidsCore only" };
  }
  if (OUTBOUND_CAPABILITIES.has(i.capability) && i.suppressed) {
    return { status: "blocked", reason: "recipient is on the STOP list" };
  }
  const mode: Mode = i.mode || "shadow";
  if (mode === "off") return { status: "blocked", reason: `${i.agent}.${i.capability} is turned off` };
  if (mode === "shadow") return { status: "shadow_logged" };
  // Outbound customer messaging is approval-only in Phase 1, whatever the config says.
  if (mode === "approval" || OUTBOUND_CAPABILITIES.has(i.capability)) return { status: "pending_approval" };
  if (!i.hasExecutor) return { status: "pending_approval", reason: "no automatic executor yet; queued for Tom" };
  return { status: "approved" };
}

export interface AgentSettings {
  timezone: string;
  arrival_window_before_min: number;
  arrival_window_after_min: number;
  quiet_hours_start: number;
  quiet_hours_end: number;
  client_text_earliest_hour: number;
  maidscore_blocked_office_ids: string[];
}

export const DEFAULT_SETTINGS: AgentSettings = {
  timezone: "America/New_York",
  arrival_window_before_min: 60,
  arrival_window_after_min: 60,
  quiet_hours_start: 22,
  quiet_hours_end: 7,
  client_text_earliest_hour: 9,
  maidscore_blocked_office_ids: [],
};

export function mergeSettings(raw: unknown): AgentSettings {
  const s = (raw && typeof raw === "object") ? raw as Record<string, unknown> : {};
  const out = { ...DEFAULT_SETTINGS } as Record<string, unknown>;
  for (const k of Object.keys(DEFAULT_SETTINGS)) if (s[k] !== undefined && s[k] !== null) out[k] = s[k];
  return out as unknown as AgentSettings;
}

function fmt12(mins: number): string {
  const m = ((mins % 1440) + 1440) % 1440;
  const h = Math.floor(m / 60), mm = m % 60;
  const ap = h >= 12 ? "PM" : "AM";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return mm === 0 ? `${h12} ${ap}` : `${h12}:${String(mm).padStart(2, "0")} ${ap}`;
}

// "10:30" -> "9:30 AM - 11:30 AM" (canonical 2-hour window, never an exact time)
export function arrivalWindow(scheduled: string, s: AgentSettings = DEFAULT_SETTINGS): string | null {
  const m = /^(\d{1,2}):(\d{2})/.exec(String(scheduled || "").trim());
  if (!m) return null;
  const mins = Number(m[1]) * 60 + Number(m[2]);
  return `${fmt12(mins - s.arrival_window_before_min)} - ${fmt12(mins + s.arrival_window_after_min)}`;
}

// Hour (0-23) of `now` in the tenant's time zone.
export function localHour(now: Date, tz: string): number {
  const h = new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", hourCycle: "h23" }).format(now);
  return Number(h) % 24;
}
export function localDate(now: Date, tz: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

// True when no customer text may go out (quiet hours, or before the
// client-text earliest hour).
export function isQuietForClients(now: Date, s: AgentSettings = DEFAULT_SETTINGS): boolean {
  const h = localHour(now, s.timezone);
  const start = s.quiet_hours_start, end = Math.max(s.quiet_hours_end, s.client_text_earliest_hour);
  return start > end ? (h >= start || h < end) : (h >= start && h < end);
}
