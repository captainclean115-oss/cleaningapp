#!/usr/bin/env python3
"""hs01: home screen icons -- place anywhere, drag to the next page, less glitchy.

Tom (2026-12-19): dragging icons is glitchy; holding an icon at the right
edge should flip to the next home page like an iPhone; and an icon dropped
in an empty bottom row should stay there instead of snapping up next to
the others.

Why it behaved that way:
  * Each page was a packed list -- no empty spots existed, so any drop
    landed next to the other icons.
  * The "v7.7 consolidation" ran on EVERY load and merged all pages back
    into page 1 whenever everything fit, undoing any move to page 2.
  * Nothing flipped pages during a drag (scrolling is frozen while
    dragging).
  * Dropping anywhere on another icon's middle 30% made a folder, and the
    folder highlight showed on any hover, so moves often turned into
    folders or jumped around.

Now:
  * A page is a grid of cells; a cell can be empty (null). Every page
    shows at least HOME_PAGE_CAPACITY cells. Dropping on an empty cell
    puts the icon exactly there; the spot it left stays empty (other
    icons don't shift). Dropping on the side of an icon inserts it and
    closes the nearest gap after it.
  * Hold the icon at the left/right screen edge to flip pages (an empty
    page is kept at the end while dragging, iPhone-style).
  * A folder is made only when the icon is held over the middle of
    another icon's picture; that's the only time it lights up.
  * The consolidation runs once, not on every load.
"""
import sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _apply_edits import load, save, replace_once

c = load()

# ---- CSS: empty cells --------------------------------------------------
c = replace_once(c,
"""/* Dragging: hide original, show clone */
.home-app.dragging { opacity: 0; pointer-events: none; }""",
"""/* hs01: empty home cells -- same size as an icon, invisible until a drag. */
.home-empty-cell {
  display: flex; flex-direction: column; align-items: center; gap: 7px;
  user-select: none; -webkit-user-select: none;
}
.home-empty-box { width: 68px; height: 68px; border-radius: 22.37%; transition: background 0.12s; }
.home-empty-cell .home-app-label { visibility: hidden; }
#home-view.dragging .home-empty-box { outline: 1.5px dashed rgba(255,255,255,0.16); outline-offset: -1.5px; }
.home-empty-cell.drop-here .home-empty-box { background: rgba(255,255,255,0.16); outline: 2px solid rgba(255,255,255,0.55); }

/* Dragging: hide original, show clone */
.home-app.dragging { opacity: 0; pointer-events: none; }""",
"hs01 css")

# ---- state: run the old consolidation only once ------------------------
c = replace_once(c,
"""  (function _v77ConsolidateIfFits() {
    var totalSlots = 0;
    for (var pi = 0; pi < pages.length; pi++) totalSlots += pages[pi].length;
    if (totalSlots <= HOME_PAGE_CAPACITY && pages.length > 1) {
      var merged = [];
      for (var pj = 0; pj < pages.length; pj++) {
        for (var sj = 0; sj < pages[pj].length; sj++) merged.push(pages[pj][sj]);
      }
      pages = [merged, []]; // keep an empty page 1 for paging UI
    }
  })();""",
"""  (function _v77ConsolidateIfFits() {
    // hs01: once only. Running it on every load pulled icons Tom had
    // moved to page 2 back onto page 1.
    try { if (localStorage.getItem('home_v77_consolidated') === '1') return; localStorage.setItem('home_v77_consolidated', '1'); } catch (e) { return; }
    var totalSlots = 0;
    for (var pi = 0; pi < pages.length; pi++) for (var si = 0; si < pages[pi].length; si++) if (pages[pi][si]) totalSlots++;
    if (totalSlots <= HOME_PAGE_CAPACITY && pages.length > 1) {
      var merged = [];
      for (var pj = 0; pj < pages.length; pj++) {
        for (var sj = 0; sj < pages[pj].length; sj++) if (pages[pj][sj]) merged.push(pages[pj][sj]);
      }
      pages = [merged, []]; // keep an empty page 1 for paging UI
    }
  })();""",
"hs01 consolidate once")

