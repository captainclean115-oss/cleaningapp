#!/usr/bin/env python3
"""em01 -- employees load fast and never get stuck.

PentaEmployees._hydrate used to run four network steps one after another
(auth.getUser -> users.business_id -> PentaTeams.load (up to 3s) ->
employees), with no time limit. If any one stalled (iOS Safari resuming a
tab is the usual case) every later ready() waited on the same stuck promise,
so the Teams dialog showed "No employees loaded" until a hard refresh.

Now:
  - business id comes from PentaTenant (already known after sign-in), so
    there's no extra auth/users round trip;
  - teams and employees load at the same time;
  - each try is capped at 8s; a stuck try is dropped and retried
    automatically (2s, 5s, 10s, 20s), and a late answer still fills the cache;
  - the Teams dialog says "Loading employees..." and fills itself in when
    they arrive, instead of asking Tom to reopen it.

Run from the repo root:  python3 tools/edit_em01_employees_fast_load.py
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _apply_edits import load, save, replace_once  # noqa: E402

c = load()

c = replace_once(c, """  async function _businessId() {
    var sb = SB();
    if (!sb) return null;
    try {
      var ures = await sb.auth.getUser();
      var user = ures && ures.data && ures.data.user;
      if (!user) return null;
      var pres = await sb.from('users').select('business_id').eq('auth_user_id', user.id).maybeSingle();
      return pres && pres.data && pres.data.business_id || null;
    } catch (e) { console.error('PentaEmployees _businessId error', e); return null; }
  }
""", """  async function _businessId() {
    // em01: the tenant is already known after sign-in -- no network.
    try {
      var known = window.PentaTenant && window.PentaTenant.current && window.PentaTenant.current();
      if (known) return known;
    } catch (e) {}
    var sb = SB();
    if (!sb) return null;
    try {
      // getSession reads the stored session (no auth-server round trip,
      // unlike getUser).
      var sres = await sb.auth.getSession();
      var user = sres && sres.data && sres.data.session && sres.data.session.user;
      if (!user) return null;
      var pres = await sb.from('users').select('business_id').eq('auth_user_id', user.id).maybeSingle();
      return pres && pres.data && pres.data.business_id || null;
    } catch (e) { console.error('PentaEmployees _businessId error', e); return null; }
  }

  // em01: a stuck load is dropped after this long and retried.
  var HYDRATE_TIMEOUT_MS = 8000;
  var RETRY_DELAYS_MS = [2000, 5000, 10000, 20000];
  var _retryCount = 0;
  var _retryTimer = null;
  function _scheduleRetry() {
    if (_cacheReady || _retryTimer || _retryCount >= RETRY_DELAYS_MS.length) return;
    var wait = RETRY_DELAYS_MS[_retryCount++];
    _retryTimer = setTimeout(function () {
      _retryTimer = null;
      if (!_cacheReady) { try { _hydrate(); } catch (e) {} }
    }, wait);
  }
