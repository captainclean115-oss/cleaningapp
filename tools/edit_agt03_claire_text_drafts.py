#!/usr/bin/env python3
"""Messages: Claire's reply drafts, approved by Tom.

Claire (the penta-agents Client agent) reads the business's texts and
drafts replies. Nothing goes to a customer until Tom acts on it. On the
Messages screen:

  * "Claire: draft replies" button -> penta-agents op draft_text_replies
  * a "Claire's drafts" card above the inbox, one row per waiting draft:
    what the customer wants, the editable reply, Send / Reject
  * Send = approve_agent_message (with Tom's final wording) -> the normal
    _sendSMS path (send-sms / native SMS: STOP list, rate limits, tenant
    checks all apply) -> record_agent_action_result
  * Reject = decide_agent_action(reject)
"""
import sys
sys.path.insert(0, "tools")
from _apply_edits import apply_edits

MODULE = r'''
// ─── PentaClaireDrafts — Claire's text replies, approved by Tom ──────
// Drafts live in agent_actions (capability outbound_sms, status
// pending_approval), written by the penta-agents Edge Function. Nothing
// is sent until Tom presses Send; the text then goes through _sendSMS,
// so the STOP list and every send-sms check still apply.
window.PentaClaireDrafts = (function() {
  function _sb() { return window.supabaseClient || (window.PentaAuth && window.PentaAuth.client) || null; }
  function _bid() { return (window.PentaTenant && window.PentaTenant.current && window.PentaTenant.current()) || null; }
  function _esc(s) { return String(s == null ? '' : s).replace(/[<>&"']/g, function(c){ return ({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;',"'":'&#39;'})[c]; }); }
  function _fmtPhone(p) {
    var d = String(p || '').replace(/\D/g, '').slice(-10);
    return d.length === 10 ? '(' + d.slice(0,3) + ') ' + d.slice(3,6) + '-' + d.slice(6) : String(p || '');
  }
  function _toast(m, k) { try { if (typeof _toastSimple === 'function') _toastSimple(m, k || 'info'); else alert(m); } catch (e) {} }
  var _drafts = [];
  var _busy = false;

  function _el() { return document.getElementById('claire-drafts'); }

  function _nameFor(phone) {
    try {
      if (typeof matchClientByPhone === 'function') {
        var c = matchClientByPhone(phone);
        if (c) return ((c.fn || '') + ' ' + (c.ln || '')).trim();
      }
    } catch (e) {}
    return '';
  }

  function render() {
    var el = _el(); if (!el) return;
    var head = '<div style="display:flex;align-items:center;justify-content:space-between;margin:4px 12px 8px">'
      + '<div style="font-size:12px;font-weight:700;color:var(--muted);text-transform:uppercase;letter-spacing:.06em">✨ Claire\'s drafts'
      + (_drafts.length ? ' (' + _drafts.length + ')' : '') + '</div></div>';
    if (!_drafts.length) { el.innerHTML = ''; return; }
    var rows = _drafts.map(function(a) {
      var p = a.payload || {};
      var nm = _nameFor(p.to_phone);
      return '<div class="claire-draft-card" data-id="' + _esc(a.id) + '" style="margin:0 12px 10px;background:#fff;border:1px solid var(--input-border);border-left:3px solid var(--accent);border-radius:var(--radius);padding:12px">'
        + '<div style="font-size:15px;font-weight:600;color:var(--text)">' + _esc(nm || _fmtPhone(p.to_phone)) + '</div>'
        + (nm ? '<div style="font-size:12px;color:var(--muted)">' + _esc(_fmtPhone(p.to_phone)) + '</div>' : '')
        + '<div style="font-size:13px;color:var(--muted);margin:6px 0 8px;line-height:1.4">' + _esc(a.summary) + '</div>'
        + '<textarea class="draft-textarea" id="cd-text-' + _esc(a.id) + '" style="height:96px">' + _esc(p.message_text || '') + '</textarea>'
        + '<div class="draft-actions">'
        + '<button class="draft-btn discard" onclick="PentaClaireDrafts.reject(\'' + _esc(a.id) + '\')">Reject</button>'
        + '<button class="draft-btn regen" onclick="PentaClaireDrafts.openThread(\'' + _esc(p.to_phone) + '\')">View texts</button>'
        + '<button class="draft-btn send" onclick="PentaClaireDrafts.approve(\'' + _esc(a.id) + '\')">Send ↗</button>'
        + '</div></div>';
    }).join('');
    el.innerHTML = head + rows;
  }

  async function load() {
    var sb = _sb(), bid = _bid();
    if (!sb || !bid) return;
    try {
      var res = await sb.from('agent_actions')
        .select('id, summary, payload, created_at')
        .eq('business_id', bid).eq('capability', 'outbound_sms').eq('status', 'pending_approval')
        .order('created_at', { ascending: true }).limit(50);
      if (res.error) { console.warn('[ClaireDrafts] load failed', res.error); return; }
      _drafts = res.data || [];
      render();
    } catch (e) { console.warn('[ClaireDrafts] load threw', e); }
  }

  function _quietNow() {
    var h = Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', hourCycle: 'h23' }).format(new Date())) % 24;
    return h >= 22 || h < 9;
  }

  async function approve(id) {
    var sb = _sb(); if (!sb) return;
    var ta = document.getElementById('cd-text-' + id);
    var text = ta ? ta.value.trim() : '';
    if (!text) { _toast('The text is empty.', 'error'); return; }
    if (_quietNow() && !confirm('It is outside texting hours (9 AM to 10 PM). Send anyway?')) return;
    var card = document.querySelector('.claire-draft-card[data-id="' + id + '"]');
    var btns = card ? card.querySelectorAll('button') : [];
    for (var i = 0; i < btns.length; i++) btns[i].disabled = true;
    var ap = await sb.rpc('approve_agent_message', { p_action_id: id, p_final_text: text });
    if (ap.error) {
      _toast('Could not approve: ' + (ap.error.message || ap.error), 'error');
      for (var j = 0; j < btns.length; j++) btns[j].disabled = false;
      return;
    }
    var ok = false, detail = '';
    try {
      var sent = await _sendSMS(ap.data.to_phone, ap.data.text, { allowUnknown: true });
      ok = true; detail = sent && sent.kind === 'native' ? 'opened phone SMS app' : ('sent ' + ((sent && sent.msg_id) || ''));
    } catch (e) {
      detail = (e && e.message) || String(e);
    }
    try { await sb.rpc('record_agent_action_result', { p_action_id: id, p_ok: ok, p_detail: detail }); } catch (e) {}
    _toast(ok ? 'Sent.' : ('Not sent: ' + detail), ok ? 'success' : 'error');
    _drafts = _drafts.filter(function(a) { return a.id !== id; });
    render();
    if (ok) { window._lastLoadInboxAt = 0; try { loadInbox(); } catch (e) {} }
  }

  async function reject(id) {
    var sb = _sb(); if (!sb) return;
    var r = await sb.rpc('decide_agent_action', { p_action_id: id, p_decision: 'reject', p_note: null });
    if (r.error) { _toast('Could not reject: ' + (r.error.message || r.error), 'error'); return; }
    _drafts = _drafts.filter(function(a) { return a.id !== id; });
    render();
  }

  function openThread(phone) {
    try {
      var d = String(phone || '').replace(/\D/g, '').slice(-10);
      var list = (typeof rcConversations !== 'undefined' && rcConversations) || [];
      for (var i = 0; i < list.length; i++) {
        if (String(list[i].phone || '').replace(/\D/g, '').slice(-10) === d) { openConversation(i); return; }
      }
    } catch (e) {}
    var s = document.getElementById('inbox-search');
    if (s) { s.value = String(phone || '').replace(/\D/g, '').slice(-10); try { filterInbox(s.value); } catch (e) {} s.scrollIntoView({ behavior: 'smooth' }); }
  }

  async function draftNow(btn) {
    if (_busy) return;
    var sb = _sb(); if (!sb) return;
    _busy = true;
    var label = btn ? btn.textContent : '';
    if (btn) { btn.disabled = true; btn.textContent = '✨ Claire is reading your texts… (about a minute)'; }
    try {
      var res = await sb.functions.invoke('penta-agents', { body: { op: 'draft_text_replies', days: 2 } });
      if (res.error) throw new Error((res.data && res.data.error) || res.error.message || 'failed');
      var n = (res.data && res.data.actions || []).filter(function(a) { return a.status === 'pending_approval'; }).length;
      _toast(n ? ('Claire drafted ' + n + ' repl' + (n === 1 ? 'y' : 'ies') + '. Review them above the inbox.') : 'Claire found nothing new that needs a reply.', 'success');
      await load();
    } catch (e) {
      _toast('Claire could not draft replies: ' + ((e && e.message) || e), 'error');
    } finally {
      _busy = false;
      if (btn) { btn.disabled = false; btn.textContent = label; }
    }
  }

  return { load: load, approve: approve, reject: reject, draftNow: draftNow, openThread: openThread, _render: render };
})();

'''

