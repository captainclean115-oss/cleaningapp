#!/usr/bin/env python3
"""Tom 2026-12-14: put every past clean into the client's profile --
completed, cancelled, and above all how long each clean took in CREW
minutes (3 cleaners x 1 hour = 180), with an average and outliers
flagged, for price increases.

Data already in jobs (all loaded in memory by PentaJobs):
  status completed / cancelled / scheduled, actual_minutes (MaidsCore
  "Actual InHome Min" = time x crew, Jan 2025 - early Aug 2026),
  duration_minutes (quoted crew minutes), price.
New: PentaCleanStats (one pass over jobs, cached) + a summary card at the
top of the client's Job History tab, long/short flags on each clean,
a line on the client card, and a "$ per cleaning hour" sort.
Outlier = more than 1.5x or under half of the client's median, once she
has 4+ timed cleans. "Typical" average leaves outliers out."""
import os, sys
sys.path.insert(0, os.path.dirname(__file__))
from _apply_edits import load, save, replace_once
c = load()

# 1. Module, next to the existing median helper.
c = replace_once(c,
"""function _svcHistoryMedianMinutes(values) {""",
"""// ═══ Client clean stats (Tom 2026-12-14) ═══════════════════════════════
// Crew minutes per clean (3 cleaners x 1 hour = 180), from jobs.actual_minutes.
var CLEAN_LONG_X = 1.5, CLEAN_SHORT_X = 0.5, CLEAN_MIN_SAMPLES = 4;
// 'long' | 'short' | 'none' (completed, no time on file) | null (normal)
function _cleanOutlierKind(j, median, n) {
  if (!j || !j.done) return null;
  if (j.actualMin == null || !(j.actualMin > 0)) return 'none';
  if (median == null || (n != null && n < CLEAN_MIN_SAMPLES)) return null;
  if (j.actualMin > median * CLEAN_LONG_X) return 'long';
  if (j.actualMin < median * CLEAN_SHORT_X) return 'short';
  return null;
}
window.PentaCleanStats = (function () {
  var cacheAll = null, cacheAt = 0, cacheLen = -1;
  function list() { return (window.PentaJobs && window.PentaJobs.listSync) ? window.PentaJobs.listSync() : (typeof jobs !== 'undefined' ? jobs : []); }
  function todayIso() { var d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
  function priceOf(j) { var p = parseFloat(String(j.price == null ? '' : j.price).replace(/[^0-9.]/g, '')); return isNaN(p) ? null : p; }
  function mean(a) { return a.length ? a.reduce(function (s, x) { return s + x; }, 0) / a.length : null; }
  function median(a) { if (!a.length) return null; var s = a.slice().sort(function (x, y) { return x - y; }); var m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; }
  // rows: one client's jobs. Pure.
  function compute(rows, today) {
    var past = rows.filter(function (j) { return j.date && j.date < today; });
    var st = { completed: 0, cancelled: 0, notClosed: 0, firstDate: null, lastDate: null, samples: 0,
      avg: null, typical: null, median: null, recent: null, quoted: null, overQuotePct: null, perHour: null,
      long: [], short: [], noTime: 0, timedFrom: null, timedTo: null };
    var timed = [];
    past.forEach(function (j) {
      if (j.cancelled) { st.cancelled++; return; }
      if (j.done) {
        st.completed++;
        if (!st.firstDate || j.date < st.firstDate) st.firstDate = j.date;
        if (!st.lastDate || j.date > st.lastDate) st.lastDate = j.date;
        if (j.actualMin != null && j.actualMin > 0) timed.push(j); else st.noTime++;
      } else st.notClosed++;
    });
    timed.sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
    st.samples = timed.length;
    if (!timed.length) return st;
    st.timedFrom = timed[0].date; st.timedTo = timed[timed.length - 1].date;
    var mins = timed.map(function (j) { return j.actualMin; });
    st.median = median(mins);
    st.avg = Math.round(mean(mins));
    var normal = [];
    timed.forEach(function (j) {
      var k = _cleanOutlierKind(j, st.median, timed.length);
      if (k === 'long') st.long.push({ id: j.id, date: j.date, min: j.actualMin });
      else if (k === 'short') st.short.push({ id: j.id, date: j.date, min: j.actualMin });
      else normal.push(j);
    });
    st.typical = Math.round(mean(normal.map(function (j) { return j.actualMin; })));
    var last = normal.slice(-6);
    st.recent = last.length ? Math.round(mean(last.map(function (j) { return j.actualMin; }))) : null;
    var q = normal.filter(function (j) { return j.quotedMin > 0; }).map(function (j) { return j.quotedMin; });
    st.quoted = q.length ? Math.round(mean(q)) : null;
    if (st.quoted && st.typical) st.overQuotePct = Math.round((st.typical / st.quoted - 1) * 100);
    var pm = 0, pp = 0;
    normal.forEach(function (j) { var p = priceOf(j); if (p != null && p > 0) { pp += p; pm += j.actualMin; } });
    if (pm > 0) st.perHour = Math.round(pp / pm * 60);
    return st;
  }
  function all() {
    var L = list();
    if (cacheAll && L.length === cacheLen && Date.now() - cacheAt < 60000) return cacheAll;
    var by = {}, out = {}, today = todayIso();
    L.forEach(function (j) { if (j.clientId) (by[j.clientId] = by[j.clientId] || []).push(j); });
    Object.keys(by).forEach(function (id) { out[id] = compute(by[id], today); });
    cacheAll = out; cacheAt = Date.now(); cacheLen = L.length;
    return out;
  }
  function forClient(id) { return compute(list().filter(function (j) { return j.clientId === id; }), todayIso()); }
  return { all: all, forClient: forClient, compute: compute };
})();

function _cleanStatsSummaryHtml(st) {
  function d(iso) { if (!iso) return ''; var p = iso.split('-'); return new Date(+p[0], +p[1] - 1, +p[2]).toLocaleDateString('en-US', { month: 'short', year: 'numeric' }); }
  var row = function (label, val, sub) { return '<div style="display:flex;justify-content:space-between;align-items:baseline;gap:8px;padding:6px 0;border-top:1px solid rgba(42,40,64,0.06)"><div style="font-size:13px;color:var(--text-on-light-soft)">' + label + '</div><div style="text-align:right"><div style="font-size:15px;font-weight:700;color:var(--text)">' + val + '</div>' + (sub ? '<div style="font-size:11px;color:var(--text-on-light-soft)">' + sub + '</div>' : '') + '</div></div>'; };
  var h = '<div style="background:#FFFFFF;border:1px solid rgba(42,40,64,0.10);border-radius:14px;padding:12px 14px;margin-bottom:12px">'
    + '<div style="font-size:16px;font-weight:800;color:var(--text);margin-bottom:2px">⏱ Cleaning minutes</div>'
    + '<div style="font-size:11px;color:var(--text-on-light-soft);margin-bottom:6px">Crew minutes: 3 cleaners × 1 hour = 180</div>';
  if (!st.samples) {
    h += '<div style="font-size:13px;color:var(--text-on-light-soft);padding:6px 0">No timed cleans on file yet.</div>';
  } else {
    h += row('Average', st.avg + ' min', st.samples + ' timed clean' + (st.samples === 1 ? '' : 's'))
      + row('Typical', st.typical + ' min', (st.long.length || st.short.length) ? 'outliers left out' : 'no outliers')
      + (st.recent != null ? row('Last 6 cleans', st.recent + ' min', st.recent > st.typical * 1.1 ? '📈 taking longer lately' : (st.recent < st.typical * 0.9 ? '📉 quicker lately' : '')) : '')
      + (st.quoted ? row('Quoted', st.quoted + ' min', st.overQuotePct > 0 ? '<span style="color:#b45309;font-weight:700">running ' + st.overQuotePct + '% over</span>' : (st.overQuotePct < 0 ? 'running ' + (-st.overQuotePct) + '% under' : 'right on')) : '')
      + (st.perHour ? row('Per cleaning hour', '$' + st.perHour, 'price ÷ crew hours') : '');
  }
  h += row('Cleans', st.completed + ' completed · ' + st.cancelled + ' cancelled', (st.firstDate ? 'since ' + d(st.firstDate) : '') + (st.notClosed ? (st.firstDate ? ' · ' : '') + st.notClosed + ' not closed out (no times yet)' : ''));
  if (st.long.length || st.short.length) {
    h += '<div style="font-size:13px;padding-top:8px;border-top:1px solid rgba(42,40,64,0.06);color:var(--text)">'
      + (st.long.length ? '🔺 <b>' + st.long.length + '</b> ran long (over ' + Math.round(st.median * CLEAN_LONG_X) + ' min) ' : '')
      + (st.short.length ? '🔻 <b>' + st.short.length + '</b> ran short (under ' + Math.round(st.median * CLEAN_SHORT_X) + ' min)' : '')
      + '<div style="font-size:11px;color:var(--text-on-light-soft)">Flagged in the list below.</div></div>';
  }
  if (st.timedTo) h += '<div style="font-size:11px;color:var(--text-on-light-soft);padding-top:6px">Times on file ' + d(st.timedFrom) + ' – ' + d(st.timedTo) + '.</div>';
  return h + '</div>';
}

function _svcHistoryMedianMinutes(values) {""", "module")

