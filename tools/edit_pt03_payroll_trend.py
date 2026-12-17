#!/usr/bin/env python3
"""Payroll % trend (Tom 2026-12-17): weekly and monthly ACTUAL crew
payroll % of revenue, from published hours (real pay, overtime included
when on file) + employer taxes from Admin -> Payroll target, against
revenue on the schedule. Files -> Payroll % trend (was the "Labor
Summary" placeholder) and a button on the day's Payroll check card.
Read only."""
import sys
sys.path.insert(0, 'tools')
from _apply_edits import load, save, replace_once

c = load()

c = replace_once(c,
"""  { id: 'labor',       name: 'Labor Summary',        icon: '🧾', desc: 'Labor cost vs. revenue summary.' },""",
"""  { id: 'labor',       name: 'Payroll % Trend',      icon: '🧾', desc: 'Crew payroll as a % of revenue, by week and month.', fn: 'openPayrollTrend' },""", 'files-entry')

c = replace_once(c,
"""    if (f.id === 'visit-data') return canSeeVisitData;
    return true;""",
"""    if (f.id === 'visit-data') return canSeeVisitData;
    if (f.id === 'labor') return canSeeTeamDayReport;
    return true;""", 'files-gate')

c = replace_once(c,
"""      + '<div style="font-size:11px;color:var(--muted);margin-top:6px">Each person\\'s own wage × paid hours (clean + drive) + employer taxes. No overtime. Taxes are in Admin → Payroll target. Estimate only.</div></div>';""",
"""      + '<button type="button" onclick="openPayrollTrend()" style="margin-top:10px;width:100%;background:var(--surface2);border:1px solid var(--border);color:var(--text);font-family:inherit;font-size:13px;font-weight:700;padding:9px;border-radius:10px;cursor:pointer">📈 Weekly &amp; monthly trend</button>'
      + '<div style="font-size:11px;color:var(--muted);margin-top:6px">Each person\\'s own wage × paid hours (clean + drive) + employer taxes. No overtime. Taxes are in Admin → Payroll target. Estimate only.</div></div>';""", 'card-button')

