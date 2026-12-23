// cs01: Admin -> Connections guided setup, against a fake connect-setup.
//   * texting: own phone / Text Request (paste key -> pick line) /
//     RingCentral (paste 3 -> pick a number that can text)
//   * GPS: MyGeotab check and save; password never filled back in
//   * old forms hand off; crew can't open it; errors shown in plain words
// All data is made up.
// Run with: node tests/connect-admin.playwright.test.js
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
    var st = window.__st = { phone: null, gps: { provider: 'geotab', server: 'my.geotab.com', database: 'probe_db', username: 'probe@example.invalid', status: 'active' } };
    window.__calls = [];
    function err(msg) { return { data: null, error: { context: { json: function() { return Promise.resolve({ error: msg }); } } } }; }
    window.supabaseClient = {
      from: function() { var b = { select: function() { return b; }, eq: function() { return b; }, is: function() { return b; }, order: function() { return b; }, limit: function() { return b; }, maybeSingle: function() { window.__tableRead = true; return Promise.resolve({ data: null, error: null }); }, single: function() { return b.maybeSingle(); }, then: function(r) { return Promise.resolve({ data: [], error: null }).then(r); } }; return b; },
      rpc: function() { return Promise.resolve({ data: [], error: null }); },
      functions: { invoke: function(name, opts) {
        var b = opts.body; window.__calls.push([name, b]);
        if (b.action === 'status') return Promise.resolve({ data: JSON.parse(JSON.stringify(st)), error: null });
        if (b.action === 'textrequest_lines') return Promise.resolve(b.api_key === 'good-key-123' ? { data: { lines: [{ id: '7', name: 'Main line', phone: '+15550100001' }] }, error: null } : err('Text Request did not accept that API key'));
        if (b.action === 'ringcentral_numbers') return Promise.resolve({ data: { numbers: [{ phone: '+15550100002', sms: true }, { phone: '+15550100003', sms: false }] }, error: null });
        if (b.action === 'save_phone') {
          st.phone = b.provider === 'text_request' ? { provider: 'text_request', phone: '+15550100001', line_name: 'Main line', status: 'active' }
            : b.provider === 'ringcentral' ? { provider: 'ringcentral', phone: b.phone, status: 'active' } : { provider: 'native_sms', status: 'active' };
          return Promise.resolve({ data: { ok: true }, error: null });
        }
        if (b.action === 'save_geotab') return Promise.resolve(b.password === 'right' ? { data: { ok: true }, error: null } : err('MyGeotab did not accept that database, user name and password'));
        if (b.action === 'disconnect_phone') { st.phone = null; return Promise.resolve({ data: { ok: true }, error: null }); }
        return Promise.resolve({ data: {}, error: null });
      } }
    };
    window.PentaTenant = Object.assign(window.PentaTenant || {}, { current: function() { return 'b0000000-0000-4000-8000-000000000001'; } });
    window.__role = 'owner';
    window.getCurrentAppRole = function() { return window.__role; };
  });
  const txt = () => page.evaluate(() => document.getElementById('connect-overlay').innerText);
  const msg = () => page.evaluate(() => document.getElementById('connect-msg').textContent);
  const click = sel => page.evaluate(s => document.querySelector(s).click(), sel);

  await page.evaluate(() => openAdminScreen()); await page.waitForTimeout(400);
  ok('Admin shows Texting / GPS with plain buttons', await page.evaluate(() => /Set up texting/.test(document.body.innerHTML) && /Set up GPS/.test(document.body.innerHTML) && !/Configure RingCentral integration/.test(document.body.innerHTML)));
  ok('status lines from connect-setup', await page.evaluate(() => /Not set up yet/.test(document.getElementById('admin-phone-status').innerText) && /MyGeotab · probe_db/.test(document.getElementById('admin-geotab-status').innerText)));

  await page.evaluate(() => { window.__tableRead = false; return openPhoneIntegrationSettings(); }); await page.waitForTimeout(200);
  let t = await txt();
  ok('old texting form hands off to the guided setup', /How should Penta send texts/.test(t) && /My own phone/.test(t) && /Text Request/.test(t) && /RingCentral/.test(t));
  ok('no table read of secrets', !(await page.evaluate(() => window.__tableRead)));

  await click('#connect-pick-tr'); await page.evaluate(() => { document.getElementById('connect-tr-key').value = 'wrong'; });
  await click('#connect-tr-find'); await page.waitForTimeout(150);
  ok('bad key: plain message', /did not accept that API key/.test(await msg()));
  await page.evaluate(() => { document.getElementById('connect-tr-key').value = 'good-key-123'; });
  await click('#connect-tr-find'); await page.waitForTimeout(150);
  ok('lines listed with number', /Main line · \(555\) 010-0001/.test(await txt()));
  await click('.connect-tr-line'); await page.waitForTimeout(200);
  let calls = await page.evaluate(() => window.__calls.filter(c => c[1].action === 'save_phone'));
  ok('saves chosen line with that key', calls.length === 1 && calls[0][1].provider === 'text_request' && calls[0][1].dashboard_id === '7' && calls[0][1].api_key === 'good-key-123');
  ok('shows connected', /Text Request \(Main line\) · sends from \(555\) 010-0001/.test(await txt()) && /connected/.test(await msg()));

  await click('#connect-pick-rc');
  await page.evaluate(() => { document.getElementById('connect-rc-id').value = 'cid'; document.getElementById('connect-rc-secret').value = 'sec'; document.getElementById('connect-rc-jwt').value = 'x'.repeat(40); });
  await click('#connect-rc-find'); await page.waitForTimeout(150);
  t = await txt();
  ok('RC numbers listed; non-texting one disabled', /\(555\) 010-0002 · can text/.test(t) && /\(555\) 010-0003 · can't text/.test(t) && await page.evaluate(() => document.querySelectorAll('.connect-rc-number')[1].disabled));
  await click('.connect-rc-number'); await page.waitForTimeout(200);
  calls = await page.evaluate(() => window.__calls.filter(c => c[1].action === 'save_phone'));
  ok('RC saved with picked number', calls[1][1].provider === 'ringcentral' && calls[1][1].phone === '+15550100002' && calls[1][1].client_id === 'cid');

  dialogs.length = 0; await click('#connect-pick-native'); await page.waitForTimeout(200);
  ok('own phone asks first, then saves', dialogs.some(d => /open in your Messages app/.test(d)) && /open on your own phone/.test(await txt()));
  await click('#connect-phone-off'); await page.waitForTimeout(200);
  ok('turn off texting', /Now: Not set up yet/.test(await txt()));

  await page.evaluate(() => openGeotabIntegrationSettings()); await page.waitForTimeout(200);
  ok('GPS form: database + user filled, password empty', await page.evaluate(() => document.getElementById('connect-geo-db').value === 'probe_db' && document.getElementById('connect-geo-pass').value === ''));
  await page.evaluate(() => { document.getElementById('connect-geo-pass').value = 'nope'; }); await click('#connect-geo-save'); await page.waitForTimeout(150);
  ok('wrong Geotab login: plain message, nothing saved', /did not accept that database/.test(await msg()));
  await page.evaluate(() => { document.getElementById('connect-geo-pass').value = 'right'; }); await click('#connect-geo-save'); await page.waitForTimeout(200);
  calls = await page.evaluate(() => window.__calls.filter(c => c[1].action === 'save_geotab'));
  ok('Geotab saved via connect-setup', calls.length === 2 && calls[1][1].database === 'probe_db' && calls[1][1].server === 'my.geotab.com' && /MyGeotab is connected/.test(await msg()));
  ok('every call goes to connect-setup', await page.evaluate(() => window.__calls.every(c => c[0] === 'connect-setup')));

  await page.evaluate(() => { PentaConnect.close(); window.__role = 'manager'; }); dialogs.length = 0;
  await page.evaluate(() => PentaConnect.openPhone());
  ok('manager cannot change connections', dialogs.some(d => /Only the owner can set up texting/.test(d)));
  ok('no page errors', errors.length === 0, errors.join(' | '));
  await browser.close();
  console.log(`\n${n} passed, ${bad} failed`);
  process.exit(bad ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
