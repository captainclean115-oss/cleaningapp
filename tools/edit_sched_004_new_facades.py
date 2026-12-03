#!/usr/bin/env python3
"""Scheduling Intelligence Engine, Phase 1, Step 2 -- two new facades:
PentaEmployeeCompat (migration 127) and PentaClientAvoid (migration
128). Same in-memory-cache/listSync/onChange/ready pattern as
PentaForms. No realtime subscription -- low-churn settings-style
tables, same choice migration 121 made for business_profit_targets."""
import sys
sys.path.insert(0, "tools")
from _apply_edits import apply_edits

NEW_FACADES = '''
// =====================================================================
// PentaEmployeeCompat — Scheduling Intelligence Engine Phase 1
// (migration 127). One canonical row per unordered employee pair;
// mutual visibility lives in the READ (pairsFor), never in storage --
// see migration 127's own comment for why. Mirrors PentaForms' facade
// pattern: in-memory cache, listSync()/onChange()/ready() for
// consumers. No realtime -- low-churn settings-style table, same
// choice migration 121 made for business_profit_targets.
// =====================================================================
window.PentaEmployeeCompat = (function() {
  function SB() { return window.supabaseClient || (window.PentaAuth && window.PentaAuth.client) || null; }

  var _cache = [];
  var _cacheReady = false;
  var _hydrating = null;
  var _listeners = [];

  function _notify() {
    for (var i = 0; i < _listeners.length; i++) {
      try { _listeners[i](); } catch (e) { console.warn('[PentaEmployeeCompat] listener threw', e); }
    }
  }

  function _businessId() {
    if (_cache && _cache.length && _cache[0].business_id) return _cache[0].business_id;
    if (window.PentaEmployees && window.PentaEmployees.listSync) {
      var emps = window.PentaEmployees.listSync();
      if (emps && emps.length && emps[0].business_id) return emps[0].business_id;
    }
    return null;
  }

  async function _hydrate() {
    if (_hydrating) return _hydrating;
    var sb = SB();
    if (!sb) return false;
    _hydrating = (async function() {
      var bid = _businessId();
      if (!bid) { _hydrating = null; return false; }
      var res = await sb.from('employee_compatibility').select('*').eq('business_id', bid);
      if (res.error) {
        console.error('[PentaEmployeeCompat] hydrate error', res.error);
        _hydrating = null;
        return false;
      }
      _cache = res.data || [];
      _cacheReady = true;
      _notify();
      _hydrating = null;
      return true;
    })();
    return _hydrating;
  }

  function listSync() { return Array.isArray(_cache) ? _cache.slice() : []; }
  function isReady()  { return _cacheReady; }
  async function ready() { if (!_cacheReady) await _hydrate(); }

  function onChange(fn) {
    _listeners.push(fn);
    return function unsub() {
      var i = _listeners.indexOf(fn);
      if (i >= 0) _listeners.splice(i, 1);
    };
  }

  // { hard: [employeeId...], soft: [employeeId...] } for the given
  // employee -- reads whichever side of each canonical row matches.
  // This is where mutual visibility actually lives, not how the row
  // was written.
  function pairsFor(employeeId) {
    var hard = [], soft = [];
    for (var i = 0; i < _cache.length; i++) {
      var row = _cache[i];
      var other = null;
      if (row.employee_id_low === employeeId) other = row.employee_id_high;
      else if (row.employee_id_high === employeeId) other = row.employee_id_low;
      if (other == null) continue;
      (row.hard ? hard : soft).push(other);
    }
    return { hard: hard, soft: soft };
  }

  // employeeIdA/employeeIdB may be passed in EITHER order -- migration
  // 127's trigger normalizes to (low, high) before the ON CONFLICT
  // target is evaluated.
  async function add(employeeIdA, employeeIdB, hard, note) {
    var sb = SB();
    if (!sb) throw new Error('PentaEmployeeCompat.add: no Supabase client');
    var bid = _businessId();
    if (!bid) throw new Error('PentaEmployeeCompat.add: business_id could not be derived');
    if (!employeeIdA || !employeeIdB || employeeIdA === employeeIdB) {
      throw new Error('PentaEmployeeCompat.add: two distinct employee ids required');
    }
    var res = await sb.from('employee_compatibility')
      .upsert({
        business_id: bid,
        employee_id_low: employeeIdA,
        employee_id_high: employeeIdB,
        hard: !!hard,
        note: note || null
      }, { onConflict: 'employee_id_low,employee_id_high' })
      .select()
      .maybeSingle();
    if (res.error) throw res.error;
    if (res.data) {
      var idx = _cache.findIndex(function(r) { return r.id === res.data.id; });
      if (idx >= 0) _cache[idx] = res.data; else _cache.push(res.data);
      _notify();
    }
    return res.data;
  }

  async function remove(employeeIdA, employeeIdB) {
    var sb = SB();
    if (!sb) throw new Error('PentaEmployeeCompat.remove: no Supabase client');
    var res = await sb.from('employee_compatibility')
      .delete()
      .or('and(employee_id_low.eq.' + employeeIdA + ',employee_id_high.eq.' + employeeIdB + '),and(employee_id_low.eq.' + employeeIdB + ',employee_id_high.eq.' + employeeIdA + ')');
    if (res.error) throw res.error;
    _cache = _cache.filter(function(r) {
      var matches = (r.employee_id_low === employeeIdA && r.employee_id_high === employeeIdB) ||
                    (r.employee_id_low === employeeIdB && r.employee_id_high === employeeIdA);
      return !matches;
    });
    _notify();
  }

  return {
    listSync: listSync, isReady: isReady, ready: ready, onChange: onChange,
    pairsFor: pairsFor, add: add, remove: remove, _hydrate: _hydrate
  };
})();

// =====================================================================
// PentaClientAvoid — Scheduling Intelligence Engine Phase 1 (migration
// 128). Client -> employee hard-avoid list, one-directional. No
// mirrored storage on the employee side -- reverseFor() is a read-only
// lookup over the same rows, not a duplicate.
// =====================================================================
window.PentaClientAvoid = (function() {
  function SB() { return window.supabaseClient || (window.PentaAuth && window.PentaAuth.client) || null; }

  var _cache = [];
  var _cacheReady = false;
  var _hydrating = null;
  var _listeners = [];

  function _notify() {
    for (var i = 0; i < _listeners.length; i++) {
      try { _listeners[i](); } catch (e) { console.warn('[PentaClientAvoid] listener threw', e); }
    }
  }

  function _businessId() {
    if (_cache && _cache.length && _cache[0].business_id) return _cache[0].business_id;
    if (window.PentaEmployees && window.PentaEmployees.listSync) {
      var emps = window.PentaEmployees.listSync();
      if (emps && emps.length && emps[0].business_id) return emps[0].business_id;
    }
    return null;
  }

  async function _hydrate() {
    if (_hydrating) return _hydrating;
    var sb = SB();
    if (!sb) return false;
    _hydrating = (async function() {
      var bid = _businessId();
      if (!bid) { _hydrating = null; return false; }
      var res = await sb.from('client_avoid_employees').select('*').eq('business_id', bid);
      if (res.error) {
        console.error('[PentaClientAvoid] hydrate error', res.error);
        _hydrating = null;
        return false;
      }
      _cache = res.data || [];
      _cacheReady = true;
      _notify();
      _hydrating = null;
      return true;
    })();
    return _hydrating;
  }

  function listSync() { return Array.isArray(_cache) ? _cache.slice() : []; }
  function isReady()  { return _cacheReady; }
  async function ready() { if (!_cacheReady) await _hydrate(); }

  function onChange(fn) {
    _listeners.push(fn);
    return function unsub() {
      var i = _listeners.indexOf(fn);
      if (i >= 0) _listeners.splice(i, 1);
    };
  }

  // Which employee ids this client must never be assigned.
  function listFor(clientId) {
    return _cache.filter(function(r) { return r.client_id === clientId; }).map(function(r) { return r.employee_id; });
  }

  // Which client ids avoid this employee -- read-only reverse lookup,
  // no stored duplicate.
  function reverseFor(employeeId) {
    return _cache.filter(function(r) { return r.employee_id === employeeId; }).map(function(r) { return r.client_id; });
  }

  async function add(clientId, employeeId, note) {
    var sb = SB();
    if (!sb) throw new Error('PentaClientAvoid.add: no Supabase client');
    var bid = _businessId();
    if (!bid) throw new Error('PentaClientAvoid.add: business_id could not be derived');
    var res = await sb.from('client_avoid_employees')
      .upsert({ business_id: bid, client_id: clientId, employee_id: employeeId, note: note || null }, { onConflict: 'client_id,employee_id' })
      .select()
      .maybeSingle();
    if (res.error) throw res.error;
    if (res.data) {
      var idx = _cache.findIndex(function(r) { return r.id === res.data.id; });
      if (idx >= 0) _cache[idx] = res.data; else _cache.push(res.data);
      _notify();
    }
    return res.data;
  }

  async function remove(clientId, employeeId) {
    var sb = SB();
    if (!sb) throw new Error('PentaClientAvoid.remove: no Supabase client');
    var res = await sb.from('client_avoid_employees').delete().eq('client_id', clientId).eq('employee_id', employeeId);
    if (res.error) throw res.error;
    _cache = _cache.filter(function(r) { return !(r.client_id === clientId && r.employee_id === employeeId); });
    _notify();
  }

  return {
    listSync: listSync, isReady: isReady, ready: ready, onChange: onChange,
    listFor: listFor, reverseFor: reverseFor, add: add, remove: remove, _hydrate: _hydrate
  };
})();
'''

edits = [
    (
        "insert PentaEmployeeCompat + PentaClientAvoid facades after PentaEmployees",
        "    _toRow: _toRow,\n"
        "    _fromRow: _fromRow\n"
        "  };\n"
        "})();\n"
        "\n"
        "// =====================================================================\n"
        "// PentaForms — Sprint 8: Supabase-backed employee form submissions.",
        "    _toRow: _toRow,\n"
        "    _fromRow: _fromRow\n"
        "  };\n"
        "})();\n"
        + NEW_FACADES +
        "\n"
        "// =====================================================================\n"
        "// PentaForms — Sprint 8: Supabase-backed employee form submissions.",
    ),
]

apply_edits(edits)
