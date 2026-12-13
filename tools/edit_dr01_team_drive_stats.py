#!/usr/bin/env python3
"""Tom 2026-12-13: schedule-board team label shows houses + hours.
- Split cleaning hours and driving hours; bigger text; add miles.
- Updates whenever the schedule changes (it re-renders).
- Not every team showed drive times between houses, and they must match
  how far apart the houses really are.

Root causes of missing drive tags:
 1) Each leg was a separate call to the public OSRM server, all fired at
    once. It allows ~1 req/sec, so many failed (null -> no tag).
 2) A cached leg answered synchronously, while the board HTML was still
    being built -- getElementById found nothing and the tag was dropped.
Fix: PentaDriveLegs asks OSRM for a team's whole day in ONE route call
(legs come back with road minutes + road miles), queued 1.1s apart,
cached in localStorage, always answering asynchronously. Every leg is
sanity-checked against the straight-line distance; an implausible or
failed answer is replaced by a marked estimate (~) instead of vanishing.
"""
import os, sys
sys.path.insert(0, os.path.dirname(__file__))
from _apply_edits import load, save, replace_once

c = load()

# ── 1. PentaDriveLegs module + calcTeamDriveTimes uses it ──
c = replace_once(c,
"""// Calculate drive times for a team's jobs on a given day, then call back with results
// Results: array of { fromJobId, toJobId, mins } for each consecutive pair
function calcTeamDriveTimes(teamJobs, callback) {
  if (teamJobs.length < 2) { callback([]); return; }
""",
"""// PentaDriveLegs (Tom 2026-12-13): road minutes + road miles for an
// ordered list of stops, fetched as ONE OSRM route per team-day (the
// public server allows ~1 req/sec, so per-leg calls fired together used
// to fail and drop drive tags). Requests are queued 1.1s apart, legs are
// cached in localStorage, and the callback is always async so the board
// DOM exists when it runs. Each leg is checked against the straight-line
// distance; a failed or implausible answer becomes an estimate (est:true)
// rather than disappearing.
window.PentaDriveLegs = (function () {
  var LS_KEY = 'ff_drivelegs_v1';
  var cache = {};
  try { cache = JSON.parse(localStorage.getItem(LS_KEY) || '{}') || {}; } catch (e) { cache = {}; }
  var queue = [], nextSlot = 0, running = false, inflight = {};
  var ROAD_FACTOR = 1.3, EST_MPH = 28;

  function r5(n) { return (Math.round(n * 100000) / 100000).toFixed(5); }
  function key(a, b) {
    var x = r5(a.lat) + ',' + r5(a.lng), y = r5(b.lat) + ',' + r5(b.lng);
    return x < y ? x + '|' + y : y + '|' + x;
  }
  function straightMiles(a, b) {
    var R = 3958.8, toR = Math.PI / 180;
    var dLat = (b.lat - a.lat) * toR, dLng = (b.lng - a.lng) * toR;
    var s = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(a.lat * toR) * Math.cos(b.lat * toR) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
  }
  function estimate(a, b) {
    var miles = straightMiles(a, b) * ROAD_FACTOR;
    return { mins: miles < 0.05 ? 0 : Math.max(2, Math.round(miles / EST_MPH * 60)), miles: Math.round(miles * 10) / 10, est: true };
  }
  // A road leg can't be shorter than the straight line, and suburban
  // door-to-door legs don't average over 60 mph or under 8 mph.
  function plausible(a, b, mins, miles) {
    var sl = straightMiles(a, b);
    if (sl < 0.1) return true;                       // same street
    if (!(miles >= sl * 0.95)) return false;
    if (miles > sl * 3.5 && miles - sl > 3) return false;
    if (mins <= 0) return false;
    var mph = miles / (mins / 60);
    return mph <= 60 && mph >= 8;
  }
  function legsFromCache(stops) {
    var out = [];
    for (var i = 0; i < stops.length - 1; i++) {
      var hit = cache[key(stops[i], stops[i + 1])];
      if (!hit) return null;
      out.push(hit);
    }
    return out;
  }
  function save() { try { localStorage.setItem(LS_KEY, JSON.stringify(cache)); } catch (e) {} }

  function pump() {
    if (running || !queue.length) return;
    running = true;
    var wait = Math.max(0, nextSlot - Date.now());
    setTimeout(function () {
      var job = queue.shift();
      nextSlot = Date.now() + 1100;
      var url = 'https://router.project-osrm.org/route/v1/driving/' +
        job.stops.map(function (s) { return s.lng + ',' + s.lat; }).join(';') + '?overview=false';
      fetch(url).then(function (r) { return r.json(); }).then(function (data) {
        var legs = data && data.routes && data.routes[0] && data.routes[0].legs;
        job.finish(legs && legs.length === job.stops.length - 1 ? legs : null);
      }).catch(function () { job.finish(null); })
        .then(function () { running = false; pump(); });
    }, wait);
  }

  // stops: [{lat,lng}, ...] in driving order. cb(legs) with
  // legs[i] = { mins, miles, est } for stops[i] -> stops[i+1].
  function route(stops, cb) {
    stops = (stops || []).filter(function (s) { return s && typeof s.lat === 'number' && typeof s.lng === 'number' && !isNaN(s.lat) && !isNaN(s.lng); });
    if (stops.length < 2) { setTimeout(function () { cb([]); }, 0); return; }
    var hit = legsFromCache(stops);
    if (hit) { setTimeout(function () { cb(hit); }, 0); return; }
    var ik = stops.map(function (s) { return r5(s.lat) + ',' + r5(s.lng); }).join(';');
    if (inflight[ik]) { inflight[ik].push(cb); return; }
    inflight[ik] = [cb];
    queue.push({ stops: stops, finish: function (osrmLegs) {
      var out = [];
      for (var i = 0; i < stops.length - 1; i++) {
        var a = stops[i], b = stops[i + 1], leg = osrmLegs && osrmLegs[i];
        var res = null;
        if (leg) {
          var mins = Math.round(leg.duration / 60), miles = Math.round(leg.distance / 1609.344 * 10) / 10;
          if (plausible(a, b, mins, miles)) res = { mins: mins, miles: miles, est: false };
        }
        if (!res) res = estimate(a, b);
        if (!res.est) cache[key(a, b)] = res;   // only cache real road answers
        out.push(res);
      }
      save();
      var cbs = inflight[ik]; delete inflight[ik];
      cbs.forEach(function (f) { try { f(out); } catch (e) { console.warn('[PentaDriveLegs]', e); } });
    } });
    pump();
  }

  return { route: route, straightMiles: straightMiles, plausible: plausible, estimate: estimate, _key: key };
})();

// Office for a team as {lat,lng}, or null.
function _driveOfficeFor(team) {
  try {
    var d = window.PentaOffices && window.PentaOffices.getDepotForTeam(team);
    if (d && typeof d.lat === 'number' && typeof d.lng === 'number' && !isNaN(d.lat)) return { lat: d.lat, lng: d.lng };
  } catch (e) {}
  return null;
}

// Calculate drive times for a team's jobs on a given day, then call back with results
// Results: array of { fromId, toId, mins, miles, est } for each consecutive pair
function calcTeamDriveTimes(teamJobs, callback) {
  if (teamJobs.length < 2) { callback([]); return; }
  // Every house has coords (the normal case): one route call for the day.
  var allCoords = teamJobs.map(_getJobCoords);
  if (allCoords.every(Boolean)) {
    window.PentaDriveLegs.route(allCoords, function (legs) {
      callback(teamJobs.slice(0, -1).map(function (j, i) {
        var l = legs[i] || null;
        return { fromId: j.id, toId: teamJobs[i + 1].id, mins: l ? l.mins : null, miles: l ? l.miles : null, est: l ? !!l.est : false };
      }));
    });
    return;
  }
""", "drive legs module")

