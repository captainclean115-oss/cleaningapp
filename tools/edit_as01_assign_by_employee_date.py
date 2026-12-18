#!/usr/bin/env python3
"""as01: team moves stick even when this device's copy is out of date.

assign()/unassign() soft-deleted the old row by the id this device had
cached. When another device (or the Teams tab on a stale copy) had
already replaced that row, the delete hit a dead row, the insert then
collided with the real active row (409, unique per date+employee), and
the move silently rolled back. Now the old row is found by
(business, date, employee) on the server, so whatever is active there
is the one replaced.
"""
import sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _apply_edits import load, save, replace_once

c = load()
c = replace_once(c,
"""    // Soft-delete any existing active row for this (date, employee) pair.
    if (existing) {
      var del = await sb.from('daily_assignments').update({ deleted_at: new Date().toISOString(), deleted_by: actorId }).eq('id', existing.id);
      if (del.error) throw del.error;
      _cache = _cache.filter(function(r){ return r.id !== existing.id; });
    }
""",
"""    // Soft-delete whatever row is ACTIVE ON THE SERVER for this (date,
    // employee) -- not just the id this device cached. as01: a stale
    // cache (another device already replaced the row) made the insert
    // below collide with the real active row and the move roll back.
    var del = await sb.from('daily_assignments').update({ deleted_at: new Date().toISOString(), deleted_by: actorId })
      .eq('business_id', bid).eq('date', dateStr).eq('employee_id', dbEmpId).is('deleted_at', null);
    if (del.error) throw del.error;
    _cache = _cache.filter(function(r){ return !(r.date === dateStr && r.employee_id === dbEmpId); });
""", "as01 assign")
c = replace_once(c,
"""    var existing = _byKey[dateStr + '_' + dbEmpId];
    if (!existing) return false;
    if (team && existing.team !== team) return false;  // not the assignment they meant
    var actorId = await _currentUserId(); // PR #136
    var res = await sb.from('daily_assignments').update({ deleted_at: new Date().toISOString(), deleted_by: actorId }).eq('id', existing.id);
    if (res.error) throw res.error;
    _cache = _cache.filter(function(r){ return r.id !== existing.id; });
""",
"""    var existing = _byKey[dateStr + '_' + dbEmpId];
    if (!existing) return false;
    if (team && existing.team !== team) return false;  // not the assignment they meant
    var actorId = await _currentUserId(); // PR #136
    var ubid = await _businessId();
    // as01: by (date, employee) on the server, same as assign().
    var res = await sb.from('daily_assignments').update({ deleted_at: new Date().toISOString(), deleted_by: actorId })
      .eq('business_id', ubid).eq('date', dateStr).eq('employee_id', dbEmpId).is('deleted_at', null);
    if (res.error) throw res.error;
    _cache = _cache.filter(function(r){ return !(r.date === dateStr && r.employee_id === dbEmpId); });
""", "as01 unassign")
save(c)
print("as01 applied")
