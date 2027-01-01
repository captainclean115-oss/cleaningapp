import os, sys
os.chdir(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
sys.path.insert(0, 'tools')
from _apply_edits import load, save, replace_once

c = load()
# Tom 1/1: no way to tell Claire what a check is for. Every scan that
# isn't recorded yet (no match, unreadable, waiting) gets "Choose client
# & clean"; every recorded one gets "Not right? Fix it".
c = replace_once(c,
"""  return '<div>' + (it.path ? '<button class="ps-reread" onclick="_ppRereadScan(\\'' + id + '\\')" style="' + b + 'color:#15803d">Read again</button>' : '')""",
"""  return '<div>' + (it.path ? '<button class="ps-choose" onclick="_ppScanChooseClient(\\'' + id + '\\')" style="' + b + 'color:#2A2840">Choose client &amp; clean</button>' : '')
    + (it.path ? '<button class="ps-reread" onclick="_ppRereadScan(\\'' + id + '\\')" style="' + b + 'color:#15803d">Read again</button>' : '')""", 'choose btn')
c = replace_once(c,
"""  else if (it.state === 'matched') { head = '✓ Recorded ' + _ppMoney(r.amount) + ' · ' + (r.client_name || '') + ' · ' + (r.date_label || ''); color = '#15803d'; }""",
"""  else if (it.state === 'matched') {
    head = '✓ Recorded ' + _ppMoney(r.amount) + ' · ' + (r.client_name || '') + ' · ' + (r.date_label || ''); color = '#15803d';
    if (r.payment_id) extra = '<button class="ps-fix" onclick="_ppScanFix(\\'' + _ppEsc(it.id) + '\\')" style="margin:8px 0 0;background:none;border:none;font:700 12px DM Sans,sans-serif;cursor:pointer;padding:4px 0;color:var(--accent)">Not right? Fix it</button>';
  }""", 'matched fix')
c = replace_once(c,
"""function _ppRereadScan(itemId) {""",
"""// Tell Claire who paid: search the client, pick the clean(s), then the
// photo is read again against exactly that clean.
function _ppScanChooseClient(itemId) {
  var item = _ppScans.find(function(x){ return x.id === itemId; }); if (!item || !item.path) return;
  var seen = (item.res && item.res.seen) || {};
  _ppPayMeta['scan:' + itemId] = { amount: seen.amount != null ? seen.amount : null };
  _ppPickOtherClient('scan:' + itemId);
}
function _ppScanFix(itemId) {
  var item = _ppScans.find(function(x){ return x.id === itemId; }); if (!item || !item.res || !item.res.payment_id) return;
  var r = item.res;
  _ppPayMeta[r.payment_id] = Object.assign(_ppPayMeta[r.payment_id] || {}, { amount: r.amount, expected: r.price, jobId: r.job_id || null, clientId: r.client_id, clientName: r.client_name, dateLabel: r.date_label, photo: item.path });
  _ppFixMenu(r.payment_id);
}
window._ppScanChooseClient = _ppScanChooseClient;
window._ppScanFix = _ppScanFix;
function _ppRereadScan(itemId) {""", 'helpers')
c = replace_once(c,
"""async function _ppMoveTo(id, jobId) {
  _ppSheet('<div style="font-size:15px;font-weight:700">Checking it against that clean…</div>');""",
"""async function _ppMoveTo(id, jobId) {
  if (String(id).indexOf('scan:') === 0) {  // a scan not recorded yet: read it against the picked clean(s)
    var _it = _ppScans.find(function(x){ return x.id === String(id).slice(5); });
    _ppCloseSheet();
    if (_it) _ppRunScan(_it, null, [].concat(jobId).join(','));
    return;
  }
  _ppSheet('<div style="font-size:15px;font-weight:700">Checking it against that clean…</div>');""", 'moveTo scan')
save(c)
print('ok')
