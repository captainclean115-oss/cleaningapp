// read-payment-photo: what Claire is asked to read from the photo, and the
// rules that decide "matches the clean" vs "flag it for a manager".
// No imports so tests can load it directly (tests/read-payment-photo.test.js).

export const SYSTEM_PROMPT = `You read one photo a house cleaner took when a client paid them: a paper check, or cash.
Report only what you can actually see. If something is blurry, cut off or covered, say so and leave that field null; never guess.

For a check:
- amount: the number in the dollar box.
- amount_words_match: true if the amount written in words agrees with the dollar box, false if not, null if you can't read the words.
- check_date: the date written on the check, as YYYY-MM-DD.
- payer_name: the name(s) printed in the top-left corner (the account holder). If none is printed, the signature if readable.
- pay_to: what is written on the "Pay to the order of" line.
- check_number: the check number printed at the top right.
- signed: whether the signature line is signed.
Never include the routing number, the account number, or the long line of numbers at the bottom of the check, in any field.

For cash:
- amount: the total of all the bills and coins you can see. Only count money that is clearly visible; if bills overlap so you can't count them, set readable false.
- leave the check-only fields null.

kind: "check", "cash", or "unclear" (not a payment, or can't tell).
readable: false if the photo is too dark, blurry or cut off to read the amount.
confidence: "high" only if you are sure of the amount (and, for a check, the date and name).
problems: short plain notes about anything odd (a crossed-out amount, "VOID", a torn check, a different amount in words, money you couldn't count). Empty if nothing.`;

export const READ_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["kind", "readable", "confidence", "amount", "amount_words_match", "check_date", "payer_name", "pay_to", "check_number", "signed", "problems"],
  properties: {
    kind: { type: "string", enum: ["check", "cash", "unclear"] },
    readable: { type: "boolean" },
    confidence: { type: "string", enum: ["high", "medium", "low"] },
    amount: { type: ["number", "null"] },
    amount_words_match: { type: ["boolean", "null"] },
    check_date: { type: ["string", "null"] },
    payer_name: { type: ["string", "null"] },
    pay_to: { type: ["string", "null"] },
    check_number: { type: ["string", "null"] },
    signed: { type: ["boolean", "null"] },
    problems: { type: "array", items: { type: "string" } },
  },
};

export interface PhotoRead {
  kind: "check" | "cash" | "unclear";
  readable: boolean;
  confidence: "high" | "medium" | "low";
  amount: number | null;
  amount_words_match: boolean | null;
  check_date: string | null;
  payer_name: string | null;
  pay_to: string | null;
  check_number: string | null;
  signed: boolean | null;
  problems: string[];
}

export interface Expected {
  price: number | null;          // jobs.price for this clean
  firstName: string | null;      // client
  lastName: string | null;
  today: string;                 // YYYY-MM-DD in the business's time zone
}

export const STALE_DAYS = 60;

const money = (n: number) => "$" + n.toFixed(2);
const letters = (s: string | null) => String(s || "").toLowerCase().normalize("NFD").replace(/[^a-z]/g, "");
const daysBetween = (a: string, b: string) => Math.round((Date.parse(a + "T00:00:00Z") - Date.parse(b + "T00:00:00Z")) / 86400000);

// Cleans up what the model returned (it should already fit the schema).
export function cleanRead(raw: Record<string, unknown>): PhotoRead {
  const str = (v: unknown, max = 80) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);
  const amt = typeof raw.amount === "number" && Number.isFinite(raw.amount) && raw.amount > 0 && raw.amount < 100000
    ? Math.round(raw.amount * 100) / 100 : null;
  const date = str(raw.check_date, 10);
  // A check number is short. Anything long is the bank line: drop it.
  const num = str(raw.check_number, 20);
  return {
    kind: raw.kind === "check" || raw.kind === "cash" ? raw.kind : "unclear",
    readable: raw.readable === true,
    confidence: raw.confidence === "high" || raw.confidence === "medium" ? raw.confidence : "low",
    amount: amt,
    amount_words_match: typeof raw.amount_words_match === "boolean" ? raw.amount_words_match : null,
    check_date: date && /^\d{4}-\d{2}-\d{2}$/.test(date) && !isNaN(Date.parse(date)) ? date : null,
    payer_name: str(raw.payer_name),
    pay_to: str(raw.pay_to),
    check_number: num && /^\d{1,8}$/.test(num.replace(/\s/g, "")) ? num.replace(/\s/g, "") : null,
    signed: typeof raw.signed === "boolean" ? raw.signed : null,
    problems: Array.isArray(raw.problems) ? raw.problems.filter((p) => typeof p === "string" && p.trim()).map((p) => (p as string).trim().slice(0, 160)).slice(0, 5) : [],
  };
}

