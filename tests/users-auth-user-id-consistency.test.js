// The signed-in person is found by users.auth_user_id, never users.id.
// (For 4 owners at other companies the two ids differ.)
const fs = require('fs'); const path = require('path');
const ROOT = path.join(__dirname, '..');
const R = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
let pass = 0, fail = 0;
const check = (name, ok) => { if (ok) { pass++; console.log('  ok   ' + name); } else { fail++; console.log('  FAIL ' + name); } };

// Edge functions: no caller lookup on users by id.
const fnDir = path.join(ROOT, 'supabase/functions');
const callerLookup = /\.from\("users"\)[\s\S]{0,80}?\.eq\("id",\s*(callerAuthId|callerId|callerData\.user\.id|user\.id|authUser\.id)\)/;
for (const fn of fs.readdirSync(fnDir)) {
  const p = path.join(fnDir, fn, 'index.ts');
  if (!fs.existsSync(p)) continue;
  const s = fs.readFileSync(p, 'utf8');
  check(fn + ': caller found by auth_user_id', !callerLookup.test(s));
}
for (const fn of ['send-sms', 'send-invite', 'claire-chat', 'rc-inbox', 'geotab-call', 'set-employee-password']) {
  check(fn + ': uses auth_user_id', /\.eq\("auth_user_id",/.test(R('supabase/functions/' + fn + '/index.ts')));
}

// App settings.
const html = R('index.html');
check('settings never looked up by users.id', !/from\('users'\)\.(select\('settings'\)|update\(\{ settings: [a-z]+ \}\))\.eq\('id', uid\)/.test(html));
check('settings looked up by auth_user_id (6 places)', (html.match(/\.eq\('auth_user_id', uid\)/g) || []).length === 6);

// Migration.
const mig = R('migrations/144_users_auth_user_id_consistency.sql');
check('policies rewritten to u.auth_user_id', /replace\(r\.qual, 'u\.id = auth\.uid\(\)', 'u\.auth_user_id = auth\.uid\(\)'\)/.test(mig) && /replace\(r\.with_check,/.test(mig));
check('migration stops if any policy keeps the old check', /RAISE EXCEPTION '144: a policy still uses/.test(mig));
for (const f of ['_sec_caller_role_in', 'project_recurring_jobs_now', 'set_job_actual_time', 'get_business_teammates',
                 'set_show_pay_in_about_me', 'delete_employee_with_auth', 'import_maids_start', 'import_maids_jobs_batch', 'import_maids_finish']) {
  check('function fixed: ' + f, new RegExp("\\('" + f + "',").test(mig));
}
check('migration stops if a function text is missing', /does not contain expected text/.test(mig));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
