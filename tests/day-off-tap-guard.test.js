// Tom 2026-12-14: staff showing a day off he didn't set (ghost tap on the
// Day Off reason sheet). Tom 2026-12-28: the guard ate real taps ("hit it
// 3x"), and the Undo popup must go. Also: team-hours times on iPhone.
const fs = require('fs'); const path = require('path'); const assert = require('assert');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
let n = 0; const ok = (name, cond) => { assert(cond, name); n++; console.log('  ok  ' + name); };

ok('only an unpressed click right after open is ignored', html.includes('if (!btn._pressed && Date.now() - _openedAt < DAY_OFF_TAP_GUARD_MS) return;') && /var DAY_OFF_TAP_GUARD_MS = 400;/.test(html));
ok('a real press on the reason arms it', html.includes("btn.addEventListener('pointerdown', function() { btn._pressed = true; });") && html.includes("btn.addEventListener('touchstart', function() { btn._pressed = true; }, { passive: true });"));
ok('no Undo popup after marking off', !html.includes('_showUndoToast') && !html.includes('_undoDayOff') && !html.includes('penta-undo-toast'));
for (const id of ['team-hours-start', 'team-hours-end', 'team-hours-lunch']) {
  const i = html.indexOf('id="' + id + '"'); const tag = html.slice(i, html.indexOf('>', i));
  ok(id + ' marks edited on change and focus (iPhone time wheel)', tag.includes("onchange=\"document.getElementById('team-hours-overlay').dataset.userEdited='true'\"") && tag.includes("onfocus=\"document.getElementById('team-hours-overlay').dataset.userEdited='true'\""));
}
console.log(n + ' passed');
