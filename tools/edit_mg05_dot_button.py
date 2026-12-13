#!/usr/bin/env python3
"""Tom 2026-12-13: make the preference dot a button -- tap it to see the
client's preferences (team / day / time, strict or soft) and how this
cleaning compares, with a shortcut to edit them."""
import os, subprocess, sys
sys.path.insert(0, os.path.dirname(__file__))
from _apply_edits import load, save, replace_once

here = os.path.dirname(__file__)
NEW = open(os.path.join(here, 'move_guard.js'), encoding='utf-8').read()
OLD = subprocess.check_output(['git', 'show', 'HEAD:tools/move_guard.js'], cwd=os.path.join(here, '..')).decode('utf-8')
c = load()
c = replace_once(c, OLD, NEW, "refresh module")
save(c)
print("ok")
