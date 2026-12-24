#!/usr/bin/env python3
"""pp09: one check can pay several cleans (a month paid ahead).

- Pick cards: Claire's suggestion can be several cleans ("Jan 6, Jan 20 ·
  2 cleans · $532.00"); picking it sends job_ids.
- More fixes > Different clean / date: lists cleans up to 2 months ahead,
  and "Pays more than one clean?" lets you tick several, with a running
  total against the check.
- Batch total sheet: also shows everything recorded today on any phone,
  from the server, to match against the bank deposit.
"""
import os, sys
os.chdir(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
sys.path.insert(0, 'tools')
from _apply_edits import load, save, replace_once

s = load()

# ── PentaPayments: cleansFor looks ahead, moveTo takes several ──
s = replace_once(s, """  // pp05: a client's cleans from the last 45 days up to tomorrow, newest first.
  async function cleansFor(clientExtId) {""", """  // pp05: a client's cleans from the last 45 days up to 2 months ahead (pp09: paid ahead), newest first.
  async function cleansFor(clientExtId) {""", 'cleansFor comment')
s = replace_once(s, """      .gte('date', d(-45)).lte('date', d(1)).order('date', { ascending: false }).limit(30);""",
                 """      .gte('date', d(-45)).lte('date', d(62)).order('date', { ascending: false }).limit(40);""", 'cleansFor range')
s = replace_once(s, """  async function moveTo(paymentId, jobId) { return readPhoto({ payment_id: paymentId, job_id: jobId }); }""",
                 """  async function moveTo(paymentId, jobId) {
    var ids = Array.isArray(jobId) ? jobId : String(jobId || '').split(',').filter(Boolean);
    return readPhoto(ids.length > 1 ? { payment_id: paymentId, job_ids: ids } : { payment_id: paymentId, job_id: ids[0] });
  }""", 'moveTo several')

# ── scan: picking a several-clean suggestion ──
s = replace_once(s, """    var body = { photo_path: item.path };
    if (jobId) body.job_id = jobId;""", """    var body = { photo_path: item.path };
    var ids = String(jobId || '').split(',').filter(Boolean);
    if (ids.length > 1) body.job_ids = ids; else if (ids.length) body.job_id = ids[0];""", 'runScan job_ids')
s = replace_once(s, """      return '<button class="ps-pick" onclick="_ppPickClean(\\'' + _ppEsc(it.id) + '\\',\\'' + _ppEsc(k.job_id) + '\\')" style="display:block;width:100%;text-align:left;margin-top:6px;padding:10px 12px;border-radius:10px;border:1px solid var(--border);background:var(--surface2);color:var(--text);font:600 13px DM Sans,sans-serif;cursor:pointer">'
        + _ppEsc(k.client_name) + ' · ' + _ppEsc(k.date_label) + (k.price != null ? ' · ' + _ppMoney(k.price) : '') + '</button>';""",
"""      var ids = (k.job_ids && k.job_ids.length ? k.job_ids : [k.job_id]).join(',');
      return '<button class="ps-pick" data-cleans="' + (k.cleans || 1) + '" onclick="_ppPickClean(\\'' + _ppEsc(it.id) + '\\',\\'' + _ppEsc(ids) + '\\')" style="display:block;width:100%;text-align:left;margin-top:6px;padding:10px 12px;border-radius:10px;border:1px solid var(--border);background:var(--surface2);color:var(--text);font:600 13px DM Sans,sans-serif;cursor:pointer">'
        + _ppEsc(k.client_name) + ' · ' + _ppEsc(k.date_label) + ((k.cleans || 1) > 1 ? ' · ' + k.cleans + ' cleans' : '') + (k.price != null ? ' · ' + _ppMoney(k.price) : '') + '</button>';""", 'pick card several')

# ── More fixes > Different clean / date: tick several ──
s = replace_once(s, """  box.innerHTML = (name ? '<div style="margin-bottom:8px">' + _ppEsc(name) + '</div>' : '')
    + (jobs.length ? jobs.map(function(j){
      var d = new Date(j.date + 'T12:00:00').toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
      return _ppSheetBtn(d + (j.price != null ? ' · ' + _ppMoney(j.price) : ''), j.id === m.jobId ? 'The clean it\\'s on now' : '', '_ppMoveTo(\\'' + _ppEsc(id) + '\\',\\'' + _ppEsc(j.id) + '\\')');
    }).join('') : '<div style="padding:8px 0 12px">No cleans in the last 45 days.</div>');
}""", """  _ppCleanPick = { id: id, jobs: jobs, picked: {} };
  var today = new Date().toISOString().slice(0, 10);
  box.innerHTML = (name ? '<div style="margin-bottom:8px">' + _ppEsc(name) + '</div>' : '')
    + (jobs.length ? jobs.map(function(j){
      var d = new Date(j.date + 'T12:00:00').toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
      var sub = j.id === m.jobId ? 'The clean it\\'s on now' : (j.date > today ? 'Coming up' : '');
      return _ppSheetBtn(d + (j.price != null ? ' · ' + _ppMoney(j.price) : ''), sub, '_ppCleanTap(\\'' + _ppEsc(j.id) + '\\')').replace('class="pp-opt"', 'class="pp-opt" data-job="' + _ppEsc(j.id) + '"');
    }).join('')
      + '<button id="pp-several" onclick="_ppSeveralMode()" style="width:100%;padding:11px;border-radius:12px;border:1px dashed #c7c7cc;background:#fff;color:#2A2840;font:700 14px DM Sans,sans-serif;cursor:pointer;margin-bottom:8px">Pays more than one clean? Tick them</button>'
      + '<button id="pp-several-go" onclick="_ppSeveralGo()" style="display:none;width:100%;padding:13px;border-radius:12px;border:none;background:#15803d;color:#fff;font:700 15px DM Sans,sans-serif;cursor:pointer;margin-bottom:8px"></button>'
    : '<div style="padding:8px 0 12px">No cleans from the last 45 days to 2 months ahead.</div>');
}
// pp09: one check for several cleans (a month paid ahead).
var _ppCleanPick = null;
function _ppCleanTap(jobId) {
  var p = _ppCleanPick; if (!p) return;
  if (!p.several) { _ppMoveTo(p.id, jobId); return; }
  if (p.picked[jobId]) delete p.picked[jobId]; else p.picked[jobId] = 1;
  document.querySelectorAll('#pp-clean-list .pp-opt[data-job]').forEach(function(b){
    var on = !!p.picked[b.dataset.job];
    b.style.borderColor = on ? '#15803d' : '#e5e5ea'; b.style.background = on ? '#ecfdf3' : '#f7f7fa';
    b.dataset.on = on ? '1' : '';
  });
  var ids = Object.keys(p.picked);
  var sum = p.jobs.filter(function(j){ return p.picked[j.id]; }).reduce(function(t, j){ return t + (Number(j.price) || 0); }, 0);
  var amt = (_ppPayMeta[p.id] || {}).amount;
  var go = document.getElementById('pp-several-go');
  go.style.display = ids.length ? '' : 'none';
  go.textContent = 'Use ' + ids.length + (ids.length === 1 ? ' clean' : ' cleans') + ' · ' + _ppMoney(Math.round(sum * 100) / 100)
    + (amt != null ? (Math.abs(sum - Number(amt)) < 0.005 ? ' ✓ matches the check' : ' (check is ' + _ppMoney(amt) + ')') : '');
}
function _ppSeveralMode() {
  if (!_ppCleanPick) return;
  _ppCleanPick.several = true;
  var b = document.getElementById('pp-several');
  if (b) b.textContent = 'Tap each clean this check pays for';
}
function _ppSeveralGo() {
  var p = _ppCleanPick; if (!p) return;
  var ids = p.jobs.filter(function(j){ return p.picked[j.id]; }).map(function(j){ return j.id; });
  if (ids.length) _ppMoveTo(p.id, ids);
}
window._ppCleanTap = _ppCleanTap;
window._ppSeveralMode = _ppSeveralMode;
window._ppSeveralGo = _ppSeveralGo;""", 'clean list several')
s = replace_once(s, """  _toastSimple(res.status === 'matched' ? 'It matches now. Recorded, and it goes to MaidsCore through Grokbot.' : 'Moved. It still needs checking: ' + ((res.reasons || [])[0] || ''), res.status === 'matched' ? 'success' : 'info');""",
                 """  _toastSimple(res.status === 'matched' ? ((res.cleans || 1) > 1 ? 'It matches ' + res.cleans + ' cleans. Recorded, and it goes to MaidsCore through Grokbot.' : 'It matches now. Recorded, and it goes to MaidsCore through Grokbot.') : 'Moved. It still needs checking: ' + ((res.reasons || [])[0] || ''), res.status === 'matched' ? 'success' : 'info');""", 'move toast')

# ── batch sheet: today's total from the server (all phones) ──
s = replace_once(s, """    + '<button id="pp-batch-clear" onclick="_ppBatchClear()\"""", """    + '<div id="pp-batch-today" style="font-size:13px;color:#6b6b76;margin:-6px 0 12px">Checking today\\'s total…</div>'
    + '<button id="pp-batch-clear" onclick="_ppBatchClear()\"""", 'batch today div')
s = replace_once(s, """function _ppBatchClear() {""", """// pp09: what's recorded today on any phone (the server), to match against the
// bank deposit. The batch above only counts checks scanned on this phone
// since "Start over".
async function _ppBatchToday() {
  var el = document.getElementById('pp-batch-today'); if (!el) return;
  var rows = [];
  try { rows = await window.PentaPayments.listRecorded(2); } catch (e) {}
  var day = new Date().toDateString();
  rows = (rows || []).filter(function(r){ return !r.voided && r.created_at && new Date(r.created_at).toDateString() === day; });
  var sum = Math.round(rows.reduce(function(t, r){ return t + (Number(r.amount) || 0); }, 0) * 100) / 100;
  el = document.getElementById('pp-batch-today'); if (!el) return;
  var batch = _ppBatchSum(_ppBatchLoad());
  el.innerHTML = 'All recorded today (any phone): <b style="color:#1A1A1A">' + rows.length + (rows.length === 1 ? ' payment · ' : ' payments · ') + _ppMoney(sum) + '</b>'
    + (Math.abs(sum - batch) >= 0.005 ? '<br>That\\'s ' + _ppMoney(Math.abs(Math.round((sum - batch) * 100) / 100)) + (sum > batch ? ' more' : ' less') + ' than this batch. Check the Recorded tab.' : '');
}
window._ppBatchToday = _ppBatchToday;
function _ppBatchClear() {""", 'batch today fn')
s = replace_once(s, """    + '<button onclick="_ppCloseSheet()" style="width:100%;padding:13px;border-radius:12px;border:none;background:#2A2840;color:#fff;font:700 15px DM Sans,sans-serif;cursor:pointer">Done</button>');
}""", """    + '<button onclick="_ppCloseSheet()" style="width:100%;padding:13px;border-radius:12px;border:none;background:#2A2840;color:#fff;font:700 15px DM Sans,sans-serif;cursor:pointer">Done</button>');
  _ppBatchToday();
}""", 'batch sheet calls today')

save(s)
print('pp09 applied')
