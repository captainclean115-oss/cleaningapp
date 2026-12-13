// Tom 2026-12-13: moving Amy Hammock to 9am stretched Andy McGlynn's clean
// to 11:00-3:05. When a move shifts later cleans, each keeps its length.
const fs = require('fs'); const path = require('path'); const assert = require('assert'); const vm = require('vm');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
function fnSrc(sig) { const i = html.indexOf(sig); assert(i >= 0, sig); let d = 0, j = html.indexOf('{', i); for (; j < html.length; j++) { if (html[j] === '{') d++; else if (html[j] === '}' && --d === 0) break; } return html.slice(i, j + 1); }
let n = 0; const ok = (name, cond) => { assert(cond, name); n++; console.log('  ok  ' + name); };

const writes = [];
const ctx = { console, Math, String, Object, Array, JSON, parseInt, setTimeout, window: {},
  jobs: [], renderCal() {}, saveJobs() {}, getClientAddrForJob: () => 'addr', getDriveTimeCacheKey: (a, b) => a + '|' + b,
  _driveTimeCache: { 'addr|addr': 5 }, _getJobCoords: () => null, fetchDriveTimeByCoords: (a, b, cb) => cb(5), fetchDriveTime: (a, b, cb) => cb(5),
  getTeamEmployees: () => [1, 2], dateKey: d => d, calDate: '2026-12-14',
  _pentaJobWrite: async (op, a) => { writes.push(a); } };
vm.createContext(ctx);
vm.runInContext([fnSrc('function jobStartMins(job)'), fnSrc('function getJobDurationMins(job)'), fnSrc('async function recalcTeamTimes(team, dateStr, movedJobId)')].join('\n'), ctx);

const J = (id, time, end) => ({ id, date: '2026-12-14', team: 'B5', time, endTime: end, clientId: id });
// Hammock already moved 10:00 -> 9:00 (drag keeps her own 100 min).
ctx.jobs.push(J('hammock', '09:00', '10:40'), J('mcglynn', '13:30', '15:00'), J('reardon', '15:05', '16:00'), J('rie', '16:10', '17:00'));
(async () => {
  await ctx.recalcTeamTimes('B5', '2026-12-14', 'hammock');
  const by = {}; ctx.jobs.forEach(j => by[j.id] = j);
  const len = j => ctx.getJobDurationMins(j);
  ok('McGlynn keeps her 90 minutes (no 4-hour clean)', len(by.mcglynn) === 90);
  ok('Reardon keeps 55 minutes', len(by.reardon) === 55);
  ok('Rie keeps 50 minutes', len(by.rie) === 50);
  ok('each clean starts after the last one ends + drive', ctx.jobStartMins(by.mcglynn) === 10 * 60 + 40 + 5 && ctx.jobStartMins(by.reardon) === ctx.jobStartMins(by.mcglynn) + 90 + 5);
  ok('end times are saved, not just start times', writes.some(w => w.id === 'mcglynn' && w.patch.endTime === by.mcglynn.endTime));
  ok('Claire move keeps length', /var _mcDur = getJobDurationMins\(job2\);/.test(html) && /_movePatch\.endTime = job2\.endTime/.test(html));
  ok('nudge keeps length', /var _ndDur = getJobDurationMins\(j\);/.test(html) && /_ndPatch\.endTime = j\.endTime/.test(html));
  console.log(n + ' passed');
})().catch(e => { console.error(e); process.exit(1); });
