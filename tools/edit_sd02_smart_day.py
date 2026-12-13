#!/usr/bin/env python3
"""Smart Day (Tom 2026-12-13): button between the schedule board and the
map; plans a better version of the day (tools/smart_day.js is the source
of truth for the module) and previews it on the board as dashed ghost
cards with dotted lines. Apply unlocks Jan 1, 2027.
Also: drive bubbles no longer cover the cards in tight gaps."""
import os, sys
here = os.path.dirname(__file__)
sys.path.insert(0, here)
from _apply_edits import load, save, replace_once
MODULE = open(os.path.join(here, 'smart_day.js'), encoding='utf-8').read()

c = load()
# 1. module, right before calcTeamDriveTimes (same script block as PentaDriveLegs)
c = replace_once(c,
"""// Calculate drive times for a team's jobs on a given day, then call back with results
// Results: array of { fromId, toId, mins, miles, est } for each consecutive pair""",
MODULE + """
// Calculate drive times for a team's jobs on a given day, then call back with results
// Results: array of { fromId, toId, mins, miles, est } for each consecutive pair""", "module")

# 2. panel slot between board and map
c = replace_once(c,
"""  <div id="cal-body"></div>
  <!-- Sprint 6.11: always-visible map below schedule + expand-overlay button -->""",
"""  <div id="cal-body"></div>
  <!-- Smart Day (Tom 2026-12-13): rendered by PentaSmartDay.afterRender(). -->
  <div id="smart-day-wrap" style="display:none;margin:12px 16px 0"></div>
  <!-- Sprint 6.11: always-visible map below schedule + expand-overlay button -->""", "panel slot")

# 3. board: positioned inner container for the dotted lines
c = replace_once(c,
"""      bodyHtml += '<div style="width:'+TL_WIDTH+'px">';""",
"""      bodyHtml += '<div id="tl-inner" style="position:relative;width:'+TL_WIDTH+'px">';
      var _sdDate = dateKey(calDate);""", "tl-inner")

# 4. original card fades while a suggestion moves it
c = replace_once(c,
"""            +'cursor:grab;opacity:'+(isDone||isCancelled?'0.5':'1')+';user-select:none;-webkit-user-select:none;touch-action:auto">'""",
"""            +'cursor:grab;opacity:'+(isDone||isCancelled?'0.5':'1')+';user-select:none;-webkit-user-select:none;touch-action:auto;'
            +(window.PentaSmartDay ? window.PentaSmartDay.cardStyle(j.id, _sdDate) : '')+'">'""", "card fade")

# 5. ghost cards for houses moving onto this team
c = replace_once(c,
"""        bodyHtml += '</div>'; // end team row""",
"""        if (window.PentaSmartDay) bodyHtml += window.PentaSmartDay.ghostsHtml(team, _sdDate, { TL_START: TL_START, PX_PER_MIN: PX_PER_MIN, TL_WIDTH: TL_WIDTH, tc: tc });
        bodyHtml += '</div>'; // end team row""", "ghosts")

# 6. after the board is in the DOM: panel + lines
c = replace_once(c,
"""    try { if (window.PentaBoardLive) window.PentaBoardLive.afterRender(); } catch (e) { console.warn('[renderCal] board live failed', e); }""",
"""    try { if (window.PentaBoardLive) window.PentaBoardLive.afterRender(); } catch (e) { console.warn('[renderCal] board live failed', e); }
    try { if (window.PentaSmartDay) window.PentaSmartDay.afterRender(); } catch (e) { console.warn('[renderCal] smart day failed', e); }""", "after render")

# 7. drive bubbles: hidden while a plan is previewed (they'd show the old
#    route); shrink, then hide, when the gap is too tight for them.
c = replace_once(c,
"""            if (window._calRenderGen !== _calGen) return;   // board was redrawn; a newer call owns it""",
"""            if (window._calRenderGen !== _calGen) return;   // board was redrawn; a newer call owns it
            if (window.PentaSmartDay && window.PentaSmartDay.isActive(dateKey(calDate))) return;  // preview shows the new route instead""", "tags hidden in preview")
c = replace_once(c,
"""              if (_miTxt && gap < 70) { tag.innerHTML = _mTxt + '<br>' + _miTxt; }
              else { tag.textContent = _mTxt + (_miTxt ? ' · ' + _miTxt : ''); }
              parent.appendChild(tag);""",
"""              if (_miTxt && gap < 70) { tag.innerHTML = _mTxt + '<br>' + _miTxt; }
              else { tag.textContent = _mTxt + (_miTxt ? ' · ' + _miTxt : ''); }
              parent.appendChild(tag);
              // Too wide for the gap? Minutes only, then smaller, then hide
              // (the team's totals on the left still include it).
              if (tag.offsetWidth > gap + 2) { tag.textContent = _mTxt; }
              if (tag.offsetWidth > gap + 2) { tag.style.fontSize = '8px'; tag.style.padding = '1px 3px'; }
              if (tag.offsetWidth > gap + 6) { tag.remove(); }""", "tag fit")
save(c)
print("ok")

# 8. week view hides the panel (Smart Day is a one-day tool)
c = load()
c = replace_once(c, "    document.getElementById('cal-body').innerHTML = gridHtml;\n",
"    document.getElementById('cal-body').innerHTML = gridHtml;\n    try { var _sdw = document.getElementById('smart-day-wrap'); if (_sdw) _sdw.style.display = 'none'; } catch (e) {}\n", "week hides panel")
save(c)
