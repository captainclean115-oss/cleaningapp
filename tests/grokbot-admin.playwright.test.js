// gb01: Admin -> Connections -> Grokbot (MaidsCore), against a fake Supabase.
//   * only on the Penta for Maids plan
//   * owner pastes the address -> set_grokbot_webhook; box is emptied and
//     the address is not kept on the page
//   * status (on / off / problem), Send test, Turn off (asks first), Remove
//   * recent changes with plain summaries; Failed has Retry
//   * managers see the status but can't change it
//   * gb02: Grokbot key box (hidden input, emptied after save, only last 4 shown)
// All data is made up.
//
// Run with: node tests/grokbot-admin.playwright.test.js

const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const ROOT = path.join(__dirname, '..');
let n = 0, bad = 0;
function ok(label, cond, extra) { if (cond) { n++; console.log('  ok  ' + label); } else { bad++; console.log('  FAIL ' + label + (extra ? ' -- ' + extra : '')); } }

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const errors = [], dialogs = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('dialog', d => { dialogs.push(d.message()); d.accept(); });
  await page.route('**/*', r => {
    const u = r.request().url();
    if (u.startsWith('http://app.local/')) {
      const f = path.join(ROOT, u.replace('http://app.local/', '').split('?')[0] || 'index.html');
      if (fs.existsSync(f)) return r.fulfill({ path: f });
      return r.fulfill({ status: 404, body: '' });
    }
    return r.abort();
  });
  await page.goto('http://app.local/index.html', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1200);

  await page.evaluate(() => {
    document.documentElement.classList.remove('pre-auth');
    var l = document.getElementById('penta-login-screen'); if (l) l.style.display = 'none';
    var BID = 'b0000000-0000-4000-8000-000000000001';
    var calls = window.__calls = [];
    window.__gb = { configured: false, active: false, recent: [] };
    function q() {
      var b = {
        select: function() { return b; }, eq: function() { return b; }, is: function() { return b; }, order: function() { return b; }, limit: function() { return b; },
        in: function() { return b; }, gte: function() { return b; }, lte: function() { return b; }, neq: function() { return b; },
        maybeSingle: function() { return Promise.resolve({ data: null, error: null }); }, single: function() { return Promise.resolve({ data: null, error: null }); },
        then: function(res, rej) { return Promise.resolve({ data: [], count: 0, error: null }).then(res, rej); }
      };
      return b;
    }
    window.supabaseClient = {
      from: q,
      rpc: function(name, args) {
        calls.push([name, args]);
        if (name === 'get_grokbot_status') return Promise.resolve({ data: window.__gb, error: null });
        if (name === 'set_grokbot_webhook') { window.__gb = { configured: true, active: true, url_hint: 'hooks.example.com ...c123', consecutive_failures: 0, failed: 0, recent: [] }; return Promise.resolve({ data: null, error: null }); }
        if (name === 'send_grokbot_test') return Promise.resolve({ data: 'id', error: null });
        if (name === 'set_grokbot_active') { window.__gb.active = args.p_active; return Promise.resolve({ data: null, error: null }); }
        if (name === 'remove_grokbot_webhook') { window.__gb = { configured: false, active: false, recent: [] }; return Promise.resolve({ data: null, error: null }); }
        if (name === 'retry_grokbot_send') return Promise.resolve({ data: null, error: null });
        if (name === 'set_grokbot_key') { window.__gb.has_key = true; window.__gb.key_hint = '...' + String(args.p_key).slice(-4); window.__gb.consecutive_failures = 0; window.__gb.last_error = null; return Promise.resolve({ data: null, error: null }); }
        return Promise.resolve({ data: null, error: null });
      },
      functions: { invoke: function() { return Promise.resolve({ data: {}, error: null }); } }
    };
    window.PentaTenant = Object.assign(window.PentaTenant || {}, { current: function() { return BID; } });
    window.__role = 'owner';
    window.getCurrentAppRole = function() { return window.__role; };
    window._toastSimple = function(m, k) { (window.__toasts = window.__toasts || []).push([k, m]); };
  });
  const open = async () => { await page.evaluate(() => { openAdminScreen(); PentaSettingsTabs.show('connect'); }); await page.waitForTimeout(250); };
  const visible = (sel) => page.evaluate((s) => { var e = document.querySelector(s); return !!e && getComputedStyle(e).display !== 'none' && !e.closest('.penta-plan-off'); }, sel);

  // Plan gate
  await page.evaluate(() => PentaPlan._set('standard'));
  await open();
  ok('not shown on the Penta plan', !(await visible('#admin-grokbot-sec')));
  await page.evaluate(() => PentaPlan._set('maids'));
  await open();
  ok('shown on the Penta for Maids plan', await visible('#admin-grokbot-sec'));

  // Not set up
  let r = await page.evaluate(() => ({ txt: document.getElementById('admin-grokbot-body').innerText, input: !!document.getElementById('admin-grokbot-url'), test: !!document.getElementById('admin-grokbot-test') }));
  ok('says "Not set up yet" with a box for the address', /Not set up yet/.test(r.txt) && r.input && !r.test, JSON.stringify(r));

  // Bad address
  await page.fill('#admin-grokbot-url', 'grokbot.example.com/x');
  await page.click('#admin-grokbot-save');
  r = await page.evaluate(() => ({ n: window.__calls.filter(c => c[0] === 'set_grokbot_webhook').length, t: (window.__toasts || []).slice(-1)[0] }));
  ok('an address without https:// is not sent', r.n === 0 && /https:\/\//.test(r.t[1]), JSON.stringify(r));

  // Save
  await page.fill('#admin-grokbot-url', 'https://hooks.example.com/made-up-abc123');
  await page.click('#admin-grokbot-save');
  await page.waitForTimeout(250);
  r = await page.evaluate(() => {
    var c = window.__calls.filter(c => c[0] === 'set_grokbot_webhook');
    var inp = document.getElementById('admin-grokbot-url');
    return { n: c.length, url: c[0] && c[0][1].p_url, empty: !inp || inp.value === '', inPage: document.getElementById('admin-view').innerHTML.includes('made-up-abc123'),
             txt: document.getElementById('admin-grokbot-body').innerText };
  });
  ok('saving sends the address once', r.n === 1 && r.url === 'https://hooks.example.com/made-up-abc123', JSON.stringify(r));
  ok('the address is not kept on the page, only a hint', r.empty && !r.inPage && /hooks\.example\.com \.\.\.c123/.test(r.txt), r.txt);
  ok('shows On with Send test / Turn off / Remove', /^On/.test(r.txt) && await page.isVisible('#admin-grokbot-test') && await page.isVisible('#admin-grokbot-toggle') && await page.isVisible('#admin-grokbot-remove'), r.txt);

  // Test
  await page.click('#admin-grokbot-test');
  await page.waitForTimeout(100);
  ok('Send test calls send_grokbot_test', await page.evaluate(() => window.__calls.some(c => c[0] === 'send_grokbot_test')));

  // Recent list
  await page.evaluate(() => {
    window.__gb.last_ok_at = '2026-12-21T15:00:00Z';
    window.__gb.failed = 1;
    window.__gb.recent = [
      { id: 'o1', kind: 'job', status: 'sent', summary: 'Moved Jane Sample, 12 Fake St from Mon at 9:00 AM (team B1) to Tue at 10:00 AM (team B1).', last_at: '2026-12-21T15:00:00Z', sent_at: '2026-12-21T15:00:10Z' },
      { id: 'o2', kind: 'day', status: 'pending', summary: 'Teams for Tue Dec 22, 2026: B1 = Ana Alpha. Out: Dee Delta (Vacation).', last_at: '2026-12-21T15:01:00Z' },
      { id: 'o3', kind: 'client', status: 'failed', summary: 'New client: <b>Bold</b> Person.', last_error: 'Grokbot answered 500', last_at: '2026-12-21T14:00:00Z' }
    ];
  });
  await open();
  r = await page.evaluate(() => ({ txt: document.getElementById('admin-grokbot-recent').innerText, html: document.getElementById('admin-grokbot-recent').innerHTML,
                                   rows: document.querySelectorAll('#admin-grokbot-recent .gb-row').length, body: document.getElementById('admin-grokbot-body').innerText }));
  ok('recent changes list shows each summary', r.rows === 3 && /Moved Jane Sample/.test(r.txt) && /Out: Dee Delta \(Vacation\)/.test(r.txt), r.txt);
  ok('statuses read plainly (Sent / Waiting / Failed)', /Sent/.test(r.txt) && /Waiting/.test(r.txt) && /Failed/.test(r.txt) && /Grokbot answered 500/.test(r.txt));
  ok('says how many did not reach Grokbot', /1 change did not reach Grokbot/.test(r.body), r.body);
  ok('text from the database is shown as text, not HTML', !/<b>Bold<\/b>/.test(r.html) && /&lt;b&gt;Bold/.test(r.html));
  await page.click('#admin-grokbot-recent .gb-row[data-status="failed"] button');
  await page.waitForTimeout(100);
  r = await page.evaluate(() => window.__calls.filter(c => c[0] === 'retry_grokbot_send').map(c => c[1].p_id));
  ok('Retry on a failed change', JSON.stringify(r) === '["o3"]', JSON.stringify(r));

  // Problem state
  await page.evaluate(() => { window.__gb.consecutive_failures = 2; window.__gb.last_error = 'no answer from Grokbot'; });
  await open();
  r = await page.evaluate(() => document.getElementById('admin-grokbot-state').innerText);
  ok('shows a problem when Grokbot is not answering', /Problem: no answer from Grokbot/.test(r), r);
  await page.evaluate(() => { window.__gb.consecutive_failures = 0; });

  // Grokbot key (gb02)
  await page.evaluate(() => { window.__gb.consecutive_failures = 1; window.__gb.last_error = 'Grokbot answered 401'; window.__gb.has_key = false; });
  await open();
  r = await page.evaluate(() => ({ ks: document.getElementById('admin-grokbot-keystate').innerText, hint: !!document.getElementById('admin-grokbot-keyhint'),
                                   type: document.getElementById('admin-grokbot-key') && document.getElementById('admin-grokbot-key').type }));
  ok('a 401 says Grokbot wants a key, with a hidden key box', /Key: none/.test(r.ks) && r.hint && r.type === 'password', JSON.stringify(r));
  await page.click('#admin-grokbot-savekey');
  r = await page.evaluate(() => window.__calls.filter(c => c[0] === 'set_grokbot_key').length);
  ok('an empty key is not sent', r === 0);
  await page.fill('#admin-grokbot-key', 'made-up-key-abcd1234');
  await page.click('#admin-grokbot-savekey');
  await page.waitForTimeout(250);
  r = await page.evaluate(() => {
    var c = window.__calls.filter(c => c[0] === 'set_grokbot_key');
    var inp = document.getElementById('admin-grokbot-key');
    return { n: c.length, key: c[0] && c[0][1].p_key, empty: !inp || inp.value === '', inPage: document.getElementById('admin-view').innerHTML.includes('abcd1234'),
             ks: document.getElementById('admin-grokbot-keystate').innerText, hint: !!document.getElementById('admin-grokbot-keyhint') };
  });
  ok('saving sends the key once', r.n === 1 && r.key === 'made-up-key-abcd1234', JSON.stringify(r));
  ok('the key is not kept on the page; shows saved (...1234)', r.empty && !r.inPage && /Key: saved \(\.\.\.1234\)/.test(r.ks) && !r.hint, JSON.stringify(r));

  // Turn off asks first
  await page.evaluate(() => PentaGrokbot.load());
  await page.waitForTimeout(150);
  await page.click('#admin-grokbot-toggle');
  await page.waitForTimeout(200);
  r = await page.evaluate(() => ({ c: window.__calls.filter(c => c[0] === 'set_grokbot_active').map(c => c[1].p_active), st: document.getElementById('admin-grokbot-state').innerText }));
  ok('Turn off asks first, then turns it off', dialogs.some(d => /NOT sent to Grokbot later/.test(d)) && JSON.stringify(r.c) === '[false]' && /^Off/.test(r.st), JSON.stringify(r));

  // Manager
  await page.evaluate(() => { window.__role = 'manager'; });
  await open();
  r = await page.evaluate(() => ({ input: !!document.getElementById('admin-grokbot-url'), key: !!document.getElementById('admin-grokbot-key'), state: !!document.getElementById('admin-grokbot-state'), test: !!document.getElementById('admin-grokbot-test') }));
  ok('managers see the status but cannot change it', r.state && !r.input && !r.key && !r.test, JSON.stringify(r));

  // Remove
  await page.evaluate(() => { window.__role = 'owner'; });
  await open();
  await page.click('#admin-grokbot-remove');
  await page.waitForTimeout(200);
  r = await page.evaluate(() => document.getElementById('admin-grokbot-body').innerText);
  ok('Remove asks first and clears it', dialogs.some(d => /Remove the Grokbot address/.test(d)) && /Not set up yet/.test(r), r);

  ok('no page errors', errors.length === 0, errors.join(' | '));
  await browser.close();
  console.log(`\n${n} passed, ${bad} failed`);
  process.exit(bad ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
