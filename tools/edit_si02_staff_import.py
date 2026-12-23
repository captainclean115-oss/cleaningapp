#!/usr/bin/env python3
"""Onboarding part 3b: staff import (PentaStaffImport) + Admin -> Team ->
Import staff section."""
import os
from _apply_edits import load, save, replace_once
os.chdir(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
mod = open("tools/si01_staff_import_module.js", encoding="utf-8").read().rstrip()
c = load()
anchor = "// ─── PentaHandbook (hb01) — per-business handbook + saved signatures"
c = replace_once(c, anchor, "// ─── PentaStaffImport (si01) — onboarding staff import\n" + mod + "\n\n" + anchor, "module")
sec = '''    <div class="admin-sec" id="admin-staff-import-sec">
      <div style="padding:12px 14px 8px;font-size:11px;font-weight:700;color:rgba(255,255,255,0.60);text-transform:uppercase;letter-spacing:0.08em">Import staff</div>
      <div style="padding:0 14px 8px;font-size:12px;color:rgba(255,255,255,0.55);line-height:1.4">Bring your employees in from your old software or payroll (PDF or CSV). You check everyone before saving. Social Security, bank and license numbers are never saved, and nobody is texted.</div>
      <div style="padding:0 14px 8px"><button id="admin-staff-import-open" style="background:rgba(108,143,255,0.18);border:1px solid rgba(108,143,255,0.45);color:#cbd6ff;font-family:'DM Sans',sans-serif;font-size:13px;font-weight:700;padding:9px 12px;border-radius:10px;cursor:pointer" onclick="PentaStaffImport.open()">Import staff</button></div>
      <div id="admin-staff-import-body" style="padding:0 14px 12px;font-size:12px;color:rgba(255,255,255,0.75)"></div>
    </div>
    <div class="admin-sec" id="admin-handbook-sec">
'''
c = replace_once(c, '    <div class="admin-sec" id="admin-handbook-sec">\n', sec, "admin-section")
c = replace_once(c, "  try { PentaHandbook.loadAdmin(); } catch(e){}\n",
    "  try { PentaHandbook.loadAdmin(); } catch(e){}\n  try { PentaStaffImport.loadAdmin(); } catch(e){}\n", "admin-load")
save(c)
print("ok")
