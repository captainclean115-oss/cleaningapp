#!/usr/bin/env python3
"""Move safeguard, part 2 (Tom 2026-12-12: "There are multiple ways to
change a customer's scheduled clean"). Covers every other path:
  - the +/-15 min buttons on the job card (nudgeJobTime)
  - Claire's move_clean
  - coverage-form moves (_executeFormSuggestion type 'move')
  - client profile team change going forward (reassignClientTeamGoingForward)
  - times Penta shifts on its own (recalcTeamTimes cascade after a move or
    crew change): heads-up sheet for clients pushed out of their window or
    already told the old time, each with "Text her the new time"."""
import os, subprocess, sys
sys.path.insert(0, os.path.dirname(__file__))
from _apply_edits import load, save, replace_once

here = os.path.dirname(__file__)
NEW = open(os.path.join(here, 'move_guard.js'), encoding='utf-8').read()
OLD = subprocess.check_output(['git', 'show', 'HEAD:tools/move_guard.js'], cwd=os.path.join(here, '..')).decode('utf-8')
c = load()
c = replace_once(c, OLD, NEW, "refresh module")

# ---- +/-15 buttons ----
c = replace_once(c,
"""  var newM = startM + deltaMins;
  if (newM < 0) newM = 0;
  if (newM > 23*60+45) newM = 23*60+45;
  j.time = String(Math.floor(newM/60)).padStart(2,'0') + ':' + String(newM%60).padStart(2,'0');
  j.flexible = false;
  saveJobs();
""",
"""  var newM = startM + deltaMins;
  if (newM < 0) newM = 0;
  if (newM > 23*60+45) newM = 23*60+45;
  var _nudgeTime = String(Math.floor(newM/60)).padStart(2,'0') + ':' + String(newM%60).padStart(2,'0');
  // Move safeguard: only speaks up the first time a nudge leaves her window
  // (or crosses a notice), so repeated taps don't nag.
  if (typeof window !== 'undefined' && window.PentaMoveGuard) {
    var _nRes = await window.PentaMoveGuard.review(Object.assign({}, j, { time: _nudgeTime }), { team: j.team, time: j.time, date: j.date }, { onlyNew: true });
    if (_nRes.action === 'cancel') return;
    if (_nRes.action === 'apply' && _nRes.patch) {
      if (_nRes.patch.date || _nRes.patch.team) {
        var _oldTeam = j.team, _oldDate = j.date;
        Object.assign(j, _nRes.patch); j.flexible = false;
        saveJobs();
        await _pentaJobWrite('update', { id: jobId, patch: Object.assign({ flexible: false }, _nRes.patch) });
        try { closeCalJobCard(); } catch (e) {}
        recalcTeamTimes(j.team, j.date, j.id);
        if (_oldTeam !== j.team || _oldDate !== j.date) recalcTeamTimes(_oldTeam, _oldDate, null);
        return;
      }
      if (_nRes.patch.time) { _nudgeTime = _nRes.patch.time; newM = jobStartMins({ time: _nudgeTime }); }
    }
  }
  j.time = _nudgeTime;
  j.flexible = false;
  saveJobs();
""", "nudge guard")

# ---- Claire move_clean ----
c = replace_once(c,
"""    var _movePatch = {};
    if (toDate) { job2.date = toDate; _movePatch.date = toDate; }
""",
"""    var _movePatch = {};
    if (typeof window !== 'undefined' && window.PentaMoveGuard && (toDate || toTime || toTeam)) {
      var _cgProposed = Object.assign({}, job2, toDate ? { date: toDate } : {}, toTime ? { time: toTime } : {}, toTeam ? { team: toTeam } : {});
      var _cgRes = await window.PentaMoveGuard.review(_cgProposed, { team: job2.team, time: job2.time, date: _normDate(job2.date) });
      if (_cgRes.action === 'cancel') {
        var _cgMsg = 'Okay, I left ' + client3.fn + ' ' + client3.ln + '\\'s ' + foundDayL + ' clean where it was.';
        _claireLastToolResult = _cgMsg + ' Not moved.';
        claireReply(_cgMsg);
        return;
      }
      if (_cgRes.action === 'apply' && _cgRes.patch) {
        if (_cgRes.patch.date) toDate = _cgRes.patch.date;
        if (_cgRes.patch.time) toTime = _cgRes.patch.time;
        if (_cgRes.patch.team) toTeam = _cgRes.patch.team;
      }
    }
    if (toDate) { job2.date = toDate; _movePatch.date = toDate; }
""", "claire guard")

