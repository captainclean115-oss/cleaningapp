#!/usr/bin/env python3
"""pp01: pay by photo (Tom 2026-12-24).

Crew: "Receive Payment" opens the camera straight away. One photo of the
check or cash; Claire (read-payment-photo) reads it and compares it with
the clean. Matched -> recorded and sent to MaidsCore via Grokbot; anything
off -> flagged for a manager. Already logged -> the new photo is dropped.

Manager: a "$ Payments" tile on the home screen opens Scan checks: take a
photo of each check, Claire finds the client and clean, same rules. When she
can't tell which clean, the manager picks from a short list.

Open Items gets a Payments tab: what Claire flagged or hasn't read, with the
photo, her reasons, Approve / Change amount / Read again / Void.

Also fixes the client lookup in PentaPayments (and the same copy above it) (it used the legacy id, so crew
payments could never be saved).
Run from anywhere: python3 tools/edit_pp01_pay_by_photo.py
"""
import os
import sys

os.chdir(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
sys.path.insert(0, 'tools')
from _apply_edits import load, save, replace_once  # noqa: E402

s = load()

# ── PentaPayments: client lookup fix + photo helpers ──
_old = """        var c = window.PentaClients.getClient(clientId);
        if (c && c.id) return _toUuidOrNull(c.id);"""
_new = """        var c = window.PentaClients.getClient(clientId);
        // pp01: the cache id is the legacy external id; the uuid is c.uuid.
        if (c) return _toUuidOrNull(c.uuid) || _toUuidOrNull(c.id);"""
if s.count(_old) != 2:
    sys.exit('FAIL [client uuid fix]: expected 2 copies, found %d' % s.count(_old))
s = s.replace(_old, _new)

s = replace_once(s, """  return {
    record: record,
    listForClient: listForClient,""", """  // pp01: photos go up as a JPEG no bigger than 1600px (also turns iPhone
  // HEIC into something Claire can read).
  function toJpeg(file) {
    return new Promise(function(resolve) {
      var url = null;
      function done(f) { try { if (url) URL.revokeObjectURL(url); } catch (e) {} resolve(f); }
      try {
        url = URL.createObjectURL(file);
        var img = new Image();
        img.onload = function() {
          try {
            var w = img.naturalWidth, h = img.naturalHeight, k = Math.min(1, 1600 / Math.max(w, h, 1));
            var c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k));
            c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
            c.toBlob(function(b) { done(b ? new File([b], 'photo.jpg', { type: 'image/jpeg' }) : file); }, 'image/jpeg', 0.85);
          } catch (e) { done(file); }
        };
        img.onerror = function() { done(file); };
        img.src = url;
      } catch (e) { done(file); }
    });
  }
  async function readPhoto(body) {
    var sb = _sb(); if (!sb) throw new Error('No connection');
    var r = await sb.functions.invoke('read-payment-photo', { body: body });
    if (r.error) {
      var msg = r.error.message || 'Claire could not read it';
      try { var ctx = r.error.context; if (ctx && ctx.json) { var j = await ctx.json(); if (j && j.error) msg = j.error; } } catch (e) {}
      throw new Error(msg);
    }
    return r.data || {};
  }
  async function scanUpload(file) {
    var sb = _sb(); var bid = _bid(); if (!sb || !bid) throw new Error('No connection');
    var path = bid + '/scan/' + crypto.randomUUID() + '.jpg';
    var up = await sb.storage.from(BUCKET).upload(path, file, { contentType: 'image/jpeg', upsert: false });
    if (up.error) throw up.error;
    return path;
  }
  async function listToCheck() {
    var sb = _sb(); var bid = _bid(); if (!sb || !bid) return [];
    var res = await sb.from('payments').select('*').eq('business_id', bid).eq('voided', false)
      .in('review_status', ['reading', 'needs_review']).order('created_at', { ascending: true }).limit(100);
    if (res.error) { console.warn('[PentaPayments] listToCheck error', res.error); return []; }
    return res.data || [];
  }
  async function approve(paymentId, amount) {
    var sb = _sb(); if (!sb) throw new Error('No connection');
    var patch = { review_status: 'approved' };
    if (amount != null) patch.amount = amount;
    var res = await sb.from('payments').update(patch).eq('id', paymentId).select().single();
    if (res.error) throw res.error;
    return res.data;
  }
  return {
    toJpeg: toJpeg,
    readPhoto: readPhoto,
    scanUpload: scanUpload,
    listToCheck: listToCheck,
    approve: approve,
    record: record,
    listForClient: listForClient,""", 'PentaPayments helpers')

# ── crew: camera straight away ──
i = s.index("function openJobPayment(jobId, clientName) {")
j = s.index("async function submitJobPayment() {")
s = s[:i] + r"""// pp01: "Receive Payment" = take one photo of the check or cash. Claire
// reads it and compares it with the clean (read-payment-photo).
var _PP_TEXT = {
  en: { reading:'Claire is reading the photo…', matched:'Recorded: ', check:'check', cash:'cash', review:'Saved. Your manager will check it.', dup:'Already logged. This photo was not saved again.', fail:'Saved. Claire will read it later.', ok:'OK', retake:'Take another photo', noJob:'Could not find this clean. Try again.' },
  es: { reading:'Claire está leyendo la foto…', matched:'Registrado: ', check:'cheque', cash:'efectivo', review:'Guardado. Tu gerente lo revisará.', dup:'Ya estaba registrado. No se guardó esta foto otra vez.', fail:'Guardado. Claire lo leerá más tarde.', ok:'OK', retake:'Tomar otra foto', noJob:'No se encontró esta limpieza. Intenta de nuevo.' },
  pt: { reading:'Claire está lendo a foto…', matched:'Registrado: ', check:'cheque', cash:'dinheiro', review:'Salvo. Seu gerente vai conferir.', dup:'Já estava registrado. Esta foto não foi salva de novo.', fail:'Salvo. Claire vai ler depois.', ok:'OK', retake:'Tirar outra foto', noJob:'Não foi possível achar esta limpeza. Tente de novo.' },
  cv: { reading:'Claire sta ta lê foto…', matched:'Registradu: ', check:'txeki', cash:'dinheru', review:'Guardadu. Bu jefe ta odja.', dup:'Dja staba registradu. Foto ka guardadu otu bês.', fail:'Guardadu. Claire ta lê más tardi.', ok:'OK', retake:'Tira otu foto', noJob:'Ka atxa es limpeza. Tenta otu bês.' }
};
function _ppT() { return _PP_TEXT[(typeof currentLang !== 'undefined' && currentLang) || 'en'] || _PP_TEXT.en; }
function _ppEsc(v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function(c){ return ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]; }); }
function _ppMoney(n) { var x = Number(n); return isFinite(x) ? '$' + x.toFixed(2) : ''; }
// One hidden camera input, reused.
function _ppCamera(onFile) {
  var inp = document.getElementById('pp-camera');
  if (!inp) {
    inp = document.createElement('input');
    inp.type = 'file'; inp.accept = 'image/*'; inp.id = 'pp-camera';
    inp.setAttribute('capture', 'environment');
    inp.style.display = 'none';
    document.body.appendChild(inp);
  }
  inp.value = '';
  inp.onchange = function() { var f = inp.files && inp.files[0]; inp.value = ''; if (f) onFile(f); };
  inp.click();
}
function _ppSheet(html) {
  var el = document.getElementById('pp-sheet');
  if (!el) {
    el = document.createElement('div');
    el.id = 'pp-sheet';
    el.style.cssText = 'position:fixed;inset:0;z-index:1200;background:rgba(0,0,0,0.45);display:flex;align-items:flex-end;justify-content:center';
    document.body.appendChild(el);
  }
  el.innerHTML = '<div style="background:#fff;color:#1A1A1A;width:100%;max-width:520px;border-radius:18px 18px 0 0;padding:22px 20px calc(22px + env(safe-area-inset-bottom));font-family:DM Sans,sans-serif">' + html + '</div>';
  el.style.display = 'flex';
  return el;
}
function _ppCloseSheet() { var el = document.getElementById('pp-sheet'); if (el) el.style.display = 'none'; }
function openJobPayment(jobId, clientName) {
  _jpJobId = jobId;
  _ppCamera(function(file) { _ppCrewSubmit(jobId, clientName, file); });
}
async function _ppCrewSubmit(jobId, clientName, file) {
  var T = _ppT();
  _ppSheet('<div style="font-size:15px;color:#555;margin-bottom:6px">' + _ppEsc(clientName) + '</div>'
    + '<div id="pp-status" style="font-size:17px;font-weight:700">⏳ ' + _ppEsc(T.reading) + '</div>');
  var job = null;
  try { if (typeof jobs !== 'undefined') job = jobs.find(function(x){ return x.id === jobId; }); } catch (e) {}
  var clientId = job && (job.clientId || job.client_id);
  var row = null;
  try {
    if (!clientId) throw new Error(T.noJob);
    var jpg = await window.PentaPayments.toJpeg(file);
    row = await window.PentaPayments.record({
      jobId: jobId, clientId: clientId, paymentMethod: 'check',
      amount: (job && Number(job.price) > 0) ? Number(job.price) : 1,
      photoFile: jpg
    });
  } catch (e) {
    _ppSheet('<div style="font-size:16px;font-weight:700;color:#b91c1c;margin-bottom:14px">' + _ppEsc((e && e.message) || e) + '</div>'
      + '<button onclick="_ppCloseSheet()" style="width:100%;padding:14px;border-radius:12px;border:none;background:#2A2840;color:#fff;font:700 15px DM Sans,sans-serif">' + _ppEsc(T.ok) + '</button>');
    return;
  }
  var res = null;
  try { res = await window.PentaPayments.readPhoto({ payment_id: row.id }); } catch (e) { res = { status: 'later' }; }
  var line, color = '#1A1A1A';
  if (res.status === 'matched') { line = '✓ ' + T.matched + _ppMoney(res.amount) + ' ' + (res.method === 'cash' ? T.cash : T.check); color = '#15803d'; }
  else if (res.status === 'duplicate') { line = T.dup; }
  else if (res.status === 'needs_review') { line = T.review; color = '#b45309'; }
  else { line = T.fail; }
  _ppSheet('<div style="font-size:15px;color:#555;margin-bottom:6px">' + _ppEsc(clientName) + '</div>'
    + '<div id="pp-status" data-status="' + _ppEsc(res.status || 'later') + '" style="font-size:18px;font-weight:700;color:' + color + ';margin-bottom:16px">' + _ppEsc(line) + '</div>'
    + '<button onclick="_ppCloseSheet()" style="width:100%;padding:14px;border-radius:12px;border:none;background:#2A2840;color:#fff;font:700 15px DM Sans,sans-serif">' + _ppEsc(T.ok) + '</button>');
  try { if (typeof _refreshAllAuditSurfaces === 'function') _refreshAllAuditSurfaces(jobId, row.client_id); } catch (e) {}
}
window.openJobPayment = openJobPayment;
window._ppCloseSheet = _ppCloseSheet;

// pp01: manager "$ Payments" -> Scan checks. One photo per check; Claire
// finds the client and clean. Results stack up, newest on top.
var _ppScans = [];
function openPayScanView() {
  var v = document.getElementById('pay-scan-view'); if (!v) return;
  v.classList.add('active'); v.setAttribute('aria-hidden', 'false');
  document.body.classList.add('overlay-open');
  _ppRenderScans();
  _ppRefreshToCheckCount();
}
function closePayScanView() {
  var v = document.getElementById('pay-scan-view'); if (!v) return;
  v.classList.remove('active'); v.setAttribute('aria-hidden', 'true');
  document.body.classList.remove('overlay-open');
}
async function _ppRefreshToCheckCount() {
  var el = document.getElementById('ps-tocheck'); if (!el) return;
  var rows = [];
  try { rows = await window.PentaPayments.listToCheck(); } catch (e) {}
  el.textContent = rows.length ? (rows.length + ' to check ›') : 'Nothing to check';
  el.dataset.count = String(rows.length);
}
function scanNextCheck() {
  _ppCamera(function(file) {
    var item = { id: 's' + Date.now() + Math.random().toString(36).slice(2, 6), state: 'reading', thumb: null, res: null, path: null };
    try { item.thumb = URL.createObjectURL(file); } catch (e) {}
    _ppScans.unshift(item);
    _ppRenderScans();
    _ppRunScan(item, file);
  });
}
async function _ppRunScan(item, file, jobId) {
  try {
    if (!item.path) item.path = await window.PentaPayments.scanUpload(await window.PentaPayments.toJpeg(file));
    var body = { photo_path: item.path };
    if (jobId) body.job_id = jobId;
    item.state = 'reading'; _ppRenderScans();
    item.res = await window.PentaPayments.readPhoto(body);
    item.state = item.res.status || 'error';
  } catch (e) {
    item.state = 'error'; item.res = { error: (e && e.message) || String(e) };
  }
  _ppRenderScans();
  _ppRefreshToCheckCount();
}
function _ppPickClean(itemId, jobId) {
  var item = _ppScans.find(function(x){ return x.id === itemId; }); if (!item) return;
  _ppRunScan(item, null, jobId);
}
function _ppSkipScan(itemId) {
  _ppScans = _ppScans.filter(function(x){ return x.id !== itemId; });
  _ppRenderScans();
}
function _ppScanCardHtml(it) {
  var r = it.res || {}, seen = r.seen || {};
  var head, color = 'var(--text)', extra = '';
  var what = (seen.amount != null ? _ppMoney(seen.amount) + ' ' : '') + (seen.kind === 'cash' ? 'cash' : 'check')
    + (seen.check_number ? ' #' + seen.check_number : '') + (seen.payer_name ? ' from ' + seen.payer_name : '');
  if (it.state === 'reading') head = '⏳ Claire is reading…';
  else if (it.state === 'matched') { head = '✓ Recorded ' + _ppMoney(r.amount) + ' · ' + (r.client_name || '') + ' · ' + (r.date_label || ''); color = '#15803d'; }
  else if (it.state === 'needs_review') {
    head = '⚠ Saved for checking · ' + (r.client_name || '') + ' · ' + (r.date_label || ''); color = '#b45309';
    extra = (r.reasons || []).map(function(x){ return '<div style="font-size:12px;color:var(--muted);margin-top:3px">• ' + _ppEsc(x) + '</div>'; }).join('');
  }
  else if (it.state === 'duplicate') { head = 'Already logged' + (r.client_name ? ' for ' + r.client_name : '') + '. Photo not saved.'; color = 'var(--muted)'; }
  else if (it.state === 'pick') {
    head = 'Which clean is this for?'; color = '#2A2840';
    var c = r.candidates || [];
    extra = (c.length ? c.map(function(k){
      return '<button class="ps-pick" onclick="_ppPickClean(\'' + _ppEsc(it.id) + '\',\'' + _ppEsc(k.job_id) + '\')" style="display:block;width:100%;text-align:left;margin-top:6px;padding:10px 12px;border-radius:10px;border:1px solid var(--border);background:var(--surface2);color:var(--text);font:600 13px DM Sans,sans-serif;cursor:pointer">'
        + _ppEsc(k.client_name) + ' · ' + _ppEsc(k.date_label) + (k.price != null ? ' · ' + _ppMoney(k.price) : '') + '</button>';
    }).join('') : '<div style="font-size:12px;color:var(--muted);margin-top:4px">Claire found no clean that fits. Record it from the client\'s clean instead.</div>')
      + '<button onclick="_ppSkipScan(\'' + _ppEsc(it.id) + '\')" style="margin-top:8px;background:none;border:none;color:var(--muted);font:600 12px DM Sans,sans-serif;cursor:pointer;padding:4px 0">Skip this photo</button>';
  }
  else if (it.state === 'unreadable') { head = 'Claire couldn\'t read this photo. Try again with more light.'; color = '#b91c1c'; }
  else { head = 'Didn\'t work: ' + (r.error || 'try again'); color = '#b91c1c'; }
  return '<div class="ps-card" data-state="' + _ppEsc(it.state) + '" style="display:flex;gap:12px;background:var(--surface);border:1px solid var(--border);border-radius:14px;padding:12px;margin-bottom:10px">'
    + (it.thumb ? '<img src="' + _ppEsc(it.thumb) + '" alt="" style="width:64px;height:64px;object-fit:cover;border-radius:8px;flex:0 0 auto">' : '')
    + '<div style="flex:1;min-width:0"><div style="font-size:14px;font-weight:700;color:' + color + '">' + _ppEsc(head) + '</div>'
    + (it.state !== 'reading' && what.trim() && it.state !== 'error' ? '<div style="font-size:12px;color:var(--muted);margin-top:2px">Claire read: ' + _ppEsc(what) + '</div>' : '')
    + extra + '</div></div>';
}
function _ppRenderScans() {
  var list = document.getElementById('ps-list'); if (!list) return;
  list.innerHTML = _ppScans.length ? _ppScans.map(_ppScanCardHtml).join('')
    : '<div style="padding:24px 8px;text-align:center;color:var(--muted);font-size:13px">Take a photo of each check, one at a time. Claire finds the client and the clean, and records it the same way as when a crew takes it.</div>';
}
window.openPayScanView = openPayScanView;
window.closePayScanView = closePayScanView;
window.scanNextCheck = scanNextCheck;
window._ppPickClean = _ppPickClean;
window._ppSkipScan = _ppSkipScan;

// pp01: Open Items > Payments: what Claire flagged or hasn't read.
function _ppClientName(uuid) {
  try {
    var c = window.PentaClients && PentaClients.findClient && PentaClients.findClient(function(x){ return x.uuid === uuid; });
    if (c) return [c.fn, c.ln].filter(Boolean).join(' ');
  } catch (e) {}
  return 'Client';
}
function _ppToCheckHtml(rows) {
  if (!rows.length) return '';
  var methodLabels = { cash:'cash', check:'check', venmo:'Venmo', zelle:'Zelle', credit_card:'card', other:'other' };
  return '<div style="font-size:11px;font-weight:700;color:#b45309;text-transform:uppercase;letter-spacing:.05em;margin:4px 0 8px">💵 Payments to check</div>'
    + rows.map(function(p) {
      var reading = p.review_status === 'reading';
      var label = methodLabels[p.method] || p.method || '';
      if (p.method === 'check' && p.check_number) label += ' #' + p.check_number;
      var reasons = (p.review_reasons || []).map(function(x){ return '<div style="font-size:12px;color:var(--text);margin-top:3px">• ' + _ppEsc(x) + '</div>'; }).join('');
      var btn = 'border-radius:8px;padding:7px 10px;font:700 12px DM Sans,sans-serif;cursor:pointer;margin:6px 6px 0 0;';
      var id = _ppEsc(p.id);
      return '<div class="pp-check-card" data-pid="' + id + '" style="background:var(--surface);border:1px solid rgba(245,158,11,0.45);border-radius:14px;padding:12px;margin-bottom:10px">'
        + '<div style="display:flex;justify-content:space-between;gap:8px;align-items:baseline">'
        +   '<div style="font-size:15px;font-weight:700">' + _ppEsc(_ppClientName(p.client_id)) + '</div>'
        +   '<div style="font-size:12px;color:var(--muted)">' + _ppEsc(new Date(p.created_at || p.received_at).toLocaleDateString([], { month:'short', day:'numeric' })) + '</div>'
        + '</div>'
        + '<div style="font-size:13px;margin-top:3px">' + (reading ? 'Not read yet' : (_ppMoney(p.amount) + ' ' + _ppEsc(label)))
        +   (p.expected_amount != null ? ' <span style="color:var(--muted)">· clean ' + _ppMoney(p.expected_amount) + '</span>' : '') + '</div>'
        + reasons
        + '<div>'
        +   (p.photo_path ? '<button onclick="_mgrOpenPaymentPhoto(\'' + _ppEsc(p.photo_path) + '\')" style="' + btn + 'background:var(--surface2);border:1px solid var(--border);color:var(--accent)">📷 Photo</button>' : '')
        +   (reading ? '' : '<button class="pp-approve" onclick="_ppApprove(\'' + id + '\')" style="' + btn + 'background:#15803d;border:1px solid #15803d;color:#fff">Approve ' + _ppMoney(p.amount) + '</button>')
        +   '<button onclick="_ppFixAmount(\'' + id + '\',' + (Number(p.expected_amount || p.amount) || 0) + ')" style="' + btn + 'background:var(--surface2);border:1px solid var(--border);color:var(--text)">Change amount</button>'
        +   (p.photo_path ? '<button onclick="_ppReread(\'' + id + '\')" style="' + btn + 'background:var(--surface2);border:1px solid var(--border);color:var(--text)">Read again</button>' : '')
        +   '<button onclick="_ppVoid(\'' + id + '\',\'' + _ppEsc(p.job_id || '') + '\')" style="' + btn + 'background:rgba(220,38,38,0.12);border:1px solid rgba(220,38,38,0.35);color:#dc2626">Void</button>'
        + '</div></div>';
    }).join('');
}
async function _ppAfterChange() {
  try { if (typeof _refreshOpenItems === 'function') await _refreshOpenItems(); } catch (e) {}
  try { _ppRefreshToCheckCount(); } catch (e) {}
}
async function _ppApprove(id, amount) {
  try { await window.PentaPayments.approve(id, amount); _toastSimple('Approved. It goes to MaidsCore through Grokbot.', 'success'); }
  catch (e) { alert('Could not approve: ' + ((e && e.message) || e)); }
  _ppAfterChange();
}
async function _ppFixAmount(id, suggested) {
  var v = prompt('Amount received:', suggested ? Number(suggested).toFixed(2) : '');
  if (v === null) return;
  var n = parseFloat(String(v).replace(/[$,\s]/g, ''));
  if (!(n > 0)) { alert('Enter an amount greater than 0.'); return; }
  _ppApprove(id, Math.round(n * 100) / 100);
}
async function _ppReread(id) {
  try { var r = await window.PentaPayments.readPhoto({ payment_id: id }); _toastSimple(r.status === 'matched' ? 'Claire read it again: it matches.' : r.status === 'duplicate' ? 'Already logged. The copy was removed.' : 'Claire read it again: still needs checking.', 'info'); }
  catch (e) { alert('Could not read it: ' + ((e && e.message) || e)); }
  _ppAfterChange();
}
async function _ppVoid(id, jobId) {
  await _mgrVoidPayment(id, jobId);
  _ppAfterChange();
}
window._ppApprove = _ppApprove;
window._ppFixAmount = _ppFixAmount;
window._ppReread = _ppReread;
window._ppVoid = _ppVoid;

""" + s[j:]

# ── Open Items: Payments tab ──
s = replace_once(s, """var _openItemsTab = 'all'; // 'all' | 'issues' | 'incidents' | 'requests'""",
                 """var _openItemsTab = 'all'; // 'all' | 'issues' | 'incidents' | 'requests' | 'payments'""", 'oi tab comment')
s = replace_once(s, """  ['all','issues','incidents','requests'].forEach(function(t){
    var btn = document.getElementById('oi-tab-' + t);""", """  ['all','issues','incidents','requests','payments'].forEach(function(t){
    var btn = document.getElementById('oi-tab-' + t);""", 'oi tabs loop')
s = replace_once(s, """  try {
    if (window.PentaClientRequests && window.PentaClientRequests.listUnacknowledged) requests = await window.PentaClientRequests.listUnacknowledged();
  } catch (e) {}
  var items = [];""", """  try {
    if (window.PentaClientRequests && window.PentaClientRequests.listUnacknowledged) requests = await window.PentaClientRequests.listUnacknowledged();
  } catch (e) {}
  // pp01: payments Claire flagged or hasn't read.
  var pays = [];
  if (_openItemsTab === 'all' || _openItemsTab === 'payments') {
    try { if (window.PentaPayments && window.PentaPayments.listToCheck) pays = await window.PentaPayments.listToCheck(); } catch (e) {}
  }
  var payHtml = _ppToCheckHtml(pays);
  var items = [];""", 'oi fetch payments')
s = replace_once(s, """  if (items.length === 0) {
    body.innerHTML = '<div style="padding:40px 16px;text-align:center;color:var(--muted);font-size:14px">🎉 No open items — everything&rsquo;s handled.</div>';
    return;
  }
  body.innerHTML = await _renderSyntheticAuditList(items, sb, {});
  _wireAuditDrill(body);
  // Update the count chip in the topbar.
  var countEl = document.getElementById('oi-count');
  if (countEl) countEl.textContent = items.length + ' ' + (items.length === 1 ? 'item' : 'items');""", """  var countEl = document.getElementById('oi-count');
  var total = items.length + pays.length;
  if (countEl) countEl.textContent = total + ' ' + (total === 1 ? 'item' : 'items');
  if (total === 0) {
    body.innerHTML = '<div style="padding:40px 16px;text-align:center;color:var(--muted);font-size:14px">🎉 No open items — everything&rsquo;s handled.</div>';
    return;
  }
  body.innerHTML = payHtml + (items.length ? await _renderSyntheticAuditList(items, sb, {}) : '');
  _wireAuditDrill(body);""", 'oi render payments')
s = replace_once(s, """    <button id="oi-tab-requests" onclick="_setOpenItemsTab('requests')" type="button" style="flex:1;background:none;border:none;color:var(--muted);font-family:'DM Sans',sans-serif;font-size:13px;font-weight:600;padding:12px 0;cursor:pointer;border-bottom:2px solid transparent">Requests</button>
""", """    <button id="oi-tab-requests" onclick="_setOpenItemsTab('requests')" type="button" style="flex:1;background:none;border:none;color:var(--muted);font-family:'DM Sans',sans-serif;font-size:13px;font-weight:600;padding:12px 0;cursor:pointer;border-bottom:2px solid transparent">Requests</button>
    <button id="oi-tab-payments" onclick="_setOpenItemsTab('payments')" type="button" style="flex:1;background:none;border:none;color:var(--muted);font-family:'DM Sans',sans-serif;font-size:13px;font-weight:600;padding:12px 0;cursor:pointer;border-bottom:2px solid transparent">Payments</button>
""", 'oi payments tab button')

# ── scan screen ──
s = replace_once(s, """#open-items-view.active { display: flex; }
""", """#open-items-view.active { display: flex; }
/* pp01: Scan checks */
#pay-scan-view {
  display: none;
  position: fixed; top: 0; left: 0; right: 0; bottom: 0;
  z-index: 260;
  background: var(--bg-gradient);
  flex-direction: column; overflow: hidden;
  color: var(--text); font-family: 'DM Sans', sans-serif;
}
#pay-scan-view.active { display: flex; }
#pay-scan-view .mr-title { font-size: 17px; font-weight: 700; }
#pay-scan-view .mr-subtitle { font-size: 12px; color: var(--muted); cursor: pointer; }
""", 'scan css')
s = replace_once(s, """<div id="open-items-view" data-permission-role="manager" aria-hidden="true">""", """<!-- pp01: manager "$ Payments" -> Scan checks -->
<div id="pay-scan-view" data-permission-role="manager" aria-hidden="true">
  <div class="mr-topbar">
    <button class="mr-back-btn" onclick="closePayScanView()" aria-label="Back">‹</button>
    <div class="mr-title-wrap">
      <div class="mr-title">Scan checks</div>
      <div class="mr-subtitle" id="ps-tocheck" onclick="closePayScanView(); openOpenItemsView(); _setOpenItemsTab('payments');">…</div>
    </div>
  </div>
  <div style="padding:14px 16px 6px;flex:0 0 auto">
    <button id="ps-scan-btn" onclick="scanNextCheck()" type="button" style="width:100%;padding:16px;border-radius:14px;border:none;background:#15803d;color:#fff;font:700 16px 'DM Sans',sans-serif;cursor:pointer">📷 Scan a check</button>
  </div>
  <div id="ps-list" style="flex:1;overflow-y:auto;padding:8px 16px 32px"></div>
</div>

<div id="open-items-view" data-permission-role="manager" aria-hidden="true">""", 'scan html')

# ── home tile ──
s = replace_once(s, """  'settings': '<svg""", """  'dollar-sign': '<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg" fill="none" stroke="white" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="12" x2="12" y1="2" y2="22"/><path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/></svg>',
  'settings': '<svg""", 'dollar icon')
s = replace_once(s, """  { id: 'approval',   permKey: 'approval_icon', label: 'Approval',""", """  // pp01: scan checks (Claire records them like a crew photo).
  { id: 'payscan',    permKey: 'payments_icon', label: 'Payments',   grad: 'linear-gradient(135deg,#34d399 0%,#15803d 100%)',
    iconHtml: LUCIDE['dollar-sign'],
    go: function(){ if (typeof openPayScanView === 'function') openPayScanView(); } },
  { id: 'approval',   permKey: 'approval_icon', label: 'Approval',""", 'home tile')

# ── manager job card: show the review state ──
s = replace_once(s, """    var label = (methodIcons[r.method] || '💲') + ' ' + (methodLabels[r.method] || r.method || 'payment');
    if (r.method === 'check' && r.check_number) label += ' #' + r.check_number;""", """    var label = (methodIcons[r.method] || '💲') + ' ' + (methodLabels[r.method] || r.method || 'payment');
    if (r.method === 'check' && r.check_number) label += ' #' + r.check_number;
    // pp01: what Claire made of the photo.
    var _ppState = { reading: 'not read yet', needs_review: '⚠ needs checking', matched: '✓ matched by Claire', approved: '✓ approved' }[r.review_status];
    if (_ppState && !dim) label += ' · ' + _ppState;""", 'job card state')

save(s)
print('pp01 applied')
