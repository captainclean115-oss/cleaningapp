// Run with Playwright and Chrome. Never loads the live Penta app or any credentials.
const {chromium}=require('playwright'), assert=require('node:assert/strict');
const stage=require('../tools/morning-stage.cjs');
(async()=>{
 const browser=await chromium.launch();
 try {
  const page=await browser.newPage({viewport:{width:1240,height:900}});
  const errors=[],requests=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',r=>{requests.push(r.request().url());return r.abort();});
  await page.setContent(stage.html());
  const ui=page.locator('#result');
  assert.match(await ui.innerText(),/10 \/ 10/);
  await page.locator('select[name=s3]').selectOption('out');
  assert.match(await ui.innerText(),/Inputs changed/);
  await page.locator('button.go').first().click();
  assert.match(await ui.innerText(),/Review change/);
  await page.locator('[name=l0]').check();
  await page.locator('button.go').first().click();
  assert.match(await ui.innerText(),/Needs coverage/);
  await page.locator('#reset').click();
  await page.locator('[name=c0]').check();
  await page.locator('button.go').first().click();
  assert.match(await ui.innerText(),/\/ 9/);
  await page.setViewportSize({width:375,height:780});
  await page.locator('[name=s3]').selectOption('late');
  await page.locator('[name=a3]').fill('09:15');
  await page.locator('button.go').first().click();
  assert.match(await ui.innerText(),/Visits covered/);
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  assert.deepEqual(errors,[]);assert.deepEqual(requests,[]);
  console.log('Morning preview desktop and mobile passed without network activity');
 } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
