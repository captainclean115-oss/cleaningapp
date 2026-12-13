#!/usr/bin/env python3
"""Move safeguard (Tom 2026-12-12): warn before a move breaks a client's
preferred team/time/day or changes a time she was already told; offer
Move anyway / Cancel / suggestions / Ask her by text first.
Hooked into the board drag-drop and the Edit Job form."""
import os, sys
sys.path.insert(0, os.path.dirname(__file__))
from _apply_edits import load, save, replace_once

MODULE = open(os.path.join(os.path.dirname(__file__), 'move_guard.js'), encoding='utf-8').read()
c = load()

c = replace_once(c, "async function saveJob() {\n", MODULE + "async function saveJob() {\n", "insert module")

# ---- drag-drop ----
c = replace_once(c,
"  var _dragOrigEndTime = _dragJob.endTime;\n",
"  var _dragOrigEndTime = _dragJob.endTime;\n"
"  var _dragOrigTeam = _dragJob.team;\n"
"  var _dragOrigFlex = _dragJob.flexible;\n",
"capture original team/flex")

c = replace_once(c,
"""  if (newTeam) _dragJob.team = newTeam;

  var _movedTeam = _dragJob.team;
""",
"""  if (newTeam) _dragJob.team = newTeam;

  // Move safeguard: check the client's preferences / notices before saving.
  if (window.PentaMoveGuard && (_dragJob.team !== _dragOrigTeam || _dragJob.time !== _dragOrigTime)) {
    var _gJob = _dragJob;
    if (_dragClone) { _dragClone.remove(); _dragClone = null; }
    if (_dragEl) _dragEl.style.opacity = '';
    var _gDecision = await window.PentaMoveGuard.review(_gJob, { team: _dragOrigTeam, time: _dragOrigTime, date: _gJob.date });
    _dragJob = _gJob;
    if (_gDecision.action === 'cancel') {
      _gJob.team = _dragOrigTeam; _gJob.time = _dragOrigTime; _gJob.endTime = _dragOrigEndTime; _gJob.flexible = _dragOrigFlex;
      document.querySelectorAll('[data-drag-team]').forEach(function(r){ r.style.background = 'var(--surface2)'; });
      _dragActive = false; _dragJob = null; _dragEl = null; _dragSnappedMins = null;
      renderCal();
      return;
    }
    if (_gDecision.action === 'apply' && _gDecision.patch) {
      var _gp = _gDecision.patch;
      if (_gp.time && _dragOrigEndTime && _dragOrigTime) {
        var _gDur = (parseInt(_dragOrigEndTime.split(':')[0])*60 + parseInt(_dragOrigEndTime.split(':')[1])) - (parseInt(_dragOrigTime.split(':')[0])*60 + parseInt(_dragOrigTime.split(':')[1]));
        if (_gDur > 0) { var _gEnd = (parseInt(_gp.time.split(':')[0])*60 + parseInt(_gp.time.split(':')[1])) + _gDur; _gJob.endTime = String(Math.floor(_gEnd/60)%24).padStart(2,'0') + ':' + String(_gEnd%60).padStart(2,'0'); }
      }
      Object.assign(_gJob, _gp);
    }
  }

  var _movedTeam = _dragJob.team;
""", "drag hook")

c = replace_once(c,
"""  await _pentaJobWrite('update', {
    id: _movedId,
    patch: { team: _movedTeam, time: _movedTime, endTime: _movedEndTime, flexible: _movedFlex }
  });
""",
"""  await _pentaJobWrite('update', {
    id: _movedId,
    patch: { team: _movedTeam, time: _movedTime, endTime: _movedEndTime, flexible: _movedFlex, date: _movedDate }
  });
""", "drag write includes date (suggestion can move the day)")

# ---- Edit Job form ----
c = replace_once(c,
"""  if (editingJob) {
    const oldDate = editingJob.date;
""",
"""  var _guardPatch = null;
  if (editingJob && typeof window !== 'undefined' && window.PentaMoveGuard && (editingJob.date !== date || editingJob.team !== team || (!flex && editingJob.time !== time))) {
    var _gProposed = Object.assign({}, editingJob, { date: date, team: team, time: time, flexible: flex, clientId: clientId || editingJob.clientId });
    var _gRes = await window.PentaMoveGuard.review(_gProposed, { team: editingJob.team, time: editingJob.time, date: editingJob.date });
    if (_gRes.action === 'cancel') return; // keep the form open, nothing saved
    if (_gRes.action === 'apply') _guardPatch = _gRes.patch;
  }
  if (editingJob) {
    const oldDate = editingJob.date;
""", "edit form hook")

c = replace_once(c,
"""    editingJob.price = jobPrice || null;
""",
"""    editingJob.price = jobPrice || null;
    if (_guardPatch) Object.assign(editingJob, _guardPatch);
""", "edit form applies suggestion")
save(c)
print("ok")

# Follow-up in the same PR: after saving, the Edit Job form navigates to
# the suggestion's date when a suggestion moved the day:
#   const [yr, mo, dy] = ((_guardPatch && _guardPatch.date) || date).split('-');
