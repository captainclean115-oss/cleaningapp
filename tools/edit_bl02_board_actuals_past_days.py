#!/usr/bin/env python3
"""Board actual times (Tom 2026-12-17): "when a team arrives and leaves a
house, the board should change from scheduled time to actual time."
Today already did that live. Now any PAST day on the day board does too:
each house the van parked at moves to its real arrive-leave times and
shows "✓ 9:05a – 11:40a" (same matching as today). No van icon on past
days. Display only -- never writes jobs."""
import sys
sys.path.insert(0, 'tools')
from _apply_edits import load, save, replace_once

c = load()
s = c.index('// ═══ Schedule board live GPS (Tom 2026-12-11)')
e = c.index('\nfunction renderCal() {', s)
m = c[s:e]

def r(old, new, label):
    global m
    m = replace_once(m, old, new, label)

r("""// Read-only overlay on the day timeline, TODAY only:""",
"""// Read-only overlay on the day timeline. TODAY (live) and any PAST day
// (bl02: houses move to the van's real arrive-leave times; no van icon):""", 'doc')

r("""  var cache = null;                // { at, dayKey, teams: {team: info} }""",
"""  var cache = null;                // TODAY: { at, dayKey, teams: {team: info} }
  var pastCache = {};              // bl02: past days, by date key (fetched once)
  var pastInFlight = {};""", 'pastcache')

r("""  function teamJobsToday(team) {
    var k = todayKey();
    return""",
"""  function teamJobsToday(team) { return teamJobsOn(team, todayKey()); }
  function teamJobsOn(team, k) {
    return""", 'teamjobs')

# Past-day fetch: that day's trips, that day's van assignments, no live status.
r("""  function refresh(force) {""",
"""  // bl02: one past day, fetched once. "now" = end of that day, no status
  // (so no "here", no van icon) -- only the houses they arrived at and left.
  async function fetchDay(dk) {
    var p = dk.split('-').map(Number);
    var from = _bizWallClockToUtc(p[0], p[1], p[2], 0, 0, 0, tz());
    var to = _bizWallClockToUtc(p[0], p[1], p[2], 23, 59, 59, tz());
    var got = await Promise.all([
      _geotabCall('Get', { typeName: 'Device', resultsLimit: 50 }),
      _geotabCall('Get', { typeName: 'Trip', search: { fromDate: from.toISOString(), toDate: to.toISOString(), includeOverlappedTrips: true }, resultsLimit: 500 })
    ]);
    var devices = got[0], trips = got[1];
    var byDevice = {};
    (trips || []).forEach(function (t) { var id = t.device && t.device.id; if (!id) return; (byDevice[id] = byDevice[id] || []).push(t); });
    var teamNames = _pentaTeamNames();
    var day = new Date(p[0], p[1] - 1, p[2], 12, 0, 0);
    var map = await _resolveTeamDeviceMap(devices || [], teamNames, day);
    var borrowed = {};
    teamNames.forEach(function (t) { var r = map[t]; if (r && r.device && r.isOverride) borrowed[String(r.device.id)] = t; });
    teamNames.forEach(function (t) {
      var r = map[t];
      if (r && r.device && !r.isOverride && borrowed[String(r.device.id)] && borrowed[String(r.device.id)] !== t) map[t] = null;
    });
    var teams = {};
    teamNames.forEach(function (team) {
      var r = map[team];
      if (!r || !r.device) return;
      var dt = (byDevice[r.device.id] || []).slice().sort(function (a, b) { return new Date(a.start) - new Date(b.start); });
      var stopList = dt.length ? _buildGpsStopList(dt, team, day, true) : [];
      var info = analyzeTeam(team, stopList, null, teamJobsOn(team, dk), to, matchStopToClientGeo);
      teams[team] = { left: info.left, hereJobId: null };
    });
    return { at: Date.now(), dayKey: dk, teams: teams, past: true };
  }
  function loadPast(dk) {
    if (pastCache[dk]) return Promise.resolve(pastCache[dk]);
    if (pastInFlight[dk]) return pastInFlight[dk];
    pastInFlight[dk] = fetchDay(dk).then(function (c) { pastCache[dk] = c; return c; }).catch(function (e) {
      console.warn('[PentaBoardLive] past-day GPS load failed', e);
      if (e && /not configured|integration|no active session/i.test(e.message || '')) disabledUntil = Date.now() + 10 * 60 * 1000;
      return null;
    }).finally(function () { delete pastInFlight[dk]; });
    return pastInFlight[dk];
  }
  function boardShowsPastDay() {
    return typeof calDate !== 'undefined' && typeof calMode !== 'undefined' && calMode === 'day' && !window.calTeamFilter && dateKey(calDate) < todayKey();
  }
  // Houses only (no van): move each visited house to its real times.
  function paintPast(c) {
    if (!c || !boardShowsPastDay() || dateKey(calDate) !== c.dayKey) return;
    Object.keys(c.teams).forEach(function (team) {
      var info = c.teams[team];
      var any = false;
      teamJobsOn(team, c.dayKey).forEach(function (j) {
        var l = info.left[j.id];
        var el = blockFor(j.id);
        if (!l || !el) return;
        any = true;
        el.classList.add('board-live-left');
        var tl = el.querySelector('.sqjob-time');
        if (tl) { tl.textContent = '✓ ' + (l.inTime ? fmtTime(l.inTime) + ' – ' : 'left ') + fmtTime(l.outTime); tl.classList.add('board-live-gps-time'); tl.title = 'Actual times from the van GPS (arrived – left)'; }
        placeAtGps(el, l.inTime, l.outTime);
      });
      if (any) {
        var row = document.querySelector('#cal-body [data-drag-team="' + team.replace(/"/g, '') + '"]');
        if (row) row.querySelectorAll('.drive-tag').forEach(function (t) { t.remove(); });
      }
    });
  }

  function refresh(force) {""", 'fetchday')

r("""  function afterRender() {
    if (!canUse() || !boardShowsToday()) return;""",
"""  function afterRender() {
    if (canUse() && Date.now() >= disabledUntil && boardShowsPastDay()) {
      var dk = dateKey(calDate);
      if (pastCache[dk]) paintPast(pastCache[dk]);
      else loadPast(dk).then(paintPast);
      return;
    }
    if (!canUse() || !boardShowsToday()) return;""", 'after')

r("""  return { afterRender: afterRender, refresh: refresh, paint: paint, openSheet: openSheet, _analyzeTeam: analyzeTeam };""",
"""  return { afterRender: afterRender, refresh: refresh, paint: paint, openSheet: openSheet, _analyzeTeam: analyzeTeam, _paintPast: paintPast };""", 'exports')

c = c[:s] + m + c[e:]
save(c)
print('ok')
