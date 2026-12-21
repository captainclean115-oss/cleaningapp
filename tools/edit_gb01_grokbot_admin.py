#!/usr/bin/env python3
"""gb01: Admin -> Connections -> Grokbot (MaidsCore). Penta for Maids only.

The owner pastes the web address Grokbot gave them. From then on, the
schedule, client and day-team changes people make in Penta go to Grokbot
(migration 150), so it can make the same change in MaidsCore. This section
shows whether it's working, sends a test, turns it off/on, and lists the
last changes sent (with Retry for any that failed).

Run: python3 tools/edit_gb01_grokbot_admin.py
"""
import sys, os
sys.path.insert(0, os.path.dirname(__file__))
from _apply_edits import load, save, replace_once

c = load()

SECTION = """    <div class="admin-sec" id="admin-grokbot-sec" data-plan="maids">
      <div style="padding:12px 14px 8px;font-size:11px;font-weight:700;color:rgba(255,255,255,0.60);text-transform:uppercase;letter-spacing:0.08em">Grokbot (MaidsCore)</div>
      <div style="padding:0 14px 8px;font-size:12px;color:rgba(255,255,255,0.55);line-height:1.4">Changes you make in Penta (moved or cancelled cleans, client info, prices, notes, new clients, the day's teams) are sent to Grokbot so it can make the same change in MaidsCore. Changes wait 2 minutes to settle (teams: 3 minutes) before they go.</div>
      <div id="admin-grokbot-body" style="padding:0 14px 12px;font-size:12px;color:rgba(255,255,255,0.75)"></div>
    </div>

"""

c = replace_once(c,
  "    <div class=\"admin-sec\" id=\"admin-geotab-sec\" data-plan=\"standard,maids\">",
  SECTION + "    <div class=\"admin-sec\" id=\"admin-geotab-sec\" data-plan=\"standard,maids\">",
  "grokbot admin section")

