#!/usr/bin/env python3
"""Employee portal: On My Way button stays, but sends nothing.

Tom (2026-12-11): the team can see their schedule and start/end jobs, but
"On my way" must NOT text the customer. The button stays on the card; a
tap shows a short note and returns before any SMS code runs. Flip
ON_MY_WAY_TEXTS_ENABLED to true to turn texting back on.
"""
import sys
sys.path.insert(0, "tools")
from _apply_edits import apply_edits

edits = [
    ("on my way kill switch",
     """async function sendOnMyWay(jobId, phone, firstName) {
  if (!phone) { _toastSimple('No phone on file for this client', 'error'); return; }""",
     """// Tom 2026-12-11: On My Way texts are OFF. The button stays; nothing is sent.
var ON_MY_WAY_TEXTS_ENABLED = false;
async function sendOnMyWay(jobId, phone, firstName) {
  if (!ON_MY_WAY_TEXTS_ENABLED) {
    _toastSimple('On My Way texts are turned off for now. Nothing was sent.', 'info');
    return;
  }
  if (!phone) { _toastSimple('No phone on file for this client', 'error'); return; }"""),
]

if __name__ == "__main__":
    apply_edits(edits)
