// as01: a team move replaces whatever row is active on the server for that
// (date, employee), not just the row this device cached. Runs the real
// assign() against a fake Supabase that already has a newer row the
// device doesn't know about.
const fs = require('fs'); const path = require('path');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
let pass = 0, fail = 0;
const check = (n, ok) => { if (ok) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n); } };

const s = html.indexOf('  async function assign(dateStr, team, employeeId, extra) {');
const e = html.indexOf('  // PR #149', s);
check('assign/unassign found', s > 0 && e > s);
const src = html.slice(s, e);

// Server: one active row for Oneida on Dec 11 (M2) the device never saw.
const rows = [{ id: 'old', business_id: 'b', date: '2026-12-11', team: 'M1', employee_id: 'emp', deleted_at: '2026-12-17' },
              { id: 'new', business_id: 'b', date: '2026-12-11', team: 'M2', employee_id: 'emp', deleted_at: null }];
function table() {
  const f = []; let upd = null, ins = null;
  const q = {
    update(v) { upd = v; return q; }, insert(v) { ins = v; return q; },
    eq(k, v) { f.push(r => r[k] === v); return q; }, is(k, v) { f.push(r => r[k] === v); return q; },
    select() { return q; },
    maybeSingle() { return q.then ? q : q; },
    then(res) {
      if (upd) { rows.filter(r => f.every(fn => fn(r))).forEach(r => Object.assign(r, upd)); return res({ error: null }); }
      if (ins) {
        if (rows.some(r => !r.deleted_at && r.date === ins.date && r.employee_id === ins.employee_id)) return res({ error: { code: '23505', message: 'duplicate' } });
        const row = Object.assign({ id: 'x' + rows.length, deleted_at: null }, ins); rows.push(row); return res({ data: row, error: null });
      }
      return res({ data: null, error: null });
    }
  };
  return q;
}
const sb = { from: () => table() };
const ctx = {
  SB: () => sb, _businessId: async () => 'b', _resolveEmployeeId: async () => 'emp', _currentUserId: async () => 'u',
  _cache: [rows[0]], _byKey: { '2026-12-11_emp': rows[0] }, _rebuildIndex() {}, _notify() {}
};
const fn = new Function('ctx', 'with (ctx) { ' + src + ' return { assign: assign, unassign: unassign }; }');
const api = fn(ctx);
(async () => {
  let err = null;
  try { await api.assign('2026-12-11', 'M3', 'emp'); } catch (x) { err = x; }
  const active = rows.filter(r => !r.deleted_at && r.date === '2026-12-11');
  check('move saves even with an out-of-date copy', !err && active.length === 1 && active[0].team === 'M3');
  check('the row the other device made is replaced, not left active', rows.find(r => r.id === 'new').deleted_at);
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
