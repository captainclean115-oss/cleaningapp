#!/usr/bin/env python3
"""bb01: "Test the login" button in Claire's agents -> MaidsCore.

Once the Browserbase keys are saved in Supabase and the MaidsCore login is
saved here, the owner can tap "Test the login": the cloud browser logs in
to MaidsCore once, says which page it landed on, and closes. Same
one-try rule as the agents: if MaidsCore says no, nothing tries again
until Tom fixes it. A cloud-browser problem doesn't use up the try.

Run: python3 tools/edit_bb01_maidscore_test_login.py
"""
import sys, os
sys.path.insert(0, os.path.dirname(__file__))
from _apply_edits import load, save, replace_once

c = load()

c = replace_once(c,
  "          + (owner ? '<div class=\"ag-row\"><button class=\"ag-btn primary\" onclick=\"PentaAgentsPanel.mcClearBlock()\">I fixed it — try again</button></div>' : '');\n      }\n    }\n    h += '</div>';",
  "          + (owner ? '<div class=\"ag-row\"><button class=\"ag-btn primary\" onclick=\"PentaAgentsPanel.mcClearBlock()\">I fixed it — try again</button></div>' : '');\n      } else if (owner) {\n"
  "        h += '<div class=\"ag-row\"><button class=\"ag-btn\" id=\"ag-mc-test\" onclick=\"PentaAgentsPanel.mcTest()\">Test the login</button></div>'\n"
  "          + '<div class=\"ag-sub\" id=\"ag-mc-test-out\"></div>';\n"
  "      }\n    }\n    h += '</div>';",
  "test button")

c = replace_once(c,
  "  async function mcClearBlock() {",
  """  var MC_TEST_MSG = {
    no_cloud_browser: 'The cloud browser is not set up yet. The Browserbase keys need to be saved in Supabase first.',
    not_configured: 'Save your MaidsCore login first.',
    blocked_after_failure: 'Stopped after a failed login. Fix it in MaidsCore, then tap "I fixed it".',
    login_failed: 'MaidsCore did not accept the login. Check the user name and password in MaidsCore. Nothing will try again until you fix it.',
    cloud_browser_error: 'The cloud browser had a problem. Your one try was not used. Try again in a minute.',
    not_maids_plan: 'MaidsCore is only on the Penta for Maids plan.'
  };
  async function mcTest() {
    var sb = _sb(); if (!sb) return;
    if (!window.confirm('This logs in to MaidsCore one time. If the password is wrong, the agents stop trying until you fix it. Go ahead?')) return;
    var btn = _el('ag-mc-test'), out = _el('ag-mc-test-out');
    if (btn) btn.disabled = true;
    if (out) out.textContent = 'Logging in… this can take up to a minute.';
    var msg, good = false;
    try {
      var res = await sb.functions.invoke('penta-agents', { body: { op: 'maidscore_test_login' } });
      if (res.error) throw res.error;
      var d = res.data || {};
      if (d.error) throw new Error(d.error);
      good = !!d.ok;
      msg = d.ok ? 'It worked. Logged in to MaidsCore' + (d.page_title ? ' and landed on "' + d.page_title + '"' : '') + '.'
                 : (MC_TEST_MSG[d.reason] || ('It did not work (' + (d.reason || 'unknown') + ').'));
    } catch (e) {
      msg = 'Could not run the test: ' + _errMsg(e) + '. Your one try was not used.';
    }
    if (btn) btn.disabled = false;
    _toast(msg, good ? 'success' : 'error');
    if (!good && /did not accept/.test(msg)) { loadMaidsCore(); return; }
    if (out) out.textContent = msg;
  }
  async function mcClearBlock() {""",
  "mcTest fn")

c = replace_once(c,
  "    loadMaidsCore: loadMaidsCore, mcSave: mcSave, mcClearBlock: mcClearBlock,\n    ask: ask, newChat: newChat };",
  "    loadMaidsCore: loadMaidsCore, mcSave: mcSave, mcClearBlock: mcClearBlock, mcTest: mcTest,\n    ask: ask, newChat: newChat };",
  "export mcTest")

save(c)
print("bb01 applied")
