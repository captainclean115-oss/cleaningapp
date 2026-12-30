import os, sys
os.chdir(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
sys.path.insert(0, 'tools')
from _apply_edits import load, save, replace_once

c = load()
# Tom 12/30: a terminated employee couldn't be moved on a day they still
# worked (last week). These look-ups used today's roster, which leaves
# them out. Use the roster as of the day being edited.
pairs = [
 ("""function editEmployeeAssignment(employeeId, dateStr) {
  const emp = getUnifiedRoster().find(e => e.id === employeeId);""",
  """function editEmployeeAssignment(employeeId, dateStr) {
  const emp = getUnifiedRoster(dateStr).find(e => e.id === employeeId);"""),
 ("""function _showDayOffCategoryPicker(employeeId, dateStr, overlay, sheet, currentDayOff) {
  const emp = getUnifiedRoster().find(e => e.id === employeeId);""",
  """function _showDayOffCategoryPicker(employeeId, dateStr, overlay, sheet, currentDayOff) {
  const emp = getUnifiedRoster(dateStr).find(e => e.id === employeeId);"""),
 ("""function confirmTeamAssign(employeeId, dateStr, team, overlay, extra) {
  const emp = getUnifiedRoster().find(e => e.id === employeeId);""",
  """function confirmTeamAssign(employeeId, dateStr, team, overlay, extra) {
  const emp = getUnifiedRoster(dateStr).find(e => e.id === employeeId);"""),
 ("""  var _qaEmp = getUnifiedRoster().find(function(e) { return e.id === empId; });""",
  """  var _qaEmp = getUnifiedRoster(dateStr).find(function(e) { return e.id === empId; });"""),
 ("""    var _emp = getUnifiedRoster().find(function(e) { return e.id === empId; });
    if (!confirm((_emp ? _emp.name""",
  """    var _emp = getUnifiedRoster(dateStr).find(function(e) { return e.id === empId; });
    if (!confirm((_emp ? _emp.name"""),
]
for i, (a, b) in enumerate(pairs):
    c = replace_once(c, a, b, 'roster as of day %d' % i)
save(c)
print('ok')

# Termination form: Tom enters the LAST DAY WORKED (that is how they think
# about it; entering it here hid the employee on that day too).
# Store the day after as terminated_at (first day gone), which is
# what everything else already expects.
c = load()
c = replace_once(c,
"""      <div style="font-size:12px;color:var(--muted);margin-bottom:6px">Termination date *</div>""",
"""      <div style="font-size:12px;color:var(--muted);margin-bottom:6px">Last day worked *</div>""", 'label')
c = replace_once(c,
"""This is the date she stops appearing in schedules, hours, and team views -- not her last worked day. Example: pick Oct 15 and she's still shown normally through Oct 14, excluded starting Oct 15.""",
"""Her last day on the schedule. She still shows (and can be moved or marked off) through this day, and drops off starting the next day. Example: pick Oct 14 and she's gone from Oct 15.""", 'help')
c = replace_once(c,
"""  var date = document.getElementById('term-modal-date').value;
  var notes = document.getElementById('term-modal-notes').value.trim();""",
"""  var lastDay = document.getElementById('term-modal-date').value;
  // Stored terminated_at = first day she's gone = the day after her last day.
  var date = '';
  if (/^\\d{4}-\\d{2}-\\d{2}$/.test(lastDay || '')) {
    var _ld = lastDay.split('-').map(Number), _nx = new Date(Date.UTC(_ld[0], _ld[1] - 1, _ld[2] + 1));
    date = _nx.toISOString().slice(0, 10);
  }
  var notes = document.getElementById('term-modal-notes').value.trim();""", 'store day after')
c = replace_once(c,
"""    if (date && date < _todayKey) {
      var _pastMsg = 'Setting a past termination date (' + date + ').\\n\\nHours and assignments on or before ' + date + ' stay. She will no longer appear on days after ' + date + '.';""",
"""    if (lastDay && lastDay < _todayKey) {
      var _pastMsg = 'Last day worked: ' + lastDay + ' (in the past).\\n\\nHours and assignments through ' + lastDay + ' stay. She will no longer appear on days after ' + lastDay + ', and her schedule after that day is removed.';""", 'confirm msg')
save(c)
print('ok2')

c = load()
c = replace_once(c,
"""      ${row('Termination date', _pentaFormatDateOnly(emp.terminated_at))}""",
"""      ${row('Last day worked', (function (t) { if (!/^\\d{4}-\\d{2}-\\d{2}/.test(t || '')) return _pentaFormatDateOnly(t); var p = t.slice(0, 10).split('-').map(Number); return _pentaFormatDateOnly(new Date(Date.UTC(p[0], p[1] - 1, p[2] - 1)).toISOString().slice(0, 10)); })(emp.terminated_at))}""", 'profile last day')
save(c)
print('ok3')
