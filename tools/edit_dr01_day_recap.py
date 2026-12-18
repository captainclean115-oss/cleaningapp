#!/usr/bin/env python3
"""dr01: Day Recap report (morning plan vs. what GPS says got done) and a
slimmer payroll check on the schedule.

- Reports -> "Day Recap": the 6:30 AM copy of the day (migration 146)
  next to the houses a van actually stopped at, with crew cost and
  payroll % for both, plus houses not seen on GPS / added during the day.
- Schedule: the big payroll card becomes one line (day %, booked, Day
  recap + Trend buttons); the per-team breakdown folds under "Details".
"""
import sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _apply_edits import load, save, replace_once

MODULE = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'dr01_day_recap_module.js')).read()

c = load()

c = replace_once(c,
"function _cleanSuggestLine(sg) {\n",
MODULE + "function _cleanSuggestLine(sg) {\n",
"dr01 module")

c = replace_once(c,
"""  { id: 'labor',       name: 'Payroll % Trend',      icon: '🧾', desc: 'Crew payroll as a % of revenue, by week and month.', fn: 'openPayrollTrend' },
""",
"""  { id: 'labor',       name: 'Payroll % Trend',      icon: '🧾', desc: 'Crew payroll as a % of revenue, by week and month.', fn: 'openPayrollTrend' },
  { id: 'day-recap',   name: 'Day Recap',            icon: '📊', desc: 'Morning plan vs. what GPS says got done, with payroll %.', fn: 'openDayRecap' },
""", "dr01 files entry")

c = replace_once(c,
"""    if (f.id === 'labor') return canSeeTeamDayReport;
""",
"""    if (f.id === 'labor') return canSeeTeamDayReport;
    if (f.id === 'day-recap') return canSeeTeamDayReport;
""", "dr01 files gate")

old_card = c[c.index("    if (slot) slot.innerHTML = '<div id=\"cal-payroll\""):]
old_card = old_card[:old_card.index("Estimate only.</div></div>';\n") + len("Estimate only.</div></div>';\n")]
new_card = """    // dr01: one line on the schedule; the breakdown folds under Details.
    var _btn = 'flex:1;background:var(--surface2);border:1px solid var(--border);color:var(--text);font-family:inherit;font-size:13px;font-weight:700;padding:8px;border-radius:10px;cursor:pointer';
    if (slot) slot.innerHTML = '<div id="cal-payroll" style="margin:12px 16px 0;padding:10px 14px;border-radius:14px;background:var(--surface);border:1px solid var(--border);font-family:\\'DM Sans\\',sans-serif">'
      + '<div style="display:flex;justify-content:space-between;align-items:baseline;gap:8px">'
      + '<div style="font-size:13px;color:var(--text)"><b>Payroll</b> · target ' + C.target_pct + '% · ' + money(tot.rev) + ' booked · ' + tot.cleaners + ' cleaners</div>'
      + '<div style="font-size:20px;font-weight:800;color:' + COLORS[dSt] + '">' + (dayPct == null ? '…' : Math.round(dayPct) + '%') + '</div></div>'
      + '<div style="display:flex;gap:8px;margin-top:8px">'
      + '<button type="button" onclick="openDayRecap(\\'' + day.date + '\\')" style="' + _btn + '">📊 Day recap</button>'
      + '<button type="button" onclick="openPayrollTrend()" style="' + _btn + '">📈 Trend</button></div>'
      + '<details style="margin-top:6px"><summary style="font-size:12px;color:var(--muted);cursor:pointer">Details by team</summary>'
      + head + rowsHtml
      + (tot.missing ? '<div style="font-size:12px;color:#b45309;margin-top:6px">* No wage on file — used ' + money2(C.fallback_wage) + '. Set their pay rate in Staff.</div>' : '')
      + '<div style="font-size:11px;color:var(--muted);margin-top:6px">Each person\\'s own wage × paid hours (clean + drive) + employer taxes. No overtime. Taxes are in Admin → Payroll target. Estimate only.</div></details></div>';
"""
c = replace_once(c, old_card, new_card, "dr01 slim card")

save(c)
print("dr01 applied")
