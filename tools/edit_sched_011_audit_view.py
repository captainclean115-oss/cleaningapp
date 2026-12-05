#!/usr/bin/env python3
"""Scheduling Intelligence Engine, Phase 1, Step 6 -- the schedule
audit report tool. Full-screen view reusing the exact .mr-topbar/
.active CSS convention already proven by #client-health-view (not
inventing new CSS). Runs both engines across a date range (default
today -> +30 days), groups by day, hard violations first then soft
ranked by weight. Every applied fix routes through one of exactly two
real write primitives -- assignEmployee() or the extracted
reassignClientTeamGoingForward() -- never a new write path. Nothing
auto-applies without an explicit per-row or batch Approve click."""
import sys
sys.path.insert(0, "tools")
from _apply_edits import apply_edits

CSS_BLOCK = '''#client-health-view .mr-title { font-size: 17px; font-weight: 700; }

#schedule-audit-view {
  display: none;
  position: fixed; top: 0; left: 0; right: 0; bottom: 0;
  z-index: 260;
  background: var(--bg-gradient);
  flex-direction: column; overflow: hidden;
  color: var(--text); font-family: 'DM Sans', sans-serif;
}
#schedule-audit-view.active { display: flex; }
#schedule-audit-view .mr-title { font-size: 17px; font-weight: 700; }
#schedule-audit-view .sa-day-group { border-bottom: 1px solid var(--border); padding: 12px 16px; }
#schedule-audit-view .sa-violation-row { background: var(--surface2); border: 1px solid var(--border); border-radius: 10px; padding: 10px 12px; margin-bottom: 8px; font-size: 13px; }
#schedule-audit-view .sa-violation-row.sa-hard { border-left: 3px solid var(--red); }
#schedule-audit-view .sa-violation-row.sa-soft { border-left: 3px solid #fbbf24; }'''

MARKUP = '''<!-- Employee Supplies sub-page -->'''

