#!/usr/bin/env python3
"""mp04: the year revenue total at the bottom of the schedule follows the
"revenue total" switch.

It was gated by see_day_revenue, so a manager with "See revenue total" off
(but per-day revenue on) still saw the big total under the Schedule Map.
It now needs see_revenue_total (and still see_day_revenue). The switch is
relabelled "top and bottom of schedule".

Run: python3 tools/edit_mp04_bottom_revenue_total.py
"""
import sys, os
sys.path.insert(0, os.path.dirname(__file__))
from _apply_edits import load, save, replace_once

c = load()
c = replace_once(c,
  "    if (_yrSlot) _yrSlot.innerHTML = ((typeof _pentaCan !== 'function') || _pentaCan('see_day_revenue')) ?",
  "    if (_yrSlot) _yrSlot.innerHTML = ((typeof _pentaCan !== 'function') || (_pentaCan('see_revenue_total') && _pentaCan('see_day_revenue'))) ?",
  "year total gate")
c = replace_once(c,
  "    ['see_revenue_total', 'See revenue total (top of schedule)'],",
  "    ['see_revenue_total', 'See revenue totals (top and bottom of schedule)'],",
  "switch label")
c = replace_once(c,
  "    // yr02: big year revenue lives under the Schedule Map, bottom of the page.\n",
  "    // yr02: big year revenue lives under the Schedule Map, bottom of the page. mp04: needs the revenue-total switch too.\n",
  "year total comment")
save(c)
print("mp04 applied")
