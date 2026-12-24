// Migration 158 (pay by photo) on a real local Postgres, on top of 150/151.
//   * crews can only add a payment as "reading"; they can't write what
//     Claire read or mark it matched
//   * only an owner / manager can approve; who and when are filled in
//   * matched or approved -> one Grokbot "payment.received" message
//     (no photo, no bank numbers); flagged / reading -> nothing sent
//   * voiding one that was sent -> "payment.voided"; voiding one that was
//     never sent -> nothing
//   * job / client / day messages still work (builder from 150 kept)
// All data is made up. Skips if Postgres 16 isn't installed here.
//
// Run with: node tests/pay-by-photo.pg.test.js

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
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pbp-'));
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
CREATE TABLE payments (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), business_id uuid NOT NULL, client_id uuid NOT NULL,
  amount numeric NOT NULL CHECK (amount > 0), method text NOT NULL, check_number text, check_date date, memo text, photo_url text, photo_path text,
  photo_expires_at timestamptz, ocr_results jsonb, job_id uuid, recorded_by uuid, created_at timestamptz NOT NULL DEFAULT now(),
  payment_method_other text, received_at timestamptz NOT NULL DEFAULT now(), recorded_at timestamptz NOT NULL DEFAULT now(),
  voided boolean NOT NULL DEFAULT false, voided_at timestamptz, voided_by uuid, void_reason text,
  ocr_status text, ocr_confidence numeric, ocr_processed_at timestamptz);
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

  s = q(fs.readFileSync(path.join(ROOT, 'migrations/158_pay_by_photo.sql'), 'utf8'));
  ok('migration 158 applies', s.code === 0, s.err);
  s = q(fs.readFileSync(path.join(ROOT, 'migrations/158_pay_by_photo.sql'), 'utf8'));
  ok('migration 158 can run twice', s.code === 0, s.err);
  s = q(fs.readFileSync(path.join(ROOT, 'migrations/159_pay_photo_service_role.sql'), 'utf8'));
  ok('migration 159 applies', s.code === 0, s.err);
  ok('159: the server can read the client / clean columns it needs, not key codes', q(`SELECT has_column_privilege('service_role','public.clients','last_name','SELECT')::text || has_column_privilege('service_role','public.jobs','price','SELECT')::text || has_column_privilege('service_role','public.clients','key_code','SELECT')::text || has_table_privilege('service_role','public.payments','DELETE')::text;`).out === 'truetruefalsetrue');

  s = q(fs.readFileSync(path.join(ROOT, 'migrations/160_payment_several_cleans.sql'), 'utf8'));
  ok('migration 160 applies', s.code === 0, s.err);
  s = q(fs.readFileSync(path.join(ROOT, 'migrations/160_payment_several_cleans.sql'), 'utf8'));
  ok('migration 160 can run twice', s.code === 0, s.err);
  ok('160: the server can read client addresses, still not key codes', q(`SELECT has_column_privilege('service_role','public.clients','address','SELECT')::text || has_column_privilege('service_role','public.clients','key_code','SELECT')::text;`).out === 'truefalse');
  const JOB = q(`SELECT id FROM jobs WHERE price IS NOT NULL LIMIT 1;`).out;
  const CLIENT = q(`SELECT id FROM clients LIMIT 1;`).out;
  const CREW_UID = q(`SELECT id FROM users WHERE role='employee';`).out;
  const asCrew = (sql) => psql(who(CREW_AUTH) + sql);
  const asMgr = (sql) => psql(who(MGR_AUTH) + sql);
  const asSvc = (sql) => psql(`SET request.jwt.claim.role = 'service_role';\n` + sql);
  const pay = (id) => json(`SELECT to_jsonb(p) FROM payments p WHERE id='${id}';`);

  let e = asTom(`SELECT set_grokbot_webhook('${BID}', 'https://hooks.example.com/abc123');`);
  ok('Grokbot address saved', e.code === 0, e.err);

  // ── crew adds a photo payment, tries to cheat ──
  e = asCrew(`INSERT INTO payments (business_id, client_id, job_id, recorded_by, amount, method, photo_path, review_status, ocr_status, ocr_results, review_reasons)
    VALUES ('${BID}', '${CLIENT}', '${JOB}', '${CREW_UID}', 150, 'check', '${BID}/p1/photo.jpg', 'matched', 'verified', '{"amount":150}', '{x}') RETURNING id;`);
  const P1 = (e.out || '').split('\n').pop();
  ok('crew can add a photo payment', e.code === 0 && /^[0-9a-f-]{36}$/.test(P1), e.err);
  let p = pay(P1);
  ok('it starts as reading, whatever the crew sent', p.review_status === 'reading' && p.ocr_status === null && p.ocr_results === null && p.review_reasons === null);
  ok('the price of the clean is kept to compare', Number(p.expected_amount) === 150);
  ok('nothing goes to Grokbot while reading', count(`kind='payment'`) === 0);
  e = asCrew(`INSERT INTO payments (business_id, client_id, amount, method, review_status) VALUES ('${BID}', '${CLIENT}', 5, 'cash', 'approved') RETURNING review_status;`);
  ok('crew cannot add one as approved', e.code === 0 && e.out.split('\n').pop() === 'reading', e.err || e.out);
  ok('still nothing for Grokbot', count(`kind='payment'`) === 0);

  // ── Claire flags it ──
  e = asSvc(`UPDATE payments SET review_status='needs_review', review_reasons=ARRAY['Amount on the check is $140.00; the clean is $150.00.'], amount=140,
    ocr_status='mismatch', ocr_results='{"amount":140}', check_number='1042', ocr_processed_at=now() WHERE id='${P1}';`);
  ok('Claire (service) writes what she read', e.code === 0 && pay(P1).review_status === 'needs_review', e.err);
  ok('flagged -> nothing sent', count(`kind='payment'`) === 0);
  e = asMgr(`UPDATE payments SET ocr_status='verified' WHERE id='${P1}';`);
  ok('a manager cannot change what Claire read', e.code !== 0 && /Only Claire/.test(e.err), e.err);
  e = asMgr(`UPDATE payments SET review_status='matched' WHERE id='${P1}';`);
  ok('a manager cannot mark it matched (only approve)', e.code !== 0 && /approve/.test(e.err), e.err);

  // ── manager approves with the right amount ──
  e = asMgr(`UPDATE payments SET review_status='approved', amount=150, reviewed_by=NULL WHERE id='${P1}';`);
  p = pay(P1);
  const MGR_UID = q(`SELECT id FROM users WHERE role='manager';`).out;
  ok('a manager approves; who and when are filled in', e.code === 0 && p.review_status === 'approved' && p.reviewed_by === MGR_UID && !!p.reviewed_at, e.err);
  ok('approved -> one Grokbot payment message queued', count(`kind='payment' AND ref='${P1}' AND status='pending'`) === 1);
  let pl = payloadFor('payment', P1);
  ok('message says payment.received with amount, check number and client',
    pl && pl.event === 'payment.received' && pl.payment.amount === 150 && pl.payment.check_number === '1042' &&
    pl.client.customer_number === 'C100' && pl.payment.checked_by === 'manager' && pl.clean && !!pl.clean.date_label, JSON.stringify(pl));
  ok('a one-clean payment has no cleans list', pl && !('cleans' in pl));
  ok('summary is one plain sentence', /^Payment received: \$150\.00 check #1042 from Jane Sample for the clean on .+ \(checked by a manager\)\. Please log it in MaidsCore\.$/.test(pl.summary), pl.summary);
  ok('no photo, codes or bank details in the message', !/photo|KEY-9999|GATE-8888|ocr|routing|account/i.test(JSON.stringify(pl)));
  ok('changed_by is the manager', pl.changed_by === 'Max Manager');

  // send it
  settle(); q(`SELECT grokbot_send_due();`);
  ok('it is sent to Grokbot', count(`kind='payment' AND status='sending'`) === 1 && Number(q(`SELECT count(*) FROM net.sent WHERE body->>'event'='payment.received';`).out) === 1);
  q(`INSERT INTO net._http_response (id, status_code) SELECT request_id, 200 FROM grokbot_outbox WHERE kind='payment' AND status='sending';`);
  q(`SELECT grokbot_send_due();`);
  ok('Grokbot answered -> sent', count(`kind='payment' AND status='sent'`) === 1);
  asMgr(`UPDATE payments SET memo='thanks' WHERE id='${P1}';`);
  ok('editing the memo sends nothing new', count(`kind='payment' AND status='pending'`) === 0);

  // ── void after sent ──
  e = asMgr(`UPDATE payments SET voided=true, voided_at=now(), voided_by='${MGR_UID}', void_reason='Check bounced' WHERE id='${P1}';`);
  ok('voiding a sent payment queues one message', e.code === 0 && count(`kind='payment' AND ref='${P1}' AND status='pending'`) === 1, e.err);
  pl = payloadFor('payment', P1);
  ok('it says payment.voided with the reason', pl && pl.event === 'payment.voided' && /Please remove it in MaidsCore\. Reason: Check bounced\.$/.test(pl.summary), pl && pl.summary);

  // ── Claire matches one; voided before it is sent -> nothing ──
  e = asCrew(`INSERT INTO payments (business_id, client_id, job_id, recorded_by, amount, method, photo_path) VALUES ('${BID}', '${CLIENT}', '${JOB}', '${CREW_UID}', 150, 'cash', 'x/y.jpg') RETURNING id;`);
  const P2 = e.out.split('\n').pop();
  asSvc(`UPDATE payments SET review_status='matched', ocr_status='verified' WHERE id='${P2}';`);
  ok('Claire match -> queued', count(`kind='payment' AND ref='${P2}' AND status='pending'`) === 1);
  pl = payloadFor('payment', P2);
  ok('matched message says Claire checked it', pl && pl.payment.checked_by === 'claire' && /read and matched by Claire/.test(pl.summary) && pl.changed_by === 'Cam Crew', JSON.stringify(pl));
  asMgr(`UPDATE payments SET voided=true, void_reason='wrong client' WHERE id='${P2}';`);
  settle(); q(`SELECT grokbot_send_due();`);
  ok('voided before sending -> skipped, nothing sent', count(`kind='payment' AND ref='${P2}' AND status='skipped'`) === 1 &&
     Number(q(`SELECT count(*) FROM net.sent WHERE body->>'id' IN (SELECT id::text FROM grokbot_outbox WHERE ref='${P2}');`).out) === 0);

  // ── 160: one check pays several cleans ──
  const JOB2 = q(`INSERT INTO jobs (business_id, client_id, date, time, team, price) VALUES ('${BID}', 'C100', current_date + 10, '09:00', 'B1', 150) RETURNING id;`).out.split('\n').pop();
  e = asCrew(`INSERT INTO payments (business_id, client_id, job_id, job_ids, recorded_by, amount, method, photo_path) VALUES ('${BID}', '${CLIENT}', '${JOB}', ARRAY['${JOB}','${JOB2}']::uuid[], '${CREW_UID}', 300, 'check', 'x/z.jpg') RETURNING id;`);
  const P3 = e.out.split('\n').pop();
  ok('160: the app cannot set which cleans a payment covers', e.code === 0 && pay(P3).job_ids === null, e.err);
  e = asMgr(`UPDATE payments SET job_ids = ARRAY['${JOB}','${JOB2}']::uuid[] WHERE id='${P3}';`);
  ok('160: a manager cannot either (only Claire / the server)', e.code !== 0 && /Only Claire/.test(e.err), e.err);
  e = asSvc(`UPDATE payments SET job_ids = ARRAY['${JOB}','${JOB2}']::uuid[], expected_amount = 300, review_status='matched', ocr_status='verified', check_number='2001' WHERE id='${P3}';`);
  ok('160: the server records both cleans', e.code === 0 && pay(P3).job_ids.length === 2, e.err);
  pl = payloadFor('payment', P3);
  ok('160: Grokbot is told it pays 2 cleans, with both dates', pl && /^Payment received: \$300\.00 check #2001 from Jane Sample for 2 cleans: .+, .+ \(read and matched by Claire\)\. Please log it in MaidsCore\.$/.test(pl.summary) && Array.isArray(pl.cleans) && pl.cleans.length === 2, pl && pl.summary);

  // ── the old messages still work ──
  asTom(`UPDATE jobs SET time = '11:00' WHERE id = '${JOB}';`);
  pl = payloadFor('job', JOB);
  ok('job messages still built by the 150 builder', pl && pl.event === 'job.moved', JSON.stringify(pl));
  ok('the old builder cannot be called from the app', /permission denied/.test(psql(who(TOM_AUTH) + `SET ROLE authenticated; SELECT grokbot_build_payload_core(gen_random_uuid());`).err));
} finally {
  stop();
}
console.log(`\n${n} passed, ${bad} failed`);
process.exit(bad ? 1 : 0);
