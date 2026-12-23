// Guided setup for texting and GPS (onboarding part 4, cs01). Every login
// is checked with the provider by the connect-setup Edge Function before it
// is saved; the owner picks their line / number from a list. Keys and
// passwords are never shown again after saving (migration 156).
window.PentaConnect = (function() {
  function _sb() { return window.supabaseClient || (window.PentaAuth && window.PentaAuth.client) || null; }
  function _esc(s) { return String(s == null ? '' : s).replace(/[<>&"']/g, function(ch){ return ({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;',"'":'&#39;'})[ch]; }); }
  function _role() { try { return (typeof getCurrentAppRole === 'function') ? getCurrentAppRole() : ''; } catch (e) { return ''; } }
  function _isOwner() { return ['owner', 'admin'].indexOf(_role()) !== -1; }
  function _fmt(p) { var d = String(p || '').replace(/\D/g, '').slice(-10); return d.length === 10 ? '(' + d.slice(0, 3) + ') ' + d.slice(3, 6) + '-' + d.slice(6) : String(p || ''); }
  function _val(id) { var el = document.getElementById(id); return el ? el.value.trim() : ''; }
  var BTN = 'background:rgba(255,255,255,0.06);border:1px solid rgba(255,255,255,0.16);color:#fff;font-family:\'DM Sans\',sans-serif;font-size:14px;font-weight:700;padding:11px 12px;border-radius:10px;cursor:pointer';
  var BTN_PRI = 'background:rgba(108,143,255,0.18);border:1px solid rgba(108,143,255,0.45);color:#cbd6ff;font-family:\'DM Sans\',sans-serif;font-size:14px;font-weight:700;padding:11px 12px;border-radius:10px;cursor:pointer';
  var INPUT = 'width:100%;box-sizing:border-box;padding:11px;margin:4px 0 10px;border-radius:9px;border:1px solid rgba(255,255,255,0.2);background:rgba(0,0,0,0.35);color:#fff;font-size:16px';
  var CARD = 'display:block;width:100%;text-align:left;margin-bottom:10px;padding:13px;border-radius:12px;border:1px solid rgba(255,255,255,0.16);background:rgba(255,255,255,0.04);color:#fff;font-family:\'DM Sans\',sans-serif;cursor:pointer';
  var _status = { phone: null, gps: null };

  async function _call(body) {
    var r = await _sb().functions.invoke('connect-setup', { body: body });
    if (r.error) {
      var msg = 'Something went wrong';
      try { msg = (await r.error.context.json()).error || msg; } catch (e) {}
      throw new Error(msg);
    }
    return r.data || {};
  }
  function _sheet(title, inner) {
    var o = document.getElementById('connect-overlay');
    if (!o) {
      o = document.createElement('div');
      o.id = 'connect-overlay';
      o.style.cssText = 'position:fixed;inset:0;z-index:10050;background:rgba(5,8,20,0.97);overflow-y:auto;-webkit-overflow-scrolling:touch;font-family:\'DM Sans\',sans-serif;color:#fff';
      document.body.appendChild(o);
    }
    o.style.display = 'block';
    o.innerHTML = '<div style="max-width:560px;margin:0 auto;padding:16px 14px calc(env(safe-area-inset-bottom) + 40px)">'
      + '<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:12px"><div style="font-size:18px;font-weight:800">' + _esc(title) + '</div>'
      + '<button id="connect-close" style="' + BTN + '" onclick="PentaConnect.close()">Close</button></div>'
      + '<div id="connect-msg" style="font-size:13px;margin-bottom:10px"></div>' + inner + '</div>';
  }
  function _msg(t, bad) { var m = document.getElementById('connect-msg'); if (m) { m.style.color = bad ? '#fca5a5' : '#86efac'; m.textContent = t || ''; } }
  function _busy(id, on, label) { var b = document.getElementById(id); if (b) { b.disabled = on; if (label) b.textContent = label; } }
  function close() { var o = document.getElementById('connect-overlay'); if (o) o.style.display = 'none'; refreshStatus(); }

  function phoneLabel(p) {
    if (!p) return 'Not set up yet.';
    if (p.provider === 'native_sms') return 'Texts open on your own phone (no inbox in Penta).';
    if (p.provider === 'text_request') return 'Text Request' + (p.line_name ? ' (' + p.line_name + ')' : '') + ' · sends from ' + _fmt(p.phone);
    if (p.provider === 'ringcentral') return 'RingCentral · sends from ' + _fmt(p.phone);
    return p.provider;
  }
  function gpsLabel(g) { return g ? 'MyGeotab · ' + (g.database || '') + (g.status !== 'active' ? ' · ' + g.status : '') : 'Not set up yet.'; }

  async function refreshStatus() {
    if (!_sb() || !_isOwner()) return;
    try {
      _status = await _call({ action: 'status' });
      var dot = function(s) { return '<span style="color:' + (!s ? '#fbbf24' : s.status === 'active' ? '#34d399' : '#f87171') + '">●</span> '; };
      var ps = document.getElementById('admin-phone-status'); if (ps) ps.innerHTML = dot(_status.phone) + _esc(phoneLabel(_status.phone)) + (_status.phone && _status.phone.last_error ? '<br><span style="color:#fca5a5">Last problem: ' + _esc(String(_status.phone.last_error).slice(0, 120)) + '</span>' : '');
      var gs = document.getElementById('admin-geotab-status'); if (gs) gs.innerHTML = dot(_status.gps) + _esc(gpsLabel(_status.gps));
    } catch (e) {}
    try { if (window.PentaPhone && PentaPhone.refresh) PentaPhone.refresh(); } catch (e) {}
  }

  // ---------- texting ----------
  async function openPhone() {
    if (!_isOwner()) { alert('Only the owner can set up texting.'); return; }
    _sheet('Texting', 'Loading…');
    try { _status = await _call({ action: 'status' }); } catch (e) {}
    var cur = _status.phone;
    _sheet('Texting',
      '<div style="font-size:14px;margin-bottom:12px">Now: <b id="connect-phone-now">' + _esc(phoneLabel(cur)) + '</b></div>'
      + '<div style="font-size:13px;color:rgba(255,255,255,0.7);margin-bottom:10px">How should Penta send texts?</div>'
      + '<button id="connect-pick-native" style="' + CARD + '" onclick="PentaConnect.native()"><b>📱 My own phone</b><br><span style="font-size:12px;color:rgba(255,255,255,0.65)">Nothing to set up. Each text opens in your phone\'s Messages app for you to send. Replies come to your phone.</span></button>'
      + '<button id="connect-pick-tr" style="' + CARD + '" onclick="PentaConnect.textRequest()"><b>💬 Text Request</b><br><span style="font-size:12px;color:rgba(255,255,255,0.65)">Paste one key and pick your line.</span></button>'
      + '<button id="connect-pick-rc" style="' + CARD + '" onclick="PentaConnect.ringCentral()"><b>☎️ RingCentral</b><br><span style="font-size:12px;color:rgba(255,255,255,0.65)">Texts send automatically and replies show in Penta\'s inbox. Takes about 5 minutes once.</span></button>'
      + (cur ? '<button id="connect-phone-off" style="' + BTN + ';margin-top:6px;color:#fca5a5" onclick="PentaConnect.disconnectPhone()">Turn off texting</button>' : '')
      + '<div style="font-size:12px;color:rgba(255,255,255,0.5);margin-top:12px">Whatever you pick, people on your STOP list never get texts.</div>');
  }
  async function native() {
    if (!confirm('Send texts from your own phone? Each text will open in your Messages app.')) return;
    try { await _call({ action: 'save_phone', provider: 'native_sms' }); await openPhone(); _msg('Saved. Texts will open on your phone.'); }
    catch (e) { _msg(e.message, true); }
  }
  function textRequest() {
    _sheet('Text Request',
      '<ol style="font-size:14px;line-height:1.6;padding-left:20px;margin:0 0 12px">'
      + '<li>Sign in to Text Request on a computer.</li><li>Open <b>Integrations</b> and copy your <b>API key</b>.</li><li>Paste it here.</li></ol>'
      + '<div style="font-size:12px;color:rgba(255,255,255,0.6)">API key</div><input id="connect-tr-key" autocomplete="off" autocapitalize="off" spellcheck="false" style="' + INPUT + '">'
      + '<button id="connect-tr-find" style="width:100%;' + BTN_PRI + '" onclick="PentaConnect.trFind()">Find my lines</button>'
      + '<div id="connect-tr-lines" style="margin-top:12px"></div>'
      + '<div style="font-size:12px;color:rgba(255,255,255,0.5);margin-top:12px">Replies stay in Text Request for now; Penta sends.</div>'
      + '<button style="' + BTN + ';margin-top:12px" onclick="PentaConnect.openPhone()">Back</button>');
  }
  async function trFind() {
    var key = _val('connect-tr-key'); if (!key) { _msg('Paste the API key first', true); return; }
    _busy('connect-tr-find', true, 'Checking…'); _msg('');
    try {
      var d = await _call({ action: 'textrequest_lines', api_key: key });
      var lines = d.lines || [], box = document.getElementById('connect-tr-lines');
      if (!lines.length) { _msg('That key works, but the account has no texting lines.', true); return; }
      box.innerHTML = '<div style="font-size:13px;margin-bottom:6px">Which line should Penta send from?</div>' + lines.map(function(l) {
        return '<button class="connect-tr-line" style="' + CARD + '" onclick="PentaConnect.trSave(\'' + _esc(l.id) + '\')"><b>' + _esc(l.name || 'Line') + '</b> · ' + _esc(_fmt(l.phone)) + '</button>';
      }).join('');
    } catch (e) { _msg(e.message, true); }
    finally { _busy('connect-tr-find', false, 'Find my lines'); }
  }
  async function trSave(id) {
    _msg('Saving…');
    try { await _call({ action: 'save_phone', provider: 'text_request', api_key: _val('connect-tr-key'), dashboard_id: id }); await openPhone(); _msg('Text Request is connected.'); }
    catch (e) { _msg(e.message, true); }
  }
  function ringCentral() {
    _sheet('RingCentral',
      '<ol style="font-size:14px;line-height:1.6;padding-left:20px;margin:0 0 12px">'
      + '<li>On a computer, go to <b>developers.ringcentral.com</b> and sign in with your RingCentral login.</li>'
      + '<li>Make a new app: type <b>REST API</b>, auth <b>JWT</b>, permission <b>SMS</b> and <b>Read Messages</b>.</li>'
      + '<li>Copy the app\'s <b>Client ID</b> and <b>Client Secret</b>.</li>'
      + '<li>Under your profile → <b>Credentials</b>, make a <b>JWT</b> and copy it.</li></ol>'
      + '<div style="font-size:12px;color:rgba(255,255,255,0.6)">Client ID</div><input id="connect-rc-id" autocomplete="off" autocapitalize="off" spellcheck="false" style="' + INPUT + '">'
      + '<div style="font-size:12px;color:rgba(255,255,255,0.6)">Client Secret</div><input id="connect-rc-secret" type="password" autocomplete="off" style="' + INPUT + '">'
      + '<div style="font-size:12px;color:rgba(255,255,255,0.6)">JWT</div><textarea id="connect-rc-jwt" rows="3" autocomplete="off" autocapitalize="off" spellcheck="false" style="' + INPUT + ';font-size:12px"></textarea>'
      + '<button id="connect-rc-find" style="width:100%;' + BTN_PRI + '" onclick="PentaConnect.rcFind()">Find my numbers</button>'
      + '<div id="connect-rc-numbers" style="margin-top:12px"></div>'
      + '<button style="' + BTN + ';margin-top:12px" onclick="PentaConnect.openPhone()">Back</button>');
  }
  function _rcBody() { return { client_id: _val('connect-rc-id'), client_secret: _val('connect-rc-secret'), jwt: _val('connect-rc-jwt') }; }
  async function rcFind() {
    var b = _rcBody(); if (!b.client_id || !b.client_secret || !b.jwt) { _msg('Fill in all three first', true); return; }
    _busy('connect-rc-find', true, 'Checking…'); _msg('');
    try {
      var d = await _call(Object.assign({ action: 'ringcentral_numbers' }, b));
      var nums = d.numbers || [], box = document.getElementById('connect-rc-numbers');
      if (!nums.length) { _msg('That login works, but it has no phone numbers.', true); return; }
      box.innerHTML = '<div style="font-size:13px;margin-bottom:6px">Which number should Penta text from?</div>' + nums.map(function(n) {
        return '<button class="connect-rc-number" style="' + CARD + (n.sms ? '' : ';opacity:0.5') + '"' + (n.sms ? ' onclick="PentaConnect.rcSave(\'' + _esc(n.phone) + '\')"' : ' disabled') + '><b>' + _esc(_fmt(n.phone)) + '</b> · ' + (n.sms ? 'can text' : 'can\'t text') + '</button>';
      }).join('');
    } catch (e) { _msg(e.message, true); }
    finally { _busy('connect-rc-find', false, 'Find my numbers'); }
  }
  async function rcSave(phone) {
    _msg('Saving…');
    try { await _call(Object.assign({ action: 'save_phone', provider: 'ringcentral', phone: phone }, _rcBody())); await openPhone(); _msg('RingCentral is connected.'); }
    catch (e) { _msg(e.message, true); }
  }
  async function disconnectPhone() {
    if (!confirm('Turn off texting? Penta will stop sending texts until you set it up again.')) return;
    try { await _call({ action: 'disconnect_phone' }); await openPhone(); _msg('Texting is off.'); } catch (e) { _msg(e.message, true); }
  }

  // ---------- GPS ----------
  async function openGps() {
    if (!_isOwner()) { alert('Only the owner can set up GPS.'); return; }
    _sheet('GPS', 'Loading…');
    try { _status = await _call({ action: 'status' }); } catch (e) {}
    var g = _status.gps;
    _sheet('GPS',
      '<div style="font-size:14px;margin-bottom:12px">Now: <b id="connect-gps-now">' + _esc(gpsLabel(g)) + '</b></div>'
      + '<div style="font-size:14px;font-weight:700;margin-bottom:6px">🚐 MyGeotab</div>'
      + '<div style="font-size:13px;color:rgba(255,255,255,0.7);margin-bottom:10px">Use the same database name, user name and password you use to sign in to MyGeotab. A separate read-only user is best.</div>'
      + '<div style="font-size:12px;color:rgba(255,255,255,0.6)">Database</div><input id="connect-geo-db" value="' + _esc(g ? g.database : '') + '" autocomplete="off" autocapitalize="off" spellcheck="false" style="' + INPUT + '">'
      + '<div style="font-size:12px;color:rgba(255,255,255,0.6)">User name (email)</div><input id="connect-geo-user" value="' + _esc(g ? g.username : '') + '" autocomplete="off" autocapitalize="off" spellcheck="false" style="' + INPUT + '">'
      + '<div style="font-size:12px;color:rgba(255,255,255,0.6)">Password' + (g ? ' (type it again to change anything)' : '') + '</div><input id="connect-geo-pass" type="password" autocomplete="new-password" style="' + INPUT + '">'
      + '<details style="margin-bottom:10px"><summary style="font-size:12px;color:rgba(255,255,255,0.6)">Server (only if Geotab gave you one)</summary><input id="connect-geo-server" value="' + _esc(g ? g.server : 'my.geotab.com') + '" autocomplete="off" autocapitalize="off" style="' + INPUT + '"></details>'
      + '<button id="connect-geo-save" style="width:100%;' + BTN_PRI + '" onclick="PentaConnect.geoSave()">Check and save</button>'
      + (g ? '<div style="display:flex;gap:8px;margin-top:10px"><button style="flex:1;' + BTN + '" onclick="try{runGeotabPollNow()}catch(e){}">Check vehicles now</button><button id="connect-geo-off" style="flex:1;' + BTN + ';color:#fca5a5" onclick="PentaConnect.disconnectGps()">Turn off GPS</button></div>' : '')
      + (g ? '<div id="gt-poll-status" style="font-size:12px;margin-top:8px"></div>' : '')
      + '<div style="font-size:12px;color:rgba(255,255,255,0.5);margin-top:12px">Then match each team to its vehicle in Team Manager.</div>');
  }
  async function geoSave() {
    var body = { action: 'save_geotab', server: _val('connect-geo-server') || 'my.geotab.com', database: _val('connect-geo-db'), username: _val('connect-geo-user'), password: (document.getElementById('connect-geo-pass') || {}).value || '' };
    if (!body.database || !body.username || !body.password) { _msg('Fill in the database, user name and password', true); return; }
    _busy('connect-geo-save', true, 'Checking with MyGeotab…'); _msg('');
    try { await _call(body); await openGps(); _msg('MyGeotab is connected.'); }
    catch (e) { _msg(e.message, true); _busy('connect-geo-save', false, 'Check and save'); }
  }
  async function disconnectGps() {
    if (!confirm('Turn off GPS? Penta will stop reading your vehicles.')) return;
    try { await _call({ action: 'disconnect_geotab' }); await openGps(); _msg('GPS is off.'); } catch (e) { _msg(e.message, true); }
  }

  return { openPhone: openPhone, openGps: openGps, close: close, refreshStatus: refreshStatus, native: native, textRequest: textRequest, trFind: trFind, trSave: trSave,
    ringCentral: ringCentral, rcFind: rcFind, rcSave: rcSave, disconnectPhone: disconnectPhone, geoSave: geoSave, disconnectGps: disconnectGps,
    _t: { phoneLabel: phoneLabel, gpsLabel: gpsLabel } };
})();
