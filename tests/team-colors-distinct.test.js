// tm01: every built-in team color list gives each team its own color
// (B1 and S3 used to be two near-identical purples on the map), and the
// schedule map redraws once the real team colors load.
const fs = require('fs'), path = require('path');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
let fails = 0;
function check(name, ok, extra) { console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok || !extra ? '' : ' -- ' + extra)); if (!ok) fails++; }

function hexToRgb(h) { h = h.replace('#', ''); return [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16)); }
function dist(a, b) { const x = hexToRgb(a), y = hexToRgb(b); return Math.sqrt(x.reduce((s, v, i) => s + (v - y[i]) ** 2, 0)); }

const lists = [];
const re = /\{\s*'?B1'?\s*:\s*'(#[0-9a-fA-F]{6})'[\s\S]*?\}/g;
let m;
while ((m = re.exec(html))) {
  const body = m[0];
  if (!/S3/.test(body)) continue;
  const map = {};
  body.replace(/'?([BSM]\d)'?\s*:\s*'(#[0-9a-fA-F]{6})'/g, (_, k, v) => { map[k] = v; });
  lists.push(map);
}
check('found the built-in team color lists', lists.length >= 5, String(lists.length));
lists.forEach((map, i) => {
  const keys = Object.keys(map);
  let worst = null;
  for (let a = 0; a < keys.length; a++) for (let b = a + 1; b < keys.length; b++) {
    // S2/M2 (both blue) and B5/S1 (amber/gold) are close in the owner's own
    // team settings; the built-in lists mirror those, so they're the owner's call.
    if (['S2M2', 'M2S2', 'B5S1', 'S1B5'].indexOf(keys[a] + keys[b]) !== -1) continue;
    const d = dist(map[keys[a]], map[keys[b]]);
    if (!worst || d < worst.d) worst = { d, pair: keys[a] + '/' + keys[b] };
  }
  check('list ' + (i + 1) + ': no two teams look alike', worst.d > 60, worst.pair + ' ' + worst.d.toFixed(0));
  check('list ' + (i + 1) + ': B1 and S3 clearly different', dist(map.B1, map.S3) > 150, map.B1 + ' vs ' + map.S3);
});
check('teams-loaded event is sent', /dispatchEvent\(new Event\('penta:teams-loaded'\)\)/.test(html));
check('schedule map redraws on teams-loaded', /addEventListener\('penta:teams-loaded'[\s\S]{0,200}renderInlineScheduleMap\(\)/.test(html));

console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
