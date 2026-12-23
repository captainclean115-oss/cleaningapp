// Security hardening: stored-XSS sinks, dead Google Sheets URLs, logout
// cache purge, and pinned/SRI'd third-party scripts.
//
// Covers:
//  - SMS inbox (renderInbox / openConversation): caller-ID name, message
//    preview and body are attacker-controlled (anyone can text the business
//    number) and must be HTML-escaped.
//  - renderStaffView row()/rowAlways() helpers, internal notes, handbook
//    print button (no employee text inside onclick JS strings),
//    renderMainEmployees names + public job applications, staff-chat inbox.
//  - Claire: _claireRenderDraftBlock escapes plain replies and both halves
//    of a fenced reply; _claireEscapeHtml / markdown esc escape quotes;
//    voice-cmd cards never put model text inside onclick JS strings.
//  - Dead syncSheets() and its public Google Sheets CSV URLs are gone.
//  - logout()/pentaSignOut()/portalLogout() purge sensitive localStorage
//    keys (exact + prefix) but keep device preferences.
//  - Third-party <script> tags are version-pinned with integrity +
//    crossorigin (index.html, reset.html).
//
// Run with: node tests/xss-escaping-hardening.test.js

const fs = require('fs');
const vm = require('vm');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const src = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const resetSrc = fs.readFileSync(path.join(ROOT, 'reset.html'), 'utf8');

let pass = 0, fail = 0;
function check(label, cond) {
  if (cond) { pass++; console.log('  ok   ' + label); }
  else { fail++; console.log('  FAIL ' + label); }
}
function extract(startMarker, endMarker, label) {
  const s = src.indexOf(startMarker);
  if (s === -1) { console.error('FAIL: start marker not found (' + label + '): ' + startMarker); process.exit(1); }
  const e = src.indexOf(endMarker, s + startMarker.length);
  if (e === -1) { console.error('FAIL: end marker not found (' + label + '): ' + endMarker); process.exit(1); }
  return src.slice(s, e);
}

const escapeHtmlSrc = (src.match(/^function escapeHtml\(s\) \{[^\n]*\}$/m) || [])[0];
check('global escapeHtml helper exists', !!escapeHtmlSrc);
check('escapeHtml escapes both quote kinds', /'"':'&quot;'/.test(escapeHtmlSrc) && /"'":'&#39;'/.test(escapeHtmlSrc));
const PAYLOAD = '<img src=x onerror=alert(1)>"\'';

