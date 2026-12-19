#!/usr/bin/env python3
"""fx01: four fixes Tom hit on 2026-12-19.

1. Team color: "Could not resolve this team in Team Builder". The team
   list (PentaTeams) loads once at boot with a 3s limit; when that load
   loses the race the list stays empty, so the team modal has no team id.
   The modal (and the color tap) now load the team list again when the
   team is missing.
2. Schedule opened on June: the date strip starts 180 days back. If the
   first draw happens while the schedule is hidden, centering on today
   can't run (scrollLeft stays 0), and the "keep the strip where it was"
   rule (ds01) then kept it at 0 = June forever. Only keep a scroll
   position that was actually set (> 0); otherwise center on the day.
3. Past cleans missing: the history request (everything outside the
   -45d..+90d window, one OR query, deep offsets) hit statement timeouts
   (500s in the API logs on Dec 18/19). One failed page aborted the whole
   history load with no retry. Now jobs load one month at a time (each
   month < 1,000 rows, a small index range), each request is retried up
   to 3 times, and if a load still fails the app tries again in 20s.
4. Map routes slow: route shapes were cached as full-detail GeoJSON in one
   localStorage entry capped at 200 routes -- far over the ~5MB quota, so
   saving silently failed and every open re-asked the public routing
   server, and every read parsed the whole blob. Now: simplified shapes,
   an in-memory copy, a 40-route cap that trims itself on quota errors,
   and an 8s limit per route request (straight line on timeout).
"""
import sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _apply_edits import load, save, replace_once

c = load()

# ---- 1. team color ----------------------------------------------------
c = replace_once(c,
"""  var teamRow = (window.PentaTeams && window.PentaTeams.getByName) ? window.PentaTeams.getByName(team) : null;
  var teamId = teamRow ? teamRow.id : null;
  var overlay = document.createElement('div');
  overlay.id = 'staff-team-detail-overlay';""",
"""  var teamRow = (window.PentaTeams && window.PentaTeams.getByName) ? window.PentaTeams.getByName(team) : null;
  // fx01: the boot load of the team list can lose its 3s race and leave
  // the list empty -- load it again rather than show "could not resolve".
  if (!teamRow && window.PentaTeams && window.PentaTeams.load) {
    try { await window.PentaTeams.load(); } catch (e) {}
    teamRow = window.PentaTeams.getByName(team);
    color = _pentaTeamColor(team, '#6b7280');
  }
  var teamId = teamRow ? teamRow.id : null;
  var overlay = document.createElement('div');
  overlay.id = 'staff-team-detail-overlay';""",
"fx01 modal team load")

c = replace_once(c,
"""async function _selectTeamColor(team, teamId, hex) {
  if (!teamId) { alert(""",
"""async function _selectTeamColor(team, teamId, hex) {
  // fx01: team list may not have been loaded when the modal opened.
  if (!teamId && window.PentaTeams && window.PentaTeams.load) {
    try { await window.PentaTeams.load(); } catch (e) {}
    var _fxRow = window.PentaTeams.getByName(team);
    teamId = _fxRow ? _fxRow.id : null;
  }
  if (!teamId) { alert(""",
"fx01 color tap team load")

# ---- 2. open on today -------------------------------------------------
c = replace_once(c,
"""    var _keepStripScroll = (window._calLastRenderedDay === dateKey(calDate) && _prevStripEl && _prevStripEl.offsetParent !== null) ? _prevStripEl.scrollLeft : null;""",
"""    // fx01: only keep a position that was really set. 0 means the strip
    // was drawn while hidden and never centered (it showed June).
    var _keepStripScroll = (window._calLastRenderedDay === dateKey(calDate) && _prevStripEl && _prevStripEl.offsetParent !== null && _prevStripEl.scrollLeft > 0) ? _prevStripEl.scrollLeft : null;""",
"fx01 strip keep")

# ---- 3. history loads by month with retries ---------------------------
start = c.index("""      var _winFrom = _sl01Key(-SL01_BACK), _winTo = _sl01Key(SL01_AHEAD);
      var _fetchPage = function (from, part) {""")
end_marker = """      _early = null;
      _cache = allRows.map(_transformRow)"""
