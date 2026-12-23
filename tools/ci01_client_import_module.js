// Onboarding client import (2026-12-22). A new owner picks the files they
// exported from their old software (client list, notes, keys, preferences:
// PDF or CSV, any layout). The browser pulls the text out, the client-import
// Edge Function has Claire turn each part into clean client records (codes
// are never returned), the same client found in several files becomes one,
// and the owner reviews before anything is saved. Each import can be undone.
window.PentaClientImport = (function() {
  function _sb() { return window.supabaseClient || (window.PentaAuth && window.PentaAuth.client) || null; }
  function _bid() { return (window.PentaTenant && window.PentaTenant.current && window.PentaTenant.current()) || null; }
  function _esc(s) { return String(s == null ? '' : s).replace(/[<>&"']/g, function(ch){ return ({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;',"'":'&#39;'})[ch]; }); }
  function _toast(m, k) { try { if (typeof _toastSimple === 'function') _toastSimple(m, k || 'info'); else alert(m); } catch (e) {} }
  function _role() { try { return (typeof getCurrentAppRole === 'function') ? getCurrentAppRole() : ''; } catch (e) { return ''; } }
  function _canImport() { return ['owner', 'admin', 'manager'].indexOf(_role()) !== -1; }
  function _errMsg(e) { return (e && (e.message || e.error_description || e.error)) || String(e); }
  var BTN = 'background:rgba(255,255,255,0.06);border:1px solid rgba(255,255,255,0.16);color:#fff;font-family:\'DM Sans\',sans-serif;font-size:13px;font-weight:700;padding:9px 12px;border-radius:10px;cursor:pointer';
  var BTN_PRI = 'background:rgba(108,143,255,0.18);border:1px solid rgba(108,143,255,0.45);color:#cbd6ff;font-family:\'DM Sans\',sans-serif;font-size:13px;font-weight:700;padding:9px 12px;border-radius:10px;cursor:pointer';
  var PDFJS = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.min.js';
  var PDFJS_SRI = 'sha384-/1qUCSGwTur9vjf/z9lmu/eCUYbpOTgSjmpbMQZ1/CtX2v/WcAIKqRv+U1DUCG6e';
  var PDFJS_WORKER = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js';
  var PDFJS_WORKER_SRI = 'sha384-SnzOobpRMLXZ52iJvZm/C0fYw0OQemTXzTjIsdsfMcrCtCEe9qgzxTd3RSklO5x2';
  var CHUNK = 12000, PARALLEL = 3;
  var FREQ_CODE = { weekly: 'RMS-WEK', every_2_weeks: 'RMS-EOW', every_3_weeks: 'RMS-ETW', every_4_weeks: 'RMS-EFW', monthly: 'RMS-MON', one_time: 'OMS' };
  var FREQ_LABEL = { weekly: 'Weekly', every_2_weeks: 'Every 2 weeks', every_3_weeks: 'Every 3 weeks', every_4_weeks: 'Every 4 weeks', monthly: 'Monthly', one_time: 'One time', unknown: '' };
  var _files = [], _rows = [], _notes = [], _busy = false;

  // ---------- reading files ----------
  var _pdfjsP = null;
  function _loadPdfJs() {
    if (window.pdfjsLib) return Promise.resolve(window.pdfjsLib);
    if (_pdfjsP) return _pdfjsP;
    _pdfjsP = new Promise(function(resolve, reject) {
      var s = document.createElement('script');
      s.src = PDFJS; s.integrity = PDFJS_SRI; s.crossOrigin = 'anonymous';
      s.onload = async function() {
        try {
          // Worker fetched with the same integrity check, then run from a blob.
          var w = await fetch(PDFJS_WORKER, { integrity: PDFJS_WORKER_SRI, mode: 'cors' });
          if (!w.ok) throw new Error('PDF reader download failed');
          window.pdfjsLib.GlobalWorkerOptions.workerSrc = URL.createObjectURL(await w.blob());
          resolve(window.pdfjsLib);
        } catch (e) { _pdfjsP = null; reject(e); }
      };
      s.onerror = function() { _pdfjsP = null; reject(new Error('PDF reader could not load. Check your connection.')); };
      document.head.appendChild(s);
    });
    return _pdfjsP;
  }

  // Rebuild reading order: group text items into lines by their y position.
  function _pageText(content) {
    var lines = [], cur = null, lastY = null;
    (content.items || []).forEach(function(it) {
      var y = it.transform ? Math.round(it.transform[5]) : 0;
      if (lastY === null || Math.abs(y - lastY) > 2) { cur = []; lines.push(cur); lastY = y; }
      if (it.str) cur.push(it.str);
    });
    return lines.map(function(l) { return l.join(' ').replace(/\s+/g, ' ').trim(); }).filter(Boolean).join('\n');
  }

  async function _readFile(f) {
    var name = f.name || 'file', lower = name.toLowerCase();
    if (lower.endsWith('.pdf') || f.type === 'application/pdf') {
      var lib = await _loadPdfJs();
      var doc = await lib.getDocument({ data: new Uint8Array(await f.arrayBuffer()) }).promise;
      var pages = [];
      for (var i = 1; i <= doc.numPages; i++) {
        var p = await doc.getPage(i);
        pages.push(_pageText(await p.getTextContent()));
      }
      var text = pages.join('\n\n');
      return { name: name, kind: 'pdf', pages: doc.numPages, text: text, scanned: doc.numPages > 0 && text.replace(/\s/g, '').length < 40 * doc.numPages };
    }
    if (/\.(csv|tsv|txt)$/.test(lower) || /^text\//.test(f.type || '')) {
      return { name: name, kind: /\.(csv|tsv)$/.test(lower) ? 'csv' : 'text', pages: 0, text: await f.text(), scanned: false };
    }
    return { name: name, kind: 'unsupported', text: '', scanned: false };
  }

  // Split on line breaks into parts of at most `size` characters. For a
  // spreadsheet, every part starts with the header row so columns stay named.
  function chunkText(text, size, repeatHeader) {
    var lines = String(text || '').split(/\r?\n/), header = repeatHeader ? (lines.shift() || '') : '';
    var out = [], cur = header ? [header] : [], len = header.length;
    lines.forEach(function(line) {
      if (line.length > size) line = line.slice(0, size);
      if (len + line.length + 1 > size && cur.length > (header ? 1 : 0)) {
        out.push(cur.join('\n')); cur = header ? [header] : []; len = header.length;
      }
      cur.push(line); len += line.length + 1;
    });
    if (cur.length > (header ? 1 : 0) && cur.join('').trim()) out.push(cur.join('\n'));
    return out;
  }

  // ---------- matching & merging ----------
  function _digits(s) { return String(s || '').replace(/\D/g, ''); }
  function _norm(s) { return String(s || '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim(); }
  function _streetKey(addr) {
    var a = _norm(addr).replace(/\b(street|st|road|rd|avenue|ave|drive|dr|lane|ln|court|ct|circle|cir|place|pl|way|boulevard|blvd|terrace|ter)\b/g, '').replace(/\s+/g, ' ').trim();
    var m = a.match(/^(\d+[a-z]?)\s+(\S+)/);
    return m ? m[1] + ' ' + m[2] : '';
  }
  function _lastWord(s) { var w = _norm(s).split(' '); return w[w.length - 1] || ''; }
  function keysOf(c) {
    var k = [];
    if (c.source_ref) k.push('ref:' + _norm(c.source_ref).replace(/ /g, ''));
    (c.phones || []).forEach(function(p) { var d = _digits(p).slice(-10); if (d.length === 10) k.push('ph:' + d); });
    var last = _lastWord(c.last_name || c.first_name), st = _streetKey(c.address);
    if (last && st) k.push('na:' + last + '|' + st);
    return k;
  }
  function _nameKey(c) { var f = _norm(c.first_name).split(' ')[0] || '', l = _lastWord(c.last_name || c.first_name); return f && l ? f + '|' + l : ''; }
  // A record with nothing but a name (a key list, a notes report) joins the
  // one client with that exact name; if two share it, it stays separate.
  function _attachByName(list, pool, join) {
    var byName = {};
    pool.forEach(function(g, i) { var nk = _nameKey(g); if (!nk) return; byName[nk] = byName[nk] === undefined ? i : -1; });
    var rest = [];
    list.forEach(function(c) { var i = byName[_nameKey(c)]; if (i !== undefined && i >= 0) join(pool[i], c); else rest.push(c); });
    return rest;
  }

  function _combine(a, b) {
    ['source_ref', 'first_name', 'last_name', 'address', 'city', 'state', 'zip_code', 'email', 'preferred_day', 'preferred_time', 'pet_info', 'parking_instructions']
      .forEach(function(f) { if (!a[f] && b[f]) a[f] = b[f]; });
    if (!a.key_tag && b.key_tag) a.key_tag = b.key_tag;
    ['price', 'sqft', 'bedrooms', 'bathrooms'].forEach(function(f) { if (a[f] == null && b[f] != null) a[f] = b[f]; });
    if ((!a.frequency || a.frequency === 'unknown') && b.frequency && b.frequency !== 'unknown') a.frequency = b.frequency;
    (b.phones || []).forEach(function(p) {
      var d = _digits(p).slice(-10);
      if (!(a.phones || []).some(function(q) { return _digits(q).slice(-10) === d; })) a.phones.push(p);
    });
    if (b.notes && (a.notes || '').indexOf(b.notes) === -1) a.notes = a.notes ? a.notes + ' · ' + b.notes : b.notes;
    a.has_key_alarm_info = !!(a.has_key_alarm_info || b.has_key_alarm_info);
    if (b.active === false) a.active = false;
    (b.sources || []).forEach(function(s) { if (a.sources.indexOf(s) === -1) a.sources.push(s); });
    return a;
  }

  // Records that share any key (customer number, phone, name + street)
  // are the same client.
  function mergeClients(list) {
    var groups = [], byKey = {};
    list.forEach(function(c0) {
      var c = Object.assign({}, c0, { phones: (c0.phones || []).slice(), sources: (c0.sources || []).slice() });
      var keys = keysOf(c), hits = [];
      keys.forEach(function(k) { var g = byKey[k]; if (g != null && hits.indexOf(g) === -1) hits.push(g); });
      var gi;
      if (!hits.length) { gi = groups.length; groups.push(c); }
      else {
        gi = hits[0]; _combine(groups[gi], c);
        hits.slice(1).forEach(function(h) {
          if (!groups[h]) return;
          _combine(groups[gi], groups[h]);
          Object.keys(byKey).forEach(function(k) { if (byKey[k] === h) byKey[k] = gi; });
          groups[h] = null;
        });
      }
      keysOf(groups[gi]).concat(keys).forEach(function(k) { byKey[k] = gi; });
    });
    var strong = groups.filter(function(g) { return g && keysOf(g).length; });
    var weak = groups.filter(function(g) { return g && !keysOf(g).length; });
    var left = _attachByName(weak, strong, _combine);
    return strong.concat(mergeWeak(left));
  }
  function mergeWeak(list) {
    var out = [], seen = {};
    list.forEach(function(c) { var nk = _nameKey(c) || ('#' + out.length); if (seen[nk] != null) _combine(out[seen[nk]], c); else { seen[nk] = out.length; out.push(c); } });
    return out;
  }

  function matchExisting(merged, existing) {
    var byKey = {};
    existing.forEach(function(e) {
      keysOf({ source_ref: e.external_id && !/^(draft_|imp_)/.test(e.external_id) ? e.external_id : '', first_name: e.first_name, last_name: e.last_name,
        address: e.address, phones: [e.phone].concat(e.additional_phones || []).filter(Boolean) })
        .forEach(function(k) { if (!byKey[k]) byKey[k] = e; });
    });
    var byName = {};
    existing.forEach(function(e) { var nk = _nameKey(e); if (nk) byName[nk] = byName[nk] === undefined ? e : null; });
    return merged.map(function(c) {
      var hit = null, ks = keysOf(c);
      ks.some(function(k) { hit = byKey[k] || null; return !!hit; });
      if (!hit && !ks.length) hit = byName[_nameKey(c)] || null;
      return { c: c, existing: hit, pick: !hit };
    });
  }

  // Which blank fields of an existing client the import can fill.
  function fillsFor(c, e) {
    var u = {};
    [['address', 'address'], ['city', 'city'], ['state', 'state'], ['zip_code', 'zip_code'], ['email', 'email'], ['pet_info', 'pet_info'],
     ['parking_instructions', 'parking_instructions'], ['preferred_day', 'preferred_day'], ['preferred_time', 'preferred_time']]
      .forEach(function(p) { if (c[p[0]] && !String(e[p[1]] || '').trim()) u[p[1]] = c[p[0]]; });
    [['sqft', 'sqft'], ['bedrooms', 'bedrooms'], ['bathrooms', 'bathrooms'], ['price', 'current_price']]
      .forEach(function(p) { if (c[p[0]] != null && e[p[1]] == null) u[p[1]] = p[0] === 'bedrooms' || p[0] === 'sqft' ? Math.round(c[p[0]]) : c[p[0]]; });
    if (!e.phone && c.phones && c.phones[0]) u.phone = c.phones[0];
    if (!e.frequency && FREQ_CODE[c.frequency]) u.frequency = FREQ_CODE[c.frequency];
    if (c.notes && !String(e.notes || '').trim()) u.notes = c.notes;
    if (c.has_key_alarm_info && !e.has_key_alarm_note) u.has_key_alarm_note = true;
    if (c.key_tag && !String(e.key_code || '').trim()) u.key_code = c.key_tag;
    return u;
  }

  function rowFor(c, bid, tag) {
    return {
      business_id: bid,
      external_id: c.source_ref || ('imp_' + Math.random().toString(36).slice(2, 10)),
      first_name: c.first_name || c.last_name || 'Client',
      last_name: c.last_name || null,
      address: c.address || null, city: c.city || null, state: c.state || null, zip_code: c.zip_code || null,
      phone: (c.phones || [])[0] || null,
      additional_phones: (c.phones || []).length > 1 ? c.phones.slice(1) : null,
      email: c.email || null,
      frequency: FREQ_CODE[c.frequency] || null,
      preferred_day: c.preferred_day || null, preferred_time: c.preferred_time || null,
      current_price: c.price, sqft: c.sqft == null ? null : Math.round(c.sqft),
      bedrooms: c.bedrooms == null ? null : Math.round(c.bedrooms), bathrooms: c.bathrooms,
      pet_info: c.pet_info || null, parking_instructions: c.parking_instructions || null,
      notes: c.notes || null,
      key_code: c.key_tag || null,
      has_key_alarm_note: !!c.has_key_alarm_info,
      active: c.active !== false, status: c.active !== false ? 'active' : 'inactive',
      tags: [tag]
    };
  }

  // ---------- screens ----------
  function _sheet() {
    var o = document.getElementById('client-import-overlay');
    if (!o) {
      o = document.createElement('div');
      o.id = 'client-import-overlay';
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
      + '<button id="client-import-close" style="' + BTN + '" onclick="PentaClientImport.close()">Close</button></div>' + inner + '</div>';
  }
  function close() { if (_busy && !confirm('Stop reading files?')) return; _busy = false; var o = document.getElementById('client-import-overlay'); if (o) o.style.display = 'none'; }

  function open() {
    if (!_canImport()) { _toast('Only an owner or manager can import clients', 'error'); return; }
    _files = []; _rows = []; _notes = [];
    _sheet().innerHTML = _frame('Import clients',
      '<div style="font-size:14px;line-height:1.5;color:rgba(255,255,255,0.8);margin-bottom:12px">Pick every file you exported from your old software: the client list, notes, keys, preferences. PDF or spreadsheet (save Excel as CSV). They can all look different. Claire matches them up, and you check everything before it is saved.</div>'
      + '<div style="font-size:12px;color:#fde68a;margin-bottom:12px">Office key tag numbers (like "Key #23") are kept. Alarm, gate, door and lockbox codes are never saved; clients that have them are marked "key / alarm info".</div>'
      + '<label style="display:block;' + BTN_PRI + ';text-align:center">Choose files<input id="client-import-files" type="file" multiple accept=".pdf,.csv,.tsv,.txt,application/pdf,text/csv,text/plain" style="display:none" onchange="PentaClientImport.picked(this.files)"></label>'
      + '<div id="client-import-list" style="margin-top:12px;font-size:13px"></div>'
      + '<div id="client-import-go" style="margin-top:12px"></div>');
  }

  function picked(fileList) {
    Array.prototype.forEach.call(fileList || [], function(f) {
      if (!_files.some(function(x) { return x.name === f.name && x.size === f.size; })) _files.push(f);
    });
    var list = document.getElementById('client-import-list'), go = document.getElementById('client-import-go');
    if (list) list.innerHTML = _files.map(function(f) { return '<div style="padding:6px 0;border-bottom:1px solid rgba(255,255,255,0.08)">📄 ' + _esc(f.name) + '</div>'; }).join('');
    if (go) go.innerHTML = _files.length ? '<button id="client-import-read" style="width:100%;' + BTN_PRI + '" onclick="PentaClientImport.read()">Read ' + _files.length + ' file' + (_files.length === 1 ? '' : 's') + '</button>' : '';
  }

  function _progress(msg) {
    _sheet().innerHTML = _frame('Import clients', '<div id="client-import-progress" style="font-size:15px;line-height:1.5;padding:30px 0;text-align:center">' + _esc(msg) + '</div>');
  }

  async function _callPart(job) {
    var sb = _sb();
    for (var attempt = 0; attempt < 2; attempt++) {
      var r = await sb.functions.invoke('client-import', { body: { file_name: job.file, part: job.part, text: job.text } });
      if (!r.error) return r.data || { clients: [] };
      var status = r.error && r.error.context && r.error.context.status;
      if (status && status < 500) {
        var msg = 'Could not read';
        try { msg = (await r.error.context.json()).error || msg; } catch (e) {}
        throw new Error(msg);
      }
    }
    throw new Error('Claire could not read this part');
  }

  async function read() {
    if (_busy || !_files.length) return;
    _busy = true; _notes = [];
    try {
      var jobs = [];
      for (var i = 0; i < _files.length; i++) {
        _progress('Opening ' + _files[i].name + '…');
        var f;
        try { f = await _readFile(_files[i]); } catch (e) { _notes.push(_files[i].name + ': could not open (' + _errMsg(e) + ')'); continue; }
        if (f.kind === 'unsupported') { _notes.push(f.name + ': this kind of file can\'t be read. Save it as PDF or CSV.'); continue; }
        if (f.scanned) { _notes.push(f.name + ': looks like a scanned picture with no text in it. Export it from your software again, or send it to support.'); continue; }
        chunkText(f.text, CHUNK, f.kind === 'csv').forEach(function(t, k) { jobs.push({ file: f.name, part: k + 1, text: t }); });
      }
      var found = [], done = 0, codes = 0, next = 0;
      async function worker() {
        while (_busy && next < jobs.length) {
          var job = jobs[next++];
          try {
            var d = await _callPart(job);
            codes += d.codes_removed || 0;
            (d.clients || []).forEach(function(c) { c.sources = [job.file]; found.push(c); });
          } catch (e) { _notes.push(job.file + ' part ' + job.part + ': ' + _errMsg(e)); }
          done++;
          _progress('Claire is reading your files… part ' + done + ' of ' + jobs.length + ' (' + found.length + ' client records so far)');
        }
      }
      if (jobs.length) _progress('Claire is reading your files… part 0 of ' + jobs.length);
      var ws = []; for (var w = 0; w < Math.min(PARALLEL, jobs.length); w++) ws.push(worker());
      await Promise.all(ws);
      if (!_busy) return;
      _progress('Matching clients across files…');
      var existing = await _loadExisting();
      _rows = matchExisting(mergeClients(found), existing);
      if (codes) _notes.unshift(codes + ' client record' + (codes === 1 ? '' : 's') + ' had a key or alarm code. The codes were removed and the clients are marked "key / alarm info".');
      _busy = false;
      review();
    } catch (e) {
      _busy = false;
      _progress('Something went wrong: ' + _errMsg(e));
    }
  }

  async function _loadExisting() {
    var sb = _sb(), bid = _bid(), all = [], from = 0;
    var cols = 'id, external_id, first_name, last_name, address, city, state, zip_code, phone, additional_phones, email, frequency, preferred_day, preferred_time, current_price, sqft, bedrooms, bathrooms, pet_info, parking_instructions, notes, key_code, has_key_alarm_note';
    for (;;) {
      var r = await sb.from('clients').select(cols).eq('business_id', bid).is('deleted_at', null).range(from, from + 999);
      if (r.error) throw r.error;
      all = all.concat(r.data || []);
      if (!r.data || r.data.length < 1000) break;
      from += 1000;
    }
    return all;
  }

  function _badge(t, color) { return '<span style="display:inline-block;margin:2px 4px 0 0;padding:1px 7px;border-radius:999px;font-size:11px;font-weight:700;background:' + color + '22;color:' + color + ';border:1px solid ' + color + '66">' + _esc(t) + '</span>'; }

  function review() {
    var nNew = _rows.filter(function(r) { return !r.existing; }).length, nOld = _rows.length - nNew;
    var h = '<div style="font-size:14px;line-height:1.5;margin-bottom:10px"><b>' + _rows.length + '</b> clients found: <b>' + nNew + '</b> new, <b>' + nOld + '</b> already in Penta.</div>';
    _notes.forEach(function(n) { h += '<div class="client-import-note" style="font-size:12px;color:#fde68a;margin-bottom:6px">⚠️ ' + _esc(n) + '</div>'; });
    if (nOld) h += '<div style="font-size:12px;color:rgba(255,255,255,0.65);margin:8px 0">Clients already in Penta are left as they are unless you tick them. Ticking one only fills in details that are blank in Penta; nothing is overwritten.</div>';
    h += '<div style="display:flex;gap:8px;margin:10px 0"><button style="' + BTN + '" onclick="PentaClientImport.pickAll(true)">Tick all new</button><button style="' + BTN + '" onclick="PentaClientImport.pickAll(false)">Untick all</button></div>';
    h += '<div id="client-import-rows">';
    _rows.forEach(function(r, i) {
      var c = r.c, badges = '';
      if (r.existing) badges += _badge('Already in Penta: fill blanks', '#93c5fd');
      if (!c.address) badges += _badge('No address', '#fca5a5');
      if (!(c.phones || []).length) badges += _badge('No phone', '#fca5a5');
      if (c.key_tag) badges += _badge('Key tag ' + c.key_tag, '#86efac');
      if (c.has_key_alarm_info) badges += _badge('Key / alarm info', '#fde68a');
      if (c.active === false) badges += _badge('Inactive', '#a1a1aa');
      if ((c.sources || []).length > 1) badges += _badge('From ' + c.sources.length + ' files', '#86efac');
      h += '<label class="client-import-row" data-i="' + i + '" style="display:flex;gap:10px;padding:10px 0;border-bottom:1px solid rgba(255,255,255,0.08);cursor:pointer">'
        + '<input type="checkbox" ' + (r.pick ? 'checked' : '') + ' onchange="PentaClientImport.toggle(' + i + ', this.checked)" style="margin-top:3px;width:18px;height:18px">'
        + '<div style="flex:1;min-width:0"><div style="font-weight:700">' + _esc((c.first_name + ' ' + (c.last_name || '')).trim()) + '</div>'
        + '<div style="font-size:12px;color:rgba(255,255,255,0.7)">' + _esc([c.address, c.city, c.state, c.zip_code].filter(Boolean).join(', ') || '—') + '</div>'
        + '<div style="font-size:12px;color:rgba(255,255,255,0.6)">' + _esc([(c.phones || [])[0], FREQ_LABEL[c.frequency], c.price ? '$' + c.price : ''].filter(Boolean).join(' · ')) + '</div>'
        + (c.notes ? '<div style="font-size:12px;color:rgba(255,255,255,0.5);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">' + _esc(c.notes) + '</div>' : '')
        + '<div>' + badges + '</div></div></label>';
    });
    h += '</div><div style="position:sticky;bottom:0;padding:12px 0;background:rgba(5,8,20,0.97)"><button id="client-import-save" style="width:100%;' + BTN_PRI + '" onclick="PentaClientImport.save()"></button></div>';
    _sheet().innerHTML = _frame('Check before saving', h);
    _saveLabel();
  }
  function _saveLabel() {
    var b = document.getElementById('client-import-save'); if (!b) return;
    var n = _rows.filter(function(r) { return r.pick; }).length;
    b.textContent = n ? 'Save ' + n + ' client' + (n === 1 ? '' : 's') : 'Nothing ticked';
    b.disabled = !n;
  }
  function toggle(i, on) { if (_rows[i]) _rows[i].pick = !!on; _saveLabel(); }
  function pickAll(on) {
    _rows.forEach(function(r) { r.pick = on ? !r.existing : false; });
    document.querySelectorAll('#client-import-rows input[type=checkbox]').forEach(function(cb, i) { cb.checked = !!_rows[i].pick; });
    _saveLabel();
  }

  async function save() {
    if (_busy) return;
    var sb = _sb(), bid = _bid(); if (!sb || !bid) return;
    var picked = _rows.filter(function(r) { return r.pick; }); if (!picked.length) return;
    _busy = true;
    try {
      _progress('Saving…');
      var files = _files.map(function(f) { return f.name; }).slice(0, 50);
      var run = await sb.from('import_runs').insert({ business_id: bid, mode: 'upsert', csv_types_uploaded: files, rows_processed: _rows.length,
        clients_created: 0, clients_updated: 0, warnings_json: { kind: 'client_import', notes: _notes.slice(0, 50) } }).select('id').single();
      if (run.error) throw run.error;
      var tag = 'import:' + String(run.data.id).slice(0, 8);
      var news = picked.filter(function(r) { return !r.existing; }).map(function(r) { return rowFor(r.c, bid, tag); });
      var created = 0, updated = 0;
      for (var i = 0; i < news.length; i += 200) {
        var ins = await sb.from('clients').insert(news.slice(i, i + 200));
        if (ins.error) throw ins.error;
        created += Math.min(200, news.length - i);
        _progress('Saving… ' + created + ' of ' + news.length + ' new clients');
      }
      var olds = picked.filter(function(r) { return r.existing; });
      for (var j = 0; j < olds.length; j++) {
        var u = fillsFor(olds[j].c, olds[j].existing);
        if (!Object.keys(u).length) continue;
        var up = await sb.from('clients').update(u).eq('id', olds[j].existing.id).eq('business_id', bid);
        if (up.error) throw up.error;
        updated++;
      }
      await sb.from('import_runs').update({ clients_created: created, clients_updated: updated, warnings_json: { kind: 'client_import', tag: tag, notes: _notes.slice(0, 50) } }).eq('id', run.data.id);
      _busy = false;
      _sheet().innerHTML = _frame('Done', '<div id="client-import-done" style="font-size:15px;line-height:1.6">Saved <b>' + created + '</b> new client' + (created === 1 ? '' : 's')
        + (updated ? ' and filled in details for <b>' + updated + '</b> existing' : '') + '.<br>You can undo the new clients from Admin → Clients → Import clients.</div>'
        + '<button style="margin-top:14px;width:100%;' + BTN_PRI + '" onclick="PentaClientImport.close();try{PentaClients&&PentaClients.reload&&PentaClients.reload()}catch(e){}">Close</button>');
      try { loadAdmin(); } catch (e) {}
    } catch (e) {
      _busy = false;
      _progress('Could not save: ' + _errMsg(e) + '. Anything already saved can be undone from Admin.');
    }
  }

  // ---------- admin section: past imports + undo ----------
  async function loadAdmin() {
    var box = document.getElementById('admin-client-import-body'); if (!box) return;
    if (!_canImport()) { box.innerHTML = '<div>Only an owner or manager can import clients.</div>'; return; }
    var sb = _sb(), bid = _bid(); if (!sb || !bid) return;
    var r = await sb.from('import_runs').select('id, run_at, clients_created, clients_updated, warnings_json').eq('business_id', bid).order('run_at', { ascending: false }).limit(20);
    var runs = (r.data || []).filter(function(x) { return x.warnings_json && x.warnings_json.kind === 'client_import'; });
    box.innerHTML = runs.length ? runs.map(function(x) {
      var when = new Date(x.run_at).toLocaleString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
      var undone = x.warnings_json.undone_at;
      return '<div style="display:flex;align-items:center;gap:8px;padding:6px 0;border-bottom:1px solid rgba(255,255,255,0.08)"><div style="flex:1">' + _esc(when) + ': ' + (x.clients_created || 0) + ' new'
        + (x.clients_updated ? ', ' + x.clients_updated + ' filled in' : '') + (undone ? ' <i>(undone)</i>' : '') + '</div>'
        + (!undone && x.warnings_json.tag && x.clients_created ? '<button style="' + BTN + ';padding:5px 9px;font-size:12px" onclick="PentaClientImport.undo(\'' + _esc(x.id) + '\')">Undo</button>' : '') + '</div>';
    }).join('') : '<div style="color:rgba(255,255,255,0.5)">No imports yet.</div>';
  }

  async function undo(runId) {
    var sb = _sb(), bid = _bid(); if (!sb || !bid) return;
    var run = await sb.from('import_runs').select('id, warnings_json').eq('id', runId).eq('business_id', bid).single();
    var tag = run.data && run.data.warnings_json && run.data.warnings_json.tag; if (!tag) return;
    var cl = await sb.from('clients').select('id, external_id').eq('business_id', bid).is('deleted_at', null).contains('tags', [tag]);
    if (cl.error) { _toast('Could not undo: ' + _errMsg(cl.error), 'error'); return; }
    var list = cl.data || [], withJobs = {};
    for (var i = 0; i < list.length; i += 200) {
      var ids = list.slice(i, i + 200).map(function(c) { return c.external_id; });
      var j = await sb.from('jobs').select('client_id').eq('business_id', bid).in('client_id', ids);
      (j.data || []).forEach(function(x) { withJobs[x.client_id] = true; });
    }
    var drop = list.filter(function(c) { return !withJobs[c.external_id]; }), keep = list.length - drop.length;
    if (!confirm('Remove ' + drop.length + ' client' + (drop.length === 1 ? '' : 's') + ' added by this import?' + (keep ? ' ' + keep + ' already have cleans and will be kept.' : ''))) return;
    for (var k = 0; k < drop.length; k += 200) {
      var d = await sb.from('clients').update({ deleted_at: new Date().toISOString() }).eq('business_id', bid).in('id', drop.slice(k, k + 200).map(function(c) { return c.id; }));
      if (d.error) { _toast('Could not undo: ' + _errMsg(d.error), 'error'); return; }
    }
    await sb.from('import_runs').update({ warnings_json: Object.assign({}, run.data.warnings_json, { undone_at: new Date().toISOString(), undone_count: drop.length }) }).eq('id', runId);
    _toast('Removed ' + drop.length + ' imported client' + (drop.length === 1 ? '' : 's'), 'success');
    loadAdmin();
  }

  return { open: open, close: close, picked: picked, read: read, review: review, toggle: toggle, pickAll: pickAll, save: save,
    loadAdmin: loadAdmin, undo: undo, readFile: _readFile,
    // exposed for tests
    _t: { chunkText: chunkText, keysOf: keysOf, mergeClients: mergeClients, matchExisting: matchExisting, fillsFor: fillsFor, rowFor: rowFor, pageText: _pageText,
      setRows: function(r, n) { _rows = r; _notes = n || []; } } };
})();
