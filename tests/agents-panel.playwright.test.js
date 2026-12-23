// ag01 (W1d): Admin -> Claire's agents panel, against a fake Supabase.
//   * Waiting: alerts + approval queue; texts are editable and go out via
//     approve_agent_message -> _sendSMS -> record_agent_action_result
//   * Activity: shadow report for a day, can't go past today
//   * Modes: plain labels, "On its own" impossible for customer texts/emails,
//     read-only for non-owners
//   * STOP list: add (10 digits only), remove needs a reason
//   * MaidsCore: password goes only into set_maidscore_credentials and the
//     box is emptied; blocked login can be cleared
//   * Ask Claire: penta-agents op:ask, keeps the conversation id
// All data is made up.
//
// Run with: node tests/agents-panel.playwright.test.js

const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const ROOT = path.join(__dirname, '..');
let n = 0, bad = 0;
function ok(label, cond, extra) { if (cond) { n++; console.log('  ok  ' + label); } else { bad++; console.log('  FAIL ' + label + (extra ? ' -- ' + extra : '')); } }

const NOW = new Date('2026-12-18T15:00:00Z'); // 10 AM New York

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('dialog', d => d.accept(d.type() === 'prompt' ? 'Customer asked to get texts again' : undefined));
  await page.clock.setFixedTime(NOW);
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
    var db = {
      agent_actions: [
        { id: 'a1', agent: 'client', capability: 'outbound_sms', kind: 'sms', summary: 'Reply to a reschedule question', payload: { to_phone: '5085550100', message_text: 'Hi! Tuesday works.' }, created_at: '2026-12-18T14:00:00Z', status: 'pending_approval' },
        { id: 'a2', agent: 'scheduling', capability: 'schedule_suggest', kind: 'move', summary: 'Move Test Client to Thursday', payload: {}, created_at: '2026-12-18T14:10:00Z', status: 'pending_approval' }
      ],
      agent_alerts: [{ id: 'al1', severity: 'warn', title: 'MaidsCore password expires in 5 days', body: 'Change it in MaidsCore, then save it here.', created_at: '2026-12-18T12:00:00Z', acknowledged_at: null }],
      business_agent_config: [
        { agent: 'client', capability: 'outbound_sms', mode: 'approval', description: 'Send a text to a customer' },
        { agent: 'client', capability: 'draft_reply', mode: 'shadow', description: 'Draft replies for review' },
        { agent: 'scheduling', capability: 'maidscore_read', mode: 'shadow', description: 'Read MaidsCore' }
      ],
      contact_suppressions: [{ id: 's1', phone_last10: '5085550199', email: null, reason: 'stop_keyword', note: null, created_at: '2026-12-01T00:00:00Z', created_by_agent: null, revoked_at: null }]
    };
    var calls = window.__calls = [];
    function q(table) {
      var f = [], head = false;
      var b = {
        select: function(cols, opt) { head = !!(opt && opt.head); return b; },
        eq: function(k, v) { f.push([k, v]); return b; },
        is: function(k, v) { f.push([k, v]); return b; },
        order: function() { return b; }, limit: function() { return b; },
        maybeSingle: function() { return Promise.resolve({ data: null, error: null }); }, single: function() { return Promise.resolve({ data: null, error: null }); },
        in: function() { return b; }, gte: function() { return b; }, lte: function() { return b; }, neq: function() { return b; },
        then: function(res, rej) {
          var rows = (db[table] || []).filter(function(r) { return f.every(function(p) { return p[0] === 'business_id' ? p[1] === BID : r[p[0]] === p[1]; }); });
          return Promise.resolve(head ? { count: rows.length, data: null, error: null } : { data: rows, error: null }).then(res, rej);
        }
      };
      return b;
    }
    var mc = { configured: true, username: 'office-user', status: 'login_failed', blocked_until_reset: true, password_expires_on: '2027-02-01', days_until_expiry: 45, last_error: 'Wrong password' };
    window.supabaseClient = {
      from: q,
      rpc: function(name, args) {
        calls.push([name, args]);
        var A = db.agent_actions;
        if (name === 'approve_agent_message') { var a = A.find(x => x.id === args.p_action_id); a.status = 'approved'; return Promise.resolve({ data: { to_phone: a.payload.to_phone, text: args.p_final_text }, error: null }); }
        if (name === 'decide_agent_action') { A.find(x => x.id === args.p_action_id).status = args.p_decision === 'approve' ? 'approved' : 'rejected'; return Promise.resolve({ data: {}, error: null }); }
        if (name === 'record_agent_action_result') return Promise.resolve({ data: null, error: null });
        if (name === 'acknowledge_agent_alert') { db.agent_alerts[0].acknowledged_at = 'now'; return Promise.resolve({ data: null, error: null }); }
        if (name === 'get_agent_shadow_report') return Promise.resolve({ data: { runs: 1, actions: args.p_date === '2026-12-18' ? [{ id: 'x', at: '2026-12-18T13:00:00Z', agent: 'sales', summary: 'Would have texted a new lead', status: 'shadow_logged' }] : [] }, error: null });
        if (name === 'set_agent_mode') { db.business_agent_config.find(x => x.capability === args.p_capability && x.agent === args.p_agent).mode = args.p_mode; return Promise.resolve({ data: null, error: null }); }
        if (name === 'add_contact_suppression') { db.contact_suppressions.push({ id: 's2', phone_last10: args.p_phone, reason: args.p_reason, note: args.p_note, created_at: '2026-12-18T15:00:00Z', revoked_at: null }); return Promise.resolve({ data: 's2', error: null }); }
        if (name === 'revoke_contact_suppression') { db.contact_suppressions.find(x => x.id === args.p_id).revoked_at = 'now'; return Promise.resolve({ data: null, error: null }); }
        if (name === 'get_maidscore_status') return Promise.resolve({ data: mc, error: null });
        if (name === 'set_maidscore_credentials') { mc = { configured: true, username: args.p_username, status: 'active', blocked_until_reset: false }; return Promise.resolve({ data: null, error: null }); }
        if (name === 'reset_maidscore_login_block') { mc.blocked_until_reset = false; mc.status = 'active'; return Promise.resolve({ data: null, error: null }); }
        return Promise.resolve({ data: null, error: { message: 'unknown rpc ' + name } });
      },
      functions: { invoke: function(fn, opt) { calls.push(['invoke:' + fn, opt.body]); if (opt.body.op === 'maidscore_test_login') return Promise.resolve({ data: window.__mcTest, error: null }); return Promise.resolve({ data: { conversation_id: 'c0000000-0000-4000-8000-000000000009', reply: 'You have 2 cleans tomorrow.', actions: [{ status: 'pending_approval' }] }, error: null }); } }
    };
    window.PentaTenant = { current: function() { return BID; } };
    window.__role = 'owner';
    window.getCurrentAppRole = function() { return window.__role; };
    window._sendSMS = function(to, text) { calls.push(['sms', to, text]); return Promise.resolve({ kind: 'rc', msg_id: 'm1' }); };
    window.PentaClaireDrafts = { load: function() {} };
    // pl01: the MaidsCore tab is only on the Maids plan.
    if (window.PentaPlan) PentaPlan._set('maids');
    openAdminScreen(); PentaSettingsTabs.show('connect');
  });
  await page.waitForTimeout(300);

  let r = await page.evaluate(() => ({
    entry: !!document.getElementById('admin-agents-open'),
    status: (document.getElementById('admin-agents-status') || {}).textContent
  }));
  ok('Admin has an "Open agents" button', r.entry);
  ok('Admin status line counts what is waiting', /2 waiting for you/.test(r.status || '') && /1 alert/.test(r.status || ''), r.status);

  await page.click('#admin-agents-open');
  await page.waitForTimeout(300);
  r = await page.evaluate(() => {
    var v = document.getElementById('agents-view');
    var cards = [...document.querySelectorAll('#ag-queue .ag-card')];
    return {
      open: v.classList.contains('active') && getComputedStyle(v).display === 'flex',
      onTop: Number(getComputedStyle(v).zIndex) > Number(getComputedStyle(document.getElementById('admin-view')).zIndex),
      waitingTab: document.querySelector('#agents-view .ag-tab.active').getAttribute('data-tab'),
      badge: document.getElementById('ag-wait-count').textContent,
      alert: document.getElementById('ag-alerts').innerText,
      cards: cards.length,
      textBox: (document.getElementById('ag-text-a1') || {}).value,
      textBtns: cards[0] && cards[0].innerText,
      otherBtns: cards[1] && cards[1].innerText,
      tabsFit: [...document.querySelectorAll('#agents-view .ag-tab')].every(t => t.getBoundingClientRect().height >= 36)
    };
  });
  ok('panel opens above Admin', r.open && r.onTop, JSON.stringify(r));
  ok('opens on Waiting with a count of 3 (2 actions + 1 alert)', r.waitingTab === 'waiting' && r.badge === '3', JSON.stringify(r));
  ok('open alert shows with "Got it"', /expires in 5 days/.test(r.alert) && /Got it/.test(r.alert));
  ok('both waiting items listed', r.cards === 2);
  ok('text draft is editable with Send and Reject', r.textBox === 'Hi! Tuesday works.' && /Send/.test(r.textBtns) && /Reject/.test(r.textBtns) && /\(508\) 555-0100/.test(r.textBtns), r.textBtns);
  ok('non-text item has Approve and Reject', /Approve/.test(r.otherBtns) && /Reject/.test(r.otherBtns));
  ok('tabs are big enough to tap', r.tabsFit);

  await page.fill('#ag-text-a1', 'Hi! Tuesday at 10 works.');
  await page.click('#ag-queue .ag-card[data-id="a1"] .ag-btn.primary');
  await page.waitForTimeout(200);
  r = await page.evaluate(() => ({ calls: window.__calls.map(c => c[0]), sms: window.__calls.find(c => c[0] === 'sms'), left: document.querySelectorAll('#ag-queue .ag-card').length }));
  ok('Send: approve -> text -> record result, in that order',
    JSON.stringify(r.calls.filter(c => /approve_agent_message|sms|record_agent_action_result/.test(c))) === '["approve_agent_message","sms","record_agent_action_result"]', JSON.stringify(r.calls));
  ok('the edited text is what goes out', r.sms && r.sms[1] === '5085550100' && r.sms[2] === 'Hi! Tuesday at 10 works.', JSON.stringify(r.sms));
  ok('sent card leaves the list', r.left === 1);

  await page.click('#ag-queue .ag-card[data-id="a2"] .ag-btn.danger');
  await page.click('#ag-alerts .ag-btn');
  await page.waitForTimeout(200);
  r = await page.evaluate(() => ({ dec: window.__calls.find(c => c[0] === 'decide_agent_action'), empty: document.getElementById('ag-queue').innerText, badge: document.getElementById('ag-wait-count').style.display }));
  ok('Reject records the decision', r.dec && r.dec[1].p_action_id === 'a2' && r.dec[1].p_decision === 'reject');
  ok('empty queue says so and the count hides', /Nothing is waiting/.test(r.empty) && r.badge === 'none', JSON.stringify(r));

  // Activity
  await page.click('#agents-view .ag-tab[data-tab="activity"]');
  await page.waitForTimeout(200);
  r = await page.evaluate(() => ({ day: document.getElementById('ag-day-label').textContent, txt: document.getElementById('ag-activity').innerText }));
  ok('Activity shows today with what the agents would have done', r.day === 'Today' && /Would have texted a new lead/.test(r.txt) && /Watch only/.test(r.txt), JSON.stringify(r));
  await page.click('#ag-pane-activity .ag-daybar .ag-btn:last-child');
  await page.waitForTimeout(100);
  ok('can\'t go past today', await page.evaluate(() => document.getElementById('ag-day-label').textContent) === 'Today');
  await page.click('#ag-pane-activity .ag-daybar .ag-btn:first-child');
  await page.waitForTimeout(200);
  r = await page.evaluate(() => ({ day: document.getElementById('ag-day-label').textContent, txt: document.getElementById('ag-activity').innerText }));
  ok('previous day works', r.day === 'Yesterday' && /No agent activity/.test(r.txt), JSON.stringify(r));

  // Modes
  await page.click('#agents-view .ag-tab[data-tab="modes"]');
  await page.waitForTimeout(200);
  r = await page.evaluate(() => {
    var s = document.querySelector('#ag-modes select[data-cap="outbound_sms"]');
    return { labels: [...s.options].map(o => o.text), liveDisabled: s.querySelector('option[value="live"]').disabled, val: s.value,
             draftLiveOk: !document.querySelector('#ag-modes select[data-cap="draft_reply"] option[value="live"]').disabled };
  });
  ok('modes use plain words', JSON.stringify(r.labels) === '["Off","Watch only","Ask me first","On its own"]', JSON.stringify(r.labels));
  ok('customer texts can never be "On its own"', r.liveDisabled && r.val === 'approval' && r.draftLiveOk);
  await page.selectOption('#ag-modes select[data-cap="draft_reply"]', 'approval');
  await page.waitForTimeout(150);
  r = await page.evaluate(() => window.__calls.find(c => c[0] === 'set_agent_mode'));
  ok('changing a mode saves it', r && r[1].p_agent === 'client' && r[1].p_capability === 'draft_reply' && r[1].p_mode === 'approval', JSON.stringify(r));
  await page.evaluate(() => { window.__role = 'manager'; PentaAgentsPanel.loadModes(); });
  await page.waitForTimeout(150);
  r = await page.evaluate(() => ({ dis: [...document.querySelectorAll('#ag-modes select')].every(s => s.disabled), txt: document.getElementById('ag-modes').innerText }));
  ok('managers see modes but can\'t change them', r.dis && /Only the owner/.test(r.txt));
  await page.evaluate(() => { window.__role = 'owner'; });

  // STOP list
  await page.click('#agents-view .ag-tab[data-tab="stop"]');
  await page.waitForTimeout(200);
  ok('STOP list shows the current numbers', /\(508\) 555-0199/.test(await page.evaluate(() => document.getElementById('ag-stop-list').innerText)));
  await page.fill('#ag-stop-phone', '555-01');
  await page.click('#ag-pane-stop .ag-btn.primary');
  await page.waitForTimeout(100);
  ok('a short number is refused', !(await page.evaluate(() => window.__calls.some(c => c[0] === 'add_contact_suppression'))));
  await page.fill('#ag-stop-phone', '+1 (508) 555-0177');
  await page.selectOption('#ag-stop-reason', 'customer_request');
  await page.click('#ag-pane-stop .ag-btn.primary');
  await page.waitForTimeout(200);
  r = await page.evaluate(() => ({ c: window.__calls.find(c => c[0] === 'add_contact_suppression'), txt: document.getElementById('ag-stop-list').innerText, cleared: document.getElementById('ag-stop-phone').value }));
  ok('adding saves 10 digits and the reason', r.c && r.c[1].p_phone === '5085550177' && r.c[1].p_reason === 'customer_request', JSON.stringify(r.c));
  ok('new number appears and the box clears', /\(508\) 555-0177/.test(r.txt) && r.cleared === '');
  await page.click('#ag-stop-list .ag-act[data-stop="s1"] .ag-btn');
  await page.waitForTimeout(200);
  r = await page.evaluate(() => window.__calls.find(c => c[0] === 'revoke_contact_suppression'));
  ok('removing asks why and saves the reason', r && r[1].p_id === 's1' && /asked/.test(r[1].p_note), JSON.stringify(r));

  // MaidsCore
  await page.click('#agents-view .ag-tab[data-tab="maidscore"]');
  await page.waitForTimeout(200);
  r = await page.evaluate(() => ({ txt: document.getElementById('ag-mc').innerText, passType: document.getElementById('ag-mc-pass').type }));
  ok('MaidsCore shows a stopped login and the fix button', /Stopped after a failed login/.test(r.txt) && /I fixed it/.test(r.txt) && /Wrong password/.test(r.txt), r.txt);
  ok('password box hides what you type', r.passType === 'password');
  await page.click('#ag-mc button.ag-btn.primary');
  await page.waitForTimeout(200);
  ok('"I fixed it" clears the block', await page.evaluate(() => window.__calls.some(c => c[0] === 'reset_maidscore_login_block')));
  await page.fill('#ag-mc-user', 'new-user');
  await page.fill('#ag-mc-pass', 'not-a-real-password');
  await page.click('#ag-mc-save');
  await page.waitForTimeout(200);
  r = await page.evaluate(() => {
    var c = window.__calls.filter(c => c[0] === 'set_maidscore_credentials');
    var p = document.getElementById('ag-mc-pass');
    var leaked = window.__calls.filter(c => c[0] !== 'set_maidscore_credentials').some(c => JSON.stringify(c).includes('not-a-real-password'));
    return { n: c.length, user: c[0] && c[0][1].p_username, pw: c[0] && c[0][1].p_password === 'not-a-real-password', boxEmpty: !p || p.value === '', leaked: leaked,
             inPage: document.getElementById('agents-view').innerHTML.includes('not-a-real-password'), txt: document.getElementById('ag-mc').innerText };
  });
  ok('saving the login calls the vault RPC once', r.n === 1 && r.user === 'new-user' && r.pw, JSON.stringify(r));
  ok('password is not kept anywhere on the page', r.boxEmpty && !r.inPage && !r.leaked);
  ok('status flips to Connected', /Connected/.test(r.txt));

  // bb01: "Test the login" (cloud browser logs in once)
  await page.evaluate(() => { window.__mcTest = { ok: true, page_title: 'Dashboard' }; });
  ok('"Test the login" button shows once the login is saved', await page.isVisible('#ag-mc-test'));
  await page.click('#ag-mc-test');
  await page.waitForTimeout(200);
  r = await page.evaluate(() => ({ out: document.getElementById('ag-mc-test-out').innerText, called: window.__calls.filter(c => c[0] === 'invoke:penta-agents' && c[1].op === 'maidscore_test_login').length }));
  ok('test login calls the server once and says where it landed', r.called === 1 && /It worked/.test(r.out) && /Dashboard/.test(r.out), JSON.stringify(r));
  await page.evaluate(() => { window.__mcTest = { ok: false, reason: 'cloud_browser_error' }; });
  await page.click('#ag-mc-test');
  await page.waitForTimeout(200);
  r = await page.evaluate(() => document.getElementById('ag-mc-test-out').innerText);
  ok('cloud browser problem says the one try was not used', /one try was not used/.test(r), r);
  await page.evaluate(() => { window.__mcTest = { ok: false, reason: 'no_cloud_browser' }; });
  await page.click('#ag-mc-test');
  await page.waitForTimeout(200);
  r = await page.evaluate(() => document.getElementById('ag-mc-test-out').innerText);
  ok('no Browserbase keys yet says so plainly', /Browserbase keys/.test(r), r);

  // Ask Claire
  await page.click('#agents-view .ag-tab[data-tab="ask"]');
  await page.fill('#ag-ask-input', 'What does tomorrow look like?');
  await page.click('#ag-ask-send');
  await page.waitForTimeout(250);
  await page.fill('#ag-ask-input', 'And Monday?');
  await page.click('#ag-ask-send');
  await page.waitForTimeout(250);
  r = await page.evaluate(() => {
    var inv = window.__calls.filter(c => c[0] === 'invoke:penta-agents' && c[1].op === 'ask');
    return { n: inv.length, first: inv[0] && inv[0][1], second: inv[1] && inv[1][1], chat: document.getElementById('ag-chat').innerText };
  });
  ok('Ask sends op:ask to penta-agents', r.first && r.first.op === 'ask' && r.first.message === 'What does tomorrow look like?' && !r.first.conversation_id, JSON.stringify(r.first));
  ok('follow-up keeps the same conversation', r.second && r.second.conversation_id === 'c0000000-0000-4000-8000-000000000009');
  ok('Claire\'s answer and the waiting note show in the chat', /You have 2 cleans tomorrow/.test(r.chat) && /waiting for you in the Waiting tab/.test(r.chat), r.chat);
  await page.evaluate(() => { var d = document.createElement('div'); d.id = 'x'; PentaAgentsPanel.newChat(); });
  ok('New chat starts over', await page.evaluate(() => /New chat/.test(document.getElementById('ag-chat').innerText) && document.querySelectorAll('#ag-chat .ag-msg').length === 1));

  await page.click('#agents-view .ag-back');
  await page.waitForTimeout(100);
  r = await page.evaluate(() => ({ closed: !document.getElementById('agents-view').classList.contains('active'), admin: document.getElementById('admin-view').classList.contains('active') }));
  ok('back returns to Admin', r.closed && r.admin);

  ok('no page errors', errors.length === 0, errors.join(' | '));
  await browser.close();
  console.log(bad ? `\n${bad} FAILED, ${n} passed` : `\nall ${n} passed`);
  process.exit(bad ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
