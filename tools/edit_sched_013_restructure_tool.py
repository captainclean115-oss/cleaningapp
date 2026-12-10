#!/usr/bin/env python3
"""Scheduling Intelligence Engine, Phase 1, Step 8 -- one-time deep
restructure tool.

Looks across a 30-90 day window of jobs and finds clients who are
PERSISTENTLY on the wrong day geographically: on most of their visits
they sit far from the rest of their team's houses that day, while
another weekday (any team, with room under the max-houses rule) has a
typical route much closer to them. For each one it suggests the better
day/team and drafts an outreach text for Tom to send himself.

Suggestion-only. Nothing here writes to the schedule, sends a message,
or touches the CSV-imported schedule (locked through Dec 31, 2026).
Clients with a HARD preferred day are listed separately as locked, never
suggested a move; a HARD preferred team limits suggestions to that team.

Pure analysis core (_pentaRestructureAnalyze) takes its inputs as
arguments so it can be tested without the app. No AI/LLM calls.
"""
import sys
sys.path.insert(0, "tools")
from _apply_edits import apply_edits

ENGINE = r'''
// =====================================================================
// Scheduling Intelligence Engine Phase 1 -- Step 8: deep restructure
// tool. Suggestion-only: never writes jobs, never sends messages.
// =====================================================================
var RESTRUCTURE_DEFAULTS = {
  minOccurrences: 2,        // client must have at least this many visits in the window
  outlierMiles: 8,          // a visit this far from the rest of its team-day is "off-route"
  persistence: 0.75,        // ...on at least this share of the client's visits
  minSavingsMiles: 5,       // suggested day must be at least this much closer
  minSavingsPct: 0.4,       // ...and at least this much closer proportionally
  maxHousesPerTeamDay: 6    // don't suggest a team-day that is already full on average
};
var _RS_DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function _rsMiles(a, b) {
  var R = 3959, toR = Math.PI / 180;
  var dLat = (b.lat - a.lat) * toR, dLng = (b.lng - a.lng) * toR;
  var x = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(a.lat * toR) * Math.cos(b.lat * toR) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return R * 2 * Math.atan2(Math.sqrt(x), Math.sqrt(1 - x));
}
function _rsCentroid(points) {
  if (!points.length) return null;
  var lat = 0, lng = 0;
  points.forEach(function (p) { lat += p.lat; lng += p.lng; });
  return { lat: lat / points.length, lng: lng / points.length };
}
function _rsWeekday(dateStr) {
  var p = String(dateStr).split('-');
  return new Date(+p[0], +p[1] - 1, +p[2]).getDay();
}
function _rsMedian(nums) {
  var s = nums.slice().sort(function (a, b) { return a - b; });
  if (!s.length) return null;
  var m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
function _rsMode(values) {
  var counts = {}, best = null, bestN = 0;
  values.forEach(function (v) { counts[v] = (counts[v] || 0) + 1; if (counts[v] > bestN) { bestN = counts[v]; best = v; } });
  return best;
}
function _rsPrefDayIndex(prefDay) {
  if (!prefDay) return null;
  var s = String(prefDay).trim().toLowerCase().slice(0, 3);
  var i = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'].indexOf(s);
  return i === -1 ? null : i;
}

// jobList: [{id, date:'YYYY-MM-DD', team, clientId, cancelled}]
// getClient(id) -> {id, fn, ln, lat, lng, pref_day, pref_day_is_hard, pref_team, pref_team_is_hard}
function _pentaRestructureAnalyze(jobList, getClient, opts) {
  opts = Object.assign({}, RESTRUCTURE_DEFAULTS, opts || {});
  var from = opts.fromDate, to = opts.toDate;
  var noCoords = {}, pointsByTeamDay = {}, visitsByClient = {};

  (jobList || []).forEach(function (j) {
    if (!j || j.cancelled || !j.team || !j.clientId || !j.date) return;
    if ((from && j.date < from) || (to && j.date > to)) return;
    var c = getClient(j.clientId);
    if (!c) return;
    var lat = Number(c.lat), lng = Number(c.lng);
    if (c.lat == null || c.lng == null || !isFinite(lat) || !isFinite(lng)) { noCoords[j.clientId] = true; return; }
    var key = j.date + '|' + j.team;
    if (!pointsByTeamDay[key]) pointsByTeamDay[key] = [];
    pointsByTeamDay[key].push({ clientId: j.clientId, lat: lat, lng: lng });
    if (!visitsByClient[j.clientId]) visitsByClient[j.clientId] = [];
    visitsByClient[j.clientId].push({ date: j.date, team: j.team, key: key });
  });

  // Typical route per (weekday, team): every point across the window,
  // plus how many houses that team usually has that weekday.
  var typical = {};
  Object.keys(pointsByTeamDay).forEach(function (key) {
    var parts = key.split('|'), wd = _rsWeekday(parts[0]), team = parts[1];
    var tk = wd + '|' + team;
    if (!typical[tk]) typical[tk] = { weekday: wd, team: team, points: [], days: 0, houses: 0 };
    typical[tk].points = typical[tk].points.concat(pointsByTeamDay[key]);
    typical[tk].days += 1;
    typical[tk].houses += pointsByTeamDay[key].length;
  });

  var candidates = [], locked = [], analyzed = 0;
  Object.keys(visitsByClient).forEach(function (clientId) {
    var visits = visitsByClient[clientId];
    if (visits.length < opts.minOccurrences) return;
    var c = getClient(clientId);
    var me = { lat: Number(c.lat), lng: Number(c.lng) };

    var dists = [], outliers = 0;
    visits.forEach(function (v) {
      var others = pointsByTeamDay[v.key].filter(function (p) { return p.clientId !== clientId; });
      var cen = _rsCentroid(others);
      if (!cen) return;
      var d = _rsMiles(me, cen);
      dists.push(d);
      if (d >= opts.outlierMiles) outliers++;
    });
    if (dists.length < opts.minOccurrences) return;
    analyzed++;
    if (outliers / dists.length < opts.persistence) return;

    var curDist = _rsMedian(dists);
    var curWeekday = +_rsMode(visits.map(function (v) { return _rsWeekday(v.date); }));
    var curTeam = _rsMode(visits.map(function (v) { return v.team; }));
    var teamLocked = !!c.pref_team_is_hard && c.pref_team;

    var best = null;
    Object.keys(typical).forEach(function (tk) {
      var t = typical[tk];
      if (t.weekday === curWeekday && t.team === curTeam) return;
      if (t.weekday === 0 || t.weekday === 6) return;              // weekdays only
      if (teamLocked && t.team !== c.pref_team) return;
      if (t.houses / t.days >= opts.maxHousesPerTeamDay) return;   // already full
      var pts = t.points.filter(function (p) { return p.clientId !== clientId; });
      var cen = _rsCentroid(pts);
      if (!cen) return;
      var d = _rsMiles(me, cen);
      if (!best || d < best.dist) best = { weekday: t.weekday, team: t.team, dist: d, avgHouses: t.houses / t.days };
    });
    if (!best) return;
    var saved = curDist - best.dist;
    if (saved < opts.minSavingsMiles || best.dist > curDist * (1 - opts.minSavingsPct)) return;

    var row = {
      clientId: clientId,
      name: ((c.fn || '') + ' ' + (c.ln || '')).trim() || '(unnamed)',
      firstName: (c.fn || '').trim(),
      visits: visits.length,
      offRouteVisits: outliers,
      currentDay: _RS_DAY_NAMES[curWeekday], currentTeam: curTeam,
      currentMiles: Math.round(curDist * 10) / 10,
      suggestedDay: _RS_DAY_NAMES[best.weekday], suggestedTeam: best.team,
      suggestedMiles: Math.round(best.dist * 10) / 10,
      milesSavedPerVisit: Math.round(saved * 10) / 10,
      suggestedTeamAvgHouses: Math.round(best.avgHouses * 10) / 10,
      changesDay: best.weekday !== curWeekday
    };
    var prefDayIdx = _rsPrefDayIndex(c.pref_day);
    if (c.pref_day_is_hard && row.changesDay) {
      row.lockedReason = 'Hard preferred day' + (prefDayIdx != null ? ' (' + _RS_DAY_NAMES[prefDayIdx] + ')' : '');
      locked.push(row);
      return;
    }
    candidates.push(row);
  });

  candidates.sort(function (a, b) { return b.milesSavedPerVisit * b.visits - a.milesSavedPerVisit * a.visits; });
  locked.sort(function (a, b) { return b.milesSavedPerVisit - a.milesSavedPerVisit; });
  return {
    fromDate: from, toDate: to, analyzedClients: analyzed,
    candidates: candidates, locked: locked,
    clientsMissingCoords: Object.keys(noCoords).length
  };
}

// Draft only -- copied by Tom, never sent from here. Arrival window is
// the canonical 2 hours (scheduled time +/- 1 hour).
function _pentaRestructureDraft(row, businessName) {
  var who = row.firstName ? row.firstName : 'there';
  var biz = businessName || 'your cleaning team';
  if (!row.changesDay) return '';
  return 'Hi ' + who + ', it\'s ' + biz + '. We\'re reorganizing our routes so our teams spend less time driving and more time cleaning. '
    + 'Would ' + row.suggestedDay + 's work for your cleanings instead of ' + row.currentDay + 's? '
    + 'Your 2-hour arrival window would stay the same. Just reply YES, or let us know what works best for you. Thank you!';
}

var _restructureLastResult = null;
async function _runRestructureReport() {
  var bodyEl = document.getElementById('schedule-audit-body');
  var subEl = document.getElementById('sa-subtitle');
  // 30-90 day window: use the picked range if it is 30-90 days long,
  // otherwise the last 60 days plus the next 30.
  var fromEl = document.getElementById('sa-from-date'), toEl = document.getElementById('sa-to-date');
  var from = fromEl && fromEl.value, to = toEl && toEl.value;
  var span = (from && to) ? Math.round((_pentaIsoToLocalDate(to) - _pentaIsoToLocalDate(from)) / 86400000) + 1 : 0;
  if (span < 30 || span > 90) {
    var today = new Date();
    from = dateKey(new Date(today.getTime() - 60 * 86400000));
    to = dateKey(new Date(today.getTime() + 29 * 86400000));
  }
  if (bodyEl) bodyEl.innerHTML = '<div style="padding:20px;color:var(--muted);font-size:13px">Analyzing routes…</div>';
  if (subEl) subEl.textContent = 'Restructure: ' + from + ' → ' + to;

  var cfg = {};
  try { cfg = (await _pentaSchedLoadConfig()).config || {}; } catch (e) {}
  var getClient = function (id) {
    return (typeof PentaClients !== 'undefined' && PentaClients.getClient) ? PentaClients.getClient(id) : null;
  };
  var jobList = (typeof jobs !== 'undefined' && Array.isArray(jobs)) ? jobs : [];
  _restructureLastResult = _pentaRestructureAnalyze(jobList, getClient, {
    fromDate: from, toDate: to,
    maxHousesPerTeamDay: cfg.max_houses_per_team_per_day || RESTRUCTURE_DEFAULTS.maxHousesPerTeamDay
  });
  _renderRestructureReport();
}

function _renderRestructureReport() {
  var bodyEl = document.getElementById('schedule-audit-body');
  var r = _restructureLastResult;
  if (!bodyEl || !r) return;
  var esc = (typeof escapeHtml === 'function') ? escapeHtml : function (s) { return String(s == null ? '' : s); };
  var biz = window._appTargetBusinessName || '';
  var html = '<div style="padding:12px 16px;font-size:13px;color:var(--muted);border-bottom:1px solid var(--border)">'
    + 'Suggestions only. Nothing is moved or sent. ' + r.analyzedClients + ' clients analyzed; '
    + r.candidates.length + ' suggested move' + (r.candidates.length === 1 ? '' : 's')
    + (r.locked.length ? ', ' + r.locked.length + ' locked by a hard day preference' : '')
    + (r.clientsMissingCoords ? '; ' + r.clientsMissingCoords + ' skipped (no map location)' : '') + '.</div>';
  r.candidates.forEach(function (row, i) {
    var draft = _pentaRestructureDraft(row, biz);
    html += '<div class="sa-violation-row sa-soft" style="margin:10px 16px">'
      + '<div style="font-weight:600;margin-bottom:4px">' + esc(row.name) + '</div>'
      + '<div style="margin-bottom:6px">Now: ' + esc(row.currentDay) + ' · ' + esc(row.currentTeam) + ' · ' + row.currentMiles + ' mi from that route ('
      + row.offRouteVisits + ' of ' + row.visits + ' visits off-route)</div>'
      + '<div style="margin-bottom:8px">Better: <strong>' + esc(row.suggestedDay) + ' · ' + esc(row.suggestedTeam) + '</strong> · ' + row.suggestedMiles
      + ' mi (saves ~' + row.milesSavedPerVisit + ' mi per visit; that team averages ' + row.suggestedTeamAvgHouses + ' houses)</div>'
      + (draft
        ? '<div id="rs-draft-' + i + '" style="background:var(--surface);border:1px solid var(--border);border-radius:8px;padding:8px;font-size:12px;margin-bottom:6px">' + esc(draft) + '</div>'
          + '<button type="button" onclick="_restructureCopyDraft(' + i + ')" style="font-size:12px;background:var(--accent);color:#fff;border:none;border-radius:6px;padding:6px 10px;cursor:pointer">Copy text</button>'
        : '<div style="font-size:12px;color:var(--muted)">Same day, different team: no client message needed.</div>')
      + '</div>';
  });
  if (r.locked.length) {
    html += '<div style="padding:12px 16px 4px;font-size:12px;font-weight:700;color:var(--muted)">Off-route but locked by a hard day preference (review with the client before moving)</div>';
    r.locked.forEach(function (row) {
      html += '<div class="sa-violation-row" style="margin:6px 16px">' + esc(row.name) + ': ' + esc(row.lockedReason) + '. Now ' + esc(row.currentDay)
        + ' ' + esc(row.currentTeam) + ' (' + row.currentMiles + ' mi off-route); ' + esc(row.suggestedDay) + ' ' + esc(row.suggestedTeam) + ' would save ~' + row.milesSavedPerVisit + ' mi.</div>';
    });
  }
  if (!r.candidates.length && !r.locked.length) {
    html += '<div style="padding:20px;color:var(--muted);font-size:13px">No clients are persistently off-route in this window.</div>';
  }
  bodyEl.innerHTML = html;
}

function _restructureCopyDraft(i) {
  var row = _restructureLastResult && _restructureLastResult.candidates[i];
  if (!row) return;
  var text = _pentaRestructureDraft(row, window._appTargetBusinessName || '');
  try {
    navigator.clipboard.writeText(text).then(function () {
      if (typeof showToast === 'function') showToast('Copied. Paste it into a text to ' + row.name, 'success');
    });
  } catch (e) {}
}

'''

edits = [
    (
        "Step 8 engine before openScheduleAuditView",
        "async function openScheduleAuditView() {\n",
        ENGINE + "async function openScheduleAuditView() {\n",
    ),
    (
        "Restructure button in Schedule Audit toolbar",
        "    <button onclick=\"_runScheduleAudit()\" style=\"background:var(--accent);color:#fff;border:none;border-radius:8px;padding:9px 14px;font-weight:700;cursor:pointer\">Run</button>\n  </div>\n  <div class=\"ch-body\" id=\"schedule-audit-body\"></div>\n",
        "    <button onclick=\"_runScheduleAudit()\" style=\"background:var(--accent);color:#fff;border:none;border-radius:8px;padding:9px 14px;font-weight:700;cursor:pointer\">Run</button>\n"
        "    <button onclick=\"_runRestructureReport()\" title=\"Find clients persistently on the wrong day for their location (30-90 days)\" style=\"background:var(--surface2);color:var(--text);border:1px solid var(--border);border-radius:8px;padding:9px 12px;font-weight:700;cursor:pointer\">Restructure</button>\n"
        "  </div>\n  <div class=\"ch-body\" id=\"schedule-audit-body\"></div>\n",
    ),
]

apply_edits(edits)