JS_BLOCK = '''
// =====================================================================
// Scheduling Intelligence Engine Phase 1, Step 6 -- Schedule Audit
// report. Runs Component 1 + Component 2 across a date range and
// lets Tom review/approve fixes, individually or in batch. Every
// applied fix routes through assignEmployee() or
// reassignClientTeamGoingForward() -- the same two real write paths a
// manual edit would use -- never a new write path invented for this
// tool. Nothing auto-applies without an explicit Approve click, per
// this app's own "Claire/tools propose, a human approves" philosophy.
// =====================================================================
var _scheduleAuditLastResult = null; // { violationsByDate: {date: [...]}, config }
var _scheduleAuditSelected = {}; // violationKey -> true, for batch approve

async function openScheduleAuditView() {
  var v = document.getElementById('schedule-audit-view');
  if (!v) return;
  v.classList.add('active'); v.setAttribute('aria-hidden', 'false');
  document.body.classList.add('overlay-open');
  var fromEl = document.getElementById('sa-from-date'), toEl = document.getElementById('sa-to-date');
  if (fromEl && !fromEl.value) {
    var today = new Date();
    var in30 = new Date(today.getTime() + 30 * 86400000);
    fromEl.value = dateKey(today);
    if (toEl) toEl.value = dateKey(in30);
  }
  await _runScheduleAudit();
}
function closeScheduleAuditView() {
  var v = document.getElementById('schedule-audit-view');
  if (!v) return;
  v.classList.remove('active'); v.setAttribute('aria-hidden', 'true');
  document.body.classList.remove('overlay-open');
}

function _scheduleAuditViolationKey(v) {
  return [v.ruleId, v.date, v.clientId || '', v.teamId || '', (v.employeeIds || []).join(',')].join('|');
}

async function _runScheduleAudit() {
  var bodyEl = document.getElementById('schedule-audit-body');
  var subEl = document.getElementById('sa-subtitle');
  var fromDate = document.getElementById('sa-from-date').value;
  var toDate = document.getElementById('sa-to-date').value;
  if (!fromDate || !toDate) return;
  if (bodyEl) bodyEl.innerHTML = '<div style="padding:20px;color:var(--muted);font-size:13px">Running audit…</div>';
  if (subEl) subEl.textContent = fromDate + ' → ' + toDate;

  var proposal = await buildScheduleProposal(fromDate, toDate, {});
  var cfg = await _pentaSchedLoadConfig();
  var hardResult = validateScheduleHardRules(proposal, cfg.config);
  var softResult = hardResult.valid ? scoreScheduleSoftRules(proposal, cfg.config, cfg.weights) : { breakdown: [] };

  var byDate = {};
  proposal.dates.forEach(function (d) { byDate[d] = { hard: [], soft: [] }; });
  hardResult.violations.forEach(function (v) { if (byDate[v.date]) byDate[v.date].hard.push(v); });
  softResult.breakdown.forEach(function (b) {
    (b.violations || []).forEach(function (v) {
      var withWeight = Object.assign({}, v, { ruleId: b.ruleId, ruleName: b.ruleName, weight: b.weight });
      if (withWeight.date && byDate[withWeight.date]) byDate[withWeight.date].soft.push(withWeight);
    });
  });
  Object.keys(byDate).forEach(function (d) {
    byDate[d].soft.sort(function (a, b) { return (b.weight || 0) * Math.abs(b.impact || 0) - (a.weight || 0) * Math.abs(a.impact || 0); });
  });

  _scheduleAuditLastResult = { byDate: byDate, collisions: hardResult.collisions, scoreSummary: hardResult.valid ? { score: softResult.score, maxScore: softResult.maxScore } : null };
  _scheduleAuditSelected = {};
  _renderScheduleAuditBody();
}

function _scheduleAuditFixControl(v, idx) {
  var fix = v.suggestedFix;
  if (!fix) return '<span style="color:var(--muted);font-size:12px">No automatic fix -- review manually.</span>';
  if (fix.action === 'assign_employee') {
    var roster = (window.PentaEmployees && window.PentaEmployees.listSync) ? window.PentaEmployees.listSync() : [];
    var candidates = roster.filter(function (e) {
      if (e.status === 'terminated' || e.status === 'archived' || e.deleted_at) return false;
      if (fix.role === 'driver') return Array.isArray(e.role) && e.role.indexOf('D') !== -1;
      if (fix.role === 'team_leader') return Array.isArray(e.role) && e.role.indexOf('TL') !== -1;
      return true;
    });
    return '<select id="sa-fix-input-' + idx + '" style="font-size:12px;padding:6px;border-radius:6px;background:var(--input-bg);border:1px solid var(--input-border);color:var(--text)">'
      + '<option value="">Choose employee…</option>'
      + candidates.map(function (e) { return '<option value="' + e.id + '">' + (e.name || e.first_name) + '</option>'; }).join('')
      + '</select> <button type="button" onclick="_scheduleAuditApplyOne(' + idx + ')" style="font-size:12px;background:var(--accent);color:#fff;border:none;border-radius:6px;padding:6px 10px;cursor:pointer;margin-left:6px">Assign</button>';
  }
  if (fix.action === 'reassign_employee' || fix.action === 'move_client_team') {
    var teams = (typeof _pentaTeamNames === 'function') ? _pentaTeamNames() : [];
    return '<select id="sa-fix-input-' + idx + '" style="font-size:12px;padding:6px;border-radius:6px;background:var(--input-bg);border:1px solid var(--input-border);color:var(--text)">'
      + '<option value="">Choose team…</option>'
      + teams.map(function (t) { return '<option value="' + t + '">' + t + '</option>'; }).join('')
      + '</select> <button type="button" onclick="_scheduleAuditApplyOne(' + idx + ')" style="font-size:12px;background:var(--accent);color:#fff;border:none;border-radius:6px;padding:6px 10px;cursor:pointer;margin-left:6px">Move</button>';
  }
  return '<span style="color:var(--muted);font-size:12px">' + (fix.action === 'create_job' ? 'Needs a new job created manually.' : 'Needs manual review.') + '</span>';
}

function _renderScheduleAuditBody() {
  var bodyEl = document.getElementById('schedule-audit-body');
  if (!bodyEl || !_scheduleAuditLastResult) return;
  var dates = Object.keys(_scheduleAuditLastResult.byDate).sort();
  var idx = 0;
  var html = '';
  if (_scheduleAuditLastResult.scoreSummary) {
    html += '<div style="padding:12px 16px;font-size:13px;color:var(--muted)">Soft-rule fitness score: <strong style="color:var(--text)">' + _scheduleAuditLastResult.scoreSummary.score + ' / ' + _scheduleAuditLastResult.scoreSummary.maxScore + '</strong></div>';
  }
  if (_scheduleAuditLastResult.collisions && _scheduleAuditLastResult.collisions.length) {
    html += '<div style="padding:12px 16px;background:rgba(248,113,113,0.10);border-bottom:1px solid var(--border)"><div style="font-size:12px;font-weight:700;color:var(--red);margin-bottom:6px">⚠️ ' + _scheduleAuditLastResult.collisions.length + ' conflict(s) need your decision</div>'
      + _scheduleAuditLastResult.collisions.map(function (c) { return '<div style="font-size:12px;color:var(--muted)">' + c.date + ': ' + c.description + '</div>'; }).join('')
      + '</div>';
  }
  dates.forEach(function (d) {
    var day = _scheduleAuditLastResult.byDate[d];
    if (!day.hard.length && !day.soft.length) return;
    html += '<div class="sa-day-group"><div style="font-size:13px;font-weight:700;margin-bottom:8px">' + d + '</div>';
    day.hard.forEach(function (v) {
      var myIdx = idx++;
      _scheduleAuditIndexMap[myIdx] = v;
      html += '<div class="sa-violation-row sa-hard"><div style="font-weight:600;margin-bottom:4px">⛔ ' + v.ruleName + '</div><div style="margin-bottom:8px">' + v.description + '</div>' + _scheduleAuditFixControl(v, myIdx) + '</div>';
    });
    day.soft.forEach(function (v) {
      var myIdx = idx++;
      _scheduleAuditIndexMap[myIdx] = v;
      html += '<div class="sa-violation-row sa-soft"><div style="font-weight:600;margin-bottom:4px">⚠️ ' + (v.ruleName || v.ruleId) + '</div><div style="margin-bottom:8px">' + v.description + '</div>' + _scheduleAuditFixControl(v, myIdx) + '</div>';
    });
    html += '</div>';
  });
  if (!html) html = '<div style="padding:20px;color:var(--muted);font-size:13px">No violations found in this range.</div>';
  bodyEl.innerHTML = html;
}
var _scheduleAuditIndexMap = {};

async function _scheduleAuditApplyOne(idx) {
  var v = _scheduleAuditIndexMap[idx];
  if (!v) return;
  var inputEl = document.getElementById('sa-fix-input-' + idx);
  var chosenValue = inputEl ? inputEl.value : null;
  try {
    await _applyScheduleAuditFix(v, chosenValue);
    showToast('Applied.', 'success');
    await _runScheduleAudit();
  } catch (e) {
    showToast('Could not apply: ' + (e.message || e), 'error');
  }
}

// Every suggested fix resolves to exactly one of two real write
// primitives -- assignEmployee() (put someone on a team that day) or
// reassignClientTeamGoingForward() (move a client's future visits to
// a different team) -- never a new write path invented for this tool.
async function _applyScheduleAuditFix(violation, chosenValue) {
  var fix = violation.suggestedFix;
  if (!fix) throw new Error('No automatic fix is available for this violation -- it needs manual review.');
  if (fix.action === 'assign_employee') {
    if (!chosenValue) throw new Error('Choose an employee first.');
    await assignEmployee(chosenValue, fix.team, fix.date);
    try { await _auditSupplement('approved', 'daily_assignment', chosenValue, { rule_key: violation.ruleId, date: fix.date, team: fix.team, source: 'schedule_audit' }); } catch (e) {}
    return;
  }
  if (fix.action === 'reassign_employee') {
    if (!chosenValue) throw new Error('Choose a destination team first.');
    var empId = fix.employeeId || (violation.employeeIds && violation.employeeIds[0]);
    if (!empId) throw new Error('No employee to reassign.');
    await assignEmployee(empId, chosenValue, fix.date);
    try { await _auditSupplement('approved', 'daily_assignment', empId, { rule_key: violation.ruleId, date: fix.date, new_team: chosenValue, source: 'schedule_audit' }); } catch (e) {}
    return;
  }
  if (fix.action === 'move_client_team') {
    var targetTeam = chosenValue || fix.team;
    if (!targetTeam) throw new Error('Choose a destination team first.');
    await reassignClientTeamGoingForward(fix.clientId, targetTeam);
    try { await _auditSupplement('approved', 'client', fix.clientId, { rule_key: violation.ruleId, date: fix.date, new_team: targetTeam, source: 'schedule_audit' }); } catch (e) {}
    return;
  }
  throw new Error('This violation type (' + fix.action + ') needs manual review -- no automatic fix exists for it yet.');
}

async function _scheduleAuditApproveSelected() {
  var keys = Object.keys(_scheduleAuditSelected).filter(function (k) { return _scheduleAuditSelected[k]; });
  if (!keys.length) return;
  var okCount = 0, failCount = 0;
  for (var i = 0; i < keys.length; i++) {
    var idx = parseInt(keys[i], 10);
    var v = _scheduleAuditIndexMap[idx];
    var inputEl = document.getElementById('sa-fix-input-' + idx);
    try {
      await _applyScheduleAuditFix(v, inputEl ? inputEl.value : null);
      okCount++;
    } catch (e) { failCount++; }
  }
  showToast(okCount + ' fix(es) applied' + (failCount ? ', ' + failCount + ' failed' : '') + '.', failCount ? 'error' : 'success');
  await _runScheduleAudit();
}
'''