c = replace_once(c,
"""function _homeSavePages() {
  try { localStorage.setItem('home_pages', JSON.stringify(_homeState())); } catch(e){}
}""",
"""function _homeSavePages() {
  // hs01: empty cells are null; drop the ones at the end of each page.
  var st = _homeState();
  for (var p = 0; p < st.pages.length; p++) {
    var pg = st.pages[p] || (st.pages[p] = []);
    while (pg.length && !pg[pg.length - 1]) pg.pop();
  }
  try { localStorage.setItem('home_pages', JSON.stringify(st)); } catch(e){}
}
// hs01: cell helpers. A taken icon leaves an empty cell (null) behind.
function _homeTakeSlot(pages, p, s) {
  var m = pages[p] && pages[p][s];
  if (!m) return null;
  pages[p][s] = null;
  return m;
}
// Insert at idx, then close the first gap after it on that page.
function _homeInsertShift(pages, p, idx, slot) {
  if (!pages[p]) pages[p] = [];
  var pg = pages[p];
  while (pg.length < idx) pg.push(null);
  pg.splice(idx, 0, slot);
  for (var k = idx + 1; k < pg.length; k++) { if (!pg[k]) { pg.splice(k, 1); break; } }
}
function _homePutInCell(pages, p, s, slot) {
  if (!pages[p]) pages[p] = [];
  var pg = pages[p];
  while (pg.length <= s) pg.push(null);
  if (pg[s]) _homeInsertShift(pages, p, s, slot);
  else pg[s] = slot;
}
function _homeFirstEmpty(pages, p) {
  var pg = pages[p] || [];
  for (var i = 0; i < pg.length; i++) if (!pg[i]) return i;
  return pg.length;
}
// Keep exactly one empty page at the end while editing (iPhone-style), so
// an icon can be dragged onto a new page.
function _homeEnsureTrailingEmptyPage() {
  var pages = _homeGetPages();
  var last = pages[pages.length - 1];
  var lastEmpty = last && !last.some(function(s){ return !!s; });
  if (!lastEmpty) { pages.push([]); return true; }
  return false;
}
function _homeTrimTrailingEmptyPages() {
  var pages = _homeGetPages();
  var isEmpty = function(pg){ return !pg || !pg.some(function(s){ return !!s; }); };
  // Outside edit mode: no empty pages at the end, but keep at least 2
  // pages (page dots), as before.
  while (pages.length > 2 && isEmpty(pages[pages.length - 1])) pages.pop();
}""",
"hs01 save + helpers")

c = replace_once(c,
"""    for (var s = 0; s < pages[p].length; s++) {
      var slot = pages[p][s];
      if (query.type === 'app' && slot.type === 'app'""",
"""    for (var s = 0; s < pages[p].length; s++) {
      var slot = pages[p][s];
      if (!slot) continue;  // hs01: empty cell
      if (query.type === 'app' && slot.type === 'app'""",
"hs01 find slot null")

# ---- render: no redraw mid-drag ------------------------------------------
c = replace_once(c,
"""function renderHomeScreen() {
  var greet = document.getElementById('home-greeting');""",
"""function renderHomeScreen() {
  // hs01: a badge refresh or realtime update used to redraw the home screen
  // in the middle of a drag (icons jumped / the drag broke). Wait -- the
  // drop redraws it anyway.
  if (_homeDrag) return;
  var greet = document.getElementById('home-greeting');""",
"hs01 no render mid-drag")

