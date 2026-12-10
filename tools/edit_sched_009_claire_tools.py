#!/usr/bin/env python3
"""Scheduling Intelligence Engine, Phase 1, Step 5 -- expose Component
1/2 as two new Claire tools, following the exact pattern of the 6
existing gate:false pure-compute tools (team_performance, at_risk_
clients, etc). Neither tool writes anything -- hypothetical_changes is
explicitly in-memory-only, same guarantee batch_edit_employee_hours'
confirmed:false preview already relies on."""
import sys
sys.path.insert(0, "tools")
from _apply_edits import apply_edits

TOOL_DEFS = (
    "  { name: 'check_schedule_rules', description: 'Run the deterministic hard scheduling-rule validator against the real (or hypothetically-edited) schedule for a date range -- driver/leader coverage, crew size, availability, hard employee incompatibilities, client avoid-lists, hard time/team constraints, frequency, and double-booking. Returns pass/fail plus a specific list of violations with suggested fixes, and any hard-vs-hard collisions that need a human decision. No AI reasoning involved in the check itself -- pure rule logic. Use this BEFORE confirming any schedule change Tom proposes, or when he asks things like \\\"is next week\\'s schedule valid\\\" or \\\"can I move Maria\\'s team Tuesday\\\".', input_schema: { type:'object', properties: { from_date:{type:'string',description:'Start date YYYY-MM-DD'}, to_date:{type:'string',description:'End date YYYY-MM-DD, defaults to from_date'}, hypothetical_changes:{type:'array',description:'Optional in-memory-only what-if edits to test BEFORE committing them -- never writes to the database.',items:{type:'object',properties:{job_id:{type:'string'},date:{type:'string'},team:{type:'string'},time:{type:'string'}}}} }, required:['from_date'] } },\n"
    "  { name: 'score_schedule', description: 'Run the soft-rule fitness scorer against the real (or hypothetically-edited) schedule for a date range -- client preferences, route clustering, revenue/employee, team consistency, soft employee incompatibilities, overtime, workload balance, and preferred driver/leader. Only meaningful on a schedule that already passes check_schedule_rules (this tool calls that first and returns an error instead of a score if hard rules fail). Returns an overall score plus a per-rule breakdown, respecting Tom\\'s own configured rule priorities and on/off toggles. Use when Tom asks \\\"how good is this week\\'s schedule\\\" or to compare two hypothetical schedules.', input_schema: { type:'object', properties: { from_date:{type:'string',description:'Start date YYYY-MM-DD'}, to_date:{type:'string',description:'End date YYYY-MM-DD, defaults to from_date'}, hypothetical_changes:{type:'array',items:{type:'object',properties:{job_id:{type:'string'},date:{type:'string'},team:{type:'string'},time:{type:'string'}}}} }, required:['from_date'] } },\n"
)

META_ENTRIES = (
    "  at_risk_clients:               { gate: false },\n"
    "  // Scheduling Intelligence Engine Phase 1 -- both pure compute, no writes.\n"
    "  check_schedule_rules:          { gate: false },\n"
    "  score_schedule:                { gate: false },\n"
)

