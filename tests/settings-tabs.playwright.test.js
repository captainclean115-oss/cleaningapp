// st01: Admin -> Settings (gear icon) with tabs Company / Connect /
// Onboard / Team / More. Health scoring settings live behind the gear in
// Churn Risk; schedule audit opens from Open Items. No real data.
// Run with: node tests/settings-tabs.playwright.test.js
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
    window.getCurrentAppRole = function() { return 'owner'; };
    try { localStorage.removeItem('penta_settings_tab'); } catch (e) {}
  });

  const tile = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8').includes("{ id: 'admin',      label: 'Settings',   grad");
  ok('launcher says Settings', tile);
  ok('gear icon defined', await page.evaluate(() => typeof LUCIDE !== 'undefined' && /<circle cx="12" cy="12" r="3"\/>/.test(LUCIDE['settings'] || '')));

  await page.evaluate(() => openAdminScreen());
  await page.waitForTimeout(400);
  ok('title is Settings', await page.evaluate(() => document.querySelector('#admin-view .admin-title').textContent.trim() === 'Settings'));
  const labels = await page.evaluate(() => [...document.querySelectorAll('#set-tabs .set-tab')].map(b => b.textContent));
  ok('five tabs in order', labels.join(',') === 'Company,Connect,Onboard,Team,More', labels.join(','));
  ok('opens on Company', await page.evaluate(() => document.getElementById('set-pane-company').classList.contains('active') && !document.getElementById('set-pane-connect').classList.contains('active')));
  ok('all tabs fit on a phone', await page.evaluate(() => { var bar = document.getElementById('set-tabs'); return bar.scrollWidth <= bar.clientWidth + 1; }));

  const where = await page.evaluate(() => {
    var m = {};
    ['admin-plan-sec','admin-clean-pricing-sec','admin-payroll-target-sec','admin-payroll-sec','admin-pay-week-sec','admin-offices-sec','admin-scheduling-rules-sec',
     'admin-phone-sms-sec','admin-geotab-sec','admin-grokbot-sec','admin-apikeys-sec','admin-agents-sec',
     'admin-client-import-sec','admin-staff-import-sec','admin-handbook-sec','admin-maids-import-sec','pentaBannerBody','admin-rows','admin-recurring-projection-sec']
      .forEach(function(id) { var e = document.getElementById(id); var p = e && e.closest('.set-pane'); m[id] = p ? p.id.replace('set-pane-', '') : null; });
    return m;
  });
  const want = { 'admin-plan-sec': 'company', 'admin-clean-pricing-sec': 'company', 'admin-payroll-target-sec': 'company', 'admin-payroll-sec': 'company',
    'admin-pay-week-sec': 'company', 'admin-offices-sec': 'company', 'admin-scheduling-rules-sec': 'company',
    'admin-phone-sms-sec': 'connect', 'admin-geotab-sec': 'connect', 'admin-grokbot-sec': 'connect', 'admin-apikeys-sec': 'connect', 'admin-agents-sec': 'connect',
    'admin-client-import-sec': 'onboard', 'admin-staff-import-sec': 'onboard', 'admin-handbook-sec': 'onboard', 'admin-maids-import-sec': 'onboard',
    'pentaBannerBody': 'team', 'admin-rows': 'more', 'admin-recurring-projection-sec': 'more' };
  Object.keys(want).forEach(k => ok(k + ' is under ' + want[k], where[k] === want[k], String(where[k])));

  await page.click('#set-tab-onboard');
  ok('tap switches tab', await page.evaluate(() => document.getElementById('set-pane-onboard').classList.contains('active') && !document.getElementById('set-pane-company').classList.contains('active')));
  ok('Import clients visible on Onboard', await page.evaluate(() => !!document.getElementById('admin-client-import-sec').offsetParent));
  ok('Pricing hidden on Onboard', await page.evaluate(() => !document.getElementById('admin-clean-pricing-sec').offsetParent));
  await page.evaluate(() => { closeAdminScreen(); openAdminScreen(); });
  ok('remembers last tab', await page.evaluate(() => document.getElementById('set-pane-onboard').classList.contains('active')));
  ok('sign out stays at the bottom of every tab', await page.evaluate(() => { var b = document.querySelector('#admin-view button[onclick="pentaSignOut()"]'); return !!b && !b.closest('.set-pane'); }));

  await page.evaluate(() => { document.getElementById('set-pane-team').querySelectorAll(':scope > *').forEach(function(e) { e.style.display = 'none'; }); PentaSettingsTabs.refresh(); });
  ok('a tab with nothing usable is hidden', await page.evaluate(() => document.getElementById('set-tab-team').style.display === 'none' && document.getElementById('set-tab-company').style.display === ''));

  ok('health settings + audit gone from Settings', await page.evaluate(() => { var v = document.getElementById('admin-view'); return !v.querySelector('#ch-cfg-enabled') && !v.querySelector('#admin-schedule-audit-sec'); }));
  await page.evaluate(() => { closeAdminScreen(); openClientHealthView(); });
  ok('Churn Risk has a settings gear, closed at first', await page.evaluate(() => !!document.getElementById('ch-settings-btn') && document.getElementById('ch-settings').style.display === 'none'));
  await page.click('#ch-settings-btn');
  ok('gear shows the three scoring settings', await page.evaluate(() => { var p = document.getElementById('ch-settings'); return p.style.display === 'block' && ['ch-cfg-enabled','ch-cfg-drop','ch-cfg-sms'].every(function(id) { return p.querySelector('#' + id); }); }));
  ok('Churn icon opens the real Churn Risk screen', /\{ id: 'churn',[\s\S]{0,300}go: function\(\)\{ if \(typeof openClientHealthView === 'function'\) openClientHealthView\(\); \} \}/.test(fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8')));
  await page.evaluate(() => { closeClientHealthView(); openOpenItemsView(); });
  await page.waitForTimeout(200);
  await page.evaluate(() => { window._runScheduleAudit = function() { return Promise.resolve(); }; });
  await page.click('#oi-audit-btn');
  await page.waitForTimeout(200);
  ok('Open Items opens schedule audit on top', await page.evaluate(() => document.getElementById('schedule-audit-view').classList.contains('active') && document.getElementById('open-items-view').classList.contains('active') && !document.getElementById('admin-view').classList.contains('active')));
  await page.evaluate(() => closeScheduleAuditView());
  ok('closing audit returns to Open Items, not Settings', await page.evaluate(() => document.getElementById('open-items-view').classList.contains('active') && !document.getElementById('admin-view').classList.contains('active')));

  ok('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
  console.log(`\n${n} passed, ${bad} failed`);
  process.exit(bad ? 1 : 0);
})();
