#!/usr/bin/env python3
"""pp02: remove the old "Payments" home icon (Tom 2026-12-24: "it did
nothing"). It opened a local-only demo (openPaymentsDemo). The new
"$ Payments" scan-checks icon (pp01, id payscan) stays; Lite gets that one
in the old icon's place.
Run from anywhere: python3 tools/edit_pp02_remove_old_payments_tile.py
"""
import os
import sys

os.chdir(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
sys.path.insert(0, 'tools')
from _apply_edits import load, save, replace_once  # noqa: E402

s = load()
i = s.index("  { id: 'payments', permKey: 'payments_icon', label: 'Payments',")
j = s.index("    go: function(){ openPaymentsDemo(); } },\n", i) + len("    go: function(){ openPaymentsDemo(); } },\n")
s = s[:i] + s[j:]
s = replace_once(s, "var LITE_APPS = ['cal', 'gps', 'messages', 'clients', 'staff', 'quote', 'payments', 'admin', 'logout'];",
                 "var LITE_APPS = ['cal', 'gps', 'messages', 'clients', 'staff', 'quote', 'payscan', 'admin', 'logout'];", 'lite list')
save(s)
print('pp02 applied')
