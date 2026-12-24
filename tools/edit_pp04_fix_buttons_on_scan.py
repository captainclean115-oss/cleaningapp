#!/usr/bin/env python3
"""pp04: fix a flagged payment right where you see it (Tom 2026-12-24:
"There is a flag for Driscoll but I have no options to fix the flag").
Scan cards that need checking, and "To check" rows in the Recorded tab, get
the same buttons as Open Items > Payments: Approve $X, Change amount, Void.
Run from anywhere: python3 tools/edit_pp04_fix_buttons_on_scan.py
"""
import os
import sys

os.chdir(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
sys.path.insert(0, 'tools')
from _apply_edits import load, save, replace_once  # noqa: E402

s = load()

# _mgrVoidPayment says whether it voided
s = replace_once(s, """    var row = await window.PentaPayments.voidPayment(paymentId, reason);
    console.log('[mgrVoidPayment] voided', row);""", """    var row = await window.PentaPayments.voidPayment(paymentId, reason);
    console.log('[mgrVoidPayment] voided', row);
    var _voided = true;""", 'void flag')
s = replace_once(s, """    try { if (typeof renderActivityLog === 'function') renderActivityLog(); } catch (e) {}
  } catch (e) {
    console.error('[mgrVoidPayment] failed', e);
    alert('Could not void: ' + ((e && e.message) || e));
  }
}""", """    try { if (typeof renderActivityLog === 'function') renderActivityLog(); } catch (e) {}
    return _voided;
  } catch (e) {
    console.error('[mgrVoidPayment] failed', e);
    alert('Could not void: ' + ((e && e.message) || e));
  }
  return false;
}""", 'void return')

# approve / void update the scan screen too
s = replace_once(s, """async function _ppAfterChange() {
  try { if (typeof _refreshOpenItems === 'function') await _refreshOpenItems(); } catch (e) {}
  try { _ppRefreshToCheckCount(); } catch (e) {}
}
async function _ppApprove(id, amount) {
  try { await window.PentaPayments.approve(id, amount); _toastSimple('Approved. It goes to MaidsCore through Grokbot.', 'success'); }
  catch (e) { alert('Could not approve: ' + ((e && e.message) || e)); }
  _ppAfterChange();
}""", """async function _ppAfterChange(id, newState, amount) {
  try { if (typeof _refreshOpenItems === 'function') await _refreshOpenItems(); } catch (e) {}
  try { _ppRefreshToCheckCount(); } catch (e) {}
  try {
    if (id && newState) _ppScans.forEach(function(x){
      if (x.res && x.res.payment_id === id) { x.state = newState; if (amount != null) x.res.amount = amount; }
    });
    _ppRenderScans();
    if (_ppScanTab === 'recorded' && document.getElementById('pay-scan-view').classList.contains('active')) _ppRenderRecorded();
  } catch (e) {}
}
// pp04: the fix buttons, shared by Open Items, scan cards and Recorded rows.
function _ppFixButtons(id, amount, suggested, jobId) {
  var btn = 'border-radius:8px;padding:7px 10px;font:700 12px DM Sans,sans-serif;cursor:pointer;margin:6px 6px 0 0;';
  var pid = _ppEsc(id);
  return '<div class="pp-fix">'
    + '<button class="pp-approve" onclick="_ppApprove(\\'' + pid + '\\')" style="' + btn + 'background:#15803d;border:1px solid #15803d;color:#fff">Approve ' + _ppMoney(amount) + '</button>'
    + '<button class="pp-change" onclick="_ppFixAmount(\\'' + pid + '\\',' + (Number(suggested || amount) || 0) + ')" style="' + btn + 'background:var(--surface2);border:1px solid var(--border);color:var(--text)">Change amount</button>'
    + '<button class="pp-void" onclick="_ppVoid(\\'' + pid + '\\',\\'' + _ppEsc(jobId || '') + '\\')" style="' + btn + 'background:rgba(220,38,38,0.12);border:1px solid rgba(220,38,38,0.35);color:#dc2626">Void</button>'
    + '</div>';
}
async function _ppApprove(id, amount) {
  try { await window.PentaPayments.approve(id, amount); _toastSimple('Approved. It goes to MaidsCore through Grokbot.', 'success'); }
  catch (e) { alert('Could not approve: ' + ((e && e.message) || e)); _ppAfterChange(); return; }
  _ppAfterChange(id, 'approved', amount);
}""", 'after change + fix buttons')
s = replace_once(s, """async function _ppVoid(id, jobId) {
  await _mgrVoidPayment(id, jobId);
  _ppAfterChange();
}""", """async function _ppVoid(id, jobId) {
  var done = await _mgrVoidPayment(id, jobId);
  _ppAfterChange(id, done ? 'voided' : null);
}""", 'void after')

# scan card: buttons on needs_review, new approved / voided states
s = replace_once(s, """    extra = (r.reasons || []).map(function(x){ return '<div style="font-size:12px;color:var(--muted);margin-top:3px">• ' + _ppEsc(x) + '</div>'; }).join('');
  }""", """    extra = (r.reasons || []).map(function(x){ return '<div style="font-size:12px;color:var(--muted);margin-top:3px">• ' + _ppEsc(x) + '</div>'; }).join('')
      + (r.payment_id ? _ppFixButtons(r.payment_id, r.amount, r.price, r.job_id) : '');
  }
  else if (it.state === 'approved') { head = '✓ Approved ' + _ppMoney(r.amount) + ' · ' + (r.client_name || '') + ' · ' + (r.date_label || ''); color = '#15803d'; }
  else if (it.state === 'voided') { head = 'Voided · ' + (r.client_name || ''); color = 'var(--muted)'; }""", 'scan card buttons')

# Recorded tab: To check rows get the buttons
s = replace_once(s, """        +   '<div style="font-size:12px;color:var(--muted);margin-top:2px">' + (p.job_date ? 'Clean ' + _ppEsc(day(p.job_date)) + ' · ' : '') + 'logged ' + _ppEsc(day(p.created_at || p.received_at)) + '</div>'
        + '</div></div>';""", """        +   '<div style="font-size:12px;color:var(--muted);margin-top:2px">' + (p.job_date ? 'Clean ' + _ppEsc(day(p.job_date)) + ' · ' : '') + 'logged ' + _ppEsc(day(p.created_at || p.received_at)) + '</div>'
        +   (st[2] === 'tocheck' ? (p.review_reasons || []).map(function(x){ return '<div style="font-size:12px;color:var(--muted);margin-top:3px">• ' + _ppEsc(x) + '</div>'; }).join('')
               + (p.review_status === 'needs_review' ? _ppFixButtons(p.id, p.amount, p.expected_amount, p.job_id) : '') : '')
        + '</div></div>';""", 'recorded buttons')
s = replace_once(s, """    var res = await sb.from('payments').select('id, client_id, job_id, amount, method, check_number, photo_path, review_status, voided, created_at, received_at, memo')""",
"""    var res = await sb.from('payments').select('id, client_id, job_id, amount, expected_amount, method, check_number, photo_path, review_status, review_reasons, voided, created_at, received_at, memo')""", 'recorded select')
s = replace_once(s, """    return '<div class="ps-rec" data-state="' + st[2] + '" data-pid="' + _ppEsc(p.id) + '" style="display:flex;gap:12px;align-items:center;""",
"""    return '<div class="ps-rec" data-state="' + st[2] + '" data-pid="' + _ppEsc(p.id) + '" style="display:flex;gap:12px;align-items:flex-start;""", 'align')
save(s)
print('pp04 applied')
