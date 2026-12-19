// em01: employees load fast and never get stuck.
//   1. Business id comes from PentaTenant -- no auth/users round trip.
//   2. Teams and employees are requested at the same time.
//   3. A load that stalls is dropped after the time cap, retried on its
//      own, and the retry fills the cache (onChange fires) -- the Teams
//      dialog no longer needs to be reopened.
//   4. A stalled answer that arrives late still fills the cache.
//
// Runs the real PentaEmployees IIFE from index.html with only the Supabase
// client faked. Time cap / retry delays are shortened for the test.
//
// Run with: node tests/penta-employees-fast-load.test.js

const fs = require('fs');
const vm = require('vm');
const path = require('path');

const src = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
let pass = 0, fail = 0;
function check(label, ok, extra) { if (ok) { pass++; console.log('  ok   ' + label); } else { fail++; console.log('  FAIL ' + label + (extra ? ' -- ' + extra : '')); } }

const anchorIdx = src.indexOf('// window.PentaEmployees — Sprint 4 Phase 4A facade');
const startIdx = src.indexOf('(function() {', anchorIdx);
const endIdx = src.lastIndexOf('})();', src.indexOf('window.PentaForms = (function() {', startIdx));
if (anchorIdx < 0 || startIdx < 0 || endIdx < startIdx) { console.error('FAIL: could not extract PentaEmployees'); process.exit(1); }
let iife = src.slice(startIdx, endIdx + 5);
const capCount = (iife.match(/var HYDRATE_TIMEOUT_MS = 8000;/g) || []).length;
check('source has the 8s time cap', capCount === 1);
iife = iife.replace('var HYDRATE_TIMEOUT_MS = 8000;', 'var HYDRATE_TIMEOUT_MS = 60;')
           .replace('var RETRY_DELAYS_MS = [2000, 5000, 10000, 20000];', 'var RETRY_DELAYS_MS = [20, 20, 20, 20];');

const sleep = ms => new Promise(r => setTimeout(r, ms));

function makeSandbox(plan) {
  // plan: array of behaviours for successive employees queries:
  //   'ok' | 'hang' | {lateMs}
  const log = [];
  let empCalls = 0;
  const rows = [{ id: 'e1', first_name: 'Nadia', last_name: 'A', business_id: 'biz-1', status: 'active' }];
  const client = {
    auth: {
      getUser: () => { log.push('getUser'); return Promise.resolve({ data: { user: { id: 'u' } } }); },
      getSession: () => { log.push('getSession'); return Promise.resolve({ data: { session: { user: { id: 'u' } } } }); }
    },
    from: (table) => {
      if (table === 'users') { log.push('users'); return { select() { return this; }, eq() { return this; }, maybeSingle: () => Promise.resolve({ data: { business_id: 'biz-1' } }) }; }
      return {
        select() { return this; }, eq() { return this; }, is() { return this; },
        order: () => {
          const how = plan[empCalls++] || 'ok';
          log.push('employees:' + (typeof how === 'string' ? how : 'late'));
          if (how === 'hang') return new Promise(() => {});
          if (how && how.lateMs) return sleep(how.lateMs).then(() => ({ data: rows, error: null }));
          return Promise.resolve({ data: rows, error: null });
        }
      };
    }
  };
  const sandbox = { console: { log() {}, warn() {}, error() {} }, setTimeout, clearTimeout, Promise, window: {} };
  sandbox.window.supabaseClient = client;
  sandbox.window.PentaTenant = { current: () => 'biz-1' };
  sandbox.window.PentaTeams = {
    load: () => { log.push('teams:start'); return sleep(30).then(() => { log.push('teams:done'); }); },
    getById: () => null
  };
  vm.createContext(sandbox);
  vm.runInContext(iife, sandbox);
  return { sandbox, log, PE: sandbox.window.PentaEmployees };
}

(async () => {
  // 1 + 2: fast path
  {
    const { PE, log } = makeSandbox(['ok']);
    const t0 = Date.now();
    await PE.ready();
    check('loads on the first try', PE.isReady() && PE.listSync().length === 1);
    check('no getUser / users lookup when the tenant is already known', !log.includes('getUser') && !log.includes('users') && !log.includes('getSession'), log.join(','));
    check('employees are requested before teams finish (in parallel)', log.indexOf('employees:ok') < log.indexOf('teams:done'), log.join(','));
    check('finishes in about the time of the slower of the two', Date.now() - t0 < 200);
  }

  // 3: first try hangs forever -> capped, retried automatically, onChange fires
  {
    const { PE, log } = makeSandbox(['hang', 'ok']);
    let changed = 0;
    PE.onChange(() => { changed++; });
    const first = await PE.ready().then(() => PE.isReady());
    check('a stuck load gives up instead of waiting forever', first === false);
    await sleep(150);
    check('it retries by itself and fills the list', PE.isReady() && PE.listSync().length === 1, log.join(','));
    check('listeners (Teams dialog) are told when the list arrives', changed >= 1);
  }

  // 3b: a ready() call after a stuck try starts a fresh request
  {
    const { PE, log } = makeSandbox(['hang', 'hang', 'ok']);
    await PE.ready();
    await sleep(5);
    await PE.ready();
    await sleep(150);
    check('later ready() calls are not stuck behind the hung request', PE.isReady(), log.join(','));
  }

  // 4: late answer still lands
  {
    const { PE } = makeSandbox([{ lateMs: 120 }, 'hang', 'hang', 'hang', 'hang']);
    await PE.ready();
    check('slow answer: first ready() returns after the cap', !PE.isReady());
    await sleep(200);
    check('a late answer from the slow request still fills the list', PE.isReady() && PE.listSync().length === 1);
  }

  // Teams dialog markup: loading state, no "reopen the dialog" advice
  check('Teams dialog shows "Loading employees…" while loading', src.includes('Loading employees…</div>'));
  check('Teams dialog no longer tells Tom to reopen it', !src.includes('Reopen the dialog in a moment'));

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('FAIL: harness threw', e); process.exit(1); });
