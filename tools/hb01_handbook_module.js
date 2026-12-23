// Employee handbook per business + signatures saved in Penta (migration 155).
// Owner/manager: Admin -> Team -> Employee handbook: upload a PDF (or paste
// text), check the text, publish. Publishing a new version means everyone
// signs again. Shows who has and hasn't signed.
// Employee: the portal shows the company's handbook (or the built-in one
// if none was published) and signing calls sign_handbook(), which records
// who, when and exactly which version, on the server.
window.PentaHandbook = (function() {
  function _sb() { return window.supabaseClient || (window.PentaAuth && window.PentaAuth.client) || null; }
  function _bid() { return (window.PentaTenant && window.PentaTenant.current && window.PentaTenant.current()) || null; }
  function _esc(s) { return String(s == null ? '' : s).replace(/[<>&"']/g, function(ch){ return ({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;',"'":'&#39;'})[ch]; }); }
  function _toast(m, k) { try { if (typeof _toastSimple === 'function') _toastSimple(m, k || 'info'); else alert(m); } catch (e) {} }
  function _role() { try { return (typeof getCurrentAppRole === 'function') ? getCurrentAppRole() : ''; } catch (e) { return ''; } }
  function _isOffice() { return ['owner', 'admin', 'manager'].indexOf(_role()) !== -1; }
  function _errMsg(e) { return (e && (e.message || e.error_description || e.error)) || String(e); }
  function _when(t) { if (!t) return ''; try { return new Date(t).toLocaleString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }); } catch (e) { return String(t); } }
  var BTN = 'background:rgba(255,255,255,0.06);border:1px solid rgba(255,255,255,0.16);color:#fff;font-family:\'DM Sans\',sans-serif;font-size:13px;font-weight:700;padding:9px 12px;border-radius:10px;cursor:pointer';
  var BTN_PRI = 'background:rgba(108,143,255,0.18);border:1px solid rgba(108,143,255,0.45);color:#cbd6ff;font-family:\'DM Sans\',sans-serif;font-size:13px;font-weight:700;padding:9px 12px;border-radius:10px;cursor:pointer';
  var LANGS = [['en', 'English'], ['es', 'Spanish'], ['pt', 'Portuguese'], ['cv', 'Cape Verdean']];
  var BUILTIN = 'builtin-v11';
  var _current = null;          // { en: row, es: row, ... } current versions for this business
  var _sigs = null;             // all signatures this caller may see
  var _draft = null;            // { title, body, language, file }

  async function loadCurrent(force) {
    if (_current && !force) return _current;
    var sb = _sb(), bid = _bid(); if (!sb || !bid) return {};
    var r = await sb.from('handbooks').select('id, language, version, title, body, file_path, published_at')
      .eq('business_id', bid).is('retired_at', null);
    var m = {};
    (r.data || []).forEach(function(h) { m[h.language] = h; });
    _current = m;
    return m;
  }
  async function loadSignatures(force) {
    if (_sigs && !force) return _sigs;
    var sb = _sb(), bid = _bid(); if (!sb || !bid) return [];
    var r = await sb.from('handbook_signatures').select('id, employee_id, handbook_id, builtin_version, language, typed_name, signed_at, device_signed_at')
      .eq('business_id', bid).order('signed_at', { ascending: false });
    _sigs = r.data || [];
    return _sigs;
  }
  function currentFor(lang) { var m = _current || {}; return m[lang] || m.en || null; }

  // The newest signature an employee has for what is current now.
  function sigForEmployee(empId) {
    if (!_sigs || !empId) return null;
    var cur = Object.keys(_current || {}).map(function(k) { return _current[k].id; });
    var mine = _sigs.filter(function(s) { return s.employee_id === empId; });
    if (cur.length) return mine.find(function(s) { return cur.indexOf(s.handbook_id) !== -1; }) || null;
    return mine.find(function(s) { return !!s.builtin_version; }) || null;
  }

  // Plain text -> handbook HTML (escaped). "# Heading" and ALL CAPS lines
  // become headings; blank lines split paragraphs.
  function bodyHtml(title, body) {
    var h = '<div class="handbook-section"><div class="handbook-h1">' + _esc(title) + '</div></div>';
    String(body || '').split(/\n\s*\n/).forEach(function(block) {
      var t = block.trim(); if (!t) return;
      var first = t.split('\n')[0];
      if (/^#{1,3}\s+/.test(first)) {
        h += '<div class="handbook-h2">' + _esc(first.replace(/^#{1,3}\s+/, '')) + '</div>';
        t = t.split('\n').slice(1).join('\n').trim();
      } else if (first.length <= 80 && /[A-Z]/.test(first) && first === first.toUpperCase() && t.indexOf('\n') !== -1) {
        h += '<div class="handbook-h2">' + _esc(first) + '</div>';
        t = t.split('\n').slice(1).join('\n').trim();
      }
      if (t) h += '<p class="handbook-p">' + _esc(t).replace(/\n/g, '<br>') + '</p>';
    });
    return h;
  }

  async function _sha256(text) {
    try {
      var buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
      return Array.prototype.map.call(new Uint8Array(buf), function(b) { return ('0' + b.toString(16)).slice(-2); }).join('');
    } catch (e) { return null; }
  }

  // ---------- employee portal ----------
  var _shown = null;   // { handbook_id, language } or { builtin, language, sha }

  async function renderPortal(lang) {
    var box = document.getElementById('handbook-content'); if (!box) return;
    var builtinHtml = box.innerHTML;
    _shown = { builtin: BUILTIN, language: lang || 'en', sha: null };
    try { await loadCurrent(true); } catch (e) {}
    var row = currentFor(lang || 'en');
    if (row) {
      _shown = { handbook_id: row.id, language: row.language };
      box.innerHTML = bodyHtml(row.title, row.body)
        + (row.file_path ? '<button id="handbook-open-pdf" style="' + BTN + ';margin:6px 0 12px" onclick="PentaHandbook.openPdf()">Open the original PDF</button>' : '')
        + '<div style="font-size:11px;color:var(--muted);margin-top:8px">Version ' + _esc(row.version) + ' · published ' + _esc(_when(row.published_at)) + '</div>';
    } else {
      _shown.sha = await _sha256(builtinHtml);
    }
    await checkSigned();
  }

  function _showSigned(name, when) {
    var f = document.getElementById('esign-form'), d = document.getElementById('esign-signed-display');
    if (f) f.style.display = 'none';
    if (d) {
      d.style.display = 'block';
      var label = (typeof t === 'function' ? t('signedOn') : 'Signed on');
      d.innerHTML = '<div class="esign-signed"><div class="esign-signed-name">' + _esc(name) + '</div><div class="esign-signed-date">' + _esc(label) + ' ' + _esc(when) + '</div></div>';
    }
  }
  function _showForm() {
    var f = document.getElementById('esign-form'), d = document.getElementById('esign-signed-display');
    if (f) f.style.display = '';
    if (d) { d.style.display = 'none'; d.innerHTML = ''; }
  }

  async function checkSigned() {
    if (!_shown) return;
    var sigs = [];
    try { sigs = await loadSignatures(true); } catch (e) {}
    var emp = window.currentEmployee || (typeof currentEmployee !== 'undefined' ? currentEmployee : null);
    var empId = emp && (emp.uuid || emp.id);
    // A signed-in employee can only read their own signatures (row-level
    // security). Office staff previewing the portal see just that employee's.
    var mine = _role() === 'employee' ? sigs : sigs.filter(function(s) { return !!empId && s.employee_id === empId; });
    var hit = _shown.handbook_id
      ? mine.find(function(s) { return s.handbook_id === _shown.handbook_id; })
      : mine.find(function(s) { return s.builtin_version === _shown.builtin; });
    if (hit) { _showSigned(hit.typed_name, _when(hit.device_signed_at || hit.signed_at)); return; }
    // A signature saved only on this phone (before signatures were kept in
    // Penta) is copied up once, with its original date, for the built-in handbook.
    if (!_shown.handbook_id && emp) {
      var local = null;
      try { local = (JSON.parse(localStorage.getItem('emp_signatures') || '{}'))[emp.name + '_sig'] || null; } catch (e) {}
      if (local && local.name) {
        var r = await _sign(local.name, local.timestamp || null);
        if (r.ok) { _showSigned(local.name, local.date || _when(local.timestamp)); return; }
      }
    }
    _showForm();
  }

  async function _sign(name, deviceAt) {
    var sb = _sb(); if (!sb || !_shown) return { ok: false, error: 'Not connected' };
    var r = await sb.rpc('sign_handbook', {
      p_handbook_id: _shown.handbook_id || null, p_typed_name: name, p_language: _shown.language || 'en',
      p_builtin: _shown.handbook_id ? null : _shown.builtin, p_builtin_sha: _shown.handbook_id ? null : _shown.sha,
      p_device_signed_at: deviceAt, p_user_agent: (navigator.userAgent || '').slice(0, 300)
    });
    if (r.error) return { ok: false, error: _errMsg(r.error) };
    _sigs = null;
    return { ok: true };
  }

  async function sign() {
    var inp = document.getElementById('esign-name-input');
    var name = inp ? inp.value.trim() : '';
    if (name.length < 2) { alert(typeof t === 'function' ? t('signNameLabel') : 'Type your full name'); return; }
    var btn = document.getElementById('esign-btn'); if (btn) btn.disabled = true;
    var r = await _sign(name, null);
    if (btn) btn.disabled = false;
    if (!r.ok) { alert('Your signature was not saved: ' + r.error); return; }
    _showSigned(name, _when(new Date().toISOString()));
  }

  async function openPdf() {
    var row = _shown && _shown.handbook_id && Object.keys(_current || {}).map(function(k) { return _current[k]; }).find(function(h) { return h.id === _shown.handbook_id; });
    if (!row || !row.file_path) return;
    var r = await _sb().storage.from('handbooks').createSignedUrl(row.file_path, 600);
    if (r.error || !r.data) { _toast('Could not open the PDF', 'error'); return; }
    window.open(r.data.signedUrl, '_blank', 'noopener');
  }

  // ---------- admin ----------
  async function _activeEmployees() {
    var r = await _sb().from('employees').select('id, first_name, last_name, auth_user_id')
      .eq('business_id', _bid()).is('deleted_at', null).is('terminated_at', null);
    return (r.data || []).sort(function(a, b) { return (a.first_name || '').localeCompare(b.first_name || ''); });
  }

  async function loadAdmin() {
    var box = document.getElementById('admin-handbook-body'); if (!box) return;
    if (!_isOffice()) { box.innerHTML = '<div>Only an owner or manager can change the handbook.</div>'; return; }
    if (!_sb() || !_bid()) return;
    box.textContent = 'Loading…';
    try {
      var cur = await loadCurrent(true), sigs = await loadSignatures(true), emps = await _activeEmployees();
      var h = '';
      var langs = Object.keys(cur);
      if (!langs.length) h += '<div style="margin-bottom:8px">Using the <b>built-in handbook</b>. Upload your own to replace it.</div>';
      langs.forEach(function(l) {
        var row = cur[l], lname = (LANGS.find(function(x) { return x[0] === l; }) || [l, l])[1];
        h += '<div style="margin-bottom:6px"><b>' + _esc(row.title) + '</b> (' + _esc(lname) + ', version ' + _esc(row.version) + ', ' + _esc(_when(row.published_at)) + ')'
          + ' <button style="' + BTN + ';padding:4px 8px;font-size:11px" onclick="PentaHandbook.retire(\'' + _esc(l) + '\')">Use built-in</button></div>';
      });
      var signed = [], unsigned = [];
      emps.forEach(function(e) { (sigForEmployee(e.id) ? signed : unsigned).push(e); });
      h += '<div style="margin:10px 0 4px"><b>' + signed.length + ' of ' + emps.length + '</b> employees have signed the current handbook.</div>';
      if (unsigned.length) h += '<div id="admin-handbook-unsigned" style="color:rgba(255,255,255,0.6)">Not signed yet: ' + unsigned.map(function(e) { return _esc(((e.first_name || '') + ' ' + (e.last_name || '')).trim()) + (e.auth_user_id ? '' : ' <i>(no login)</i>'); }).join(', ') + '</div>';
      h += '<div style="display:flex;gap:8px;margin-top:10px;flex-wrap:wrap">'
        + '<label style="' + BTN_PRI + '">Upload handbook PDF<input id="admin-handbook-file" type="file" accept=".pdf,.txt,application/pdf,text/plain" style="display:none" onchange="PentaHandbook.picked(this.files[0])"></label>'
        + '<button style="' + BTN + '" onclick="PentaHandbook.paste()">Paste text</button></div>'
        + '<div id="admin-handbook-draft"></div>';
      box.innerHTML = h;
    } catch (e) { box.textContent = 'Could not load: ' + _errMsg(e); }
  }

  function _renderDraft(msg) {
    var d = document.getElementById('admin-handbook-draft'); if (!d || !_draft) return;
    d.innerHTML = '<div style="margin-top:12px;padding:10px;border:1px solid rgba(255,255,255,0.16);border-radius:10px">'
      + (msg ? '<div style="color:#fde68a;margin-bottom:6px">' + _esc(msg) + '</div>' : '')
      + '<div style="margin-bottom:4px">Title</div><input id="admin-handbook-title" value="' + _esc(_draft.title) + '" style="width:100%;box-sizing:border-box;padding:8px;border-radius:8px;border:1px solid rgba(255,255,255,0.2);background:rgba(0,0,0,0.3);color:#fff">'
      + '<div style="margin:8px 0 4px">Language</div><select id="admin-handbook-lang" style="padding:8px;border-radius:8px;background:rgba(0,0,0,0.3);color:#fff;border:1px solid rgba(255,255,255,0.2)">'
      + LANGS.map(function(l) { return '<option value="' + l[0] + '"' + (l[0] === _draft.language ? ' selected' : '') + '>' + l[1] + '</option>'; }).join('') + '</select>'
      + '<div style="margin:8px 0 4px">Text employees will read and sign (check it)</div><textarea id="admin-handbook-text" rows="12" style="width:100%;box-sizing:border-box;padding:8px;border-radius:8px;border:1px solid rgba(255,255,255,0.2);background:rgba(0,0,0,0.3);color:#fff;font-size:12px">' + _esc(_draft.body) + '</textarea>'
      + (_draft.file ? '<div style="margin-top:6px;color:rgba(255,255,255,0.6)">The original PDF (' + _esc(_draft.file.name) + ') will be kept so employees can open it.</div>' : '')
      + '<div style="display:flex;gap:8px;margin-top:10px"><button id="admin-handbook-publish" style="' + BTN_PRI + '" onclick="PentaHandbook.publish()">Publish</button><button style="' + BTN + '" onclick="PentaHandbook.cancel()">Cancel</button></div></div>';
  }

  async function picked(file) {
    if (!file) return;
    var lower = (file.name || '').toLowerCase(), text = '';
    _draft = { title: (file.name || 'Employee Handbook').replace(/\.[a-z0-9]+$/i, ''), body: '', language: 'en', file: null };
    var d = document.getElementById('admin-handbook-draft'); if (d) d.textContent = 'Reading ' + file.name + '…';
    try {
      if (lower.endsWith('.pdf') || file.type === 'application/pdf') {
        if (!window.PentaClientImport || !PentaClientImport.readFile) throw new Error('PDF reader not available');
        var f = await PentaClientImport.readFile(file);
        if (f.scanned) { _draft.body = ''; _draft.file = file; _renderDraft('This PDF is a scanned picture with no text. Type or paste the text below; the PDF will still be attached.'); return; }
        text = f.text; _draft.file = file;
      } else text = await file.text();
    } catch (e) { if (d) d.textContent = 'Could not read the file: ' + _errMsg(e); return; }
    _draft.body = text.trim();
    _renderDraft();
  }
  function paste() { _draft = { title: 'Employee Handbook', body: '', language: 'en', file: null }; _renderDraft(); }
  function cancel() { _draft = null; var d = document.getElementById('admin-handbook-draft'); if (d) d.innerHTML = ''; }

  async function publish() {
    if (!_draft) return;
    var sb = _sb(), bid = _bid(); if (!sb || !bid) return;
    var title = (document.getElementById('admin-handbook-title') || {}).value || '';
    var body = (document.getElementById('admin-handbook-text') || {}).value || '';
    var lang = (document.getElementById('admin-handbook-lang') || {}).value || 'en';
    if (!title.trim() || body.trim().length < 20) { _toast('Add a title and the handbook text first', 'error'); return; }
    if (!confirm('Publish this handbook? Every employee will be asked to read and sign it.')) return;
    var btn = document.getElementById('admin-handbook-publish'); if (btn) btn.disabled = true;
    try {
      var path = null;
      if (_draft.file) {
        path = bid + '/' + (crypto.randomUUID ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/x/g, function() { return (Math.random() * 16 | 0).toString(16); })) + '.pdf';
        var up = await sb.storage.from('handbooks').upload(path, _draft.file, { contentType: 'application/pdf', upsert: false });
        if (up.error) throw up.error;
      }
      var r = await sb.rpc('publish_handbook', { p_business_id: bid, p_title: title.trim(), p_body: body, p_language: lang, p_file_path: path });
      if (r.error) throw r.error;
      _draft = null; _current = null;
      _toast('Handbook published. Employees will be asked to sign it.', 'success');
      loadAdmin();
    } catch (e) {
      if (btn) btn.disabled = false;
      _toast('Could not publish: ' + _errMsg(e), 'error');
    }
  }

  async function retire(lang) {
    if (!confirm('Go back to the built-in handbook? Employees will be asked to sign that one.')) return;
    var r = await _sb().rpc('retire_handbook', { p_business_id: _bid(), p_language: lang });
    if (r.error) { _toast('Could not change: ' + _errMsg(r.error), 'error'); return; }
    _current = null; loadAdmin();
  }

  return { loadCurrent: loadCurrent, loadSignatures: loadSignatures, sigForEmployee: sigForEmployee, currentFor: currentFor,
    renderPortal: renderPortal, checkSigned: checkSigned, sign: sign, openPdf: openPdf,
    loadAdmin: loadAdmin, picked: picked, paste: paste, cancel: cancel, publish: publish, retire: retire,
    _t: { bodyHtml: bodyHtml, BUILTIN: BUILTIN } };
})();
