// si01: onboarding staff import, against a fake Supabase.
//   * files -> client-import with kind "staff" -> one person per human
//     (matched by phone / email / name across files)
//   * people already in Penta are unticked and only fill blanks; former
//     employees unticked
//   * saves employees for the owner's business, tagged so Undo works;
//     never texts or invites; Undo keeps anyone with a login or hours
//   * names from files are escaped; crew can't import
// All data is made up.
//
// Run with: node tests/staff-import-admin.playwright.test.js
const fs = require('fs');
const path = require('path');
const os = require('os');
const { chromium } = require('playwright');
const ROOT = path.join(__dirname, '..');
let n = 0, bad = 0;
function ok(label, cond, extra) { if (cond) { n++; console.log('  ok  ' + label); } else { bad++; console.log('  FAIL ' + label + (extra ? ' -- ' + extra : '')); } }
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'si-'));
fs.writeFileSync(path.join(tmp, 'staff.csv'), 'Name,Phone,Email\nAna Example,555-010-0001,ana@example.invalid\nBen Sample,555-010-0002,\nCara Old,555-010-0003,\n');
fs.writeFileSync(path.join(tmp, 'contacts.txt'), 'Ana Example - emergency: Rui Example (brother) 555-010-0009\nDan Existing 555-010-0004\n');
const BID = 'b0000000-0000-4000-8000-000000000001';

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
      if (fs.existsSync(f)) return r.fulfill({ path: f });
      return r.fulfill({ status: 404, body: '' });
    }
    return r.abort();
  });
  await page.goto('http://app.local/index.html', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1200);

  await page.evaluate((BID) => {
    document.documentElement.classList.remove('pre-auth');
    var l = document.getElementById('penta-login-screen'); if (l) l.style.display = 'none';
    var db = window.__db = { calls: [], inserts: [], updates: [], import_runs: [], time_entries: [{ business_id: BID, employee_id: 'used-1' }],
      employees: [{ id: 'e-dan', business_id: BID, first_name: 'Dan', last_name: 'Existing', email: 'dan.existing@employees.penta.internal', email_is_internal: true, phone: null, city: 'Sampletown', deleted_at: null }] };
    var nid = 0;
    function q(table) {
      var st = { f: [], op: 'select', payload: null };
      var b = {
        select: function() { return b; }, order: function() { return b; }, limit: function() { return b; },
        eq: function(c, v) { st.f.push(['eq', c, v]); return b; }, is: function(c, v) { st.f.push(['is', c, v]); return b; },
        in: function(c, v) { st.f.push(['in', c, v]); return b; }, like: function(c, v) { st.f.push(['like', c, v]); return b; },
        insert: function(p) { st.op = 'insert'; st.payload = p; return b; }, update: function(p) { st.op = 'update'; st.payload = p; return b; },
        single: function() { return run().then(function(r) { return { data: Array.isArray(r.data) ? r.data[0] || null : r.data, error: r.error }; }); },
        maybeSingle: function() { return b.single(); },
        then: function(res, rej) { return run().then(res, rej); }
      };
      function match(row) {
        return st.f.every(function(f) {
          if (f[0] === 'eq') return row[f[1]] === f[2];
          if (f[0] === 'is') return (row[f[1]] == null) === (f[2] == null);
          if (f[0] === 'in') return f[2].indexOf(row[f[1]]) !== -1;
          if (f[0] === 'like') return String(row[f[1]] || '').indexOf(f[2].replace(/_%$/, '_')) === 0;
        });
      }
      function run() {
        db[table] = db[table] || [];
        if (st.op === 'insert') {
          var rows = (Array.isArray(st.payload) ? st.payload : [st.payload]).map(function(r) { return Object.assign({ id: (++nid).toString(16).padStart(8, '0') + '-0000-4000-8000-000000000000', run_at: '2026-12-23T15:00:00Z', deleted_at: null }, r); });
          rows.forEach(function(r) { db[table].push(r); }); db.inserts.push([table, rows]);
          return Promise.resolve({ data: rows, error: null });
        }
        var hit = db[table].filter(match);
        if (st.op === 'update') { hit.forEach(function(r) { Object.assign(r, st.payload); }); db.updates.push([table, st.payload, hit.length]); return Promise.resolve({ data: null, error: null }); }
        return Promise.resolve({ data: hit, error: null });
      }
      return b;
    }
    var answers = {
      'staff.csv': [
        { first_name: 'Ana', last_name: 'Example', phones: ['555-010-0001'], email: 'ana@example.invalid', position: 'team_leader', pay_rate: 22, pay_type: 'hourly', languages: ['Portuguese'], is_driver: true, team_name: 'Blue', notes: '', active: true, hired_at: '2024-03-01' },
        { first_name: 'Ben', last_name: 'Sample<img src=x onerror="window.__xss=1">', phones: ['555-010-0002'], email: '', position: 'team_member', pay_rate: null, pay_type: 'unknown', languages: [], is_driver: false, team_name: '', notes: '', active: true, hired_at: '' },
        { first_name: 'Cara', last_name: 'Old', phones: ['555-010-0003'], email: '', position: 'team_member', pay_rate: null, pay_type: 'unknown', languages: [], is_driver: false, team_name: '', notes: '', active: false, hired_at: '' }],
      'contacts.txt': [
        { first_name: 'Ana', last_name: 'Example', phones: [], email: '', position: 'team_member', pay_rate: null, pay_type: 'unknown', languages: [], is_driver: false, team_name: '', emergency_contact_name: 'Rui Example', emergency_contact_relationship: 'brother', emergency_contact_phone: '555-010-0009', notes: '', active: true, hired_at: '' },
        { first_name: 'Dan', last_name: 'Existing', phones: ['555-010-0004'], email: 'dan@example.invalid', position: 'team_member', pay_rate: null, pay_type: 'unknown', languages: [], is_driver: false, team_name: '', notes: '', active: true, hired_at: '' }]
    };
    window.supabaseClient = {
      from: q,
      functions: { invoke: function(name, opts) { if (name !== 'client-import') return Promise.resolve({ data: {}, error: null }); db.calls.push([name, opts.body]); return Promise.resolve({ data: { staff: JSON.parse(JSON.stringify(answers[opts.body.file_name] || [])), codes_removed: opts.body.file_name === 'staff.csv' ? 1 : 0 }, error: null }); } },
      rpc: function(name) { (db.rpcs = db.rpcs || []).push(name); return Promise.resolve({ data: null, error: null }); }
    };
    window.PentaTenant = Object.assign(window.PentaTenant || {}, { current: function() { return BID; } });
    window.__role = 'owner';
    window.getCurrentAppRole = function() { return window.__role; };
    window._toastSimple = function(m, k) { (window.__toasts = window.__toasts || []).push([k, m]); };
  }, BID);

  await page.evaluate(() => openAdminScreen()); await page.waitForTimeout(300);
  ok('Admin: Import staff section', await page.evaluate(() => !!document.getElementById('admin-staff-import-open') && /No staff imports yet/.test(document.getElementById('admin-staff-import-body').innerText)));
  await page.evaluate(() => PentaStaffImport.open());
  ok('intro says ID numbers never saved, nobody texted', await page.evaluate(() => /Social Security, bank, license and ID numbers are never saved/.test(document.body.innerText) && /Nobody is texted/.test(document.body.innerText)));
  await page.setInputFiles('#staff-import-files', [path.join(tmp, 'staff.csv'), path.join(tmp, 'contacts.txt')]);
  await page.evaluate(() => document.getElementById('staff-import-read').click());
  await page.waitForSelector('#staff-import-save', { timeout: 15000 });
  let r = await page.evaluate(() => ({ calls: __db.calls, text: document.getElementById('staff-import-overlay').innerText, xss: window.__xss,
    checks: Array.from(document.querySelectorAll('#staff-import-overlay input[type=checkbox]')).map(c => c.checked), label: document.getElementById('staff-import-save').textContent }));
  ok('calls client-import in staff mode for each file', r.calls.length === 2 && r.calls.every(c => c[0] === 'client-import' && c[1].kind === 'staff'), JSON.stringify(r.calls.map(c => c[1].file_name)));
  ok('Ana from 2 files merged into one', (r.text.match(/Ana Example/g) || []).length === 1 && /Emergency: Rui Example \(brother\)/.test(r.text), r.text);
  ok('4 people: 3 new (1 former), 1 already in Penta', /Found 4 people: 2 new, 1 already in Penta, 1 former/.test(r.text), r.text.slice(0, 200));
  ok('existing + former unticked, new ticked', JSON.stringify(r.checks) === '[true,true,false,false]', JSON.stringify(r.checks));
  ok('removed-number note shown', /1 record had an ID, Social Security or bank number/.test(r.text));
  ok('names escaped', !r.xss && /Sample<img/.test(r.text));
  ok('badges: team leader, driver, team', /Team leader/.test(r.text) && /Driver/.test(r.text) && /Team Blue/.test(r.text));
  ok('save button counts ticked', r.label === 'Save 2 people', r.label);

  await page.evaluate(() => { var c = document.querySelectorAll('#staff-import-overlay input[type=checkbox]')[3]; c.click(); });  // Dan: fill blanks
  await page.evaluate(() => document.getElementById('staff-import-save').click());
  await page.waitForSelector('#staff-import-done', { timeout: 10000 });
  r = await page.evaluate(() => ({ ins: __db.inserts.filter(x => x[0] === 'employees').flatMap(x => x[1]), up: __db.updates.filter(x => x[0] === 'employees'), run: __db.import_runs[0], dan: __db.employees.find(e => e.id === 'e-dan'), done: document.getElementById('staff-import-done').innerText, rpcs: __db.rpcs, fn: __db.calls.length }));
  const ana = r.ins.find(e => e.first_name === 'Ana'), ben = r.ins.find(e => e.first_name === 'Ben');
  ok('2 new employees saved for own business', r.ins.length === 2 && r.ins.every(e => e.business_id === BID && e.status === 'active'), JSON.stringify(r.ins));
  ok('Ana: real email, phone digits, leader, driver, pay, team, language', ana && ana.email === 'ana@example.invalid' && !ana.email_is_internal && ana.phone === '5550100001' && ana.position === 'team_leader' && ana.is_team_leader
    && ana.is_driver && ana.pay_rate === 22 && ana.pay_type === 'hourly' && ana.team_text === 'Blue' && ana.culture_tag === 'br' && ana.hired_at === '2024-03-01' && ana.emergency_contact_phone === '5550100009', JSON.stringify(ana));
  ok('Ben: internal placeholder email', ben && ben.email_is_internal && /@employees\.penta\.internal$/.test(ben.email), JSON.stringify(ben));
  ok('tagged for undo', r.ins.every(e => /^imp[0-9a-f]{8}_\d+$/.test(e.legacy_roster_id)), r.ins.map(e => e.legacy_roster_id).join());
  ok('no SSN / bank / birthday fields written', r.ins.every(e => !('ssn_last4' in e) && !('birthday' in e)));
  ok('Dan: only blanks filled (phone + real email), city kept', r.dan.phone === '5550100004' && r.dan.email === 'dan@example.invalid' && r.dan.email_is_internal === false && r.dan.city === 'Sampletown', JSON.stringify(r.dan));
  ok('import recorded as staff_import with tag', r.run && r.run.warnings_json.kind === 'staff_import' && /^imp/.test(r.run.warnings_json.tag) && r.run.clients_created === 2 && r.run.clients_updated === 1, JSON.stringify(r.run));
  ok('nobody texted or invited', r.fn === 2 && !(r.rpcs || []).some(x => /invite|sms|password/i.test(x)) && /Nobody was texted/.test(r.done));

  // Undo: one imported person now has a login -> kept.
  await page.evaluate(() => { __db.employees.find(e => e.first_name === 'Ben').auth_user_id = 'a-1'; return PentaStaffImport.loadAdmin(); });
  await page.waitForTimeout(200);
  ok('Admin lists the import with Undo', await page.evaluate(() => /2 new, 1 filled in/.test(document.getElementById('admin-staff-import-body').innerText)));
  dialogs.length = 0;
  await page.evaluate(() => PentaStaffImport.undo(__db.import_runs[0].id)); await page.waitForTimeout(300);
  r = await page.evaluate(() => ({ ana: __db.employees.find(e => e.first_name === 'Ana'), ben: __db.employees.find(e => e.first_name === 'Ben'), dan: __db.employees.find(e => e.id === 'e-dan'), run: __db.import_runs[0] }));
  ok('Undo asks first, says who is kept', dialogs.some(d => /Remove 1 employee added by this import\? 1 already have a login or hours/.test(d)), dialogs.join('|'));
  ok('Undo archives Ana, keeps Ben (has login) and Dan (not imported)', r.ana.deleted_at && !r.ben.deleted_at && !r.dan.deleted_at);
  ok('import marked undone', !!r.run.warnings_json.undone_at);

  await page.evaluate(() => { window.__role = 'employee'; PentaStaffImport.open(); });
  ok('crew cannot import', await page.evaluate(() => (window.__toasts || []).some(t => /Only an owner or manager can import staff/.test(t[1]))));
  ok('no page errors', errors.length === 0, errors.join(' | '));
  await browser.close();
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`\n${n} passed, ${bad} failed`);
  process.exit(bad ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
