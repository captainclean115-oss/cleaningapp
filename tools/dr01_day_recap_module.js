// ═══ Day Recap: morning plan vs. what GPS says got done (Tom 2026-12-18) ═══
// Morning plan = Supabase's 6:30 AM copy of the day (day_plan_snapshots,
// migration 146). End of day = houses a team van actually stopped at for
// 10+ minutes (Geotab), crew paid hours from saved hours or the van's
// GPS day. Same wage + tax math as the board's payroll check. Read only.
window.PentaDayRecap = (function () {
  var MIN_VISIT = 10;
  // Pure: which of the day's jobs a van stayed at. teamStops: {team: stopList}.
  // A job is credited once, to the first van seen there (own team first).
  function creditVisits(teamStops, dayJobs, matchFn) {
    var got = {};
    Object.keys(teamStops || {}).forEach(function (team) {
      (teamStops[team] || []).forEach(function (s) {
        if (!s || s.isDepot || !s.inTime || !s.outTime) return;
        if ((s.outTime - s.inTime) / 60000 < MIN_VISIT) return;
        var m = matchFn(s.lat, s.lng, s.addr, dayJobs, team);
        if (!m || !m.scheduled) return;
        var cands = dayJobs.filter(function (j) { return j.clientId === m.id && !got[j.db_id || j.id]; });
        if (!cands.length) return;
        var own = cands.filter(function (j) { return j.team === team; });
        var j = (own.length ? own : cands)[0];
        got[j.db_id || j.id] = { team: team, inTime: s.inTime, outTime: s.outTime };
      });
    });
    return got;
  }
  function key(j) { return j.db_id || j.id; }
  // Pure. input: { morning:[job], now:[job], visits:{key:{team}}, teams:{team:{planPeople, planDriveMins,
  //   gps:bool, actualPeople:[{name,pay_rate,paidMins}]}}, price(j), dur(j), cfg }
  function compare(input) {
    var P = window.PentaPayTarget, C = P.norm(input.cfg);
    var price = input.price, dur = input.dur;
    var nowByKey = {};
    (input.now || []).forEach(function (j) { nowByKey[key(j)] = j; });
    var morningKeys = {};
    var teamsOut = {};
    function T(team) {
      return teamsOut[team] || (teamsOut[team] = { team: team,
        plan: { houses: 0, rev: 0, cleanMins: 0, stat: null },
        actual: { houses: 0, rev: 0, cost: 0, pay: 0, tax: 0, hours: 0, pct: null, gps: false, people: [] } });
    }
    (input.morning || []).forEach(function (j) {
      morningKeys[key(j)] = true;
      var t = T(j.team || '—');
      t.plan.houses++; t.plan.rev += price(j); t.plan.cleanMins += dur(j);
    });
    var visits = input.visits || {};
    var all = (input.morning || []).slice();
    (input.now || []).forEach(function (j) { if (!morningKeys[key(j)]) all.push(j); });
    var added = [];
    all.forEach(function (j) {
      var v = visits[key(j)];
      if (!v) return;
      var t = T(v.team);
      t.actual.houses++; t.actual.rev += price(j);
      if (!morningKeys[key(j)]) added.push({ job: j, team: v.team, price: price(j) });
    });
    var teamInfo = input.teams || {};
    Object.keys(teamInfo).forEach(function (team) { T(team); });
    Object.keys(teamsOut).forEach(function (team) {
      var t = teamsOut[team], info = teamInfo[team] || {};
      var paid = t.plan.cleanMins + (info.planDriveMins || 0);
      t.plan.paidMins = paid;
      t.plan.people = (info.planPeople || []).length;
      t.plan.stat = t.plan.houses ? P.teamStat(t.plan.rev, info.planPeople || [], paid, C) : null;
      t.actual.gps = !!info.gps;
      (info.actualPeople || []).forEach(function (p) {
        if (!(p.paidMins > 0)) return;
        var pc = P.personCost(p, p.paidMins, C);
        t.actual.people.push(pc);
        t.actual.pay += pc.pay; t.actual.tax += pc.tax; t.actual.cost += pc.cost; t.actual.hours += pc.hours;
      });
      t.actual.pct = t.actual.rev > 0 && t.actual.cost > 0 ? t.actual.cost / t.actual.rev * 100 : null;
      t.actual.status = P.status(t.actual.pct, C);
    });
    var missed = [];
    (input.morning || []).forEach(function (j) {
      if (visits[key(j)]) return;
      var n = nowByKey[key(j)], now;
      if (!n) now = 'removed from the schedule';
      else if (n.cancelled) now = 'cancelled in Penta';
      else if (n.team !== j.team) now = 'moved to ' + n.team;
      else now = 'still on the schedule';
      missed.push({ job: j, team: j.team, price: price(j), now: now, teamHadGps: !!(teamInfo[j.team] && teamInfo[j.team].gps) });
    });
    var tot = { plan: { houses: 0, rev: 0, cost: 0, pending: false }, actual: { houses: 0, rev: 0, cost: 0, hours: 0 } };
    Object.keys(teamsOut).forEach(function (team) {
      var t = teamsOut[team];
      tot.plan.houses += t.plan.houses; tot.plan.rev += t.plan.rev;
      if (t.plan.stat) tot.plan.cost += t.plan.stat.cost;
      tot.actual.houses += t.actual.houses; tot.actual.rev += t.actual.rev; tot.actual.cost += t.actual.cost; tot.actual.hours += t.actual.hours;
    });
    tot.plan.pct = tot.plan.rev > 0 && tot.plan.cost > 0 ? tot.plan.cost / tot.plan.rev * 100 : null;
    tot.actual.pct = tot.actual.rev > 0 && tot.actual.cost > 0 ? tot.actual.cost / tot.actual.rev * 100 : null;
    tot.plan.status = P.status(tot.plan.pct, C);
    tot.actual.status = P.status(tot.actual.pct, C);
    var order = Object.keys(teamsOut).sort(function (a, b) { return String(a).localeCompare(String(b), undefined, { numeric: true }); });
    return { teams: order.map(function (k) { return teamsOut[k]; }), totals: tot, missed: missed, added: added, target: C.target_pct };
  }
  function routeMins(stops) {
    return new Promise(function (resolve) {
      if (!window.PentaDriveLegs || stops.length < 2) return resolve(0);
      var done = false;
      var timer = setTimeout(function () { if (!done) { done = true; resolve(0); } }, 8000);
      try {
        window.PentaDriveLegs.route(stops, function (legs) {
          if (done) return; done = true; clearTimeout(timer);
          resolve((legs || []).reduce(function (m, l) { return m + (l.mins || 0); }, 0));
        });
      } catch (e) { if (!done) { done = true; clearTimeout(timer); resolve(0); } }
    });
  }
  function enrich(row) {
    var j = window.PentaJobs._transformRow(row);
    return j ? _enrichJobFromCache(j) : null;
  }
  // Gather everything for one day and run compare().
  async function load(dk, onProgress) {
    var sb = window.supabaseClient || (window.PentaAuth && window.PentaAuth.client);
    var bid = window.PentaTenant && window.PentaTenant.current && window.PentaTenant.current();
    if (!sb || !bid) throw new Error('Not signed in');
    var tz = _pentaBusinessTimezone();
    var p = dk.split('-').map(Number);
    var dayStart = _bizWallClockToUtc(p[0], p[1], p[2], 0, 0, 0, tz);
    var got = await Promise.all([
      sb.from('day_plan_snapshots').select('taken_at, jobs').eq('business_id', bid).eq('plan_date', dk).maybeSingle(),
      sb.from('jobs').select('*').eq('business_id', bid).eq('date', dk),
      window.PentaPayTarget.load(true)
    ]);
    if (got[1].error) throw got[1].error;
    var nowRows = got[1].data || [];
    var snap = got[0] && !got[0].error ? got[0].data : null;
    var morningRows, source;
    if (snap && Array.isArray(snap.jobs)) {
      morningRows = snap.jobs.filter(function (r) { return r.status !== 'cancelled'; });
      source = { kind: 'snapshot', at: snap.taken_at };
    } else {
      // No morning copy for this day (before the copies started): the
      // schedule as it is now, plus anything cancelled on or after that day.
      morningRows = nowRows.filter(function (r) { return r.status !== 'cancelled' || (r.cancelled_at && new Date(r.cancelled_at) >= dayStart); });
      source = { kind: 'now' };
    }
    var morning = morningRows.map(enrich).filter(Boolean);
    var now = nowRows.map(enrich).filter(Boolean);
    var dayJobs = morning.slice();
    var seen = {};
    morning.forEach(function (j) { seen[key(j)] = true; });
    now.forEach(function (j) { if (!seen[key(j)]) dayJobs.push(j); });
    var teamNames = _pentaTeamNames();
    morning.concat(now).forEach(function (j) { if (j.team && teamNames.indexOf(j.team) === -1) teamNames.push(j.team); });
    var teams = {}, teamStops = {};
    var emps = {};
    ((window.PentaEmployees && window.PentaEmployees.listSync && window.PentaEmployees.listSync()) || []).forEach(function (e) { emps[e.id] = e; });
    for (var i = 0; i < teamNames.length; i++) {
      var team = teamNames[i];
      var planJobs = morning.filter(function (j) { return j.team === team; });
      var elig = null;
      try { elig = _teamHoursEligibility(team, dk); } catch (e) {}
      var crew = elig ? elig.included : [];
      if (!planJobs.length && !crew.length) continue;
      if (onProgress) onProgress(team);
      var planPeople = (typeof getTeamEmployees === 'function' ? getTeamEmployees(team, dk) : []).map(function (e) { return { name: e.name, pay_rate: e.pay_rate != null ? e.pay_rate : (emps[e.id] || {}).pay_rate }; });
      var office = _driveOfficeFor(team);
      var coords = planJobs.map(_getJobCoords).filter(Boolean);
      var planDriveMins = coords.length ? await routeMins((office ? [office] : []).concat(coords).concat(office ? [office] : [])) : 0;
      var detail = null;
      if (crew.length) { try { detail = await _fetchTeamDayGpsDetail(team, dk); } catch (e) { detail = null; } }
      var gps = detail && detail.gps && detail.gps.available ? detail.gps : null;
      if (detail && detail.stopList) teamStops[team] = detail.stopList;
      var actualPeople = crew.map(function (e) {
        var ov = (typeof getEmpHours === 'function') ? getEmpHours(e.id, dk) : null;
        var mins = ov && parseFloat(ov.hours) > 0 ? parseFloat(ov.hours) * 60 : (gps && gps.hours > 0 ? gps.hours * 60 : 0);
        return { name: e.name, pay_rate: e.pay_rate != null ? e.pay_rate : (emps[e.id] || {}).pay_rate, paidMins: mins, saved: !!(ov && parseFloat(ov.hours) > 0) };
      });
      teams[team] = { planPeople: planPeople, planDriveMins: planDriveMins, gps: !!gps,
        gpsStart: gps ? gps.start : null, gpsEnd: gps ? gps.end : null, actualPeople: actualPeople };
    }
    var visits = creditVisits(teamStops, dayJobs, matchStopToClientGeo);
    var res = compare({ morning: morning, now: now, visits: visits, teams: teams, cfg: got[2],
      price: function (j) { return _pentaResolveJobPrice(j).amount || 0; },
      dur: function (j) { return getJobDurationMins(j) || 0; } });
    res.source = source; res.date = dk; res.teamInfo = teams;
    return res;
  }
  return { creditVisits: creditVisits, compare: compare, load: load };
})();

