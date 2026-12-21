// Browserbase driver (penta-agents/browserbase.ts) against a real Chrome,
// a fake Browserbase API and a made-up HTTPS login page.
//   * session settings: no recording, no logs, locked to the login domain,
//     5 min limit, API key in X-BB-API-Key, session released at the end
//   * right login -> ok and lands on the dashboard
//   * wrong login -> ok=false, attempted=true, with the page's error
//   * Browserbase down -> attempted=false (doesn't use up the one try)
//   * the browser can't be sent off the login domain
//   * the password never shows up in API calls or output
// Needs deno (skips if missing). All data is made up.
//
// Run with: node tests/maidscore-browserbase.test.js

const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const https = require('https');
const { spawn, execFileSync, spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
let n = 0, bad = 0;
function ok(label, cond, extra) { if (cond) { n++; console.log('  ok  ' + label); } else { bad++; console.log('  FAIL ' + label + (extra ? ' -- ' + extra : '')); } }

if (spawnSync('deno', ['--version']).status !== 0) { console.log('  skip: deno not installed'); process.exit(0); }

const PW = 'Made-Up-Pw-7731';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bbtest-'));

(async () => {
  // Self-signed cert for the fake login page.
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=localhost',
    '-keyout', path.join(tmp, 'k.pem'), '-out', path.join(tmp, 'c.pem')], { stdio: 'ignore' });

  const loginPage = (err) => `<!DOCTYPE html><html><head><title>Sign in</title></head><body>
    <form method="post" action="/login"><input name="UserName" type="text"><input name="Password" type="password">
    <button type="submit">Log in</button></form>${err ? '<div class="validation-summary-errors">Invalid user name or password</div>' : ''}</body></html>`;
  const site = https.createServer({ key: fs.readFileSync(path.join(tmp, 'k.pem')), cert: fs.readFileSync(path.join(tmp, 'c.pem')) }, (req, res) => {
    if (req.method === 'POST' && req.url === '/login') {
      let b = ''; req.on('data', d => b += d); req.on('end', () => {
        const p = new URLSearchParams(b);
        if (p.get('UserName') === 'office-user' && p.get('Password') === PW) { res.writeHead(302, { Location: '/home' }); return res.end(); }
        res.writeHead(200, { 'Content-Type': 'text/html' }); res.end(loginPage(true));
      });
      return;
    }
    if (req.url === '/home') { res.writeHead(200, { 'Content-Type': 'text/html' }); return res.end('<html><head><title>Dashboard</title></head><body>Schedule</body></html>'); }
    res.writeHead(200, { 'Content-Type': 'text/html' }); res.end(loginPage(false));
  });
  await new Promise(r => site.listen(0, '127.0.0.1', r));
  const sitePort = site.address().port;

  // Real Chrome with DevTools on a random port.
  const chrome = spawn('/opt/pw-browsers/chromium', ['--headless=new', '--no-sandbox', '--ignore-certificate-errors',
    '--remote-debugging-port=0', '--user-data-dir=' + path.join(tmp, 'ud'), 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
  const wsUrl = await new Promise((resolve, reject) => {
    let buf = ''; const t = setTimeout(() => reject(new Error('chrome did not start')), 20000);
    chrome.stderr.on('data', d => { buf += d; const m = buf.match(/DevTools listening on (ws:\/\/\S+)/); if (m) { clearTimeout(t); resolve(m[1]); } });
  });

  // Fake Browserbase API.
  const calls = [];
  const api = http.createServer((req, res) => {
    let b = ''; req.on('data', d => b += d); req.on('end', () => {
      calls.push({ method: req.method, url: req.url, key: req.headers['x-bb-api-key'], body: b });
      res.setHeader('Content-Type', 'application/json');
      if (req.method === 'POST' && req.url === '/v1/sessions') return res.end(JSON.stringify({ id: 'sess-1', connectUrl: wsUrl, status: 'RUNNING' }));
      if (req.method === 'POST' && req.url === '/v1/sessions/sess-1') return res.end(JSON.stringify({ id: 'sess-1', status: 'COMPLETED' }));
      res.statusCode = 404; res.end('{}');
    });
  });
  await new Promise(r => api.listen(0, '127.0.0.1', r));
  const apiBase = 'http://127.0.0.1:' + api.address().port;

  const drv = 'file://' + path.join(ROOT, 'supabase/functions/penta-agents/browserbase.ts');
  const script = path.join(tmp, 'run.ts');
  fs.writeFileSync(script, `
import { BrowserbaseDriver } from ${JSON.stringify(drv)};
const [apiBase, loginUrl, pw] = Deno.args;
const out: Record<string, unknown> = {};
let d = new BrowserbaseDriver("test-key-123", "proj-1", apiBase);
out.good = await d.login(loginUrl, "office-user", pw);
const page = await d.run("read_page", {});
out.title = String((page.content[0] as { text: string }).text).split("\\n")[0];
out.offsite = await d.run("navigate", { url: "https://example.com/" });
await d.close();
d = new BrowserbaseDriver("test-key-123", "proj-1", apiBase);
out.bad = await d.login(loginUrl, "office-user", "not-the-password");
await d.close();
d = new BrowserbaseDriver("test-key-123", null, "http://127.0.0.1:1");
out.down = await d.login(loginUrl, "office-user", pw);
await d.close();
console.log(JSON.stringify(out));
`);
  const loginUrl = `https://localhost:${sitePort}/login`;
  const run = await new Promise((resolve) => {
    const p = spawn('deno', ['run', '--no-check', '--allow-net', '--allow-read', '--allow-env', script, apiBase, loginUrl, PW], { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, NO_COLOR: '1', DENO_NO_UPDATE_CHECK: '1', HTTPS_PROXY: '', HTTP_PROXY: '', https_proxy: '', http_proxy: '' } });
    let so = '', se = ''; p.stdout.on('data', d => so += d); p.stderr.on('data', d => se += d);
    const t = setTimeout(() => p.kill('SIGKILL'), 150000);
    p.on('close', (code) => { clearTimeout(t); resolve({ code, so, se }); });
  });
  let out = {};
  try { out = JSON.parse(run.so.trim().split('\n').pop()); } catch (e) { console.log(run.so, run.se); }

  const create = calls.find(c => c.url === '/v1/sessions');
  const body = create ? JSON.parse(create.body) : {};
  const bs = body.browserSettings || {};
  ok('creates a session with the API key header', create && create.key === 'test-key-123', JSON.stringify(create && create.key));
  ok('session recording is off', bs.recordSession === false);
  ok('session logging is off', bs.logSession === false);
  ok('browser locked to the login domain', JSON.stringify(bs.allowedDomains) === '["localhost"]', JSON.stringify(bs.allowedDomains));
  ok('session ends by itself after 5 minutes', body.timeout === 300 && body.keepAlive === false, JSON.stringify(body));
  ok('sends the project id', body.projectId === 'proj-1');
  ok('right login works', out.good && out.good.ok === true, JSON.stringify(out.good));
  ok('lands on the page after the login', out.title === 'Dashboard', out.title);
  ok('cannot send the browser to another site', out.offsite && out.offsite.isError && /Blocked/.test(JSON.stringify(out.offsite)), JSON.stringify(out.offsite));
  ok('wrong login: fails and counts as a try, with the page\'s message', out.bad && out.bad.ok === false && out.bad.attempted !== false && /Invalid user name or password/.test(out.bad.error || ''), JSON.stringify(out.bad));
  ok('Browserbase down: fails without using up the try', out.down && out.down.ok === false && out.down.attempted === false, JSON.stringify(out.down));
  const releases = calls.filter(c => c.url === '/v1/sessions/sess-1');
  ok('every session is released at the end', releases.length === 2 && releases.every(r => JSON.parse(r.body).status === 'REQUEST_RELEASE'), JSON.stringify(releases.map(r => r.body)));
  const everything = JSON.stringify(calls) + run.so + run.se;
  ok('password never appears in API calls or output', everything.indexOf(PW) < 0);
  ok('driver script finished cleanly', run.code === 0, run.se.slice(-400));

  chrome.kill('SIGKILL'); site.close(); api.close();
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) {}
  console.log(`\n${n} passed, ${bad} failed`);
  process.exit(bad ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
