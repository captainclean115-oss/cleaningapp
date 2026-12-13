// ═══ Move safeguard (Tom 2026-12-12) ═════════════════════════════════
// When Tom moves a cleaning (drag on the board, or the Edit Job form),
// check it against the client's preferences BEFORE saving:
//   • moved off her preferred team
//   • start time outside her preferred time window
//   • a day that isn't one of her preferred days
//   • she may already have been told the old time (an office text from
//     RingCentral in the last 14 days, or a Penta reminder marked sent
//     in scheduled_reminders for this job -- ready for when Penta sends
//     reminders itself)
// If anything comes up, a sheet shows it with: Move anyway, Cancel,
// one-tap suggestions that keep her preferences, and "Ask her by text
// first" (an editable text Tom sends himself -- nothing goes out until
// he taps Send; STOP list enforced by _sendSMS).
window.PentaMoveGuard = (function () {
  var DAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
  var DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  var NOTICE_LOOKBACK_DAYS = 14;
  var inboxCache = null; // { at, records }

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); }
  function toMins(t) { if (!t) return null; var p = String(t).split(':'); var h = parseInt(p[0], 10), m = parseInt(p[1] || 0, 10); return isNaN(h) ? null : h * 60 + (isNaN(m) ? 0 : m); }
  function toHHMM(m) { return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); }
  function minsLabel(m) { var h = Math.floor(m / 60), mm = m % 60, ap = h >= 12 ? 'pm' : 'am', h12 = h % 12 === 0 ? 12 : h % 12; return h12 + (mm ? ':' + String(mm).padStart(2, '0') : '') + ap; }
  function isoDate(s) { var p = String(s || '').split('-'); return p.length === 3 ? new Date(+p[0], +p[1] - 1, +p[2]) : null; }
  function isoOf(d) { return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
  function dayLabel(iso) { var d = isoDate(iso); return d ? DAY_NAMES[d.getDay()] + ' ' + (d.getMonth() + 1) + '/' + d.getDate() : iso; }
  function timeWindow(pref) {
    if (!pref || pref === 'anytime') return null;
    var W = { morning: [0, 720], afternoon: [720, 1440], evening: [960, 1440], before_10: [0, 600], before_12: [0, 720], after_12: [720, 1440], after_2: [840, 1440], '9_to_12': [540, 720], '10_to_1': [600, 780], '12_to_3': [720, 900], '1_to_4': [780, 960] };
    if (W[pref]) return W[pref];
    return (typeof prefTimeExactRange === 'function') ? prefTimeExactRange(pref) : null;
  }
  function prefLabelTime(pref) { return (typeof prefTimeLabel === 'function') ? prefTimeLabel(pref) : pref; }
  function prefDays(pref) { return (typeof prefDayParse === 'function') ? prefDayParse(pref) : []; }

  // Pure: what's wrong with this move, and what would fix it.
  // job = the cleaning AFTER the move; orig = {team,time,date} before.
  // ctx = { prefTeamName, teamWorks(team, iso) -> bool, todayIso }
  function evaluate(job, orig, client, ctx) {
    var issues = [], suggestions = [];
    if (!client) return { issues: issues, suggestions: suggestions };
    var timeChanged = !job.flexible && job.time && job.time !== orig.time;
    var dateChanged = job.date !== orig.date;
    var teamChanged = job.team !== orig.team;
    var startM = toMins(job.time);
    var name = (client.fn || 'This client');

    // Team
    var prefTeam = ctx.prefTeamName || null;
    var teamBad = !!(prefTeam && job.team && job.team !== prefTeam && (teamChanged || dateChanged));
    if (teamBad) issues.push({ kind: 'team', hard: !!client.pref_team_is_hard, text: name + "'s preferred team is " + prefTeam + '. This puts her on ' + job.team + '.' });

    // Time
    var win = timeWindow(client.pref_time);
    var timeBad = !!(win && startM != null && (timeChanged || dateChanged) && (startM < win[0] || startM > win[1]));
    if (timeBad) issues.push({ kind: 'time', hard: !!client.pref_time_is_hard, text: name + ' prefers ' + prefLabelTime(client.pref_time) + '. This starts at ' + minsLabel(startM) + '.' });

    // Day
    var days = prefDays(client.pref_day);
    var d = isoDate(job.date);
    var dayBad = !!(dateChanged && days.length && d && days.indexOf(DAY_KEYS[d.getDay()]) === -1);
    if (dayBad) issues.push({ kind: 'day', hard: !!client.pref_day_is_hard, text: name + ' prefers ' + days.map(function (k) { return DAY_NAMES[DAY_KEYS.indexOf(k)]; }).join(' or ') + '. This is a ' + DAY_NAMES[d.getDay()] + '.' });

    // Suggestions that keep her preferences.
    var fixedTime = job.time;
    if (win && startM != null && (startM < win[0] || startM > win[1])) fixedTime = toHHMM(startM < win[0] ? win[0] : Math.floor(win[1] / 15) * 15);
    if (teamBad && ctx.teamWorks(prefTeam, job.date)) {
      suggestions.push({ label: 'Put her on ' + prefTeam + ' at ' + minsLabel(toMins(fixedTime)) + ' instead', patch: { team: prefTeam, time: fixedTime, flexible: false } });
    }
    if (timeBad && !teamBad) {
      suggestions.push({ label: 'Keep ' + job.team + ', start at ' + minsLabel(toMins(fixedTime)) + ' (her window)', patch: { time: fixedTime, flexible: false } });
    }
    if ((teamBad && !ctx.teamWorks(prefTeam, job.date)) || dayBad) {
      // Nearest day (either side, up to 7 days, never in the past) that is
      // one of her days and her team is working.
      var team = prefTeam || job.team;
      var base = isoDate(job.date);
      var okDays = days.length ? days : [DAY_KEYS[isoDate(orig.date || job.date).getDay()]];
      var pick = null;
      for (var off = 1; off <= 7 && !pick; off++) {
        [off, -off].forEach(function (o) {
          if (pick) return;
          var c = new Date(base.getTime()); c.setDate(c.getDate() + o);
          var iso = isoOf(c);
          if (ctx.todayIso && iso < ctx.todayIso) return;
          if (okDays.indexOf(DAY_KEYS[c.getDay()]) === -1) return;
          if (!ctx.teamWorks(team, iso)) return;
          pick = iso;
        });
      }
      if (pick) suggestions.push({ label: 'Move her to ' + dayLabel(pick) + ' with ' + team + ' at ' + minsLabel(toMins(fixedTime)) + ' (keeps her team and day)', patch: { date: pick, team: team, time: fixedTime, flexible: false } });
    }
    return { issues: issues, suggestions: suggestions };
  }

  // ---- "Was she already told the time?" ----
  function last10(p) { return String(p || '').replace(/\D/g, '').slice(-10); }
  var TIME_RE = /\b(\d{1,2})(:\d{2})?\s*(am|pm|a\.m\.|p\.m\.)\b|\barriv|\bbetween\s+\d/i;
  function findOfficeNotice(records, phone, jobDateIso, now) {
    var ph = last10(phone);
    if (!ph || !Array.isArray(records)) return null;
    var since = now.getTime() - NOTICE_LOOKBACK_DAYS * 86400000;
    var hits = records.filter(function (m) {
      if (!m || m.direction !== 'Outbound') return false;
      var to = m.to && m.to[0] && m.to[0].phoneNumber;
      if (last10(to) !== ph) return false;
      var t = new Date(m.creationTime).getTime();
      return t >= since && TIME_RE.test(m.subject || '');
    }).sort(function (a, b) { return new Date(b.creationTime) - new Date(a.creationTime); });
    return hits[0] || null;
  }
  function withTimeout(p, ms) { return Promise.race([p, new Promise(function (r) { setTimeout(function () { r('__timeout'); }, ms); })]); }
  async function officeTexts() {
    if (inboxCache && Date.now() - inboxCache.at < 10 * 60 * 1000) return inboxCache.records;
    if (typeof _loadInboxViaEdge !== 'function') return null;
    if (window.PentaPhone && window.PentaPhone.isLoaded && window.PentaPhone.isLoaded() && window.PentaPhone.isNative && window.PentaPhone.isNative()) return null;
    var r = await withTimeout(_loadInboxViaEdge(1), 5000);
    if (r === '__timeout' || !Array.isArray(r)) return null;
    inboxCache = { at: Date.now(), records: r };
    return r;
  }
  async function pentaReminderSent(jobId) {
    try {
      var sb = window.supabaseClient || (window.PentaAuth && window.PentaAuth.client);
      if (!sb || !jobId) return false;
      var res = await withTimeout(sb.from('scheduled_reminders').select('id, sent_at').eq('target_entity_id', String(jobId)).eq('status', 'sent').limit(1), 4000);
      return !!(res && res !== '__timeout' && res.data && res.data.length);
    } catch (e) { return false; }
  }
  async function noticeIssue(job, orig, client) {
    var timeChanged = (job.time !== orig.time) || (job.date !== orig.date);
    if (!timeChanged || !client) return null;
    var oldDay = isoDate(orig.date);
    if (oldDay && oldDay.getTime() < Date.now() - 86400000) return null; // past cleaning
    var name = client.fn || 'She';
    var results = await Promise.all([pentaReminderSent(job.id), officeTexts()]);
    if (results[0]) return { kind: 'notice', hard: true, text: name + ' already got a Penta reminder with the old time.' };
    var hit = results[1] ? findOfficeNotice(results[1], client.ph, orig.date, new Date()) : null;
    if (hit) {
      var when = new Date(hit.creationTime);
      return { kind: 'notice', hard: true, text: 'The office texted ' + name + ' on ' + (when.getMonth() + 1) + '/' + when.getDate() + ': “' + String(hit.subject || '').slice(0, 140) + '”. She may already expect the old time.' };
    }
    return null;
  }

  // ---- context from the live app ----
  function ctxFor(client) {
    var prefTeamName = null;
    if (client && client.pref_team_id && typeof PentaTeams !== 'undefined' && PentaTeams.getById) {
      var t = PentaTeams.getById(client.pref_team_id); prefTeamName = t ? t.name : null;
    }
    return {
      prefTeamName: prefTeamName,
      todayIso: (typeof dateKey === 'function') ? dateKey(new Date()) : isoOf(new Date()),
      teamWorks: function (team, iso) {
        if (!team) return false;
        var list = (typeof jobs !== 'undefined' ? jobs : []);
        return list.some(function (j) { return j.date === iso && j.team === team && !j.cancelled; });
      }
    };
  }

  // ---- the sheet ----
  function close() { var o = document.getElementById('move-guard-sheet'); if (o) o.remove(); }
  function sheet(html) {
    close();
    var o = document.createElement('div');
    o.id = 'move-guard-sheet';
    o.style.cssText = 'position:fixed;inset:0;z-index:420;background:rgba(0,0,0,.45);display:flex;align-items:flex-end;justify-content:center';
    o.innerHTML = '<div style="background:#fff;color:#111;width:100%;max-width:520px;max-height:88vh;overflow:auto;border-radius:18px 18px 0 0;padding:18px 18px calc(18px + env(safe-area-inset-bottom));box-sizing:border-box;font-family:inherit">' + html + '</div>';
    document.body.appendChild(o);
    return o;
  }
  var BTN = 'display:block;width:100%;text-align:center;border-radius:14px;padding:14px;font-size:15px;font-weight:600;margin-bottom:8px;cursor:pointer;border:none;box-sizing:border-box;';

  function arrivalWindow(time) { var m = toMins(time); return m == null ? '' : minsLabel(Math.max(0, m - 60)) + '–' + minsLabel(m + 60); }
  function askText(client, job) {
    return 'Hi ' + (client.fn || 'there') + ', this is The Maids. Would it work for us to come on ' + dayLabel(job.date)
      + (job.time ? ' with an arrival between ' + arrivalWindow(job.time) : '') + '? Just reply yes or let us know what works better. Thank you!';
  }
  function newTimeText(client, job) {
    return 'Hi ' + (client.fn || 'there') + ', this is The Maids. A quick update: your cleaning is now ' + dayLabel(job.date)
      + (job.time ? ' with an arrival between ' + arrivalWindow(job.time) : '') + '. Reply if that doesn’t work. Thank you!';
  }

  // Editable text; nothing is sent until Tom taps Send.
  function openText(client, body, afterNote) {
    if (!client || !client.ph) { if (typeof _toastSimple === 'function') _toastSimple('No phone number on file for ' + ((client && client.fn) || 'this client') + '.', 'error'); return; }
    var o = sheet('<div style="font-size:17px;font-weight:700;margin-bottom:4px">Text ' + esc(client.fn + ' ' + (client.ln || '')) + '</div>'
      + '<div style="font-size:13px;color:#6b7280;margin-bottom:10px">' + esc(client.ph) + (afterNote ? ' · ' + esc(afterNote) : '') + '</div>'
      + '<textarea id="move-guard-text" rows="5" style="width:100%;box-sizing:border-box;border:1px solid #d1d5db;border-radius:12px;padding:10px;font-size:15px;font-family:inherit;color:#111;background:#fff">' + esc(body) + '</textarea>'
      + '<div style="font-size:12px;color:#6b7280;margin:6px 0 12px">Nothing is sent until you tap Send.</div>'
      + '<button type="button" data-send style="' + BTN + 'background:#111;color:#fff">Send text</button>'
      + '<button type="button" data-close style="' + BTN + 'background:#f3f4f6;color:#111">Don’t text</button>');
    o.addEventListener('click', async function (e) {
      if (e.target === o || e.target.hasAttribute('data-close')) { close(); return; }
      if (!e.target.hasAttribute('data-send')) return;
      var txt = (document.getElementById('move-guard-text').value || '').trim();
      if (!txt) return;
      e.target.disabled = true; e.target.textContent = 'Sending…';
      try {
        await _sendSMS(client.ph, txt, { allowUnknown: true });
        close();
        if (typeof _toastSimple === 'function') _toastSimple('Text sent to ' + client.fn + '.', 'success');
        if (typeof logPendingUpdate === 'function') logPendingUpdate('Texted ' + client.fn + ' ' + (client.ln || ''), txt, null, client.id);
      } catch (err) {
        e.target.disabled = false; e.target.textContent = 'Send text';
        if (typeof _toastSimple === 'function') _toastSimple((err && err.message) || 'Text not sent.', 'error');
      }
    });
  }

  // Returns a Promise of { action: 'proceed' | 'cancel' | 'apply', patch?, textAfter? }.
  // ---- Where a cleaning stands against her preferences, right now ----
  // green = inside everything she prefers; yellow = outside a soft
  // preference; red = a strict (hard) rule is broken; gray = she has
  // preferences but nothing is booked to check.
  function status(job, client) {
    if (!client) return null;
    var hasPrefs = !!(client.pref_day || client.pref_time || client.pref_team_id);
    if (!hasPrefs) return null;
    if (!job) return { color: 'gray', reasons: ['No upcoming cleaning to check'] };
    var reasons = [], hard = false, soft = false;
    var ctx = ctxFor(client);
    if (ctx.prefTeamName && job.team && job.team !== ctx.prefTeamName) {
      reasons.push('Team ' + job.team + ' (prefers ' + ctx.prefTeamName + ')');
      if (client.pref_team_is_hard) hard = true; else soft = true;
    }
    var win = timeWindow(client.pref_time), m = toMins(job.time);
    if (win && m != null && !job.flexible && (m < win[0] || m > win[1])) {
      reasons.push(minsLabel(m) + ' (prefers ' + prefLabelTime(client.pref_time) + ')');
      if (client.pref_time_is_hard) hard = true; else soft = true;
    }
    var days = prefDays(client.pref_day), d = isoDate(job.date);
    if (days.length && d && days.indexOf(DAY_KEYS[d.getDay()]) === -1) {
      reasons.push(DAY_NAMES[d.getDay()] + ' (prefers ' + days.map(function (k) { return DAY_NAMES[DAY_KEYS.indexOf(k)]; }).join('/') + ')');
      if (client.pref_day_is_hard) hard = true; else soft = true;
    }
    return { color: hard ? 'red' : soft ? 'yellow' : 'green', reasons: reasons.length ? reasons : ['Within her preferences'] };
  }
  var DOT = { green: '#22c55e', yellow: '#facc15', red: '#ef4444', gray: '#9ca3af' };
  // The dot is a button: tap it to see her preferences and how this
  // cleaning compares. Stops the tap/touch so the board doesn't start a
  // drag or open the job card, and the client card doesn't expand.
  function jsq(v) { return String(v == null ? '' : v).replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/"/g, '&quot;'); }
  function dotHtml(job, client) {
    var st = status(job, client);
    if (!st) return '🕐 ';
    return '<span role="button" tabindex="0" aria-label="Show preferences" class="pref-dot-btn"'
      + ' onclick="event.stopPropagation();event.preventDefault();window.PentaMoveGuard.showPrefs(\'' + jsq(client.id) + '\',\'' + jsq(job ? job.id : '') + '\')"'
      + ' ontouchstart="event.stopPropagation()" onmousedown="event.stopPropagation()"'
      + ' style="display:inline-flex;align-items:center;justify-content:center;padding:7px;margin:-7px -2px -7px -7px;cursor:pointer;vertical-align:middle;-webkit-tap-highlight-color:transparent">'
      + '<span class="pref-dot pref-dot-' + st.color + '" title="' + esc(st.reasons.join(' · ')) + '" style="display:inline-block;width:10px;height:10px;border-radius:50%;background:' + DOT[st.color]
      + ';box-shadow:0 0 0 1.5px rgba(255,255,255,.85)"></span></span>';
  }
  function showPrefs(clientId, jobId) {
    try {
      var client = (typeof PentaClients !== 'undefined' && PentaClients.getClient) ? PentaClients.getClient(clientId) : null;
      if (!client) return;
      var list = (typeof jobs !== 'undefined' ? jobs : []);
      var job = null;
      if (jobId) for (var i = 0; i < list.length; i++) { if (String(list[i].id) === String(jobId)) { job = list[i]; break; } }
      if (!job) job = nextJobFor(client.id);
      var st = status(job, client) || { color: 'gray', reasons: ['No preferences saved'] };
      var ctx = ctxFor(client);
      var days = prefDays(client.pref_day).map(function (k) { return DAY_NAMES[DAY_KEYS.indexOf(k)]; });
      function row(icon, label, val, hard) {
        return '<div style="display:flex;gap:10px;align-items:flex-start;padding:10px 0;border-bottom:1px solid #f1f5f9">'
          + '<span style="font-size:18px;line-height:1.2">' + icon + '</span>'
          + '<div style="flex:1"><div style="font-size:12px;color:#6b7280;font-weight:600;text-transform:uppercase;letter-spacing:.04em">' + label + '</div>'
          + '<div style="font-size:16px;font-weight:600;margin-top:2px">' + (val ? esc(val) : '<span style="color:#9ca3af;font-weight:500">No preference</span>')
          + (val ? ' <span style="font-size:12px;font-weight:700;padding:2px 8px;border-radius:999px;margin-left:4px;' + (hard ? 'background:#fee2e2;color:#b91c1c">Strict' : 'background:#f3f4f6;color:#4b5563">Soft') + '</span>' : '')
          + '</div></div></div>';
      }
      var label = { green: 'Within her preferences', yellow: 'Outside a soft preference', red: 'A strict rule is broken', gray: 'Nothing booked to check' }[st.color];
      var jobLine = job ? (esc(dayLabel(job.date)) + ' · ' + esc(job.team || '') + (job.time && !job.flexible ? ' · ' + minsLabel(toMins(job.time)) : job.flexible ? ' · flexible' : '')) : '';
      var html = '<div style="font-size:19px;font-weight:700;margin-bottom:2px">' + esc((client.fn || '') + ' ' + (client.ln || '')) + '</div>'
        + '<div style="font-size:13px;color:#6b7280;margin-bottom:6px">Preferences</div>'
        + row('👥', 'Team', ctx.prefTeamName, client.pref_team_is_hard)
        + row('📅', 'Day', days.join(', '), client.pref_day_is_hard)
        + row('🕐', 'Time', client.pref_time ? prefLabelTime(client.pref_time) : '', client.pref_time_is_hard)
        + '<div style="margin-top:14px;padding:12px;border-radius:12px;background:' + ({ green: '#f0fdf4', yellow: '#fefce8', red: '#fef2f2', gray: '#f9fafb' })[st.color] + '">'
        + '<div style="display:flex;align-items:center;gap:8px;font-weight:700;font-size:15px"><span style="width:12px;height:12px;border-radius:50%;background:' + DOT[st.color] + ';display:inline-block"></span>' + label + '</div>'
        + (jobLine ? '<div style="font-size:13px;color:#374151;margin-top:4px">' + (jobId ? 'This cleaning: ' : 'Next cleaning: ') + jobLine + '</div>' : '')
        + (st.color === 'yellow' || st.color === 'red' ? st.reasons.map(function (r) { return '<div style="font-size:13px;margin-top:4px">• ' + esc(r) + '</div>'; }).join('') : '')
        + '</div>'
        + '<div style="height:12px"></div>'
        + (typeof openClientEdit === 'function' ? '<button type="button" data-edit style="' + BTN + 'background:#eff6ff;color:#1e40af">✏️ Edit her preferences</button>' : '')
        + '<button type="button" data-close style="' + BTN + 'background:#111;color:#fff">Close</button>';
      var o = sheet(html);
      o.addEventListener('click', function (e) {
        var t = e.target.closest ? e.target.closest('button') : e.target;
        if (e.target === o || (t && t.hasAttribute('data-close'))) { close(); return; }
        if (t && t.hasAttribute('data-edit')) { close(); try { openClientEdit(client.id); } catch (err) {} }
      });
    } catch (e) { console.warn('[PentaMoveGuard] showPrefs failed', e); }
  }
  // Next booked cleaning per client (for the Clients tab). Rebuilt at most
  // once a second so a 500-card render doesn't rescan jobs per card.
  var _nextIdx = null, _nextAt = 0;
  function nextJobFor(clientId) {
    var now = Date.now();
    if (!_nextIdx || now - _nextAt > 1000) {
      _nextIdx = {}; _nextAt = now;
      var today = (typeof dateKey === 'function') ? dateKey(new Date()) : isoOf(new Date());
      (typeof jobs !== 'undefined' ? jobs : []).forEach(function (j) {
        if (!j || j.cancelled || !j.date || j.date < today) return;
        var cur = _nextIdx[j.clientId];
        if (!cur || j.date < cur.date || (j.date === cur.date && String(j.time || '') < String(cur.time || ''))) _nextIdx[j.clientId] = j;
      });
    }
    return _nextIdx[clientId] || null;
  }

  // ---- Record the decision for the client health score ----
  // okayed=false: we broke it without her OK (full dent). okayed=true: she
  // said OK, still a rule broken (smaller dent). It only counts once the
  // cleaning is done and still off her preferences (migration 142).
  // Never blocks anything.
  function logBreaks(job, client, issues, okayed, source) {
    try {
      var rows = (issues || []).filter(function (x) { return x.kind === 'team' || x.kind === 'time' || x.kind === 'day'; });
      if (!rows.length || !client || !client.uuid) return;
      var sb = (typeof window !== 'undefined') && (window.supabaseClient || (window.PentaAuth && window.PentaAuth.client));
      var bid = (typeof window !== 'undefined') && window.PentaTenant && window.PentaTenant.current && window.PentaTenant.current();
      if (!sb || !bid) return;
      sb.from('schedule_pref_breaks').insert(rows.map(function (x) {
        return { business_id: bid, client_id: client.uuid, job_id: job && job.id != null ? String(job.id) : null, job_date: (job && job.date) || null,
          kind: x.kind, hard: !!x.hard, okayed: !!okayed, source: source || 'move', detail: String(x.text || '').slice(0, 300) };
      })).then(function (r) { if (r && r.error) console.warn('[PentaMoveGuard] break log failed', r.error); }, function () {});
    } catch (e) { /* never block a move */ }
  }

  // Small repeated nudges (the +/-15 buttons): once Tom says "move anyway"
  // for a cleaning, don't ask again for it this session.
  var nudgeOk = {};
  async function review(job, orig, opts) {
    opts = opts || {};
    try {
      if (opts.onlyNew && nudgeOk[job.id]) return { action: 'proceed' };
      var client = (typeof PentaClients !== 'undefined' && PentaClients.getClient) ? PentaClients.getClient(job.clientId) : null;
      if (!client) return { action: 'proceed' };
      var ev = evaluate(job, orig, client, ctxFor(client));
      if (opts.onlyNew) {
        // Already outside her window before this nudge? Not news.
        var w = timeWindow(client.pref_time), om = toMins(orig.time);
        if (w && om != null && (om < w[0] || om > w[1])) ev.issues = ev.issues.filter(function (x) { return x.kind !== 'time'; });
      }
      var notice = null;
      try { notice = await noticeIssue(job, orig, client); } catch (e) { notice = null; }
      if (notice) ev.issues.push(notice);
      if (!ev.issues.length) return { action: 'proceed' };
      var decided = await new Promise(function (resolve) {
        var hard = ev.issues.some(function (i) { return i.hard; });
        var html = '<div style="font-size:18px;font-weight:700;margin-bottom:4px">' + (hard ? '⚠️ ' : '') + 'Check this move</div>'
          + '<div style="font-size:13px;color:#6b7280;margin-bottom:12px">' + esc(client.fn + ' ' + (client.ln || '')) + ' → ' + esc(job.team || '') + ', ' + esc(dayLabel(job.date)) + (job.time ? ', ' + minsLabel(toMins(job.time)) : '') + '</div>'
          + ev.issues.map(function (i) {
            return '<div style="display:flex;gap:8px;align-items:flex-start;background:' + (i.hard ? '#fef2f2' : '#fffbeb') + ';border-radius:10px;padding:10px;margin-bottom:8px;font-size:14px;line-height:1.35">'
              + '<span>' + (i.kind === 'notice' ? '💬' : i.kind === 'team' ? '👥' : i.kind === 'day' ? '📅' : '🕐') + '</span><span>' + esc(i.text) + (i.hard && i.kind !== 'notice' ? ' <b>(strict)</b>' : '') + '</span></div>';
          }).join('')
          + (ev.suggestions.length ? '<div style="font-size:12px;font-weight:700;color:#6b7280;text-transform:uppercase;letter-spacing:.04em;margin:12px 0 6px">Suggestions</div>' : '')
          + ev.suggestions.map(function (s, i) { return '<button type="button" data-sug="' + i + '" style="' + BTN + 'background:#ecfdf5;color:#065f46;text-align:left">✓ ' + esc(s.label) + '</button>'; }).join('')
          + '<div style="height:6px"></div>'
          + '<button type="button" data-ask style="' + BTN + 'background:#eff6ff;color:#1e40af">💬 Don’t move yet. Ask her by text first</button>'
          + (notice ? '<button type="button" data-movetext style="' + BTN + 'background:#111;color:#fff">Move it and text her the new time</button>' : '')
          + '<button type="button" data-okayed style="' + BTN + 'background:#ecfdf5;color:#065f46">✓ She said OK. Move it</button>'
          + '<button type="button" data-override style="' + BTN + 'background:' + (notice ? '#f3f4f6;color:#111' : '#111;color:#fff') + '">Move anyway (override)</button>'
          + '<button type="button" data-cancel style="' + BTN + 'background:#f3f4f6;color:#b91c1c">Cancel, keep it where it was</button>';
        var o = sheet(html);
        o.addEventListener('click', function (e) {
          var t = e.target.closest ? e.target.closest('button') : e.target;
          if (e.target === o) { close(); resolve({ action: 'cancel' }); return; }
          if (!t) return;
          if (t.hasAttribute('data-sug')) { var s = ev.suggestions[+t.getAttribute('data-sug')]; close(); resolve({ action: 'apply', patch: s.patch }); }
          else if (t.hasAttribute('data-override')) { close(); resolve({ action: 'proceed' }); }
          else if (t.hasAttribute('data-okayed')) { close(); resolve({ action: 'proceed', okayed: true }); }
          else if (t.hasAttribute('data-movetext')) { close(); resolve({ action: 'proceed', textAfter: true }); setTimeout(function () { openText(client, newTimeText(client, job), 'moved to the new time'); }, 50); }
          else if (t.hasAttribute('data-ask')) { close(); resolve({ action: 'cancel' }); setTimeout(function () { openText(client, askText(client, job), 'the cleaning was NOT moved'); }, 50); }
          else if (t.hasAttribute('data-cancel')) { close(); resolve({ action: 'cancel' }); }
        });
      });
      if (opts.onlyNew && decided.action !== 'cancel') nudgeOk[job.id] = true;
      if (decided.action === 'proceed') logBreaks(job, client, ev.issues, !!decided.okayed, opts.source);
      else if (decided.action === 'apply' && decided.patch) {
        // A suggestion can still leave something broken (e.g. right team,
        // wrong day) -- log whatever is left.
        var after = evaluate(Object.assign({}, job, decided.patch), orig, client, ctxFor(client));
        logBreaks(Object.assign({}, job, decided.patch), client, after.issues, false, opts.source);
      }
      return decided;
    } catch (e) {
      console.warn('[PentaMoveGuard] review failed; not blocking the move', e);
      return { action: 'proceed' };
    }
  }

  // ---- Several cleanings at once (coverage moves, team change going
  // forward). One sheet; Move anyway / Cancel. ----
  async function reviewBatch(items, title, opts) {
    opts = opts || {};
    try {
      var blocks = [];
      for (var i = 0; i < items.length; i++) {
        var it = items[i];
        var client = (typeof PentaClients !== 'undefined' && PentaClients.getClient) ? PentaClients.getClient(it.job.clientId) : null;
        if (!client) continue;
        var ev = evaluate(it.job, it.orig, client, ctxFor(client));
        var n = null;
        try { n = await noticeIssue(it.job, it.orig, client); } catch (e) { n = null; }
        if (n) ev.issues.push(n);
        if (ev.issues.length) blocks.push({ client: client, job: it.job, issues: ev.issues });
      }
      if (!blocks.length) return { action: 'proceed' };
      // One block per client (a team change going forward touches many dates).
      var seen = {}, merged = [];
      blocks.forEach(function (b) {
        var k = b.client.id;
        if (!seen[k]) { seen[k] = { client: b.client, dates: [], issues: [], texts: {} }; merged.push(seen[k]); }
        seen[k].dates.push(b.job.date);
        b.issues.forEach(function (x) { if (!seen[k].texts[x.text]) { seen[k].texts[x.text] = 1; seen[k].issues.push(x); } });
      });
      return await new Promise(function (resolve) {
        var html = '<div style="font-size:18px;font-weight:700;margin-bottom:4px">⚠️ ' + esc(title || 'Check these moves') + '</div>'
          + '<div style="font-size:13px;color:#6b7280;margin-bottom:12px">' + merged.length + ' client' + (merged.length === 1 ? '' : 's') + ' would be moved away from what they prefer.</div>'
          + merged.map(function (m) {
            return '<div style="border:1px solid #e5e7eb;border-radius:12px;padding:10px;margin-bottom:8px">'
              + '<div style="font-weight:700;font-size:14px;margin-bottom:4px">' + esc(m.client.fn + ' ' + (m.client.ln || '')) + ' <span style="font-weight:400;color:#6b7280">· ' + m.dates.length + ' cleaning' + (m.dates.length === 1 ? '' : 's') + ', first ' + esc(dayLabel(m.dates.sort()[0])) + '</span></div>'
              + m.issues.map(function (x) { return '<div style="font-size:13px;line-height:1.35;margin-top:2px">' + (x.kind === 'notice' ? '💬 ' : x.kind === 'team' ? '👥 ' : x.kind === 'day' ? '📅 ' : '🕐 ') + esc(x.text) + (x.hard && x.kind !== 'notice' ? ' <b>(strict)</b>' : '') + '</div>'; }).join('')
              + '</div>';
          }).join('')
          + '<button type="button" data-okayed style="' + BTN + 'background:#ecfdf5;color:#065f46;margin-top:6px">✓ ' + (merged.length === 1 ? 'She' : 'They') + ' said OK. Move ' + (merged.length === 1 ? 'it' : 'them') + '</button>'
          + '<button type="button" data-override style="' + BTN + 'background:#111;color:#fff">Move anyway (override)</button>'
          + '<button type="button" data-cancel style="' + BTN + 'background:#f3f4f6;color:#b91c1c">Cancel, don\u2019t move them</button>';
        var o = sheet(html);
        o.addEventListener('click', function (e) {
          var t = e.target.closest ? e.target.closest('button') : e.target;
          if (e.target === o) { close(); resolve({ action: 'cancel' }); return; }
          if (!t) return;
          if (t.hasAttribute('data-override') || t.hasAttribute('data-okayed')) {
            var ok = t.hasAttribute('data-okayed');
            close();
            // One row per cleaning. Nothing counts yet: the health score
            // only counts a cleaning once it's done AND still off her
            // preferences then (migration 142), so moving it back undoes it.
            blocks.forEach(function (b) { logBreaks(b.job, b.client, b.issues, ok, opts.source); });
            resolve({ action: 'proceed', okayed: ok });
          }
          else if (t.hasAttribute('data-cancel')) { close(); resolve({ action: 'cancel' }); }
        });
      });
    } catch (e) {
      console.warn('[PentaMoveGuard] batch review failed; not blocking', e);
      return { action: 'proceed' };
    }
  }

  // ---- Times Penta shifted on its own (drive-time cascade after a move,
  // crew changes). Can't be "cancelled" -- it's a heads-up listing only
  // the clients it matters for: newly outside their time window, or told
  // a time already and shifted 30+ minutes. Each row can text her. ----
  var SHIFT_NOTICE_MIN = 30;
  async function afterShift(items) {
    try {
      var rows = [];
      for (var i = 0; i < items.length; i++) {
        var it = items[i];
        if (!it.job || !it.origTime || it.job.time === it.origTime) continue;
        var client = (typeof PentaClients !== 'undefined' && PentaClients.getClient) ? PentaClients.getClient(it.job.clientId) : null;
        if (!client) continue;
        var oldM = toMins(it.origTime), newM = toMins(it.job.time);
        var win = timeWindow(client.pref_time);
        var wasIn = !win || (oldM >= win[0] && oldM <= win[1]);
        var nowOut = !!(win && (newM < win[0] || newM > win[1]));
        var why = [];
        if (wasIn && nowOut) {
          why.push('prefers ' + prefLabelTime(client.pref_time) + (client.pref_time_is_hard ? ' (strict)' : ''));
          logBreaks(it.job, client, [{ kind: 'time', hard: !!client.pref_time_is_hard, text: 'Drive-time shift ' + minsLabel(oldM) + ' → ' + minsLabel(newM) + ', outside ' + prefLabelTime(client.pref_time) }], false, 'auto_shift');
        }
        if (Math.abs(newM - oldM) >= SHIFT_NOTICE_MIN) {
          var n = null;
          try { n = await noticeIssue(it.job, { team: it.job.team, time: it.origTime, date: it.job.date }, client); } catch (e) { n = null; }
          if (n) why.push('was already told the old time');
        }
        if (why.length) rows.push({ client: client, job: it.job, oldM: oldM, newM: newM, why: why });
      }
      if (!rows.length) return;
      var html = '<div style="font-size:18px;font-weight:700;margin-bottom:4px">Heads up: other times changed</div>'
        + '<div style="font-size:13px;color:#6b7280;margin-bottom:12px">Penta shifted these to fit drive time. They’re already saved.</div>'
        + rows.map(function (r, i) {
          return '<div style="border:1px solid #e5e7eb;border-radius:12px;padding:10px;margin-bottom:8px">'
            + '<div style="font-weight:700;font-size:14px">' + esc(r.client.fn + ' ' + (r.client.ln || '')) + ' <span style="font-weight:400;color:#6b7280">· ' + esc(r.job.team || '') + ', ' + esc(dayLabel(r.job.date)) + '</span></div>'
            + '<div style="font-size:14px;margin:2px 0">' + minsLabel(r.oldM) + ' → <b>' + minsLabel(r.newM) + '</b></div>'
            + '<div style="font-size:13px;color:#92400e">' + esc(r.why.join(' · ')) + '</div>'
            + (r.client.ph ? '<button type="button" data-text="' + i + '" style="' + BTN + 'background:#eff6ff;color:#1e40af;margin:8px 0 0;padding:10px">💬 Text her the new time</button>' : '')
            + '</div>';
        }).join('')
        + '<button type="button" data-close style="' + BTN + 'background:#111;color:#fff;margin-top:6px">OK</button>';
      var o = sheet(html);
      o.addEventListener('click', function (e) {
        var t = e.target.closest ? e.target.closest('button') : e.target;
        if (e.target === o || (t && t.hasAttribute('data-close'))) { close(); return; }
        if (t && t.hasAttribute('data-text')) { var r = rows[+t.getAttribute('data-text')]; close(); openText(r.client, newTimeText(r.client, r.job), 'time already changed'); }
      });
    } catch (e) { console.warn('[PentaMoveGuard] afterShift failed', e); }
  }

  return { review: review, reviewBatch: reviewBatch, afterShift: afterShift, status: status, dotHtml: dotHtml, showPrefs: showPrefs, nextJobFor: nextJobFor, evaluate: evaluate, timeWindow: timeWindow, _findOfficeNotice: findOfficeNotice, _askText: askText };
})();

