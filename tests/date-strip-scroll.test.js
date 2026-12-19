// Tom 2026-12-14: dragging the board's date strip jumped back to today on
// release -- the day-swipe handler treated the drag as a swipe.
const fs = require('fs'); const path = require('path'); const assert = require('assert'); const vm = require('vm');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
let n = 0; const ok = (name, cond) => { assert(cond, name); n++; console.log('  ok  ' + name); };

const s = html.indexOf('// Swipe to change date in schedule\n(function() {');
const e = html.indexOf('})();', s) + 5;
const listeners = {}; let moves = [];
const mkEl = (opts) => Object.assign({ nodeType: 1, style: {}, scrollWidth: 300, clientWidth: 300, parentNode: null,
  closest(sel) { return (opts.inStrip && /week-strip/.test(sel)) ? {} : null; } }, opts);
const body = { nodeType: 1, style: {} };
const ctx = {
  document: { body, addEventListener: (t, f) => { listeners[t] = f; },
    getElementById: (id) => id === 'cal-nav-swipe' ? {} : id === 'cal-view' ? { classList: { contains: () => true } } : null },
  window: { getComputedStyle: (el) => ({ overflowX: el._ox || 'visible' }) },
  calMove: (d) => moves.push(d)
};
vm.createContext(ctx); vm.runInContext(html.slice(s, e), ctx);
const drag = (target, dx) => {
  listeners.touchstart({ target, touches: [{ clientX: 200, clientY: 100 }] });
  listeners.touchend({ target, changedTouches: [{ clientX: 200 + dx, clientY: 105 }] });
};

const stripDay = mkEl({ inStrip: true, parentNode: body });
moves = []; drag(stripDay, -150);
ok('dragging the date strip does not change the day', moves.length === 0);

const cssScroller = mkEl({ _ox: 'auto', scrollWidth: 900, clientWidth: 390, parentNode: body });
const inside = mkEl({ parentNode: cssScroller });
moves = []; drag(inside, 150);
ok('any CSS horizontal scroller is left alone', moves.length === 0);

const boardCard = mkEl({ parentNode: body });
moves = []; drag(boardCard, -150);
ok('a real swipe on the board still goes to the next day', moves.length === 1 && moves[0] === 1);
moves = []; drag(boardCard, 150);
ok('and the previous day the other way', moves.length === 1 && moves[0] === -1);

ok('same-day redraw keeps the strip even without the timeline', html.includes("var _keepStripScroll = (window._calLastRenderedDay === dateKey(calDate) && _prevStripEl && _prevStripEl.offsetParent !== null && _prevStripEl.scrollLeft > 0)"));
ok('strip only re-centres on a new day', html.includes("var strip = _keepStripScroll === null ? document.getElementById('cal-week-strip') : null;"));
console.log(n + ' passed');
