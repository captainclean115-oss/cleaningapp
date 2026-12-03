#!/usr/bin/env python3
"""Scheduling Intelligence Engine, Phase 1, Step 3 Piece 2 -- client
preference hard/soft toggles (day/time/team) + a new "Employees to
Avoid" section. preferred_team_id existed as a real DB column with
zero JS wiring before Step 2 -- this is its first real UI."""
import sys
sys.path.insert(0, "tools")
from _apply_edits import apply_edits

edits = [
    (
        "markup: hard toggle after preferred-day chips",
        "      <button type=\"button\" class=\"ce-day-chip\" data-day=\"sun\">Sun</button>\n"
        "    </div>\n"
        "    <div style=\"display:grid;grid-template-columns:1fr;gap:10px;margin-bottom:20px\">\n"
        "      <div>\n"
        "        <div style=\"font-size:13px;color:var(--muted);margin-bottom:4px;font-weight:500\">Preferred time window</div>\n"
        "        <select id=\"ce-pref-time\" class=\"field-input\" style=\"width:100%\">",
        "      <button type=\"button\" class=\"ce-day-chip\" data-day=\"sun\">Sun</button>\n"
        "    </div>\n"
        "    <label style=\"display:flex;align-items:center;gap:6px;font-size:12px;color:var(--muted);cursor:pointer;margin-bottom:12px\">\n"
        "      <input type=\"checkbox\" id=\"ce-pref-day-hard\" ${c.pref_day_is_hard ? 'checked' : ''} style=\"accent-color:var(--accent)\"> This day preference is a hard constraint\n"
        "    </label>\n"
        "    <div style=\"display:grid;grid-template-columns:1fr;gap:10px;margin-bottom:20px\">\n"
        "      <div>\n"
        "        <div style=\"font-size:13px;color:var(--muted);margin-bottom:4px;font-weight:500\">Preferred time window</div>\n"
        "        <select id=\"ce-pref-time\" class=\"field-input\" style=\"width:100%\">",
    ),
    (
        "markup: hard toggle after time select, preferred-team dropdown, avoid-employees section",
        "          <option value=\"1_to_4\" ${c.pref_time==='1_to_4'?'selected':''}>1pm–4pm</option>\n"
        "        </select>\n"
        "      </div>\n"
        "    </div>\n"
        "\n"
        "    <!-- SECTION: Job Sizing -->",
        "          <option value=\"1_to_4\" ${c.pref_time==='1_to_4'?'selected':''}>1pm–4pm</option>\n"
        "        </select>\n"
        "        <label style=\"display:flex;align-items:center;gap:6px;font-size:12px;color:var(--muted);cursor:pointer;margin-top:6px\">\n"
        "          <input type=\"checkbox\" id=\"ce-pref-time-hard\" ${c.pref_time_is_hard ? 'checked' : ''} style=\"accent-color:var(--accent)\"> Hard constraint\n"
        "        </label>\n"
        "      </div>\n"
        "      <div>\n"
        "        <div style=\"font-size:13px;color:var(--muted);margin-bottom:4px;font-weight:500\">Preferred team</div>\n"
        "        <select id=\"ce-pref-team\" class=\"field-input\" style=\"width:100%\">\n"
        "          <option value=\"\">No preference</option>\n"
        "        </select>\n"
        "        <label style=\"display:flex;align-items:center;gap:6px;font-size:12px;color:var(--muted);cursor:pointer;margin-top:6px\">\n"
        "          <input type=\"checkbox\" id=\"ce-pref-team-hard\" ${c.pref_team_is_hard ? 'checked' : ''} style=\"accent-color:var(--accent)\"> Hard constraint\n"
        "        </label>\n"
        "      </div>\n"
        "    </div>\n"
        "\n"
        "    <!-- SECTION: Employees to Avoid — Scheduling Intelligence Engine\n"
        "         Phase 1 (migration 128). Hard-only, one-directional. Writes\n"
        "         are immediate on add/remove, same reasoning as the employee\n"
        "         compatibility editor -- the scheduling engine can read this\n"
        "         list at any time, it shouldn't depend on whether the manager\n"
        "         happened to hit Save on an unrelated field. -->\n"
        "    <div style=\"font-size:11px;font-weight:700;color:var(--muted);letter-spacing:.08em;text-transform:uppercase;margin-bottom:8px\">Employees to Avoid</div>\n"
        "    <div id=\"ce-avoid-list\" style=\"display:flex;flex-direction:column;gap:6px;margin-bottom:8px\"></div>\n"
        "    <select id=\"ce-avoid-add\" onchange=\"ceAvoidAdd(this.value); this.value=''\" class=\"field-input\" style=\"width:100%;margin-bottom:20px\">\n"
        "      <option value=\"\">+ Add employee…</option>\n"
        "    </select>\n"
        "\n"
        "    <!-- SECTION: Job Sizing -->",
    ),
    (
        "openClientEdit: populate preferred-team dropdown + render avoid section after innerHTML render",
        "  // Preferred-day chips: populate from c.pref_day, wire toggle behavior\n"
        "  var _savedDays = prefDayParse(c.pref_day);",
        "  // Scheduling Intelligence Engine Phase 1 -- preferred-team dropdown\n"
        "  // (preferred_team_id existed as a DB column with zero JS wiring\n"
        "  // before this feature) + the avoid-employees list.\n"
        "  if (typeof populateEmpTeamDropdown === 'function') populateEmpTeamDropdown('ce-pref-team', c.pref_team_id || null);\n"
        "  try { _renderClientAvoidSection(c); } catch (e) { console.warn('[Employees to Avoid section] edit wiring failed', e); }\n"
        "\n"
        "  // Preferred-day chips: populate from c.pref_day, wire toggle behavior\n"
        "  var _savedDays = prefDayParse(c.pref_day);",
    ),
    (
        "saveClientEdit: add pref_team_id + 3 hard/soft flags to editPatch",
        "    pref_day: prefDayPack(_selectedDays),\n"
        "    pref_time: document.getElementById('ce-pref-time').value || null,\n",
        "    pref_day: prefDayPack(_selectedDays),\n"
        "    pref_time: document.getElementById('ce-pref-time').value || null,\n"
        "    pref_team_id: (function(){ var v = document.getElementById('ce-pref-team'); return v && v.value ? v.value : null; })(),\n"
        "    pref_day_is_hard: !!(document.getElementById('ce-pref-day-hard') || {}).checked,\n"
        "    pref_time_is_hard: !!(document.getElementById('ce-pref-time-hard') || {}).checked,\n"
        "    pref_team_is_hard: !!(document.getElementById('ce-pref-team-hard') || {}).checked,\n",
    ),
    (
        "add _renderClientAvoidSection + ceAvoidAdd/ceAvoidRemove right after openClientEdit",
        "    btn.onclick = function(){\n"
        "      var pressed = btn.getAttribute('aria-pressed') === 'true';\n"
        "      btn.setAttribute('aria-pressed', pressed ? 'false' : 'true');\n"
        "    };\n"
        "  });\n"
        "}\n"
        "\n"
        "// ── DYNAMIC PHONE LIST ──",
        "    btn.onclick = function(){\n"
        "      var pressed = btn.getAttribute('aria-pressed') === 'true';\n"
        "      btn.setAttribute('aria-pressed', pressed ? 'false' : 'true');\n"
        "    };\n"
        "  });\n"
        "}\n"
        "\n"
        "// =====================================================================\n"
        "// Scheduling Intelligence Engine Phase 1 -- client avoid-employees\n"
        "// editor (migration 128, PentaClientAvoid facade). Writes happen\n"
        "// IMMEDIATELY on add/remove, same reasoning as the employee\n"
        "// compatibility editor in openEditStaff.\n"
        "// =====================================================================\n"
        "var _ceAvoidCurrentClientId = null;\n"
        "\n"
        "async function _renderClientAvoidSection(c) {\n"
        "  var clientId = c && c.uuid;\n"
        "  _ceAvoidCurrentClientId = clientId || null;\n"
        "  var listEl = document.getElementById('ce-avoid-list');\n"
        "  var addEl = document.getElementById('ce-avoid-add');\n"
        "  if (!clientId || !window.PentaClientAvoid || !listEl || !addEl) return;\n"
        "  if (!window.PentaClientAvoid.isReady()) {\n"
        "    try { await window.PentaClientAvoid.ready(); } catch (e) { console.warn('[_renderClientAvoidSection] ready() failed', e); }\n"
        "  }\n"
        "  if (_ceAvoidCurrentClientId !== clientId) return;\n"
        "\n"
        "  var avoidedIds = window.PentaClientAvoid.listFor(clientId);\n"
        "  var roster = (window.PentaEmployees && window.PentaEmployees.listSync) ? window.PentaEmployees.listSync() : [];\n"
        "  if (!avoidedIds.length) {\n"
        "    listEl.innerHTML = '<div style=\"font-size:12px;color:var(--muted)\">None</div>';\n"
        "  } else {\n"
        "    listEl.innerHTML = avoidedIds.map(function(id) {\n"
        "      var e = roster.find(function(e) { return e.id === id; });\n"
        "      var name = e ? (e.name || ((e.first_name || '') + ' ' + (e.last_name || '')).trim()) : '(unknown employee)';\n"
        "      return '<div style=\"display:flex;align-items:center;justify-content:space-between;background:var(--input-bg);border:1px solid var(--input-border);border-radius:8px;padding:8px 10px;font-size:13px\">'\n"
        "        + '<span>' + name + '</span>'\n"
        "        + '<button type=\"button\" onclick=\"ceAvoidRemove(\\'' + id + '\\')\" style=\"background:none;border:none;color:var(--red);font-size:16px;cursor:pointer;padding:0 4px\" aria-label=\"Remove\">\\u00D7</button>'\n"
        "        + '</div>';\n"
        "    }).join('');\n"
        "  }\n"
        "\n"
        "  var taken = {};\n"
        "  avoidedIds.forEach(function(id) { taken[id] = true; });\n"
        "  var candidates = roster.filter(function(e) {\n"
        "    return !taken[e.id] && e.status !== 'terminated' && e.status !== 'archived' && !e.deleted_at;\n"
        "  }).sort(function(a, b) { return (a.name || '').localeCompare(b.name || ''); });\n"
        "  addEl.innerHTML = '<option value=\"\">+ Add employee…</option>' + candidates.map(function(e) {\n"
        "    return '<option value=\"' + e.id + '\">' + ((e.name || ((e.first_name || '') + ' ' + (e.last_name || '')).trim())) + '</option>';\n"
        "  }).join('');\n"
        "}\n"
        "\n"
        "async function ceAvoidAdd(employeeId) {\n"
        "  if (!employeeId || !_ceAvoidCurrentClientId || !window.PentaClientAvoid) return;\n"
        "  try {\n"
        "    await window.PentaClientAvoid.add(_ceAvoidCurrentClientId, employeeId);\n"
        "    var c = PentaClients.getClient(_ceAvoidCurrentClientId) || { uuid: _ceAvoidCurrentClientId };\n"
        "    await _renderClientAvoidSection(c);\n"
        "    showToast('Saved.', 'success');\n"
        "  } catch (e) {\n"
        "    console.error('[ceAvoidAdd] failed', e);\n"
        "    showToast('Could not save — try again.', 'error');\n"
        "  }\n"
        "}\n"
        "\n"
        "async function ceAvoidRemove(employeeId) {\n"
        "  if (!employeeId || !_ceAvoidCurrentClientId || !window.PentaClientAvoid) return;\n"
        "  try {\n"
        "    await window.PentaClientAvoid.remove(_ceAvoidCurrentClientId, employeeId);\n"
        "    var c = PentaClients.getClient(_ceAvoidCurrentClientId) || { uuid: _ceAvoidCurrentClientId };\n"
        "    await _renderClientAvoidSection(c);\n"
        "    showToast('Removed.', 'success');\n"
        "  } catch (e) {\n"
        "    console.error('[ceAvoidRemove] failed', e);\n"
        "    showToast('Could not remove — try again.', 'error');\n"
        "  }\n"
        "}\n"
        "\n"
        "// ── DYNAMIC PHONE LIST ──",
    ),
]

apply_edits(edits)
