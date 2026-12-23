#!/usr/bin/env python3
"""su01: Messages (SMS) like the iPhone.

Tom 2026-12-23:
  * All / Unread tabs above the list (newest message first in both;
    read and unread are never re-ordered)
  * "Mark unread" in a conversation (also marks it unread in RingCentral,
    through rc-mark-read with read_status "Unread")
  * the client's name in a conversation opens their card in Clients
Run from anywhere: python3 tools/edit_su01_sms_unread.py
"""
import os
import sys

os.chdir(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
sys.path.insert(0, 'tools')
from _apply_edits import load, save, replace_once  # noqa: E402

s = load()

# --- tabs above the list
s = replace_once(s, '''    </div>
    <div id="claire-drafts"></div>
    <div id="inbox-list"></div>''', '''      <div class="inbox-tabs" role="tablist">
        <button type="button" id="inbox-tab-all" class="inbox-tab active" role="tab" onclick="setInboxFilter('all')">All</button>
        <button type="button" id="inbox-tab-unread" class="inbox-tab" role="tab" onclick="setInboxFilter('unread')">Unread <span id="inbox-unread-count"></span></button>
      </div>
    </div>
    <div id="claire-drafts"></div>
    <div id="inbox-list"></div>''', 'inbox tabs html')
s = replace_once(s, '.conv-name { font-size: 16px; font-weight: 600; }\n',
                 '.conv-name { font-size: 16px; font-weight: 600; }\n'
                 '.conv-name.is-client { color: var(--accent); cursor: pointer; }\n'
                 '.conv-name.is-client::after { content: " \\203A"; }\n'
                 '.inbox-tabs { display: flex; gap: 6px; margin-top: 8px; }\n'
                 '.inbox-tab { flex: 1; font-family: \'DM Sans\', sans-serif; font-size: 14px; font-weight: 700; padding: 8px; border-radius: 10px; '
                 'border: 1px solid var(--border); background: var(--surface2); color: var(--muted); cursor: pointer; }\n'
                 '.inbox-tab.active { background: #2A2840; border-color: #2A2840; color: #fff; }\n'
                 '.conv-unread-btn { background: none; border: 1px solid rgba(42,40,64,0.22); color: var(--text); font-family: \'DM Sans\', sans-serif; '
                 'font-size: 12px; font-weight: 600; padding: 6px 10px; border-radius: 20px; cursor: pointer; margin-left: 6px; white-space: nowrap; }\n',
                 'css')

# --- conversation header: mark unread
s = replace_once(s, '''      <div id="conv-add-client-btn" style="display:none">''',
                 '''      <button type="button" id="conv-unread-btn" class="conv-unread-btn" onclick="markConversationUnread()">Mark unread</button>
      <div id="conv-add-client-btn" style="display:none">''', 'unread button')

# --- list rendering: filter + keep newest first
s = replace_once(s, '''function renderInbox() {
  const list = document.getElementById('inbox-list');
  if (!list) return;
  
  if (rcConversations.length === 0) {
    list.innerHTML = '<div style="padding:40px 20px;text-align:center;color:var(--muted)">No SMS messages yet</div>';
    return;
  }

  // Match phone numbers to clients
  list.innerHTML = rcConversations.map((thread, i) => {''', '''// su01: iPhone-style list. Newest message first whether read or not;
// the Unread tab only filters, it never re-orders.
var _inboxFilter = 'all';
function _threadLastTime(t) {
  var mx = 0;
  (t.messages || []).forEach(function(m) { var v = new Date(m.creationTime).getTime(); if (v > mx) mx = v; });
  return mx;
}
function setInboxFilter(f) {
  _inboxFilter = f === 'unread' ? 'unread' : 'all';
  ['all', 'unread'].forEach(function(k) {
    var b = document.getElementById('inbox-tab-' + k);
    if (b) { b.classList.toggle('active', k === _inboxFilter); b.setAttribute('aria-selected', k === _inboxFilter ? 'true' : 'false'); }
  });
  renderInbox();
  try { var q = document.getElementById('inbox-search'); if (q && q.value) filterInbox(q.value); } catch (e) {}
}
window.setInboxFilter = setInboxFilter;

function renderInbox() {
  const list = document.getElementById('inbox-list');
  if (!list) return;
  rcConversations.sort((a, b) => _threadLastTime(b) - _threadLastTime(a));
  const unreadThreads = rcConversations.filter(t => t.unread > 0).length;
  const cnt = document.getElementById('inbox-unread-count');
  if (cnt) cnt.textContent = unreadThreads ? '(' + unreadThreads + ')' : '';

  if (rcConversations.length === 0) {
    list.innerHTML = '<div style="padding:40px 20px;text-align:center;color:var(--muted)">No SMS messages yet</div>';
    return;
  }
  if (_inboxFilter === 'unread' && !unreadThreads) {
    list.innerHTML = '<div style="padding:40px 20px;text-align:center;color:var(--muted)">No unread messages</div>';
    return;
  }

  // Match phone numbers to clients
  list.innerHTML = rcConversations.map((thread, i) => {
    if (_inboxFilter === 'unread' && !(thread.unread > 0)) return '';''', 'render inbox')

# --- conversation: clickable client name
s = replace_once(s, '''  document.getElementById('conv-name').textContent = client ? client.fn + ' ' + client.ln : (currentConv.name || currentConv.phone);''',
                 '''  const nameEl = document.getElementById('conv-name');
  nameEl.textContent = client ? client.fn + ' ' + client.ln : (currentConv.name || currentConv.phone);
  // su01: tap the client's name to open their card in Clients.
  nameEl.classList.toggle('is-client', !!client);
  nameEl.onclick = client ? function() { openClientFromSms(client.id); } : null;
  if (client) { nameEl.setAttribute('role', 'button'); nameEl.setAttribute('title', 'Open client'); } else { nameEl.removeAttribute('role'); nameEl.removeAttribute('title'); }
  const unreadBtn = document.getElementById('conv-unread-btn');
  if (unreadBtn) unreadBtn.style.display = currentConv.messages.some(m => m.direction === 'Inbound') ? '' : 'none';''', 'conv name')

s = replace_once(s, '''function showInbox() {
  document.getElementById('rc-conv-section').style.display = 'none';
  document.getElementById('rc-inbox-section').style.display = 'block';
  currentConv = null;
  document.getElementById('draft-text').value = '';
}''', '''function showInbox() {
  document.getElementById('rc-conv-section').style.display = 'none';
  document.getElementById('rc-inbox-section').style.display = 'block';
  currentConv = null;
  document.getElementById('draft-text').value = '';
  try { renderInbox(); var q = document.getElementById('inbox-search'); if (q && q.value) filterInbox(q.value); } catch (e) {}
}

// su01: put the conversation back to unread (here and in RingCentral):
// its newest text from the client is marked unread, then back to the list.
function markConversationUnread() {
  if (!currentConv) return;
  var inbound = currentConv.messages.filter(function(m) { return m.direction === 'Inbound'; })
    .sort(function(a, b) { return new Date(b.creationTime) - new Date(a.creationTime); });
  if (!inbound.length) return;
  inbound[0].readStatus = 'Unread';
  currentConv.unread = currentConv.messages.filter(function(m) { return m.direction === 'Inbound' && m.readStatus === 'Unread'; }).length;
  _markReadViaEdge(inbound[0].id, 'Unread');
  try { updateNavBadge(); } catch (e) {}
  showInbox();
}
window.markConversationUnread = markConversationUnread;

// su01: open a texting client's card in Clients.
function openClientFromSms(clientId) {
  var c = PentaClients.getClient(clientId);
  if (!c) return;
  try { showInbox(); } catch (e) {}
  showTab('clients');
  try { if (typeof showClientsSubview === 'function') showClientsSubview(); } catch (e) {}
  var name = ((c.fn || '') + ' ' + (c.ln || '')).trim();
  var se = document.getElementById('search');
  if (se) se.value = name;
  searchVal = name;
  expandedId = c.id;
  applyFilters();
  try { render(true); } catch (e) {}
  requestAnimationFrame(function() {
    var card = document.querySelector('.client-card[data-id="' + String(c.id).replace(/"/g, '') + '"]');
    if (card) card.scrollIntoView({ block: 'start' });
  });
}
window.openClientFromSms = openClientFromSms;''', 'show inbox + helpers')

# --- edge wrapper takes a status
s = replace_once(s, '''async function _markReadViaEdge(messageId) {
  var sb = window.supabaseClient || (window.PentaAuth && window.PentaAuth.client);
  if (!sb || !messageId) return;
  try {
    var res = await sb.functions.invoke('rc-mark-read', {
      body: { message_id: String(messageId) }
    });''', '''async function _markReadViaEdge(messageId, readStatus) {
  var sb = window.supabaseClient || (window.PentaAuth && window.PentaAuth.client);
  if (!sb || !messageId) return;
  try {
    var res = await sb.functions.invoke('rc-mark-read', {
      body: { message_id: String(messageId), read_status: readStatus === 'Unread' ? 'Unread' : 'Read' }
    });''', 'edge wrapper')

save(s)

# --- rc-mark-read: optional read_status
p = 'supabase/functions/rc-mark-read/index.ts'
t = open(p, encoding='utf-8').read()
t = replace_once(t, '//   POST { message_id: string }           // numeric string, 1-32 chars\n',
                 '//   POST { message_id: string,            // numeric string, 1-32 chars\n'
                 '//          read_status?: "Read"|"Unread" } // su01: default "Read"\n', 'doc')
t = replace_once(t, '  let payload: { message_id?: unknown };', '  let payload: { message_id?: unknown; read_status?: unknown };', 'payload type')
t = replace_once(t, '  if (!/^\\d{1,32}$/.test(messageId)) {\n    return json(400, { error: "message_id must be 1-32 digits" });\n  }\n',
                 '  if (!/^\\d{1,32}$/.test(messageId)) {\n    return json(400, { error: "message_id must be 1-32 digits" });\n  }\n'
                 '  // su01: "Mark unread" in the inbox. Only these two values reach RC.\n'
                 '  if (payload.read_status !== undefined && payload.read_status !== "Read" && payload.read_status !== "Unread") {\n'
                 '    return json(400, { error: "read_status must be Read or Unread" });\n  }\n'
                 '  const readStatus = payload.read_status === "Unread" ? "Unread" : "Read";\n', 'validate')
t = replace_once(t, '      body: JSON.stringify({ readStatus: "Read" }),', '      body: JSON.stringify({ readStatus }),', 'put body')
open(p, 'w', encoding='utf-8').write(t)
print('su01 applied')