# ---- render: empty cells ------------------------------------------------
c = replace_once(c,
"""  pagesEl.innerHTML = pages.map(function(page, pi) {
    var tiles = page.map(function(slot, si) { return _homeRenderSlot(slot, pi, si); }).join('');
    return '<div class="home-page" data-page-idx="' + pi + '"><div class="home-grid">' + tiles + '</div></div>';
  }).join('');
  dotsEl.innerHTML = pages.map(function(_, pi) {
    return '<div class="home-page-dot' + (pi === 0 ? ' active' : '') + '" data-dot="' + pi + '"></div>';
  }).join('');

  _homeWireScroll();""",
"""  // hs01: every page is a grid of cells; empty cells hold their spot so
  // an icon can sit anywhere, not just packed at the top.
  var _keepLeft = pagesEl.scrollLeft;
  pagesEl.innerHTML = pages.map(function(page, pi) {
    var n = Math.max(HOME_PAGE_CAPACITY, page.length), tiles = '';
    for (var si = 0; si < n; si++) {
      var slot = page[si];
      var html = slot ? _homeRenderSlot(slot, pi, si) : '';
      tiles += html || _homeEmptyCellHtml(pi, si);
    }
    return '<div class="home-page" data-page-idx="' + pi + '"><div class="home-grid">' + tiles + '</div></div>';
  }).join('');
  var _curPage = pagesEl.clientWidth ? Math.round(_keepLeft / pagesEl.clientWidth) : 0;
  if (_curPage > pages.length - 1) _curPage = Math.max(0, pages.length - 1);
  dotsEl.innerHTML = pages.map(function(_, pi) {
    return '<div class="home-page-dot' + (pi === _curPage ? ' active' : '') + '" data-dot="' + pi + '"></div>';
  }).join('');
  if (_keepLeft) pagesEl.scrollLeft = _keepLeft;

  _homeWireScroll();""",
"hs01 render cells")

c = replace_once(c,
"""function _homeEscAttr(s) { return String(s).replace(/"/g,'&quot;').replace(/</g,'&lt;'); }""",
"""function _homeEscAttr(s) { return String(s).replace(/"/g,'&quot;').replace(/</g,'&lt;'); }
function _homeEmptyCellHtml(pageIdx, slotIdx) {
  return '<div class="home-empty-cell" data-page="' + pageIdx + '" data-slot-idx="' + slotIdx + '">'
    + '<div class="home-empty-box"></div><div class="home-app-label">&nbsp;</div></div>';
}""",
"hs01 empty cell html")

# ---- edit mode exit: tidy pages -----------------------------------------
c = replace_once(c,
"""  if (hv) hv.classList.remove('edit-mode');
  // Drop any live drag
  if (_homeDrag) _homeFinishDrag(false);
}""",
"""  if (hv) hv.classList.remove('edit-mode');
  // Drop any live drag
  if (_homeDrag) _homeFinishDrag(false);
  // hs01: drop the spare empty page added for dragging.
  var _before = _homeGetPages().length;
  _homeTrimTrailingEmptyPages();
  if (_homeGetPages().length !== _before) { _homeSavePages(); renderHomeScreen(); }
}
// hs01: before a drag, make sure there's an empty page at the end to drag
// onto. Adds it to the page WITHOUT redrawing -- removing the pressed icon
// mid-touch breaks the drag on iPhone.
function _homePrepPagesForDrag(tile) {
  if (!_homeEnsureTrailingEmptyPage()) return tile;
  var pages = _homeGetPages(), pi = pages.length - 1;
  var wrap = document.getElementById('home-pages-wrap');
  var dots = document.getElementById('home-page-dots');
  if (wrap) {
    var cells = '';
    for (var si = 0; si < HOME_PAGE_CAPACITY; si++) cells += _homeEmptyCellHtml(pi, si);
    wrap.insertAdjacentHTML('beforeend', '<div class="home-page" data-page-idx="' + pi + '"><div class="home-grid">' + cells + '</div></div>');
  }
  if (dots) dots.insertAdjacentHTML('beforeend', '<div class="home-page-dot" data-dot="' + pi + '"></div>');
  return tile;
}""",
"hs01 exit edit tidy")

