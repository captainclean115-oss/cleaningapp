// Tom 2026-12-29: Teams showed default teams, then ~5s later jumped to the
// saved ones, and a tap during the jump marked the wrong person off.
const fs = require('fs'); const path = require('path'); const assert = require('assert');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const open = html.slice(html.indexOf('async function openTeamManager('), html.indexOf('function closeTeamManager('));
const rs = html.indexOf('async function renderTeamManager('); const render = html.slice(rs, html.indexOf("document.getElementById('team-mgr-content').innerHTML = html;", rs) + 80);
let n = 0; const ok = (name, cond) => { assert(cond, name); n++; console.log('  ok  ' + name); };
ok('opening shows Loading instead of old/default teams', open.indexOf('Loading teams') > 0 && open.indexOf('Loading teams') < open.indexOf('renderTeamManager();'));
ok('every render takes a number', render.includes('var _tmGen = window._tmgrRenderGen = (window._tmgrRenderGen || 0) + 1;'));
ok('only the newest render paints', render.includes("if (_tmGen === window._tmgrRenderGen) document.getElementById('team-mgr-content').innerHTML = html;"));
ok('saved teams are loaded before painting', render.indexOf('PentaAssignments.ready()') > 0 && render.indexOf('PentaAssignments.ready()') < render.indexOf('_tmGen === window._tmgrRenderGen'));
ok('vehicle lookup waits at most 1.5s', render.includes('setTimeout(function () { r(false); }, 1500)'));
ok('vehicles fill in when they arrive', render.includes('_pend.p.then(function () {'));
ok('the slow Geotab call is no longer awaited directly', !/_gpsDevices = await _geotabCall/.test(render));
// Newest-render-wins, simulated: an older slow render must not overwrite a newer one.
(async () => {
  let painted = []; let gen = 0;
  async function r(label, delay) { const my = ++gen; await new Promise((x) => setTimeout(x, delay)); if (my !== gen) return; painted.push(label); }
  await Promise.all([r('old defaults', 60), r('saved teams', 10)]);
  ok('a slow older render cannot paint over the newer one', painted.length === 1 && painted[0] === 'saved teams');
  console.log(n + ' passed');
})();
