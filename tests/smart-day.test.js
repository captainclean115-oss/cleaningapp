// Smart Day (Tom 2026-12-13): one-day optimizer previewed on the board.
const fs = require('fs'); const path = require('path'); const assert = require('assert'); const vm = require('vm');
const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const src = fs.readFileSync(path.join(root, 'tools', 'smart_day.js'), 'utf8');
let n = 0; const ok = (name, cond) => { assert(cond, name); n++; console.log('  ok  ' + name); };

ok('index.html carries tools/smart_day.js verbatim', html.includes(src.trim()));
const ctx = { window: {}, console, Math, JSON, Date, String, Object, Array, isNaN, parseInt, document: {} };
vm.createContext(ctx); vm.runInContext(src, ctx);
const E = ctx.window.PentaSmartDay._engine;

const P = (x, y) => ({ lat: 42 + y / 69, lng: -71 + x / 51 });
const leg = (a, b) => { const mi = Math.hypot((a.lng - b.lng) * 51, (a.lat - b.lat) * 69) * 1.3; return { mins: Math.round(mi / 28 * 60), miles: mi, est: false }; };
function day(over) {
  const teams = { A: { startMin: 540, office: P(0, 0), startAt: null, headcount: 2, origCount: 3, origClean: 270, origEnd: 870 },
                  B: { startMin: 540, office: P(10, 0), startAt: null, headcount: 2, origCount: 3, origClean: 270, origEnd: 870 } };
  const J = (id, team, start, x, client) => ({ id, clientId: id, date: '2027-01-05', team, start, dur: 90, coords: P(x, 1), client: client || { id }, origColor: null, pinned: false, name: id, city: '' });
  const jobs = [J('a1', 'A', 540, 0), J('a2', 'A', 660, 10.5), J('a3', 'A', 780, 0.5), J('b1', 'B', 540, 10), J('b2', 'B', 660, 0.2), J('b3', 'B', 780, 10.3)];
  const input = { teams, jobs, leg, color: () => null, window: () => null, hardTime: () => false, headcount: () => 2 };
  return over ? over(input) || input : input;
}

const r1 = E(day());
ok('swaps the two crossed houses', r1.moves.filter(m => m.big).map(m => m.jobId).sort().join() === 'a2,b2');
ok('saves real driving (>60 min here)', r1.saving > 60 && r1.after.drive < r1.before.drive);
ok('never moves a house to another day', r1.moves.every(m => m.toStart >= 7 * 60 && m.toStart < 21 * 60));
ok('stays inside the ±1h arrival window', r1.moves.every(m => Math.abs(m.toStart - m.fromStart) <= 60));

const r2 = E(day(i => { i.jobs.find(j => j.id === 'a2').pinned = true; }));
ok('a house Tom keeps ("Keep as is") never moves', !r2.moves.some(m => m.jobId === 'a2'));

const r3 = E(day(i => { i.color = (job, cl) => (cl.id === 'a2' && job.team !== 'A') ? 'red' : 'green'; }));
ok('never breaks a strict (red) preference', !r3.moves.some(m => m.jobId === 'a2' && m.toTeam !== 'A'));

const r4 = E(day(i => { i.leg = () => ({ mins: 5, miles: 2, est: false }); }));
ok('suggests nothing when it saves under 10 minutes', r4.moves.length === 0 && r4.saving === 0);

const r5 = E(day(i => { i.jobs.find(j => j.id === 'b2').start = 545; }));  // B overlaps itself (split crew)
ok('team with overlapping cleanings is left as is', r5.frozen.indexOf('B') !== -1 && !r5.moves.some(m => m.fromTeam === 'B' || m.toTeam === 'B'));

ok('team house counts stay within one of today', (() => { const c = {}; Object.keys(r1.order).forEach(t => c[t] = r1.order[t].length); return Math.abs(c.A - 3) <= 1 && Math.abs(c.B - 3) <= 1; })());

// Structural guarantees
const eng = src.slice(src.indexOf('function engine('), src.indexOf('// ── Gather a day'));
ok('engine never writes anything', !/_pentaJobWrite|saveJobs|supabase|\.from\(/.test(eng));
ok('Apply is locked until Jan 1, 2027', src.includes("var APPLY_FROM = '2027-01-01';") && /if \(state\.date < APPLY_FROM\) \{ alert/.test(src));
ok('Apply runs the preference safeguard first', /reviewBatch\(items, 'Smart Day moves', \{ source: 'smart_day' \}\)/.test(src) && src.indexOf('reviewBatch(items') < src.indexOf('_pentaJobWrite('));
ok('managers only', /\['owner', 'admin', 'manager', 'dispatcher'\]\.indexOf\(role\) === -1/.test(src));
ok('button sits between the board and the map', /<div id="cal-body"><\/div>\n  <!-- Smart Day[^\n]*-->\n  <div id="smart-day-wrap"/.test(html) && html.indexOf('id="smart-day-wrap"') < html.indexOf('id="schedule-inline-map-wrap"'));
ok('board draws ghosts + hooks after render', html.includes('window.PentaSmartDay.ghostsHtml(team, _sdDate') && html.includes('window.PentaSmartDay.afterRender();') && html.includes('id="tl-inner"'));
ok('one OSRM table call per day (matrix)', html.includes("'https://router.project-osrm.org/table/v1/driving/'"));
ok('drive bubbles shrink/hide when too tight', html.includes("if (tag.offsetWidth > gap + 6) { tag.remove(); }"));
console.log(n + ' passed');
