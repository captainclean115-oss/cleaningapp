#!/usr/bin/env python3
"""Payroll target (Tom 2026-12-17): hold crew payroll at 45% of revenue.
Settings (wage, tax burden, paid hours per day, target %) live in
businesses.business_settings->'payroll_target'. The day board shows a
payroll % chip on each team and a "Payroll check" card under the board:
revenue per cleaner, estimated paid hours per cleaner (clean + drive),
and a suggestion for any team over target. Display only, never edits
the schedule."""
import sys
sys.path.insert(0, 'tools')
from _apply_edits import load, save, replace_once

c = load()

MODULE = r'''
// ═══ Payroll target (Tom 2026-12-17) ═════════════════════════════════
// Crew payroll as a % of revenue, per team and per day, from four
// settings in businesses.business_settings->'payroll_target':
//   { wage: 17.5, burden_pct: 10, hours_per_day: 8, target_pct: 45 }
// loaded hourly = wage x (1 + burden). A team's payroll % for a day =
// cleaners x paid hours each (clean time + drive time) x loaded hourly
// / booked revenue. Display only: it suggests, it never moves anything.
var PAYROLL_TARGET_DEFAULTS = { wage: 17.5, burden_pct: 10, hours_per_day: 8, target_pct: 45 };
window.PentaPayTarget = (function () {
  var cfg = null, loading = null;
  var day = null, paintTimer = null;
  function _sb() { return window.supabaseClient || (window.PentaAuth && window.PentaAuth.client); }
  function _bid() { return window.PentaTenant && window.PentaTenant.current && window.PentaTenant.current(); }
  function pos(v) { var n = parseFloat(v); return isNaN(n) || n <= 0 ? null : n; }
  function norm(raw) {
    raw = raw || {};
    var o = {};
    Object.keys(PAYROLL_TARGET_DEFAULTS).forEach(function (k) { o[k] = pos(raw[k]) || PAYROLL_TARGET_DEFAULTS[k]; });
    return o;
  }
  function load(force) {
    if (loading && !force) return loading;
    var sb = _sb(), bid = _bid();
    if (!sb || !bid) return Promise.resolve(norm(cfg));
    loading = sb.from('businesses').select('business_settings').eq('id', bid).maybeSingle().then(function (r) {
      var first = cfg === null;
      cfg = norm(r && r.data && r.data.business_settings && r.data.business_settings.payroll_target);
      if (first) schedulePaint();
      return cfg;
    }, function () { loading = null; return norm(cfg); });
    return loading;
  }
  function get() { if (cfg === null) { load(); return norm(null); } return cfg; }
  async function save(next) {
    var sb = _sb(), bid = _bid();
    if (!sb || !bid) throw new Error('Not signed in');
    var cur = await sb.from('businesses').select('business_settings').eq('id', bid).maybeSingle();
    if (cur.error) throw cur.error;
    var settings = (cur.data && cur.data.business_settings) || {};
    settings.payroll_target = norm(next);
    var res = await sb.from('businesses').update({ business_settings: settings }).eq('id', bid).select('business_settings').single();
    if (res.error) throw res.error;
    cfg = norm(res.data.business_settings && res.data.business_settings.payroll_target);
    schedulePaint();
    return cfg;
  }
  // Pure math, from the four settings.
  function targets(c) {
    c = norm(c);
    var loaded = c.wage * (1 + c.burden_pct / 100), t = c.target_pct / 100;
    return { loaded: loaded, t: t, revPerHour: loaded / t, revPerDay: loaded * c.hours_per_day / t, cfg: c };
  }
  // green at or under target, amber up to 4 points over, red beyond.
  function status(pct, c) {
    var t = norm(c).target_pct;
    if (pct == null) return 'none';
    return pct <= t ? 'green' : (pct <= t + 4 ? 'amber' : 'red');
  }
  // One team's day. cleaners = people on the team, paidMins = minutes
  // each is paid (clean + drive). Returns pct, rev per cleaner, and how
  // far off target it is in dollars and minutes.
  function teamStat(rev, cleaners, paidMins, c) {
    var T = targets(c);
    if (!(cleaners > 0) || !(paidMins > 0)) return null;
    var cost = cleaners * paidMins / 60 * T.loaded;
    var pct = rev > 0 ? cost / rev * 100 : null;
    var needRev = rev > 0 ? Math.max(0, cost / T.t - rev) : null;
    var fitMins = rev > 0 ? rev * T.t / (T.loaded * cleaners) * 60 : 0;
    return { rev: rev, cleaners: cleaners, paidMins: paidMins, cost: cost, pct: pct,
      perCleaner: rev / cleaners, needRev: needRev, cutMins: Math.max(0, paidMins - fitMins),
      status: status(pct, T.cfg) };
  }
  var COLORS = { green: '#15803d', amber: '#b45309', red: '#dc2626', none: 'var(--muted)' };
  var DOTS = { green: '🟢', amber: '🟡', red: '🔴', none: '' };
  function money(v) { return '$' + Math.round(v || 0).toLocaleString('en-US'); }
  function hm(m) {
    m = Math.round(m || 0);
    var h = Math.floor(m / 60), r = m % 60;
    return h ? h + 'h' + (r ? ' ' + r + 'm' : '') : r + 'm';
  }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (ch) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]; }); }
  // Board hooks (renderCal day timeline).
  function begin(gen, dateK, canSee) {
    day = { gen: gen, date: dateK, canSee: !!canSee, teams: [] };
    if (cfg === null) load();
  }
  function setTeam(gen, team, safe, rev, cleaners, cleanMins) {
    if (!day || day.gen !== gen) return;
    day.teams.push({ team: team, safe: safe, rev: rev, cleaners: cleaners, cleanMins: cleanMins, driveMins: null });
  }
  function setDrive(gen, team, mins) {
    if (!day || day.gen !== gen) return;
    day.teams.forEach(function (r) { if (r.team === team) r.driveMins = mins || 0; });
    schedulePaint();
  }
  function afterRender(gen) {
    if (!day || day.gen !== gen) { clear(); return; }
    schedulePaint();
  }
  function clear() {
    var slot = document.getElementById('cal-payroll-slot');
    if (slot) slot.innerHTML = '';
  }
  function schedulePaint() {
    if (paintTimer) clearTimeout(paintTimer);
    paintTimer = setTimeout(paint, 120);
  }
  function rowStat(r, c) {
    if (r.driveMins == null) return null;
    return teamStat(r.rev, r.cleaners, r.cleanMins + r.driveMins, c);
  }
  function suggestion(r, s, T) {
    if (!(r.cleaners > 0)) return 'No cleaners assigned yet.';
    if (!s || s.pct == null) return 'No revenue booked.';
    var long = s.paidMins > T.cfg.hours_per_day * 60 + 30 ? ' Long day for the crew (' + hm(s.paidMins) + ').' : '';
    if (s.status === 'green') return 'On target.' + long;
    var tips = ['add ~' + money(Math.ceil(s.needRev / 5) * 5) + ' of work'];
    if (s.cutMins >= 10) tips.push('cut ~' + hm(Math.round(s.cutMins / 5) * 5) + ' paid time each');
    if (r.cleaners > 1) {
      var fewer = teamStat(r.rev, r.cleaners - 1, s.paidMins, T.cfg);
      if (fewer && fewer.pct != null && fewer.pct <= T.cfg.target_pct) tips.push('run with ' + (r.cleaners - 1) + ' cleaners');
    }
    return 'To hit ' + T.cfg.target_pct + '%: ' + tips.join(', or ') + '.' + long;
  }
  function paint() {
    paintTimer = null;
    var slot = document.getElementById('cal-payroll-slot');
    if (!day || day.gen !== window._calRenderGen || !day.canSee || !day.teams.length) { if (slot) slot.innerHTML = ''; return; }
    var T = targets(get());
    var tot = { rev: 0, cleaners: 0, hours: 0, cost: 0, pending: 0 };
    var rowsHtml = day.teams.map(function (r) {
      var s = rowStat(r, T.cfg);
      var chip = document.getElementById('tl-pay-' + r.safe);
      if (chip) {
        chip.textContent = s && s.pct != null ? Math.round(s.pct) + '%' : '';
        chip.style.color = COLORS[s ? s.status : 'none'];
        chip.title = s && s.pct != null ? 'Payroll ' + Math.round(s.pct) + '% of revenue (target ' + T.cfg.target_pct + '%)' : '';
      }
      tot.rev += r.rev; tot.cleaners += r.cleaners;
      if (!s) { if (r.driveMins == null) tot.pending++; }
      else { tot.hours += s.cleaners * s.paidMins / 60; tot.cost += s.cost; }
      var line1 = '<b style="color:var(--text)">' + esc(r.team) + '</b> · ' + r.cleaners + ' cleaner' + (r.cleaners === 1 ? '' : 's')
        + (r.driveMins == null ? ' · …' : ' · ~' + hm(r.cleanMins + r.driveMins) + ' day each');
      var line2 = s && s.pct != null
        ? money(r.rev) + ' → <b>' + money(s.perCleaner) + '</b>/cleaner · <b style="color:' + COLORS[s.status] + '">' + Math.round(s.pct) + '% ' + DOTS[s.status] + '</b>'
        : money(r.rev);
      var line3 = r.driveMins == null ? '' : '<div style="font-size:12px;color:' + (s && s.status !== 'green' ? COLORS[s.status] : 'var(--muted)') + ';margin-top:2px">' + esc(suggestion(r, s, T)) + '</div>';
      return '<div style="padding:8px 0;border-top:1px solid var(--border)"><div style="font-size:13px;color:var(--muted)">' + line1 + '</div>'
        + '<div style="font-size:13px;color:var(--text);margin-top:2px">' + line2 + '</div>' + line3 + '</div>';
    }).join('');
    var dayPct = tot.rev > 0 && !tot.pending ? tot.cost / tot.rev * 100 : null;
    var dSt = status(dayPct, T.cfg);
    var maxCleaners = Math.floor(tot.rev / T.revPerDay);
    var maxHours = tot.rev * T.t / T.loaded;
    var head = '<div style="display:flex;justify-content:space-between;align-items:baseline;gap:8px">'
      + '<div style="font-size:11px;font-weight:800;letter-spacing:0.06em;text-transform:uppercase;color:var(--muted)">Payroll check · target ' + T.cfg.target_pct + '%</div>'
      + '<div style="font-size:22px;font-weight:800;color:' + COLORS[dSt] + '">' + (dayPct == null ? '…' : Math.round(dayPct) + '%') + '</div></div>'
      + '<div style="font-size:13px;color:var(--text);margin-top:2px">' + money(tot.rev) + ' booked · ' + tot.cleaners + ' cleaners · ~' + Math.round(tot.hours) + ' paid hrs</div>'
      + '<div style="font-size:13px;color:var(--text);margin-top:2px">Rev per cleaner <b>' + (tot.cleaners ? money(tot.rev / tot.cleaners) : '—') + '</b> (target ' + money(T.revPerDay) + ' per ' + T.cfg.hours_per_day + 'h day)</div>'
      + '<div style="font-size:12px;color:var(--muted);margin-top:2px;margin-bottom:6px">This day can carry up to ' + maxCleaners + ' cleaners or ~' + Math.round(maxHours) + ' paid hrs at ' + T.cfg.target_pct + '%.</div>';
    if (slot) slot.innerHTML = '<div id="cal-payroll" style="margin:12px 16px 0;padding:12px 14px;border-radius:14px;background:var(--surface);border:1px solid var(--border);font-family:\'DM Sans\',sans-serif">'
      + head + rowsHtml
      + '<div style="font-size:11px;color:var(--muted);margin-top:6px">Paid hours = clean time + drive time. Wage, taxes and target are in Admin → Payroll target. Estimate only.</div></div>';
  }
  return { load: load, get: get, save: save, targets: targets, status: status, teamStat: teamStat,
    begin: begin, setTeam: setTeam, setDrive: setDrive, afterRender: afterRender, clear: clear, suggestion: suggestion };
})();

function _cleanSuggestLine(sg) {'''