c = replace_once(c,
"""function _homeStartDrag(tile, startX, startY) {
  if (_homeDrag) return;
  var rect = tile.getBoundingClientRect();""",
"""function _homeStartDrag(tile, startX, startY) {
  if (_homeDrag) return;
  _homePrepPagesForDrag(tile);  // hs01
  var rect = tile.getBoundingClientRect();""",
"hs01 drag start prep")

c = replace_once(c,
"""function _homeStartDockDrag(btn, startX, startY) {
  if (_homeDrag) return;
  var appId = btn.getAttribute('data-dock-id');""",
"""function _homeStartDockDrag(btn, startX, startY) {
  if (_homeDrag) return;
  _homePrepPagesForDrag(null);  // hs01
  var appId = btn.getAttribute('data-dock-id');""",
"hs01 dock drag start prep")

# ---- drag move: hover detection, empty cells, edge paging ---------------
old_move_start = c.index("function _homeOnDragMove(e) {")
old_move_end = c.index("function _homeOnDragEnd() {", old_move_start)
c = c[:old_move_start] + """function _homeOnDragMove(e) {
  if (!_homeDrag) return;
  e.preventDefault();
  var x = e.clientX, y = e.clientY;
  _homeDrag.lastX = x; _homeDrag.lastY = y;
  _homeDrag.clone.style.left = x + 'px';
  _homeDrag.clone.style.top = y + 'px';
  _homeUpdateHover(x, y);
  _homeEdgePaging(x);
}

// hs01: what is under the finger -- a dock button, an icon (and whether
// the finger is over the middle of its picture = make a folder), or an
// empty cell.
function _homeUpdateHover(x, y) {
  var d = _homeDrag;
  if (!d) return;
  d.clone.style.display = 'none';
  var under = document.elementFromPoint(x, y);
  d.clone.style.display = '';
  var hoverTile = under && under.closest ? under.closest('.home-app') : null;
  var hoverEmpty = under && under.closest ? under.closest('.home-empty-cell') : null;
  var hoverDockBtn = under && under.closest ? under.closest('.bottom-nav .nav-btn[data-dock-id]') : null;
  var overDockArea = !!(under && under.closest && under.closest('.bottom-nav'));
  if (hoverTile && !hoverTile.closest('#home-pages-wrap')) hoverTile = null;  // folder sheet etc.

  document.querySelectorAll('.home-app.folder-target').forEach(function(n){ n.classList.remove('folder-target'); });
  document.querySelectorAll('.home-empty-cell.drop-here').forEach(function(n){ n.classList.remove('drop-here'); });
  document.querySelectorAll('.bottom-nav .nav-btn.drop-target').forEach(function(n){ n.classList.remove('drop-target'); });

  d.overDockArea = overDockArea;
  d.hoverDockBtn = null; d.hover = null; d.hoverEmpty = null; d.onto = false;

  if (hoverDockBtn && hoverDockBtn !== d.tile) {
    hoverDockBtn.classList.add('drop-target');
    d.hoverDockBtn = hoverDockBtn;
  } else if (hoverTile && hoverTile !== d.tile) {
    if (hoverTile.getAttribute('data-fixed') !== '1') {
      d.hover = hoverTile;
      // Folder only when held over the middle of the other icon's picture.
      var icon = hoverTile.querySelector('.home-app-icon');
      var r = (icon || hoverTile).getBoundingClientRect();
      var rx = (x - r.left) / (r.width || 1), ry = (y - r.top) / (r.height || 1);
      d.onto = rx >= 0.2 && rx <= 0.8 && ry >= 0.15 && ry <= 0.85;
      if (d.onto) hoverTile.classList.add('folder-target');
    }
  } else if (hoverEmpty) {
    d.hoverEmpty = hoverEmpty;
    hoverEmpty.classList.add('drop-here');
  }
}

// hs01: hold the icon at the left/right edge to flip pages.
function _homeEdgePaging(x) {
  var d = _homeDrag;
  if (!d) return;
  var W = window.innerWidth || document.documentElement.clientWidth, EDGE = 30;
  var dir = d.overDockArea ? 0 : (x > W - EDGE ? 1 : (x < EDGE ? -1 : 0));
  if (dir === d.edgeDir) return;
  clearTimeout(d.edgeTimer);
  d.edgeDir = dir;
  if (!dir) return;
  var flip = function() {
    if (!_homeDrag || _homeDrag.edgeDir !== dir) return;
    _homeFlipPage(dir);
    _homeDrag.edgeTimer = setTimeout(flip, 900);  // keep holding = keep flipping
  };
  d.edgeTimer = setTimeout(flip, 450);
}
function _homeFlipPage(dir) {
  var wrap = document.getElementById('home-pages-wrap');
  if (!wrap) return;
  var n = wrap.querySelectorAll('.home-page').length;
  var cur = _homeCurrentPageIdx();
  var next = Math.max(0, Math.min(n - 1, cur + dir));
  if (next === cur) return;
  var left = next * wrap.clientWidth;
  try { wrap.scrollTo({ left: left, behavior: 'smooth' }); } catch (e) { wrap.scrollLeft = left; }
  var dots = document.getElementById('home-page-dots');
  if (dots) dots.querySelectorAll('.home-page-dot').forEach(function(dd, i){ dd.classList.toggle('active', i === next); });
  if (navigator.vibrate) { try { navigator.vibrate(10); } catch (e) {} }
  // Re-check what's under the finger once the page has moved.
  setTimeout(function(){ if (_homeDrag && _homeDrag.lastX != null) _homeUpdateHover(_homeDrag.lastX, _homeDrag.lastY); }, 380);
}

""" + c[old_move_end:]

