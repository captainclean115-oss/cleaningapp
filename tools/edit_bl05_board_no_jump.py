#!/usr/bin/env python3
"""Tom 2026-12-12: schedule board is jumpy and slow to load.

1. renderCal snapped the timeline back to 9am on EVERY redraw. Redraws
   happen whenever any job changes on any device (realtime mirror), so
   the board jumped while Tom was looking at it. Now a redraw of the
   same day keeps the current scroll position; 9am only on a new day.
2. Live GPS overlay: remember the last GPS result (per day) so a redraw
   or reopen paints houses in place immediately instead of hopping when
   the GPS arrives; Geotab calls run in parallel; the first fetch waits
   a moment so it doesn't compete with the board loading; the 2-minute
   refresh only repaints when something actually changed."""
import os, sys
sys.path.insert(0, os.path.dirname(__file__))
from _apply_edits import load, save, replace_once

c = load()

# ---- 1. keep scroll on same-day redraws ----
c = replace_once(c,
"""    document.getElementById('cal-body').innerHTML = stripHtml + bodyHtml;
    // Live GPS overlay""",
"""    // Keep where Tom is scrolled when the SAME day is redrawn (realtime
    // job changes redraw the board often); snap to 9am only on a new day.
    var _prevTlEl = document.getElementById('tl-main-scroll');
    var _prevStripEl = document.getElementById('cal-week-strip');
    var _sameDayRedraw = window._calLastRenderedDay === dateKey(calDate);
    var _keepTlScroll = (_sameDayRedraw && _prevTlEl) ? _prevTlEl.scrollLeft : null;
    var _keepStripScroll = (_sameDayRedraw && _prevStripEl) ? _prevStripEl.scrollLeft : null;
    window._calLastRenderedDay = dateKey(calDate);
    document.getElementById('cal-body').innerHTML = stripHtml + bodyHtml;
    if (_keepTlScroll !== null) { var _newTl = document.getElementById('tl-main-scroll'); if (_newTl) _newTl.scrollLeft = _keepTlScroll; }
    if (_keepStripScroll !== null) { var _newStrip = document.getElementById('cal-week-strip'); if (_newStrip) _newStrip.scrollLeft = _keepStripScroll; }
    // Live GPS overlay""", "capture/restore scroll")

c = replace_once(c,
"""    function scrollTimeline() {
      var strip = document.getElementById('cal-week-strip');""",
"""    function scrollTimeline() {
      if (_keepTlScroll !== null) {
        // Same-day redraw: stay put (re-apply in case layout shifted).
        var _tlK = document.getElementById('tl-main-scroll');
        if (_tlK) _tlK.scrollLeft = _keepTlScroll;
        var _stK = document.getElementById('cal-week-strip');
        if (_stK && _keepStripScroll !== null) _stK.scrollLeft = _keepStripScroll;
        return;
      }
      var strip = document.getElementById('cal-week-strip');""", "scrollTimeline keeps position")

# ---- 2. overlay: parallel fetch ----
c = replace_once(c,
"""    var devices = await _geotabCall('Get', { typeName: 'Device', resultsLimit: 50 });
    var statuses = await _geotabCall('Get', { typeName: 'DeviceStatusInfo', resultsLimit: 100 });
    var statusMap = {};
    (statuses || []).forEach(function (s) { if (s && s.device) statusMap[s.device.id] = s; });
    var p = _bizTodayParts(tz());
    var from = _bizWallClockToUtc(p.y, p.m, p.d, 0, 0, 0, tz());
    var trips = await _geotabCall('Get', { typeName: 'Trip', search: { fromDate: from.toISOString(), toDate: now.toISOString(), includeOverlappedTrips: true }, resultsLimit: 500 });
""",
"""    var p = _bizTodayParts(tz());
    var from = _bizWallClockToUtc(p.y, p.m, p.d, 0, 0, 0, tz());
    var got = await Promise.all([
      _geotabCall('Get', { typeName: 'Device', resultsLimit: 50 }),
      _geotabCall('Get', { typeName: 'DeviceStatusInfo', resultsLimit: 100 }),
      _geotabCall('Get', { typeName: 'Trip', search: { fromDate: from.toISOString(), toDate: now.toISOString(), includeOverlappedTrips: true }, resultsLimit: 500 })
    ]);
    var devices = got[0], statuses = got[1], trips = got[2];
    var statusMap = {};
    (statuses || []).forEach(function (s) { if (s && s.device) statusMap[s.device.id] = s; });
""", "parallel geotab calls")

