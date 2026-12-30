// Tom 2026-12-30: a terminated employee couldn't be moved on days she still
// worked. The move/day-off sheets now look her up as of that day, and the
// termination form asks for the last day worked.
const fs = require('fs'); const path = require('path'); const assert = require('assert');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
let n = 0; const ok = (name, cond) => { assert(cond, name); n++; console.log('  ok  ' + name); };
const after = (sig) => html.slice(html.indexOf(sig), html.indexOf(sig) + 400);
ok('tapping her opens the move sheet for that day', after('function editEmployeeAssignment(employeeId, dateStr) {').includes('getUnifiedRoster(dateStr).find'));
ok('picking a team saves for that day', after('function confirmTeamAssign(employeeId, dateStr, team, overlay, extra) {').includes('getUnifiedRoster(dateStr).find'));
ok('Day Off picker finds her for that day', after('function _showDayOffCategoryPicker(').includes('getUnifiedRoster(dateStr).find'));
ok('quick team pills find her for that day', after('function quickAssign(empId, team, dateStr) {').length && html.includes('var _qaEmp = getUnifiedRoster(dateStr).find'));
ok('form asks for the last day worked', html.includes('>Last day worked *</div>'));
// last day -> stored first day gone
const s = html.indexOf("var lastDay = document.getElementById('term-modal-date').value;");
const block = html.slice(s, html.indexOf('var notes', s));
const fn = new Function('document', block + '\nreturn date;');
const doc = (v) => ({ getElementById: () => ({ value: v }) });
ok('last day 12/28 is stored as gone from 12/29', fn(doc('2026-12-28')) === '2026-12-29');
ok('month end rolls over', fn(doc('2026-12-31')) === '2027-01-01');
console.log(n + ' passed');