# ---- drag end: use cells ------------------------------------------------
c = replace_once(c,
"""  var d = _homeDrag;
  _homeDrag = null;
  document.querySelectorAll('.home-app.folder-target').forEach(function(n){ n.classList.remove('folder-target'); });""",
"""  var d = _homeDrag;
  // hs01: the page may have flipped since the last move -- look again.
  if (commit && d.lastX != null) { try { _homeUpdateHover(d.lastX, d.lastY); } catch (e) {} }
  clearTimeout(d.edgeTimer);
  _homeDrag = null;
  document.querySelectorAll('.home-empty-cell.drop-here').forEach(function(n){ n.classList.remove('drop-here'); });
  document.querySelectorAll('.home-app.folder-target').forEach(function(n){ n.classList.remove('folder-target'); });""",
"hs01 finish rehover")

c = replace_once(c,
"""  if (commit && d.source === 'dock' && !d.overDockArea) {
    _dockRemoveToGrid(d.appId, d.hover);""",
"""  if (commit && d.source === 'dock' && !d.overDockArea) {
    _dockRemoveToGrid(d.appId, d.hover, d.hoverEmpty);""",
"hs01 dock to grid cell")

c = replace_once(c,
"""  if (commit && d.hover) {
    var targetPage = parseInt(d.hover.getAttribute('data-page'));
    var targetSlot = parseInt(d.hover.getAttribute('data-slot-idx'));
    var targetType = d.hover.getAttribute('data-slot-type');

    // Use the drop pointer's position relative to the target to decide
    // before/after insert. A drop near the centre of a target (inside 30%
    // of its width) is treated as "onto" → folder creation. Left edge =
    // insert BEFORE target. Right edge = insert AFTER target. This is
    // what gives the freedom to move icons anywhere, not just swap in-row.
    var rect = d.hover.getBoundingClientRect();
    var cx = (d.lastX != null) ? d.lastX : (rect.left + rect.width/2);
    var relX = (cx - rect.left) / rect.width; // 0..1
    var ontoTarget = relX >= 0.35 && relX <= 0.65;
""",
"""  if (commit && d.hoverEmpty) {
    // hs01: dropped on an empty cell -- the icon goes exactly there.
    _homeMoveSlotToCell(d.fromPage, d.fromSlot,
      parseInt(d.hoverEmpty.getAttribute('data-page')), parseInt(d.hoverEmpty.getAttribute('data-slot-idx')));
  } else if (commit && d.hover) {
    var targetPage = parseInt(d.hover.getAttribute('data-page'));
    var targetSlot = parseInt(d.hover.getAttribute('data-slot-idx'));
    var targetType = d.hover.getAttribute('data-slot-type');

    // hs01: folder only when held over the middle of the other icon's
    // picture (d.onto, set while moving). Otherwise insert before/after
    // it depending on which half the finger is on.
    var rect = d.hover.getBoundingClientRect();
    var cx = (d.lastX != null) ? d.lastX : (rect.left + rect.width/2);
    var relX = (cx - rect.left) / rect.width; // 0..1
    var ontoTarget = !!d.onto;
""",
"hs01 finish cells")

