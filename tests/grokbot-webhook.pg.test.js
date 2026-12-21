// Migration 150 (Grokbot webhook) on a real local Postgres, with small
// stand-ins for Supabase's auth / vault / pg_net / pg_cron.
//   * only changes a PERSON makes are sent (not imports, nightly fill,
//     cron, crews finishing a clean, or map-location updates)
//   * each event carries what Grokbot needs (names, address, before/after)
//   * repeated changes settle into one message; back-and-forth sends nothing
//   * sending, answers, retries, alert after 5 failures, one-at-a-time order
//   * owner-only setup, codes never sent
//   * 151: the Grokbot key (Vault, Authorization: Bearer, re-send after 401)
// All data is made up. Skips if Postgres 16 isn't installed here.
//
// Run with: node tests/grokbot-webhook.pg.test.js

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
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gbpg-'));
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
CREATE TABLE employees (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), business_id uuid, first_name text, last_name text);
CREATE TABLE clients (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), business_id uuid, external_id text, first_name text, last_name text,
  address text, city text, state text, zip_code text, phone text, additional_phones text[], email text, frequency text, frequency_days int,
  preferred_day text, preferred_time text, preferred_time_window text, current_price numeric, package text, sqft int, bedrooms smallint,
  bathrooms numeric, property_type text, pet_info text, parking_instructions text, preferred_team_id uuid, status text, active boolean DEFAULT true,
  pause_start date, pause_end date, pause_reason text, notes text, deleted_at timestamptz, cancellation_reason text,
  key_code text, gate_code text, lat double precision, lng double precision, balance numeric, updated_at timestamptz DEFAULT now());
CREATE TABLE jobs (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), business_id uuid, client_id text, date date, time text, end_time text,
  team text, status text DEFAULT 'scheduled', price numeric, duration_minutes int, notes text, cancel_reason text, cancellation_type text,
  actual_start_at timestamptz, updated_at timestamptz DEFAULT now());
CREATE TABLE daily_assignments (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), business_id uuid, date date, team text, employee_id uuid,
  deleted_at timestamptz, status_type text, notes text);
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
INSERT INTO users (business_id, auth_user_id, first_name, last_name, role) VALUES
  ('${BID}', '${TOM_AUTH}', 'Pat', 'Owner', 'owner'), ('${BID}', '${MGR_AUTH}', 'Max', 'Manager', 'manager'), ('${BID}', '${CREW_AUTH}', 'Cam', 'Crew', 'employee');
INSERT INTO teams (business_id, name, display_order) VALUES ('${BID}', 'B1', 1), ('${BID}', 'S3', 5);
INSERT INTO clients (business_id, external_id, first_name, last_name, address, city, state, zip_code, phone, email, current_price, notes, key_code, gate_code, lat, lng, frequency, status)
  VALUES ('${BID}', 'C100', 'Jane', 'Sample', '12 Fake St', 'Testville', 'MA', '01000', '5085550100', 'jane@example.com', 150, 'Use side door', 'KEY-9999', 'GATE-8888', 42.1, -71.5, 'biweekly', 'active');
