// ═══ Schedule board live GPS (Tom 2026-12-11) ═══════════════════════
// Read-only overlay on the day timeline, TODAY only:
//   • a job fades + shows "Left 1:42p" once the team's van parked there
//     (10+ min) and then drove away. Display only -- this never writes
//     jobs.status or anything else on the schedule.
//   • a 🚗 on each team row: on the house they're parked at, or between
//     houses while driving. Tap it for moving/stopped, the exact spot,
//     and map links.
// Data: the same Geotab feed + stop list + client matcher the GPS tab
// uses (_geotabCall, _buildGpsStopList, matchStopToClientGeo).
window.PentaBoardLive = (function () {
  var MIN_VISIT_MIN = 10;          // a stop shorter than this isn't a visit
  var REFRESH_MS = 90 * 1000;      // reuse data younger than this
  var TICK_MS = 120 * 1000;        // auto refresh while the board is open
  var STALE_MIN = 20;              // no GPS ping this long = "no signal"
  var cache = null;                // { at, dayKey, teams: {team: info} }
  var STORE_KEY = 'penta_board_live_v1';
  var DATE_FIELDS = ['hereInTime', 'lastContact', 'stoppedSince'];
  function saveStore(c) {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(c)); } catch (e) {}
  }
  function loadStore() {
    try {
      var c = JSON.parse(localStorage.getItem(STORE_KEY) || 'null');
      if (!c || !c.teams) return null;
      Object.keys(c.teams).forEach(function (t) {
        var i = c.teams[t];
        DATE_FIELDS.forEach(function (f) { if (i[f]) i[f] = new Date(i[f]); });
        Object.keys(i.left || {}).forEach(function (j) {
          var l = i.left[j];
          if (l.inTime) l.inTime = new Date(l.inTime);
          if (l.outTime) l.outTime = new Date(l.outTime);
        });
      });
      return c;
    } catch (e) { return null; }
  }
  function signature(c) { try { return JSON.stringify(c && c.teams); } catch (e) { return String(Math.random()); } }
  var lastPaintedSig = null;
  var firstFetchTimer = null;
  var inFlight = null;
  var disabledUntil = 0;
  var timer = null;

  function esc(s) { return (typeof _audEsc === 'function') ? _audEsc(s) : String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); }
  function tz() { try { return _pentaBusinessTimezone(); } catch (e) { return 'America/New_York'; } }
  function fmtTime(d) { return d ? d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: tz() }).replace(' AM', 'a').replace(' PM', 'p') : ''; }
  function canUse() {
    var r = (typeof getCurrentAppRole === 'function') ? getCurrentAppRole() : null;
    return r === 'owner' || r === 'admin' || r === 'manager';
  }
  function todayKey() { return dateKey(new Date()); }
  function teamJobsToday(team) {
    var k = todayKey();
    return (typeof jobs !== 'undefined' ? jobs : []).filter(function (j) { return j.date === k && j.team === team && !j.cancelled; })
      .sort(function (a, b) { return String(a.time || '99').localeCompare(String(b.time || '99')); });
  }

  // Pure: turn one team's stop list + status into what the board shows.
  function analyzeTeam(team, stopList, status, teamJobs, now, matchFn) {
    var visits = [];  // { jobId, inTime, outTime, here }
    var lastStop = stopList.length ? stopList[stopList.length - 1] : null;
    stopList.forEach(function (s, si) {
      if (s.isDepot || !s.inTime) return;
      var m = matchFn(s.lat, s.lng, s.addr, teamJobs, team);
      if (!m || !m.scheduled) return;
      var job = teamJobs.find(function (j) { return j.clientId === m.id; });
      if (!job) return;
      var isLast = si === stopList.length - 1;
      var here = isLast && !s.outTime;
      var mins = ((s.outTime || now) - s.inTime) / 60000;
      if (!here && mins < MIN_VISIT_MIN) return;
      visits.push({ jobId: job.id, clientName: job.clientName || m.name, inTime: s.inTime, outTime: here ? null : s.outTime, here: here });
    });
    var left = {}, hereJobId = null, hereInTime = null;
    visits.forEach(function (v) {
      if (v.here) { hereJobId = v.jobId; hereInTime = v.inTime; }
      else if (!left[v.jobId] || v.outTime > left[v.jobId].outTime) left[v.jobId] = { outTime: v.outTime, inTime: v.inTime };
    });
    if (hereJobId) delete left[hereJobId]; // came back to it -- they're there now
    var lastContact = status && status.dateTime ? new Date(status.dateTime) : null;
    var stale = !lastContact || (now - lastContact) / 60000 > STALE_MIN && !(status && status.isDeviceCommunicating);
    var moving = !!(status && status.isDeviceCommunicating && status.speed > 2);
    var stoppedSince = (!moving && lastStop && !lastStop.outTime && lastStop.inTime) ? lastStop.inTime : null;
    var atOffice = !moving && !!(lastStop && !lastStop.outTime && lastStop.isDepot);
    return {
      team: team, left: left, hereJobId: moving ? null : hereJobId, hereInTime: moving ? null : hereInTime,
      moving: moving, speed: Math.round((status && status.speed) || 0),
      lat: status ? status.latitude : null, lng: status ? status.longitude : null,
      lastContact: lastContact, stale: stale, stoppedSince: stoppedSince, atOffice: atOffice
    };
  }

  async function fetchAll() {
    var now = new Date();
    var p = _bizTodayParts(tz());
    var from = _bizWallClockToUtc(p.y, p.m, p.d, 0, 0, 0, tz());
    var got = await Promise.all([
      _geotabCall('Get', { typeName: 'Device', resultsLimit: 50 }),
      _geotabCall('Get', { typeName: 'DeviceStatusInfo', resultsLimit: 100 }),
      _geotabCall('Get', { typeName: 'Trip', search: { fromDate: from.toISOString(), toDate: now.toISOString(), includeOverlappedTrips: true }, resultsLimit: 500 })
    ]);
    var devices = got[0], statuses = got[1], trips = got[2];
    var statusMap = {};
    (statuses || []).forEach(function (s) { if (s && s.device) statusMap[s.device.id] = s; });
    var byDevice = {};
    (trips || []).forEach(function (t) { var id = t.device && t.device.id; if (!id) return; (byDevice[id] = byDevice[id] || []).push(t); });
    var teamNames = _pentaTeamNames();
    var map = await _resolveTeamDeviceMap(devices || [], teamNames, now);
    var borrowed = {};
    teamNames.forEach(function (t) { var r = map[t]; if (r && r.device && r.isOverride) borrowed[String(r.device.id)] = t; });
    teamNames.forEach(function (t) {
      var r = map[t];
      if (r && r.device && !r.isOverride && borrowed[String(r.device.id)] && borrowed[String(r.device.id)] !== t) map[t] = null;
    });
    var teams = {};
    teamNames.forEach(function (team) {
      var r = map[team];
      if (!r || !r.device) return;
      var dt = (byDevice[r.device.id] || []).slice().sort(function (a, b) { return new Date(a.start) - new Date(b.start); });
      var stopList = dt.length ? _buildGpsStopList(dt, team, now, true) : [];
      teams[team] = analyzeTeam(team, stopList, statusMap[r.device.id], teamJobsToday(team), now, matchStopToClientGeo);
    });
    return { at: Date.now(), dayKey: todayKey(), teams: teams };
  }

  function refresh(force) {
    if (!canUse() || Date.now() < disabledUntil) return Promise.resolve(null);
    if (!force && cache && cache.dayKey === todayKey() && Date.now() - cache.at < REFRESH_MS) return Promise.resolve(cache);
    if (inFlight) return inFlight;
    inFlight = fetchAll().then(function (c) { cache = c; saveStore(c); return c; }).catch(function (e) {
      console.warn('[PentaBoardLive] GPS load failed', e);
      if (e && /not configured|integration|no active session/i.test(e.message || '')) disabledUntil = Date.now() + 10 * 60 * 1000;
      return null;
    }).finally(function () { inFlight = null; });
    return inFlight;
  }

  function boardShowsToday() {
    return typeof calDate !== 'undefined' && typeof calMode !== 'undefined' && calMode === 'day' && !window.calTeamFilter && dateKey(calDate) === todayKey();
  }

  function blockFor(jobId) { return document.getElementById('sqjob_' + String(jobId).replace(/['"]/g, '')); }

  // Board geometry (renderCal day timeline): 7a start, 1.5px per minute.
  var TL_START_MIN = 7 * 60, TL_END_MIN = 21 * 60, PX_PER_MIN = 1.5, MIN_BLOCK_PX = 56;
  function minsOfDay(d) {
    var p = new Intl.DateTimeFormat('en-US', { timeZone: tz(), hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d);
    var h = 0, m = 0;
    p.forEach(function (x) { if (x.type === 'hour') h = parseInt(x.value, 10); if (x.type === 'minute') m = parseInt(x.value, 10); });
    return h * 60 + m;
  }
  // Move a block to the van's real arrive/leave times. Pure display.
  function placeAtGps(el, inTime, outTime) {
    if (!el || !inTime) return;
    var a = Math.max(TL_START_MIN, Math.min(TL_END_MIN, minsOfDay(inTime)));
    var b = outTime ? Math.max(a, Math.min(TL_END_MIN, minsOfDay(outTime))) : null;
    var left = (a - TL_START_MIN) * PX_PER_MIN;
    var width = b !== null ? Math.max((b - a) * PX_PER_MIN, MIN_BLOCK_PX) : parseFloat(el.style.width) || MIN_BLOCK_PX;
    var maxW = (TL_END_MIN - TL_START_MIN) * PX_PER_MIN - left;
    el.style.left = left + 'px';
    el.style.width = Math.min(width, maxW) + 'px';
  }

  function paint() {
    if (!cache || !boardShowsToday()) return;
    document.querySelectorAll('#cal-body .board-live-car').forEach(function (el) { el.remove(); });
    Object.keys(cache.teams).forEach(function (team) {
      var info = cache.teams[team];
      var row = document.querySelector('#cal-body [data-drag-team="' + team.replace(/"/g, '') + '"]');
      if (!row) return;
      var tj = teamJobsToday(team);
      // Fade houses they've left.
      var lastLeftIdx = -1;
      tj.forEach(function (j, idx) {
        var el = blockFor(j.id);
        if (!el) return;
        var l = info.left[j.id];
        if (l) {
          lastLeftIdx = idx;
          el.classList.add('board-live-left');
          var tl = el.querySelector('.sqjob-time');
          var gpsTxt = '✓ ' + (l.inTime ? fmtTime(l.inTime) + ' – ' : 'left ') + fmtTime(l.outTime);
          if (tl) { tl.textContent = gpsTxt; tl.classList.add('board-live-gps-time'); tl.title = 'Actual times from the van GPS (arrived – left)'; }
          placeAtGps(el, l.inTime, l.outTime);
        }
        if (info.hereJobId === j.id) {
          el.classList.add('board-live-here');
          placeAtGps(el, info.hereInTime, null);
          var tlh = el.querySelector('.sqjob-time');
          if (tlh && info.hereInTime) { tlh.textContent = '▶ Arrived ' + fmtTime(info.hereInTime); tlh.classList.add('board-live-gps-time'); }
        }
      });
      if (Object.keys(info.left).length || info.hereJobId) row.querySelectorAll('.drive-tag').forEach(function (t) { t.remove(); });
      // Where the car goes.
      var x = null, hereIdx = -1;
      if (info.hereJobId) {
        hereIdx = tj.findIndex(function (j) { return j.id === info.hereJobId; });
        var hb = blockFor(info.hereJobId);
        if (hb) x = parseFloat(hb.style.left) + parseFloat(hb.style.width) / 2;
      }
      if (x === null) {
        var prev = lastLeftIdx >= 0 ? blockFor(tj[lastLeftIdx].id) : null;
        var next = null;
        for (var i = lastLeftIdx + 1; i < tj.length; i++) { if (!info.left[tj[i].id]) { next = blockFor(tj[i].id); break; } }
        var prevR = prev ? parseFloat(prev.style.left) + parseFloat(prev.style.width) : null;
        var nextL = next ? parseFloat(next.style.left) : null;
        if (prevR !== null && nextL !== null) x = info.moving ? (prevR + nextL) / 2 : prevR + 14;
        else if (prevR !== null) x = prevR + 14;
        else if (nextL !== null) x = Math.max(12, nextL - 14);
        else x = 12;
      }
      var car = document.createElement('button');
      car.type = 'button';
      car.className = 'board-live-car' + (info.moving ? ' moving' : '') + (info.stale ? ' stale' : '');
      car.style.left = x + 'px';
      car.setAttribute('aria-label', team + ' van location');
      car.textContent = '🚗';
      ['touchstart', 'mousedown'].forEach(function (ev) { car.addEventListener(ev, function (e) { e.stopPropagation(); }, { passive: true }); });
      car.addEventListener('click', function (e) { e.stopPropagation(); e.preventDefault(); openSheet(team); });
      row.appendChild(car);
    });
  }

  function statusLine(info) {
    if (info.stale) return '📡 No GPS signal' + (info.lastContact ? ' since ' + fmtTime(info.lastContact) : '');
    if (info.moving) return '🟢 Moving · ' + info.speed + ' mph';
    var mins = info.stoppedSince ? Math.max(0, Math.round((Date.now() - info.stoppedSince) / 60000)) : null;
    return '🟠 Stopped' + (mins !== null ? ' · ' + (mins >= 60 ? Math.floor(mins / 60) + 'h ' + (mins % 60) + 'm' : mins + ' min') : '');
  }

  function whereLine(info, team) {
    var tj = teamJobsToday(team);
    var doneCount = tj.filter(function (j) { return info.left[j.id]; }).length;
    if (info.hereJobId) {
      var idx = tj.findIndex(function (j) { return j.id === info.hereJobId; });
      var j = tj[idx];
      return 'At ' + esc((j && j.clientName) || 'a client') + ' — house ' + (idx + 1) + ' of ' + tj.length;
    }
    if (info.atOffice) return 'At the office · ' + doneCount + ' of ' + tj.length + ' houses done';
    var next = tj.find(function (j) { return !info.left[j.id]; });
    if (info.moving && next) return 'Driving to ' + esc(next.clientName || 'next house') + ' · ' + doneCount + ' of ' + tj.length + ' done';
    if (info.moving) return 'Driving · all ' + tj.length + ' houses done';
    return 'Not at a scheduled house · ' + doneCount + ' of ' + tj.length + ' done';
  }

  function closeSheet() { var o = document.getElementById('board-live-sheet'); if (o) o.remove(); }

  function openSheet(team) {
    var info = cache && cache.teams[team];
    if (!info) return;
    closeSheet();
    var hasPt = info.lat != null && info.lng != null;
    var ll = hasPt ? info.lat.toFixed(6) + ',' + info.lng.toFixed(6) : '';
    var o = document.createElement('div');
    o.id = 'board-live-sheet';
    o.className = 'board-live-sheet-overlay';
    o.innerHTML = '<div class="board-live-sheet" role="dialog" aria-label="' + esc(team) + ' van">'
      + '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">'
      + '<div style="font-size:18px;font-weight:700">🚗 ' + esc(team) + '</div>'
      + '<button type="button" data-close style="background:none;border:none;font-size:22px;line-height:1;color:#6b7280;cursor:pointer;padding:4px 8px">×</button></div>'
      + '<div style="font-size:16px;font-weight:600;margin-bottom:6px">' + statusLine(info) + '</div>'
      + '<div style="font-size:14px;margin-bottom:6px">' + whereLine(info, team) + '</div>'
      + '<div id="board-live-addr" style="font-size:13px;color:#4b5563;margin-bottom:4px">' + (hasPt ? 'Finding address…' : 'No location yet') + '</div>'
      + (hasPt ? '<div style="font-size:12px;color:#6b7280;margin-bottom:4px">' + ll + '</div>' : '')
      + (info.lastContact ? '<div style="font-size:12px;color:#6b7280;margin-bottom:14px">GPS updated ' + fmtTime(info.lastContact) + '</div>' : '<div style="margin-bottom:14px"></div>')
      + (hasPt ? '<a href="https://maps.apple.com/?ll=' + ll + '&q=' + encodeURIComponent(team + ' van') + '" target="_blank" rel="noopener" class="board-live-btn" style="background:#000;color:#fff">🗺 Open in Apple Maps</a>'
        + '<a href="https://www.google.com/maps/search/?api=1&query=' + ll + '" target="_blank" rel="noopener" class="board-live-btn" style="background:#f3f4f6;color:#111">Google Maps</a>' : '')
      + '<button type="button" data-refresh class="board-live-btn" style="background:#f3f4f6;color:#111;border:none;width:100%">↻ Refresh</button>'
      + '</div>';
    o.addEventListener('click', function (e) {
      if (e.target === o || e.target.hasAttribute('data-close')) closeSheet();
      else if (e.target.hasAttribute('data-refresh')) { closeSheet(); refresh(true).then(function () { paint(); openSheet(team); }); }
    });
    document.body.appendChild(o);
    if (hasPt) {
      _geotabCall('GetAddresses', { coordinates: [{ x: info.lng, y: info.lat }] }).then(function (a) {
        var el = document.getElementById('board-live-addr');
        var r = a && a[0];
        if (el) el.textContent = r ? ([r.street, r.city].filter(Boolean).join(', ') || r.formattedAddress || 'Address not found') : 'Address not found';
      }).catch(function () { var el = document.getElementById('board-live-addr'); if (el) el.textContent = 'Address not available'; });
    }
  }

  // Repaint only when the GPS picture actually changed.
  function paintIfChanged() {
    var sig = signature(cache);
    if (sig === lastPaintedSig) return;
    paint();
    lastPaintedSig = sig;
  }

  function tick() {
    if (document.hidden || !boardShowsToday() || !document.getElementById('tl-main-scroll')) return;
    refresh(true).then(paintIfChanged);
  }

  function afterRender() {
    if (!canUse() || !boardShowsToday()) return;
    if (!cache) { var stored = loadStore(); if (stored && stored.dayKey === todayKey()) cache = stored; }
    // The board was just rebuilt: put houses + cars back right away, in
    // the same frame, so nothing hops.
    if (cache && cache.dayKey === todayKey()) { paint(); lastPaintedSig = signature(cache); }
    var fresh = cache && cache.dayKey === todayKey() && Date.now() - cache.at < REFRESH_MS;
    if (!fresh && !firstFetchTimer && !inFlight) {
      // Let the board finish loading before hitting the GPS service.
      firstFetchTimer = setTimeout(function () {
        firstFetchTimer = null;
        refresh(false).then(function () { if (boardShowsToday()) paintIfChanged(); });
      }, 1500);
    }
    if (!timer) timer = setInterval(tick, TICK_MS);
  }

  (function injectCss() {
    if (document.getElementById('board-live-css')) return;
    var st = document.createElement('style');
    st.id = 'board-live-css';
    st.textContent =
      '#cal-body .board-live-left{opacity:.55!important;filter:saturate(.35)}'
      + '#cal-body .board-live-left .board-live-gps-time{color:#15803d!important;font-weight:700}'
      + '#cal-body .board-live-here .board-live-gps-time{color:#15803d!important;font-weight:700}'
      + '#cal-body .board-live-here{box-shadow:0 0 0 2px #16a34a}'
      + '#cal-body .board-live-car{position:absolute;bottom:0;transform:translateX(-50%);z-index:6;width:40px;height:40px;border:none;background:none;font-size:28px;line-height:40px;text-align:center;padding:0;cursor:pointer;filter:drop-shadow(0 1px 2px rgba(0,0,0,.35));-webkit-tap-highlight-color:transparent}'
      + '#cal-body .board-live-car.moving{animation:boardLiveBob 1.2s ease-in-out infinite}'
      + '#cal-body .board-live-car.stale{opacity:.45;filter:grayscale(1)}'
      + '@keyframes boardLiveBob{0%,100%{transform:translateX(-50%)}50%{transform:translateX(-50%) translateY(-2px)}}'
      + '.board-live-sheet-overlay{position:fixed;inset:0;z-index:400;background:rgba(0,0,0,.4);display:flex;align-items:flex-end;justify-content:center}'
      + '.board-live-sheet{background:#fff!important;color:#111;width:100%;max-width:520px;border-radius:18px 18px 0 0;padding:18px 18px calc(18px + env(safe-area-inset-bottom));box-sizing:border-box}'
      + '.board-live-btn{display:block;text-align:center;border-radius:14px;padding:14px;font-size:15px;font-weight:600;text-decoration:none;margin-bottom:8px;cursor:pointer;box-sizing:border-box}';
    (document.head || document.documentElement).appendChild(st);
  })();

  return { afterRender: afterRender, refresh: refresh, paint: paint, openSheet: openSheet, _analyzeTeam: analyzeTeam };
})();

