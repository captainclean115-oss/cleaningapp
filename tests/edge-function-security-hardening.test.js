// Static guards for the Edge Function security-hardening pass. Reads the
// real source files and asserts the hardening is still present, so a later
// edit that silently drops a gate fails here.
//
// Run with: node tests/edge-function-security-hardening.test.js

const fs = require('fs');
const path = require('path');

const FN = (name) => fs.readFileSync(path.join(__dirname, '..', 'supabase', 'functions', name, 'index.ts'), 'utf8');
const WORKER = fs.readFileSync(path.join(__dirname, '..', 'worker.js'), 'utf8');

let pass = 0, fail = 0;
function check(label, cond) {
  if (cond) { pass++; console.log('  ok   ' + label); }
  else { fail++; console.log('  FAIL ' + label); }
}

const sep = FN('set-employee-password');
check('set-employee-password checks target users rows before updateUserById', /canResetRole\(/.test(sep) && sep.indexOf('canResetRole(callerUser.role') < sep.indexOf('updateUserById(authUserId'));

const ai = FN('accept-invite');
check('accept-invite no longer uses ILIKE email matching', !/\.ilike\("email"/.test(ai));
check('accept-invite claims the invite atomically (accepted_at IS NULL guard)', /\.update\(\{ accepted_at: claimedAt \}\)[\s\S]{0,80}\.is\("accepted_at", null\)/.test(ai));
check('accept-invite never carries over owner/admin', /CARRYABLE_ROLES = new Set\(\["manager", "dispatcher"\]\)/.test(ai));
check('accept-invite only deletes orphan rows with no auth_user_id', /\.delete\(\)[\s\S]{0,60}\.is\("auth_user_id", null\)/.test(ai));

for (const name of ['phone-login', 'request-password-reset']) {
  const s = FN(name);
  // mig 143: one-number lookup instead of every company's employees
  check(name + ' looks up one phone number only', /rpc\("login_employees_by_phone", \{ p_last10: normalized \}\)/.test(s) && !/\.from\("employees"\)\s*\.select\("id, phone/.test(s));
  check(name + ' resolves auth email via auth_user_id (getUserById)', /getUserById\(/.test(s) && !/email: emp\.email/.test(s));
  check(name + ' uses the atomic check_rate_limit RPC', /rpc\("check_rate_limit"/.test(s));
}

const cc = FN('claire-chat');
check('claire-chat rebuilds the upstream body (no verbatim forward)', /body: JSON\.stringify\(built\.body\)/.test(cc) && !/body: bodyText/.test(cc));
check('claire-chat fails closed on rate-limit RPC error', /rateErr[\s\S]{0,120}return json\(503/.test(cc));
check('claire-chat requires a users row', /from\("users"\)/.test(cc));

check('send-sms honors allow_unknown_recipient only for manager tier', FN('send-sms').includes('body.allow_unknown_recipient === true && isManagerTier'));

for (const name of ['rc-inbox', 'rc-mark-read', 'geotab-call', 'score-client-health']) {
  check(name + ' enforces a manager-tier role', /MANAGER_TIER_ROLES\.has\(callerRole\)/.test(FN(name)));
}
for (const name of ['rc-inbox', 'score-client-health']) {
  check(name + ' compares the service key in constant time', FN(name).includes('timingSafeEqual(jwt, SERVICE_KEY)'));
}

const pg = FN('poll-geotab-clocks');
check('poll-geotab-clocks no longer trusts a bare decoded role claim', !/decodedRole === "service_role"/.test(pg) && /isServiceRoleToken\(jwt\)/.test(pg));

const tc = FN('translate-chat');
check('translate-chat caps text length and rate-limits', /MAX_TEXT_CHARS/.test(tc) && /check_rate_limit/.test(tc));

check('get-weather never returns upstream detail', !/detail[,: ]/.test(FN('get-weather').replace(/detail: `Per-user[^`]*`/, '').replace(/const detail[^\n]*\n[^\n]*detail\.slice[^\n]*/, '')));

check('worker.js rejects a missing Origin when ALLOWED_ORIGIN is set', WORKER.includes("if (allowed !== '*' && origin !== allowed)"));
check('worker.js only relays GET/POST', WORKER.includes("req.method !== 'GET' && req.method !== 'POST'"));

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
