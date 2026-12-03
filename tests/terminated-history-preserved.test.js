// Locked rule: terminating someone never deletes or hides history from
// before her termination date -- only future assignments are removed.
//
// Tom found a real violation: looking back at a terminated employee's
// (Pia's) own week on the Hours tab, she wasn't listed at all, even
// though her real hours were still in the database the whole time.
//
// TWO confirmed bugs, neither of them data loss:
//
// 1. terminateEmployee() clears an employee's permanent team field
//    (team_text/team_id) at termination -- intentional, "going
//    forward" only. But getUnifiedRoster()/getEmployeeTeam() fell back
//    to that SAME live field for ANY date, past or future, once no
//    daily-assignment override existed for that exact day (the normal
//    case for someone who never changed teams) -- so a past date's
//    team resolution broke the moment the live field was cleared, even
//    though nothing about her actual hours was ever deleted.
//
// 2. resolveEmployeeDayHours() returned 0 hours the instant a day's
//    team couldn't be resolved, WITHOUT ever checking whether a real,
//    explicit manual hour entry existed for that exact day -- so even
//    a correct, intact override got silently ignored.
//
// Fix: getUnifiedRoster() now prefers a frozen team_at_termination
// snapshot (migration 126) or, if that's not populated yet, derives
// the same value live from her most recent assignment/override before
// termination -- for ANY date before termination, never for on/after
// (the existing "Emilia rule" -- zero hours from termination onward --
// is untouched, verified below). resolveEmployeeDayHours() now lets a
// real override's own team field stand in whenever dayTeam can't
// otherwise resolve.
//
// This file drives the REAL getUnifiedRoster / getEmployeeTeam /
// _hrsEffectiveTeamForRange / _employeeExcludedAsOf / resolveEmployeeDayHours /
// terminateEmployee / _pentaDeriveTeamAtTermination (extracted from
// index.html, run in a vm sandbox) with FAKE people only.
//
// Run with: node tests/terminated-history-preserved.test.js

const fs = require('fs');
const vm = require('vm');
const path = require('path');

const INDEX_HTML = path.join(__dirname, '..', 'index.html');
const src = fs.readFileSync(INDEX_HTML, 'utf8');

let pass = 0, fail = 0;
function check(label, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (ok) { pass++; console.log('  ok   ' + label); }
  else { fail++; console.log('  FAIL ' + label + ' -- expected ' + JSON.stringify(expected) + ', got ' + JSON.stringify(actual)); }
}

function extract(startMarker, endMarker) {
  const s = src.indexOf(startMarker);
  if (s === -1) { console.error('FAIL: could not find start marker: ' + startMarker); process.exit(1); }
  const e = src.indexOf(endMarker, s);
  if (e === -1) { console.error('FAIL: could not find end marker after ' + startMarker); process.exit(1); }
  return src.slice(s, e);
}

// Covers _setEmployeeDefaultTeam, terminateEmployee, rehireEmployee,
// Terminate-modal UI wiring (unused here, harmless to include),
// _pentaDeriveTeamAtTermination, getUnifiedRoster, _ROSTER_ALL_HISTORY_ASOF,
// _hrsEffectiveTeamForRange, _employeeExcludedAsOf, dailyAssignments,
// saveDailyAssignments, getEmployeeTeam, getTeamEmployees.
const rosterAndTerminateSrc = extract('async function _setEmployeeDefaultTeam(empId, newTeam) {', '\nasync function assignEmployee(');
const dateKeySrc = extract('function dateKey(d) {', '\n}\n') + '}\n';
const hoursSrc = extract('function _dateKeyStr(date) {', '\nasync function saveEmpHours');
const resolveDaySrc = extract('function resolveEmployeeDayHours(empId, d, dayIdx, weekHoursData, empHoursMapData) {', '\nfunction _pentaEmployeeWeekHours(');

