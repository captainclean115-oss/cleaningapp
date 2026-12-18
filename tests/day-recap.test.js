// Day Recap: morning plan vs. what GPS says got done.
const fs = require('fs'); const path = require('path');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
let pass = 0, fail = 0;
const check = (name, ok) => { if (ok) { pass++; console.log('  ok   ' + name); } else { fail++; console.log('  FAIL ' + name); } };
const near = (a, b) => Math.abs(a - b) <= 0.01;

const s = html.indexOf('var PAYROLL_TARGET_DEFAULTS');
const e = html.indexOf('\nfunction _cleanSuggestLine(sg)', s);
check('modules present', s > 0 && e > s && html.slice(s, e).includes('window.PentaDayRecap'));
const win = {};
new Function('window', 'document', 'setTimeout', 'clearTimeout', html.slice(s, e))(win, { getElementById: () => null }, () => 0, () => {});
const R = win.PentaDayRecap;

// Fake GPS stops: Smith (30 min) and Jones (5 min drive-by) on B1; Lee on B2.
const t = (h, m) => new Date(2026, 11, 17, h, m);
const jobs = [
  { db_id: 'j1', clientId: 'smith', team: 'B1', clientName: 'Smith' },
  { db_id: 'j2', clientId: 'jones', team: 'B1', clientName: 'Jones' },
  { db_id: 'j3', clientId: 'lee', team: 'B1', clientName: 'Lee' },
  { db_id: 'j4', clientId: 'park', team: 'B2', clientName: 'Park' }
];
const stops = {
  B1: [{ isDepot: true, inTime: t(7, 0), outTime: t(7, 30) },
       { clientAt: 'smith', inTime: t(8, 0), outTime: t(8, 30) },
       { clientAt: 'jones', inTime: t(9, 0), outTime: t(9, 5) }],
  B2: [{ clientAt: 'lee', inTime: t(10, 0), outTime: t(11, 30) }]
};
const match = (lat, lng, addr, list, team) => null;
const matchFn = function (lat, lng, addr, list) { return this; };
// matchFn gets the stop's fields; our fake stops carry clientAt in addr.
Object.keys(stops).forEach(k => stops[k].forEach(st => { st.addr = st.clientAt; }));
const m = (lat, lng, addr, list) => addr ? { id: addr, scheduled: list.some(j => j.clientId === addr) } : null;
const visits = R.creditVisits(stops, jobs, m);
check('30-minute stop counts as done', visits.j1 && visits.j1.team === 'B1');
check('5-minute stop does not count', !visits.j2);
check('house done by another team is credited to that team', visits.j3 && visits.j3.team === 'B2');
check('house no van went to is not done', !visits.j4);
check('office stops never count', Object.keys(visits).length === 2);

// Compare: morning had j1..j4; during the day Jones was cancelled, Park
// moved to B3, and a new house j5 got added and done by B2.
const price = j => ({ j1: 200, j2: 150, j3: 180, j4: 220, j5: 160 })[j.db_id];
const now = [
  { db_id: 'j1', team: 'B1' }, { db_id: 'j2', team: 'B1', cancelled: true }, { db_id: 'j3', team: 'B1' },
  { db_id: 'j4', team: 'B3' }, { db_id: 'j5', team: 'B2', clientName: 'New' }
];
const v2 = Object.assign({}, visits, { j5: { team: 'B2' } });
const res = R.compare({
  morning: jobs, now: now, visits: v2, cfg: { target_pct: 45, taxes: [] },
  price: price, dur: () => 120,
  teams: {
    B1: { planPeople: [{ name: 'Ana', pay_rate: 20 }, { name: 'Bea', pay_rate: 20 }], planDriveMins: 60, gps: true,
          actualPeople: [{ name: 'Ana', pay_rate: 20, paidMins: 240 }, { name: 'Bea', pay_rate: 20, paidMins: 240 }] },
    B2: { planPeople: [{ name: 'Cal', pay_rate: 18 }], planDriveMins: 30, gps: true,
          actualPeople: [{ name: 'Cal', pay_rate: 18, paidMins: 300 }] }
  }
});
const B1 = res.teams.find(x => x.team === 'B1'), B2 = res.teams.find(x => x.team === 'B2');
check('morning plan: B1 had 3 houses, $530', B1.plan.houses === 3 && B1.plan.rev === 530);
check('morning payroll: 2 x $20 x (360 clean + 60 drive) min', near(B1.plan.stat.cost, 2 * 20 * 7) && near(B1.plan.stat.pct, 280 / 530 * 100));
check('end of day: B1 did 1 house ($200)', B1.actual.houses === 1 && B1.actual.rev === 200);
check('end of day cost from real paid hours', near(B1.actual.cost, 2 * 20 * 4) && near(B1.actual.pct, 160 / 200 * 100));
check('B2 credited with Lee and the added house', B2.actual.houses === 2 && B2.actual.rev === 340);
check('totals: plan $750 vs actual $540', res.totals.plan.rev === 750 && res.totals.actual.rev === 540);
check('day payroll % from actual cost / actual revenue', near(res.totals.actual.pct, (160 + 90) / 540 * 100));
const why = Object.fromEntries(res.missed.map(x => [x.job.db_id, x.now]));
check('missed houses listed with what happened in Penta', res.missed.length === 2 && why.j2 === 'cancelled in Penta' && why.j4 === 'moved to B3');
check('house added during the day listed', res.added.length === 1 && res.added[0].job.db_id === 'j5');
check('status colors against target', res.totals.actual.status === 'amber' && B1.actual.status === 'red');

// Wiring.
const recapSrc = html.slice(html.indexOf('// ═══ Day Recap', s), e);
check('read only: never inserts, updates or deletes', !/\.(insert|update|upsert|delete)\(/.test(recapSrc));
check('in Reports, owner/admin/manager only', html.includes("{ id: 'day-recap',   name: 'Day Recap'") && html.includes("if (f.id === 'day-recap') return canSeeTeamDayReport;"));
check('reads the morning copy from Supabase', html.includes("sb.from('day_plan_snapshots').select('taken_at, jobs')"));
check('falls back when no morning copy', html.includes("source = { kind: 'now' };"));
check('schedule card is one line with Day recap + Trend', html.includes('📊 Day recap</button>') && html.includes('<summary style="font-size:12px;color:var(--muted);cursor:pointer">Details by team</summary>'));
const mig = fs.readFileSync(path.join(__dirname, '..', 'migrations', '146_day_plan_snapshots.sql'), 'utf8');
check('migration: table, office-only read, 6:30 copy, cron', /CREATE TABLE IF NOT EXISTS public\.day_plan_snapshots/.test(mig) && /'owner','admin','manager','dispatcher'/.test(mig) && /time '06:30'/.test(mig) && /cron\.schedule\('snapshot-day-plans'/.test(mig) && /ON CONFLICT \(business_id, plan_date\) DO NOTHING/.test(mig));

const m148 = fs.readFileSync(path.join(__dirname, '..', 'migrations', '148_day_plan_morning_window.sql'), 'utf8');
check('copy only taken 6:30-10:00 AM; late copies dropped', /time '06:30' OR local_now::time >= time '10:00'/.test(m148) && /DELETE FROM public\.day_plan_snapshots/.test(m148));

console.log(pass + ' passed' + (fail ? ', ' + fail + ' FAILED' : ''));
process.exit(fail ? 1 : 0);
