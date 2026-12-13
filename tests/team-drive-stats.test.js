// Tom 2026-12-13: schedule-board team label shows clean hours, drive
// hours and miles; drive tags show on every team and match real distance.
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const vm = require('vm');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');

function slice(startMarker, endMarker) {
  const i = html.indexOf(startMarker); assert(i >= 0, 'missing ' + startMarker);
  const j = html.indexOf(endMarker, i); assert(j > i, 'missing ' + endMarker);
  return html.slice(i, j);
}
const moduleSrc = slice('window.PentaDriveLegs = (function () {', '// Office for a team as');
const helperSrc = slice('function _calHoursLabel(mins) {', '// Office for a team as');

function makeCtx(fetchImpl) {
  const store = {};
  const ctx = {
    window: {}, console, Math, JSON, Date, isNaN,
    localStorage: { getItem: k => store[k] || null, setItem: (k, v) => { store[k] = v; } },
    setTimeout: (f, ms) => setTimeout(f, 0),   // collapse waits in tests
    fetch: fetchImpl,
  };
  vm.createContext(ctx);
  vm.runInContext(moduleSrc + '\n' + helperSrc + '\nthis.D = window.PentaDriveLegs; this.H = _calHoursLabel;', ctx);
  return ctx;
}
// Abington office and two real-ish South Shore points
const office = { lat: 42.0932067, lng: -70.9687121 };
const h1 = { lat: 42.1400, lng: -70.9500 };
const h2 = { lat: 42.1700, lng: -71.0000 };

let pass = 0;
async function t(name, fn) { try { await fn(); pass++; console.log('  ok  ' + name); } catch (e) { console.error('  FAIL ' + name + ': ' + (e && e.stack || e)); process.exit(1); } }

(async () => {
  await t('one OSRM request for a whole team-day; miles + mins per leg', async () => {
    const urls = [];
    const ctx = makeCtx(url => { urls.push(url); return Promise.resolve({ json: () => ({ routes: [{ legs: [
      { duration: 9 * 60, distance: 4.1 * 1609.344 },
      { duration: 8 * 60, distance: 3.9 * 1609.344 },
      { duration: 12 * 60, distance: 6.2 * 1609.344 } ] }] }) }); });
    const legs = await new Promise(r => ctx.D.route([office, h1, h2, office], r));
    assert.strictEqual(urls.length, 1);
    assert.strictEqual(legs.length, 3);
    assert.deepStrictEqual(JSON.parse(JSON.stringify(legs[0])), { mins: 9, miles: 4.1, est: false });
    // second ask is cached: no new request
    await new Promise(r => ctx.D.route([office, h1, h2, office], r));
    assert.strictEqual(urls.length, 1);
  });

  await t('callback is async even when cached (board HTML exists by then)', async () => {
    const ctx = makeCtx(() => Promise.resolve({ json: () => ({ routes: [{ legs: [{ duration: 540, distance: 6600 }] }] }) }));
    await new Promise(r => ctx.D.route([office, h1], r));
    let sync = true, got = false;
    ctx.D.route([office, h1], () => { got = true; assert(!sync, 'answered synchronously'); });
    sync = false;
    await new Promise(r => setTimeout(r, 5));
    assert(got);
  });

  await t('failed server -> estimate marked ~, never blank', async () => {
    const ctx = makeCtx(() => Promise.reject(new Error('429')));
    const legs = await new Promise(r => ctx.D.route([office, h1], r));
    assert.strictEqual(legs.length, 1);
    assert.strictEqual(legs[0].est, true);
    assert(legs[0].mins > 0 && legs[0].miles > 0);
  });

  await t('implausible answers are rejected (shorter than straight line, too fast, too slow)', async () => {
    const ctx = makeCtx(() => Promise.resolve({ json: () => ({}) }));
    const sl = ctx.D.straightMiles(office, h1);           // ~3.3 mi
    assert(sl > 3 && sl < 3.7, 'straight ' + sl);
    assert.strictEqual(ctx.D.plausible(office, h1, 9, sl * 1.25), true);
    assert.strictEqual(ctx.D.plausible(office, h1, 9, sl * 0.5), false);   // road shorter than crow
    assert.strictEqual(ctx.D.plausible(office, h1, 1, sl * 1.2), false);   // 240 mph
    assert.strictEqual(ctx.D.plausible(office, h1, 60, sl * 1.2), false);  // 4 mph
  });

  await t('hours label', async () => {
    const ctx = makeCtx(() => Promise.reject());
    assert.strictEqual(ctx.H(40), '40m');
    assert.strictEqual(ctx.H(60), '1h');
    assert.strictEqual(ctx.H(78), '1.3h');
    assert.strictEqual(ctx.H(620), '10h');
  });

  await t('board label shows houses, clean hours, drive hours + miles, bigger text', async () => {
    assert(html.includes("' clean</span>'"));
    assert(html.includes('id="tl-drive-\'+_safeTeam'));
    assert(html.includes("Math.round(mi) + ' mi'"));
    assert(html.includes('font-size:17px;font-weight:700;color:\'+row.tc'));
    assert(!html.includes("houses')+'<br>'+hoursLabel"));
  });

  await t('drive tags: stale-render guard, de-dupe, miles shown', async () => {
    assert(html.includes('if (window._calRenderGen !== _calGen) return;'));
    assert(html.includes('tag.dataset.pair = _pair;'));
    assert(html.includes("r.miles + 'mi'"));
  });

  console.log(pass + ' passed');
})();
