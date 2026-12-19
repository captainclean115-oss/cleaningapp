#!/usr/bin/env python3
"""ag01 (W1d): Agents panel.

Admin -> "Claire's agents" opens a full-screen panel with six tabs:
  Ask Claire   -- talk to the server-side agents (penta-agents op:ask)
  Waiting      -- the approval queue + open alerts (texts are edited, then
                  sent through _sendSMS so the STOP list still applies)
  Activity     -- what the agents did / would have done, day by day
                  (get_agent_shadow_report)
  Modes        -- Off / Watch only / Ask me first / On its own, per job
                  (set_agent_mode; owner only; customer texts/emails can
                  never be "On its own")
  STOP list    -- add / remove (remove = owner only, reason required)
  MaidsCore    -- login status, save login (password goes straight to the
                  database vault RPC and is never shown again), clear block

Run: python3 tools/edit_ag01_agents_panel.py
"""
import sys, os
sys.path.insert(0, os.path.dirname(__file__))
from _apply_edits import load, save, replace_once

c = load()

# ── 1. CSS ───────────────────────────────────────────────────────────────
CSS_ANCHOR = "/* ═════ ADMIN SCREEN (tight build — manager only) ═════ */"
CSS = r"""/* ag01: Agents panel (Admin -> Claire's agents). White, big type, one thing per row. */
#agents-view { display: none; position: fixed; inset: 0; z-index: 270; background: #F6F5FB;
  flex-direction: column; overflow: hidden; color: var(--text); font-family: 'DM Sans', sans-serif; }
#agents-view.active { display: flex; }
#agents-view .ag-top { flex: 0 0 auto; padding: calc(var(--safe-top) + 10px) 14px 8px; display: flex; align-items: center; gap: 10px;
  background: rgba(255,255,255,0.95); border-bottom: 1px solid rgba(42,40,64,0.10); }
#agents-view .ag-back { width: 40px; height: 40px; border-radius: 50%; border: 1px solid rgba(42,40,64,0.14); background: #F1F0F7;
  color: var(--text); font-size: 24px; line-height: 1; cursor: pointer; padding: 0; display: flex; align-items: center; justify-content: center; }
#agents-view .ag-title { flex: 1; text-align: center; font-size: 19px; font-weight: 800; }
#agents-view .ag-tabs { flex: 0 0 auto; display: flex; flex-wrap: wrap; justify-content: center; gap: 6px; padding: 10px 12px; background: #fff;
  border-bottom: 1px solid rgba(42,40,64,0.08); -webkit-overflow-scrolling: touch; scrollbar-width: none; }
#agents-view .ag-tabs::-webkit-scrollbar { display: none; }
#agents-view .ag-tab { flex: 0 0 auto; border: 1px solid rgba(42,40,64,0.14); background: #F4F3FA; color: var(--muted);
  font-family: inherit; font-size: 15px; font-weight: 700; padding: 8px 14px; min-height: 40px; border-radius: 999px; cursor: pointer; white-space: nowrap; }
#agents-view .ag-tab.active { background: var(--accent); border-color: var(--accent); color: #fff; }
#agents-view .ag-tab .ag-count { display: inline-block; min-width: 20px; padding: 0 6px; margin-left: 6px; border-radius: 999px;
  background: #FF3B30; color: #fff; font-size: 12px; line-height: 20px; text-align: center; }
#agents-view .ag-body { flex: 1 1 auto; overflow-y: auto; -webkit-overflow-scrolling: touch; padding: 14px 14px calc(env(safe-area-inset-bottom) + 40px); }
#agents-view .ag-pane { display: none; }
#agents-view .ag-pane.active { display: block; }
#agents-view .ag-card { background: #fff; border: 1px solid rgba(42,40,64,0.10); border-radius: 16px; padding: 14px; margin-bottom: 12px;
  box-shadow: 0 1px 3px rgba(42,40,64,0.05); }
#agents-view .ag-h { font-size: 17px; font-weight: 800; margin: 0 0 4px; }
#agents-view .ag-sub { font-size: 14px; color: var(--muted); line-height: 1.4; }
#agents-view .ag-empty { text-align: center; color: var(--muted); font-size: 15px; padding: 28px 10px; }
#agents-view .ag-pill { display: inline-block; font-size: 12px; font-weight: 800; padding: 3px 9px; border-radius: 999px; background: #EEF0FF; color: #3046b8; }
#agents-view .ag-pill.wait { background: #FEF3C7; color: #92400e; }
#agents-view .ag-pill.bad { background: #FEE2E2; color: #b91c1c; }
#agents-view .ag-pill.good { background: #DCFCE7; color: #047857; }
#agents-view .ag-pill.grey { background: #F1F0F7; color: var(--muted); }
#agents-view .ag-btn { font-family: inherit; font-size: 16px; font-weight: 700; padding: 11px 14px; border-radius: 12px; cursor: pointer;
  border: 1px solid rgba(42,40,64,0.18); background: #F4F3FA; color: var(--text); }
#agents-view .ag-btn.primary { background: var(--accent); border-color: var(--accent); color: #fff; }
#agents-view .ag-btn.danger { background: #fff; border-color: #fca5a5; color: #b91c1c; }
#agents-view .ag-btn:disabled { opacity: 0.5; }
#agents-view .ag-row { display: flex; gap: 8px; margin-top: 10px; }
#agents-view .ag-row > .ag-btn { flex: 1; }
#agents-view input, #agents-view select, #agents-view textarea { width: 100%; box-sizing: border-box; font-family: inherit; font-size: 16px;
  color: var(--text); background: #F4F3FA; border: 1px solid rgba(42,40,64,0.20); border-radius: 10px; padding: 10px 12px; }
#agents-view textarea { min-height: 96px; resize: vertical; line-height: 1.4; }
#agents-view label.ag-lbl { display: block; font-size: 14px; font-weight: 700; color: var(--muted); margin: 10px 0 4px; }
#agents-view .ag-mode-row { display: flex; align-items: center; gap: 10px; padding: 10px 0; border-top: 1px solid rgba(42,40,64,0.08); }
#agents-view .ag-mode-row:first-of-type { border-top: none; }
#agents-view .ag-mode-row > div { flex: 1; min-width: 0; font-size: 15px; line-height: 1.35; }
#agents-view .ag-mode-row select { flex: 0 0 150px; width: 150px; padding: 8px; }
#agents-view .ag-chat { display: flex; flex-direction: column; gap: 10px; margin-bottom: 12px; }
#agents-view .ag-msg { max-width: 88%; padding: 10px 13px; border-radius: 16px; font-size: 16px; line-height: 1.45; white-space: pre-wrap; word-wrap: break-word; }
#agents-view .ag-msg.me { align-self: flex-end; background: var(--accent); color: #fff; border-bottom-right-radius: 4px; }
#agents-view .ag-msg.claire { align-self: flex-start; background: #fff; border: 1px solid rgba(42,40,64,0.10); border-bottom-left-radius: 4px; }
#agents-view .ag-act { font-size: 14px; padding: 8px 0; border-top: 1px solid rgba(42,40,64,0.08); line-height: 1.4; }
#agents-view .ag-act:first-child { border-top: none; }
#agents-view .ag-daybar { display: flex; align-items: center; gap: 8px; margin-bottom: 12px; }
#agents-view .ag-daybar .ag-btn { flex: 0 0 48px; padding: 9px 0; }
#agents-view .ag-daybar .ag-day { flex: 1; text-align: center; font-size: 16px; font-weight: 800; }
"""
c = replace_once(c, CSS_ANCHOR, CSS + "\n" + CSS_ANCHOR, "css")

