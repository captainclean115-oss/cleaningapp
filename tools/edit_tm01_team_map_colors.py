#!/usr/bin/env python3
"""tm01: S3 and B1 showed the same color on the map.

The maps use each team's color from the database, but until the teams
load they fall back to a built-in list where B1 (#7c3aed) and S3
(#9333ea) are nearly the same purple. Fix:
  * every built-in fallback list now matches the real team colors
    (B1 purple, B5 amber, S2 blue, S3 green), so no two teams look alike
  * when the teams finish loading, the schedule map redraws with the
    real colors

Run: python3 tools/edit_tm01_team_map_colors.py
"""
import sys, os
sys.path.insert(0, os.path.dirname(__file__))
from _apply_edits import load, save, replace_once

c = load()

OLD_A = "  'B1':'#7c3aed','B3':'#db2777','B5':'#6b7280',\n  'S1':'#ca8a04','S3':'#9333ea',\n"
NEW_A = "  'B1':'#A855F7','B3':'#db2777','B5':'#F59E0B',\n  'S1':'#ca8a04','S2':'#3b82f6','S3':'#10B981',\n"
assert c.count(OLD_A) == 1, c.count(OLD_A)
c = c.replace(OLD_A, NEW_A)
OLD_B = "    'B1':'#7c3aed','B3':'#db2777','B5':'#6b7280',\n    'S1':'#ca8a04','S3':'#9333ea',\n"
NEW_B = "    'B1':'#A855F7','B3':'#db2777','B5':'#F59E0B',\n    'S1':'#ca8a04','S2':'#3b82f6','S3':'#10B981',\n"
assert c.count(OLD_B) == 2, c.count(OLD_B)
c = c.replace(OLD_B, NEW_B)
c = replace_once(c,
  "const COLORS = { B1:'#7c3aed', B3:'#db2777', B5:'#6b7280', S1:'#ca8a04', S3:'#9333ea', M1:'#dc2626', M2:'#2563eb', M3:'#16a34a' };",
  "const COLORS = { B1:'#A855F7', B3:'#db2777', B5:'#F59E0B', S1:'#ca8a04', S2:'#3b82f6', S3:'#10B981', M1:'#dc2626', M2:'#2563eb', M3:'#16a34a' };",
  "preview badge")
OLD_C = "  B1:'#7c3aed', B3:'#db2777', B5:'#6b7280',\n  S1:'#ca8a04', S3:'#9333ea', M1:'#dc2626', M2:'#2563eb', M3:'#16a34a'\n"
NEW_C = "  B1:'#A855F7', B3:'#db2777', B5:'#F59E0B',\n  S1:'#ca8a04', S2:'#3b82f6', S3:'#10B981', M1:'#dc2626', M2:'#2563eb', M3:'#16a34a'\n"
assert c.count(OLD_C) == 1, c.count(OLD_C)
c = c.replace(OLD_C, NEW_C)

# Teams loaded -> tell the app, and redraw the schedule map with real colors.
c = replace_once(c,
  "      _cache = res.data || [];\n      _loaded = true;\n      console.log('[PentaTeams.load] OK — cached', _cache.length, 'teams');",
  "      _cache = res.data || [];\n      _loaded = true;\n      console.log('[PentaTeams.load] OK — cached', _cache.length, 'teams');\n"
  "      try { window.dispatchEvent(new Event('penta:teams-loaded')); } catch (e) {}",
  "teams event")
c = replace_once(c, "function renderInlineScheduleMap() {",
  "// tm01: the map may have been drawn before team colors loaded.\n"
  "window.addEventListener('penta:teams-loaded', function () {\n"
  "  try { if (document.getElementById('schedule-inline-map')) renderInlineScheduleMap(); } catch (e) {}\n"
  "});\n"
  "function renderInlineScheduleMap() {", "map redraw")

save(c)
print("tm01 applied")
