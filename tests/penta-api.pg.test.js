// Migration 152 (Penta API keys) on a real local Postgres.
//   * owner-only keys, stored as a hash, shown once, scopes, turn off
//   * every action Grokbot can take: read, move/cancel/restore/add/edit
//     cleans, edit/add clients and notes, day teams and who is out
//   * one company never sees or changes another's data
//   * key / alarm / gate codes never returned and refused on the way in
//   * changes made with a key are not echoed back to the Grokbot webhook
//   * every call logged, 120 a minute per key
// All data is made up. Skips if Postgres 16 isn't installed here.
//
// Run with: node tests/penta-api.pg.test.js

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const BIN = '/usr/lib/postgresql/16/bin';
if (!fs.existsSync(path.join(BIN, 'postgres'))) { console.log('  skip: postgres 16 not installed'); process.exit(0); }

const ROOT = path.join(__dirname, '..');
let n = 0, bad = 0;
function ok(label, cond, extra) { if (cond) { n++; console.log('  ok  ' + label); } else { bad++; console.log('  FAIL ' + label + (extra ? ' -- ' + extra : '')); } }

const asRoot = process.getuid && process.getuid() === 0;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'apipg-'));
fs.chmodSync(dir, 0o777);
const data = path.join(dir, 'data');
const port = String(20000 + Math.floor(Math.random() * 20000));
function run(cmd, args, opts) {
  const full = asRoot ? ['runuser', ['-u', 'postgres', '--', cmd, ...args]] : [cmd, args];
  return spawnSync(full[0], full[1], Object.assign({ encoding: 'utf8' }, opts || {}));
}
let r = run(path.join(BIN, 'initdb'), ['-D', data, '-A', 'trust', '-U', 'postgres']);
if (r.status !== 0) { console.error(r.stderr); process.exit(1); }
r = run(path.join(BIN, 'pg_ctl'), ['-D', data, '-o', `-p ${port} -k ${dir} -c listen_addresses=''`, '-l', path.join(dir, 'log'), '-w', 'start']);
if (r.status !== 0) { console.error(r.stderr, fs.existsSync(path.join(dir, 'log')) ? fs.readFileSync(path.join(dir, 'log'), 'utf8') : ''); process.exit(1); }
function stop() { run(path.join(BIN, 'pg_ctl'), ['-D', data, '-m', 'immediate', 'stop']); try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) {} }

function psql(sql) {
  const f = path.join(dir, 'q' + Math.random().toString(36).slice(2) + '.sql');
  fs.writeFileSync(f, sql); fs.chmodSync(f, 0o644);
  const res = spawnSync('psql', ['-h', dir, '-p', port, '-U', 'postgres', '-d', 'postgres', '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', '-f', f], { encoding: 'utf8' });
  return { out: (res.stdout || '').trim(), err: (res.stderr || '').trim(), code: res.status };
}
const BID = '11111111-1111-4111-8111-111111111111';
const BID2 = '22222222-2222-4222-8222-222222222222';
const TOM_AUTH = 'aaaaaaaa-0000-4000-8000-000000000001';
const MGR_AUTH = 'aaaaaaaa-0000-4000-8000-000000000002';
const CREW_AUTH = 'aaaaaaaa-0000-4000-8000-000000000003';
const who = (auth) => `SET request.jwt.claim.role = 'authenticated'; SET request.jwt.claim.sub = '${auth}';\n`;
const asTom = (sql) => psql(who(TOM_AUTH) + sql);
const q = (sql) => psql(sql);
const json = (sql) => { const x = q(sql); try { return JSON.parse(x.out || 'null'); } catch (e) { return { _err: x.err || x.out }; } };
const settle = () => q(`UPDATE grokbot_outbox SET send_after = now() - interval '1 second' WHERE status IN ('pending','retry');`);
const payloadFor = (kind, ref) => json(`SELECT grokbot_build_payload(id) FROM grokbot_outbox WHERE kind='${kind}' AND ref='${ref}' AND status='pending';`);
const count = (where) => Number(q(`SELECT count(*) FROM grokbot_outbox WHERE ${where || 'true'};`).out);

