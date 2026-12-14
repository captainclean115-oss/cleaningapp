// Schedule board live GPS -- faded finished houses + team car.
// Extracts the real PentaBoardLive module from index.html and checks
// the pure stop->visit logic, plus structural guarantees (display only:
// it never writes to the schedule).
//
// Run with: node tests/board-live-gps.test.js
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

const start = src.indexOf('window.PentaBoardLive = (function () {');
const end = src.indexOf('function renderCal() {', start);
check('module present before renderCal', start > -1 && end > start, true);
const mod = src.slice(start, end);

// Display only: no database or schedule writes anywhere in the module.
check('no supabase writes', /\.(update|insert|upsert|delete|rpc)\s*\(/.test(mod), false);
check('no jobs table access', /from\(\s*['"]jobs['"]/.test(mod), false);
check('does not touch job.done/status', /\.(done|status)\s*=/.test(mod), false);
check('managers only', /owner'.*admin'.*manager'/.test(mod.replace(/\n/g, ' ')), true);
check('hook runs after board render',
  /innerHTML = stripHtml \+ bodyHtml(?: \+ _yearHtml)?;\n(?:[^\n]*\n){1,4}\s*try \{ if \(window\.PentaBoardLive\) window\.PentaBoardLive\.afterRender\(\);/.test(src), true);
check('same-day redraw keeps scroll (no snap to 9am)', /_keepTlScroll = \(_sameDayRedraw && _prevTlEl\)/.test(src) && /if \(_keepTlScroll !== null\) \{\n\s*\/\/ Same-day redraw/.test(src), true);
check('last GPS result remembered per day', /localStorage\.setItem\(STORE_KEY/.test(mod) && /stored\.dayKey === todayKey\(\)/.test(mod), true);
check('geotab calls in parallel', /Promise\.all\(\[\n\s*_geotabCall\('Get', \{ typeName: 'Device'/.test(mod), true);
check('refresh repaints only on change', /refresh\(true\)\.then\(paintIfChanged\)/.test(mod), true);
check('finished card shows GPS arrived-left times', /tl\.textContent = gpsTxt/.test(mod) && /fmtTime\(l\.inTime\) \+ ' – '/.test(mod), true);
check('board time line is tagged for the overlay', src.includes('<div class="sqjob-time" style="font-size:11px;color:\'+(isCancelled'), true);
check('finished houses move to real GPS times', /placeAtGps\(el, l\.inTime, l\.outTime\)/.test(mod), true);
check('board geometry matches renderCal (7a, 1.5px/min)', /TL_START_MIN = 7 \* 60, TL_END_MIN = 21 \* 60, PX_PER_MIN = 1\.5/.test(mod) && src.includes('var TL_START = 7 * 60;\n      var TL_END = 21 * 60;\n      var PX_PER_MIN = 1.5;'), true);
check('borrowed van: override team keeps it, usual team lets go', /r\.isOverride\) borrowed\[/.test(mod) && /!r\.isOverride && borrowed\[String\(r\.device\.id\)\]/.test(mod), true);
check('car tap does not start a drag', /\['touchstart', 'mousedown'\]\.forEach[\s\S]{0,120}stopPropagation/.test(mod), true);

const ctx = {
  window: {}, console,
  document: { getElementById: () => null, createElement: () => ({}), head: { appendChild() {} } },
};
vm.createContext(ctx);
vm.runInContext(mod, ctx);
const analyze = ctx.window.PentaBoardLive._analyzeTeam;

const T = (h, m) => new Date(2026, 11, 11, h, m);
const now = T(13, 0);
const jobsList = [
  { id: 'j1', clientId: 'c1', clientName: 'Smith, Ann' },
  { id: 'j2', clientId: 'c2', clientName: 'Jones, Bo' },
  { id: 'j3', clientId: 'c3', clientName: 'Lee, Cy' },
];
const matchFn = (lat) => ({ 1: { id: 'c1', scheduled: true }, 2: { id: 'c2', scheduled: true }, 3: { id: 'c3', scheduled: true }, 9: { id: 'cX', scheduled: false } }[lat] || null);
const stop = (lat, inT, outT, extra) => Object.assign({ lat, lng: 0, addr: '', inTime: inT, outTime: outT, isDepot: false }, extra || {});
const depot = stop(null, null, T(8, 30), { isDepot: true });

// At house 2 now, house 1 finished.
let r = analyze('B1', [depot, stop(1, T(9, 0), T(11, 0)), stop(2, T(11, 20), null)],
  { isDeviceCommunicating: true, speed: 0, latitude: 42.1, longitude: -71.1, dateTime: T(12, 59).toISOString() }, jobsList, now, matchFn);
check('house 1 left', Object.keys(r.left), ['j1']);
check('left time', r.left.j1.outTime.getHours() + ':' + r.left.j1.outTime.getMinutes(), '11:0');
check('at house 2', r.hereJobId, 'j2');
check('stopped', r.moving, false);
check('stopped since arrival', r.stoppedSince && r.stoppedSince.getHours(), 11);

// Driving after house 2.
r = analyze('B1', [depot, stop(1, T(9, 0), T(11, 0)), stop(2, T(11, 20), T(12, 50))],
  { isDeviceCommunicating: true, speed: 31, dateTime: T(12, 59).toISOString() }, jobsList, now, matchFn);
check('two houses left', Object.keys(r.left).sort(), ['j1', 'j2']);
check('moving', r.moving, true);
check('not at a house while moving', r.hereJobId, null);

// A 4-minute stop is a drive-by, not a visit; unscheduled clients don't count.
r = analyze('B1', [depot, stop(1, T(9, 0), T(9, 4)), stop(9, T(9, 10), T(10, 30))],
  { isDeviceCommunicating: true, speed: 20, dateTime: T(12, 59).toISOString() }, jobsList, now, matchFn);
check('short stop ignored', Object.keys(r.left), []);

// No ping for 40 min and not communicating = stale.
r = analyze('B1', [depot], { isDeviceCommunicating: false, speed: 0, dateTime: T(12, 20).toISOString() }, jobsList, now, matchFn);
check('stale signal', r.stale, true);

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
