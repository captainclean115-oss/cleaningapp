#!/usr/bin/env python3
"""Payroll target v2 (Tom 2026-12-17): real wages, not an average.
Each team's cost = every person on that team that day x their own pay
rate x paid hours (clean + drive) x (1 + their employer-tax rate).
Employer payroll taxes are a fill-in list in Admin (every state is
different): name, rate %, and the yearly wage base it stops at. Admin
shows the math for each line. Display only; never edits the schedule."""
import sys
sys.path.insert(0, 'tools')
from _apply_edits import load, save, replace_once

c = load()

s = c.index('// ═══ Payroll target (Tom 2026-12-17)')
e = c.index('\nfunction _cleanSuggestLine(sg) {', s)
OLD_MODULE = c[s:e]

NEW_MODULE = r'''// ═══ Payroll target (Tom 2026-12-17) ═════════════════════════════════
// Crew payroll as a % of revenue, per team and per day, from REAL wages:
// each person on the team that day x their own pay rate x paid hours
// (clean + drive) x (1 + their employer-tax rate). Settings live in
// businesses.business_settings->'payroll_target':
//   { target_pct: 45, hours_per_day: 8, days_per_year: 250,
//     fallback_wage: 17.5,
//     taxes: [{ name, rate_pct, wage_base }] }   (wage_base blank = no cap)
// Taxes are a fill-in list (every state is different). A tax that stops
// at a yearly wage base is spread over the year: effective rate =
// rate x min(1, base / that person's yearly pay), yearly pay =
// wage x hours_per_day x days_per_year. Display only: it suggests, it
// never moves anything.
var PAYROLL_TARGET_DEFAULTS = {
  target_pct: 45, hours_per_day: 8, days_per_year: 250, fallback_wage: 17.5,
  taxes: [
    { name: 'Social Security (employer)', rate_pct: 6.2, wage_base: 184500 },
    { name: 'Medicare (employer)', rate_pct: 1.45, wage_base: null },
    { name: 'FUTA (federal unemployment)', rate_pct: 0.6, wage_base: 7000 },
    { name: 'State unemployment (SUTA)', rate_pct: null, wage_base: null },
    { name: 'State paid leave (employer share)', rate_pct: null, wage_base: null },
    { name: 'Other state fund', rate_pct: null, wage_base: null }
  ]
};
window.PentaPayTarget = (function () {
  var cfg = null, loading = null;
  var day = null, paintTimer = null;
  function _sb() { return window.supabaseClient || (window.PentaAuth && window.PentaAuth.client); }
  function _bid() { return window.PentaTenant && window.PentaTenant.current && window.PentaTenant.current(); }
  function pos(v) { var n = parseFloat(v); return isNaN(n) || n <= 0 ? null : n; }
  function norm(raw) {
    raw = raw || {};
    var D = PAYROLL_TARGET_DEFAULTS, o = {};
    ['target_pct', 'hours_per_day', 'days_per_year', 'fallback_wage'].forEach(function (k) { o[k] = pos(raw[k]) || D[k]; });
    var list = Array.isArray(raw.taxes) ? raw.taxes : D.taxes;
    o.taxes = list.map(function (t) {
      return { name: String((t && t.name) || '').trim(), rate_pct: pos(t && t.rate_pct), wage_base: pos(t && t.wage_base) };
    }).filter(function (t) { return t.name || t.rate_pct; });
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
  // Employer tax for one person at hourly wage w. Returns the total
  // effective % and each line's math.
  function taxFor(w, c) {
    c = norm(c);
    var yearly = w * c.hours_per_day * c.days_per_year, total = 0;
    var lines = c.taxes.filter(function (t) { return t.rate_pct; }).map(function (t) {
      var share = t.wage_base && yearly > 0 ? Math.min(1, t.wage_base / yearly) : 1;
      var eff = t.rate_pct * share;
      total += eff;
      return { name: t.name, rate_pct: t.rate_pct, wage_base: t.wage_base, eff_pct: eff };
    });
    return { yearly: yearly, eff_pct: total, lines: lines };
  }
  // One person's cost for a day: { name, wage, missing, hours, pay, tax, cost }.
  function personCost(p, paidMins, c) {
    c = norm(c);
    var w = pos(p && p.pay_rate), missing = !w;
    if (missing) w = c.fallback_wage;
    var hours = paidMins / 60, pay = w * hours, tx = taxFor(w, c);
    var tax = pay * tx.eff_pct / 100;
    return { name: (p && p.name) || '', wage: w, missing: missing, hours: hours, pay: pay, tax: tax, cost: pay + tax, tax_pct: tx.eff_pct };
  }
  // A team's day from its real people.
  function teamStat(rev, people, paidMins, c) {
    c = norm(c);
    people = people || [];
    if (!people.length || !(paidMins > 0)) return null;
    var each = people.map(function (p) { return personCost(p, paidMins, c); });
    var pay = 0, tax = 0;
    each.forEach(function (x) { pay += x.pay; tax += x.tax; });
    var cost = pay + tax, t = c.target_pct / 100;
    var pct = rev > 0 ? cost / rev * 100 : null;
    var perMin = cost / paidMins;
    return { rev: rev, people: each, cleaners: each.length, paidMins: paidMins, pay: pay, tax: tax, cost: cost, pct: pct,
      perCleaner: rev / each.length, needRev: rev > 0 ? Math.max(0, cost / t - rev) : null,
      cutMins: rev > 0 ? Math.max(0, paidMins - rev * t / perMin) : null,
      missing: each.filter(function (x) { return x.missing; }).length,
      status: status(pct, c) };
  }
  // green at or under target, amber up to 4 points over, red beyond.
  function status(pct, c) {
    var t = norm(c).target_pct;
    if (pct == null) return 'none';
    return pct <= t ? 'green' : (pct <= t + 4 ? 'amber' : 'red');
  }
  // Crew average of the real wages on file (field staff only).
  function crewAverage(roster) {
    var r = (roster || []).filter(function (e) { return e && e.work_type !== 'admin' && pos(e.pay_rate); });
    if (!r.length) return null;
    return r.reduce(function (s, e) { return s + pos(e.pay_rate); }, 0) / r.length;
  }
  function revPerDayTarget(w, c) {
    c = norm(c);
    var tx = taxFor(w, c);
    return w * (1 + tx.eff_pct / 100) * c.hours_per_day / (c.target_pct / 100);
  }
  var COLORS = { green: '#15803d', amber: '#b45309', red: '#dc2626', none: 'var(--muted)' };
  var DOTS = { green: '🟢', amber: '🟡', red: '🔴', none: '' };
  function money(v) { return '$' + Math.round(v || 0).toLocaleString('en-US'); }
  function money2(v) { return '$' + (Math.round((v || 0) * 100) / 100).toFixed(2); }
  function hm(m) {
    m = Math.round(m || 0);
    var h = Math.floor(m / 60), r = m % 60;
    return h ? h + 'h' + (r ? ' ' + r + 'm' : '') : r + 'm';
  }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (ch) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]; }); }
  function firstName(n) { return String(n || '').trim().split(/\s+/)[0] || '?'; }
  // Board hooks (renderCal day timeline).
  function begin(gen, dateK, canSee) {
    day = { gen: gen, date: dateK, canSee: !!canSee, teams: [] };
    if (cfg === null) load();
  }
  function setTeam(gen, team, safe, rev, people, cleanMins) {
    if (!day || day.gen !== gen) return;
    day.teams.push({ team: team, safe: safe, rev: rev, people: (people || []).map(function (p) { return { name: p.name, pay_rate: p.pay_rate }; }), cleanMins: cleanMins, driveMins: null });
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
    return teamStat(r.rev, r.people, r.cleanMins + r.driveMins, c);
  }
  function suggestion(r, s, c) {
    c = norm(c);
    if (!(r.people && r.people.length)) return 'No cleaners assigned yet.';
    if (!s || s.pct == null) return 'No revenue booked.';
    var long = s.paidMins > c.hours_per_day * 60 + 30 ? ' Long day for the crew (' + hm(s.paidMins) + ').' : '';
    if (s.status === 'green') return 'On target.' + long;
    var tips = ['add ~' + money(Math.ceil(s.needRev / 5) * 5) + ' of work'];
    if (s.cutMins >= 10) tips.push('cut ~' + hm(Math.round(s.cutMins / 5) * 5) + ' paid time each');
    return 'To hit ' + c.target_pct + '%: ' + tips.join(', or ') + '.' + long;
  }
  function paint() {
    paintTimer = null;
    var slot = document.getElementById('cal-payroll-slot');
    if (!day || day.gen !== window._calRenderGen || !day.canSee || !day.teams.length) { if (slot) slot.innerHTML = ''; return; }
    var C = get();
    var tot = { rev: 0, cleaners: 0, hours: 0, pay: 0, tax: 0, cost: 0, pending: 0, missing: 0 };
    var rowsHtml = day.teams.map(function (r) {
      var s = rowStat(r, C);
      var chip = document.getElementById('tl-pay-' + r.safe);
      if (chip) {
        chip.textContent = s && s.pct != null ? Math.round(s.pct) + '%' : '';
        chip.style.color = COLORS[s ? s.status : 'none'];
        chip.title = s && s.pct != null ? 'Payroll ' + Math.round(s.pct) + '% of revenue (target ' + C.target_pct + '%)' : '';
      }
      tot.rev += r.rev; tot.cleaners += r.people.length;
      if (!s) { if (r.driveMins == null) tot.pending++; }
      else { tot.hours += s.cleaners * s.paidMins / 60; tot.pay += s.pay; tot.tax += s.tax; tot.cost += s.cost; tot.missing += s.missing; }
      var line1 = '<b style="color:var(--text)">' + esc(r.team) + '</b> · ' + r.people.length + ' cleaner' + (r.people.length === 1 ? '' : 's')
        + (r.driveMins == null ? ' · …' : ' · ~' + hm(r.cleanMins + r.driveMins) + ' day each');
      var crew = s ? s.people.map(function (x) { return esc(firstName(x.name)) + ' ' + money2(x.wage) + (x.missing ? '*' : ''); }).join(' · ')
        : r.people.map(function (p) { return esc(firstName(p.name)); }).join(' · ');
      var math = s ? 'Wages ' + money(s.pay) + ' + taxes ' + money(s.tax) + ' = <b>' + money(s.cost) + '</b> cost' : '';
      var line2 = s && s.pct != null
        ? money(r.rev) + ' revenue → <b>' + money(s.perCleaner) + '</b>/cleaner · <b style="color:' + COLORS[s.status] + '">' + Math.round(s.pct) + '% ' + DOTS[s.status] + '</b>'
        : money(r.rev) + ' revenue';
      var line3 = r.driveMins == null ? '' : '<div style="font-size:12px;color:' + (s && s.status !== 'green' ? COLORS[s.status] : 'var(--muted)') + ';margin-top:2px">' + esc(suggestion(r, s, C)) + '</div>';
      return '<div style="padding:8px 0;border-top:1px solid var(--border)"><div style="font-size:13px;color:var(--muted)">' + line1 + '</div>'
        + (crew ? '<div style="font-size:12px;color:var(--muted);margin-top:2px">' + crew + '</div>' : '')
        + (math ? '<div style="font-size:12px;color:var(--text);margin-top:2px">' + math + '</div>' : '')
        + '<div style="font-size:13px;color:var(--text);margin-top:2px">' + line2 + '</div>' + line3 + '</div>';
    }).join('');
    var dayPct = tot.rev > 0 && !tot.pending ? tot.cost / tot.rev * 100 : null;
    var dSt = status(dayPct, C);
    var avg = crewAverage(typeof getUnifiedRoster === 'function' ? getUnifiedRoster(day.date) : []) || C.fallback_wage;
    var perDay = revPerDayTarget(avg, C);
    var head = '<div style="display:flex;justify-content:space-between;align-items:baseline;gap:8px">'
      + '<div style="font-size:11px;font-weight:800;letter-spacing:0.06em;text-transform:uppercase;color:var(--muted)">Payroll check · target ' + C.target_pct + '%</div>'
      + '<div style="font-size:22px;font-weight:800;color:' + COLORS[dSt] + '">' + (dayPct == null ? '…' : Math.round(dayPct) + '%') + '</div></div>'
      + '<div style="font-size:13px;color:var(--text);margin-top:2px">' + money(tot.rev) + ' booked · ' + tot.cleaners + ' cleaners · ~' + Math.round(tot.hours) + ' paid hrs</div>'
      + (tot.pending ? '' : '<div style="font-size:13px;color:var(--text);margin-top:2px">Wages ' + money(tot.pay) + ' + taxes ' + money(tot.tax) + ' = <b>' + money(tot.cost) + '</b> crew cost</div>')
      + '<div style="font-size:13px;color:var(--text);margin-top:2px">Rev per cleaner <b>' + (tot.cleaners ? money(tot.rev / tot.cleaners) : '—') + '</b> (target ' + money(perDay) + ' per ' + C.hours_per_day + 'h day at your ' + money2(avg) + ' crew average)</div>'
      + '<div style="font-size:12px;color:var(--muted);margin-top:2px;margin-bottom:6px">This day can carry about ' + Math.floor(tot.rev / perDay) + ' cleaners at ' + C.target_pct + '%.</div>';
    if (slot) slot.innerHTML = '<div id="cal-payroll" style="margin:12px 16px 0;padding:12px 14px;border-radius:14px;background:var(--surface);border:1px solid var(--border);font-family:\'DM Sans\',sans-serif">'
      + head + rowsHtml
      + (tot.missing ? '<div style="font-size:12px;color:#b45309;margin-top:6px">* No wage on file — used ' + money2(C.fallback_wage) + '. Set their pay rate in Staff.</div>' : '')
      + '<div style="font-size:11px;color:var(--muted);margin-top:6px">Each person\'s own wage × paid hours (clean + drive) + employer taxes. No overtime. Taxes are in Admin → Payroll target. Estimate only.</div></div>';
  }
  return { load: load, get: get, save: save, norm: norm, taxFor: taxFor, personCost: personCost, teamStat: teamStat,
    status: status, crewAverage: crewAverage, revPerDayTarget: revPerDayTarget,
    begin: begin, setTeam: setTeam, setDrive: setDrive, afterRender: afterRender, clear: clear, suggestion: suggestion };
})();
'''
c = replace_once(c, OLD_MODULE, NEW_MODULE, 'module')

