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
const ctx = {
  alert() {}, console: {warn() {}, log() {}}, dailyAssignments: {}, dailyAssignmentDetails: {},
  saveDailyAssignments() {}, _refreshCalIfActive() {}, saveJobs() {}, _haversineMiles: () => 1,
  getJobDurationMins: () => 60, jobs: [],
  PentaEmployees: {getById: () => ({id:'out',defaultTeam:'A'})},
  PentaClients: {getClient: () => ({lat:42,lng:-71})},
  PentaTeams: {listSync: () => [{name:'A'},{name:'B'}]},
  PentaAssignments: {assign: async () => { throw Error('offline'); }}
};
ctx.window = ctx;
vm.runInNewContext(['function buildSchedule(c)', 'function jobStartMins(job)',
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
async function run() {
  const swap = () => ctx._executeFormSuggestion({payload:{type:'swap',target_employee_id:'X',original_team:'B',date}});
  ctx._pentaCan = () => false;
  assert.equal((await swap()).ok, false);
  ctx._pentaCan = () => true;
  assert.equal((await swap()).ok, false);
  assert.equal(ctx.dailyAssignments[date+'_X'], undefined);
  let finish, done = false;
  ctx.PentaAssignments.assign = () => new Promise(resolve => {finish=resolve;});
  const pending = swap().then(r=>{done=true;return r;});
  await Promise.resolve();
  assert.equal(done,false);
  finish();
  assert.equal((await pending).ok,true);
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
