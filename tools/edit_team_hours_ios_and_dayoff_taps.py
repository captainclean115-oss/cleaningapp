import os, sys
os.chdir(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
sys.path.insert(0, 'tools')
from _apply_edits import load, save, replace_once

c = load()

# 1. iOS Safari's time wheel fires 'change', not 'input' -- the userEdited
# flag never got set, so the GPS fill (which lands seconds later) wrote
# GPS times back over Tom's edit before Apply. Mark edited on touch too.
for fid in ('team-hours-start', 'team-hours-end', 'team-hours-lunch'):
    old = 'id="%s" ' % fid
    i = c.index(old)
    j = c.index('oninput="document.getElementById(\'team-hours-overlay\').dataset.userEdited=\'true\'"', i)
    seg_old = c[i:j] + 'oninput="document.getElementById(\'team-hours-overlay\').dataset.userEdited=\'true\'"'
    seg_new = c[i:j] + 'oninput="document.getElementById(\'team-hours-overlay\').dataset.userEdited=\'true\'" onchange="document.getElementById(\'team-hours-overlay\').dataset.userEdited=\'true\'" onfocus="document.getElementById(\'team-hours-overlay\').dataset.userEdited=\'true\'"'
    c = replace_once(c, seg_old, seg_new, 'userEdited on change/focus ' + fid)

# 2. Day Off reasons: the 700ms guard swallowed real taps ("hit it 3x").
# Only ignore the ghost click from the tap that opened the sheet: a click
# with no touch/press of its own on this button inside 400ms.
c = replace_once(c,
"""    btn.addEventListener('click', function() {
      if (Date.now() - _openedAt < DAY_OFF_TAP_GUARD_MS) return;""",
"""    btn.addEventListener('pointerdown', function() { btn._pressed = true; });
    btn.addEventListener('touchstart', function() { btn._pressed = true; }, { passive: true });
    btn.addEventListener('click', function() {
      if (!btn._pressed && Date.now() - _openedAt < DAY_OFF_TAP_GUARD_MS) return;""", 'tap guard')
c = replace_once(c, 'var DAY_OFF_TAP_GUARD_MS = 700;', 'var DAY_OFF_TAP_GUARD_MS = 400;', 'guard ms')

# 3. Remove the Undo popup after marking someone off (Tom 12/28).
c = replace_once(c,
"""  var _undoKey = dateStr + '_' + employeeId;
  var _undoPrevTeam = typeof dailyAssignments !== 'undefined' ? dailyAssignments[_undoKey] : undefined;
  var _undoPrevDetail = typeof dailyAssignmentDetails !== 'undefined' ? dailyAssignmentDetails[_undoKey] : undefined;
  var writePromise = assignEmployee(employeeId, team, dateStr, extra);
  if (team === 'OFF') {
    try {
      _showUndoToast(emp.name + ' marked off ' + dateLabel.replace(/,.*$/, '') + (extra && extra.status_type ? ' (' + DAY_OFF_CATEGORY_LABELS[extra.status_type] + ')' : ''), function () {
        _undoDayOff(employeeId, dateStr, _undoPrevTeam, _undoPrevDetail, writePromise);
      });
    } catch (e) { console.warn('[confirmTeamAssign] undo toast failed (non-fatal)', e); }
  }
""",
"""  var writePromise = assignEmployee(employeeId, team, dateStr, extra);
""", 'drop undo toast call')

s = c.index('function _showUndoToast(msg, onUndo) {')
e = c.index('function openDayOffPicker(employeeId, dateStr) {')
c = c[:s] + c[e:]
c = replace_once(c, '// do01: Day Off tap guard + Undo.', '// do01: Day Off tap guard (Undo popup removed 12/28 at Tom\'s request).', 'comment')
save(c)
print('ok')