# Board: pass the real people on the team that day.
c = replace_once(c,
"""        try { if (window.PentaPayTarget) window.PentaPayTarget.setTeam(_calGen, row.team, _safeTeam, row.rev, empCount, totalMins); } catch (e) {}""",
"""        try { if (window.PentaPayTarget) window.PentaPayTarget.setTeam(_calGen, row.team, _safeTeam, row.rev, (typeof getTeamEmployees === 'function' ? getTeamEmployees(row.team, calDateKey) : []), totalMins); } catch (e) {}""", 'setTeam')

# Admin section: replace the four boxes with settings + fill-in tax list.
s = c.index('    <div class="admin-sec" id="admin-payroll-target-sec">')
e = c.index('<div id="admin-payroll-target-status"', s)
e = c.index('</div>\n    </div>\n', e) + len('</div>\n    </div>\n')
OLD_HTML = c[s:e]
INP = "background:rgba(255,255,255,0.08);border:1px solid rgba(255,255,255,0.18);color:#fff;font-family:'DM Sans',sans-serif;font-size:14px;padding:8px;border-radius:8px;text-align:center"
NEW_HTML = '''    <div class="admin-sec" id="admin-payroll-target-sec">
      <div style="padding:12px 14px 4px;font-size:11px;font-weight:700;color:rgba(255,255,255,0.60);text-transform:uppercase;letter-spacing:0.08em">Payroll target</div>
      <div style="padding:0 14px 8px;font-size:12px;color:rgba(255,255,255,0.6);line-height:1.4">Crew payroll as a % of revenue, from each person's real pay rate (set in Staff) plus your employer taxes below. The schedule shows each team's % and what it would take to hit the target. Crew only — your own salary isn't in this.</div>
      <div class="admin-row"><div class="admin-row-label"><div style="font-size:14px;font-weight:600">Target payroll (%)</div></div>
        <input id="pt-target" type="number" min="0" step="1" inputmode="decimal" onchange="_savePayrollTarget()" style="flex:0 0 76px;''' + INP + '''"></div>
      <div class="admin-row"><div class="admin-row-label"><div style="font-size:14px;font-weight:600">Paid hours per day</div><div style="font-size:11px;color:rgba(255,255,255,0.55);margin-top:3px">A normal day for one cleaner.</div></div>
        <input id="pt-hours" type="number" min="0" step="0.5" inputmode="decimal" onchange="_savePayrollTarget()" style="flex:0 0 76px;''' + INP + '''"></div>
      <div class="admin-row"><div class="admin-row-label"><div style="font-size:14px;font-weight:600">Work days per year</div><div style="font-size:11px;color:rgba(255,255,255,0.55);margin-top:3px">Spreads taxes that stop at a yearly wage cap.</div></div>
        <input id="pt-days" type="number" min="0" step="1" inputmode="decimal" onchange="_savePayrollTarget()" style="flex:0 0 76px;''' + INP + '''"></div>
      <div class="admin-row"><div class="admin-row-label"><div style="font-size:14px;font-weight:600">Wage if none on file ($/hr)</div><div style="font-size:11px;color:rgba(255,255,255,0.55);margin-top:3px">Only used for someone with no pay rate in Staff.</div></div>
        <input id="pt-fallback" type="number" min="0" step="0.25" inputmode="decimal" onchange="_savePayrollTarget()" style="flex:0 0 76px;''' + INP + '''"></div>
      <div style="padding:12px 14px 4px;font-size:11px;font-weight:700;color:rgba(255,255,255,0.60);text-transform:uppercase;letter-spacing:0.08em">Employer payroll taxes</div>
      <div style="padding:0 14px 8px;font-size:12px;color:rgba(255,255,255,0.6);line-height:1.4">Fill these in from your tax notices — every state is different. Rate is what you pay as the employer. "Stops at" is the yearly wage cap per person (blank = no cap).</div>
      <div id="pt-tax-rows"></div>
      <div style="padding:4px 14px 8px"><button onclick="_payrollTaxAdd()" style="background:rgba(255,255,255,0.10);border:1px solid rgba(255,255,255,0.22);color:#fff;font-family:'DM Sans',sans-serif;font-size:13px;font-weight:600;padding:8px 12px;border-radius:8px;cursor:pointer">+ Add a tax</button></div>
      <div id="pt-summary" style="padding:4px 14px 6px;font-size:13px;color:#fff;line-height:1.5"></div>
      <div id="admin-payroll-target-status" style="padding:0 14px 12px;font-size:12px;color:rgba(255,255,255,0.6)"></div>
    </div>
'''
c = replace_once(c, OLD_HTML, NEW_HTML, 'admin-html')

