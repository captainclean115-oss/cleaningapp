// fx01: team color works when the team list hadn't loaded, the schedule
// opens on today (not June), and map routes are cached so they come back
// fast. (The month-by-month job history load is in
// schedule-fast-first-load.test.js.)
//
// Run with: node tests/fx01-color-today-routes.test.js

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');

let n = 0, bad = 0;
function ok(label, cond) { if (cond) { n++; console.log('  ok  ' + label); } else { bad++; console.log('  FAIL ' + label); } }

function slice(startStr, endStr) {
  const a = html.indexOf(startStr);
  const b = html.indexOf(endStr, a + 1);
  return (a >= 0 && b > a) ? html.slice(a, b) : null;
}

(async () => {
  // ---- 1. team color: reload the team list when the team is missing ----
  const selSrc = slice('async function _selectTeamColor(team, teamId, hex) {', '\nasync function openStaffTeamDetailModal');
  ok('color handler found', !!selSrc);
  const alerts = [], updates = [];
  let loaded = false;
  const ctx = {
    alert: (m) => alerts.push(m),
    document: { getElementById: () => null },
    openStaffTeamDetailModal: () => {}, renderStaffTeamsList: () => {},
    window: { PentaTeams: {
      load: async () => { loaded = true; },
      getByName: (t) => (loaded && t === 'B1') ? { id: 'team-b1' } : null,
      updateColor: async (id, hex) => { updates.push([id, hex]); },
    } },
  };
  vm.createContext(ctx);
  vm.runInContext(selSrc, ctx);
  await ctx._selectTeamColor('B1', '', '#3B82F6');
  ok('empty team list: loads it and saves the color', loaded && updates.length === 1 && updates[0][0] === 'team-b1' && alerts.length === 0);
  await ctx._selectTeamColor('ZZ', '', '#3B82F6');
  ok('a team that truly does not exist still says so', alerts.length === 1 && /Could not resolve/.test(alerts[0]));

  const modalSrc = slice('async function openStaffTeamDetailModal(team) {', "overlay.id = 'staff-team-detail-overlay';");
  ok('team modal reloads the team list when the team is missing', !!modalSrc && modalSrc.includes('if (!teamRow && window.PentaTeams && window.PentaTeams.load)') && modalSrc.includes('await window.PentaTeams.load()'));

  // ---- 2. schedule opens on today ----
  ok('strip only keeps a scroll position that was really set', html.includes("_prevStripEl.offsetParent !== null && _prevStripEl.scrollLeft > 0) ? _prevStripEl.scrollLeft : null;"));
  ok('strip still centers on the selected day otherwise', html.includes("if (strip) _calCenterStripOnActive(strip);") && html.includes("strip.querySelector('.week-day.active')"));

  // ---- 3/4. route cache ----
  const cacheSrc = slice('var _osrmMem = null;', '\nfunction _renderScheduleMapCore');
  ok('route cache found', !!cacheSrc);
  const store = {};
  let quota = 60000;  // bytes allowed for one value
  const ls = {
    getItem: (k) => (k in store ? store[k] : null),
    setItem: (k, v) => { if (v.length > quota) { const e = new Error('QuotaExceededError'); e.name = 'QuotaExceededError'; throw e; } store[k] = v; },
    removeItem: (k) => { delete store[k]; },
  };
  store.osrm_cache = 'x'.repeat(1000);  // old oversized cache
  const c2 = { localStorage: ls, setTimeout, clearTimeout, fetch: () => new Promise(() => {}), AbortController };
  vm.createContext(c2);
  vm.runInContext(cacheSrc, c2);
  const geom = () => ({ type: 'LineString', coordinates: Array.from({ length: 200 }, (_, i) => [-71.123456789 + i / 1e4, 42.987654321]) });
  c2._osrmCacheSet('osrm_M1_2026-12-18_a', geom());
  ok('old oversized cache is removed', !('osrm_cache' in store));
  ok('route is saved', !!store.osrm_cache2 && JSON.parse(store.osrm_cache2)['osrm_M1_2026-12-18_a']);
  ok('saved shape is rounded small', /-71\.12346/.test(store.osrm_cache2) && !/-71\.1234567/.test(store.osrm_cache2));
  ok('reads come from memory', c2._osrmCacheGet('osrm_M1_2026-12-18_a').coordinates.length === 200);
  for (let i = 0; i < 60; i++) c2._osrmCacheSet('k' + i, geom());
  const saved = Object.keys(JSON.parse(store.osrm_cache2));
  ok('when storage is full it trims instead of silently saving nothing', saved.length >= 5 && saved.length <= 40 && saved.includes('k59'));
  ok('cache never holds more than 40 routes', Object.keys(JSON.parse(store.osrm_cache2)).length <= 40);

  // route request gives up after 8s
  ok('route requests have an 8s limit', cacheSrc.includes('ctl.abort(); } catch(e){} }, 8000)'));
  const fetches = (html.match(/router\.project-osrm\.org\/route\/v1\/driving\/'\+routeCoords\+'\?overview=(\w+)/g) || []);
  ok('both schedule maps ask for simplified route shapes', fetches.length === 2 && fetches.every(f => f.endsWith('simplified')));
  ok('both schedule maps use the time-limited fetch', (html.match(/_osrmFetch\(osrmUrl\)/g) || []).length === 2);

  console.log(n + ' passed' + (bad ? ', ' + bad + ' FAILED' : ''));
  process.exit(bad ? 1 : 0);
})();
