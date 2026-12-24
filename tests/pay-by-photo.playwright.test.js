// pp01: pay by photo in the app.
//   * crew "Receive Payment" opens the camera straight away (no form); the
//     photo goes up as a JPEG, Claire reads it, the crew sees the result
//   * manager "$ Payments" tile -> Scan checks: each photo is read; matched /
//     flagged / already logged / pick the clean from Claire's list
//   * Open Items > Payments: flagged payments with reasons; Approve, Change
//     amount; reading ones can't be approved
//   * the client lookup bug that stopped crew payments from saving is fixed
// All data made up.
// Run with: node tests/pay-by-photo.playwright.test.js
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const ROOT = path.join(__dirname, '..');
let n = 0, bad = 0;
function ok(label, cond, extra) { if (cond) { n++; console.log('  ok  ' + label); } else { bad++; console.log('  FAIL ' + label + (extra ? ' -- ' + extra : '')); } }
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFklEQVR42mP8z8DwnwEIGBkZGRgYGAAkCAQA9eIoTQAAAABJRU5ErkJggg==', 'base64');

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
    var C = window.__calls;
    PentaPayments.record = function(o) { C.push(['record', { jobId: o.jobId, clientId: o.clientId, amount: o.amount, type: o.photoFile && o.photoFile.type, name: o.photoFile && o.photoFile.name }]); return Promise.resolve({ id: 'pay-probe-1', client_id: 'u-1' }); };
    window.__readAnswer = { status: 'matched', amount: 180, method: 'check', reasons: [] };
    PentaPayments.readPhoto = function(b) { C.push(['read', b]); var a = typeof window.__readAnswer === 'function' ? window.__readAnswer(b) : window.__readAnswer; return Promise.resolve(a); };
    PentaPayments.scanUpload = function(f) { C.push(['upload', f.type]); return Promise.resolve('biz/scan/' + (C.length) + '.jpg'); };
    PentaPayments.listToCheck = function() { return Promise.resolve(window.__toCheck || []); };
    PentaPayments.approve = function(id, amt) { C.push(['approve', id, amt]); return Promise.resolve({}); };
    try { jobs.push({ id: 'job-probe-1', clientId: 'E-PROBE', clientName: 'Example, Pat', price: 180 }); } catch (e) { window.jobs = [{ id: 'job-probe-1', clientId: 'E-PROBE', price: 180 }]; }
  });

  // ── client lookup fix ──
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  ok('both client lookups read c.uuid', (html.match(/if \(c\) return _toUuidOrNull\(c\.uuid\) \|\| _toUuidOrNull\(c\.id\);/g) || []).length === 2);

  // ── crew ──
  await page.evaluate(() => openJobPayment('job-probe-1', 'Example, Pat'));
  ok('Receive Payment opens the camera, not the old form', await page.evaluate(() => {
    var i = document.getElementById('pp-camera');
    return !!i && i.type === 'file' && i.getAttribute('capture') === 'environment' && /image/.test(i.accept)
      && getComputedStyle(document.getElementById('job-payment-modal')).display === 'none';
  }));
  await page.setInputFiles('#pp-camera', { name: 'IMG_0001.png', mimeType: 'image/png', buffer: PNG });
  await page.waitForFunction(() => { var s = document.getElementById('pp-status'); return s && s.dataset.status; }, null, { timeout: 8000 });
  let calls = await page.evaluate(() => window.__calls);
  const rec = calls.find((c) => c[0] === 'record');
  ok('payment saved with the clean, its price and the photo as a JPEG', rec && rec[1].jobId === 'job-probe-1' && rec[1].clientId === 'E-PROBE' && rec[1].amount === 180 && rec[1].type === 'image/jpeg' && rec[1].name === 'photo.jpg', JSON.stringify(rec));
  ok('Claire is asked to read that payment', calls.some((c) => c[0] === 'read' && c[1].payment_id === 'pay-probe-1'));
  ok('crew sees "Recorded: $180.00 check"', await page.evaluate(() => /Recorded: \$180\.00 check/.test(document.getElementById('pp-status').textContent)));

  for (const [ans, re, label] of [
    [{ status: 'needs_review', amount: 140, method: 'check', reasons: ['x'] }, /Your manager will check it/, 'flagged -> "your manager will check it"'],
    [{ status: 'duplicate', amount: 180, method: 'check' }, /Already logged/, 'already logged -> told, not saved twice'],
  ]) {
    await page.evaluate((a) => { window.__readAnswer = a; _ppCloseSheet(); openJobPayment('job-probe-1', 'Example, Pat'); }, ans);
    await page.setInputFiles('#pp-camera', { name: 'b.png', mimeType: 'image/png', buffer: PNG });
    await page.waitForFunction(() => { var s = document.getElementById('pp-status'); return s && s.dataset.status && s.dataset.status !== 'matched'; }, null, { timeout: 8000 });
    ok(label, await page.evaluate((r) => new RegExp(r).test(document.getElementById('pp-status').textContent), re.source));
  }
  await page.evaluate(() => { currentLang = 'es'; window.__readAnswer = { status: 'matched', amount: 95, method: 'cash' }; _ppCloseSheet(); openJobPayment('job-probe-1', 'Example, Pat'); });
  await page.setInputFiles('#pp-camera', { name: 'c.png', mimeType: 'image/png', buffer: PNG });
  await page.waitForFunction(() => { var s = document.getElementById('pp-status'); return s && s.dataset.status === 'matched'; }, null, { timeout: 8000 });
  ok('in Spanish for a Spanish-speaking crew', await page.evaluate(() => /Registrado: \$95\.00 efectivo/.test(document.getElementById('pp-status').textContent)));
  await page.evaluate(() => { currentLang = 'en'; _ppCloseSheet(); });

  // ── manager scan ──
  ok('the old demo Payments icon is gone; only the scan one is left', await page.evaluate(() => !HOME_APPS.some((x) => x.id === 'payments') && HOME_APPS.filter((x) => x.label === 'Payments').length === 1));
  ok('"$ Payments" tile on the home screen (manager permission)', await page.evaluate(() => {
    var a = HOME_APPS.find((x) => x.id === 'payscan');
    return !!a && a.label === 'Payments' && a.permKey === 'payments_icon' && /M17 5H9\.5/.test(a.iconHtml);
  }));
  await page.evaluate(() => {
    window.__calls.length = 0;
    window.__toCheck = [{ id: 'p-x', review_status: 'needs_review' }];
    var answers = [
      { status: 'matched', amount: 180, client_name: 'Pat Example', date_label: 'Wed, Dec 23', seen: { amount: 180, kind: 'check', check_number: '1042', payer_name: 'Pat Example' } },
      { status: 'pick', seen: { amount: 150, kind: 'check', payer_name: 'The Examples' }, candidates: [{ job_id: 'job-a', client_name: 'Robin Example', date_label: 'Tue, Dec 22', price: 150 }, { job_id: 'job-b', client_name: 'Pat Example', date_label: 'Wed, Dec 9', price: 150 }] },
      { status: 'duplicate', client_name: 'Pat Example', seen: { amount: 180, kind: 'check' } },
    ];
    window.__readAnswer = function(b) { if (b.job_id) return { status: 'needs_review', amount: 150, client_name: 'Robin Example', date_label: 'Tue, Dec 22', reasons: ['Name on the check (The Examples) doesn\'t match Robin Example.'], seen: { amount: 150, kind: 'check' } }; return answers.shift(); };
    openPayScanView();
  });
  ok('Scan checks opens with a big scan button', await page.evaluate(() => document.getElementById('pay-scan-view').classList.contains('active') && /Scan a check/.test(document.getElementById('ps-scan-btn').textContent)));
  await page.waitForFunction(() => document.getElementById('ps-tocheck').dataset.count === '1');
  ok('shows how many payments are waiting to be checked', await page.evaluate(() => document.getElementById('ps-tocheck').textContent === '1 to check ›'));
  for (let i = 0; i < 3; i++) {
    await page.click('#ps-scan-btn');
    await page.setInputFiles('#pp-camera', { name: 's' + i + '.png', mimeType: 'image/png', buffer: PNG });
    await page.waitForFunction((k) => document.querySelectorAll('#ps-list .ps-card').length === k && !document.querySelector('#ps-list .ps-card[data-state="reading"]'), i + 1, { timeout: 8000 });
  }
  const states = await page.evaluate(() => [...document.querySelectorAll('#ps-list .ps-card')].map((c) => c.dataset.state));
  ok('each scan gets its own result, newest on top', states.join() === 'duplicate,pick,matched', states.join());
  ok('every scan was uploaded as a JPEG and read from its own path', await page.evaluate(() => window.__calls.filter((c) => c[0] === 'upload').every((c) => c[1] === 'image/jpeg') && window.__calls.filter((c) => c[0] === 'read').length === 3 && window.__calls.filter((c) => c[0] === 'read').every((c) => /^biz\/scan\//.test(c[1].photo_path))));
  ok('matched card says what was recorded', await page.evaluate(() => /Recorded \$180\.00 · Pat Example · Wed, Dec 23/.test(document.querySelector('.ps-card[data-state="matched"]').textContent)));
  ok('duplicate card says the photo was not saved', await page.evaluate(() => /Already logged for Pat Example\. Photo not saved\./.test(document.querySelector('.ps-card[data-state="duplicate"]').textContent)));
  ok('pick card lists the cleans to choose from', await page.evaluate(() => document.querySelectorAll('.ps-card[data-state="pick"] .ps-pick').length === 2));
  await page.click('.ps-card[data-state="pick"] .ps-pick');
  await page.waitForFunction(() => !document.querySelector('#ps-list .ps-card[data-state="pick"]') && !document.querySelector('#ps-list .ps-card[data-state="reading"]'));
  ok('picking a clean reads it again for that clean, same photo', await page.evaluate(() => { var r = window.__calls.filter((c) => c[0] === 'read').pop(); var first = window.__calls.filter((c) => c[0] === 'read')[1]; return r[1].job_id === 'job-a' && r[1].photo_path === first[1].photo_path; }));
  ok('…and shows Claire\'s reason when it needs checking', await page.evaluate(() => /doesn't match Robin Example/.test(document.querySelector('.ps-card[data-state="needs_review"]').textContent)));
  await page.evaluate(() => closePayScanView());

  // ── Open Items > Payments ──
  await page.evaluate(() => {
    window.__calls.length = 0;
    window.__toCheck = [
      { id: 'p-flag', client_id: 'u-none', amount: 140, expected_amount: 180, method: 'check', check_number: '1042', review_status: 'needs_review', review_reasons: ['Amount on the check is $140.00; the clean is $180.00.'], photo_path: 'biz/p-flag/photo.jpg', created_at: new Date().toISOString() },
      { id: 'p-read', client_id: 'u-none', amount: 1, expected_amount: 90, method: 'check', review_status: 'reading', photo_path: 'biz/p-read/photo.jpg', created_at: new Date().toISOString() },
    ];
    window.PentaJobIssues = { listUnresolved: () => Promise.resolve([]) };
    window.PentaIncidents = { listOpen: () => Promise.resolve([]) };
    window.PentaClientRequests = { listUnacknowledged: () => Promise.resolve([]) };
    window.supabaseClient = window.supabaseClient || {};
    openOpenItemsView();
  });
  await page.waitForFunction(() => document.querySelectorAll('#open-items-body .pp-check-card').length === 2, null, { timeout: 5000 });
  ok('Open Items lists payments to check, with the count', await page.evaluate(() => document.getElementById('oi-count').textContent === '2 items'));
  ok('Payments tab exists', await page.evaluate(() => !!document.getElementById('oi-tab-payments')));
  ok('the flagged one shows Claire\'s reason and the clean\'s price', await page.evaluate(() => { var c = document.querySelector('.pp-check-card[data-pid="p-flag"]'); return /\$140\.00 check #1042/.test(c.textContent) && /clean \$180\.00/.test(c.textContent) && /the clean is \$180\.00\./.test(c.textContent); }));
  ok('one not read yet can\'t be approved, only read again / fixed / voided', await page.evaluate(() => { var c = document.querySelector('.pp-check-card[data-pid="p-read"]'); return /Not read yet/.test(c.textContent) && !c.querySelector('.pp-approve') && /Read again/.test(c.textContent); }));
  await page.click('.pp-check-card[data-pid="p-flag"] .pp-approve');
  await page.waitForTimeout(150);
  ok('Approve sends the approval', await page.evaluate(() => window.__calls.some((c) => c[0] === 'approve' && c[1] === 'p-flag' && c[2] === undefined)));
  await page.evaluate(() => { window.prompt = () => '$180.00'; });
  await page.evaluate(() => _ppFixAmount('p-flag', 140));
  await page.waitForTimeout(150);
  ok('Change amount approves with the fixed amount', await page.evaluate(() => window.__calls.some((c) => c[0] === 'approve' && c[1] === 'p-flag' && c[2] === 180)));
  await page.evaluate(() => { window.__toCheck = []; _setOpenItemsTab('payments'); });
  await page.waitForFunction(() => /No open items/.test(document.getElementById('open-items-body').textContent));
  ok('nothing left -> the usual all-clear', true);

  ok('no page errors', errors.length === 0, errors.join(' | '));
  await browser.close();
  console.log(`\n${n} passed, ${bad} failed`);
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
