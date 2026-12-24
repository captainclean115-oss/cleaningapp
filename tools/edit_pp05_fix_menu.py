#!/usr/bin/env python3
"""pp05: a "More fixes" menu for a flagged payment (Tom 2026-12-24: "I need
options. Change job amount. Change date. Client.").
  - Approve as is / Change amount received (were there)
  - Change this clean's price (saves the clean, then checks again)
  - Different clean for the same client (pick the date)
  - Different client (search, then pick their clean)
  - Read the photo again, Void
Moving to another clean calls read-payment-photo { payment_id, job_id }:
the server checks it again against that clean from what Claire already
read; a match is recorded and goes to Grokbot like any other.
Run from anywhere: python3 tools/edit_pp05_fix_menu.py
"""
import os
import sys

os.chdir(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
sys.path.insert(0, 'tools')
from _apply_edits import load, save, replace_once  # noqa: E402

s = load()

# PentaPayments: cleans for a client, move a payment
s = replace_once(s, """  async function removeScan(path) {""", """  // pp05: a client's cleans from the last 45 days up to tomorrow, newest first.
  async function cleansFor(clientExtId) {
    var sb = _sb(); var bid = _bid(); if (!sb || !bid || !clientExtId) return [];
    var d = function(n){ return new Date(Date.now() + n * 86400000).toISOString().slice(0, 10); };
    var res = await sb.from('jobs').select('id, date, time, price, status').eq('business_id', bid).eq('client_id', clientExtId)
      .gte('date', d(-45)).lte('date', d(1)).order('date', { ascending: false }).limit(30);
    if (res.error) { console.warn('[PentaPayments] cleansFor error', res.error); return []; }
    return (res.data || []).filter(function(j){ return j.status !== 'cancelled'; });
  }
  async function moveTo(paymentId, jobId) { return readPhoto({ payment_id: paymentId, job_id: jobId }); }
  async function removeScan(path) {""", 'cleansFor + moveTo')
s = replace_once(s, """    removeScan: removeScan,
    photoUrls: photoUrls,""", """    removeScan: removeScan,
    photoUrls: photoUrls,
    cleansFor: cleansFor,
    moveTo: moveTo,""", 'exports')

# fix buttons: Approve, Change amount, More fixes
s = replace_once(s, """function _ppFixButtons(id, amount, suggested, jobId) {
  var btn = 'border-radius:8px;padding:7px 10px;font:700 12px DM Sans,sans-serif;cursor:pointer;margin:6px 6px 0 0;';
  var pid = _ppEsc(id);""", """var _ppPayMeta = {};
function _ppFixButtons(id, amount, suggested, jobId, more) {
  var btn = 'border-radius:8px;padding:7px 10px;font:700 12px DM Sans,sans-serif;cursor:pointer;margin:6px 6px 0 0;';
  var pid = _ppEsc(id);
  _ppPayMeta[id] = Object.assign(_ppPayMeta[id] || {}, { amount: amount, expected: suggested, jobId: jobId || null }, more || {});""", 'meta')
s = replace_once(s, """    + '<button class="pp-void" onclick="_ppVoid(\\'' + pid + '\\',\\'' + _ppEsc(jobId || '') + '\\')" style="' + btn + 'background:rgba(220,38,38,0.12);border:1px solid rgba(220,38,38,0.35);color:#dc2626">Void</button>'
    + '</div>';
}""", """    + '<button class="pp-fixmenu" onclick="_ppFixMenu(\\'' + pid + '\\')" style="' + btn + 'background:var(--surface2);border:1px solid var(--border);color:var(--accent)">More fixes…</button>'
    + '</div>';
}
function _ppSheetBtn(label, sub, onclick, tone) {
  var c = tone === 'red' ? '#dc2626' : tone === 'green' ? '#15803d' : '#1A1A1A';
  return '<button class="pp-opt" onclick="' + onclick + '" style="display:block;width:100%;text-align:left;padding:12px 14px;margin-bottom:8px;border-radius:12px;border:1px solid #e5e5ea;background:#f7f7fa;color:' + c + ';font:700 15px DM Sans,sans-serif;cursor:pointer">'
    + _ppEsc(label) + (sub ? '<div style="font-weight:500;font-size:12px;color:#6b6b76;margin-top:2px">' + _ppEsc(sub) + '</div>' : '') + '</button>';
}
var _ppCancelBtn = '<button onclick="_ppCloseSheet()" style="width:100%;padding:12px;border-radius:12px;border:none;background:none;color:#6b6b76;font:700 14px DM Sans,sans-serif;cursor:pointer">Cancel</button>';
function _ppFixMenu(id) {
  var m = _ppPayMeta[id] || {}, q = '\\'' + _ppEsc(id) + '\\'';
  var off = (m.expected != null && m.amount != null) ? (_ppMoney(m.amount) + ' received, clean is ' + _ppMoney(m.expected)) : '';
  _ppSheet('<div style="font-size:17px;font-weight:700;margin-bottom:2px">Fix this payment</div>'
    + '<div style="font-size:13px;color:#6b6b76;margin-bottom:14px">' + _ppEsc([m.clientName, m.dateLabel].filter(Boolean).join(' · ')) + (off ? '<br>' + _ppEsc(off) : '') + '</div>'
    + '<div id="pp-fix-menu">'
    + _ppSheetBtn('Approve as is', m.amount != null ? 'Record ' + _ppMoney(m.amount) + ' for this clean' : '', '_ppCloseSheet();_ppApprove(' + q + ')', 'green')
    + _ppSheetBtn('Change amount received', 'Then approve it', '_ppCloseSheet();_ppFixAmount(' + q + ',' + (Number(m.amount) || 0) + ')')
    + (m.jobId ? _ppSheetBtn('Change this clean\\'s price', m.expected != null ? 'It\\'s ' + _ppMoney(m.expected) + ' now' : '', '_ppChangePrice(' + q + ')') : '')
    + _ppSheetBtn('Different clean / date', 'Same client, another clean', '_ppPickOtherClean(' + q + ')')
    + _ppSheetBtn('Different client', 'Search for the client who paid', '_ppPickOtherClient(' + q + ')')
    + (m.photo ? _ppSheetBtn('Read the photo again', '', '_ppCloseSheet();_ppReread(' + q + ')') : '')
    + _ppSheetBtn('Void', 'Not a payment / entered by mistake', '_ppCloseSheet();_ppVoid(' + q + ',\\'' + _ppEsc(m.jobId || '') + '\\')', 'red')
    + '</div>' + _ppCancelBtn);
}
function _ppClientExt(uuid) {
  try { var c = PentaClients.findClient(function(x){ return x.uuid === uuid; }); return c ? c.id : null; } catch (e) { return null; }
}
async function _ppPickOtherClean(id, clientExt, clientName) {
  var m = _ppPayMeta[id] || {};
  var ext = clientExt || _ppClientExt(m.clientId);
  _ppSheet('<div style="font-size:17px;font-weight:700;margin-bottom:12px">Which clean?</div><div id="pp-clean-list" style="color:#6b6b76;font-size:13px">Loading…</div>' + _ppCancelBtn);
  var jobs = [];
  try { jobs = await window.PentaPayments.cleansFor(ext); } catch (e) {}
  var box = document.getElementById('pp-clean-list'); if (!box) return;
  var name = clientName || m.clientName || '';
  box.innerHTML = (name ? '<div style="margin-bottom:8px">' + _ppEsc(name) + '</div>' : '')
    + (jobs.length ? jobs.map(function(j){
      var d = new Date(j.date + 'T12:00:00').toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
      return _ppSheetBtn(d + (j.price != null ? ' · ' + _ppMoney(j.price) : ''), j.id === m.jobId ? 'The clean it\\'s on now' : '', '_ppMoveTo(\\'' + _ppEsc(id) + '\\',\\'' + _ppEsc(j.id) + '\\')');
    }).join('') : '<div style="padding:8px 0 12px">No cleans in the last 45 days.</div>');
}
function _ppPickOtherClient(id) {
  _ppSheet('<div style="font-size:17px;font-weight:700;margin-bottom:10px">Who paid?</div>'
    + '<input id="pp-client-search" type="search" placeholder="Client name" autocomplete="off" oninput="_ppClientSearch(\\'' + _ppEsc(id) + '\\')" style="width:100%;box-sizing:border-box;padding:12px;border-radius:12px;border:1px solid #d1d1d6;font:500 16px DM Sans,sans-serif;margin-bottom:10px">'
    + '<div id="pp-client-results" style="max-height:45vh;overflow-y:auto"></div>' + _ppCancelBtn);
  setTimeout(function(){ var i = document.getElementById('pp-client-search'); if (i) i.focus(); }, 50);
}
function _ppClientSearch(id) {
  var q = String((document.getElementById('pp-client-search') || {}).value || '').trim().toLowerCase();
  var box = document.getElementById('pp-client-results'); if (!box) return;
  if (q.length < 2) { box.innerHTML = ''; return; }
  var list = [];
  try { list = PentaClients.filterClients(function(c){ return ((c.fn || '') + ' ' + (c.ln || '')).toLowerCase().indexOf(q) >= 0; }).slice(0, 15); } catch (e) {}
  box.innerHTML = list.length ? list.map(function(c){
    var nm = [c.fn, c.ln].filter(Boolean).join(' ');
    return _ppSheetBtn(nm, '', '_ppPickOtherClean(\\'' + _ppEsc(id) + '\\',\\'' + _ppEsc(c.id) + '\\',\\'' + _ppEsc(nm).replace(/&#39;/g, '') + '\\')');
  }).join('') : '<div style="color:#6b6b76;font-size:13px;padding:6px 0">No client by that name.</div>';
}
async function _ppMoveTo(id, jobId) {
  _ppSheet('<div style="font-size:15px;font-weight:700">Checking it against that clean…</div>');
  var res;
  try { res = await window.PentaPayments.moveTo(id, jobId); }
  catch (e) { _ppCloseSheet(); alert('Could not move it: ' + ((e && e.message) || e)); return; }
  _ppCloseSheet();
  _ppPayMeta[id] = Object.assign(_ppPayMeta[id] || {}, { jobId: res.job_id, clientId: res.client_id, clientName: res.client_name, dateLabel: res.date_label, expected: res.price });
  _ppScans.forEach(function(x){ if (x.res && x.res.payment_id === id) Object.assign(x.res, res); });
  _toastSimple(res.status === 'matched' ? 'It matches now. Recorded, and it goes to MaidsCore through Grokbot.' : 'Moved. It still needs checking: ' + ((res.reasons || [])[0] || ''), res.status === 'matched' ? 'success' : 'info');
  _ppAfterChange(id, res.status);
}
async function _ppChangePrice(id) {
  var m = _ppPayMeta[id] || {};
  var v = prompt('New price for this clean:', m.amount != null ? Number(m.amount).toFixed(2) : '');
  if (v === null) return;
  var n = parseFloat(String(v).replace(/[$,\\s]/g, ''));
  if (!(n > 0)) { alert('Enter a price greater than 0.'); return; }
  n = Math.round(n * 100) / 100;
  var w = await _pentaJobWrite('update', { id: m.jobId, patch: { price: n } });
  if (!w || !w.ok) { alert(w && w.queued ? 'No connection. The new price will save when you\\'re back online; check the payment again then.' : 'Could not change the price.'); return; }
  await _ppMoveTo(id, m.jobId);
}
window._ppFixMenu = _ppFixMenu;
window._ppPickOtherClean = _ppPickOtherClean;
window._ppPickOtherClient = _ppPickOtherClient;
window._ppClientSearch = _ppClientSearch;
window._ppMoveTo = _ppMoveTo;
window._ppChangePrice = _ppChangePrice;""", 'menu')

# callers pass context
s = replace_once(s, """      + (r.payment_id ? _ppFixButtons(r.payment_id, r.amount, r.price, r.job_id) : '');""",
"""      + (r.payment_id ? _ppFixButtons(r.payment_id, r.amount, r.price, r.job_id, { clientId: r.client_id, clientName: r.client_name, dateLabel: r.date_label, photo: it.path }) : '');""", 'scan caller')
s = replace_once(s, """               + (p.review_status === 'needs_review' ? _ppFixButtons(p.id, p.amount, p.expected_amount, p.job_id) : '') : '')""",
"""               + (p.review_status === 'needs_review' ? _ppFixButtons(p.id, p.amount, p.expected_amount, p.job_id, { clientId: p.client_id, clientName: _ppClientName(p.client_id), dateLabel: p.job_date ? day(p.job_date) : '', photo: p.photo_path }) : '') : '')""", 'recorded caller')
# Open Items cards get the menu too
s = replace_once(s, """        +   '<button onclick="_ppVoid(\\'' + id + '\\',\\'' + _ppEsc(p.job_id || '') + '\\')" style="' + btn + 'background:rgba(220,38,38,0.12);border:1px solid rgba(220,38,38,0.35);color:#dc2626">Void</button>'
        + '</div></div>';""", """        +   '<button onclick="_ppVoid(\\'' + id + '\\',\\'' + _ppEsc(p.job_id || '') + '\\')" style="' + btn + 'background:rgba(220,38,38,0.12);border:1px solid rgba(220,38,38,0.35);color:#dc2626">Void</button>'
        +   (reading ? '' : (function(){ _ppPayMeta[p.id] = { amount: p.amount, expected: p.expected_amount, jobId: p.job_id || null, clientId: p.client_id, clientName: _ppClientName(p.client_id), photo: p.photo_path }; return '<button class="pp-fixmenu" onclick="_ppFixMenu(\\'' + id + '\\')" style="' + btn + 'background:var(--surface2);border:1px solid var(--border);color:var(--accent)">More fixes…</button>'; })())
        + '</div></div>';""", 'open items menu')
save(s)
print('pp05 applied')
