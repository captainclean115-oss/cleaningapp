// hb01: per-business handbook + signatures saved in Penta (migration 155),
// against a fake Supabase.
//   * Admin: built-in by default; upload text or PDF, check, publish (asks
//     first); PDF kept in the business's folder; who has / hasn't signed
//   * Portal: company handbook shown (escaped), Sign calls sign_handbook
//     with that version; a signature saved only on the phone is copied up
//     once with its original date
//   * staff profile reads the saved signature; crew can't manage it
// All data is made up.
//
// Run with: node tests/handbook-esign.playwright.test.js
const fs = require('fs');
const path = require('path');
const os = require('os');
const { chromium } = require('playwright');
const ROOT = path.join(__dirname, '..');
let n = 0, bad = 0;
function ok(label, cond, extra) { if (cond) { n++; console.log('  ok  ' + label); } else { bad++; console.log('  FAIL ' + label + (extra ? ' -- ' + extra : '')); } }
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hb-'));
const txt = path.join(tmp, 'Sample Handbook.txt');
fs.writeFileSync(txt, 'WELCOME\nWelcome to Sample Cleaning Co. <script>window.__xss=1</script>\n\n# Pay\nPaydays are every other Friday.\n');

(async () => {
  if (!process.env.PDFJS_DIR) {
    try {
      const { execSync } = require('child_process');
      const d = fs.mkdtempSync(path.join(os.tmpdir(), 'pdfjs-'));
      execSync('npm pack pdfjs-dist@3.11.174 --silent && tar xzf pdfjs-dist-3.11.174.tgz', { cwd: d, stdio: 'ignore', timeout: 60000 });
      process.env.PDFJS_DIR = path.join(d, 'package', 'build');
    } catch (e) { console.log('  (could not fetch pdfjs-dist; PDF check skipped)'); }
  }
  const browser = await chromium.launch();
  const page = await (await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 })).newPage();
  const errors = [], dialogs = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('dialog', d => { dialogs.push(d.message()); d.accept(); });
  await page.route('**/*', r => {
    const u = r.request().url();
    const pd = u.match(/^https:\/\/cdn\.jsdelivr\.net\/npm\/pdfjs-dist@3\.11\.174\/build\/(pdf(?:\.worker)?\.min\.js)$/);
    if (pd && process.env.PDFJS_DIR) return r.fulfill({ path: path.join(process.env.PDFJS_DIR, pd[1]), headers: { 'access-control-allow-origin': '*', 'content-type': 'text/javascript' } });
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
    var db = window.__db = {
      handbooks: [], handbook_signatures: [], rpcs: [], uploads: [],
      employees: [
        { id: 'e0000000-0000-4000-8000-00000000000a', business_id: BID, first_name: 'Ana', last_name: 'Example', auth_user_id: 'x', deleted_at: null, terminated_at: null },
        { id: 'e0000000-0000-4000-8000-00000000000b', business_id: BID, first_name: 'Ben', last_name: 'Sample', auth_user_id: null, deleted_at: null, terminated_at: null }]
    };
    function q(table) {
      var st = { filters: [] };
      var b = {
        select: function() { return b; }, order: function() { return b; }, limit: function() { return b; }, range: function() { return b; },
        gte: function() { return b; }, lte: function() { return b; }, neq: function() { return b; }, in: function() { return b; }, contains: function() { return b; },
        eq: function(c, v) { st.filters.push(['eq', c, v]); return b; }, is: function(c, v) { st.filters.push(['is', c, v]); return b; },
        insert: function() { return b; }, update: function() { return b; },
        single: function() { return run().then(function(r) { return { data: (r.data || [])[0] || null, error: null }; }); },
        maybeSingle: function() { return b.single(); },
        then: function(res, rej) { return run().then(res, rej); }
      };
      function run() {
        var rows = (db[table] || []).filter(function(row) {
          return st.filters.every(function(f) { return f[0] === 'eq' ? row[f[1]] === f[2] : (row[f[1]] == null) === (f[2] == null); });
        });
        return Promise.resolve({ data: rows, error: null });
      }
      return b;
    }
    var nid = 0;
    window.supabaseClient = {
      from: q,
      rpc: function(name, args) {
        db.rpcs.push([name, args]);
        if (name === 'publish_handbook') {
          db.handbooks.forEach(function(h) { if (h.language === args.p_language && !h.retired_at) h.retired_at = 'now'; });
          var v = db.handbooks.filter(function(h) { return h.language === args.p_language; }).length + 1;
          var row = { id: 'h' + (++nid), business_id: args.p_business_id, language: args.p_language, version: v, title: args.p_title, body: args.p_body, file_path: args.p_file_path, published_at: '2026-12-23T15:00:00Z', retired_at: null };
          db.handbooks.push(row); return Promise.resolve({ data: row.id, error: null });
        }
        if (name === 'retire_handbook') { db.handbooks.forEach(function(h) { if (h.language === args.p_language) h.retired_at = 'now'; }); return Promise.resolve({ data: null, error: null }); }
        if (name === 'sign_handbook') {
          if (window.__role !== 'employee') return Promise.resolve({ data: null, error: { message: 'Sign in as an employee to sign' } });
          db.handbook_signatures.push({ id: 's' + (++nid), business_id: BID, employee_id: 'e0000000-0000-4000-8000-00000000000a', handbook_id: args.p_handbook_id, builtin_version: args.p_builtin,
            language: args.p_language, typed_name: args.p_typed_name, signed_at: '2026-12-23T16:00:00Z', device_signed_at: args.p_device_signed_at });
          return Promise.resolve({ data: { ok: true, already_signed: false }, error: null });
        }
        return Promise.resolve({ data: null, error: null });
      },
      storage: { from: function(bucket) { return {
        upload: function(p, file, opts) { db.uploads.push([bucket, p, opts]); return Promise.resolve({ data: { path: p }, error: null }); },
        createSignedUrl: function(p) { db.signed = [bucket, p]; return Promise.resolve({ data: { signedUrl: 'about:blank#' + p }, error: null }); }
      }; } },
      functions: { invoke: function() { return Promise.resolve({ data: {}, error: null }); } }
    };
    window.PentaTenant = Object.assign(window.PentaTenant || {}, { current: function() { return BID; } });
    window.__role = 'owner';
    window.getCurrentAppRole = function() { return window.__role; };
    window._toastSimple = function(m, k) { (window.__toasts = window.__toasts || []).push([k, m]); };
    window.open = function(u) { window.__opened = u; };
  });
  const body = () => page.evaluate(() => document.getElementById('admin-handbook-body').innerText);

  await page.evaluate(() => { openAdminScreen(); PentaSettingsTabs.show('onboard'); }); await page.waitForTimeout(300);
  let t = await body();
  ok('Admin: built-in by default', /Using the built-in handbook/.test(t), t);
  ok('Admin: 0 of 2 signed, names listed, no-login flagged', /0 of 2/.test(t) && /Ana Example/.test(t) && /Ben Sample \(no login\)/.test(t), t);

  await page.setInputFiles('#admin-handbook-file', txt);
  await page.waitForSelector('#admin-handbook-text');
  ok('text file read into a check box', /Paydays are every other Friday/.test(await page.inputValue('#admin-handbook-text')));
  ok('title from file name', (await page.inputValue('#admin-handbook-title')) === 'Sample Handbook');
  await page.fill('#admin-handbook-title', 'Sample Co Handbook');
  await page.click('#admin-handbook-publish'); await page.waitForTimeout(300);
  let r = await page.evaluate(() => window.__db);
  const pub = r.rpcs.filter(x => x[0] === 'publish_handbook');
  ok('publish asks first', dialogs.some(d => /Every employee will be asked to read and sign/.test(d)));
  ok('publishes for own business, no file for text', pub.length === 1 && pub[0][1].p_business_id === 'b0000000-0000-4000-8000-000000000001' && pub[0][1].p_title === 'Sample Co Handbook' && pub[0][1].p_file_path === null && r.uploads.length === 0, JSON.stringify(pub));
  t = await body();
  ok('Admin shows version 1', /Sample Co Handbook \(English, version 1/.test(t), t);

  if (process.env.PDFJS_DIR) {
    await page.setInputFiles('#admin-handbook-file', path.join(__dirname, 'fixtures', 'client-import-sample.pdf'));
    await page.waitForSelector('#admin-handbook-text', { timeout: 15000 });
    await page.waitForFunction(() => /C100 Ann Example/.test((document.getElementById('admin-handbook-text') || {}).value || ''), null, { timeout: 15000 });
    ok('PDF text pulled into the check box', true);
    await page.click('#admin-handbook-publish'); await page.waitForTimeout(400);
    r = await page.evaluate(() => window.__db);
    const up = r.uploads[0], p2 = r.rpcs.filter(x => x[0] === 'publish_handbook')[1];
    ok('PDF kept in the business folder', up && up[0] === 'handbooks' && /^b0000000-0000-4000-8000-000000000001\/[0-9a-f-]{36}\.pdf$/.test(up[1]) && up[2].contentType === 'application/pdf', JSON.stringify(up));
    ok('published with that file, version 2', p2 && p2[1].p_file_path === up[1] && /version 2/.test(await body()));
  } else ok('PDF check skipped (no PDFJS_DIR)', true);

  // Portal as the signed-in employee.
  await page.evaluate(() => {
    window.__role = 'employee';
    currentEmployee = { name: 'Ana Example', uuid: 'e0000000-0000-4000-8000-00000000000a', id: 'R1' };
    currentLang = 'en';
    renderHandbook(); checkExistingSignature();
  });
  await page.waitForTimeout(400);
  r = await page.evaluate(() => ({ html: document.getElementById('handbook-content').innerHTML, text: document.getElementById('handbook-content').innerText,
    form: getComputedStyle(document.getElementById('esign-form')).display, xss: window.__xss }));
  ok('portal shows the company handbook', /Sample Co Handbook|Client List/.test(r.text) && /Version \d/.test(r.text), r.text.slice(0, 120));
  ok('portal shows sign form when not signed', r.form !== 'none');
  await page.evaluate(() => { var h = __db.handbooks.find(x => !x.retired_at); h.body = 'WELCOME\nHi <script>window.__xss=1</script>\n\n# Pay\nFridays.'; h.title = 'Sample Co Handbook'; h.file_path = 'b0000000-0000-4000-8000-000000000001/00000000-0000-4000-8000-000000000009.pdf'; renderHandbook(); });
  await page.waitForTimeout(300);
  r = await page.evaluate(() => ({ html: document.getElementById('handbook-content').innerHTML, xss: window.__xss }));
  ok('handbook text is escaped (no script runs)', !r.xss && /&lt;script&gt;/.test(r.html) && !/<script>/.test(r.html));
  ok('headings made from # and CAPS lines', /class="handbook-h2">Pay</.test(r.html) && /class="handbook-h2">WELCOME</.test(r.html), r.html.slice(0, 300));
  await page.evaluate(() => document.getElementById('handbook-open-pdf').click()); await page.waitForTimeout(150);
  ok('Open PDF uses a short signed link', await page.evaluate(() => window.__db.signed && window.__db.signed[0] === 'handbooks' && /\.pdf$/.test(window.__opened || '')));
  await page.evaluate(() => { document.getElementById('esign-name-input').value = 'Ana Example'; });
  await page.evaluate(() => document.getElementById('esign-btn').click()); await page.waitForTimeout(300);
  r = await page.evaluate(() => ({ s: __db.rpcs.filter(x => x[0] === 'sign_handbook'), cur: __db.handbooks.find(x => !x.retired_at).id, shown: document.getElementById('esign-signed-display').innerText, local: localStorage.getItem('emp_signatures') }));
  ok('Sign calls sign_handbook for the shown version', r.s.length === 1 && r.s[0][1].p_handbook_id === r.cur && r.s[0][1].p_typed_name === 'Ana Example' && r.s[0][1].p_builtin === null, JSON.stringify(r.s));
  ok('shows signed', /Ana Example/.test(r.shown));
  ok('nothing written to the phone', !r.local || r.local === '{}');
  await page.evaluate(() => { renderHandbook(); checkExistingSignature(); }); await page.waitForTimeout(300);
  ok('reopening shows signed (from Penta)', await page.evaluate(() => getComputedStyle(document.getElementById('esign-form')).display === 'none'));

  // Built-in handbook + an old signature saved only on the phone.
  await page.evaluate(() => {
    __db.handbooks.forEach(h => h.retired_at = 'now'); __db.handbook_signatures = []; __db.rpcs = [];
    localStorage.setItem('emp_signatures', JSON.stringify({ 'Ana Example_sig': { name: 'Ana Example', date: 'March 3, 2026', timestamp: '2026-03-03T14:00:00.000Z' } }));
    renderHandbook(); checkExistingSignature();
  });
  await page.waitForTimeout(500);
  r = await page.evaluate(() => ({ s: __db.rpcs.filter(x => x[0] === 'sign_handbook'), shown: document.getElementById('esign-signed-display').innerText, text: document.getElementById('handbook-content').innerText }));
  ok('built-in handbook shown when none published', !/Sample Co Handbook/.test(r.text) && r.text.length > 200);
  ok('phone-only signature copied up once with its date', r.s.length >= 1 && r.s.every(x => x[1].p_builtin === 'builtin-v11' && x[1].p_device_signed_at === '2026-03-03T14:00:00.000Z' && (x[1].p_builtin_sha === null || /^[0-9a-f]{64}$/.test(x[1].p_builtin_sha))), JSON.stringify(r.s.map(x => x[1])));
  ok('shows signed with the original date', /Ana Example/.test(r.shown) && /Mar(ch)? 3, 2026/.test(r.shown), r.shown);

  // Manager previewing the portal can't sign as the employee.
  await page.evaluate(() => { localStorage.removeItem('emp_signatures'); __db.handbook_signatures = []; __db.rpcs = []; window.__role = 'manager'; renderHandbook(); checkExistingSignature(); });
  await page.waitForTimeout(300);
  await page.evaluate(() => { document.getElementById('esign-name-input').value = 'Someone'; }); dialogs.length = 0;
  await page.evaluate(() => document.getElementById('esign-btn').click()); await page.waitForTimeout(300);
  ok('preview: signing refused, says why', dialogs.some(d => /not saved: Sign in as an employee/.test(d)) && (await page.evaluate(() => __db.handbook_signatures.length)) === 0, dialogs.join(' | '));

  // Staff profile + helper
  r = await page.evaluate(async () => {
    __db.handbooks.push({ id: 'hX', business_id: 'b0000000-0000-4000-8000-000000000001', language: 'en', version: 3, title: 'T', body: 'B', retired_at: null, published_at: '2026-12-23T15:00:00Z' });
    __db.handbook_signatures = [{ id: 's1', business_id: 'b0000000-0000-4000-8000-000000000001', employee_id: 'e0000000-0000-4000-8000-00000000000a', handbook_id: 'hOLD', typed_name: 'Ana Example', signed_at: '2026-01-01T00:00:00Z' }];
    await PentaHandbook.loadCurrent(true); await PentaHandbook.loadSignatures(true);
    var a = PentaHandbook.sigForEmployee('e0000000-0000-4000-8000-00000000000a');
    __db.handbook_signatures.push({ id: 's2', business_id: 'b0000000-0000-4000-8000-000000000001', employee_id: 'e0000000-0000-4000-8000-00000000000a', handbook_id: 'hX', typed_name: 'Ana Example', signed_at: '2026-12-23T17:00:00Z' });
    await PentaHandbook.loadSignatures(true);
    var b = PentaHandbook.sigForEmployee('e0000000-0000-4000-8000-00000000000a');
    return { a: a, b: b && b.id };
  });
  ok('signature of an old version does not count', r.a === null);
  ok('signature of the current version counts', r.b === 's2', JSON.stringify(r));
  const src = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  ok('staff profile reads saved signatures first', /_dbSig = PentaHandbook\.sigForEmployee\(emp\.uuid \|\| emp\.id\)/.test(src));

  await page.evaluate(() => { window.__role = 'employee'; return PentaHandbook.loadAdmin(); });
  ok('crew cannot manage the handbook', /Only an owner or manager/.test(await body()));
  ok('no page errors', errors.length === 0, errors.join(' | '));
  await browser.close();
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`\n${n} passed, ${bad} failed`);
  process.exit(bad ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