// matched only if everything lines up; otherwise the reasons a manager sees.
export function decide(r: PhotoRead, e: Expected): { status: "matched" | "needs_review"; reasons: string[] } {
  const reasons: string[] = [];
  if (r.kind === "unclear") reasons.push("Claire couldn't tell if the photo shows a check or cash.");
  if (!r.readable || r.amount == null) reasons.push("Claire couldn't read the amount from the photo.");
  else if (r.confidence !== "high") reasons.push("Claire wasn't sure she read it right.");

  if (e.price == null || !(e.price > 0)) reasons.push("This clean has no price in Penta to compare with.");
  else if (r.amount != null && Math.abs(r.amount - e.price) > 0.005) {
    reasons.push(`Amount ${r.kind === "check" ? "on the check" : "counted"} is ${money(r.amount)}; the clean is ${money(e.price)}.`);
  }

  if (r.kind === "check") {
    if (r.amount_words_match === false) reasons.push("The amount in words doesn't match the number on the check.");
    if (r.signed === false) reasons.push("The check isn't signed.");
    if (!r.check_date) reasons.push("Claire couldn't read the date on the check.");
    else {
      const d = daysBetween(r.check_date, e.today);
      if (d > 0) reasons.push(`The check is dated ${r.check_date}, after today (post-dated).`);
      else if (d < -STALE_DAYS) reasons.push(`The check is dated ${r.check_date}, more than ${STALE_DAYS} days ago.`);
    }
    const last = letters(e.lastName);
    const payer = letters(r.payer_name);
    if (!payer) reasons.push("Claire couldn't read the name on the check.");
    else if (!last || !payer.includes(last)) {
      const who = [e.firstName, e.lastName].filter(Boolean).join(" ") || "the client";
      reasons.push(`Name on the check (${r.payer_name}) doesn't match ${who}.`);
    }
  }
  for (const p of r.problems) reasons.push("Claire noticed: " + p);
  return { status: reasons.length ? "needs_review" : "matched", reasons };
}

export function confidenceNumber(c: PhotoRead["confidence"]): number {
  return c === "high" ? 0.95 : c === "medium" ? 0.7 : 0.4;
}

// ── Manager scan: which clean is this check for? ──
export interface ClientLite { id: string; external_id: string | null; first_name: string | null; last_name: string | null }
// jobs.client_id is the client's external_id. paid = already has a live payment.
export interface JobLite { id: string; client_id: string | null; date: string; time: string | null; price: number | null; paid: boolean }
export interface Pick { client: ClientLite; job: JobLite }

// 2 = first and last name on the check, 1 = last name only, 0 = no.
export function nameScore(payer: string | null, c: ClientLite): number {
  const p = letters(payer), last = letters(c.last_name), first = letters(c.first_name);
  if (!p || last.length < 2 || !p.includes(last)) return 0;
  return first.length >= 2 && p.includes(first) ? 2 : 1;
}

const sameMoney = (a: number | null, b: number | null) => a != null && b != null && Math.abs(a - b) < 0.005;
const newestFirst = (a: JobLite, b: JobLite) => (b.date + (b.time || "")).localeCompare(a.date + (a.time || ""));

// pick: the one clean Claire is sure about (or the only client the name
// fits); candidates: cleans to choose from when she can't tell.
export function pickClean(r: PhotoRead, clients: ClientLite[], jobs: JobLite[], today: string):
  { pick: Pick | null; candidates: Pick[] } {
  const byExt = new Map<string, ClientLite>();
  for (const c of clients) if (c.external_id) byExt.set(c.external_id, c);
  const open = jobs.filter((j) => !j.paid && j.client_id && byExt.has(j.client_id) && daysBetween(j.date, today) <= 1).sort(newestFirst);
  const asPick = (j: JobLite): Pick => ({ client: byExt.get(j.client_id!)!, job: j });

  let named: ClientLite[] = [];
  if (r.kind === "check" && r.payer_name) {
    const scored = clients.map((c) => ({ c, s: nameScore(r.payer_name, c) })).filter((x) => x.s > 0);
    const best = Math.max(0, ...scored.map((x) => x.s));
    named = scored.filter((x) => x.s === best).map((x) => x.c);
  }
  // The check is usually dated on or near the day of the clean, but not
  // always the same day: closest to the check date first, then newest.
  const ref = r.check_date && daysBetween(r.check_date, today) <= 1 ? r.check_date : today;
  const closest = (list: JobLite[]) => list.slice().sort((a, b) =>
    Math.abs(daysBetween(a.date, ref)) - Math.abs(daysBetween(b.date, ref)) || newestFirst(a, b));
  if (named.length) {
    const ids = new Set(named.map((c) => c.external_id));
    const theirs = closest(open.filter((j) => ids.has(j.client_id)));
    const priced = theirs.filter((j) => sameMoney(j.price, r.amount));
    if (priced.length && new Set(priced.map((j) => j.client_id)).size === 1) return { pick: asPick(priced[0]), candidates: [] };
    if (named.length === 1 && theirs.length) return { pick: asPick(theirs[0]), candidates: [] };
    return { pick: null, candidates: (priced.length ? priced : theirs).slice(0, 6).map(asPick) };
  }
  const near = closest(open.filter((j) => sameMoney(j.price, r.amount) && Math.abs(daysBetween(j.date, ref)) <= 14));
  return { pick: null, candidates: near.slice(0, 6).map(asPick) };
}

// ── Already logged? ──
export interface PaymentLite { id: string; client_id: string; job_id: string | null; amount: number; method: string; check_number: string | null; check_date: string | null }

export function findDuplicate(r: PhotoRead, clientId: string | null, jobId: string | null, existing: PaymentLite[]): PaymentLite | null {
  for (const e of existing) {
    const amountOk = r.amount == null || sameMoney(Number(e.amount), r.amount);
    if (r.kind === "check" && e.method === "check") {
      if (r.check_number && e.check_number && r.check_number === e.check_number && amountOk && (!clientId || e.client_id === clientId)) return e;
      if ((!r.check_number || !e.check_number) && clientId && e.client_id === clientId && r.check_date && e.check_date === r.check_date && r.amount != null && amountOk) return e;
    }
    if (r.kind === "cash" && e.method === "cash" && jobId && e.job_id === jobId && r.amount != null && amountOk) return e;
  }
  return null;
}
