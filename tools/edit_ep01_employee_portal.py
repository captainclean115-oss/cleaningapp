#!/usr/bin/env python3
"""ep01 -- employee portal: read-only schedule, next-workday cap, visible
date bar + tappable date pill, tighter header with the home button on the
greeting row, employee-facing strings in es/pt/cv, language boot order,
Staff-form language saved to preferred_language, and chat auto-detect.

Run from the repo root:  python3 tools/edit_ep01_employee_portal.py
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _apply_edits import load, save, replace_once  # noqa: E402

c = load()

# ── 1. CSS: date bar on the light theme, tighter header, home button inline ──
c = replace_once(c, """.emp-sched-datebar {
  display: flex; align-items: center; justify-content: space-between;
  gap: 10px;
  background: rgba(255,255,255,0.06);
  border: 1px solid rgba(255,255,255,0.10);""", """.emp-sched-datebar {
  display: flex; align-items: center; justify-content: space-between;
  gap: 10px;
  background: var(--surface2);
  border: 1px solid var(--border);""", "css datebar")
c = replace_once(c, """  text-align: center;
  font-size: 14px; font-weight: 700;
  color: rgba(255,255,255,0.92);
  letter-spacing: -0.2px;""", """  text-align: center;
  font-size: 14px; font-weight: 700;
  color: var(--text);
  letter-spacing: -0.2px;""", "css datebar label color")
c = replace_once(c, """  width: 34px; height: 34px;
  background: rgba(255,255,255,0.08);
  border: 1px solid rgba(255,255,255,0.14);
  color: #fff;
  font-size: 20px; font-weight: 700; line-height: 1;""", """  width: 34px; height: 34px;
  background: var(--surface);
  border: 1px solid var(--border);
  color: var(--text);
  font-size: 20px; font-weight: 700; line-height: 1;""", "css datebar nav")
c = replace_once(c, """  background: rgba(255,255,255,0.06) !important;
  border: 1px solid rgba(255,255,255,0.18) !important;
  border-radius: 999px !important;
  padding: 7px 16px !important;
  cursor: pointer;
  color: rgba(255,255,255,0.92) !important;""", """  background: var(--surface) !important;
  border: 1px solid var(--border) !important;
  border-radius: 999px !important;
  padding: 7px 16px !important;
  cursor: pointer;
  color: var(--text) !important;""", "css datebar pill")
c = replace_once(c, """.emp-sched-datebar-label:active { background: rgba(255,255,255,0.14) !important; }""",
""".emp-sched-datebar-label:active { background: var(--surface2) !important; }
/* ep01: the in-tab ::after chevron already exists; the label text itself
   no longer appends a second one. */""", "css datebar active")

c = replace_once(c, """#portal-screen.in-subpage .portal-home-btn,
#content-view.active .portal-home-btn { display: inline-flex; }""", """#portal-screen.in-subpage .portal-home-btn,
#content-view.active .portal-home-btn { display: inline-flex; }

/* ep01: tighter employee screen. #staff-panel's 58px top padding is room
   for the manager top bar, which is hidden in the portal; #portal-screen
   already pads the safe area, so the header only needs a small gap. The
   preview-chip rule (body:has(#pentaPreviewChip) #staff-panel) is more
   specific and still wins for the manager's "view as employee" preview. */
body.in-portal #staff-panel { padding-top: 0; }
body.in-portal .portal-header { padding: 8px 16px 8px; }
body.in-portal .portal-greeting { font-size: 20px; margin-bottom: 4px; }
/* ep01: the portal's 🏠 sits on the greeting row next to ☰ instead of
   floating on its own row. */
.portal-header .portal-home-btn {
  position: static;
  width: 44px; height: 44px; min-width: 44px;
  border-radius: 12px;
  background: var(--surface2);
  border: 1px solid var(--border);
  color: var(--text);
  font-size: 20px;
}
#portal-date.ep-tappable { cursor: pointer; -webkit-tap-highlight-color: transparent; white-space: nowrap; }""", "css tight header")

# ── 2. Markup: home button into the header row, tappable date pill ──
c = replace_once(c, """          <!-- Employee portal polish: display-only -- not tappable, no
               chevron, no onclick. A plain <span>, same visual pill as
               before, just no longer an interactive button. -->
          <span id="portal-date" style=""", """          <!-- ep01: tap the date to pick a day (opens the schedule's
               month picker). Still a <span> pill, with role=button. -->
          <span id="portal-date" class="ep-tappable" role="button" tabindex="0" onclick="empSchedOpenPicker()" style=""", "markup portal-date")
c = replace_once(c, """      <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;justify-content:flex-end">
        <!-- Share button removed 2026-04-19""", """      <div style="display:flex;gap:6px;align-items:center;flex-wrap:nowrap;justify-content:flex-end">
        <!-- ep01: 🏠 lives on the greeting row (shown only on sub-pages). -->
        <button type="button" class="portal-home-btn" onclick="portalGoHome()" aria-label="Home">🏠</button>
        <!-- Share button removed 2026-04-19""", "markup header home")
c = replace_once(c, """
  <button class="portal-home-btn" onclick="portalGoHome()" aria-label="Home">🏠</button>
""", "\n", "markup remove floating home")

c = replace_once(c, """onclick="empSchedOpenPicker()" style="-webkit-appearance:none !important;appearance:none !important;background:rgba(255,255,255,0.08) !important;border:1px solid rgba(255,255,255,0.22) !important;border-radius:999px !important;padding:7px 18px !important;color:rgba(255,255,255,0.95) !important;""",
"""onclick="empSchedOpenPicker()" style="-webkit-appearance:none !important;appearance:none !important;background:var(--surface) !important;border:1px solid var(--border) !important;border-radius:999px !important;padding:7px 18px !important;color:var(--text) !important;""", "markup datebar label")
c = replace_once(c, """      <button type="button" onclick="empSchedGoToday()"
        style="background:rgba(255,255,255,0.10);border:1px solid rgba(255,255,255,0.18);color:#fff;font-family:'DM Sans',sans-serif;font-size:11px;font-weight:700;padding:4px 12px;border-radius:14px;cursor:pointer;letter-spacing:0.04em">JUMP TO TODAY</button>""",
"""      <button type="button" id="emp-sched-today-btn" onclick="empSchedGoToday()"
        style="background:var(--accent);border:none;color:#fff;font-family:'DM Sans',sans-serif;font-size:12px;font-weight:700;padding:7px 16px;border-radius:14px;cursor:pointer;letter-spacing:0.04em">← BACK TO TODAY</button>""", "markup today chip")

# ── 3. Strings + helpers, right after the T table ──
c = replace_once(c, """    'cleanNotes': 'Nota pa esi limpeza',
  }
};
""", """    'cleanNotes': 'Nota pa esi limpeza',
  }
};

// ep01: employee-portal strings that were still English-only. Merged
// into T without overwriting any key that already exists.
(function () {
  var X = {
    en: {
      epSchedule: 'Schedule', epHours: 'Hours', epChat: 'Chat', epForms: 'Forms', epContent: 'Content', epRewards: 'Rewards', epLearn: 'Learn',
      epToday: 'Today', epTomorrow: 'Tomorrow', epTomorrowWord: 'tomorrow', epYesterday: 'Yesterday',
      epViewOnly: 'VIEW ONLY', epViewDay: "View {day}'s schedule →", epNoJobsOn: 'No jobs on {date}', epBackToday: '← BACK TO TODAY',
      epClockIn: '🕐 Clock In', epClockOut: '🛑 Clock Out', epStartLunch: '🍴 Start Lunch', epEndLunch: '🍴 End Lunch',
      epChatTitle: 'Chat with Manager', epChatSub: 'Write in your language — your manager reads it in theirs',
      epChatEmpty: 'No messages yet. Send a message to your manager, or tap Ask AI for an instant answer.',
      epAskAI: 'Ask AI', epSendManager: 'Send to Manager', epChatPlaceholder: 'Type your message or question…', epMsgFailed: 'Message failed',
      epPhrase: '✨ Phrase of the day', epTapTranslate: 'Tap to translate', epTapBack: 'Tap to go back',
      epHoursFail: 'Could not load your hours. Pull to refresh or try again.', epMyRewards: 'My Rewards',
      epPickerToday: 'Today', epPickerClose: 'Close'
    },
    es: {
      epSchedule: 'Horario', epHours: 'Horas', epChat: 'Chat', epForms: 'Formularios', epContent: 'Contenido', epRewards: 'Premios', epLearn: 'Aprender',
      epToday: 'Hoy', epTomorrow: 'Mañana', epTomorrowWord: 'mañana', epYesterday: 'Ayer',
      epViewOnly: 'SOLO VER', epViewDay: 'Ver horario de {day} →', epNoJobsOn: 'No hay trabajos el {date}', epBackToday: '← VOLVER A HOY',
      epClockIn: '🕐 Marcar entrada', epClockOut: '🛑 Marcar salida', epStartLunch: '🍴 Empezar almuerzo', epEndLunch: '🍴 Terminar almuerzo',
      epChatTitle: 'Chat con el gerente', epChatSub: 'Escribe en tu idioma — tu gerente lo lee en el suyo',
      epChatEmpty: 'Aún no hay mensajes. Envía un mensaje a tu gerente o toca Preguntar a la IA para una respuesta rápida.',
      epAskAI: 'Preguntar a la IA', epSendManager: 'Enviar al gerente', epChatPlaceholder: 'Escribe tu mensaje o pregunta…', epMsgFailed: 'No se pudo enviar',
      epPhrase: '✨ Frase del día', epTapTranslate: 'Toca para traducir', epTapBack: 'Toca para volver',
      epHoursFail: 'No se pudieron cargar tus horas. Inténtalo de nuevo.', epMyRewards: 'Mis premios',
      epPickerToday: 'Hoy', epPickerClose: 'Cerrar'
    },
    pt: {
      epSchedule: 'Horário', epHours: 'Horas', epChat: 'Chat', epForms: 'Formulários', epContent: 'Conteúdo', epRewards: 'Prêmios', epLearn: 'Aprender',
      epToday: 'Hoje', epTomorrow: 'Amanhã', epTomorrowWord: 'amanhã', epYesterday: 'Ontem',
      epViewOnly: 'SÓ VISUALIZAR', epViewDay: 'Ver horário de {day} →', epNoJobsOn: 'Sem trabalhos em {date}', epBackToday: '← VOLTAR PARA HOJE',
      epClockIn: '🕐 Registrar entrada', epClockOut: '🛑 Registrar saída', epStartLunch: '🍴 Iniciar almoço', epEndLunch: '🍴 Terminar almoço',
      epChatTitle: 'Chat com o gerente', epChatSub: 'Escreva no seu idioma — o gerente lê no dele',
      epChatEmpty: 'Ainda não há mensagens. Envie uma mensagem ao seu gerente ou toque em Perguntar à IA para uma resposta rápida.',
      epAskAI: 'Perguntar à IA', epSendManager: 'Enviar ao gerente', epChatPlaceholder: 'Escreva sua mensagem ou pergunta…', epMsgFailed: 'Falha ao enviar',
      epPhrase: '✨ Frase do dia', epTapTranslate: 'Toque para traduzir', epTapBack: 'Toque para voltar',
      epHoursFail: 'Não foi possível carregar suas horas. Tente novamente.', epMyRewards: 'Meus prêmios',
      epPickerToday: 'Hoje', epPickerClose: 'Fechar'
    },
    cv: {
      epSchedule: 'Orariu', epHours: 'Oras', epChat: 'Chat', epForms: 'Formulariu', epContent: 'Konteúdu', epRewards: 'Prémius', epLearn: 'Prende',
      epToday: 'Oji', epTomorrow: 'Amanhan', epTomorrowWord: 'amanhan', epYesterday: 'Onti',
      epViewOnly: 'SÓ PA ODJA', epViewDay: 'Odja orariu di {day} →', epNoJobsOn: 'Ka ten trabalhu na {date}', epBackToday: '← VOLTA PA OJI',
      epClockIn: '🕐 Marka entrada', epClockOut: '🛑 Marka saida', epStartLunch: '🍴 Kumesa almosu', epEndLunch: '🍴 Kaba almosu',
      epChatTitle: 'Chat ku jerenti', epChatSub: 'Skrebe na bu lingua — jerenti ta le na di sel',
      epChatEmpty: 'Inda ka ten mensajen. Manda un mensajen pa bu jerenti o toka Pergunta IA pa un resposta rápidu.',
      epAskAI: 'Pergunta IA', epSendManager: 'Manda pa jerenti', epChatPlaceholder: 'Skrebe bu mensajen o pergunta…', epMsgFailed: 'Ka pudi manda',
      epPhrase: '✨ Frase di dia', epTapTranslate: 'Toka pa traduzi', epTapBack: 'Toka pa volta',
      epHoursFail: 'Ka pudi karega bu oras. Tenta di novu.', epMyRewards: 'Nha prémius',
      epPickerToday: 'Oji', epPickerClose: 'Fecha'
    }
  };
  Object.keys(X).forEach(function (l) {
    if (!T[l]) T[l] = {};
    Object.keys(X[l]).forEach(function (k) { if (T[l][k] == null) T[l][k] = X[l][k]; });
  });
})();
// ep01: date/time formatting in the employee's language.
function _epLocale() {
  var l = (typeof currentLang !== 'undefined' && currentLang) || 'en';
  return ({ en: 'en-US', es: 'es-US', pt: 'pt-BR', cv: 'pt-CV' })[l] || 'en-US';
}
function _epDate(d, opts) {
  try { return d.toLocaleDateString(_epLocale(), opts); } catch (e) { return d.toLocaleDateString('en-US', opts); }
}
function _epTime(d, opts) {
  try { return d.toLocaleTimeString(_epLocale(), opts); } catch (e) { return d.toLocaleTimeString('en-US', opts); }
}
function _epFmt(key, vars) {
  var s = t(key);
  Object.keys(vars || {}).forEach(function (k) { s = s.split('{' + k + '}').join(vars[k]); });
  return s;
}
// ep01: employees see one WORKDAY ahead. Weekends have no cleans, so on
// Friday (and Sat/Sun) the next workday is Monday.
function _empIsWeekend(d) { var w = d.getDay(); return w === 0 || w === 6; }
function _empSchedMaxDate(now) {
  var n = now || new Date();
  var d = new Date(n.getFullYear(), n.getMonth(), n.getDate());
  d.setDate(d.getDate() + 1);
  while (_empIsWeekend(d)) d.setDate(d.getDate() + 1);
  return d;
}
// ep01: static labels on the employee screens (home icons, chat, rewards,
// month picker). Called from updatePortalText on boot and language change.
function _epApplyStaticText() {
  try {
    var tiles = {
      'openEmployeeSchedule()': 'epSchedule', 'openEmployeeHours()': 'epHours', 'openEmployeeChat()': 'epChat',
      'openEmployeeForms()': 'epForms', 'openEmployeeContent()': 'epContent', 'openEmployeeRewards()': 'epRewards',
      'openPentaLearn()': 'epLearn'
    };
    Object.keys(tiles).forEach(function (fn) {
      var lbl = document.querySelector('#employee-grid .employee-icon-wrap[onclick="' + fn + '"] .employee-label');
      if (lbl) lbl.textContent = t(tiles[fn]);
    });
    var el;
    el = document.getElementById('emp-chat-title'); if (el) el.textContent = t('epChatTitle');
    el = document.getElementById('emp-chat-sub'); if (el) el.textContent = t('epChatSub');
    el = document.getElementById('emp-chat-input'); if (el) el.placeholder = t('epChatPlaceholder');
    el = document.querySelector('#tab-chat button[onclick="askEmpAI()"]'); if (el) el.textContent = t('epAskAI');
    el = document.querySelector('#tab-chat button[onclick="sendStaffReplyEmp()"]'); if (el) el.textContent = t('epSendManager');
    el = document.querySelector('#tab-rewards > .section-title'); if (el) el.textContent = t('epMyRewards');
    el = document.querySelector('#emp-sched-picker-overlay .picker-today'); if (el) el.textContent = t('epPickerToday');
    el = document.querySelector('#emp-sched-picker-overlay .picker-close'); if (el) el.textContent = t('epPickerClose');
    el = document.getElementById('emp-sched-today-btn'); if (el) el.textContent = t('epBackToday');
  } catch (e) { console.warn('[ep01] static text failed', e); }
}
""", "T extension + helpers")

c = replace_once(c, """  el = document.getElementById('ptab-handbook'); if (el) el.textContent = '📖 ' + (currentLang === 'en' ? 'Handbook' : currentLang === 'es' ? 'Manual' : currentLang === 'pt' ? 'Manual' : 'Manual');
}""", """  el = document.getElementById('ptab-handbook'); if (el) el.textContent = '📖 ' + (currentLang === 'en' ? 'Handbook' : currentLang === 'es' ? 'Manual' : currentLang === 'pt' ? 'Manual' : 'Manual');
  try { _epApplyStaticText(); } catch (e) {}
}""", "updatePortalText hook")

c = replace_once(c, """  try { if (typeof _renderPortalMenuTexts === 'function') _renderPortalMenuTexts(); } catch (e) {}
}

function updateFormLabels() {""", """  try { if (typeof _renderPortalMenuTexts === 'function') _renderPortalMenuTexts(); } catch (e) {}
  try { if (typeof renderMotivationalBanner === 'function') renderMotivationalBanner(); } catch (e) {}
  try { var _chatTab = document.getElementById('tab-chat'); if (_chatTab && _chatTab.style.display !== 'none') renderEmpChat(); } catch (e) {}
}

function updateFormLabels() {""", "setPortalLang rerender")

# ── 4. Language at login: saved choice > preferred_language > Staff-form
#       language (culture_tag) > PIN-screen choice > English ──
c = replace_once(c, """    try { var saved = localStorage.getItem('penta_portal_lang'); if (saved) return saved; } catch (e) {}
    return appSelectedLang || emp.lang || 'en';""", """    var ok = ['en', 'es', 'pt', 'cv'];
    try { var saved = localStorage.getItem('penta_portal_lang'); if (ok.indexOf(saved) >= 0) return saved; } catch (e) {}
    // ep01: appSelectedLang defaults to 'en', so it used to hide emp.lang
    // (the language set on the Staff form). Her record comes first now.
    if (emp && ok.indexOf(emp.preferred_language) >= 0) return emp.preferred_language;
    if (emp && emp.lang && emp.lang !== 'en' && ok.indexOf(emp.lang) >= 0) return emp.lang;
    return (ok.indexOf(appSelectedLang) >= 0 && appSelectedLang) || 'en';""", "boot lang")

c = replace_once(c, """  const dateEl = document.getElementById('portal-date');
  // Employee portal polish: display-only -- no chevron, not tappable.
  if (dateEl) dateEl.textContent = new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });""",
"""  const dateEl = document.getElementById('portal-date');
  // ep01: tappable (opens the day picker); formatted in her language.
  if (dateEl) dateEl.textContent = _epDate(new Date(), { weekday: 'long', month: 'long', day: 'numeric' }) + ' ▾';""", "boot date pill")
c = replace_once(c, """  // Employee portal polish: display-only -- no chevron, not tappable.
  document.getElementById('portal-date').textContent = now.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });""",
"""  // ep01: tappable (opens the day picker); formatted in her language.
  document.getElementById('portal-date').textContent = _epDate(now, { weekday: 'long', month: 'long', day: 'numeric' }) + ' ▾';""", "login date pill")

# ── 5. Staff form language -> preferred_language (the portal reads it) ──
c = replace_once(c, """  document.getElementById('staff-lang').value = emp.lang || 'en';""",
"""  // ep01: preferred_language is what the employee portal reads (and what
  // she sets herself from Menu > Language); culture_tag can't hold Kriolu.
  document.getElementById('staff-lang').value = emp.preferred_language || emp.lang || 'en';""", "staff form load lang")
c = replace_once(c, """    lang: document.getElementById('staff-lang').value,
    shirtSize:""", """    lang: document.getElementById('staff-lang').value,
    preferred_language: document.getElementById('staff-lang').value,
    shirtSize:""", "staff form save lang")
c = replace_once(c, """  document.getElementById('main-emp-lang').value = emp.lang || 'en';""",
"""  document.getElementById('main-emp-lang').value = emp.preferred_language || emp.lang || 'en';""", "main form load lang")
c = replace_once(c, """    lang: document.getElementById('main-emp-lang').value,
    phone: document.getElementById('main-emp-phone').value.trim(),""", """    lang: document.getElementById('main-emp-lang').value,
    preferred_language: document.getElementById('main-emp-lang').value,
    phone: document.getElementById('main-emp-phone').value.trim(),""", "main form save lang")

# ── 6. Schedule: next-workday cap, read-only off today, localized ──
c = replace_once(c, """function empSchedPickerPick(iso) {""", """function empSchedPickerPick(iso) {
  // ep01: never past the next workday, even if a stale grid is tapped.
  if (new Date(iso + 'T00:00:00') > _empSchedMaxDate()) return;""", "picker pick guard")
c = replace_once(c, """  title.textContent = _empSchedPickerMonth.toLocaleDateString('en-US', { month:'long', year:'numeric' });""",
"""  title.textContent = _epDate(_empSchedPickerMonth, { month:'long', year:'numeric' });
  try {
    var _dow = document.querySelectorAll('#emp-sched-picker-overlay .emp-sched-picker-dow > div');
    for (var _di = 0; _di < _dow.length; _di++) _dow[_di].textContent = _epDate(new Date(2026, 0, 4 + _di), { weekday: 'narrow' });
  } catch (e) {}""", "picker title locale")
c = replace_once(c, """  // Cap: tomorrow. Anything strictly after is disabled.
  var today = new Date();
  var todayStart = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  var maxDate = new Date(todayStart); maxDate.setDate(maxDate.getDate() + 1);""", """  // ep01: cap is the next workday (Friday -> Monday). Later days are grayed.
  var today = new Date();
  var todayStart = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  var maxDate = _empSchedMaxDate(today);""", "picker cap")

c = replace_once(c, """function empSchedPrev() {
  var d = _empSchedDate || new Date();
  var n = new Date(d); n.setDate(n.getDate() - 1);
  _empSchedDate = n; renderSchedule();
}
function empSchedNext() {
  var d = _empSchedDate || new Date();
  var n = new Date(d); n.setDate(n.getDate() + 1);
  var maxDate = _empSchedStartOfDay(new Date());
  maxDate.setDate(maxDate.getDate() + 1); // tomorrow is the cap
  if (_empSchedStartOfDay(n) > maxDate) return;
  _empSchedDate = n; renderSchedule();
}""", """// ep01: arrows skip Saturday/Sunday (no cleans) and stop at the next
// workday. Today itself is always reachable, even on a weekend.
function empSchedPrev() {
  var d = _empSchedDate || new Date();
  var n = new Date(d); n.setDate(n.getDate() - 1);
  var todayStart = _empSchedStartOfDay(new Date());
  while (_empIsWeekend(n) && _empSchedStartOfDay(n).getTime() !== todayStart.getTime()) n.setDate(n.getDate() - 1);
  _empSchedDate = n; renderSchedule();
}
function empSchedNext() {
  var d = _empSchedDate || new Date();
  var n = new Date(d); n.setDate(n.getDate() + 1);
  var todayStart = _empSchedStartOfDay(new Date());
  while (_empIsWeekend(n) && _empSchedStartOfDay(n).getTime() !== todayStart.getTime()) n.setDate(n.getDate() + 1);
  if (_empSchedStartOfDay(n) > _empSchedMaxDate()) return;
  _empSchedDate = n; renderSchedule();
}""", "prev/next")

c = replace_once(c, """  var labelPrefix;
  if (dayOffsetMs === 0) labelPrefix = "TODAY'S JOBS";
  else if (dayOffsetMs === oneDayMs) labelPrefix = "TOMORROW";
  else if (dayOffsetMs === -oneDayMs) labelPrefix = "YESTERDAY";
  else labelPrefix = viewDate.toLocaleDateString('en-US', { weekday:'short', month:'short', day:'numeric' }).toUpperCase();
  // View-only flag on past dates — TL action buttons are hidden in the
  // job-item render below, and this surfaces the "why" explicitly so
  // employees know it's intentional.
  if (dayOffsetMs < 0) labelPrefix += ' · VIEW ONLY';""", """  var labelPrefix;
  var _maxWorkday = _empSchedMaxDate(today);
  var _dayWord = (dayOffsetMs === 0 ? t('epToday') : dayOffsetMs === oneDayMs ? t('epTomorrow') : dayOffsetMs === -oneDayMs ? t('epYesterday') : '');
  if (dayOffsetMs === 0) labelPrefix = t('todayJobs');
  else if (_dayWord) labelPrefix = _dayWord.toUpperCase();
  else labelPrefix = _epDate(viewDate, { weekday:'short', month:'short', day:'numeric' }).toUpperCase();
  // ep01: every day except today is read-only (TL action buttons hidden
  // below); say so on the label so employees know it's intentional.
  if (dayOffsetMs !== 0) labelPrefix += ' · ' + t('epViewOnly');""", "schedule label")
c = replace_once(c, """    datebarLbl.textContent = (dayOffsetMs === 0 ? 'Today · ' : dayOffsetMs === oneDayMs ? 'Tomorrow · ' : dayOffsetMs === -oneDayMs ? 'Yesterday · ' : '')
      + viewDate.toLocaleDateString('en-US', { weekday:'short', month:'short', day:'numeric' })
      + ' ▾';""", """    // (the ▾ comes from the CSS ::after)
    datebarLbl.textContent = (_dayWord ? _dayWord + ' · ' : '')
      + _epDate(viewDate, { weekday:'short', month:'short', day:'numeric' });""", "datebar label text")
c = replace_once(c, """    var pdPrefix = (dayOffsetMs === 0 ? 'Today · ' : dayOffsetMs === oneDayMs ? 'Tomorrow · ' : dayOffsetMs === -oneDayMs ? 'Yesterday · ' : '');
    // Employee portal polish: display-only -- no chevron, not tappable,
    // even once Schedule is re-enabled (PORTAL_TABS_COMING_SOON emptied).
    portalDate.textContent = pdPrefix + viewDate.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });""",
"""    var pdPrefix = (_dayWord ? _dayWord + ' · ' : '');
    // ep01: tappable -- opens the day picker (Tom: "the button up top to
    // pick any day").
    portalDate.textContent = pdPrefix + _epDate(viewDate, { weekday: 'short', month: 'short', day: 'numeric' }) + ' ▾';""", "portal-date text")
c = replace_once(c, """      var pillStyles = {
        'background': 'rgba(255,255,255,0.08)',
        'border': '1px solid rgba(255,255,255,0.22)',
        'border-radius': '999px',
        'padding': '7px 18px',
        'color': 'rgba(255,255,255,0.95)',""", """      var pillStyles = {
        'background': 'var(--surface)',
        'border': '1px solid var(--border)',
        'border-radius': '999px',
        'padding': '7px 18px',
        'color': 'var(--text)',""", "pillStyles")
c = replace_once(c, """    var atCap = dayOffsetMs >= oneDayMs;""", """    var atCap = viewStartMs >= _maxWorkday.getTime();""", "atCap")

c = replace_once(c, """    let msg;
    if (dayOffsetMs === 0)            msg = t('noJobs');
    else if (dayOffsetMs === oneDayMs) msg = 'No jobs scheduled for tomorrow';
    else                              msg = 'No jobs on ' + viewDate.toLocaleDateString('en-US', { weekday:'long', month:'short', day:'numeric' });
    var tomorrowBtn = '';
    if (dayOffsetMs === 0) {
      tomorrowBtn = '<button onclick="empSchedNext()" '
        + 'style="margin-top:18px;background:linear-gradient(135deg,#6c8fff,#5478e6);color:#fff;border:none;border-radius:14px;padding:12px 22px;font-family:inherit;font-size:14px;font-weight:700;cursor:pointer">'
        + "View tomorrow's schedule →</button>";
    }""", """    let msg;
    if (dayOffsetMs === 0) msg = t('noJobs');
    else msg = _epFmt('epNoJobsOn', { date: _epDate(viewDate, { weekday:'long', month:'short', day:'numeric' }) });
    var tomorrowBtn = '';
    if (dayOffsetMs === 0) {
      // ep01: next WORKDAY (Friday -> "View Monday's schedule").
      var _nextIsTomorrow = (_maxWorkday.getTime() - todayStartMs) === oneDayMs;
      var _nextWord = _nextIsTomorrow ? t('epTomorrowWord') : _epDate(_maxWorkday, { weekday: 'long' });
      tomorrowBtn = '<button onclick="empSchedGoNextWorkday()" '
        + 'style="margin-top:18px;background:linear-gradient(135deg,#6c8fff,#5478e6);color:#fff;border:none;border-radius:14px;padding:12px 22px;font-family:inherit;font-size:14px;font-weight:700;cursor:pointer">'
        + escapeHtml(_epFmt('epViewDay', { day: _nextWord })) + '</button>';
    }""", "empty state")
c = replace_once(c, """function renderSchedule() {
  const today = new Date();""", """function empSchedGoNextWorkday() { _empSchedDate = _empSchedMaxDate(); renderSchedule(); }

function renderSchedule() {
  const today = new Date();""", "go next workday fn")

c = replace_once(c, """  // Past-date guard: TL action buttons (incident, payment, issue, on-my-way,
  // start/stop) write live state. Hide on past views — employees can read
  // the schedule but not edit a past clean. Tomorrow IS allowed so TLs can
  // preview their team's actions; v10.5.13 widened from today-only after
  // Tom flagged that empty-today schedules were hiding the buttons entirely.
  const _isTodayView = (dayOffsetMs >= 0);""", """  // Read-only guard: TL action buttons (incident, payment, issue, on-my-way,
  // start/stop) write live state. ep01: shown on TODAY only -- every other
  // day (past or the next workday) is view-only, per Tom.
  const _isTodayView = (dayOffsetMs === 0);""", "read-only today")

c = replace_once(c, """      + '🛑 Clock Out · '+ _ttFmtElapsed(open.clock_in_at)""", """      + t('epClockOut') + ' · '+ _ttFmtElapsed(open.clock_in_at)""", "clock out")
c = replace_once(c, """      + '🕐 Clock In'
      + '</button>';""", """      + t('epClockIn')
      + '</button>';""", "clock in")
c = replace_once(c, """      + '🍴 End Lunch · ' + _ttFmtElapsed(open.started_at)""", """      + t('epEndLunch') + ' · ' + _ttFmtElapsed(open.started_at)""", "end lunch")
c = replace_once(c, """      + '🍴 Start Lunch'
      + '</button>';""", """      + t('epStartLunch')
      + '</button>';""", "start lunch")

# ── 7. Hours + banner + chat strings ──
c = replace_once(c, """  if (datesEl) datesEl.textContent = mon.toLocaleDateString('en-US',{month:'short',day:'numeric'}) + ' – ' + fri.toLocaleDateString('en-US',{month:'short',day:'numeric'});""",
"""  if (datesEl) datesEl.textContent = _epDate(mon, {month:'short',day:'numeric'}) + ' – ' + _epDate(fri, {month:'short',day:'numeric'});""", "hours dates")
c = replace_once(c, """font-size:13px">Could not load your hours. Pull to refresh or try again.</div>';""",
"""font-size:13px">' + escapeHtml(t('epHoursFail')) + '</div>';""", "hours fail")
c = replace_once(c, """  var defaultLabel = '✨ Phrase of the day';""", """  var _bt = function (k, en) { try { return (typeof t === 'function' && document.body.classList.contains('in-portal')) ? t(k) : en; } catch (e) { return en; } };
  var defaultLabel = _bt('epPhrase', '✨ Phrase of the day');""", "banner label")
c = replace_once(c, """    + '<p class="penta-motivational-banner__hint">Tap to translate</p>';""",
"""    + '<p class="penta-motivational-banner__hint">' + escapeHtml(_bt('epTapTranslate', 'Tap to translate')) + '</p>';""", "banner hint")
c = replace_once(c, """    if (hint) hint.textContent = shown ? 'Tap to go back' : 'Tap to translate';""",
"""    if (hint) hint.textContent = shown ? _bt('epTapBack', 'Tap to go back') : _bt('epTapTranslate', 'Tap to translate');""", "banner hint toggle")

c = replace_once(c, """    c.innerHTML = '<div style="color:var(--muted);text-align:center;padding:40px 20px;font-size:13px">No messages yet. Send a message to your manager, or tap Ask AI for an instant answer.</div>';""",
"""    c.innerHTML = '<div style="color:var(--muted);text-align:center;padding:40px 20px;font-size:13px">' + escapeHtml(t('epChatEmpty')) + '</div>';""", "chat empty")
c = replace_once(c, """    var display = it.isAi ? it.text : translatedText(it, it.isMine ? it.lang : empLang);
    var time = new Date(it.ts).toLocaleTimeString('en-US',{hour:'numeric',minute:'2-digit'});""",
"""    var display = it.isAi ? it.text : translatedText(it, it.isMine ? it.lang : empLang);
    var time = _epTime(new Date(it.ts), {hour:'numeric',minute:'2-digit'});""", "chat time")

# ── 8. Chat: employee messages auto-detect their language ──
c = replace_once(c, """  var empLang = (currentLang || currentEmployee.lang || 'en');
  // v11.0.20 Phase D — DB-backed send via PentaChatMessages.""", """  var empLang = (currentLang || currentEmployee.lang || 'en');
  // ep01: lang 'auto' -- she may type in a different language than her
  // screen is set to; the translator detects it and the message is stored
  // with the detected language (empLang is only the fallback).
  // v11.0.20 Phase D — DB-backed send via PentaChatMessages.""", "emp send comment")
c = replace_once(c, """      text: text,
      lang: empLang,
      urgent: false,
      senderRole: 'employee'""", """      text: text,
      lang: 'auto',
      langHint: empLang,
      urgent: false,
      senderRole: 'employee'""", "emp send auto")
c = replace_once(c, """    try { _toastSimple('Message failed', 'error'); } catch (_e) {}""",
"""    try { _toastSimple(t('epMsgFailed'), 'error'); } catch (_e) {}""", "emp send fail toast")
c = replace_once(c, """    var lang = (input.lang || 'en').toString();
    if (['en','es','pt','cv'].indexOf(lang) === -1) lang = 'en';
    var senderRole = input.senderRole;""", """    var _okLangs = ['en','es','pt','cv'];
    var lang = (input.lang || 'en').toString();
    // ep01: lang 'auto' = let the translator detect the language; store the
    // detected one (fallback: langHint, then English).
    var autoDetect = (lang === 'auto');
    if (autoDetect) lang = (_okLangs.indexOf(input.langHint) >= 0) ? input.langHint : 'en';
    if (_okLangs.indexOf(lang) === -1) lang = 'en';
    var senderRole = input.senderRole;""", "send lang auto")
c = replace_once(c, """    var translated = await _translateAll(text, lang);
    var row = {""", """    var translated = await _translateAll(text, autoDetect ? 'auto' : lang);
    if (autoDetect && translated && _okLangs.indexOf(translated.detected) >= 0) lang = translated.detected;
    var row = {""", "send detected")

# ── 9. Phrase of the day: in the portal, lead with HER language ──
c = replace_once(c, """    var appLang = (typeof appSelectedLang !== 'undefined' && appSelectedLang) ? appSelectedLang : (sessionStorage.getItem('cc_emp_lang') || 'en');
    var primary = valid.indexOf(stored) >= 0 ? stored : (valid.indexOf(appLang) >= 0 ? appLang : 'en');""", """    var appLang = (typeof appSelectedLang !== 'undefined' && appSelectedLang) ? appSelectedLang : (sessionStorage.getItem('cc_emp_lang') || 'en');
    // ep01: inside the employee portal her chosen language leads.
    try { if (document.body.classList.contains('in-portal') && typeof currentLang !== 'undefined' && valid.indexOf(currentLang) >= 0) appLang = currentLang; } catch (e) {}
    var primary = valid.indexOf(stored) >= 0 ? stored : (valid.indexOf(appLang) >= 0 ? appLang : 'en');""", "banner primary lang")
c = replace_once(c, """      : (sessionStorage.getItem('cc_emp_lang') || 'en');
    var primary = valid.indexOf(stored) >= 0 ? stored : (valid.indexOf(appLang) >= 0 ? appLang : 'en');""", """      : (sessionStorage.getItem('cc_emp_lang') || 'en');
    try { if (document.body.classList.contains('in-portal') && typeof currentLang !== 'undefined' && valid.indexOf(currentLang) >= 0) appLang = currentLang; } catch (e) {}
    var primary = valid.indexOf(stored) >= 0 ? stored : (valid.indexOf(appLang) >= 0 ? appLang : 'en');""", "banner label lang")

save(c)
print("ep01 applied")
