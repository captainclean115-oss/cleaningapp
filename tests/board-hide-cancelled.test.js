// Tom 2027-01-01: cancelled cleans off the board, listed under a
// "Cancelled" dropdown below the teams.
const fs = require('fs'); const path = require('path'); const assert = require('assert'); const vm = require('vm');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
let n = 0; const ok = (name, cond) => { assert(cond, name); n++; console.log('  ok  ' + name); };
ok('cancelled cleans are taken out before the board is drawn', html.includes("var _calCancelledDay = dayJobs.filter(function(j){ return j.cancelled; });\n    dayJobs = dayJobs.filter(function(j){ return !j.cancelled; });"));
ok('the dropdown goes below the teams', html.includes('bodyHtml += _calCancelledListHtml(_calCancelledDay);'));
const s = html.indexOf('function _calCancelledListHtml('); const e = html.indexOf('\nfunction openJobModal(', s);
const ctx = { window: {} }; vm.createContext(ctx); vm.runInContext(html.slice(s, e), ctx);
ok('nothing cancelled, no button', ctx._calCancelledListHtml([]) === '');
const out = ctx._calCancelledListHtml([{ id: 'j2', clientName: 'Pat Example', team: 'M3', time: '13:30', cancellationType: 'rescheduled' }, { id: 'j1', clientName: 'Sam <Example>', team: 'M2', time: '09:00', cancelReason: 'sick' }]);
ok('button says Cancelled with the count', /Cancelled \(2\)/.test(out));
ok('lists each one, earliest first, with team and time', out.indexOf('Sam &lt;Example&gt;') < out.indexOf('Pat Example') && /M2 · 9a · sick/.test(out) && /M3 · 1:30p/.test(out));
ok('shows rescheduled vs cancelled', /rescheduled/.test(out) && />cancelled</.test(out));
ok('tap opens the clean', out.includes("openJobModal('j2')"));
ctx.window._calCxlOpen = true;
ok('stays open when the board redraws', / open ontoggle/.test(ctx._calCancelledListHtml([{ id: 'x' }])));
console.log(n + ' passed');
