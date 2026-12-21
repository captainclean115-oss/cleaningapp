// "Manage permissions ->" did nothing on iPhone: the Manager Permissions
// sheet opened at z-index 600, hidden behind the staff screen
// (#staff-modal, z-index 9000) it is opened from. This drives the real
// page in Chrome and checks the sheet is actually the thing on top, and
// that Save still works. Fake people only.
//
// Run with: node tests/manage-permissions-sheet-visible.playwright.test.js

const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const ROOT = path.join(__dirname, '..');
let n = 0, bad = 0;
function ok(label, cond, extra) { if (cond) { n++; console.log('  ok  ' + label); } else { bad++; console.log('  FAIL ' + label + (extra ? ' -- ' + extra : '')); } }

(async () => {
  const browser = await chromium.launch();
  const page = await (await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 })).newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('dialog', d => { errors.push('dialog: ' + d.message()); d.accept(); });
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
    window.__updates = [];
    function q(table) {
      var b = {
        select: function() { return b; }, eq: function() { return b; }, is: function() { return b; }, order: function() { return b; }, limit: function() { return b; },
        maybeSingle: function() { return Promise.resolve({ data: table === 'users' ? { id: 'u-mgr-1', role: 'manager', manager_permissions: {} } : null, error: null }); },
        update: function(v) { window.__updates.push(v); return { eq: function() { return Promise.resolve({ error: null }); } }; },
        then: function(res, rej) { return Promise.resolve({ data: [], error: null }).then(res, rej); }
      };
      return b;
    }
    window.supabaseClient = { from: q, rpc: function() { return Promise.resolve({ data: null, error: null }); } };
    window.getCurrentAppRole = function() { return 'owner'; };
    window._pentaParseAuthToken = function() { return { user: { id: 'auth-owner' } }; };
    // the staff screen the button lives on
    document.getElementById('staff-modal').style.display = 'block';
  });

  await page.evaluate(() => openManagerPermissionsModal({ name: 'Made Up Manager', auth_user_id: 'auth-mgr-1' }));
  await page.waitForTimeout(300);
  let r = await page.evaluate(() => {
    var m = document.getElementById('mgr-perms-modal');
    var save = document.getElementById('mgr-perms-save-btn');
    var top = document.elementFromPoint(195, 600);
    return { exists: !!m, onTop: !!(m && top && m.contains(top)), z: m && Number(getComputedStyle(m).zIndex),
             staffZ: Number(getComputedStyle(document.getElementById('staff-modal')).zIndex) };
  });
  ok('the permissions sheet opens', r.exists, JSON.stringify(r));
  ok('it sits above the staff screen it is opened from', r.onTop && r.z > r.staffZ, JSON.stringify(r));

  r = await page.evaluate(() => { var s = document.getElementById('mgr-perms-modal').innerText; return { apps: /Apps on her home screen/i.test(s), quote: !!document.querySelector('#mgr-perms-modal [data-perm-key="quote_icon"]'), msgs: !!document.querySelector('#mgr-perms-modal [data-perm-key="inbox_icon"]') }; });
  ok('there is an Apps section with a switch per app (Quote, Messages)', r.apps && r.quote && r.msgs, JSON.stringify(r));
  await page.click('[data-preset-key="office_manager"]');
  await page.click('#mgr-perms-modal [data-perm-key="quote_icon"]');
  await page.click('#mgr-perms-save-btn');
  await page.waitForTimeout(300);
  r = await page.evaluate(() => ({ u: window.__updates[0], msg: (document.getElementById('mgr-perms-save-msg') || {}).textContent || '' }));
  ok('a preset can be tapped and saved', r.u && r.u.manager_permissions && r.u.manager_permissions.see_job_price === false && r.u.manager_permissions.do_add_job === true, JSON.stringify(r));
  ok('switching an app off saves it off (Quote)', r.u && r.u.manager_permissions.quote_icon === false && r.u.manager_permissions.inbox_icon === true, JSON.stringify(r.u && r.u.manager_permissions));
  await page.waitForTimeout(900);
  ok('the sheet closes after saving, back to the staff screen', await page.evaluate(() => !document.getElementById('mgr-perms-modal') && getComputedStyle(document.getElementById('staff-modal')).display !== 'none'));
  ok('no page errors or alerts', errors.length === 0, errors.join(' | '));

  await browser.close();
  console.log(`\n${n} passed, ${bad} failed`);
  process.exit(bad ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
