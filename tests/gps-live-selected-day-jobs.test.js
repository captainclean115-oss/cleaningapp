// Live tab: GPS stops on a past day are matched against THAT day's schedule.
const fs = require('fs'); const path = require('path');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
let pass = 0, fail = 0;
const check = (name, ok) => { if (ok) { pass++; console.log('  ok   ' + name); } else { fail++; console.log('  FAIL ' + name); } };

const start = html.indexOf('function _gpsViewJobDateKeys()');
const end = html.indexOf('// Get selected date for GPS queries', start);
check('helper exists', start > 0 && end > start);
const src = html.slice(start, end);

function run(win, picked) {
  const fn = new Function('window', 'dateKey', 'getGPSDate', '_pentaBusinessTimezone', src + '\nreturn _gpsViewJobDateKeys();');
  const dk = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  return Object.keys(fn(win, dk, () => picked, () => 'America/New_York')).sort();
}
check('single day uses the picked date', JSON.stringify(run({ _gpsActivityWindowMode: '24h' }, new Date(2026, 10, 11))) === '["2026-11-11"]');
const r = run({ _gpsActivityWindowMode: 'custom', _gpsViewRange: { from: new Date('2026-11-09T05:00:00Z'), to: new Date('2026-11-11T04:59:59Z') } }, new Date());
check('multi-day covers each day in the window', JSON.stringify(r) === '["2026-11-09","2026-11-10"]');

check('range is saved when trips load', /window\._gpsViewRange = \{ from: fromDate, to: toDate \};/.test(html));
check('vehicle cards use the viewed day', /const teamJobs = jobs\.filter\(j => _viewKeys\[j\.date\] && j\.team === v\.team && !j\.cancelled\);/.test(html));
check('map stops use the viewed day', /var teamJobs = jobs\.filter\(function\(j\)\{ return _mapViewKeys\[j\.date\] && j\.team === v\.team && !j\.cancelled; \}\);/.test(html));
check('no Live-tab match against today only', !/jobs\.filter\(j => j\.date === todayKey && j\.team === v\.team/.test(html));
check('trips label names a past day', /\? 'Today' : getGPSDate\(\)\.toLocaleDateString\('en-US', \{ month: 'short', day: 'numeric' \}\)/.test(html));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
