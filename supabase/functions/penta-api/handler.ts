// penta-api request handling (shape checks, key header, batching). See index.ts.
const MAX_CALLS = 25;
const MAX_BODY = 64 * 1024;
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });

export function keyFrom(req: Request): string {
  const auth = req.headers.get("authorization") || "";
  const m = auth.match(/^Bearer\s+(\S+)$/i);
  return (m ? m[1] : (req.headers.get("x-api-key") || "")).trim();
}

export type Call = { action: string; args: Record<string, unknown> };
export function callsFrom(body: unknown): Call[] | string {
  if (!body || typeof body !== "object" || Array.isArray(body)) return "Send a JSON object";
  const b = body as Record<string, unknown>;
  const list = Array.isArray(b.calls) ? b.calls : [b];
  if (list.length === 0) return "calls is empty";
  if (list.length > MAX_CALLS) return `At most ${MAX_CALLS} calls at once`;
  const out: Call[] = [];
  for (const c of list) {
    if (!c || typeof c !== "object" || Array.isArray(c)) return "Each call must be a JSON object";
    const { action, ...args } = c as Record<string, unknown>;
    if (typeof action !== "string" || !/^[a-z_]{2,40}$/.test(action)) return 'Each call needs "action", e.g. "get_day"';
    out.push({ action, args });
  }
  return out;
}

export async function handle(req: Request, rpc: (key: string, c: Call) => Promise<{ data: unknown; error: { message: string } | null }>): Promise<Response> {
  if (req.method !== "POST") return json(405, { ok: false, error: 'POST JSON like {"action":"help"} with Authorization: Bearer <key>' });
  const key = keyFrom(req);
  if (!key) return json(401, { ok: false, error: "Missing Authorization: Bearer <key>" });
  const raw = await req.text();
  if (raw.length > MAX_BODY) return json(413, { ok: false, error: "Request too large" });
  let body: unknown;
  try { body = JSON.parse(raw); } catch { return json(400, { ok: false, error: "Body is not valid JSON" }); }
  const calls = callsFrom(body);
  if (typeof calls === "string") return json(400, { ok: false, error: calls });

  const results: unknown[] = [];
  for (const c of calls) {
    const { data, error } = await rpc(key, c);
    if (error) {
      const msg = error.message || "";
      if (/Invalid API key/.test(msg)) return json(401, { ok: false, error: "Invalid API key" });
      if (/Too many calls/.test(msg)) return json(429, { ok: false, error: msg, done: results });
      console.error("penta-api", c.action, msg);
      results.push({ ok: false, error: "Penta could not do that right now. Try again." });
      continue;
    }
    results.push(data);
  }
  const single = !Array.isArray((body as Record<string, unknown>).calls);
  return json(200, single ? results[0] : { ok: results.every((r) => (r as { ok?: boolean })?.ok), results });
}