// ── 1. SMS inbox ──────────────────────────────────────────────────────
console.log('SMS inbox');
const renderInboxSrc = extract('function renderInbox() {', '\nfunction openNewTextComposer', 'renderInbox');
const openConvSrc = extract('async function openConversation(idx) {', '\nfunction showInbox()', 'openConversation');
check('renderInbox escapes displayName', renderInboxSrc.includes('${escapeHtml(displayName)}'));
check('renderInbox escapes preview after substring', renderInboxSrc.includes('${escapeHtml(String(preview).substring(0,60))}'));
check('renderInbox has no raw ${displayName} / ${preview', !/\$\{displayName\}|\$\{preview\./.test(renderInboxSrc));
check('openConversation escapes body', openConvSrc.includes('${escapeHtml(body)}') && !openConvSrc.includes('>${body}<'));
// su01: the name element is held in nameEl, still set via textContent.
check('openConversation sets contact name via textContent', /const nameEl = document\.getElementById\('conv-name'\);\s*nameEl\.textContent = /.test(openConvSrc) && !/nameEl\.innerHTML/.test(openConvSrc));
{
  const list = { innerHTML: '' };
  const sb = {
    console,
    document: { getElementById: (id) => (id === 'inbox-list' ? list : null) },
    rcConversations: [{ phone: '+15555550100', name: PAYLOAD, unread: 1,
      messages: [{ creationTime: '2026-01-01T00:00:00Z', body: PAYLOAD, direction: 'Inbound' }] }],
    matchClientByPhone: () => null,
    formatMsgTime: () => '1:00 PM',
    window: {},
    _inboxFilter: 'all',
    _threadLastTime: (t) => Math.max.apply(null, t.messages.map(m => new Date(m.creationTime).getTime())),
  };
  vm.createContext(sb);
  vm.runInContext(escapeHtmlSrc + '\n' + renderInboxSrc + '\nrenderInbox();', sb);
  check('rendered inbox contains no live <img tag', !/<img/i.test(list.innerHTML));
  check('rendered inbox shows escaped name', list.innerHTML.includes('&lt;img src=x onerror=alert(1)&gt;'));
}

// ── 2. Employee-controlled fields ─────────────────────────────────────
console.log('Employee fields');
const staffViewSrc = extract('function renderStaffView() {', '\n// Sprint 8: keyed by form UUID', 'renderStaffView');
check('row() escapes val', /const row = \(label, val\) => [^\n]*\$\{escapeHtml\(val\)\}/.test(staffViewSrc));
check('rowAlways() escapes val', /const rowAlways = \(label, val\) => [^\n]*\$\{val \? escapeHtml\(val\) : '—'\}/.test(staffViewSrc));
check('internal notes escaped', staffViewSrc.includes('${escapeHtml(emp.manager_notes || emp.notes)}'));
check('termination notes escaped', staffViewSrc.includes('${escapeHtml(emp.termination_notes)}'));
check('header name escaped', staffViewSrc.includes('${escapeHtml(emp.name)}</div>'));
check('printHandbook not called with interpolated JS strings', !/printHandbook\('\$\{/.test(src));
check('handbook print button uses data-* + printHandbookFromEl', staffViewSrc.includes('onclick="printHandbookFromEl(this)"') && staffViewSrc.includes('data-emp-name="${escapeHtml(emp.name)}"'));
check('printHandbookFromEl defined', /function printHandbookFromEl\(el\)/.test(src));
const printHbSrc = extract('function printHandbook(sigName, sigDate, empName) {', '\nfunction closeStaffModal', 'printHandbook');
check('printHandbook escapes names', printHbSrc.includes('escapeHtml(empName)') && printHbSrc.includes('escapeHtml(sigName)') && printHbSrc.includes('escapeHtml(sigDate)'));
check('Share button passes employee name via data-* (not JS string)', staffViewSrc.includes('onclick="openContentViewAsEmployee(this.dataset.empId, this.dataset.empName)"'));
const mainEmpSrc = extract('function renderMainEmployees() {', '\nfunction ', 'renderMainEmployees');
check('renderMainEmployees: no raw ${emp.name}', !mainEmpSrc.includes('${emp.name}'));
check('renderMainEmployees: job application fields escaped', mainEmpSrc.includes('${escapeHtml(app.firstName)}') && mainEmpSrc.includes('${escapeHtml(app.city)}'));
check('staff-chat inbox name escaped', src.includes("color:var(--text)\">'+escapeHtml(name)+' <span"));
{
  // Behavioural: row() output with a payload.
  const rowLine = (staffViewSrc.match(/const row = \(label, val\) => [^\n]*/) || [''])[0];
  const sb = {};
  vm.createContext(sb);
  const out = vm.runInContext(escapeHtmlSrc + '\n' + rowLine + '\nrow("Address", ' + JSON.stringify(PAYLOAD) + ');', sb);
  check('row() renders payload inert', !/<img/i.test(out) && out.includes('&lt;img'));
}

// ── 3. Claire ─────────────────────────────────────────────────────────
console.log('Claire');
const claireEscSrc = extract('function _claireEscapeHtml(s) {', '\n}\n', '_claireEscapeHtml') + '\n}\n';
const draftSrc = extract('function _claireRenderDraftBlock(msg) {', '\nfunction _claireCopyDraft(', '_claireRenderDraftBlock');
const mdSrc = extract('function _claireMarkdownToHtml(text) {', '\nfunction claireReply(', '_claireMarkdownToHtml');
{
  const sb = {};
  vm.createContext(sb);
  vm.runInContext(claireEscSrc + '\n' + draftSrc + '\n' + mdSrc, sb);
  check('_claireEscapeHtml escapes single quotes', sb._claireEscapeHtml("'") === '&#39;');
  check('_claireEscapeHtml escapes double quotes', sb._claireEscapeHtml('"') === '&quot;');
  const plain = sb._claireRenderDraftBlock(PAYLOAD);
  check('plain (no fence) Claire reply is escaped', !/<img/i.test(plain) && plain.includes('&lt;img'));
  const fenced = sb._claireRenderDraftBlock(PAYLOAD + '\n```\n' + PAYLOAD + '\n```\n' + PAYLOAD);
  check('fenced Claire reply escapes before/draft/after', !/<img/i.test(fenced) && (fenced.match(/&lt;img/g) || []).length === 3);
  const md = sb._claireMarkdownToHtml('## ' + PAYLOAD + '\n- ' + PAYLOAD);
  check('markdown renderer escapes payload + quotes', !/<img/i.test(md) && md.includes('&quot;') && md.includes('&#39;'));
}
check('claireReply only renders via draft-block/markdown helpers', /var html = \(mode === 'research'\) \? _claireMarkdownToHtml\(msg\) : _claireRenderDraftBlock\(msg\);/.test(src));
check('user bubble escaped', src.includes("_claireRenderBubble('user', _claireEscapeHtml(text));"));
check('history transcript escapes user + assistant text',
  src.includes("_claireRenderBubble('user', _claireEscapeHtml(m.content));") &&
  src.includes("_claireRenderBubble('claire', _claireRenderDraftBlock(text));"));
check('no claireSendSms onclick with interpolated message text', !/onclick="claireSendSms\(\\''\+/.test(src));
check('voice-cmd cards escape model message', (src.match(/\(message \? _claireEscapeHtml\(message\) :/g) || []).length >= 5);
check('voice-cmd cards have no raw (message || / (message|| HTML fallbacks', !/\+\(message ?\|\|/.test(src));

// ── 4. Google Sheets ──────────────────────────────────────────────────
console.log('Google Sheets');
check('syncSheets() removed', !/\bsyncSheets\b/.test(src));
check('removed sheet (2PACX-1vSFM6p4...) URLs gone', !src.includes('2PACX-1vSFM6p4vFIqzk02UdzYkY3NoylgqtfvRPyEazKIBaSU3tvCSHkcOTI85u_LrE530UofRs6G5-3K2OxW'));
check('at most one (live, reported) published-sheet URL remains',
  (src.match(/docs\.google\.com\/spreadsheets\/d\/e\/[^'"]*\/pub/g) || []).length <= 1);

// ── 5. Logout purge ───────────────────────────────────────────────────
console.log('Logout');
const purgeSrc = extract('var _PENTA_LOGOUT_CLEAR_KEYS = [', '\nasync function logout()', 'purge');
const logoutSrc = extract('async function logout() {', '\n}\n', 'logout');
check('logout() calls the purge inside try/catch', /try \{ _pentaClearSensitiveLocalStorage\(\); \} catch/.test(logoutSrc));
check('logout() still reloads', logoutSrc.includes('location.reload()'));
check('pentaSignOut() purges', /async function pentaSignOut\(\)[\s\S]{0,700}_pentaClearSensitiveLocalStorage\(\)/.test(src));
check('portalLogout() purges', /async function portalLogout\(\)[\s\S]{0,500}_pentaClearSensitiveLocalStorage\(\)/.test(src));
{
  const store = {};
  const mustClear = ['rc_token', 'rc_refresh', 'client_keys', 'cc_client_123', 'cc_client_edit_9', 'cleanco_clients',
    'cleanco_payments', 'empHours_cache', 'weekHours_2026-01-05_2026-01-09', 'weekHours_cache', 'roster_term_data',
    'emp_signatures', 'client_notes_42', 'job_applications', 'claire_did_key', 'claire_local_conv_b_u'];
  const mustKeep = ['theme', 'penta_portal_lang', 'admin_chat_lang', 'claire_voice_enabled', 'home_pages',
    'home_app_order', 'client_list_sort_v1', 'cleanco_job_write_queue_biz1'];
  mustClear.concat(mustKeep).forEach((k) => { store[k] = 'x'; });
  const ls = {
    removeItem(k) { delete store[k]; },
  };
  // Object.keys(localStorage) must enumerate stored keys.
  const lsProxy = new Proxy(ls, {
    ownKeys: () => Object.keys(store),
    getOwnPropertyDescriptor: (t, k) => (k in store ? { enumerable: true, configurable: true, value: store[k] } : undefined),
  });
  const sb = { localStorage: lsProxy, Object };
  vm.createContext(sb);
  vm.runInContext(purgeSrc + '\n_pentaClearSensitiveLocalStorage();', sb);
  check('purge removes every sensitive key/prefix', mustClear.every((k) => !(k in store)));
  check('purge keeps device preferences + unsynced write queue', mustKeep.every((k) => k in store));
  const sbThrow = { localStorage: { get length() { throw new Error('blocked'); } }, Object: { keys() { throw new Error('denied'); } } };
  vm.createContext(sbThrow);
  let threw = false;
  try { vm.runInContext(purgeSrc + '\n_pentaClearSensitiveLocalStorage();', sbThrow); } catch (e) { threw = true; }
  check('purge never throws when localStorage is unavailable', !threw);
}

// ── 6. Third-party scripts ────────────────────────────────────────────
console.log('Third-party scripts');
function externalTags(html) {
  const tags = [];
  const re = /<(script|link)\b[^>]*(?:src|href)="https?:\/\/(?:cdn\.jsdelivr\.net|unpkg\.com)[^"]*"[^>]*>/g;
  let m; while ((m = re.exec(html))) tags.push(m[0]);
  return tags;
}
const tags = externalTags(src).concat(externalTags(resetSrc));
check('found CDN tags to check', tags.length >= 5);
tags.forEach((t) => {
  const url = (t.match(/(?:src|href)="([^"]+)"/) || [])[1];
  check('pinned exact version: ' + url, /@\d+\.\d+\.\d+\//.test(url));
  check('integrity + crossorigin: ' + url, /integrity="sha(256|384|512)-[A-Za-z0-9+\/=]+"/.test(t) && /crossorigin="anonymous"/.test(t));
});
check('no floating @supabase/supabase-js@2 URL', !/supabase-js@2"/.test(src) && !/supabase-js@2"/.test(resetSrc));

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