end = c.index(end_marker, start)
old_block = c[start:end]
assert c.count(old_block) == 1
new_block = """      var _winFrom = _sl01Key(-SL01_BACK), _winTo = _sl01Key(SL01_AHEAD);
      // fx01: load one month at a time (each month is well under 1,000
      // rows and a small index range). The old single "everything outside
      // the window" request used deep offsets and timed out (500s), and one
      // failed page threw away the whole history.
      var _pad2 = function (n) { return String(n).padStart(2, '0'); };
      var _dayShift = function (key, n) {
        var d = new Date(+key.slice(0, 4), +key.slice(5, 7) - 1, +key.slice(8, 10) + n);
        return d.getFullYear() + '-' + _pad2(d.getMonth() + 1) + '-' + _pad2(d.getDate());
      };
      var _months = function (lo, hi) {
        var out = [], cur = lo;
        while (cur <= hi) {
          var y = +cur.slice(0, 4), m = +cur.slice(5, 7);
          var last = y + '-' + _pad2(m) + '-' + _pad2(new Date(y, m, 0).getDate());
          out.push({ lo: cur, hi: last < hi ? last : hi });
          cur = _dayShift(last, 1);
        }
        return out;
      };
      var _wait = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
      var _withRetry = async function (mk) {
        var res = null;
        for (var a = 0; a < 3; a++) {
          try { res = await mk(); } catch (e) { res = { error: e }; }
          if (res && !res.error) return res;
          console.warn('[PentaJobs] request failed, try ' + (a + 1) + ' of 3', res && res.error);
          if (a < 2) await _wait(700 * (a + 1));
        }
        return res || { error: new Error('no response') };
      };
      var _fetchChunk = async function (ch, into) {
        for (var p = 0; p < 50; p++) {
          var res = await _withRetry(function () {
            var q = sb.from('jobs').select('*').eq('business_id', bid);
            q = ch.nul ? q.is('date', null) : q.gte('date', ch.lo).lte('date', ch.hi);
            return q
              .order('date', { ascending: true })
              .order('id', { ascending: true })  // yr02: stable paging -- date alone has ties
              .range(p * PAGE, p * PAGE + PAGE - 1);
          });
          if (res.error) { console.error('[PentaJobs] hydrate error', res.error); return false; }
          var d = res.data || [];
          for (var i = 0; i < d.length; i++) into.push(d[i]);
          if (d.length < PAGE) return true;
        }
        return true;
      };
      // Six months at a time; rows kept in month order (= date order).
      var _fetchChunks = async function (chunks, into) {
        var outs = chunks.map(function () { return []; }), next = 0, good = true;
        var worker = async function () {
          while (good && next < chunks.length) {
            var i = next++;
            if (!(await _fetchChunk(chunks[i], outs[i]))) good = false;
          }
        };
        var ws = [];
        for (var w = 0; w < 6; w++) ws.push(worker());
        await Promise.all(ws);
        if (!good) return false;
        for (var o = 0; o < outs.length; o++) for (var r = 0; r < outs[o].length; r++) into.push(outs[o][r]);
        return true;
      };
      // First and last job date, so we know which months to ask for.
      var _bounds = async function () {
        var first = await _withRetry(function () {
          return sb.from('jobs').select('date').eq('business_id', bid).not('date', 'is', null)
            .order('date', { ascending: true }).limit(1);
        });
        var last = await _withRetry(function () {
          return sb.from('jobs').select('date').eq('business_id', bid).not('date', 'is', null)
            .order('date', { ascending: false }).limit(1);
        });
        if (first.error || last.error) return null;
        var f = first.data && first.data[0], l = last.data && last.data[0];
        return { lo: f ? String(f.date).slice(0, 10) : null, hi: l ? String(l.date).slice(0, 10) : null };
      };
      if (!_cacheReady) {
        // sl01: first boot -- window first so the board paints in ~1 round
        // trip, then the rest of history in the background.
        var winRows = [];
        if (!(await _fetchChunks(_months(_winFrom, _winTo), winRows))) { _hydrating = null; _retryLater(); return false; }
        _early = winRows.map(_transformRow).filter(function(x){ return x !== null; });
        _notify();
        var b = await _bounds();
        if (!b) { _hydrating = null; _retryLater(); return false; }
        var outChunks = [];
        if (b.lo && b.lo < _winFrom) outChunks = outChunks.concat(_months(b.lo, _dayShift(_winFrom, -1)));
        if (b.hi && b.hi > _winTo) outChunks = outChunks.concat(_months(_dayShift(_winTo, 1), b.hi));
        outChunks.push({ nul: true });
        var outRows = [];
        if (!(await _fetchChunks(outChunks, outRows))) { _hydrating = null; _retryLater(); return false; }
        allRows = outRows.concat(winRows);
        allRows.sort(function (a, b) {
          var da = a.date || '', db = b.date || '';
          if (da !== db) return da < db ? -1 : 1;
          return String(a.id) < String(b.id) ? -1 : (String(a.id) > String(b.id) ? 1 : 0);
        });
      } else {
        // Already loaded once (re-sync on sign-in / token refresh): one pass.
        var b2 = await _bounds();
        if (!b2) { _hydrating = null; _retryLater(); return false; }
        var all2 = (b2.lo && b2.hi) ? _months(b2.lo, b2.hi) : [];
        all2.push({ nul: true });
        if (!(await _fetchChunks(all2, allRows))) { _hydrating = null; _retryLater(); return false; }
      }
      _retries = 0;
"""
c = c[:start] + new_block + c[end:]