# ── 2. Board: label column ──
c = replace_once(c,
"""      var LABEL_W = 70; // px width of fixed team label column""",
"""      var LABEL_W = 104; // px width of fixed team label column (room for clean/drive/miles)
      var _calGen = window._calRenderGen = (window._calRenderGen || 0) + 1;""", "label width + render gen")

c = replace_once(c,
"""        var hours = totalMins / 60;
        var hoursLabel = hours >= 10 ? Math.round(hours)+'h' : hours.toFixed(1)+'h';
        var empCount = (typeof getTeamEmployees === 'function' ? getTeamEmployees(row.team, calDateKey).length : 0);
        bodyHtml += '<div style="height:82px;display:flex;flex-direction:column;justify-content:center;gap:2px;padding-right:6px;margin-bottom:8px">'
          + '<div style="display:flex;align-items:baseline;gap:5px">'
          + '<span style="font-size:15px;font-weight:700;color:'+row.tc+';line-height:1">'+row.team+'</span>'
          + (empCount > 0 ? '<span style="font-size:10px;color:var(--muted);font-weight:600">'+empCount+'👤</span>' : '')
          + '</div>'
          + (row.rev > 0 ? '<span style="font-size:11px;color:var(--green);font-weight:600;line-height:1">$'+row.rev.toLocaleString('en-US',{maximumFractionDigits:0})+'</span>' : '')
          + '<span style="font-size:10px;color:var(--muted);line-height:1.1">'+houseCount+(houseCount===1?' house':' houses')+'<br>'+hoursLabel+'</span>'
          + '</div>';""",
"""        var hoursLabel = _calHoursLabel(totalMins);
        var empCount = (typeof getTeamEmployees === 'function' ? getTeamEmployees(row.team, calDateKey).length : 0);
        var _safeTeam = String(row.team).replace(/[^A-Za-z0-9_-]/g, '_');
        bodyHtml += '<div style="height:82px;display:flex;flex-direction:column;justify-content:center;gap:1px;padding-right:6px;margin-bottom:8px">'
          + '<div style="display:flex;align-items:baseline;gap:5px">'
          + '<span style="font-size:17px;font-weight:700;color:'+row.tc+';line-height:1">'+row.team+'</span>'
          + (empCount > 0 ? '<span style="font-size:12px;color:var(--muted);font-weight:600">'+empCount+'👤</span>' : '')
          + '</div>'
          + (row.rev > 0 ? '<span style="font-size:13px;color:var(--green);font-weight:700;line-height:1.15">$'+row.rev.toLocaleString('en-US',{maximumFractionDigits:0})+'</span>' : '')
          + '<span style="font-size:12px;color:var(--text);font-weight:600;line-height:1.2">'+houseCount+(houseCount===1?' house':' houses')+'</span>'
          + '<span style="font-size:12px;color:var(--muted);line-height:1.2">🧽 '+hoursLabel+' clean</span>'
          + '<span id="tl-drive-'+_safeTeam+'" style="font-size:12px;color:var(--muted);line-height:1.2">🚗 …</span>'
          + '</div>';
        // Drive totals for the day: office -> each house in order -> office.
        (function (rowJobs, teamId, safeTeam, gen) {
          var stopsJobs = rowJobs.filter(function (j) { return !j.cancelled; });
          var coords = stopsJobs.map(_getJobCoords).filter(Boolean);
          var office = _driveOfficeFor(teamId);
          var stops = (office ? [office] : []).concat(coords).concat(office ? [office] : []);
          function paint(txt) {
            if (window._calRenderGen !== gen) return;
            var el = document.getElementById('tl-drive-' + safeTeam);
            if (el) el.textContent = txt; else setTimeout(function () { if (window._calRenderGen === gen) { var e2 = document.getElementById('tl-drive-' + safeTeam); if (e2) e2.textContent = txt; } }, 50);
          }
          if (stops.length < 2) { paint('🚗 0h drive'); return; }
          window.PentaDriveLegs.route(stops, function (legs) {
            var m = 0, mi = 0, est = false;
            legs.forEach(function (l) { m += l.mins || 0; mi += l.miles || 0; if (l.est) est = true; });
            var missing = stopsJobs.length - coords.length;
            paint('🚗 ' + (est || missing ? '~' : '') + _calHoursLabel(m) + ' · ' + Math.round(mi) + ' mi');
          });
        })(row.jobs, row.team, _safeTeam, _calGen);""", "label column")