c = replace_once(c,
"""  } else if (commit && !d.hover) {
    // Dropped in empty grid area — append the icon to the end of the
    // currently visible page so Tom can move an icon "away from the
    // others" instead of only inserting between existing tiles.
    _homeMoveSlotToEndOfVisiblePage(d.fromPage, d.fromSlot);
  }""",
"""  } else if (commit && !d.hover) {
    // hs01: dropped between cells -- nearest empty cell on this page.
    _homeMoveSlotToNearestEmpty(d.fromPage, d.fromSlot, d.lastX, d.lastY);
  }""",
"hs01 finish nearest")

# ---- mutation helpers ----------------------------------------------------
c = replace_once(c,
"""    var slot = state.pages[fromPage][fromSlot];
    if (slot.type === 'app' && slot.id === appId) {
      state.pages[fromPage].splice(fromSlot, 1);
    }""",
"""    var slot = state.pages[fromPage][fromSlot];
    if (slot.type === 'app' && slot.id === appId) {
      state.pages[fromPage][fromSlot] = null;  // hs01: leave the spot empty
    }""",
"hs01 dock add leaves gap")

c = replace_once(c,
"""    var bumped = state.dock.pop();
    if (state.pages[0]) state.pages[0].push({ type:'app', id: bumped });""",
"""    var bumped = state.dock.pop();
    if (state.pages[0]) _homePutInCell(state.pages, 0, _homeFirstEmpty(state.pages, 0), { type:'app', id: bumped });""",
"hs01 dock bump to gap")

c = replace_once(c,
"""function _dockRemoveToGrid(appId, hoverTile) {
  var state = _homeState();
  var idx = state.dock.indexOf(appId);
  if (idx < 0) return;
  state.dock.splice(idx, 1);
  // Decide where to put it on the grid
  var pageIdx = _homeCurrentPageIdx();
  if (!state.pages[pageIdx]) state.pages[pageIdx] = [];
  if (hoverTile) {
    var hp = parseInt(hoverTile.getAttribute('data-page'));
    var hs = parseInt(hoverTile.getAttribute('data-slot-idx'));
    if (!isNaN(hp) && !isNaN(hs) && state.pages[hp]) {
      state.pages[hp].splice(hs, 0, { type:'app', id: appId });
      _homeSavePages();
      return;
    }
  }
  state.pages[pageIdx].push({ type:'app', id: appId });
  _homeSavePages();
}""",
"""function _dockRemoveToGrid(appId, hoverTile, hoverEmpty) {
  var state = _homeState();
  var idx = state.dock.indexOf(appId);
  if (idx < 0) return;
  state.dock.splice(idx, 1);
  var slot = { type:'app', id: appId };
  // hs01: exact empty cell, else in front of the hovered icon, else the
  // first empty cell on the visible page.
  var cellEl = hoverEmpty || hoverTile;
  if (cellEl) {
    var hp = parseInt(cellEl.getAttribute('data-page'));
    var hs = parseInt(cellEl.getAttribute('data-slot-idx'));
    if (!isNaN(hp) && !isNaN(hs)) {
      if (hoverEmpty) _homePutInCell(state.pages, hp, hs, slot);
      else _homeInsertShift(state.pages, hp, hs, slot);
      _homeSavePages();
      return;
    }
  }
  var pageIdx = _homeCurrentPageIdx();
  _homePutInCell(state.pages, pageIdx, _homeFirstEmpty(state.pages, pageIdx), slot);
  _homeSavePages();
}""",
"hs01 dock remove to cell")

