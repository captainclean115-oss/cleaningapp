#!/usr/bin/env python3
"""Tom 2026-12-13: moving Amy Hammock to 9am stretched the next clean
(Andy McGlynn) to 11:00-3:05. recalcTeamTimes shifted each later clean's
START but never its END, so every cascaded clean got longer or shorter
(getJobDurationMins reads end - start). Now each clean's length is
captured before the cascade and kept: start moves, end moves with it.
The first pass also uses the real road leg when one is cached
(PentaDriveLegs.peek) instead of a flat 15 minutes."""
import os, sys
sys.path.insert(0, os.path.dirname(__file__))
from _apply_edits import load, save, replace_once
c = load()

c = replace_once(c,
"""  // Find the moved job's index — only adjust jobs AFTER it
  var startIdx = 0;""",
"""  // Each clean keeps its own length through the cascade (Tom 2026-12-13):
  // capture it BEFORE any start moves, then move the end with the start.
  var _rtDur = {};
  teamJobs.forEach(function(tj) { _rtDur[tj.id] = getJobDurationMins(tj); });
  function _rtHHMM(m) { return String(Math.floor(m/60)).padStart(2,'0') + ':' + String(m%60).padStart(2,'0'); }
  function _rtSetStart(job, startMin) {
    job.time = _rtHHMM(startMin);
    if (job.endTime) job.endTime = _rtHHMM(startMin + _rtDur[job.id]);
  }
  function _rtPatch(job) { var p = { time: job.time }; if (job.endTime) p.endTime = job.endTime; return p; }
  function _rtCachedDrive(a, b) {
    var ca = _getJobCoords(a), cb = _getJobCoords(b);
    if (ca && cb && window.PentaDriveLegs) { var l = window.PentaDriveLegs.peek(ca, cb); if (l && !l.est) return l.mins; }
    return null;
  }

  // Find the moved job's index — only adjust jobs AFTER it
  var startIdx = 0;""", "durations")

c = replace_once(c,
"""    var currEnd = (jobStartMins(curr) || 0) + getJobDurationMins(curr);
    var a1 = getClientAddrForJob(curr), a2 = getClientAddrForJob(next);
    var drive = 15; // default
    if (a1 && a2) {
      var cacheKey = getDriveTimeCacheKey(a1, a2);
      if (_driveTimeCache[cacheKey] !== undefined) drive = _driveTimeCache[cacheKey];
    }
    var newStart = currEnd + drive;
    next.time = String(Math.floor(newStart/60)).padStart(2,'0') + ':' + String(newStart%60).padStart(2,'0');
    _touchedSync.push(next);""",
"""    var currEnd = (jobStartMins(curr) || 0) + _rtDur[curr.id];
    var a1 = getClientAddrForJob(curr), a2 = getClientAddrForJob(next);
    var drive = _rtCachedDrive(curr, next);
    if (drive == null) {
      drive = 15; // default
      if (a1 && a2) {
        var cacheKey = getDriveTimeCacheKey(a1, a2);
        if (_driveTimeCache[cacheKey] !== undefined) drive = _driveTimeCache[cacheKey];
      }
    }
    var newStart = currEnd + drive;
    _rtSetStart(next, newStart);
    _touchedSync.push(next);""", "first pass")

c = replace_once(c,
"""    await _pentaJobWrite('update', { id: _touchedSync[_rti].id, patch: { time: _touchedSync[_rti].time } });""",
"""    await _pentaJobWrite('update', { id: _touchedSync[_rti].id, patch: _rtPatch(_touchedSync[_rti]) });""", "first writes")

c = replace_once(c,
"""    var a1b = getClientAddrForJob(teamJobs[m]), a2b = getClientAddrForJob(teamJobs[m+1]);
    if (a1b && a2b && _driveTimeCache[getDriveTimeCacheKey(a1b, a2b)] === undefined) {""",
"""    var a1b = getClientAddrForJob(teamJobs[m]), a2b = getClientAddrForJob(teamJobs[m+1]);
    if (_rtCachedDrive(teamJobs[m], teamJobs[m+1]) != null) continue;
    if (a1b && a2b && _driveTimeCache[getDriveTimeCacheKey(a1b, a2b)] === undefined) {""", "async check")

c = replace_once(c,
"""        _touchedAsync.forEach(function(j) {
          _pentaJobWrite('update', { id: j.id, patch: { time: j.time } });
        });""",
"""        _touchedAsync.forEach(function(j) {
          _pentaJobWrite('update', { id: j.id, patch: _rtPatch(j) });
        });""", "async writes")

c = replace_once(c,
"""      var cEnd = (jobStartMins(c) || 0) + getJobDurationMins(c);""",
"""      var cEnd = (jobStartMins(c) || 0) + _rtDur[c.id];""", "async end")
c = replace_once(c,
"""        var ns2 = cEnd + dr;
        n.time = String(Math.floor(ns2/60)).padStart(2,'0') + ':' + String(ns2%60).padStart(2,'0');""",
"""        var ns2 = cEnd + dr;
        _rtSetStart(n, ns2);""", "async set")
c = replace_once(c,
"""        var ns = cEnd + 15;
        n.time = String(Math.floor(ns/60)).padStart(2,'0') + ':' + String(ns%60).padStart(2,'0');""",
"""        var ns = cEnd + 15;
        _rtSetStart(n, ns);""", "async set 2")
save(c)
print("ok")

# Same bug in Claire's move_clean and the job-card nudge: start moved, end didn't.
c = load()
c = replace_once(c,
"""    if (toTime) { job2.time = toTime; job2.flexible = false; _movePatch.time = toTime; _movePatch.flexible = false; }""",
"""    if (toTime) {
      // Keep the clean's length: the end moves with the start.
      var _mcDur = getJobDurationMins(job2);
      job2.time = toTime; job2.flexible = false; _movePatch.time = toTime; _movePatch.flexible = false;
      if (job2.endTime) { var _mcS = jobStartMins(job2) + _mcDur; job2.endTime = String(Math.floor(_mcS/60)).padStart(2,'0') + ':' + String(_mcS%60).padStart(2,'0'); _movePatch.endTime = job2.endTime; }
    }""", "claire move")
c = replace_once(c,
"""  j.time = _nudgeTime;
  j.flexible = false;
  saveJobs();
  await _pentaJobWrite('update', { id: jobId, patch: { time: j.time, flexible: j.flexible } });""",
"""  var _ndDur = getJobDurationMins(j);   // keep the clean's length
  j.time = _nudgeTime;
  j.flexible = false;
  var _ndPatch = { time: j.time, flexible: j.flexible };
  if (j.endTime) { var _ndE = jobStartMins(j) + _ndDur; j.endTime = String(Math.floor(_ndE/60)).padStart(2,'0') + ':' + String(_ndE%60).padStart(2,'0'); _ndPatch.endTime = j.endTime; }
  saveJobs();
  await _pentaJobWrite('update', { id: jobId, patch: _ndPatch });""", "nudge")
save(c)
