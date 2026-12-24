#!/usr/bin/env python3
"""pp06: add up a stack of checks (Tom 2026-12-24: "Make a calculator too.
So when I'm scanning a bunch of checks. Add them up.").
- Scan checks: a running total bar under the scan button: "This batch:
  N checks · $X". Every check Claire read an amount from counts (also ones
  already logged: the paper check is still in the stack). Tap for the
  list; "Start over" clears it. Kept on the phone (survives closing).
  Change amount on a batch check updates its line; deleting the photo
  takes it out.
- Recorded tab: grouped by the day it was logged, with that day's count
  and total (voided ones don't count).
Run from anywhere: python3 tools/edit_pp06_scan_total.py
"""
import os
import sys

os.chdir(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
sys.path.insert(0, 'tools')
from _apply_edits import load, save, replace_once  # noqa: E402

s = load()

s = replace_once(s, """  <div class="oi-tabs" id="ps-tabs" """, """  <div id="ps-total" onclick="_ppBatchSheet()" style="display:none;margin:6px 16px 4px;padding:12px 14px;border-radius:12px;background:var(--surface);border:1px solid var(--border);cursor:pointer;flex:0 0 auto">
    <div style="display:flex;justify-content:space-between;align-items:baseline;gap:8px">
      <div style="font-size:13px;color:var(--muted)">This batch: <span id="ps-total-count">0 checks</span></div>
      <div id="ps-total-sum" style="font-size:20px;font-weight:800;color:var(--text)">$0.00</div>
    </div>
  </div>
  <div class="oi-tabs" id="ps-tabs" """, 'total bar')

s = replace_once(s, """async function _ppRunScan(item, file, jobId) {""", """// pp06: batch total (the calculator). Keyed by photo path so a re-read or
// picking the clean doesn't count a check twice.
function _ppBatchKey() { var b = ''; try { b = (window.PentaTenant && PentaTenant.current && PentaTenant.current()) || ''; } catch (e) {} return 'pp_batch_' + b; }
function _ppBatchLoad() { try { var a = JSON.parse(localStorage.getItem(_ppBatchKey()) || '[]'); return Array.isArray(a) ? a : []; } catch (e) { return []; } }
function _ppBatchSave(a) { try { localStorage.setItem(_ppBatchKey(), JSON.stringify(a)); } catch (e) {} _ppRenderBatchTotal(); }
function _ppBatchAdd(item) {
  var r = item.res || {}, seen = r.seen || {};
  var amt = r.amount != null ? Number(r.amount) : (seen.amount != null ? Number(seen.amount) : null);
  if (!item.path || !(amt > 0)) return;
  var a = _ppBatchLoad().filter(function(x){ return x.path !== item.path; });
  a.push({ path: item.path, pid: r.payment_id || null, amount: Math.round(amt * 100) / 100,
    who: r.client_name || seen.payer_name || '', num: seen.check_number || '', at: Date.now() });
  _ppBatchSave(a);
}
function _ppBatchSetAmount(pid, amount) {
  if (!pid || amount == null) return;
  var a = _ppBatchLoad(), hit = false;
  a.forEach(function(x){ if (x.pid === pid) { x.amount = Math.round(Number(amount) * 100) / 100; hit = true; } });
  if (hit) _ppBatchSave(a);
}
function _ppBatchRemove(path) { _ppBatchSave(_ppBatchLoad().filter(function(x){ return x.path !== path; })); }
function _ppBatchSum(a) { return Math.round(a.reduce(function(t, x){ return t + (Number(x.amount) || 0); }, 0) * 100) / 100; }
function _ppRenderBatchTotal() {
  var bar = document.getElementById('ps-total'); if (!bar) return;
  var a = _ppBatchLoad();
  bar.style.display = a.length ? '' : 'none';
  document.getElementById('ps-total-count').textContent = a.length + (a.length === 1 ? ' check' : ' checks');
  document.getElementById('ps-total-sum').textContent = _ppMoney(_ppBatchSum(a));
}
function _ppBatchSheet() {
  var a = _ppBatchLoad();
  _ppSheet('<div style="font-size:17px;font-weight:700;margin-bottom:10px">This batch</div>'
    + '<div id="pp-batch-tape" style="max-height:50vh;overflow-y:auto;font-size:15px">'
    + a.map(function(x){ return '<div class="pp-tape-line" style="display:flex;justify-content:space-between;gap:10px;padding:7px 0;border-bottom:1px solid #eee"><span style="color:#444;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + _ppEsc(x.who || 'Check') + (x.num ? ' · #' + _ppEsc(x.num) : '') + '</span><span style="font-variant-numeric:tabular-nums">' + _ppMoney(x.amount) + '</span></div>'; }).join('')
    + '</div>'
    + '<div style="display:flex;justify-content:space-between;padding:12px 0 14px;font-size:18px;font-weight:800"><span>' + a.length + (a.length === 1 ? ' check' : ' checks') + '</span><span id="pp-batch-sum" style="font-variant-numeric:tabular-nums">' + _ppMoney(_ppBatchSum(a)) + '</span></div>'
    + '<button id="pp-batch-clear" onclick="_ppBatchClear()" style="width:100%;padding:13px;border-radius:12px;border:1px solid #e5e5ea;background:#f7f7fa;color:#dc2626;font:700 15px DM Sans,sans-serif;cursor:pointer;margin-bottom:6px">Start over (new batch)</button>'
    + '<button onclick="_ppCloseSheet()" style="width:100%;padding:13px;border-radius:12px;border:none;background:#2A2840;color:#fff;font:700 15px DM Sans,sans-serif;cursor:pointer">Done</button>');
}
function _ppBatchClear() {
  if (!confirm('Start a new batch? This only clears the total. The payments stay recorded.')) return;
  _ppBatchSave([]);
  _ppCloseSheet();
}
window._ppBatchSheet = _ppBatchSheet;
window._ppBatchClear = _ppBatchClear;
async function _ppRunScan(item, file, jobId) {""", 'batch fns')

s = replace_once(s, """    item.state = 'error'; item.res = { error: (e && e.message) || String(e) };
  }
  _ppRenderScans();
  _ppRefreshToCheckCount();""", """    item.state = 'error'; item.res = { error: (e && e.message) || String(e) };
  }
  try { _ppBatchAdd(item); } catch (e) {}
  _ppRenderScans();
  _ppRefreshToCheckCount();""", 'add on scan')
s = replace_once(s, """    try { await window.PentaPayments.removeScan(item.path); }
    catch (e) { alert('Could not delete it: ' + ((e && e.message) || e)); return; }
  }""", """    try { await window.PentaPayments.removeScan(item.path); }
    catch (e) { alert('Could not delete it: ' + ((e && e.message) || e)); return; }
    _ppBatchRemove(item.path);
  }""", 'remove on delete')
s = replace_once(s, """  _ppAfterChange(id, 'approved', amount);""", """  if (amount != null) _ppBatchSetAmount(id, amount);
  _ppAfterChange(id, 'approved', amount);""", 'amount change')
s = replace_once(s, """  _ppSetScanTab(_ppScanTab);
  _ppRenderScans();""", """  _ppSetScanTab(_ppScanTab);
  _ppRenderBatchTotal();
  _ppRenderScans();""", 'render on open')

# Recorded: day groups with totals
s = replace_once(s, """  box.innerHTML = '<div style="font-size:12px;color:var(--muted);margin:2px 0 10px">Last 90 days. Photos are deleted after 90 days; the record stays.</div>'
    + rows.map(function(p){""", """  var dayKey = function(p){ var d = new Date(p.created_at || p.received_at); return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate(); };
  var groups = {};
  rows.forEach(function(p){ var k = dayKey(p); var g = groups[k] = groups[k] || { n: 0, sum: 0 }; if (!p.voided) { g.n++; g.sum += Number(p.amount) || 0; } });
  var lastKey = null;
  box.innerHTML = '<div style="font-size:12px;color:var(--muted);margin:2px 0 10px">Last 90 days. Photos are deleted after 90 days; the record stays.</div>'
    + rows.map(function(p){
      var k = dayKey(p), head = '';
      if (k !== lastKey) {
        lastKey = k; var g = groups[k];
        head = '<div class="ps-day" data-day="' + _ppEsc(k) + '" style="display:flex;justify-content:space-between;align-items:baseline;margin:14px 2px 6px;font-size:12px;font-weight:700;color:var(--muted);text-transform:uppercase;letter-spacing:.04em">'
          + '<span>' + _ppEsc(new Date(p.created_at || p.received_at).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })) + ' · ' + g.n + (g.n === 1 ? ' payment' : ' payments') + '</span>'
          + '<span class="ps-day-sum" style="font-size:15px;color:var(--text);text-transform:none;letter-spacing:0">' + _ppMoney(Math.round(g.sum * 100) / 100) + '</span></div>';
      }
      return head + _ppRecRow(p);
    }).join('');
  function _ppRecRow(p) {""", 'day groups')
s = replace_once(s, """               + (p.review_status === 'needs_review' ? _ppFixButtons(p.id, p.amount, p.expected_amount, p.job_id, { clientId: p.client_id, clientName: _ppClientName(p.client_id), dateLabel: p.job_date ? day(p.job_date) : '', photo: p.photo_path }) : '') : '')
        + '</div></div>';
    }).join('');
}""", """               + (p.review_status === 'needs_review' ? _ppFixButtons(p.id, p.amount, p.expected_amount, p.job_id, { clientId: p.client_id, clientName: _ppClientName(p.client_id), dateLabel: p.job_date ? day(p.job_date) : '', photo: p.photo_path }) : '') : '')
        + '</div></div>';
  }
}""", 'row fn close')
save(s)
print('pp06 applied')
