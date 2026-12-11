#!/usr/bin/env python3
"""Schedule board live GPS (Tom 2026-12-11): fade houses a team has
left, a tappable car per team row. Display only -- never edits jobs."""
import os, sys
sys.path.insert(0, os.path.dirname(__file__))
from _apply_edits import load, save, replace_once

MODULE = open(os.path.join(os.path.dirname(__file__), 'board_live_gps.js'), encoding='utf-8').read()

c = load()
c = replace_once(c,
    "function renderCal() {\n",
    MODULE + "function renderCal() {\n",
    "insert PentaBoardLive before renderCal")
c = replace_once(c,
    "    document.getElementById('cal-body').innerHTML = stripHtml + bodyHtml;\n",
    "    document.getElementById('cal-body').innerHTML = stripHtml + bodyHtml;\n"
    "    // Live GPS overlay (faded finished houses + team cars). Today only, display only.\n"
    "    try { if (window.PentaBoardLive) window.PentaBoardLive.afterRender(); } catch (e) { console.warn('[renderCal] board live failed', e); }\n",
    "hook after cal-body render")
save(c)
print("ok")
