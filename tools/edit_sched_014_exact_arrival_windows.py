#!/usr/bin/env python3
"""Scheduling Intelligence Engine, Phase 1, Step 7 support -- exact
arrival windows.

The client-preferences roster (Dec 10, 2026) gives every client an exact
2-hour arrival window (scheduled time +/- 1 hour, the canonical window),
e.g. 9:30 AM-11:30 AM. clients.preferred_time_window only knew named
buckets (morning, 10_to_1, ...). This lets it also hold an exact window
stored as "HH:MM-HH:MM" (24h), e.g. "09:30-11:30":

  * the engine's time check understands it (job start must fall inside)
  * labels show it as "9:30 AM-11:30 AM"
  * the client editor keeps it as a selectable option so saving the
    client does not wipe it

Named buckets keep working exactly as before.
"""
import sys
sys.path.insert(0, "tools")
from _apply_edits import apply_edits

HELPERS = r'''function prefDayFormat(s) {
  var days = prefDayParse(s);
  return days.map(function(d){ return PREF_DAY_LABEL[d]; }).join(' · ');
}

// Exact arrival window stored in preferred_time_window as "HH:MM-HH:MM"
// (24h). Returns [startMins, endMins] or null for named buckets/junk.
function prefTimeExactRange(v) {
  var m = /^(\d{1,2}):(\d{2})-(\d{1,2}):(\d{2})$/.exec(String(v || '').trim());
  if (!m) return null;
  var a = (+m[1]) * 60 + (+m[2]), b = (+m[3]) * 60 + (+m[4]);
  if (a >= b || b > 1440) return null;
  return [a, b];
}
function _prefMinsLabel(mins) {
  var h = Math.floor(mins / 60), mm = mins % 60;
  var ap = h >= 12 ? 'PM' : 'AM', h12 = h % 12 === 0 ? 12 : h % 12;
  return h12 + ':' + (mm < 10 ? '0' : '') + mm + ' ' + ap;
}
// One place to turn a stored preferred time into words.
function prefTimeLabel(v) {
  if (!v) return '';
  if (typeof PREF_TIME_LABEL !== 'undefined' && PREF_TIME_LABEL[v]) return PREF_TIME_LABEL[v];
  var r = prefTimeExactRange(v);
  return r ? (_prefMinsLabel(r[0]) + '–' + _prefMinsLabel(r[1])) : String(v);
}'''

edits = [
    ("helpers after prefDayFormat",
     """function prefDayFormat(s) {
  var days = prefDayParse(s);
  return days.map(function(d){ return PREF_DAY_LABEL[d]; }).join(' · ');
}""",
     HELPERS),

    ("engine understands exact windows",
     """  var range = _SCHED_TIME_WINDOWS[prefTime];
  if (!range) return true;""",
     """  var range = _SCHED_TIME_WINDOWS[prefTime]
    || (typeof prefTimeExactRange === 'function' ? prefTimeExactRange(prefTime) : null);
  if (!range) return true;"""),

    ("client card label",
     """c.pref_time ? (PREF_TIME_LABEL[c.pref_time] || c.pref_time) : ''].filter(Boolean).join(' · ')}</div>` : ''}""",
     """c.pref_time ? prefTimeLabel(c.pref_time) : ''].filter(Boolean).join(' · ')}</div>` : ''}"""),

    ("schedule pref label",
     """var prefTimeTxt = cl2 && cl2.pref_time ? (PREF_TIME_LABEL[cl2.pref_time] || cl2.pref_time) : '';""",
     """var prefTimeTxt = cl2 && cl2.pref_time ? prefTimeLabel(cl2.pref_time) : '';"""),

    ("job card label",
     """(c.pref_time && typeof PREF_TIME_LABEL !== 'undefined' ? (PREF_TIME_LABEL[c.pref_time] || c.pref_time) : '—')""",
     """(c.pref_time ? (typeof prefTimeLabel === 'function' ? prefTimeLabel(c.pref_time) : c.pref_time) : '—')"""),

    ("editor keeps exact window option",
     """          <option value="1_to_4" ${c.pref_time==='1_to_4'?'selected':''}>1pm–4pm</option>
        </select>""",
     """          <option value="1_to_4" ${c.pref_time==='1_to_4'?'selected':''}>1pm–4pm</option>
          ${prefTimeExactRange(c.pref_time) ? `<option value="${c.pref_time}" selected>Arrival ${prefTimeLabel(c.pref_time)}</option>` : ''}
        </select>"""),
]

if __name__ == "__main__":
    apply_edits(edits)
