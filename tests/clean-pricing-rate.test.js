// Tom 2026-12-14: "What I charge per hour per cleaner so it can accurately
// tell me what I should charge." Suggested price = typical crew minutes x rate.
const fs = require('fs'); const path = require('path'); const assert = require('assert'); const vm = require('vm');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const start = html.indexOf('// cs02: what Tom charges per cleaner per hour');
const end = html.indexOf('function _cleanStatsSummaryHtml(st, client) {', start);
assert(start > 0 && end > start, 'module present');
const ctx = { window: {}, Math, String, parseFloat, isNaN, Promise, console, document: { getElementById: () => null } }; vm.createContext(ctx);
vm.runInContext(html.slice(start, end), ctx);
const P = ctx.window.PentaCleanPricing;
let n = 0; const ok = (name, cond) => { assert(cond, name); n++; console.log('  ok  ' + name); };

const conf = { per_cleaner_hour: 55, by_freq: { 'RMS-WEK': 50, OMS: 70 } };
ok('weekly uses its own rate', P.rateFrom(conf, 'RMS - WEK') === 50);
ok('blank frequency falls back to the default', P.rateFrom(conf, 'RMS - EOW') === 55);
ok('one-time rate', P.rateFrom(conf, 'OMS') === 70);
ok('no rate set -> nothing suggested', P.rateFrom({}, 'RMS - EOW') == null && P.suggestFrom(180, null, 150) == null);

let s = P.suggestFrom(180, 50, 150);            // 3 cleaners x 1h at $50
ok('180 crew min at $50 = $150, priced right', s.price === 150 && s.gap === 0 && s.kind === 'ok');
s = P.suggestFrom(298, 50, 175);                // Favit-like
ok('rounds to $5 and shows the raise', s.price === 250 && s.gap === 75 && s.pct === 43 && s.kind === 'raise');
s = P.suggestFrom(120, 50, 140);
ok('flags clients above the rate', s.price === 100 && s.kind === 'over');
ok('no price on file', P.suggestFrom(180, 50, null).kind === 'noprice');

ok('admin section saves to business_settings.clean_pricing', html.includes('id="admin-clean-pricing-sec"') && html.includes('settings.clean_pricing = next'));
ok('admin open loads it', html.includes('try { _loadCleanPricing(); } catch(e){}'));
ok('summary card shows Should charge', html.includes("row('Should charge'"));
ok('client card shows Should charge', html.includes('💲 Should charge'));
ok('sort: biggest raise needed', html.includes("{ id: 'raise_desc',") && html.includes("case 'raise_desc':"));
console.log(n + ' passed');
