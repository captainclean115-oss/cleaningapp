#!/usr/bin/env python3
"""sl01: schedule loads fast.

The board used to wait for every job the business ever had (20k+ rows,
21+ pages) before it showed anything. Now PentaJobs loads a short window
around today first (45 days back, 90 days ahead), hands that to the
board right away, then loads the rest in the background.

isReady()/ready()/listSync() keep their old meaning (the FULL list), so
nothing that removes or de-dupes jobs ever acts on a partial list. Only
the board mirror uses the early window, the same way it already used
the partial localStorage copy at boot.
"""
import sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _apply_edits import load, save, replace_once

c = load()

c = replace_once(c,
"""  var _cache = [];
  var _cacheReady = false;
  var _hydrating = null;
  var _listeners = [];
  var _realtimeChannel = null;  // v10.2.0 Phase 5: postgres_changes subscription handle
""",
"""  var _cache = [];
  var _cacheReady = false;
  var _hydrating = null;
  var _listeners = [];
  var _realtimeChannel = null;  // v10.2.0 Phase 5: postgres_changes subscription handle
  // sl01: early window (today -45d .. +90d) so the board can paint before
  // the full history finishes loading. Never used by listSync().
  var _early = null;
  var SL01_BACK = 45, SL01_AHEAD = 90;
  function _sl01Key(offsetDays) {
    var d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + offsetDays);
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
""", "sl01 state")

c = replace_once(c,
"""      var allRows = [];
      var PAGE = 1000;
      // yr03: pages load 6 at a time (was one at a time: ~15s on iPhone
      // for 21 pages). Order date+id keeps pages stable; any page that
      // comes back full means there may be more, so keep going.
      var _fetchPage = function (from) {
        return sb.from('jobs')
          .select('*')
          .eq('business_id', bid)
          .order('date', { ascending: true })
          .order('id', { ascending: true })  // yr02: stable paging -- date alone has ties
          .range(from, from + PAGE - 1);
      };
      var _PAR = 6, _next = 0, _done = false;
      while (!_done && _next < 50) {
        var _batch = [];
        for (var _k = 0; _k < _PAR && _next < 50; _k++, _next++) _batch.push(_fetchPage(_next * PAGE));
        var _res = await Promise.all(_batch);
        for (var _r = 0; _r < _res.length; _r++) {
          var pageRes = _res[_r];
          if (pageRes.error) {
            console.error('[PentaJobs] hydrate error', pageRes.error);
            _hydrating = null;
            return false;
          }
          var pageData = pageRes.data || [];
          for (var _i = 0; _i < pageData.length; _i++) allRows.push(pageData[_i]);
          if (pageData.length < PAGE) { _done = true; break; }
        }
      }
      _cache = allRows.map(_transformRow).filter(function(x){ return x !== null; });
""",
"""      var allRows = [];
      var PAGE = 1000;
      // yr03: pages load 6 at a time (was one at a time: ~15s on iPhone
      // for 21 pages). Order date+id keeps pages stable; any page that
      // comes back full means there may be more, so keep going.
      // sl01: `part` limits the pages to the early window ('in') or to
      // everything outside it ('out'); null = every row.
      var _winFrom = _sl01Key(-SL01_BACK), _winTo = _sl01Key(SL01_AHEAD);
      var _fetchPage = function (from, part) {
        var q = sb.from('jobs')
          .select('*')
          .eq('business_id', bid);
        if (part === 'in') q = q.gte('date', _winFrom).lte('date', _winTo);
        else if (part === 'out') q = q.or('date.lt.' + _winFrom + ',date.gt.' + _winTo + ',date.is.null');
        return q
          .order('date', { ascending: true })
          .order('id', { ascending: true })  // yr02: stable paging -- date alone has ties
          .range(from, from + PAGE - 1);
      };
      var _fetchAll = async function (part, into) {
        var _PAR = 6, _next = 0, _done = false;
        while (!_done && _next < 50) {
          var _batch = [];
          for (var _k = 0; _k < _PAR && _next < 50; _k++, _next++) _batch.push(_fetchPage(_next * PAGE, part));
          var _res = await Promise.all(_batch);
          for (var _r = 0; _r < _res.length; _r++) {
            var pageRes = _res[_r];
            if (pageRes.error) {
              console.error('[PentaJobs] hydrate error', pageRes.error);
              return false;
            }
            var pageData = pageRes.data || [];
            for (var _i = 0; _i < pageData.length; _i++) into.push(pageData[_i]);
            if (pageData.length < PAGE) { _done = true; break; }
          }
        }
        return true;
      };
      if (!_cacheReady) {
        // sl01: first boot -- window first so the board paints in ~1 round
        // trip, then the rest of history in the background.
        var winRows = [];
        if (!(await _fetchAll('in', winRows))) { _hydrating = null; return false; }
        _early = winRows.map(_transformRow).filter(function(x){ return x !== null; });
        _notify();
        var outRows = [];
        if (!(await _fetchAll('out', outRows))) { _hydrating = null; return false; }
        allRows = outRows.concat(winRows);
        allRows.sort(function (a, b) {
          var da = a.date || '', db = b.date || '';
          if (da !== db) return da < db ? -1 : 1;
          return String(a.id) < String(b.id) ? -1 : (String(a.id) > String(b.id) ? 1 : 0);
        });
      } else {
        // Already loaded once (re-sync on sign-in / token refresh): one pass.
        if (!(await _fetchAll(null, allRows))) { _hydrating = null; return false; }
      }
      _early = null;
      _cache = allRows.map(_transformRow).filter(function(x){ return x !== null; });
""", "sl01 hydrate")

