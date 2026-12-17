#!/usr/bin/env python3
"""Live tab: match GPS stops against the schedule of the day being viewed,
not always today's. A past date in the picker used to compare its stops
with TODAY's jobs, so real client stops read as unscheduled / unnamed."""
import sys
sys.path.insert(0, 'tools')
from _apply_edits import load, save, replace_once

c = load()

# 1. Helper: the date keys the Live tab is currently showing.
c = replace_once(c,
"""// Get selected date for GPS queries
function getGPSDate() {""",
"""// Date keys (YYYY-MM-DD) whose scheduled jobs the Live tab should match
// GPS stops against: the picked day in "Last 24 hours" mode, every day in
// the window for the multi-day modes. Was always today's key, so a past
// day's stops were compared with today's schedule.
function _gpsViewJobDateKeys() {
  var keys = {};
  var mode = window._gpsActivityWindowMode || '24h';
  var r = window._gpsViewRange;
  if (mode !== '24h' && r && r.from && r.to) {
    var tz = (typeof _pentaBusinessTimezone === 'function') ? _pentaBusinessTimezone() : undefined;
    var fmt = function (d) { return d.toLocaleDateString('en-CA', tz ? { timeZone: tz } : {}); };
    var endKey = fmt(r.to);
    for (var t = r.from.getTime(), n = 0; n < 400; t += 86400000, n++) {
      var k = fmt(new Date(t));
      keys[k] = true;
      if (k >= endKey) break;
    }
    keys[endKey] = true;
    return keys;
  }
  keys[dateKey(getGPSDate())] = true;
  return keys;
}

// Get selected date for GPS queries
function getGPSDate() {""", 'helper')

# 2. Remember the window the trips were loaded for.
c = replace_once(c,
"""    window._gpsActivityWindowMode = actWindow;
    window._gpsTripsMaybeTruncated = trips.length >= tripLimit;""",
"""    window._gpsActivityWindowMode = actWindow;
    window._gpsViewRange = { from: fromDate, to: toDate };
    window._gpsTripsMaybeTruncated = trips.length >= tripLimit;""", 'range')

# 3. Vehicle cards.
c = replace_once(c,
"""    const todayKey = dateKey(new Date());
    // Cancelled jobs aren't "on the schedule" -- excluding them here
    // keeps a GPS stop near that address from silently reading as
    // "scheduled" (matchStopToClientGeo's scheduled/UNSCHEDULED check
    // reads straight off this list) and keeps the completed-count sane.
    const teamJobs = jobs.filter(j => j.date === todayKey && j.team === v.team && !j.cancelled);""",
"""    const _viewKeys = _gpsViewJobDateKeys();
    // Cancelled jobs aren't "on the schedule" -- excluding them here
    // keeps a GPS stop near that address from silently reading as
    // "scheduled" (matchStopToClientGeo's scheduled/UNSCHEDULED check
    // reads straight off this list) and keeps the completed-count sane.
    const teamJobs = jobs.filter(j => _viewKeys[j.date] && j.team === v.team && !j.cancelled);""", 'cards')

# Job count badge only makes sense for a single day.
c = replace_once(c,
"""          ${teamJobs.length > 0 ? `<span style="font-size:11px;color:var(--muted)">${completedJobs}/${teamJobs.length} jobs</span>` : ''}""",
"""          ${teamJobs.length > 0 && !_isRollingView ? `<span style="font-size:11px;color:var(--muted)">${completedJobs}/${teamJobs.length} jobs</span>` : ''}""", 'badge')

# 4. Map stop markers.
c = replace_once(c,
"""  var todayKey = dateKey(new Date());
  gpsVehicles.forEach(function(v) {
    if (!v.trips || !v.trips.length) return;
    var color = v.color || '#6b7280';
    var teamJobs = jobs.filter(function(j){ return j.date === todayKey && j.team === v.team; });""",
"""  var _mapViewKeys = _gpsViewJobDateKeys();
  gpsVehicles.forEach(function(v) {
    if (!v.trips || !v.trips.length) return;
    var color = v.color || '#6b7280';
    var teamJobs = jobs.filter(function(j){ return _mapViewKeys[j.date] && j.team === v.team && !j.cancelled; });""", 'map')


# 5. "Trips Today" label names the picked day when it isn't today.
c = replace_once(c,
"""      <div class="gps-stat-label">Trips ${_isRollingView ? _actLabel : 'Today'}</div>""",
"""      <div class="gps-stat-label">Trips ${_isRollingView ? _actLabel : (dateKey(getGPSDate()) === dateKey(new Date()) ? 'Today' : getGPSDate().toLocaleDateString('en-US', { month: 'short', day: 'numeric' }))}</div>""", 'label')

save(c)
print('ok')
