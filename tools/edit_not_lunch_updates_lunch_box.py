import os, sys
os.chdir(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
sys.path.insert(0, 'tools')
from _apply_edits import load, save, replace_once

c = load()

# Tom 12/28: "Not lunch" on a stop in an employee's day sheet (Hours) left
# the Lunch (min) box alone, so Save wrote the old lunch back. Move the
# box by the stop's minutes whenever that sheet is open.
c = replace_once(c,
"""    if (typeof renderGPS === 'function') renderGPS();
    if (afterRefreshFn && typeof window[afterRefreshFn] === 'function') {""",
"""    try {
      var _empLunchEl = document.getElementById('emp-hr-lunch');
      if (_empLunchEl && durationMin) {
        var _curLunch = parseInt(_empLunchEl.value) || 0;
        var _newLunch = action === 'exclude' ? Math.max(0, _curLunch - Math.round(durationMin)) : _curLunch + Math.round(durationMin);
        _empLunchEl.value = String(_newLunch);
        _empLunchEl.dispatchEvent(new Event('input'));
      }
    } catch (e) { console.warn('[_toggleLunchOverride] lunch box update failed (non-fatal)', e); }
    if (typeof renderGPS === 'function') renderGPS();
    if (afterRefreshFn && typeof window[afterRefreshFn] === 'function') {""", 'emp sheet lunch box')

# Team Hours modal: a Not lunch tap always refreshes the Lunch field (it is
# an explicit lunch action); Start/End still respect a manual edit.
c = replace_once(c,
"""    if (overlay.dataset.userEdited !== 'true' && detail.gps.available) {
      var tz = _pentaBusinessTimezone();
      var startEl = document.getElementById('team-hours-start');
      var endEl = document.getElementById('team-hours-end');
      var lunchEl = document.getElementById('team-hours-lunch');
      if (startEl) startEl.value = _bizHM(detail.gps.start, tz);
      if (endEl) endEl.value = _bizHM(detail.gps.end, tz);
      if (lunchEl) lunchEl.value = String(detail.gps.lunchMin || 0);
    }""",
"""    if (detail.gps.available) {
      var lunchEl = document.getElementById('team-hours-lunch');
      if (lunchEl) lunchEl.value = String(detail.gps.lunchMin || 0);
    }
    if (overlay.dataset.userEdited !== 'true' && detail.gps.available) {
      var tz = _pentaBusinessTimezone();
      var startEl = document.getElementById('team-hours-start');
      var endEl = document.getElementById('team-hours-end');
      if (startEl) startEl.value = _bizHM(detail.gps.start, tz);
      if (endEl) endEl.value = _bizHM(detail.gps.end, tz);
    }""", 'team modal lunch always')
save(c)
print('ok')