s = c.index('// ─── Payroll target (business_settings->\'payroll_target\') ───')
e = c.index('window._savePayrollTarget = _savePayrollTarget;', s) + len('window._savePayrollTarget = _savePayrollTarget;')
OLD_JS = c[s:e]
NEW_JS = r'''// ─── Payroll target (business_settings->'payroll_target') ───
var _ptTaxes = [];
function _ptEsc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (ch) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]; }); }
function _payrollTaxRowsRender() {
  var box = document.getElementById('pt-tax-rows');
  if (!box) return;
  var inp = "background:rgba(255,255,255,0.08);border:1px solid rgba(255,255,255,0.18);color:#fff;font-family:'DM Sans',sans-serif;font-size:14px;padding:8px;border-radius:8px";
  box.innerHTML = _ptTaxes.map(function (t, i) {
    return '<div style="padding:6px 14px;border-top:1px solid rgba(255,255,255,0.08)">'
      + '<div style="display:flex;gap:6px;align-items:center"><input data-pt-name="' + i + '" value="' + _ptEsc(t.name) + '" placeholder="Tax name" onchange="_payrollTaxEdit()" style="flex:1;min-width:0;' + inp + '">'
      + '<button onclick="_payrollTaxRemove(' + i + ')" aria-label="Remove" style="flex:0 0 32px;height:34px;background:none;border:1px solid rgba(255,255,255,0.22);color:#fff;border-radius:8px;cursor:pointer">✕</button></div>'
      + '<div style="display:flex;gap:6px;align-items:center;margin-top:6px;font-size:12px;color:rgba(255,255,255,0.65)">'
      + '<input data-pt-rate="' + i + '" type="number" min="0" step="0.001" inputmode="decimal" value="' + (t.rate_pct == null ? '' : t.rate_pct) + '" placeholder="rate" onchange="_payrollTaxEdit()" style="width:64px;flex:none;box-sizing:border-box;text-align:center;' + inp + '"> %'
      + '<span style="margin-left:6px">stops at $</span><input data-pt-base="' + i + '" type="number" min="0" step="1" inputmode="decimal" value="' + (t.wage_base == null ? '' : t.wage_base) + '" placeholder="no cap" onchange="_payrollTaxEdit()" style="width:96px;flex:none;box-sizing:border-box;text-align:center;' + inp + '"></div>'
      + '<div data-pt-math="' + i + '" style="font-size:11px;color:rgba(255,255,255,0.55);margin-top:4px"></div></div>';
  }).join('');
}
function _payrollTaxRead() {
  _ptTaxes = _ptTaxes.map(function (t, i) {
    var q = function (a) { var el = document.querySelector('[' + a + '="' + i + '"]'); return el ? el.value : ''; };
    return { name: q('data-pt-name'), rate_pct: q('data-pt-rate'), wage_base: q('data-pt-base') };
  });
}
function _payrollTaxEdit() { _payrollTaxRead(); _savePayrollTarget(); }
function _payrollTaxAdd() { _payrollTaxRead(); _ptTaxes.push({ name: '', rate_pct: null, wage_base: null }); _payrollTaxRowsRender(); }
function _payrollTaxRemove(i) { _payrollTaxRead(); _ptTaxes.splice(i, 1); _payrollTaxRowsRender(); _savePayrollTarget(); }
function _payrollTargetSummary(cfg) {
  var P = window.PentaPayTarget;
  var roster = typeof getUnifiedRoster === 'function' ? getUnifiedRoster() : [];
  var avg = P.crewAverage(roster);
  var w = avg || cfg.fallback_wage;
  var tx = P.taxFor(w, cfg);
  var m = function (v) { return '$' + Math.round(v).toLocaleString('en-US'); };
  var m2 = function (v) { return '$' + v.toFixed(2); };
  tx.lines.forEach(function (l) {
    var idx = -1;
    _ptTaxes.forEach(function (t, i) { if (idx === -1 && String(t.name || '').trim() === l.name && parseFloat(t.rate_pct) === l.rate_pct) idx = i; });
    var el = idx >= 0 ? document.querySelector('[data-pt-math="' + idx + '"]') : null;
    if (el) el.textContent = l.wage_base && l.wage_base < tx.yearly
      ? l.rate_pct + '% on the first ' + m(l.wage_base) + ' of ' + m(tx.yearly) + '/yr = ' + l.eff_pct.toFixed(2) + '% of pay'
      : l.rate_pct + '% of all pay';
  });
  var loaded = w * (1 + tx.eff_pct / 100);
  var el = document.getElementById('pt-summary');
  if (el) el.innerHTML = 'For a cleaner at ' + m2(w) + '/hr' + (avg ? ' (your crew average)' : '') + ', ' + cfg.hours_per_day + 'h × ' + cfg.days_per_year + ' days = ' + m(tx.yearly) + '/yr:<br>'
    + 'Employer taxes <b>' + tx.eff_pct.toFixed(2) + '%</b> of pay → <b>' + m2(loaded) + '/hr</b> all in.<br>'
    + 'To stay at ' + cfg.target_pct + '%: <b>' + m(loaded / (cfg.target_pct / 100)) + '</b> revenue per paid hour, or <b>' + m(P.revPerDayTarget(w, cfg)) + '</b> per cleaner per ' + cfg.hours_per_day + 'h day.'
    + (tx.lines.length < cfg.taxes.length ? '<br><span style="color:#fde68a">Some taxes have no rate yet — fill them in so the numbers are all in.</span>' : '');
}
async function _loadPayrollTarget() {
  if (!window.PentaPayTarget) return;
  var cfg = await window.PentaPayTarget.load(true);
  var set = function (id, v) { var el = document.getElementById(id); if (el) el.value = v; };
  set('pt-target', cfg.target_pct); set('pt-hours', cfg.hours_per_day); set('pt-days', cfg.days_per_year); set('pt-fallback', cfg.fallback_wage);
  _ptTaxes = cfg.taxes.map(function (t) { return { name: t.name, rate_pct: t.rate_pct, wage_base: t.wage_base }; });
  _payrollTaxRowsRender();
  _payrollTargetSummary(cfg);
}
async function _savePayrollTarget() {
  var status = document.getElementById('admin-payroll-target-status');
  var val = function (id) { return (document.getElementById(id) || {}).value; };
  var next = { target_pct: val('pt-target'), hours_per_day: val('pt-hours'), days_per_year: val('pt-days'), fallback_wage: val('pt-fallback'), taxes: _ptTaxes };
  try {
    var cfg = await window.PentaPayTarget.save(next);
    _payrollTargetSummary(cfg);
    if (status) status.textContent = 'Saved.';
  } catch (e) {
    if (status) status.textContent = 'Save failed: ' + (e.message || e);
  }
}
window._loadPayrollTarget = _loadPayrollTarget;
window._savePayrollTarget = _savePayrollTarget;
window._payrollTaxEdit = _payrollTaxEdit;
window._payrollTaxAdd = _payrollTaxAdd;
window._payrollTaxRemove = _payrollTaxRemove;'''
c = replace_once(c, OLD_JS, NEW_JS, 'admin-js')

save(c)
print('ok')