c = replace_once(c, "\nfunction _cleanSuggestLine(sg) {", MODULE, 'module')

# Board: slot under the board.
c = replace_once(c,
"""  <div id="smart-day-wrap" style="display:none;margin:12px 16px 0"></div>""",
"""  <div id="smart-day-wrap" style="display:none;margin:12px 16px 0"></div>
  <!-- Payroll check (Tom 2026-12-17): rendered by PentaPayTarget. -->
  <div id="cal-payroll-slot"></div>""", 'slot')

# Board: start a day before the label column.
c = replace_once(c,
"""      var calDateKey = dateKey(calDate);
      teamRows.forEach(function(row) {
        var liveJobs = row.jobs.filter(function(j){ return !j.cancelled; });""",
"""      var calDateKey = dateKey(calDate);
      try { if (window.PentaPayTarget) window.PentaPayTarget.begin(_calGen, calDateKey, (typeof _pentaCan !== 'function') || _pentaCan('see_team_revenue')); } catch (e) {}
      teamRows.forEach(function(row) {
        var liveJobs = row.jobs.filter(function(j){ return !j.cancelled; });""", 'begin')

c = replace_once(c,
"""        var _safeTeam = String(row.team).replace(/[^A-Za-z0-9_-]/g, '_');
        bodyHtml += '<div style="height:82px;display:flex;flex-direction:column;justify-content:center;gap:1px;padding-right:6px;margin-bottom:8px">'
          + '<div style="display:flex;align-items:baseline;gap:5px">'
          + '<span style="font-size:17px;font-weight:700;color:'+row.tc+';line-height:1">'+row.team+'</span>'
          + (empCount > 0 ? '<span style="font-size:12px;color:var(--muted);font-weight:600">'+empCount+'👤</span>' : '')
          + '</div>'""",
"""        var _safeTeam = String(row.team).replace(/[^A-Za-z0-9_-]/g, '_');
        try { if (window.PentaPayTarget) window.PentaPayTarget.setTeam(_calGen, row.team, _safeTeam, row.rev, empCount, totalMins); } catch (e) {}
        bodyHtml += '<div style="height:82px;display:flex;flex-direction:column;justify-content:center;gap:1px;padding-right:6px;margin-bottom:8px">'
          + '<div style="display:flex;align-items:baseline;gap:5px">'
          + '<span style="font-size:17px;font-weight:700;color:'+row.tc+';line-height:1">'+row.team+'</span>'
          + (empCount > 0 ? '<span style="font-size:12px;color:var(--muted);font-weight:600">'+empCount+'👤</span>' : '')
          + '<span id="tl-pay-'+_safeTeam+'" style="font-size:12px;font-weight:800"></span>'
          + '</div>'""", 'chip')

