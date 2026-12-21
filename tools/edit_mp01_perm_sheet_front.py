#!/usr/bin/env python3
"""mp01: "Manage permissions ->" did nothing on iPhone.

The Manager Permissions sheet opened at z-index 600, but the staff screen it
is opened from (#staff-modal) sits at z-index 9000, so the sheet was hidden
behind it. Open it above the staff screen.

Run: python3 tools/edit_mp01_perm_sheet_front.py
"""
import sys, os
sys.path.insert(0, os.path.dirname(__file__))
from _apply_edits import load, save, replace_once

c = load()
c = replace_once(c,
  "  modal.id = 'mgr-perms-modal';\n  modal.style.cssText = 'position:fixed;inset:0;z-index:600;",
  "  modal.id = 'mgr-perms-modal';\n  // Above #staff-modal (z-index 9000), which it is opened from.\n  modal.style.cssText = 'position:fixed;inset:0;z-index:9500;",
  "perm sheet z-index")
save(c)
print("mp01 applied")