# ── 2. Admin entry ───────────────────────────────────────────────────────
ADMIN_ANCHOR = '    <div class="admin-group">Connections</div>\n'
ADMIN = '''    <div class="admin-group">Claire's agents</div>
    <div class="admin-sec" id="admin-agents-sec">
      <div style="padding:12px 14px 4px;font-size:11px;font-weight:700;color:rgba(255,255,255,0.60);text-transform:uppercase;letter-spacing:0.08em">Agents</div>
      <div style="padding:0 14px 8px;font-size:12px;color:rgba(255,255,255,0.6);line-height:1.4">Ask Claire, approve what is waiting, see what the agents did, and set what each one may do.</div>
      <div class="admin-row" style="gap:8px">
        <button id="admin-agents-open" onclick="PentaAgentsPanel.open()" style="flex:1;background:rgba(108,143,255,0.18);border:1px solid rgba(108,143,255,0.45);color:#cbd6ff;font-family:'DM Sans',sans-serif;font-size:13px;font-weight:700;padding:10px;border-radius:10px;cursor:pointer">✨ Open agents</button>
      </div>
      <div id="admin-agents-status" style="padding:0 14px 12px;font-size:12px;color:rgba(255,255,255,0.6)"></div>
    </div>

'''
c = replace_once(c, ADMIN_ANCHOR, ADMIN + ADMIN_ANCHOR, "admin entry")