""", "businessId + retry helpers")

c = replace_once(c, """      var bid = await _businessId();
      if (!bid) { return false; }
      // Sprint 6.9: load teams BEFORE employees so _fromRow's team_id lookup
      // resolves to a team name. Failure here is non-fatal — _fromRow falls
      // back to the legacy team_text path.
      try {
        if (window.PentaTeams && typeof window.PentaTeams.load === 'function') {
          await window.PentaTeams.load();
        }
      } catch (e) { console.warn('[Sprint 6.9] PentaTeams.load failed (non-fatal)', e); }
      var res = await sb.from('employees')
        .select('*')
        .eq('business_id', bid)
        .is('deleted_at', null)
        .order('first_name');
      if (res.error) {
        console.error('PentaEmployees hydrate error', res.error);
        return false;
      }
      _cache = (res.data || []).map(_fromRow).filter(function(x){ return x !== null; });
      _cacheReady = true;
      _notify();
      return true;
    })();
    _hydrating = attempt.then(function(ok) {
      if (!ok) _hydrating = null;
      return ok;
    });
    return _hydrating;""", """      var bid = await _businessId();
      if (!bid) { return false; }
      // Sprint 6.9: teams must be loaded before _fromRow so team_id resolves
      // to a team name. em01: load teams and employees AT THE SAME TIME
      // (they used to run one after the other). Teams failing is non-fatal --
      // _fromRow falls back to the legacy team_text path.
      var teamsP = (async function () {
        try {
          if (window.PentaTeams && typeof window.PentaTeams.load === 'function') {
            await window.PentaTeams.load();
          }
        } catch (e) { console.warn('[Sprint 6.9] PentaTeams.load failed (non-fatal)', e); }
      })();
      var empP = sb.from('employees')
        .select('*')
        .eq('business_id', bid)
        .is('deleted_at', null)
        .order('first_name');
      var both = await Promise.all([teamsP, empP]);
      var res = both[1];
      if (res.error) {
        console.error('PentaEmployees hydrate error', res.error);
        return false;
      }
      _cache = (res.data || []).map(_fromRow).filter(function(x){ return x !== null; });
      _cacheReady = true;
      _retryCount = 0;
      _notify();
      return true;
    })();
    // em01: cap each try. A try that stalls is dropped (so the next ready()
    // starts a fresh one instead of waiting forever) and retried on its own;
    // if the stalled one answers later it still fills the cache above.
    var timedOut = new Promise(function (resolve) {
      setTimeout(function () { resolve('timeout'); }, HYDRATE_TIMEOUT_MS);
    });
    var mine = Promise.race([attempt.catch(function (e) { console.error('PentaEmployees hydrate failed', e); return false; }), timedOut])
      .then(function (r) {
        var ok = (r === true) || _cacheReady;
        if (r === 'timeout' && !ok) console.warn('[PentaEmployees] load took over ' + HYDRATE_TIMEOUT_MS + 'ms -- retrying');
        if (!ok) {
          if (_hydrating === mine) _hydrating = null;
          _scheduleRetry();
        }
        return ok;
      });
    _hydrating = mine;
    return _hydrating;""", "hydrate parallel + timeout")

# Teams dialog: friendly loading state that fills itself in.
c = replace_once(c, """  if (_ur.length === 0) {
    html += '<div style="background:rgba(251,191,36,0.10);border:1px solid rgba(251,191,36,0.30);border-radius:10px;padding:14px 16px;margin-bottom:14px;color:var(--text);font-size:13px">'
      + '<div style="font-weight:700;margin-bottom:4px">No employees loaded</div>'
      + '<div style="color:var(--muted)">PentaEmployees facade has <b>' + _facadeLen + '</b> rows (ready=' + (_facadeReady ? 'yes' : 'no') + '). '
      + (_facadeReady && _facadeLen === 0
          ? 'Hydrate finished but returned zero rows — check RLS or the employees table directly.'
          : 'Cache may still be loading. Reopen the dialog in a moment, or hard refresh.')
      + '</div></div>';
  }""", """  if (_ur.length === 0) {
    if (!_facadeReady) {
      // em01: still loading -- this panel repaints itself when they arrive
      // (PentaEmployees.onChange), so no "reopen the dialog" advice.
      html += '<div id="tmgr-emp-loading" style="background:var(--surface2);border:1px solid var(--border);border-radius:10px;padding:14px 16px;margin-bottom:14px;color:var(--muted);font-size:13px;text-align:center">'
        + 'Loading employees…</div>';
      try { if (window.PentaEmployees && window.PentaEmployees.ready) window.PentaEmployees.ready(); } catch (e) {}
    } else {
      html += '<div style="background:rgba(251,191,36,0.10);border:1px solid rgba(251,191,36,0.30);border-radius:10px;padding:14px 16px;margin-bottom:14px;color:var(--text);font-size:13px">'
        + '<div style="font-weight:700;margin-bottom:4px">No employees found</div>'
        + '<div style="color:var(--muted)">The employee list came back empty. Close and reopen Penta; if it stays empty, tell Claude.</div></div>';
    }
  }""", "teams dialog loading state")

save(c)
print("em01 applied")
