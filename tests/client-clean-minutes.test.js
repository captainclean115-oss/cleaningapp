// Tom 2026-12-14: client profile shows completed / cancelled, crew minutes
// per clean (3 cleaners x 1h = 180), average, typical, outliers flagged.
const fs = require('fs'); const path = require('path'); const assert = require('assert'); const vm = require('vm');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const start = html.indexOf('// ═══ Client clean stats (Tom 2026-12-14)');
const end = html.indexOf('function _svcHistoryMedianMinutes(values) {', start);
assert(start > 0 && end > start, 'module present');
const ctx = { window: {}, Math, String, Date, parseFloat, isNaN, console }; vm.createContext(ctx);
vm.runInContext(html.slice(start, end), ctx);
const S = ctx.window.PentaCleanStats;
let n = 0; const ok = (name, cond) => { assert(cond, name); n++; console.log('  ok  ' + name); };

const J = (date, min, extra) => Object.assign({ id: date, clientId: 'c1', date, done: true, cancelled: false, actualMin: min, quotedMin: 180, price: 180 }, extra || {});
const rows = [
  J('2026-01-05', 180), J('2026-01-19', 190), J('2026-02-02', 170), J('2026-02-16', 185), J('2026-03-02', 175),
  J('2026-03-16', 400),                       // ran long (> 1.5x median)
  J('2026-03-30', 60),                        // ran short (< half)
  J('2026-04-13', 0),                         // completed, no time on file
  J('2026-04-27', null, { done: false, cancelled: true, price: 0 }),
  J('2026-07-01', null, { done: false }),     // never closed out
  J('2027-01-05', null, { done: false })      // future: ignored
];
const st = S.compute(rows, '2026-12-14');
ok('counts completed / cancelled / not closed out', st.completed === 8 && st.cancelled === 1 && st.notClosed === 1);
ok('only timed completed cleans count toward minutes', st.samples === 7 && st.noTime === 1);
ok('median crew minutes', st.median === 180);
ok('flags the long one', st.long.length === 1 && st.long[0].min === 400);
ok('flags the short one', st.short.length === 1 && st.short[0].min === 60);
ok('typical average leaves outliers out', st.typical === 180);
ok('plain average keeps them', st.avg === Math.round((180+190+170+185+175+400+60)/7));
ok('quoted vs actual', st.quoted === 180 && st.overQuotePct === 0);
ok('$ per cleaning hour = price / crew hours', st.perHour === 60);
ok('no outliers called until 4+ timed cleans', S.compute(rows.slice(0, 3).concat([J('2026-05-01', 999)]).slice(0, 3), '2026-12-14').long.length === 0);

ok('summary card on the Job History tab', html.includes('_cleanStatsSummaryHtml(_csStats, _historyClient)') && html.includes('Crew minutes: 3 cleaners × 1 hour = 180'));
ok('each clean flagged long / short', html.includes("_ok === 'long'") && html.includes('🔺') && html.includes('🔻'));
ok('client card shows cleaning minutes', html.includes('<div class="d-label">Cleaning minutes</div>'));
ok('sort by $ per cleaning hour', html.includes("{ id: 'rate_asc',") && html.includes("case 'rate_asc':"));
console.log(n + ' passed');
