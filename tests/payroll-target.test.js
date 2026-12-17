// Payroll target: crew payroll % per team/day on the schedule board.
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
const near = (a, b, tol) => Math.abs(a - b) <= (tol || 0.01);

const T = P.targets({});
check('defaults: $17.50, 10%, 8h, 45%', T.cfg.wage === 17.5 && T.cfg.burden_pct === 10 && T.cfg.hours_per_day === 8 && T.cfg.target_pct === 45);
check('loaded wage $19.25', near(T.loaded, 19.25));
check('target ~$42.78 per paid hour', near(T.revPerHour, 42.78));
check('target ~$342 per cleaner per 8h day', near(T.revPerDay, 342.22));
check('blank / zero settings fall back to defaults', P.targets({ wage: '', target_pct: 0 }).cfg.wage === 17.5);
check('target scales with wage', near(P.targets({ wage: 19 }).revPerDay, 19 * 1.1 * 8 / 0.45));

const ok = P.teamStat(1035, 3, 480, {});
check('3 cleaners, 8h, $1,035 -> ~44.6% green', near(ok.pct, 44.64) && ok.status === 'green' && near(ok.perCleaner, 345));
const bad = P.teamStat(870, 3, 480, {});
check('$290 per cleaner -> ~53% red', near(bad.pct, 53.1, 0.1) && bad.status === 'red');
check('red day: dollars needed to hit target', near(bad.needRev, 462 / 0.45 - 870, 0.5));
check('red day: minutes to cut per cleaner', near(bad.cutMins, 480 - 870 * 0.45 / (19.25 * 3) * 60, 0.5));
check('amber between target and +4', P.teamStat(975, 3, 480, {}).status === 'amber');
check('no cleaners -> no stat', P.teamStat(1000, 0, 480, {}) === null);
check('suggestion names the fix', /To hit 45%: add ~\$\d+ of work/.test(P.suggestion({ cleaners: 3 }, bad, T)));
check('suggestion when on target', /^On target\./.test(P.suggestion({ cleaners: 3 }, ok, T)));
check('long day flagged', /Long day/.test(P.suggestion({ cleaners: 3 }, P.teamStat(2000, 3, 560, {}), T)));

check('board: chip next to headcount', /<span id="tl-pay-'\+_safeTeam\+'"/.test(html));
check('board: team registered with rev, cleaners, clean minutes', /PentaPayTarget\.setTeam\(_calGen, row\.team, _safeTeam, row\.rev, empCount, totalMins\)/.test(html));
check('board: drive minutes feed it', /PentaPayTarget\.setDrive\(gen, teamId, m\)/.test(html));
check('board: only for people who can see team revenue', /PentaPayTarget\.begin\(_calGen, calDateKey, \(typeof _pentaCan !== 'function'\) \|\| _pentaCan\('see_team_revenue'\)\)/.test(html));
check('panel slot under the board, above the map', /<div id="smart-day-wrap"[^>]*><\/div>\s*<!-- Payroll check[^>]*-->\s*<div id="cal-payroll-slot"><\/div>/.test(html) && html.indexOf('id="cal-payroll-slot"') < html.indexOf('id="schedule-inline-map-wrap"'));
check('panel paints after every board render', /PentaBoardLive\.afterRender\(\);[^\n]*\n\s*try \{ if \(window\.PentaPayTarget\) window\.PentaPayTarget\.afterRender\(window\._calRenderGen\)/.test(html));
check('week view clears it', /cal-year-rev-slot'\); if \(_yrSlotW\) _yrSlotW\.innerHTML = '';\s*try \{ if \(window\.PentaPayTarget\) window\.PentaPayTarget\.clear\(\)/.test(html));
check('admin settings saved to business_settings.payroll_target', /settings\.payroll_target = norm\(next\)/.test(html) && /id="admin-payroll-target-sec"/.test(html));
check('never writes jobs', !/from\('jobs'\)/.test(html.slice(s, e)));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