# ---- overlay: remember last result per day ----
c = replace_once(c,
"""  var cache = null;                // { at, dayKey, teams: {team: info} }
""",
"""  var cache = null;                // { at, dayKey, teams: {team: info} }
  var STORE_KEY = 'penta_board_live_v1';
  var DATE_FIELDS = ['hereInTime', 'lastContact', 'stoppedSince'];
  function saveStore(c) {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(c)); } catch (e) {}
  }
  function loadStore() {
    try {
      var c = JSON.parse(localStorage.getItem(STORE_KEY) || 'null');
      if (!c || !c.teams) return null;
      Object.keys(c.teams).forEach(function (t) {
        var i = c.teams[t];
        DATE_FIELDS.forEach(function (f) { if (i[f]) i[f] = new Date(i[f]); });
        Object.keys(i.left || {}).forEach(function (j) {
          var l = i.left[j];
          if (l.inTime) l.inTime = new Date(l.inTime);
          if (l.outTime) l.outTime = new Date(l.outTime);
        });
      });
      return c;
    } catch (e) { return null; }
  }
  function signature(c) { try { return JSON.stringify(c && c.teams); } catch (e) { return String(Math.random()); } }
  var lastPaintedSig = null;
  var firstFetchTimer = null;
""", "store helpers")

c = replace_once(c,
"""    inFlight = fetchAll().then(function (c) { cache = c; return c; }).catch(function (e) {""",
"""    inFlight = fetchAll().then(function (c) { cache = c; saveStore(c); return c; }).catch(function (e) {""",
"save after fetch")

c = replace_once(c,
"""  function tick() {
    if (document.hidden || !boardShowsToday() || !document.getElementById('tl-main-scroll')) return;
    refresh(true).then(paint);
  }

  function afterRender() {
    if (!canUse() || !boardShowsToday()) return;
    if (cache && cache.dayKey === todayKey()) paint();
    refresh(false).then(paint);
    if (!timer) timer = setInterval(tick, TICK_MS);
  }
""",
"""  // Repaint only when the GPS picture actually changed.
  function paintIfChanged() {
    var sig = signature(cache);
    if (sig === lastPaintedSig) return;
    paint();
    lastPaintedSig = sig;
  }

  function tick() {
    if (document.hidden || !boardShowsToday() || !document.getElementById('tl-main-scroll')) return;
    refresh(true).then(paintIfChanged);
  }

  function afterRender() {
    if (!canUse() || !boardShowsToday()) return;
    if (!cache) { var stored = loadStore(); if (stored && stored.dayKey === todayKey()) cache = stored; }
    // The board was just rebuilt: put houses + cars back right away, in
    // the same frame, so nothing hops.
    if (cache && cache.dayKey === todayKey()) { paint(); lastPaintedSig = signature(cache); }
    var fresh = cache && cache.dayKey === todayKey() && Date.now() - cache.at < REFRESH_MS;
    if (!fresh && !firstFetchTimer && !inFlight) {
      // Let the board finish loading before hitting the GPS service.
      firstFetchTimer = setTimeout(function () {
        firstFetchTimer = null;
        refresh(false).then(function () { if (boardShowsToday()) paintIfChanged(); });
      }, 1500);
    }
    if (!timer) timer = setInterval(tick, TICK_MS);
  }
""", "afterRender: instant paint, delayed fetch, change-only repaint")

save(c)
s = c.index('window.PentaBoardLive = (function () {'); e = c.index('function renderCal() {', s)
p = os.path.join(os.path.dirname(__file__), 'board_live_gps.js')
hdr = open(p, encoding='utf-8').read()
open(p, 'w', encoding='utf-8').write(hdr[:hdr.index('window.PentaBoardLive = (function () {')] + c[s:e])
print("ok")

# Follow-up applied in the same PR: only keep scroll when the old board
# was actually on screen (a hidden element reports scrollLeft 0):
#   _sameDayRedraw = ... && !!(_prevTlEl && _prevTlEl.offsetParent !== null)
