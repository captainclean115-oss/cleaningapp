// pl01: one app, three plans (Lite / Penta / Penta for Maids).
//   * home icons the plan doesn't include are hidden (grid + dock)
//   * Admin shows the plan; data-plan sections hide off-plan
//   * owner can preview a smaller plan on this device, never a bigger one
//   * MaidsCore tab + MaidsCore modes only on the Maids plan
//   * migration 149: plan column, Manna = maids, users can't change it
// All data is made up.
//
// Run with: node tests/plans.playwright.test.js

const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const ROOT = path.join(__dirname, '..');
let n = 0, bad = 0;
function ok(label, cond, extra) { if (cond) { n++; console.log('  ok  ' + label); } else { bad++; console.log('  FAIL ' + label + (extra ? ' -- ' + extra : '')); } }

(async () => {
  // Static: migration + boot read.
  const mig = fs.readFileSync(path.join(ROOT, 'migrations/149_business_plan.sql'), 'utf8');
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  ok('migration adds businesses.plan with lite/standard/maids', /ADD COLUMN IF NOT EXISTS plan text NOT NULL DEFAULT 'standard'/.test(mig) && /plan IN \('lite', 'standard', 'maids'\)/.test(mig));
  ok('migration blocks signed-in users from changing the plan', /BEFORE INSERT OR UPDATE OF plan ON public\.businesses/.test(mig) && /auth\.role\(\)/.test(mig) && /RAISE EXCEPTION/.test(mig));
  ok('migration puts Manna Maids on the maids plan', /SET plan = 'maids'\s+WHERE id = '48532f06-0625-415b-9091-2638bed6506d'/.test(mig));
  ok('sign-in reads the plan with the business row', /select\('name, legal_name, timezone, pay_week_start_day, plan'\)/.test(html) && /window\.PentaPlan\._set\(plan\)/.test(html));

  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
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
      business_agent_config: [
        { agent: 'client', capability: 'outbound_sms', mode: 'approval', description: 'Send a text to a customer' },
        { agent: 'scheduling', capability: 'maidscore_read', mode: 'shadow', description: 'Read MaidsCore' },
        { agent: 'scheduling', capability: 'maidscore_write', mode: 'shadow', description: 'Write MaidsCore' }
      ]
    };
    function q(table) {
      var head = false;
      var b = {
        select: function(cols, opt) { head = !!(opt && opt.head); return b; },
        eq: function() { return b; }, is: function() { return b; }, order: function() { return b; }, limit: function() { return b; },
        in: function() { return b; }, gte: function() { return b; }, lte: function() { return b; }, neq: function() { return b; },
        maybeSingle: function() { return Promise.resolve({ data: null, error: null }); }, single: function() { return Promise.resolve({ data: null, error: null }); },
        then: function(res, rej) { var rows = db[table] || []; return Promise.resolve(head ? { count: 0, data: null, error: null } : { data: rows, error: null }).then(res, rej); }
      };
      return b;
    }
    // Only plugged in for the agents panel: an instant fake makes the home
    // badge refresh redraw in a tight loop (real Supabase answers async).
    window.__fakeSb = { from: q, rpc: function() { return Promise.resolve({ data: { runs: 0, actions: [] }, error: null }); }, functions: { invoke: function() { return Promise.resolve({ data: {}, error: null }); } } };
    window.PentaTenant = Object.assign(window.PentaTenant || {}, { current: function() { return BID; } });
    window.__role = 'owner';
    window.getCurrentAppRole = function() { return window.__role; };
    try { localStorage.removeItem('penta_plan_preview'); } catch (e) {}
  });

  const icons = () => page.evaluate(() => {
    renderHomeScreen();
    var ids = {};
    document.querySelectorAll('#home-pages-wrap [data-app-id], #nav-half-left [data-dock-id], #nav-half-right [data-dock-id]').forEach(function(el) {
      ids[el.getAttribute('data-app-id') || el.getAttribute('data-dock-id')] = true;
    });
    return ids;
  });
  const admin = () => page.evaluate(() => {
    openAdminScreen();
    var off = function(sel) { var e = document.querySelector(sel); return !e || getComputedStyle(e).display === 'none'; };
    var pv = document.getElementById('admin-plan-preview');
    return {
      name: (document.getElementById('admin-plan-name') || {}).textContent,
      preview: pv ? [...pv.options].map(o => o.value) : null,
      note: !!document.getElementById('admin-plan-preview-note'),
      agentsOff: off('#admin-agents-sec'),
      maidsImportOff: off('#admin-maids-import-sec'),
      geotabOff: off('#admin-geotab-sec'),
      plansHeading: !!document.getElementById('admin-plan-sec')
    };
  });

  // Default before sign-in finishes: standard.
  let r = await page.evaluate(() => ({ cur: PentaPlan.current(), sync: PentaPlan.allowsApp('sync'), analytics: PentaPlan.allowsApp('analytics') }));
  ok('starts on Penta (standard) until the plan loads', r.cur === 'standard' && !r.sync && r.analytics, JSON.stringify(r));

  // Maids plan.
  await page.evaluate(() => PentaPlan._set('maids'));
  let ic = await icons();
  ok('Maids plan: Maids Sync icon shows', !!ic.sync, Object.keys(ic).join(','));
  ok('Maids plan: Analytics icon shows', !!ic.analytics);
  r = await page.evaluate(() => localStorage.getItem('penta_plan'));
  ok('plan is remembered on this device for next open', r === 'maids');
  let a = await admin();
  ok('Admin shows a Plan section', a.plansHeading);
  ok('Admin shows "Penta for Maids"', a.name === 'Penta for Maids', a.name);
  ok('owner can preview all three plans', JSON.stringify(a.preview) === '["lite","standard","maids"]', JSON.stringify(a.preview));
  ok('Maids plan: Claire\'s agents + Maids import + Geotab show', !a.agentsOff && !a.maidsImportOff && !a.geotabOff, JSON.stringify(a));
  ok('no preview note when seeing your own plan', !a.note);

  // MaidsCore tab on Maids plan.
  r = await page.evaluate(async () => {
    window.supabaseClient = window.__fakeSb;
    PentaAgentsPanel.open('maidscore');
    await new Promise(r => setTimeout(r, 150));
    var t = document.querySelector('#agents-view .ag-tab[data-tab="maidscore"]');
    var act = document.querySelector('#agents-view .ag-tab.active').getAttribute('data-tab');
    PentaAgentsPanel.tab('modes');
    await new Promise(r => setTimeout(r, 150));
    var modes = document.getElementById('ag-modes').innerText;
    PentaAgentsPanel.close();
    window.supabaseClient = null;
    return { tabShown: getComputedStyle(t).display !== 'none', act: act, modesMc: /MaidsCore/.test(modes) };
  });
  ok('Maids plan: MaidsCore tab shows and opens', r.tabShown && r.act === 'maidscore', JSON.stringify(r));
  ok('Maids plan: MaidsCore modes listed', r.modesMc);

  // Preview Lite.
  await page.evaluate(() => PentaPlan.setPreview('lite'));
  ic = await icons();
  ok('Lite preview: Analytics, Churn, Maids Sync, Inventory hidden', !ic.analytics && !ic.churn && !ic.sync && !ic.inventory, Object.keys(ic).join(','));
  ok('Lite preview: Schedule, Clients, Staff, Messages, Admin still there', ic.cal && ic.clients && ic.staff && ic.messages && ic.admin, Object.keys(ic).join(','));
  r = await page.evaluate(() => ({ real: PentaPlan.real(), cur: PentaPlan.current() }));
  ok('preview does not change the real plan', r.real === 'maids' && r.cur === 'lite', JSON.stringify(r));
  a = await admin();
  ok('Lite preview: agents, Maids import, Geotab hidden in Admin', a.agentsOff && a.maidsImportOff && a.geotabOff, JSON.stringify(a));
  ok('Lite preview: yellow "preview only" note shows', a.note);
  ok('Lite preview: still says your plan is Penta for Maids', a.name === 'Penta for Maids', a.name);
  r = await page.evaluate(() => {
    var cells = document.querySelectorAll('#home-pages-wrap .home-page:first-child .home-grid > *');
    var firstEmpty = -1, lastApp = -1;
    cells.forEach(function(el, i) { if (el.classList.contains('home-empty-cell')) { if (firstEmpty < 0) firstEmpty = i; } else lastApp = i; });
    return { firstEmpty: firstEmpty, lastApp: lastApp };
  });
  ok('Lite preview: hidden icons leave no holes on the home page', r.firstEmpty < 0 || r.lastApp < r.firstEmpty, JSON.stringify(r));

  // Back to own plan.
  await page.evaluate(() => PentaPlan.setPreview('maids'));
  r = await page.evaluate(() => ({ cur: PentaPlan.current(), pv: localStorage.getItem('penta_plan_preview') }));
  ok('picking your own plan ends the preview', r.cur === 'maids' && r.pv === null, JSON.stringify(r));

  // Standard plan: no MaidsCore anything, can't preview up.
  await page.evaluate(() => PentaPlan._set('standard'));
  await page.evaluate(() => PentaPlan.setPreview('maids'));
  r = await page.evaluate(() => ({ cur: PentaPlan.current(), pv: localStorage.getItem('penta_plan_preview') }));
  ok('Penta plan cannot preview the bigger Maids plan', r.cur === 'standard' && r.pv === null, JSON.stringify(r));
  ic = await icons();
  ok('Penta plan: no Maids Sync, but Analytics shows', !ic.sync && !!ic.analytics, Object.keys(ic).join(','));
  a = await admin();
  ok('Penta plan: agents show, Maids import hidden', !a.agentsOff && a.maidsImportOff, JSON.stringify(a));
  ok('Penta plan: preview offers Lite and Penta only', JSON.stringify(a.preview) === '["lite","standard"]', JSON.stringify(a.preview));
  r = await page.evaluate(async () => {
    window.supabaseClient = window.__fakeSb;
    PentaAgentsPanel.open('maidscore');
    await new Promise(r => setTimeout(r, 150));
    var t = document.querySelector('#agents-view .ag-tab[data-tab="maidscore"]');
    var act = document.querySelector('#agents-view .ag-tab.active').getAttribute('data-tab');
    PentaAgentsPanel.tab('modes');
    await new Promise(r => setTimeout(r, 150));
    var modes = document.getElementById('ag-modes').innerText;
    PentaAgentsPanel.close();
    window.supabaseClient = null;
    return { tabHidden: getComputedStyle(t).display === 'none', act: act, modesMc: /MaidsCore/.test(modes), modesSms: /Send a text/.test(modes) };
  });
  ok('Penta plan: MaidsCore tab hidden; asking for it opens Waiting', r.tabHidden && r.act === 'waiting', JSON.stringify(r));
  ok('Penta plan: MaidsCore modes not listed, others are', !r.modesMc && r.modesSms, JSON.stringify(r));

  // Managers: no preview control.
  await page.evaluate(() => { window.__role = 'manager'; PentaPlan._set('maids'); });
  a = await admin();
  ok('managers see the plan but no preview control', a.name === 'Penta for Maids' && a.preview === null, JSON.stringify(a));

  // Bad values ignored.
  r = await page.evaluate(() => { PentaPlan._set('enterprise'); return PentaPlan.real(); });
  ok('an unknown plan value is ignored', r === 'maids', r);

  ok('no page errors', errors.length === 0, errors.join(' | '));
  await browser.close();
  console.log(`\n${n} passed, ${bad} failed`);
  process.exit(bad ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
