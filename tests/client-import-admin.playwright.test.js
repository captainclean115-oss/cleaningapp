// ci01: Admin -> Clients -> Import clients, against a fake Supabase.
//   * pick two made-up files (a client list CSV and a key/notes CSV), Claire
//     (faked) reads each part; the same client in both files becomes one
//   * an existing client is matched, not duplicated; ticking it only fills
//     blanks
//   * save writes only to the caller's business, tags the import, stores no
//     code; Undo soft-deletes the imported clients that have no cleans
//   * crew can't open it
// All data is made up.
//
// Run with: node tests/client-import-admin.playwright.test.js
const fs = require('fs');
const path = require('path');
const os = require('os');
const { chromium } = require('playwright');
const ROOT = path.join(__dirname, '..');
let n = 0, bad = 0;
function ok(label, cond, extra) { if (cond) { n++; console.log('  ok  ' + label); } else { bad++; console.log('  FAIL ' + label + (extra ? ' -- ' + extra : '')); } }

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ci-'));
const f1 = path.join(tmp, 'clients.csv'), f2 = path.join(tmp, 'keys-notes.csv');
fs.writeFileSync(f1, 'Cust#,Name,Address,Phone\nC100,Ann Example,12 Sample Rd,555-010-0001\nC200,Bob Sample,9 Test Ave,555-010-0002\nC300,Cy Old,4 Former St,555-010-0003\n');
fs.writeFileSync(f2, 'Customer,Note\nAnn Example,Alarm code 4521 side door\nDee New,Dog Max\n');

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
      clients: [{ id: 'u-existing', business_id: BID, external_id: 'X9', first_name: 'Cy', last_name: 'Old', address: '4 Former St', phone: '555-010-0003', additional_phones: null, email: 'cy@example.invalid', notes: null, pet_info: null, deleted_at: null }],
      jobs: [], import_runs: [], writes: [], invokes: []
    };
    function q(table) {
      var st = { table: table, filters: [], op: 'select', payload: null };
      var b = {
        select: function() { return b; }, order: function() { return b; }, limit: function() { return b; }, range: function() { return b; },
        eq: function(c, v) { st.filters.push(['eq', c, v]); return b; }, is: function(c, v) { st.filters.push(['is', c, v]); return b; },
        in: function(c, v) { st.filters.push(['in', c, v]); return b; }, contains: function(c, v) { st.filters.push(['contains', c, v]); return b; },
        insert: function(p) { st.op = 'insert'; st.payload = p; return b; }, update: function(p) { st.op = 'update'; st.payload = p; return b; },
        single: function() { return run().then(function(r) { return { data: (r.data || [])[0] || null, error: r.error }; }); },
        maybeSingle: function() { return b.single(); }, gte: function() { return b; }, lte: function() { return b; }, neq: function() { return b; },
        then: function(res, rej) { return run().then(res, rej); }
      };
      function match(row) {
        return st.filters.every(function(f) {
          if (f[0] === 'eq') return row[f[1]] === f[2];
          if (f[0] === 'is') return (row[f[1]] == null) === (f[2] == null);
          if (f[0] === 'in') return f[2].indexOf(row[f[1]]) !== -1;
          if (f[0] === 'contains') return (row[f[1]] || []).some(function(t) { return f[2].indexOf(t) !== -1; });
          return true;
        });
      }
      function run() {
        var rows = db[table] || (db[table] = []);
        if (st.op === 'insert') {
          var list = Array.isArray(st.payload) ? st.payload : [st.payload];
          db.writes.push(['insert', table, list]);
          var made = list.map(function(p, i) { var r = Object.assign({ id: table + '-' + rows.length + '-' + i, run_at: '2026-12-22T15:00:00Z', deleted_at: null }, p); rows.push(r); return r; });
          return Promise.resolve({ data: made, error: null });
        }
        if (st.op === 'update') {
          var hit = rows.filter(match);
          db.writes.push(['update', table, st.payload, st.filters, hit.length]);
          hit.forEach(function(r) { Object.assign(r, st.payload); });
          return Promise.resolve({ data: hit, error: null });
        }
        return Promise.resolve({ data: rows.filter(match), error: null });
      }
      return b;
    }
    var FAKE = {
      'clients.csv': [
        { source_ref: 'C100', first_name: 'Ann', last_name: 'Example', address: '12 Sample Rd', city: '', state: '', zip_code: '', phones: ['555-010-0001'], email: '', frequency: 'every_2_weeks', price: 140, sqft: null, bedrooms: null, bathrooms: null, pet_info: '', parking_instructions: '', notes: '', has_key_alarm_info: false, active: true },
        { source_ref: 'C200', first_name: 'Bob', last_name: 'Sample', address: '9 Test Ave', city: '', state: '', zip_code: '', phones: ['555-010-0002'], email: '', frequency: 'weekly', price: null, sqft: null, bedrooms: null, bathrooms: null, pet_info: '', parking_instructions: '', notes: '', has_key_alarm_info: false, active: true },
        { source_ref: 'C300', first_name: 'Cy', last_name: 'Old', address: '4 Former St', city: '', state: '', zip_code: '', phones: ['555-010-0003'], email: '', frequency: 'monthly', price: 99, sqft: null, bedrooms: null, bathrooms: null, pet_info: 'Cat', parking_instructions: '', notes: 'Cy note', key_tag: '7', has_key_alarm_info: false, active: true }],
      'keys-notes.csv': [
        { source_ref: '', first_name: 'Ann', last_name: 'Example', address: '', city: '', state: '', zip_code: '', phones: [], email: '', frequency: 'unknown', price: null, sqft: null, bedrooms: null, bathrooms: null, pet_info: '', parking_instructions: '', notes: 'Alarm code [removed] side door', key_tag: '23', has_key_alarm_info: true, active: true },
        { source_ref: '', first_name: 'Dee', last_name: 'New', address: '', city: '', state: '', zip_code: '', phones: [], email: '', frequency: 'unknown', price: null, sqft: null, bedrooms: null, bathrooms: null, pet_info: 'Dog Max', parking_instructions: '', notes: '', has_key_alarm_info: false, active: true }]
    };
    window.supabaseClient = {
      from: q,
      rpc: function() { return Promise.resolve({ data: null, error: null }); },
      functions: { invoke: function(name, opts) {
        if (name !== 'client-import') return Promise.resolve({ data: {}, error: null });
        db.invokes.push([name, opts.body]);
        return Promise.resolve({ data: { clients: FAKE[opts.body.file_name] || [], codes_removed: opts.body.file_name === 'keys-notes.csv' ? 1 : 0 }, error: null });
      } }
    };
    window.PentaTenant = Object.assign(window.PentaTenant || {}, { current: function() { return BID; } });
    window.__role = 'owner';
    window.getCurrentAppRole = function() { return window.__role; };
    window._toastSimple = function(m, k) { (window.__toasts = window.__toasts || []).push([k, m]); };
  });

  await page.evaluate(() => { openAdminScreen(); PentaSettingsTabs.show('onboard'); }); await page.waitForTimeout(250);
  ok('Import clients section in Admin', await page.evaluate(() => !!document.getElementById('admin-client-import-open') && /No imports yet/.test(document.getElementById('admin-client-import-body').innerText)));
  await page.click('#admin-client-import-open');
  ok('opens the picker', await page.isVisible('#client-import-overlay') && /never saved/.test(await page.innerText('#client-import-overlay')));
  await page.setInputFiles('#client-import-files', [f1, f2]);
  ok('lists both files', /clients\.csv[\s\S]*keys-notes\.csv/.test(await page.innerText('#client-import-list')));
  await page.click('#client-import-read');
  await page.waitForSelector('#client-import-save', { timeout: 10000 });

  let r = await page.evaluate(() => ({ inv: window.__db.invokes, txt: document.getElementById('client-import-overlay').innerText,
    rows: Array.from(document.querySelectorAll('.client-import-row')).map(e => ({ t: e.innerText, on: e.querySelector('input').checked })) }));
  ok('calls client-import once per file part', r.inv.length === 2 && r.inv.every(i => i[0] === 'client-import'));
  ok('CSV parts keep the header row', r.inv.every(i => /^(Cust#|Customer),/.test(i[1].text)));
  ok('4 clients: 3 new, 1 already in Penta', /4\s*clients found: 3 new, 1 already in Penta/.test(r.txt), r.txt.slice(0, 200));
  const ann = r.rows.find(x => /Ann Example/.test(x.t));
  ok('Ann from 2 files is one row, flagged key/alarm, key tag shown', r.rows.filter(x => /Ann Example/.test(x.t)).length === 1 && /From 2 files/.test(ann.t) && /Key \/ alarm info/.test(ann.t) && /Key tag 23/.test(ann.t), ann && ann.t);
  ok('code warning shown', /had a key or alarm code/.test(r.txt));
  const cy = r.rows.find(x => /Cy Old/.test(x.t));
  ok('existing client matched and unticked', cy && /Already in Penta/.test(cy.t) && !cy.on);
  ok('Dee: no address / no phone shown', /No address/.test(r.rows.find(x => /Dee New/.test(x.t)).t));
  ok('save button counts ticked', (await page.innerText('#client-import-save')) === 'Save 3 clients');

  await page.locator('.client-import-row', { hasText: 'Cy Old' }).locator('input').check();
  ok('ticking existing adds to count', (await page.innerText('#client-import-save')) === 'Save 4 clients');
  await page.click('#client-import-save');
  await page.waitForSelector('#client-import-done', { timeout: 5000 });

  r = await page.evaluate(() => window.__db);
  const ins = r.writes.filter(w => w[0] === 'insert' && w[1] === 'clients').flatMap(w => w[2]);
  ok('inserted 3 new clients', ins.length === 3, String(ins.length));
  ok('all for the caller\'s business', ins.every(c => c.business_id === 'b0000000-0000-4000-8000-000000000001'));
  ok('all tagged with this import', ins.every(c => c.tags && c.tags.length === 1 && /^import:/.test(c.tags[0])));
  const annRow = ins.find(c => c.first_name === 'Ann');
  ok('Ann merged: ref, phone, freq, price, note, flag', annRow.external_id === 'C100' && annRow.phone === '555-010-0001' && annRow.frequency === 'RMS-EOW' && annRow.current_price === 140 && /side door/.test(annRow.notes) && annRow.has_key_alarm_note === true && annRow.key_code === '23', JSON.stringify(annRow));
  ok('no code stored anywhere', !JSON.stringify(r.writes).includes('4521') && !ins.some(c => 'gate_code' in c));
  ok('client without a key tag gets none', ins.find(c => c.first_name === 'Bob').key_code === null);
  ok('client without a number gets an import id', /^imp_/.test(ins.find(c => c.first_name === 'Dee').external_id));
  const up = r.writes.filter(w => w[0] === 'update' && w[1] === 'clients');
  ok('existing client: only blanks filled', up.length === 1 && JSON.stringify(Object.keys(up[0][2]).sort()) === JSON.stringify(['current_price', 'frequency', 'key_code', 'notes', 'pet_info']) && up[0][4] === 1, JSON.stringify(up));
  ok('existing client update scoped to business', up[0][3].some(f => f[1] === 'business_id'));
  ok('existing email not overwritten', r.clients.find(c => c.id === 'u-existing').email === 'cy@example.invalid');
  ok('import run recorded', r.import_runs.length === 1 && r.import_runs[0].clients_created === 3 && r.import_runs[0].clients_updated === 1 && r.import_runs[0].warnings_json.kind === 'client_import');

  // Undo: Bob already has a clean, so he stays.
  await page.evaluate(() => { window.__db.jobs.push({ business_id: 'b0000000-0000-4000-8000-000000000001', client_id: 'C200' }); PentaClientImport.close(); return PentaClientImport.loadAdmin(); });
  await page.waitForTimeout(150);
  ok('past import listed with Undo', /3 new, 1 filled in/.test(await page.innerText('#admin-client-import-body')));
  await page.click('#admin-client-import-body button');
  await page.waitForTimeout(300);
  r = await page.evaluate(() => window.__db);
  ok('undo asks first and says who is kept', dialogs.some(d => /Remove 2 clients/.test(d) && /1 already have cleans/.test(d)), dialogs.join(' | '));
  const gone = r.clients.filter(c => c.deleted_at).map(c => c.first_name).sort();
  ok('undo removes only imported clients without cleans', JSON.stringify(gone) === '["Ann","Dee"]', JSON.stringify(gone));
  ok('undo marked', /\(undone\)/.test(await page.innerText('#admin-client-import-body')));

  // Crew can't open it.
  await page.evaluate(() => { window.__role = 'employee'; window.__toasts = []; PentaClientImport.open(); });
  ok('crew refused', await page.evaluate(() => (window.__toasts || []).some(t => /owner or manager/.test(t[1]))));

  // Helpers.
  r = await page.evaluate(() => {
    var t = PentaClientImport._t;
    return {
      chunks: t.chunkText('H\n' + Array(50).fill('x'.repeat(100)).join('\n'), 1000, true),
      merged: t.mergeClients([{ first_name: 'A', last_name: 'Z', phones: ['(555) 010-0009'] }, { first_name: 'Al', last_name: 'Z', phones: ['5550100009'], notes: 'n' }]).length,
      amb: t.mergeClients([{ first_name: 'Al', last_name: 'Z', address: '1 Oak St' }, { first_name: 'Al', last_name: 'Z', address: '9 Elm St' }, { first_name: 'Al', last_name: 'Z', notes: 'key' }]).length,
      dist: t.mergeClients([{ first_name: 'A', last_name: 'Smith', address: '1 Oak St' }, { first_name: 'B', last_name: 'Smith', address: '2 Oak St' }]).length,
      lines: t.pageText({ items: [{ str: 'Ann', transform: [0,0,0,0,10,700] }, { str: 'Example', transform: [0,0,0,0,60,700] }, { str: '12 Sample Rd', transform: [0,0,0,0,10,680] }] })
    };
  });
  ok('chunks under size, each starts with header', r.chunks.length > 4 && r.chunks.every(c => c.length <= 1000 && c.startsWith('H\n')));
  ok('same phone, different format: merged', r.merged === 1);
  ok('name-only record with two same-name clients stays separate', r.amb === 3);
  ok('same last name, different house: kept apart', r.dist === 2);
  ok('PDF text rebuilt into lines', r.lines === 'Ann Example\n12 Sample Rd', JSON.stringify(r.lines));

  // Real PDF through the pinned reader (needs the pdfjs-dist 3.11.174 build
  // folder in PDFJS_DIR; the test fetches it from npm when not set).
  if (process.env.PDFJS_DIR) {
    await page.evaluate(() => { window.__db.invokes = []; window.__role = 'owner'; PentaClientImport.open(); });
    await page.setInputFiles('#client-import-files', path.join(__dirname, 'fixtures', 'client-import-sample.pdf'));
    await page.click('#client-import-read');
    await page.waitForFunction(() => window.__db.invokes.length > 0 || /went wrong|could not open/i.test(document.getElementById('client-import-overlay').innerText), null, { timeout: 15000 });
    r = await page.evaluate(() => ({ inv: window.__db.invokes, txt: document.getElementById('client-import-overlay').innerText }));
    ok('PDF read through pinned reader (integrity checked)', r.inv.length === 1 && /C100 Ann Example 12 Sample Rd 555-010-0001\nC200 Bob Sample/.test(r.inv[0][1].text), JSON.stringify(r.inv[0] ? r.inv[0][1].text : r.txt.slice(0, 200)));
    await page.evaluate(() => PentaClientImport.close());
  } else ok('PDF reader check skipped (no PDFJS_DIR)', true);

  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  ok('PDF reader pinned with integrity hash', /pdfjs-dist@3\.11\.174\/build\/pdf\.min\.js/.test(html) && /sha384-\/1qUCSGwTur9vjf/.test(html) && /PDFJS_WORKER_SRI = 'sha384-/.test(html));
  ok('no page errors', errors.length === 0, errors.join(' | '));
  await browser.close();
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`\n${n} passed, ${bad} failed`);
  process.exit(bad ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