INSERT INTO jobs (business_id, client_id, date, time, team, price) VALUES ('${BID}', 'C100', current_date + 3, '09:00', 'B1', 150);
INSERT INTO employees (business_id, first_name, last_name) VALUES ('${BID}', 'Ana', 'Alpha'), ('${BID}', 'Bea', 'Beta'), ('${BID}', 'Cy', 'Gamma'), ('${BID}', 'Dee', 'Delta'), ('${BID}', 'Eli', 'Echo');
`);
  ok('stand-ins load', s.code === 0, s.err);
  s = q(fs.readFileSync(path.join(ROOT, 'migrations/150_grokbot_webhook.sql'), 'utf8'));
  ok('migration 150 applies', s.code === 0, s.err);
  ok('cron runs the sender every minute', q(`SELECT schedule || ' ' || command FROM cron.job WHERE jobname = 'grokbot-send';`).out === '* * * * * SELECT public.grokbot_send_due()');
  s = q(fs.readFileSync(path.join(ROOT, 'migrations/150_grokbot_webhook.sql'), 'utf8'));
  ok('migration can run twice', s.code === 0 && q(`SELECT count(*) FROM cron.job WHERE jobname='grokbot-send';`).out === '1', s.err);
  s = q(fs.readFileSync(path.join(ROOT, 'migrations/151_grokbot_key.sql'), 'utf8'));
  ok('migration 151 (Grokbot key) applies', s.code === 0, s.err);
  s = q(fs.readFileSync(path.join(ROOT, 'migrations/151_grokbot_key.sql'), 'utf8'));
  ok('migration 151 can run twice', s.code === 0, s.err);

  const JOB = q(`SELECT id FROM jobs LIMIT 1;`).out;
  const CLIENT = q(`SELECT id FROM clients LIMIT 1;`).out;

  // ── before setup: nothing is captured ──
  asTom(`UPDATE jobs SET time = '10:00' WHERE id = '${JOB}';`);
  ok('nothing is queued before the Grokbot address is saved', count() === 0);

  // ── setup ──
  let e = psql(who(MGR_AUTH) + `SELECT set_grokbot_webhook('${BID}', 'https://hooks.example.com/abc123');`);
  ok('a manager cannot set the address', e.code !== 0 && /Only the owner/.test(e.err), e.err);
  e = asTom(`SELECT set_grokbot_webhook('${BID}', 'not a url');`);
  ok('a bad address is refused', e.code !== 0 && /https:\/\//.test(e.err), e.err);
  q(`UPDATE businesses SET plan = 'standard';`);
  e = asTom(`SELECT set_grokbot_webhook('${BID}', 'https://hooks.example.com/abc123');`);
  ok('only on the Maids plan', e.code !== 0 && /Penta for Maids/.test(e.err), e.err);
  q(`UPDATE businesses SET plan = 'maids';`);
  e = asTom(`SELECT set_grokbot_webhook('${BID}', 'https://hooks.example.com/abc123');`);
  ok('the owner saves the address', e.code === 0, e.err);
  ok('address is kept in the vault, only a hint is shown',
     q(`SELECT s.secret = 'https://hooks.example.com/abc123' AND h.url_hint = 'hooks.example.com ...c123' FROM grokbot_hooks h JOIN vault.secrets s ON s.id = h.vault_secret_id;`).out === 't');
  ok('signed-in users cannot read the hooks or outbox tables directly',
     q(`SELECT has_table_privilege('authenticated', 'grokbot_hooks', 'SELECT') OR has_table_privilege('authenticated', 'grokbot_outbox', 'SELECT');`).out === 'f');

  // ── job moved twice -> one message, original -> final ──
  asTom(`UPDATE jobs SET date = date + 1, time = '11:00' WHERE id = '${JOB}';`);
  asTom(`UPDATE jobs SET date = date + 1, time = '12:30' WHERE id = '${JOB}';`);
  ok('two moves of the same clean wait as one message', count(`kind='job'`) === 1);
  let p = payloadFor('job', JOB);
  ok('event is job.moved', p && p.event === 'job.moved', JSON.stringify(p));
  ok('it has the original time and the final time', p.clean_before.time === '10:00' && p.clean_after.time === '12:30' && p.clean_after.time_label === '12:30 PM', JSON.stringify([p.clean_before, p.clean_after]));
  ok('it has the client name, address and customer number', p.client.name === 'Jane Sample' && p.client.full_address === '12 Fake St, Testville, MA 01000' && p.client.customer_number === 'C100', JSON.stringify(p.client));
  ok('the summary says from and to in plain words', /^Moved Jane Sample, 12 Fake St, Testville, MA 01000 from .* at 10:00 AM \(team B1\) to .* at 12:30 PM \(team B1\)\.$/.test(p.summary), p.summary);
  ok('it has the arrival window (time ±1 hour)', p.clean_after.arrival_window === '11:30 AM - 1:30 PM', p.clean_after.arrival_window);
  ok('who made the change is named', p.changed_by === 'Pat Owner');
  ok('it says the change waits 2 minutes to settle', Number(q(`SELECT round(extract(epoch FROM send_after - last_at)) FROM grokbot_outbox WHERE kind='job';`).out) === 120);
  const raw = JSON.stringify(p);
  ok('key code, gate code and map location are never sent', !/KEY-9999|GATE-8888|"lat"|"lng"|key_code|gate_code/.test(raw), raw);

  // send it, Grokbot answers 200
  settle();
  ok('the sender posts what is due', q(`SELECT grokbot_send_due();`).out === '1');
  let sent = json(`SELECT row_to_json(x) FROM (SELECT url, body, headers FROM net.sent ORDER BY id DESC LIMIT 1) x;`);
  ok('posted to the saved address as JSON', sent.url === 'https://hooks.example.com/abc123' && sent.headers['Content-Type'] === 'application/json' && sent.body.event === 'job.moved', JSON.stringify(sent));
  q(`INSERT INTO net._http_response (id, status_code) SELECT request_id, 200 FROM grokbot_outbox WHERE kind='job';`);
  q(`SELECT grokbot_send_due();`);
  ok('a 200 answer marks it sent', q(`SELECT status FROM grokbot_outbox WHERE kind='job';`).out === 'sent');
  ok('the hook remembers the last good send', q(`SELECT last_ok_at IS NOT NULL FROM grokbot_hooks;`).out === 't');

  // ── things that must NOT be sent ──
  const before = count();
  psql(who(CREW_AUTH) + `UPDATE jobs SET status = 'completed', actual_start_at = now() WHERE id = '${JOB}';`);
  ok('a crew finishing the clean is not sent', count() === before);
  psql(who(CREW_AUTH) + `UPDATE jobs SET status = 'scheduled' WHERE id = '${JOB}';`);
  asTom(`UPDATE clients SET lat = 42.2, lng = -71.6, balance = 10 WHERE id = '${CLIENT}';`);
  ok('map location / balance updates are not sent', count() === before);
  q(`UPDATE jobs SET team = 'S3' WHERE id = '${JOB}';`);
  ok('changes from support SQL / cron are not sent', count() === before);
  psql(`SET request.jwt.claim.role = 'service_role';\nUPDATE jobs SET team = 'S3' WHERE id = '${JOB}';`);
  ok('changes from edge functions (service role) are not sent', count() === before);
  asTom(`SELECT import_maids_jobs_batch();`);
  ok('the Maids import is not sent back', count() === before);
  asTom(`SELECT project_recurring_jobs_for_business();`);
  ok('the schedule fill ("Run now") is not sent', count() === before);
  q(`UPDATE jobs SET team = 'B1', time = '12:30' WHERE id = '${JOB}';`);

  // ── cancel ──
  asTom(`UPDATE jobs SET status = 'cancelled', cancel_reason = 'Client is sick' WHERE id = '${JOB}';`);
  p = payloadFor('job', JOB);
  ok('cancel -> job.cancelled with the reason', p.event === 'job.cancelled' && /Reason: Client is sick\./.test(p.summary) && p.clean_after.status === 'cancelled', JSON.stringify(p));
  ok('cancel message has everything about the clean', p.clean_before.date && p.clean_before.time_label && p.clean_before.team === 'B1' && p.client.phone === '5085550100', JSON.stringify(p));
  q(`UPDATE grokbot_outbox SET status = 'sent' WHERE status = 'pending';`);
  asTom(`UPDATE jobs SET status = 'scheduled', cancel_reason = NULL WHERE id = '${JOB}';`);
  ok('un-cancel -> job.uncancelled', payloadFor('job', JOB).event === 'job.uncancelled');
  q(`UPDATE grokbot_outbox SET status = 'sent' WHERE status = 'pending';`);

  // team only, price only
  asTom(`UPDATE jobs SET team = 'S3' WHERE id = '${JOB}';`);
  p = payloadFor('job', JOB);
  ok('team change -> job.team_changed', p.event === 'job.team_changed' && /team B1 changed to team S3/.test(p.summary), p.summary);
  q(`UPDATE grokbot_outbox SET status = 'sent' WHERE status = 'pending';`);
  asTom(`UPDATE jobs SET price = 175 WHERE id = '${JOB}';`);
  p = payloadFor('job', JOB);
  ok('price for one clean -> job.price_changed, old and new', p.event === 'job.price_changed' && p.clean_before.price === 150 && p.clean_after.price === 175, JSON.stringify(p));
  q(`UPDATE grokbot_outbox SET status = 'sent' WHERE status = 'pending';`);

  // moved and moved back -> nothing to send
  asTom(`UPDATE jobs SET time = '15:00' WHERE id = '${JOB}';`);
  asTom(`UPDATE jobs SET time = '12:30' WHERE id = '${JOB}';`);
  settle(); q(`SELECT grokbot_send_due();`);
  ok('moved and moved back: nothing is sent', q(`SELECT status FROM grokbot_outbox WHERE kind='job' ORDER BY first_at DESC LIMIT 1;`).out === 'skipped');

  // new clean, removed clean
  asTom(`INSERT INTO jobs (business_id, client_id, date, time, team, price) VALUES ('${BID}', 'C100', current_date + 9, '08:30', 'B1', 150);`);
  const JOB2 = q(`SELECT id FROM jobs WHERE time = '08:30';`).out;
  p = payloadFor('job', JOB2);
  ok('new clean -> job.added', p.event === 'job.added' && p.clean_before === null && p.clean_after.time_label === '8:30 AM' && /^New clean: Jane Sample/.test(p.summary), JSON.stringify(p));
  q(`UPDATE grokbot_outbox SET status = 'sent' WHERE status = 'pending';`);
  asTom(`DELETE FROM jobs WHERE id = '${JOB2}';`);
  ok('deleted clean -> job.deleted', payloadFor('job', JOB2).event === 'job.deleted');
  q(`UPDATE grokbot_outbox SET status = 'sent' WHERE status = 'pending';`);

  // ── clients ──
  asTom(`UPDATE clients SET current_price = 165 WHERE id = '${CLIENT}';`);
  p = payloadFor('client', CLIENT);
  ok('client price -> client.price_changed', p.event === 'client.price_changed' && /price changed from \$150 to \$165/.test(p.summary), p.summary);
  ok('price change has the full client before AND after', p.client_before.price === 150 && p.client_after.price === 165 && p.client_before.name === 'Jane Sample' && p.client_after.full_address === '12 Fake St, Testville, MA 01000' && p.client_before.notes === 'Use side door', JSON.stringify(p));
  q(`UPDATE grokbot_outbox SET status = 'sent' WHERE status = 'pending';`);
  asTom(`UPDATE clients SET notes = notes || '; Dog is friendly' WHERE id = '${CLIENT}';`);
  p = payloadFor('client', CLIENT);
  ok('note added -> client.notes_changed with just the new note', p.event === 'client.notes_changed' && p.new_note === 'Dog is friendly' && /New note: Dog is friendly/.test(p.summary), JSON.stringify([p.new_note, p.summary]));
  ok('note message has the whole client and all the notes', p.client_after.name === 'Jane Sample' && p.client_after.full_address && p.client_after.notes === 'Use side door; Dog is friendly', JSON.stringify(p.client_after));
  q(`UPDATE grokbot_outbox SET status = 'sent' WHERE status = 'pending';`);
  asTom(`UPDATE clients SET address = '14 Fake St', phone = '5085550111' WHERE id = '${CLIENT}';`);
  p = payloadFor('client', CLIENT);
  ok('profile change -> client.updated listing what changed', p.event === 'client.updated' && p.changes.includes('address') && p.changes.includes('phone') && p.client_before.address === '12 Fake St' && p.client_after.address === '14 Fake St', JSON.stringify(p));
  q(`UPDATE grokbot_outbox SET status = 'sent' WHERE status = 'pending';`);
  asTom(`INSERT INTO clients (business_id, external_id, first_name, last_name, address, city, state, zip_code, phone, current_price, key_code) VALUES ('${BID}', 'C200', 'New', 'Person', '5 Pretend Rd', 'Testville', 'MA', '01000', '5085550200', 120, 'KEY-7777');`);
  const C2 = q(`SELECT id FROM clients WHERE external_id = 'C200';`).out;
  p = payloadFor('client', C2);
  ok('new client -> client.added with all their info', p.event === 'client.added' && p.client_after.name === 'New Person' && p.client_after.price === 120 && p.client_after.phone === '5085550200' && p.client_before === null, JSON.stringify(p));
  ok('new client message has no key code', !/KEY-7777/.test(JSON.stringify(p)));
  q(`UPDATE grokbot_outbox SET status = 'sent' WHERE status = 'pending';`);
  asTom(`UPDATE clients SET deleted_at = now() WHERE id = '${C2}';`);
  ok('client removed -> client.removed', payloadFor('client', C2).event === 'client.removed');
  q(`UPDATE grokbot_outbox SET status = 'sent' WHERE status = 'pending';`);

  // ── day teams ──
  const D = q(`SELECT (current_date + 1)::text;`).out;
  asTom(`INSERT INTO daily_assignments (business_id, date, team, employee_id)
    SELECT '${BID}', '${D}', t, e.id FROM (VALUES ('Ana','B1'), ('Bea','B1'), ('Cy','S3')) v(f, t) JOIN employees e ON e.first_name = v.f;
    INSERT INTO daily_assignments (business_id, date, team, employee_id, status_type)
    SELECT '${BID}', '${D}', 'OFF', id, 'vacation' FROM employees WHERE first_name = 'Dee';
    INSERT INTO daily_assignments (business_id, date, team, employee_id, status_type)
    SELECT '${BID}', '${D}', 'OFF', id, 'no_call_no_show' FROM employees WHERE first_name = 'Eli';`);
  ok('building a day waits as one message', count(`kind='day' AND status='pending'`) === 1);
  ok('the day waits 3 minutes after the last change', Number(q(`SELECT round(extract(epoch FROM send_after - last_at)) FROM grokbot_outbox WHERE kind='day' AND status='pending';`).out) === 180);
  p = payloadFor('day', D);
  const b1 = (p.teams || []).find(t => t.team === 'B1');
  ok('day.teams lists each team with first and last names', p.event === 'day.teams' && b1 && b1.members.length === 2 && b1.members.some(m => m.first_name === 'Ana' && m.last_name === 'Alpha'), JSON.stringify(p.teams));
  ok('teams are in board order (B1 before S3)', p.teams.map(t => t.team).join(',') === 'B1,S3', p.teams.map(t => t.team).join(','));
  ok('people out are listed with why', p.out.length === 2 && p.out.some(o => o.name === 'Dee Delta' && o.reason === 'Vacation') && p.out.some(o => o.name === 'Eli Echo' && o.reason === 'No call / no show'), JSON.stringify(p.out));
  ok('nobody out shows up on a team', !p.teams.some(t => t.members.some(m => m.first_name === 'Dee' || m.first_name === 'Eli')));
  ok('day summary reads plainly', /^Teams for .*: B1 = Ana Alpha, Bea Beta; S3 = Cy Gamma\. Out: Dee Delta \(Vacation\), Eli Echo \(No call \/ no show\)\.$/.test(p.summary), p.summary);
  q(`UPDATE grokbot_outbox SET status = 'sent' WHERE status = 'pending';`);
  asTom(`INSERT INTO daily_assignments (business_id, date, team, employee_id) SELECT '${BID}', current_date - 2, 'B1', id FROM employees WHERE first_name = 'Ana';`);
  ok('changes to past days are not sent', count(`kind='day' AND status='pending'`) === 0);

  // ── failures, retries, alert, order ──
  asTom(`UPDATE jobs SET time = '13:00' WHERE id = '${JOB}';`);
  settle(); q(`SELECT grokbot_send_due();`);
  const F = q(`SELECT id FROM grokbot_outbox WHERE status = 'sending';`).out;
  q(`INSERT INTO net._http_response (id, status_code) SELECT request_id, 500 FROM grokbot_outbox WHERE id = '${F}';`);
  q(`SELECT grokbot_send_due();`);
  ok('a 500 answer is retried later', q(`SELECT status || ' ' || attempts || ' ' || (send_after > now()) FROM grokbot_outbox WHERE id = '${F}';`).out === 'retry 1 true');
  asTom(`UPDATE jobs SET time = '14:00' WHERE id = '${JOB}';`);
  settle();
  q(`UPDATE grokbot_outbox SET send_after = now() + interval '1 hour' WHERE id = '${F}';`);
  q(`SELECT grokbot_send_due();`);
  ok('a newer change waits until the older one gets through', q(`SELECT status FROM grokbot_outbox WHERE kind='job' AND status='pending';`).out === 'pending');
  for (let i = 0; i < 4; i++) {
    q(`UPDATE grokbot_outbox SET send_after = now() - interval '1 second' WHERE id = '${F}';`);
    q(`SELECT grokbot_send_due();`);
    q(`INSERT INTO net._http_response (id, status_code) SELECT request_id, 503 FROM grokbot_outbox WHERE id = '${F}' ON CONFLICT DO NOTHING;`);
    q(`SELECT grokbot_send_due();`);
  }
  ok('after 5 failed tries it stops', q(`SELECT status || ' ' || attempts FROM grokbot_outbox WHERE id = '${F}';`).out === 'failed 5');
  ok('and raises an alert for Claire', q(`SELECT count(*) FROM agent_alerts WHERE kind = 'grokbot_send_failed';`).out === '1');
  ok('the hook shows the last problem', /Grokbot answered 503/.test(q(`SELECT last_error FROM grokbot_hooks;`).out));
  psql(who(MGR_AUTH) + `SELECT retry_grokbot_send('${BID}', '${F}');`);
  ok('a manager can tap Retry', q(`SELECT status || ' ' || attempts FROM grokbot_outbox WHERE id = '${F}';`).out === 'retry 0');

  // no answer at all -> counts as a failure after 3 minutes
  q(`UPDATE grokbot_outbox SET status = 'sent' WHERE status IN ('pending', 'retry', 'sending');`);
  asTom(`UPDATE jobs SET time = '15:30' WHERE id = '${JOB}';`);
  settle(); q(`SELECT grokbot_send_due();`);
  q(`UPDATE grokbot_outbox SET last_attempt_at = now() - interval '4 minutes' WHERE status = 'sending';`);
  q(`SELECT grokbot_send_due();`);
  const na = q(`SELECT status || ' ' || coalesce(last_error,'-') || ' ' || attempts FROM grokbot_outbox WHERE kind='job' ORDER BY first_at DESC LIMIT 1;`).out;
  ok('no answer for 3 minutes counts as a failed try', /^retry no answer from Grokbot 1$/.test(na), na);
  q(`UPDATE grokbot_outbox SET status = 'sent' WHERE status IN ('pending', 'retry', 'sending');`);

  // test message, status RPC, on/off
  e = asTom(`SELECT send_grokbot_test('${BID}');`);
  q(`SELECT grokbot_send_due();`);
  sent = json(`SELECT body FROM net.sent ORDER BY id DESC LIMIT 1;`);
  ok('Send test posts a test message right away', e.code === 0 && sent.event === 'test' && /can reach Grokbot/.test(sent.summary), JSON.stringify(sent));
  let st = json(who(MGR_AUTH) + `SELECT get_grokbot_status('${BID}');`);
  ok('manager can see the status and recent sends', st && st.configured === true && st.url_hint === 'hooks.example.com ...c123' && st.recent.length > 5 && st.recent[0].summary, JSON.stringify(st).slice(0, 300));
  e = psql(who(CREW_AUTH) + `SELECT get_grokbot_status('${BID}');`);
  ok('crew cannot see it', e.code !== 0);
  asTom(`SELECT set_grokbot_active('${BID}', false);`);
  const c0 = count();
  asTom(`UPDATE jobs SET time = '16:00' WHERE id = '${JOB}';`);
  ok('turned off: nothing is queued', count() === c0);
  asTom(`SELECT set_grokbot_active('${BID}', true);`);

  // ── Grokbot key (migration 151) ──
  q(`UPDATE grokbot_outbox SET status = 'sent' WHERE status IN ('pending', 'retry', 'sending');`);
  sent = json(`SELECT headers FROM net.sent ORDER BY id DESC LIMIT 1;`);
  ok('without a key, no Authorization header is sent', sent && !('Authorization' in sent), JSON.stringify(sent));
  // Grokbot turns a change away for want of a key
  asTom(`UPDATE jobs SET time = '13:00' WHERE id = '${JOB}';`);
  settle(); q(`SELECT grokbot_send_due();`);
  const K = q(`SELECT id FROM grokbot_outbox WHERE status = 'sending';`).out;
  q(`INSERT INTO net._http_response (id, status_code, content) SELECT request_id, 401, '{"message":"Missing Authorization header"}' FROM grokbot_outbox WHERE id = '${K}';`);
  q(`SELECT grokbot_send_due();`);
  ok('a 401 answer shows as a problem', /Grokbot answered 401/.test(q(`SELECT last_error FROM grokbot_hooks;`).out) && q(`SELECT response_status FROM grokbot_outbox WHERE id = '${K}';`).out === '401');
  e = psql(who(MGR_AUTH) + `SELECT set_grokbot_key('${BID}', 'made-up-key-abcd1234');`);
  ok('a manager cannot set the key', e.code !== 0);
  e = asTom(`SELECT set_grokbot_key('${BID}', 'two words');`);
  ok('a key with spaces is refused', e.code !== 0 && /does not look like a key/.test(e.err), e.err);
  e = asTom(`SELECT set_grokbot_key('${BID}', 'Bearer made-up-key-abcd1234');`);
  ok('owner saves the key (a pasted "Bearer " is dropped)', e.code === 0, e.err);
  ok('the key is kept in the vault, only the last 4 shown',
     q(`SELECT s.secret = 'made-up-key-abcd1234' AND h.key_hint = '...1234' FROM grokbot_hooks h JOIN vault.secrets s ON s.id = h.key_secret_id;`).out === 't');
  ok('saving the key re-sends what was turned away', q(`SELECT status || ' ' || attempts || ' ' || (send_after <= now()) FROM grokbot_outbox WHERE id = '${K}';`).out === 'retry 0 true');
  ok('and clears the problem', q(`SELECT consecutive_failures || ' ' || coalesce(last_error, '-') FROM grokbot_hooks;`).out === '0 -');
  q(`SELECT grokbot_send_due();`);
  sent = json(`SELECT headers FROM net.sent ORDER BY id DESC LIMIT 1;`);
  ok('the key goes as Authorization: Bearer <key>', sent && sent.Authorization === 'Bearer made-up-key-abcd1234' && sent['Content-Type'] === 'application/json', JSON.stringify(sent));
  st = json(who(MGR_AUTH) + `SELECT get_grokbot_status('${BID}');`);
  ok('status says a key is saved, never the key', st && st.has_key === true && st.key_hint === '...1234' && !JSON.stringify(st).includes('abcd1234'), JSON.stringify(st).slice(0, 200));
  e = asTom(`SELECT set_grokbot_key('${BID}', 'made-up-key-wxyz5678');`);
  ok('a new key replaces the old one', e.code === 0 && q(`SELECT count(*) FROM vault.secrets WHERE name LIKE 'grokbot_key_%';`).out === '1' && q(`SELECT key_hint FROM grokbot_hooks;`).out === '...5678');
  q(`UPDATE grokbot_outbox SET status = 'sent' WHERE status IN ('pending', 'retry', 'sending');`);

  asTom(`SELECT remove_grokbot_webhook('${BID}');`);
  ok('remove deletes the address from the vault', q(`SELECT count(*) FROM vault.secrets WHERE name LIKE 'grokbot_url_%';`).out === '0' && q(`SELECT count(*) FROM grokbot_hooks;`).out === '0');
  ok('remove deletes the key too', q(`SELECT count(*) FROM vault.secrets;`).out === '0');
  e = asTom(`SELECT set_grokbot_key('${BID}', 'made-up-key-abcd1234');`);
  ok('no key without an address', e.code !== 0 && /address first/.test(e.err));
} catch (err) {
  bad++; console.error(err);
} finally {
  stop();
}
console.log(`\n${n} passed, ${bad} failed`);
process.exit(bad ? 1 : 0);
