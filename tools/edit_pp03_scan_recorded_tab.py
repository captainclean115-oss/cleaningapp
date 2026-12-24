#!/usr/bin/env python3
"""pp03: Scan checks keeps its photos (Tom 2026-12-24: "those 2 images are
not there anymore ... there should be a tab for already recorded checks").

- Scans tab: scan photos not yet recorded as a payment come back from
  storage every time the screen opens, on any phone, with "Read again" and
  "Skip" (Skip deletes the photo). Before, the list lived only in memory.
- Recorded tab: payments from the last 90 days, newest first, with the
  photo (tap to open), client, amount, check #, clean date and state
  (Recorded / To check / Voided).
Run from anywhere: python3 tools/edit_pp03_scan_recorded_tab.py
"""
import os
import sys

os.chdir(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
sys.path.insert(0, 'tools')
from _apply_edits import load, save, replace_once  # noqa: E402

s = load()

# ── PentaPayments: recorded list, waiting scans, remove scan, thumbnails ──
s = replace_once(s, """  async function approve(paymentId, amount) {
    var sb = _sb(); if (!sb) throw new Error('No connection');
    var patch = { review_status: 'approved' };""", """  // pp03: payments from the last `days` days, newest first, with clean dates.
  async function listRecorded(days) {
    var sb = _sb(); var bid = _bid(); if (!sb || !bid) return [];
    var since = new Date(Date.now() - (days || 90) * 86400000).toISOString();
    var res = await sb.from('payments').select('id, client_id, job_id, amount, method, check_number, photo_path, review_status, voided, created_at, received_at, memo')
      .eq('business_id', bid).gte('created_at', since).order('created_at', { ascending: false }).limit(300);
    if (res.error) { console.warn('[PentaPayments] listRecorded error', res.error); return []; }
    var rows = res.data || [];
    var jobIds = rows.map(function(r){ return r.job_id; }).filter(Boolean);
    if (jobIds.length) {
      var jr = await sb.from('jobs').select('id, date').in('id', jobIds);
      var dates = {};
      (jr.data || []).forEach(function(j){ dates[j.id] = j.date; });
      rows.forEach(function(r){ r.job_date = dates[r.job_id] || null; });
    }
    return rows;
  }
  // pp03: scan photos that aren't a payment yet (the server deletes them after 2 days).
  async function listWaitingScans() {
    var sb = _sb(); var bid = _bid(); if (!sb || !bid) return [];
    var ls = await sb.storage.from(BUCKET).list(bid + '/scan', { limit: 100, sortBy: { column: 'created_at', order: 'desc' } });
    if (ls.error) { console.warn('[PentaPayments] listWaitingScans error', ls.error); return []; }
    var files = (ls.data || []).filter(function(f){ return f && f.name && /\\.(jpe?g|png|webp)$/i.test(f.name); })
      .map(function(f){ return { path: bid + '/scan/' + f.name, created_at: f.created_at || null }; });
    if (!files.length) return [];
    var used = await sb.from('payments').select('photo_path').eq('business_id', bid).in('photo_path', files.map(function(f){ return f.path; }));
    var taken = {};
    (used.data || []).forEach(function(p){ taken[p.photo_path] = 1; });
    return files.filter(function(f){ return !taken[f.path]; });
  }
  async function removeScan(path) {
    var sb = _sb(); var bid = _bid(); if (!sb || !bid) throw new Error('No connection');
    if (String(path).indexOf(bid + '/scan/') !== 0) throw new Error('Not a scan photo');
    var r = await sb.storage.from(BUCKET).remove([path]);
    if (r.error) throw r.error;
  }
  async function photoUrls(paths) {
    var sb = _sb(); var out = {};
    var list = (paths || []).filter(Boolean);
    if (!sb || !list.length) return out;
    var r = await sb.storage.from(BUCKET).createSignedUrls(list, 3600);
    (r.data || []).forEach(function(x){ if (x && x.path && x.signedUrl) out[x.path] = x.signedUrl; });
    return out;
  }
  async function approve(paymentId, amount) {
    var sb = _sb(); if (!sb) throw new Error('No connection');
    var patch = { review_status: 'approved' };""", 'PentaPayments new fns')
s = replace_once(s, """    listToCheck: listToCheck,
    approve: approve,""", """    listToCheck: listToCheck,
    listRecorded: listRecorded,
    listWaitingScans: listWaitingScans,
    removeScan: removeScan,
    photoUrls: photoUrls,
    approve: approve,""", 'PentaPayments exports')

# ── Scan view markup: two tabs ──
s = replace_once(s, """  <div id="ps-list" style="flex:1;overflow-y:auto;padding:8px 16px 32px"></div>
</div>""", """  <div class="oi-tabs" id="ps-tabs" style="background:none;border-bottom:1px solid var(--border)">
    <button id="ps-tab-scans" onclick="_ppSetScanTab('scans')" type="button" class="ps-tab">Scans</button>
    <button id="ps-tab-recorded" onclick="_ppSetScanTab('recorded')" type="button" class="ps-tab">Recorded</button>
  </div>
  <div id="ps-list" style="flex:1;overflow-y:auto;padding:8px 16px 32px"></div>
  <div id="ps-recorded" style="flex:1;overflow-y:auto;padding:8px 16px 32px;display:none"></div>
</div>""", 'scan view tabs')
s = replace_once(s, """#pay-scan-view .mr-subtitle { font-size: 12px; color: var(--muted); cursor: pointer; }""",
"""#pay-scan-view .mr-subtitle { font-size: 12px; color: var(--muted); cursor: pointer; }
#pay-scan-view .ps-tab { flex:1; background:none; border:none; color:var(--muted); font:600 13px 'DM Sans',sans-serif; padding:12px 0; cursor:pointer; border-bottom:2px solid transparent; }
#pay-scan-view .ps-tab.active { color:var(--text); border-bottom-color:#15803d; }""", 'tab css')

# ── open: load waiting scans from storage ──
s = replace_once(s, """  document.body.classList.add('overlay-open');
  _ppRenderScans();
  _ppRefreshToCheckCount();
}""", """  document.body.classList.add('overlay-open');
  _ppSetScanTab(_ppScanTab);
  _ppRenderScans();
  _ppRefreshToCheckCount();
  _ppLoadWaitingScans();
}
var _ppScanTab = 'scans';
function _ppSetScanTab(t) {
  _ppScanTab = t === 'recorded' ? 'recorded' : 'scans';
  ['scans', 'recorded'].forEach(function(x){
    var b = document.getElementById('ps-tab-' + x); if (b) b.classList.toggle('active', x === _ppScanTab);
  });
  var a = document.getElementById('ps-list'), r = document.getElementById('ps-recorded');
  if (a) a.style.display = _ppScanTab === 'scans' ? '' : 'none';
  if (r) r.style.display = _ppScanTab === 'recorded' ? '' : 'none';
  if (_ppScanTab === 'recorded') _ppRenderRecorded();
}
// Scan photos that never became a payment (closed the screen, another
// phone, or "no clean fits"): bring them back so nothing is lost.
async function _ppLoadWaitingScans() {
  var files = [];
  try { files = await window.PentaPayments.listWaitingScans(); } catch (e) { return; }
  var have = {};
  _ppScans.forEach(function(x){ if (x.path) have[x.path] = 1; });
  var add = files.filter(function(f){ return !have[f.path]; });
  if (!add.length) return;
  var urls = {};
  try { urls = await window.PentaPayments.photoUrls(add.map(function(f){ return f.path; })); } catch (e) {}
  add.forEach(function(f){
    _ppScans.push({ id: 'w' + f.path.split('/').pop().replace(/\\W/g, ''), state: 'waiting', thumb: urls[f.path] || null, res: null, path: f.path, at: f.created_at });
  });
  _ppRenderScans();
}
async function _ppRenderRecorded() {
  var box = document.getElementById('ps-recorded'); if (!box) return;
  box.innerHTML = '<div style="padding:24px 8px;text-align:center;color:var(--muted);font-size:13px">Loading…</div>';
  var rows = [];
  try { rows = await window.PentaPayments.listRecorded(90); } catch (e) {}
  if (!rows.length) { box.innerHTML = '<div style="padding:24px 8px;text-align:center;color:var(--muted);font-size:13px">No payments recorded in the last 90 days.</div>'; return; }
  var urls = {};
  try { urls = await window.PentaPayments.photoUrls(rows.map(function(r){ return r.photo_path; })); } catch (e) {}
  var methodLabels = { cash:'cash', check:'check', venmo:'Venmo', zelle:'Zelle', credit_card:'card', other:'other' };
  var day = function(d){ try { return new Date(String(d).length === 10 ? d + 'T12:00:00' : d).toLocaleDateString([], { month:'short', day:'numeric' }); } catch (e) { return ''; } };
  box.innerHTML = '<div style="font-size:12px;color:var(--muted);margin:2px 0 10px">Last 90 days. Photos are deleted after 90 days; the record stays.</div>'
    + rows.map(function(p){
      var label = methodLabels[p.method] || p.method || '';
      if (p.method === 'check' && p.check_number) label += ' #' + p.check_number;
      var st = p.voided ? ['Voided', 'var(--muted)', 'voided']
        : (p.review_status === 'needs_review' || p.review_status === 'reading') ? ['To check', '#b45309', 'tocheck']
        : ['Recorded', '#15803d', 'recorded'];
      var url = p.photo_path && urls[p.photo_path];
      return '<div class="ps-rec" data-state="' + st[2] + '" data-pid="' + _ppEsc(p.id) + '" style="display:flex;gap:12px;align-items:center;background:var(--surface);border:1px solid var(--border);border-radius:14px;padding:10px 12px;margin-bottom:8px' + (p.voided ? ';opacity:.6' : '') + '">'
        + (url ? '<img src="' + _ppEsc(url) + '" alt="" onclick="_mgrOpenPaymentPhoto(\\'' + _ppEsc(p.photo_path) + '\\')" style="width:56px;height:56px;object-fit:cover;border-radius:8px;flex:0 0 auto;cursor:pointer">'
               : '<div style="width:56px;height:56px;border-radius:8px;background:var(--surface2);flex:0 0 auto;display:flex;align-items:center;justify-content:center;color:var(--muted);font-size:11px">No photo</div>')
        + '<div style="flex:1;min-width:0">'
        +   '<div style="display:flex;justify-content:space-between;gap:8px"><div style="font-size:14px;font-weight:700;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + _ppEsc(_ppClientName(p.client_id)) + '</div>'
        +   '<div style="font-size:12px;font-weight:700;color:' + st[1] + ';flex:0 0 auto">' + st[0] + '</div></div>'
        +   '<div style="font-size:13px;margin-top:2px">' + _ppMoney(p.amount) + ' ' + _ppEsc(label) + '</div>'
        +   '<div style="font-size:12px;color:var(--muted);margin-top:2px">' + (p.job_date ? 'Clean ' + _ppEsc(day(p.job_date)) + ' · ' : '') + 'logged ' + _ppEsc(day(p.created_at || p.received_at)) + '</div>'
        + '</div></div>';
    }).join('');
}""", 'open + tabs + waiting + recorded')

# matched/needs_review scans refresh the Recorded tab if it's showing
s = replace_once(s, """  _ppRenderScans();
  _ppRefreshToCheckCount();
}
function _ppPickClean(itemId, jobId) {""", """  _ppRenderScans();
  _ppRefreshToCheckCount();
  if (_ppScanTab === 'recorded') _ppRenderRecorded();
}
function _ppPickClean(itemId, jobId) {""", 'refresh recorded after scan')

# Skip deletes the photo; add Read again
s = replace_once(s, """function _ppSkipScan(itemId) {
  _ppScans = _ppScans.filter(function(x){ return x.id !== itemId; });
  _ppRenderScans();
}""", """async function _ppSkipScan(itemId) {
  var item = _ppScans.find(function(x){ return x.id === itemId; });
  if (item && item.path) {
    if (!confirm('Delete this photo? It is not recorded as a payment.')) return;
    try { await window.PentaPayments.removeScan(item.path); }
    catch (e) { alert('Could not delete it: ' + ((e && e.message) || e)); return; }
  }
  _ppScans = _ppScans.filter(function(x){ return x.id !== itemId; });
  _ppRenderScans();
}
function _ppRereadScan(itemId) {
  var item = _ppScans.find(function(x){ return x.id === itemId; }); if (!item || !item.path) return;
  _ppRunScan(item, null);
}""", 'skip deletes + reread')

btns_old = """    }).join('') : '<div style="font-size:12px;color:var(--muted);margin-top:4px">Claire found no clean that fits. Record it from the client\\'s clean instead.</div>')
      + '<button onclick="_ppSkipScan(\\'' + _ppEsc(it.id) + '\\')" style="margin-top:8px;background:none;border:none;color:var(--muted);font:600 12px DM Sans,sans-serif;cursor:pointer;padding:4px 0">Skip this photo</button>';
  }"""
btns_new = """    }).join('') : '<div style="font-size:12px;color:var(--muted);margin-top:4px">Claire found no clean that fits.</div>')
      + _ppScanButtons(it);
  }
  else if (it.state === 'waiting') {
    head = 'Not recorded yet'; color = '#2A2840';
    extra = '<div style="font-size:12px;color:var(--muted);margin-top:2px">Scanned' + (it.at ? ' ' + _ppEsc(new Date(it.at).toLocaleString([], { month:'short', day:'numeric', hour:'numeric', minute:'2-digit' })) : '') + '. Deleted after 2 days if not recorded.</div>'
      + _ppScanButtons(it);
  }"""
s = replace_once(s, btns_old, btns_new, 'pick buttons + waiting card')
s = replace_once(s, """  else if (it.state === 'unreadable') { head = 'Claire couldn\\'t read this photo. Try again with more light.'; color = '#b91c1c'; }
  else { head = 'Didn\\'t work: ' + (r.error || 'try again'); color = '#b91c1c'; }""",
"""  else if (it.state === 'unreadable') { head = 'Claire couldn\\'t read this photo. Try again with more light.'; color = '#b91c1c'; extra = _ppScanButtons(it); }
  else { head = 'Didn\\'t work: ' + (r.error || 'try again'); color = '#b91c1c'; extra = it.path ? _ppScanButtons(it) : ''; }""", 'error buttons')
s = replace_once(s, """function _ppScanCardHtml(it) {""", """function _ppScanButtons(it) {
  var b = 'margin:8px 14px 0 0;background:none;border:none;font:700 12px DM Sans,sans-serif;cursor:pointer;padding:4px 0;';
  var id = _ppEsc(it.id);
  return '<div>' + (it.path ? '<button class="ps-reread" onclick="_ppRereadScan(\\'' + id + '\\')" style="' + b + 'color:#15803d">Read again</button>' : '')
    + '<button class="ps-skip" onclick="_ppSkipScan(\\'' + id + '\\')" style="' + b + 'color:var(--muted)">' + (it.path ? 'Delete photo' : 'Skip') + '</button></div>';
}
function _ppScanCardHtml(it) {""", 'scan buttons helper')
s = replace_once(s, """    + (it.thumb ? '<img src="' + _ppEsc(it.thumb) + '" alt="" style="width:64px;height:64px;object-fit:cover;border-radius:8px;flex:0 0 auto">' : '')""",
"""    + (it.thumb ? '<img src="' + _ppEsc(it.thumb) + '" alt=""' + (it.path ? ' onclick="_mgrOpenPaymentPhoto(\\'' + _ppEsc(it.path) + '\\')"' : '') + ' style="width:64px;height:64px;object-fit:cover;border-radius:8px;flex:0 0 auto;cursor:pointer">' : '')""", 'thumb tap')
s = replace_once(s, """window._ppSkipScan = _ppSkipScan;
""", """window._ppSkipScan = _ppSkipScan;
window._ppRereadScan = _ppRereadScan;
window._ppSetScanTab = _ppSetScanTab;
""", 'exports')
save(s)
print('pp03 applied')
