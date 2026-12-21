// Phase 1 Step 8: deep restructure tool. Finds clients persistently on
// the wrong day for their location and suggests a better day/team.
// Suggestion-only: must never write to the schedule or send anything.
const fs = require('fs'), path = require('path'), vm = require('vm');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const start = html.indexOf('var RESTRUCTURE_DEFAULTS');
const end = html.indexOf('var _restructureLastResult');
if (start < 0 || end < 0) { console.error('FAIL: restructure engine not found'); process.exit(1); }
const engineSrc = html.slice(start, end);

let fails = 0;
function check(name, ok) { console.log((ok ? 'PASS ' : 'FAIL ') + name); if (!ok) fails++; }

const ctx = { Math, Number, String, Object, isFinite, Date };
vm.createContext(ctx);
vm.runInContext(engineSrc, ctx);
const analyze = ctx._pentaRestructureAnalyze, draft = ctx._pentaRestructureDraft;

// Two clusters ~25 miles apart. Mondays (B1) work the SOUTH cluster,
// Wednesdays (M2) the WEST cluster. "Far" lives in the west but is on
// Mondays with B1. 2026-11-02 is a Monday; 2026-11-04 a Wednesday.
const SOUTH = { lat: 42.09, lng: -70.97 }, WEST = { lat: 42.35, lng: -71.49 };
const near = (c, i) => ({ lat: c.lat + i * 0.004, lng: c.lng + i * 0.004 });
const clients = {};
function add(id, loc, extra) { clients[id] = Object.assign({ id, fn: id, ln: 'Test', lat: loc.lat, lng: loc.lng }, extra || {}); }
for (let i = 0; i < 4; i++) add('s' + i, near(SOUTH, i));
for (let i = 0; i < 4; i++) add('w' + i, near(WEST, i));
add('Far', near(WEST, 1.5));
add('Locked', near(WEST, 2.5), { pref_day: 'Monday', pref_day_is_hard: true });
add('NoGPS', { lat: null, lng: null });

const jobs = [];
const mondays = ['2026-11-02', '2026-11-09', '2026-11-16', '2026-11-23'];
const weds = ['2026-11-04', '2026-11-11', '2026-11-18', '2026-11-25'];
let n = 0;
mondays.forEach(d => {
  ['s0', 's1', 's2', 's3', 'Far', 'Locked', 'NoGPS'].forEach(c => jobs.push({ id: 'j' + n++, date: d, team: 'B1', clientId: c }));
});
weds.forEach(d => ['w0', 'w1', 'w2', 'w3'].forEach(c => jobs.push({ id: 'j' + n++, date: d, team: 'M2', clientId: c })));
jobs.push({ id: 'cx', date: '2026-11-30', team: 'B1', clientId: 'w0', cancelled: true });

const r = analyze(jobs, id => clients[id], { fromDate: '2026-11-01', toDate: '2026-11-30' });
const far = r.candidates.find(c => c.clientId === 'Far');
check('off-route client found', !!far);
check('suggests Wednesday with M2', far && far.suggestedDay === 'Wednesday' && far.suggestedTeam === 'M2');
check('currently Monday B1', far && far.currentDay === 'Monday' && far.currentTeam === 'B1');
check('saves real distance (>15 mi/visit)', far && far.milesSavedPerVisit > 15);
check('every visit counted off-route', far && far.offRouteVisits === 4 && far.visits === 4);
check('on-route south clients not suggested', !r.candidates.some(c => /^s\d$/.test(c.clientId)));
check('hard preferred day goes to locked, not suggested',
  !r.candidates.some(c => c.clientId === 'Locked') && r.locked.some(c => c.clientId === 'Locked' && /Hard preferred day \(Monday\)/.test(c.lockedReason)));
check('clients without a map location are skipped and counted', r.clientsMissingCoords === 1);

// Full Wednesday route: no suggestion onto a team-day at the max.
const full = analyze(jobs, id => clients[id], { fromDate: '2026-11-01', toDate: '2026-11-30', maxHousesPerTeamDay: 4 });
check('full team-day is not suggested', !full.candidates.some(c => c.suggestedTeam === 'M2' && c.suggestedDay === 'Wednesday'));

// Hard preferred team limits suggestions to that team.
clients.Far.pref_team = 'B1'; clients.Far.pref_team_is_hard = true;
const teamLocked = analyze(jobs, id => clients[id], { fromDate: '2026-11-01', toDate: '2026-11-30' });
check('hard preferred team: never suggests another team', !teamLocked.candidates.some(c => c.clientId === 'Far' && c.suggestedTeam !== 'B1'));
delete clients.Far.pref_team; delete clients.Far.pref_team_is_hard;

clients.Far.pref_team_id = 'uuid-b1';
clients.Far.pref_team_is_hard = true;
for (const name of [null, 'B1', 'M2']) {
  ctx.PentaTeams = { getById: id => name && id === 'uuid-b1' ? {name} : null };
  const report = analyze(jobs, id => clients[id], {fromDate:'2026-11-01',toDate:'2026-11-30'});
  check('adapter team ID resolves to ' + name, report.candidates.some(c => c.clientId === 'Far') === (name === 'M2'));
}
delete clients.Far.pref_team_id;
delete clients.Far.pref_team_is_hard;

// Window is honored.
const outside = analyze(jobs, id => clients[id], { fromDate: '2026-12-01', toDate: '2026-12-31' });
check('jobs outside the window ignored', outside.candidates.length === 0 && outside.analyzedClients === 0);

// Draft text: day change only, names the days, 2-hour window, no sending.
const text = draft(far, 'Manna Maids');
check('draft names both days', /Wednesdays/.test(text) && /Mondays/.test(text));
check('draft uses 2-hour arrival window', /2-hour arrival window/.test(text));
check('draft greets by first name and business', /^Hi Far, it's Manna Maids\./.test(text));
check('no draft when only the team changes', draft(Object.assign({}, far, { changesDay: false }), 'X') === '');

// Suggestion-only: the Step 8 code never writes jobs or sends messages.
const step8 = html.slice(html.indexOf('var RESTRUCTURE_DEFAULTS'), html.indexOf('async function openScheduleAuditView'));
check('no schedule writes or sends in Step 8 code',
  !/PentaJobs\.(add|update|upsert|remove|delete)|\.from\(['"]jobs['"]\)|send-sms|sendSms|functions\.invoke/.test(step8));
check('Restructure button wired into Schedule Audit', html.includes('onclick="_runRestructureReport()"'));

process.exit(fails ? 1 : 0);