c = replace_once(c,
"""function _homeMoveSlotToEndOfVisiblePage(fromPage, fromSlot) {
  var pages = _homeGetPages();
  if (!pages[fromPage]) return;
  var moved = pages[fromPage].splice(fromSlot, 1)[0];
  if (!moved) return;
  var dest = _homeCurrentPageIdx();
  if (!pages[dest]) pages[dest] = [];
  pages[dest].push(moved);
  _homeSavePages();
}

function _homeMoveSlot(fromPage, fromSlot, toPage, toSlot) {
  return _homeMoveSlotAt(fromPage, fromSlot, toPage, toSlot, false);
}
function _homeMoveSlotAt(fromPage, fromSlot, toPage, toSlot, insertAfter) {
  var pages = _homeGetPages();
  if (!pages[fromPage] || !pages[toPage]) return;
  var moved = pages[fromPage].splice(fromSlot, 1)[0];
  if (!moved) return;
  if (fromPage === toPage && fromSlot < toSlot) toSlot--;
  if (insertAfter) toSlot++;
  // Clamp
  if (toSlot < 0) toSlot = 0;
  if (toSlot > pages[toPage].length) toSlot = pages[toPage].length;
  pages[toPage].splice(toSlot, 0, moved);
  _homeSavePages();
}""",
"""function _homeMoveSlotToEndOfVisiblePage(fromPage, fromSlot) {
  var pages = _homeGetPages();
  var moved = _homeTakeSlot(pages, fromPage, fromSlot);
  if (!moved) return;
  var dest = _homeCurrentPageIdx();
  _homePutInCell(pages, dest, _homeFirstEmpty(pages, dest), moved);
  _homeSavePages();
}
// hs01: drop on an exact empty cell. Nothing else moves.
function _homeMoveSlotToCell(fromPage, fromSlot, toPage, toSlot) {
  if (fromPage === toPage && fromSlot === toSlot) return;
  var pages = _homeGetPages();
  var moved = _homeTakeSlot(pages, fromPage, fromSlot);
  if (!moved) return;
  _homePutInCell(pages, toPage, toSlot, moved);
  _homeSavePages();
}
// hs01: dropped between cells -- the empty cell nearest the finger on the
// visible page (or the end of that page if it's full).
function _homeMoveSlotToNearestEmpty(fromPage, fromSlot, x, y) {
  var dest = _homeCurrentPageIdx();
  var best = null, bestD = Infinity;
  if (x != null) {
    document.querySelectorAll('#home-pages-wrap .home-page[data-page-idx="' + dest + '"] .home-empty-cell').forEach(function(el) {
      var r = el.getBoundingClientRect();
      var dx = r.left + r.width / 2 - x, dy = r.top + r.height / 2 - y, dd = dx * dx + dy * dy;
      if (dd < bestD) { bestD = dd; best = el; }
    });
  }
  if (best) return _homeMoveSlotToCell(fromPage, fromSlot, dest, parseInt(best.getAttribute('data-slot-idx')));
  return _homeMoveSlotToEndOfVisiblePage(fromPage, fromSlot);
}

function _homeMoveSlot(fromPage, fromSlot, toPage, toSlot) {
  return _homeMoveSlotAt(fromPage, fromSlot, toPage, toSlot, false);
}
// hs01: insert next to an icon. The spot it left stays empty; the icons
// after the drop point shift over into the nearest gap.
function _homeMoveSlotAt(fromPage, fromSlot, toPage, toSlot, insertAfter) {
  var pages = _homeGetPages();
  if (!pages[fromPage]) return;
  var moved = _homeTakeSlot(pages, fromPage, fromSlot);
  if (!moved) return;
  if (insertAfter) toSlot++;
  if (toSlot < 0) toSlot = 0;
  _homeInsertShift(pages, toPage, toSlot, moved);
  _homeSavePages();
}""",
"hs01 move helpers")

