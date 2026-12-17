#!/usr/bin/env python3
"""Board drag (Tom 2026-12-17): a dropped clean snapped back to its old
spot for ~10s. The board only redrew after the move safeguard (which
waits up to 5s on the phone-system inbox to see if the office already
texted the client the old time) AND the save finished. Now:
  * the board redraws right away with the clean where it was dropped
    (put back if the safeguard says cancel);
  * the office-texts inbox is fetched when the drag starts, so the
    safeguard usually has it by drop time."""
import sys
sys.path.insert(0, 'tools')
from _apply_edits import load, save, replace_once

c = load()

c = replace_once(c,
"""  return { review: review, reviewBatch: reviewBatch, afterShift: afterShift, status: status, dotHtml: dotHtml, showPrefs: showPrefs, nextJobFor: nextJobFor, evaluate: evaluate, timeWindow: timeWindow, _findOfficeNotice: findOfficeNotice, _askText: askText };""",
"""  // dg01: warm the office-texts cache when a drag starts (fire and forget).
  function prefetch() { try { officeTexts().catch(function () {}); } catch (e) {} }
  return { review: review, reviewBatch: reviewBatch, afterShift: afterShift, status: status, dotHtml: dotHtml, showPrefs: showPrefs, nextJobFor: nextJobFor, evaluate: evaluate, timeWindow: timeWindow, prefetch: prefetch, _findOfficeNotice: findOfficeNotice, _askText: askText };""", 'prefetch')

c = replace_once(c,
"""  _dragTimer = setTimeout(function() {
    _dragActive = true;
    _dragMoved = true;""",
"""  _dragTimer = setTimeout(function() {
    _dragActive = true;
    _dragMoved = true;
    try { if (window.PentaMoveGuard && window.PentaMoveGuard.prefetch) window.PentaMoveGuard.prefetch(); } catch (e) {}""", 'drag-start')

c = replace_once(c,
"""  if (newTeam) _dragJob.team = newTeam;

  // Move safeguard: check the client's preferences / notices before saving.""",
"""  if (newTeam) _dragJob.team = newTeam;

  // dg01: show the clean where it was dropped right away. The checks and
  // the save below can take seconds; the board used to keep the old spot
  // until they finished. A cancel below puts it back.
  if (_dragJob.team !== _dragOrigTeam || _dragJob.time !== _dragOrigTime) {
    if (_dragClone) { _dragClone.remove(); _dragClone = null; }
    if (_dragEl) _dragEl.style.opacity = '';
    document.querySelectorAll('[data-drag-team]').forEach(function(r){ r.style.background = 'var(--surface2)'; });
    try { renderCal(); } catch (e) { console.warn('[drag] optimistic render failed', e); }
  }

  // Move safeguard: check the client's preferences / notices before saving.""", 'optimistic')

save(c)
print('ok')

# Each drop works on its own copy of the job from here on, and the global
# drag state is released at once, so a second drag started while this one
# is still checking/saving can't be mixed into it.
c = load()
s = c.index('  // dg01: show the clean where it was dropped right away.')
e = c.index('  recalcTeamTimes(_movedTeam, _movedDate, _movedId);', s)
region = c[s:e]
region = replace_once(region,
"""    try { renderCal(); } catch (e) { console.warn('[drag] optimistic render failed', e); }
  }
""",
"""    try { renderCal(); } catch (e) { console.warn('[drag] optimistic render failed', e); }
  }
  var _thisJob = _dragJob;
  if (_dragClone) { _dragClone.remove(); _dragClone = null; }
  if (_dragEl) _dragEl.style.opacity = '';
  _dragActive = false; _dragJob = null; _dragEl = null; _dragSnappedMins = null;
""", 'release')
head, tail = region.split("  _dragActive = false; _dragJob = null; _dragEl = null; _dragSnappedMins = null;\n", 1)
head += "  _dragActive = false; _dragJob = null; _dragEl = null; _dragSnappedMins = null;\n"
tail = replace_once(tail, "    var _gJob = _dragJob;\n    if (_dragClone) { _dragClone.remove(); _dragClone = null; }\n    if (_dragEl) _dragEl.style.opacity = '';\n", "    var _gJob = _thisJob;\n", 'g1')
tail = replace_once(tail, "    _dragJob = _gJob;\n", "", 'g2')
tail = replace_once(tail, "      _dragActive = false; _dragJob = null; _dragEl = null; _dragSnappedMins = null;\n", "", 'g3')
tail = replace_once(tail, """  // Cleanup
  if (_dragClone) { _dragClone.remove(); _dragClone = null; }
  if (_dragEl) _dragEl.style.opacity = '';
  document.querySelectorAll('[data-drag-team]').forEach(function(r){ r.style.background = 'var(--surface2)'; });
  _dragActive = false;
  _dragJob = null;
  _dragEl = null;
  _dragSnappedMins = null;
""", "  // Cleanup: drag state was already released right after the drop (dg01).\n", 'cleanup')
tail = tail.replace('_dragJob.', '_thisJob.')
assert '_dragJob' not in tail, tail
c = c[:s] + head + tail + c[e:]
save(c)
print('ok2')
