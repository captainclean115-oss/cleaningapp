// Fake Supabase client for the jobs loader tests (fx01). Holds an array of
// job rows and answers the query shapes the loader uses: eq, gte/lte on
// date, is('date', null), not('date','is',null), order(date/id), limit,
// range. Optional hooks: onRange(info) is called per page request and
// may return { error } to make that request fail.
function makeJobsSb(rows, opts) {
  opts = opts || {};
  const log = opts.log || [];
  const stats = { calls: 0, inFlight: 0, maxInFlight: 0 };
  const sb = { from: () => {
    const f = { gte: null, lte: null, isNull: false, notNull: false, orders: [] };
    const run = (a, b) => {
      let out = rows.filter(r => {
        if (f.isNull && r.date != null) return false;
        if (f.notNull && r.date == null) return false;
        if (f.gte && !(r.date != null && r.date >= f.gte)) return false;
        if (f.lte && !(r.date != null && r.date <= f.lte)) return false;
        return true;
      });
      out.sort((x, y) => {
        for (const o of f.orders) {
          const xv = x[o.col] == null ? '' : String(x[o.col]), yv = y[o.col] == null ? '' : String(y[o.col]);
          if (xv !== yv) return (xv < yv ? -1 : 1) * (o.asc ? 1 : -1);
        }
        return 0;
      });
      return out.slice(a, b + 1);
    };
    const exec = (a, b, kind) => {
      stats.calls++; stats.inFlight++; stats.maxInFlight = Math.max(stats.maxInFlight, stats.inFlight);
      const info = { kind, from: a, gte: f.gte, lte: f.lte, isNull: f.isNull };
      log.push(info);
      const hook = opts.onRange ? opts.onRange(info) : null;
      return new Promise(r => setTimeout(() => {
        stats.inFlight--;
        if (hook && hook.error) r({ data: null, error: hook.error });
        else r({ data: run(a, b), error: null });
      }, opts.delay == null ? 2 : opts.delay));
    };
    const q = {
      select: () => q, eq: () => q,
      gte: (c, v) => { f.gte = v; return q; },
      lte: (c, v) => { f.lte = v; return q; },
      is: (c, v) => { if (v === null) f.isNull = true; return q; },
      not: () => { f.notNull = true; return q; },
      order: (col, o) => { f.orders.push({ col, asc: !o || o.ascending !== false }); return q; },
      limit: (n) => exec(0, n - 1, 'limit'),
      range: (a, b) => exec(a, b, 'range'),
    };
    return q;
  } };
  return { sb, log, stats };
}

// Loader block from index.html, wrapped as a callable async function.
function loaderFn(html, extraPre) {
  const start = html.indexOf('      var allRows = [];\n      var PAGE = 1000;');
  const end = html.indexOf('      _cache = allRows.map(_transformRow)', start);
  if (!(start > 0 && end > start)) return null;
  const body = html.slice(start, end);
  const AsyncFunction = (async () => {}).constructor;
  return new AsyncFunction('sb', 'bid', 'state',
    'var _hydrating, _retries = 0; var _cacheReady = state.ready, _early = null;' +
    'function _retryLater(){ state.retryLater = (state.retryLater || 0) + 1; }' +
    'function _transformRow(r){ return r; }' +
    'function _notify(){ state.notes.push({ early: _early ? _early.length : null, cacheReady: _cacheReady }); }' +
    (extraPre || '') +
    body + ' state.early = _early; return allRows;');
}

// n jobs spread over the given months (YYYY-MM), round-robin.
function makeRows(n, months) {
  const rows = [];
  for (let i = 0; i < n; i++) {
    const m = months[i % months.length];
    const day = String(1 + (i % 28)).padStart(2, '0');
    rows.push({ id: 'j' + String(i).padStart(6, '0'), date: m + '-' + day });
  }
  return rows;
}

module.exports = { makeJobsSb, loaderFn, makeRows };