TREND = r'''
// ═══ Payroll % trend (Tom 2026-12-17) ═══════════════════════════════
// ACTUAL crew payroll % of revenue by pay week and by month.
//   wages   = published_employee_hours.est_gross (real pay incl. overtime)
//             or hours x the person's pay rate (fallback wage if none)
//   taxes   = wages x that person's employer-tax rate (Admin -> Payroll target)
//   revenue = the schedule's revenue for the same days (same rules as the board)
// Crew only: admin/office staff and salaried people are left out.
// Periods only count days that have already happened; the current
// period is marked "so far". Read only.
window.PentaPayTrend = (function () {
  function pad(n) { return String(n).padStart(2, '0'); }
  function ymd(d) { return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate()); }
  function weekStart(dk, startDay) {
    var d = new Date(dk + 'T00:00:00Z');
    var sd = startDay === 'sunday' ? 0 : 1;
    d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() - sd + 7) % 7));
    return ymd(d);
  }
  // Pure. rows: [{employee_id, work_date, hours, est_gross(cents)}]
  // people: {id: {pay_rate, pay_type, work_type}}; revByDate: {date: $}
  function build(rows, people, revByDate, cfg, opts) {
    var P = window.PentaPayTarget;
    var C = P.norm(cfg);
    opts = opts || {};
    var today = opts.today, startDay = opts.weekStartDay || 'monday';
    var buckets = { week: {}, month: {} };
    var firstDate = null, skipped = { office: 0, salary: 0 }, fallbackRows = 0;
    var cleanerDays = {};
    function bucket(kind, key) {
      var b = buckets[kind];
      return b[key] || (b[key] = { key: key, wages: 0, taxes: 0, hours: 0, rev: 0, cleanerDays: 0, fallback: 0, days: {} });
    }
    (rows || []).forEach(function (r) {
      var h = parseFloat(r.hours) || 0;
      if (!(h > 0) || !r.work_date || (today && r.work_date >= today)) return;
      var p = people[r.employee_id] || {};
      if (p.work_type === 'admin') { skipped.office++; return; }
      if (p.pay_type === 'salary') { skipped.salary++; return; }
      var rate = parseFloat(p.pay_rate) > 0 ? parseFloat(p.pay_rate) : null;
      var wages, fb = false;
      if (r.est_gross != null && Number(r.est_gross) > 0) wages = Number(r.est_gross) / 100;
      else { if (!rate) { rate = C.fallback_wage; fb = true; } wages = h * rate; }
      var taxPct = P.taxFor(rate || (wages / h), C).eff_pct;
      var taxes = wages * taxPct / 100;
      if (!firstDate || r.work_date < firstDate) firstDate = r.work_date;
      if (fb) fallbackRows++;
      var cdKey = r.employee_id + '|' + r.work_date;
      var newCd = !cleanerDays[cdKey];
      cleanerDays[cdKey] = true;
      [['week', weekStart(r.work_date, startDay)], ['month', r.work_date.slice(0, 7)]].forEach(function (km) {
        var b = bucket(km[0], km[1]);
        b.wages += wages; b.taxes += taxes; b.hours += h; if (fb) b.fallback++;
        if (newCd) b.cleanerDays++;
        b.days[r.work_date] = true;
      });
    });
    if (!firstDate) return { weeks: [], months: [], firstDate: null, skipped: skipped, fallbackRows: 0 };
    // Revenue for the same days: from the first day with hours up to yesterday.
    Object.keys(revByDate || {}).forEach(function (dk) {
      if (dk < firstDate || (today && dk >= today)) return;
      var v = revByDate[dk] || 0;
      if (!v) return;
      bucket('week', weekStart(dk, startDay)).rev += v;
      bucket('month', dk.slice(0, 7)).rev += v;
    });
    var curWeek = today ? weekStart(today, startDay) : null, curMonth = today ? today.slice(0, 7) : null;
    function finish(kind, cur) {
      return Object.keys(buckets[kind]).sort().map(function (k) {
        var b = buckets[kind][k];
        var cost = b.wages + b.taxes;
        var noHours = !(b.hours > 0);
        return { key: k, wages: b.wages, taxes: b.taxes, cost: cost, hours: b.hours, rev: b.rev,
          cleanerDays: b.cleanerDays, fallback: b.fallback, noHours: noHours, soFar: k === cur,
          pct: !noHours && b.rev > 0 ? cost / b.rev * 100 : null,
          revPerCleanerDay: b.cleanerDays ? b.rev / b.cleanerDays : null,
          revPerHour: b.hours ? b.rev / b.hours : null };
      });
    }
    return { weeks: finish('week', curWeek), months: finish('month', curMonth), firstDate: firstDate, skipped: skipped, fallbackRows: fallbackRows };
  }
  async function fetchRows(sb, bid) {
    var all = [], PAGE = 1000;
    for (var i = 0; i < 30; i++) {
      var res = await sb.from('published_employee_hours').select('employee_id, work_date, hours, est_gross')
        .eq('business_id', bid).order('work_date', { ascending: true }).order('id', { ascending: true }).range(i * PAGE, i * PAGE + PAGE - 1);
      if (res.error) throw res.error;
      all = all.concat(res.data || []);
      if (!res.data || res.data.length < PAGE) break;
    }
    return all;
  }
  return { build: build, weekStart: weekStart, fetchRows: fetchRows };
})();

function closePayrollTrend() {
  var o = document.getElementById('payroll-trend-overlay');
  if (o) o.remove();
}
var _ptrMode = 'week';
async function openPayrollTrend() {
  var role = (typeof getCurrentAppRole === 'function') ? getCurrentAppRole() : null;
  if (['owner', 'admin', 'manager'].indexOf(role) === -1 || (typeof _pentaCan === 'function' && !_pentaCan('see_team_revenue'))) {
    alert('Only owners, admins, and managers can see the payroll trend.');
    return;
  }
  closePayrollTrend();
  var overlay = document.createElement('div');
  overlay.id = 'payroll-trend-overlay';
  overlay.style.cssText = 'position:fixed;inset:0;z-index:9700;background:var(--surface);display:flex;flex-direction:column;font-family:\'DM Sans\',sans-serif';
  overlay.innerHTML = '<div style="padding:16px 20px;display:flex;align-items:center;justify-content:space-between;border-bottom:1px solid var(--border);flex-shrink:0">'
    + '<div style="font-size:17px;font-weight:700;color:var(--text)">Payroll % trend</div>'
    + '<button onclick="closePayrollTrend()" aria-label="Close" style="background:var(--surface2);border:1px solid var(--border);color:var(--text);width:32px;height:32px;border-radius:50%;font-size:18px;cursor:pointer;font-family:inherit;padding:0">&times;</button></div>'
    + '<div id="ptr-body" style="flex:1;overflow-y:auto;-webkit-overflow-scrolling:touch;padding:14px 16px 40px"><div style="color:var(--muted);font-size:14px">Loading hours…</div></div>';
  document.body.appendChild(overlay);
  try {
    var sb = window.supabaseClient || (window.PentaAuth && window.PentaAuth.client);
    var bid = window.PentaTenant && window.PentaTenant.current && window.PentaTenant.current();
    if (!sb || !bid) throw new Error('Not signed in');
    var cfgP = window.PentaPayTarget.load(true);
    var rows = await window.PentaPayTrend.fetchRows(sb, bid);
    var cfg = await cfgP;
    var people = {};
    var list = (window.PentaEmployees && window.PentaEmployees.listSync) ? (window.PentaEmployees.listSync() || []) : [];
    list.forEach(function (e) { people[e.id] = { pay_rate: e.pay_rate, pay_type: e.pay_type, work_type: e.work_type, name: e.name }; });
    var revByDate = {};
    var idx = _calRevenueIndex();
    Object.keys(idx.byDate).forEach(function (k) { revByDate[k] = idx.byDate[k].rev; });
    var tz = _pentaBusinessTimezone(), tp = _bizTodayParts(tz);
    var today = tp.y + '-' + String(tp.m).padStart(2, '0') + '-' + String(tp.d).padStart(2, '0');
    window._ptrData = { res: window.PentaPayTrend.build(rows, people, revByDate, cfg, { today: today, weekStartDay: _pentaPayWeekStartDay() }), cfg: cfg };
    _ptrRender();
  } catch (e) {
    var b = document.getElementById('ptr-body');
    if (b) b.innerHTML = '<div style="color:var(--red);font-size:14px">Could not load: ' + String(e && e.message || e).replace(/</g, '&lt;') + '</div>';
  }
}
function _ptrSetMode(m) { _ptrMode = m; _ptrRender(); }
function _ptrRender() {
  var body = document.getElementById('ptr-body');
  if (!body || !window._ptrData) return;
  var res = window._ptrData.res, C = window.PentaPayTarget.norm(window._ptrData.cfg);
  var list = (_ptrMode === 'month' ? res.months : res.weeks).slice().reverse();
  var COLORS = { green: '#15803d', amber: '#b45309', red: '#dc2626', none: 'var(--muted)' };
  var money = function (v) { return '$' + Math.round(v || 0).toLocaleString('en-US'); };
  var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var label = function (k) {
    if (_ptrMode === 'month') return MON[parseInt(k.slice(5, 7), 10) - 1] + ' ' + k.slice(0, 4);
    return 'Week of ' + MON[parseInt(k.slice(5, 7), 10) - 1] + ' ' + parseInt(k.slice(8, 10), 10);
  };
  var tgt = C.target_pct;
  var withPct = list.filter(function (r) { return r.pct != null && !r.soFar; });
  var tot = withPct.reduce(function (a, r) { a.cost += r.cost; a.rev += r.rev; a.cd += r.cleanerDays; return a; }, { cost: 0, rev: 0, cd: 0 });
  var avgPct = tot.rev ? tot.cost / tot.rev * 100 : null;
  var avgSt = window.PentaPayTarget.status(avgPct, C);
  var tab = function (m, t) { var on = _ptrMode === m; return '<button onclick="_ptrSetMode(\'' + m + '\')" style="flex:1;padding:8px;border-radius:9px;border:1px solid var(--border);font-family:inherit;font-size:13px;font-weight:700;cursor:pointer;background:' + (on ? 'var(--accent)' : 'var(--surface2)') + ';color:' + (on ? '#fff' : 'var(--text)') + '">' + t + '</button>'; };
  var maxPct = Math.max(tgt + 15, list.reduce(function (m, r) { return r.pct != null ? Math.max(m, r.pct) : m; }, 0));
  var html = '<div style="display:flex;gap:8px;margin-bottom:12px">' + tab('week', 'By week') + tab('month', 'By month') + '</div>';
  if (!res.firstDate) {
    body.innerHTML = html + '<div style="color:var(--muted);font-size:14px">No published hours yet.</div>';
    return;
  }
  html += '<div style="padding:12px 14px;border:1px solid var(--border);border-radius:14px;margin-bottom:12px">'
    + '<div style="display:flex;justify-content:space-between;align-items:baseline"><div style="font-size:11px;font-weight:800;letter-spacing:0.06em;text-transform:uppercase;color:var(--muted)">Average · target ' + tgt + '%</div>'
    + '<div style="font-size:26px;font-weight:800;color:' + COLORS[avgSt] + '">' + (avgPct == null ? '—' : avgPct.toFixed(1) + '%') + '</div></div>'
    + '<div style="font-size:13px;color:var(--text)">' + money(tot.cost) + ' crew cost on ' + money(tot.rev) + ' revenue · ' + withPct.length + ' full ' + (_ptrMode === 'month' ? 'month' : 'week') + (withPct.length === 1 ? '' : 's') + '</div>'
    + '<div style="font-size:13px;color:var(--text)">Revenue per cleaner-day <b>' + (tot.cd ? money(tot.rev / tot.cd) : '—') + '</b></div></div>';
  html += list.map(function (r) {
    var st = window.PentaPayTarget.status(r.pct, C);
    var w = r.pct == null ? 0 : Math.min(100, r.pct / maxPct * 100);
    var tx = tgt / maxPct * 100;
    return '<div style="padding:10px 0;border-top:1px solid var(--border)">'
      + '<div style="display:flex;justify-content:space-between;align-items:baseline;gap:8px"><div style="font-size:14px;font-weight:700;color:var(--text)">' + label(r.key) + (r.soFar ? ' <span style="font-size:11px;font-weight:600;color:var(--muted)">so far</span>' : '') + '</div>'
      + '<div style="font-size:17px;font-weight:800;color:' + COLORS[st] + '">' + (r.noHours ? 'no hours' : (r.pct == null ? '—' : r.pct.toFixed(1) + '%')) + '</div></div>'
      + '<div style="position:relative;height:10px;background:var(--surface2);border-radius:5px;margin:6px 0">'
      + '<div style="position:absolute;left:0;top:0;bottom:0;width:' + w.toFixed(1) + '%;background:' + COLORS[st] + ';border-radius:5px;opacity:0.85"></div>'
      + '<div title="Target" style="position:absolute;left:' + tx.toFixed(1) + '%;top:-3px;bottom:-3px;width:2px;background:var(--text)"></div></div>'
      + (r.noHours ? '<div style="font-size:12px;color:var(--muted)">' + money(r.rev) + ' revenue · no published hours for these days</div>'
        : '<div style="font-size:12px;color:var(--muted)">Wages ' + money(r.wages) + ' + taxes ' + money(r.taxes) + ' = ' + money(r.cost) + ' on ' + money(r.rev) + ' revenue</div>'
        + '<div style="font-size:12px;color:var(--muted)">' + Math.round(r.hours) + ' paid hrs · ' + (r.revPerCleanerDay ? money(r.revPerCleanerDay) + '/cleaner-day · ' : '') + (r.revPerHour ? money(r.revPerHour) + '/paid hr' : '') + (r.fallback ? ' · ' + r.fallback + ' day' + (r.fallback === 1 ? '' : 's') + ' at fallback wage' : '') + '</div>')
      + '</div>';
  }).join('');
  html += '<div style="font-size:11px;color:var(--muted);margin-top:10px;line-height:1.5">From published hours (Hours tab), starting ' + res.firstDate + '. Wages use the pay on each published day (overtime included when it was figured), otherwise hours × the person\'s pay rate. Taxes from Admin → Payroll target. Revenue is the schedule\'s revenue for the same days. Office staff and salaried people are left out. Today and later aren\'t counted.</div>';
  body.innerHTML = html;
}
window.openPayrollTrend = openPayrollTrend;
window.closePayrollTrend = closePayrollTrend;
window._ptrSetMode = _ptrSetMode;

function _cleanSuggestLine(sg) {'''
c = replace_once(c, "\nfunction _cleanSuggestLine(sg) {", TREND, 'trend-module')

save(c)
print('ok')
