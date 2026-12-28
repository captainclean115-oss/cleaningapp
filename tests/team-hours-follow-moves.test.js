// Tom 2026-12-28: moving someone onto a team for a day gives them that
// team's saved hours; moving them off removes the old team's hours.
const fs = require('fs'); const path = require('path'); const assert = require('assert'); const vm = require('vm');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const s = html.indexOf('async function _syncTeamHoursOnMove('); const e = html.indexOf('\n}\n', s) + 3;
let n = 0; const ok = (name, cond) => { assert(cond, name); n++; console.log('  ok  ' + name); };
ok('assignEmployee runs the sync after a saved move', /await window\.PentaAssignments\.assign\([\s\S]*?await _syncTeamHoursOnMove\(employeeId, _prevTeamForHours, team, dateStr\)/.test(html));
function setup(ov, teams) {
  const store = Object.assign({}, ov); const calls = [];
  const ctx = { console,
    window: { PentaHourOverrides: { isReady: () => true } },
    getEmpHours: (id) => store[id] || null,
    saveEmpHours: async (id, d, data) => { calls.push(['save', id, data]); store[id] = data; },
    clearEmpHours: async (id) => { calls.push(['clear', id]); delete store[id]; },
    getTeamEmployees: (t) => (teams[t] || []).map((id) => ({ id })),
    _hrsMaybeRefreshForDate: () => calls.push(['refresh']) };
  vm.createContext(ctx); vm.runInContext(html.slice(s, e), ctx);
  return { ctx, store, calls };
}
const B1 = { start: '09:12', end: '14:04', lunch: 0, hours: 4.9, team: 'B1' };
(async () => {
  let t = setup({ k: B1, v: B1 }, { B1: ['k', 'v', 'a'] });
  await t.ctx._syncTeamHoursOnMove('a', 'B5', 'B1', '2026-12-17');
  ok('joining a team copies its saved hours', t.store.a && t.store.a.start === '09:12' && t.store.a.team === 'B1');
  t = setup({ k: B1, v: { ...B1, lunch: 20 } }, { B1: ['k', 'v', 'a'] });
  await t.ctx._syncTeamHoursOnMove('a', 'B5', 'B1', '2026-12-17');
  ok('no copy when the team has different hours', !t.store.a);
  t = setup({ k: B1 }, { B1: ['k', 'v', 'a'] });
  await t.ctx._syncTeamHoursOnMove('a', 'B5', 'B1', '2026-12-17');
  ok('no copy when only some teammates have hours', !t.store.a);
  t = setup({ a: B1 }, {});
  await t.ctx._syncTeamHoursOnMove('a', 'B1', 'OFF', '2026-12-17');
  ok('marked off removes the old team hours', !t.store.a && t.calls[0][0] === 'clear');
  t = setup({ a: B1, x: { ...B1, team: 'S1', start: '08:00' } }, { S1: ['x', 'a'] });
  await t.ctx._syncTeamHoursOnMove('a', 'B1', 'S1', '2026-12-17');
  ok('switching teams swaps to the new team hours', t.store.a.team === 'S1' && t.store.a.start === '08:00');
  t = setup({ a: { ...B1, team: null } }, {});
  await t.ctx._syncTeamHoursOnMove('a', 'B1', 'OFF', '2026-12-17');
  ok('hours with no team are left alone', !!t.store.a);
  t = setup({ a: B1 }, { B1: ['a'] });
  await t.ctx._syncTeamHoursOnMove('a', 'B1', 'B1', '2026-12-17');
  ok('same team: nothing changes', t.calls.length === 0);
  console.log(n + ' passed');
})().catch((err) => { console.error(err); process.exit(1); });
