// Tom 2026-12-28: blank schedule cards (no name/address). The clients
// hydrate stopped at Supabase's 1000-row cap. It must read every page.
const fs = require('fs'); const path = require('path'); const assert = require('assert');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const s = html.indexOf('function _doQuery(client) {'); const body = html.slice(s, html.indexOf('waitClient();', s));
let n = 0; const ok = (name, cond) => { assert(cond, name); n++; console.log('  ok  ' + name); };
ok('reads clients page by page', body.includes(".range(from, from + PAGE - 1)") && body.includes('if (got.length < PAGE) break;'));
ok('stable order so pages never skip or repeat', body.includes(".order('id', { ascending: true })"));
ok('still only live clients for this business', body.includes(".eq('business_id', bid)") && body.includes(".is('deleted_at', null)"));
// Run the loop against a fake 2,345-row table.
(async () => {
  const rows = Array.from({ length: 2345 }, (_, i) => ({ id: String(i).padStart(5, '0') }));
  const mk = () => { const st = {}; const q = { select() { return q; }, eq() { return q; }, is() { return q; }, order() { return q; },
    range(a, b) { return Promise.resolve({ data: rows.slice(a, b + 1), error: null }); } }; return q; };
  const loop = body.slice(body.indexOf('q = (async function () {') + 4, body.indexOf('})();', body.indexOf('q = (async function () {')) + 5);
  const client = { from: () => mk() };
  const res = await eval('(function(client, bid){ return ' + loop + ' })')(client, 'b1');
  ok('all 2345 rows load', res.data.length === 2345 && res.data[2344].id === '02344');
  console.log(n + ' passed');
})().catch((e) => { console.error(e); process.exit(1); });
