#!/usr/bin/env python3
"""mp03: Manager Permissions -> "Apps" switches, and Exit preview goes home.

The permissions sheet only had See / Do switches (things inside screens),
so a restricted manager still saw every home-screen app. This adds an Apps
section with one switch per home-screen app (from HOME_APPS' permKey, only
apps on the business's plan; Admin and Log out always stay). Off writes
{<permKey>: false}, which applyPermissions already hides on the home grid;
the dock now honours it too.

Also: Exit preview (mp02) returns to the home screen instead of the Staff
list.

Run: python3 tools/edit_mp03_perm_app_switches.py
"""
import sys, os
sys.path.insert(0, os.path.dirname(__file__))
from _apply_edits import load, save, replace_once

c = load()

c = replace_once(c,
  """    ['do_invite_promote', 'Invite / promote people']
  ];
""",
  """    ['do_invite_promote', 'Invite / promote people']
  ];
  // mp03: one switch per home-screen app on this business's plan.
  var APP_ITEMS = [];
  try {
    var _seenKeys = {};
    (typeof HOME_APPS !== 'undefined' ? HOME_APPS : []).forEach(function (a) {
      if (!a || !a.permKey || a.soon) return;
      if (typeof _pentaPlanAllowsApp === 'function' && !_pentaPlanAllowsApp(a.id)) return;
      if (_seenKeys[a.permKey]) { _seenKeys[a.permKey][1] += ' + ' + a.label; return; }
      var item = [a.permKey, a.label];
      _seenKeys[a.permKey] = item;
      APP_ITEMS.push(item);
    });
  } catch (e) { APP_ITEMS = []; }
""",
  "APP_ITEMS")

c = replace_once(c,
  """    + DO_ITEMS.map(function (x) { return toggleRow(x[0], x[1]); }).join('')
""",
  """    + DO_ITEMS.map(function (x) { return toggleRow(x[0], x[1]); }).join('')
    + (APP_ITEMS.length ? '<div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.06em;color:var(--accent);margin:18px 0 8px">Apps on her home screen</div>'
       + '<div style="font-size:12px;color:var(--muted);margin-bottom:4px">Turn an app off and it disappears from her home screen. Admin and Log out always stay.</div>'
       + APP_ITEMS.map(function (x) { return toggleRow(x[0], x[1]); }).join('') : '')
""",
  "Apps section")

c = replace_once(c,
  """function _renderDockBtn(appId) {
  var app = HOME_APPS.find(function(a){ return a.id === appId; });
  if (!app || !(typeof _pentaPlanAllowsApp !== 'function' || _pentaPlanAllowsApp(appId))) return '';
""",
  """function _renderDockBtn(appId) {
  var app = HOME_APPS.find(function(a){ return a.id === appId; });
  if (!app || !(typeof _pentaPlanAllowsApp !== 'function' || _pentaPlanAllowsApp(appId))) return '';
  // mp03: an app the owner switched off for this manager is not in her dock either.
  if (app.permKey && typeof _pentaCan === 'function' && !_pentaCan(app.permKey)) return '';
""",
  "dock honours app switches")

c = replace_once(c,
  """  try { if (typeof _pentaSyncTeamAssignmentsButtons === 'function') _pentaSyncTeamAssignmentsButtons(); } catch (e) {}
  try { if (typeof openStaffSheet === 'function') openStaffSheet(); } catch (e) {}
}""",
  """  try { if (typeof _pentaSyncTeamAssignmentsButtons === 'function') _pentaSyncTeamAssignmentsButtons(); } catch (e) {}
  // mp03: back to the home screen (not the Staff list).
  try { if (typeof closeStaffSheet === 'function') closeStaffSheet(); } catch (e) {}
}""",
  "exit goes home")

save(c)
print("mp03 applied")
