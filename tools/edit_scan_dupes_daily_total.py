import os, sys
os.chdir(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
sys.path.insert(0, 'tools')
from _apply_edits import load, save, replace_once

c = load()
# Tom 12/29: duplicates counted in the total, no way to remove them, and
# the total kept old days. Only recorded checks count; the total starts
# at $0 each day; duplicate cards say so plainly and can be removed.
c = replace_once(c,
"""function _ppBatchLoad() { try { var a = JSON.parse(localStorage.getItem(_ppBatchKey()) || '[]'); return Array.isArray(a) ? a : []; } catch (e) { return []; } }""",
"""function _ppBatchLoad() {
  try {
    var a = JSON.parse(localStorage.getItem(_ppBatchKey()) || '[]');
    if (!Array.isArray(a)) return [];
    var today = new Date().toDateString();
    return a.filter(function(x){ return x && x.at && new Date(x.at).toDateString() === today; });  // starts at $0 each day
  } catch (e) { return []; }
}""", 'daily reset')
c = replace_once(c,
"""  var amt = r.amount != null ? Number(r.amount) : (seen.amount != null ? Number(seen.amount) : null);
  if (!item.path || !(amt > 0)) return;""",
"""  var amt = r.amount != null ? Number(r.amount) : (seen.amount != null ? Number(seen.amount) : null);
  // Only checks that were really recorded count (not duplicates, unread or unpicked ones).
  if (['matched', 'needs_review', 'approved'].indexOf(item.state) < 0) { if (item.path) _ppBatchRemove(item.path); return; }
  if (!item.path || !(amt > 0)) return;""", 'only recorded count')
c = replace_once(c,
"""  else if (it.state === 'duplicate') { head = 'Already logged' + (r.client_name ? ' for ' + r.client_name : '') + '. Photo not saved.'; color = 'var(--muted)'; }""",
"""  else if (it.state === 'duplicate') {
    head = '⚠ Duplicate: already scanned' + (r.client_name ? ' for ' + r.client_name : '') + (r.amount != null ? ' (' + _ppMoney(r.amount) + ')' : '');
    color = '#b45309';
    extra = '<div style="font-size:12px;color:var(--muted);margin-top:2px">Not recorded again and not in the total. This photo was deleted.</div>'
      + '<button class="ps-dismiss" onclick="_ppDismissScan(\\'' + _ppEsc(it.id) + '\\')" style="margin:8px 0 0;background:none;border:none;font:700 12px DM Sans,sans-serif;cursor:pointer;padding:4px 0;color:#dc2626">Remove</button>';
  }""", 'dup card')
c = replace_once(c,
"""function _ppRereadScan(itemId) {""",
"""function _ppDismissScan(itemId) {
  var item = _ppScans.find(function(x){ return x.id === itemId; });
  if (item && item.path) _ppBatchRemove(item.path);
  _ppScans = _ppScans.filter(function(x){ return x.id !== itemId; });
  _ppRenderScans();
}
window._ppDismissScan = _ppDismissScan;
function _ppRereadScan(itemId) {""", 'dismiss fn')
c = replace_once(c,
"""<div style="font-size:13px;color:var(--muted)">This batch: <span id="ps-total-count">0 checks</span></div>""",
"""<div style="font-size:13px;color:var(--muted)">Today's scans: <span id="ps-total-count">0 checks</span></div>""", 'label')
save(c)
print('ok')
