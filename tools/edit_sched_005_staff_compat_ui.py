#!/usr/bin/env python3
"""Scheduling Intelligence Engine, Phase 1, Step 3 Piece 1 -- employee
compatibility editor in the staff edit modal. Writes happen immediately
on add/remove (not deferred to the profile's Save button), because
each write can affect a SECOND employee's record that isn't even open
in this modal."""
import sys
sys.path.insert(0, "tools")
from _apply_edits import apply_edits

COMPAT_MARKUP = '''      <!-- SCHEDULING COMPATIBILITY — Scheduling Intelligence Engine Phase 1
           (migration 127). Writes are immediate on add/remove, not
           deferred to this form's Save button -- see
           _renderStaffCompatSection's own comment for why. -->
      <div style="font-size:12px;color:var(--muted);margin-bottom:6px;font-weight:700;text-transform:uppercase;letter-spacing:.06em;color:var(--accent);margin:20px 0 12px">Scheduling Compatibility</div>
      <div style="margin-bottom:14px">
        <div style="font-size:12px;color:var(--muted);margin-bottom:6px">\U0001F6AB Cannot work with (hard)</div>
        <div id="staff-compat-hard-list" style="display:flex;flex-direction:column;gap:6px;margin-bottom:8px"></div>
        <select id="staff-compat-hard-add" onchange="staffCompatAdd('hard', this.value); this.value=''" style="width:100%;background:var(--input-bg);border:1px solid var(--input-border);border-radius:9px;color:var(--text);font-family:'DM Sans',sans-serif;font-size:14px;padding:10px 14px;outline:none;appearance:none">
          <option value="">+ Add employee…</option>
        </select>
      </div>
      <div style="margin-bottom:14px">
        <div style="font-size:12px;color:var(--muted);margin-bottom:6px">⚠️ Prefers not to work with (soft)</div>
        <div id="staff-compat-soft-list" style="display:flex;flex-direction:column;gap:6px;margin-bottom:8px"></div>
        <select id="staff-compat-soft-add" onchange="staffCompatAdd('soft', this.value); this.value=''" style="width:100%;background:var(--input-bg);border:1px solid var(--input-border);border-radius:9px;color:var(--text);font-family:'DM Sans',sans-serif;font-size:14px;padding:10px 14px;outline:none;appearance:none">
          <option value="">+ Add employee…</option>
        </select>
      </div>

'''

