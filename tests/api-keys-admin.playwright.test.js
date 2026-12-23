// ak01: Admin -> API keys, against a fake Supabase.
//   * owner makes a key with chosen scopes; it is shown once with Copy,
//     and gone from the page after Done (only the last 4 shown)
//   * list of keys with what each can do; Turn off asks first
//   * recent calls; managers cannot see or make keys
// All data is made up.
//
// Run with: node tests/api-keys-admin.playwright.test.js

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
    window.__ak = { keys: [], recent: [] };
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
        if (name === 'list_api_keys') return Promise.resolve({ data: window.__ak, error: null });
        if (name === 'create_api_key') {
          window.__ak.keys.unshift({ id: 'k' + window.__ak.keys.length, name: args.p_name, hint: '...beef', scopes: args.p_scopes, active: true, created_at: '2026-12-21T15:00:00Z', last_used_at: null });
          return Promise.resolve({ data: { id: 'k1', key: 'pk_madeup0000000000000000000000000000000000000beef' }, error: null });
        }
        if (name === 'revoke_api_key') { window.__ak.keys.forEach(function(k){ if (k.id === args.p_id) k.active = false; }); return Promise.resolve({ data: null, error: null }); }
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
  await page.evaluate(() => { window.clipboardText = null; Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: function(t) { window.clipboardText = t; return Promise.resolve(); } } }); });

  await page.evaluate(() => PentaPlan._set('maids'));
  await open();
  ok('API keys section shows in Admin', await visible('#admin-apikeys-sec'));
  let r = await page.evaluate(() => document.getElementById('admin-apikeys-body').innerText);
  ok('says no keys yet, with a form', /No keys yet/.test(r) && /Make a key/.test(r), r);

  await page.click('#admin-apikeys-create');
  ok('a key without a name is not made', await page.evaluate(() => !window.__calls.some(c => c[0] === 'create_api_key')));
  await page.fill('#admin-apikeys-name', 'Grokbot');
  await page.click('#admin-apikeys-body .ak-scope[value="clients"]');
  await page.click('#admin-apikeys-create');
  await page.waitForTimeout(250);
  r = await page.evaluate(() => { var c = window.__calls.filter(c => c[0] === 'create_api_key'); return { n: c.length, args: c[0] && c[0][1],
         shown: (document.getElementById('admin-apikeys-newkey') || {}).value, txt: document.getElementById('admin-apikeys-body').innerText }; });
  ok('makes the key with the ticked scopes', r.n === 1 && r.args.p_name === 'Grokbot' && JSON.stringify(r.args.p_scopes) === '["read","jobs","teams"]', JSON.stringify(r.args));
  ok('shows the new key once, with how to use it', /^pk_madeup/.test(r.shown || '') && /will not be shown again/.test(r.txt) && /functions\/v1\/penta-api/.test(r.txt) && /Authorization: Bearer/.test(r.txt), r.txt);
  await page.click('#admin-apikeys-copy');
  await page.waitForTimeout(100);
  ok('Copy key copies it', await page.evaluate(() => /^pk_madeup/.test(window.clipboardText || '')));
  await page.click('#admin-apikeys-done');
  await page.waitForTimeout(250);
  r = await page.evaluate(() => ({ gone: !document.getElementById('admin-apikeys-newkey'), inPage: document.getElementById('admin-view').innerHTML.includes('pk_madeup'),
         txt: document.getElementById('admin-apikeys-list').innerText }));
  ok('after Done the key is gone from the page; only ...beef shows', r.gone && !r.inPage && /Grokbot \.\.\.beef/.test(r.txt) && /On/.test(r.txt), JSON.stringify(r));
  ok('lists what the key can do in plain words', /look things up, move, cancel and add cleans, set day teams and who is out/.test(r.txt), r.txt);

  await page.evaluate(() => { window.__ak.recent = [
    { at: '2026-12-21T15:05:00Z', key_name: 'Grokbot', action: 'move_job', ok: true, summary: '2027-01-12 09:00 B1 -> 2027-01-13 10:30 S3' },
    { at: '2026-12-21T15:04:00Z', key_name: 'Grokbot', action: 'update_client', ok: false, error: 'Key, alarm and gate codes are never stored in Penta. <i>x</i>' } ]; });
  await open();
  r = await page.evaluate(() => ({ txt: document.getElementById('admin-apikeys-recent').innerText, html: document.getElementById('admin-apikeys-recent').innerHTML }));
  ok('recent calls show what happened, failures in red', /move_job/.test(r.txt) && /-> 2027-01-13 10:30 S3/.test(r.txt) && /never stored/.test(r.txt), r.txt);
  ok('text from the database is shown as text', !/<i>x<\/i>/.test(r.html));

  await page.click('#admin-apikeys-list .ak-row[data-active="1"] button');
  await page.waitForTimeout(250);
  r = await page.evaluate(() => ({ c: window.__calls.filter(c => c[0] === 'revoke_api_key').length, txt: document.getElementById('admin-apikeys-list').innerText }));
  ok('Turn off asks first, then turns it off', dialogs.some(d => /Turn off the key "Grokbot"/.test(d)) && r.c === 1 && /Off/.test(r.txt), JSON.stringify(r));

  await page.evaluate(() => { window.__role = 'manager'; window.__calls.length = 0; });
  await open();
  r = await page.evaluate(() => ({ txt: document.getElementById('admin-apikeys-body').innerText, called: window.__calls.some(c => c[0] === 'list_api_keys') }));
  ok('managers cannot see or make keys', /Only the owner/.test(r.txt) && !r.called, JSON.stringify(r));

  ok('no page errors', errors.length === 0, errors.join(' | '));
  await browser.close();
  console.log(`\n${n} passed, ${bad} failed`);
  process.exit(bad ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