c = replace_once(c,
"""          if (stops.length < 2) { paint('🚗 0h drive'); return; }
          window.PentaDriveLegs.route(stops, function (legs) {
            var m = 0, mi = 0, est = false;
            legs.forEach(function (l) { m += l.mins || 0; mi += l.miles || 0; if (l.est) est = true; });""",
"""          if (stops.length < 2) { paint('🚗 0h drive'); try { if (window.PentaPayTarget) window.PentaPayTarget.setDrive(gen, teamId, 0); } catch (e) {} return; }
          window.PentaDriveLegs.route(stops, function (legs) {
            var m = 0, mi = 0, est = false;
            legs.forEach(function (l) { m += l.mins || 0; mi += l.miles || 0; if (l.est) est = true; });
            try { if (window.PentaPayTarget) window.PentaPayTarget.setDrive(gen, teamId, m); } catch (e) {}""", 'drive')

# After the board is in the DOM: paint (or clear when not the team timeline).
c = replace_once(c,
"""    // Live GPS overlay (faded finished houses + team cars). Today only, display only.
    try { if (window.PentaBoardLive) window.PentaBoardLive.afterRender(); } catch (e) { console.warn('[renderCal] board live failed', e); }""",
"""    // Live GPS overlay (faded finished houses + team cars). Today only, display only.
    try { if (window.PentaBoardLive) window.PentaBoardLive.afterRender(); } catch (e) { console.warn('[renderCal] board live failed', e); }
    try { if (window.PentaPayTarget) window.PentaPayTarget.afterRender(window._calRenderGen); } catch (e) { console.warn('[renderCal] payroll check failed', e); }""", 'after')

