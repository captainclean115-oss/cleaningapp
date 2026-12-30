// Tom 2026-12-30: M3 12/28 end set to 1:56 PM, but a car stop after 1:56
// still counted as lunch (95m). Stops outside Start-End show, never count.
const fs = require('fs'); const path = require('path'); const assert = require('assert'); const vm = require('vm');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const grab = (sig) => { const s = html.indexOf(sig); let d = 0, i = html.indexOf('{', s); for (; i < html.length; i++) { if (html[i] === '{') d++; else if (html[i] === '}' && --d === 0) break; } return html.slice(s, i + 1); };
let n = 0; const ok = (name, cond) => { assert(cond, name); n++; console.log('  ok  ' + name); };
const fields = { 'team-hours-start': { value: '09:14' }, 'team-hours-end': { value: '13:56' }, 'team-hours-lunch': { value: '95' } };
const ctx = { console, Date, Intl, jobs: [], document: { getElementById: (id) => fields[id] || null },
  window: {}, _pentaBusinessTimezone: () => 'America/New_York',
  isDepotAddress: () => false, isDepotPoint: () => false, matchStopToClientGeo: () => null };
vm.createContext(ctx);
['function _bizWallClockToUtc(', 'function _detectDayLunch(', 'function _teamHoursEnteredWindow(', 'function _teamHoursLunchInWindow('].forEach((f) => vm.runInContext(grab(f), ctx));
// 12/28 EST = UTC-5. Lunch stop 12:00-12:30; personal stop 14:30-15:35 (after 1:56).
const T = (h, m) => new Date(Date.UTC(2026, 11, 28, h + 5, m)).toISOString();
const trips = [
  { start: T(9, 14), stop: T(9, 40) }, { start: T(11, 50), stop: T(12, 0) }, { start: T(12, 30), stop: T(12, 45) },
  { start: T(13, 40), stop: T(13, 56) }, { start: T(14, 20), stop: T(14, 30) }, { start: T(15, 35), stop: T(15, 50) },
].map((t) => ({ ...t, stopAddress: 'somewhere', stopPoint: { x: 0, y: 0 } }));
// The middle trips' stop durations: 9:40->11:50 (130m, too long), 12:00->12:30 (30m lunch), 12:45->13:40 (55m, would count),
// 13:56->14:20 (24m), 14:30->15:35 (65m too long). Mark the client-house ones as matched by address.
ctx.matchStopToClientGeo = (lat, lng, addr) => (addr === 'client' ? { name: 'c' } : null);
trips[2].stopAddress = 'client';
const win = ctx._teamHoursLunchInWindow({ trips }, 'M3', '2026-12-28');
ok('only the lunch inside 9:14-1:56 counts (30m), not the 1:56-2:20 stop', win === 30);
fields['team-hours-end'].value = '15:00';
ok('with a later end time the 2:00 stop counts too', ctx._teamHoursLunchInWindow({ trips }, 'M3', '2026-12-28') === 54);
ok('stops after End are labeled and not lunch', html.includes("const _outsideHours = !!(s.inTime && ((ctx.workEnd && s.inTime >= ctx.workEnd)") && html.includes('work hours — not counted'));
ok('changing Start or End redoes lunch', (html.match(/;_teamHoursTimesChanged\(\)"/g) || []).length === 2);
ok('a lunch Tom types himself is kept', grab('function _teamHoursTimesChanged(').includes("if (overlay.dataset.lunchEdited === 'true') return;"));
ok('opening with saved hours rechecks lunch once GPS loads', html.includes("if (overlay._hoursPrefillKind !== 'mixed') _teamHoursTimesChanged();"));
console.log(n + ' passed');
