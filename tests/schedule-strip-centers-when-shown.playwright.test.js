// Tom 2026-12-28: Schedule opened on June. The date strip was drawn while
// hidden, so it never centered on today. It must center once it shows.
const fs = require('fs'); const path = require('path'); const assert = require('assert');
const { chromium } = require('playwright');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const s = html.indexOf('function _calCenterStripOnActive('); const e = html.indexOf('\nfunction openCalDatePicker()', s);
assert(s > 0 && e > s, 'helper present');
assert(html.includes("if (strip) _calCenterStripOnActive(strip);"), 'renderCal uses the helper');
(async () => {
  const browser = await chromium.launch(); const page = await browser.newPage({ viewport: { width: 390, height: 800 } });
  let days = ''; for (let i = 0; i < 400; i++) days += '<div class="week-day' + (i === 180 ? ' active' : '') + '" style="flex:0 0 50px;height:40px">' + i + '</div>';
  await page.setContent('<div id="tab" style="display:none"><div id="strip" style="display:flex;overflow-x:auto;width:390px">' + days + '</div></div><script>' + html.slice(s, e) + '</script>');
  await page.evaluate(() => _calCenterStripOnActive(document.getElementById('strip')));
  const hidden = await page.evaluate(() => document.getElementById('strip').scrollLeft);
  await page.evaluate(() => { document.getElementById('tab').style.display = 'block'; });
  await page.waitForTimeout(200);
  const shown = await page.evaluate(() => document.getElementById('strip').scrollLeft);
  console.log('  hidden scrollLeft', hidden, 'after shown', shown);
  assert(hidden === 0, 'nothing to do while hidden');
  const want = await page.evaluate(() => { const st = document.getElementById('strip'), a = st.querySelector('.active'); return a.offsetLeft - st.clientWidth / 2 + a.clientWidth / 2; });
  assert(Math.abs(shown - want) < 2, 'centered on the active day once shown');
  await page.evaluate(() => { const st = document.getElementById('strip'); st.scrollLeft = 0; st.style.width = '391px'; });
  await page.waitForTimeout(200);
  assert(await page.evaluate(() => document.getElementById('strip').scrollLeft) === 0, 'centers only once, never fights Tom scrolling');
  console.log('  ok  strip centers on today once it is shown'); await browser.close();
})().catch((err) => { console.error(err); process.exit(1); });
