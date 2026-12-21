// Synthetic dispatch checks. Includes independent checks of both drive legs
// and service duration, not just the objective reported by the planner.
const assert=require('node:assert/strict'),fs=require('fs'),path=require('path'),vm=require('vm');
const {sample,html}=require('../tools/morning-stage.cjs');
const read=f=>fs.readFileSync(path.join(__dirname,'..',f),'utf8');
const app=read('index.html'), engine=read('tools/morning.js'), board=read('tools/morning-board.js');
assert(app.includes(engine) && app.includes(board) && html().includes(engine));
assert(!/supabase|fetch\(|localStorage|<script src=/i.test(html()));
const ctx={window:{}};
vm.runInNewContext(engine,ctx);
const {plan}=ctx.window.PentaMorning;
function verify(d) {
  const before=JSON.stringify(d),p=plan(d),best=p.best;
  assert.equal(JSON.stringify(d),before);
  const ids=[],staff=new Set();
  let total=0;
  for(const r of best.routes){
    const team=d.teams.find(t=>t.id===r.team);
    for(const e of r.crew) {
      assert(!staff.has(e.id) && !e.out);
      assert.equal(d.teams.find(t=>t.id===e.team).office,team.office);
      staff.add(e.id);
    }
    if(!r.stops.length)continue;
    assert(r.crew.length>=2 && r.crew.length<=4);
    assert(r.crew.some(e=>e.driver)&&r.crew.some(e=>e.lead));
    assert(r.stops.length<=(d.maxStops||6));
    for(const e of r.crew) assert(!r.crew.some(x=>e.block?.includes(x.id)));
    let end=Math.max(d.open,...r.crew.map(e=>e.ready||0)),point=team.point;
    for(const x of r.stops) {
      const j=x.job;
      assert(!j.cancelled && !ids.includes(j.id));ids.push(j.id);
      assert(!j.required || j.required===team.id);
      assert(!j.lock || j.team===team.id && j.start===x.at);
      assert(!j.hard || j.hard[0]<=x.at && j.hard[1]>=x.at);
      assert(!r.crew.some(e=>j.avoid?.includes(e.id)));
      assert(Math.abs(j.start-x.at)<=(d.flex??60));
      const travel=Math.ceil(d.leg(point,j.point).mins);
      assert(end+travel<=x.at);
      end=x.at+Math.ceil(j.work/r.crew.length);
      total+=travel;point=j.point;
    }
    const back=Math.ceil(d.leg(point,team.point).mins);
    total+=back;
    assert.equal(end+back,r.end);assert(r.end<=d.close);
  }
  assert.equal(total,best.minutes);
  assert.equal(ids.length,best.covered);
  assert.deepEqual([...ids,...best.missed.map(j=>j.id)].sort(),d.jobs.filter(j=>!j.cancelled).map(j=>j.id).sort());
  return p;
}
let d=sample(), p=verify(d);
assert.equal(p.baseline.covered,6); assert.equal(p.best.covered,10);
assert(p.best.moves.some(m=>m.to==='B1') && p.best.moves.some(m=>m.to==='Standby'));
d=sample();d.people[3].out=true;
assert(verify(d).best.routes.some(r=>r.stops.some(x=>x.team!==x.job.team)));
d=sample();d.people.forEach(e=>e.driver=false);assert.equal(verify(d).best.covered,0);
d=sample();d.jobs.forEach(j=>j.cancelled=true);assert.equal(verify(d).total,0);
d=sample();d.leg=()=>null;assert.equal(verify(d).best.covered,0);
d=sample();d.teams[0].office='Separate';d.jobs[0].lock=true;
assert(verify(d).best.missed.some(j=>j.id==='Ash'));
d=sample();d.people.push(d.people[0]);assert.throws(()=>plan(d));
d=sample();d.maxStops=1;assert(verify(d).best.covered<=4);
d=sample();d.jobs[0].avoid=d.people.map(e=>e.id);assert(verify(d).best.missed.some(j=>j.id==='Ash'));
d=sample();d.close=530;assert.equal(verify(d).best.covered,0);
for(let seed=1;seed<=36;seed++) {
  const x=sample();
  x.flex=[0,30,60][seed%3];
  x.close=910+seed*2;
  x.people.forEach((e,i)=>{
    e.out=(seed*7+i*3)%11<2;
    e.ready=(seed+i)%4===0?565:0;
    e.block=[x.people[(i+seed)%12].id].filter(id=>id!==e.id);
  });
  x.jobs.forEach((j,i)=>{j.cancelled=(i+seed)%5===0;j.lock=(i+seed)%9===0;});
  verify(x);
}
console.log('Morning constraints passed, including 36 combined disruption scenarios');
// Board adapter with UUID assignments, legacy roster keys and a restricted view.
const ready={isReady:()=>true};
const rows=[{id:'a',name:'A',team:'B1',status:'active',role:['TL']},
  {id:'b',name:'B',team:'B1',status:'active',role:['D']},
  {id:'c',name:'C',team:'B2',status:'active',role:['TL']}];
const day='2030-01-08', visit={id:'V',team:'B1',date:day,clientId:'x',quotedMin:90};
Object.assign(ctx,{
  _pentaBusinessTimezone:()=> 'America/New_York',_bizHM:()=> '06:00',
  PentaEmployees:{...ready,getById:id=>rows.find(e=>e.id===id)},PentaJobs:ready,PentaAssignments:ready,
  PentaEmployeeCompat:{...ready,pairsFor:()=>({hard:[]})},PentaClientAvoid:{...ready,listFor:()=>[]},
  jobs:[visit,{...visit,id:'hidden',team:'B2'}],_pentaCanSeeTeam:t=>t==='B1',
  getUnifiedRoster:()=>rows.map(e=>({id:'legacy-'+e.id,uuid:e.id,defaultTeam:e.team})),
  _pentaSchedEffectiveTeam:(id,date,row)=>row.defaultTeam,
  _coverageRole:(e,code)=>!!e.role?.includes(code),_driveOfficeFor:()=>[0,0],
  PentaOffices:{getDepotForTeam:()=>({id:'hq'})},PentaClients:{getClient:()=>({uuid:'cx',fn:'Test'})},
  jobStartMins:()=>550,PentaMoveGuard:{timeWindow:()=>null},_getJobCoords:()=>[1,1],
  PentaDriveLegs:{peek:()=>({mins:10,est:true})}
});
vm.runInNewContext(board,ctx);
const capture=()=>ctx.window.PentaMorningBoard.snapshot(day,{max_houses_per_team_per_day:6});
const snap=capture();
assert.equal(snap.people.length,2);assert.equal(snap.jobs.length,1);
assert.equal(plan(snap).best.covered,1);
rows[0].availDays=['Mon','Wed'];
assert.equal(plan(capture()).best.covered,0,'honor roster adapter availability');
rows[0].availDays=['Tue'];
assert.equal(plan(capture()).best.covered,1);
visit.actual_start_at='started';assert.throws(capture,/started/);
delete visit.actual_start_at;
ctx.PentaAssignments={isReady:()=>false};assert.throws(capture,/loading/);
console.log('Visible-team snapshot and pre-departure guards passed');
// Multiple simultaneous shortages across larger boards. Every group is
// independently recoverable. All teams can share the same depot.
for(const copies of [2,4,6]) {
  const a=sample(), big={...a,teams:[],people:[],jobs:[]};
  for(let i=0;i<copies;i++){
    const key=id=>i+'-'+id;
    big.teams.push(...a.teams.map(t=>({...t,id:key(t.id)})));
    big.people.push(...a.people.map(e=>({...e,id:key(e.id),team:key(e.team)})));
    big.jobs.push(...a.jobs.map(j=>({...j,id:key(j.id),team:key(j.team),
      required:j.required && key(j.required),preferred:j.preferred && key(j.preferred),avoid:j.avoid.map(key)})));
  }
  const x=verify(big);
  assert.equal(x.best.covered,x.total);
  console.log(big.teams.length+' teams, '+x.best.covered+'/'+x.total+' visits covered');
}
