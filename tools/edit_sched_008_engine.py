#!/usr/bin/env python3
"""Scheduling Intelligence Engine, Phase 1, Step 4 -- Component 1 (hard
rule validator) and Component 2 (soft rule scorer), plus the proposal
builder and frequency helper they both depend on. All pure/synchronous
over an already-loaded in-memory object except buildScheduleProposal's
one bulk load -- no DB round-trips inside either rule-checking loop, no
AI/LLM calls anywhere in this file."""
import sys
sys.path.insert(0, "tools")
from _apply_edits import apply_edits

ENGINE_CODE = '''
// =====================================================================
// Scheduling Intelligence Engine Phase 1 -- Component 1 (hard rule
// validator) + Component 2 (soft rule scorer). Both pure, synchronous
// functions over an already-built "schedule proposal" object --
// buildScheduleProposal() is the one async step that loads real data;
// everything downstream just reads what it returns. No AI/LLM calls
// anywhere in this engine.
// =====================================================================

// Resolves an employee's effective team for a date WITHOUT touching
// the legacy, async-mirrored `dailyAssignments` object (a documented
// race: it only updates via _mirrorPentaAssignmentsToInMemory, which
// runs on its own schedule, not necessarily before this reads it).
// Reads the real PentaAssignments table directly, falling back to the
// roster row's defaultTeam when no override exists that day.
function _pentaSchedEffectiveTeam(employeeId, dateStr, rosterRow) {
  if (window.PentaAssignments && typeof window.PentaAssignments.getEmployeeTeam === 'function') {
    var t = window.PentaAssignments.getEmployeeTeam(employeeId, dateStr);
    if (t != null) return t === 'OFF' ? null : t;
  }
  return rosterRow ? (rosterRow.defaultTeam || null) : null;
}

function _pentaMdyToLocalDate(mdy) {
  if (!mdy) return null;
  var parts = String(mdy).split('/');
  if (parts.length !== 3) return null;
  var d = new Date(+parts[2], +parts[0] - 1, +parts[1]);
  return isNaN(d) ? null : d;
}
function _pentaIsoToLocalDate(iso) {
  if (!iso) return null;
  var parts = String(iso).split('-');
  if (parts.length !== 3) return null;
  var d = new Date(+parts[0], +parts[1] - 1, +parts[2]);
  return isNaN(d) ? null : d;
}

// Same interval table buildSchedule() uses (16082). Not a change to
// buildSchedule itself, which only ever projects forward from "today"
// and can't target an arbitrary audit date -- rule #9 needs "should
// THIS client have a job on THIS specific date" for any date in a
// range, so this is a sibling function reusing the same table/anchor
// logic, not a second, independently-derived copy of it.
var _SCHED_FREQ_INTERVAL_DAYS = { 'RMS - WEK': 7, 'RMS - EOW': 14, 'RMS - ETW': 21, 'RMS - EFW': 28, 'RMS - MON': 28 };

function _pentaDatesMatchFrequency(client, dateStr) {
  if (!client || client.status === 'paused' || client.status === 'inactive') return false;
  var target = _pentaIsoToLocalDate(dateStr);
  if (!target) return false;

  if (client.fc === 'OMS') {
    var oneTime = _pentaMdyToLocalDate(client.next) || _pentaMdyToLocalDate(client.anchor);
    return !!(oneTime && oneTime.getTime() === target.getTime());
  }

  var intervalDays = _SCHED_FREQ_INTERVAL_DAYS[client.fc];
  if (!intervalDays) return false;
  var base = _pentaMdyToLocalDate(client.anchor || client.next);
  if (!base) return false;

  // Migration 007 follow-up (same as buildSchedule): when anchor and
  // next disagree, `next` is a one-off shift of a single occurrence --
  // treat that exact date as a valid occurrence too.
  if (client.anchor && client.anchor !== client.next) {
    var shifted = _pentaMdyToLocalDate(client.next);
    if (shifted && shifted.getTime() === target.getTime()) return true;
  }

  var diffDays = Math.round((target.getTime() - base.getTime()) / 86400000);
  if (diffDays < 0) return false;
  return (diffDays % intervalDays) === 0;
}

// Rough bucket ranges for the client.pref_time enum (anytime/morning/
// afternoon/evening/before_10/before_12/after_12/after_2/9_to_12/
// 10_to_1/12_to_3/1_to_4). Deliberately permissive/approximate per the
// "rough formula sufficient" instruction -- tune after seeing it work.
var _SCHED_TIME_WINDOWS = {
  morning: [0, 720], afternoon: [720, 1440], evening: [960, 1440],
  before_10: [0, 600], before_12: [0, 720], after_12: [720, 1440], after_2: [840, 1440],
  '9_to_12': [540, 720], '10_to_1': [600, 780], '12_to_3': [720, 900], '1_to_4': [780, 960]
};
function _pentaSchedTimeWithinWindow(startMins, prefTime) {
  var range = _SCHED_TIME_WINDOWS[prefTime];
  if (!range) return true;
  return startMins >= range[0] && startMins <= range[1];
}

// Builds the one in-memory snapshot both components read. NOT a new
// parallel data model -- derived directly from the real jobsForDate /
// PentaAssignments / getUnifiedRoster data for the range, with an
// optional in-memory-only override layer so a Claire "what if" check
// or the audit tool's preview never has to write anything first.
async function buildScheduleProposal(fromDateStr, toDateStr, overrides) {
  overrides = overrides || {};
  var facadesToWaitFor = [window.PentaAssignments, window.PentaEmployeeCompat, window.PentaClientAvoid];
  for (var fi = 0; fi < facadesToWaitFor.length; fi++) {
    var f = facadesToWaitFor[fi];
    if (f && typeof f.isReady === 'function' && !f.isReady() && typeof f.ready === 'function') {
      try { await f.ready(); } catch (e) {}
    }
  }

  var dates = [];
  var cursor = _pentaIsoToLocalDate(fromDateStr);
  var end = _pentaIsoToLocalDate(toDateStr) || cursor;
  while (cursor && end && cursor.getTime() <= end.getTime()) {
    dates.push(dateKey(cursor));
    cursor = new Date(cursor.getTime() + 86400000);
  }

  var jobPatchByKey = {};
  (overrides.jobs || []).forEach(function (o) { if (o && o.jobId) jobPatchByKey[o.jobId] = o.patch || {}; });
  var assignmentOverrides = overrides.assignments || [];

  var clientsById = {};
  if (typeof PentaClients !== 'undefined' && PentaClients.listSync) {
    PentaClients.listSync().forEach(function (c) { clientsById[c.id] = c; });
  }

  var employeesById = {};
  var days = {};

  dates.forEach(function (dateStr) {
    var dateObj = _pentaIsoToLocalDate(dateStr);
    var dayJobs = jobsForDate(dateObj).map(function (j) {
      var patch = jobPatchByKey[j.id];
      return patch ? Object.assign({}, j, patch, { _overridden: true }) : j;
    });

    var roster = getUnifiedRoster(dateStr);
    var teams = {};
    roster.forEach(function (e) {
      employeesById[e.id] = e;
      var team = _pentaSchedEffectiveTeam(e.id, dateStr, e);
      if (!team) return;
      if (!teams[team]) teams[team] = { employeeIds: [], driverIds: [], leaderIds: [], traineeIds: [] };
      teams[team].employeeIds.push(e.id);
      if (Array.isArray(e.role) && e.role.indexOf('D') !== -1) teams[team].driverIds.push(e.id);
      if (Array.isArray(e.role) && e.role.indexOf('TL') !== -1) teams[team].leaderIds.push(e.id);
      if (e.is_trainee) teams[team].traineeIds.push(e.id);
    });

    assignmentOverrides.filter(function (o) { return o.date === dateStr; }).forEach(function (o) {
      if (!teams[o.team]) teams[o.team] = { employeeIds: [], driverIds: [], leaderIds: [], traineeIds: [] };
      var bucket = teams[o.team];
      var idx = bucket.employeeIds.indexOf(o.employeeId);
      if (o.action === 'add' && idx === -1) {
        bucket.employeeIds.push(o.employeeId);
        var e = employeesById[o.employeeId];
        if (e) {
          if (Array.isArray(e.role) && e.role.indexOf('D') !== -1) bucket.driverIds.push(o.employeeId);
          if (Array.isArray(e.role) && e.role.indexOf('TL') !== -1) bucket.leaderIds.push(o.employeeId);
          if (e.is_trainee) bucket.traineeIds.push(o.employeeId);
        }
      } else if (o.action === 'remove' && idx !== -1) {
        bucket.employeeIds.splice(idx, 1);
        ['driverIds', 'leaderIds', 'traineeIds'].forEach(function (k) {
          var i2 = bucket[k].indexOf(o.employeeId);
          if (i2 !== -1) bucket[k].splice(i2, 1);
        });
      }
    });

    Object.keys(teams).forEach(function (team) { teams[team].stats = _teamDayStats(team, dateStr); });
    days[dateStr] = { jobs: dayJobs, teams: teams };
  });

  return { fromDate: fromDateStr, toDate: toDateStr, dates: dates, days: days, clientsById: clientsById, employeesById: employeesById, overrides: overrides };
}

// =====================================================================
// Component 1 -- deterministic hard rule validator. No AI involved.
// =====================================================================
function validateScheduleHardRules(proposal, config) {
  config = config || {};
  var violations = [];
  var collisionKeys = {};

  function addViolation(v) {
    violations.push(v);
    if (v.clientId) {
      var k = v.date + '|' + v.clientId;
      collisionKeys[k] = collisionKeys[k] || [];
      collisionKeys[k].push(v.ruleId);
    }
  }

  proposal.dates.forEach(function (dateStr) {
    var day = proposal.days[dateStr];
    if (!day) return;
    var weekday = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'][_pentaIsoToLocalDate(dateStr).getDay()];

    Object.keys(day.teams).forEach(function (team) {
      var t = day.teams[team];
      var houses = t.stats ? t.stats.houses : 0;
      if (houses <= 0) return;

      if (!t.driverIds.length) {
        addViolation({ ruleId: 'hard_1_driver', ruleName: 'Driver on every team-day', severity: 'hard', date: dateStr, teamId: team, employeeIds: t.employeeIds.slice(), description: 'Team ' + team + ' has ' + houses + ' job(s) on ' + dateStr + ' but no driver assigned.', suggestedFix: { action: 'assign_employee', date: dateStr, team: team, role: 'driver' } });
      }
      if (!t.leaderIds.length) {
        addViolation({ ruleId: 'hard_2_leader', ruleName: 'Team leader on every team-day', severity: 'hard', date: dateStr, teamId: team, employeeIds: t.employeeIds.slice(), description: 'Team ' + team + ' has ' + houses + ' job(s) on ' + dateStr + ' but no team leader assigned.', suggestedFix: { action: 'assign_employee', date: dateStr, team: team, role: 'team_leader' } });
      }
      var crewSize = t.employeeIds.length;
      var maxCrew = t.traineeIds.length > 0 ? (config.max_crew_size_with_trainee || 5) : (config.max_crew_size_normal || 4);
      var minCrew = 2; // structural minimum -- universal hard rule, not tenant-configurable
      if (crewSize < minCrew || crewSize > maxCrew) {
        addViolation({ ruleId: 'hard_3_crew_size', ruleName: 'Crew size within bounds', severity: 'hard', date: dateStr, teamId: team, employeeIds: t.employeeIds.slice(), description: 'Team ' + team + ' has ' + crewSize + ' employee(s) on ' + dateStr + ' (allowed ' + minCrew + '-' + maxCrew + ').', suggestedFix: { action: crewSize < minCrew ? 'assign_employee' : 'reassign_employee', date: dateStr, team: team } });
      }

      t.employeeIds.forEach(function (empId) {
        var emp = proposal.employeesById[empId];
        var avail = emp && Array.isArray(emp.available_days) && emp.available_days.length ? emp.available_days : null;
        if (avail && avail.map(function (d) { return String(d).toLowerCase().slice(0, 3); }).indexOf(weekday) === -1) {
          addViolation({ ruleId: 'hard_4_availability', ruleName: 'No scheduling on unavailable days', severity: 'hard', date: dateStr, teamId: team, employeeIds: [empId], description: (emp.name || 'This employee') + ' is scheduled on ' + team + ' ' + dateStr + ' but her recorded available days don\\'t include that day.', suggestedFix: { action: 'reassign_employee', date: dateStr, team: team, employeeId: empId } });
        }
      });

      var ids = t.employeeIds;
      for (var i = 0; i < ids.length; i++) {
        for (var j = i + 1; j < ids.length; j++) {
          var pairs = window.PentaEmployeeCompat ? window.PentaEmployeeCompat.pairsFor(ids[i]) : { hard: [] };
          if (pairs.hard.indexOf(ids[j]) !== -1) {
            addViolation({ ruleId: 'hard_5_employee_incompatibility', ruleName: 'No hard-incompatible employee pairings', severity: 'hard', date: dateStr, teamId: team, employeeIds: [ids[i], ids[j]], description: 'Team ' + team + ' on ' + dateStr + ' pairs two employees marked cannot-work-together.', suggestedFix: { action: 'reassign_employee', date: dateStr, team: team, employeeId: ids[j] } });
          }
        }
      }
    });

    day.jobs.forEach(function (job) {
      if (job.cancelled) return;
      var client = proposal.clientsById[job.clientId];
      if (!client) return;

      var avoidIds = window.PentaClientAvoid ? window.PentaClientAvoid.listFor(client.uuid) : [];
      if (avoidIds.length && job.team && day.teams[job.team]) {
        var overlap = day.teams[job.team].employeeIds.filter(function (id) { return avoidIds.indexOf(id) !== -1; });
        if (overlap.length) {
          addViolation({ ruleId: 'hard_6_client_avoid', ruleName: 'No client scheduled with their avoid_employees', severity: 'hard', date: dateStr, clientId: client.id, teamId: job.team, employeeIds: overlap, description: (client.fn || '') + ' ' + (client.ln || '') + ' is scheduled with an employee on her avoid list on ' + dateStr + '.', suggestedFix: { action: 'move_client_team', date: dateStr, clientId: client.id } });
        }
      }

      if (client.pref_time_is_hard && client.pref_time && client.pref_time !== 'anytime') {
        var startMins = jobStartMins(job);
        if (startMins != null && !_pentaSchedTimeWithinWindow(startMins, client.pref_time)) {
          addViolation({ ruleId: 'hard_7_time_window', ruleName: 'Hard time-constraint clients within window', severity: 'hard', date: dateStr, clientId: client.id, teamId: job.team, description: (client.fn || '') + ' ' + (client.ln || '') + ' has a HARD time window but is scheduled outside it on ' + dateStr + '.', suggestedFix: { action: 'reschedule_job', date: dateStr, jobId: job.id } });
        }
      }

      if (client.pref_team_is_hard && client.pref_team_id && job.team) {
        var prefTeamObj = (typeof PentaTeams !== 'undefined' && PentaTeams.getById) ? PentaTeams.getById(client.pref_team_id) : null;
        if (prefTeamObj && job.team !== prefTeamObj.name) {
          addViolation({ ruleId: 'hard_8_team_preference', ruleName: 'Hard team-preference clients with preferred team', severity: 'hard', date: dateStr, clientId: client.id, teamId: job.team, description: (client.fn || '') + ' ' + (client.ln || '') + ' has a HARD team preference (' + prefTeamObj.name + ') but is on ' + job.team + ' on ' + dateStr + '.', suggestedFix: { action: 'move_client_team', date: dateStr, clientId: client.id, team: prefTeamObj.name } });
        }
      }
    });

    if (typeof PentaClients !== 'undefined' && PentaClients.listSync) {
      PentaClients.listSync().forEach(function (client) {
        if (client.status === 'paused' || client.status === 'inactive') return;
        var shouldHaveJob = _pentaDatesMatchFrequency(client, dateStr);
        var hasJob = day.jobs.some(function (j) { return j.clientId === client.id && !j.cancelled; });
        if (shouldHaveJob && !hasJob) {
          addViolation({ ruleId: 'hard_9_frequency', ruleName: 'Frequency respected exactly', severity: 'hard', date: dateStr, clientId: client.id, description: (client.fn || '') + ' ' + (client.ln || '') + ' should have a clean on ' + dateStr + ' per her frequency, but none is scheduled.', suggestedFix: { action: 'create_job', date: dateStr, clientId: client.id } });
        } else if (!shouldHaveJob && hasJob) {
          addViolation({ ruleId: 'hard_9_frequency', ruleName: 'Frequency respected exactly', severity: 'hard', date: dateStr, clientId: client.id, description: (client.fn || '') + ' ' + (client.ln || '') + ' is scheduled on ' + dateStr + ' but that date does not match her frequency.', suggestedFix: { action: 'review_manually', date: dateStr, clientId: client.id } });
        }
      });
    }

    var teamsByEmployee = {};
    Object.keys(day.teams).forEach(function (team) {
      day.teams[team].employeeIds.forEach(function (empId) {
        (teamsByEmployee[empId] = teamsByEmployee[empId] || []).push(team);
      });
    });
    Object.keys(teamsByEmployee).forEach(function (empId) {
      var teamsFor = teamsByEmployee[empId];
      if (teamsFor.length > 1) {
        addViolation({ ruleId: 'hard_10_double_booking', ruleName: 'No employee in two places at once', severity: 'hard', date: dateStr, employeeIds: [empId], description: 'This employee is assigned to ' + teamsFor.length + ' teams (' + teamsFor.join(', ') + ') on ' + dateStr + '.', suggestedFix: { action: 'reassign_employee', date: dateStr, employeeId: empId } });
      }
    });
  });

  var collisions = [];
  Object.keys(collisionKeys).forEach(function (k) {
    var ruleIds = collisionKeys[k].filter(function (id, i, arr) { return arr.indexOf(id) === i; });
    if (ruleIds.length > 1) {
      var parts = k.split('|');
      collisions.push({ date: parts[0], clientId: parts[1], ruleIds: ruleIds, description: 'Multiple hard rules conflict for this client on this date -- needs a human decision, not an automatic fix.' });
    }
  });

  return { valid: violations.length === 0, violationCount: violations.length, violations: violations, collisions: collisions };
}

// =====================================================================
// Component 2 -- soft rule fitness scorer. No AI involved. Only
// meaningful on a proposal that already passes Component 1.
// =====================================================================
var SCHED_SOFT_RULE_KEYS = [
  'client_preferred_time', 'client_preferred_team', 'client_preferred_day',
  'route_geographic_clustering', 'revenue_per_employee_target', 'team_consistency',
  'soft_employee_incompatibilities', 'overtime_avoidance', 'workload_balance',
  'preferred_driver_assignment', 'preferred_team_leader_assignment'
];

function _schedEachNonCancelledJob(proposal, fn) {
  proposal.dates.forEach(function (dateStr) {
    var day = proposal.days[dateStr];
    if (!day) return;
    day.jobs.forEach(function (job) {
      if (job.cancelled) return;
      fn(job, proposal.clientsById[job.clientId], dateStr, day);
    });
  });
}

function _schedScoreClientPrefTime(proposal) {
  var total = 0, count = 0, skipped = 0, violations = [];
  _schedEachNonCancelledJob(proposal, function (job, client, dateStr) {
    if (!client || !client.pref_time || client.pref_time === 'anytime') { skipped++; return; }
    var startMins = jobStartMins(job);
    if (startMins == null) { skipped++; return; }
    count++;
    var ok = _pentaSchedTimeWithinWindow(startMins, client.pref_time);
    total += ok ? 1 : 0;
    if (!ok) violations.push({ date: dateStr, clientId: client.id, teamId: job.team, description: (client.fn || '') + ' ' + (client.ln || '') + ' scheduled outside her preferred time window on ' + dateStr + '.', impact: -1 });
  });
  return { rawScore: count ? total / count : 1, scoredCount: count, skippedCount: skipped, violations: violations };
}

function _schedScoreClientPrefTeam(proposal) {
  var total = 0, count = 0, skipped = 0, violations = [];
  _schedEachNonCancelledJob(proposal, function (job, client, dateStr) {
    if (!client || !client.pref_team_id) { skipped++; return; }
    var prefTeam = (typeof PentaTeams !== 'undefined' && PentaTeams.getById) ? PentaTeams.getById(client.pref_team_id) : null;
    if (!prefTeam) { skipped++; return; }
    count++;
    var ok = job.team === prefTeam.name;
    total += ok ? 1 : 0;
    if (!ok) violations.push({ date: dateStr, clientId: client.id, teamId: job.team, description: (client.fn || '') + ' ' + (client.ln || '') + ' is not with her preferred team on ' + dateStr + '.', impact: -1 });
  });
  return { rawScore: count ? total / count : 1, scoredCount: count, skippedCount: skipped, violations: violations };
}

function _schedScoreClientPrefDay(proposal) {
  var total = 0, count = 0, skipped = 0, violations = [];
  var dayAbbr = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
  _schedEachNonCancelledJob(proposal, function (job, client, dateStr) {
    if (!client || !client.pref_day) { skipped++; return; }
    var prefDays = (typeof prefDayParse === 'function') ? prefDayParse(client.pref_day) : [];
    if (!prefDays.length) { skipped++; return; }
    count++;
    var weekday = dayAbbr[_pentaIsoToLocalDate(dateStr).getDay()];
    var ok = prefDays.indexOf(weekday) !== -1;
    total += ok ? 1 : 0;
    if (!ok) violations.push({ date: dateStr, clientId: client.id, teamId: job.team, description: (client.fn || '') + ' ' + (client.ln || '') + ' is scheduled on a non-preferred day (' + dateStr + ').', impact: -1 });
  });
  return { rawScore: count ? total / count : 1, scoredCount: count, skippedCount: skipped, violations: violations };
}

function _schedScoreGeoClustering(proposal, config) {
  var total = 0, count = 0, skipped = 0, violations = [];
  var expectedMiles = (config && config.expected_route_miles_per_team_day) || 25;
  proposal.dates.forEach(function (dateStr) {
    var day = proposal.days[dateStr];
    if (!day) return;
    Object.keys(day.teams).forEach(function (team) {
      var teamJobs = day.jobs.filter(function (j) { return j.team === team && !j.cancelled; });
      var withCoords = teamJobs.map(function (j) {
        var c = proposal.clientsById[j.clientId];
        return (c && c.lat != null && c.lng != null) ? { job: j, lat: c.lat, lng: c.lng } : null;
      }).filter(Boolean);
      if (withCoords.length < 2) { skipped += teamJobs.length; return; }
      withCoords.sort(function (a, b) { return (a.job.flexible ? 1 : 0) - (b.job.flexible ? 1 : 0) || (a.job.time || '').localeCompare(b.job.time || ''); });
      var totalMiles = 0, backtracks = 0;
      for (var i = 1; i < withCoords.length; i++) {
        var d = _haversineMiles(withCoords[i - 1].lat, withCoords[i - 1].lng, withCoords[i].lat, withCoords[i].lng);
        if (d != null) totalMiles += d;
        if (d != null && i >= 2) {
          var prevLeg = _haversineMiles(withCoords[i - 2].lat, withCoords[i - 2].lng, withCoords[i - 1].lat, withCoords[i - 1].lng);
          if (prevLeg != null && d > prevLeg * 1.5) backtracks++;
        }
      }
      count += withCoords.length;
      var rawScore = Math.max(0, Math.min(1, 1 - (totalMiles + backtracks * 2) / expectedMiles));
      total += rawScore * withCoords.length;
      if (rawScore < 0.5) violations.push({ date: dateStr, teamId: team, description: 'Team ' + team + ' on ' + dateStr + ' drove roughly ' + totalMiles.toFixed(1) + ' miles between stops' + (backtracks ? ' with ' + backtracks + ' likely backtrack(s)' : '') + '.', impact: -(1 - rawScore) });
    });
  });
  return { rawScore: count ? total / count : 1, scoredCount: count, skippedCount: skipped, violations: violations };
}

function _schedScoreRevenuePerEmployee(proposal, config) {
  config = config || {};
  var total = 0, count = 0, violations = [];
  var floorDollars = (config.revenue_per_employee_floor_cents != null ? config.revenue_per_employee_floor_cents : 20000) / 100;
  var targetDollars = (config.target_revenue_per_employee_hour_cents != null ? config.target_revenue_per_employee_hour_cents : 32500) / 100;
  proposal.dates.forEach(function (dateStr) {
    var day = proposal.days[dateStr];
    if (!day) return;
    Object.keys(day.teams).forEach(function (team) {
      var t = day.teams[team];
      if (!t.stats || !t.employeeIds.length || t.stats.houses <= 0) return;
      count++;
      var perEmployee = t.stats.revenue / t.employeeIds.length;
      var rawScore = Math.max(0, Math.min(1, perEmployee / targetDollars));
      total += rawScore;
      if (perEmployee < floorDollars) {
        violations.push({ date: dateStr, teamId: team, description: 'Team ' + team + ' on ' + dateStr + ' is earning $' + perEmployee.toFixed(0) + '/employee -- below the $' + floorDollars.toFixed(0) + ' floor (strong soft violation).', impact: -(1 - rawScore) });
      }
    });
  });
  return { rawScore: count ? total / count : 1, scoredCount: count, skippedCount: 0, violations: violations };
}

function _schedScoreTeamConsistency(proposal) {
  var total = 0, count = 0, skipped = 0, violations = [];
  var historyCache = {};
  function historyFor(clientId) {
    if (historyCache[clientId]) return historyCache[clientId];
    var history = (typeof jobs !== 'undefined' ? jobs : []).filter(function (j) {
      return j.clientId === clientId && !j.cancelled && j.date < proposal.fromDate;
    }).sort(function (a, b) { return b.date.localeCompare(a.date); }).slice(0, 3).map(function (j) { return j.team; });
    historyCache[clientId] = history;
    return history;
  }
  _schedEachNonCancelledJob(proposal, function (job, client, dateStr) {
    if (!client) { skipped++; return; }
    var history = historyFor(client.id);
    if (!history.length) { skipped++; return; }
    count++;
    var matches = history.filter(function (t) { return t === job.team; }).length;
    var rawScore = matches / history.length;
    total += rawScore;
    if (rawScore < 0.5) violations.push({ date: dateStr, clientId: client.id, teamId: job.team, description: (client.fn || '') + ' ' + (client.ln || '') + ' is with a different team than her usual on ' + dateStr + '.', impact: -(1 - rawScore) });
  });
  return { rawScore: count ? total / count : 1, scoredCount: count, skippedCount: skipped, violations: violations };
}

function _schedScoreSoftIncompatibilities(proposal) {
  var total = 0, count = 0, violations = [];
  proposal.dates.forEach(function (dateStr) {
    var day = proposal.days[dateStr];
    if (!day) return;
    Object.keys(day.teams).forEach(function (team) {
      var ids = day.teams[team].employeeIds;
      var pairCount = 0, badCount = 0;
      for (var i = 0; i < ids.length; i++) {
        for (var j = i + 1; j < ids.length; j++) {
          pairCount++;
          var pairs = window.PentaEmployeeCompat ? window.PentaEmployeeCompat.pairsFor(ids[i]) : { soft: [] };
          if (pairs.soft.indexOf(ids[j]) !== -1) {
            badCount++;
            violations.push({ date: dateStr, teamId: team, employeeIds: [ids[i], ids[j]], description: 'Team ' + team + ' on ' + dateStr + ' pairs two employees who prefer not to work together.', impact: -1 });
          }
        }
      }
      if (pairCount > 0) { count++; total += 1 - (badCount / pairCount); }
    });
  });
  return { rawScore: count ? total / count : 1, scoredCount: count, skippedCount: 0, violations: violations };
}

function _schedScoreOvertimeAvoidance(proposal, config) {
  var maxHours = (config && config.max_weekly_hours_before_overtime) || 40;
  var hoursByEmployee = {};
  proposal.dates.forEach(function (dateStr) {
    var day = proposal.days[dateStr];
    if (!day) return;
    day.jobs.forEach(function (job) {
      if (job.cancelled || !job.team || !day.teams[job.team]) return;
      var mins = 0;
      try { mins = getJobDurationMins(job); } catch (e) { mins = 0; }
      var crew = day.teams[job.team].employeeIds;
      crew.forEach(function (empId) { hoursByEmployee[empId] = (hoursByEmployee[empId] || 0) + mins / 60 / crew.length; });
    });
  });
  var ids = Object.keys(hoursByEmployee);
  if (!ids.length) return { rawScore: 1, scoredCount: 0, skippedCount: 0, violations: [] };
  var total = 0, violations = [];
  ids.forEach(function (empId) {
    var hrs = hoursByEmployee[empId];
    var rawScore = hrs <= maxHours ? 1 : Math.max(0, 1 - (hrs - maxHours) / maxHours);
    total += rawScore;
    if (hrs > maxHours) violations.push({ employeeIds: [empId], description: 'An employee is estimated at ' + hrs.toFixed(1) + 'h across this range (estimated from job durations, not GPS) -- over the ' + maxHours + 'h overtime threshold.', impact: -(1 - rawScore) });
  });
  return { rawScore: total / ids.length, scoredCount: ids.length, skippedCount: 0, violations: violations };
}

function _schedScoreWorkloadBalance(proposal) {
  var total = 0, count = 0, violations = [];
  proposal.dates.forEach(function (dateStr) {
    var day = proposal.days[dateStr];
    if (!day) return;
    var houseCounts = Object.keys(day.teams).map(function (team) { return day.teams[team].stats ? day.teams[team].stats.houses : 0; }).filter(function (h) { return h > 0; });
    if (houseCounts.length < 2) return;
    count++;
    var mean = houseCounts.reduce(function (a, b) { return a + b; }, 0) / houseCounts.length;
    var variance = houseCounts.reduce(function (a, b) { return a + Math.pow(b - mean, 2); }, 0) / houseCounts.length;
    var rawScore = mean > 0 ? Math.max(0, Math.min(1, 1 - (Math.sqrt(variance) / mean))) : 1;
    total += rawScore;
    if (rawScore < 0.6) violations.push({ date: dateStr, description: 'Workload is uneven across teams on ' + dateStr + ' (house counts: ' + houseCounts.join(', ') + ').', impact: -(1 - rawScore) });
  });
  return { rawScore: count ? total / count : 1, scoredCount: count, skippedCount: 0, violations: violations };
}

// Neither client nor employee has a stored "preferred driver/leader"
// field anywhere in the schema -- derived from history instead, same
// approach as team consistency (whichever driver/leader a client has
// actually had most often in her last 5 real visits, when that's at
// least 2 of 5). Flagged in the build plan as a default interpretation
// for the business owner to correct if a literal stored field was meant.
function _schedScorePreferredDriverOrLeader(proposal, roleCode) {
  var total = 0, count = 0, violations = [];
  var historyCache = {};
  function usualPersonFor(clientId) {
    if (historyCache[clientId] !== undefined) return historyCache[clientId];
    var pastJobs = (typeof jobs !== 'undefined' ? jobs : []).filter(function (j) {
      return j.clientId === clientId && !j.cancelled && j.date < proposal.fromDate;
    }).sort(function (a, b) { return b.date.localeCompare(a.date); }).slice(0, 5);
    var counts = {};
    pastJobs.forEach(function (j) {
      getUnifiedRoster(j.date).forEach(function (e) {
        if (_pentaSchedEffectiveTeam(e.id, j.date, e) === j.team && Array.isArray(e.role) && e.role.indexOf(roleCode) !== -1) {
          counts[e.id] = (counts[e.id] || 0) + 1;
        }
      });
    });
    var best = null, bestCount = 0;
    Object.keys(counts).forEach(function (id) { if (counts[id] > bestCount) { best = id; bestCount = counts[id]; } });
    historyCache[clientId] = (best && bestCount >= 2) ? best : null;
    return historyCache[clientId];
  }
  _schedEachNonCancelledJob(proposal, function (job, client, dateStr, day) {
    if (!client || !job.team || !day.teams[job.team]) return;
    var usual = usualPersonFor(client.id);
    if (!usual) return;
    count++;
    var present = day.teams[job.team].employeeIds.indexOf(usual) !== -1;
    total += present ? 1 : 0;
    if (!present) violations.push({ date: dateStr, clientId: client.id, teamId: job.team, description: (client.fn || '') + ' ' + (client.ln || '') + ' usually has a specific ' + (roleCode === 'D' ? 'driver' : 'team leader') + ' who isn\\'t on her crew on ' + dateStr + '.', impact: -1 });
  });
  return { rawScore: count ? total / count : 1, scoredCount: count, skippedCount: 0, violations: violations };
}
function _schedScorePreferredDriver(proposal) { return _schedScorePreferredDriverOrLeader(proposal, 'D'); }
function _schedScorePreferredLeader(proposal) { return _schedScorePreferredDriverOrLeader(proposal, 'TL'); }

function _schedScoreOneSoftRule(ruleKey, proposal, config) {
  switch (ruleKey) {
    case 'client_preferred_time': return _schedScoreClientPrefTime(proposal);
    case 'client_preferred_team': return _schedScoreClientPrefTeam(proposal);
    case 'client_preferred_day': return _schedScoreClientPrefDay(proposal);
    case 'route_geographic_clustering': return _schedScoreGeoClustering(proposal, config);
    case 'revenue_per_employee_target': return _schedScoreRevenuePerEmployee(proposal, config);
    case 'team_consistency': return _schedScoreTeamConsistency(proposal);
    case 'soft_employee_incompatibilities': return _schedScoreSoftIncompatibilities(proposal);
    case 'overtime_avoidance': return _schedScoreOvertimeAvoidance(proposal, config);
    case 'workload_balance': return _schedScoreWorkloadBalance(proposal);
    case 'preferred_driver_assignment': return _schedScorePreferredDriver(proposal);
    case 'preferred_team_leader_assignment': return _schedScorePreferredLeader(proposal);
    default: return { rawScore: 1, scoredCount: 0, skippedCount: 0, violations: [] };
  }
}

// weights: rows from business_scheduling_soft_rule_weights for this
// business, [{rule_key, priority, enabled}]. config: the
// business_scheduling_rules_config row, PLUS target_revenue_per_
// employee_hour_cents merged in from business_profit_targets by the
// caller -- this function never queries the DB itself.
//
// Weighting: priority rank orders an exponential-decay curve (rank 1
// worth ~2x rank 2, ~4x rank 3, ...), not a second hand-tuned weight
// number that could disagree with priority. This matches the
// conflict-resolution policy's own language ("client preference wins
// almost always," "revenue target is aspirational, never blocking")
// without a second knob to keep in sync with the first.
function scoreScheduleSoftRules(proposal, config, weights) {
  config = config || {};
  weights = (weights || []).filter(function (w) { return SCHED_SOFT_RULE_KEYS.indexOf(w.rule_key) !== -1; });
  var enabled = weights.filter(function (w) { return w.enabled; }).sort(function (a, b) { return a.priority - b.priority; });
  var n = enabled.length;
  var denom = 0;
  enabled.forEach(function (w, idx) { denom += Math.pow(2, n - 1 - idx); });

  var breakdown = [], totalScore = 0, totalMax = 0;
  enabled.forEach(function (w, idx) {
    var weight = denom > 0 ? Math.pow(2, n - 1 - idx) / denom : 0;
    var result = _schedScoreOneSoftRule(w.rule_key, proposal, config);
    var weightedScore = weight * 1000 * result.rawScore;
    var maxWeightedScore = weight * 1000;
    totalScore += weightedScore;
    totalMax += maxWeightedScore;
    breakdown.push({
      ruleId: w.rule_key, ruleName: (typeof SCHEDULING_SOFT_RULE_LABELS !== 'undefined' && SCHEDULING_SOFT_RULE_LABELS[w.rule_key]) || w.rule_key,
      enabled: true, priority: w.priority, weight: weight, rawScore: result.rawScore,
      weightedScore: weightedScore, maxWeightedScore: maxWeightedScore,
      scoredJobCount: result.scoredCount, skippedJobCount: result.skippedCount, violations: result.violations
    });
  });
  weights.filter(function (w) { return !w.enabled; }).forEach(function (w) {
    breakdown.push({ ruleId: w.rule_key, ruleName: (typeof SCHEDULING_SOFT_RULE_LABELS !== 'undefined' && SCHEDULING_SOFT_RULE_LABELS[w.rule_key]) || w.rule_key, enabled: false, priority: w.priority, weight: 0, rawScore: null, weightedScore: 0, maxWeightedScore: 0, scoredJobCount: 0, skippedJobCount: 0, violations: [] });
  });

  return { score: Math.round(totalScore), maxScore: Math.round(totalMax), breakdown: breakdown };
}
'''

