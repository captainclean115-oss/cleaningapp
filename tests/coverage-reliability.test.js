// Exercise real scheduling functions with synthetic clients and no network.
const assert = require('node:assert/strict');
const vm = require('vm');
const html = require('fs').readFileSync(require('path').join(__dirname, '../index.html'), 'utf8');
function extract(signature) {
  const at = html.indexOf(signature);
  assert.ok(at >= 0, signature);
  return html.slice(at, html.indexOf('\n}', at) + 2);
}
const date = '2020-01-06'; // outside the rolling history, so capacity defaults to four
const staff = {
  A:[{id:'out',role:['D']},{id:'lead',role:['TL']}],
  B:[{id:'driver',role:['D']},{id:'leader',role:['TL']}]
};
const ctx = {
  getTeamEmployees: t => staff[t],
  _driveOfficeFor: t => ({id:'office'+t}),
  _getJobCoords: j => j,
  PentaDriveLegs: {peek: () => ({mins:0,est:false})},
  alert() {}, console: {warn() {}, log() {}}, dailyAssignments: {}, dailyAssignmentDetails: {},
  saveDailyAssignments() {}, _refreshCalIfActive() {}, saveJobs() {}, _haversineMiles: () => 1,
  getJobDurationMins: () => 60, jobs: [],
  PentaEmployees: {getById: () => ({id:'out',defaultTeam:'A'})},
  PentaClients: {getClient: () => ({lat:42,lng:-71})},
  PentaTeams: {listSync: () => [{name:'A'},{name:'B'}]},
  PentaAssignments: {assign: async () => { throw Error('offline'); }}
};
ctx.window = ctx;
vm.runInNewContext(['function _calendarVisit(', 'function _coverageRole(', 'function _coverageStaffed(', 'function _coverageExcluded(',
  'function _coverageRoute(', 'function _coverageStillCurrent(', 'function _computeFormImpact(',
  'function buildSchedule(c)', 'function jobStartMins(job)',
  'function _computeFormSuggestion(', 'async function _executeFormSuggestion(',
  'async function assignEmployee('].map(extract).join('\n'), ctx);
function preview(anchor,next=anchor) {
  return Array.from(ctx.buildSchedule({anchor,next,fc:'RMS - WEK'}), x=>x.date);
}
assert.equal(preview('10/26/2026')[1], '11/02/2026');
assert.equal(preview('01/05/2026','06/01/2026').length, 8);
assert.equal(preview('01/05/2026','06/01/2026')[1], '06/08/2026');
assert.equal(preview('06/01/2026','06/02/2026')[1], '06/08/2026');
assert.equal(preview('06/01/2026','06/05/2026')[1], '06/15/2026');
const monthly = {fc:'RMS - MON', calendar_monthly:true, anchor:'09/01/2026', next:'09/01/2026'};
const dates = c => Array.from(ctx.buildSchedule(c), x=>x.date);
assert.deepEqual(dates(monthly).slice(0,4), ['09/01/2026','10/06/2026','11/03/2026','12/01/2026']);
assert.equal(dates({...monthly,fc:'RMS - EFW'})[1],'09/29/2026');
assert.equal(dates({...monthly,calendar_monthly:false})[1],'09/29/2026');
assert.equal(dates({...monthly,anchor:'01/27/2028',next:'01/27/2028'})[1],'02/24/2028');
assert.equal(dates({...monthly,next:'10/07/2026'})[1],'11/03/2026');
const suggest = () => ctx._computeFormSuggestion({employee_id:'out'}, {severity:'red',affectedDates:[date]});
ctx.jobs = ['A','A','B','B','B'].map((team,i)=>({date,team,id:i+1,clientId:i+1,time:(10+i)+':00'}));
assert.equal(suggest(), null, 'two visits cannot use one opening');
ctx.jobs.pop();
assert.equal(suggest().payload.moves.length, 2);
ctx.jobs[1].time = '10:30';
assert.equal(suggest(), null, 'incoming appointments overlap');
ctx.jobs[1].time = '12:00';
assert.equal(suggest(), null, 'overlap with receiving team');
ctx.jobs[1].time = '11:00';
// 15-minute gaps. A 16-minute drive makes the second visit impossible.
ctx.getJobDurationMins = () => 45;
ctx.PentaDriveLegs.peek = (a,b) => ({mins:a.id===2 && b.id===3 ? 16 : 5,est:false});
assert.equal(suggest(),null);
ctx.PentaDriveLegs.peek = () => ({mins:15,est:true});
assert.match(suggest().summary,/estimated/);
const oldPlan = suggest();
ctx.PentaDriveLegs.peek = () => ({mins:10,est:false});
assert.equal(ctx._coverageStillCurrent(oldPlan.payload),false);
assert.equal(suggest().payload.moves[0].added_drive_minutes,10);
staff.C = staff.B;
ctx.PentaTeams.listSync = () => [{name:'A'},{name:'B'},{name:'C'}];
ctx.jobs.push({id:8,clientId:8,team:'C',date,time:'13:00'});
ctx.PentaDriveLegs.peek = (a,b) => ({mins:a.id==='officeC' || b.id===8 ? 2 : 10,est:false});
assert.equal(suggest().payload.moves[0].to_team,'C');
ctx.jobs.pop();
ctx.PentaTeams.listSync = () => [{name:'A'},{name:'B'}];
ctx.PentaDriveLegs.peek = () => null;
assert.equal(suggest(),null);
ctx.PentaDriveLegs.peek = () => ({mins:10,est:false});
staff.B.push({id:'worker1'},{id:'worker2'});
assert.equal(suggest().strategy,'move','do not remove the only driver');
staff.B.push({id:'X',role:['D']});
assert.equal(suggest().strategy,'move','slower donor crew would miss the next stop');
ctx.getJobDurationMins = () => 35;
staff.A.push({id:'second'});
ctx.PentaEmployees.getById = () => ({id:'uuid',legacy_roster_id:'out',role:['D'],defaultTeam:'A'});
assert.equal(ctx._computeFormImpact({type:'callout',employee_id:'uuid',payload:{'f-date':date}}).severity,'red');
async function run() {
  const swapPlan = suggest();
  assert.equal(swapPlan.strategy,'swap');
  const swap = () => ctx._executeFormSuggestion(swapPlan);
  ctx._pentaCan = () => false;
  assert.equal((await swap()).ok, false);
  ctx._pentaCan = () => true;
  assert.equal((await swap()).ok, false);
  assert.equal(ctx.dailyAssignments[date+'_'+swapPlan.payload.target_employee_id], undefined);
  let finish, done = false;
  ctx.PentaAssignments.assign = () => new Promise(resolve => {finish=resolve;});
  const pending = swap().then(r=>{done=true;return r;});
  await Promise.resolve();
  assert.equal(done,false);
  finish();
  assert.equal((await pending).ok,true);
  staff.B.length = 2;
  const plan = suggest();
  ctx.jobs[0].cancelled = true;
  assert.equal((await ctx._executeFormSuggestion(plan)).ok,false);
  ctx.jobs[0].cancelled = false;
  ctx._pentaJobWrite = async (_,args) => ({ok:false,queued:args.id===1});
  assert.equal((await ctx._executeFormSuggestion(plan)).ok,false);
  assert.equal(ctx.jobs[0].team,'B');
  assert.equal(ctx.jobs[1].team,'A');
  console.log('Coverage and recurrence checks passed');
}
run().catch(e=>{console.error(e);process.exitCode=1;});
