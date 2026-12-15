// Security review Dec 2026: the four open items.
const fs = require('fs'); const path = require('path');
const R = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
let pass = 0, fail = 0;
const check = (name, ok) => { if (ok) { pass++; console.log('  ok   ' + name); } else { fail++; console.log('  FAIL ' + name); } };

const agents = R('supabase/functions/penta-agents/index.ts');
check('Claire server: no shared-secret path', !/headers\.get\("x-agents-secret"\)/.test(agents) && !/agent_verify_internal_secret/.test(agents));
check('Claire server: never reads business_id from the request', !/body\.business_id/.test(agents));
check('Claire server: run_agent uses the login\'s company, owners only', /op === "run_agent"[\s\S]{0,200}Owners only[\s\S]{0,400}loadContext\(user\.business_id/.test(agents));

for (const fn of ['phone-login', 'request-password-reset']) {
  const s = R('supabase/functions/' + fn + '/index.ts');
  check(fn + ': looks up one phone number, not every company\'s staff', /login_employees_by_phone/.test(s) && !/\.from\("employees"\)\s*\.select\("id, phone/.test(s));
}

const mig = R('migrations/143_security_hardening.sql');
check('lookup function is server-only', /REVOKE ALL ON FUNCTION public\.login_employees_by_phone\(text\) FROM PUBLIC, anon, authenticated/.test(mig) && /TO service_role/.test(mig));
check('lookup matches the same numbers as normalizePhone', /IN \(p_last10, '1' \|\| p_last10\)/.test(mig) && /\^\[0-9\]\{10\}\$/.test(mig));
check('summary table no longer readable by every signed-in user', /DROP POLICY IF EXISTS aggregation_snapshots_select/.test(mig) && /REVOKE ALL ON public\.aggregation_snapshots FROM anon, authenticated/.test(mig));
check('old shared secret removed from the database', /DROP FUNCTION IF EXISTS public\.agent_verify_internal_secret/.test(mig) && /penta_agents_internal_secret/.test(mig));

const login = R('supabase/functions/phone-login/index.ts');
check('phone login blocks when the limit check errors', /lockoutCheck\.error\)\s*\{[\s\S]{0,250}return json\(503/.test(login) && /lockoutCheck\.data !== true/.test(login));
const sms = R('supabase/functions/send-sms/index.ts');
check('texting blocks when the per-user limit check errors', /userCheck\.error\)\s*\{[\s\S]{0,250}return json\(503/.test(sms) && /userCheck\.data !== true/.test(sms));
check('texting blocks when the per-company limit check errors', /tenantCheck\.error\)\s*\{[\s\S]{0,200}return json\(503/.test(sms) && /tenantCheck\.data !== true/.test(sms));
const inv = R('supabase/functions/send-invite/index.ts');
check('invite texts block when the limit check errors', /empCheck\.error\)\s*\{[\s\S]{0,200}return json\(503/.test(inv) && /callerCheck\.error\)\s*\{[\s\S]{0,200}return json\(503/.test(inv));
const reset = R('supabase/functions/request-password-reset/index.ts');
check('password reset already blocks on limit errors', /\(phoneCheck\.data !== true\) \|\| \(ipCheck\.data !== true\)/.test(reset));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
