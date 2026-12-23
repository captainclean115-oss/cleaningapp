// su01: Messages like the iPhone -- newest first whether read or not,
// an Unread tab that only filters, "Mark unread" in a conversation (also
// in RingCentral through rc-mark-read), and the client's name opens their
// card in Clients. All data made up.
// Run with: node tests/sms-unread.playwright.test.js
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
    window.__calls = [];
    window.supabaseClient = { functions: { invoke: function(name, o) { window.__calls.push([name, o.body]); return Promise.resolve({ data: { ok: true }, error: null }); } },
      from: function() { var b = { select: function() { return b; }, eq: function() { return b; }, order: function() { return b; }, limit: function() { return Promise.resolve({ data: [], error: null }); } }; return b; } };
    var client = { id: 'c-probe-1', fn: 'Pat', ln: 'Example', ph: '5550100001' };
    var _gc = PentaClients.getClient, _gp = PentaClients.getClientByPhone;
    PentaClients.getClient = function(id) { return id === client.id ? client : _gc.call(PentaClients, id); };
    PentaClients.getClientByPhone = function(d) { return d === '5550100001' ? client : null; };
    window.generateAIDraft = function() {};
    var t = function(h) { return new Date(Date.now() - h * 3600000).toISOString(); };
    rcConversations = [
      { phone: '+15550100002', name: 'Sam Probe', unread: 1, messages: [{ id: '1002', direction: 'Inbound', readStatus: 'Unread', creationTime: t(5), body: 'older unread' }] },
      { phone: '+15550100001', name: 'Pat Example', unread: 0, messages: [{ id: '1001', direction: 'Inbound', readStatus: 'Read', creationTime: t(1), body: 'newest, read' }] },
      { phone: '+15550100003', name: 'Lee Probe', unread: 0, messages: [{ id: '1003', direction: 'Outbound', readStatus: 'Read', creationTime: t(3), body: 'middle, sent by us' }] },
    ];
    try { showTab('messages'); } catch (e) {}
    window.loadInbox = function() {};
    document.getElementById('rc-inbox-section').style.display = 'block';
    renderInbox();
  });
  const names = () => page.evaluate(() => [...document.querySelectorAll('#inbox-list .msg-thread-card')].map(c => c.querySelector('.msg-thread-name').textContent.replace('CLIENT', '').trim()));
  let order = await names();
  ok('newest first, read or not', order.join(',') === 'Pat Example,Lee Probe,Sam Probe', order.join(','));
  ok('Unread tab shows the count', await page.evaluate(() => document.getElementById('inbox-unread-count').textContent === '(1)'));
  await page.evaluate(() => setInboxFilter('unread'));
  order = await names();
  ok('Unread tab shows only unread', order.join(',') === 'Sam Probe', order.join(','));
  await page.evaluate(() => setInboxFilter('all'));
  ok('All tab back to everything', (await names()).length === 3);

  // open Pat (index of Pat in the sorted list)
  await page.evaluate(() => { var i = rcConversations.findIndex(t => t.phone === '+15550100001'); openConversation(i); });
  ok('client name is tappable', await page.evaluate(() => { var e = document.getElementById('conv-name'); return e.classList.contains('is-client') && typeof e.onclick === 'function'; }));
  ok('Mark unread shown for a thread with client texts', await page.evaluate(() => document.getElementById('conv-unread-btn').style.display === ''));
  await page.click('#conv-unread-btn');
  ok('back to the list after Mark unread', await page.evaluate(() => document.getElementById('rc-inbox-section').style.display === 'block'));
  ok('thread now unread', await page.evaluate(() => rcConversations.find(t => t.phone === '+15550100001').unread === 1 && !!document.querySelector('#inbox-list .msg-thread-card.unread .unread-badge')));
  ok('RingCentral told: Unread for the newest client text', await page.evaluate(() => window.__calls.some(c => c[0] === 'rc-mark-read' && c[1].message_id === '1001' && c[1].read_status === 'Unread')));
  ok('order unchanged by Mark unread', (await names()).join(',') === 'Pat Example,Lee Probe,Sam Probe');
  ok('Unread count now 2', await page.evaluate(() => document.getElementById('inbox-unread-count').textContent === '(2)'));

  await page.evaluate(() => { window.__calls = []; var i = rcConversations.findIndex(t => t.phone === '+15550100001'); openConversation(i); });
  ok('opening marks it read again', await page.evaluate(() => window.__calls.some(c => c[0] === 'rc-mark-read' && c[1].message_id === '1001' && c[1].read_status === 'Read')));

  await page.evaluate(() => { var i = rcConversations.findIndex(t => t.phone === '+15550100003'); openConversation(i); });
  ok('no Mark unread when only we texted', await page.evaluate(() => document.getElementById('conv-unread-btn').style.display === 'none'));
  ok('non-client name is plain', await page.evaluate(() => !document.getElementById('conv-name').classList.contains('is-client')));

  let opened = null;
  await page.evaluate(() => { window.__tabs = []; var _st = window.showTab; window.showTab = function(t) { window.__tabs.push(t); try { return _st.apply(this, arguments); } catch (e) {} }; });
  await page.evaluate(() => { var i = rcConversations.findIndex(t => t.phone === '+15550100001'); openConversation(i); });
  await page.click('#conv-name');
  await page.waitForTimeout(200);
  opened = await page.evaluate(() => ({ tabs: window.__tabs, search: document.getElementById('search').value, exp: expandedId }));
  ok('tapping the name opens Clients on that client', opened.tabs.indexOf('clients') !== -1 && opened.search === 'Pat Example' && opened.exp === 'c-probe-1', JSON.stringify(opened));

  const fn = fs.readFileSync(path.join(ROOT, 'supabase', 'functions', 'rc-mark-read', 'index.ts'), 'utf8');
  ok('rc-mark-read only sends Read or Unread', /read_status must be Read or Unread/.test(fn) && /JSON\.stringify\(\{ readStatus \}\)/.test(fn) && /payload\.read_status === "Unread" \? "Unread" : "Read"/.test(fn));
  ok('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
  console.log(`\n${n} passed, ${bad} failed`);
  process.exit(bad ? 1 : 0);
})();
