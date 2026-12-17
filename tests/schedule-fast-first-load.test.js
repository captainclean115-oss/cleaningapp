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

const start = html.indexOf('      var allRows = [];\n      var PAGE = 1000;');
const end = html.indexOf('      _cache = allRows.map(_transformRow)', start);
ok('loader block found', start > 0 && end > start);
const body = html.slice(start, end);

function makeSb(TOTAL, WIN, log) {
  return { from: () => {
    let part = null;
    const q = { select: () => q, eq: () => q, order: () => q,
      gte: (c, v) => { part = 'in'; log.push('gte ' + v); return q; },
      lte: (c, v) => { log.push('lte ' + v); return q; },
      or: (f) => { part = 'out'; log.push('or ' + f); return q; },
      range: (a, b) => {
        const p = part; part = null; log.push('range ' + (p || 'all') + ' ' + a);
        const lo = p === 'out' ? WIN : 0, hi = p === 'in' ? WIN : TOTAL;
        return new Promise(r => setTimeout(() => {
          const rows = [];
          for (let i = lo + a; i <= Math.min(lo + b, hi - 1); i++) rows.push({ id: 'j' + String(i).padStart(6, '0'), date: p === 'in' ? '2026-12-17' : (i < WIN + 5000 ? '2025-06-01' : '2027-06-01') });
          r({ data: rows });
        }, 3));
      } };
    return q;
  } };
}

(async () => {
  const AsyncFunction = (async () => {}).constructor;
  const pre = 'var _hydrating; function _sl01Key(o){ return o < 0 ? "2026-11-02" : "2027-03-17"; } var SL01_BACK = 45, SL01_AHEAD = 90;' +
    'function _transformRow(r){ return r; }';
  const fn = new AsyncFunction('sb', 'bid', 'state', pre +
    'var _cacheReady = state.ready, _early = null;' +
    'function _notify(){ state.notes.push({ early: _early ? _early.length : null, cacheReady: _cacheReady }); }' +
    body + ' state.early = _early; return allRows;');

  // First boot: window first, then the rest.
  const log = [], state = { ready: false, notes: [] };
  const rows = await fn(makeSb(20884, 3291, log), 'b', state);
  ok('first request is the window around today', log[0] === 'gte 2026-11-02' && log[1] === 'lte 2027-03-17');
  ok('window pages all go out before any history page', log.findIndex(l => l.startsWith('range out')) > log.lastIndexOf('range in 3000'));
  ok('board is told as soon as the window is in', state.notes.length === 1 && state.notes[0].early === 3291 && state.notes[0].cacheReady === false);
  ok('history request covers everything outside the window', log.some(l => l === 'or date.lt.2026-11-02,date.gt.2027-03-17,date.is.null'));
  ok('full list has every job once', rows.length === 20884 && new Set(rows.map(r => r.id)).size === 20884);
  ok('full list stays sorted by date', rows.every((r, i) => i === 0 || rows[i - 1].date <= r.date));
  ok('early window is cleared once the full list is in', state.early === null);

  // Later re-sync (token refresh): one plain pass, no early step.
  const log2 = [], state2 = { ready: true, notes: [] };
  const rows2 = await fn(makeSb(20884, 3291, log2), 'b', state2);
  ok('re-sync skips the window step', !log2.some(l => l.startsWith('gte') || l.startsWith('or ')) && state2.notes.length === 0);
  ok('re-sync still gets every job', rows2.length === 20884);

  // listSync / isReady keep their meaning; the board mirror alone uses the window.
  ok('listSync is still the full cache only', html.includes("function listSync() { return Array.isArray(_cache) ? _cache.slice() : []; }"));
  ok('earlyListSync only while the full list is loading', html.includes('function earlyListSync() { return (!_cacheReady && Array.isArray(_early)) ? _early.slice() : null; }'));
  ok('earlyListSync is exported', html.includes('ready: ready, earlyListSync: earlyListSync,'));
  ok('board mirror paints from the window while loading', html.includes('var _early = window.PentaJobs.earlyListSync ? window.PentaJobs.earlyListSync() : null;') && html.includes('fresh = _early.map(_enrichJobFromCache);'));
  ok('year total still waits for every job', html.includes('_yrAllIn ? _yearRevenueHtml('));

  console.log(n + ' passed' + (bad ? ', ' + bad + ' FAILED' : ''));
  process.exit(bad ? 1 : 0);
})();
