// Move safeguard: warns before a move breaks a client's preferred
// team/time/day or changes a time she was already told.
// Run with: node tests/move-guard.test.js
const fs = require('fs');
const vm = require('vm');
const path = require('path');
const src = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
let pass = 0, fail = 0;
function check(label, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (ok) { pass++; console.log('  ok   ' + label); }
  else { fail++; console.log('  FAIL ' + label + ' -- expected ' + JSON.stringify(expected) + ', got ' + JSON.stringify(actual)); }
}
const s = src.indexOf('window.PentaMoveGuard = (function () {');
const e = src.indexOf('async function saveJob() {', s);
check('module present', s > -1 && e > s, true);
const mod = src.slice(s, e);

// Structural guarantees.
check('drag hook runs before saving', /Move safeguard: check the client's preferences[\s\S]{0,1600}var _movedTeam = _dragJob\.team;[\s\S]{0,200}saveJobs\(\);/.test(src), true);
check('drag cancel restores the original slot', /_gDecision\.action === 'cancel'\) \{\n\s*_gJob\.team = _dragOrigTeam; _gJob\.time = _dragOrigTime;/.test(src), true);
check('edit form hook returns without saving on cancel', /if \(_gRes\.action === 'cancel'\) return; \/\/ keep the form open/.test(src), true);
check('texting goes through _sendSMS (STOP list) only after Send', /data-send[\s\S]*await _sendSMS\(client\.ph, txt/.test(mod) && !/_sendSMS\(/.test(mod.split('function openText')[0]), true);
check('no direct job writes inside the module (only the break log insert)', /_pentaJobWrite|\.update\(|\.rpc\(/.test(mod) || (mod.match(/\.insert\(/g) || []).length !== 1 || !/from\('schedule_pref_breaks'\)\.insert\(/.test(mod), false);
check('fails open (never blocks a move on an error)', /review failed; not blocking the move[\s\S]{0,60}action: 'proceed'/.test(mod), true);

const ctx = { window: {}, console, document: {}, setTimeout, Promise, Date };
ctx.prefDayParse = (s) => String(s || '').split(',').filter(Boolean);
ctx.prefTimeLabel = (v) => ({ morning: 'Morning', '9_to_12': '9am–12pm' }[v] || v);
ctx.prefTimeExactRange = () => null;
vm.createContext(ctx);
vm.runInContext(mod, ctx);
const G = ctx.window.PentaMoveGuard;

// 2026-12-15 is a Tuesday.
const works = { 'B3|2026-12-15': true, 'B3|2026-12-16': true, 'B1|2026-12-15': true };
const c = (o) => Object.assign({ fn: 'Ann', ln: 'Lee', pref_team_is_hard: false, pref_time_is_hard: false, pref_day_is_hard: false }, o);
const cx = (team) => ({ prefTeamName: team, todayIso: '2026-12-12', teamWorks: (t, d) => !!works[t + '|' + d] });

// Moved off her team (B3 works today) -> suggest putting her back on B3.
let r = G.evaluate({ team: 'B1', time: '10:00', date: '2026-12-15' }, { team: 'B3', time: '10:00', date: '2026-12-15' }, c({ pref_team_id: 'x' }), cx('B3'));
check('team issue flagged', r.issues.map(i => i.kind), ['team']);
check('suggest her team same day', r.suggestions[0] && r.suggestions[0].patch, { team: 'B3', time: '10:00', flexible: false });

// Her team is off today -> suggest the nearest day on her day+team.
r = G.evaluate({ team: 'B1', time: '10:00', date: '2026-12-17' }, { team: 'B3', time: '10:00', date: '2026-12-17' }, c({ pref_team_id: 'x', pref_day: 'wed' }), cx('B3'));
check('suggest moving to her day with her team', r.suggestions.map(x => x.patch.date), ['2026-12-16']);

// Time outside her window -> snap to the window.
r = G.evaluate({ team: 'B3', time: '13:30', date: '2026-12-15' }, { team: 'B3', time: '09:00', date: '2026-12-15' }, c({ pref_time: '9_to_12', pref_time_is_hard: true }), cx(null));
check('time issue flagged as strict', r.issues.map(i => [i.kind, i.hard]), [['time', true]]);
check('suggest a time in her window', r.suggestions[0].patch.time, '12:00');

// Moving within her preferences -> nothing to warn about.
r = G.evaluate({ team: 'B3', time: '10:30', date: '2026-12-15' }, { team: 'B3', time: '09:00', date: '2026-12-15' }, c({ pref_team_id: 'x', pref_time: 'morning' }), cx('B3'));
check('clean move: no issues', r.issues.length, 0);

// Already told the time by the office.
const now = new Date();
const recs = [
  { direction: 'Outbound', to: [{ phoneNumber: '+17815551234' }], creationTime: new Date(now - 2 * 864e5).toISOString(), subject: 'Hi Ann, we will arrive between 9-11am Tuesday' },
  { direction: 'Outbound', to: [{ phoneNumber: '+17815551234' }], creationTime: new Date(now - 30 * 864e5).toISOString(), subject: 'See you at 10am' },
  { direction: 'Inbound', from: { phoneNumber: '+17815551234' }, to: [{ phoneNumber: '+17815550000' }], creationTime: new Date(now - 864e5).toISOString(), subject: 'ok 10am' },
];
const hit = G._findOfficeNotice(recs, '781-555-1234', '2026-12-15', now);
check('finds the recent office text with a time', hit && hit.subject.slice(0, 6), 'Hi Ann');
check('ignores old texts and other numbers', G._findOfficeNotice(recs, '617-555-0000', '2026-12-15', now), null);
check('ask-text uses a ±1h arrival window', /arrival between 9am–11am/.test(G._askText({ fn: 'Ann' }, { date: '2026-12-15', time: '10:00' })), true);

// ---- Every other way a cleaning gets moved (part 2) ----
const nudge = src.slice(src.indexOf('async function nudgeJobTime('), src.indexOf('function _renderJobCardContent('));
check('+/-15 buttons ask before writing', /PentaMoveGuard\.review\([\s\S]*onlyNew: true[\s\S]*if \(_nRes\.action === 'cancel'\) return;[\s\S]*_pentaJobWrite/.test(nudge) && nudge.indexOf('PentaMoveGuard') < nudge.indexOf("_pentaJobWrite('update', { id: jobId, patch: { time: j.time"), true);
const claire = src.slice(src.indexOf("} else if (name === 'move_clean') {"), src.indexOf("} else if (name === 'employee_day_off') {"));
check('Claire move asks before changing the job', claire.indexOf('PentaMoveGuard.review') > -1 && claire.indexOf('PentaMoveGuard.review') < claire.indexOf('job2.date = toDate'), true);
check('Claire cancel leaves it and tells you', /_cgRes\.action === 'cancel'[\s\S]{0,300}where it was[\s\S]{0,200}return;/.test(claire), true);
const _fs = src.indexOf('async function _executeFormSuggestion(');
const form = src.slice(_fs, src.indexOf('\nfunction getEmployeeTeam(', _fs));
check('coverage moves reviewed as a batch first', form.indexOf('reviewBatch') > -1 && form.indexOf('reviewBatch') < form.indexOf('j.team = mv.to_team'), true);
const reas = src.slice(src.indexOf('async function reassignClientTeamGoingForward('), src.indexOf('async function saveClientEdit('));
check('profile team change reviewed before any write', reas.indexOf('reviewBatch') > -1 && reas.indexOf('reviewBatch') < reas.indexOf("PentaClients.setField(clientId, 'team'"), true);
check('profile team change cancel writes nothing', /_rgRes\.action === 'cancel'[\s\S]{0,200}return \{ touchedCount: 0, cancelled: true \}/.test(reas), true);
const recalc = src.slice(src.indexOf('async function recalcTeamTimes('), src.indexOf('// ── SCHEDULE MAP ──'));
check('auto-shifted times trigger a heads-up (both passes)', (recalc.match(/_mgAfterShift\(\);/g) || []).length, 2);

// reviewBatch / afterShift behaviour (no document needed when nothing is wrong).
ctx.PentaClients = { getClient: (id) => ({ a: c({ id: 'a', pref_time: '9_to_12' }), b: c({ id: 'b', fn: 'Bo' }) }[id]) };
ctx.jobs = [];
(async () => {
  const okRes = await G.reviewBatch([{ job: { id: 1, clientId: 'b', team: 'B1', time: '10:00', date: '2026-12-15' }, orig: { team: 'B3', time: '10:00', date: '2026-12-15' } }], 't');
  check('batch with no preference problems just proceeds', okRes.action, 'proceed');
  let shown = null;
  ctx.document = { getElementById: () => null, createElement: () => ({ style: {}, addEventListener() {}, set innerHTML(h) { shown = h; } }), body: { appendChild() {} } };
  await G.afterShift([{ job: { id: 2, clientId: 'b', team: 'B1', time: '13:00', date: '2099-01-01' }, origTime: '12:00' }]);
  check('shift with no window and no notice: no sheet', shown, null);
  await G.afterShift([{ job: { id: 3, clientId: 'a', team: 'B1', time: '12:45', date: '2099-01-01' }, origTime: '11:30' }]);
  check('shift out of her window: heads-up shown', !!(shown && /Heads up/.test(shown) && /Ann/.test(shown)), true);
  // ---- Colored dot (green / yellow / red) ----
  ctx.PentaTeams = { getById: () => ({ name: 'B3' }) };
  const tue = { team: 'B3', time: '10:00', date: '2026-12-15' };
  check('dot green when inside her preferences', G.status(tue, c({ pref_team_id: 't', pref_time: '9_to_12', pref_day: 'tue' })).color, 'green');
  check('dot yellow when outside a soft preference', G.status(Object.assign({}, tue, { time: '14:00' }), c({ pref_time: '9_to_12' })).color, 'yellow');
  check('dot red when a strict rule is broken', G.status(Object.assign({}, tue, { team: 'B1' }), c({ pref_team_id: 't', pref_team_is_hard: true })).color, 'red');
  check('dot red beats yellow', G.status({ team: 'B1', time: '14:00', date: '2026-12-15' }, c({ pref_team_id: 't', pref_time: '9_to_12', pref_day_is_hard: true, pref_day: 'wed' })).color, 'red');
  check('no prefs: keeps the old clock', G.dotHtml(tue, c({})), '🕐 ');
  check('prefs but nothing booked: gray', G.status(null, c({ pref_day: 'tue' })).color, 'gray');
  check('board and clients tab use the dot', /PentaMoveGuard\.dotHtml\(j, cl2\)/.test(src) && /PentaMoveGuard\.dotHtml\(window\.PentaMoveGuard\.nextJobFor\(c\.id\), c\)/.test(src), true);

  // ---- The dot is a button that opens her preferences ----
  const dh = G.dotHtml(tue, c({ id: 'k1', pref_time: '9_to_12' }));
  check('dot is a tappable button', /role="button"/.test(dh) && /showPrefs\('k1'/.test(dh), true);
  check('dot tap does not start a drag or open the card', /ontouchstart="event\.stopPropagation\(\)"/.test(dh) && /onclick="event\.stopPropagation\(\)/.test(dh), true);
  let prefSheet = null;
  ctx.document = { getElementById: () => null, createElement: () => ({ style: {}, addEventListener() {}, set innerHTML(h) { prefSheet = h; } }), body: { appendChild() {} } };
  ctx.jobs = [Object.assign({ id: 'j7', clientId: 'k2' }, tue, { time: '14:00' })];
  ctx.PentaClients = { getClient: () => c({ id: 'k2', fn: 'Ann', pref_team_id: 't', pref_team_is_hard: true, pref_time: '9_to_12', pref_day: 'tue' }) };
  G.showPrefs('k2', 'j7');
  check('preferences sheet lists team, day, time and strict/soft', !!prefSheet && /B3/.test(prefSheet) && /Tuesday/.test(prefSheet) && /9am–12pm/.test(prefSheet) && /Strict/.test(prefSheet) && /Soft/.test(prefSheet), true);
  check('sheet says how this cleaning compares', /Outside a soft preference/.test(prefSheet) && /This cleaning:/.test(prefSheet), true);

  // ---- Breaks are logged for the health score ----
  const inserted = [];
  ctx.window.supabaseClient = { from: (t) => ({ insert: (rows) => { inserted.push([t, rows]); return Promise.resolve({}); } }) };
  ctx.window.PentaTenant = { current: () => 'biz' };
  ctx.PentaClients = { getClient: () => c({ id: 'z', uuid: 'u-1', pref_time: '9_to_12' }) };
  await G.afterShift([{ job: { id: 9, clientId: 'z', team: 'B3', time: '13:00', date: '2099-01-01' }, origTime: '11:00' }]);
  const row = inserted[0] && inserted[0][1][0];
  check('auto shift out of window is logged, not okayed', row && [inserted[0][0], row.client_id, row.kind, row.okayed, row.source], ['schedule_pref_breaks', 'u-1', 'time', false, 'auto_shift']);
  check('every move path tags its source', ["source: 'edit'", "source: 'claire'", "source: 'coverage'", "source: 'team_change'", "source: 'drag'", "source: 'nudge'"].every(x => src.indexOf(x) > -1), true);
  check('"She said OK" button logs okayed=true', /data-okayed[\s\S]*okayed: true/.test(mod), true);

  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();