c = replace_once(c,
"""    var _yrSlotW = document.getElementById('cal-year-rev-slot'); if (_yrSlotW) _yrSlotW.innerHTML = '';""",
"""    var _yrSlotW = document.getElementById('cal-year-rev-slot'); if (_yrSlotW) _yrSlotW.innerHTML = '';
    try { if (window.PentaPayTarget) window.PentaPayTarget.clear(); } catch (e) {}""", 'week-clear')

# Admin settings section.
c = replace_once(c,
"""      <div id="admin-clean-pricing-status" style="padding:0 14px 12px;font-size:12px;color:rgba(255,255,255,0.6)"></div>
    </div>
""",
"""      <div id="admin-clean-pricing-status" style="padding:0 14px 12px;font-size:12px;color:rgba(255,255,255,0.6)"></div>
    </div>

    <div class="admin-sec" id="admin-payroll-target-sec">
      <div style="padding:12px 14px 4px;font-size:11px;font-weight:700;color:rgba(255,255,255,0.60);text-transform:uppercase;letter-spacing:0.08em">Payroll target</div>
      <div style="padding:0 14px 8px;font-size:12px;color:rgba(255,255,255,0.6);line-height:1.4">Crew payroll as a % of revenue. The schedule shows each team's % and what it would take to hit the target. Crew only — your own salary isn't in this.</div>
      <div class="admin-row"><div class="admin-row-label"><div style="font-size:14px;font-weight:600">Average wage ($/hr)</div></div>
        <input id="pt-wage" type="number" min="0" step="0.25" inputmode="decimal" onchange="_savePayrollTarget()" style="flex:0 0 76px;background:rgba(255,255,255,0.08);border:1px solid rgba(255,255,255,0.18);color:#fff;font-family:'DM Sans',sans-serif;font-size:14px;padding:8px;border-radius:8px;text-align:center"></div>
      <div class="admin-row"><div class="admin-row-label"><div style="font-size:14px;font-weight:600">Payroll taxes (%)</div><div style="font-size:11px;color:rgba(255,255,255,0.55);margin-top:3px">FICA + FUTA + SUTA. Workers comp stays in insurance.</div></div>
        <input id="pt-burden" type="number" min="0" step="0.5" inputmode="decimal" onchange="_savePayrollTarget()" style="flex:0 0 76px;background:rgba(255,255,255,0.08);border:1px solid rgba(255,255,255,0.18);color:#fff;font-family:'DM Sans',sans-serif;font-size:14px;padding:8px;border-radius:8px;text-align:center"></div>
      <div class="admin-row"><div class="admin-row-label"><div style="font-size:14px;font-weight:600">Paid hours per day</div></div>
        <input id="pt-hours" type="number" min="0" step="0.5" inputmode="decimal" onchange="_savePayrollTarget()" style="flex:0 0 76px;background:rgba(255,255,255,0.08);border:1px solid rgba(255,255,255,0.18);color:#fff;font-family:'DM Sans',sans-serif;font-size:14px;padding:8px;border-radius:8px;text-align:center"></div>
      <div class="admin-row"><div class="admin-row-label"><div style="font-size:14px;font-weight:600">Target payroll (%)</div></div>
        <input id="pt-target" type="number" min="0" step="1" inputmode="decimal" onchange="_savePayrollTarget()" style="flex:0 0 76px;background:rgba(255,255,255,0.08);border:1px solid rgba(255,255,255,0.18);color:#fff;font-family:'DM Sans',sans-serif;font-size:14px;padding:8px;border-radius:8px;text-align:center"></div>
      <div id="pt-summary" style="padding:4px 14px 6px;font-size:13px;color:#fff;line-height:1.5"></div>
      <div id="admin-payroll-target-status" style="padding:0 14px 12px;font-size:12px;color:rgba(255,255,255,0.6)"></div>
    </div>
""", 'admin-html')

