#!/usr/bin/env python3
"""ak01: Admin -> API keys (migration 152 + penta-api Edge Function).

The owner makes a key for Grokbot (or another tool), picks what it may do
(read / cleans / clients / day teams), sees it ONCE with a Copy button,
and can turn it off. Shows the address to call and the last 25 calls.
Only the owner sees keys (list_api_keys is owner-only); managers see a line
saying so.

Run: python3 tools/edit_ak01_api_keys_admin.py
"""
import sys, os
sys.path.insert(0, os.path.dirname(__file__))
from _apply_edits import load, save, replace_once

c = load()

MODULE = r"""
// ─── PentaApiKeys (ak01) — Admin -> API keys ─────────────────────────
// Keys are made by create_api_key (migration 152): only a hash is stored.
// The new key is shown once here, then the box is cleared on Done.
window.PentaApiKeys = (function() {
  function _sb() { return window.supabaseClient || (window.PentaAuth && window.PentaAuth.client) || null; }
  function _bid() { return (window.PentaTenant && window.PentaTenant.current && window.PentaTenant.current()) || null; }
  function _esc(s) { return String(s == null ? '' : s).replace(/[<>&"']/g, function(ch){ return ({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;',"'":'&#39;'})[ch]; }); }
  function _toast(m, k) { try { if (typeof _toastSimple === 'function') _toastSimple(m, k || 'info'); else alert(m); } catch (e) {} }
  function _isOwner() { try { return (typeof getCurrentAppRole === 'function') && getCurrentAppRole() === 'owner'; } catch (e) { return false; } }
  function _errMsg(e) { return (e && (e.message || e.error_description || e.error)) || String(e); }
  function _when(t) { if (!t) return 'never'; try { return new Date(t).toLocaleString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }); } catch (e) { return ''; } }
  var ENDPOINT = 'https://wymoezilyjmyibmuqqmr.supabase.co/functions/v1/penta-api';
  var SCOPES = [['read', 'Look things up'], ['jobs', 'Move, cancel and add cleans'], ['clients', 'Edit and add clients'], ['teams', 'Set day teams and who is out']];
  var BTN = 'background:rgba(255,255,255,0.06);border:1px solid rgba(255,255,255,0.16);color:#fff;font-family:\'DM Sans\',sans-serif;font-size:13px;font-weight:700;padding:9px 12px;border-radius:10px;cursor:pointer;min-height:40px';
  var BTN_PRI = 'background:rgba(108,143,255,0.18);border:1px solid rgba(108,143,255,0.45);color:#cbd6ff;font-family:\'DM Sans\',sans-serif;font-size:13px;font-weight:700;padding:9px 12px;border-radius:10px;cursor:pointer;min-height:40px';
  var _newKey = null;

  async function load() {
    var box = document.getElementById('admin-apikeys-body'); if (!box) return;
    if (!_isOwner()) { box.innerHTML = '<div>Only the owner can see and make API keys.</div>'; return; }
    var sb = _sb(), bid = _bid(); if (!sb || !bid) return;
    box.textContent = 'Loading…';
    var r = await sb.rpc('list_api_keys', { p_business_id: bid });
    if (r.error) { box.textContent = 'Could not load: ' + _errMsg(r.error); return; }
    var s = r.data || {}, keys = s.keys || [], h = '';
    if (_newKey) {
      h += '<div id="admin-apikeys-new" style="margin-bottom:12px;padding:10px;border:1px solid rgba(134,239,172,0.5);border-radius:10px;background:rgba(134,239,172,0.08)">'
        + '<div style="font-weight:700;color:#86efac;margin-bottom:6px">Your new key. Copy it now. It will not be shown again.</div>'
        + '<input id="admin-apikeys-newkey" readonly value="' + _esc(_newKey) + '" style="width:100%;box-sizing:border-box;padding:9px;border-radius:8px;border:1px solid rgba(255,255,255,0.2);background:rgba(0,0,0,0.3);color:#fff;font-family:monospace;font-size:12px" onclick="this.select()">'
        + '<div style="display:flex;gap:8px;margin-top:8px"><button id="admin-apikeys-copy" style="' + BTN_PRI + '" onclick="PentaApiKeys.copy()">Copy key</button>'
        + '<button id="admin-apikeys-done" style="' + BTN + '" onclick="PentaApiKeys.done()">Done</button></div>'
        + '<div style="margin-top:8px;line-height:1.4">Give it to Grokbot with: address <b>' + _esc(ENDPOINT) + '</b>, header <b>Authorization: Bearer &lt;key&gt;</b>, and a JSON body like {"action":"help"}.</div>'
        + '</div>';
    }
    if (keys.length) {
      h += '<div id="admin-apikeys-list">';
      keys.forEach(function(k) {
        h += '<div class="ak-row" data-active="' + (k.active ? '1' : '0') + '" style="padding:8px 0;border-top:1px solid rgba(255,255,255,0.08)">'
          + '<div style="display:flex;justify-content:space-between;gap:8px"><span style="font-weight:700;color:#fff">' + _esc(k.name) + ' <span style="color:rgba(255,255,255,0.5);font-weight:400">' + _esc(k.hint) + '</span></span>'
          + '<span style="color:' + (k.active ? '#86efac' : 'rgba(255,255,255,0.5)') + ';font-weight:700">' + (k.active ? 'On' : 'Off') + '</span></div>'
          + '<div style="margin-top:3px">Can: ' + _esc((k.scopes || []).map(function(sc){ var f = SCOPES.filter(function(x){ return x[0] === sc; })[0]; return f ? f[1].toLowerCase() : sc; }).join(', ')) + '</div>'
          + '<div style="margin-top:2px;color:rgba(255,255,255,0.5)">Last used: ' + _esc(_when(k.last_used_at)) + '</div>'
          + (k.active ? '<button style="' + BTN + ';margin-top:6px" onclick="PentaApiKeys.revoke(\'' + _esc(k.id) + '\', \'' + _esc(String(k.name).replace(/'/g, '')) + '\')">Turn off</button>' : '')
          + '</div>';
      });
      h += '</div>';
    } else if (!_newKey) {
      h += '<div style="margin-bottom:8px">No keys yet.</div>';
    }
    h += '<div style="margin-top:12px;font-weight:700;color:#fff">Make a key</div>'
      + '<input id="admin-apikeys-name" type="text" autocomplete="off" placeholder="Name, e.g. Grokbot" maxlength="60" style="width:100%;box-sizing:border-box;margin:6px 0;padding:9px;border-radius:8px;border:1px solid rgba(255,255,255,0.2);background:rgba(0,0,0,0.25);color:#fff;font-size:14px">';
    SCOPES.forEach(function(sc) {
      h += '<label style="display:flex;align-items:center;gap:8px;padding:5px 0;cursor:pointer"><input type="checkbox" class="ak-scope" value="' + sc[0] + '" checked> ' + _esc(sc[1]) + '</label>';
    });
    h += '<button id="admin-apikeys-create" style="' + BTN_PRI + ';margin-top:6px" onclick="PentaApiKeys.create()">Make key</button>';
    var rec = s.recent || [];
    if (rec.length) {
      h += '<div style="margin:14px 0 6px;font-weight:700;color:#fff">Recent calls</div><div id="admin-apikeys-recent">';
      rec.forEach(function(x) {
        h += '<div class="ak-call" style="padding:6px 0;border-top:1px solid rgba(255,255,255,0.08)">'
          + '<div style="display:flex;justify-content:space-between;gap:8px"><span style="color:' + (x.ok ? '#86efac' : '#fca5a5') + ';font-weight:700">' + _esc(x.key_name) + ' · ' + _esc(x.action) + '</span>'
          + '<span style="color:rgba(255,255,255,0.5)">' + _esc(_when(x.at)) + '</span></div>'
          + ((x.summary || x.error) ? '<div style="margin-top:2px;' + (x.ok ? '' : 'color:#fca5a5') + '">' + _esc(x.ok ? x.summary : x.error) + '</div>' : '')
          + '</div>';
      });
      h += '</div>';
    }
    box.innerHTML = h;
  }
  async function create() {
    var sb = _sb(), bid = _bid(); if (!sb || !bid) return;
    var name = ((document.getElementById('admin-apikeys-name') || {}).value || '').trim();
    var scopes = Array.prototype.slice.call(document.querySelectorAll('#admin-apikeys-body .ak-scope:checked')).map(function(x){ return x.value; });
    if (!name) { _toast('Give the key a name, like Grokbot.', 'error'); return; }
    if (!scopes.length) { _toast('Tick at least one thing the key may do.', 'error'); return; }
    var btn = document.getElementById('admin-apikeys-create'); if (btn) btn.disabled = true;
    var r = await sb.rpc('create_api_key', { p_business_id: bid, p_name: name, p_scopes: scopes });
    if (btn) btn.disabled = false;
    if (r.error) { _toast('Not made: ' + _errMsg(r.error), 'error'); return; }
    _newKey = r.data && r.data.key;
    load();
  }
  async function copy() {
    var inp = document.getElementById('admin-apikeys-newkey'); if (!inp) return;
    try { await navigator.clipboard.writeText(inp.value); _toast('Key copied.', 'success'); }
    catch (e) { inp.select(); try { document.execCommand('copy'); _toast('Key copied.', 'success'); } catch (e2) { _toast('Press and hold the key to copy it.', 'info'); } }
  }
  function done() { _newKey = null; load(); }
  async function revoke(id, name) {
    var sb = _sb(), bid = _bid(); if (!sb || !bid) return;
    if (!window.confirm('Turn off the key "' + name + '"? Anything using it stops working right away.')) return;
    var r = await sb.rpc('revoke_api_key', { p_business_id: bid, p_id: id });
    if (r.error) { _toast('Not turned off: ' + _errMsg(r.error), 'error'); return; }
    _toast('Key turned off.', 'success');
    load();
  }
  return { load: load, create: create, copy: copy, done: done, revoke: revoke };
})();
"""

