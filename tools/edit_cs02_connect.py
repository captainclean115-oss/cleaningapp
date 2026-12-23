#!/usr/bin/env python3
"""Onboarding part 4: guided texting + GPS setup (PentaConnect, cs01).
Admin -> Connections buttons open it; the old forms (which read keys and
passwords back into the browser) now hand off to it."""
import os
from _apply_edits import load, save, replace_once
os.chdir(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
mod = open("tools/cs01_connect_module.js", encoding="utf-8").read().rstrip()
c = load()
anchor = "// ─── PentaStaffImport (si01) — onboarding staff import"
c = replace_once(c, anchor, "// ─── PentaConnect (cs01) — guided texting + GPS setup\n" + mod + "\n\n" + anchor, "module")

c = replace_once(c, """async function openPhoneIntegrationSettings() {
""", """async function openPhoneIntegrationSettings() {
  // cs01: guided setup, credentials checked and saved server-side.
  if (window.PentaConnect) return PentaConnect.openPhone();
""", "phone-handoff")
c = replace_once(c, """async function openGeotabIntegrationSettings() {
""", """async function openGeotabIntegrationSettings() {
  // cs01: guided setup, password checked and saved server-side.
  if (window.PentaConnect) return PentaConnect.openGps();
""", "gps-handoff")

# status lines: owner sees the full summary from connect-setup
c = replace_once(c, """async function renderPhoneIntegrationStatus() {
  var el = document.getElementById('admin-phone-status');
  if (!el) return;
""", """async function renderPhoneIntegrationStatus() {
  var el = document.getElementById('admin-phone-status');
  if (!el) return;
  try { if (window.PentaConnect && ['owner', 'admin'].indexOf(getCurrentAppRole()) !== -1) return PentaConnect.refreshStatus(); } catch (e) {}
""", "phone-status")
c = replace_once(c, """    if (row.provider === 'native_sms') {
      el.innerHTML = '<span style="color:' + dotColor + '">●</span> '
        + '<strong>📱 Manual SMS</strong> · sends open your phone\\'s native SMS app · inbox unavailable';
      return;
    }
""", """    if (row.provider === 'native_sms') {
      el.innerHTML = '<span style="color:' + dotColor + '">●</span> '
        + '<strong>📱 Manual SMS</strong> · sends open your phone\\'s native SMS app · inbox unavailable';
      return;
    }
    if (row.provider === 'text_request') {
      el.innerHTML = '<span style="color:' + dotColor + '">●</span> Text Request · sends from ' + _adminEsc(row.phone_number_e164 || '');
      return;
    }
""", "phone-status-tr")
c = replace_once(c, """async function renderGeotabIntegrationStatus() {
  var el = document.getElementById('admin-geotab-status');
  if (!el) return;
""", """async function renderGeotabIntegrationStatus() {
  var el = document.getElementById('admin-geotab-status');
  if (!el) return;
  try { if (window.PentaConnect && ['owner', 'admin'].indexOf(getCurrentAppRole()) !== -1) return PentaConnect.refreshStatus(); } catch (e) {}
""", "gps-status")
c = replace_once(c, "el.textContent = 'Not configured — fleet tracking still uses the hardcoded fallback (Manna only).';",
    "el.textContent = 'Not set up yet.';", "gps-status-text")

# Admin buttons + headings
c = replace_once(c, '>Phone &amp; SMS</div>', '>Texting</div>', "phone-heading")
c = replace_once(c, '>📞 Configure RingCentral integration</button>', '>💬 Set up texting</button>', "phone-button")
c = replace_once(c, '>Fleet Tracking (Geotab)</div>', '>GPS</div>', "gps-heading")
c = replace_once(c, '>🚗 Configure Geotab integration</button>', '>🚐 Set up GPS</button>', "gps-button")
save(c)
print("ok")
