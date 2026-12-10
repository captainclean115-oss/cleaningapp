// Phase 1 Step 7: client-preferences roster import.
// 1) The app understands exact arrival windows ("HH:MM-HH:MM") stored in
//    preferred_time_window: engine check, labels, editor keeps the value.
// 2) The import builder maps strict/flexible rules correctly and never
//    keeps key/alarm text.
const fs = require('fs'), path = require('path'), vm = require('vm');
const { execFileSync } = require('child_process');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');

let fails = 0;
function check(name, ok) { console.log((ok ? 'PASS ' : 'FAIL ') + name); if (!ok) fails++; }

function slice(a, b) {
  const s = html.indexOf(a), e = html.indexOf(b, s);
  if (s < 0 || e < 0) throw new Error('not found: ' + a);
  return html.slice(s, e);
}
const ctx = { Math, Number, String };
vm.createContext(ctx);
vm.runInContext(slice('const PREF_TIME_LABEL', 'const PREF_DAY_ORDER') + ';this.PREF_TIME_LABEL=PREF_TIME_LABEL;', ctx);
vm.runInContext(slice('function prefTimeExactRange', 'function prefDayPack'), ctx);
vm.runInContext(slice('var _SCHED_TIME_WINDOWS', '// Builds the one in-memory snapshot'), ctx);

check('exact window parses', JSON.stringify(ctx.prefTimeExactRange('09:30-11:30')) === '[570,690]');
check('open-ended window to 24:00 parses', JSON.stringify(ctx.prefTimeExactRange('14:00-24:00')) === '[840,1440]');
check('named bucket is not an exact window', ctx.prefTimeExactRange('morning') === null);
check('backwards window rejected', ctx.prefTimeExactRange('12:00-10:00') === null);
check('label for exact window', ctx.prefTimeLabel('09:30-11:30') === '9:30 AM–11:30 AM');
check('label for named bucket unchanged', ctx.prefTimeLabel('10_to_1') === '10am–1pm');
check('engine: start inside exact window ok', ctx._pentaSchedTimeWithinWindow(600, '09:30-11:30') === true);
check('engine: start before exact window flagged', ctx._pentaSchedTimeWithinWindow(480, '09:30-11:30') === false);
check('engine: "not before 2 PM" window', ctx._pentaSchedTimeWithinWindow(780, '14:00-24:00') === false
  && ctx._pentaSchedTimeWithinWindow(900, '14:00-24:00') === true);
check('engine: named buckets still work', ctx._pentaSchedTimeWithinWindow(540, 'before_10') === true
  && ctx._pentaSchedTimeWithinWindow(700, 'before_10') === false);
check('client editor keeps an exact window as an option',
  /prefTimeExactRange\(c\.pref_time\) \? `<option value="\$\{c\.pref_time\}" selected>/.test(html));

// Import builder rule mapping (pure Python functions).
const py = `
import sys, json
sys.path.insert(0, 'tools')
import build_client_preferences_import as b
rows = [
 {'id':'1','office':'340290','name':'A','fields':{'Day':'Thursday','Team':'B1','Arrival window':'10:15 AM–12:15 PM','Arrival rule':'Strict — cannot arrive before noon'},'access':'• has key/alarm note','dos':'Water plants; key under the mat by side door','rooms':''},
 {'id':'2','office':'340292','name':'B','fields':{'Day':'Wednesday (plan form said Monday)','Team':'3 GREEN (M3)','Arrival window':'8:00 AM–10:00 AM','Arrival rule':'Strict — first of day'},'access':'','dos':'','rooms':''},
 {'id':'3','office':'340291','name':'C','fields':{'Day':'Friday','Team':'S1','Arrival window':'9:00 AM–11:00 AM','Arrival rule':'Strict — before 12 PM or after 3 PM'},'access':'','dos':'','rooms':''},
 {'id':'4','office':'340291','name':'D','fields':{'Day':'Monday','Team':'S3','Arrival window':'1:00 PM–3:00 PM','Arrival rule':'Flexible — If not home left key in the mailbox'},'access':'','dos':'','rooms':''},
 {'id':'5','office':'340291','name':'E','fields':{'Day':'Tuesday','Team':'S3','Arrival window':'9:00 AM–11:00 AM','Arrival rule':'Strict — out by 2 PM'},'access':'','dos':'','rooms':''},
]
print(json.dumps(b.build(rows)))
`;
const out = JSON.parse(execFileSync('python3', ['-c', py], { cwd: path.join(__dirname, '..') }).toString());
const by = Object.fromEntries(out.map(i => [i.roster_id, i]));
check('strict "cannot arrive before noon" -> hard 12:00-24:00', by['1'].win === '12:00-24:00' && by['1'].hard === true);
check('has key/alarm note -> flag only', by['1'].has_key === true);
check('key location text removed from do\'s', !/key|mat/i.test(by['1'].profile.dos_donts || '') && /Water plants/.test(by['1'].profile.dos_donts));
check('Marlborough "3 GREEN (M3)" -> team M3', by['2'].team === 'M3');
check('first of day -> hard roster window', by['2'].win === '08:00-10:00' && by['2'].hard === true);
check('two weekdays in day text -> day review flag', by['2'].day === 'wed' && by['2'].flags.includes('pref_day_review'));
check('"or" rule stays soft + rule review', by['3'].hard === false && by['3'].flags.includes('pref_rule_review'));
check('finish-by rule stays soft + rule review', by['5'].hard === false && by['5'].flags.includes('pref_rule_review'));
check('flexible -> soft roster window', by['4'].win === '13:00-15:00' && by['4'].hard === false);
check('key text removed from arrival rule', !/key|mailbox/i.test(by['4'].profile.arrival_rule || ''));

const mig = fs.readFileSync(path.join(__dirname, '..', 'migrations', '137_client_preference_profile.sql'), 'utf8');
check('migration stores key/alarm as a flag only', /has_key_alarm_note boolean/.test(mig) && !/ADD COLUMN[^;]*alarm_code/i.test(mig));
check('migration allows exact windows', /\[0-5\]\[0-9\]-/.test(mig));

if (fails) { console.error(fails + ' failed'); process.exit(1); }
console.log('all passed');