# 2. Job History tab: summary card on top.
c = replace_once(c,
"""  pane.innerHTML = sortedJobs.map(function(j) { return _svcHistoryJobCardHtml(j, clientId, clientMedianMin); }).join('');""",
"""  var _csStats = window.PentaCleanStats ? window.PentaCleanStats.forClient(clientId) : null;
  window._histCleanN = _csStats ? _csStats.samples : null;
  pane.innerHTML = (_csStats ? _cleanStatsSummaryHtml(_csStats) : '')
    + sortedJobs.map(function(j) { return _svcHistoryJobCardHtml(j, clientId, clientMedianMin); }).join('');""", "summary")

# 3. Per-clean flag: long and short (and no time recorded), same rule as the summary.
c = replace_once(c,
"""  var anomalyFlag = isAnomaly
    ? '<span title="Actual time significantly below this client\\'s average — possible incomplete clean" style="color:var(--red);flex-shrink:0;cursor:help">🚩</span>'
    : '';
  var dateStr = j.date ? new Date(j.date + 'T00:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '—';
  var rowId = clientId + '-' + j.id;""",
"""  var _ok = _cleanOutlierKind(j, clientMedianMin, window._histCleanN);
  var anomalyFlag = _ok === 'long'
    ? '<span title="Ran long: over 1.5× her usual ' + Math.round(clientMedianMin) + ' min" style="color:#b45309;flex-shrink:0;cursor:help">🔺</span>'
    : _ok === 'short'
    ? '<span title="Ran short: under half her usual ' + Math.round(clientMedianMin) + ' min — possible incomplete clean" style="color:var(--red);flex-shrink:0;cursor:help">🔻</span>'
    : isAnomaly
    ? '<span title="Completed with no time on file" style="color:var(--muted);flex-shrink:0;cursor:help">🚩</span>'
    : '';
  var dateStr = j.date ? new Date(j.date + 'T00:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '—';
  var rowId = clientId + '-' + j.id;""", "card flag")

