#!/usr/bin/env python3
"""Tom 2026-12-13: past cleans show no revenue on the schedule board.
Past days only counted jobs marked done (status='completed'), but the
app never marks jobs done (Dec 1-14: 1 of ~270 is). A cleaning on a past
day happened unless it was cancelled -- cancellations ARE recorded -- so
past days now count every non-cancelled job, same as today/future.
Fixed in all four places with the old rule: day/week/month totals,
team-day stats, Claire's revenue summary, team performance."""
import os, sys
sys.path.insert(0, os.path.dirname(__file__))
from _apply_edits import load, save, replace_once

c = load()
c = replace_once(c,
"    if (_isPastDay && !j.done) return false;\n",
"    // Past days: every non-cancelled job counts. Jobs are never marked\n"
"    // done in Penta, so a done-only rule showed $0 for every past day.\n",
"day revenue")
c = replace_once(c,
"      if (j.date < rsTodayK && !j.done) return false;\n",
"      // Past days count every non-cancelled job (jobs are never marked done).\n",
"claire revenue summary")
c = replace_once(c,
"      if (j.date < tpTodayK && !j.done) return;\n",
"      // Past days count every non-cancelled job (jobs are never marked done).\n",
"team performance")
c = replace_once(c,
"    if (_tdsIsPastDay && !j.done) return false;\n",
"    // Past days count every non-cancelled job (jobs are never marked done).\n",
"team day stats")
save(c)
print("ok")
