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
    PentaPayments.listWaitingScans = function() { return Promise.resolve(window.__waiting || []); };
    PentaPayments.photoUrls = function(ps) { var o = {}; ps.filter(Boolean).forEach(function(x){ o[x] = 'data:image/png;base64,iVBORw0KGgo='; }); return Promise.resolve(o); };
    PentaPayments.removeScan = function(pth) { C.push(['remove', pth]); return Promise.resolve(); };
    PentaPayments.listRecorded = function() { C.push(['recorded']); return Promise.resolve(window.__recorded || []); };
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
      && getComputedStyle(document.getElementById('job-payment-modal')).display === 'none' && getComputedStyle(i).display !== 'none';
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
    window.__readAnswer = function(b) { if (b.job_id) return { status: 'needs_review', amount: 150, client_name: 'Robin Example', date_label: 'Tue, Dec 22', reasons: ['Name on the check (The Examples) doesn\'t match Robin Example.'], payment_id: 'pay-flag-1', price: 150, seen: { amount: 150, kind: 'check' } }; return answers.shift(); };
    openPayScanView();
  });
  ok('pp07: the scan button is a label for a real camera input (opens natively on iPhone, no script click)', await page.evaluate(() => { var b = document.getElementById('ps-scan-btn'), i = document.getElementById('ps-scan-input'); return b.tagName === 'LABEL' && b.htmlFor === 'ps-scan-input' && i.type === 'file' && i.getAttribute('capture') === 'environment' && /image/.test(i.accept) && getComputedStyle(i).display !== 'none'; }));
  ok('pp07: tapping it opens the camera', await (async () => { const w = page.waitForEvent('filechooser', { timeout: 3000 }).then(() => true, () => false); await page.click('#ps-scan-btn'); return w; })());
  ok('pp08: "or choose a photo" is a second way in (no camera needed)', await page.evaluate(() => { var b = document.getElementById('ps-pick-btn'), i = document.getElementById('ps-pick-input'); return b.tagName === 'LABEL' && b.htmlFor === 'ps-pick-input' && i.type === 'file' && !i.hasAttribute('capture'); }));
  ok('Scan checks opens with a big scan button', await page.evaluate(() => document.getElementById('pay-scan-view').classList.contains('active') && /Scan a check/.test(document.getElementById('ps-scan-btn').textContent)));
  await page.waitForFunction(() => document.getElementById('ps-tocheck').dataset.count === '1');
  ok('shows how many payments are waiting to be checked', await page.evaluate(() => document.getElementById('ps-tocheck').textContent === '1 to check ›'));
  for (let i = 0; i < 3; i++) {
    await page.setInputFiles('#ps-scan-input', { name: 's' + i + '.png', mimeType: 'image/png', buffer: PNG });
    await page.waitForFunction((k) => document.querySelectorAll('#ps-list .ps-card').length === k && !document.querySelector('#ps-list .ps-card[data-state="reading"]'), i + 1, { timeout: 8000 });
  }
  const states = await page.evaluate(() => [...document.querySelectorAll('#ps-list .ps-card')].map((c) => c.dataset.state));
  ok('each scan gets its own result, newest on top', states.join() === 'duplicate,pick,matched', states.join());
  ok('every scan was uploaded as a JPEG and read from its own path', await page.evaluate(() => window.__calls.filter((c) => c[0] === 'upload').every((c) => c[1] === 'image/jpeg') && window.__calls.filter((c) => c[0] === 'read').length === 3 && window.__calls.filter((c) => c[0] === 'read').every((c) => /^biz\/scan\//.test(c[1].photo_path))));
  ok('matched card says what was recorded', await page.evaluate(() => /Recorded \$180\.00 · Pat Example · Wed, Dec 23/.test(document.querySelector('.ps-card[data-state="matched"]').textContent)));
  ok('duplicate card says it is a duplicate, not counted, and has Remove', await page.evaluate(() => { var c = document.querySelector('.ps-card[data-state="duplicate"]'); return /Duplicate: already scanned for Pat Example/.test(c.textContent) && /not in the total/.test(c.textContent) && !!c.querySelector('.ps-dismiss'); }));
  ok('pick card lists the cleans to choose from', await page.evaluate(() => document.querySelectorAll('.ps-card[data-state="pick"] .ps-pick').length === 2));
  await page.click('.ps-card[data-state="pick"] .ps-pick');
  await page.waitForFunction(() => !document.querySelector('#ps-list .ps-card[data-state="pick"]') && !document.querySelector('#ps-list .ps-card[data-state="reading"]'));
  ok('picking a clean reads it again for that clean, same photo', await page.evaluate(() => { var r = window.__calls.filter((c) => c[0] === 'read').pop(); var first = window.__calls.filter((c) => c[0] === 'read')[1]; return r[1].job_id === 'job-a' && r[1].photo_path === first[1].photo_path; }));
  ok('…and shows Claire\'s reason when it needs checking', await page.evaluate(() => /doesn't match Robin Example/.test(document.querySelector('.ps-card[data-state="needs_review"]').textContent)));
  ok('pp04: a flagged scan card has Approve / Change amount / Void', await page.evaluate(() => { var c = document.querySelector('.ps-card[data-state="needs_review"]'); return !!c.querySelector('.pp-approve') && !!c.querySelector('.pp-change') && !!c.querySelector('.pp-fixmenu') && /Approve \$150\.00/.test(c.textContent); }));
  await page.evaluate(() => { window.prompt = () => '150'; });
  await page.click('.ps-card[data-state="needs_review"] .pp-change');
  await page.waitForFunction(() => !!document.querySelector('.ps-card[data-state="approved"]'));
  ok('pp04: Change amount approves it with that amount and the card says Approved', await page.evaluate(() => window.__calls.some((c) => c[0] === 'approve' && c[1] === 'pay-flag-1' && c[2] === 150) && /Approved \$150\.00 · Robin Example/.test(document.querySelector('.ps-card[data-state="approved"]').textContent)));

  // ── pp03: photos come back after closing; Recorded tab ──
  await page.evaluate(() => { closePayScanView(); window.__calls.length = 0; window.__waiting = [{ path: 'biz/scan/old-1.jpg', created_at: '2026-12-24T15:01:14Z' }]; openPayScanView(); });
  await page.waitForFunction(() => !!document.querySelector('#ps-list .ps-card[data-state="waiting"]'), null, { timeout: 5000 });
  ok('a scan photo not yet recorded comes back when the screen opens again', await page.evaluate(() => { var c = document.querySelector('.ps-card[data-state="waiting"]'); return /Not recorded yet/.test(c.textContent) && !!c.querySelector('.ps-reread') && /Delete photo/.test(c.querySelector('.ps-skip').textContent) && !!c.querySelector('img'); }));
  ok('…once, not again on the next open', await page.evaluate(async () => { closePayScanView(); openPayScanView(); await new Promise((r) => setTimeout(r, 150)); return document.querySelectorAll('.ps-card[data-state="waiting"]').length === 1; }));
  await page.evaluate(() => { window.__readAnswer = { status: 'matched', amount: 300, client_name: 'Pat Example', date_label: 'Thu, Dec 17', seen: { amount: 300, kind: 'check' } }; });
  await page.click('.ps-card[data-state="waiting"] .ps-reread');
  await page.waitForFunction(() => !document.querySelector('.ps-card[data-state="waiting"]') && !document.querySelector('#ps-list .ps-card[data-state="reading"]'));
  ok('Read again sends that same photo to Claire', await page.evaluate(() => { var r = window.__calls.filter((c) => c[0] === 'read').pop(); return r && r[1].photo_path === 'biz/scan/old-1.jpg' && !r[1].job_id && !window.__calls.some((c) => c[0] === 'upload'); }));
  await page.evaluate(() => { window.__waiting = [{ path: 'biz/scan/old-2.jpg', created_at: '2026-12-24T15:01:32Z' }]; closePayScanView(); openPayScanView(); window.confirm = () => true; });
  await page.waitForFunction(() => !!document.querySelector('.ps-card[data-state="waiting"]'));
  await page.click('.ps-card[data-state="waiting"] .ps-skip');
  await page.waitForFunction(() => !document.querySelector('.ps-card[data-state="waiting"]'));
  ok('Delete photo removes the photo from storage', await page.evaluate(() => window.__calls.some((c) => c[0] === 'remove' && c[1] === 'biz/scan/old-2.jpg')));
  await page.evaluate(() => {
    window.__recorded = [
      { id: 'r1', client_id: 'u-none', job_id: 'j1', job_date: '2026-12-17', amount: 300, method: 'check', check_number: '1283', photo_path: 'biz/scan/a.jpg', review_status: 'matched', voided: false, created_at: '2026-12-24T16:00:00Z' },
      { id: 'r2', client_id: 'u-none', job_id: 'j2', job_date: '2026-12-17', amount: 200, method: 'check', check_number: '1870', photo_path: 'biz/scan/b.jpg', review_status: 'needs_review', review_reasons: ['Amount on the check is $200.00; the clean is $205.00.'], expected_amount: 205, voided: false, created_at: '2026-12-24T16:01:00Z' },
      { id: 'r3', client_id: 'u-none', job_id: null, amount: 95, method: 'cash', photo_path: null, review_status: 'approved', voided: true, created_at: '2026-12-20T16:01:00Z' },
    ];
  });
  await page.click('#ps-tab-recorded');
  await page.waitForFunction(() => document.querySelectorAll('#ps-recorded .ps-rec').length === 3, null, { timeout: 5000 });
  ok('Recorded tab shows the scan list hidden and the payments list', await page.evaluate(() => document.getElementById('ps-list').style.display === 'none' && document.getElementById('ps-recorded').style.display !== 'none' && document.getElementById('ps-tab-recorded').classList.contains('active')));
  ok('each payment shows its state: Recorded / To check / Voided', await page.evaluate(() => [...document.querySelectorAll('.ps-rec')].map((c) => c.dataset.state).join() === 'recorded,tocheck,voided'));
  ok('…with amount, check #, clean date and the photo', await page.evaluate(() => { var c = document.querySelector('.ps-rec[data-pid="r1"]'); return /\$300\.00 check #1283/.test(c.textContent) && /Clean Dec 17/.test(c.textContent) && /Recorded/.test(c.textContent) && !!c.querySelector('img'); }));
  ok('pp04: a To check row shows the reason and the fix buttons', await page.evaluate(() => { var c = document.querySelector('.ps-rec[data-pid="r2"]'); return /the clean is \$205\.00/.test(c.textContent) && !!c.querySelector('.pp-approve') && !!c.querySelector('.pp-fixmenu') && !document.querySelector('.ps-rec[data-pid="r1"] .pp-approve'); }));
  // pp05: More fixes
  await page.evaluate(() => {
    PentaPayments.cleansFor = function(ext) { window.__calls.push(['cleans', ext]); return Promise.resolve([{ id: 'job-dec17', date: '2026-12-17', price: 205 }, { id: 'job-dec03', date: '2026-12-03', price: 200 }]); };
    PentaPayments.moveTo = function(pid, jid) { window.__calls.push(['move', pid, jid]); return Promise.resolve({ status: 'matched', payment_id: pid, job_id: jid, client_id: 'u-9', client_name: 'Robin Example', date_label: 'Thu, Dec 3', price: 200, amount: 200, reasons: [] }); };
    window._pentaJobWrite = function(op, a) { window.__calls.push(['jobprice', a.id, a.patch.price, op]); return Promise.resolve({ ok: true }); };
    PentaClients.filterClients = function(fn) { return [{ id: 'EXT-9', uuid: 'u-9', fn: 'Robin', ln: 'Example' }, { id: 'EXT-8', uuid: 'u-8', fn: 'Sam', ln: 'Other' }].filter(fn); };
    window.__calls.length = 0;
  });
  await page.click('.ps-rec[data-pid="r2"] .pp-fixmenu');
  const opts = await page.evaluate(() => [...document.querySelectorAll('#pp-fix-menu .pp-opt')].map((b) => b.firstChild.textContent));
  ok('pp05: More fixes lists every option', opts.join('|') === "Approve as is|Change amount received|Change this clean's price|Different clean / date|Different client|Read the photo again|Void", opts.join('|'));
  ok('pp05: …and says what is off', await page.evaluate(() => /\$200\.00 received, clean is \$205\.00/.test(document.getElementById('pp-sheet').textContent)));
  await page.click('#pp-fix-menu .pp-opt:nth-child(5)');
  await page.fill('#pp-client-search', 'robin');
  await page.dispatchEvent('#pp-client-search', 'input');
  ok('pp05: Different client searches by name', await page.evaluate(() => { var r = [...document.querySelectorAll('#pp-client-results .pp-opt')]; return r.length === 1 && /Robin Example/.test(r[0].textContent); }));
  await page.click('#pp-client-results .pp-opt');
  await page.waitForFunction(() => document.querySelectorAll('#pp-clean-list .pp-opt').length === 2);
  ok('pp05: …then lists that client\'s cleans with date and price', await page.evaluate(() => window.__calls.some((c) => c[0] === 'cleans' && c[1] === 'EXT-9') && /Thu, Dec 3 · \$200\.00/.test(document.getElementById('pp-clean-list').textContent)));
  await page.click('#pp-clean-list .pp-opt:nth-of-type(2)');
  await page.waitForFunction(() => window.__calls.some((c) => c[0] === 'move'));
  ok('pp05: picking a clean moves the payment to it and checks it again', await page.evaluate(() => window.__calls.some((c) => c[0] === 'move' && c[1] === 'r2' && c[2] === 'job-dec03') && document.getElementById('pp-sheet').style.display === 'none'));
  // pp09: one check for several cleans
  ok('pp09: a pick card can offer several cleans for one check', await page.evaluate(() => { var d = document.createElement('div'); d.innerHTML = _ppScanCardHtml({ id: 'x1', state: 'pick', res: { seen: { amount: 532 }, candidates: [{ job_id: 'j6', job_ids: ['j6', 'j20'], cleans: 2, client_name: 'Pat Sample', date_label: 'Jan 6, Jan 20', price: 532 }] } }); var b = d.querySelector('.ps-pick'); return /Pat Sample · Jan 6, Jan 20 · 2 cleans · \$532\.00/.test(b.textContent) && /_ppPickClean\('x1','j6,j20'\)/.test(b.getAttribute('onclick')); }));
  await page.evaluate(() => { window.__calls.length = 0; _ppPayMeta['r2'].amount = 405; _ppPickOtherClean('r2', 'EXT-9', 'Robin Example'); });
  await page.waitForFunction(() => document.querySelectorAll('#pp-clean-list .pp-opt[data-job]').length === 2);
  await page.click('#pp-several');
  await page.click('#pp-clean-list .pp-opt[data-job="job-dec17"]');
  ok('pp09: ticking a clean shows the running total against the check', await page.evaluate(() => /Use 1 clean · \$205\.00 \(check is \$405\.00\)/.test(document.getElementById('pp-several-go').textContent) && !window.__calls.some((c) => c[0] === 'move')));
  await page.click('#pp-clean-list .pp-opt[data-job="job-dec03"]');
  ok('pp09: …two cleans that add up say so', await page.evaluate(() => /Use 2 cleans · \$405\.00 ✓ matches the check/.test(document.getElementById('pp-several-go').textContent)));
  await page.click('#pp-several-go');
  await page.waitForFunction(() => window.__calls.some((c) => c[0] === 'move'));
  ok('pp09: Use sends both cleans', await page.evaluate(() => { var m = window.__calls.find((c) => c[0] === 'move'); return Array.isArray(m[2]) && m[2].join() === 'job-dec17,job-dec03'; }));
  ok('pp09: moveTo sends job_ids for several, job_id for one', /readPhoto\(ids\.length > 1 \? \{ payment_id: paymentId, job_ids: ids \} : \{ payment_id: paymentId, job_id: ids\[0\] \}\)/.test(require('fs').readFileSync(require('path').join(__dirname, '..', 'index.html'), 'utf8')));
  await page.evaluate(() => { window.__calls.length = 0; window.prompt = () => '200'; _ppPayMeta['r2'].jobId = 'job-dec17'; _ppChangePrice('r2'); });
  await page.waitForFunction(() => window.__calls.some((c) => c[0] === 'move'));
  ok('pp05: Change this clean\'s price saves the clean, then checks the payment again', await page.evaluate(() => { var c = window.__calls; return c[0][0] === 'jobprice' && c[0][1] === 'job-dec17' && c[0][2] === 200 && c[0][3] === 'update' && c.some((x) => x[0] === 'move' && x[2] === 'job-dec17'); }));
  await page.evaluate(() => { window.__recorded[1].review_status = 'needs_review'; _ppRenderRecorded(); });
  await page.waitForFunction(() => !!document.querySelector('.ps-rec[data-pid="r2"] .pp-change'));
  await page.evaluate(() => { window.__calls.length = 0; window.prompt = () => '200'; window.__recorded[1].review_status = 'approved'; });
  await page.click('.ps-rec[data-pid="r2"] .pp-change');
  await page.waitForFunction(() => window.__calls.filter((c) => c[0] === 'recorded').length >= 1 && document.querySelector('.ps-rec[data-pid="r2"]') && document.querySelector('.ps-rec[data-pid="r2"]').dataset.state === 'recorded');
  ok('pp04: fixing it there approves $200 and the row turns Recorded', await page.evaluate(() => window.__calls.some((c) => c[0] === 'approve' && c[1] === 'r2' && c[2] === 200)));
  ok('a payment with no photo says so', await page.evaluate(() => /No photo/.test(document.querySelector('.ps-rec[data-pid="r3"]').textContent)));
  ok('pp06: Recorded is grouped by day with each day\'s total (voided not counted)', await page.evaluate(() => {
    var days = [...document.querySelectorAll('#ps-recorded .ps-day')];
    return days.length === 2 && /2 payments/.test(days[0].textContent) && days[0].querySelector('.ps-day-sum').textContent === '$500.00' && /0 payments/.test(days[1].textContent) && days[1].querySelector('.ps-day-sum').textContent === '$0.00';
  }), await page.evaluate(() => [...document.querySelectorAll('#ps-recorded .ps-day')].map((d) => d.textContent).join(' | ')));
  await page.click('#ps-tab-scans');
  ok('back to Scans', await page.evaluate(() => document.getElementById('ps-list').style.display !== 'none' && document.getElementById('ps-recorded').style.display === 'none'));
  // pp08: scanning from the Recorded tab jumps to Scans and shows each step
  await page.evaluate(() => { _ppSetScanTab('recorded'); window.__readAnswer = { status: 'matched', amount: 120, payment_id: 'z1', client_name: 'Pat Example', seen: { amount: 120, kind: 'check' } }; });
  await page.setInputFiles('#ps-scan-input', { name: 'z.png', mimeType: 'image/png', buffer: PNG });
  await page.waitForFunction(() => !document.querySelector('#ps-list .ps-card[data-state="reading"]'));
  ok('pp08: a scan started on Recorded switches to the Scans tab so you see it', await page.evaluate(() => document.getElementById('ps-list').style.display !== 'none' && _ppScanTab === 'scans'));
  ok('pp08: the step line clears after a good scan', await page.evaluate(() => document.getElementById('ps-step').textContent === ''));
  await page.evaluate(() => { PentaPayments._realUpload = PentaPayments.scanUpload; PentaPayments.scanUpload = () => Promise.reject(new Error('new row violates row-level security policy')); });
  await page.setInputFiles('#ps-scan-input', { name: 'y.png', mimeType: 'image/png', buffer: PNG });
  await page.waitForFunction(() => /Didn't work/.test(document.getElementById('ps-step').textContent));
  ok('pp08: an upload error is shown under the button, word for word', await page.evaluate(() => /row-level security/.test(document.getElementById('ps-step').textContent)));
  await page.evaluate(() => { PentaPayments.scanUpload = PentaPayments._realUpload; });
  // pp06: batch total
  await page.evaluate(() => { localStorage.removeItem(_ppBatchKey()); _ppScans = []; _ppRenderScans(); _ppRenderBatchTotal(); window.__calls.length = 0;
    var amts = [{ status: 'matched', amount: 300, payment_id: 'b1', client_name: 'Pat Example', seen: { amount: 300, kind: 'check', check_number: '1283' } },
                { status: 'needs_review', amount: 200, payment_id: 'b2', client_name: 'Robin Example', price: 205, seen: { amount: 200, kind: 'check', check_number: '1870' } },
                { status: 'duplicate', client_name: 'Sam Example', seen: { amount: 150.5, kind: 'check', check_number: '77' } },
                { status: 'unreadable', reasons: ['x'] }];
    window.__readAnswer = function(){ return amts.shift(); };
  });
  ok('pp06: no total showing before any check is scanned', await page.evaluate(() => document.getElementById('ps-total').style.display === 'none'));
  for (let i = 0; i < 4; i++) {
    await page.setInputFiles('#ps-scan-input', { name: 't' + i + '.png', mimeType: 'image/png', buffer: PNG });
    await page.waitForFunction((k) => document.querySelectorAll('#ps-list .ps-card').length >= k && !document.querySelector('#ps-list .ps-card[data-state="reading"]'), i + 1, { timeout: 8000 });
  }
  ok('pp06: adds up recorded checks only (not a duplicate or an unreadable photo)', await page.evaluate(() => document.getElementById('ps-total-count').textContent === '2 checks' && document.getElementById('ps-total-sum').textContent === '$500.00'), await page.evaluate(() => document.getElementById('ps-total').textContent));
  await page.evaluate(() => { window.prompt = () => '205'; });
  await page.click('.ps-card[data-state="needs_review"] .pp-change');
  await page.waitForFunction(() => document.getElementById('ps-total-sum').textContent === '$505.00', null, { timeout: 4000 }).catch(() => {});
  ok('pp06: Change amount updates that check in the total', await page.evaluate(() => document.getElementById('ps-total-sum').textContent === '$505.00'));
  ok('duplicate Remove takes the card away', await page.evaluate(() => { var n = document.querySelectorAll('#ps-list .ps-card').length; document.querySelector('.ps-card[data-state="duplicate"] .ps-dismiss').click(); return document.querySelectorAll('#ps-list .ps-card').length === n - 1 && !document.querySelector('.ps-card[data-state="duplicate"]') && document.getElementById('ps-total-sum').textContent === '$505.00'; }));
  ok('pp06: the total stays after closing the screen', await page.evaluate(() => { closePayScanView(); openPayScanView(); return document.getElementById('ps-total-sum').textContent === '$505.00' && document.getElementById('ps-total').style.display !== 'none'; }));
  ok('the total starts at $0 on a new day', await page.evaluate(() => { var k = _ppBatchKey(), keep = localStorage.getItem(k); var a = JSON.parse(keep); a.push({ path: 'old', amount: 999, at: Date.now() - 2 * 86400000 }); localStorage.setItem(k, JSON.stringify(a)); var n = _ppBatchLoad().length; localStorage.setItem(k, keep); return n === 2; }));
  await page.click('#ps-total');
  ok('pp06: tap the total for the list of checks', await page.evaluate(() => { var l = [...document.querySelectorAll('#pp-batch-tape .pp-tape-line')].map((x) => x.textContent); return l.length === 2 && /Pat Example · #1283\$300\.00/.test(l[0]) && /Robin Example · #1870\$205\.00/.test(l[1]) && document.getElementById('pp-batch-sum').textContent === '$505.00'; }));
  await page.evaluate(() => { var now = new Date().toISOString(); window.__recorded = [
    { id: 't1', amount: 300, voided: false, created_at: now }, { id: 't2', amount: 655.5, voided: false, created_at: now },
    { id: 't3', amount: 95, voided: true, created_at: now }, { id: 't4', amount: 50, voided: false, created_at: '2020-01-01T12:00:00Z' }]; _ppBatchToday(); });
  await page.waitForFunction(() => /payments ·/.test(document.getElementById('pp-batch-today').textContent));
  ok('pp09: the batch also shows everything recorded today on any phone, and the gap', await page.evaluate(() => { var t = document.getElementById('pp-batch-today').textContent; return /2 payments · \$955\.50/.test(t) && /\$450\.50 more than this batch/.test(t); }), await page.evaluate(() => document.getElementById('pp-batch-today').textContent));
  await page.evaluate(() => { window.confirm = () => true; });
  await page.click('#pp-batch-clear');
  ok('pp06: Start over clears the total only', await page.evaluate(() => document.getElementById('ps-total').style.display === 'none' && _ppBatchLoad().length === 0 && !window.__calls.some((c) => c[0] === 'remove')));
  // Tell Claire who paid: unmatched scan -> Choose client & clean -> read against that clean
  await page.evaluate(() => { _ppScans = []; window.__calls.length = 0;
    var n = 0; window.__readAnswer = function(b){ n++; return b.job_id ? { status: 'matched', amount: 200, payment_id: 'tc1', client_name: 'Robin Example', date_label: 'Thu, Dec 3', seen: { amount: 200, kind: 'check' } } : { status: 'pick', candidates: [], seen: { amount: 200, kind: 'check' } }; }; });
  await page.setInputFiles('#ps-scan-input', { name: 'tc.png', mimeType: 'image/png', buffer: PNG });
  await page.waitForSelector('.ps-card[data-state="pick"] .ps-choose', { timeout: 8000 });
  ok('a scan with no match has Choose client & clean', true);
  await page.click('.ps-card[data-state="pick"] .ps-choose');
  await page.fill('#pp-client-search', 'rob'); await page.dispatchEvent('#pp-client-search', 'input');
  await page.click('#pp-client-results .pp-opt');
  await page.waitForSelector('#pp-clean-list .pp-opt[data-job="job-dec03"]');
  await page.click('#pp-clean-list .pp-opt[data-job="job-dec03"]');
  await page.waitForSelector('.ps-card[data-state="matched"]', { timeout: 8000 });
  ok('picking the client and clean reads it against that clean and records it', await page.evaluate(() => window.__calls.some((c) => c[0] === 'read' && c[1].job_id === 'job-dec03' && c[1].photo_path) && !window.__calls.some((c) => c[0] === 'move')));
  ok('a recorded scan has Not right? Fix it', await page.evaluate(() => !!document.querySelector('.ps-card[data-state="matched"] .ps-fix')));
  await page.click('.ps-card[data-state="matched"] .ps-fix');
  ok('Fix it opens the fix menu for that payment', await page.evaluate(() => !!document.getElementById('pp-fix-menu') && /Robin Example/.test(document.body.textContent)));
  await page.evaluate(() => _ppCloseSheet());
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
