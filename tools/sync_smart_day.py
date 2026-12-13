#!/usr/bin/env python3
"""Copy tools/smart_day.js (source of truth) over the PentaSmartDay module
already in index.html."""
import os, sys
here = os.path.dirname(__file__)
sys.path.insert(0, here)
from _apply_edits import load, save
NEW = open(os.path.join(here, 'smart_day.js'), encoding='utf-8').read()
c = load()
start = c.index('// ═══ Smart Day (Tom 2026-12-13)')
end = c.index('\n// Calculate drive times for a team\'s jobs on a given day', start)
assert c.count('window.PentaSmartDay = (function () {') == 1
c = c[:start] + NEW.rstrip('\n') + '\n' + c[end:]
save(c)
print('synced')
