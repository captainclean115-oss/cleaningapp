#!/usr/bin/env python3
"""Tom 2026-12-13: a preference break counts against the client's health
score only once the cleaning is done and still off her preferences, and
then forever. App side: log one row per cleaning (team change going
forward too); the counting moved to migration 142."""
import os, subprocess, sys
sys.path.insert(0, os.path.dirname(__file__))
from _apply_edits import load, save, replace_once

here = os.path.dirname(__file__)
NEW = open(os.path.join(here, 'move_guard.js'), encoding='utf-8').read()
OLD = subprocess.check_output(['git', 'show', 'HEAD:tools/move_guard.js'], cwd=os.path.join(here, '..')).decode('utf-8')
c = load()
c = replace_once(c, OLD, NEW, "refresh module")
c = replace_once(c, "{ source: 'team_change', perClient: true }", "{ source: 'team_change' }", "team change: per cleaning")
save(c)
print("ok")
