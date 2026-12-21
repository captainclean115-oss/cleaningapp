// Read-only bridge. Never inject the dispatcher's app, sessions or database into the staging file.
window.PentaMorningBoard = (function () {
  function allowed() {
    return ['owner','admin','manager','dispatcher'].includes(getCurrentAppRole()) &&
      !document.body.classList.contains('in-portal') && !window.calTeamFilter &&
      _pentaCan('do_assign_teams') && _pentaCan('do_move_job');
  }
  function snapshot(day,cfg) {
    const now=new Date(), tz=_pentaBusinessTimezone();
    const today=new Intl.DateTimeFormat('sv-SE',{timeZone:tz}).format(now);
    if(!day || day<today) throw Error('Choose today or a future date.');
    const [h,m]=_bizHM(now,tz).split(':').map(Number);
    const earliest=day===today?h*60+m:0;
    const weekday=['sun','mon','tue','wed','thu','fri','sat'][new Date(day+'T12:00:00').getDay()];
    if(![PentaEmployees,PentaAssignments,PentaJobs,PentaEmployeeCompat,PentaClientAvoid].every(a=>a.isReady()))
      throw Error('Wait for staff, assignments, exclusions and visits to finish loading.');
    const dayJobs=jobs.filter(j=>j.date===day && _pentaCanSeeTeam(j.team));
    if(dayJobs.some(j=>!j.cancelled && (j.done || j.actual_start_at || j.actual_end_at)))
      throw Error('This preview starts at the office. A visit has already started or finished.');
    const people=[];
    for(const row of getUnifiedRoster(day)) {
      if(row.work_type==='admin') continue;
      const e=PentaEmployees.getById(row.uuid||row.id)||PentaEmployees.getByLegacyRosterId(row.id);
      const team=_pentaSchedEffectiveTeam(e?.id||row.id,day,row);
      if(!team || !_pentaCanSeeTeam(team)) continue;
      if(!e) throw Error('Resolve unmapped staff before planning.');
      if(e.work_type==='admin' || e.status!=='active') continue;
      const days=e.available_days?.length ? e.available_days : e.availDays;
      const unavailable=!!(days?.length && !days.some(d=>String(d).slice(0,3).toLowerCase()===weekday));
      people.push({id:e.id,name:e.name||row.name,team,unavailable,out:unavailable,trainee:e.is_trainee,
        driver:_coverageRole(e,'D'),lead:_coverageRole(e,'TL'),
        block:PentaEmployeeCompat.pairsFor(e.id).hard});
    }
    const names=new Set([...dayJobs,...people].map(r=>r.team).filter(Boolean));
    const teams=Array.from(names,id=>{
      const point=_driveOfficeFor(id), office=PentaOffices.getDepotForTeam(id);
      if(!point || !office) throw Error('Missing office location for '+id+'. Check office assignments.');
      return {id,point,office:office.id||[point.lat,point.lng].join(',')};
    });
    const visits=dayJobs.map(j=>{
      const c=PentaClients.getClient(j.clientId), start=jobStartMins(j);
      const prefName=c?.pref_team_id && PentaTeams.getById(c.pref_team_id)?.name;
      const preferred=prefName && _pentaCanSeeTeam(prefName) ? prefName : null;
      const range=c && PentaMoveGuard.timeWindow(c.pref_time);
      const work=Number(j.quotedMin || getClientQuotedMinutes(j.clientId));
      const point=_getJobCoords(j);
      const issue=!j.team?'Unassigned team':!c?.uuid?'Client not loaded':!point?'Missing coordinates':
        start==null?'Needs an arrival time':!(work>0)?'Missing labor estimate':
        c.status==='paused'||c.status==='inactive'?'Check client status':
        c.pref_team_is_hard&&!preferred?'Unknown required team':
        c.pref_time_is_hard&&c.pref_time!=='anytime'&&!range?'Unknown required arrival window':
        c.pref_day_is_hard&&!prefDayParse(c.pref_day).includes(weekday)?'Check required day':null;
      const cancelled=!!(j.cancelled||j.cancelled_at);
      return {id:j.id,name:c?[c.fn,c.ln].join(' '):j.clientName||'Unknown client',team:j.team,start,work,point,issue,
        lock:!!(j.confirmed||j.locked||j.isMultiVisitDay||(earliest && start<=earliest+30)),
        cancelled,removed:cancelled,preferred,required:c?.pref_team_is_hard?preferred:null,
        hard:c?.pref_time_is_hard?range:null,soft:c?.pref_time_is_hard?null:range,
        avoid:c?.uuid?PentaClientAvoid.listFor(c.uuid):[]};
    });
    return {date:day,earliest,open:Math.max(450,earliest),close:1020,teams,people,jobs:visits,
      maxStops:cfg.max_houses_per_team_per_day,maxCrew:cfg.max_crew_size_normal,traineeMax:cfg.max_crew_size_with_trainee,
      leg:(a,b)=>PentaDriveLegs.peek(a,b)};
  }
  async function show() {
    if(!allowed() || document.getElementById('morning-preview')) return;
    const day=dateKey(calDate);
    const dialog=document.createElement('dialog');
    dialog.id='morning-preview';
    dialog.style.cssText='width:min(1220px,96vw);height:94vh;border:0;border-radius:12px;padding:0;background:#f4f6f2;color:#183a38';
    dialog.innerHTML='<button type="button" style="position:sticky;top:0;width:100%;background:#143c39;color:white;border:none;padding:10px;cursor:pointer;z-index:1">Close preview · Return to schedule</button><div>Checking schedules…</div>';
    document.body.append(dialog);
    dialog.onclose=()=>dialog.remove();
    dialog.firstChild.onclick=()=>dialog.close();
    dialog.showModal();
    const host=dialog.lastChild;
    try {
      const config=(await _pentaSchedLoadConfig()).config;
      if(!allowed() || !dialog.open || dateKey(calDate)!==day) return dialog.close();
      if(!config.max_houses_per_team_per_day) throw Error('Load scheduling rules before comparing crews.');
      const input=snapshot(day,config);
      host.textContent='';
      PentaMorning.mount(host,input);
    } catch(e) { host.textContent=e.message; }
  }
  function render() {
    const wrap=document.getElementById('smart-day-wrap');
    if(!wrap || wrap.style.display==='none' || !allowed()) return;
    const button=document.createElement('button');
    button.type='button'; button.textContent='Morning coverage · Preview all visible teams';
    button.style.cssText='width:100%;border:0;background:#12665c;color:white;padding:13px;border-radius:12px;margin-top:8px;font:600 15px system-ui;cursor:pointer';
    button.onclick=show;
    wrap.append(button);
  }
  return {render,snapshot};
})();
