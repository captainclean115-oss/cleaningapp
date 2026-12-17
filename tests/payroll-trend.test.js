// Payroll % trend: actual crew payroll % by week and month.
const fs = require('fs'); const path = require('path');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
let pass = 0, fail = 0;
const check = (name, ok) => { if (ok) { pass++; console.log('  ok   ' + name); } else { fail++; console.log('  FAIL ' + name); } };
const near = (a, b, t) => Math.abs(a - b) <= (t == null ? 0.01 : t);

const s = html.indexOf('var PAYROLL_TARGET_DEFAULTS');
const e = html.indexOf('function closePayrollTrend()', s);
check('modules present', s > 0 && e > s);
const win = {};
new Function('window', 'document', 'setTimeout', 'clearTimeout', html.slice(s, e))(win, { getElementById: () => null }, () => 0, () => {});
const T = win.PentaPayTrend;

check('pay week starts Monday', T.weekStart('2026-12-17', 'monday') === '2026-12-14' && T.weekStart('2026-12-14', 'monday') === '2026-12-14');
check('pay week can start Sunday', T.weekStart('2026-12-17', 'sunday') === '2026-12-13');

const cfg = { taxes: [{ name: 'flat', rate_pct: 10 }], fallback_wage: 18 };
const people = { a: { pay_rate: 20 }, b: { pay_rate: null }, off: { pay_rate: 25, work_type: 'admin' }, tom: { pay_rate: 13, pay_type: 'salary' } };
const rows = [
  { employee_id: 'a', work_date: '2026-12-07', hours: 8, est_gross: 17000 },   // real pay $170 (OT etc.)
  { employee_id: 'b', work_date: '2026-12-07', hours: 8, est_gross: null },    // fallback 18 x 8 = 144
  { employee_id: 'off', work_date: '2026-12-07', hours: 8, est_gross: 20000 }, // office: left out
  { employee_id: 'tom', work_date: '2026-12-07', hours: 8, est_gross: 10400 }, // salaried: left out
  { employee_id: 'a', work_date: '2026-12-08', hours: 0, est_gross: 0 },       // off day
  { employee_id: 'a', work_date: '2026-12-17', hours: 8, est_gross: 16000 },   // today: not counted
];
const rev = { '2026-12-07': 700, '2026-12-08': 300, '2026-12-01': 999, '2026-12-17': 800, '2026-12-15': 500 };
const r = T.build(rows, people, rev, cfg, { today: '2026-12-17', weekStartDay: 'monday' });
const wk = r.weeks.find(w => w.key === '2026-12-07');
check('uses published pay when on file, else hours x rate / fallback', near(wk.wages, 170 + 144));
check('employer taxes on top', near(wk.taxes, 31.4) && near(wk.cost, 345.4));
check('office and salaried people left out', r.skipped.office === 1 && r.skipped.salary === 1);
check('revenue for the same days', wk.rev === 1000);
check('payroll % = cost / revenue', near(wk.pct, 34.54));
check('cleaner-days and rev per cleaner-day', wk.cleanerDays === 2 && wk.revPerCleanerDay === 500);
check('fallback wage days counted', wk.fallback === 1 && r.fallbackRows === 1);
check('nothing before the first day with hours', !r.weeks.some(w => w.key === '2026-11-30'));
const cur = r.weeks.find(w => w.key === '2026-12-14');
check('current week marked so far, today excluded', cur && cur.soFar && cur.rev === 500 && cur.noHours);
check('month rollup', r.months.length === 1 && r.months[0].key === '2026-12' && near(r.months[0].cost, 345.4) && r.months[0].rev === 1500 && r.months[0].soFar);
check('no hours at all -> empty', T.build([], people, rev, cfg, { today: '2026-12-17' }).firstDate === null);

check('Files: Labor Summary is now the trend report', /\{ id: 'labor',\s+name: 'Payroll % Trend',[^}]*fn: 'openPayrollTrend' \}/.test(html));
check('Files: owner/admin/manager only', /if \(f\.id === 'labor'\) return canSeeTeamDayReport;/.test(html));
check('Payroll check card links to it', /onclick="openPayrollTrend\(\)"/.test(html));
check('reads published hours only, never writes', /from\('published_employee_hours'\)\.select\('employee_id, work_date, hours, est_gross'\)/.test(html) && !/published_employee_hours'\)\.(insert|update|upsert|delete)/.test(html.slice(html.indexOf('window.PentaPayTrend'), html.indexOf('window._ptrSetMode'))));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
