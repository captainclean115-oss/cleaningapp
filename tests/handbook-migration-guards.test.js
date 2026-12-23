// Migration 155 guards: handbooks + signatures stay per-business and
// signatures can't be written, changed or deleted except by sign_handbook().
// Run with: node tests/handbook-migration-guards.test.js
const fs = require('fs');
const path = require('path');
let n = 0, bad = 0;
function ok(label, cond) { if (cond) { n++; console.log('  ok  ' + label); } else { bad++; console.log('  FAIL ' + label); } }
const m = fs.readFileSync(path.join(__dirname, '..', 'migrations', '155_handbooks_and_signatures.sql'), 'utf8');
const live = fs.readFileSync(path.join(__dirname, 'live', '155-dry-run.sql'), 'utf8');

ok('RLS on both tables', /ALTER TABLE public\.handbooks ENABLE ROW LEVEL SECURITY/.test(m) && /ALTER TABLE public\.handbook_signatures ENABLE ROW LEVEL SECURITY/.test(m));
ok('no direct writes for anyone signed in', /REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public\.handbooks, public\.handbook_signatures FROM anon, authenticated/.test(m));
ok('no write policies at all', !/CREATE POLICY \w+ ON public\.handbook(s|_signatures) FOR (INSERT|UPDATE|DELETE|ALL)/.test(m));
ok('handbooks readable only inside the business', /handbooks_select[\s\S]*?_sec_caller_role_in\(business_id\) IS NOT NULL/.test(m));
ok('signatures: office of that business, or the employee themself', /handbook_signatures_select[\s\S]*?IN \('owner','admin','manager'\)[\s\S]*?e\.auth_user_id = auth\.uid\(\) AND e\.business_id = handbook_signatures\.business_id/.test(m));
ok('sign_handbook takes the employee from the login', /WHERE e\.auth_user_id = auth\.uid\(\) AND e\.deleted_at IS NULL/.test(m));
ok('sign_handbook refuses another business\'s handbook', /v_hb\.business_id <> v_emp\.business_id/.test(m));
ok('sign_handbook refuses a retired version', /v_hb\.retired_at IS NOT NULL THEN RAISE/.test(m));
ok('signature time is the server\'s', !/signed_at\)\s*VALUES[\s\S]{0,200}p_/.test(m) && /signed_at\s+timestamptz NOT NULL DEFAULT now\(\)/.test(m));
ok('publish checks the caller\'s role in that business', /publish_handbook[\s\S]*?_sec_caller_role_in\(p_business_id\)[\s\S]*?NOT IN \('owner','admin','manager'\)/.test(m));
ok('publish refuses a file in another business\'s folder', /split_part\(p_file_path, '\/', 1\) <> p_business_id::text/.test(m));
ok('functions not callable signed out', /REVOKE ALL ON FUNCTION public\.sign_handbook[^;]*FROM PUBLIC, anon/.test(m) && /REVOKE ALL ON FUNCTION public\.publish_handbook[^;]*FROM PUBLIC, anon/.test(m));
ok('bucket private, PDF only', /\('handbooks', 'handbooks', false, 20971520, ARRAY\['application\/pdf'\]\)/.test(m));
ok('storage folder compared as text, never cast', !/foldername\(name\)\)\[1\]\)::uuid/.test(m) && /\(storage\.foldername\(name\)\)\[1\] IN \(\s*SELECT u\.business_id::text/.test(m));
ok('upload: office only, strict file name', /handbooks_storage_insert[\s\S]*?\^\[0-9a-f-\]\{36\}\/\[0-9a-f-\]\{36\}\\\.pdf\$[\s\S]*?u\.role IN \('owner','admin','manager'\)/.test(m));
ok('dry run ends in RAISE, never commits, made-up emails only', /RAISE EXCEPTION 'RESULT %', r;\s*END \$t\$;\s*$/.test(live) && !/\bCOMMIT\b/i.test(live)
   && (live.match(/[\w.+-]+@[\w.-]+/g) || []).every(e => /@example\.invalid$/.test(e)));
console.log(`\n${n} passed, ${bad} failed`);
process.exit(bad ? 1 : 0);