c = replace_once(c,
  "\n// ─── PentaAgentsPanel (ag01) — Admin -> Claire's agents ──────────────\n",
  MODULE + "\n// ─── PentaAgentsPanel (ag01) — Admin -> Claire's agents ──────────────\n",
  "module")

c = replace_once(c,
  "  try { PentaGrokbot.load(); } catch(e){}\n",
  "  try { PentaGrokbot.load(); } catch(e){}\n  try { PentaApiKeys.load(); } catch(e){}\n",
  "load on admin open")

c = replace_once(c,
  """    <div class="admin-sec" id="admin-geotab-sec" data-plan="standard,maids">""",
  """    <div class="admin-sec" id="admin-apikeys-sec" data-plan="standard,maids">
      <div style="padding:12px 14px 8px;font-size:11px;font-weight:700;color:rgba(255,255,255,0.60);text-transform:uppercase;letter-spacing:0.08em">API keys</div>
      <div style="padding:0 14px 8px;font-size:12px;color:rgba(255,255,255,0.55);line-height:1.4">Let Grokbot (or another tool you trust) work in Penta directly: look up the schedule, move or cancel cleans, update clients, set the day's teams. Every call is listed below. Key, alarm and gate codes are never shared or saved.</div>
      <div id="admin-apikeys-body" style="padding:0 14px 12px;font-size:12px;color:rgba(255,255,255,0.75)"></div>
    </div>

    <div class="admin-sec" id="admin-geotab-sec" data-plan="standard,maids">""",
  "section html")

save(c)
print("ak01 applied")
