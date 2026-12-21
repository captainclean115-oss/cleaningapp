// Penta morning preview. No persistence, calls to dispatch services or background writes.
// Input times are local minutes. Work is person-minutes, never elapsed minutes.
window.PentaMorning = (function () {
  'use strict';
  const sum = (list, fn) => list.reduce((n,x,i) => n+fn(x,i),0);
  const within = (n,r) => !r || (n>=r[0] && n<=r[1]);
  const unique = rows => new Set(rows.map(x=>x.id)).size === rows.length;
  function plan(input) {
    const {teams,people,jobs,open,close,leg} = input;
    if (![teams,people,jobs].every(unique) || !teams.length || !(open>=0 && open<close && close<=1440))
      throw Error('Check the day, team list and duplicate IDs.');
    const home = new Map(teams.map((t,i)=>[t.id,i]));
    const staff = people.filter(e=>!e.out && !e.unavailable);
    const active = jobs.filter(j=>!j.cancelled);
    if (staff.some(e=>!home.has(e.team))) throw Error('Unrecognized home team.');
    const original = staff.map(e=>home.get(e.team));
    const locked = new Set(active.filter(j=>j.lock).map(j=>j.team));
    const maxStops = input.maxStops || 6;
    const crewLimit = c=>c.some(e=>e.trainee) ? input.traineeMax || 5 : input.maxCrew || 4;
    function crewOK(c) {
      return c.length>=2 && c.length<=crewLimit(c) && c.some(e=>e.driver) && c.some(e=>e.lead)
        && !c.some(e=>c.some(o=>(e.block||[]).includes(o.id)));
    }
    const counts = teams.map(t=>active.filter(j=>j.team===t.id).length);
    function layout(ids) {
      const crews = teams.map(()=>[]);
      ids.forEach((t,k)=>{if(t>=0) crews[t].push(staff[k]);});
      const changes = sum(ids,(t,k)=>Number(t!==original[k]));
      let score = changes*2;
      crews.forEach((c,i)=>{
        const wait = Math.max(open,...c.map(e=>e.ready || open))-open;
        score += !crewOK(c) ? (counts[i]*100 + c.length*6) : wait/8 + counts[i]*6/c.length;
      });
      return {ids,crews,changes,score};
    }
    // Keep several distinct staffing choices, including the original and
    // temporary standbys. A person belongs to at most one route all day.
    const base = layout(original);
    // Seed a simultaneous repair as well as single-person alternatives.
    // Otherwise a large board can exhaust the search on permutations of
    // the first few shortages and never try a known feasible combination.
    function repair() {
      const ids=original.slice();
      for(let i=0;i<teams.length;i++) {
        if(locked.has(teams[i].id)) continue;
        const ready=base.crews[i].filter(e=>!(e.ready>open));
        if(crewOK(ready)) {
          staff.forEach((e,k)=>{if(ids[k]===i && e.ready>open) ids[k]=-1;});
        }
      }
      let current=layout(ids.slice());
      for(let i=0;i<teams.length;i++) {
        if(!counts[i] || locked.has(teams[i].id) || crewOK(current.crews[i])) continue;
        let pick=null;
        ids.forEach((src,k)=>{
          if(src<0 || src===i || src!==original[k] || locked.has(teams[src].id) ||
             teams[src].office!==teams[i].office) return;
          const keep=current.crews[src].filter(e=>e!==staff[k]);
          if((counts[src] && !crewOK(keep)) || !crewOK(current.crews[i].concat(staff[k]))) return;
          const trial=ids.slice(); trial[k]=i;
          const option=layout(trial);
          if(!pick || option.score<pick.score) pick=option;
        });
        if(pick) {current=pick; ids.splice(0,ids.length,...pick.ids);}
      }
      return current;
    }
    const repaired=repair();
    const seeds=base.ids.join(',')===repaired.ids.join(',')?[base]:[base,repaired];
    let frontier=seeds, candidates=[];
    const seen=new Set(seeds.map(c=>c.ids.join(',')));
    const size = active.length>35 || teams.length>10 ? 5 : 12;
    for(let depth=0;depth<Math.min(5,teams.length+1);depth++) {
      const next=[];
      for(const state of frontier) {
        state.ids.forEach((src,k)=>{
          if(src!==original[k] || locked.has(teams[src].id)) return;
          for(let dst=-1;dst<teams.length;dst++) {
            if(dst===src || (dst<0 && !(staff[k].ready>open))) continue;
            if(dst>=0 && (teams[dst].office!==teams[src].office || locked.has(teams[dst].id))) continue;
            const ids=state.ids.slice(); ids[k]=dst;
            const key=ids.join(',');
            if(seen.has(key)) continue;
            seen.add(key);
            next.push(layout(ids));
          }
        });
      }
      frontier=next.sort((a,b)=>a.score-b.score).slice(0,size);
      candidates.push(...frontier);
    }
    // A locked visit cannot be traded away for a higher count of easy stops.
    const rank=(a,b)=>a.lostLocks-b.lostLocks || a.missed.length-b.missed.length || a.cost-b.cost;
    const memo = new Map();
    function drive(a,b) {
      if(!a || !b) return null;
      if(!memo.has(a)) memo.set(a,new Map());
      const cache=memo.get(a);
      if(!cache.has(b)) {
        const d=leg(a,b);
        cache.set(b,d && Number.isFinite(d.mins) && d.mins>=0 ? {m:Math.ceil(d.mins),est:!!d.est} : null);
      }
      return cache.get(b);
    }
    function route(t,c,order,fixed) {
      if(!order.length) return {stops:[],minutes:0,cost:0,est:false,end:open};
      if(!crewOK(c) || !t.point || order.length>maxStops) return null;
      let prev=t.point, minutes=0, est=false;
      const stops=[];
      for(const job of order) {
        if(job.issue || !Number.isFinite(job.start) || !Number.isFinite(job.work) || job.work<=0 ||
           (job.required && t.id!==job.required) || (job.lock && t.id!==job.team) ||
           c.some(e=>(job.avoid||[]).includes(e.id))) return null;
        const d=drive(prev,job.point);
        if(!d) return null;
        const span=job.lock || fixed ? 0 : input.flex ?? 60;
        const lo=Math.max(job.start-span,job.hard?.[0]??0);
        const hi=Math.min(job.start+span,job.hard?.[1]??1440);
        stops.push({job,lo,hi,duration:Math.ceil(job.work/c.length),travel:d.m});
        minutes+=d.m; est ||= d.est; prev=job.point;
      }
      const back=drive(prev,t.point);
      if(!back) return null;
      minutes+=back.m; est ||= back.est;
      // Work backward from the depot deadline before choosing arrivals.
      let deadline=Math.min(close,...c.map(e=>e.until??close))-back.m;
      for(let k=stops.length-1;k>=0;k--) {
        const x=stops[k];
        x.hi=Math.min(x.hi,deadline-x.duration);
        deadline=x.hi-x.travel;
      }
      let end=Math.max(open,...c.map(e=>e.ready??open)), cost=minutes;
      for(const x of stops) {
        const j=x.job;
        const earliest=Math.max(end+x.travel,x.lo);
        if(earliest>x.hi) return null;
        const wanted=j.soft ? Math.min(j.soft[1],Math.max(j.soft[0],j.start)) : j.start;
        x.at=Math.min(x.hi,Math.max(earliest,wanted));
        x.end=end=x.at+x.duration;
        x.team=t.id;
        x.changed=t.id!==j.team || x.at!==j.start;
        x.bent=!within(x.at,j.soft) || !!(j.preferred && j.preferred!==t.id);
        cost+=(x.changed?15:0)+(t.id!==j.team?12:0)+Math.abs(x.at-j.start)*0.4+(x.bent?45:0);
      }
      return {stops,minutes,est,end:end+back.m,cost,back:back.m};
    }
    const priority=j=>j.lock?0:j.required?1:j.hard?2:3;
    const queue=active.slice().sort((a,b)=>priority(a)-priority(b)||a.start-b.start);
    function allocate(state,fixed) {
      const empty=teams.map(t=>route(t,[],[],fixed));
      let beam=[{routes:empty,missed:[],lostLocks:0,cost:state.changes*12}];
      for(const j of queue) {
        const next=[];
        for(const row of beam) {
          next.push({...row,missed:row.missed.concat(j),lostLocks:row.lostLocks+Number(!!j.lock),cost:row.cost+(3-priority(j))*1000});
          const origin=teams[home.get(j.team)];
          if(!origin || !origin.office || j.issue) continue;
          teams.forEach((t,i)=>{
            if(t.office!==origin.office || (fixed && t!==origin) || !crewOK(state.crews[i])) return;
            if(row.missed.some(x=>x.lock && x.team===t.id)) return;
            const before=row.routes[i], ids=before.stops.map(x=>x.job);
            for(let at=0;at<=ids.length;at++) {
              const order=ids.slice(); order.splice(at,0,j);
              const r=route(t,state.crews[i],order,fixed);
              if(!r) continue;
              const routes=row.routes.slice(); routes[i]=r;
              next.push({routes,missed:row.missed,lostLocks:row.lostLocks,cost:row.cost+r.cost-before.cost});
            }
          });
        }
        beam=next.sort(rank).slice(0,fixed?1:size);
      }
      const result=beam[0];
      result.routes=result.routes.map((r,i)=>({...r,team:teams[i].id,crew:state.crews[i]}));
      result.minutes=sum(result.routes,r=>r.minutes);
      result.moves=staff.flatMap((e,k)=>state.ids[k]===original[k]?[]:[{person:e,to:teams[state.ids[k]]?.id||'Standby'}]);
      result.covered=active.length-result.missed.length;
      return result;
    }
    const baseline=allocate(base,true);
    const chosen=seeds.slice(1).concat(candidates.sort((a,b)=>a.score-b.score).slice(0,size));
    const best=[baseline,allocate(base,false),...chosen.map(c=>allocate(c,false))].sort(rank)[0];
    return {baseline,best,total:active.length,cancelled:jobs.filter(j=>j.cancelled),layouts:chosen.length+1};
  }

  const esc = v=>String(v??'').replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';');
  const hm = n=>String(Math.floor(n/60)).padStart(2,'0')+':'+String(n%60).padStart(2,'0');
  const clock = n=>((Math.floor(n/60)+11)%12+1)+':'+hm(n).slice(3)+(n>=720?' PM':' AM');
  const mins = v=>Number(v.slice(0,2))*60+Number(v.slice(3));
  function mount(root,data) {
    const el=root.attachShadow({mode:'open'});
    el.innerHTML=`<style>
    :host{display:block;color:#183a38;background:#f4f6f2;font:15px/1.45 system-ui,sans-serif;text-align:left}
    *{box-sizing:border-box}header,main{max-width:1300px;margin:auto;padding:20px}
    header{display:flex;justify-content:space-between;align-items:center;gap:10px}
    h1,h2,h3,p{margin:0}h1{font-size:27px;letter-spacing:-.8px}h2{font-size:18px}h3{font-size:15px}
    small,.sub{font-size:12px;color:#47625f}strong{font-variant-numeric:tabular-nums}
    main{display:grid;grid-template-columns:310px minmax(0,1fr);gap:18px;padding-top:0}
    section,aside,details{background:white;border:1px solid #d6e0d9;border-radius:14px;padding:16px;margin-bottom:12px}
    aside{align-self:start}button,select,input{font:inherit;color:inherit;border:1px solid #c4d2cf;border-radius:7px;background:white;padding:7px;max-width:100%}
    button,summary,select,input[type=checkbox]{cursor:pointer}button{font-weight:650}
    .row{display:flex;gap:6px;align-items:center;justify-content:space-between;margin:7px 0;flex-wrap:wrap}
    label,select,input{font-size:13px}input[type=checkbox]{accent-color:#08756b}
    form h3{margin-top:15px;border-top:1px solid #edf1ef;padding-top:8px}
    .go{background:#10665e;color:white;border:0;width:100%;padding:12px;margin:10px 0}
    .metrics{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;background:#113f3b;color:white}
    .metrics b{font-size:25px;display:block}.metrics small{color:#cce3dc}.warn{background:#fff1d9;color:#774013}
    .change{color:#855011;background:#fff5df;padding:2px 6px;border-radius:6px;font-size:12px}
    .stop{display:grid;grid-template-columns:92px minmax(0,1fr) auto;gap:10px;border-top:1px solid #e4ece7;padding:11px 0;font-size:14px}
    .stop small{display:block}.wrap{overflow-wrap:anywhere}.tag{letter-spacing:1.5px;font-size:11px;font-weight:750;color:#126a60}
    @media(max-width:740px){main{display:block}main,header{padding:12px}h1{font-size:22px}.stop{grid-template-columns:80px 1fr}.stop>small{grid-column:2}section,aside{padding:12px}}
    </style><header><div><div class="tag">PENTA · ${data.demo?'STAGING · SYNTHETIC DAY':'PREVIEW ONLY'}</div>
    <h1>Morning coverage</h1><div class="sub">${esc(data.date)} · No schedule changes or messages</div></div>
    <button id="reset">Reset</button></header><main><aside><form>
    <h2>Morning changes</h2>
    <div class="row"><label>Leave after<br><input required type="time" name="open" value="${hm(data.open)}"></label>
    <label>Return by<br><input required type="time" name="close" value="${hm(data.close)}"></label></div>
    <label class="row">Max arrival shift<select name="flex"><option value="0">None</option><option value="30">30 min</option><option value="60" selected>60 min</option><option value="90">90 min</option></select></label>
    <button class="go" type="submit">Compare morning plans</button>
    <small>D = driver · TL = team leader. Set availability at the office. A late employee delays departure for the whole crew unless reassigned or held back.</small>
    ${data.teams.map(t=>`<h3>${esc(t.id)}</h3>`+data.people.map((e,i)=>e.team!==t.id?'':`<div class="row"><label>${esc(e.name)} <small>${e.driver?'D ':''}${e.lead?'TL':''}</small></label>
    <select name="s${i}" aria-label="${esc(e.name)} status" ${e.unavailable?'disabled':''}><option value="in">On time</option><option value="out" ${e.out?'selected':''}>Out</option><option value="late" ${!e.out&&e.ready>data.open?'selected':''}>Late</option></select>
    <input name="a${i}" aria-label="${esc(e.name)} available at" type="time" value="${hm(e.ready||data.open)}"></div>`).join('')).join('')}
    <h3>Client changes</h3><small>Lock keeps the original team and time. Cancel removes the visit from this preview.</small>
    ${data.jobs.map((j,i)=>`<div class="row" style="font-size:13px"><span>${esc(j.team)} · ${esc(j.name)} <small>${j.start==null?'':clock(j.start)}</small></span>
    <span><label><input type="checkbox" name="l${i}" ${j.lock?'checked disabled':''}>Lock</label> <label><input aria-label="Cancel ${esc(j.name)}" type="checkbox" name="c${i}" ${j.cancelled?'checked':''} ${j.removed?'disabled':''}>Cancel</label></span></div>`).join('')}
    <button class="go" type="submit">Compare morning plans</button></form></aside>
    <div class="wrap" id="result" aria-live="polite"></div></main>`;
    const form=el.querySelector('form'), fields=form.elements, result=el.getElementById('result');
    function sync() {
      data.people.forEach((e,i)=>{
        const late=fields['s'+i].value==='late';
        fields['a'+i].hidden=!late; fields['a'+i].required=late;
      });
    }
    function run() {
      sync();
      const input={...data,open:mins(fields.open.value),close:mins(fields.close.value),flex:Number(fields.flex.value),
        people:data.people.map((e,i)=>({...e,out:e.unavailable || fields['s'+i].value==='out',
          ready:fields['s'+i].value==='late'?mins(fields['a'+i].value):0})),
        jobs:data.jobs.map((j,i)=>({...j,lock:j.lock || fields['l'+i].checked,cancelled:j.removed || fields['c'+i].checked}))};
      try {
        if(input.open<(data.earliest||0)) throw Error('Choose a departure at or after the current time.');
        if(input.people.some(e=>!e.out && e.ready && e.ready<=input.open)) throw Error('Late arrival must be after departure. Check availability.');
        const {baseline,best,total,cancelled,layouts}=plan(input);
        const edits=best.routes.flatMap(r=>r.stops.filter(s=>s.changed || s.bent));
        result.innerHTML=`<section class="metrics"><div><small>Visits covered</small><b>${best.covered} / ${total}</b></div><div><small>Drive minutes</small><b>${best.minutes}</b></div><div><small>Client reviews</small><b>${edits.length}</b></div></section>
        <section><h2>Dispatcher review</h2><p>Keeping original teams and times covers ${baseline.covered} of ${total} after these changes. Compared ${layouts} crew arrangements.</p>
        <p class="sub">Limited search, not a guarantee of the best route. Drive times include both office legs for planned stops only. ${data.demo?'Synthetic travel times.':best.routes.some(r=>r.est)?'Includes estimated travel.':'Cached road times.'} Check breaks, overtime and live traffic before dispatch.</p>
        ${best.moves.map(m=>`<p class="row"><strong>${esc(m.person.name)}</strong> ${esc(m.person.team)} → ${esc(m.to)}</p>`).join('')}
        ${cancelled.length?`<p class="sub">Cancelled · ${cancelled.map(j=>esc(j.name)).join(', ')}</p>`:''}</section>
        ${best.missed.length?`<section class="warn"><h2>Needs coverage · ${best.missed.length}</h2>${best.missed.map(j=>`<p>${esc(j.team)} · ${esc(j.name)} — ${esc(j.issue || (j.lock?'Locked stop needs manual review':j.required?'Check required team '+j.required+' and time':'No feasible placement found in this search'))}</p>`).join('')}</section>`:''}
        ${best.routes.map(r=>`<section><div class="row"><h2>${esc(r.team)}</h2><strong>${r.stops.length?r.minutes+' min driving · back '+clock(r.end):'No route'}</strong></div>
        <p class="sub" style="margin-bottom:10px">${r.crew.map(e=>esc(e.name)+(e.ready>input.open?' ('+clock(e.ready)+')':'')).join(' · ')||'No crew'}</p>
        ${r.stops.map(x=>`<div class="stop"><strong>${clock(x.at)}</strong><div>${esc(x.job.name)} ${x.job.lock?' · Locked':''}
        ${x.changed?`<small>Was ${esc(x.job.team)} at ${clock(x.job.start)}</small>`:''}
        ${x.changed||x.bent?`<span class="change">${x.bent?'Preference review':'Review change'}</span>`:''}</div>
        <small>${x.travel} min drive · ${x.duration} min clean</small></div>`).join('')}
        ${r.stops.length?`<small>Return drive · ${r.back} min</small>`:''}</section>`).join('')}`;
      } catch(err) { result.textContent=err.message; }
    }
    form.oninput=()=>{sync();result.textContent='Inputs changed. Compare again to refresh the plan.';};
    form.onsubmit=e=>{e.preventDefault();run();if(innerWidth<740) result.scrollIntoView();};
    el.getElementById('reset').onclick=()=>{form.reset();run();};
    run();
  }
  return {plan,mount};
})();