c = replace_once(c,
"""  try { _loadCleanPricing(); } catch(e){}""",
"""  try { _loadCleanPricing(); } catch(e){}
  try { _loadPayrollTarget(); } catch(e){}""", 'admin-load')

c = replace_once(c,
"""window._loadCleanPricing = _loadCleanPricing;
window._saveCleanPricing = _saveCleanPricing;""",
"""window._loadCleanPricing = _loadCleanPricing;
window._saveCleanPricing = _saveCleanPricing;

// ─── Payroll target (business_settings->'payroll_target') ───
function _payrollTargetSummary(cfg) {
  var T = window.PentaPayTarget.targets(cfg);
  var el = document.getElementById('pt-summary');
  if (el) el.innerHTML = 'Loaded wage <b>$' + T.loaded.toFixed(2) + '/hr</b> · '
    + 'Target: <b>$' + Math.round(T.revPerHour) + '</b> revenue per paid hour, or <b>$' + Math.round(T.revPerDay) + '</b> per cleaner per ' + T.cfg.hours_per_day + 'h day.';
}
async function _loadPayrollTarget() {
  if (!window.PentaPayTarget) return;
  var cfg = await window.PentaPayTarget.load(true);
  var set = function (id, v) { var el = document.getElementById(id); if (el) el.value = v; };
  set('pt-wage', cfg.wage); set('pt-burden', cfg.burden_pct); set('pt-hours', cfg.hours_per_day); set('pt-target', cfg.target_pct);
  _payrollTargetSummary(cfg);
}
async function _savePayrollTarget() {
  var status = document.getElementById('admin-payroll-target-status');
  var val = function (id) { return (document.getElementById(id) || {}).value; };
  var next = { wage: val('pt-wage'), burden_pct: val('pt-burden'), hours_per_day: val('pt-hours'), target_pct: val('pt-target') };
  try {
    var cfg = await window.PentaPayTarget.save(next);
    _payrollTargetSummary(cfg);
    if (status) status.textContent = 'Saved.';
  } catch (e) {
    if (status) status.textContent = 'Save failed: ' + (e.message || e);
  }
}
window._loadPayrollTarget = _loadPayrollTarget;
window._savePayrollTarget = _savePayrollTarget;""", 'admin-js')

save(c)
print('ok')