# ---- coverage-form moves ----
c = replace_once(c,
"""      var movedCount = 0;
      var movedSummary = [];
      // Sprint 10 Phase 3d: collect touched jobs for parallel dual-write.
      var _touchedFormMove = [];
""",
"""      if (typeof window !== 'undefined' && window.PentaMoveGuard) {
        var _fgItems = [];
        payload.moves.forEach(function(mv) {
          var fj = jobs.find(function(x){ return x.id === mv.job_id; });
          if (fj) _fgItems.push({ job: Object.assign({}, fj, { team: mv.to_team }), orig: { team: fj.team, time: fj.time, date: fj.date } });
        });
        var _fgRes = await window.PentaMoveGuard.reviewBatch(_fgItems, 'Check these coverage moves');
        if (_fgRes.action === 'cancel') return { ok: false, error: 'Cancelled -- nothing was moved.' };
      }
      var movedCount = 0;
      var movedSummary = [];
      // Sprint 10 Phase 3d: collect touched jobs for parallel dual-write.
      var _touchedFormMove = [];
""", "form guard")

# ---- client profile team change going forward ----
c = replace_once(c,
"""  if (!c) throw new Error('reassignClientTeamGoingForward: client not found');
  PentaClients.setField(clientId, 'team', newTeam);
  var today = new Date().toISOString().split('T')[0];
""",
"""  if (!c) throw new Error('reassignClientTeamGoingForward: client not found');
  var today = new Date().toISOString().split('T')[0];
  if (typeof window !== 'undefined' && window.PentaMoveGuard) {
    var _rgItems = jobs.filter(function(j) { return j.clientId === c.id && j.date >= today && j.autoGenerated && j.team !== newTeam && !j.cancelled; })
      .map(function(j) { return { job: Object.assign({}, j, { team: newTeam }), orig: { team: j.team, time: j.time, date: j.date } }; });
    if (_rgItems.length) {
      var _rgRes = await window.PentaMoveGuard.reviewBatch(_rgItems, 'Change ' + c.fn + '\\'s team to ' + newTeam + '?');
      if (_rgRes.action === 'cancel') {
        try { if (typeof showToast === 'function') showToast('Team not changed'); } catch (e) {}
        return { touchedCount: 0, cancelled: true };
      }
    }
  }
  PentaClients.setField(clientId, 'team', newTeam);
""", "reassign guard")

# ---- times Penta shifts on its own ----
c = replace_once(c,
"""  var _touchedSync = [];
  for (var k = startIdx; k < teamJobs.length - 1; k++) {
""",
"""  var _touchedSync = [];
  // Move safeguard: remember each later client's time so we can warn about
  // the ones the cascade pushes out of their window / past a notice.
  var _mgShiftOrig = {};
  for (var _mgk = startIdx; _mgk < teamJobs.length; _mgk++) {
    if (teamJobs[_mgk].id !== movedJobId) _mgShiftOrig[teamJobs[_mgk].id] = teamJobs[_mgk].time;
  }
  function _mgAfterShift() {
    try {
      if (typeof window === 'undefined' || !window.PentaMoveGuard || !window.PentaMoveGuard.afterShift) return;
      var items = teamJobs.filter(function(tj) { return _mgShiftOrig[tj.id] && _mgShiftOrig[tj.id] !== tj.time; })
        .map(function(tj) { return { job: tj, origTime: _mgShiftOrig[tj.id] }; });
      if (items.length) window.PentaMoveGuard.afterShift(items);
    } catch (e) {}
  }
  for (var k = startIdx; k < teamJobs.length - 1; k++) {
""", "cascade snapshot")

c = replace_once(c,
"""        _touchedAsync.forEach(function(j) {
          _pentaJobWrite('update', { id: j.id, patch: { time: j.time } });
        });
        renderCal();
        return;
""",
"""        _touchedAsync.forEach(function(j) {
          _pentaJobWrite('update', { id: j.id, patch: { time: j.time } });
        });
        renderCal();
        _mgAfterShift();
        return;
""", "cascade warn async")

c = replace_once(c,
"""    asyncPass();
  }
}

// ── SCHEDULE MAP ──""",
"""    asyncPass();
  } else {
    _mgAfterShift();
  }
}

// ── SCHEDULE MAP ──""", "cascade warn sync")

save(c)
print("ok")
