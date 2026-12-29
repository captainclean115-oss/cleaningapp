import os, sys
os.chdir(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
sys.path.insert(0, 'tools')
from _apply_edits import load, save, replace_once

c = load()
# Tom 12/28: blank cards on the schedule. The clients hydrate had no
# paging, so Supabase's 1000-row cap dropped ~660 clients once the
# history import took the business past 1000. Read every page.
c = replace_once(c,
"""      var q;
      try {
        q = client.from('clients')
          .select('*')
          .eq('business_id', bid)
          .is('deleted_at', null);
      } catch (e) {
        console.error('[Phase3C] Failed to build Supabase query', e);
        onDone({ ok: false, reason: 'build_failed' });
        return;
      }
      q.then(function(res){""",
"""      var q;
      try {
        q = (async function () {
          var all = [], PAGE = 1000;
          for (var from = 0; ; from += PAGE) {
            var pr = await client.from('clients')
              .select('*')
              .eq('business_id', bid)
              .is('deleted_at', null)
              .order('id', { ascending: true })
              .range(from, from + PAGE - 1);
            if (pr && pr.error) return pr;
            var got = (pr && pr.data) || [];
            all = all.concat(got);
            if (got.length < PAGE) break;
          }
          return { data: all, error: null };
        })();
      } catch (e) {
        console.error('[Phase3C] Failed to build Supabase query', e);
        onDone({ ok: false, reason: 'build_failed' });
        return;
      }
      q.then(function(res){""", 'paginate clients hydrate')
save(c)
print('ok')
