import os, sys
os.chdir(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
sys.path.insert(0, 'tools')
from _apply_edits import load, save, replace_once

c = load()
# Tom 1/1: faded cancelled cleans still sat on the board on top of real
# ones. Take them off the board; list them under a "Cancelled" dropdown
# below the teams instead.
c = replace_once(c,
"""    var dayJobs = jobsForDate(calDate);
    // Stage 2: a hidden team disappears from the schedule entirely --""",
"""    var dayJobs = jobsForDate(calDate);
    var _calCancelledDay = dayJobs.filter(function(j){ return j.cancelled; });
    dayJobs = dayJobs.filter(function(j){ return !j.cancelled; });
    // Stage 2: a hidden team disappears from the schedule entirely --""", 'split cancelled')
c = replace_once(c,
"""      } // end else (timeline mode for All-chip)

    }
    bodyHtml += '</div>';""",
"""      } // end else (timeline mode for All-chip)

    }
    if (typeof _pentaCanSeeTeam === 'function') _calCancelledDay = _calCancelledDay.filter(function(j){ return _pentaCanSeeTeam(j.team); });
    if (window.calTeamFilter && window.calTeamFilter !== '__UNASSIGNED__') _calCancelledDay = _calCancelledDay.filter(function(j){ return j.team === window.calTeamFilter; });
    bodyHtml += _calCancelledListHtml(_calCancelledDay);
    bodyHtml += '</div>';""", 'cancelled dropdown')
c = replace_once(c,
"""function openJobModal(jobId) {""",
"""// Cancelled / rescheduled cleans for the board's day, in a tap-to-open list.
function _calCancelledListHtml(list) {
  if (!list || !list.length) return '';
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (ch) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]; }); };
  var fmt = function (t) { if (!t) return ''; var p = String(t).split(':'), h = +p[0], m = +(p[1] || 0), ap = h >= 12 ? 'p' : 'a'; if (h > 12) h -= 12; if (h === 0) h = 12; return h + (m ? ':' + String(m).padStart(2, '0') : '') + ap; };
  var rows = list.slice().sort(function (a, b) { return String(a.time || '').localeCompare(String(b.time || '')); }).map(function (j) {
    var kind = j.cancellationType ? String(j.cancellationType).replace(/_/g, ' ') : 'cancelled';
    var why = j.cancelReason ? ' · ' + esc(j.cancelReason) : '';
    return '<div class="cal-cxl-row" onclick="openJobModal(\\'' + esc(j.id) + '\\')" style="display:flex;justify-content:space-between;gap:10px;padding:10px 12px;border-top:1px solid var(--border);cursor:pointer">'
      + '<div style="min-width:0"><div style="font-size:14px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + esc(j.clientName || 'Client') + '</div>'
      + '<div style="font-size:12px;color:var(--muted)">' + esc([j.team, fmt(j.time)].filter(Boolean).join(' · ')) + why + '</div></div>'
      + '<div style="font-size:11px;font-weight:700;color:var(--red);text-transform:uppercase;flex:0 0 auto;align-self:center">' + esc(kind) + '</div></div>';
  }).join('');
  return '<details id="cal-cancelled"' + (window._calCxlOpen ? ' open' : '') + ' ontoggle="window._calCxlOpen=this.open" style="margin:10px 0 4px;background:var(--surface);border:1px solid var(--border);border-radius:12px;overflow:hidden">'
    + '<summary style="list-style:none;cursor:pointer;padding:12px;font-size:14px;font-weight:700;color:var(--red);display:flex;justify-content:space-between"><span>Cancelled (' + list.length + ')</span><span style="color:var(--muted);font-weight:600">▾</span></summary>'
    + rows + '</details>';
}

function openJobModal(jobId) {""", 'helper')
save(c)
print('ok')