NEW_BRANCHES = '''
  // ── SCHEDULING INTELLIGENCE ENGINE PHASE 1 -- Component 1/2 exposed
  // as Claire tools. hypothetical_changes is in-memory-only (same
  // no-writes guarantee batch_edit_employee_hours' preview call
  // already relies on) -- neither branch ever calls a Supabase write.
  } else if (name === 'check_schedule_rules') {
    var csrFrom = input.from_date, csrTo = input.to_date || csrFrom;
    if (!csrFrom) {
      _claireLastToolResult = 'check_schedule_rules error: from_date is required.';
    } else {
      var csrOverrides = { jobs: (input.hypothetical_changes || []).filter(function(h){ return h.job_id; }).map(function(h){
        var patch = {}; if (h.team) patch.team = h.team; if (h.date) patch.date = h.date; if (h.time) patch.time = h.time;
        return { jobId: h.job_id, patch: patch };
      }) };
      var csrProposal = await buildScheduleProposal(csrFrom, csrTo, csrOverrides);
      var csrCfg = await _pentaSchedLoadConfig();
      var csrResult = validateScheduleHardRules(csrProposal, csrCfg.config);
      _claireLastToolResult = JSON.stringify({ valid: csrResult.valid, violationCount: csrResult.violationCount, violations: csrResult.violations.slice(0, 25), collisions: csrResult.collisions });
    }

  } else if (name === 'score_schedule') {
    var ssFrom = input.from_date, ssTo = input.to_date || ssFrom;
    if (!ssFrom) {
      _claireLastToolResult = 'score_schedule error: from_date is required.';
    } else {
      var ssOverrides = { jobs: (input.hypothetical_changes || []).filter(function(h){ return h.job_id; }).map(function(h){
        var patch = {}; if (h.team) patch.team = h.team; if (h.date) patch.date = h.date; if (h.time) patch.time = h.time;
        return { jobId: h.job_id, patch: patch };
      }) };
      var ssProposal = await buildScheduleProposal(ssFrom, ssTo, ssOverrides);
      var ssCfg = await _pentaSchedLoadConfig();
      var ssHard = validateScheduleHardRules(ssProposal, ssCfg.config);
      if (!ssHard.valid) {
        _claireLastToolResult = JSON.stringify({ error: 'hard_rules_failed', violationCount: ssHard.violationCount, message: 'This schedule has hard-rule violations and cannot be scored until fixed. Call check_schedule_rules for details.' });
      } else {
        var ssResult = scoreScheduleSoftRules(ssProposal, ssCfg.config, ssCfg.weights);
        _claireLastToolResult = JSON.stringify({ score: ssResult.score, maxScore: ssResult.maxScore, breakdown: ssResult.breakdown.slice(0, 11) });
      }
    }

  // ── SEND TEXT — Claire's send-sms tool.'''

CONFIG_LOADER = '''
// =====================================================================
// Scheduling Intelligence Engine Phase 1 -- shared tenant-config
// loader for check_schedule_rules/score_schedule (Step 5) and the
// schedule audit tool (Step 6). Defined exactly once so no caller
// keeps its own independent copy of "how to fetch these 3 tables" --
// the one place that could drift if duplicated.
// =====================================================================
var _schedConfigCache = null;
async function _pentaSchedLoadConfig(forceRefresh) {
  if (_schedConfigCache && !forceRefresh && (Date.now() - _schedConfigCache.fetchedAt) < 60000) return _schedConfigCache;
  var sb = window.supabaseClient || (window.PentaAuth && window.PentaAuth.client);
  var bid = window.PentaTenant && window.PentaTenant.current && window.PentaTenant.current();
  var config = {}, weights = [];
  if (sb && bid) {
    try {
      var cr = await sb.from('business_scheduling_rules_config').select('*').eq('business_id', bid).maybeSingle();
      config = cr.data || {};
      var tr = await sb.from('business_profit_targets').select('target_revenue_per_employee_hour_cents').eq('business_id', bid).maybeSingle();
      config.target_revenue_per_employee_hour_cents = tr.data && tr.data.target_revenue_per_employee_hour_cents;
      var wr = await sb.from('business_scheduling_soft_rule_weights').select('*').eq('business_id', bid).order('priority');
      weights = wr.data || [];
    } catch (e) { console.warn('[_pentaSchedLoadConfig] failed, using empty defaults', e); }
  }
  _schedConfigCache = { config: config, weights: weights, fetchedAt: Date.now() };
  return _schedConfigCache;
}
'''

edits = [
    (
        "CLAIRE_TOOLS: add check_schedule_rules + score_schedule before send_text",
        "  { name: 'send_text', description: 'Send an SMS via RingCentral.",
        TOOL_DEFS + "  { name: 'send_text', description: 'Send an SMS via RingCentral.",
    ),
    (
        "CLAIRE_TOOL_META: add gate:false entries for both new tools",
        "  at_risk_clients:               { gate: false },\n",
        META_ENTRIES,
    ),
    (
        "CLAIRE_TOOL_PERMISSION_MAP: score_schedule reuses see_team_revenue (surfaces revenue-per-employee)",
        "  team_performance: 'see_team_revenue',\n",
        "  team_performance: 'see_team_revenue',\n"
        "  score_schedule: 'see_team_revenue',\n",
    ),
    (
        "dispatcher: add the two new branches right after at_risk_clients",
        "  // ── SEND TEXT — Claire's send-sms tool.",
        NEW_BRANCHES,
    ),
    (
        "add the shared _pentaSchedLoadConfig helper right before CLAIRE_TOOL_PERMISSION_MAP",
        "var CLAIRE_TOOL_PERMISSION_MAP = {",
        CONFIG_LOADER + "\nvar CLAIRE_TOOL_PERMISSION_MAP = {",
    ),
]

apply_edits(edits)
