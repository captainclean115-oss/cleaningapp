#!/usr/bin/env python3
"""Scheduling Intelligence Engine, Phase 1 -- fix: openScheduleAuditView
was always opened FROM inside #admin-view (its only entry point is the
Admin screen's button), but never closed #admin-view first. Both
#admin-view and #schedule-audit-view share z-index:260, and
#schedule-audit-view sits EARLIER in the DOM than #admin-view -- with
equal z-index, later-in-DOM wins the stacking fight, so #admin-view
rendered directly on top of the (fully real, correctly populated)
audit view the whole time. Confirmed via browser smoke test: element
exists, display:flex, nonzero height, function runs with no errors --
simply invisible, buried under the still-active Admin screen.

Fix: close #admin-view when opening the audit view, and reopen it when
the audit view closes, so "back" returns to where the user actually
came from -- matching normal screen-navigation expectations, not just
patching the z-index number (which would still leave the Admin screen
confusingly active-but-hidden underneath)."""
import sys
sys.path.insert(0, "tools")
from _apply_edits import apply_edits

edits = [
    (
        "openScheduleAuditView: close #admin-view first",
        "async function openScheduleAuditView() {\n"
        "  var v = document.getElementById('schedule-audit-view');\n"
        "  if (!v) return;\n"
        "  v.classList.add('active'); v.setAttribute('aria-hidden', 'false');\n"
        "  document.body.classList.add('overlay-open');\n",
        "async function openScheduleAuditView() {\n"
        "  var v = document.getElementById('schedule-audit-view');\n"
        "  if (!v) return;\n"
        "  // This view's only entry point is a button inside #admin-view, which\n"
        "  // is never closed otherwise -- both share z-index:260 and this view\n"
        "  // sits earlier in the DOM, so #admin-view would render on top of it\n"
        "  // (equal z-index, later-in-DOM wins) if left active. Close Admin so\n"
        "  // the audit view is actually visible, and reopen it on close (below)\n"
        "  // so \"back\" returns the user to where they came from.\n"
        "  try { closeAdminScreen(); } catch (e) {}\n"
        "  v.classList.add('active'); v.setAttribute('aria-hidden', 'false');\n"
        "  document.body.classList.add('overlay-open');\n",
    ),
    (
        "closeScheduleAuditView: reopen #admin-view",
        "function closeScheduleAuditView() {\n"
        "  var v = document.getElementById('schedule-audit-view');\n"
        "  if (!v) return;\n"
        "  v.classList.remove('active'); v.setAttribute('aria-hidden', 'true');\n"
        "  document.body.classList.remove('overlay-open');\n"
        "}\n",
        "function closeScheduleAuditView() {\n"
        "  var v = document.getElementById('schedule-audit-view');\n"
        "  if (!v) return;\n"
        "  v.classList.remove('active'); v.setAttribute('aria-hidden', 'true');\n"
        "  document.body.classList.remove('overlay-open');\n"
        "  try { openAdminScreen(); } catch (e) {}\n"
        "}\n",
    ),
]

apply_edits(edits)
