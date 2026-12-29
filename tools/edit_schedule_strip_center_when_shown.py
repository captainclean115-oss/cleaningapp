import os, sys
os.chdir(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
sys.path.insert(0, 'tools')
from _apply_edits import load, save, replace_once

c = load()
c = replace_once(c,
"""      var strip = _keepStripScroll === null ? document.getElementById('cal-week-strip') : null;
      if (strip) {
        var active = strip.querySelector('.week-day.active');
        if (active) {
          var offset = active.offsetLeft - (strip.clientWidth / 2) + (active.clientWidth / 2);
          strip.scrollLeft = offset;
        }
      }""",
"""      var strip = _keepStripScroll === null ? document.getElementById('cal-week-strip') : null;
      if (strip) _calCenterStripOnActive(strip);""", 'use center helper')

c = replace_once(c,
"""function openCalDatePicker() {""",
"""// ds02 (Tom 12/28: "Schedule opens on June"): the strip is often drawn
// while the Schedule tab is hidden (width 0), so centering does nothing
// and it sits on its first day (~6 months back). Center now if visible;
// otherwise wait until it is shown, then center once.
function _calCenterStripOnActive(strip) {
  if (!strip) return;
  function center() {
    var active = strip.querySelector('.week-day.active') || strip.querySelector('.week-day.today');
    if (!active || !strip.clientWidth) return false;
    strip.scrollLeft = active.offsetLeft - (strip.clientWidth / 2) + (active.clientWidth / 2);
    return true;
  }
  if (center()) return;
  if (strip._centerWait || typeof ResizeObserver !== 'function') return;
  strip._centerWait = new ResizeObserver(function () {
    if (center()) { try { strip._centerWait.disconnect(); } catch (e) {} strip._centerWait = null; }
  });
  strip._centerWait.observe(strip);
}

function openCalDatePicker() {""", 'helper')
save(c)
print('ok')
