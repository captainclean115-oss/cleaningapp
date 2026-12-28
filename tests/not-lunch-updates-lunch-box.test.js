// Tom 2026-12-28: "Not lunch" on a stop in the employee day sheet didn't
// take the minutes off the Lunch box, so Save kept the old lunch.
const fs = require('fs'); const path = require('path'); const assert = require('assert'); const vm = require('vm');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const s = html.indexOf('async function _toggleLunchOverride('); const e = html.indexOf('\n}\n', s) + 3;
let n = 0; const ok = (name, cond) => { assert(cond, name); n++; console.log('  ok  ' + name); };
function run(action, start, dur, withBox = true) {
  const box = { value: String(start), events: 0, dispatchEvent() { this.events++; } };
  const ctx = { console, Event: function (t) { this.type = t; }, Math, parseInt, String,
    PentaLunchFlags: { setOverride: async () => {}, clearOverride: async () => {} },
    _adjustWeekHoursLunch() {}, _auditSupplement() {}, renderGPS() {}, window: {}, alert: (m) => { throw new Error(m); },
    document: { getElementById: (id) => (withBox && id === 'emp-hr-lunch' ? box : null) } };
  vm.createContext(ctx); vm.runInContext(html.slice(s, e), ctx);
  return ctx._toggleLunchOverride('M2', '2026-12-16', 'k', action, 'addr', dur).then(() => box);
}
(async () => {
  let b = await run('exclude', 25, 25); ok('Not lunch takes the stop minutes off', b.value === '0' && b.events === 1);
  b = await run('exclude', 10, 25); ok('never below zero', b.value === '0');
  b = await run('reverse', 5, 20); ok('Mark as lunch adds them back', b.value === '25');
  b = await run('exclude', 25, 25, false); ok('no day sheet open: nothing breaks', b.value === '25');
  console.log(n + ' passed');
})().catch((err) => { console.error(err); process.exit(1); });
