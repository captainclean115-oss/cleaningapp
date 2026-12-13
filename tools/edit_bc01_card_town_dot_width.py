#!/usr/bin/env python3
"""Tom 2026-12-13, schedule-board client cards:
- Town shows on every card (was hidden on cards narrower than 80px, i.e.
  cleanings of 53 min or less -- 121 in December).
- Green/yellow/red preference dot sits in the bottom-left corner, so it
  no longer jumps up when the town line is missing.
- Card width = real length on the time scale (1.5px/min, same as the hour
  marks). Was floored at 56px (37 min), so 49 short December cleanings
  looked longer than they are. Floor is now 24px, just enough to tap.
- End label uses the same duration as the width. 8 December jobs have an
  end time before their start (e.g. 3:15p - 11:46a); the label showed that
  bad end while the width used the fallback length. Display only -- the
  saved times are not changed.
"""
import os, sys
sys.path.insert(0, os.path.dirname(__file__))
from _apply_edits import load, save, replace_once

c = load()
c = replace_once(c,
"""            blockL = (startM - TL_START) * PX_PER_MIN;
            blockW = Math.max(durM * PX_PER_MIN, 56);
            if (blockL + blockW > TL_WIDTH) blockW = TL_WIDTH - blockL;
          } else {
            blockL = 2;
            blockW = Math.max(durM * PX_PER_MIN, 56);
          }""",
"""            blockL = (startM - TL_START) * PX_PER_MIN;
            // Width = real length on the same scale as the hour marks
            // (1.5px/min). 24px floor only so a tiny clean stays tappable.
            blockW = Math.max(durM * PX_PER_MIN, 24);
            if (blockL + blockW > TL_WIDTH) blockW = TL_WIDTH - blockL;
          } else {
            blockL = 2;
            blockW = Math.max(durM * PX_PER_MIN, 56);
          }""", "width")

c = replace_once(c,
"""          var maxChars = Math.floor(blockW / 7);
          if (shortName.length > maxChars) shortName = shortName.substring(0, Math.max(maxChars-1,4))+'…';""",
"""          var maxChars = Math.floor(blockW / 7);
          if (shortName.length > maxChars) shortName = shortName.substring(0, Math.max(maxChars-1,2))+'…';""", "name trunc")

c = replace_once(c,
"""          var endM = j.endTime ? (function(t){ var p=t.split(':'); return parseInt(p[0])*60+parseInt(p[1]); })(j.endTime) : (startM !== null ? startM + durM : null);""",
"""          // Same length the width uses (getJobDurationMins already reads a
          // valid endTime), so the label and the card always agree -- a
          // saved end before the start no longer shows as e.g. 3:15p – 11:46a.
          var endM = startM !== null ? startM + durM : null;""", "end label")

c = replace_once(c,
"""            +(city&&blockW>80?'<div style="font-size:11px;color:'+(isCancelled?'var(--muted)':omsMutedColor)+';white-space:nowrap;overflow:hidden;text-overflow:ellipsis">'+city+'</div>':'')
            +(prefLabel?'<div class="card-pref-sched" style="font-size:11px;color:rgba(255,255,255,0.65);margin-top:2px;line-height:1.2;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">'+(window.PentaMoveGuard ? window.PentaMoveGuard.dotHtml(j, cl2) : '🕐 ')+prefLabel+'</div>':'')""",
"""            +(city?'<div class="sqjob-city" style="font-size:11px;color:'+(isCancelled?'var(--muted)':omsMutedColor)+';white-space:nowrap;overflow:hidden;text-overflow:ellipsis">'+city+'</div>':'')
            // Pinned to the bottom-left corner so the dot never moves.
            +(prefLabel?'<div class="card-pref-sched" style="position:absolute;left:6px;right:'+(isCancelled?'66':(isDone||hasBal?'18':'6'))+'px;bottom:3px;font-size:11px;color:rgba(255,255,255,0.65);line-height:1.2;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">'+(window.PentaMoveGuard ? window.PentaMoveGuard.dotHtml(j, cl2) : '🕐 ')+prefLabel+'</div>':'')""", "town + dot")

save(c)
print("ok")

# Time line clips inside narrow cards instead of spilling onto the next one.
c = load()
c = replace_once(c,
"""<div class="sqjob-time" style="font-size:11px;color:'+(isCancelled?'var(--muted)':omsMutedColor)+';white-space:nowrap;'""",
"""<div class="sqjob-time" style="font-size:11px;color:'+(isCancelled?'var(--muted)':omsMutedColor)+';white-space:nowrap;overflow:hidden;'""", "time clip")
save(c)
