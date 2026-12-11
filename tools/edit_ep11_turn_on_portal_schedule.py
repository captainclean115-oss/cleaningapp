#!/usr/bin/env python3
"""Employee portal: turn the Schedule tab on.

Schedule was parked behind PORTAL_TABS_COMING_SOON. Tom needs the team
to see their schedule today. Removing 'schedule' from the list is the
whole switch: showPortalTab, the Home badge and the language switch all
read this one array. Forms and Content stay "coming soon".
"""
import sys
sys.path.insert(0, "tools")
from _apply_edits import apply_edits

edits = [
    ("schedule tab on",
     "var PORTAL_TABS_COMING_SOON = ['schedule', 'forms', 'content'];",
     "var PORTAL_TABS_COMING_SOON = ['forms', 'content'];"),
]

if __name__ == "__main__":
    apply_edits(edits)