# ── 3. Panel markup ──────────────────────────────────────────────────────
VIEW_ANCHOR = '<div id="admin-view" aria-hidden="true">'
VIEW = '''<div id="agents-view" aria-hidden="true">
  <div class="ag-top">
    <button class="ag-back" onclick="PentaAgentsPanel.close()" aria-label="Back">‹</button>
    <div class="ag-title">Claire's agents</div>
    <div style="width:40px"></div>
  </div>
  <div class="ag-tabs" role="tablist">
    <button class="ag-tab" data-tab="ask" onclick="PentaAgentsPanel.tab('ask')">Ask Claire</button>
    <button class="ag-tab" data-tab="waiting" onclick="PentaAgentsPanel.tab('waiting')">Waiting<span class="ag-count" id="ag-wait-count" style="display:none"></span></button>
    <button class="ag-tab" data-tab="activity" onclick="PentaAgentsPanel.tab('activity')">Activity</button>
    <button class="ag-tab" data-tab="modes" onclick="PentaAgentsPanel.tab('modes')">Modes</button>
    <button class="ag-tab" data-tab="stop" onclick="PentaAgentsPanel.tab('stop')">STOP list</button>
    <button class="ag-tab" data-tab="maidscore" onclick="PentaAgentsPanel.tab('maidscore')">MaidsCore</button>
  </div>
  <div class="ag-body">
    <div class="ag-pane" id="ag-pane-ask">
      <div class="ag-chat" id="ag-chat"><div class="ag-msg claire">Hi Tom. Ask me about the schedule, a client, or texts. Anything I want to do waits for you in Waiting.</div></div>
      <div class="ag-card">
        <textarea id="ag-ask-input" placeholder="Ask Claire…" style="min-height:70px"></textarea>
        <div class="ag-row"><button class="ag-btn" onclick="PentaAgentsPanel.newChat()">New chat</button><button class="ag-btn primary" id="ag-ask-send" onclick="PentaAgentsPanel.ask()">Send</button></div>
      </div>
    </div>
    <div class="ag-pane" id="ag-pane-waiting"><div id="ag-alerts"></div><div id="ag-queue"></div></div>
    <div class="ag-pane" id="ag-pane-activity">
      <div class="ag-daybar"><button class="ag-btn" onclick="PentaAgentsPanel.day(-1)" aria-label="Previous day">‹</button><div class="ag-day" id="ag-day-label"></div><button class="ag-btn" onclick="PentaAgentsPanel.day(1)" aria-label="Next day">›</button></div>
      <div id="ag-activity"></div>
    </div>
    <div class="ag-pane" id="ag-pane-modes"><div id="ag-modes"></div></div>
    <div class="ag-pane" id="ag-pane-stop">
      <div class="ag-card">
        <div class="ag-h">Add a number</div>
        <div class="ag-sub">Nobody on this list gets a text from the app, ever. Claire can't draft to them either.</div>
        <label class="ag-lbl" for="ag-stop-phone">Phone</label><input id="ag-stop-phone" type="tel" inputmode="tel" placeholder="(508) 555-0100">
        <label class="ag-lbl" for="ag-stop-reason">Why</label>
        <select id="ag-stop-reason"><option value="customer_request">Customer asked</option><option value="stop_keyword">Texted STOP</option><option value="do_not_contact">Do not contact</option><option value="legal">Legal</option><option value="manual">Other</option></select>
        <label class="ag-lbl" for="ag-stop-note">Note (optional)</label><input id="ag-stop-note" type="text">
        <div class="ag-row"><button class="ag-btn primary" onclick="PentaAgentsPanel.stopAdd()">Add to STOP list</button></div>
      </div>
      <div id="ag-stop-list"></div>
    </div>
    <div class="ag-pane" id="ag-pane-maidscore"><div id="ag-mc"></div></div>
  </div>
</div>

'''
c = replace_once(c, VIEW_ANCHOR, VIEW + VIEW_ANCHOR, "view")