edits = [
    (
        "insert the engine (proposal builder + Component 1 + Component 2) right after _haversineMiles",
        "function _haversineMiles(lat1, lng1, lat2, lng2) {\n"
        "  if (lat1 == null || lng1 == null || lat2 == null || lng2 == null) return null;\n"
        "  var R = 3958.8;\n"
        "  var dLat = (lat2 - lat1) * Math.PI / 180;\n"
        "  var dLng = (lng2 - lng1) * Math.PI / 180;\n"
        "  var a = Math.sin(dLat/2) * Math.sin(dLat/2) +\n"
        "          Math.cos(lat1*Math.PI/180) * Math.cos(lat2*Math.PI/180) *\n"
        "          Math.sin(dLng/2) * Math.sin(dLng/2);\n"
        "  return 2 * R * Math.asin(Math.sqrt(a));\n"
        "}\n",
        "function _haversineMiles(lat1, lng1, lat2, lng2) {\n"
        "  if (lat1 == null || lng1 == null || lat2 == null || lng2 == null) return null;\n"
        "  var R = 3958.8;\n"
        "  var dLat = (lat2 - lat1) * Math.PI / 180;\n"
        "  var dLng = (lng2 - lng1) * Math.PI / 180;\n"
        "  var a = Math.sin(dLat/2) * Math.sin(dLat/2) +\n"
        "          Math.cos(lat1*Math.PI/180) * Math.cos(lat2*Math.PI/180) *\n"
        "          Math.sin(dLng/2) * Math.sin(dLng/2);\n"
        "  return 2 * R * Math.asin(Math.sqrt(a));\n"
        "}\n"
        + ENGINE_CODE,
    ),
]

apply_edits(edits)
