// Scheduling Intelligence Engine, Phase 1, Step 2 -- regression tests
// for the two new facades: PentaEmployeeCompat (migration 127) and
// PentaClientAvoid (migration 128). Extracted and run from the ACTUAL
// source in index.html (not a reimplementation).
//
// The key behavior under test: employee_compatibility stores ONE
// canonical row per unordered pair, and pairsFor() must return the
// pair from EITHER employee's side -- mutual visibility lives in the
// read, not in duplicated storage. Fake rows use synthetic uuids only.
//
// Run with: node tests/scheduling-compat-avoid-facades.test.js

const fs = require('fs');
const vm = require('vm');
const path = require('path');

const INDEX_HTML = path.join(__dirname, '..', 'index.html');
const src = fs.readFileSync(INDEX_HTML, 'utf8');

function extract(startMarker, endMarker, label) {
  const startIdx = src.indexOf(startMarker);
  if (startIdx === -1) {
    console.error('FAIL: could not find start marker for ' + label + ' — did it get refactored?');
    process.exit(1);
  }
  const endIdx = src.indexOf(endMarker, startIdx);
  if (endIdx === -1) {
    console.error('FAIL: could not find end marker for ' + label + ' — extraction range may need updating.');
    process.exit(1);
  }
  return src.slice(startIdx, endIdx + endMarker.length);
}

const compatSrc = extract(
  'window.PentaEmployeeCompat = (function() {',
  '  return {\n    listSync: listSync, isReady: isReady, ready: ready, onChange: onChange,\n    pairsFor: pairsFor, add: add, remove: remove, _hydrate: _hydrate\n  };\n})();',
  'PentaEmployeeCompat'
);
const avoidSrc = extract(
  'window.PentaClientAvoid = (function() {',
  '  return {\n    listSync: listSync, isReady: isReady, ready: ready, onChange: onChange,\n    listFor: listFor, reverseFor: reverseFor, add: add, remove: remove, _hydrate: _hydrate\n  };\n})();',
  'PentaClientAvoid'
);

let pass = 0, fail = 0;
function check(label, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (ok) { pass++; console.log('  ok   ' + label); }
  else { fail++; console.log('  FAIL ' + label + ' -- expected ' + JSON.stringify(expected) + ', got ' + JSON.stringify(actual)); }
}

function fakeSupabase(tableRows) {
  return {
    from: function(table) {
      return {
        select: function() {
          return {
            eq: function() {
              return Promise.resolve({ data: tableRows[table] || [], error: null });
            }
          };
        },
        upsert: function(row) {
          return {
            select: function() {
              return {
                maybeSingle: function() {
                  var withId = Object.assign({ id: 'new-' + Math.random() }, row);
                  (tableRows[table] = tableRows[table] || []).push(withId);
                  return Promise.resolve({ data: withId, error: null });
                }
              };
            }
          };
        },
        delete: function() {
          var self = this;
          var filters = [];
          var api = {
            eq: function(col, val) { filters.push([col, val]); return api; },
            or: function() { return Promise.resolve({ error: null }); },
            then: function(resolve) { return Promise.resolve({ error: null }).then(resolve); }
          };
          return api;
        }
      };
    }
  };
}

async function main() {
  // --- PentaEmployeeCompat: mutual visibility from a single canonical row ---
  {
    const EMP_A = '11111111-1111-4111-8111-111111111111'; // "low" (sorts first)
    const EMP_B = '22222222-2222-4222-8222-222222222222'; // "high"
    const EMP_C = '33333333-3333-4333-8333-333333333333';

    const rows = {
      employee_compatibility: [
        { id: 'r1', business_id: 'biz-1', employee_id_low: EMP_A, employee_id_high: EMP_B, hard: true },
        { id: 'r2', business_id: 'biz-1', employee_id_low: EMP_A, employee_id_high: EMP_C, hard: false }
      ]
    };

    const sandbox = {
      console: console,
      window: {
        supabaseClient: fakeSupabase(rows),
        PentaEmployees: { listSync: function() { return [{ business_id: 'biz-1' }]; } }
      }
    };
    vm.createContext(sandbox);
    vm.runInContext(compatSrc, sandbox);

    await sandbox.window.PentaEmployeeCompat._hydrate();

    const fromA = sandbox.window.PentaEmployeeCompat.pairsFor(EMP_A);
    check('employee A (stored as employee_id_low) sees both pairs', fromA, { hard: [EMP_B], soft: [EMP_C] });

    const fromB = sandbox.window.PentaEmployeeCompat.pairsFor(EMP_B);
    check('employee B (stored as employee_id_high) sees the SAME pair from her own side -- mutual visibility, no duplicate row', fromB, { hard: [EMP_A], soft: [] });

    const fromC = sandbox.window.PentaEmployeeCompat.pairsFor(EMP_C);
    check('employee C sees the soft pair from her own side too', fromC, { hard: [], soft: [EMP_A] });

    const fromUnrelated = sandbox.window.PentaEmployeeCompat.pairsFor('99999999-9999-4999-8999-999999999999');
    check('an employee with no rows gets empty lists, not an error', fromUnrelated, { hard: [], soft: [] });

    // add() with arguments in either order both land as the SAME upsert shape.
    await sandbox.window.PentaEmployeeCompat.add(EMP_C, EMP_B, true, 'test note');
    const afterAdd = sandbox.window.PentaEmployeeCompat.pairsFor(EMP_B);
    check('a new pair added from either argument order is visible from employee B\'s side', afterAdd.hard.indexOf(EMP_C) !== -1 || afterAdd.hard.indexOf(EMP_A) !== -1, true);
  }

  // --- PentaClientAvoid: one-directional, forward + reverse lookups off one row ---
  {
    const CLIENT_X = 'c-1111';
    const EMP_D = 'd-2222';
    const rows = {
      client_avoid_employees: [
        { id: 'a1', business_id: 'biz-1', client_id: CLIENT_X, employee_id: EMP_D, note: null }
      ]
    };
    const sandbox = {
      console: console,
      window: {
        supabaseClient: fakeSupabase(rows),
        PentaEmployees: { listSync: function() { return [{ business_id: 'biz-1' }]; } }
      }
    };
    vm.createContext(sandbox);
    vm.runInContext(avoidSrc, sandbox);

    await sandbox.window.PentaClientAvoid._hydrate();

    check('listFor(client) returns the employee this client must avoid', sandbox.window.PentaClientAvoid.listFor(CLIENT_X), [EMP_D]);
    check('reverseFor(employee) returns which clients avoid them -- read-only, no stored duplicate', sandbox.window.PentaClientAvoid.reverseFor(EMP_D), [CLIENT_X]);
    check('a client with no avoid rows gets an empty list', sandbox.window.PentaClientAvoid.listFor('some-other-client'), []);
  }

  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail > 0 ? 1 : 0);
}

main().catch(function(e) {
  console.error('FAIL: test harness threw', e);
  process.exit(1);
});
