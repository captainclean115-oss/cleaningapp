#!/usr/bin/env python3
"""as02: team assignments load in a stable order.

PentaAssignments._hydrate pages 1,000 rows at a time ordered by date
only. Manna crossed 1,000 active rows (1,408 on 2026-12-18), so it now
takes two pages, and rows sharing a date can come back in any order --
some rows land on both pages, others on neither. A missed row means that
person's move/day off is gone on this device (the mirror then prunes the
local copy too), so they show back on their regular team. Ordering by
date then id makes the pages stable (same fix as jobs, yr02).
"""
import sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _apply_edits import load, save, replace_once

c = load()
c = replace_once(c,
"""          .is('deleted_at', null)
          .order('date', { ascending: true })
          .range(from, from + PAGE - 1);""",
"""          .is('deleted_at', null)
          .order('date', { ascending: true })
          .order('id', { ascending: true })  // as02: stable paging -- date alone has ties
          .range(from, from + PAGE - 1);""",
"as02 order")
save(c)
print("as02 applied")
