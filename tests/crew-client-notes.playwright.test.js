// cn01: employee job card -- the client's regular notes are in "Tap for
// client details" (or "No special notes"), a note for this clean is a
// yellow box under the address (not repeated in the drop-down), and the
// "Upcoming cleans" list is gone.
//
// Run with: node tests/crew-client-notes.playwright.test.js

const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const ROOT = path.join(__dirname, '..');
let n = 0, bad = 0;
function ok(label, cond, extra) { if (cond) { n++; console.log('  ok  ' + label); } else { bad++; console.log('  FAIL ' + label + (extra ? ' -- ' + extra : '')); } }

const FRIDAY = new Date(2026, 11, 18, 10, 0, 0);
const JOBS = [
  { id: 'j1', date: '2026-12-18', time: '09:00', team: 'B1', clientId: 'c1', clientName: 'Sample, Alice', addr: '1 Test Lane', notes: 'Use the side door today <b>only</b>' },
  { id: 'j2', date: '2026-12-18', time: '11:00', team: 'B1', clientId: 'c2', clientName: 'Example, Bob', addr: '2 Demo Road' }
];

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.clock.setFixedTime(FRIDAY);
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
  await page.evaluate(jobs => { localStorage.setItem('cleanco_jobs', JSON.stringify(jobs)); localStorage.setItem('penta_portal_lang', 'en'); }, JOBS);
  await page.waitForTimeout(1500);
  await page.evaluate(() => {
    if (window.PentaJobs) window.PentaJobs.isReady = function () { return false; };
    window.getEmployeeTeam = function () { return 'B1'; };
    var real = PentaClients.getClient;
    PentaClients.getClient = function (id) {
      if (id === 'c1') return { id: 'c1', notes: 'Leave the porch light on\n\nFrom client file (Dec 10, 2026):\nRooms: Plan room list: 3 bedrooms, 2 baths, living, kitchen, dining. Skip the office\n• Do NOT move the vases; wipe the mirrors <i>well</i>\n• WASH ALL THE FLOORS\n• Not home likely\n• pet', last: 'Dec 4', next: 'Dec 18', fc: 'RMS - EOW' };
      if (id === 'c2') return { id: 'c2', notes: '', last: 'Dec 4', next: 'Dec 18', fc: 'RMS - EOW' };
      return real ? real(id) : null;
    };
    window.buildSchedule = function () { return [{ label: 'Fri, Jan 1', rel: 'in 2 weeks' }]; };
    appUnlockEmployee({ id: 'e1', name: 'Maria Lopez', team: 'B1', position: 'team_member' });
    document.documentElement.classList.remove('pre-auth');
    var l = document.getElementById('penta-login-screen'); if (l) l.style.display = 'none';
    showPortalTab('schedule');
  });
  await page.waitForTimeout(400);

  const r = await page.evaluate(() => {
    var cards = [...document.querySelectorAll('#schedule-list .job-item')];
    var c1 = cards[0], c2 = cards[1];
    var top1 = document.getElementById('pcn-top-j1');
    var det1 = document.getElementById('job-detail-j1'), det2 = document.getElementById('job-detail-j2');
    var addr = c1.querySelector('.job-addr');
    return {
      count: cards.length,
      todayNoteText: top1 && top1.textContent,
      todayNoteBelowAddr: !!(top1 && addr && top1.getBoundingClientRect().top > addr.getBoundingClientRect().top),
      todayNoteOutsideDropdown: !!(top1 && !det1.contains(top1)),
      todayNoteYellow: top1 && getComputedStyle(top1.parentElement).backgroundColor,
      dropdownHasRegular: det1.innerText.includes('Do NOT move the vases') && det1.innerText.includes('Leave the porch light on'),
      rooms: [...det1.querySelectorAll('.cn-room')].map(x => x.textContent),
      bullets: [...det1.querySelectorAll('.cn-list li')].map(x => (x.classList.contains('cn-imp') ? 'RED ' : '') + x.textContent),
      redColor: (function () { var li = det1.querySelector('.cn-list li.cn-imp'); return li && getComputedStyle(li).color; })(),
      roomBox: (function () { var b = det1.querySelector('.cn-room'); return b && getComputedStyle(b).borderTopStyle; })(),
      dropdownRepeatsToday: det1.innerText.includes('Use the side door'),
      dropdownUpcoming: /Upcoming|in 2 weeks|Fri, Jan 1/.test(det1.innerText + det2.innerText),
      noNotes: det2.innerText.includes('No special notes'),
      grayTopCopy: !!document.getElementById('pn-top-j1'),
      htmlEscaped: !c1.querySelector('#pcn-top-j1 b')
    };
  });
  ok('both jobs render', r.count === 2, JSON.stringify(r));
  ok('note for this clean shows under the address', r.todayNoteBelowAddr && /side door/.test(r.todayNoteText || ''), JSON.stringify(r));
  ok('note for this clean is NOT inside the drop-down', r.todayNoteOutsideDropdown && !r.dropdownRepeatsToday);
  ok('note for this clean is in a yellow box', r.todayNoteYellow === 'rgb(254, 243, 199)', r.todayNoteYellow);
  ok('drop-down shows the client\'s regular notes', r.dropdownHasRegular);
  ok('rooms each get their own box', JSON.stringify(r.rooms) === '["3 Bedrooms","2 Bathrooms","Living room","Kitchen","Dining room"]' && r.roomBox === 'solid', JSON.stringify(r.rooms));
  ok('notes are bullet points, one instruction each', JSON.stringify(r.bullets) === JSON.stringify(['Leave the porch light on', 'RED Skip the office', 'RED Do NOT move the vases', 'Wipe the mirrors <i>well</i>', 'RED Wash all the floors']), JSON.stringify(r.bullets));
  ok('important notes are red', r.redColor === 'rgb(220, 38, 38)', r.redColor);
  ok('"Not home likely" and "pet" clutter is hidden', !r.bullets.some(b => /Not home likely|^pet$/i.test(b)));
  ok('client with no notes says "No special notes"', r.noNotes);
  ok('"Upcoming cleans" list is gone', !r.dropdownUpcoming);
  ok('regular notes are not repeated under the address', !r.grayTopCopy);
  ok('note text is shown as text (no HTML from notes)', r.htmlEscaped);
  // Spanish: same layout, translated words, room boxes in Spanish.
  const es = await page.evaluate(() => {
    var en = 'From client file (Dec 10, 2026):\nRooms: Plan room list: 3 bedrooms, kitchen, living. Skip the office\n• Do NOT move the vases; wipe the mirrors\n• Not home likely';
    var tr = 'Del archivo del cliente (10 dic 2026):\nHabitaciones: Lista: 3 recámaras, cocina, sala. Saltar la oficina\n• NO mover los jarrones; limpiar los espejos\n• Probablemente no está en casa';
    var d = document.createElement('div'); d.innerHTML = _fmtClientNotesHtml(en, tr, 'es');
    return { rooms: [...d.querySelectorAll('.cn-room')].map(x => x.textContent), bullets: [...d.querySelectorAll('li')].map(x => (x.className ? 'RED ' : '') + x.textContent), h: d.innerText };
  });
  ok('Spanish: room boxes in Spanish', JSON.stringify(es.rooms) === '["3 Recámaras","Sala","Cocina"]', JSON.stringify(es.rooms));
  ok('Spanish: translated bullets, red kept, clutter hidden', JSON.stringify(es.bullets) === JSON.stringify(['RED Saltar la oficina', 'RED NO mover los jarrones', 'Limpiar los espejos']) && /Habitaciones/.test(es.h), JSON.stringify(es.bullets));
  ok('no page errors', errors.length === 0, errors.join(' | '));

  await browser.close();
  console.log(`\n${n} passed, ${bad} failed`);
  process.exit(bad ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
