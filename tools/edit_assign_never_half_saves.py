import os, sys
os.chdir(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
sys.path.insert(0, 'tools')
from _apply_edits import load, save, replace_once

c = load()
# Tom 12/28: a move's remove step saved but its add step timed out, so
# the person landed on no team. Retry the add; if it still fails, put
# back the row(s) we removed so the move is all-or-nothing.
c = replace_once(c,
"""    var del = await sb.from('daily_assignments').update({ deleted_at: new Date().toISOString(), deleted_by: actorId })
      .eq('business_id', bid).eq('date', dateStr).eq('employee_id', dbEmpId).is('deleted_at', null);
    if (del.error) throw del.error;
    _cache = _cache.filter(function(r){ return !(r.date === dateStr && r.employee_id === dbEmpId); });

    var ins = await sb.from('daily_assignments').insert({
      business_id: bid, date: dateStr, team: team, employee_id: dbEmpId,
      status_type: statusType, notes: notes, created_by: actorId
    }).select().maybeSingle();
    if (ins.error) throw ins.error;""",
"""    var del = await sb.from('daily_assignments').update({ deleted_at: new Date().toISOString(), deleted_by: actorId })
      .eq('business_id', bid).eq('date', dateStr).eq('employee_id', dbEmpId).is('deleted_at', null).select('id');
    if (del.error) throw del.error;
    var _removedIds = (del.data || []).map(function (r) { return r.id; });

    var ins = null;
    for (var _try = 0; _try < 3; _try++) {
      if (_try) await new Promise(function (res) { setTimeout(res, 700 * _try); });
      ins = await sb.from('daily_assignments').insert({
        business_id: bid, date: dateStr, team: team, employee_id: dbEmpId,
        status_type: statusType, notes: notes, created_by: actorId
      }).select().maybeSingle();
      if (!ins.error) break;
    }
    if (ins.error) {
      if (_removedIds.length) {
        try {
          await sb.from('daily_assignments').update({ deleted_at: null, deleted_by: null })
            .eq('business_id', bid).in('id', _removedIds);
        } catch (eUndo) { console.error('[PentaAssignments.assign] could not put the old team back', eUndo); }
      }
      throw ins.error;
    }
    _cache = _cache.filter(function(r){ return !(r.date === dateStr && r.employee_id === dbEmpId); });""", 'assign all-or-nothing')
save(c)
print('ok')