function buildSandbox(employees) {
  const state = { updateCalls: [], unassignFutureCalls: [], auditCalls: [] };
  const sandbox = {
    console,
    EMPLOYEE_ROSTER: [],
    alert: function () {},
    _hrsFmt12: function (t) { return t; },
    window: {
      PentaEmployees: {
        listSync: function () { return employees; },
        update: function (id, patch) {
          state.updateCalls.push({ id: id, patch: patch });
          var emp = employees.find(function (e) { return e.id === id; });
          if (emp) Object.assign(emp, patch);
          return Promise.resolve(emp);
        },
        getByName: function () { return null; }
      },
      PentaAssignments: {
        unassignFutureForEmployee: function (employeeId, date) {
          state.unassignFutureCalls.push({ employeeId: employeeId, date: date });
          return Promise.resolve(2); // pretend 2 future rows were removed
        }
      },
      PentaHourOverrides: {
        listAll: function () { return state.hourOverrides || []; },
        // Resolves a legacy_roster_id the same way the real facade does
        // (resolveEmployeeDayHours/getEmpHours always call this with
        // the roster id, never the raw uuid directly).
        getOverride: function (empId, dateStr) {
          var empRow = employees.find(function (e) { return e.id === empId || e.legacy_roster_id === empId; });
          var uuid = empRow ? empRow.id : empId;
          var row = (state.hourOverrides || []).find(function (r) { return r.employee_id === uuid && r.date === dateStr; });
          if (!row) return null;
          return { start: row.start_time || null, end: row.end_time || null, lunch: row.lunch_minutes || 0, hours: row.hours, team: row.team };
        }
      },
      supabaseClient: { auth: { getUser: function () { return Promise.resolve({ data: { user: { id: 'owner-auth-1' } } }); } } }
    },
    _auditSupplement: function (action, entityType, entityId, payload) {
      state.auditCalls.push({ action: action, entityType: entityType, entityId: entityId, payload: payload });
      return Promise.resolve();
    },
    localStorage: { getItem: function () { return null; }, setItem: function () {} }
  };
  vm.createContext(sandbox);
  vm.runInContext(dateKeySrc, sandbox);
  vm.runInContext(hoursSrc, sandbox);
  vm.runInContext(rosterAndTerminateSrc, sandbox);
  vm.runInContext(resolveDaySrc, sandbox);
  sandbox.window.supabaseClient.auth.getUser = sandbox.window.supabaseClient.auth.getUser; // no-op, keeps reference stable
  return { sandbox: sandbox, state: state };
}

function fakeEmp(overrides) {
  return Object.assign({
    id: 'emp-uuid-1', legacy_roster_id: 'e_fake_1', name: 'Pia Fake',
    team: null, team_text: 'M2', team_at_termination: null,
    status: 'active', terminated_at: null, work_type: 'field',
    pay_type: 'hourly', pay_rate: null, role: [], fromFacade: true
  }, overrides || {});
}

