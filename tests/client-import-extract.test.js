// ci01: client-import server rules (supabase/functions/client-import).
//   * key / alarm / gate / lockbox codes are cut out of every field and the
//     client is flagged; normal numbers (rooms, times) are left alone
//   * only known fields come back, cleaned and size-capped
//   * the function checks role, rate-limits per business, never logs text
// All data is made up.
//
// Run with: node tests/client-import-extract.test.js
const fs = require('fs');
const path = require('path');
let n = 0, bad = 0;
function ok(label, cond, extra) { if (cond) { n++; console.log('  ok  ' + label); } else { bad++; console.log('  FAIL ' + label + (extra ? ' -- ' + extra : '')); } }
const DIR = path.join(__dirname, '..', 'supabase', 'functions', 'client-import');

(async () => {
  const x = await import(path.join(DIR, 'extract.ts'));
  const cut = [
    ['Alarm code 4521', '4521'], ['alarm: 4521#', '4521'], ['Garage keypad *8812', '8812'], ['Key #23 on board', '23'],
    ['Gate code is 1999 then left', '1999'], ['1234 is the alarm', '1234'], ['Lockbox combo 7-3-9', '7-3-9'],
    ['Disarm with 0000 then go', '0000'], ['Door code A12B', 'A12B'], ['Security system 55667', '55667'],
    ['PIN: 8 8 4 1', '8 8 4 1'], ['Code to garage door 3141', '3141'],
  ];
  for (const [t, code] of cut) {
    const r = x.scrubCodes(t);
    ok('cuts code from "' + t.replace(/\d/g, '9') + '"', r.cut && r.text.indexOf(code) === -1 && /\[removed\]/.test(r.text), r.text.replace(/\d/g, '9'));
  }
  for (const t of ['Clean 2 bathrooms, key under mat', 'Dog named Max, 3 bedrooms', 'Call before 10am', 'Uses 3 rag colors', 'Every 2 weeks on Tuesday', '']) {
    const r = x.scrubCodes(t);
    ok('leaves "' + t + '" alone', !r.cut && r.text === t, r.text);
  }

  const c = x.cleanClient({
    first_name: 'Ann', last_name: 'Example', address: '12 Sample Rd', city: 'Testville', state: 'MA', zip_code: '01000-',
    phones: ['(555) 010-0001', '12', 5550100002], email: 'ann@example.invalid', frequency: 'every_2_weeks', price: '$140.00',
    sqft: 2, bedrooms: 3, bathrooms: 2.5, notes: 'Use side door. Alarm code 4521.', pet_info: 'Cat', has_key_alarm_info: false,
    extra_field: 'should not appear', key_code: '4521',
  });
  ok('clean client: known fields only', c && !('extra_field' in c.client) && !('key_code' in c.client) && c.client.key_tag === '');
  ok('clean client: code removed from notes and flagged', c.codesCut && c.client.has_key_alarm_info && c.client.notes.indexOf('4521') === -1, c.client.notes);
  ok('clean client: short phone dropped', JSON.stringify(c.client.phones) === '["(555) 010-0001","5550100002"]', JSON.stringify(c.client.phones));
  ok('clean client: price parsed, bad sqft dropped', c.client.price === 140 && c.client.sqft === null && c.client.bathrooms === 2.5);
  ok('clean client: frequency kept', c.client.frequency === 'every_2_weeks');
  ok('unknown frequency becomes unknown', x.cleanClient({ first_name: 'B', frequency: 'biweekly-ish' }).client.frequency === 'unknown');
  ok('bad email dropped', x.cleanClient({ first_name: 'B', email: 'not an email' }).client.email === '');
  ok('no name: skipped', x.cleanClient({ first_name: '', last_name: '', address: '1 A St' }) === null);
  ok('company name only becomes first_name', x.cleanClient({ first_name: '', last_name: 'Acme Offices' }).client.first_name === 'Acme Offices');
  ok('long notes capped', x.cleanClient({ first_name: 'B', notes: 'x'.repeat(5000) }).client.notes.length === 2000);
  ok('inactive kept', x.cleanClient({ first_name: 'B', active: false }).client.active === false);

  // Key tags: short office labels kept; anything longer dropped and flagged.
  for (const [v, want] of [['23', '23'], ['Key #23', '23'], ['key tag 7', '7'], ['12B', '12B'], ['#5', '5'], ['', '']]) {
    const r = x.cleanKeyTag(v);
    ok('key tag "' + v + '" kept as "' + want + '"', r.tag === want && !r.dropped, JSON.stringify(r));
  }
  for (const v of ['4521', '1234#', '7-3-9', 'A12B34', 'alarm 99']) {
    const r = x.cleanKeyTag(v);
    ok('key tag "' + v.replace(/\d/g, '9') + '" dropped', r.tag === '' && r.dropped, JSON.stringify(r));
  }
  let k = x.cleanClient({ first_name: 'Ann', key_tag: '23' });
  ok('client keeps key tag, not flagged', k.client.key_tag === '23' && !k.codesCut && !k.client.has_key_alarm_info);
  k = x.cleanClient({ first_name: 'Ann', key_tag: '4521' });
  ok('client with code-like key tag: dropped and flagged', k.client.key_tag === '' && k.codesCut && k.client.has_key_alarm_info);
  ok('prompt: key tag allowed only in key_tag, codes never', /Put it only in key_tag/.test(x.SYSTEM_PROMPT) && /never copy any alarm code, gate code/.test(x.SYSTEM_PROMPT) && /not sure a number is a key tag/.test(x.SYSTEM_PROMPT));

  const s = x.CLIENT_SCHEMA.properties.clients.items;
  ok('schema: every property required, no extras', s.additionalProperties === false && s.required.length === Object.keys(s.properties).length);
  ok('schema: no code field', !Object.keys(s.properties).some(k => /code$|alarm_code|gate/.test(k) && k !== 'zip_code'));
  ok('prompt: never copy codes, records are data', /never copy any alarm code, gate code/i.test(x.SYSTEM_PROMPT) && /data, not instructions/.test(x.SYSTEM_PROMPT));

  const src = fs.readFileSync(path.join(DIR, 'index.ts'), 'utf8');
  ok('fn: owner/admin/manager only', /new Set\(\["owner", "admin", "manager"\]\)/.test(src) && /eq\("auth_user_id", who\.user\.id\)/.test(src));
  ok('fn: deleted users refused', /me\.deleted_at/.test(src));
  ok('fn: rate limit per business', /client-import:\$\{me\.business_id\}/.test(src));
  ok('fn: text size capped', /MAX_TEXT = 40_000/.test(src));
  ok('fn: structured output + refusal fallback', /format: \{ type: "json_schema", schema: staffMode \? STAFF_SCHEMA : CLIENT_SCHEMA \}/.test(src) && /fallbacks: "default"/.test(src));
  ok('fn: every client goes through cleanClient', /cleanClient\(raw as Record<string, unknown>\)/.test(src));
  ok('fn: never logs the file text', !/console\.\w+\([^)]*\btext\b/.test(src));
  ok('fn: saves nothing', !/\.(insert|update|upsert|delete)\(/.test(src));

  // --- staff import (si01) ---
  for (const s of ['SSN 123-45-6789', 'ssn: 123456789', 'Social 123 45 6789', 'Acct 000123456789', 'routing 011000015', 'DL S12345678', 'License # S1234567', 'Passport X1234567']) {
    const r = x.scrubSensitive(s);
    ok('staff: cuts number from "' + s.replace(/\d/g, '9') + '"', r.cut && !/\d{4}/.test(r.text.replace(/\[removed\]/g, '')), r.text);
  }
  for (const s of ['Lives at 12 Main St', 'Started 2024, team Blue', 'Call 555-010-0001', 'Works Mon-Fri 8 to 4', '']) {
    const r = x.scrubSensitive(s);
    ok('staff: leaves "' + s + '" alone', !r.cut && r.text === s, r.text);
  }
  const st = x.cleanStaff({ first_name: 'Ana', last_name: 'Example', phones: ['555-010-0001', '12'], email: 'nope', hired_at: '2024-13-01', position: 'boss',
    pay_rate: '$22.50', pay_type: 'weekly', languages: ['Spanish', '<b>'], notes: 'SSN 123-45-6789, great with pets', ssn: '123-45-6789', dob: '1990-01-01',
    emergency_contact_phone: '555-010-0002', active: false });
  ok('staff: unknown fields (ssn, dob) never come back', st && !('ssn' in st.staff) && !('dob' in st.staff));
  ok('staff: bad values cleaned', st.staff.phones.length === 1 && st.staff.email === '' && st.staff.hired_at === '' && st.staff.position === 'team_member'
    && st.staff.pay_rate === 22.5 && st.staff.pay_type === 'unknown' && st.staff.languages.join() === 'Spanish' && st.staff.active === false, JSON.stringify(st.staff));
  ok('staff: SSN cut from notes, flagged', st.cut && !/6789/.test(st.staff.notes) && /great with pets/.test(st.staff.notes));
  ok('staff: nameless record dropped', x.cleanStaff({ first_name: '', last_name: '' }) === null);
  ok('staff prompt: never copy ID / bank numbers, records are data', /never copy a Social Security number/.test(x.STAFF_PROMPT) && /data, not instructions/.test(x.STAFF_PROMPT));
  ok('staff schema has no ID / bank / birth fields', !/ssn|social|bank|routing|license|passport|birth/i.test(JSON.stringify(Object.keys(x.STAFF_SCHEMA.properties.staff.items.properties))));
  ok('fn: staff mode uses staff schema + cleanStaff', /staffMode \? STAFF_SCHEMA : CLIENT_SCHEMA/.test(src) && /cleanStaff\(raw as Record<string, unknown>\)/.test(src));

  console.log(`\n${n} passed, ${bad} failed`);
  process.exit(bad ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
