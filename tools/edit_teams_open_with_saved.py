import os, sys
os.chdir(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
sys.path.insert(0, 'tools')
from _apply_edits import load, save, replace_once

c = load()
# Tom 12/29: Teams opened showing default teams, then ~5s later jumped
# to the saved ones -- and taps during the jump hit the wrong person
# (Natalia got marked off). 1) Show "Loading" until the real teams are
# ready instead of old/default content. 2) Only the newest render may
# paint, so a slow older render can't put stale teams back. 3) The GPS
# vehicle lookup no longer holds up the staff list.
c = replace_once(c,
"""  renderTeamManager();  // optimistic first paint (may be empty)
  if (window.PentaEmployees && window.PentaEmployees.ready) {""",
"""  try {
    var _tmC = document.getElementById('team-mgr-content');
    if (_tmC) _tmC.innerHTML = '<div style="padding:40px 0;text-align:center;color:var(--muted);font-size:14px">Loading teams…</div>';
  } catch (e) {}
  renderTeamManager();  // first paint once saved teams are loaded
  if (window.PentaEmployees && window.PentaEmployees.ready) {""", 'loading placeholder')

c = replace_once(c,
"""async function renderTeamManager(opts) {
  const dateStr = document.getElementById('team-mgr-date').value;""",
"""async function renderTeamManager(opts) {
  var _tmGen = window._tmgrRenderGen = (window._tmgrRenderGen || 0) + 1;
  const dateStr = document.getElementById('team-mgr-date').value;""", 'render gen')

c = replace_once(c,
"""  document.getElementById('team-mgr-content').innerHTML = html;
}""",
"""  // Only the newest render paints (a newer one is on its way otherwise).
  if (_tmGen === window._tmgrRenderGen) document.getElementById('team-mgr-content').innerHTML = html;
}""", 'gen guard')

c = replace_once(c,
"""  } else {
    _gpsDevices = [];
    try { _gpsDevices = await _geotabCall('Get', { typeName: 'Device', resultsLimit: 50 }); }
    catch (e) { console.warn('[TeamMgr] device list fetch failed (Geotab not configured?)', e); }
    _teamDeviceMap = {};
    try { _teamDeviceMap = await _resolveTeamDeviceMap(_gpsDevices, teams, date); }
    catch (e) { console.warn('[TeamMgr] team device resolution failed', e); }
    _tmgrGpsCache = { dateStr: dateStr, devices: _gpsDevices, teamDeviceMap: _teamDeviceMap };
  }""",
"""  } else {
    // Vehicles can take seconds (Geotab). Wait at most ~1.5s, then show
    // the staff without vehicles and fill vehicles in when they arrive.
    if (!window._tmgrGpsPending || window._tmgrGpsPending.dateStr !== dateStr) {
      var _gpsP = (async function () {
        var dev = [];
        try { dev = await _geotabCall('Get', { typeName: 'Device', resultsLimit: 50 }); }
        catch (e) { console.warn('[TeamMgr] device list fetch failed (Geotab not configured?)', e); }
        var map = {};
        try { map = await _resolveTeamDeviceMap(dev, teams, date); }
        catch (e) { console.warn('[TeamMgr] team device resolution failed', e); }
        _tmgrGpsCache = { dateStr: dateStr, devices: dev, teamDeviceMap: map };
        return true;
      })();
      window._tmgrGpsPending = { dateStr: dateStr, p: _gpsP };
      _gpsP.then(function () {
        if (window._tmgrGpsPending && window._tmgrGpsPending.p === _gpsP) window._tmgrGpsPending = null;
      });
    }
    var _pend = window._tmgrGpsPending;
    var _gotGps = await Promise.race([_pend.p, new Promise(function (r) { setTimeout(function () { r(false); }, 1500); })]);
    if (_gotGps && _tmgrGpsCache.dateStr === dateStr) {
      _gpsDevices = _tmgrGpsCache.devices;
      _teamDeviceMap = _tmgrGpsCache.teamDeviceMap;
    } else {
      _gpsDevices = [];
      _teamDeviceMap = {};
      if (!_pend.repaintWired) {
        _pend.repaintWired = true;
        _pend.p.then(function () {
          var ov = document.getElementById('team-manager-overlay');
          var dp = document.getElementById('team-mgr-date');
          if (ov && ov.style.display !== 'none' && dp && dp.value === dateStr) { try { renderTeamManager(); } catch (e) {} }
        });
      }
    }
  }""", 'gps non-blocking')
save(c)
print('ok')
