#!/usr/bin/env python3
"""Tom 2026-12-11 (IMG_1121):
1. A finished (or in-progress) house moves on the timeline to when the
   van actually got there and left, not the scheduled slot. Display only.
2. When a team borrows another team's van for the day (one-day override),
   the van's usual team no longer also claims it -- before, both B1 and
   S3 showed the same van."""
import os, sys
sys.path.insert(0, os.path.dirname(__file__))
from _apply_edits import load, save, replace_once

c = load()

# analyzeTeam: remember when they got to the current house.
c = replace_once(c,
"""    var left = {}, hereJobId = null;
    visits.forEach(function (v) {
      if (v.here) hereJobId = v.jobId;
""",
"""    var left = {}, hereJobId = null, hereInTime = null;
    visits.forEach(function (v) {
      if (v.here) { hereJobId = v.jobId; hereInTime = v.inTime; }
""", "hereInTime capture")
c = replace_once(c,
"""      team: team, left: left, hereJobId: moving ? null : hereJobId,
""",
"""      team: team, left: left, hereJobId: moving ? null : hereJobId, hereInTime: moving ? null : hereInTime,
""", "hereInTime return")

# fetchAll: a one-day override wins the van; its usual team lets go.
c = replace_once(c,
"""    var map = await _resolveTeamDeviceMap(devices || [], teamNames, now);
""",
"""    var map = await _resolveTeamDeviceMap(devices || [], teamNames, now);
    var borrowed = {};
    teamNames.forEach(function (t) { var r = map[t]; if (r && r.device && r.isOverride) borrowed[String(r.device.id)] = t; });
    teamNames.forEach(function (t) {
      var r = map[t];
      if (r && r.device && !r.isOverride && borrowed[String(r.device.id)] && borrowed[String(r.device.id)] !== t) map[t] = null;
    });
""", "override wins the van")

# Helpers: minutes since midnight in the business timezone -> board x.
c = replace_once(c,
"""  function blockFor(jobId) { return document.getElementById('sqjob_' + String(jobId).replace(/['"]/g, '')); }
""",
"""  function blockFor(jobId) { return document.getElementById('sqjob_' + String(jobId).replace(/['"]/g, '')); }

  // Board geometry (renderCal day timeline): 7a start, 1.5px per minute.
  var TL_START_MIN = 7 * 60, TL_END_MIN = 21 * 60, PX_PER_MIN = 1.5, MIN_BLOCK_PX = 56;
  function minsOfDay(d) {
    var p = new Intl.DateTimeFormat('en-US', { timeZone: tz(), hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d);
    var h = 0, m = 0;
    p.forEach(function (x) { if (x.type === 'hour') h = parseInt(x.value, 10); if (x.type === 'minute') m = parseInt(x.value, 10); });
    return h * 60 + m;
  }
  // Move a block to the van's real arrive/leave times. Pure display.
  function placeAtGps(el, inTime, outTime) {
    if (!el || !inTime) return;
    var a = Math.max(TL_START_MIN, Math.min(TL_END_MIN, minsOfDay(inTime)));
    var b = outTime ? Math.max(a, Math.min(TL_END_MIN, minsOfDay(outTime))) : null;
    var left = (a - TL_START_MIN) * PX_PER_MIN;
    var width = b !== null ? Math.max((b - a) * PX_PER_MIN, MIN_BLOCK_PX) : parseFloat(el.style.width) || MIN_BLOCK_PX;
    var maxW = (TL_END_MIN - TL_START_MIN) * PX_PER_MIN - left;
    el.style.left = left + 'px';
    el.style.width = Math.min(width, maxW) + 'px';
  }
""", "geometry helpers")

c = replace_once(c,
"""          if (tl) { tl.textContent = gpsTxt; tl.classList.add('board-live-gps-time'); tl.title = 'Actual times from the van GPS (arrived – left)'; }
        }
        if (info.hereJobId === j.id) el.classList.add('board-live-here');
""",
"""          if (tl) { tl.textContent = gpsTxt; tl.classList.add('board-live-gps-time'); tl.title = 'Actual times from the van GPS (arrived – left)'; }
          placeAtGps(el, l.inTime, l.outTime);
        }
        if (info.hereJobId === j.id) {
          el.classList.add('board-live-here');
          placeAtGps(el, info.hereInTime, null);
          var tlh = el.querySelector('.sqjob-time');
          if (tlh && info.hereInTime) { tlh.textContent = '▶ Arrived ' + fmtTime(info.hereInTime); tlh.classList.add('board-live-gps-time'); }
        }
""", "reposition finished + current houses")

# Drive-time tags were placed for the scheduled slots; drop them on rows we moved.
c = replace_once(c,
"""      // Where the car goes.
      var x = null, hereIdx = -1;
""",
"""      if (Object.keys(info.left).length || info.hereJobId) row.querySelectorAll('.drive-tag').forEach(function (t) { t.remove(); });
      // Where the car goes.
      var x = null, hereIdx = -1;
""", "drop stale drive tags")

c = replace_once(c,
"""      + '#cal-body .board-live-left .board-live-gps-time{color:#15803d!important;font-weight:700}'
""",
"""      + '#cal-body .board-live-left .board-live-gps-time{color:#15803d!important;font-weight:700}'
      + '#cal-body .board-live-here .board-live-gps-time{color:#15803d!important;font-weight:700}'
""", "here time style")
save(c)

# keep standalone copy in sync
src = c
s = src.index('window.PentaBoardLive = (function () {'); e = src.index('function renderCal() {', s)
p = os.path.join(os.path.dirname(__file__), 'board_live_gps.js')
hdr = open(p, encoding='utf-8').read()
open(p, 'w', encoding='utf-8').write(hdr[:hdr.index('window.PentaBoardLive = (function () {')] + src[s:e])
print("ok")
