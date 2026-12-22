// Tenant isolation guards (2026-12-22). The live probes in tests/live/ run
// against the real database (always rolled back); this file keeps the fixes
// they led to from quietly coming undone in the repo.
const fs = require('fs'); const path = require('path'); const assert = require('assert');
const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
let n = 0; const ok = (name, cond) => { assert(cond, name); n++; console.log('  ok  ' + name); };

// 1. No edge function may fall back to a shared/platform RingCentral login.
const fnDir = path.join(root, 'supabase/functions');
for (const d of fs.readdirSync(fnDir)) {
  const f = path.join(fnDir, d, 'index.ts');
  if (!fs.existsSync(f)) continue;
  const src = fs.readFileSync(f, 'utf8');
  ok(d + ': no shared RingCentral env login', !/RC_REFRESH_TOKEN|RC_CLIENT_SECRET|source\s*===\s*["']env["']/.test(src));
}
for (const d of ['send-sms', 'rc-inbox', 'rc-mark-read']) {
  const src = read('supabase/functions/' + d + '/index.ts');
  ok(d + ': refuses a credentials "source" key', src.includes('credsJson.source !== undefined') && src.includes('json(409'));
}

// 2. Migration 154: applicant files, uploads, shared-credential block.
const m = read('migrations/154_applications_bucket_lockdown.sql');
ok('154 drops the any-signed-in-user read policy', m.includes('DROP POLICY IF EXISTS "Authenticated can read applications bucket fhzllv_0"'));
ok('154 drops the upload-anywhere policy', m.includes('DROP POLICY IF EXISTS "Anon can upload to applications bucket fhzllv_0"'));
const sel = m.slice(m.indexOf('CREATE POLICY applications_select_own_business'), m.indexOf('CREATE POLICY applications_insert_apply_form'));
ok('154 read: own business only', /\(storage\.foldername\(name\)\)\[1\] IN \(\s*SELECT u\.business_id::text/.test(sel) && sel.includes('u.auth_user_id = auth.uid()'));
ok('154 read: owner/admin/manager only (not crew)', sel.includes("u.role IN ('owner', 'admin', 'manager')") && !/employee|team_leader/.test(sel));
ok('154 read: removed users excluded', sel.includes('u.deleted_at IS NULL'));
ok('154 upload: signed-out only, fixed path shape', /FOR INSERT TO anon[\s\S]*name ~ '\^\[0-9a-f-\]\{36\}\/\[0-9a-f-\]\{36\}\/\(driver_license_front_url\|driver_license_back_url\|ssn_card_url\|passport_url\)/.test(m));
ok('154 upload: business must exist', m.includes('public._application_business_ok((storage.foldername(name))[1])'));
ok('154 helper is yes/no only', /RETURNS boolean[\s\S]*SECURITY DEFINER[\s\S]*SET search_path = public, pg_temp/.test(m));
['select', 'insert', 'update', 'delete'].forEach(c =>
  ok('154 reward-submissions ' + c + ' scoped to signed-in users', m.includes('ALTER POLICY reward_submissions_storage_' + c + ' ON storage.objects TO authenticated;')));
ok('154 database refuses shared SMS credentials', m.includes("CHECK (credentials IS NULL OR NOT (credentials ? 'source'))"));

// 3. The app still stores applicant files where the policies expect them.
const html = read('index.html');
ok('apply form path = <business>/<application>/<field>.<ext>', html.includes("const path = targetBusinessId + '/' + appUuid + '/' + d.col + '.' + ext;"));
['driver_license_front_url', 'driver_license_back_url', 'ssn_card_url', 'passport_url'].forEach(c =>
  ok('apply form field ' + c + ' matches policy', html.includes("col: '" + c + "'")));

// 4. The live probes exist, never keep data, and use made-up people only.
for (const p of ['tests/live/tenant-isolation-probe.sql', 'tests/live/tenant-function-probe.sql', 'tests/live/154-dry-run.sql']) {
  const s = read(p);
  ok(p + ': ends by raising (always rolled back)', /RAISE EXCEPTION '(REPORT|RESULT) %'/.test(s) && !/\bCOMMIT\b/i.test(s));
  ok(p + ': made-up emails only', (s.match(/[\w.+-]+@[\w-]+\.[\w.]+/g) || []).every(e => /@example\.invalid$/.test(e)));
}
console.log(n + ' passed');
