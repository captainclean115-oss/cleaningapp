// pp01: pay-by-photo rules (supabase/functions/read-payment-photo/match.ts).
//   * a check matches only if amount = the clean's price, dated today or
//     earlier (not stale), name fits the client, signed, words = number
//   * cash matches on the counted amount
//   * anything unsure or off is flagged with a plain reason
//   * manager scan: finds the client + clean from the name and amount, or
//     offers a short list when it can't tell
//   * a check / cash already logged is recognised (no duplicate photos)
//   * the function: roles, rate limit, routing/account numbers never asked
//     for, photos deleted after 90 days and stray scans after 2 days
// All data is made up.
//
// Run with: node tests/read-payment-photo.test.js
const fs = require('fs');
const path = require('path');
let n = 0, bad = 0;
function ok(label, cond, extra) { if (cond) { n++; console.log('  ok  ' + label); } else { bad++; console.log('  FAIL ' + label + (extra ? ' -- ' + extra : '')); } }
const DIR = path.join(__dirname, '..', 'supabase', 'functions', 'read-payment-photo');

(async () => {
  const m = await import(path.join(DIR, 'match.ts'));
  const TODAY = '2026-12-24';
  const exp = { price: 180, firstName: 'Pat', lastName: 'Example', today: TODAY };
  const check = (o) => m.cleanRead(Object.assign({ kind: 'check', readable: true, confidence: 'high', amount: 180, amount_words_match: true,
    check_date: '2026-12-23', payer_name: 'PAT & SAM EXAMPLE', pay_to: 'Made Up Maids', check_number: '1042', signed: true, problems: [] }, o || {}));

  let d = m.decide(check(), exp);
  ok('a good check matches', d.status === 'matched' && d.reasons.length === 0, JSON.stringify(d));
  ok('dated today is fine', m.decide(check({ check_date: TODAY }), exp).status === 'matched');
  const flags = [
    [{ amount: 200 }, /Amount on the check is \$200\.00; the clean is \$180\.00\./],
    [{ check_date: '2026-12-30' }, /post-dated/],
    [{ check_date: '2026-09-01' }, /more than 60 days ago/],
    [{ check_date: null }, /couldn't read the date/],
    [{ payer_name: 'Lee Other' }, /Name on the check \(Lee Other\) doesn't match Pat Example/],
    [{ payer_name: null }, /couldn't read the name/],
    [{ signed: false }, /isn't signed/],
    [{ amount_words_match: false }, /amount in words doesn't match/],
    [{ confidence: 'medium' }, /wasn't sure/],
    [{ readable: false }, /couldn't read the amount/],
    [{ amount: null }, /couldn't read the amount/],
    [{ kind: 'unclear' }, /couldn't tell if the photo shows a check or cash/],
    [{ problems: ['Amount looks crossed out'] }, /Claire noticed: Amount looks crossed out/],
  ];
  for (const [o, re] of flags) {
    d = m.decide(check(o), exp);
    ok('flagged: ' + JSON.stringify(o), d.status === 'needs_review' && d.reasons.some((r) => re.test(r)), JSON.stringify(d.reasons));
  }
  ok('a clean with no price is flagged', m.decide(check(), Object.assign({}, exp, { price: null })).reasons.some((r) => /no price/.test(r)));
  ok('accents and case in names are fine', m.decide(check({ payer_name: 'pat exámple' }), Object.assign({}, exp, { lastName: 'Exámple' })).status === 'matched');

  const cash = (o) => m.cleanRead(Object.assign({ kind: 'cash', readable: true, confidence: 'high', amount: 180, amount_words_match: null,
    check_date: null, payer_name: null, pay_to: null, check_number: null, signed: null, problems: [] }, o || {}));
  ok('cash for the right amount matches (no name / date needed)', m.decide(cash(), exp).status === 'matched');
  ok('cash short is flagged', /Amount counted is \$160\.00; the clean is \$180\.00\./.test(m.decide(cash({ amount: 160 }), exp).reasons[0]));

  // cleanRead
  const r = m.cleanRead({ kind: 'check', readable: true, confidence: 'high', amount: 180.004, check_number: '021000021 123456789 1042', check_date: '12/23/2026', payer_name: '  Pat  ', problems: ['x', 5] });
  ok('long bank line never kept as the check number', r.check_number === null);
  ok('bad date shape dropped, amount rounded, junk dropped', r.check_date === null && r.amount === 180 && r.problems.length === 1 && r.payer_name === 'Pat');
  ok('unknown kind / confidence fall back safely', m.cleanRead({ kind: 'money', confidence: 'very' }).kind === 'unclear' && m.cleanRead({}).confidence === 'low' && m.cleanRead({}).readable === false);

  // manager scan: which clean?
  const clients = [
    { id: 'c1', external_id: 'E1', first_name: 'Pat', last_name: 'Example' },
    { id: 'c2', external_id: 'E2', first_name: 'Robin', last_name: 'Example' },
    { id: 'c3', external_id: 'E3', first_name: 'Lee', last_name: 'Sample' },
  ];
  const jobs = [
    { id: 'j1', client_id: 'E1', date: '2026-12-23', time: '09:00', price: 180, paid: false },
    { id: 'j0', client_id: 'E1', date: '2026-12-09', time: '09:00', price: 180, paid: false },
    { id: 'j2', client_id: 'E2', date: '2026-12-22', time: '10:00', price: 150, paid: false },
    { id: 'j3', client_id: 'E3', date: '2026-12-23', time: '13:00', price: 180, paid: false },
    { id: 'j4', client_id: 'E3', date: '2026-12-30', time: '13:00', price: 180, paid: false },
  ];
  let p = m.pickClean(check(), clients, jobs, TODAY);
  ok('first + last name + amount -> the newest unpaid clean for that client', p.pick && p.pick.job.id === 'j1' && p.pick.client.id === 'c1', JSON.stringify(p));
  p = m.pickClean(check({ payer_name: 'R. Example', amount: 150 }), clients, jobs, TODAY);
  ok('last name shared by two clients: the amount decides', p.pick && p.pick.job.id === 'j2');
  p = m.pickClean(check({ payer_name: 'The Examples', amount: 999 }), clients, jobs, TODAY);
  ok('last name shared and no amount fits -> a list to choose from', !p.pick && p.candidates.length >= 2 && p.candidates.every((c) => c.client.last_name === 'Example'));
  p = m.pickClean(check({ payer_name: 'Lee Sample', amount: 175 }), clients, jobs, TODAY);
  ok('only one client fits the name but amount differs -> their latest past clean (then flagged)', p.pick && p.pick.job.id === 'j3' && m.decide(check({ payer_name: 'Lee Sample', amount: 175 }), { price: 180, firstName: 'Lee', lastName: 'Sample', today: TODAY }).status === 'needs_review');
  ok('cleans more than a day ahead are never picked', !m.pickClean(check({ payer_name: 'Lee Sample' }), clients, jobs, TODAY).candidates.concat([m.pickClean(check({ payer_name: 'Lee Sample' }), clients, jobs, TODAY).pick]).some((x) => x && x.job.id === 'j4'));
  p = m.pickClean(check({ payer_name: 'Nobody Known' }), clients, jobs, TODAY);
  ok('name not found -> recent cleans for that amount to choose from', !p.pick && p.candidates.map((c) => c.job.id).join() === 'j3,j1,j0', JSON.stringify(p.candidates.map((c) => c.job.id)));
  p = m.pickClean(check(), clients, jobs.map((j) => j.id === 'j1' ? Object.assign({}, j, { paid: true }) : j), TODAY);
  ok('a clean already paid is skipped', p.pick && p.pick.job.id === 'j0');
  // pp03: the check date picks the clean, even when it's a few days off.
  const biweekly = [
    { id: 'b1', client_id: 'E1', date: '2026-12-17', time: '09:00', price: 180, paid: false },
    { id: 'b2', client_id: 'E1', date: '2026-12-03', time: '09:00', price: 180, paid: false },
    { id: 'b3', client_id: 'E1', date: '2026-11-19', time: '09:00', price: 180, paid: false },
  ];
  ok('check dated 2 days after a clean -> that clean, not the newest', m.pickClean(check({ check_date: '2026-12-05' }), clients, biweekly, TODAY).pick.job.id === 'b2');
  ok('check dated a few days before a clean -> that clean', m.pickClean(check({ check_date: '2026-11-16' }), clients, biweekly, TODAY).pick.job.id === 'b3');
  ok('amount off for the one client the name fits -> clean closest to the check date (then flagged)', m.pickClean(check({ check_date: '2026-12-15', amount: 175 }), clients, biweekly, TODAY).pick.job.id === 'b1');
  ok('post-dated check -> falls back to the newest past clean', m.pickClean(check({ check_date: '2027-01-20' }), clients, biweekly, TODAY).pick.job.id === 'b1');
  ok('cash on a scan -> list (no name to go on)', !m.pickClean(cash(), clients, jobs, TODAY).pick);

  // duplicates
  const logged = [{ id: 'p1', client_id: 'c1', job_id: 'j1', amount: 180, method: 'check', check_number: '1042', check_date: '2026-12-23' }];
  ok('same check number + amount + client = already logged', m.findDuplicate(check(), 'c1', 'j1', logged) === logged[0]);
  ok('same check number when the client is unknown = already logged', m.findDuplicate(check(), null, null, logged) === logged[0]);
  ok('no check number read: same client + date + amount = already logged', m.findDuplicate(check({ check_number: null }), 'c1', null, logged) === logged[0]);
  ok('different check number = new', m.findDuplicate(check({ check_number: '1043' }), 'c1', 'j1', logged) === null);
  ok('same number for another client = new', m.findDuplicate(check(), 'c3', 'j3', logged) === null);
  ok('cash for a clean that already has that cash = already logged', m.findDuplicate(cash(), 'c1', 'j9', [{ id: 'p2', client_id: 'c1', job_id: 'j9', amount: 180, method: 'cash', check_number: null, check_date: null }]) !== null);
  ok('cash for another clean = new', m.findDuplicate(cash(), 'c1', 'j1', [{ id: 'p2', client_id: 'c1', job_id: 'j9', amount: 180, method: 'cash', check_number: null, check_date: null }]) === null);

  // prompt + function
  ok('Claire is told never to return routing / account numbers', /Never include the routing number, the account number/.test(m.SYSTEM_PROMPT));
  ok('schema has no field for bank numbers', !/routing|account/.test(JSON.stringify(m.READ_SCHEMA)));
  const fn = fs.readFileSync(path.join(DIR, 'index.ts'), 'utf8');
  ok('scan is owner / admin / manager only', /if \(!isManager\) return json\(403, \{ error: "Only an owner or manager can scan checks" \}\)/.test(fn));
  ok('crew can only read their own payment', /!isManager && pay\.recorded_by !== me\.id/.test(fn));
  ok('scan path must be in this business\'s scan folder', /\^\$\{bid\}\/scan\/\[0-9a-f-\]\{36\}/.test(fn));
  ok('rate limited per business', /read-payment-photo:\$\{bid\}/.test(fn) && /check_rate_limit/.test(fn));
  ok('every query is scoped to the business', [...fn.matchAll(/\.from\("(payments|jobs|clients)"\)(?!\.insert)[^;]*/g)].every((x) => /\.eq\("business_id", bid\)/.test(x[0])));
  ok('duplicates delete the new photo (and the new crew payment)', /status: "duplicate"/.test(fn) && /remove\(\[pay\.photo_path\]\)/.test(fn) && /remove\(\[scanPath\]\)/.test(fn) && /from\("payments"\)\.delete\(\)\.eq\("id", pay\.id\)/.test(fn));
  ok('photos past 90 days are deleted; stray scans after 2 days', /lt\("photo_expires_at"/.test(fn) && /2 \* 86400000/.test(fn) && /photo_path: null, photo_url: null/.test(fn));
  ok('flagged payments raise an alert', /p_kind: "payment_review"/.test(fn));
  ok('photo is never logged', !/console\.(log|error)\([^)]*(b64|bytes|data:)/.test(fn));
  ok('model reads with structured output', /format: \{ type: "json_schema", schema: READ_SCHEMA \}/.test(fn) && /type: "image"/.test(fn));
  const mig = fs.readFileSync(path.join(__dirname, '..', 'migrations', '052_payments_phase_c.sql'), 'utf8');
  const g = fs.readFileSync(path.join(__dirname, '..', 'migrations', '159_pay_photo_service_role.sql'), 'utf8');
  ok('159: the function may read only the client / clean columns it uses', /GRANT SELECT \(id, business_id, external_id, first_name, last_name, deleted_at\) ON public\.clients TO service_role/.test(g)
    && /GRANT SELECT \(id, business_id, client_id, date, time, price, status\) ON public\.jobs TO service_role/.test(g)
    && /GRANT SELECT, INSERT, UPDATE, DELETE ON public\.payments TO service_role/.test(g) && !/authenticated|anon/.test(g.replace(/^--.*$/mg, '')));
  ok('every column the function reads from clients / jobs / businesses is granted', (() => {
    const cols = { clients: [], jobs: [], businesses: [] };
    for (const mm of fn.matchAll(/\.from\("(clients|jobs|businesses)"\)\.select\("([^"]+)"\)/g)) cols[mm[1]].push(...mm[2].split(',').map((x) => x.trim()));
    const g160 = fs.readFileSync(path.join(__dirname, '..', 'migrations', '160_payment_several_cleans.sql'), 'utf8');
    const granted = (t) => [g, g160].flatMap((src) => [...src.matchAll(new RegExp('GRANT SELECT \\(([^)]+)\\) ON public\\.' + t + ' ', 'g'))].flatMap((x) => x[1].split(',').map((y) => y.trim())));
    return Object.keys(cols).every((t) => cols[t].every((c) => granted(t).includes(c)));
  })());
  // pp05: move a flagged payment to another clean
  const mv = fn.slice(fn.indexOf('if (paymentId && pickedJob) {\n      const'), fn.indexOf('// ───────── crew photo'));
  ok('pp05: moving a payment is owner / manager only', /if \(paymentId && pickedJob\) \{\s*if \(!isManager\) return json\(403/.test(fn));
  ok('pp05: only a payment that needs checking can be moved (a match already went to MaidsCore)', /review_status !== "needs_review"\) return json\(409/.test(mv) && /pay\.voided\) return json\(409/.test(mv));
  ok('pp05: checks again from what Claire already read (no new read), against the new clean\'s price and client', /cleanRead\(pay\.ocr_results/.test(mv) && /decide\(read, \{ price, cleans: got\.jobs\.length, firstName: c\.first_name, lastName: c\.last_name, today \}\)/.test(mv) && !/readPhoto\(/.test(mv));
  ok('pp05: clean and client looked up inside the business', (mv.match(/\.eq\("business_id", bid\)/g) || []).length >= 3 && /\.in\("id", pickedJobs\)\.eq\("business_id", bid\)/.test(fn));
  ok('pp05: payment moved to the new clean, client and price', /client_id: c\.id, job_id: j\.id, job_ids: got\.jobs\.length > 1 \? got\.jobs\.map\(\(x\) => x\.id\) : null, expected_amount: price/.test(mv));
  // ── pp09: one check pays several cleans (a month ahead) ──
  const twoAccts = [
    { id: 'S1', external_id: 'E-S1', first_name: 'Pat', last_name: 'Sample', address: '12 Example Rd' },
    { id: 'S2', external_id: 'E-S2', first_name: 'Pat', last_name: 'Sample', address: '34 Sample St' },
  ];
  const sj = [];
  for (const d of ['2026-12-16', '2026-12-30', '2027-01-06', '2027-01-13', '2027-01-20', '2027-01-27']) sj.push({ id: 'D' + d, client_id: 'E-S1', date: d, time: '09:00', price: 454, paid: false });
  for (const d of ['2026-12-23', '2027-01-06', '2027-01-20']) sj.push({ id: 'P' + d, client_id: 'E-S2', date: d, time: '13:00', price: 266, paid: false });
  const prepay = (amt, memo) => check({ amount: amt, payer_name: 'PAT D SAMPLE KATHRYN A SAMPLE', check_date: '2026-12-22', memo });
  let pk = m.pickClean(prepay(532, 'Account: PAT SAMPLE - 34 SAMPLE ST  MEMO: January 2027'), twoAccts, sj, TODAY).pick;
  ok('pp09: $532 = the two January cleans at 34 Sample St', pk && pk.client.id === 'S2' && pk.jobs.map((j) => j.id).join() === 'P2027-01-06,P2027-01-20', JSON.stringify(pk && pk.jobs.map((j) => j.id)));
  pk = m.pickClean(prepay(1816, 'Account: PAT SAMPLE - 12 EXAMPLE ROAD  MEMO: January 2027'), twoAccts, sj, TODAY).pick;
  ok('pp09: $1,816 = the four January cleans at 12 Example Rd', pk && pk.client.id === 'S1' && pk.jobs.length === 4 && pk.jobs[0].id === 'D2027-01-06' && pk.jobs[3].id === 'D2027-01-27');
  ok('pp09: …and those cleans add up to the check, so it matches', m.decide(prepay(1816, 'January 2027'), { price: 1816, cleans: 4, firstName: 'Pat', lastName: 'Sample', today: TODAY }).status === 'matched');
  ok('pp09: a month that doesn\'t add up says what the cleans come to', /the 4 cleans come to \$1,?816\.00|the 4 cleans come to \$1816\.00/.test(m.decide(prepay(1800, null), { price: 1816, cleans: 4, firstName: 'Pat', lastName: 'Sample', today: TODAY }).reasons.join(' ')));
  let amb = m.pickClean(prepay(908, null), twoAccts, sj, TODAY);
  ok('pp09: no memo and more than one way to add up: Claire asks, nearest the check date first', !amb.pick && amb.candidates.length >= 2 && amb.candidates[0].jobs.length === 2 && amb.candidates[0].jobs[0].id === 'D2026-12-16', JSON.stringify(amb.candidates.map((c) => c.jobs.map((j) => j.id))));
  ok('pp09: cleans already paid are skipped', (() => { const paidSj = sj.map((j) => j.id === 'P2027-01-06' ? Object.assign({}, j, { paid: true }) : j); const r = m.pickClean(prepay(532, '34 SAMPLE ST January 2027'), twoAccts, paidSj, TODAY); return !r.pick || r.pick.jobs.every((j) => j.id !== 'P2027-01-06'); })());
  ok('pp09: memo month: "January 2027" and "Jan" (year from the check date)', m.memoMonth('MEMO: January 2027', '2026-12-22') === '2027-01' && m.memoMonth('jan', '2026-12-22') === '2027-01' && m.memoMonth('Dec cleaning', '2026-12-22') === '2026-12' && m.memoMonth('thanks!', '2026-12-22') === null);
  ok('pp09: the address on the check picks the right account', m.addressOnCheck('Account: PAT SAMPLE - 34 SAMPLE ST', twoAccts[1]) && !m.addressOnCheck('Account: PAT SAMPLE - 34 SAMPLE ST', twoAccts[0]));
  ok('pp09: one regular check still matches its one clean', (() => { const r = m.pickClean(check({ amount: 454, payer_name: 'Pat Sample', memo: null, check_date: '2026-12-16' }), [twoAccts[0]], sj, TODAY); return r.pick && r.pick.jobs.length === 1 && r.pick.job.id === 'D2026-12-16'; })());
  ok('pp09: never more than 8 cleans on one check', m.MAX_CLEANS === 8 && m.AHEAD_DAYS === 62);
  ok('pp09: cash for a clean already in a several-clean payment is a duplicate', !!m.findDuplicate(m.cleanRead({ kind: 'cash', readable: true, confidence: 'high', amount: 532, problems: [] }), 'S2', 'P2027-01-20', [{ id: 'x', client_id: 'S2', job_id: 'P2027-01-06', job_ids: ['P2027-01-06', 'P2027-01-20'], amount: 532, method: 'cash', check_number: null, check_date: null }]));
  ok('pp09: Claire reads the memo / account line', m.READ_SCHEMA.required.includes('memo') && /memo: the memo line/.test(m.SYSTEM_PROMPT) && m.cleanRead({ memo: '  January 2027 ' }).memo === 'January 2027');
  ok('pp09: harmless things are not flagged (bill-pay, printed signature, papers behind)', /Do NOT list normal things as problems/.test(m.SYSTEM_PROMPT) && /bill-pay/.test(m.SYSTEM_PROMPT) && /background/.test(m.SYSTEM_PROMPT));
  ok('pp09: the scan looks at cleans up to 62 days ahead and reads client addresses', /AHEAD_DAYS \* 86400000/.test(fn) && /select\("id, external_id, first_name, last_name, address"\)/.test(fn));
  ok('pp09: paid cleans include every clean of a several-clean payment', /flatMap\(\(p\) => \[p\.job_id, \.\.\.\(p\.job_ids \|\| \[\]\)\]\)/.test(fn));
  ok('pp10: the scan reads every page of clients and cleans (the API gives 1,000 rows a call)', /\.order\("id"\)\.range\(from, from \+ 999\)/.test(fn) && /allRows\(\(\) => admin\.from\("clients"\)/.test(fn) && /allRows\(\(\) => admin\.from\("jobs"\)/.test(fn) && !/\.limit\(10000\)/.test(fn));
  ok('pp09: picked cleans must be one client, in this business', /Pick cleans for one client/.test(fn));
  ok('payments keep photos 90 days (photo_expires_at)', /photo_expires_at[^,]*90 days/.test(mig));

  console.log(`\n${n} passed, ${bad} failed`);
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