JS_FUNCTIONS = '''
// =====================================================================
// Scheduling Intelligence Engine Phase 1 -- employee compatibility
// editor (migration 127, PentaEmployeeCompat facade). Writes happen
// IMMEDIATELY on add/remove, not deferred to saveStaffEmployee()'s
// Save button -- each write can touch a SECOND employee's record
// that isn't even open in this modal (e.g. adding Nadia to Joanna's
// cannot-work-with list also writes visibility onto Nadia's own
// profile), so it can't wait for a Save click that only ever commits
// the ONE profile currently open.
// =====================================================================
var _staffCompatCurrentEmpId = null;

function _staffCompatRenderList(containerId, otherIds) {
  var el = document.getElementById(containerId);
  if (!el) return;
  if (!otherIds.length) { el.innerHTML = '<div style="font-size:12px;color:var(--muted)">None</div>'; return; }
  var roster = (window.PentaEmployees && window.PentaEmployees.listSync) ? window.PentaEmployees.listSync() : [];
  el.innerHTML = otherIds.map(function(id) {
    var other = roster.find(function(e) { return e.id === id; });
    var name = other ? (other.name || ((other.first_name || '') + ' ' + (other.last_name || '')).trim()) : '(unknown employee)';
    return '<div style="display:flex;align-items:center;justify-content:space-between;background:var(--input-bg);border:1px solid var(--input-border);border-radius:8px;padding:8px 10px;font-size:13px">'
      + '<span>' + name + '</span>'
      + '<button type="button" onclick="staffCompatRemove(\\'' + id + '\\')" style="background:none;border:none;color:var(--red);font-size:16px;cursor:pointer;padding:0 4px" aria-label="Remove">×</button>'
      + '</div>';
  }).join('');
}

async function _renderStaffCompatSection(emp) {
  var employeeId = emp && emp.id;
  _staffCompatCurrentEmpId = employeeId || null;
  if (!employeeId || !window.PentaEmployeeCompat) return;
  if (!window.PentaEmployeeCompat.isReady()) {
    try { await window.PentaEmployeeCompat.ready(); } catch (e) { console.warn('[_renderStaffCompatSection] ready() failed', e); }
  }
  // The modal may have moved on to a different employee while this await
  // was pending -- don't paint a stale employee's lists over the new one.
  if (_staffCompatCurrentEmpId !== employeeId) return;

  var pairs = window.PentaEmployeeCompat.pairsFor(employeeId);
  _staffCompatRenderList('staff-compat-hard-list', pairs.hard);
  _staffCompatRenderList('staff-compat-soft-list', pairs.soft);

  var roster = (window.PentaEmployees && window.PentaEmployees.listSync) ? window.PentaEmployees.listSync() : [];
  var taken = {};
  pairs.hard.concat(pairs.soft).forEach(function(id) { taken[id] = true; });
  var candidates = roster.filter(function(e) {
    return e.id !== employeeId && !taken[e.id] && e.status !== 'terminated' && e.status !== 'archived' && !e.deleted_at;
  }).sort(function(a, b) { return (a.name || '').localeCompare(b.name || ''); });

  ['staff-compat-hard-add', 'staff-compat-soft-add'].forEach(function(selId) {
    var sel = document.getElementById(selId);
    if (!sel) return;
    sel.innerHTML = '<option value="">+ Add employee…</option>' + candidates.map(function(e) {
      return '<option value="' + e.id + '">' + ((e.name || ((e.first_name || '') + ' ' + (e.last_name || '')).trim())) + '</option>';
    }).join('');
  });
}

function _staffCompatEmpById(id) {
  var roster = (window.PentaEmployees && window.PentaEmployees.listSync) ? window.PentaEmployees.listSync() : [];
  return roster.find(function(e) { return e.id === id; }) || null;
}

async function staffCompatAdd(severity, otherId) {
  if (!otherId || !_staffCompatCurrentEmpId || !window.PentaEmployeeCompat) return;
  try {
    await window.PentaEmployeeCompat.add(_staffCompatCurrentEmpId, otherId, severity === 'hard');
    var emp = _staffCompatEmpById(_staffCompatCurrentEmpId);
    if (emp) await _renderStaffCompatSection(emp);
    showToast('Saved.', 'success');
  } catch (e) {
    console.error('[staffCompatAdd] failed', e);
    showToast('Could not save — try again.', 'error');
  }
}

async function staffCompatRemove(otherId) {
  if (!otherId || !_staffCompatCurrentEmpId || !window.PentaEmployeeCompat) return;
  try {
    await window.PentaEmployeeCompat.remove(_staffCompatCurrentEmpId, otherId);
    var emp = _staffCompatEmpById(_staffCompatCurrentEmpId);
    if (emp) await _renderStaffCompatSection(emp);
    showToast('Removed.', 'success');
  } catch (e) {
    console.error('[staffCompatRemove] failed', e);
    showToast('Could not remove — try again.', 'error');
  }
}
'''

edits = [
    (
        "insert compatibility markup before Emergency Contact in staff edit tab",
        "      <!-- EMERGENCY CONTACT -->\n"
        "      <div style=\"font-size:12px;color:var(--muted);margin-bottom:6px;font-weight:700;text-transform:uppercase;letter-spacing:.06em;color:var(--accent);margin:20px 0 12px\">Emergency Contact</div>",
        COMPAT_MARKUP +
        "      <!-- EMERGENCY CONTACT -->\n"
        "      <div style=\"font-size:12px;color:var(--muted);margin-bottom:6px;font-weight:700;text-transform:uppercase;letter-spacing:.06em;color:var(--accent);margin:20px 0 12px\">Emergency Contact</div>",
    ),
    (
        "openEditStaff: render the compatibility section alongside Manager Access",
        "  } catch (e) { console.warn('[Manager Access section] edit-tab wiring failed', e); }\n"
        "  showStaffTab('view');\n"
        "}",
        "  } catch (e) { console.warn('[Manager Access section] edit-tab wiring failed', e); }\n"
        "  try { _renderStaffCompatSection(emp); } catch (e) { console.warn('[Scheduling Compatibility section] edit-tab wiring failed', e); }\n"
        "  showStaffTab('view');\n"
        "}",
    ),
    (
        "add the new compatibility functions right after openEditStaff",
        "  try { _renderStaffCompatSection(emp); } catch (e) { console.warn('[Scheduling Compatibility section] edit-tab wiring failed', e); }\n"
        "  showStaffTab('view');\n"
        "}\n"
        "\n"
        "function previewStaffDoc(input, id) {",
        "  try { _renderStaffCompatSection(emp); } catch (e) { console.warn('[Scheduling Compatibility section] edit-tab wiring failed', e); }\n"
        "  showStaffTab('view');\n"
        "}\n"
        + JS_FUNCTIONS +
        "\nfunction previewStaffDoc(input, id) {",
    ),
]

apply_edits(edits)
