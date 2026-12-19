// ep01: employee portal -- real Chromium against the full index.html
// (network blocked, clock fixed to a Friday).
//   1. Schedule: today has the team-leader buttons; every other day is
//      VIEW ONLY with no buttons.
//   2. Cap is the next WORKDAY: Friday -> Monday (weekend skipped), and
//      later days are grayed out in the day picker.
//   3. The date pill at the top opens the day picker; "back to today" works.
//   4. Tighter header: greeting at the top, 🏠 on the greeting row.
//   5. Language: her record's language is used at login; Spanish and
//      Portuguese screens have no leftover English labels.
//   6. Chat: employee messages are sent with language auto-detect.
//
// Run with: node tests/employee-portal-readonly-lang.playwright.test.js

const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const ROOT = path.join(__dirname, '..');
let n = 0, bad = 0;
function ok(label, cond, extra) { if (cond) { n++; console.log('  ok  ' + label); } else { bad++; console.log('  FAIL ' + label + (extra ? ' -- ' + extra : '')); } }

// Friday Dec 18 2026, 10am local.
const FRIDAY = new Date(2026, 11, 18, 10, 0, 0);
const JOBS = [
  { id: 'j-thu', date: '2026-12-17', time: '09:00', team: 'B1', clientName: 'Thursday Client', addr: '1 Main St' },
  { id: 'j-fri', date: '2026-12-18', time: '09:00', team: 'B1', clientName: 'Friday Client', addr: '2 Main St', phone: '5555550100' },
  { id: 'j-mon', date: '2026-12-21', time: '09:00', team: 'B1', clientName: 'Monday Client', addr: '3 Main St', phone: '5555550101' },
  { id: 'j-tue', date: '2026-12-22', time: '09:00', team: 'B1', clientName: 'Tuesday Client', addr: '4 Main St' }
];

async function openPortal(browser, opts) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.clock.setFixedTime(opts.now || FRIDAY);
  await page.route('**/*', r => {
    const u = r.request().url();
    if (u.startsWith('http://app.local/')) {
      const f = path.join(ROOT, u.replace('http://app.local/', '').split('?')[0] || 'index.html');
      if (fs.existsSync(f)) return r.fulfill({ path: f });
      return r.fulfill({ status: 404, body: '' });
    }
    return r.abort();
  });
  await page.goto('http://app.local/index.html', { waitUntil: 'domcontentloaded' });
  await page.evaluate(([jobs, lang]) => {
    localStorage.setItem('cleanco_jobs', JSON.stringify(jobs));
    if (lang) localStorage.setItem('penta_portal_lang', lang); else localStorage.removeItem('penta_portal_lang');
  }, [JOBS, opts.savedLang || null]);
  await page.waitForTimeout(1500);
  await page.evaluate((emp) => {
    // The fixture uses localStorage jobs; make sure the live-cache path is off.
    if (window.PentaJobs) window.PentaJobs.isReady = function () { return false; };
    // Fixture employee isn't in the roster; put her on B1 every day.
    window.getEmployeeTeam = function () { return 'B1'; };
    appUnlockEmployee(emp);
    document.documentElement.classList.remove('pre-auth');
    var l = document.getElementById('penta-login-screen'); if (l) l.style.display = 'none';
  }, Object.assign({ id: 'e1', name: 'Maria Lopez', team: 'B1', position: 'team_leader' }, opts.emp || {}));
  await page.waitForTimeout(600);
  return { ctx, page, errors };
}

