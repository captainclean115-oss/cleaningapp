// Onboarding staff import (si01). Owner/manager picks the staff files from
// the old software (PDF / CSV), Claire (client-import, kind "staff") reads
// them, people are matched across files and against current employees, the
// owner checks them, then new employees are saved. Never saves Social
// Security, bank or license numbers (the server strips them). Saving does
// not text or invite anyone: logins are still sent from the Staff tab.
window.PentaStaffImport = (function() {
  function _sb() { return window.supabaseClient || (window.PentaAuth && window.PentaAuth.client) || null; }
  function _bid() { return (window.PentaTenant && window.PentaTenant.current && window.PentaTenant.current()) || null; }
  function _esc(s) { return String(s == null ? '' : s).replace(/[<>&"']/g, function(ch){ return ({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;',"'":'&#39;'})[ch]; }); }
  function _toast(m, k) { try { if (typeof _toastSimple === 'function') _toastSimple(m, k || 'info'); else alert(m); } catch (e) {} }
  function _role() { try { return (typeof getCurrentAppRole === 'function') ? getCurrentAppRole() : ''; } catch (e) { return ''; } }
  function _canImport() { return ['owner', 'admin', 'manager'].indexOf(_role()) !== -1; }
  function _errMsg(e) { return (e && (e.message || e.error_description || e.error)) || String(e); }
  var BTN = 'background:rgba(255,255,255,0.06);border:1px solid rgba(255,255,255,0.16);color:#fff;font-family:\'DM Sans\',sans-serif;font-size:13px;font-weight:700;padding:9px 12px;border-radius:10px;cursor:pointer';
  var BTN_PRI = 'background:rgba(108,143,255,0.18);border:1px solid rgba(108,143,255,0.45);color:#cbd6ff;font-family:\'DM Sans\',sans-serif;font-size:13px;font-weight:700;padding:9px 12px;border-radius:10px;cursor:pointer';
  var CHUNK = 12000, PARALLEL = 3;
  var POS_LABEL = { team_leader: 'Team leader', manager: 'Manager', team_member: 'Team member' };
  var _files = [], _rows = [], _notes = [], _busy = false;

  function _digits(s) { var d = String(s || '').replace(/\D/g, ''); return d.length === 11 && d[0] === '1' ? d.slice(1) : d; }
  function _norm(s) { return String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim(); }
  function _nameKey(p) { var f = _norm(p.first_name).split(' ')[0] || '', l = _norm(p.last_name).split(' ').pop() || ''; return f && l ? f + '|' + l : ''; }
  function keysOf(p) {
    var k = [];
    (p.phones || []).forEach(function(ph) { var d = _digits(ph); if (d.length === 10) k.push('p:' + d); });
    if (p.email) k.push('e:' + String(p.email).toLowerCase());
    var n = _nameKey(p); if (n) k.push('n:' + n);
    return k;
  }
  function _combine(a, b) {
    var out = Object.assign({}, a);
    Object.keys(b).forEach(function(k) {
      var v = b[k];
      if (Array.isArray(v)) out[k] = (a[k] || []).concat(v.filter(function(x) { return (a[k] || []).indexOf(x) === -1; }));
      else if (k === 'notes' && v && a.notes && a.notes.indexOf(v) === -1) out.notes = a.notes + '\n' + v;
      else if (k === 'active') out.active = a.active !== false && v !== false;
      else if (k === 'is_driver') out.is_driver = !!(a.is_driver || v);
      else if (k === 'position') out.position = a.position !== 'team_member' ? a.position : v;
      else if (k === 'pay_type') out.pay_type = a.pay_type !== 'unknown' ? a.pay_type : v;
      else if ((a[k] == null || a[k] === '') && v != null && v !== '') out[k] = v;
    });
    return out;
  }
  // Same person in several files (by phone, email or full name) -> one.
  function mergeStaff(list) {
    var out = [], idx = {};
    list.forEach(function(p) {
      var ks = keysOf(p), hit = -1;
      for (var i = 0; i < ks.length && hit < 0; i++) if (idx[ks[i]] != null) hit = idx[ks[i]];
      if (hit < 0) { hit = out.length; out.push(p); } else out[hit] = _combine(out[hit], p);
      keysOf(out[hit]).forEach(function(k) { if (idx[k] == null) idx[k] = hit; });
    });
    return out;
  }
  function matchExisting(merged, existing) {
    var idx = {};
    existing.forEach(function(e) {
      var ks = keysOf({ first_name: e.first_name, last_name: e.last_name, phones: e.phone ? [e.phone] : [], email: e.email_is_internal ? '' : e.email });
      ks.forEach(function(k) { if (!idx[k]) idx[k] = e; });
    });
    return merged.map(function(p) {
      var e = null, ks = keysOf(p);
      for (var i = 0; i < ks.length && !e; i++) e = idx[ks[i]] || null;
      return { p: p, existing: e, pick: !e && p.active !== false };
    });
  }
  function _cultureFor(langs) {
    var s = (langs || []).join(' ').toLowerCase();
    if (/cape verd|kriol|crioul/.test(s)) return 'cv';
    if (/portug/.test(s)) return 'br';
    if (/spanish|espa/.test(s)) return 'mx';
    return 'us';
  }
  function _slug(p) {
    return (String(p.first_name || '') + '.' + String(p.last_name || '-')).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9.]/g, '') || 'staff';
  }
  // New employee row. Same shape the Staff tab's hire flow writes.
  function rowFor(p, bid, tag, n, taken) {
    var email = p.email ? String(p.email).trim() : '', internal = false;
    if (!email || taken[email.toLowerCase()]) {
      internal = true;
      var base = _slug(p), e = base + '@employees.penta.internal', k = 2;
      while (taken[e]) { e = base + k + '@employees.penta.internal'; k++; }
      email = e;
    }
    taken[email.toLowerCase()] = true;
    var phone = (p.phones || []).map(_digits).filter(function(d) { return d.length === 10; })[0] || null;
    return {
      business_id: bid, first_name: p.first_name || '-', last_name: p.last_name || '-',
      email: email, email_is_internal: internal, phone: phone,
      address: p.address || null, city: p.city || null, state: p.state || null, zip: p.zip_code || null,
      hired_at: p.hired_at || null, position: p.position || 'team_member', is_team_leader: p.position === 'team_leader',
      is_driver: !!p.is_driver, pay_rate: p.pay_rate == null ? null : p.pay_rate,
      pay_type: p.pay_type === 'hourly' || p.pay_type === 'salary' ? p.pay_type : null,
      languages_spoken: (p.languages || []).length ? p.languages : null, culture_tag: _cultureFor(p.languages),
      emergency_contact_name: p.emergency_contact_name || null, emergency_contact_phone: _digits(p.emergency_contact_phone) || null,
      emergency_contact_relationship: p.emergency_contact_relationship || null,
      manager_notes: p.notes || null, team_text: p.team_name || null,
      status: 'active', work_type: p.position === 'manager' ? 'admin' : 'field',
      legacy_roster_id: tag + '_' + n
    };
  }
  // For someone already in Penta: only fill what is blank.
  function fillsFor(p, e) {
    var u = {}, phone = (p.phones || []).map(_digits).filter(function(d) { return d.length === 10; })[0];
    function blank(v) { return v == null || v === ''; }
    if (blank(e.phone) && phone) u.phone = phone;
    if (e.email_is_internal && p.email) u.email = p.email, u.email_is_internal = false;
    [['address', 'address'], ['city', 'city'], ['state', 'state'], ['zip', 'zip_code'], ['hired_at', 'hired_at'],
      ['emergency_contact_name', 'emergency_contact_name'], ['emergency_contact_relationship', 'emergency_contact_relationship'], ['team_text', 'team_name']]
      .forEach(function(m) { if (blank(e[m[0]]) && p[m[1]]) u[m[0]] = p[m[1]]; });
    if (blank(e.emergency_contact_phone) && p.emergency_contact_phone) u.emergency_contact_phone = _digits(p.emergency_contact_phone);
    if (blank(e.pay_rate) && p.pay_rate != null) u.pay_rate = p.pay_rate;
    if (blank(e.languages_spoken) && (p.languages || []).length) u.languages_spoken = p.languages;
    return u;
  }

  // ---------- screens ----------
  function _sheet() {
    var o = document.getElementById('staff-import-overlay');
    if (!o) {
      o = document.createElement('div');
      o.id = 'staff-import-overlay';
      o.style.cssText = 'position:fixed;inset:0;z-index:10050;background:rgba(5,8,20,0.97);overflow-y:auto;-webkit-overflow-scrolling:touch;font-family:\'DM Sans\',sans-serif;color:#fff';
      document.body.appendChild(o);
    }
    o.style.display = 'block';
    return o;
  }
  function _frame(title, inner) {
    return '<div style="max-width:720px;margin:0 auto;padding:16px 14px calc(env(safe-area-inset-bottom) + 40px)">'
      + '<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:12px">'
      + '<div style="font-size:18px;font-weight:800">' + _esc(title) + '</div>'
      + '<button id="staff-import-close" style="' + BTN + '" onclick="PentaStaffImport.close()">Close</button></div>' + inner + '</div>';
  }
  function _progress(msg) { _sheet().innerHTML = _frame('Import staff', '<div id="staff-import-progress" style="font-size:15px;line-height:1.5;padding:30px 0;text-align:center">' + _esc(msg) + '</div>'); }
  function close() { if (_busy && !confirm('Stop reading files?')) return; _busy = false; var o = document.getElementById('staff-import-overlay'); if (o) o.style.display = 'none'; }

  function open() {
    if (!_canImport()) { _toast('Only an owner or manager can import staff', 'error'); return; }
    _files = []; _rows = []; _notes = [];
    _sheet().innerHTML = _frame('Import staff',
      '<div style="font-size:14px;line-height:1.5;color:rgba(255,255,255,0.8);margin-bottom:12px">Pick the staff files from your old software or payroll: employee list, contact sheet, emergency contacts. PDF or spreadsheet (save Excel as CSV). Claire matches people up, and you check everyone before anything is saved.</div>'
      + '<div style="font-size:12px;color:#fde68a;margin-bottom:12px">Social Security, bank, license and ID numbers are never saved. Nobody is texted or invited: you send logins from the Staff tab when you are ready.</div>'
      + '<label style="display:block;' + BTN_PRI + ';text-align:center">Choose files<input id="staff-import-files" type="file" multiple accept=".pdf,.csv,.tsv,.txt,application/pdf,text/csv,text/plain" style="display:none" onchange="PentaStaffImport.picked(this.files)"></label>'
      + '<div id="staff-import-list" style="margin-top:12px;font-size:13px"></div>'
      + '<div id="staff-import-go" style="margin-top:12px"></div>');
  }
  function picked(fileList) {
    Array.prototype.forEach.call(fileList || [], function(f) {
      if (!_files.some(function(x) { return x.name === f.name && x.size === f.size; })) _files.push(f);
    });
    var list = document.getElementById('staff-import-list'), go = document.getElementById('staff-import-go');
    if (list) list.innerHTML = _files.map(function(f) { return '<div style="padding:6px 0;border-bottom:1px solid rgba(255,255,255,0.08)">📄 ' + _esc(f.name) + '</div>'; }).join('');
    if (go) go.innerHTML = _files.length ? '<button id="staff-import-read" style="width:100%;' + BTN_PRI + '" onclick="PentaStaffImport.read()">Read ' + _files.length + ' file' + (_files.length === 1 ? '' : 's') + '</button>' : '';
  }

  async function _callPart(job) {
    for (var attempt = 0; attempt < 2; attempt++) {
      var r = await _sb().functions.invoke('client-import', { body: { kind: 'staff', file_name: job.file, part: job.part, text: job.text } });
      if (!r.error) return r.data || { staff: [] };
      var status = r.error && r.error.context && r.error.context.status;
      if (status && status < 500) {
        var msg = 'Could not read';
        try { msg = (await r.error.context.json()).error || msg; } catch (e) {}
        throw new Error(msg);
      }
    }
    throw new Error('Claire could not read this part');
  }

  async function _loadExisting() {
    var r = await _sb().from('employees').select('id, first_name, last_name, email, email_is_internal, phone, address, city, state, zip, hired_at, emergency_contact_name, emergency_contact_phone, emergency_contact_relationship, team_text, pay_rate, languages_spoken')
      .eq('business_id', _bid()).is('deleted_at', null);
    if (r.error) throw r.error;
    return r.data || [];
  }

  async function read() {
    if (_busy || !_files.length) return;
    var CI = window.PentaClientImport;
    if (!CI || !CI.readFile || !CI._t) { _toast('File reader not ready, try again', 'error'); return; }
    _busy = true; _notes = [];
    try {
      var jobs = [];
      for (var i = 0; i < _files.length; i++) {
        _progress('Opening ' + _files[i].name + '…');
        var f;
        try { f = await CI.readFile(_files[i]); } catch (e) { _notes.push(_files[i].name + ': could not open (' + _errMsg(e) + ')'); continue; }
        if (f.kind === 'unsupported') { _notes.push(f.name + ': this kind of file can\'t be read. Save it as PDF or CSV.'); continue; }
        if (f.scanned) { _notes.push(f.name + ': looks like a scanned picture with no text in it.'); continue; }
        CI._t.chunkText(f.text, CHUNK, f.kind === 'csv').forEach(function(t, k) { jobs.push({ file: f.name, part: k + 1, text: t }); });
      }
      var found = [], done = 0, cut = 0, next = 0;
      async function worker() {
        while (_busy && next < jobs.length) {
          var job = jobs[next++];
          try {
            var d = await _callPart(job);
            cut += d.codes_removed || 0;
            (d.staff || []).forEach(function(p) { p.sources = [job.file]; found.push(p); });
          } catch (e) { _notes.push(job.file + ' part ' + job.part + ': ' + _errMsg(e)); }
          done++;
          _progress('Claire is reading your files… part ' + done + ' of ' + jobs.length + ' (' + found.length + ' people so far)');
        }
      }
      if (jobs.length) _progress('Claire is reading your files… part 0 of ' + jobs.length);
      var ws = []; for (var w = 0; w < Math.min(PARALLEL, jobs.length); w++) ws.push(worker());
      await Promise.all(ws);
      if (!_busy) return;
      _rows = matchExisting(mergeStaff(found), await _loadExisting());
      if (cut) _notes.unshift(cut + ' record' + (cut === 1 ? '' : 's') + ' had an ID, Social Security or bank number. Those were removed.');
      _busy = false;
      review();
    } catch (e) {
      _busy = false;
      _progress('Something went wrong: ' + _errMsg(e));
    }
  }

  function _badge(t, color) { return '<span style="display:inline-block;margin:2px 4px 0 0;padding:1px 7px;border-radius:999px;font-size:11px;font-weight:700;background:' + color + '22;color:' + color + ';border:1px solid ' + color + '66">' + _esc(t) + '</span>'; }
  function review() {
    var news = _rows.filter(function(r) { return !r.existing && r.p.active !== false; }).length;
    var olds = _rows.filter(function(r) { return r.existing; }).length;
    var former = _rows.filter(function(r) { return !r.existing && r.p.active === false; }).length;
    var h = '<div style="font-size:14px;margin-bottom:8px">Found <b>' + _rows.length + '</b> people: ' + news + ' new, ' + olds + ' already in Penta' + (former ? ', ' + former + ' former employees' : '') + '. Untick anyone you don\'t want.</div>';
    if (_notes.length) h += '<div id="staff-import-notes" style="font-size:12px;color:#fde68a;margin-bottom:10px">' + _notes.map(_esc).join('<br>') + '</div>';
    h += '<div style="display:flex;gap:8px;margin-bottom:10px"><button style="' + BTN + '" onclick="PentaStaffImport.pickAll(true)">Tick all new</button><button style="' + BTN + '" onclick="PentaStaffImport.pickAll(false)">Untick all</button></div>';
    h += _rows.map(function(r, i) {
      var p = r.p, phone = (p.phones || [])[0] || '';
      var b = r.existing ? _badge('Already in Penta: fills blanks only', '#93c5fd') : (p.active === false ? _badge('Former employee', '#fca5a5') : _badge('New', '#86efac'));
      if (p.position !== 'team_member') b += _badge(POS_LABEL[p.position] || p.position, '#c4b5fd');
      if (p.is_driver) b += _badge('Driver', '#fcd34d');
      if (p.team_name) b += _badge('Team ' + p.team_name, '#a5b4fc');
      return '<label class="staff-import-row" style="display:flex;gap:10px;padding:10px 0;border-bottom:1px solid rgba(255,255,255,0.08);cursor:pointer">'
        + '<input type="checkbox" data-i="' + i + '"' + (r.pick ? ' checked' : '') + ' onchange="PentaStaffImport.toggle(' + i + ', this.checked)" style="margin-top:3px">'
        + '<div style="flex:1;min-width:0"><div style="font-weight:700">' + _esc((p.first_name + ' ' + p.last_name).trim()) + '</div>'
        + '<div style="font-size:12px;color:rgba(255,255,255,0.6)">' + _esc([phone, p.email, p.city, p.hired_at ? 'started ' + p.hired_at : '', p.pay_rate != null ? '$' + p.pay_rate + (p.pay_type === 'hourly' ? '/hr' : '') : ''].filter(Boolean).join(' · ')) + '</div>'
        + (p.emergency_contact_name ? '<div style="font-size:12px;color:rgba(255,255,255,0.5)">Emergency: ' + _esc(p.emergency_contact_name + (p.emergency_contact_relationship ? ' (' + p.emergency_contact_relationship + ')' : '')) + '</div>' : '')
        + (p.notes ? '<div style="font-size:12px;color:rgba(255,255,255,0.5);white-space:pre-wrap">' + _esc(p.notes) + '</div>' : '')
        + '<div>' + b + '</div></div></label>';
    }).join('');
    h += '<button id="staff-import-save" style="margin-top:14px;width:100%;' + BTN_PRI + '" onclick="PentaStaffImport.save()"></button>';
    _sheet().innerHTML = _frame('Check staff', h);
    _saveLabel();
  }
  function _saveLabel() {
    var b = document.getElementById('staff-import-save'); if (!b) return;
    var n = _rows.filter(function(r) { return r.pick; }).length;
    b.textContent = n ? 'Save ' + n + ' ' + (n === 1 ? 'person' : 'people') : 'Nothing ticked';
    b.disabled = !n;
  }
  function toggle(i, on) { if (_rows[i]) _rows[i].pick = !!on; _saveLabel(); }
  function pickAll(on) {
    _rows.forEach(function(r) { r.pick = on ? (!r.existing && r.p.active !== false) : false; });
    Array.prototype.forEach.call(document.querySelectorAll('#staff-import-overlay input[type=checkbox]'), function(cb) { cb.checked = !!_rows[+cb.getAttribute('data-i')].pick; });
    _saveLabel();
  }

  async function save() {
    if (_busy) return;
    var sb = _sb(), bid = _bid(); if (!sb || !bid) return;
    var picked = _rows.filter(function(r) { return r.pick; }); if (!picked.length) return;
    _busy = true;
    try {
      _progress('Saving…');
      var run = await sb.from('import_runs').insert({ business_id: bid, mode: 'upsert', csv_types_uploaded: _files.map(function(f) { return f.name; }).slice(0, 50),
        rows_processed: _rows.length, clients_created: 0, clients_updated: 0, warnings_json: { kind: 'staff_import', notes: _notes.slice(0, 50) } }).select('id').single();
      if (run.error) throw run.error;
      var tag = 'imp' + String(run.data.id).replace(/-/g, '').slice(0, 8);
      var existing = await _loadExisting(), taken = {};
      existing.forEach(function(e) { if (e.email) taken[String(e.email).toLowerCase()] = true; });
      var news = picked.filter(function(r) { return !r.existing; }).map(function(r, n) { return rowFor(r.p, bid, tag, n + 1, taken); });
      var created = 0, updated = 0;
      for (var i = 0; i < news.length; i += 100) {
        var ins = await sb.from('employees').insert(news.slice(i, i + 100));
        if (ins.error) throw ins.error;
        created += Math.min(100, news.length - i);
      }
      var olds = picked.filter(function(r) { return r.existing; });
      for (var j = 0; j < olds.length; j++) {
        var u = fillsFor(olds[j].p, olds[j].existing);
        if (u.email && taken[u.email.toLowerCase()]) { delete u.email; delete u.email_is_internal; }
        if (!Object.keys(u).length) continue;
        var up = await sb.from('employees').update(u).eq('id', olds[j].existing.id).eq('business_id', bid);
        if (up.error) throw up.error;
        updated++;
      }
      await sb.from('import_runs').update({ clients_created: created, clients_updated: updated, warnings_json: { kind: 'staff_import', tag: tag, notes: _notes.slice(0, 50) } }).eq('id', run.data.id);
      _busy = false;
      try { if (window.PentaEmployees && PentaEmployees._hydrate) PentaEmployees._hydrate(); } catch (e) {}
      _sheet().innerHTML = _frame('Done', '<div id="staff-import-done" style="font-size:15px;line-height:1.6">Saved <b>' + created + '</b> new employee' + (created === 1 ? '' : 's')
        + (updated ? ' and filled in details for <b>' + updated + '</b> existing' : '') + '.<br>Nobody was texted. Send logins from the Staff tab when you are ready. You can undo from Admin → Team → Import staff.</div>'
        + '<button style="margin-top:14px;width:100%;' + BTN_PRI + '" onclick="PentaStaffImport.close()">Close</button>');
      try { loadAdmin(); } catch (e) {}
    } catch (e) {
      _busy = false;
      _progress('Could not save: ' + _errMsg(e) + '. Anything already saved can be undone from Admin.');
    }
  }

  async function loadAdmin() {
    var box = document.getElementById('admin-staff-import-body'); if (!box) return;
    if (!_canImport()) { box.innerHTML = '<div>Only an owner or manager can import staff.</div>'; return; }
    var sb = _sb(), bid = _bid(); if (!sb || !bid) return;
    var r = await sb.from('import_runs').select('id, run_at, clients_created, clients_updated, warnings_json').eq('business_id', bid).order('run_at', { ascending: false }).limit(20);
    var runs = (r.data || []).filter(function(x) { return x.warnings_json && x.warnings_json.kind === 'staff_import'; });
    box.innerHTML = runs.length ? runs.map(function(x) {
      var when = new Date(x.run_at).toLocaleString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
      var undone = x.warnings_json.undone_at;
      return '<div style="display:flex;align-items:center;gap:8px;padding:6px 0;border-bottom:1px solid rgba(255,255,255,0.08)"><div style="flex:1">' + _esc(when) + ': ' + (x.clients_created || 0) + ' new'
        + (x.clients_updated ? ', ' + x.clients_updated + ' filled in' : '') + (undone ? ' <i>(undone)</i>' : '') + '</div>'
        + (!undone && x.warnings_json.tag && x.clients_created ? '<button style="' + BTN + ';padding:5px 9px;font-size:12px" onclick="PentaStaffImport.undo(\'' + _esc(x.id) + '\')">Undo</button>' : '') + '</div>';
    }).join('') : '<div style="color:rgba(255,255,255,0.5)">No staff imports yet.</div>';
  }

  // Removes (archives) people this import added, unless they already have a
  // login or have clocked in.
  async function undo(runId) {
    var sb = _sb(), bid = _bid(); if (!sb || !bid) return;
    var run = await sb.from('import_runs').select('id, warnings_json').eq('id', runId).eq('business_id', bid).single();
    var tag = run.data && run.data.warnings_json && run.data.warnings_json.tag; if (!tag || !/^imp[0-9a-f]{8}$/.test(tag)) return;
    var em = await sb.from('employees').select('id, auth_user_id').eq('business_id', bid).is('deleted_at', null).like('legacy_roster_id', tag + '_%');
    if (em.error) { _toast('Could not undo: ' + _errMsg(em.error), 'error'); return; }
    var list = em.data || [], used = {};
    if (list.length) {
      var te = await sb.from('time_entries').select('employee_id').eq('business_id', bid).in('employee_id', list.map(function(e) { return e.id; }));
      (te.data || []).forEach(function(x) { used[x.employee_id] = true; });
    }
    var drop = list.filter(function(e) { return !e.auth_user_id && !used[e.id]; }), keep = list.length - drop.length;
    if (!confirm('Remove ' + drop.length + ' employee' + (drop.length === 1 ? '' : 's') + ' added by this import?' + (keep ? ' ' + keep + ' already have a login or hours and will be kept.' : ''))) return;
    if (drop.length) {
      var d = await sb.from('employees').update({ deleted_at: new Date().toISOString() }).eq('business_id', bid).in('id', drop.map(function(e) { return e.id; }));
      if (d.error) { _toast('Could not undo: ' + _errMsg(d.error), 'error'); return; }
    }
    await sb.from('import_runs').update({ warnings_json: Object.assign({}, run.data.warnings_json, { undone_at: new Date().toISOString(), undone_count: drop.length }) }).eq('id', runId);
    try { if (window.PentaEmployees && PentaEmployees._hydrate) PentaEmployees._hydrate(); } catch (e) {}
    _toast('Removed ' + drop.length + ' imported employee' + (drop.length === 1 ? '' : 's'), 'success');
    loadAdmin();
  }

  return { open: open, close: close, picked: picked, read: read, review: review, toggle: toggle, pickAll: pickAll, save: save, loadAdmin: loadAdmin, undo: undo,
    _t: { mergeStaff: mergeStaff, matchExisting: matchExisting, rowFor: rowFor, fillsFor: fillsFor, keysOf: keysOf,
      setRows: function(r, n) { _rows = r; _notes = n || []; } } };
})();
