#!/usr/bin/env python3
"""Client import (onboarding part 2): add PentaClientImport module, the
Admin -> Clients -> Import clients section, and load it when Admin opens."""
from _apply_edits import load, save, replace_once
import os
here = os.path.dirname(os.path.abspath(__file__))
mod = open(os.path.join(here, "ci01_client_import_module.js"), encoding="utf-8").read()
c = load()
anchor = "// ─── PentaApiKeys (ak01) — Admin -> API keys"
c = replace_once(c, anchor, "// ─── PentaClientImport (ci01) — onboarding client import\n" + mod.rstrip() + "\n\n" + anchor, "module")
c = replace_once(c, "  try { PentaApiKeys.load(); } catch(e){}\n",
    "  try { PentaApiKeys.load(); } catch(e){}\n  try { PentaClientImport.loadAdmin(); } catch(e){}\n", "admin-load")
sec = '''    <div class="admin-group">Clients</div>
    <div class="admin-sec" id="admin-client-import-sec">
      <div style="padding:12px 14px 8px;font-size:11px;font-weight:700;color:rgba(255,255,255,0.60);text-transform:uppercase;letter-spacing:0.08em">Import clients</div>
      <div style="padding:0 14px 8px;font-size:12px;color:rgba(255,255,255,0.55);line-height:1.4">Bring in clients from your old software. Pick all the files you exported (client list, notes, keys, preferences; PDF or CSV). Claire matches them up and you check everything before it is saved. Codes are never saved.</div>
      <div class="admin-row" style="gap:8px"><button id="admin-client-import-open" onclick="PentaClientImport.open()" style="flex:1;background:rgba(108,143,255,0.18);border:1px solid rgba(108,143,255,0.45);color:#cbd6ff;font-family:'DM Sans',sans-serif;font-size:13px;font-weight:700;padding:10px;border-radius:10px;cursor:pointer">Import clients</button></div>
      <div id="admin-client-import-body" style="padding:0 14px 12px;font-size:12px;color:rgba(255,255,255,0.75)"></div>
    </div>
'''
c = replace_once(c, '    <div class="admin-group">Clients</div>\n', sec, "admin-section")
save(c)
print("ok")
