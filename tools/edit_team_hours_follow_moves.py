import os, sys
os.chdir(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
sys.path.insert(0, 'tools')
from _apply_edits import load, save, replace_once

c = load()
c = replace_once(c,
"""  const key = dateStr + '_' + employeeId;
  const prevValue = dailyAssignments[key]; // undefined if there was no override yet
  const prevDetail = dailyAssignmentDetails[key]; // undefined if no prior category/notes
  dailyAssignments[key] = team;""",
"""  const key = dateStr + '_' + employeeId;
  const prevValue = dailyAssignments[key]; // undefined if there was no override yet
  const prevDetail = dailyAssignmentDetails[key]; // undefined if no prior category/notes
  let _prevTeamForHours = null;
  try { _prevTeamForHours = getEmployeeTeam(employeeId, dateStr); } catch (e) {}
  dailyAssignments[key] = team;""", 'capture old team')

c = replace_once(c,
"""    } catch (_te) {}
    throw e;
  }
}


// ─────────────────────────────────────────
// NEW / EDIT CUSTOMER FORM""",
"""    } catch (_te) {}
    throw e;
  }
  try { await _syncTeamHoursOnMove(employeeId, _prevTeamForHours, team, dateStr); }
  catch (e) { console.warn('[assignEmployee] team-hours sync failed (non-fatal; the move itself saved)', e); }
}

// Tom 2026-12-28: saved team hours follow the team. When someone is moved
// for a day: hours saved for the team they left are removed, and if the
// team they join already has the same saved hours for everyone, they get
// those too. Hours not tied to a team (override.team empty) are left alone.
async function _syncTeamHoursOnMove(employeeId, oldTeam, newTeam, dateStr) {
  if (!window.PentaHourOverrides || !window.PentaHourOverrides.isReady || !window.PentaHourOverrides.isReady()) return;
  var target = (newTeam && newTeam !== 'OFF') ? newTeam : null;
  if ((oldTeam || null) === target) return;
  var changed = false;
  var own = getEmpHours(employeeId, dateStr);
  if (own && own.team && own.team !== target) {
    await clearEmpHours(employeeId, dateStr);
    changed = true;
    own = null;
  }
  if (target && !own) {
    var mates = getTeamEmployees(target, dateStr).filter(function (e) { return e.id !== employeeId; });
    var vals = mates.map(function (e) { return getEmpHours(e.id, dateStr); });
    var first = vals[0];
    var same = mates.length > 0 && vals.every(function (v) {
      return v && v.team === target && v.start === first.start && v.end === first.end && (v.lunch || 0) === (first.lunch || 0);
    });
    if (same) {
      await saveEmpHours(employeeId, dateStr, { start: first.start, end: first.end, lunch: first.lunch || 0, hours: first.hours, team: target });
      changed = true;
    }
  }
  if (changed) {
    try { if (typeof _hrsMaybeRefreshForDate === 'function') _hrsMaybeRefreshForDate(dateStr); } catch (e) {}
  }
}


// ─────────────────────────────────────────
// NEW / EDIT CUSTOMER FORM""", 'sync helper')
save(c)
print('ok')
