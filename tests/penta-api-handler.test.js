// penta-api Edge Function request handling (supabase/functions/penta-api/handler.ts):
// key header, JSON shape, batching up to 25, error codes. The database
// rules themselves are tested in penta-api.pg.test.js.
// Needs deno (skips if missing). All data is made up.
//
// Run with: node tests/penta-api-handler.test.js
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

if (spawnSync('deno', ['--version']).status !== 0) { console.log('  skip: deno not installed'); process.exit(0); }
const ROOT = path.join(__dirname, '..');
const handler = path.join(ROOT, 'supabase/functions/penta-api/handler.ts');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'papi-'));
const script = path.join(dir, 't.ts');
fs.writeFileSync(script, `
import { handle } from ${JSON.stringify('file://' + handler)};
const seen: string[] = [];
const rpc = async (key: string, c: { action: string; args: Record<string, unknown> }) => {
  seen.push(key + ':' + c.action + ':' + JSON.stringify(c.args));
  if (key !== 'pk_good') return { data: null, error: { message: 'Invalid API key' } };
  if (c.action === 'boom') return { data: null, error: { message: 'relation x does not exist' } };
  if (c.action === 'busy') return { data: null, error: { message: 'Too many calls: 120 a minute per key' } };
  return { data: { ok: true, action: c.action }, error: null };
};
const req = (body: unknown, headers: Record<string, string> = { authorization: 'Bearer pk_good' }, method = 'POST') =>
  new Request('https://x/functions/v1/penta-api', { method, headers, body: method === 'POST' ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined });
const out: Record<string, unknown> = {};
async function go(name: string, r: Request) { const res = await handle(r, rpc); out[name] = { status: res.status, body: await res.json() }; }
await go('single', req({ action: 'get_day', date: '2027-01-12' }));
await go('xapikey', req({ action: 'help' }, { 'x-api-key': 'pk_good' }));
await go('nokey', req({ action: 'help' }, {}));
await go('badkey', req({ action: 'help' }, { authorization: 'Bearer pk_bad' }));
await go('get', req(null, { authorization: 'Bearer pk_good' }, 'GET'));
await go('badjson', req('{nope'));
await go('noaction', req({ date: '2027-01-12' }));
await go('weird', req({ action: 'DROP TABLE' }));
await go('batch', req({ calls: [{ action: 'get_day', date: '2027-01-12' }, { action: 'boom' }, { action: 'move_job', job_id: 'j1' }] }));
await go('toomany', req({ calls: Array.from({ length: 26 }, () => ({ action: 'help' })) }));
await go('busy', req({ calls: [{ action: 'help' }, { action: 'busy' }, { action: 'help' }] }));
await go('big', req({ action: 'help', pad: 'x'.repeat(70000) }));
out.seen = seen;
console.log(JSON.stringify(out));
`);
let n = 0, bad = 0;
function ok(label, cond, extra) { if (cond) { n++; console.log('  ok  ' + label); } else { bad++; console.log('  FAIL ' + label + (extra ? ' -- ' + extra : '')); } }
const r = spawnSync('deno', ['run', '--no-check', '--allow-read', script], { encoding: 'utf8', env: { ...process.env, NO_COLOR: '1', DENO_NO_UPDATE_CHECK: '1' } });
fs.rmSync(dir, { recursive: true, force: true });
let o = null;
try { o = JSON.parse(r.stdout.trim().split('\n').pop()); } catch (e) { console.log(r.stdout, r.stderr); process.exit(1); }
const s = (k) => o[k].status, b = (k) => o[k].body;
ok('one action goes through with Bearer key', s('single') === 200 && b('single').ok && b('single').action === 'get_day');
ok('args are passed without "action"', o.seen[0] === 'pk_good:get_day:{"date":"2027-01-12"}', o.seen[0]);
ok('x-api-key header also works', s('xapikey') === 200 && b('xapikey').action === 'help');
ok('no key -> 401', s('nokey') === 401);
ok('wrong key -> 401', s('badkey') === 401 && b('badkey').error === 'Invalid API key');
ok('GET -> 405 with a hint', s('get') === 405 && /Bearer/.test(b('get').error));
ok('bad JSON -> 400', s('badjson') === 400);
ok('missing action -> 400', s('noaction') === 400 && /action/.test(b('noaction').error));
ok('odd action names never reach the database', s('weird') === 400 && !o.seen.some((x) => /DROP/.test(x)));
ok('batch runs in order and keeps going past one failure', s('batch') === 200 && b('batch').results.length === 3 && b('batch').results[2].action === 'move_job' && b('batch').ok === false);
ok('database errors are not shown to the caller', !JSON.stringify(b('batch')).includes('relation x'));
ok('more than 25 calls -> 400', s('toomany') === 400);
ok('rate limit -> 429 and stops the batch', s('busy') === 429 && b('busy').done.length === 1);
ok('very large body -> 413', s('big') === 413);
console.log(n + ' passed, ' + bad + ' failed');
process.exit(bad ? 1 : 0);
