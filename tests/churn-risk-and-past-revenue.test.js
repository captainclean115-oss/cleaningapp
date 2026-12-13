// Tom 2026-12-13:
// 1) Client score reads as CHURN RISK (higher = more likely to quit):
//    shown value = 100 - stored health score; rule breaks read "+N".
// 2) Past days on the schedule board showed $0 because they only
//    counted jobs marked done, and Penta never marks jobs done.
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
let pass = 0;
function t(name, fn) { try { fn(); pass++; console.log('  ok  ' + name); } catch (e) { console.error('  FAIL ' + name + ': ' + e.message); process.exit(1); } }

function grabFn(name) {
  const i = html.indexOf('function ' + name + '(');
  assert(i >= 0, name + ' not found');
  const end = html.indexOf('\n}', i);
  return html.slice(i, end + 2);
}
const ctx = {};
new Function('ctx', grabFn('_chChurn') + grabFn('_chSummary') + 'ctx.churn=_chChurn; ctx.sum=_chSummary;')(ctx);

t('churn = 100 - health', () => {
  assert.strictEqual(ctx.churn(85), 15);
  assert.strictEqual(ctx.churn(20), 80);
  assert.strictEqual(ctx.churn(100), 0);
  assert.strictEqual(ctx.churn(72.6), 27);
});
t('server "Schedule: -N pts" becomes "+N churn risk"', () => {
  assert.strictEqual(ctx.sum('Watch. Schedule: −15 pts for 1 completed cleaning'), 'Watch. Schedule: +15 churn risk for 1 completed cleaning');
  assert.strictEqual(ctx.sum('Healthy.'), 'Healthy.');
  assert.strictEqual(ctx.sum(null), '');
});
t('list card shows churn number, not raw score', () => {
  assert(html.includes("'\">' + _chChurn(r.score) + '</div>'") || html.includes('>\' + _chChurn(r.score) + \'</div>'));
  assert(!html.includes("_chBandColor(r.band) + '\">' + r.score + '</div>'"));
});
t('labels flipped', () => {
  assert(html.includes('<div class="mr-title">Churn Risk</div>'));
  assert(html.includes("Churn risk (highest first)"));
  assert(html.includes('Schedule rule breaks: +'));
  assert(!html.includes('Schedule rule breaks: −'));
  assert(html.includes('const churn = 100 - score;'));
});
t('no done-only rule left in revenue paths', () => {
  assert(!/_isPastDay && !j\.done/.test(html));
  assert(!/_tdsIsPastDay && !j\.done/.test(html));
  assert(!/rsTodayK && !j\.done/.test(html));
  assert(!/tpTodayK && !j\.done/.test(html));
});
console.log(pass + ' passed');
