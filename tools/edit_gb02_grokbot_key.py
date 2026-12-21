#!/usr/bin/env python3
"""gb02: Admin -> Grokbot: a box for the Grokbot key (migration 151).

Grokbot's address answers 401 "Use Authorization: Bearer <key>". The owner
pastes the key here; it goes straight into set_grokbot_key (Vault) and the
box is emptied. Only "saved (...last 4)" is ever shown.

Run after gb01: python3 tools/edit_gb02_grokbot_key.py
"""
import sys, os
sys.path.insert(0, os.path.dirname(__file__))
from _apply_edits import load, save, replace_once

c = load()

c = replace_once(c,
  """        + '<div style="margin-bottom:8px">Address: ' + _esc(s.url_hint || '') + '</div>'
""",
  """        + '<div style="margin-bottom:4px">Address: ' + _esc(s.url_hint || '') + '</div>'
        + '<div id="admin-grokbot-keystate" style="margin-bottom:8px">Key: ' + (s.has_key ? 'saved (' + _esc(s.key_hint || '') + ')' : 'none') + '</div>'
        + (!s.has_key && /\\b401\\b/.test(s.last_error || '') ? '<div id="admin-grokbot-keyhint" style="margin-bottom:8px;color:#fde68a">Grokbot wants a key. Paste it in the Grokbot key box below and tap Save key.</div>' : '')
""",
  "key state line")

c = replace_once(c,
  """            + '<button id="admin-grokbot-remove" style="' + BTN + '" onclick="PentaGrokbot.remove()">Remove</button>' : '')
        + '</div>';
""",
  """            + '<button id="admin-grokbot-remove" style="' + BTN + '" onclick="PentaGrokbot.remove()">Remove</button>' : '')
        + '</div>';
      if (s.configured) {
        h += '<label for="admin-grokbot-key" style="display:block;margin:12px 0 4px">' + (s.has_key ? 'New Grokbot key' : 'Grokbot key') + '</label>'
          + '<input id="admin-grokbot-key" type="password" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Paste the key Grokbot gave you" style="width:100%;box-sizing:border-box;background:rgba(255,255,255,0.06);border:1px solid rgba(255,255,255,0.16);color:#fff;font-size:14px;padding:10px;border-radius:8px">'
          + '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px">'
          + '<button id="admin-grokbot-savekey" style="' + BTN_PRI + '" onclick="PentaGrokbot.saveKey()">Save key</button>'
          + '</div>';
      }
""",
  "key input")

c = replace_once(c,
  """  async function test() {
    var sb = _sb(), bid = _bid(); if (!sb || !bid) return;
    var r = await sb.rpc('send_grokbot_test', { p_business_id: bid });""",
  """  async function saveKey() {
    var sb = _sb(), bid = _bid(); if (!sb || !bid) return;
    var inp = document.getElementById('admin-grokbot-key'), btn = document.getElementById('admin-grokbot-savekey');
    var key = ((inp && inp.value) || '').trim();
    if (!key) { _toast('Paste the key Grokbot gave you first.', 'error'); return; }
    if (btn) btn.disabled = true;
    var r = await sb.rpc('set_grokbot_key', { p_business_id: bid, p_key: key });
    if (inp) inp.value = '';
    key = '';
    if (btn) btn.disabled = false;
    if (r.error) { _toast('Not saved: ' + _errMsg(r.error), 'error'); return; }
    _toast('Key saved. Tap "Send test" to check Grokbot gets it.', 'success');
    load();
  }
  async function test() {
    var sb = _sb(), bid = _bid(); if (!sb || !bid) return;
    var r = await sb.rpc('send_grokbot_test', { p_business_id: bid });""",
  "saveKey fn")

c = replace_once(c,
  "  return { load: load, save: save, test: test, toggle: toggle, remove: remove, retry: retry };\n})();",
  "  return { load: load, save: save, saveKey: saveKey, test: test, toggle: toggle, remove: remove, retry: retry };\n})();",
  "export saveKey")

save(c)
print("gb02 applied")
