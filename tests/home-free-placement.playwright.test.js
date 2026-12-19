// hs01: home screen icons -- real Chromium, real pointer drags, against
// the REAL home-screen CSS and JS extracted from index.html.
//   1. An icon dropped on an empty bottom-row cell stays there (no snap-up)
//      and nothing else moves.
//   2. Holding an icon at the right edge flips to the next page; dropping
//      there puts it on that page, and it is still there after a reload.
//   3. A drop on the side of another icon moves it (no folder); a drop held
//      over the middle of another icon's picture makes a folder.
//   4. Leaving edit mode doesn't leave extra empty pages.
//
// Run with: node tests/home-free-placement.playwright.test.js

const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const src = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
function extract(a, b, label) {
  const s = src.indexOf(a); const e = src.indexOf(b, s + 1);
  if (s < 0 || e < 0) { console.error('FAIL: could not extract ' + label); process.exit(1); }
  return src.slice(s, e);
}
const css = extract('<style>', '</style>', 'style').slice('<style>'.length);
const homeJs = extract('var HOME_PAGE_CAPACITY = 20;', '// Exit edit mode when tapping empty area', 'home js');
const exitClick = extract('// Exit edit mode when tapping empty area', '// ═══', 'exit click');
const homeMarkup = extract('<div id="home-view">', '<div class="home-folder-overlay"', 'home markup');
const navMarkup = '<div class="bottom-nav"><div class="nav-half nav-half-left" id="nav-half-left"></div><button class="nav-btn nav-btn-claire" id="nav-claire">C</button><div class="nav-half nav-half-right" id="nav-half-right"></div></div>';

const APPS = ['cal', 'gps', 'messages', 'a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7', 'a8'];
const stubs = `
  var LUCIDE = {};
  var _pentaSchedBadgeCount = 0, _pentaCachedRole = 'owner';
  function _refreshClientHealthBadge(){} function _refreshSchedTileBadge(){} function applyPermissions(){}
  function getCurrentActor(){ return 'Tom'; } function showTab(){}
  var HOME_APPS = ${JSON.stringify(APPS)}.map(function(id, i){ return { id: id, label: id.toUpperCase(), grad: 'hsl(' + (i * 33) + ',70%,50%)', iconHtml: '', go: function(){ window.__opened = id; } }; });
`;
const page_html = `<!DOCTYPE html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style></head>
<body>${homeMarkup}<div class="home-folder-overlay" id="home-folder-overlay"><div class="home-folder-sheet" id="home-folder-sheet"></div></div>${navMarkup}
<script>${stubs}${homeJs}${exitClick}
document.getElementById('home-view').classList.add('active');
window.__boot = function(){ window.__homeStateCache = null; renderHomeScreen(); };
window.__boot();
</script></body></html>`;

