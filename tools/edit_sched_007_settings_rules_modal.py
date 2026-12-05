#!/usr/bin/env python3
"""Scheduling Intelligence Engine, Phase 1, Step 3 Piece 3 -- Settings
modal for business_scheduling_rules_config (migration 131) + the 11
business_scheduling_soft_rule_weights rows (migration 132). Modeled
directly on openPayrollSettingsModal/savePayrollSettings's own overlay
pattern -- self-contained inline-styled overlay, not dependent on any
page-level CSS class, same Cancel/Save footer and inline status line.
Reorder/enable via numeric priority inputs + up/down buttons, not
drag-and-drop -- this app has no drag library anywhere and has never
added a CDN dependency for a feature."""
import sys
sys.path.insert(0, "tools")
from _apply_edits import apply_edits

JS_BLOCK = '''
// =====================================================================
// Scheduling Intelligence Engine Phase 1 -- Settings -> Scheduling
// Rules modal (migrations 131/132). Same overlay pattern as
// openPayrollSettingsModal/savePayrollSettings just above.
// =====================================================================
var SCHEDULING_SOFT_RULE_LABELS = {
  client_preferred_time: "Client's preferred time",
  client_preferred_team: "Client's preferred team",
  client_preferred_day: "Client's preferred day",
  route_geographic_clustering: 'Route geographic clustering',
  revenue_per_employee_target: 'Revenue per employee target',
  team_consistency: 'Team consistency',
  soft_employee_incompatibilities: "Soft employee incompatibilities (\\u201Cprefers not to work with\\u201D)",
  overtime_avoidance: 'Overtime avoidance',
  workload_balance: 'Workload balance across teams',
  preferred_driver_assignment: 'Preferred driver assignment',
  preferred_team_leader_assignment: 'Preferred team leader assignment'
};
var _schedRulesWeights = []; // working copy of the 11 rows while the modal is open

async function openSchedulingRulesModal() {
  var sb = window.supabaseClient || (window.PentaAuth && window.PentaAuth.client);
  var bid = window.PentaTenant && window.PentaTenant.current && window.PentaTenant.current();
  if (!sb || !bid) { alert('Tenant not resolved -- refresh and try again.'); return; }

  var config = null, weights = [], targetCents = null;
  try {
    var cr = await sb.from('business_scheduling_rules_config').select('*').eq('business_id', bid).maybeSingle();
    if (cr.error && (cr.error.code === '42501' || /permission/i.test(cr.error.message || ''))) {
      alert('Only owners and managers can view or edit scheduling rules.');
      return;
    }
    config = cr.data || {};
    var wr = await sb.from('business_scheduling_soft_rule_weights').select('*').eq('business_id', bid).order('priority');
    weights = wr.data || [];
    var tr = await sb.from('business_profit_targets').select('target_revenue_per_employee_hour_cents').eq('business_id', bid).maybeSingle();
    targetCents = tr.data && tr.data.target_revenue_per_employee_hour_cents;
  } catch (e) {
    alert('Could not load scheduling rules: ' + (e.message || e));
    return;
  }
  _schedRulesWeights = weights.slice();

  var numField = function (id, label, value, step) {
    return '<div style="font-size:12px;color:var(--muted);margin-bottom:6px">' + label + '</div>'
      + '<input type="number" step="' + (step || '1') + '" min="0" id="' + id + '" value="' + (value != null ? value : '') + '" style="width:100%;box-sizing:border-box;background:var(--surface2);border:1px solid var(--border);color:var(--text);font-family:ui-monospace,monospace;font-size:13px;padding:10px 12px;border-radius:8px;margin-bottom:14px;outline:none">';
  };

  var overlay = document.createElement('div');
  overlay.id = 'scheduling-rules-overlay';
  overlay.style.cssText = 'position:fixed;inset:0;z-index:900;background:rgba(0,0,0,0.78);display:flex;align-items:center;justify-content:center;padding:20px';
  overlay.innerHTML = ''
    + '<div style="background:var(--surface);width:100%;max-width:560px;max-height:90vh;overflow-y:auto;border-radius:14px;border:1px solid var(--border2);padding:22px">'
    +   '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:16px">'
    +     '<div style="font-size:17px;font-weight:700">⚙️ Scheduling Rules</div>'
    +     '<button type="button" onclick="document.getElementById(\\'scheduling-rules-overlay\\').remove()" style="background:var(--surface2);border:1px solid var(--border);color:var(--text);width:30px;height:30px;border-radius:50%;font-size:17px;cursor:pointer">×</button>'
    +   '</div>'
    +   '<div style="font-size:11px;font-weight:700;color:var(--muted);letter-spacing:.08em;text-transform:uppercase;margin-bottom:8px">Thresholds</div>'
    +   '<div style="font-size:12px;color:var(--muted);margin-bottom:6px">Revenue per employee target</div>'
    +   '<div style="font-family:ui-monospace,monospace;font-size:13px;padding:10px 12px;border-radius:8px;background:var(--surface2);border:1px solid var(--border);margin-bottom:14px;color:var(--muted)">'
    +     (targetCents != null ? '$' + (targetCents / 100).toFixed(2) : 'Not set') + ' -- set in Payroll → Profit Targets, not here'
    +   '</div>'
    + numField('sr-floor', 'Revenue per employee floor ($, below this is a strong soft violation)', config.revenue_per_employee_floor_cents != null ? (config.revenue_per_employee_floor_cents / 100).toFixed(2) : '', '0.01')
    + numField('sr-max-houses', 'Max houses per team per day', config.max_houses_per_team_per_day, '1')
    + numField('sr-min-houses', 'Min houses per team per day', config.min_houses_per_team_per_day, '1')
    + numField('sr-max-ot-hours', 'Max weekly hours before overtime', config.max_weekly_hours_before_overtime, '0.5')
    + numField('sr-pref-crew', 'Preferred crew size (leave blank for no preference)', config.preferred_crew_size, '1')
    + numField('sr-max-crew', 'Max crew size (normal)', config.max_crew_size_normal, '1')
    + numField('sr-max-crew-trainee', 'Max crew size (with trainee)', config.max_crew_size_with_trainee, '1')
    + '<label style="display:flex;align-items:center;gap:8px;margin-bottom:18px;font-size:13px;cursor:pointer">'
    +   '<input type="checkbox" id="sr-cross-office" ' + (config.allow_cross_office_coverage ? 'checked' : '') + '>'
    +   'Allow cross-office coverage'
    + '</label>'
    +   '<div style="font-size:11px;font-weight:700;color:var(--muted);letter-spacing:.08em;text-transform:uppercase;margin-bottom:8px">Soft Rule Priority</div>'
    +   '<div style="font-size:11px;color:var(--muted);margin-bottom:10px;line-height:1.4">Highest-priority rules matter most when the schedule can\\'t satisfy everything. Use the arrows to reorder, or turn a rule off entirely.</div>'
    +   '<div id="sr-weights-list"></div>'
    +   '<div style="display:flex;gap:8px;margin-top:18px">'
    +     '<button type="button" onclick="document.getElementById(\\'scheduling-rules-overlay\\').remove()" style="flex:1;background:var(--surface2);border:1px solid var(--border);color:var(--text);font-family:\\'DM Sans\\',sans-serif;font-size:14px;font-weight:600;padding:11px;border-radius:10px;cursor:pointer">Cancel</button>'
    +     '<button type="button" onclick="saveSchedulingRulesSettings()" style="flex:2;background:var(--accent);border:none;color:#fff;font-family:\\'DM Sans\\',sans-serif;font-size:14px;font-weight:700;padding:11px;border-radius:10px;cursor:pointer">Save</button>'
    +   '</div>'
    +   '<div id="sr-save-status" style="font-size:12px;color:var(--muted);min-height:18px;margin-top:10px"></div>'
    + '</div>';
  document.body.appendChild(overlay);
  _renderSchedRulesWeightsList();
}

function _renderSchedRulesWeightsList() {
  var el = document.getElementById('sr-weights-list');
  if (!el) return;
  var sorted = _schedRulesWeights.slice().sort(function (a, b) { return a.priority - b.priority; });
  el.innerHTML = sorted.map(function (row, i) {
    var label = SCHEDULING_SOFT_RULE_LABELS[row.rule_key] || row.rule_key;
    return '<div style="display:flex;align-items:center;gap:8px;padding:8px 0;border-bottom:1px solid var(--border)">'
      + '<label style="display:flex;align-items:center;gap:0"><input type="checkbox" data-rule-key="' + row.rule_key + '" ' + (row.enabled ? 'checked' : '') + ' onchange="_schedRuleToggle(\\'' + row.rule_key + '\\', this.checked)"></label>'
      + '<span style="flex:1;font-size:13px;' + (row.enabled ? '' : 'color:var(--muted);text-decoration:line-through') + '">' + (i + 1) + '. ' + label + '</span>'
      + '<button type="button" onclick="_schedRuleMove(\\'' + row.rule_key + '\\', -1)" ' + (i === 0 ? 'disabled' : '') + ' style="background:var(--surface2);border:1px solid var(--border);color:var(--text);width:28px;height:28px;border-radius:6px;cursor:pointer">↑</button>'
      + '<button type="button" onclick="_schedRuleMove(\\'' + row.rule_key + '\\', 1)" ' + (i === sorted.length - 1 ? 'disabled' : '') + ' style="background:var(--surface2);border:1px solid var(--border);color:var(--text);width:28px;height:28px;border-radius:6px;cursor:pointer">↓</button>'
      + '</div>';
  }).join('');
}

function _schedRuleToggle(ruleKey, enabled) {
  var row = _schedRulesWeights.find(function (r) { return r.rule_key === ruleKey; });
  if (row) row.enabled = !!enabled;
  _renderSchedRulesWeightsList();
}

function _schedRuleMove(ruleKey, dir) {
  var sorted = _schedRulesWeights.slice().sort(function (a, b) { return a.priority - b.priority; });
  var i = sorted.findIndex(function (r) { return r.rule_key === ruleKey; });
  var j = i + dir;
  if (i < 0 || j < 0 || j >= sorted.length) return;
  var tmp = sorted[i].priority;
  sorted[i].priority = sorted[j].priority;
  sorted[j].priority = tmp;
  _renderSchedRulesWeightsList();
}

async function saveSchedulingRulesSettings() {
  var sb = window.supabaseClient || (window.PentaAuth && window.PentaAuth.client);
  var bid = window.PentaTenant && window.PentaTenant.current && window.PentaTenant.current();
  var statusEl = document.getElementById('sr-save-status');
  if (!sb || !bid) { if (statusEl) statusEl.textContent = 'Not connected -- refresh and try again.'; return; }

  function dollarsToCents(id) {
    var v = (document.getElementById(id).value || '').trim();
    if (v === '') return null;
    var n = Math.round(parseFloat(v) * 100);
    if (isNaN(n) || n < 0) throw new Error('Enter a dollar amount of 0 or more.');
    return n;
  }
  function intVal(id, required) {
    var v = (document.getElementById(id).value || '').trim();
    if (v === '') { if (required) throw new Error('This field is required.'); return null; }
    var n = parseInt(v, 10);
    if (isNaN(n) || n < 0) throw new Error('Enter a whole number of 0 or more.');
    return n;
  }
  function numVal(id) {
    var v = (document.getElementById(id).value || '').trim();
    var n = parseFloat(v);
    if (v === '' || isNaN(n) || n <= 0) throw new Error('Enter a number greater than 0.');
    return n;
  }

  var currentUserId = null;
  try { var ures = await sb.auth.getUser(); currentUserId = ures && ures.data && ures.data.user && ures.data.user.id; } catch (e) {}

  try {
    if (statusEl) statusEl.textContent = 'Saving…';
    var configPatch = {
      business_id: bid,
      revenue_per_employee_floor_cents: dollarsToCents('sr-floor'),
      max_houses_per_team_per_day: intVal('sr-max-houses', true),
      min_houses_per_team_per_day: intVal('sr-min-houses', true),
      max_weekly_hours_before_overtime: numVal('sr-max-ot-hours'),
      preferred_crew_size: intVal('sr-pref-crew', false),
      max_crew_size_normal: intVal('sr-max-crew', true),
      max_crew_size_with_trainee: intVal('sr-max-crew-trainee', true),
      allow_cross_office_coverage: !!document.getElementById('sr-cross-office').checked,
      updated_by: currentUserId
    };
    var cres = await sb.from('business_scheduling_rules_config').upsert(configPatch, { onConflict: 'business_id' });
    if (cres.error) throw cres.error;

    var weightRows = _schedRulesWeights.map(function (r) {
      return { business_id: bid, rule_key: r.rule_key, priority: r.priority, enabled: !!r.enabled, updated_by: currentUserId };
    });
    var wres = await sb.from('business_scheduling_soft_rule_weights').upsert(weightRows, { onConflict: 'business_id,rule_key' });
    if (wres.error) throw wres.error;

    if (statusEl) statusEl.textContent = 'Saved.';
    setTimeout(function () { var ov = document.getElementById('scheduling-rules-overlay'); if (ov) ov.remove(); }, 650);
  } catch (e) {
    if (statusEl) statusEl.textContent = 'Could not save: ' + (e.message || e);
  }
}
'''