c = replace_once(c,
"""  var folder = { type: 'folder', name: name, apps: [target.id, moved.id] };
  pages[toPage][toSlot] = folder;
  // Remove the source
  pages[fromPage].splice(fromSlot, 1);""",
"""  var folder = { type: 'folder', name: name, apps: [target.id, moved.id] };
  pages[toPage][toSlot] = folder;
  // Remove the source (hs01: its spot stays empty)
  pages[fromPage][fromSlot] = null;""",
"hs01 folder create gap")

c = replace_once(c,
"""  if (target.apps.indexOf(moved.id) < 0) target.apps.push(moved.id);
  pages[fromPage].splice(fromSlot, 1);""",
"""  if (target.apps.indexOf(moved.id) < 0) target.apps.push(moved.id);
  pages[fromPage][fromSlot] = null;  // hs01""",
"hs01 folder drop gap")

# ---- iPhone: stop Safari scrolling mid-drag; a cancelled touch is not a drop
c = replace_once(c,
"""  document.addEventListener('pointermove', _homeOnDragMove, { passive: false });
  document.addEventListener('pointerup', _homeOnDragEnd);
  document.addEventListener('pointercancel', _homeOnDragEnd);
}

function _homeRenderSlot(slot, pageIdx, slotIdx) {""",
"""  document.addEventListener('pointermove', _homeOnDragMove, { passive: false });
  document.addEventListener('pointerup', _homeOnDragEnd);
  document.addEventListener('pointercancel', _homeOnDragCancel);
}

function _homeRenderSlot(slot, pageIdx, slotIdx) {""",
"hs01 dock drag cancel")

c = replace_once(c,
"""  document.addEventListener('pointermove', _homeOnDragMove, { passive: false });
  document.addEventListener('pointerup', _homeOnDragEnd);
  document.addEventListener('pointercancel', _homeOnDragEnd);
}

function _homeOnDragMove(e) {""",
"""  document.addEventListener('pointermove', _homeOnDragMove, { passive: false });
  document.addEventListener('pointerup', _homeOnDragEnd);
  document.addEventListener('pointercancel', _homeOnDragCancel);
}

function _homeOnDragMove(e) {""",
"hs01 tile drag cancel")

c = replace_once(c,
"""function _homeOnDragEnd() {
  _homeFinishDrag(true);
}""",
"""function _homeOnDragEnd() {
  _homeFinishDrag(true);
}
// hs01: Safari cancels the touch when it decides to scroll; that used to
// count as a drop and put the icon wherever the finger happened to be.
// Now a cancelled touch puts the icon back.
function _homeOnDragCancel() {
  _homeFinishDrag(false);
}
// hs01: while an icon is held, stop Safari from scrolling the page (that
// scroll is what cancelled the touch and made drags jumpy).
document.addEventListener('touchmove', function(e) {
  if (_homeDrag) { try { e.preventDefault(); } catch (err) {} }
}, { passive: false });""",
"hs01 touch guard")

c = replace_once(c,
"""  document.removeEventListener('pointerup', _homeOnDragEnd);
  document.removeEventListener('pointercancel', _homeOnDragEnd);""",
"""  document.removeEventListener('pointerup', _homeOnDragEnd);
  document.removeEventListener('pointercancel', _homeOnDragCancel);""",
"hs01 remove cancel listener")

save(c)
print("hs01 applied")
