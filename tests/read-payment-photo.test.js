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
    const granted = (t) => (g.match(new RegExp('GRANT SELECT \\(([^)]+)\\) ON public\\.' + t)) || [, ''])[1].split(',').map((x) => x.trim());
    return Object.keys(cols).every((t) => cols[t].every((c) => granted(t).includes(c)));
  })());
  // pp05: move a flagged payment to another clean
  const mv = fn.slice(fn.indexOf('if (paymentId && pickedJob) {\n      const'), fn.indexOf('// ───────── crew photo'));
  ok('pp05: moving a payment is owner / manager only', /if \(paymentId && pickedJob\) \{\s*if \(!isManager\) return json\(403/.test(fn));
  ok('pp05: only a payment that needs checking can be moved (a match already went to MaidsCore)', /review_status !== "needs_review"\) return json\(409/.test(mv) && /pay\.voided\) return json\(409/.test(mv));
  ok('pp05: checks again from what Claire already read (no new read), against the new clean\'s price and client', /cleanRead\(pay\.ocr_results/.test(mv) && /decide\(read, \{ price, firstName: c\.first_name, lastName: c\.last_name, today \}\)/.test(mv) && !/readPhoto\(/.test(mv));
  ok('pp05: clean and client looked up inside the business', (mv.match(/\.eq\("business_id", bid\)/g) || []).length >= 4);
  ok('pp05: payment moved to the new clean, client and price', /client_id: c\.id, job_id: j\.id, expected_amount: price/.test(mv));
  ok('payments keep photos 90 days (photo_expires_at)', /photo_expires_at[^,]*90 days/.test(mig));

  console.log(`\n${n} passed, ${bad} failed`);
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
