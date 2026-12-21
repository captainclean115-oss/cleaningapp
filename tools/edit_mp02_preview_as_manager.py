#!/usr/bin/env python3
"""mp02: "Preview as manager" on a manager's staff profile.

"Preview as employee" always shows the crew app, so the owner had no way to
see what a restricted manager sees. This adds "Preview as manager ->" next to
"Manage permissions ->". It switches the app to that manager's role and saved
permissions (hidden prices, blocked buttons, limited teams, owner-only
screens hidden), with a PREVIEW bar and an Exit button. Nothing is saved:
reloading the page also ends the preview.

Changes made during a preview are real (they run as the owner's own login);
the bar says so.

Run: python3 tools/edit_mp02_preview_as_manager.py
"""
import sys, os
sys.path.insert(0, os.path.dirname(__file__))
from _apply_edits import load, save, replace_once

c = load()

# 1) role + permissions follow the preview while it is on
c = replace_once(c,
  "function getCachedManagerPermissions() {\n  return _pentaCachedManagerPerms || {};\n}",
  "function getCachedManagerPermissions() {\n"
  "  // mp02: Preview as manager -- that manager's saved permissions.\n"
  "  if (typeof window !== 'undefined' && window.__pentaMgrPreview) return window.__pentaMgrPreview.perms || {};\n"
  "  return _pentaCachedManagerPerms || {};\n}",
  "cached perms preview")

c = replace_once(c,
  "function getCurrentAppRole() {\n  const blob = _pentaParseAuthToken();",
  "function getCurrentAppRole() {\n"
  "  // mp02: Preview as manager -- act as a manager until Exit (or reload).\n"
  "  if (typeof window !== 'undefined' && window.__pentaMgrPreview) return 'manager';\n"
  "  const blob = _pentaParseAuthToken();",
  "role preview")

# 2) the button on the profile
c = replace_once(c,
  """    els.permLinkEl.onclick = function () {
      if (typeof openManagerPermissionsModal === 'function') openManagerPermissionsModal(emp);
    };
  }
}
""",
  """    els.permLinkEl.onclick = function () {
      if (typeof openManagerPermissionsModal === 'function') openManagerPermissionsModal(emp);
    };
    // mp02: Preview as manager, right under Manage permissions.
    try {
      var pv = els.permLinkEl.nextElementSibling;
      if (!pv || !pv.hasAttribute || !pv.hasAttribute('data-mgr-preview-link')) {
        pv = document.createElement('div');
        pv.setAttribute('data-mgr-preview-link', '');
        els.permLinkEl.parentNode.insertBefore(pv, els.permLinkEl.nextSibling);
      }
      pv.textContent = 'Preview as manager \\u2192';
      pv.style.cssText = 'margin-top:8px;font-size:12px;cursor:pointer;color:var(--accent);font-weight:600';
      pv.onclick = function () { pentaEnterManagerPreview(emp); };
    } catch (e) { console.warn('[preview as manager] link not added', e); }
  }
}

// mp02: Preview as manager. Shows the normal app exactly as this manager
// sees it: getCurrentAppRole() answers 'manager' and getPermissions() uses
// her saved manager_permissions until Exit. Kept in memory only, so a reload
// always ends it.
async function pentaEnterManagerPreview(emp) {
  if (!_pentaIsOwnerOrAdmin()) { alert('Only an owner or admin can preview as a manager.'); return; }
  var row;
  try {
    row = (typeof _pentaWithTimeout === 'function')
      ? await _pentaWithTimeout(_pentaFetchUserRoleRow(emp), 18000)
      : await _pentaFetchUserRoleRow(emp);
  } catch (e) { alert("Couldn't open the preview: " + ((e && e.message) || 'unknown error') + '. Try again.'); return; }
  if (!row || row.role !== 'manager') { alert('Grant manager access first, then preview.'); return; }
  var name = emp.name || [emp.first_name, emp.last_name].filter(Boolean).join(' ') || 'this manager';
  window.__pentaMgrPreview = { name: name, perms: Object.assign({}, row.manager_permissions || {}) };
  try { var pm = document.getElementById('mgr-perms-modal'); if (pm) pm.remove(); } catch (e) {}
  try { if (typeof closeStaffModal === 'function') closeStaffModal(); } catch (e) {}
  try { var sp = document.getElementById('staff-panel'); if (sp) { sp.classList.remove('active'); sp.style.display = ''; } } catch (e) {}
  try { if (typeof closeAdminScreen === 'function') closeAdminScreen(); } catch (e) {}
  var old = document.getElementById('pentaMgrPreviewChip'); if (old) old.remove();
  var bar = document.createElement('div');
  bar.id = 'pentaMgrPreviewChip';
  bar.className = 'penta-preview-chip';
  bar.style.zIndex = '99999';
  bar.innerHTML = '<span class="penta-preview-chip__label">PREVIEW</span>'
    + '<span class="penta-preview-chip__body">what <strong>' + escapeHtml(name) + '</strong> sees as a manager. Changes you make are real.</span>'
    + '<button type="button" class="penta-preview-chip__exit" onclick="pentaExitManagerPreview()">Exit preview</button>';
  document.body.appendChild(bar);
  try { if (typeof showTab === 'function') showTab('home'); } catch (e) {}
  try { if (typeof renderHomeScreen === 'function') renderHomeScreen(); } catch (e) {}
  try { if (typeof applyPermissions === 'function') applyPermissions(); } catch (e) {}
  try { if (typeof _pentaSyncTeamAssignmentsButtons === 'function') _pentaSyncTeamAssignmentsButtons(); } catch (e) {}
}

function pentaExitManagerPreview() {
  window.__pentaMgrPreview = null;
  var bar = document.getElementById('pentaMgrPreviewChip'); if (bar) bar.remove();
  try { if (typeof closeAdminScreen === 'function') closeAdminScreen(); } catch (e) {}
  try { if (typeof showTab === 'function') showTab('home'); } catch (e) {}
  try { if (typeof renderHomeScreen === 'function') renderHomeScreen(); } catch (e) {}
  try { if (typeof applyPermissions === 'function') applyPermissions(); } catch (e) {}
  try { if (typeof _pentaSyncTeamAssignmentsButtons === 'function') _pentaSyncTeamAssignmentsButtons(); } catch (e) {}
  try { if (typeof openStaffSheet === 'function') openStaffSheet(); } catch (e) {}
}
""",
  "preview button + functions")

save(c)
print("mp02 applied")
