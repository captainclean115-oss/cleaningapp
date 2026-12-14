// Tom 2026-12-14: staff showing a day off he didn't set (Eunice 12/14,
// written from his iPhone via the Day Off reason sheet). Guard + Undo.
const fs = require('fs'); const path = require('path'); const assert = require('assert'); const vm = require('vm');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
let n = 0; const ok = (name, cond) => { assert(cond, name); n++; console.log('  ok  ' + name); };

ok('reason taps ignored right after the sheet opens', html.includes('if (Date.now() - _openedAt < DAY_OFF_TAP_GUARD_MS) return;') && /var DAY_OFF_TAP_GUARD_MS = 700;/.test(html));
ok('every Day Off save offers Undo', html.includes("if (team === 'OFF') {") && html.includes('_showUndoToast(emp.name + \' marked off '));
ok('previous state captured before the write', html.indexOf('var _undoPrevTeam = typeof dailyAssignments') < html.indexOf('var writePromise = assignEmployee(employeeId, team, dateStr, extra);'));

const s = html.indexOf('async function _undoDayOff('), e = html.indexOf('function openDayOffPicker(employeeId, dateStr) {', s);
(async () => {
  const calls = [];
  const ctx = { console, Promise,
    dailyAssignments: { '2026-12-14_e1': 'OFF' }, dailyAssignmentDetails: { '2026-12-14_e1': { status_type: 'unexcused_absence' } },
    saveDailyAssignments: () => calls.push('save'),
    assignEmployee: async (id, team, d, extra) => calls.push(['assign', id, team, d, extra]),
    window: { PentaAssignments: { unassign: async (d, t, id) => calls.push(['unassign', d, t, id]) } },
    renderTeamManager() {}, recalcTeamTimes() {}, getEmployeeTeam() { return 'B3'; }, _refreshCalIfActive() {}, _hrsMaybeRefreshForDate() {},
    showToast: (m) => calls.push(['toast', m]) };
  vm.createContext(ctx); vm.runInContext(html.slice(s, e), ctx);
  await ctx._undoDayOff('e1', '2026-12-14', undefined, undefined, Promise.resolve());
  ok('undo with no prior override removes the OFF row', calls.some(c => c[0] === 'unassign' && c[2] === 'OFF') && !('2026-12-14_e1' in ctx.dailyAssignments));
  calls.length = 0;
  await ctx._undoDayOff('e1', '2026-12-14', 'B5', undefined, Promise.resolve());
  ok('undo with a prior team puts them back on it', calls.some(c => c[0] === 'assign' && c[2] === 'B5'));
  calls.length = 0;
  await ctx._undoDayOff('e1', '2026-12-14', 'OFF', { status_type: 'vacation' }, Promise.resolve());
  ok('undo restores a previous day-off reason', calls.some(c => c[0] === 'assign' && c[2] === 'OFF' && c[4].status_type === 'vacation'));
  calls.length = 0;
  await ctx._undoDayOff('e1', '2026-12-14', 'B5', undefined, Promise.reject(new Error('x')));
  ok('nothing to undo when the save itself failed', calls.length === 0);
  console.log(n + ' passed');
})().catch(e => { console.error(e); process.exit(1); });
