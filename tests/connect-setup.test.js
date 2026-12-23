// cs01 / migration 156: guided texting + GPS setup.
//   * connect-setup checks every login with the provider before saving,
//     owner/admin only, rate limited, one phone connection per business,
//     never returns keys or passwords
//   * send-sms sends through Text Request with the same STOP list, recipient
//     and rate-limit checks as RingCentral
//   * migration 156 hides secret columns and blocks direct writes
// Run with: node tests/connect-setup.test.js
const fs = require('fs');
const path = require('path');
let n = 0, bad = 0;
function ok(label, cond) { if (cond) { n++; console.log('  ok  ' + label); } else { bad++; console.log('  FAIL ' + label); } }
const F = path.join(__dirname, '..', 'supabase', 'functions');
const cs = fs.readFileSync(path.join(F, 'connect-setup', 'index.ts'), 'utf8');
const sms = fs.readFileSync(path.join(F, 'send-sms', 'index.ts'), 'utf8');
const m = fs.readFileSync(path.join(__dirname, '..', 'migrations', '156_connection_secrets_write_only.sql'), 'utf8');
const m157 = fs.readFileSync(path.join(__dirname, '..', 'migrations', '157_connection_tables_service_role.sql'), 'utf8');
const live = fs.readFileSync(path.join(__dirname, 'live', '156-dry-run.sql'), 'utf8');

ok('setup: owner/admin only, from own users row', /SETUP_ROLES = new Set\(\["owner", "admin"\]\)/.test(cs) && /eq\("auth_user_id", who\.user\.id\)/.test(cs) && /me\.deleted_at/.test(cs));
ok('setup: rate limited per business', /connect-setup:\$\{bid\}/.test(cs));
ok('setup: Text Request line must be on that key', /textRequestLines\(key\)\)\.find/.test(cs) && /"x-api-key": apiKey/.test(cs));
ok('setup: RingCentral number must be on that login and able to text', /n\.phone === phone/.test(cs) && /hit\.sms/.test(cs) && /SmsSender/.test(cs));
ok('setup: MyGeotab login checked before saving', /await geotabCheck\(server, database, username, password\);\s*const now/.test(cs));
ok('setup: Geotab server must be a geotab.com host', /\\\.geotab\\\.com\$\//.test(cs));
ok('setup: one phone connection per business (others retired)', /replacePhone[\s\S]*?update\(\{ deleted_at: now, status: "disconnected" \}\)\.eq\("business_id", bid\)/.test(cs));
ok('setup: every write scoped to the caller\'s business', !/\.eq\("business_id", (?!bid)/.test(cs));
ok('setup: summaries never include secrets', !/(api_key|client_secret|jwt_credential|password)\s*:/.test((cs.match(/const phoneSummary[\s\S]*?\n  \};/) || [''])[0].replace(/const c = [^\n]*/, '').replace(/line_name: [^\n]*/, ''))
   && !/password/.test((cs.match(/const gpsSummary[\s\S]*?\n  \};/) || [''])[0]));
ok('setup: secrets never logged', !/console\.\w+\([^)]*(api_key|secret|jwt\b|password|key\))/.test(cs));
ok('setup: geotab session cleared after change', (cs.match(/delete_geotab_session/g) || []).length === 2);

const tr = sms.slice(sms.indexOf('Step 3a'), sms.indexOf('// Step 3: resolve'));
ok('send-sms: Text Request branch comes after STOP list + recipient checks', sms.indexOf('is_contact_suppressed') < sms.indexOf('Step 3a') && sms.indexOf('Recipient phone number not found') < sms.indexOf('Step 3a'));
ok('send-sms: Text Request uses own key + line, counts toward rate limits', /api\.textrequest\.com\/api\/v3\/dashboards\/\$\{dashboardId\}\/contacts\/\$\{toLast10\}\/messages/.test(tr) && /x-api-key/.test(tr) && /rate_limit_increment[\s\S]*rate_limit_increment/.test(tr));
ok('send-sms: dashboard id must be digits', /\\d\{1,12\}/.test(tr));
ok('send-sms: Text Request key never logged', !/console\.\w+\([^)]*apiKey/.test(tr));

ok('156: all table rights removed from browser roles', /REVOKE ALL ON public\.business_phone_integrations\s+FROM anon, authenticated/.test(m) && /REVOKE ALL ON public\.business_geotab_integrations FROM anon, authenticated/.test(m));
ok('156: only non-secret columns readable', /GRANT SELECT \(([^)]*)\)\s*ON public\.business_phone_integrations/.test(m) && !/credentials/.test(m.match(/GRANT SELECT \(([^)]*)\)\s*ON public\.business_phone_integrations/)[1])
   && !/password/.test(m.match(/GRANT SELECT \(([^)]*)\)\s*ON public\.business_geotab_integrations/)[1]));
ok('156: no write grants', !/GRANT (INSERT|UPDATE|DELETE|ALL)/.test(m));
ok('157: server can read + save both tables, browser roles untouched', /GRANT SELECT, INSERT, UPDATE ON public\.business_phone_integrations\s+TO service_role/.test(m157) && /GRANT SELECT, INSERT, UPDATE ON public\.business_geotab_integrations TO service_role/.test(m157) && !/anon|authenticated;|TO authenticated/.test(m157.replace(/^--.*$/gm, '')));
ok('dry run ends in RAISE, made-up emails only', /RAISE EXCEPTION 'RESULT %', r;\s*END \$t\$;\s*$/.test(live) && (live.match(/[\w.+-]+@[\w.-]+\.[a-z]+/g) || []).every(e => /@example\.invalid$/.test(e)));
console.log(`\n${n} passed, ${bad} failed`);
process.exit(bad ? 1 : 0);