# hours label helper next to _getJobCoords (global)
c = replace_once(c,
"""// Office for a team as {lat,lng}, or null.
function _driveOfficeFor(team) {""",
"""// 75 -> "1.3h", 615 -> "10h", 40 -> "40m".
function _calHoursLabel(mins) {
  mins = Math.round(mins || 0);
  if (mins < 60) return mins + 'm';
  var h = mins / 60;
  return h >= 10 ? Math.round(h) + 'h' : h.toFixed(1).replace(/\\.0$/, '') + 'h';
}

// Office for a team as {lat,lng}, or null.
function _driveOfficeFor(team) {""", "hours helper")

# ── 3. Board: drive tags between houses ──
c = replace_once(c,
"""          calcTeamDriveTimes(tjobs, function(results) {
            results.forEach(function(r) {
              if (r.mins === null) return;
              var fromEl = document.getElementById('sqjob_' + r.fromId.replace(/['"]/g,''));
              if (!fromEl) return;""",
"""          calcTeamDriveTimes(tjobs, function(results) {
            if (window._calRenderGen !== _calGen) return;   // board was redrawn; a newer call owns it
            results.forEach(function(r) {
              if (r.mins === null) return;
              var fromEl = document.getElementById('sqjob_' + r.fromId.replace(/['"]/g,''));
              if (!fromEl) return;
              var _pair = r.fromId + '>' + r.toId;""", "drive tag guard")