# ── 4. Logic ─────────────────────────────────────────────────────────────
JS_ANCHOR = "// ─── PentaClaireDrafts — Claire's text replies, approved by Tom ──────"
JS = r"""// ─── PentaAgentsPanel (ag01) — Admin -> Claire's agents ──────────────
// Reads/writes only through the mig 138/140 RPCs and RLS-scoped selects;
// customer texts still leave through _sendSMS (STOP list + send-sms checks).
// The MaidsCore password goes from the input straight into
// set_maidscore_credentials (Vault) and the input is cleared right after.
window.PentaAgentsPanel = (function() {
  function _sb() { return window.supabaseClient || (window.PentaAuth && window.PentaAuth.client) || null; }
  function _bid() { return (window.PentaTenant && window.PentaTenant.current && window.PentaTenant.current()) || null; }
  function _esc(s) { return String(s == null ? '' : s).replace(/[<>&"']/g, function(ch){ return ({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;',"'":'&#39;'})[ch]; }); }
  function _toast(m, k) { try { if (typeof _toastSimple === 'function') _toastSimple(m, k || 'info'); else alert(m); } catch (e) {} }
  function _isOwner() { try { return (typeof getCurrentAppRole === 'function') && getCurrentAppRole() === 'owner'; } catch (e) { return false; } }
  function _errMsg(e) { return (e && (e.message || e.error_description || e.error)) || String(e); }
  function _fmtPhone(p) {
    var d = String(p || '').replace(/\D/g, '').slice(-10);
    return d.length === 10 ? '(' + d.slice(0,3) + ') ' + d.slice(3,6) + '-' + d.slice(6) : String(p || '');
  }
  function _todayNY() { return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date()); }
  function _addDays(iso, n) { var d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
  function _dayLabel(iso) {
    if (iso === _todayNY()) return 'Today';
    if (iso === _addDays(_todayNY(), -1)) return 'Yesterday';
    return new Date(iso + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
  }
  function _time(ts) { try { return new Date(ts).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' }); } catch (e) { return ''; } }

  var AGENT_NAMES = { claire: 'Claire', scheduling: 'Scheduling', client: 'Clients', sales: 'Sales' };
  var MODE_LABELS = { off: 'Off', shadow: 'Watch only', approval: 'Ask me first', live: 'On its own' };
  var STATUS = {
    shadow_logged: ['Watch only — not done', 'grey'], pending_approval: ['Waiting for you', 'wait'],
    approved: ['Approved', 'good'], rejected: ['Rejected', 'grey'], executed: ['Done', 'good'],
    failed: ['Failed', 'bad'], blocked: ['Blocked', 'bad'], expired: ['Expired', 'grey']
  };
  var NEVER_LIVE = { outbound_sms: 1, outbound_email: 1 };
  function _pill(status) { var s = STATUS[status] || [status, 'grey']; return '<span class="ag-pill ' + s[1] + '">' + _esc(s[0]) + '</span>'; }

  var _tab = 'waiting', _day = null, _queue = [], _conv = null, _asking = false;

  function _el(id) { return document.getElementById(id); }

  function open(tab) {
    var v = _el('agents-view'); if (!v) return;
    v.classList.add('active'); v.setAttribute('aria-hidden', 'false');
    document.body.classList.add('overlay-open');
    _day = _todayNY();
    show(tab || 'waiting');
    refreshBadge();
  }
  function close() {
    var v = _el('agents-view'); if (!v) return;
    v.classList.remove('active'); v.setAttribute('aria-hidden', 'true');
    var adminOpen = document.getElementById('admin-view');
    if (!(adminOpen && adminOpen.classList.contains('active'))) document.body.classList.remove('overlay-open');
    refreshBadge();
  }
  function show(tab) {
    _tab = tab;
    var tabs = document.querySelectorAll('#agents-view .ag-tab');
    for (var i = 0; i < tabs.length; i++) tabs[i].classList.toggle('active', tabs[i].getAttribute('data-tab') === tab);
    var panes = document.querySelectorAll('#agents-view .ag-pane');
    for (var j = 0; j < panes.length; j++) panes[j].classList.toggle('active', panes[j].id === 'ag-pane-' + tab);
    if (tab === 'waiting') loadWaiting();
    else if (tab === 'activity') loadActivity();
    else if (tab === 'modes') loadModes();
    else if (tab === 'stop') loadStop();
    else if (tab === 'maidscore') loadMaidsCore();
  }

  // ── badge / Admin status line ──
  async function refreshBadge() {
    var sb = _sb(), bid = _bid(); if (!sb || !bid) return;
    try {
      var q = await sb.from('agent_actions').select('id', { count: 'exact', head: true })
        .eq('business_id', bid).eq('status', 'pending_approval');
      var a = await sb.from('agent_alerts').select('id', { count: 'exact', head: true })
        .eq('business_id', bid).is('acknowledged_at', null);
      var n = (q && q.count) || 0, al = (a && a.count) || 0;
      var badge = _el('ag-wait-count');
      if (badge) { badge.textContent = String(n + al); badge.style.display = (n + al) ? '' : 'none'; }
      var st = _el('admin-agents-status');
      if (st) st.textContent = (n || al) ? ((n ? n + ' waiting for you' : '') + (n && al ? ' · ' : '') + (al ? al + ' alert' + (al === 1 ? '' : 's') : '')) : 'Nothing waiting.';
    } catch (e) { console.warn('[Agents] badge failed', e); }
  }

  // ── Waiting: alerts + approval queue ──
  async function loadWaiting() {
    var sb = _sb(), bid = _bid(), box = _el('ag-queue'), abox = _el('ag-alerts');
    if (!sb || !bid || !box) return;
    box.innerHTML = '<div class="ag-empty">Loading…</div>';
    var res = await sb.from('agent_actions').select('id, agent, capability, kind, summary, payload, created_at')
      .eq('business_id', bid).eq('status', 'pending_approval').order('created_at', { ascending: true }).limit(100);
    var al = await sb.from('agent_alerts').select('id, severity, title, body, created_at')
      .eq('business_id', bid).is('acknowledged_at', null).order('created_at', { ascending: false }).limit(20);
    if (res.error) { box.innerHTML = '<div class="ag-empty">Could not load: ' + _esc(_errMsg(res.error)) + '</div>'; return; }
    _queue = res.data || [];
    var alerts = (al && al.data) || [];
    abox.innerHTML = alerts.map(function(x) {
      return '<div class="ag-card" data-alert="' + _esc(x.id) + '" style="border-left:4px solid ' + (x.severity === 'high' ? '#dc2626' : x.severity === 'warn' ? '#d97706' : 'var(--accent)') + '">'
        + '<div class="ag-h">' + _esc(x.title) + '</div>'
        + (x.body ? '<div class="ag-sub" style="white-space:pre-wrap">' + _esc(x.body) + '</div>' : '')
        + '<div class="ag-row"><button class="ag-btn" onclick="PentaAgentsPanel.ackAlert(\'' + _esc(x.id) + '\')">Got it</button></div></div>';
    }).join('');
    if (!_queue.length) { box.innerHTML = alerts.length ? '' : '<div class="ag-empty">Nothing is waiting for you. 👍</div>'; refreshBadge(); return; }
    box.innerHTML = _queue.map(function(a) {
      var p = a.payload || {};
      var isText = a.capability === 'outbound_sms' && p.to_phone;
      var who = (AGENT_NAMES[a.agent] || a.agent) + ' · ' + _time(a.created_at);
      var h = '<div class="ag-card" data-id="' + _esc(a.id) + '">'
        + '<div class="ag-sub">' + _esc(who) + '</div>'
        + '<div class="ag-h" style="margin-top:2px">' + _esc(a.summary) + '</div>';
      if (isText) {
        h += '<div class="ag-sub" style="margin:4px 0 6px">Text to ' + _esc(_fmtPhone(p.to_phone)) + ' — you can change it before sending.</div>'
          + '<textarea id="ag-text-' + _esc(a.id) + '">' + _esc(p.message_text || '') + '</textarea>'
          + '<div class="ag-row"><button class="ag-btn danger" onclick="PentaAgentsPanel.reject(\'' + _esc(a.id) + '\')">Reject</button>'
          + '<button class="ag-btn primary" onclick="PentaAgentsPanel.sendText(\'' + _esc(a.id) + '\')">Send ↗</button></div>';
      } else {
        h += '<div class="ag-row"><button class="ag-btn danger" onclick="PentaAgentsPanel.reject(\'' + _esc(a.id) + '\')">Reject</button>'
          + '<button class="ag-btn primary" onclick="PentaAgentsPanel.approve(\'' + _esc(a.id) + '\')">Approve</button></div>';
      }
      return h + '</div>';
    }).join('');
    refreshBadge();
  }
  function _lock(id, on) {
    var card = document.querySelector('#ag-queue .ag-card[data-id="' + id + '"]');
    var b = card ? card.querySelectorAll('button') : [];
    for (var i = 0; i < b.length; i++) b[i].disabled = on;
  }
  function _maybeEmpty() {
    var qb = _el('ag-queue'), ab = _el('ag-alerts');
    if (qb && !_queue.length && !(ab && ab.children.length)) qb.innerHTML = '<div class="ag-empty">Nothing is waiting for you. 👍</div>';
  }
  function _drop(id) {
    _queue = _queue.filter(function(a) { return a.id !== id; });
    var card = document.querySelector('#ag-queue .ag-card[data-id="' + id + '"]');
    if (card) card.remove();
    _maybeEmpty();
    try { if (window.PentaClaireDrafts) window.PentaClaireDrafts.load(); } catch (e) {}
    refreshBadge();
  }
  function _quietNow() {
    var h = Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', hourCycle: 'h23' }).format(new Date())) % 24;
    return h >= 22 || h < 9;
  }
  async function sendText(id) {
    var sb = _sb(); if (!sb) return;
    var ta = _el('ag-text-' + id), text = ta ? ta.value.trim() : '';
    if (!text) { _toast('The text is empty.', 'error'); return; }
    if (_quietNow() && !confirm('It is outside texting hours (9 AM to 10 PM). Send anyway?')) return;
    _lock(id, true);
    var ap = await sb.rpc('approve_agent_message', { p_action_id: id, p_final_text: text });
    if (ap.error) { _toast('Could not approve: ' + _errMsg(ap.error), 'error'); _lock(id, false); return; }
    var ok = false, detail = '';
    try {
      var sent = await _sendSMS(ap.data.to_phone, ap.data.text, { allowUnknown: true });
      ok = true; detail = sent && sent.kind === 'native' ? 'opened phone SMS app' : ('sent ' + ((sent && sent.msg_id) || ''));
    } catch (e) { detail = _errMsg(e); }
    try { await sb.rpc('record_agent_action_result', { p_action_id: id, p_ok: ok, p_detail: detail }); } catch (e) {}
    _toast(ok ? 'Sent.' : ('Not sent: ' + detail), ok ? 'success' : 'error');
    _drop(id);
  }
  async function _decide(id, decision) {
    var sb = _sb(); if (!sb) return;
    _lock(id, true);
    var r = await sb.rpc('decide_agent_action', { p_action_id: id, p_decision: decision, p_note: null });
    if (r.error) { _toast('Could not save: ' + _errMsg(r.error), 'error'); _lock(id, false); return; }
    _toast(decision === 'approve' ? 'Approved.' : 'Rejected.', 'success');
    _drop(id);
  }
  function approve(id) { return _decide(id, 'approve'); }
  function reject(id) { return _decide(id, 'reject'); }
  async function ackAlert(id) {
    var sb = _sb(); if (!sb) return;
    var r = await sb.rpc('acknowledge_agent_alert', { p_alert_id: id });
    if (r.error) { _toast('Could not save: ' + _errMsg(r.error), 'error'); return; }
    var card = document.querySelector('#ag-alerts .ag-card[data-alert="' + id + '"]');
    if (card) card.remove();
    _maybeEmpty();
    refreshBadge();
  }

  // ── Activity ──
  function day(delta) {
    var next = _addDays(_day || _todayNY(), delta);
    if (next > _todayNY()) return;
    _day = next; loadActivity();
  }
  async function loadActivity() {
    var sb = _sb(), bid = _bid(), box = _el('ag-activity'); if (!sb || !bid || !box) return;
    _day = _day || _todayNY();
    _el('ag-day-label').textContent = _dayLabel(_day);
    box.innerHTML = '<div class="ag-empty">Loading…</div>';
    var r = await sb.rpc('get_agent_shadow_report', { p_business_id: bid, p_date: _day });
    if (r.error) { box.innerHTML = '<div class="ag-empty">Could not load: ' + _esc(_errMsg(r.error)) + '</div>'; return; }
    var acts = (r.data && r.data.actions) || [];
    var runs = (r.data && r.data.runs) || 0;
    if (!acts.length) { box.innerHTML = '<div class="ag-empty">No agent activity ' + (_day === _todayNY() ? 'yet today' : 'this day') + '.' + (runs ? ' (' + runs + ' conversation' + (runs === 1 ? '' : 's') + ')' : '') + '</div>'; return; }
    box.innerHTML = '<div class="ag-card"><div class="ag-sub" style="margin-bottom:6px">' + acts.length + ' thing' + (acts.length === 1 ? '' : 's') + ' · ' + runs + ' conversation' + (runs === 1 ? '' : 's') + '</div>'
      + acts.slice().reverse().map(function(a) {
        return '<div class="ag-act"><div style="display:flex;justify-content:space-between;gap:8px;align-items:center"><b>' + _esc(AGENT_NAMES[a.agent] || a.agent) + '</b>'
          + '<span>' + _pill(a.status) + '</span></div>'
          + '<div>' + _esc(a.summary) + '</div>'
          + '<div class="ag-sub">' + _esc(_time(a.at)) + (a.block_reason ? ' · ' + _esc(a.block_reason) : '') + '</div></div>';
      }).join('') + '</div>';
  }

  // ── Modes ──
  async function loadModes() {
    var sb = _sb(), bid = _bid(), box = _el('ag-modes'); if (!sb || !bid || !box) return;
    box.innerHTML = '<div class="ag-empty">Loading…</div>';
    var r = await sb.from('business_agent_config').select('agent, capability, mode, description').eq('business_id', bid);
    if (r.error) { box.innerHTML = '<div class="ag-empty">Could not load: ' + _esc(_errMsg(r.error)) + '</div>'; return; }
    var owner = _isOwner();
    var order = ['claire', 'scheduling', 'client', 'sales'];
    var by = {};
    (r.data || []).forEach(function(x) { (by[x.agent] = by[x.agent] || []).push(x); });
    var html = '<div class="ag-card"><div class="ag-sub"><b>Watch only</b>: the agent writes down what it would do and does nothing. '
      + '<b>Ask me first</b>: it waits in Waiting for you. <b>On its own</b>: it just does it. Texts and emails to customers always ask you first.'
      + (owner ? '' : '<br><br>Only the owner can change these.') + '</div></div>';
    order.forEach(function(ag) {
      var rows = (by[ag] || []).sort(function(a, b) { return a.capability < b.capability ? -1 : 1; });
      if (!rows.length) return;
      html += '<div class="ag-card"><div class="ag-h">' + _esc(AGENT_NAMES[ag] || ag) + '</div>';
      rows.forEach(function(x) {
        var opts = ['off', 'shadow', 'approval', 'live'].map(function(m) {
          var dis = (m === 'live' && NEVER_LIVE[x.capability]) ? ' disabled' : '';
          return '<option value="' + m + '"' + (x.mode === m ? ' selected' : '') + dis + '>' + MODE_LABELS[m] + '</option>';
        }).join('');
        html += '<div class="ag-mode-row"><div>' + _esc(x.description || x.capability) + '</div>'
          + '<select data-agent="' + _esc(ag) + '" data-cap="' + _esc(x.capability) + '" data-was="' + _esc(x.mode) + '"'
          + (owner ? '' : ' disabled') + ' onchange="PentaAgentsPanel.setMode(this)">' + opts + '</select></div>';
      });
      html += '</div>';
    });
    box.innerHTML = html;
  }
  async function setMode(sel) {
    var sb = _sb(), bid = _bid(); if (!sb || !bid) return;
    var mode = sel.value, was = sel.getAttribute('data-was'), cap = sel.getAttribute('data-cap');
    if (mode === 'live' && NEVER_LIVE[cap]) { sel.value = was; return; }
    sel.disabled = true;
    var r = await sb.rpc('set_agent_mode', { p_business_id: bid, p_agent: sel.getAttribute('data-agent'), p_capability: cap, p_mode: mode });
    sel.disabled = false;
    if (r.error) { sel.value = was; _toast('Not changed: ' + _errMsg(r.error), 'error'); return; }
    sel.setAttribute('data-was', mode);
    _toast('Saved: ' + MODE_LABELS[mode] + '.', 'success');
  }

  // ── STOP list ──
  async function loadStop() {
    var sb = _sb(), bid = _bid(), box = _el('ag-stop-list'); if (!sb || !bid || !box) return;
    box.innerHTML = '<div class="ag-empty">Loading…</div>';
    var r = await sb.from('contact_suppressions').select('id, phone_last10, email, reason, note, created_at, created_by_agent')
      .eq('business_id', bid).is('revoked_at', null).order('created_at', { ascending: false }).limit(500);
    if (r.error) { box.innerHTML = '<div class="ag-empty">Could not load: ' + _esc(_errMsg(r.error)) + '</div>'; return; }
    var rows = r.data || [];
    if (!rows.length) { box.innerHTML = '<div class="ag-empty">The STOP list is empty.</div>'; return; }
    var owner = _isOwner();
    var reasons = { stop_keyword: 'Texted STOP', customer_request: 'Customer asked', do_not_contact: 'Do not contact', legal: 'Legal', manual: 'Other' };
    box.innerHTML = '<div class="ag-card"><div class="ag-h">On the list (' + rows.length + ')</div>' + rows.map(function(x) {
      var name = '';
      try { if (x.phone_last10 && typeof matchClientByPhone === 'function') { var c = matchClientByPhone(x.phone_last10); if (c) name = ((c.fn || '') + ' ' + (c.ln || '')).trim(); } } catch (e) {}
      return '<div class="ag-act" data-stop="' + _esc(x.id) + '"><div style="display:flex;justify-content:space-between;gap:8px;align-items:center">'
        + '<div><b>' + _esc(name || _fmtPhone(x.phone_last10) || x.email) + '</b>'
        + (name ? '<div class="ag-sub">' + _esc(_fmtPhone(x.phone_last10)) + '</div>' : '')
        + '<div class="ag-sub">' + _esc(reasons[x.reason] || x.reason) + (x.note ? ' · ' + _esc(x.note) : '') + (x.created_by_agent ? ' · added by ' + _esc(x.created_by_agent) : '') + '</div></div>'
        + (owner ? '<button class="ag-btn danger" style="flex:0 0 auto;padding:8px 12px;font-size:14px" onclick="PentaAgentsPanel.stopRemove(\'' + _esc(x.id) + '\')">Remove</button>' : '')
        + '</div></div>';
    }).join('') + '</div>';
  }
  async function stopAdd() {
    var sb = _sb(), bid = _bid(); if (!sb || !bid) return;
    var phone = (_el('ag-stop-phone').value || '').replace(/\D/g, '').slice(-10);
    if (phone.length !== 10) { _toast('Type a 10-digit phone number.', 'error'); return; }
    var r = await sb.rpc('add_contact_suppression', { p_business_id: bid, p_phone: phone, p_email: null,
      p_reason: _el('ag-stop-reason').value, p_note: (_el('ag-stop-note').value || '').trim() || null });
    if (r.error) { _toast('Not added: ' + _errMsg(r.error), 'error'); return; }
    _el('ag-stop-phone').value = ''; _el('ag-stop-note').value = '';
    _toast(_fmtPhone(phone) + ' is on the STOP list.', 'success');
    loadStop();
  }
  async function stopRemove(id) {
    var sb = _sb(); if (!sb) return;
    var why = prompt('Why are you taking this number off the STOP list? (The customer must have asked to get texts again.)');
    if (!why || !why.trim()) return;
    var r = await sb.rpc('revoke_contact_suppression', { p_id: id, p_note: why.trim() });
    if (r.error) { _toast('Not removed: ' + _errMsg(r.error), 'error'); return; }
    _toast('Removed from the STOP list.', 'success');
    loadStop();
  }

  // ── MaidsCore ──
  async function loadMaidsCore() {
    var sb = _sb(), bid = _bid(), box = _el('ag-mc'); if (!sb || !bid || !box) return;
    box.innerHTML = '<div class="ag-empty">Loading…</div>';
    var r = await sb.rpc('get_maidscore_status', { p_business_id: bid });
    if (r.error) { box.innerHTML = '<div class="ag-empty">Could not load: ' + _esc(_errMsg(r.error)) + '</div>'; return; }
    var s = r.data || {}, owner = _isOwner();
    var h = '<div class="ag-card"><div class="ag-h">MaidsCore login</div>';
    if (!s.configured) {
      h += '<div class="ag-sub">Not connected yet. The Scheduling agent needs this to read MaidsCore.</div>';
    } else {
      var st = s.blocked_until_reset ? ['Stopped after a failed login', 'bad'] : s.status === 'active' ? ['Connected', 'good'] : s.status === 'expiring' ? ['Password expiring', 'wait'] : [s.status, 'bad'];
      h += '<div style="margin:6px 0"><span class="ag-pill ' + st[1] + '">' + _esc(st[0]) + '</span></div>'
        + '<div class="ag-sub">User: <b>' + _esc(s.username) + '</b></div>'
        + (s.password_expires_on ? '<div class="ag-sub">Password good until ' + _esc(s.password_expires_on) + (s.days_until_expiry != null ? ' (' + _esc(s.days_until_expiry) + ' days)' : '') + '</div>' : '')
        + (s.last_login_ok_at ? '<div class="ag-sub">Last good login: ' + _esc(new Date(s.last_login_ok_at).toLocaleString('en-US', { timeZone: 'America/New_York' })) + '</div>' : '')
        + (s.last_error ? '<div class="ag-sub" style="color:#b91c1c">Last problem: ' + _esc(s.last_error) + '</div>' : '');
      if (s.blocked_until_reset) {
        h += '<div class="ag-sub" style="margin-top:8px">The agent tried once, it failed, and it stopped so MaidsCore won\'t lock the account. Fix the login in MaidsCore, then tap below (or save a new password).</div>'
          + (owner ? '<div class="ag-row"><button class="ag-btn primary" onclick="PentaAgentsPanel.mcClearBlock()">I fixed it — try again</button></div>' : '');
      }
    }
    h += '</div>';
    if (owner) {
      h += '<div class="ag-card"><div class="ag-h">' + (s.configured ? 'Change login' : 'Connect') + '</div>'
        + '<div class="ag-sub">The password is locked in the database vault. Nobody can read it back, not even you or Claire.</div>'
        + '<label class="ag-lbl" for="ag-mc-user">MaidsCore user name</label><input id="ag-mc-user" type="text" autocomplete="off" autocapitalize="off" value="' + _esc(s.username || '') + '">'
        + '<label class="ag-lbl" for="ag-mc-pass">Password</label><input id="ag-mc-pass" type="password" autocomplete="new-password">'
        + '<div class="ag-row"><button class="ag-btn primary" id="ag-mc-save" onclick="PentaAgentsPanel.mcSave()">Save login</button></div></div>';
    } else {
      h += '<div class="ag-card"><div class="ag-sub">Only the owner can change the MaidsCore login.</div></div>';
    }
    box.innerHTML = h;
  }
  async function mcSave() {
    var sb = _sb(), bid = _bid(); if (!sb || !bid) return;
    var u = _el('ag-mc-user'), p = _el('ag-mc-pass'), btn = _el('ag-mc-save');
    var user = (u.value || '').trim(), pass = p.value || '';
    if (!user || !pass) { _toast('Type the user name and the password.', 'error'); return; }
    btn.disabled = true;
    var r = await sb.rpc('set_maidscore_credentials', { p_business_id: bid, p_username: user, p_password: pass, p_login_url: null, p_max_age_days: null });
    p.value = ''; pass = '';
    btn.disabled = false;
    if (r.error) { _toast('Not saved: ' + _errMsg(r.error), 'error'); return; }
    _toast('MaidsCore login saved.', 'success');
    loadMaidsCore();
  }
  async function mcClearBlock() {
    var sb = _sb(), bid = _bid(); if (!sb || !bid) return;
    var r = await sb.rpc('reset_maidscore_login_block', { p_business_id: bid });
    if (r.error) { _toast('Not saved: ' + _errMsg(r.error), 'error'); return; }
    _toast('OK. The agent will try once more next time.', 'success');
    loadMaidsCore();
  }

  // ── Ask Claire ──
  function _bubble(text, who) {
    var chat = _el('ag-chat'); if (!chat) return null;
    var d = document.createElement('div');
    d.className = 'ag-msg ' + who;
    d.textContent = text;
    chat.appendChild(d);
    try { d.scrollIntoView({ block: 'end', behavior: 'smooth' }); } catch (e) {}
    return d;
  }
  function newChat() {
    _conv = null;
    var chat = _el('ag-chat');
    if (chat) chat.innerHTML = '<div class="ag-msg claire">New chat. What do you need?</div>';
  }
  async function ask() {
    if (_asking) return;
    var sb = _sb(), inp = _el('ag-ask-input'); if (!sb || !inp) return;
    var msg = (inp.value || '').trim(); if (!msg) return;
    _asking = true; inp.value = '';
    var btn = _el('ag-ask-send'); if (btn) btn.disabled = true;
    _bubble(msg, 'me');
    var wait = _bubble('Claire is working on it… this can take a minute.', 'claire');
    try {
      var res = await sb.functions.invoke('penta-agents', { body: { op: 'ask', message: msg, conversation_id: _conv } });
      if (res.error) throw res.error;
      var d = res.data || {};
      if (d.error) throw new Error(d.error);
      _conv = d.conversation_id || _conv;
      if (wait) wait.textContent = d.reply || '(No answer.)';
      var acts = d.actions || [];
      var waiting = acts.filter(function(a) { return a.status === 'pending_approval'; }).length;
      if (waiting) _bubble(waiting + ' thing' + (waiting === 1 ? ' is' : 's are') + ' waiting for you in the Waiting tab.', 'claire');
    } catch (e) {
      if (wait) wait.textContent = 'Sorry, that didn\'t work: ' + _errMsg(e) + '. Try again in a minute.';
    } finally {
      _asking = false; if (btn) btn.disabled = false;
      refreshBadge();
    }
  }

  return { open: open, close: close, tab: show, refreshBadge: refreshBadge,
    loadWaiting: loadWaiting, sendText: sendText, approve: approve, reject: reject, ackAlert: ackAlert,
    day: day, loadActivity: loadActivity, loadModes: loadModes, setMode: setMode,
    loadStop: loadStop, stopAdd: stopAdd, stopRemove: stopRemove,
    loadMaidsCore: loadMaidsCore, mcSave: mcSave, mcClearBlock: mcClearBlock,
    ask: ask, newChat: newChat };
})();

"""
c = replace_once(c, JS_ANCHOR, JS + JS_ANCHOR, "js")

# ── 5. Admin opens -> refresh the status line ────────────────────────────
c = replace_once(c, "  try { _loadPayWeekStartDay(); } catch(e){}\n}",
                 "  try { _loadPayWeekStartDay(); } catch(e){}\n  try { PentaAgentsPanel.refreshBadge(); } catch(e){}\n}", "admin hook")

save(c)
print("ag01 applied")
