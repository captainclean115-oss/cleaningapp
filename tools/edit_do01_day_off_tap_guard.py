#!/usr/bin/env python3
"""do01 -- Tom 2026-12-14: "some staff will show as having the day off but I
didn't do it. Today Eunice."

Live trace: Eunice's 12/14 OFF row (status unexcused_absence) was POSTed
from Tom's iPhone Safari Sun 12/13 7:26pm, 55s after the app loaded -- the
only write path that sets a status_type is the Day Off reason picker. That
picker is a bottom sheet that opens under the finger, and one tap on a
reason saves immediately, so a double tap / scroll-tap on "🏖 Off" can mark
someone off unseen.

- Reason buttons ignore taps for the first 700ms after the sheet opens.
- Every Day Off save shows a toast with Undo (10s) that restores exactly
  what was there before (previous team / status, or no override at all).
"""
import sys
sys.path.insert(0, 'tools')
from _apply_edits import load, save, replace_once

c = load()

c = replace_once(c,
"""  DAY_OFF_CATEGORIES.forEach(function(cat) {
    const isCurrent = currentDayOff && currentDayOff.status_type === cat;""",
"""  // do01: the sheet opens under the finger -- a double tap on "🏖 Off"
  // must not land on a reason and save it.
  const _openedAt = Date.now();
  DAY_OFF_CATEGORIES.forEach(function(cat) {
    const isCurrent = currentDayOff && currentDayOff.status_type === cat;""", "picker opened-at")

c = replace_once(c,
"""    btn.addEventListener('click', function() {
      var notesVal = notesInput.value.trim();
      confirmTeamAssign(employeeId, dateStr, 'OFF', overlay, { status_type: cat, notes: notesVal || null });""",
"""    btn.addEventListener('click', function() {
      if (Date.now() - _openedAt < DAY_OFF_TAP_GUARD_MS) return;
      var notesVal = notesInput.value.trim();
      confirmTeamAssign(employeeId, dateStr, 'OFF', overlay, { status_type: cat, notes: notesVal || null });""", "picker tap guard")

c = replace_once(c,
"""  var writePromise = assignEmployee(employeeId, team, dateStr, extra);

  // PR #140""",
"""  var _undoKey = dateStr + '_' + employeeId;
  var _undoPrevTeam = typeof dailyAssignments !== 'undefined' ? dailyAssignments[_undoKey] : undefined;
  var _undoPrevDetail = typeof dailyAssignmentDetails !== 'undefined' ? dailyAssignmentDetails[_undoKey] : undefined;
  var writePromise = assignEmployee(employeeId, team, dateStr, extra);
  if (team === 'OFF') {
    try {
      _showUndoToast(emp.name + ' marked off ' + dateLabel.replace(/,.*$/, '') + (extra && extra.status_type ? ' (' + DAY_OFF_CATEGORY_LABELS[extra.status_type] + ')' : ''), function () {
        _undoDayOff(employeeId, dateStr, _undoPrevTeam, _undoPrevDetail, writePromise);
      });
    } catch (e) { console.warn('[confirmTeamAssign] undo toast failed (non-fatal)', e); }
  }

  // PR #140""", "undo capture + toast")

c = replace_once(c,
"""function openDayOffPicker(employeeId, dateStr) {""",
"""// do01: Day Off tap guard + Undo.
var DAY_OFF_TAP_GUARD_MS = 700;
function _showUndoToast(msg, onUndo) {
  if (!document.body) return;
  var old = document.getElementById('penta-undo-toast'); if (old) old.remove();
  var el = document.createElement('div');
  el.id = 'penta-undo-toast';
  el.style.cssText = "position:fixed;left:50%;bottom:calc(env(safe-area-inset-bottom,0px) + 24px);transform:translateX(-50%);z-index:10001;display:flex;align-items:center;gap:14px;background:rgba(30,33,48,0.96);color:#fff;padding:12px 14px 12px 16px;border-radius:12px;font-family:'DM Sans',sans-serif;font-size:15px;box-shadow:0 6px 24px rgba(0,0,0,0.3);max-width:92vw";
  var t = document.createElement('span'); t.textContent = msg; el.appendChild(t);
  var b = document.createElement('button');
  b.textContent = 'Undo';
  b.style.cssText = "background:#fff;color:#1e2130;border:none;border-radius:8px;padding:8px 14px;font-family:'DM Sans',sans-serif;font-size:15px;font-weight:800;cursor:pointer;flex:0 0 auto";
  b.addEventListener('click', function () { el.remove(); onUndo(); });
  el.appendChild(b);
  document.body.appendChild(el);
  setTimeout(function () { if (el.parentNode) el.remove(); }, 10000);
}
async function _undoDayOff(employeeId, dateStr, prevTeam, prevDetail, writePromise) {
  try { await writePromise; } catch (e) { return; } // failed write already rolled back
  try {
    if (prevTeam !== undefined && prevTeam !== null) {
      await assignEmployee(employeeId, prevTeam, dateStr, prevDetail || undefined);
    } else {
      var key = dateStr + '_' + employeeId;
      delete dailyAssignments[key];
      delete dailyAssignmentDetails[key];
      saveDailyAssignments();
      if (window.PentaAssignments) await window.PentaAssignments.unassign(dateStr, 'OFF', employeeId);
    }
    try { renderTeamManager(); } catch (e) {}
    try { recalcTeamTimes(getEmployeeTeam(employeeId, dateStr), dateStr); } catch (e) {}
    try { _refreshCalIfActive(); } catch (e) {}
    try { _hrsMaybeRefreshForDate(dateStr); } catch (e) {}
    if (typeof showToast === 'function') showToast('Undone', 'success');
  } catch (e) {
    console.warn('[undoDayOff] failed', e);
    if (typeof showToast === 'function') showToast('Undo did not save: ' + (e && e.message ? e.message : 'unknown error'), 'error');
  }
}

function openDayOffPicker(employeeId, dateStr) {""", "helpers")

save(c)
print('do01 applied')