edits = [
    (
        "CSS: add #schedule-audit-view, reusing the exact .mr-topbar/.active convention #client-health-view already proved out",
        "#client-health-view .mr-title { font-size: 17px; font-weight: 700; }\n",
        CSS_BLOCK + "\n",
    ),
    (
        "markup: insert #schedule-audit-view full overlay before Employee Supplies",
        "<!-- Employee Supplies sub-page -->",
        '<div id="schedule-audit-view" data-permission-role="manager" aria-hidden="true">\n'
        '  <div class="mr-topbar">\n'
        '    <button class="mr-back-btn" onclick="closeScheduleAuditView()" aria-label="Back">‹</button>\n'
        '    <div class="mr-title-wrap">\n'
        '      <div class="mr-title">Schedule Audit</div>\n'
        '      <div class="mr-subtitle" id="sa-subtitle">…</div>\n'
        '    </div>\n'
        '  </div>\n'
        '  <div style="padding:12px 16px;display:flex;gap:8px;align-items:center;border-bottom:1px solid var(--border)">\n'
        '    <input type="date" id="sa-from-date" style="flex:1;background:var(--input-bg);border:1px solid var(--input-border);color:var(--text);border-radius:8px;padding:8px">\n'
        '    <input type="date" id="sa-to-date" style="flex:1;background:var(--input-bg);border:1px solid var(--input-border);color:var(--text);border-radius:8px;padding:8px">\n'
        '    <button onclick="_runScheduleAudit()" style="background:var(--accent);color:#fff;border:none;border-radius:8px;padding:9px 14px;font-weight:700;cursor:pointer">Run</button>\n'
        '  </div>\n'
        '  <div class="ch-body" id="schedule-audit-body"></div>\n'
        '</div>\n'
        '\n'
        '<!-- Employee Supplies sub-page -->',
    ),
    (
        "add the audit tool's JS right after savePayrollSettings block (near the other new Scheduling settings functions)",
        "function previewStaffDoc(input, id) {",
        JS_BLOCK + "\nfunction previewStaffDoc(input, id) {",
    ),
    (
        "admin screen: give Schedule Audit its own section, right after Scheduling Rules",
        "    <div class=\"admin-sec\" id=\"admin-scheduling-rules-sec\">\n"
        "      <div style=\"padding:12px 14px 8px;font-size:11px;font-weight:700;color:rgba(255,255,255,0.60);text-transform:uppercase;letter-spacing:0.08em\">Scheduling Rules</div>\n"
        "      <div class=\"admin-row\" style=\"gap:8px\">\n"
        "        <button onclick=\"openSchedulingRulesModal()\" style=\"flex:1;background:rgba(79,142,247,0.18);border:1px solid rgba(79,142,247,0.45);color:#bfdbfe;font-family:'DM Sans',sans-serif;font-size:13px;font-weight:700;padding:10px 12px;border-radius:10px;cursor:pointer\">⚙️ Configure scheduling rules</button>\n"
        "      </div>\n"
        "    </div>\n",
        "    <div class=\"admin-sec\" id=\"admin-scheduling-rules-sec\">\n"
        "      <div style=\"padding:12px 14px 8px;font-size:11px;font-weight:700;color:rgba(255,255,255,0.60);text-transform:uppercase;letter-spacing:0.08em\">Scheduling Rules</div>\n"
        "      <div class=\"admin-row\" style=\"gap:8px\">\n"
        "        <button onclick=\"openSchedulingRulesModal()\" style=\"flex:1;background:rgba(79,142,247,0.18);border:1px solid rgba(79,142,247,0.45);color:#bfdbfe;font-family:'DM Sans',sans-serif;font-size:13px;font-weight:700;padding:10px 12px;border-radius:10px;cursor:pointer\">⚙️ Configure scheduling rules</button>\n"
        "      </div>\n"
        "    </div>\n"
        "\n"
        "    <div class=\"admin-sec\" id=\"admin-schedule-audit-sec\">\n"
        "      <div style=\"padding:12px 14px 8px;font-size:11px;font-weight:700;color:rgba(255,255,255,0.60);text-transform:uppercase;letter-spacing:0.08em\">Schedule Audit</div>\n"
        "      <div class=\"admin-row\" style=\"gap:8px\">\n"
        "        <button onclick=\"openScheduleAuditView()\" style=\"flex:1;background:rgba(79,142,247,0.18);border:1px solid rgba(79,142,247,0.45);color:#bfdbfe;font-family:'DM Sans',sans-serif;font-size:13px;font-weight:700;padding:10px 12px;border-radius:10px;cursor:pointer\">\U0001F50D Run schedule audit</button>\n"
        "      </div>\n"
        "    </div>\n",
    ),
]

apply_edits(edits)