const S = {
  label: p => p.evaluate(() => document.getElementById('today-label').textContent),
  list: p => p.evaluate(() => document.getElementById('schedule-list').innerText),
  hasStart: p => p.evaluate(() => /startJob\(/.test(document.getElementById('schedule-list').innerHTML)),
  hasTlButtons: p => p.evaluate(() => /openJobIncident|openJobPayment|sendOnMyWay|openJobIssueSheet/.test(document.getElementById('schedule-list').innerHTML)),
  viewKey: p => p.evaluate(() => _empSchedDateKey()),
  nextDisabled: p => p.evaluate(() => document.getElementById('emp-sched-next-btn').disabled)
};

(async () => {
  const browser = await chromium.launch();

  // ── English, Friday ──
  {
    const { ctx, page, errors } = await openPortal(browser, { savedLang: 'en' });
    await page.evaluate(() => showPortalTab('schedule'));
    await page.waitForTimeout(300);

    ok('Friday: shows today\'s job', (await S.list(page)).includes('Friday Client'));
    ok('Friday (today): team leader gets Start Job', await S.hasStart(page));
    ok('Friday (today): no Clock In / Lunch buttons (hidden for now)', await page.evaluate(() => {
      var c = document.getElementById('emp-clock-btn-host'), l = document.getElementById('emp-lunch-btn-host');
      return c.style.display === 'none' && !c.innerHTML && l.style.display === 'none' && !document.getElementById('emp-clock-btn');
    }));
    ok('Friday (today): label is TODAY\'S JOBS with no VIEW ONLY', (await S.label(page)) === "TODAY'S JOBS");

    await page.evaluate(() => empSchedNext());
    ok('next from Friday skips the weekend to Monday', (await S.viewKey(page)) === '2026-12-21', await S.viewKey(page));
    ok('Monday shows Monday\'s job', (await S.list(page)).includes('Monday Client'));
    ok('Monday (next workday): no Start Job', !(await S.hasStart(page)));
    ok('Monday: no issue/incident/payment/on-my-way buttons', !(await S.hasTlButtons(page)));
    ok('Monday: label says VIEW ONLY', /VIEW ONLY/.test(await S.label(page)), await S.label(page));
    ok('Monday: no clock-in button', await page.evaluate(() => document.getElementById('emp-clock-btn-host').style.display === 'none'));
    ok('Monday is the cap: › is disabled', await S.nextDisabled(page));
    await page.evaluate(() => empSchedNext());
    ok('› again stays on Monday (Tuesday is blocked)', (await S.viewKey(page)) === '2026-12-21');

    // Back-to-today chip is visible and readable on the light theme.
    const chip = await page.evaluate(() => {
      var b = document.getElementById('emp-sched-today-btn'); var cs = getComputedStyle(b);
      return { shown: getComputedStyle(document.getElementById('emp-sched-today-chip')).display !== 'none', color: cs.color, bg: cs.backgroundColor };
    });
    ok('"back to today" chip is shown off today', chip.shown);
    ok('"back to today" chip is not white-on-white', chip.bg !== 'rgba(0, 0, 0, 0)' && chip.bg !== chip.color, JSON.stringify(chip));
    const pill = await page.evaluate(() => { var cs = getComputedStyle(document.getElementById('emp-sched-datebar-label')); return cs.color; });
    ok('date-bar label text is dark (visible on the light theme)', !/255, 255, 255/.test(pill), pill);

    await page.evaluate(() => empSchedPrev());
    ok('‹ from Monday skips the weekend back to Friday', (await S.viewKey(page)) === '2026-12-18');
    await page.evaluate(() => empSchedPrev());
    ok('‹ again goes to Thursday', (await S.viewKey(page)) === '2026-12-17');
    ok('Thursday (past): VIEW ONLY and no Start Job', /VIEW ONLY/.test(await S.label(page)) && !(await S.hasStart(page)));
    await page.evaluate(() => document.getElementById('emp-sched-today-btn').click());
    ok('back to today returns to Friday', (await S.viewKey(page)) === '2026-12-18');

    // Date pill at the top opens the picker; cap grays out after Monday.
    await page.evaluate(() => document.getElementById('portal-date').click());
    await page.waitForTimeout(100);
    const pk = await page.evaluate(() => {
      var ov = document.getElementById('emp-sched-picker-overlay');
      var btns = [...document.querySelectorAll('#emp-sched-picker-grid button')].filter(b => !b.classList.contains('other-month'));
      var day = d => btns.find(b => b.textContent === String(d));
      return { open: ov.classList.contains('active'), d19: !day(19).disabled, d21: !day(21).disabled, d22: day(22).disabled, d31: day(31).disabled, d1: !day(1).disabled };
    });
    ok('tapping the date pill at the top opens the day picker', pk.open);
    ok('picker: past days and Monday are pickable', pk.d1 && pk.d19 && pk.d21, JSON.stringify(pk));
    ok('picker: Tuesday and later are grayed out', pk.d22 && pk.d31, JSON.stringify(pk));
    await page.evaluate(() => empSchedPickerPick('2026-12-22'));
    ok('picking a grayed-out day does nothing', (await S.viewKey(page)) === '2026-12-18');
    await page.evaluate(() => empSchedPickerPick('2026-12-10'));
    ok('picking a past day opens it read-only', (await S.viewKey(page)) === '2026-12-10' && /VIEW ONLY/.test(await S.label(page)));

    // Tighter header + 🏠 on the greeting row.
    const hdr = await page.evaluate(() => {
      var g = document.getElementById('portal-greeting').getBoundingClientRect();
      var h = document.querySelector('#portal-screen .portal-header .portal-home-btn');
      var hb = h && h.getBoundingClientRect();
      return { gTop: g.top, gBottom: g.bottom, inHeader: !!h, hTop: hb && hb.top, hBottom: hb && hb.bottom, shown: h && getComputedStyle(h).display, floating: document.querySelectorAll('#portal-screen > .portal-home-btn').length };
    });
    ok('greeting sits at the top (no leftover manager top-bar gap)', hdr.gTop < 30, 'top=' + hdr.gTop);
    ok('🏠 is in the header row on a sub-page', hdr.inHeader && hdr.shown !== 'none' && hdr.hTop < hdr.gBottom && hdr.hBottom > hdr.gTop, JSON.stringify(hdr));
    ok('no separate floating 🏠 row left in the portal', hdr.floating === 0);
    await page.evaluate(() => portalGoHome());
    ok('🏠 hidden on the home screen', await page.evaluate(() => getComputedStyle(document.querySelector('#portal-screen .portal-header .portal-home-btn')).visibility === 'hidden'));
    // ep02: less clutter -- no team badge / date row under the greeting,
    // ☰ top-left, greeting centered, 🏠 far right and bigger.
    const ep2 = await page.evaluate(() => {
      var g = document.getElementById('portal-greeting'), m = document.querySelector('.ep-menu-btn'), h = document.querySelector('.portal-header .portal-home-btn');
      var gb = g.getBoundingClientRect(), mb = m.getBoundingClientRect(), hb = h.getBoundingClientRect();
      return { teamRowShown: getComputedStyle(document.querySelector('.portal-header .portal-team')).display !== 'none',
               menuLeft: mb.left < gb.left, homeRight: hb.left > gb.right, homeSize: hb.width,
               centered: Math.abs((gb.left + gb.right) / 2 - window.innerWidth / 2) < 4, align: getComputedStyle(g).textAlign };
    });
    ok('no team badge / date row under the greeting', !ep2.teamRowShown);
    ok('☰ is on the left, 🏠 on the far right', ep2.menuLeft && ep2.homeRight, JSON.stringify(ep2));
    ok('greeting is centered on the screen', ep2.centered && ep2.align === 'center', JSON.stringify(ep2));
    ok('🏠 is bigger (at least 50px)', ep2.homeSize >= 50, String(ep2.homeSize));
    await page.evaluate(() => { openEmployeeForms(); });
    await page.waitForTimeout(100);
    await page.evaluate(() => portalGoHome());
    ok('"Forms will be available soon" does not stay on the home screen', await page.evaluate(() => {
      var cs = document.getElementById('tab-forms-comingsoon'); return !cs || getComputedStyle(cs).display === 'none';
    }));
    ok('employee text is bigger (home + schedule scaled up)', await page.evaluate(() => parseFloat(getComputedStyle(document.getElementById('portal-home')).zoom) > 1));
    // ep02 made text 12% bigger, so the grid sits a little lower than in
    // ep01; the icons must still end well above the bottom so a banner
    // under them is visible without scrolling.
    const grid = await page.evaluate(() => document.getElementById('employee-grid').getBoundingClientRect().bottom);
    ok('home icons end above 720px on an 844px phone (room for a banner below)', grid < 720, 'bottom=' + grid);

    // Chat: employee send goes out with auto-detect.
    const sent = await page.evaluate(async () => {
      var got = null;
      window.PentaChatMessages.send = async function (input) { got = input; return {}; };
      window.PentaChatMessages.listThread = async function () { return []; };
      window.PentaChatMessages.markThreadRead = async function () {};
      currentEmployee.uuid = '11111111-1111-1111-1111-111111111111';
      document.getElementById('emp-chat-input').value = 'Hola, llego tarde';
      await sendStaffReplyEmp();
      return got;
    });
    ok('employee chat message is sent with lang auto (her typed language is detected)', sent && sent.lang === 'auto' && sent.langHint === 'en', JSON.stringify(sent));
    ok('no page errors (English run)', errors.length === 0, errors.join(' | '));
    await ctx.close();
  }

  // ── Today with no jobs: button names the next workday ──
  {
    const { ctx, page } = await openPortal(browser, { savedLang: 'en', now: new Date(2026, 11, 25, 10, 0, 0) /* Fri, no jobs */ });
    await page.evaluate(() => showPortalTab('schedule'));
    const t1 = await S.list(page);
    ok('Friday with no jobs: button says "View Monday\'s schedule"', /View Monday's schedule/.test(t1), t1);
    await page.evaluate(() => { var b = [...document.querySelectorAll('#schedule-list button')][0]; b.click(); });
    ok('that button opens Monday', (await S.viewKey(page)) === '2026-12-28');
    await ctx.close();
  }
  {
    const { ctx, page } = await openPortal(browser, { savedLang: 'en', now: new Date(2026, 11, 23, 10, 0, 0) /* Wed, no jobs */ });
    await page.evaluate(() => showPortalTab('schedule'));
    ok('Wednesday with no jobs: button says "View tomorrow\'s schedule"', /View tomorrow's schedule/.test(await S.list(page)));
    await ctx.close();
  }

  // ── Language at login comes from her record ──
  {
    const { ctx, page } = await openPortal(browser, { emp: { lang: 'es' } });
    ok('no saved choice: Staff-form language (es) is used', (await page.evaluate(() => currentLang)) === 'es');
    await ctx.close();
  }
  {
    const { ctx, page } = await openPortal(browser, { emp: { lang: 'en', preferred_language: 'pt' } });
    ok('no saved choice: preferred_language (pt) is used', (await page.evaluate(() => currentLang)) === 'pt');
    await ctx.close();
  }
  {
    const { ctx, page } = await openPortal(browser, { savedLang: 'cv', emp: { lang: 'es' } });
    ok('her own saved choice on this phone wins', (await page.evaluate(() => currentLang)) === 'cv');
    await ctx.close();
  }

  // ── Spanish + Portuguese screens: no leftover English ──
  for (const L of [
    { lang: 'es', expect: { tile: 'Horario', clock: 'Marcar entrada', chat: 'Chat con el gerente', send: 'Enviar al gerente', viewOnly: 'SOLO VER', date: 'vie' } },
    { lang: 'pt', expect: { tile: 'Horário', clock: 'Registrar entrada', chat: 'Chat com o gerente', send: 'Enviar ao gerente', viewOnly: 'SÓ VISUALIZAR', date: 'sex' } }
  ]) {
    const { ctx, page, errors } = await openPortal(browser, { savedLang: L.lang });
    const home = await page.evaluate(() => ({
      tiles: [...document.querySelectorAll('#employee-grid .employee-label')].map(x => x.textContent),
      date: document.getElementById('portal-date').textContent
    }));
    ok(L.lang + ': home icon labels translated', home.tiles[0] === L.expect.tile && !home.tiles.some(x => /^(Schedule|Hours|Forms|Content|Rewards|Learn)$/.test(x)), home.tiles.join(','));
    ok(L.lang + ': date pill in her language', home.date.toLowerCase().includes(L.expect.date), home.date);
    await page.evaluate(() => showPortalTab('schedule'));
    const sch = await page.evaluate(() => document.getElementById('tab-schedule').innerText);
    // ck01: Clock In / Lunch buttons are hidden for now.
    ok(L.lang + ': no Clock In / Lunch button (hidden for now)', !sch.includes(L.expect.clock) && !/Clock|Lunch/.test(sch), sch.slice(0, 200));
    ok(L.lang + ': no English "Today"/"Clock In"/"TODAY\'S JOBS" on the schedule', !/Today|Clock In|TODAY'S JOBS|Tomorrow/.test(sch), sch.slice(0, 300));
    await page.evaluate(() => empSchedNext());
    ok(L.lang + ': VIEW ONLY translated', (await S.label(page)).includes(L.expect.viewOnly), await S.label(page));
    await page.evaluate(() => { window.PentaChatMessages.listThread = async function () { return []; }; showPortalTab('chat'); });
    await page.waitForTimeout(200);
    const chat = await page.evaluate(() => document.getElementById('tab-chat').innerText);
    ok(L.lang + ': chat header + buttons translated', chat.includes(L.expect.chat) && chat.includes(L.expect.send) && !/Send to Manager|No messages yet|Chat with Manager/.test(chat), chat.slice(0, 300));
    ok(L.lang + ': no page errors', errors.length === 0, errors.join(' | '));
    await ctx.close();
  }

  await browser.close();
  console.log(`\n${n} passed, ${bad} failed`);
  process.exit(bad ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
