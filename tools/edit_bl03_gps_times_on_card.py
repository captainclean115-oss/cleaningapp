#!/usr/bin/env python3
"""Tom 2026-12-11 (IMG_1120): a finished house should show the REAL
GPS times (arrived - left) on the card instead of the scheduled times.
Replaces the separate "Left 1:42p" tag. Display only."""
import os, sys
sys.path.insert(0, os.path.dirname(__file__))
from _apply_edits import load, save, replace_once

c = load()
# 1. Mark the board card's time line so the overlay can find it.
c = replace_once(c,
    "+(timeLabel?'<div style=\"font-size:11px;color:'+(isCancelled?'var(--muted)':omsMutedColor)+';white-space:nowrap;'",
    "+(timeLabel?'<div class=\"sqjob-time\" style=\"font-size:11px;color:'+(isCancelled?'var(--muted)':omsMutedColor)+';white-space:nowrap;'",
    "class on board time line")
# 2. Swap scheduled times for GPS times on finished houses.
c = replace_once(c,
"""          el.classList.add('board-live-left');
          if (!el.querySelector('.board-live-left-tag')) {
            var tag = document.createElement('span');
            tag.className = 'board-live-left-tag';
            tag.textContent = 'Left ' + fmtTime(l.outTime);
            el.appendChild(tag);
          }
""",
"""          el.classList.add('board-live-left');
          var tl = el.querySelector('.sqjob-time');
          var gpsTxt = '✓ ' + (l.inTime ? fmtTime(l.inTime) + ' – ' : 'left ') + fmtTime(l.outTime);
          if (tl) { tl.textContent = gpsTxt; tl.classList.add('board-live-gps-time'); tl.title = 'Actual times from the van GPS (arrived – left)'; }
""",
    "GPS times replace scheduled times")
# 3. Styles: lighter fade so the GPS times stay readable; drop the tag style.
c = replace_once(c,
"""      '#cal-body .board-live-left{opacity:.38!important;filter:saturate(.35)}'
      + '#cal-body .board-live-left-tag{position:absolute;top:-8px;right:16px;background:#16a34a;color:#fff;font-size:9px;font-weight:700;padding:1px 5px;border-radius:8px;white-space:nowrap;z-index:2;pointer-events:none}'
""",
"""      '#cal-body .board-live-left{opacity:.55!important;filter:saturate(.35)}'
      + '#cal-body .board-live-left .board-live-gps-time{color:#15803d!important;font-weight:700}'
""",
    "styles")
save(c)
print("ok")