async function main() {
  // ---- Roster for a past date includes people terminated LATER
  // (termination date after the query date). ----
  {
    const emp = fakeEmp({ status: 'terminated', terminated_at: '2026-11-30' });
    const { sandbox } = buildSandbox([emp]);
    const rows = sandbox.getUnifiedRoster('2026-11-16'); // before her termination
    check('a date before termination includes a terminated employee', rows.some(function (r) { return r.id === emp.legacy_roster_id; }), true);
  }

  // ---- The Emilia rule: on/after termination, she is excluded from
  // the roster (and therefore from hours) -- unchanged by this fix. ----
  {
    const emp = fakeEmp({ status: 'terminated', terminated_at: '2026-11-30' });
    const { sandbox } = buildSandbox([emp]);
    const onDate = sandbox.getUnifiedRoster('2026-11-30');
    const afterDate = sandbox.getUnifiedRoster('2026-12-01');
    check('ON the termination date she is excluded (Emilia rule)', onDate.some(function (r) { return r.id === emp.legacy_roster_id; }), false);
    check('AFTER the termination date she is excluded too', afterDate.some(function (r) { return r.id === emp.legacy_roster_id; }), false);
  }

  // ---- A terminated employee with team_text cleared (the real bug)
  // still resolves to her real team for a date before termination,
  // via the frozen snapshot once populated. ----
  {
    const emp = fakeEmp({ team_text: '', team_at_termination: 'M2', status: 'terminated', terminated_at: '2026-11-30' });
    const { sandbox } = buildSandbox([emp]);
    const team = sandbox.getEmployeeTeam(emp.legacy_roster_id, '2026-11-16');
    check('a past date resolves her team from the frozen team_at_termination snapshot', team, 'M2');
  }

  // ---- Same, but the snapshot hasn't been backfilled yet (pre-
  // migration / older termination) -- derives the same value live from
  // her most recent manual-hour-override team on file before termination. ----
  {
    const emp = fakeEmp({ team_text: '', team_at_termination: null, status: 'terminated', terminated_at: '2026-11-30' });
    const { sandbox, state } = buildSandbox([emp]);
    state.hourOverrides = [
      { employee_id: emp.id, date: '2026-11-17', hours: 8, team: 'M2' },
      { employee_id: emp.id, date: '2026-11-19', hours: 9, team: 'M2' }
    ];
    const team = sandbox.getEmployeeTeam(emp.legacy_roster_id, '2026-11-16');
    check('with no snapshot yet, the live derivation finds her team from manual_hour_overrides', team, 'M2');
  }

  // ---- The second bug: a real manual hour entry is never discarded
  // just because the team can't otherwise be resolved. ----
  {
    const emp = fakeEmp({ team_text: '', team_at_termination: null, status: 'terminated', terminated_at: '2026-11-30' });
    const { sandbox, state } = buildSandbox([emp]);
    // No dailyAssignments override, no OTHER day's override to derive
    // a team from -- the ONLY signal is this exact day's override.
    state.hourOverrides = [{ employee_id: emp.id, date: '2026-11-16', hours: 7, team: 'M2' }];
    const result = sandbox.resolveEmployeeDayHours(emp.legacy_roster_id, new Date('2026-11-16T00:00:00'), 0, {}, {});
    check('the real hours entry is used, not silently zeroed', result.hours, 7);
    check('isOff is false -- she is shown as having worked', result.isOff, false);
  }

  // ---- The same fix, isolated from termination entirely: an ACTIVE
  // employee with no default team on file at all (the same class of
  // gap that affected a few other real people in the audit who were
  // never terminated) still gets her real override hours, not zero. ----
  {
    const emp = fakeEmp({ status: 'active', terminated_at: null, team_text: '', team_at_termination: null });
    const { sandbox, state } = buildSandbox([emp]);
    state.hourOverrides = [{ employee_id: emp.id, date: '2026-11-16', hours: 9, team: 'B1' }];
    const result = sandbox.resolveEmployeeDayHours(emp.legacy_roster_id, new Date('2026-11-16T00:00:00'), 0, {}, {});
    check('an active employee with no resolvable default team still gets her real override hours', result.hours, 9);
  }

  // ---- Still zero on/after termination, even with an (incorrectly
  // dated, shouldn't-exist) override on file for that day. ----
  {
    const emp = fakeEmp({ team_text: '', team_at_termination: 'M2', status: 'terminated', terminated_at: '2026-11-30' });
    const { sandbox, state } = buildSandbox([emp]);
    state.hourOverrides = [{ employee_id: emp.id, date: '2026-11-30', hours: 7, team: 'M2' }];
    const result = sandbox.resolveEmployeeDayHours(emp.legacy_roster_id, new Date('2026-11-30T00:00:00'), 0, {}, {});
    check('on the termination date, hours are still zero (Emilia rule holds)', result.hours, 0);
  }

  // ---- _hrsEffectiveTeamForRange (the function the Hours table AND
  // the Export Hours Report both use to decide which card to list her
  // under) resolves correctly for a range spanning her worked week. ----
  {
    const emp = fakeEmp({ team_text: '', team_at_termination: 'M2', status: 'terminated', terminated_at: '2026-11-30', defaultTeam: null });
    const { sandbox } = buildSandbox([emp]);
    const rosterRow = sandbox.getUnifiedRoster('2026-11-16').find(function (r) { return r.id === emp.legacy_roster_id; });
    const card = sandbox._hrsEffectiveTeamForRange(rosterRow, ['2026-11-16', '2026-11-17', '2026-11-18']);
    check('the Hours/Export report groups her under her real team, not Unassigned', card, 'M2');
  }

  // ---- terminateEmployee: freezes team_at_termination, flips status,
  // purges ONLY future assignments, and never touches jobs/hours/visits
  // (no fake table exists for those in this sandbox -- if the code
  // tried, it would throw, which would fail this test). ----
  {
    const emp = fakeEmp({ team_text: 'M2', team_at_termination: null, status: 'active', terminated_at: null });
    const { sandbox, state } = buildSandbox([emp]);
    const result = await sandbox.terminateEmployee(emp.id, { reason: 'voluntary_resignation', date: '2026-11-30' });
    check('terminateEmployee completes without throwing (never touches jobs/hours/visits -- no fake table for those exists here)', !!result, true);
    check('status flips to terminated', emp.status, 'terminated');
    check('terminated_at is set', emp.terminated_at, '2026-11-30');
    check('team_at_termination is frozen to her real team BEFORE it gets cleared', state.updateCalls.some(function (c) { return c.patch.team_at_termination === 'M2'; }), true);
    check('her live team field is cleared going forward', emp.team_text, '');
    check('future assignments are purged via the dedicated future-only function, exactly once', state.unassignFutureCalls.length, 1);
    check('the future-purge call uses her termination date as the cutoff', state.unassignFutureCalls[0].date, '2026-11-30');
    check('no past-assignment deletion call of any kind was made (only the future-only purge exists in this sandbox)', state.unassignFutureCalls.length, 1);
  }

  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail > 0 ? 1 : 0);
}

main().catch(function (e) {
  console.error('FAIL: test harness threw', e);
  process.exit(1);
});