c = replace_once(c,
"""  var SL01_BACK = 45, SL01_AHEAD = 90;
  function _sl01Key(offsetDays) {""",
"""  var SL01_BACK = 45, SL01_AHEAD = 90;
  // fx01: a failed load tries again by itself (20s, then 60s, then 2m).
  var _retries = 0;
  function _retryLater() {
    if (_retries >= 3) return;
    var ms = [20000, 60000, 120000][_retries++];
    setTimeout(function () { if (!_cacheReady) _hydrate(); }, ms);
  }
  function _sl01Key(offsetDays) {""",
"fx01 retry helper")

# ---- 4. map route cache + speed ---------------------------------------
c = replace_once(c,
"""function _osrmCacheGet(key) {
  try { var c = JSON.parse(localStorage.getItem('osrm_cache') || '{}'); return c[key] || null; }
  catch(e) { return null; }
}
function _osrmCacheSet(key, geometry) {
  try {
    var c = JSON.parse(localStorage.getItem('osrm_cache') || '{}');
    c[key] = geometry;
    var ks = Object.keys(c);
    if (ks.length > 200) {
      var trimmed = {};
      ks.slice(-200).forEach(function(k){ trimmed[k] = c[k]; });
      c = trimmed;
    }
    localStorage.setItem('osrm_cache', JSON.stringify(c));
  } catch(e) {}
}""",
"""// fx01: route shapes are kept in memory and saved small. The old cache held
// up to 200 full-detail routes in one entry -- far over the phone's storage
// limit, so saves silently failed and every map open re-asked the server.
var _osrmMem = null;
function _osrmLoad() {
  if (_osrmMem) return _osrmMem;
  try { _osrmMem = JSON.parse(localStorage.getItem('osrm_cache2') || '{}') || {}; } catch(e) { _osrmMem = {}; }
  try { localStorage.removeItem('osrm_cache'); } catch(e) {}  // old oversized cache
  return _osrmMem;
}
function _osrmCacheGet(key) {
  var c = _osrmLoad();
  return c[key] || null;
}
function _osrmCacheSet(key, geometry) {
  var c = _osrmLoad();
  try {
    if (geometry && geometry.coordinates) {
      geometry = { type: geometry.type, coordinates: geometry.coordinates.map(function(p){ return [Math.round(p[0]*1e5)/1e5, Math.round(p[1]*1e5)/1e5]; }) };
    }
  } catch(e) {}
  c[key] = geometry;
  var ks = Object.keys(c);
  var keep = 40;
  while (true) {
    if (ks.length > keep) {
      var t = {};
      ks.slice(-keep).forEach(function(k){ t[k] = c[k]; });
      c = t; ks = Object.keys(c);
    }
    try { localStorage.setItem('osrm_cache2', JSON.stringify(c)); break; }
    catch(e) { if (keep <= 5) break; keep = Math.floor(keep / 2); }
  }
  _osrmMem = c;
}
// fx01: route request with an 8s limit (straight line if it times out).
function _osrmFetch(url) {
  var ctl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
  var timer = ctl ? setTimeout(function(){ try { ctl.abort(); } catch(e){} }, 8000) : null;
  return fetch(url, ctl ? { signal: ctl.signal } : undefined)
    .then(function(r){ return r.json(); })
    .finally(function(){ if (timer) clearTimeout(timer); });
}""",
"fx01 osrm cache")

old_fetch_modal = """          var osrmUrl = 'https://router.project-osrm.org/route/v1/driving/'+routeCoords+'?overview=full&geometries=geojson';
          (function(c, rp, lo, ck) {
            fetch(osrmUrl)
              .then(function(r){ return r.json(); })
              .then(function(data) {"""
new_fetch_modal = """          var osrmUrl = 'https://router.project-osrm.org/route/v1/driving/'+routeCoords+'?overview=simplified&geometries=geojson';
          (function(c, rp, lo, ck) {
            _osrmFetch(osrmUrl)
              .then(function(data) {"""
c = replace_once(c, old_fetch_modal, new_fetch_modal, "fx01 modal route fetch")

old_fetch_inline = """          var osrmUrl = 'https://router.project-osrm.org/route/v1/driving/'+routeCoords+'?overview=full&geometries=geojson';
          (function(c, rp, lo, ck, tm) {
            fetch(osrmUrl)
              .then(function(r){ return r.json(); })
              .then(function(data) {"""
new_fetch_inline = """          var osrmUrl = 'https://router.project-osrm.org/route/v1/driving/'+routeCoords+'?overview=simplified&geometries=geojson';
          (function(c, rp, lo, ck, tm) {
            _osrmFetch(osrmUrl)
              .then(function(data) {"""
c = replace_once(c, old_fetch_inline, new_fetch_inline, "fx01 inline route fetch")

save(c)
print("fx01 applied")
