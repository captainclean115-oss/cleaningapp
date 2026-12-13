#!/usr/bin/env python3
"""Tom 2026-12-13: show the client score as CHURN RISK -- higher means
more likely to quit, and rule breaks add points. Display only: the
stored score is still the health score (high = good); churn risk is
100 minus it. Bands (At Risk / Watch / Healthy) are unchanged."""
import os, sys
sys.path.insert(0, os.path.dirname(__file__))
from _apply_edits import load, save, replace_once

c = load()

c = replace_once(c,
"""function _chBandColor(band) {""",
"""// Churn risk = 100 - stored health score (higher = more likely to quit).
function _chChurn(score) { var n = Number(score); return isNaN(n) ? '' : Math.max(0, Math.min(100, 100 - Math.round(n))); }
// The scorer writes "Schedule: -15 pts for ..." (a dent in health) --
// in churn terms that's +15.
function _chSummary(s) { return String(s || '').replace(/Schedule: [\\u2212-](\\d+) pts for/g, 'Schedule: +$1 churn risk for'); }
function _chBandColor(band) {""", "helpers")

c = replace_once(c,
"""<div class="ch-stat-l">Drops</div></div>';""",
"""<div class="ch-stat-l">Jumps</div></div>';""", "stat label")

c = replace_once(c,
"""No sharp drops since the last run.</div>';""",
"""No sharp jumps in churn risk since the last run.</div>';""", "jumps empty")

c = replace_once(c,
"""        '<div class="ch-score" style="background:#FF3B30">-' + d.drop_points + '</div>' +
        '<div style="flex:1 1 auto;min-width:0">' +
          '<div class="ch-name">' + _chEsc(nm) + '</div>' +
          '<div class="ch-sum">Fell from ' + d.previous_score + ' to ' + d.current_score +""",
"""        '<div class="ch-score" style="background:#FF3B30">+' + d.drop_points + '</div>' +
        '<div style="flex:1 1 auto;min-width:0">' +
          '<div class="ch-name">' + _chEsc(nm) + '</div>' +
          '<div class="ch-sum">Churn risk rose from ' + _chChurn(d.previous_score) + ' to ' + _chChurn(d.current_score) +""",
"jump card")

c = replace_once(c,
"""      return ((d.first_name || '') + ' ' + (d.last_name || '')).trim() + ' (-' + d.drop_points + ')';""",
"""      return ((d.first_name || '') + ' ' + (d.last_name || '')).trim() + ' (+' + d.drop_points + ')';""",
"jump banner names")
c = replace_once(c,
"""          ' sharp drop' + (dropsNow.length === 1 ? '' : 's') + ' since the last run</div>' +""",
"""          ' sharp jump' + (dropsNow.length === 1 ? '' : 's') + ' in churn risk since the last run</div>' +""",
"jump banner text")

c = replace_once(c,
"""        '<div class="ch-score" style="background:' + _chBandColor(r.band) + '">' + r.score + '</div>' +
        '<div style="flex:1 1 auto;min-width:0">' +
          '<div class="ch-name">' + _chEsc(nm) + '</div>' +
          '<div class="ch-sum">' + _chEsc(r.summary || '') + '</div>' +""",
"""        '<div class="ch-score" style="background:' + _chBandColor(r.band) + '" title="Churn risk: higher = more likely to quit">' + _chChurn(r.score) + '</div>' +
        '<div style="flex:1 1 auto;min-width:0">' +
          '<div class="ch-name">' + _chEsc(nm) + '</div>' +
          '<div class="ch-sum">' + _chEsc(_chSummary(r.summary)) + '</div>' +""",
"list card")

c = replace_once(c,
"""    details += '<div style="font-size:11px;color:#b45309;margin-top:3px">• Schedule rule breaks: −' + _chEsc(String(sb.penalty)) + ' pts. ' + _chEsc(sb.detail || '') + '</div>';""",
"""    details += '<div style="font-size:11px;color:#b45309;margin-top:3px">• Schedule rule breaks: +' + _chEsc(String(sb.penalty)) + ' churn risk. ' + _chEsc(sb.detail || '') + '</div>';""",
"dent line")

c = replace_once(c,
"""      <div class="mr-title">Client Health</div>""",
"""      <div class="mr-title">Churn Risk</div>""", "view title")
c = replace_once(c,
"""cursor:pointer;border-bottom:2px solid transparent">Drops</button>""",
"""cursor:pointer;border-bottom:2px solid transparent">Jumps</button>""", "tab label")

c = replace_once(c,
"""  { id: 'health_asc',        label: 'Health score (worst first)' },""",
"""  { id: 'health_asc',        label: 'Churn risk (highest first)' },""", "sort label")

c = replace_once(c,
"""    <div style="font-size:11px;font-weight:700;color:var(--muted);letter-spacing:.08em;text-transform:uppercase;margin-bottom:8px">Client Health</div>
    <div id="gps-cc-health\"""",
"""    <div style="font-size:11px;font-weight:700;color:var(--muted);letter-spacing:.08em;text-transform:uppercase;margin-bottom:8px">Churn Risk</div>
    <div id="gps-cc-health\"""", "client card label")
c = replace_once(c,
"""    if (!row || row.score == null) { target.textContent = 'No health score yet.'; return; }
    const score = Math.round(row.score);
    const color = score >= 70 ? 'var(--green)' : (score >= 40 ? 'var(--amber)' : 'var(--red)');
    target.innerHTML = `<span style="font-size:20px;font-weight:800;color:${color}">${score}</span><span style="color:var(--muted);font-size:12px"> / 100</span>`;""",
"""    if (!row || row.score == null) { target.textContent = 'No churn risk score yet.'; return; }
    const score = Math.round(row.score);
    const churn = 100 - score; // higher = more likely to quit
    const color = score >= 70 ? 'var(--green)' : (score >= 40 ? 'var(--amber)' : 'var(--red)');
    target.innerHTML = `<span style="font-size:20px;font-weight:800;color:${color}">${churn}</span><span style="color:var(--muted);font-size:12px"> / 100 · higher = more likely to quit</span>`;""",
"client card number")

save(c)
print("ok")
