#!/usr/bin/env python3
"""yr03: load every job in parallel batches (was 21 one-at-a-time
requests, ~15s on iPhone, so the year revenue showed a partial total)
and show "Loading" on the year card until every job is in."""
from _apply_edits import load, save, replace_once
import os, sys
os.chdir(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
c = load()

old_loop = """      var allRows = [];
      var from = 0;
      var PAGE = 1000;
      var pages = 0;
      while (pages < 50) {
        var pageRes = await sb.from('jobs')
          .select('*')
          .eq('business_id', bid)
          .order('date', { ascending: true })
          .order('id', { ascending: true })  // yr02: stable paging -- date alone has ties
          .range(from, from + PAGE - 1);
        if (pageRes.error) {
          console.error('[PentaJobs] hydrate error', pageRes.error);
          _hydrating = null;
          return false;
        }
        var pageData = pageRes.data || [];
        allRows = allRows.concat(pageData);
        pages++;
        if (pageData.length < PAGE) break;
        from += PAGE;
      }
"""
new_loop = """      var allRows = [];
      var PAGE = 1000;
      // yr03: pages load 6 at a time (was one at a time: ~15s on iPhone
      // for 21 pages). Order date+id keeps pages stable; any page that
      // comes back full means there may be more, so keep going.
      var _fetchPage = function (from) {
        return sb.from('jobs')
          .select('*')
          .eq('business_id', bid)
          .order('date', { ascending: true })
          .order('id', { ascending: true })  // yr02: stable paging -- date alone has ties
          .range(from, from + PAGE - 1);
      };
      var _PAR = 6, _next = 0, _done = false;
      while (!_done && _next < 50) {
        var _batch = [];
        for (var _k = 0; _k < _PAR && _next < 50; _k++, _next++) _batch.push(_fetchPage(_next * PAGE));
        var _res = await Promise.all(_batch);
        for (var _r = 0; _r < _res.length; _r++) {
          var pageRes = _res[_r];
          if (pageRes.error) {
            console.error('[PentaJobs] hydrate error', pageRes.error);
            _hydrating = null;
            return false;
          }
          var pageData = pageRes.data || [];
          for (var _i = 0; _i < pageData.length; _i++) allRows.push(pageData[_i]);
          if (pageData.length < PAGE) { _done = true; break; }
        }
      }
"""
c = replace_once(c, old_loop, new_loop, 'parallel hydrate')

old_slot = """    if (_yrSlot) _yrSlot.innerHTML = ((typeof _pentaCan !== 'function') || _pentaCan('see_day_revenue')) ? _yearRevenueHtml(_revIdx, calDate.getFullYear()) : '';"""
new_slot = """    var _yrAllIn = !(window.PentaJobs && window.PentaJobs.isReady) || window.PentaJobs.isReady();  // yr03
    if (_yrSlot) _yrSlot.innerHTML = ((typeof _pentaCan !== 'function') || _pentaCan('see_day_revenue')) ? (_yrAllIn ? _yearRevenueHtml(_revIdx, calDate.getFullYear()) : _yearRevenueLoadingHtml(calDate.getFullYear())) : '';"""
c = replace_once(c, old_slot, new_slot, 'year card waits for full load')

old_fn = "function _yearRevenueHtml(idx, year) {"
new_fn = """function _yearRevenueLoadingHtml(year) {  // yr03: never show a partial year total
  return '<div id="cal-year-rev" style="margin:18px 16px 28px;padding:18px 16px;border-radius:16px;background:#FFFFFF;border:1px solid rgba(42,40,64,0.10);text-align:center;font-family:\\'DM Sans\\',sans-serif">'
    + '<div style="font-size:13px;font-weight:800;letter-spacing:0.06em;text-transform:uppercase;color:var(--muted)">' + year + ' revenue</div>'
    + '<div style="font-size:18px;font-weight:700;color:var(--muted);margin-top:8px">Loading all cleans\\u2026</div>'
    + '</div>';
}
function _yearRevenueHtml(idx, year) {"""
c = replace_once(c, old_fn, new_fn, 'loading card')
save(c)
print('yr03 applied')
