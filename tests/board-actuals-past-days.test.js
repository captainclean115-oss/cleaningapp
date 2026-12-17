// Board: past days show the van's real arrive-leave times (display only).
const fs = require('fs'); const path = require('path');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
let pass = 0, fail = 0;
const check = (name, ok) => { if (ok) { pass++; console.log('  ok   ' + name); } else { fail++; console.log('  FAIL ' + name); } };
const s = html.indexOf('window.PentaBoardLive = (function');
const mod = html.slice(s, html.indexOf('\nfunction renderCal() {', s));
check('past days handled', /function boardShowsPastDay\(\)[\s\S]{0,200}dateKey\(calDate\) < todayKey\(\)/.test(mod));
check('fetches that day\'s trips, start to end of day', /fetchDay\(dk\)[\s\S]{0,400}_bizWallClockToUtc\(p\[0\], p\[1\], p\[2\], 0, 0, 0, tz\(\)\)[\s\S]{0,200}23, 59, 59/.test(mod));
check('uses that day\'s van assignments', /_resolveTeamDeviceMap\(devices \|\| \[\], teamNames, day\)/.test(mod));
check('matches that day\'s cleans', /analyzeTeam\(team, stopList, null, teamJobsOn\(team, dk\), to, matchStopToClientGeo\)/.test(mod));
check('moves houses to real times with ✓ label', /function paintPast[\s\S]{0,900}placeAtGps\(el, l\.inTime, l\.outTime\)/.test(mod) && /function paintPast[\s\S]{0,900}'✓ '/.test(mod));
check('no van icon on past days', !/function paintPast[\s\S]{0,1500}board-live-car/.test(mod.slice(mod.indexOf('function paintPast'), mod.indexOf('function refresh('))));
check('fetched once per day', /if \(pastCache\[dk\]\) return Promise\.resolve\(pastCache\[dk\]\);/.test(mod));
check('display only: no writes', !/\.(update|insert|upsert|delete|rpc)\s*\(/.test(mod) && !/_pentaJobWrite|saveJobs/.test(mod));
check('today still live', /if \(!canUse\(\) \|\| !boardShowsToday\(\)\) return;/.test(mod));

// Pure check: a past-day visit is matched and becomes a "left" entry.
const win = {};
const P = new Function('window', 'document', 'localStorage', 'dateKey', '_pentaBusinessTimezone', mod + '\nreturn window.PentaBoardLive;')(win,
  { getElementById: () => ({}), createElement: () => ({ style: {} }), head: { appendChild() {} }, querySelectorAll: () => [] },
  { getItem: () => null, setItem() {} }, d => d.toISOString().slice(0, 10), () => 'America/New_York');
const day = new Date('2026-11-11T23:59:00-05:00');
const stops = [{ isDepot: true, inTime: null }, { lat: 1, lng: 1, inTime: new Date('2026-11-11T09:05:00-05:00'), outTime: new Date('2026-11-11T11:40:00-05:00') }, { isDepot: true, inTime: new Date('2026-11-11T15:00:00-05:00'), outTime: null }];
const info = P._analyzeTeam('B1', stops, null, [{ id: 'j1', clientId: 'c1' }], day, () => ({ id: 'c1', scheduled: true }));
check('past visit -> arrived/left times', info.left.j1 && +info.left.j1.inTime === +stops[1].inTime && +info.left.j1.outTime === +stops[1].outTime);
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