c = replace_once(c,
"""              var tag = document.createElement('div');
              tag.className = 'drive-tag';
              tag.style.cssText = 'position:absolute;left:'+mid+'px;top:50%;transform:translate(-50%,-50%);'
                +'font-size:8px;font-weight:700;color:#fff;white-space:nowrap;pointer-events:none;z-index:3;'
                +'background:rgba(0,0,0,0.55);padding:2px 5px;border-radius:8px';
              tag.textContent = r.mins + 'm';
              parent.appendChild(tag);""",
"""              parent.querySelectorAll('.drive-tag').forEach(function (old) { if (old.dataset.pair === _pair) old.remove(); });
              var tag = document.createElement('div');
              tag.className = 'drive-tag';
              tag.dataset.pair = _pair;
              tag.style.cssText = 'position:absolute;left:'+mid+'px;top:50%;transform:translate(-50%,-50%);'
                +'font-size:10px;font-weight:700;color:#fff;white-space:nowrap;pointer-events:none;z-index:3;'
                +'background:rgba(0,0,0,0.6);padding:2px 6px;border-radius:8px;text-align:center;line-height:1.15';
              // Tight gaps get the stacked form so it stays readable.
              var _mTxt = (r.est ? '~' : '') + r.mins + 'm';
              var _miTxt = r.miles != null ? r.miles + 'mi' : '';
              if (_miTxt && gap < 70) { tag.innerHTML = _mTxt + '<br>' + _miTxt; }
              else { tag.textContent = _mTxt + (_miTxt ? ' · ' + _miTxt : ''); }
              parent.appendChild(tag);""", "drive tag text")

save(c)
print("ok")

# ── 4. Address fallback path answers async too ──
c = load()
c = replace_once(c,
"""        results[idx] = { fromId: j1.id, toId: j2.id, mins: mins };
        done++;
        if (done === pending) callback(results);""",
"""        results[idx] = { fromId: j1.id, toId: j2.id, mins: mins };
        done++;
        // Async on purpose: a cached answer used to arrive before the
        // board's HTML existed and the drive tag was dropped.
        if (done === pending) setTimeout(function () { callback(results); }, 0);""", "async fallback")
save(c)