try {
  // ── Supabase stand-ins + the tables the migration uses ──
  let s = q(`
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE SCHEMA auth;
CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.role', true), '') $$;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
CREATE SCHEMA vault;
CREATE TABLE vault.secrets (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), secret text, name text, description text);
CREATE VIEW vault.decrypted_secrets AS SELECT id, secret AS decrypted_secret, name FROM vault.secrets;
CREATE FUNCTION vault.create_secret(s text, n text, d text) RETURNS uuid LANGUAGE sql AS $$ INSERT INTO vault.secrets (secret, name, description) VALUES (s, n, d) RETURNING id $$;
CREATE FUNCTION vault.update_secret(i uuid, s text) RETURNS void LANGUAGE sql AS $$ UPDATE vault.secrets SET secret = s WHERE id = i $$;
CREATE SCHEMA net;
CREATE TABLE net.sent (id bigserial PRIMARY KEY, url text, body jsonb, headers jsonb);
CREATE TABLE net._http_response (id bigint PRIMARY KEY, status_code int, content text, error_msg text, timed_out boolean, created timestamptz DEFAULT now());
CREATE FUNCTION net.http_post(url text, body jsonb DEFAULT '{}', params jsonb DEFAULT '{}', headers jsonb DEFAULT '{}', timeout_milliseconds int DEFAULT 5000)
  RETURNS bigint LANGUAGE sql AS $$ INSERT INTO net.sent (url, body, headers) VALUES (url, body, headers) RETURNING id $$;
CREATE SCHEMA cron;
CREATE TABLE cron.job (jobid bigserial PRIMARY KEY, jobname text, schedule text, command text);
CREATE FUNCTION cron.schedule(n text, s text, c text) RETURNS bigint LANGUAGE sql AS $$ INSERT INTO cron.job (jobname, schedule, command) VALUES (n, s, c) RETURNING jobid $$;
CREATE FUNCTION cron.unschedule(i bigint) RETURNS boolean LANGUAGE sql AS $$ DELETE FROM cron.job WHERE jobid = i RETURNING true $$;

CREATE TABLE businesses (id uuid PRIMARY KEY, name text, timezone text DEFAULT 'America/New_York', plan text DEFAULT 'maids');
CREATE TABLE users (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), business_id uuid, auth_user_id uuid, first_name text, last_name text, role text, deleted_at timestamptz);
CREATE TABLE teams (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), business_id uuid, name text, display_order int, deleted_at timestamptz);
CREATE TABLE employees (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), business_id uuid, first_name text, last_name text, status text DEFAULT 'active', deleted_at timestamptz);
CREATE TABLE clients (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), business_id uuid, external_id text, first_name text, last_name text,
  address text, city text, state text, zip_code text, phone text, additional_phones text[], email text, frequency text, frequency_days int,
  preferred_day text, preferred_time text, preferred_time_window text, current_price numeric, package text, sqft int, bedrooms smallint,
  bathrooms numeric, property_type text, pet_info text, parking_instructions text, preferred_team_id uuid, status text, active boolean DEFAULT true,
  pause_start date, pause_end date, pause_reason text, notes text, deleted_at timestamptz, cancellation_reason text,
  key_code text, gate_code text, lat double precision, lng double precision, balance numeric, updated_at timestamptz DEFAULT now());
CREATE TABLE jobs (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), business_id uuid, client_id text, date date, time text, end_time text,
  team text, status text DEFAULT 'scheduled', price numeric, duration_minutes int, notes text, cancel_reason text, cancellation_type text,
  actual_start_at timestamptz, updated_at timestamptz DEFAULT now(), cancelled_at timestamptz, cancelled_by uuid, projection_source text DEFAULT 'manual');
CREATE TABLE daily_assignments (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), business_id uuid, date date, team text, employee_id uuid,
  deleted_at timestamptz, status_type text, notes text);
-- production had an old, empty, unused api_keys table before 152 (153 replaces it)
CREATE TABLE api_keys (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), business_id uuid, key_name text, key_hash text, scopes text[],
  created_by_user_id uuid, last_used_at timestamptz, revoked_at timestamptz, expires_at timestamptz, created_at timestamptz DEFAULT now());
CREATE UNIQUE INDEX da_one ON daily_assignments (business_id, date, employee_id) WHERE deleted_at IS NULL;
CREATE TABLE agent_alerts (id bigserial, business_id uuid, kind text, title text, body text, dedupe_key text);
CREATE FUNCTION agent_raise_alert(p_business_id uuid, p_agent text, p_severity text, p_kind text, p_title text, p_body text, p_dedupe_key text)
  RETURNS void LANGUAGE sql AS $$ INSERT INTO agent_alerts (business_id, kind, title, body, dedupe_key) VALUES (p_business_id, p_kind, p_title, p_body, p_dedupe_key) $$;
CREATE FUNCTION agent_caller_role(p_business_id uuid) RETURNS text LANGUAGE sql STABLE SECURITY DEFINER AS $$
  SELECT u.role::text FROM users u WHERE u.auth_user_id = auth.uid() AND u.business_id = p_business_id AND u.deleted_at IS NULL LIMIT 1 $$;
CREATE FUNCTION agent_caller_user_id(p_business_id uuid) RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER AS $$
  SELECT u.id FROM users u WHERE u.auth_user_id = auth.uid() AND u.business_id = p_business_id AND u.deleted_at IS NULL LIMIT 1 $$;
-- stand-ins for the bulk writers that must never be sent
CREATE FUNCTION import_maids_jobs_batch() RETURNS void LANGUAGE sql AS $$ UPDATE jobs SET time = '07:00' WHERE client_id = 'C100' $$;
CREATE FUNCTION project_recurring_jobs_for_business() RETURNS void LANGUAGE sql AS $$ INSERT INTO jobs (business_id, client_id, date, time, team) VALUES ('${BID}', 'C100', current_date + 40, '09:00', 'B1') $$;

INSERT INTO businesses VALUES ('${BID}', 'Made Up Maids', 'America/New_York', 'maids');
INSERT INTO businesses VALUES ('${BID2}', 'Other Co', 'America/New_York', 'maids');
INSERT INTO users (business_id, auth_user_id, first_name, last_name, role) VALUES
  ('${BID}', '${TOM_AUTH}', 'Pat', 'Owner', 'owner'), ('${BID}', '${MGR_AUTH}', 'Max', 'Manager', 'manager');
INSERT INTO teams (business_id, name, display_order) VALUES ('${BID}', 'B1', 1), ('${BID}', 'S3', 5), ('${BID2}', 'Z9', 1);
INSERT INTO clients (business_id, external_id, first_name, last_name, address, city, state, zip_code, phone, current_price, notes, key_code, gate_code, status)
  VALUES ('${BID}', '1080001', 'Jane', 'Sample', '12 Fake St', 'Testville', 'MA', '01000', '(508) 555-0100', 150, 'Use side door', 'KEY-9999', 'GATE-8888', 'active'),
         ('${BID2}', '7770001', 'Olga', 'Other', '1 Elsewhere Rd', 'Far', 'MA', '02000', '5085559999', 90, null, null, null, 'active');
INSERT INTO jobs (business_id, client_id, date, time, end_time, team, price) VALUES ('${BID}', '1080001', '2027-01-12', '09:00', '11:00', 'B1', 150);
INSERT INTO jobs (business_id, client_id, date, time, team, price) VALUES ('${BID2}', '7770001', '2027-01-12', '09:00', 'Z9', 90);
INSERT INTO employees (business_id, first_name, last_name) VALUES ('${BID}', 'Ana', 'Alpha'), ('${BID}', 'Bea', 'Beta'), ('${BID}', 'Bea', 'Beta'), ('${BID2}', 'Zed', 'Zulu');
`);
  ok('stand-ins load', s.code === 0, s.err);
  for (const m of ['150_grokbot_webhook', '151_grokbot_key']) { s = q(fs.readFileSync(path.join(ROOT, 'migrations/' + m + '.sql'), 'utf8')); ok(m + ' applies', s.code === 0, s.err); }
  s = q(fs.readFileSync(path.join(ROOT, 'migrations/152_penta_api_keys.sql'), 'utf8'));
  ok('migration 152 applies', s.code === 0, s.err);
  s = q(fs.readFileSync(path.join(ROOT, 'migrations/152_penta_api_keys.sql'), 'utf8'));
  ok('migration 152 can run twice', s.code === 0 && q(`SELECT count(*) FROM cron.job WHERE jobname='api-key-log-trim';`).out === '1', s.err);
  ok('152 alone leaves the old api_keys table in place (as production did)', q(`SELECT count(*) FROM information_schema.columns WHERE table_name='api_keys' AND column_name='key_name';`).out === '1');
  s = q(fs.readFileSync(path.join(ROOT, 'migrations/153_api_keys_replace_unused.sql'), 'utf8'));
  ok('migration 153 replaces the empty old table', s.code === 0 && q(`SELECT count(*) FROM information_schema.columns WHERE table_name='api_keys' AND column_name IN ('name','key_hint','active');`).out === '3', s.err);
  s = q(fs.readFileSync(path.join(ROOT, 'migrations/153_api_keys_replace_unused.sql'), 'utf8'));
  ok('migration 153 can run twice', s.code === 0, s.err);
  // Grokbot webhook on, so we can prove key changes are not echoed back.
  asTom(`SELECT set_grokbot_webhook('${BID}', 'https://hooks.example.com/abc123');`);

  // ── owner tools ──
  let e = psql(who(MGR_AUTH) + `SELECT create_api_key('${BID}', 'Grokbot', ARRAY['read']);`);
  ok('a manager cannot make a key', e.code !== 0 && /Only the owner/.test(e.err), e.err);
  e = asTom(`SELECT create_api_key('${BID}', 'Grokbot', ARRAY['read','delete_everything']);`);
  ok('unknown scopes are refused', e.code !== 0 && /read, jobs, clients, teams/.test(e.err), e.err);
  const made = JSON.parse(asTom(`SELECT create_api_key('${BID}', 'Grokbot', ARRAY['read','jobs','clients','teams']);`).out);
  const KEY = made.key;
  ok('the owner gets a key once', /^pk_[0-9a-f]{48}$/.test(KEY), JSON.stringify(made));
  ok('only a hash is stored, never the key', q(`SELECT count(*) FROM api_keys WHERE key_hash = '${KEY}' OR key_hint = '${KEY}';`).out === '0'
     && q(`SELECT key_hash = encode(digest('${KEY}', 'sha256'), 'hex') FROM api_keys WHERE id = '${made.id}';`).out === 't');
  const RO = JSON.parse(asTom(`SELECT create_api_key('${BID}', 'Read only', ARRAY['read']);`).out).key;
  const OTHER = (q(`INSERT INTO api_keys (business_id, name, key_hash, key_hint, scopes) VALUES ('${BID2}', 'x', api_hash('pk_other'), '...ther', ARRAY['read','jobs']);`), 'pk_other');

  const call = (key, action, args) => { const x = q(`SELECT penta_api_call(${key === null ? 'NULL' : "'" + key + "'"}, '${action}', $j$${JSON.stringify(args || {})}$j$::jsonb);`);
    if (x.code !== 0) return { _err: x.err }; try { return JSON.parse(x.out); } catch (err) { return { _err: x.out }; } };
  const JOB = q(`SELECT id FROM jobs WHERE business_id='${BID}' LIMIT 1;`).out;
  const OJOB = q(`SELECT id FROM jobs WHERE business_id='${BID2}' LIMIT 1;`).out;

  // ── keys ──
  ok('a wrong key is refused', /Invalid API key/.test(call('pk_nope', 'help')._err || ''));
  ok('no key is refused', /Invalid API key/.test(call('', 'help')._err || ''));
  ok('anon / signed-in people cannot call it directly', /permission denied/.test(psql(`SET ROLE authenticated; SELECT penta_api_call('${KEY}', 'help', '{}');`).err));
  let r2 = call(KEY, 'help');
  ok('help lists the actions', r2.ok && r2.actions && r2.actions.move_job && r2.scopes.length === 4, JSON.stringify(r2));
  ok('unknown action is a clear error', /Unknown action/.test(call(KEY, 'drop_tables').error || ''));
  r2 = call(RO, 'move_job', { job_id: JOB, time: '10:00' });
  ok('a read-only key cannot move cleans', r2.ok === false && /not allowed/.test(r2.error), JSON.stringify(r2));

  // ── read ──
  r2 = call(KEY, 'get_day', { date: '2027-01-12' });
  ok('get_day: only this company\'s cleans', r2.ok && r2.cleans.length === 1 && r2.cleans[0].customer.name === 'Jane Sample', JSON.stringify(r2));
  ok('get_day: arrival window and address included', r2.cleans[0].arrival_window && /12 Fake St/.test(r2.cleans[0].customer.full_address));
  ok('bad date is a clear error', /2027-01-15/.test(call(KEY, 'get_day', { date: 'tuesday' }).error || ''));
  r2 = call(KEY, 'find_clients', { query: '508 555 0100' });
  ok('find_clients by phone', r2.ok && r2.clients.length === 1 && r2.clients[0].customer_number === '1080001', JSON.stringify(r2));
  ok('find_clients never shows another company', call(KEY, 'find_clients', { query: 'Olga' }).clients.length === 0);
  r2 = call(KEY, 'get_client', { customer_number: '1080001' });
  const txt = JSON.stringify(r2);
  ok('get_client: profile + upcoming cleans', r2.ok && r2.client.name === 'Jane Sample' && Array.isArray(r2.upcoming_cleans), txt);
  ok('key and gate codes are never returned', !/KEY-9999|GATE-8888|key_code|gate_code/.test(txt) && !/KEY-9999|GATE-8888/.test(JSON.stringify(call(KEY, 'get_day', { date: '2027-01-12' }))));
  ok('get_job cannot read another company\'s clean', /not found/.test(call(KEY, 'get_job', { job_id: OJOB }).error || ''));

  // ── jobs ──
  r2 = call(KEY, 'move_job', { job_id: JOB, date: '2027-01-13', time: '10:30 AM', team: 's3' });
  ok('move_job: date, time, team', r2.ok && r2.clean.date === '2027-01-13' && r2.clean.time === '10:30' && r2.clean.team === 'S3', JSON.stringify(r2));
  ok('move_job: end time moves with it', q(`SELECT end_time FROM jobs WHERE id='${JOB}';`).out === '12:30');
  ok('move_job: before is reported', r2.before && r2.before.time === '09:00');
  r2 = call(KEY, 'move_job', { job_id: JOB, team: 'Q7' });
  ok('unknown team is refused and lists teams', r2.ok === false && /B1, S3/.test(r2.error) && !/Z9/.test(r2.error), JSON.stringify(r2));
  ok('bad time is refused', /time/.test(call(KEY, 'move_job', { job_id: JOB, time: '25:00' }).error || ''));
  ok('cannot move another company\'s clean', /not found/.test(call(KEY, 'move_job', { job_id: OJOB, time: '10:00' }).error || '')
     && q(`SELECT time FROM jobs WHERE id='${OJOB}';`).out === '09:00');
  r2 = call(KEY, 'cancel_job', { job_id: JOB, reason: 'Client away' });
  ok('cancel_job', r2.ok && q(`SELECT status || '|' || cancel_reason || '|' || cancellation_type FROM jobs WHERE id='${JOB}';`).out === 'cancelled|Client away|client_initiated', JSON.stringify(r2));
  ok('cancelled clean cannot be moved', /Only a scheduled/.test(call(KEY, 'move_job', { job_id: JOB, time: '11:00' }).error || ''));
  r2 = call(KEY, 'restore_job', { job_id: JOB });
  ok('restore_job', r2.ok && q(`SELECT status || '|' || coalesce(cancel_reason,'-') FROM jobs WHERE id='${JOB}';`).out === 'scheduled|-');
  r2 = call(KEY, 'add_job', { customer_number: '1080001', date: '2027-01-20', time: '13:00', team: 'B1', duration_minutes: 120 });
  ok('add_job uses the client price and sets the end time', r2.ok && r2.clean.price === 150 && r2.clean.end_time === '15:00', JSON.stringify(r2));
  ok('add_job refuses a duplicate', /already has a clean/.test(call(KEY, 'add_job', { customer_number: '1080001', date: '2027-01-20', time: '1:00 PM' }).error || ''));
  r2 = call(KEY, 'update_job', { job_id: JOB, price: '165.50', notes: 'Bring ladder' });
  ok('update_job: price and notes', r2.ok && q(`SELECT price || '|' || notes FROM jobs WHERE id='${JOB}';`).out === '165.50|Bring ladder', JSON.stringify(r2));
  ok('update_job refuses a code in notes', /code/.test(call(KEY, 'update_job', { job_id: JOB, notes: 'alarm code 4455' }).error || ''));

  // ── clients ──
  r2 = call(KEY, 'update_client', { customer_number: '1080001', fields: { phone: '5085550111', current_price: 160, preferred_day: 'Tuesday' } });
  ok('update_client', r2.ok && r2.client.phone === '5085550111' && r2.client.price === 160, JSON.stringify(r2));
  r2 = call(KEY, 'update_client', { customer_number: '1080001', fields: { key_code: '1234' } });
  ok('key codes are refused', r2.ok === false && /never stored/.test(r2.error) && q(`SELECT key_code FROM clients WHERE external_id='1080001';`).out === 'KEY-9999');
  r2 = call(KEY, 'update_client', { customer_number: '1080001', fields: { balance: 0 } });
  ok('locked fields are refused', r2.ok === false && /locked/.test(r2.error));
  r2 = call(KEY, 'update_client', { customer_number: '1080001', fields: { phone: '1', current_price: 'lots' } });
  ok('a bad value changes nothing', r2.ok === false && q(`SELECT phone FROM clients WHERE external_id='1080001';`).out === '5085550111', JSON.stringify(r2));
  r2 = call(KEY, 'add_client_note', { customer_number: '1080001', note: 'Prefers morning' });
  ok('add_client_note appends with a date', r2.ok && /Use side door\n\[[A-Z][a-z]{2} \d{2}\] Prefers morning/.test(q(`SELECT notes FROM clients WHERE external_id='1080001';`).out));
  ok('a note with a code is refused', /code/.test(call(KEY, 'add_client_note', { customer_number: '1080001', note: 'Lockbox code is 7788' }).error || ''));
  r2 = call(KEY, 'add_client', { customer_number: '1099999', fields: { first_name: 'New', last_name: 'Person', address: '9 Test Ln', current_price: 120 } });
  ok('add_client', r2.ok && r2.client.name === 'New Person' && r2.client.customer_number === '1099999', JSON.stringify(r2));
  ok('add_client refuses a customer number already used', /already in Penta/.test(call(KEY, 'add_client', { customer_number: '1099999', fields: { first_name: 'X' } }).error || ''));
  r2 = call(KEY, 'add_client', { customer_number: '1099998', fields: { first_name: 'Bad', current_price: 'x' } });
  ok('a failed add_client leaves nothing behind', r2.ok === false && q(`SELECT count(*) FROM clients WHERE external_id='1099998';`).out === '0');

  // ── teams ──
  r2 = call(KEY, 'set_team', { date: '2027-01-13', employee: 'ana alpha', team: 'B1' });
  ok('set_team by name', r2.ok && r2.teams.B1 && r2.teams.B1[0].name === 'Ana Alpha', JSON.stringify(r2));
  r2 = call(KEY, 'set_team', { date: '2027-01-13', employee: 'Ana Alpha', team: 'S3' });
  ok('set_team again moves her (one row a day)', r2.ok && !r2.teams.B1 && r2.teams.S3.length === 1
     && q(`SELECT count(*) FROM daily_assignments WHERE date='2027-01-13' AND deleted_at IS NULL;`).out === '1');
  ok('two people with the same name need an id', /More than one/.test(call(KEY, 'set_team', { date: '2027-01-13', employee: 'Bea Beta', team: 'B1' }).error || ''));
  ok('another company\'s employee is not found', /No employee/.test(call(KEY, 'set_team', { date: '2027-01-13', employee: 'Zed Zulu', team: 'B1' }).error || ''));
  r2 = call(KEY, 'mark_out', { date: '2027-01-13', employee: 'Ana Alpha', reason: 'vacation' });
  ok('mark_out shows her as out', r2.ok && r2.out.length === 1 && r2.out[0].reason === 'vacation' && !r2.teams.S3, JSON.stringify(r2));
  ok('mark_out refuses an unknown reason', /reason must be/.test(call(KEY, 'mark_out', { date: '2027-01-13', employee: 'Ana Alpha', reason: 'beach' }).error || ''));
  r2 = call(KEY, 'remove_from_day', { date: '2027-01-13', employee: 'Ana Alpha' });
  ok('remove_from_day', r2.ok && r2.out.length === 0);

  // ── no loop back to Grokbot, log, rate limit, revoke ──
  ok('changes made with a key are not sent back to Grokbot', count() === 0, String(count()));
  const lst = JSON.parse(asTom(`SELECT list_api_keys('${BID}');`).out);
  ok('owner sees keys and recent calls (no key, no hash)', lst.keys.length === 2 && lst.recent.length > 5 && !JSON.stringify(lst).includes(KEY)
     && !/key_hash/.test(JSON.stringify(lst)), JSON.stringify(lst.keys));
  ok('failed calls are logged too', q(`SELECT count(*) FROM api_key_log WHERE NOT ok;`).out !== '0');
  ok('a manager cannot list keys', /Only the owner/.test(psql(who(MGR_AUTH) + `SELECT list_api_keys('${BID}');`).err));
  q(`INSERT INTO api_key_log (key_id, business_id, action, ok) SELECT '${made.id}', '${BID}', 'help', true FROM generate_series(1, 120);`);
  ok('more than 120 calls a minute is refused', /Too many calls/.test(call(KEY, 'help')._err || ''));
  q(`DELETE FROM api_key_log WHERE action = 'help';`);
  asTom(`SELECT revoke_api_key('${BID}', '${made.id}');`);
  ok('153 never drops a table that has keys in it', (() => {
    const x = q(`BEGIN; ALTER TABLE api_keys ADD COLUMN key_name text; ${fs.readFileSync(path.join(ROOT, 'migrations/153_api_keys_replace_unused.sql'), 'utf8')} ROLLBACK;`);
    return x.code !== 0 && /has rows/.test(x.err) && q(`SELECT count(*) FROM api_keys;`).out !== '0';
  })());
  ok('a turned-off key stops working at once', /Invalid API key/.test(call(KEY, 'help')._err || ''));
  ok('the other key still works', call(RO, 'help').ok === true);
} finally {
  if (process.env.KEEP) console.log('kept', dir); else stop();
}
console.log(n + ' passed, ' + bad + ' failed');
process.exit(bad ? 1 : 0);