# 4. Client card line.
c = replace_once(c,
"""          ${(()=>{ const ex=getClientExtras(c.id); return ex.payment ? `<div class="detail-item"><div class="d-label">Pays by</div>""",
"""          ${(()=>{
  // Tom 2026-12-14: crew minutes per clean, for price increases.
  var st = window.PentaCleanStats ? (window.PentaCleanStats.all()[c.id] || null) : null;
  if (!st || (!st.completed && !st.cancelled)) return '';
  var mins = st.samples ? st.typical + ' min typical' + (st.overQuotePct > 5 ? ' <span style="color:var(--amber)">(+' + st.overQuotePct + '% vs quote)</span>' : '') + (st.perHour ? ' · $' + st.perHour + '/hr' : '') : 'no times on file';
  var flags = (st.long.length ? ' · 🔺' + st.long.length : '') + (st.short.length ? ' · 🔻' + st.short.length : '');
  return '<div class="detail-item" style="grid-column:span 2"><div class="d-label">Cleaning minutes</div><div class="d-val">⏱ ' + mins + '</div>'
    + '<div style="font-size:11px;color:var(--muted);margin-top:2px">' + st.completed + ' completed · ' + st.cancelled + ' cancelled' + flags + '</div></div>';
})()}
          ${(()=>{ const ex=getClientExtras(c.id); return ex.payment ? `<div class="detail-item"><div class="d-label">Pays by</div>""", "card line")

# 5. Sort: lowest $ per cleaning hour first (price-increase candidates).
c = replace_once(c,
"""  { id: 'health_asc',        label: 'Churn risk (highest first)' },
];""",
"""  { id: 'health_asc',        label: 'Churn risk (highest first)' },
  { id: 'rate_asc',          label: '$ per cleaning hour (lowest first)' },
];""", "sort option")
c = replace_once(c,
"""    case 'ln_asc':
    default:
      return list.slice().sort(_clientSortCmp(function(c){ return _strKey(c.ln); }, false));""",
"""    case 'rate_asc':
      var _cs = window.PentaCleanStats ? window.PentaCleanStats.all() : {};
      return list.slice().sort(_clientSortCmp(function(c){
        var s = _cs[c.id];
        return s && s.perHour ? s.perHour : null;
      }, false));
    case 'ln_asc':
    default:
      return list.slice().sort(_clientSortCmp(function(c){ return _strKey(c.ln); }, false));""", "sort case")
save(c)
print("ok")
