// ═══ Smart Day (Tom 2026-12-13) ══════════════════════════════════════
// One button under the schedule board. It works out a better version of
// ONE day -- swapping houses between the teams already working that day
// and re-timing them -- to cut driving, then SHOWS the suggestions on
// the board as faded "ghost" cards with a dotted line from where each
// house is now. Nothing changes until Tom taps Apply.
//
// Rules the plan keeps:
//   • Same day only. Days never change (OMS cleans get a separate,
//     suggestion-only "could go on another day" list -- Tom checks she
//     wasn't promised the day and moves it himself).
//   • Strict (red) preferences are never broken. Soft ones may bend if
//     it saves enough driving; those cards show a yellow dot.
//   • A client with no time preference stays inside her arrival window
//     (scheduled time ±1h).
//   • Teams aren't over- or under-loaded: each keeps within one house of
//     today's count, no more than 90 extra cleaning minutes, never empty,
//     and is done by 5pm (or its current finish, if later).
//   • Only teams already working that day are used.
//   • Today: anything starting within 30 minutes (or already started)
//     stays put.
// Apply is locked until Jan 1, 2027 (Tom's rule: the imported schedule is
// not touched through Dec 31). Apply runs every move through the same
// preference safeguard as a normal move.
window.PentaSmartDay = (function () {
  var APPLY_FROM = '2027-01-01';
  var BIG_SHIFT = 10;          // minutes: smaller time changes ride along silently
  var MIN_SAVING = 10;         // don't bother Tom for less than this
  var YELLOW_COST = 15;        // a newly bent soft preference "costs" 15 drive-minutes
  var MOVE_COST = 8;           // each team change must earn its keep (a call to make)
  var RETIME_COST = 5;         // same for a start moved 10+ minutes
  var SHIFT_COST = 0.03;       // per minute a start time moves
  var DAY_END = 17 * 60;
  var state = null;            // { date, plan, pinned:{}, roadReady, ... }

  function toMins(t) { if (!t) return null; var p = String(t).split(':'); var h = parseInt(p[0], 10), m = parseInt(p[1] || 0, 10); return isNaN(h) ? null : h * 60 + (isNaN(m) ? 0 : m); }
  function hhmm(m) { m = Math.round(m); return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); }
  function label(m) { m = Math.round(m); var h = Math.floor(m / 60), mm = m % 60, ap = h >= 12 ? 'p' : 'a', h12 = h % 12 === 0 ? 12 : h % 12; return h12 + (mm ? ':' + String(mm).padStart(2, '0') : '') + ap; }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); }
  function hrs(m) { m = Math.round(m); return m < 60 ? m + 'm' : Math.floor(m / 60) + 'h ' + String(m % 60).padStart(2, '0') + 'm'; }

  // ── Engine (pure; everything it needs comes in through `input`) ──────
  // input = {
  //   teams: { B1: { startMin, startAt:{lat,lng}|null, office:{lat,lng}|null,
  //                  headcount, origCount, origClean, origEnd } },
  //   jobs: [{ id, team, start, dur, coords, client, origColor, pinned }],
  //   leg(a,b) -> {mins, miles, est}, color(jobLike, client) -> 'green'|'yellow'|'red'|null,
  //   window(client) -> [from,to]|null, hardTime(client) -> bool, headcount(team)
  // }
  function engine(input) {
    var teams = input.teams, J = {}, order = {};
    input.jobs.forEach(function (j) { J[j.id] = j; });
    Object.keys(teams).forEach(function (t) { order[t] = []; });
    input.jobs.slice().sort(function (a, b) { return a.start - b.start; }).forEach(function (j) { if (order[j.team]) order[j.team].push(j.id); });

    function legOf(a, b) { if (!a || !b) return { mins: 10, miles: 0, est: true }; return input.leg(a, b) || { mins: 10, miles: 0, est: true }; }
    function durOn(j, team) {
      var from = input.headcount(j.team), to = input.headcount(team);
      if (team === j.team || !from || !to) return j.dur;
      return Math.max(15, Math.round(j.dur * from / to));
    }

    // Lay a team's day out in this order. Returns null if it breaks a rule.
    var memo = {};
    var relaxed = false;
    function lay(team, ids) {
      var mk = (relaxed ? 'R' : '') + team + ':' + ids.join(',');
      if (memo[mk] !== undefined) return memo[mk];
      var T = teams[team], res = { drive: 0, miles: 0, est: false, penalty: 0, rows: [] };
      var n = ids.length;
      if (T.origCount > 0 && (n < 1 || Math.abs(n - T.origCount) > 1)) return (memo[mk] = null);
      var prevAt = T.startAt || T.office, t = T.startMin, clean = 0;
      for (var i = 0; i < n; i++) {
        var j = J[ids[i]];
        var arrive;
        if (i === 0) {
          arrive = T.startMin;
          var l0 = legOf(prevAt, j.coords);
          res.drive += l0.mins; res.miles += l0.miles; if (l0.est) res.est = true;
        } else {
          var l = legOf(prevAt, j.coords);
          res.drive += l.mins; res.miles += l.miles; if (l.est) res.est = true;
          arrive = t + l.mins;
        }
        // A house that stays on its team keeps its time when the crew can
        // get there (only later if it must). A house that switches teams may
        // start up to 1h earlier -- still inside her ±1h arrival window.
        // Later: arrival window (+1h), or up to +2h for someone with a time
        // preference (the dot shows if that bends it). Never past a strict
        // window -- unless she's already outside it today.
        var lo = team === j.team ? j.start : j.start - 60, hi;
        if (j.pinned) { if (team !== j.team) return (memo[mk] = null); lo = hi = j.start; }
        else {
          var w = input.window(j.client);
          if (w && input.hardTime(j.client)) hi = Math.max(j.start, Math.min(w[1], j.start + 120));
          else if (w) hi = j.start + 120;
          else hi = j.start + 60;
          if (w && input.hardTime(j.client) && team !== j.team) lo = Math.max(lo, Math.min(j.start, w[0]));
        }
        var start = Math.max(arrive, lo);
        if (start > lo) start = Math.ceil(start / 5) * 5;  // clean 5-minute starts
        if (start > hi) return (memo[mk] = null);
        var dur = durOn(j, team);
        var col = input.color({ id: j.id, clientId: j.clientId, team: team, date: j.date, time: hhmm(start), flexible: false }, j.client);
        if (col === 'red' && j.origColor !== 'red') return (memo[mk] = null);
        if (col === 'yellow' && j.origColor !== 'yellow' && j.origColor !== 'red') res.penalty += YELLOW_COST;
        if (team !== j.team) res.penalty += MOVE_COST;
        else if (Math.abs(start - j.start) >= BIG_SHIFT) res.penalty += RETIME_COST;
        res.penalty += SHIFT_COST * Math.abs(start - j.start);
        res.rows.push({ id: j.id, start: start, dur: dur, color: col });
        clean += dur;
        t = start + dur;
        prevAt = j.coords || prevAt;
      }
      if (n && T.office) { var lb = legOf(prevAt, T.office); res.drive += lb.mins; res.miles += lb.miles; if (lb.est) res.est = true; }
      if (n && !relaxed && t > T.endLimit) return (memo[mk] = null);
      if (clean > T.origClean + 90) return (memo[mk] = null);
      res.cost = res.drive + res.penalty;
      return (memo[mk] = res);
    }

    // Finish-time limit: 5pm, today's finish, or today's order re-laid
    // with these drive times -- whichever is latest.
    relaxed = true;
    Object.keys(order).forEach(function (t) {
      var r0 = lay(t, order[t]);
      var relaid = r0 && r0.rows.length ? r0.rows[r0.rows.length - 1].start + r0.rows[r0.rows.length - 1].dur : 0;
      teams[t].endLimit = Math.max(teams[t].origEnd, DAY_END, relaid);
    });
    relaxed = false;
    var cur = {}, frozen = {};
    Object.keys(order).forEach(function (t) { cur[t] = lay(t, order[t]); if (!cur[t]) frozen[t] = true; });
    var before = { drive: 0, miles: 0, est: false };
    var startOrder = {};
    Object.keys(order).forEach(function (t) {
      startOrder[t] = order[t].slice();
      // "Before" = today's real times, not re-laid: sum legs in time order.
      var T = teams[t], prev = T.startAt || T.office, ids = order[t];
      ids.forEach(function (id) { var l = legOf(prev, J[id].coords); before.drive += l.mins; before.miles += l.miles; if (l.est) before.est = true; prev = J[id].coords || prev; });
      if (ids.length && T.office) { var l = legOf(prev, T.office); before.drive += l.mins; before.miles += l.miles; if (l.est) before.est = true; }
    });
    // A team whose current day already can't be laid out under these rules
    // (e.g. the imported times are tighter than the real drives) is left
    // exactly as it is: nothing moves into or out of it.

    function tryMove() {
      var best = null, teamsList = Object.keys(order).filter(function (t) { return !frozen[t]; });
      teamsList.forEach(function (A) {
        order[A].forEach(function (id, ia) {
          if (J[id].pinned) return;
          var Awithout = order[A].slice(0, ia).concat(order[A].slice(ia + 1));
          var la = lay(A, Awithout);
          if (!la) return;
          teamsList.forEach(function (B) {
            var base = B === A ? Awithout : order[B];
            for (var p = 0; p <= base.length; p++) {
              if (B === A && p === ia) continue;
              var cand = base.slice(0, p).concat([id]).concat(base.slice(p));
              var lb = lay(B, cand);
              if (!lb) continue;
              var delta = B === A ? lb.cost - cur[A].cost : (la.cost + lb.cost) - (cur[A].cost + cur[B].cost);
              if (delta < -0.5 && (!best || delta < best.delta)) best = { delta: delta, A: A, B: B, a: B === A ? null : Awithout, b: cand };
            }
          });
        });
      });
      // Swaps between two teams, each house taking the other's slot.
      teamsList.forEach(function (A, ai) {
        teamsList.slice(ai + 1).forEach(function (B) {
          order[A].forEach(function (x, ix) {
            if (J[x].pinned) return;
            order[B].forEach(function (y, iy) {
              if (J[y].pinned) return;
              var na = order[A].slice(); na[ix] = y;
              var nb = order[B].slice(); nb[iy] = x;
              var la = lay(A, na); if (!la) return;
              var lb = lay(B, nb); if (!lb) return;
              var delta = (la.cost + lb.cost) - (cur[A].cost + cur[B].cost);
              if (delta < -0.5 && (!best || delta < best.delta)) best = { delta: delta, A: A, B: B, a: na, b: nb };
            });
          });
        });
      });
      if (!best) return false;
      if (best.a) { order[best.A] = best.a; cur[best.A] = lay(best.A, best.a); }
      order[best.B] = best.b; cur[best.B] = lay(best.B, best.b);
      return true;
    }
    for (var round = 0; round < 80 && tryMove(); round++) {}

    var after = { drive: 0, miles: 0, est: false }, moves = [], small = 0;
    Object.keys(order).forEach(function (t) {
      var c = cur[t];
      if (frozen[t] || !c || !c.rows) {  // frozen team: report its real numbers
        var T = teams[t], prev = T.startAt || T.office;
        order[t].forEach(function (id) { var l = legOf(prev, J[id].coords); after.drive += l.mins; after.miles += l.miles; prev = J[id].coords || prev; });
        if (order[t].length && T.office) { var l2 = legOf(prev, T.office); after.drive += l2.mins; after.miles += l2.miles; }
        return;
      }
      after.drive += c.drive; after.miles += c.miles; if (c.est) after.est = true;
      c.rows.forEach(function (r) {
        var j = J[r.id];
        var shift = r.start - j.start;
        if (t === j.team && shift === 0) return;
        var big = t !== j.team || Math.abs(shift) >= BIG_SHIFT;
        if (!big) small++;
        moves.push({ jobId: j.id, clientId: j.clientId, name: j.name, city: j.city, fromTeam: j.team, fromStart: j.start, fromDur: j.dur,
          toTeam: t, toStart: r.start, toDur: r.dur, color: r.color, origColor: j.origColor, big: big });
      });
    });
    var saving = before.drive - after.drive;
    if (saving < MIN_SAVING) { moves = []; small = 0; after = before; saving = 0; }
    return { before: before, after: after, saving: saving, savingMiles: Math.round((before.miles - after.miles) * 10) / 10,
      moves: moves, small: small, order: order, startOrder: startOrder, frozen: Object.keys(frozen) };
  }

  // ── Gather a day from the live app ───────────────────────────────────
  function gather(dateIso, pinned) {
    var todayIso = (typeof dateKey === 'function') ? dateKey(new Date()) : '';
    var nowMin = new Date().getHours() * 60 + new Date().getMinutes();
    var mg = window.PentaMoveGuard;
    var dayJobs = (typeof jobs !== 'undefined' ? jobs : []).filter(function (j) {
      return j.date === dateIso && !j.cancelled && !j.cancelled_at && j.team && !j.flexible && j.time;
    });
    if (typeof _pentaCanSeeTeam === 'function') dayJobs = dayJobs.filter(function (j) { return _pentaCanSeeTeam(j.team); });
    var byTeam = {};
    dayJobs.forEach(function (j) { (byTeam[j.team] = byTeam[j.team] || []).push(j); });
    var teams = {}, list = [], hc = {};
    function headcount(t) { if (hc[t] === undefined) { try { hc[t] = getTeamEmployees(t, dateIso).length || 0; } catch (e) { hc[t] = 0; } } return hc[t]; }
    Object.keys(byTeam).forEach(function (t) {
      var tj = byTeam[t].slice().sort(function (a, b) { return jobStartMins(a) - jobStartMins(b); });
      var office = (typeof _driveOfficeFor === 'function') ? _driveOfficeFor(t) : null;
      var lockedTail = null, live = [];
      tj.forEach(function (j) {
        var s = jobStartMins(j);
        var locked = dateIso === todayIso && s <= nowMin + 30;
        if (locked) lockedTail = j; else live.push(j);
      });
      if (!live.length) return;
      var lastLive = live[live.length - 1];
      teams[t] = {
        startMin: jobStartMins(live[0]),
        startAt: lockedTail ? _getJobCoords(lockedTail) : null,
        office: office, headcount: headcount(t), origCount: live.length,
        origClean: live.reduce(function (s, j) { return s + getJobDurationMins(j); }, 0),
        origEnd: jobStartMins(lastLive) + getJobDurationMins(lastLive)
      };
      live.forEach(function (j) {
        var cl = (typeof PentaClients !== 'undefined' && PentaClients.getClient) ? PentaClients.getClient(j.clientId) : null;
        var coords = _getJobCoords(j);
        var st = mg && cl ? mg.status(j, cl) : null;
        list.push({ id: j.id, clientId: j.clientId, date: dateIso, team: t, start: jobStartMins(j), dur: getJobDurationMins(j),
          coords: coords, client: cl, origColor: st ? st.color : null, pinned: !!(pinned && pinned[j.id]) || !coords || !cl,
          name: (cl ? ((cl.fn || '') + ' ' + (cl.ln || '')).trim() : '') || j.clientName || 'Client', city: cl ? (cl.city || '') : '',
          oms: !!(cl && cl.fc === 'OMS') });
      });
    });
    return {
      teams: teams, jobs: list,
      leg: function (a, b) { return window.PentaDriveLegs.peek(a, b); },
      color: function (job, cl) { var s = mg && cl ? mg.status(job, cl) : null; return s ? s.color : null; },
      window: function (cl) { return cl && mg && mg.timeWindow ? mg.timeWindow(cl.pref_time) : null; },
      hardTime: function (cl) { return !!(cl && cl.pref_time_is_hard); },
      headcount: headcount
    };
  }

  // OMS cleans that would sit better on another day this week (ideas only).
  function omsIdeas(dateIso, input, result) {
    var ideas = [];
    var base = new Date(dateIso + 'T12:00:00');
    var todayIso = (typeof dateKey === 'function') ? dateKey(new Date()) : '';
    var dow = base.getDay();
    var monday = new Date(base.getTime()); monday.setDate(base.getDate() - ((dow + 6) % 7));
    var otherDays = [];
    for (var i = 0; i < 6; i++) { var d = new Date(monday.getTime()); d.setDate(monday.getDate() + i); var iso = dateKey(d); if (iso !== dateIso && iso >= todayIso) otherDays.push(iso); }
    input.jobs.forEach(function (j) {
      if (!j.oms || !j.coords || (j.client && j.client.pref_day_is_hard)) return;
      // Detour this house adds where it sits in the plan.
      var team = null, seq = null;
      Object.keys(result.order).forEach(function (t) { if (result.order[t].indexOf(j.id) !== -1) { team = t; seq = result.order[t]; } });
      if (!seq) return;
      var byId = {}; input.jobs.forEach(function (x) { byId[x.id] = x; });
      var k = seq.indexOf(j.id), T = input.teams[team];
      var prev = k > 0 ? byId[seq[k - 1]].coords : (T.startAt || T.office), next = k < seq.length - 1 ? byId[seq[k + 1]].coords : T.office;
      function lm(a, b) { var l = a && b ? input.leg(a, b) : null; return l ? l.mins : 0; }
      var detour = lm(prev, j.coords) + lm(j.coords, next) - lm(prev, next);
      var best = null;
      otherDays.forEach(function (iso) {
        var g = gather(iso, null);
        Object.keys(g.teams).forEach(function (t) {
          var TT = g.teams[t];
          if (TT.origCount >= 7) return;
          var ids = g.jobs.filter(function (x) { return x.team === t; }).sort(function (a, b) { return a.start - b.start; });
          var pts = [TT.office].concat(ids.map(function (x) { return x.coords; })).concat([TT.office]);
          for (var p = 0; p < pts.length - 1; p++) {
            if (!pts[p] || !pts[p + 1]) continue;
            var add = lm(pts[p], j.coords) + lm(j.coords, pts[p + 1]) - lm(pts[p], pts[p + 1]);
            if (!best || add < best.add) best = { add: add, date: iso, team: t };
          }
        });
      });
      if (best && detour - best.add >= 20) ideas.push({ jobId: j.id, name: j.name, city: j.city, date: best.date, team: best.team, saves: Math.round(detour - best.add) });
    });
    return ideas;
  }

  // ── UI ───────────────────────────────────────────────────────────────
  function canUse() {
    var role = (typeof getCurrentAppRole === 'function') ? getCurrentAppRole() : null;
    if (['owner', 'admin', 'manager', 'dispatcher'].indexOf(role) === -1) return false;
    if (document.body && document.body.classList.contains('in-portal')) return false;
    return true;
  }
  function boardDate() { return (typeof calDate !== 'undefined' && typeof dateKey === 'function') ? dateKey(calDate) : null; }
  function isActive(dateIso) { return !!(state && state.plan && state.date === dateIso && state.plan.moves.length); }
  function moveFor(jobId) { if (!state || !state.plan) return null; for (var i = 0; i < state.plan.moves.length; i++) if (state.plan.moves[i].jobId === jobId) return state.plan.moves[i]; return null; }

  function replan() {
    var input = gather(state.date, state.pinned);
    state.input = input;
    state.plan = engine(input);
    state.ideas = omsIdeas(state.date, input, state.plan);
  }

  function run() {
    var d = boardDate();
    if (!d) return;
    var todayIso = dateKey(new Date());
    if (d < todayIso) { state = { date: d, msg: 'Smart Day plans today or later. Pick a day that hasn’t happened yet.' }; renderPanel(); return; }
    state = { date: d, pinned: {}, busy: true };
    renderPanel();
    var input = gather(d, {});
    var pts = [];
    Object.keys(input.teams).forEach(function (t) { var T = input.teams[t]; if (T.office) pts.push(T.office); if (T.startAt) pts.push(T.startAt); });
    input.jobs.forEach(function (j) { if (j.coords) pts.push(j.coords); });
    var done = false;
    function go(road) {
      if (done) return; done = true;
      if (!state || state.date !== d) return;
      state.busy = false; state.road = road;
      replan();
      if (typeof renderCal === 'function') renderCal(); else renderPanel();
    }
    window.PentaDriveLegs.matrix(pts, go);
    setTimeout(function () { go(false); }, 12000);   // map server slow: plan on estimates
  }

  function toggle(jobId) {
    if (!state || !state.plan) return;
    state.pinned[jobId] = !state.pinned[jobId];
    replan();
    // A house Tom said "keep" stays listed (so he can undo) even though
    // the new plan no longer moves it.
    if (typeof renderCal === 'function') renderCal();
  }
  function cancel() { state = null; if (typeof renderCal === 'function') renderCal(); else renderPanel(); }

  async function apply() {
    if (!state || !state.plan || !state.plan.moves.length) return;
    if (state.date < APPLY_FROM) { alert('Apply unlocks on Jan 1, 2027 — your rule: the imported schedule isn’t touched through Dec 31. The suggestions are here to look at until then.'); return; }
    var moves = state.plan.moves;
    var items = [];
    moves.forEach(function (m) {
      var j = jobs.find(function (x) { return x.id === m.jobId; });
      if (!j) return;
      var after = Object.assign({}, j, { team: m.toTeam, time: hhmm(m.toStart) });
      items.push({ job: after, orig: { team: j.team, time: j.time, date: j.date } });
    });
    if (window.PentaMoveGuard && window.PentaMoveGuard.reviewBatch) {
      var r = await window.PentaMoveGuard.reviewBatch(items, 'Smart Day moves', { source: 'smart_day' });
      if (r && r.action === 'cancel') return;
    }
    var touched = [];
    moves.forEach(function (m) {
      var j = jobs.find(function (x) { return x.id === m.jobId; });
      if (!j) return;
      j.team = m.toTeam; j.time = hhmm(m.toStart); j.endTime = hhmm(m.toStart + m.toDur);
      touched.push(j);
    });
    saveJobs();
    var n = touched.length;
    state = null;
    if (typeof renderCal === 'function') renderCal();
    for (var i = 0; i < touched.length; i++) {
      await _pentaJobWrite('update', { id: touched[i].id, patch: { team: touched[i].team, time: touched[i].time, endTime: touched[i].endTime } });
    }
    if (typeof showToast === 'function') showToast('✨ Smart Day applied: ' + n + ' change' + (n === 1 ? '' : 's') + ' saved');
  }

  // Original card styling while a plan is showing.
  function cardStyle(jobId, dateIso) {
    var m = isActive(dateIso) ? moveFor(jobId) : null;
    if (!m || !m.big) return '';
    return 'opacity:0.15;border-style:dashed;';
  }

  var DOT = { green: '#22c55e', yellow: '#facc15', red: '#ef4444', gray: '#9ca3af' };
  function ghostsHtml(team, dateIso, g) {
    if (!isActive(dateIso)) return '';
    var out = '';
    state.plan.moves.forEach(function (m) {
      if (!m.big || m.toTeam !== team) return;
      var left = Math.max(0, (m.toStart - g.TL_START) * g.PX_PER_MIN);
      var w = Math.max(m.toDur * g.PX_PER_MIN, 24);
      if (left + w > g.TL_WIDTH) w = Math.max(24, g.TL_WIDTH - left);
      var nm = m.name, parts = nm.split(' ');
      out += '<div id="sdghost_' + esc(m.jobId) + '" class="sd-ghost" role="button" aria-label="Smart Day suggestion"'
        + ' onclick="event.stopPropagation();window.PentaSmartDay.toggle(\'' + esc(m.jobId) + '\')"'
        + ' ontouchstart="event.stopPropagation()" onmousedown="event.stopPropagation()"'
        + ' style="position:absolute;left:' + left + 'px;top:4px;bottom:4px;width:' + w + 'px;box-sizing:border-box;z-index:4;'
        + 'background:linear-gradient(' + g.tc + '33,' + g.tc + '33),var(--surface,#fff);border:2px dashed ' + g.tc + ';border-radius:8px;padding:4px 6px;cursor:pointer;overflow:hidden;-webkit-backdrop-filter:blur(8px);backdrop-filter:blur(8px)">'
        + '<div style="font-size:13px;font-weight:700;color:var(--text);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">✨ ' + esc(nm) + '</div>'
        + '<div style="font-size:11px;color:var(--text);opacity:.8;white-space:nowrap;overflow:hidden">' + label(m.toStart) + ' – ' + label(m.toStart + m.toDur) + '</div>'
        + (m.city ? '<div style="font-size:11px;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">' + esc(m.city) + '</div>' : '')
        + (m.color ? '<span style="position:absolute;left:6px;bottom:4px;width:10px;height:10px;border-radius:50%;background:' + DOT[m.color] + ';box-shadow:0 0 0 1.5px rgba(255,255,255,.85)"></span>' : '')
        + '<span style="position:absolute;right:5px;bottom:3px;font-size:10px;font-weight:700;color:' + g.tc + '">' + (m.fromTeam !== m.toTeam ? 'from ' + esc(m.fromTeam) : 'new time') + '</span>'
        + '</div>';
    });
    return out;
  }

  // Dotted lines from each card to its ghost.
  function drawLines(dateIso) {
    var host = document.getElementById('tl-inner');
    if (!host) return;
    var old = document.getElementById('sd-lines'); if (old) old.remove();
    if (!isActive(dateIso)) return;
    var hb = host.getBoundingClientRect();
    var svg = '<svg id="sd-lines" width="' + host.scrollWidth + '" height="' + host.scrollHeight + '" style="position:absolute;left:0;top:0;pointer-events:none;z-index:5;overflow:visible">'
      + '<defs><marker id="sd-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#7c3aed"/></marker></defs>';
    state.plan.moves.forEach(function (m) {
      if (!m.big) return;
      var a = document.getElementById('sqjob_' + m.jobId), b = document.getElementById('sdghost_' + m.jobId);
      if (!a || !b) return;
      var ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect();
      // From the original's right edge out and around to the ghost's right
      // edge -- the curve swings to the right of both cards so it never
      // crosses card text or squeezes into the gap between rows.
      var x1 = ra.right - hb.left, y1 = ra.top - hb.top + ra.height * 0.5;
      var x2 = rb.right - hb.left + 4, y2 = rb.top - hb.top + rb.height * 0.5;
      var cx = Math.max(x1, x2) + 46;
      var mx = cx, my = (y1 + y2) / 2;
      if (Math.abs(y2 - y1) < 10) { my = Math.min(y1, y2) - 30; }
      svg += '<path d="M' + x1 + ',' + y1 + ' C' + cx + ',' + y1 + ' ' + cx + ',' + y2 + ' ' + x2 + ',' + y2 + '" fill="none" stroke="#7c3aed" stroke-width="2.5" stroke-dasharray="6 5" marker-end="url(#sd-arrow)" opacity=".9"/>';
    });
    svg += '</svg>';
    host.insertAdjacentHTML('beforeend', svg);
  }

  var BTN = 'font-family:DM Sans,sans-serif;border:none;border-radius:12px;font-size:15px;font-weight:700;padding:12px 14px;cursor:pointer;';
  function renderPanel() {
    var el = document.getElementById('smart-day-wrap');
    if (!el) return;
    if (!canUse() || window.calTeamFilter) { el.style.display = 'none'; return; }
    el.style.display = '';
    var d = boardDate();
    if (state && state.date !== d) state = null;
    var html = '';
    if (!state) {
      html = '<button type="button" onclick="window.PentaSmartDay.run()" style="' + BTN + 'width:100%;background:linear-gradient(90deg,#7c3aed,#db2777);color:#fff;font-size:16px">✨ Smart Day</button>'
        + '<div style="font-size:12px;color:var(--muted);text-align:center;margin-top:6px">Finds a better version of this day: less driving, keeps strict preferences. Shows you first — changes nothing.</div>';
    } else if (state.msg) {
      html = '<div style="font-size:14px;color:var(--muted);padding:6px 0">' + esc(state.msg) + '</div>'
        + '<button type="button" onclick="window.PentaSmartDay.cancel()" style="' + BTN + 'width:100%;background:var(--surface2);color:var(--text)">OK</button>';
    } else if (state.busy) {
      html = '<div style="font-size:15px;font-weight:700;padding:10px 0;text-align:center">✨ Working out a smarter day…</div>'
        + '<div style="font-size:12px;color:var(--muted);text-align:center">Getting real drive times between every house.</div>';
    } else {
      var p = state.plan, est = p.after.est || p.before.est || !state.road;
      var big = p.moves.filter(function (m) { return m.big; });
      var keptList = Object.keys(state.pinned).filter(function (id) { return state.pinned[id]; });
      if (!p.moves.length) {
        html = '<div style="font-size:16px;font-weight:700;margin-bottom:4px">✨ This day already looks tight</div>'
          + '<div style="font-size:13px;color:var(--muted);margin-bottom:10px">No set of moves saves ' + MIN_SAVING + '+ minutes of driving without breaking a strict preference or overloading a team.'
          + (keptList.length ? ' (' + keptList.length + ' house' + (keptList.length === 1 ? '' : 's') + ' you kept as-is.)' : '') + '</div>';
      } else {
        var yellows = big.filter(function (m) { return m.color === 'yellow' && m.origColor !== 'yellow' && m.origColor !== 'red'; }).length;
        html = '<div style="font-size:17px;font-weight:800;margin-bottom:2px">✨ Saves ' + (est ? '~' : '') + hrs(p.saving) + ' driving · ' + Math.round(p.savingMiles) + ' mi</div>'
          + '<div style="font-size:13px;color:var(--muted);margin-bottom:8px">' + hrs(p.before.drive) + ' → ' + hrs(p.after.drive) + ' total · ' + big.length + ' move' + (big.length === 1 ? '' : 's')
          + (p.small ? ' + ' + p.small + ' small time nudge' + (p.small === 1 ? '' : 's') : '')
          + (yellows ? ' · <span style="color:#b45309">' + yellows + ' bend a soft preference</span>' : '') + '</div>'
          + '<div style="font-size:12px;color:var(--muted);margin-bottom:8px">Dashed ✨ cards on the board are the suggestions. Tap one (or “Keep as is” below) to leave that house where it is — the rest re-plan around it.</div>';
        big.forEach(function (m) {
          html += '<div style="display:flex;align-items:center;gap:8px;border:1px solid var(--border);border-radius:10px;padding:8px 10px;margin-bottom:6px">'
            + (m.color ? '<span style="flex:none;width:10px;height:10px;border-radius:50%;background:' + DOT[m.color] + '"></span>' : '')
            + '<div style="flex:1;min-width:0"><div style="font-size:14px;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">' + esc(m.name) + (m.city ? ' <span style="font-weight:400;color:var(--muted)">· ' + esc(m.city) + '</span>' : '') + '</div>'
            + '<div style="font-size:13px">' + esc(m.fromTeam) + ' ' + label(m.fromStart) + ' → <b>' + esc(m.toTeam) + ' ' + label(m.toStart) + '</b></div></div>'
            + '<button type="button" onclick="window.PentaSmartDay.toggle(\'' + esc(m.jobId) + '\')" style="' + BTN + 'flex:none;padding:8px 10px;font-size:12px;background:var(--surface2);color:var(--text)">Keep as is</button></div>';
        });
      }
      keptList.forEach(function (id) {
        var j = (state.input.jobs || []).find(function (x) { return x.id === id; });
        if (!j) return;
        html += '<div style="display:flex;align-items:center;gap:8px;border:1px dashed var(--border);border-radius:10px;padding:8px 10px;margin-bottom:6px;opacity:.75">'
          + '<div style="flex:1;font-size:13px">📌 ' + esc(j.name) + ' stays ' + esc(j.team) + ' ' + label(j.start) + '</div>'
          + '<button type="button" onclick="window.PentaSmartDay.toggle(\'' + esc(id) + '\')" style="' + BTN + 'padding:8px 10px;font-size:12px;background:var(--surface2);color:var(--text)">Let it move</button></div>';
      });
      if (p.frozen && p.frozen.length) {
        html += '<div style="font-size:12px;color:var(--muted);margin:6px 0">Left as is: <b>' + esc(p.frozen.join(', ')) + '</b> — cleanings overlap in time (split crew or duplicates?) or the day can’t be re-timed without breaking a rule.</div>';
      }
      if (state.ideas && state.ideas.length) {
        html += '<div style="font-size:13px;font-weight:700;margin:10px 0 4px">One-time cleans that could go on another day</div>';
        state.ideas.forEach(function (x) {
          html += '<div style="font-size:13px;border:1px solid var(--border);border-radius:10px;padding:8px 10px;margin-bottom:6px">🗓️ <b>' + esc(x.name) + '</b>' + (x.city ? ' (' + esc(x.city) + ')' : '')
            + ' fits better with ' + esc(x.team) + ' on ' + esc(new Date(x.date + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'short', month: 'numeric', day: 'numeric' }))
            + ' — saves ~' + x.saves + ' min. <span style="color:var(--muted)">Check she wasn’t promised this day; move it yourself if so.</span></div>';
        });
      }
      var locked = state.date < APPLY_FROM;
      if (p.moves.length) {
        html += '<button type="button" onclick="window.PentaSmartDay.apply()" style="' + BTN + 'width:100%;margin-top:6px;' + (locked ? 'background:var(--surface2);color:var(--muted)' : 'background:#16a34a;color:#fff') + '">' + (locked ? '🔒 Apply (unlocks Jan 1)' : '✓ Apply ' + p.moves.length + ' change' + (p.moves.length === 1 ? '' : 's')) + '</button>';
        if (locked) html += '<div style="font-size:11px;color:var(--muted);text-align:center;margin-top:4px">Your rule: the imported schedule isn’t touched through Dec 31.</div>';
      }
      html += '<button type="button" onclick="window.PentaSmartDay.cancel()" style="' + BTN + 'width:100%;margin-top:6px;background:var(--surface2);color:var(--text)">' + (p.moves.length ? 'Cancel — clear suggestions' : 'Close') + '</button>';
      if (est) html += '<div style="font-size:11px;color:var(--muted);text-align:center;margin-top:6px">~ some drive times are estimates (map server didn’t answer for every pair).</div>';
    }
    el.innerHTML = '<div style="border:1px solid var(--border);border-radius:14px;padding:12px;background:var(--surface)">' + html + '</div>';
  }

  function afterRender() {
    try { renderPanel(); } catch (e) { console.warn('[SmartDay] panel', e); }
    var d = boardDate();
    try { drawLines(d); } catch (e) { console.warn('[SmartDay] lines', e); }
  }

  return { run: run, toggle: toggle, cancel: cancel, apply: apply, isActive: isActive, cardStyle: cardStyle,
    ghostsHtml: ghostsHtml, afterRender: afterRender, _engine: engine, _state: function () { return state; }, APPLY_FROM: APPLY_FROM };
})();