c = replace_once(c,
"""  function listSync() { return Array.isArray(_cache) ? _cache.slice() : []; }
  function isReady()  { return _cacheReady; }
  async function ready() { if (!_cacheReady) await _hydrate(); }
  async function list()  { if (!_cacheReady) await _hydrate(); return _cache.slice(); }

  function getById(id) {
    if (!_cache || !id) return null;
    for (var i = 0; i < _cache.length; i++) {
      if (_cache[i].id === id || _cache[i].legacy_id === id) return _cache[i];
""",
"""  function listSync() { return Array.isArray(_cache) ? _cache.slice() : []; }
  function isReady()  { return _cacheReady; }
  // sl01: board-only early window. null once the full list is in.
  function earlyListSync() { return (!_cacheReady && Array.isArray(_early)) ? _early.slice() : null; }
  async function ready() { if (!_cacheReady) await _hydrate(); }
  async function list()  { if (!_cacheReady) await _hydrate(); return _cache.slice(); }

  function getById(id) {
    if (!_cache || !id) return null;
    for (var i = 0; i < _cache.length; i++) {
      if (_cache[i].id === id || _cache[i].legacy_id === id) return _cache[i];
""", "sl01 earlyListSync")

c = replace_once(c,
"""    onChange: onChange, isReady: isReady, ready: ready,
    _hydrate: _hydrate, _transformRow: _transformRow, _transformRowForWrite: _transformRowForWrite,
""",
"""    onChange: onChange, isReady: isReady, ready: ready, earlyListSync: earlyListSync,
    _hydrate: _hydrate, _transformRow: _transformRow, _transformRowForWrite: _transformRowForWrite,
""", "sl01 export")

c = replace_once(c,
"""  if (typeof jobs === 'undefined') return;
  if (!window.PentaJobs || !window.PentaJobs.isReady || !window.PentaJobs.isReady()) return;
  var fresh = window.PentaJobs.listSync().map(_enrichJobFromCache);
""",
"""  if (typeof jobs === 'undefined') return;
  if (!window.PentaJobs || !window.PentaJobs.isReady) return;
  var fresh;
  if (window.PentaJobs.isReady()) {
    fresh = window.PentaJobs.listSync().map(_enrichJobFromCache);
  } else {
    // sl01: full history still loading -- paint the board from the early
    // window (today -45d..+90d) so the schedule shows up right away.
    var _early = window.PentaJobs.earlyListSync ? window.PentaJobs.earlyListSync() : null;
    if (!_early) return;
    fresh = _early.map(_enrichJobFromCache);
  }
""", "sl01 mirror")

save(c)
print("sl01 applied")
