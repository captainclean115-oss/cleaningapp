"""hp01: staff see a week's hours only after "Publish to staff" (migration 145).

The app still refreshes published_employee_hours in the background so the
office side stays current; the week-release row is what lets staff read it.
"""
import sys, os
sys.path.insert(0, os.path.dirname(__file__))
from _apply_edits import load, save, replace_once

c = load()

BTN_STYLE = "background:var(--surface2);border:1px solid var(--border);color:var(--text);font-family:'DM Sans',sans-serif;font-size:11px;font-weight:600;padding:5px 10px;border-radius:14px;cursor:pointer"

c = replace_once(c,
  '''<button onclick="publishWeekHoursNow()" id="hours-publish-now-btn" style="''' + BTN_STYLE + '''">Publish now</button>
        <button onclick="publishLast4Weeks()" id="hours-publish-backfill-btn" style="background:none;border:1px solid var(--border);color:var(--muted);font-family:'DM Sans',sans-serif;font-size:11px;font-weight:600;padding:5px 10px;border-radius:14px;cursor:pointer">Publish last 4 weeks</button>''',
  '''<button onclick="publishWeekHoursNow()" id="hours-publish-now-btn" style="background:var(--green,#2e7d32);border:1px solid var(--green,#2e7d32);color:#fff;font-family:'DM Sans',sans-serif;font-size:12px;font-weight:700;padding:6px 12px;border-radius:14px;cursor:pointer">Publish to staff</button>
        <button onclick="unpublishWeekHours()" id="hours-unpublish-btn" style="display:none;background:none;border:1px solid var(--border);color:var(--muted);font-family:'DM Sans',sans-serif;font-size:11px;font-weight:600;padding:5px 10px;border-radius:14px;cursor:pointer">Hide from staff</button>''',
  'buttons')

c = replace_once(c,
  '''  el.style.color = 'var(--muted)';
  el.textContent = 'Published to employees ' + new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
    + (info && typeof info.count === 'number' ? ' (' + info.count + (info.count === 1 ? ' day' : ' days') + ' updated)' : '');
}''',
  '''  // hp01: the background refresh is not what staff see -- show whether
  // this week is published to staff.
  _refreshReleaseIndicator(weekKey || dateKey(getWeekDates(typeof hoursWeekOffset !== 'undefined' ? hoursWeekOffset : 0)[0]));
}''',
  'indicator')

c = replace_once(c,
  '''    if (btn) { btn.disabled = false; btn.textContent = 'Publish now'; }
  }
}''',
  '''    if (btn) { btn.disabled = false; btn.textContent = 'Publish to staff'; }
  }
}

// hp01: week releases (migration 145). Staff can read a week's hours only
// when hours_week_releases has a row for it.
function _hpClient() { return window.supabaseClient || (window.PentaAuth && window.PentaAuth.client); }
function _hpBusinessId() { return (window.PentaTenant && window.PentaTenant.current && window.PentaTenant.current()) || null; }

async function _releaseHoursWeek(weekKey) {
  var sb = _hpClient(), bid = _hpBusinessId();
  if (!sb || !bid) throw new Error('Not connected');
  var uid = (window.PentaAuth && window.PentaAuth.session && window.PentaAuth.session.user && window.PentaAuth.session.user.id) || null;
  var res = await sb.from('hours_week_releases')
    .upsert({ business_id: bid, week_start: weekKey, released_at: new Date().toISOString(), released_by: uid },
            { onConflict: 'business_id,week_start' });
  if (res.error) throw new Error(res.error.message);
}

async function unpublishWeekHours() {
  var weekKey = dateKey(getWeekDates(hoursWeekOffset)[0]);
  if (!confirm('Hide this week\\'s hours from staff?')) return;
  var sb = _hpClient(), bid = _hpBusinessId();
  if (!sb || !bid) return;
  var res = await sb.from('hours_week_releases').delete().eq('business_id', bid).eq('week_start', weekKey);
  if (res.error) { alert('Could not hide: ' + res.error.message); return; }
  _refreshReleaseIndicator(weekKey);
}

var _releaseIndicatorSeq = 0;
async function _refreshReleaseIndicator(weekKey) {
  var el = document.getElementById('hours-published-indicator');
  var pubBtn = document.getElementById('hours-publish-now-btn');
  var hideBtn = document.getElementById('hours-unpublish-btn');
  var sb = _hpClient(), bid = _hpBusinessId();
  if (!el || !sb || !bid || !weekKey) return;
  var seq = ++_releaseIndicatorSeq;
  var res = await sb.from('hours_week_releases').select('released_at')
    .eq('business_id', bid).eq('week_start', weekKey).maybeSingle();
  if (seq !== _releaseIndicatorSeq) return; // a newer week is on screen
  if (res.error) { el.style.color = 'var(--red)'; el.textContent = 'Could not check if staff can see this week.'; return; }
  if (res.data) {
    var t = new Date(res.data.released_at);
    el.style.color = 'var(--green,#2e7d32)';
    el.textContent = 'Staff can see this week (published ' + t.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
      + ' ' + t.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) + ')';
    if (pubBtn) pubBtn.textContent = 'Publish again';
    if (hideBtn) hideBtn.style.display = '';
  } else {
    el.style.color = 'var(--muted)';
    el.textContent = 'Not published. Staff can\\'t see this week yet.';
    if (pubBtn) pubBtn.textContent = 'Publish to staff';
    if (hideBtn) hideBtn.style.display = 'none';
  }
}''',
  'release functions')

# Publish button: write the snapshot, then release the week.
c = replace_once(c,
  '''    var result = await publishWeekHours(days, weekHours, window._empHoursMap);
    _updatePublishIndicator(dateKey(days[0]), { ok: true, count: result.published });''',
  '''    if (!confirm('Publish this week\\'s hours to staff? They will see them in their app.')) return;
    var result = await publishWeekHours(days, weekHours, window._empHoursMap);
    await _releaseHoursWeek(dateKey(days[0]));
    _updatePublishIndicator(dateKey(days[0]), { ok: true, count: result.published });''',
  'publish now releases')

c = replace_once(c,
  '''    alert('Hours calculated but could not be published to employees: ' ''',
  '''    alert('Could not publish to staff: ' ''',
  'error text')

# Week shown on the hours screen changed -> refresh the status line.
c = replace_once(c,
  '''    try { _schedulePublishWeekHours(days, weekHours, window._empHoursMap); }
    catch (e) { console.warn('[publish] could not schedule auto-publish', e); }
''',
  '''    try { _schedulePublishWeekHours(days, weekHours, window._empHoursMap); }
    catch (e) { console.warn('[publish] could not schedule auto-publish', e); }
    try { _refreshReleaseIndicator(dateKey(days[0])); } catch (e) {}
''',
  'indicator on load')

save(c)
print('hp01 applied')
