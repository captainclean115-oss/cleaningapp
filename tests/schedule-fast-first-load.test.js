// sl01: the schedule paints from a short window around today first, then
// the rest of the job history loads in the background.
//
// Runs the real loader block from index.html against a fake Supabase
// client and checks the order things happen in, plus that listSync()/
// isReady() keep meaning "the FULL list" (so nothing that removes or
// de-dupes jobs ever acts on a partial list).
//
// Run with: node tests/schedule-fast-first-load.test.js

const fs = require('fs');
const path = require('path');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');

let n = 0, bad = 0;
function ok(label, cond) { if (cond) { n++; console.log('  ok  ' + label); } else { bad++; console.log('  FAIL ' + label); } }

const { makeJobsSb, loaderFn, makeRows } = require('./_fake_jobs_sb');
const fn = loaderFn(html, 'function _sl01Key(o){ return o < 0 ? "2026-11-02" : "2027-03-17"; } var SL01_BACK = 45, SL01_AHEAD = 90;');
ok('loader block found', !!fn);

const MONTHS = [];
for (let y = 2025; y <= 2027; y++) for (let m = 1; m <= 12; m++) MONTHS.push(y + '-' + String(m).padStart(2, '0'));

(async () => {
  // First boot: window first, then the rest.
  const ROWS = makeRows(20884, MONTHS);
  const inWin = ROWS.filter(r => r.date >= '2026-11-02' && r.date <= '2027-03-17').length;
  const { sb, log } = makeJobsSb(ROWS);
  const state = { ready: false, notes: [] };
  const rows = await fn(sb, 'b', state);
  const firstOut = log.findIndex(l => l.kind === 'limit' || l.isNull || (l.lte && l.lte < '2026-11-02') || (l.gte && l.gte > '2027-03-17'));
  const lastIn = log.map((l, i) => (l.kind === 'range' && l.gte >= '2026-11-02' && l.lte <= '2027-03-17') ? i : -1).reduce((x, y) => Math.max(x, y), -1);
  ok('first request is inside the window around today', log[0].gte === '2026-11-02' && log[0].lte <= '2027-03-17');
  ok('window pages all go out before any history page', firstOut > lastIn);
  ok('board is told as soon as the window is in', state.notes.length === 1 && state.notes[0].early === inWin && state.notes[0].cacheReady === false);
  ok('history asks one month at a time, never the whole history', log.filter(l => l.kind === 'range' && !l.isNull).every(l => l.gte && l.lte && l.gte.slice(0, 7) === l.lte.slice(0, 7)));
  ok('history covers before and after the window, plus undated jobs', log.some(l => l.lte === '2026-11-01') && log.some(l => l.gte === '2027-03-18') && log.some(l => l.isNull));
  ok('full list has every job once', rows.length === 20884 && new Set(rows.map(r => r.id)).size === 20884);
  ok('full list stays sorted by date', rows.every((r, i) => i === 0 || rows[i - 1].date <= r.date));
  ok('early window is cleared once the full list is in', state.early === null);

  // A month with more than 1,000 jobs still comes in whole.
  const big = makeRows(2500, ['2025-03']).concat(makeRows(300, ['2026-12']).map(r => ({ id: 'k' + r.id, date: r.date })));
  const bigRun = makeJobsSb(big);
  const bigRows = await fn(bigRun.sb, 'b', { ready: false, notes: [] });
  ok('a month over 1,000 jobs is paged, not cut off', bigRows.length === 2800);

  // A request that fails twice is retried and the load still completes.
  let fails = 0;
  const flaky = makeJobsSb(ROWS, { onRange: (i) => (i.gte === '2025-06-01' && fails < 2) ? (fails++, { error: { message: 'canceling statement due to statement timeout' } }) : null });
  const st3 = { ready: false, notes: [] };
  const rows3 = await fn(flaky.sb, 'b', st3);
  ok('a timed-out month is retried and history still loads', fails === 2 && rows3.length === 20884 && !st3.retryLater);

  // A month that keeps failing: no partial list, and a later retry is set.
  const dead = makeJobsSb(ROWS, { onRange: (i) => i.gte === '2025-06-01' ? { error: { message: 'timeout' } } : null });
  const st4 = { ready: false, notes: [] };
  const r4 = await fn(dead.sb, 'b', st4);
  ok('a month that keeps failing stops the load and schedules a retry', r4 === false && st4.retryLater === 1 && st4.notes.length === 1);

  // Later re-sync (token refresh): one pass, no early step.
  const run2 = makeJobsSb(ROWS);
  const state2 = { ready: true, notes: [] };
  const rows2 = await fn(run2.sb, 'b', state2);
  ok('re-sync skips the window step', state2.notes.length === 0);
  ok('re-sync still gets every job', rows2.length === 20884 && new Set(rows2.map(r => r.id)).size === 20884);

  // listSync / isReady keep their meaning; the board mirror alone uses the window.
  ok('listSync is still the full cache only', html.includes("function listSync() { return Array.isArray(_cache) ? _cache.slice() : []; }"));
  ok('earlyListSync only while the full list is loading', html.includes('function earlyListSync() { return (!_cacheReady && Array.isArray(_early)) ? _early.slice() : null; }'));
  ok('earlyListSync is exported', html.includes('ready: ready, earlyListSync: earlyListSync,'));
  ok('board mirror paints from the window while loading', html.includes('var _early = window.PentaJobs.earlyListSync ? window.PentaJobs.earlyListSync() : null;') && html.includes('fresh = _early.map(_enrichJobFromCache);'));
  ok('year total still waits for every job', html.includes('_yrAllIn ? _yearRevenueHtml('));

  console.log(n + ' passed' + (bad ? ', ' + bad + ' FAILED' : ''));
  process.exit(bad ? 1 : 0);
})();
