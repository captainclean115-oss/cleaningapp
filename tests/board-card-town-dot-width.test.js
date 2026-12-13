// Tom 2026-12-13: board cards always show the town, the pref dot is
// pinned bottom-left, and card width matches the time scale.
const fs = require('fs'); const path = require('path'); const assert = require('assert');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const i = html.indexOf('// Job blocks\n        row.jobs.forEach(function(j) {');
assert(i > 0, 'board block loop');
const blk = html.slice(i, html.indexOf("bodyHtml += '</div>'; // end team row", i));
let n = 0; const ok = (name, cond) => { assert(cond, name); n++; console.log('  ok  ' + name); };
ok('town not hidden on narrow cards', blk.includes("+(city?'<div class=\"sqjob-city\"") && !blk.includes('blockW>80'));
ok('pref dot pinned to bottom-left', /class="card-pref-sched" style="position:absolute;left:6px;[^"]*bottom:3px/.test(blk));
ok('width is duration x 1.5px/min, 24px floor', blk.includes('blockW = Math.max(durM * PX_PER_MIN, 24);'));
ok('board scale still 1.5px/min', html.includes('var PX_PER_MIN = 1.5;'));
ok('end label uses same duration as width', blk.includes('var endM = startM !== null ? startM + durM : null;'));
ok('time line clips in narrow cards', blk.includes('class="sqjob-time" style="font-size:11px;color:\'+(isCancelled?\'var(--muted)\':omsMutedColor)+\';white-space:nowrap;overflow:hidden;'));
console.log(n + ' passed');
