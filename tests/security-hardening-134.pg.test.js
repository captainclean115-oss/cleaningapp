// Migration 134_security_hardening.sql -- static + functional tests.
//
// Part A (always runs): static assertions on the migration SQL and on
// index.html's _loadTenantPhoneNumbers (no browser call to the
// credential-returning get_active_phone_integration RPC).
//
// Part B (runs when a Postgres server binary is available -- Homebrew
// postgresql@17 on mac, or /usr/lib/postgresql/<v>/bin on Linux): spins
// up a throwaway cluster, builds a minimal stub of the Supabase schema
// (roles anon / authenticated / service_role, auth.uid() from the
// request.jwt.claim.sub GUC like Supabase, Supabase's default
// "EXECUTE to anon+authenticated" on functions) plus the pre-134
// policies, applies the REAL migration twice, then exercises every
// guard as the non-superuser `authenticated` role so RLS is enforced.
// If no binary is found, Part B is skipped (reported, not failed).
//
// Run with: node tests/security-hardening-134.pg.test.js

const { execSync, spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const MIG = path.join(ROOT, 'migrations', '134_security_hardening.sql');

let pass = 0, fail = 0;
function check(label, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (ok) { pass++; console.log('  ok   ' + label); }
  else { fail++; console.log('  FAIL ' + label + ' -- expected ' + JSON.stringify(expected) + ', got ' + JSON.stringify(actual)); }
}

// ───────────────────────── Part A: static ─────────────────────────
console.log('--- Part A: static checks ---');
const sql = fs.readFileSync(MIG, 'utf8');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');

const fnStart = html.indexOf('async function _loadTenantPhoneNumbers()');
const fnBody = html.slice(fnStart, html.indexOf('\nfunction _fmtUsPhone', fnStart));
check('_loadTenantPhoneNumbers exists', fnStart > 0, true);
check('_loadTenantPhoneNumbers no longer calls get_active_phone_integration', /rpc\(\s*['"]get_active_phone_integration/.test(fnBody), false);
check('_loadTenantPhoneNumbers uses get_phone_provider_summary', /rpc\(\s*['"]get_phone_provider_summary['"]\s*,\s*\{\s*p_business_id:\s*bid\s*\}/.test(fnBody), true);
check('_loadTenantPhoneNumbers keeps only the ringcentral provider number', /r\.provider === 'ringcentral'/.test(fnBody), true);
check('no browser call to get_active_phone_integration anywhere in index.html', /rpc\(\s*['"]get_active_phone_integration/.test(html), false);

for (const n of ['get_active_phone_integration', 'list_active_geotab_integrations', 'get_active_geotab_integration',
  'get_geotab_session', 'set_geotab_session', 'delete_geotab_session', 'list_active_clients_for_scoring',
  'list_jobs_for_scoring', 'record_client_health_run', 'get_client_health_config', 'write_office_gps_clock',
  'write_job_gps_clock', 'resolve_job_from_gps_stop', 'record_poll_geotab_run', 'trigger_poll_geotab_clocks',
  'record_geotab_poll_failure', 'get_team_device_for_poll', 'upsert_geotab_device_seen',
  'get_business_offices_for_polling', 'mark_phone_integration_used', 'mark_phone_integration_error',
  'mark_geotab_integration_used', 'mark_geotab_integration_error', 'check_rate_limit', 'check_rate_limit_dual',
  'cleanup_rate_limits', 'rate_limit_check', 'rate_limit_increment']) {
  check(`service-role-only list includes ${n}`, sql.includes(`'${n}'`), true);
}
check('revokes from PUBLIC, anon, authenticated over pg_proc', /REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated/.test(sql) && /FROM pg_proc p/.test(sql), true);
check('does NOT alter default privileges (recommendation only)', /^\s*ALTER DEFAULT PRIVILEGES/m.test(sql), false);
check('delete_employee_with_auth refuses own login', /You cannot delete your own login/.test(sql), true);
check('delete_employee_with_auth refuses other-business login', /belongs to a different business/.test(sql), true);
check('employees auth_user_id trigger', /CREATE TRIGGER employees_guard_auth_user_id/.test(sql), true);
check('users privileged-column trigger', /CREATE TRIGGER users_guard_privileged_columns/.test(sql), true);
check('time_entries employee guard trigger', /CREATE TRIGGER time_entries_employee_guard/.test(sql), true);
check('reward_ledger_insert replaced', /DROP POLICY IF EXISTS reward_ledger_insert/.test(sql) && /_reward_ledger_employee_insert_ok\(/.test(sql), true);
check('chat_messages UPDATE limited to read markers', /GRANT UPDATE \(read_at_admin, read_at_emp\) ON public\.chat_messages TO authenticated/.test(sql), true);
check('job_applications_public_insert dropped, manager insert added', /DROP POLICY IF EXISTS job_applications_public_insert/.test(sql) && /CREATE POLICY job_applications_manager_insert/.test(sql), true);
check('wrapped in a transaction', /^BEGIN;/m.test(sql) && /^COMMIT;/m.test(sql), true);

// ──────────────────────── Part B: functional ────────────────────────
function findPgBin() {
  const cands = ['/opt/homebrew/opt/postgresql@17/bin', '/usr/local/opt/postgresql@17/bin'];
  try {
    for (const v of fs.readdirSync('/usr/lib/postgresql').sort().reverse()) cands.push(`/usr/lib/postgresql/${v}/bin`);
  } catch (e) {}
  return cands.find((d) => fs.existsSync(`${d}/initdb`) && fs.existsSync(`${d}/pg_ctl`) && fs.existsSync(`${d}/psql`));
}

const PG_BIN = findPgBin();
if (!PG_BIN) {
  console.log('\n--- Part B SKIPPED: no Postgres server binary found ---');
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
}

const IS_ROOT = typeof process.getuid === 'function' && process.getuid() === 0;
const asPg = (cmd) => (IS_ROOT ? `runuser -u postgres -- ${cmd}` : cmd);
const PORT = 5477;
const DATA_DIR = path.join(os.tmpdir(), '_sec127_pgtest');
const SOCK_DIR = os.tmpdir();

function psqlRaw(text) {
  const r = spawnSync(`${PG_BIN}/psql`, ['-h', SOCK_DIR, '-p', String(PORT), '-U', 'testuser', '-d', 'postgres', '-t', '-A', '-q', '-v', 'ON_ERROR_STOP=1', '-c', text], { encoding: 'utf8' });
  return r;
}
function psql(text) {
  const r = psqlRaw(text);
  if (r.status !== 0) throw new Error('psql failed: ' + (r.stderr || r.stdout));
  return r.stdout.trim();
}
// Run as a given authenticated user (or service_role / anon).
function as(uid, text, role = 'authenticated') {
  const pre = `SET request.jwt.claim.sub = '${uid || ''}'; SET request.jwt.claim.role = '${role}'; SET ROLE ${role}; `;
  return psqlRaw(pre + text);
}
function ok(r) { return r.status === 0; }
function out(r) { return (r.stdout || '').trim(); }
function psqlFile(file) {
  const r = spawnSync(`${PG_BIN}/psql`, ['-h', SOCK_DIR, '-p', String(PORT), '-U', 'testuser', '-d', 'postgres', '-q', '-v', 'ON_ERROR_STOP=1', '-f', file], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error('psql -f ' + file + ' failed:\n' + r.stderr);
  return r.stdout;
}

const STUB = `
create schema auth;
create table auth.users (id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
grant usage on schema auth, public to anon, authenticated, service_role;
grant execute on function auth.uid() to anon, authenticated, service_role;
-- Supabase default privileges: functions + tables open to API roles.
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;

create type public.user_role as enum ('owner','admin','manager','dispatcher','employee','franchisor_admin');
create table public.businesses (id uuid primary key, deleted_at timestamptz);
create table public.users (id uuid primary key, business_id uuid, role public.user_role, auth_user_id uuid,
  manager_permissions jsonb default '{}'::jsonb, settings jsonb, timezone text, email text, deleted_at timestamptz);
create table public.employees (id uuid primary key, business_id uuid, auth_user_id uuid, first_name text,
  pay_rate numeric, deleted_at timestamptz);
create function public.auth_belongs_to_business(b_id uuid) returns boolean language sql stable security definer as $$
  select exists (select 1 from public.users u where u.id = auth.uid() and u.business_id = b_id) $$;

alter table public.users enable row level security;
create policy users_select on public.users for select using (auth_belongs_to_business(business_id));
-- Worst case for the unversioned users policies: any member may update any row in the tenant.
create policy users_update on public.users for update using (auth_belongs_to_business(business_id));
create policy users_insert on public.users for insert with check (auth_belongs_to_business(business_id));
-- Live policy as found 2026-12-05: any member may delete any row in the tenant.
create policy users_delete on public.users for delete using (auth_belongs_to_business(business_id));
alter table public.employees enable row level security;
create policy employees_select on public.employees for select using (auth_belongs_to_business(business_id) and (
  exists (select 1 from public.users u where u.id = auth.uid() and u.role in ('owner','admin','manager')) or auth_user_id = auth.uid()));
create policy employees_update on public.employees for update to authenticated using (auth_belongs_to_business(business_id)
  and exists (select 1 from public.users u where u.id = auth.uid() and u.role in ('owner','admin','manager')));
create policy employees_insert on public.employees for insert with check (auth_belongs_to_business(business_id));

create table public.time_entries (id uuid primary key default gen_random_uuid(), business_id uuid not null, employee_id uuid not null,
  clock_in_at timestamptz not null default now(), clock_out_at timestamptz, clock_in_lat numeric, clock_in_lng numeric,
  clock_out_lat numeric, clock_out_lng numeric, notes text, updated_at timestamptz default now(), deleted_at timestamptz);
alter table public.time_entries enable row level security;
create policy time_entries_select on public.time_entries for select using (auth_belongs_to_business(business_id));
create policy time_entries_insert on public.time_entries for insert with check (auth_belongs_to_business(business_id));
create policy time_entries_update on public.time_entries for update using (auth_belongs_to_business(business_id));

create table public.reward_redemptions (id uuid primary key default gen_random_uuid(), business_id uuid, employee_id uuid,
  reward_key text, reward_label text, cost_points int, status text default 'pending', ledger_id uuid);
create table public.reward_ledger (id uuid primary key default gen_random_uuid(), business_id uuid not null, employee_id uuid not null,
  delta int not null, reason text not null, event_key text, source text not null, reference_id uuid, granted_by uuid,
  notes text, gift_recipient_id uuid, created_at timestamptz default now());
alter table public.reward_ledger enable row level security;
alter table public.reward_redemptions enable row level security;
create policy reward_ledger_select on public.reward_ledger for select using (auth_belongs_to_business(business_id));
create policy reward_ledger_insert on public.reward_ledger for insert with check (auth_belongs_to_business(business_id));
create policy reward_redemptions_all on public.reward_redemptions for all using (auth_belongs_to_business(business_id));

create table public.chat_messages (id uuid primary key default gen_random_uuid(), business_id uuid not null,
  thread_employee_id uuid not null, sender_user_id uuid, sender_role text not null, text text not null,
  read_at_admin timestamptz, read_at_emp timestamptz, created_at timestamptz default now());
alter table public.chat_messages enable row level security;
create policy chat_messages_select_all on public.chat_messages for select using (
  business_id = (select business_id from public.users where auth_user_id = auth.uid()));
create policy chat_messages_insert on public.chat_messages for insert with check (
  business_id = (select business_id from public.users where auth_user_id = auth.uid())
  and sender_user_id = (select id from public.users where auth_user_id = auth.uid()));
create policy chat_messages_update on public.chat_messages for update using (
  business_id = (select business_id from public.users where auth_user_id = auth.uid()));

create table public.job_applications (id uuid primary key default gen_random_uuid(), business_id uuid, name text);
alter table public.job_applications enable row level security;
create policy job_applications_select on public.job_applications for select using (auth_belongs_to_business(business_id));
create policy job_applications_public_insert on public.job_applications for insert to anon, authenticated
  with check (business_id is not null and exists (select 1 from public.businesses b where b.id = business_id));
revoke insert on public.job_applications from anon;

-- Service-role-only function stubs, "protected" the pre-134 way (FROM PUBLIC only).
create function public.get_active_phone_integration(p_business_id uuid, p_provider text default 'ringcentral')
  returns table (phone_number_e164 text, credentials jsonb, status text) language sql security definer as $$ select '+1'::text, '{"client_secret":"x"}'::jsonb, 'active'::text $$;
revoke all on function public.get_active_phone_integration(uuid, text) from public;
grant execute on function public.get_active_phone_integration(uuid, text) to authenticated, service_role;
create function public.get_geotab_session(p_business_id uuid) returns text language sql security definer as $$ select 'sess' $$;
revoke all on function public.get_geotab_session(uuid) from public;
create function public.record_poll_geotab_run(a timestamptz) returns void language sql security definer as $$ select $$;
create function public.record_poll_geotab_run(a timestamptz, b int) returns void language sql security definer as $$ select $$;
revoke all on function public.record_poll_geotab_run(timestamptz) from public;
revoke all on function public.record_poll_geotab_run(timestamptz, int) from public;
create function public.rate_limit_increment(p_key text, p_window_seconds int) returns int language sql security definer as $$ select 1 $$;
revoke all on function public.rate_limit_increment(text, int) from public;
-- A tenant-facing function that must stay callable.
create function public.get_phone_provider_summary(p_business_id uuid) returns int language sql security definer as $$ select 1 $$;
`;

const BIZ = '10000000-0000-0000-0000-000000000001';
const BIZ2 = '20000000-0000-0000-0000-000000000002';
const OWNER = 'a0000000-0000-0000-0000-00000000000a';
const ADMIN = 'a0000000-0000-0000-0000-00000000000d';
const MGR = 'a0000000-0000-0000-0000-00000000000b';
const EMP = 'a0000000-0000-0000-0000-00000000000c';
const EMP2 = 'a0000000-0000-0000-0000-00000000000e';
const OTHER_OWNER = 'b0000000-0000-0000-0000-00000000000a';
const E_EMP = 'e0000000-0000-0000-0000-000000000001';
const E_EMP2 = 'e0000000-0000-0000-0000-000000000002';
const E_PLAIN = 'e0000000-0000-0000-0000-000000000003';
const E_OWNERLINK = 'e0000000-0000-0000-0000-000000000004';
const E_OTHERLINK = 'e0000000-0000-0000-0000-000000000005';
const PLAIN_AUTH = 'a0000000-0000-0000-0000-0000000000ff';

(async function main() {
  try { execSync(asPg(`${PG_BIN}/pg_ctl -D ${DATA_DIR} stop -m fast`), { stdio: 'ignore' }); } catch (e) {}
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
  console.log(`\n--- Part B: throwaway Postgres (${PG_BIN}) ---`);
  execSync(asPg(`${PG_BIN}/initdb -D ${DATA_DIR} -U testuser --auth=trust`), { stdio: 'ignore' });
  execSync(asPg(`${PG_BIN}/pg_ctl -D ${DATA_DIR} -l ${DATA_DIR}.log -o "-k ${SOCK_DIR} -p ${PORT} -c listen_addresses=''" -w start`), { stdio: 'ignore' });
  try {
    const stubFile = path.join(os.tmpdir(), '_sec127_stub.sql');
    fs.writeFileSync(stubFile, STUB);
    psqlFile(stubFile);
    check('pre-134: authenticated CAN execute get_geotab_session (Supabase default grant survives REVOKE FROM PUBLIC)',
      psql(`select has_function_privilege('authenticated','public.get_geotab_session(uuid)','execute')`), 't');

    psql(`
      insert into public.businesses values ('${BIZ}'), ('${BIZ2}');
      insert into auth.users values ('${OWNER}'),('${ADMIN}'),('${MGR}'),('${EMP}'),('${EMP2}'),('${OTHER_OWNER}'),('${PLAIN_AUTH}');
      insert into public.users (id, business_id, role, auth_user_id) values
        ('${OWNER}','${BIZ}','owner','${OWNER}'), ('${ADMIN}','${BIZ}','admin','${ADMIN}'),
        ('${MGR}','${BIZ}','manager','${MGR}'), ('${EMP}','${BIZ}','employee','${EMP}'),
        ('${EMP2}','${BIZ}','employee','${EMP2}'), ('${OTHER_OWNER}','${BIZ2}','owner','${OTHER_OWNER}'),
        ('${PLAIN_AUTH}','${BIZ}','employee','${PLAIN_AUTH}');
      insert into public.employees (id, business_id, auth_user_id, first_name) values
        ('${E_EMP}','${BIZ}','${EMP}','Ana'), ('${E_EMP2}','${BIZ}','${EMP2}','Bea'),
        ('${E_PLAIN}','${BIZ}','${PLAIN_AUTH}','Cal'), ('${E_OWNERLINK}','${BIZ}','${OWNER}','Dee'),
        ('${E_OTHERLINK}','${BIZ}','${OTHER_OWNER}','Eve');
      create function public.delete_employee_with_auth(p_employee_id uuid) returns void language sql as $$ select $$;
    `);

    psqlFile(MIG);
    psqlFile(MIG);
    check('migration applies, then re-applies cleanly (idempotent)', true, true);

    console.log('\n-- 1/2. service-role-only functions --');
    for (const sig of ['get_active_phone_integration(uuid,text)', 'get_geotab_session(uuid)', 'record_poll_geotab_run(timestamptz)', 'record_poll_geotab_run(timestamptz,integer)', 'rate_limit_increment(text,integer)']) {
      check(`${sig}: anon cannot execute`, psql(`select has_function_privilege('anon','public.${sig}','execute')`), 'f');
      check(`${sig}: authenticated cannot execute`, psql(`select has_function_privilege('authenticated','public.${sig}','execute')`), 'f');
      check(`${sig}: service_role can execute`, psql(`select has_function_privilege('service_role','public.${sig}','execute')`), 't');
    }
    check('authenticated RPC call to get_active_phone_integration is refused', ok(as(EMP, `select * from public.get_active_phone_integration('${BIZ2}')`)), false);
    check('get_phone_provider_summary untouched (still callable by authenticated)', psql(`select has_function_privilege('authenticated','public.get_phone_provider_summary(uuid)','execute')`), 't');

    console.log('\n-- 3. delete_employee_with_auth --');
    check('manager cannot delete an employee linked to the OWNER login', ok(as(MGR, `select public.delete_employee_with_auth('${E_OWNERLINK}')`)), false);
    check('...and nothing was deleted', psql(`select count(*) from public.employees where id='${E_OWNERLINK}'`) + psql(`select count(*) from auth.users where id='${OWNER}'`), '11');
    check('manager cannot delete an employee linked to ANOTHER business\'s login', ok(as(MGR, `select public.delete_employee_with_auth('${E_OTHERLINK}')`)), false);
    check('...other business owner login intact', psql(`select count(*) from auth.users where id='${OTHER_OWNER}'`), '1');
    psql(`update public.employees set auth_user_id='${MGR}' where id='${E_PLAIN}'`);
    check('manager cannot delete her own login via an employee row', ok(as(MGR, `select public.delete_employee_with_auth('${E_PLAIN}')`)), false);
    psql(`update public.employees set auth_user_id='${PLAIN_AUTH}' where id='${E_PLAIN}'`);
    check('manager CAN delete an ordinary employee + its login', ok(as(MGR, `select public.delete_employee_with_auth('${E_PLAIN}')`)), true);
    check('...employee, users, auth.users rows gone', psql(`select (select count(*) from public.employees where id='${E_PLAIN}') + (select count(*) from public.users where id='${PLAIN_AUTH}') + (select count(*) from auth.users where id='${PLAIN_AUTH}')`), '0');
    check('owner cannot delete her OWN login via an employee row', ok(as(OWNER, `select public.delete_employee_with_auth('${E_OWNERLINK}')`)), false);

    console.log('\n-- 4. employees.auth_user_id --');
    check('manager cannot re-point an employee at another login', ok(as(MGR, `update public.employees set auth_user_id='${OWNER}' where id='${E_EMP}'`)), false);
    check('manager can echo the same auth_user_id back (PentaEmployees.update)', ok(as(MGR, `update public.employees set auth_user_id='${EMP}', first_name='Ana2' where id='${E_EMP}'`)), true);
    check('manager cannot insert an employee pre-linked to a login', ok(as(MGR, `insert into public.employees (id,business_id,auth_user_id,first_name) values (gen_random_uuid(),'${BIZ}','${OWNER}','X')`)), false);
    check('manager can insert an unlinked employee', ok(as(MGR, `insert into public.employees (id,business_id,first_name) values (gen_random_uuid(),'${BIZ}','Y')`)), true);
    check('service_role (accept-invite) can link a login', ok(as('', `update public.employees set auth_user_id='${EMP}' where id='${E_EMP}'`, 'service_role')), true);
    check('manager can unlink (set NULL)', ok(as(MGR, `update public.employees set auth_user_id=null where id='${E_EMP2}'`)), true);
    psql(`update public.employees set auth_user_id='${EMP2}' where id='${E_EMP2}'`);

    console.log('\n-- 5. public.users --');
    check('employee can update own settings', ok(as(EMP, `update public.users set settings='{"a":1}', timezone='America/New_York' where id='${EMP}'`)), true);
    check('employee cannot change own role', ok(as(EMP, `update public.users set role='owner' where id='${EMP}'`)), false);
    check('employee cannot change own business_id', ok(as(EMP, `update public.users set business_id='${BIZ2}' where id='${EMP}'`)), false);
    check('employee cannot change own manager_permissions', ok(as(EMP, `update public.users set manager_permissions='{"x":true}' where id='${EMP}'`)), false);
    check('employee cannot promote a coworker', ok(as(EMP, `update public.users set role='manager' where id='${EMP2}'`)), false);
    check('manager can promote employee -> manager (Staff edit path)', ok(as(MGR, `update public.users set role='manager' where id='${EMP2}'`)), true);
    check('manager cannot change manager_permissions', ok(as(MGR, `update public.users set manager_permissions='{"x":true}' where id='${EMP2}'`)), false);
    check('admin can change manager_permissions', ok(as(ADMIN, `update public.users set manager_permissions='{"x":true}' where id='${EMP2}'`)), true);
    check('manager cannot grant admin', ok(as(MGR, `update public.users set role='admin' where id='${EMP2}'`)), false);
    check('admin cannot grant admin', ok(as(ADMIN, `update public.users set role='admin' where id='${EMP2}'`)), false);
    check('admin can demote manager -> employee', ok(as(ADMIN, `update public.users set role='employee' where id='${EMP2}'`)), true);
    check('owner can grant admin', ok(as(OWNER, `update public.users set role='admin' where id='${EMP2}'`)), true);
    check('owner cannot change own role', ok(as(OWNER, `update public.users set role='employee' where id='${OWNER}'`)), false);
    check('manager cannot soft-delete a user', ok(as(MGR, `update public.users set deleted_at=now() where id='${EMP}'`)), false);
    check('manager cannot insert an owner-role users row (accept-invite role preservation)', ok(as(MGR, `insert into public.users (id,business_id,role,email) values (gen_random_uuid(),'${BIZ}','owner','x@y')`)), false);
    check('manager can insert a manager-invite users row with empty perms', ok(as(MGR, `insert into public.users (id,business_id,role,email,manager_permissions) values (gen_random_uuid(),'${BIZ}','manager','m@y','{}')`)), true);
    check('employee cannot insert users rows', ok(as(EMP, `insert into public.users (id,business_id,role,email) values (gen_random_uuid(),'${BIZ}','employee','e@y')`)), false);
    check('service_role can do anything (accept-invite / set-employee-password)', ok(as('', `update public.users set role='owner' where id='${EMP2}'`, 'service_role')), true);
    psql(`update public.users set role='employee', manager_permissions='{}' where id='${EMP2}'`);
    const userCount = (id) => psql(`select count(*) from public.users where id='${id}'`);
    as(EMP, `delete from public.users where id='${OWNER}'`);
    check('employee cannot delete the owner users row', userCount(OWNER), '1');
    as(EMP, `delete from public.users where id='${EMP2}'`);
    check('employee cannot delete a coworker users row', userCount(EMP2), '1');
    as(MGR, `delete from public.users where id='${EMP2}'`);
    check('manager cannot delete users rows directly', userCount(EMP2), '1');
    as(ADMIN, `delete from public.users where id='${OWNER}'`);
    check('admin cannot delete the owner users row', userCount(OWNER), '1');
    as(OWNER, `delete from public.users where id='${OWNER}'`);
    check('owner cannot delete own users row', userCount(OWNER), '1');
    psql(`insert into public.users (id, business_id, role) values ('00000000-0000-0000-0000-00000000d1e7','${BIZ}','employee')`);
    as(OWNER, `delete from public.users where id='00000000-0000-0000-0000-00000000d1e7'`);
    check('owner CAN delete an employee users row', userCount('00000000-0000-0000-0000-00000000d1e7'), '0');

    console.log('\n-- 6. time_entries --');
    check('employee can clock in (default clock_in_at)', ok(as(EMP, `insert into public.time_entries (business_id, employee_id, clock_in_lat) values ('${BIZ}','${E_EMP}',1)`)), true);
    check('employee cannot insert a backdated shift', ok(as(EMP, `insert into public.time_entries (business_id, employee_id, clock_in_at) values ('${BIZ}','${E_EMP}', now() - interval '8 hours')`)), false);
    check('employee cannot insert an already-closed shift', ok(as(EMP, `insert into public.time_entries (business_id, employee_id, clock_out_at) values ('${BIZ}','${E_EMP}', now() + interval '8 hours')`)), false);
    check('employee cannot insert for a coworker', ok(as(EMP, `insert into public.time_entries (business_id, employee_id) values ('${BIZ}','${E_EMP2}')`)), false);
    check('employee cannot move clock_in_at of the open shift', ok(as(EMP, `update public.time_entries set clock_in_at = now() - interval '5 hours' where employee_id='${E_EMP}'`)), false);
    const r6 = as(EMP, `update public.time_entries set clock_out_at = now() + interval '1 hour', clock_out_lat = 2 where employee_id='${E_EMP}' and clock_out_at is null returning (clock_out_at <= now())`);
    check('employee can clock out of the open shift (future stamp clamped to now)', [ok(r6), out(r6).split('\n').pop()], [true, 't']);
    const r6b = as(EMP, `update public.time_entries set clock_out_at = now() + interval '9 hours' where employee_id='${E_EMP}' returning id`);
    check('employee cannot edit a closed shift (0 rows)', [ok(r6b), out(r6b)], [true, '']);
    const r6c = as(MGR, `update public.time_entries set clock_out_at = clock_in_at + interval '9 hours' where employee_id='${E_EMP}' returning id`);
    check('manager can edit a closed shift', ok(r6c) && out(r6c).length > 0, true);
    check('manager can insert any shift', ok(as(MGR, `insert into public.time_entries (business_id, employee_id, clock_in_at, clock_out_at) values ('${BIZ}','${E_EMP2}', now() - interval '9 hours', now() - interval '1 hour')`)), true);

    console.log('\n-- 7. reward_ledger --');
    check('employee cannot grant herself points', ok(as(EMP, `insert into public.reward_ledger (business_id, employee_id, delta, reason, source) values ('${BIZ}','${E_EMP}',1000,'x','manager_grant')`)), false);
    check('employee cannot credit a coworker directly', ok(as(EMP, `insert into public.reward_ledger (business_id, employee_id, delta, reason, source) values ('${BIZ}','${E_EMP2}',50,'x','gift_in')`)), false);
    check('manager can grant points', ok(as(MGR, `insert into public.reward_ledger (business_id, employee_id, delta, reason, source, granted_by) values ('${BIZ}','${E_EMP}',150,'grant','manager_grant','${MGR}')`)), true);
    check('employee cannot gift herself', ok(as(EMP, `insert into public.reward_ledger (business_id, employee_id, delta, reason, source, gift_recipient_id, granted_by) values ('${BIZ}','${E_EMP}',-10,'g','gift_out','${E_EMP}','${EMP}')`)), false);
    const go = as(EMP, `insert into public.reward_ledger (business_id, employee_id, delta, reason, source, gift_recipient_id, granted_by) values ('${BIZ}','${E_EMP}',-40,'g','gift_out','${E_EMP2}','${EMP}') returning id`);
    check('employee can send a gift (gift_out row)', ok(go), true);
    const goId = out(go).split('\n').pop();
    check('gift_in with a mismatched amount is refused', ok(as(EMP, `insert into public.reward_ledger (business_id, employee_id, delta, reason, source, reference_id, granted_by) values ('${BIZ}','${E_EMP2}',400,'g','gift_in','${goId}','${EMP}')`)), false);
    check('employee can write the matching gift_in row', ok(as(EMP, `insert into public.reward_ledger (business_id, employee_id, delta, reason, source, reference_id, granted_by) values ('${BIZ}','${E_EMP2}',40,'g','gift_in','${goId}','${EMP}')`)), true);
    check('the same gift_out cannot be claimed twice', ok(as(EMP, `insert into public.reward_ledger (business_id, employee_id, delta, reason, source, reference_id, granted_by) values ('${BIZ}','${E_EMP2}',40,'g','gift_in','${goId}','${EMP}')`)), false);
    check('recipient cannot claim a gift_out made by someone else', ok(as(EMP2, `insert into public.reward_ledger (business_id, employee_id, delta, reason, source, reference_id, granted_by) values ('${BIZ}','${E_EMP2}',40,'g','gift_in','${goId}','${EMP2}')`)), false);
    check('employee cannot overdraw (balance 110, gift 100 ok... then another 100 refused)',
      [ok(as(EMP, `insert into public.reward_ledger (business_id, employee_id, delta, reason, source, gift_recipient_id) values ('${BIZ}','${E_EMP}',-100,'g','gift_out','${E_EMP2}')`)),
       ok(as(EMP, `insert into public.reward_ledger (business_id, employee_id, delta, reason, source, gift_recipient_id) values ('${BIZ}','${E_EMP}',-100,'g','gift_out','${E_EMP2}')`))], [true, false]);
    psql(`insert into public.reward_ledger (business_id, employee_id, delta, reason, source) values ('${BIZ}','${E_EMP}',500,'seed','manager_grant')`);
    const rd = as(EMP, `insert into public.reward_redemptions (business_id, employee_id, reward_key, reward_label, cost_points) values ('${BIZ}','${E_EMP}','k','Gift card',200) returning id`);
    const rdId = out(rd).split('\n').pop();
    check('employee redemption with a wrong amount is refused', ok(as(EMP, `insert into public.reward_ledger (business_id, employee_id, delta, reason, source, reference_id, granted_by) values ('${BIZ}','${E_EMP}',-1,'r','redeem','${rdId}','${EMP}')`)), false);
    check('employee redemption debit (requestRedemption) works', ok(as(EMP, `insert into public.reward_ledger (business_id, employee_id, delta, reason, source, reference_id, granted_by) values ('${BIZ}','${E_EMP}',-200,'r','redeem','${rdId}','${EMP}')`)), true);
    check('same redemption cannot be charged twice', ok(as(EMP, `insert into public.reward_ledger (business_id, employee_id, delta, reason, source, reference_id, granted_by) values ('${BIZ}','${E_EMP}',-200,'r','redeem','${rdId}','${EMP}')`)), false);
    check('manager can write the reversal (rejectRedemption)', ok(as(MGR, `insert into public.reward_ledger (business_id, employee_id, delta, reason, source, reference_id, granted_by) values ('${BIZ}','${E_EMP}',200,'rev','reversal','${rdId}','${MGR}')`)), true);

    console.log('\n-- 8. chat_messages --');
    check('employee cannot send as manager', ok(as(EMP, `insert into public.chat_messages (business_id, thread_employee_id, sender_user_id, sender_role, text) values ('${BIZ}','${E_EMP}','${EMP}','manager','hi')`)), false);
    check('employee cannot post into a coworker\'s thread', ok(as(EMP, `insert into public.chat_messages (business_id, thread_employee_id, sender_user_id, sender_role, text) values ('${BIZ}','${E_EMP2}','${EMP}','employee','hi')`)), false);
    check('employee can post in her own thread', ok(as(EMP, `insert into public.chat_messages (business_id, thread_employee_id, sender_user_id, sender_role, text) values ('${BIZ}','${E_EMP}','${EMP}','employee','hi')`)), true);
    check('manager can post as manager in any thread', ok(as(MGR, `insert into public.chat_messages (business_id, thread_employee_id, sender_user_id, sender_role, text) values ('${BIZ}','${E_EMP2}','${MGR}','manager','yo')`)), true);
    check('employee cannot edit message text', ok(as(EMP, `update public.chat_messages set text='changed' where thread_employee_id='${E_EMP}'`)), false);
    check('manager cannot edit message text either', ok(as(MGR, `update public.chat_messages set text='changed'`)), false);
    check('manager can mark read (read_at_admin)', ok(as(MGR, `update public.chat_messages set read_at_admin=now() where thread_employee_id='${E_EMP}' and sender_role='employee' and read_at_admin is null`)), true);
    const r8 = as(EMP, `update public.chat_messages set read_at_emp=now() where thread_employee_id='${E_EMP2}' returning id`);
    check('employee mark-read cannot touch a coworker\'s thread (0 rows)', [ok(r8), out(r8)], [true, '']);
    check('message text unchanged', psql(`select count(*) from public.chat_messages where text='changed'`), '0');

    console.log('\n-- 9. job_applications --');
    check('authenticated user from ANOTHER business cannot insert', ok(as(OTHER_OWNER, `insert into public.job_applications (business_id, name) values ('${BIZ}','spam')`)), false);
    check('employee cannot insert directly', ok(as(EMP, `insert into public.job_applications (business_id, name) values ('${BIZ}','x')`)), false);
    check('manager can insert in-person application for own business', ok(as(MGR, `insert into public.job_applications (business_id, name) values ('${BIZ}','walk-in')`)), true);
  } catch (e) {
    fail++;
    console.log('  FAIL threw: ' + (e && e.message));
  } finally {
    try { execSync(asPg(`${PG_BIN}/pg_ctl -D ${DATA_DIR} stop -m fast`), { stdio: 'ignore' }); } catch (e) {}
    fs.rmSync(DATA_DIR, { recursive: true, force: true });
  }
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
