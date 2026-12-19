#!/usr/bin/env python3
"""ep02 -- employee portal: less clutter, bigger text.

Tom (from the phone): the team badge + date row under "Good morning" repeats
what the schedule already shows ("YOUR TEAM · B1" and the date bar), the
greeting should be centered, ☰ goes top-left like other apps, 🏠 far right
and bigger, text bigger across the employee side, and the "Forms will be
available here soon" note must not show up on the home screen.

Run from the repo root:  python3 tools/edit_ep02_portal_declutter.py
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _apply_edits import load, save, replace_once  # noqa: E402

c = load()

# ── 1. Header markup: [☰]  greeting (centered)  [🏠]; badge/date row hidden ──
c = replace_once(c, """  <div class="portal-header">
    <div style="display:flex;align-items:flex-start;justify-content:space-between">
      <div>
        <div class="portal-greeting" id="portal-greeting">Good morning!</div>
        <div class="portal-team">
          <span class="team-badge" id="team-badge"></span>
          <!-- ep01: tap the date to pick a day (opens the schedule's
               month picker). Still a <span> pill, with role=button. -->
          <span id="portal-date" class="ep-tappable" role="button" tabindex="0" onclick="empSchedOpenPicker()" style="display:inline-block;background:rgba(108,143,255,0.10);border:1px solid rgba(108,143,255,0.30);border-radius:999px;padding:5px 14px;color:var(--text);font-family:inherit;font-size:13px;font-weight:600;line-height:1.2"></span>
        </div>
      </div>
      <div style="display:flex;gap:6px;align-items:center;flex-wrap:nowrap;justify-content:flex-end">
        <!-- ep01: 🏠 lives on the greeting row (shown only on sub-pages). -->
        <button type="button" class="portal-home-btn" onclick="portalGoHome()" aria-label="Home">🏠</button>
        <!-- Share button removed 2026-04-19 — the Content tile in the icon
             grid is the single entry point now. Visible "Log out" button
             replaced by a hamburger menu (employee portal polish) -- Log
             out lives inside that menu now, reachable from every screen. -->
        <button type="button" onclick="openPortalMenu()" aria-label="Menu" style="background:var(--surface2);border:1px solid var(--border);color:var(--text);width:44px;height:44px;min-width:44px;min-height:44px;border-radius:12px;cursor:pointer;display:flex;align-items:center;justify-content:center;padding:0">
          <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="18" x2="21" y2="18"/></svg>
        </button>
      </div>
    </div>
  </div>""", """  <div class="portal-header">
    <!-- ep02: one row -- ☰ top-left (like other apps), greeting centered,
         🏠 far right (only clickable on sub-pages; it keeps its space on
         the home screen so the greeting stays centered). -->
    <div class="ep-header-row">
      <!-- Share button removed 2026-04-19 — the Content tile in the icon
           grid is the single entry point now. Visible "Log out" button
           replaced by a hamburger menu (employee portal polish) -- Log
           out lives inside that menu now, reachable from every screen. -->
      <button type="button" class="ep-menu-btn" onclick="openPortalMenu()" aria-label="Menu">
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="18" x2="21" y2="18"/></svg>
      </button>
      <div class="portal-greeting" id="portal-greeting">Good morning!</div>
      <button type="button" class="portal-home-btn" onclick="portalGoHome()" aria-label="Home">🏠</button>
    </div>
    <!-- ep02: team badge + date row removed from view (the schedule already
         shows "YOUR TEAM · B1" and the date bar). The elements stay in the
         page, hidden, because several code paths still write to them. -->
    <div class="portal-team" style="display:none" aria-hidden="true">
      <span class="team-badge" id="team-badge"></span>
      <span id="portal-date" class="ep-tappable" role="button" tabindex="0" onclick="empSchedOpenPicker()"></span>
    </div>
  </div>""", "header markup")

# ── 2. CSS: header row, bigger home/menu, bigger text, no stray coming-soon ──
c = replace_once(c, """body.in-portal .portal-greeting { font-size: 20px; margin-bottom: 4px; }
/* ep01: the portal's 🏠 sits on the greeting row next to ☰ instead of
   floating on its own row. */
.portal-header .portal-home-btn {
  position: static;
  width: 44px; height: 44px; min-width: 44px;
  border-radius: 12px;
  background: var(--surface2);
  border: 1px solid var(--border);
  color: var(--text);
  font-size: 20px;
}""", """/* ep02: [☰]  greeting (centered)  [🏠] */
.ep-header-row { display: flex; align-items: center; gap: 10px; }
.ep-header-row .portal-greeting {
  flex: 1 1 auto; min-width: 0;
  text-align: center;
  font-size: 23px; line-height: 1.25; margin: 0;
}
.ep-menu-btn, .portal-header .portal-home-btn {
  flex: 0 0 auto;
  width: 52px; height: 52px; min-width: 52px; min-height: 52px;
  border-radius: 14px;
  background: var(--surface2);
  border: 1px solid var(--border);
  color: var(--text);
  cursor: pointer; padding: 0;
  display: inline-flex; align-items: center; justify-content: center;
  -webkit-tap-highlight-color: transparent;
}
.portal-header .portal-home-btn {
  position: static;
  font-size: 30px; line-height: 1;
  display: inline-flex !important;
  visibility: hidden;          /* home screen: keeps its space, not tappable */
}
#portal-screen.in-subpage .portal-header .portal-home-btn { visibility: visible; }
/* ep02: bigger text across the employee screens. zoom scales inline px
   sizes too (most of the portal's text is inline-styled). Chat is left
   out because its height is tied to the screen; it gets bigger fonts
   directly below. */
body.in-portal #portal-home,
body.in-portal #tab-schedule,
body.in-portal #tab-hours,
body.in-portal #tab-forms,
body.in-portal #tab-rewards,
body.in-portal #tab-schedule-comingsoon,
body.in-portal #tab-forms-comingsoon,
body.in-portal #tab-content-comingsoon { zoom: 1.12; }
body.in-portal #tab-chat #emp-chat-title { font-size: 18px !important; }
body.in-portal #tab-chat #emp-chat-sub { font-size: 14px !important; }
body.in-portal #tab-chat .conv-bubble { font-size: 16px; }
body.in-portal #tab-chat #emp-chat-input { font-size: 16px !important; }
body.in-portal #tab-chat button { font-size: 15px !important; }
/* ep02: "coming soon" notes belong to their sub-page only -- never on the
   home screen. */
#portal-screen:not(.in-subpage) #tab-schedule-comingsoon,
#portal-screen:not(.in-subpage) #tab-forms-comingsoon,
#portal-screen:not(.in-subpage) #tab-content-comingsoon { display: none !important; }""", "css header + text size")

# ── 3. JS: going home also hides any coming-soon note ──
c = replace_once(c, """  if (tab === 'home') {
    if (screen) screen.classList.remove('in-subpage');
    currentTab = 'home';""", """  if (tab === 'home') {
    if (screen) screen.classList.remove('in-subpage');
    // ep02: a "coming soon" note (Forms/Content) must not stay on the
    // home screen after going back.
    try {
      PORTAL_TABS_COMING_SOON.concat(['schedule', 'forms', 'content']).forEach(function (t) {
        var cs = document.getElementById('tab-' + t + '-comingsoon');
        if (cs) cs.style.display = 'none';
      });
    } catch (e) {}
    currentTab = 'home';""", "home hides coming soon")

save(c)
print("ep02 applied")
