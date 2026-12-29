// Tom 2026-12-28: a move's remove step saved but its add step timed out,
// leaving the person on no team. The add is retried; if it still fails
// the old row is put back.
const fs = require('fs'); const path = require('path'); const assert = require('assert');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const s = html.indexOf('  async function assign(dateStr, team, employeeId, extra) {');
const e = html.indexOf('\n  async function unassign(', s);
let n = 0; const ok = (name, cond) => { assert(cond, name); n++; console.log('  ok  ' + name); };
function fakeSb(failInserts) {
  const log = []; let inserts = 0;
  const q = (table) => { const st = { op: null, vals: null, filters: [] };
    const b = {
      update(v) { st.op = 'update'; st.vals = v; return b; }, insert(v) { st.op = 'insert'; st.vals = v; return b; },
      eq(k, v) { st.filters.push([k, v]); return b; }, is() { return b; }, in(k, v) { st.filters.push([k, v]); return b; },
      select() { return b; }, maybeSingle() { return b; },
      then(res) { log.push(st);
        if (st.op === 'insert') { inserts++; return res(inserts <= failInserts ? { error: { message: 'timeout' } } : { data: { id: 'new', ...st.vals }, error: null }); }
        if (st.op === 'update' && st.vals.deleted_at) return res({ data: [{ id: 'old1' }], error: null });
        return res({ data: null, error: null }); } };
    return b; };
  return { sb: { from: q }, log };
}
async function run(failInserts) {
  const { sb, log } = fakeSb(failInserts);
  const ctx = { SB: () => sb, _businessId: async () => 'b1', _resolveEmployeeId: async (x) => x, _currentUserId: async () => 'u1',
    _byKey: {}, _cache: [{ date: '2026-12-29', employee_id: 'e1', team: 'B1' }], _rebuildIndex() {}, _notify() {}, setTimeout: (f) => f(), Promise, console };
  const fn = new Function(...Object.keys(ctx), html.slice(s, e) + '\nreturn assign;')(...Object.values(ctx));
  let err = null; try { await fn('2026-12-29', 'S1', 'e1'); } catch (x) { err = x; }
  return { log, err };
}
(async () => {
  let r = await run(1);
  ok('a failed add is retried and the move saves', !r.err && r.log.filter((x) => x.op === 'insert').length === 2);
  r = await run(5);
  const undo = r.log.find((x) => x.op === 'update' && x.vals.deleted_at === null);
  ok('if the add keeps failing, the old team is put back', !!r.err && undo && JSON.stringify(undo.filters).includes('old1'));
  ok('tries the add 3 times before giving up', r.log.filter((x) => x.op === 'insert').length === 3);
  r = await run(0);
  ok('normal move: one remove, one add, nothing put back', !r.err && r.log.length === 2);
  console.log(n + ' passed');
})().catch((x) => { console.error(x); process.exit(1); });