edits = [
    ("drafts module after _sendSMS",
     """  return { ok: true, kind: 'rc', msg_id: res.data && res.data.msg_id };
}

// ─── _loadInboxViaEdge() — replaces browser rcFetchAllPages chain ───""",
     """  return { ok: true, kind: 'rc', msg_id: res.data && res.data.msg_id };
}
""" + MODULE + """// ─── _loadInboxViaEdge() — replaces browser rcFetchAllPages chain ───"""),

    ("draft button + drafts container",
     """      <button onclick="openNewTextComposer()" style="width:100%;margin-top:8px;background:var(--accent);border:none;color:#fff;font-family:'DM Sans',sans-serif;font-size:13px;font-weight:700;padding:9px;border-radius:10px;cursor:pointer">✎ New text</button>
    </div>
    <div id="inbox-list"></div>""",
     """      <button onclick="openNewTextComposer()" style="width:100%;margin-top:8px;background:var(--accent);border:none;color:#fff;font-family:'DM Sans',sans-serif;font-size:13px;font-weight:700;padding:9px;border-radius:10px;cursor:pointer">✎ New text</button>
      <button onclick="PentaClaireDrafts.draftNow(this)" style="width:100%;margin-top:6px;background:#fff;border:1px solid var(--accent);color:var(--accent);font-family:'DM Sans',sans-serif;font-size:13px;font-weight:700;padding:9px;border-radius:10px;cursor:pointer">✨ Claire: draft replies</button>
    </div>
    <div id="claire-drafts"></div>
    <div id="inbox-list"></div>"""),

    ("load drafts with inbox",
     """  updateRCStatus('Loading messages...');
  document.getElementById('rc-auth-section').style.display = 'none';
  document.getElementById('rc-inbox-section').style.display = 'block';
""",
     """  updateRCStatus('Loading messages...');
  document.getElementById('rc-auth-section').style.display = 'none';
  document.getElementById('rc-inbox-section').style.display = 'block';
  try { if (window.PentaClaireDrafts) window.PentaClaireDrafts.load(); } catch (e) {}
"""),
]

edits.append(("conv header no duplicate phone",
     """  document.getElementById('conv-number').textContent = currentConv.phone;
  // Show "Add as Client" button only for unknown numbers""",
     """  document.getElementById('conv-number').textContent = client ? currentConv.phone : '';
  // Show "Add as Client" button only for unknown numbers"""))

if __name__ == "__main__":
    apply_edits(edits)