edits = [
    (
        "add openSchedulingRulesModal/save/helpers right after savePayrollSettings",
        "function previewStaffDoc(input, id) {",
        JS_BLOCK + "\nfunction previewStaffDoc(input, id) {",
    ),
    (
        "admin screen: add a Scheduling Rules section after the complete Payroll section closes",
        "      <div id=\"admin-payroll-status\" style=\"padding:0 14px 12px;font-size:12px;color:rgba(255,255,255,0.6)\"></div>\n"
        "    </div>\n"
        "\n"
        "    <!-- Client Health Scoring.",
        "      <div id=\"admin-payroll-status\" style=\"padding:0 14px 12px;font-size:12px;color:rgba(255,255,255,0.6)\"></div>\n"
        "    </div>\n"
        "\n"
        "    <!-- Scheduling Intelligence Engine Phase 1 (migrations 131/132). -->\n"
        "    <div class=\"admin-sec\" id=\"admin-scheduling-rules-sec\">\n"
        "      <div style=\"padding:12px 14px 8px;font-size:11px;font-weight:700;color:rgba(255,255,255,0.60);text-transform:uppercase;letter-spacing:0.08em\">Scheduling Rules</div>\n"
        "      <div class=\"admin-row\" style=\"gap:8px\">\n"
        "        <button onclick=\"openSchedulingRulesModal()\" style=\"flex:1;background:rgba(79,142,247,0.18);border:1px solid rgba(79,142,247,0.45);color:#bfdbfe;font-family:'DM Sans',sans-serif;font-size:13px;font-weight:700;padding:10px 12px;border-radius:10px;cursor:pointer\">⚙️ Configure scheduling rules</button>\n"
        "      </div>\n"
        "    </div>\n"
        "\n"
        "    <!-- Client Health Scoring.",
    ),
]

apply_edits(edits)