let n = 0, bad = 0;
function ok(label, cond, extra) { if (cond) { n++; console.log('  ok  ' + label); } else { bad++; console.log('  FAIL ' + label + (extra ? ' -- ' + extra : '')); } }

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.route('http://test.local/', r => r.fulfill({ contentType: 'text/html', body: page_html }));
  await page.goto('http://test.local/');

  const state = () => page.evaluate(() => JSON.parse(JSON.stringify(_homeState())));
  const ids = (pg) => (pg || []).map(s => s ? (s.type === 'folder' ? 'F:' + s.apps.join('+') : s.id) : null);
  const center = async (sel) => { const b = await page.locator(sel).first().boundingBox(); return { x: b.x + b.width / 2, y: b.y + b.height / 2, b }; };
  async function longPressDrag(fromSel, toFn, opts) {
    opts = opts || {};
    const a = await center(fromSel);
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.waitForTimeout(opts.alreadyEditing ? 50 : 650);
    const to = await toFn();
    await page.mouse.move((a.x + to.x) / 2, (a.y + to.y) / 2, { steps: 4 });
    await page.mouse.move(to.x, to.y, { steps: 6 });
    if (opts.hold) await page.waitForTimeout(opts.hold);
    if (opts.then) await opts.then();
    await page.mouse.up();
    await page.waitForTimeout(80);
  }

  let s = await state();
  const first = ids(s.pages[0]);
  ok('starts with apps packed on page 1', first[0] === 'a1' && first.length === 8, JSON.stringify(first));
  ok('page 1 shows a full grid of cells (20)', await page.locator('.home-page[data-page-idx="0"] .home-grid > *').count() === 20);

  // 1. drop on an empty bottom-row cell (cell 17 = row 5, col 2)
  await longPressDrag('.home-app[data-app-id="a2"]', () => center('.home-page[data-page-idx="0"] .home-empty-cell[data-slot-idx="17"]'));
  s = await state();
  const p0 = ids(s.pages[0]);
  ok('icon stays exactly where it was dropped (bottom row)', p0[17] === 'a2', JSON.stringify(p0));
  ok('its old spot is left empty', p0[1] === null);
  ok('no other icon moved', p0[0] === 'a1' && p0[2] === 'a3' && p0[7] === 'a8');
  ok('drawn in the bottom row on screen', (await center('.home-app[data-app-id="a2"]')).b.y > (await center('.home-app[data-app-id="a8"]')).b.y + 200);

  // 2. hold at the right edge -> next page, drop there
  await page.evaluate(() => homeEnterEditMode());
  await longPressDrag('.home-app[data-app-id="a3"]', async () => ({ x: 386, y: 300 }), {
    alreadyEditing: true, hold: 1100,
    then: async () => {
      const cell = await page.evaluate(() => { const r = document.querySelector('.home-page[data-page-idx="1"] .home-empty-cell[data-slot-idx="5"]').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
      await page.mouse.move(cell.x, cell.y, { steps: 6 });
      await page.waitForTimeout(450);
    },
  });
  const wrapPage = await page.evaluate(() => _homeCurrentPageIdx());
  s = await state();
  ok('holding at the right edge flipped to page 2', wrapPage === 1, 'page ' + wrapPage);
  ok('icon dropped on page 2', ids(s.pages[1])[5] === 'a3', JSON.stringify(ids(s.pages[1])));
  ok('and removed from page 1 (spot left empty)', ids(s.pages[0])[2] === null && ids(s.pages[0]).indexOf('a3') < 0);
  await page.evaluate(() => window.__boot());
  s = await state();
  ok('still on page 2 after reload (no pull-back to page 1)', ids(s.pages[1])[5] === 'a3' && ids(s.pages[0])[17] === 'a2', JSON.stringify(s.pages.map(ids)));

  // 3a. drop on the right side of another icon -> moves, no folder
  await page.evaluate(() => { _homeCurrentPageIdx() !== 0 && (document.getElementById('home-pages-wrap').scrollLeft = 0); homeEnterEditMode(); });
  await page.waitForTimeout(100);
  await longPressDrag('.home-app[data-app-id="a4"]', async () => { const b = (await center('.home-app[data-app-id="a1"]')).b; return { x: b.x + b.width - 3, y: b.y + 20 }; }, { alreadyEditing: true });
  s = await state();
  ok('drop on the side of an icon moves it next to it, no folder', ids(s.pages[0])[1] === 'a4' && !s.pages[0].some(x => x && x.type === 'folder'), JSON.stringify(ids(s.pages[0])));

  // 3b. held over the middle of another icon's picture -> folder
  await longPressDrag('.home-app[data-app-id="a5"]', async () => { const b = await page.locator('.home-app[data-app-id="a6"] .home-app-icon').boundingBox(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; }, { alreadyEditing: true });
  s = await state();
  ok('drop on the middle of an icon makes a folder', s.pages[0].some(x => x && x.type === 'folder' && x.apps.join() === 'a6,a5'), JSON.stringify(ids(s.pages[0])));

  // 4. leaving edit mode tidies pages
  await page.evaluate(() => homeExitEditMode());
  s = await state();
  ok('no extra empty pages left behind', s.pages.length === 2, 'pages ' + s.pages.length);
  ok('saved without trailing empty cells', JSON.parse(await page.evaluate(() => localStorage.getItem('home_pages'))).pages.every(p => !p.length || p[p.length - 1] !== null));

  // 5. a touch the browser cancels (Safari scrolling) puts the icon back
  const before = JSON.stringify((await state()).pages);
  {
    const a = await center('.home-app[data-app-id="a7"]');
    await page.mouse.move(a.x, a.y); await page.mouse.down(); await page.waitForTimeout(650);
    await page.mouse.move(a.x + 60, a.y + 300, { steps: 5 });
    await page.evaluate(() => document.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true })));
    await page.mouse.up(); await page.waitForTimeout(80);
  }
  const noDrag = await page.evaluate(() => !_homeDrag && !document.querySelector('.home-app-clone'));
  await page.evaluate(() => homeExitEditMode());
  ok('a cancelled touch puts the icon back (no stray drop)', JSON.stringify((await state()).pages) === before && noDrag, JSON.stringify((await state()).pages.map(ids)));
  ok('page scrolling is blocked while an icon is held', src.includes("document.addEventListener('touchmove', function(e) {\n  if (_homeDrag) { try { e.preventDefault(); } catch (err) {} }\n}, { passive: false });"));

  // tap still opens an app outside edit mode
  await page.locator('.home-app[data-app-id="a1"]').click();
  ok('tap still opens the app', await page.evaluate(() => window.__opened) === 'a1');

  ok('no page errors', errors.length === 0, errors.join(' | '));
  await page.screenshot({ path: process.env.HOME_SHOT || '/dev/null' }).catch(() => {});
  await browser.close();
  console.log(n + ' passed' + (bad ? ', ' + bad + ' FAILED' : ''));
  process.exit(bad ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
