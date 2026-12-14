#!/usr/bin/env python3
"""ds01 -- Tom 2026-12-14: "the schedule board is still jumping when I scroll
at the top to scroll days ... when I lift my thumb it jumps back to today".

Cause: the board's swipe-to-change-day handler skips touches that start in
a horizontal scroller, but only checked INLINE style overflowX. The date
strip (.week-strip) gets overflow-x from CSS, so a >60px drag on it counted
as a day swipe on touchend -> calMove(+-1) -> renderCal -> strip re-centred
on the selected day.

- Swipe handler: skip anything inside .week-strip / #tl-main-scroll, or any
  element whose computed overflow-x scrolls with real overflow.
- Same-day redraws (realtime, live GPS) keep the strip where Tom left it
  even when the timeline isn't on screen, instead of re-centring it.
"""
import sys
sys.path.insert(0, 'tools')
from _apply_edits import load, save, replace_once
c = load()

c = replace_once(c,
"""      // Don't capture if touch starts inside a horizontally scrollable row
      var t = e.target;
      while (t && t !== document.body) {
        if (t.style && t.style.overflowX === 'auto') return;
        t = t.parentNode;
      }
      startX = e.touches[0].clientX;""",
"""      // Don't capture if touch starts inside a horizontally scrollable row.
      // ds01: the date strip's overflow-x comes from CSS, not an inline
      // style, so check the class and the computed style too.
      if (e.target.closest && e.target.closest('.week-strip, #tl-main-scroll')) { startX = 0; return; }
      var t = e.target;
      while (t && t !== document.body) {
        if (t.style && t.style.overflowX === 'auto') { startX = 0; return; }
        if (t.nodeType === 1 && t.scrollWidth > t.clientWidth + 2) {
          var _ox = window.getComputedStyle(t).overflowX;
          if (_ox === 'auto' || _ox === 'scroll') { startX = 0; return; }
        }
        t = t.parentNode;
      }
      startX = e.touches[0].clientX;""", "swipe guard")

c = replace_once(c,
"""    var _keepStripScroll = (_sameDayRedraw && _prevStripEl) ? _prevStripEl.scrollLeft : null;""",
"""    // ds01: keep the date strip's scroll on any same-day redraw, even when
    // the timeline isn't on screen (list view / filtered team).
    var _keepStripScroll = (window._calLastRenderedDay === dateKey(calDate) && _prevStripEl && _prevStripEl.offsetParent !== null) ? _prevStripEl.scrollLeft : null;""", "keep strip")

c = replace_once(c,
"""    function scrollTimeline() {
      if (_keepTlScroll !== null) {
        // Same-day redraw: stay put (re-apply in case layout shifted).
        var _tlK = document.getElementById('tl-main-scroll');
        if (_tlK) _tlK.scrollLeft = _keepTlScroll;
        var _stK = document.getElementById('cal-week-strip');
        if (_stK && _keepStripScroll !== null) _stK.scrollLeft = _keepStripScroll;
        return;
      }
      var strip = document.getElementById('cal-week-strip');
      if (strip) {""",
"""    function scrollTimeline() {
      var _stK = document.getElementById('cal-week-strip');
      if (_stK && _keepStripScroll !== null) _stK.scrollLeft = _keepStripScroll;
      if (_keepTlScroll !== null) {
        // Same-day redraw: stay put (re-apply in case layout shifted).
        var _tlK = document.getElementById('tl-main-scroll');
        if (_tlK) _tlK.scrollLeft = _keepTlScroll;
        return;
      }
      var strip = _keepStripScroll === null ? document.getElementById('cal-week-strip') : null;
      if (strip) {""", "scrollTimeline")

save(c)
print('ds01 applied')
