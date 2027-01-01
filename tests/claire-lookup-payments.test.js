// Tom 2027-01-01: Claire could only see balances, not whether a check came in.
const fs = require('fs'); const path = require('path'); const assert = require('assert'); const vm = require('vm');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
let n = 0; const ok = (name, cond) => { assert(cond, name); n++; console.log('  ok  ' + name); };
ok('Claire has a lookup_payments tool', html.includes("{ name: 'lookup_payments', description:"));
ok('it is read-only (no approval needed) and answers back', html.includes('lookup_payments:               { gate: false },') && /locate_team: 1, lookup_payments: 1/.test(html));
ok('payment detail is not saved in chat history', /get_revenue: 1, lookup_payments: 1\n\};/.test(html));
const s = html.indexOf('async function _claireLookupPayments('); const e = html.indexOf('\nasync function _executeClaireToolCallInner(', s);
const rows = [{ id: 'p1', job_id: 'j-old', amount: '189.00', method: 'check', check_number: '1042', review_status: 'matched', voided: false, created_at: '2026-11-02T15:00:00Z' },
              { id: 'p2', job_id: 'j2', amount: '50.00', method: 'cash', review_status: 'needs_review', voided: true, created_at: '2026-12-01T15:00:00Z' }];
const q = () => { const b = { select() { return b; }, eq() { return b; }, order() { return b; }, in() { return Promise.resolve({ data: [{ id: 'j-old', date: '2026-10-30' }] }); }, limit() { return Promise.resolve({ data: rows, error: null }); } }; return b; };
const clients = [{ id: 'EXT1', uuid: 'U1', fn: 'Pat', ln: 'Example', city: 'Town' }, { id: 'EXT2', uuid: 'U2', fn: 'Pat', ln: 'Other', city: 'Town' }];
const ctx = { JSON, Number, String, window: { supabaseClient: { from: q } }, PentaTenant: { current: () => 'b1' },
  jobs: [{ id: 'j2', date: '2026-12-01', clientId: 'EXT1', price: 50 }],
  findClientWithSuggestions: (qq) => { const m = clients.filter((c) => (c.fn + ' ' + c.ln).toLowerCase().includes(qq.toLowerCase())); return { matches: m, suggestions: [] }; } };
ctx.window.PentaTenant = ctx.PentaTenant;
vm.createContext(ctx); vm.runInContext(html.slice(s, e), ctx);
(async () => {
  const amb = JSON.parse(await ctx._claireLookupPayments({ client: 'Pat' }));
  ok('two Pats: asks which one', amb.error === 'ambiguous_client' && amb.candidates.length === 2);
  ctx.jobs.push({ id: 'j-old', date: '2026-10-30', clientId: 'EXT1', price: 189 });
  const r = JSON.parse(await ctx._claireLookupPayments({ client: 'Pat Example', clean_date: '2026-10-30' }));
  ok('lists the check with number and the clean it paid for', r.payments[0].check_number === '1042' && r.payments[0].for_cleans[0] === '2026-10-30' && r.payments[0].amount === 189);
  ok('voided payments are marked voided', r.payments[1].status === 'voided');
  ok('answers whether the 10/30 clean was paid', r.clean_on_date[0].payment_recorded === true && r.clean_on_date[0].price === 189);
  ok('says older MaidsCore-only payments are not here', /MaidsCore/.test(r.note));
  const none = JSON.parse(await ctx._claireLookupPayments({ client: 'Pat Example', clean_date: '2026-10-31' }));
  ok('no clean that day is said plainly', /No clean for Pat Example on 2026-10-31/.test(none.clean_on_date));
  console.log(n + ' passed');
})().catch((x) => { console.error(x); process.exit(1); });
