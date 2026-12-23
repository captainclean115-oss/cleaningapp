#!/usr/bin/env python3
"""Onboarding part 3a: per-business handbook + signatures in Penta
(migration 155). Adds PentaHandbook, the Admin -> Team -> Employee handbook
section, routes the portal's handbook + Sign button through it, and shows
saved signatures on the staff profile."""
import os
from _apply_edits import load, save, replace_once
os.chdir(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
mod = open("tools/hb01_handbook_module.js", encoding="utf-8").read().rstrip()
c = load()

# 1. module
anchor = "// ─── PentaClientImport (ci01) — onboarding client import"
c = replace_once(c, anchor, "// ─── PentaHandbook (hb01) — per-business handbook + saved signatures\n" + mod + "\n\n" + anchor, "module")

# 2. share the PDF reader
c = replace_once(c, "    loadAdmin: loadAdmin, undo: undo,\n", "    loadAdmin: loadAdmin, undo: undo, readFile: _readFile,\n", "readFile")

# 3. portal: company handbook + server signature
c = replace_once(c, """  document.getElementById('esign-btn').textContent = t('signBtn');
}

function checkExistingSignature() {
""", """  document.getElementById('esign-btn').textContent = t('signBtn');
  // hb01: the company's own handbook, if published, replaces the built-in text.
  try { if (window.PentaHandbook) PentaHandbook.renderPortal(currentLang); } catch (e) {}
}

function checkExistingSignature() {
  // hb01: signatures live in Penta now (handbook_signatures).
  if (window.PentaHandbook) { try { PentaHandbook.checkSigned(); } catch (e) {} return; }
""", "portal-render")
c = replace_once(c, """function signHandbook() {
  const name = document.getElementById('esign-name-input').value.trim();
""", """function signHandbook() {
  // hb01: saved in Penta by sign_handbook() (who, when, which version).
  if (window.PentaHandbook) return PentaHandbook.sign();
  const name = document.getElementById('esign-name-input').value.trim();
""", "portal-sign")

# 4. staff profile: saved signature first
c = replace_once(c, """  const _hasSig = emp.signature || (_sig && _sig.name);
  const _sigName = (_sig && _sig.name) || emp.signature || '';
  const _sigDate = (_sig && _sig.date) || emp.signedAt || '';
""", """  // hb01: a signature saved in Penta wins over this browser's copy.
  let _dbSig = null;
  if (window.PentaHandbook) {
    _dbSig = PentaHandbook.sigForEmployee(emp.uuid || emp.id);
    if (!window.__hbSigsLoaded) {
      window.__hbSigsLoaded = true;
      Promise.all([PentaHandbook.loadCurrent(true), PentaHandbook.loadSignatures(true)]).then(function() { try { renderStaffView(); } catch (e) {} }).catch(function() {});
    }
  }
  const _hasSig = _dbSig || emp.signature || (_sig && _sig.name);
  const _sigName = (_dbSig && _dbSig.typed_name) || (_sig && _sig.name) || emp.signature || '';
  const _sigDate = _dbSig ? new Date(_dbSig.device_signed_at || _dbSig.signed_at).toLocaleString('en-US', { timeZone: 'America/New_York', month: 'long', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : ((_sig && _sig.date) || emp.signedAt || '');
""", "staff-profile")

# 5. admin section + load
sec = '''    <div class="admin-group">Team</div>
    <div class="admin-sec" id="admin-handbook-sec">
      <div style="padding:12px 14px 8px;font-size:11px;font-weight:700;color:rgba(255,255,255,0.60);text-transform:uppercase;letter-spacing:0.08em">Employee handbook</div>
      <div style="padding:0 14px 8px;font-size:12px;color:rgba(255,255,255,0.55);line-height:1.4">Upload your own handbook. Employees read it in their app and sign with their name; each signature is saved with the date and the exact version. Publishing a new version asks everyone to sign again.</div>
      <div id="admin-handbook-body" style="padding:0 14px 12px;font-size:12px;color:rgba(255,255,255,0.75)"></div>
    </div>
'''
c = replace_once(c, '    <div class="admin-group">Team</div>\n', sec, "admin-section")
c = replace_once(c, "  try { PentaClientImport.loadAdmin(); } catch(e){}\n",
    "  try { PentaClientImport.loadAdmin(); } catch(e){}\n  try { PentaHandbook.loadAdmin(); } catch(e){}\n", "admin-load")
save(c)

# keep the module source in tools/ in step
p = "tools/ci01_client_import_module.js"
s = open(p, encoding="utf-8").read()
s = replace_once(s, "    loadAdmin: loadAdmin, undo: undo,\n", "    loadAdmin: loadAdmin, undo: undo, readFile: _readFile,\n", "ci01-src")
open(p, "w", encoding="utf-8").write(s)
print("ok")
