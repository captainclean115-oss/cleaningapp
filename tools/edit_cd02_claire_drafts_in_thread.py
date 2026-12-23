#!/usr/bin/env python3
"""cd02: Claire's waiting text drafts move into their conversation.

Tom 2026-12-23: the "Claire's drafts" cards at the top of Messages were
confusing (the conversation already has an AI draft box). Now:
  * no cards at the top; a conversation with a waiting Claire draft gets
    a "Draft" tag in the list
  * opening it puts Claire's draft in the reply box (label says so);
    Send approves it (same approve + STOP-list path as before, with the
    text as edited), Reject drops it and makes a normal AI draft
  * only drafts from the last 2 days are shown
Also: the sent-reply bubble is escaped (it was raw HTML), and Send's
'Sending...' state is set on this screen's button, not the staff chat's.
Run from anywhere: python3 tools/edit_cd02_claire_drafts_in_thread.py
"""
import os
import sys

os.chdir(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
sys.path.insert(0, 'tools')
from _apply_edits import load, save, replace_once  # noqa: E402

s = load()

# --- PentaClaireDrafts: no top cards; lookup by phone; approve with given text
old_render_start = "  function render() {\n    var el = _el(); if (!el) return;\n    var head = "
i = s.index(old_render_start)
j = s.index("    el.innerHTML = head + rows;\n  }\n", i) + len("    el.innerHTML = head + rows;\n  }\n")
s = s[:i] + '''  // cd02: drafts show inside their conversation (and as a tag in the
  // list), not as cards above the inbox.
  function _last10(p) { return String(p || '').replace(/\\D/g, '').slice(-10); }
  function draftFor(phone) {
    var d = _last10(phone); if (!d) return null;
    for (var i = 0; i < _drafts.length; i++) { if (_last10((_drafts[i].payload || {}).to_phone) === d) return _drafts[i]; }
    return null;
  }
  function render() {
    var el = _el(); if (el) el.innerHTML = '';
    try { if (typeof renderInbox === 'function') renderInbox(); } catch (e) {}
  }
''' + s[j:]

s = replace_once(s, """        .eq('business_id', bid).eq('capability', 'outbound_sms').eq('status', 'pending_approval')
        .order('created_at', { ascending: true }).limit(50);""",
                 """        .eq('business_id', bid).eq('capability', 'outbound_sms').eq('status', 'pending_approval')
        .gte('created_at', new Date(Date.now() - 2 * 86400000).toISOString())
        .order('created_at', { ascending: true }).limit(50);""", 'only last 2 days')

s = replace_once(s, """  async function approve(id) {
    var sb = _sb(); if (!sb) return;
    var ta = document.getElementById('cd-text-' + id);
    var text = ta ? ta.value.trim() : '';
    if (!text) { _toast('The text is empty.', 'error'); return; }
    if (_quietNow() && !confirm('It is outside texting hours (9 AM to 10 PM). Send anyway?')) return;""",
                 """  async function approve(id, givenText) {
    var sb = _sb(); if (!sb) return false;
    var ta = document.getElementById('cd-text-' + id);
    var text = String(givenText != null ? givenText : (ta ? ta.value : '')).trim();
    if (!text) { _toast('The text is empty.', 'error'); return false; }
    if (_quietNow() && !confirm('It is outside texting hours (9 AM to 10 PM). Send anyway?')) return false;""", 'approve sig')
s = replace_once(s, """      _toast('Could not approve: ' + (ap.error.message || ap.error), 'error');
      for (var j = 0; j < btns.length; j++) btns[j].disabled = false;
      return;
    }""", """      _toast('Could not approve: ' + (ap.error.message || ap.error), 'error');
      for (var j = 0; j < btns.length; j++) btns[j].disabled = false;
      return false;
    }""", 'approve fail return')
s = replace_once(s, """    _drafts = _drafts.filter(function(a) { return a.id !== id; });
    render();
    if (ok) { window._lastLoadInboxAt = 0; try { loadInbox(); } catch (e) {} }
  }""", """    _drafts = _drafts.filter(function(a) { return a.id !== id; });
    render();
    if (ok) { window._lastLoadInboxAt = 0; try { loadInbox(); } catch (e) {} }
    return ok;
  }""", 'approve return')
s = replace_once(s, """    if (r.error) { _toast('Could not reject: ' + (r.error.message || r.error), 'error'); return; }
    _drafts = _drafts.filter(function(a) { return a.id !== id; });
    render();
  }""", """    if (r.error) { _toast('Could not reject: ' + (r.error.message || r.error), 'error'); return false; }
    _drafts = _drafts.filter(function(a) { return a.id !== id; });
    render();
    return true;
  }""", 'reject return')
s = replace_once(s, "  return { load: load, approve: approve, reject: reject, draftNow: draftNow, openThread: openThread, _render: render };",
                 "  return { load: load, approve: approve, reject: reject, draftNow: draftNow, openThread: openThread, draftFor: draftFor, _render: render,\n"
                 "    _set: function(list) { _drafts = list || []; render(); } };", 'exports')
s = replace_once(s, "_toast(n ? ('Claire drafted ' + n + ' repl' + (n === 1 ? 'y' : 'ies') + '. Review them above the inbox.')",
                 "_toast(n ? ('Claire drafted ' + n + ' repl' + (n === 1 ? 'y' : 'ies') + '. Look for the Draft tag in the list.')", 'toast wording')

# --- list tag
s = replace_once(s, """    const clientBadge = client ? '<span style="font-size:10px;background:rgba(79,142,247,0.15);color:var(--accent);border-radius:4px;padding:1px 5px;margin-left:6px;font-weight:600">CLIENT</span>' : '';""",
                 """    const clientBadge = client ? '<span style="font-size:10px;background:rgba(79,142,247,0.15);color:var(--accent);border-radius:4px;padding:1px 5px;margin-left:6px;font-weight:600">CLIENT</span>' : '';
    const draftBadge = (window.PentaClaireDrafts && PentaClaireDrafts.draftFor && PentaClaireDrafts.draftFor(thread.phone)) ? '<span class="claire-draft-tag" style="font-size:10px;background:rgba(251,191,36,0.20);color:#92400e;border-radius:4px;padding:1px 5px;margin-left:6px;font-weight:700">✨ DRAFT</span>' : '';""", 'tag var')
s = replace_once(s, "          <span class=\"msg-thread-name\">${escapeHtml(displayName)}${clientBadge}</span>",
                 "          <span class=\"msg-thread-name\">${escapeHtml(displayName)}${clientBadge}${draftBadge}</span>", 'tag html')

# --- conversation reply box
s = replace_once(s, '      <div class="draft-label">✨ AI Draft</div>\n',
                 '      <div class="draft-label" id="draft-label">✨ AI Draft</div>\n', 'label id')
s = replace_once(s, '        <button class="draft-btn regen" onclick="regenerateDraft()">↺ Redraft</button>\n        <button class="draft-btn send" onclick="sendReply()">Send ↗</button>',
                 '        <button class="draft-btn discard" id="draft-reject-btn" style="display:none" onclick="rejectClaireDraftInThread()">Reject</button>\n'
                 '        <button class="draft-btn regen" onclick="regenerateDraft()">↺ Redraft</button>\n        <button class="draft-btn send" onclick="sendReply()">Send ↗</button>', 'reject btn')

s = replace_once(s, """  // Get last inbound message and generate AI draft
  const lastInbound = msgs.filter(m => m.direction === 'Inbound').pop();
  if (lastInbound) {
    generateAIDraft(lastInbound.subject || lastInbound.body || '', client);
  }
}""", """  // cd02: a waiting Claire draft fills the reply box; otherwise the
  // usual AI draft is made.
  const cdraft = (window.PentaClaireDrafts && PentaClaireDrafts.draftFor) ? PentaClaireDrafts.draftFor(currentConv.phone) : null;
  _setClaireDraftInThread(cdraft);
  if (cdraft) return;
  // Get last inbound message and generate AI draft
  const lastInbound = msgs.filter(m => m.direction === 'Inbound').pop();
  if (lastInbound) {
    generateAIDraft(lastInbound.subject || lastInbound.body || '', client);
  }
}

function _setClaireDraftInThread(cdraft) {
  const ta = document.getElementById('draft-text');
  const label = document.getElementById('draft-label');
  const rej = document.getElementById('draft-reject-btn');
  if (cdraft) {
    ta.value = (cdraft.payload && cdraft.payload.message_text) || '';
    ta.dataset.claireId = cdraft.id;
    if (label) label.textContent = "✨ Claire's draft · waiting for you";
  } else {
    delete ta.dataset.claireId;
    if (label) label.textContent = '✨ AI Draft';
  }
  if (rej) rej.style.display = cdraft ? '' : 'none';
}

async function rejectClaireDraftInThread() {
  const ta = document.getElementById('draft-text');
  const id = ta && ta.dataset.claireId;
  if (!id || !currentConv) return;
  const ok = await PentaClaireDrafts.reject(id);
  if (!ok) return;
  _setClaireDraftInThread(null);
  try { regenerateDraft(); } catch (e) {}
}
window.rejectClaireDraftInThread = rejectClaireDraftInThread;""", 'open conv')

s = replace_once(s, """  currentConv = null;
  document.getElementById('draft-text').value = '';
  try { renderInbox();""", """  currentConv = null;
  document.getElementById('draft-text').value = '';
  try { _setClaireDraftInThread(null); } catch (e) {}
  try { renderInbox();""", 'show inbox resets')

s = replace_once(s, """  try {
    // Inbound senders aren't always in clients/employees yet — allow
    // unknown recipients on replies.
    const res = await _sendSMS(currentConv.phone, text, { allowUnknown: true });
    // Native SMS path navigates away; no DOM updates make sense.
    if (res.kind === 'native') return;
    // Append bubble directly without full re-render
    const convEl = document.getElementById('conv-messages');
    const bubble = document.createElement('div');
    bubble.className = 'conv-bubble-wrap mine';
    bubble.innerHTML = `<div class="conv-bubble mine">${text}</div><div class="conv-bubble-time">Just now</div>`;""",
                 """  try {
    // cd02: a Claire draft is sent through its approval (records who
    // approved it and the final text; same STOP list + send checks).
    const claireId = document.getElementById('draft-text').dataset.claireId;
    let res = { kind: 'sent' };
    if (claireId) {
      const ok = await PentaClaireDrafts.approve(claireId, text);
      if (!ok) { sendBtn.textContent = 'Send ↗'; sendBtn.disabled = false; return; }
      _setClaireDraftInThread(null);
    } else {
      // Inbound senders aren't always in clients/employees yet — allow
      // unknown recipients on replies.
      res = await _sendSMS(currentConv.phone, text, { allowUnknown: true });
      // Native SMS path navigates away; no DOM updates make sense.
      if (res.kind === 'native') return;
    }
    // Append bubble directly without full re-render
    const convEl = document.getElementById('conv-messages');
    const bubble = document.createElement('div');
    bubble.className = 'conv-bubble-wrap mine';
    bubble.innerHTML = `<div class="conv-bubble mine">${escapeHtml(text)}</div><div class="conv-bubble-time">Just now</div>`;""", 'send reply')

s = replace_once(s, "  const sendBtn = document.querySelector('.draft-btn.send');\n  sendBtn.textContent = 'Sending...';",
                 "  // cd02: this screen's Send (the staff chat's Send comes first in the page).\n  const sendBtn = document.querySelector('#rc-conv-section .draft-btn.send');\n  sendBtn.textContent = 'Sending...';", 'send btn scope')

save(s)
print('cd02 applied')
