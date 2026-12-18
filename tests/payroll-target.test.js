// Payroll target: real wages per person per team + fill-in employer taxes.
const fs = require('fs'); const path = require('path');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
let pass = 0, fail = 0;
const check = (name, ok) => { if (ok) { pass++; console.log('  ok   ' + name); } else { fail++; console.log('  FAIL ' + name); } };

const s = html.indexOf('var PAYROLL_TARGET_DEFAULTS');
const e = html.indexOf('\nfunction _cleanSuggestLine(sg)', s);
check('module present', s > 0 && e > s);
const win = {};
new Function('window', 'document', 'setTimeout', 'clearTimeout', html.slice(s, e))(win, { getElementById: () => null }, () => 0, () => {});
const P = win.PentaPayTarget;
const near = (a, b, tol) => Math.abs(a - b) <= (tol == null ? 0.01 : tol);

const D = P.norm({});
check('defaults: 45% target, 8h day, 250 days', D.target_pct === 45 && D.hours_per_day === 8 && D.days_per_year === 250);
check('federal taxes prefilled', D.taxes.some(t => /Social Security/.test(t.name) && t.rate_pct === 6.2) && D.taxes.some(t => /Medicare/.test(t.name) && t.rate_pct === 1.45) && D.taxes.some(t => /FUTA/.test(t.name) && t.rate_pct === 0.6 && t.wage_base === 7000));
check('state taxes left blank to fill in', D.taxes.some(t => /State unemployment/.test(t.name) && t.rate_pct === null));

// $17.50 x 8 x 250 = $35,000/yr. SS 6.2 + Medicare 1.45 + FUTA 0.6 x 7000/35000 (0.12) = 7.77%
const tx = P.taxFor(17.5, {});
check('yearly pay = wage x hours x days', near(tx.yearly, 35000));
check('wage cap spreads FUTA: 0.6% on first $7,000 of $35,000 = 0.12%', near(tx.lines.find(l => /FUTA/.test(l.name)).eff_pct, 0.12));
check('federal total 7.77%', near(tx.eff_pct, 7.77));
const ma = P.taxFor(17.5, { taxes: D.taxes.concat([{ name: 'MA UI', rate_pct: 2.42, wage_base: 15000 }]) });
check('state line with its own cap added', near(ma.eff_pct, 7.77 + 2.42 * 15000 / 35000));
check('blank-rate lines cost nothing', P.taxFor(17.5, { taxes: [{ name: 'SUTA', rate_pct: '' }] }).eff_pct === 0);

// Real people, real wages.
const crew = [{ name: 'Ana P', pay_rate: 19 }, { name: 'Blanca B', pay_rate: 22 }, { name: 'Oneida R', pay_rate: 16 }];
const st = P.teamStat(1180, crew, 455, { taxes: [{ name: 'flat', rate_pct: 10 }] });
const wages = (19 + 22 + 16) * 455 / 60;
check('wages = each person\'s own rate x paid hours', near(st.pay, wages));
check('taxes on top of real wages', near(st.tax, wages * 0.10) && near(st.cost, wages * 1.10));
check('payroll % from real cost', near(st.pct, wages * 1.10 / 1180 * 100));
check('per-person breakdown kept', st.people.length === 3 && st.people[1].wage === 22);
const mixed = P.teamStat(800, [{ name: 'A', pay_rate: 15 }, { name: 'B', pay_rate: null }], 480, { fallback_wage: 18, taxes: [] });
check('no wage on file -> fallback, flagged', mixed.missing === 1 && near(mixed.pay, (15 + 18) * 8));
const cheap = P.teamStat(900, [{ pay_rate: 15 }, { pay_rate: 15 }, { pay_rate: 15 }], 480, { taxes: [] });
const dear = P.teamStat(900, [{ pay_rate: 22 }, { pay_rate: 22 }, { pay_rate: 22 }], 480, { taxes: [] });
check('who is on the team changes the cost', dear.cost > cheap.cost && cheap.status === 'green' && dear.status === 'red');
check('over target: dollars needed', near(dear.needRev, dear.cost / 0.45 - 900));
check('over target: minutes to cut', near(dear.cutMins, 480 - 900 * 0.45 / (dear.cost / 480)));
check('suggestion names the fix', /To hit 45%: add ~\$\d+ of work/.test(P.suggestion({ people: [1, 2, 3] }, dear, {})));
check('crew average of real wages, field staff only', near(P.crewAverage([{ pay_rate: 16 }, { pay_rate: 20 }, { pay_rate: null }, { pay_rate: 30, work_type: 'admin' }]), 18));

check('board passes the real people on the team that day', /PentaPayTarget\.setTeam\(_calGen, row\.team, _safeTeam, row\.rev, \(typeof getTeamEmployees === 'function' \? getTeamEmployees\(row\.team, calDateKey\) : \[\]\), totalMins\)/.test(html));
check('board shows wages + taxes = cost per team', /'Wages ' \+ money\(s\.pay\) \+ ' \+ taxes ' \+ money\(s\.tax\) \+ ' = <b>' \+ money\(s\.cost\)/.test(html));
check('board: chip next to headcount', /<span id="tl-pay-'\+_safeTeam\+'"/.test(html));
check('board: drive minutes feed it', /PentaPayTarget\.setDrive\(gen, teamId, m\)/.test(html));
check('board: only for people who can see team revenue', /PentaPayTarget\.begin\(_calGen, calDateKey, \(typeof _pentaCan !== 'function'\) \|\| _pentaCan\('see_team_revenue'\)\)/.test(html));
check('panel slot under the board, above the map', /<div id="smart-day-wrap"[^>]*><\/div>\s*<!-- Payroll check[^>]*-->\s*<div id="cal-payroll-slot"><\/div>/.test(html) && html.indexOf('id="cal-payroll-slot"') < html.indexOf('id="schedule-inline-map-wrap"'));
check('panel paints after every board render', /PentaBoardLive\.afterRender\(\);[^\n]*\n\s*try \{ if \(window\.PentaPayTarget\) window\.PentaPayTarget\.afterRender\(window\._calRenderGen\)/.test(html));
check('week view clears it', /if \(_yrSlotW\) _yrSlotW\.innerHTML = '';\s*try \{ if \(window\.PentaPayTarget\) window\.PentaPayTarget\.clear\(\)/.test(html));
check('admin: fill-in tax list with add/remove', /id="pt-tax-rows"/.test(html) && /onclick="_payrollTaxAdd\(\)"/.test(html) && /_payrollTaxRemove\(' \+ i \+ '\)/.test(html));
check('admin: shows the math per tax line', /% on the first ' \+ m\(l\.wage_base\) \+ ' of ' \+ m\(tx\.yearly\)/.test(html));
check('admin: no average-wage input any more', !/id="pt-wage"/.test(html) && !/id="pt-burden"/.test(html));
check('saved to business_settings.payroll_target', /settings\.payroll_target = norm\(next\)/.test(html));
check('never writes jobs', !/from\('jobs'\)/.test(html.slice(s, html.indexOf('// ═══ Day Recap', s))));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