MODULE = r"""// ─── PentaGrokbot (gb01) — Admin -> Connections -> Grokbot ───────────
// Reads/writes only through the migration 150 RPCs. The address goes from
// the input straight into set_grokbot_webhook (Vault); only a hint comes back.
window.PentaGrokbot = (function() {
  function _sb() { return window.supabaseClient || (window.PentaAuth && window.PentaAuth.client) || null; }
  function _bid() { return (window.PentaTenant && window.PentaTenant.current && window.PentaTenant.current()) || null; }
  function _esc(s) { return String(s == null ? '' : s).replace(/[<>&"']/g, function(ch){ return ({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;',"'":'&#39;'})[ch]; }); }
  function _toast(m, k) { try { if (typeof _toastSimple === 'function') _toastSimple(m, k || 'info'); else alert(m); } catch (e) {} }
  function _isOwner() { try { return (typeof getCurrentAppRole === 'function') && getCurrentAppRole() === 'owner'; } catch (e) { return false; } }
  function _errMsg(e) { return (e && (e.message || e.error_description || e.error)) || String(e); }
  function _when(t) { try { return new Date(t).toLocaleString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }); } catch (e) { return ''; } }
  var PILL = { pending: ['Waiting', '#fde68a'], sending: ['Sending', '#bfdbfe'], retry: ['Trying again', '#fdba74'],
               sent: ['Sent', '#86efac'], failed: ['Failed', '#fca5a5'], skipped: ['Not needed', 'rgba(255,255,255,0.5)'] };
  var BTN = 'background:rgba(255,255,255,0.06);border:1px solid rgba(255,255,255,0.16);color:#fff;font-family:\'DM Sans\',sans-serif;font-size:13px;font-weight:700;padding:9px 12px;border-radius:10px;cursor:pointer;min-height:40px';
  var BTN_PRI = 'background:rgba(108,143,255,0.18);border:1px solid rgba(108,143,255,0.45);color:#cbd6ff;font-family:\'DM Sans\',sans-serif;font-size:13px;font-weight:700;padding:9px 12px;border-radius:10px;cursor:pointer;min-height:40px';

  async function load() {
    var box = document.getElementById('admin-grokbot-body'); if (!box) return;
    if (window.PentaPlan && !PentaPlan.allows('maids')) { box.innerHTML = ''; return; }
    var sb = _sb(), bid = _bid(); if (!sb || !bid) return;
    box.textContent = 'Loading…';
    var r = await sb.rpc('get_grokbot_status', { p_business_id: bid });
    if (r.error) { box.textContent = 'Could not load: ' + _errMsg(r.error); return; }
    var s = r.data || {}, owner = _isOwner(), h = '';
    if (!s.configured) {
      h += '<div id="admin-grokbot-state" style="margin-bottom:8px">Not set up yet.</div>';
    } else {
      var state = !s.active ? ['Off — nothing is being sent', '#fde68a']
        : s.consecutive_failures > 0 ? ['Problem: ' + (s.last_error || 'Grokbot is not answering'), '#fca5a5']
        : ['On' + (s.last_ok_at ? ' — last sent ' + _when(s.last_ok_at) : ''), '#86efac'];
      h += '<div id="admin-grokbot-state" style="margin-bottom:6px;color:' + state[1] + ';font-weight:700">' + _esc(state[0]) + '</div>'
        + '<div style="margin-bottom:8px">Address: ' + _esc(s.url_hint || '') + '</div>'
        + (s.failed ? '<div style="margin-bottom:8px;color:#fca5a5">' + _esc(s.failed) + ' change' + (s.failed === 1 ? '' : 's') + ' did not reach Grokbot. Make them in MaidsCore by hand, or tap Retry below.</div>' : '');
    }
    if (owner) {
      h += '<label for="admin-grokbot-url" style="display:block;margin:6px 0 4px">' + (s.configured ? 'New Grokbot address' : 'Grokbot address') + '</label>'
        + '<input id="admin-grokbot-url" type="url" inputmode="url" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="https://…" style="width:100%;box-sizing:border-box;background:rgba(255,255,255,0.06);border:1px solid rgba(255,255,255,0.16);color:#fff;font-size:14px;padding:10px;border-radius:8px">'
        + '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px">'
        + '<button id="admin-grokbot-save" style="' + BTN_PRI + '" onclick="PentaGrokbot.save()">Save address</button>'
        + (s.configured ? '<button id="admin-grokbot-test" style="' + BTN + '" onclick="PentaGrokbot.test()">Send test</button>'
            + '<button id="admin-grokbot-toggle" style="' + BTN + '" onclick="PentaGrokbot.toggle(' + (s.active ? 'false' : 'true') + ')">' + (s.active ? 'Turn off' : 'Turn on') + '</button>'
            + '<button id="admin-grokbot-remove" style="' + BTN + '" onclick="PentaGrokbot.remove()">Remove</button>' : '')
        + '</div>';
    } else if (!s.configured) {
      h += '<div>Only the owner can set this up.</div>';
    }
    var rec = s.recent || [];
    if (rec.length) {
      h += '<div style="margin:12px 0 6px;font-weight:700;color:#fff">Recent changes</div><div id="admin-grokbot-recent">';
      rec.slice(0, 15).forEach(function(x) {
        var p = PILL[x.status] || [x.status, '#fff'];
        h += '<div class="gb-row" data-status="' + _esc(x.status) + '" style="padding:8px 0;border-top:1px solid rgba(255,255,255,0.08)">'
          + '<div style="display:flex;justify-content:space-between;gap:8px"><span style="color:' + p[1] + ';font-weight:700">' + _esc(p[0]) + '</span>'
          + '<span style="color:rgba(255,255,255,0.5)">' + _esc(_when(x.sent_at || x.last_at)) + '</span></div>'
          + '<div style="margin-top:3px;line-height:1.4">' + _esc(x.summary || (x.kind === 'day' ? 'Teams for the day' : 'A change')) + '</div>'
          + (x.status === 'failed' || x.status === 'retry' ? '<div style="margin-top:3px;color:#fca5a5">' + _esc(x.last_error || '') + '</div>' : '')
          + (x.status === 'failed' ? '<button style="' + BTN + ';margin-top:6px" onclick="PentaGrokbot.retry(\'' + _esc(x.id) + '\')">Retry</button>' : '')
          + '</div>';
      });
      h += '</div>';
    }
    box.innerHTML = h;
  }
  async function save() {
    var sb = _sb(), bid = _bid(); if (!sb || !bid) return;
    var inp = document.getElementById('admin-grokbot-url'), btn = document.getElementById('admin-grokbot-save');
    var url = ((inp && inp.value) || '').trim();
    if (!/^https:\/\//i.test(url)) { _toast('Paste the address Grokbot gave you. It starts with https://', 'error'); return; }
    if (btn) btn.disabled = true;
    var r = await sb.rpc('set_grokbot_webhook', { p_business_id: bid, p_url: url });
    if (inp) inp.value = '';
    url = '';
    if (btn) btn.disabled = false;
    if (r.error) { _toast('Not saved: ' + _errMsg(r.error), 'error'); return; }
    _toast('Saved. Tap "Send test" to check Grokbot gets it.', 'success');
    load();
  }
  async function test() {
    var sb = _sb(), bid = _bid(); if (!sb || !bid) return;
    var r = await sb.rpc('send_grokbot_test', { p_business_id: bid });
    if (r.error) { _toast('Not sent: ' + _errMsg(r.error), 'error'); return; }
    _toast('Test sent. It goes out within a minute — check Grokbot.', 'success');
    setTimeout(load, 1500);
  }
  async function toggle(on) {
    var sb = _sb(), bid = _bid(); if (!sb || !bid) return;
    if (!on && !window.confirm('Turn off? Changes you make while it is off are NOT sent to Grokbot later.')) return;
    var r = await sb.rpc('set_grokbot_active', { p_business_id: bid, p_active: !!on });
    if (r.error) { _toast('Not changed: ' + _errMsg(r.error), 'error'); return; }
    _toast(on ? 'Grokbot is on.' : 'Grokbot is off.', 'success');
    load();
  }
  async function remove() {
    var sb = _sb(), bid = _bid(); if (!sb || !bid) return;
    if (!window.confirm('Remove the Grokbot address? Nothing more will be sent until you add it again.')) return;
    var r = await sb.rpc('remove_grokbot_webhook', { p_business_id: bid });
    if (r.error) { _toast('Not removed: ' + _errMsg(r.error), 'error'); return; }
    _toast('Removed.', 'success');
    load();
  }
  async function retry(id) {
    var sb = _sb(), bid = _bid(); if (!sb || !bid) return;
    var r = await sb.rpc('retry_grokbot_send', { p_business_id: bid, p_id: id });
    if (r.error) { _toast('Could not retry: ' + _errMsg(r.error), 'error'); return; }
    _toast('Trying again within a minute.', 'success');
    load();
  }
  return { load: load, save: save, test: test, toggle: toggle, remove: remove, retry: retry };
})();

"""

c = replace_once(c,
  "// ─── PentaAgentsPanel (ag01) — Admin -> Claire's agents ──────────────",
  MODULE + "// ─── PentaAgentsPanel (ag01) — Admin -> Claire's agents ──────────────",
  "grokbot module")

c = replace_once(c,
  "  try { PentaPlan.renderAdmin(); PentaPlan.apply(); } catch(e){}\n",
  "  try { PentaPlan.renderAdmin(); PentaPlan.apply(); } catch(e){}\n  try { PentaGrokbot.load(); } catch(e){}\n",
  "admin open hook")

save(c)
print("gb01 applied")