var _drGen = 0;
function closeDayRecap() {
  _drGen++;
  var o = document.getElementById('day-recap-overlay');
  if (o) o.remove();
}
function _drTodayKey() {
  var tp = _bizTodayParts(_pentaBusinessTimezone());
  return tp.y + '-' + String(tp.m).padStart(2, '0') + '-' + String(tp.d).padStart(2, '0');
}
function _drShift(dk, n) {
  var d = new Date(dk + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
function openDayRecap(dk) {
  var role = (typeof getCurrentAppRole === 'function') ? getCurrentAppRole() : null;
  if (['owner', 'admin', 'manager'].indexOf(role) === -1 || (typeof _pentaCan === 'function' && !_pentaCan('see_team_revenue'))) {
    alert('Only owners, admins, and managers can see the day recap.');
    return;
  }
  var o = document.getElementById('day-recap-overlay');
  if (!o) {
    o = document.createElement('div');
    o.id = 'day-recap-overlay';
    o.style.cssText = 'position:fixed;inset:0;z-index:9700;background:var(--surface);display:flex;flex-direction:column;font-family:\'DM Sans\',sans-serif';
    document.body.appendChild(o);
  }
  dk = dk || _drTodayKey();
  var btn = 'background:var(--surface2);border:1px solid var(--border);color:var(--text);font-family:inherit;font-size:13px;font-weight:700;padding:8px 10px;border-radius:9px;cursor:pointer';
  o.innerHTML = '<div style="padding:16px 20px;display:flex;align-items:center;justify-content:space-between;border-bottom:1px solid var(--border);flex-shrink:0">'
    + '<div style="font-size:17px;font-weight:700;color:var(--text)">Day recap</div>'
    + '<button onclick="closeDayRecap()" aria-label="Close" style="background:var(--surface2);border:1px solid var(--border);color:var(--text);width:32px;height:32px;border-radius:50%;font-size:18px;cursor:pointer;font-family:inherit;padding:0">&times;</button></div>'
    + '<div style="display:flex;gap:8px;align-items:center;padding:10px 16px;border-bottom:1px solid var(--border);flex-shrink:0">'
    + '<button style="' + btn + '" onclick="openDayRecap(\'' + _drShift(dk, -1) + '\')">‹</button>'
    + '<input id="dr-date" type="date" value="' + dk + '" onchange="openDayRecap(this.value)" style="flex:1;' + btn + ';font-weight:600">'
    + '<button style="' + btn + '" onclick="openDayRecap(\'' + _drShift(dk, 1) + '\')">›</button>'
    + '<button style="' + btn + '" onclick="openDayRecap()">Today</button></div>'
    + '<div id="dr-body" style="flex:1;overflow-y:auto;-webkit-overflow-scrolling:touch;padding:14px 16px 40px"><div style="color:var(--muted);font-size:14px">Loading the day…</div></div>';
  var gen = ++_drGen;
  window.PentaDayRecap.load(dk, function (team) {
    var b = document.getElementById('dr-body');
    if (b && gen === _drGen) b.innerHTML = '<div style="color:var(--muted);font-size:14px">Checking GPS for ' + String(team).replace(/</g, '&lt;') + '…</div>';
  }).then(function (res) {
    if (gen === _drGen) _drRender(res);
  }, function (e) {
    var b = document.getElementById('dr-body');
    if (b && gen === _drGen) b.innerHTML = '<div style="color:var(--red);font-size:14px">Could not load: ' + String(e && e.message || e).replace(/</g, '&lt;') + '</div>';
  });
}
function _drRender(res) {
  var body = document.getElementById('dr-body');
  if (!body) return;
  var COLORS = { green: '#15803d', amber: '#b45309', red: '#dc2626', none: 'var(--muted)' };
  var money = function (v) { return '$' + Math.round(v || 0).toLocaleString('en-US'); };
  var pct = function (v) { return v == null ? '—' : Math.round(v) + '%'; };
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); };
  var hm = function (m) { m = Math.round(m || 0); var h = Math.floor(m / 60), r = m % 60; return h ? h + 'h' + (r ? ' ' + r + 'm' : '') : r + 'm'; };
  var tz = _pentaBusinessTimezone();
  var tm = function (d) { return d ? new Date(d).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: tz }) : ''; };
  var today = _drTodayKey();
  var T = res.totals;
  var col = function (title, x, note) {
    return '<div style="flex:1;min-width:0;padding:10px 12px;border:1px solid var(--border);border-radius:12px">'
      + '<div style="font-size:11px;font-weight:800;letter-spacing:0.06em;text-transform:uppercase;color:var(--muted)">' + title + '</div>'
      + '<div style="font-size:26px;font-weight:800;color:' + COLORS[x.status || 'none'] + '">' + pct(x.pct) + '</div>'
      + '<div style="font-size:13px;color:var(--text)">' + money(x.rev) + ' · ' + x.houses + ' house' + (x.houses === 1 ? '' : 's') + '</div>'
      + '<div style="font-size:12px;color:var(--muted)">' + money(x.cost) + ' crew cost' + (note || '') + '</div></div>';
  };
  var html = '';
  if (res.date >= today) html += '<div style="font-size:13px;color:#b45309;font-weight:700;margin-bottom:8px">' + (res.date === today ? 'Day still going — end-of-day numbers are so far.' : 'This day hasn\'t happened yet.') + '</div>';
  html += '<div style="font-size:12px;color:var(--muted);margin-bottom:8px">Target ' + res.target + '% payroll</div>';
  html += '<div style="display:flex;gap:10px">' + col('Morning plan', T.plan) + col('End of day (GPS)', T.actual, ' · ' + Math.round(T.actual.hours) + ' paid hrs') + '</div>';
  var lost = res.missed.reduce(function (s, m) { return s + m.price; }, 0);
  var gained = res.added.reduce(function (s, m) { return s + m.price; }, 0);
  html += '<div style="font-size:13px;color:var(--text);margin:10px 0 4px">'
    + (res.missed.length ? '<b>' + res.missed.length + '</b> planned house' + (res.missed.length === 1 ? '' : 's') + ' not seen on GPS (' + money(lost) + ')' : 'Every planned house shows on GPS.')
    + (res.added.length ? ' · <b>' + res.added.length + '</b> added during the day (' + money(gained) + ')' : '') + '</div>';
  html += res.teams.map(function (t) {
    var info = (res.teamInfo || {})[t.team] || {};
    var p = t.plan, a = t.actual;
    var crew = a.people.length ? a.people.map(function (x) { return esc(String(x.name || '').split(/\s+/)[0]) + ' ' + hm(x.hours * 60); }).join(' · ') : '';
    return '<div style="padding:10px 0;border-top:1px solid var(--border)">'
      + '<div style="display:flex;justify-content:space-between;align-items:baseline;gap:8px"><b style="font-size:15px;color:var(--text)">' + esc(t.team) + '</b>'
      + '<span style="font-size:13px;color:var(--muted)">' + (info.gps ? 'Van ' + tm(info.gpsStart) + ' – ' + tm(info.gpsEnd) : 'No GPS for this team') + '</span></div>'
      + '<div style="font-size:13px;color:var(--text);margin-top:3px">Morning: ' + p.houses + ' houses · ' + money(p.rev) + (p.stat ? ' · ' + p.people + ' cleaners ~' + hm(p.paidMins) + ' · <b style="color:' + COLORS[p.stat.status] + '">' + pct(p.stat.pct) + '</b>' : '') + '</div>'
      + '<div style="font-size:13px;color:var(--text);margin-top:2px">Actual: ' + a.houses + ' houses · ' + money(a.rev) + (a.cost ? ' · ' + money(a.cost) + ' cost · <b style="color:' + COLORS[a.status] + '">' + pct(a.pct) + '</b>' : '') + '</div>'
      + (crew ? '<div style="font-size:12px;color:var(--muted);margin-top:2px">Paid: ' + crew + '</div>' : '')
      + '</div>';
  }).join('');
  var row = function (m, extra) {
    return '<div style="font-size:13px;color:var(--text);padding:5px 0;border-top:1px solid var(--border)"><b>' + esc(m.job.clientName || 'Client') + '</b> · ' + esc(m.team) + ' · ' + money(m.price)
      + (extra ? '<div style="font-size:12px;color:var(--muted)">' + extra + '</div>' : '') + '</div>';
  };
  if (res.missed.length) {
    html += '<div style="font-size:11px;font-weight:800;letter-spacing:0.06em;text-transform:uppercase;color:var(--muted);margin-top:16px">Not seen on GPS — likely not done</div>'
      + res.missed.map(function (m) { return row(m, esc(m.now) + (m.teamHadGps ? '' : ' · team had no GPS, can\'t tell')); }).join('');
  }
  if (res.added.length) {
    html += '<div style="font-size:11px;font-weight:800;letter-spacing:0.06em;text-transform:uppercase;color:var(--muted);margin-top:16px">Done but not in the morning plan</div>'
      + res.added.map(function (m) { return row(m, ''); }).join('');
  }
  html += '<div style="font-size:11px;color:var(--muted);margin-top:14px;line-height:1.5">'
    + (res.source.kind === 'snapshot' ? 'Morning plan = the schedule as Supabase saved it at ' + tm(res.source.at) + '.' : 'No morning copy was saved for this day, so the morning plan is the schedule as it is now plus anything cancelled that day.')
    + ' A house counts as done when a team van stopped there 10+ minutes. Paid hours come from saved hours, otherwise the van\'s GPS day (lunch taken out). Same wage and tax math as the payroll check (Admin → Payroll target). Estimate only.</div>';
  body.innerHTML = html;
}
window.openDayRecap = openDayRecap;
window.closeDayRecap = closeDayRecap;

