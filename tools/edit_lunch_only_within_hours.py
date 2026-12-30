import os, sys
os.chdir(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
sys.path.insert(0, 'tools')
from _apply_edits import load, save, replace_once

c = load()
# Tom 12/30: M3 12/28 end set to 1:56 PM but lunch still counted car stops
# after 1:56 (95m). Stops outside the Start/End in the Hours box still
# show, labeled "After work hours", but never count as lunch.

# 1) Stop rows: outside the work window -> no lunch flag.
c = replace_once(c,
"""  const naturallyLunch = !s.isDepot && !_match && dur !== null && dur > 0 && dur < 60;""",
"""  const _outsideHours = !!(s.inTime && ((ctx.workEnd && s.inTime >= ctx.workEnd) || (ctx.workStart && s.inTime < ctx.workStart)));
  const naturallyLunch = !_outsideHours && !s.isDepot && !_match && dur !== null && dur > 0 && dur < 60;""", 'row window')
c = replace_once(c,
"""  const isUnknownLocation = !s.isDepot && !_match && !naturallyLunch;""",
"""  const isUnknownLocation = !_outsideHours && !s.isDepot && !_match && !naturallyLunch;""", 'unknown loc')
c = replace_once(c,
"""      ${isUnknownLocation ? `<div style="font-size:11px;font-weight:700;color:var(--muted);margin-bottom:1px">📍 Unrecognized stop — no client on file here</div>` : ''}""",
"""      ${_outsideHours ? `<div style="font-size:11px;font-weight:700;color:var(--muted);margin-bottom:1px">🌙 ${ctx.workEnd && s.inTime >= ctx.workEnd ? 'After' : 'Before'} work hours — not counted</div>` : ''}
      ${isUnknownLocation ? `<div style="font-size:11px;font-weight:700;color:var(--muted);margin-bottom:1px">📍 Unrecognized stop — no client on file here</div>` : ''}""", 'after-hours label')

# 2) Timeline passes the entered window; summary shows lunch inside it.
c = replace_once(c,
"""  var tz = _pentaBusinessTimezone();
  var gps = detail.gps;
  summaryEl.innerHTML = gps.available""",
"""  var tz = _pentaBusinessTimezone();
  var gps = detail.gps;
  var _win = _teamHoursEnteredWindow(dateStr);
  summaryEl.innerHTML = gps.available""", 'timeline win')
c = replace_once(c,
"""          isLastOverall: s === stopList[stopList.length - 1],
          afterToggleFn: '_teamHoursAfterLunchToggle'""",
"""          isLastOverall: s === stopList[stopList.length - 1],
          afterToggleFn: '_teamHoursAfterLunchToggle',
          workStart: _win ? _win.start : null, workEnd: _win ? _win.end : null""", 'ctx window')

# 3) Helpers + recompute lunch for the entered hours.
c = replace_once(c,
"""async function _teamHoursAfterLunchToggle(team, dateStr) {""",
"""// The Start/End typed in the Hours box, as real instants for dateStr.
function _teamHoursEnteredWindow(dateStr) {
  var sEl = document.getElementById('team-hours-start'), eEl = document.getElementById('team-hours-end');
  var s = sEl && sEl.value, e = eEl && eEl.value;
  if (typeof _bizWallClockToUtc !== 'function' || typeof _pentaBusinessTimezone !== 'function') return null;
  if (!dateStr || !/^\\d{1,2}:\\d{2}/.test(s || '') || !/^\\d{1,2}:\\d{2}/.test(e || '')) return null;
  var p = dateStr.split('-').map(Number), a = s.split(':').map(Number), b = e.split(':').map(Number);
  var tz = _pentaBusinessTimezone();
  var w = { start: _bizWallClockToUtc(p[0], p[1], p[2], a[0], a[1], 0, tz), end: _bizWallClockToUtc(p[0], p[1], p[2], b[0], b[1], 0, tz) };
  return w.end > w.start ? w : null;
}
// Lunch from GPS, counting only stops between the entered Start and End.
function _teamHoursLunchInWindow(detail, team, dateStr) {
  var w = _teamHoursEnteredWindow(dateStr);
  if (!w || !detail || !detail.trips || !detail.trips.length) return null;
  var tj = (typeof jobs !== 'undefined' && Array.isArray(jobs))
    ? jobs.filter(function (jj) { return jj.date === dateStr && jj.team === team && !jj.cancelled; }) : [];
  var l = _detectDayLunch(detail.trips, team, tj, dateStr, w.start, new Date(w.end.getTime() - 1));  // arriving at End = done for the day
  return (l && l.duration != null) ? l.duration : 0;
}
// Start or End changed: redo lunch for the new window and redraw the stops,
// unless Tom typed his own lunch.
function _teamHoursTimesChanged() {
  var overlay = document.getElementById('team-hours-overlay');
  if (!overlay || overlay.style.display === 'none') return;
  var team = overlay.dataset.team, dateStr = overlay.dataset.date, detail = overlay._gpsDetail;
  if (!detail || !detail.trips) return;
  try { _teamHoursRenderGpsTimeline(detail, team, dateStr); } catch (e) {}
  if (overlay.dataset.lunchEdited === 'true') return;
  var m = _teamHoursLunchInWindow(detail, team, dateStr);
  var lunchEl = document.getElementById('team-hours-lunch');
  if (m != null && lunchEl && String(m) !== lunchEl.value) {
    var was = lunchEl.value;
    lunchEl.value = String(m);
    var note = document.getElementById('team-hours-gps-summary');
    if (note) note.innerHTML += '<div style="color:var(--amber);margin-top:4px">Lunch counted only between Start and End: ' + m + 'm' + (was !== '' ? ' (was ' + _adminEsc(was) + 'm)' : '') + '. Tap Apply to save.</div>';
  }
}
async function _teamHoursAfterLunchToggle(team, dateStr) {""", 'helpers')

c = replace_once(c,
"""    if (detail.gps.available) {
      var lunchEl = document.getElementById('team-hours-lunch');
      if (lunchEl) lunchEl.value = String(detail.gps.lunchMin || 0);
    }""",
"""    if (detail.gps.available) {
      var lunchEl = document.getElementById('team-hours-lunch');
      var _wl = _teamHoursLunchInWindow(detail, team, dateStr);
      if (lunchEl) lunchEl.value = String(_wl != null ? _wl : (detail.gps.lunchMin || 0));
      overlay.dataset.lunchEdited = 'false';
    }""", 'toggle uses window')

# 4) After GPS loads on open: fields set (saved or GPS) -> lunch for that window.
c = replace_once(c,
"""      document.getElementById('team-hours-lunch').value = String(detail.gps.lunchMin || 0);
    }
  } catch (e) {
    console.warn('[TeamHours] GPS fetch failed""",
"""      document.getElementById('team-hours-lunch').value = String(detail.gps.lunchMin || 0);
    }
    if (overlay._hoursPrefillKind !== 'mixed') _teamHoursTimesChanged();
  } catch (e) {
    console.warn('[TeamHours] GPS fetch failed""", 'open recompute')
c = replace_once(c,
"""  overlay.dataset.userEdited = 'false'; // reset for this team/date -- new context, nothing typed yet""",
"""  overlay.dataset.userEdited = 'false'; // reset for this team/date -- new context, nothing typed yet
  overlay.dataset.lunchEdited = 'false';""", 'reset lunchEdited')

# 5) Inputs: Start/End changes redo lunch; typing lunch marks it hand-set.
old_s = """<input type="time" id="team-hours-start" oninput="document.getElementById('team-hours-overlay').dataset.userEdited='true'" onchange="document.getElementById('team-hours-overlay').dataset.userEdited='true'\""""
c = replace_once(c, old_s, old_s[:-1] + ";_teamHoursTimesChanged()\"", 'start onchange')
old_e = """<input type="time" id="team-hours-end" oninput="document.getElementById('team-hours-overlay').dataset.userEdited='true'" onchange="document.getElementById('team-hours-overlay').dataset.userEdited='true'\""""
c = replace_once(c, old_e, old_e[:-1] + ";_teamHoursTimesChanged()\"", 'end onchange')
c = replace_once(c,
"""<input type="number" id="team-hours-lunch" min="0" step="5" oninput="document.getElementById('team-hours-overlay').dataset.userEdited='true'\"""",
"""<input type="number" id="team-hours-lunch" min="0" step="5" oninput="document.getElementById('team-hours-overlay').dataset.userEdited='true';document.getElementById('team-hours-overlay').dataset.lunchEdited='true'\"""", 'lunch edited')
save(c)
print('ok')
