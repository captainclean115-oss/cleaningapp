#!/usr/bin/env python3
"""Tom 2026-12-12:
  1. The little clock next to a client's preferences becomes a colored
     dot: green = within her preferences, yellow = outside a soft one,
     red = a strict rule broken. Schedule board uses that cleaning; the
     Clients tab uses her next booked cleaning.
  2. Every move that breaks her preferences is logged
     (schedule_pref_breaks, migration 141) and counts against her client
     health score: full dent if she didn't OK it, smaller if she did.
     Adds a "She said OK. Move it" button to the safeguard."""
import os, subprocess, sys
sys.path.insert(0, os.path.dirname(__file__))
from _apply_edits import load, save, replace_once

here = os.path.dirname(__file__)
NEW = open(os.path.join(here, 'move_guard.js'), encoding='utf-8').read()
OLD = subprocess.check_output(['git', 'show', 'HEAD:tools/move_guard.js'], cwd=os.path.join(here, '..')).decode('utf-8')
c = load()
c = replace_once(c, OLD, NEW, "refresh module")

# ---- where each move came from (for the score log) ----
c = replace_once(c,
"window.PentaMoveGuard.review(_gProposed, { team: editingJob.team, time: editingJob.time, date: editingJob.date });",
"window.PentaMoveGuard.review(_gProposed, { team: editingJob.team, time: editingJob.time, date: editingJob.date }, { source: 'edit' });",
"edit source")
c = replace_once(c,
"window.PentaMoveGuard.review(_cgProposed, { team: job2.team, time: job2.time, date: _normDate(job2.date) });",
"window.PentaMoveGuard.review(_cgProposed, { team: job2.team, time: job2.time, date: _normDate(job2.date) }, { source: 'claire' });",
"claire source")
c = replace_once(c,
"window.PentaMoveGuard.reviewBatch(_fgItems, 'Check these coverage moves');",
"window.PentaMoveGuard.reviewBatch(_fgItems, 'Check these coverage moves', { source: 'coverage' });",
"coverage source")
c = replace_once(c,
"window.PentaMoveGuard.reviewBatch(_rgItems, 'Change ' + c.fn + '\\'s team to ' + newTeam + '?');",
"window.PentaMoveGuard.reviewBatch(_rgItems, 'Change ' + c.fn + '\\'s team to ' + newTeam + '?', { source: 'team_change', perClient: true });",
"team change source")
c = replace_once(c,
"window.PentaMoveGuard.review(_gJob, { team: _dragOrigTeam, time: _dragOrigTime, date: _gJob.date });",
"window.PentaMoveGuard.review(_gJob, { team: _dragOrigTeam, time: _dragOrigTime, date: _gJob.date }, { source: 'drag' });",
"drag source")
c = replace_once(c,
"{ team: j.team, time: j.time, date: j.date }, { onlyNew: true });",
"{ team: j.team, time: j.time, date: j.date }, { onlyNew: true, source: 'nudge' });",
"nudge source")

# ---- the dot ----
c = replace_once(c,
"""white-space:nowrap;overflow:hidden;text-overflow:ellipsis">🕐 '+prefLabel+'</div>':'')""",
"""white-space:nowrap;overflow:hidden;text-overflow:ellipsis">'+(window.PentaMoveGuard ? window.PentaMoveGuard.dotHtml(j, cl2) : '🕐 ')+prefLabel+'</div>':'')""",
"board dot")
c = replace_once(c,
"""<div class="card-pref" style="font-size:11px;color:var(--muted);margin-top:2px">🕐 Prefers ${""",
"""<div class="card-pref" style="font-size:11px;color:var(--muted);margin-top:2px">${window.PentaMoveGuard ? window.PentaMoveGuard.dotHtml(window.PentaMoveGuard.nextJobFor(c.id), c) : '🕐 '}Prefers ${""",
"clients tab dot")

# ---- show the dent on the client health card ----
c = replace_once(c,
"""  html += details + '</div>';
  return html;
}

function _renderClientHealthBody() {""",
"""  var sb = factors.schedule_breaks;
  if (sb && sb.penalty > 0) {
    details += '<div style="font-size:11px;color:#b45309;margin-top:3px">• Schedule rule breaks: −' + _chEsc(String(sb.penalty)) + ' pts. ' + _chEsc(sb.detail || '') + '</div>';
  }
  html += details + '</div>';
  return html;
}

function _renderClientHealthBody() {""", "health card dent")

save(c)
print("ok")
