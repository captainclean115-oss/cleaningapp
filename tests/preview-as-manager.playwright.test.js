// mp02: "Preview as manager" on a manager's staff profile. Real page in
// Chrome; the real getCurrentAppRole / getPermissions / _pentaCan /
// applyPermissions are used (only the login token and the users row are
// faked). Fake people only.
//
// Run with: node tests/preview-as-manager.playwright.test.js

const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const ROOT = path.join(__dirname, '..');
let n = 0, bad = 0;
function ok(label, cond, extra) { if (cond) { n++; console.log('  ok  ' + label); } else { bad++; console.log('  FAIL ' + label + (extra ? ' -- ' + extra : '')); } }

(async () => {
  const browser = await chromium.launch();
  const page = await (await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 })).newPage();
  const errors = [], dialogs = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('dialog', d => { dialogs.push(d.message()); d.accept(); });
  await page.route('**/*', r => {
    const u = r.request().url();
    if (u.startsWith('http://app.local/')) {
      const f = path.join(ROOT, u.replace('http://app.local/', '').split('?')[0] || 'index.html');
      return fs.existsSync(f) ? r.fulfill({ path: f }) : r.fulfill({ status: 404, body: '' });
    }
    return r.abort();
  });
  await page.goto('http://app.local/index.html', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1200);

  await page.evaluate(() => {
    document.documentElement.classList.remove('pre-auth');
    var l = document.getElementById('penta-login-screen'); if (l) l.style.display = 'none';
    window._pentaParseAuthToken = function() { return { user: { id: 'auth-owner', user_metadata: {} } }; };
    _pentaCachedRole = 'owner'; _pentaCachedRoleUserId = 'auth-owner';
    window.__row = { id: 'u-mgr-1', role: 'manager', manager_permissions: { quote_icon: false, inbox_icon: false, new_client_icon: false, see_job_price: false, do_add_job: false, teams_visible: ['B1'] } };
    function q() {
      var b = {
        select: function() { return b; }, eq: function() { return b; }, is: function() { return b; }, order: function() { return b; }, limit: function() { return b; },
        maybeSingle: function() { return new Promise(function(r) { setTimeout(function() { r({ data: window.__row, error: null }); }, 10); }); },
        then: function(res, rej) { return new Promise(function(r) { setTimeout(function() { r({ data: [], error: null }); }, 10); }).then(res, rej); }
      };
      return b;
    }
    window.__fakeSb = { from: q, rpc: function() { return Promise.resolve({ data: null, error: null }); } };
    try { renderHomeScreen(); applyPermissions(); } catch (e) {}
  });

  const state = () => page.evaluate(() => {
    var quote = document.querySelector('#home-pages-wrap [data-app-id="quote"]');
    var nc = document.querySelector('[data-permission="new_client_icon"]');
    return { role: getCurrentAppRole(), price: _pentaCan('see_job_price'), add: _pentaCan('do_add_job'), b3: _pentaCanSeeTeam('B3'), b1: _pentaCanSeeTeam('B1'),
             quoteHidden: !quote || getComputedStyle(quote).display === 'none', quoteExists: !!quote,
             ncHidden: !!nc && nc.style.display === 'none', chip: !!document.getElementById('pentaMgrPreviewChip'),
             dockMsgs: !!document.querySelector('[data-dock-id="messages"]'), dockCal: !!document.querySelector('[data-dock-id="cal"]'),
             staffSheet: (function(){ var e = document.getElementById('staff-sheet'); return !!e && getComputedStyle(e).display !== 'none'; })() };
  });

  let s = await state();
  ok('as owner: everything shows', s.role === 'owner' && s.price && s.add && s.b3 && s.quoteExists && !s.quoteHidden && !s.ncHidden, JSON.stringify(s));

  // The link sits under "Manage permissions ->" on a manager's profile.
  await page.evaluate(async () => {
    window.supabaseClient = window.__fakeSb;
    var w = document.createElement('div');
    w.innerHTML = '<div id="t-status"></div><div id="t-tw"><input type="checkbox" id="t-tg"></div><div id="t-perm"></div>';
    document.body.appendChild(w);
    await _renderManagerAccessSection({ name: 'Made Up Manager', auth_user_id: 'auth-mgr-1' },
      { statusEl: document.getElementById('t-status'), toggleWrap: document.getElementById('t-tw'), toggleEl: document.getElementById('t-tg'), permLinkEl: document.getElementById('t-perm') });
  });
  let link = await page.evaluate(() => { var e = document.querySelector('[data-mgr-preview-link]'); return e && e.textContent; });
  ok('profile shows "Preview as manager"', link === 'Preview as manager \u2192', link);

  await page.evaluate(() => document.querySelector('[data-mgr-preview-link]').click());
  await page.waitForTimeout(400);
  await page.evaluate(() => { window.supabaseClient = undefined; });
  s = await state();
  ok('preview acts as a manager', s.role === 'manager', JSON.stringify(s));
  ok('her blocked items are blocked (price, add job)', s.price === false && s.add === false, JSON.stringify(s));
  ok('only her teams show', s.b1 === true && s.b3 === false, JSON.stringify(s));
  ok('apps she is not allowed are hidden (Quote, + New Client)', s.quoteHidden && s.ncHidden, JSON.stringify(s));
  ok('an app switched off is gone from her dock too (Messages), others stay', !s.dockMsgs && s.dockCal, JSON.stringify(s));
  let chip = await page.evaluate(() => { var c = document.getElementById('pentaMgrPreviewChip'); return c && { t: c.innerText, z: Number(c.style.zIndex) }; });
  ok('PREVIEW bar names her and says changes are real', chip && /Made Up Manager/.test(chip.t) && /Changes you make are real/.test(chip.t) && chip.z > 9000, JSON.stringify(chip));
  ok('owner-only checks see a manager too', await page.evaluate(() => _pentaIsOwnerOrAdmin() === false));

  await page.click('#pentaMgrPreviewChip .penta-preview-chip__exit');
  await page.waitForTimeout(300);
  s = await state();
  ok('Exit puts everything back', s.role === 'owner' && s.price && s.add && s.b3 && !s.quoteHidden && !s.ncHidden && !s.chip, JSON.stringify(s));
  ok('Exit lands on the home screen (dock back, not the Staff list)', s.dockMsgs && !s.staffSheet, JSON.stringify(s));

  // Not a manager: no preview.
  await page.evaluate(async () => {
    window.__row = { id: 'u-emp', role: 'employee', manager_permissions: {} };
    window.supabaseClient = window.__fakeSb;
    await pentaEnterManagerPreview({ name: 'Made Up Cleaner', auth_user_id: 'auth-emp' });
    window.supabaseClient = undefined;
  });
  ok('non-managers cannot be previewed as a manager', await page.evaluate(() => !window.__pentaMgrPreview && getCurrentAppRole() === 'owner') && dialogs.some(d => /Grant manager access first/.test(d)));

  ok('no page errors', errors.length === 0, errors.join(' | '));
  await browser.close();
  console.log(`\n${n} passed, ${bad} failed`);
  process.exit(bad ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
