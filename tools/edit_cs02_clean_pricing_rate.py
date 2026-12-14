#!/usr/bin/env python3
"""cs02 -- Tom 2026-12-14: "I want to have my pricing in somewhere. What I
charge per hour per cleaner so it can accurately tell me what I should
charge."

- Admin -> "Price per cleaner hour": a default $/cleaner-hour plus optional
  per-frequency rates (blank = default). Saved to
  businesses.business_settings->'clean_pricing' (read-modify-write, same as
  client_health), so it follows Tom to every device.
- PentaCleanPricing: rate(fc), suggest(stats, client) -> typical crew
  minutes / 60 x rate, rounded to $5, vs the client's current price.
- Job History summary card: "Should charge" row.
- Client card: "Should charge $X (now $Y, +$Z)" line.
- New sort: "Biggest raise needed".
"""
import sys
sys.path.insert(0, 'tools')
from _apply_edits import load, save, replace_once

c = load()

# 1. Pricing module, right before the summary card builder.
c = replace_once(c, "function _cleanStatsSummaryHtml(st) {", r"""// cs02: what Tom charges per cleaner per hour -> what each client should pay.
// businesses.business_settings->'clean_pricing' =
//   { per_cleaner_hour: 55, by_freq: { 'RMS-WEK': 50, ... } }  (blank = default)
var CLEAN_PRICE_FREQS = [['RMS-WEK', 'Weekly'], ['RMS-EOW', 'Every 2 weeks'], ['RMS-ETW', 'Every 3 weeks'], ['RMS-EFW', 'Every 4 weeks'], ['RMS-MON', 'Monthly'], ['OMS', 'One-time']];
var CLEAN_PRICE_ROUND = 5, CLEAN_PRICE_OK_GAP = 10;
window.PentaCleanPricing = (function () {
  var cfg = null, loading = null;
  function _sb() { return window.supabaseClient || (window.PentaAuth && window.PentaAuth.client); }
  function _bid() { return window.PentaTenant && window.PentaTenant.current && window.PentaTenant.current(); }
  function key(fc) { return fc ? String(fc).replace(/\s+/g, '') : ''; }
  function num(v) { var n = parseFloat(v); return isNaN(n) || n <= 0 ? null : n; }
  function load(force) {
    if (loading && !force) return loading;
    var sb = _sb(), bid = _bid();
    if (!sb || !bid) return Promise.resolve(cfg);
    loading = sb.from('businesses').select('business_settings').eq('id', bid).maybeSingle().then(function (r) {
      var first = cfg === null;
      cfg = (r && r.data && r.data.business_settings && r.data.business_settings.clean_pricing) || {};
      if (first && (cfg.per_cleaner_hour || cfg.by_freq)) {
        try { if (document.getElementById('client-list') && typeof render === 'function') render(); } catch (e) {}
      }
      return cfg;
    }, function () { loading = null; return cfg; });
    return loading;
  }
  function get() { if (cfg === null) load(); return cfg || {}; }
  function rateFrom(conf, fc) {
    conf = conf || {};
    var by = conf.by_freq || {};
    return num(by[key(fc)]) || num(conf.per_cleaner_hour);
  }
  function rate(fc) { return rateFrom(get(), fc); }
  // Pure: crew minutes x $/cleaner-hour -> suggested price vs current.
  function suggestFrom(typicalMin, r, now) {
    if (!(typicalMin > 0) || !(r > 0)) return null;
    var price = Math.round(typicalMin / 60 * r / CLEAN_PRICE_ROUND) * CLEAN_PRICE_ROUND;
    var cur = num(now);
    var gap = cur == null ? null : price - cur;
    return { rate: r, minutes: typicalMin, price: price, now: cur, gap: gap,
      pct: cur ? Math.round(gap / cur * 100) : null,
      kind: gap == null ? 'noprice' : (gap > CLEAN_PRICE_OK_GAP ? 'raise' : (gap < -CLEAN_PRICE_OK_GAP ? 'over' : 'ok')) };
  }
  function suggest(st, client) {
    if (!st || !st.typical || !client) return null;
    return suggestFrom(st.typical, rate(client.fc || client.freq), client.current_price);
  }
  async function save(next) {
    var sb = _sb(), bid = _bid();
    if (!sb || !bid) throw new Error('Not signed in');
    var cur = await sb.from('businesses').select('business_settings').eq('id', bid).maybeSingle();
    if (cur.error) throw cur.error;
    var settings = (cur.data && cur.data.business_settings) || {};
    settings.clean_pricing = next;
    var res = await sb.from('businesses').update({ business_settings: settings }).eq('id', bid).select('business_settings').single();
    if (res.error) throw res.error;
    cfg = (res.data.business_settings && res.data.business_settings.clean_pricing) || next;
    return cfg;
  }
  return { load: load, get: get, rate: rate, rateFrom: rateFrom, suggest: suggest, suggestFrom: suggestFrom, save: save, key: key };
})();

function _cleanSuggestLine(sg) {
  if (!sg) return '';
  if (sg.kind === 'raise') return '<span style="color:#b45309;font-weight:700">now $' + sg.now + ' · raise $' + sg.gap + ' (+' + sg.pct + '%)</span>';
  if (sg.kind === 'over') return 'now $' + sg.now + ' · $' + (-sg.gap) + ' above your rate';
  if (sg.kind === 'ok') return '<span style="color:#15803d;font-weight:700">now $' + sg.now + ' · priced right</span>';
  return 'no price on file';
}

function _cleanStatsSummaryHtml(st, client) {""", "pricing module")

# 1b. "Should charge" row in the summary card.
c = replace_once(c,
    "      + (st.perHour ? row('Per cleaning hour', '$' + st.perHour, 'price ÷ crew hours') : '');\n  }",
    "      + (st.perHour ? row('Per cleaning hour', '$' + st.perHour, 'price ÷ crew hours') : '');\n"
    "    if (client && window.PentaCleanPricing) {\n"
    "      var _sg = window.PentaCleanPricing.suggest(st, client);\n"
    "      h += _sg ? row('Should charge', '$' + _sg.price, st.typical + ' min × $' + _sg.rate + '/cleaner-hr<br>' + _cleanSuggestLine(_sg))\n"
    "               : row('Should charge', '—', 'Set your $ per cleaner hour in Admin');\n"
    "    }\n  }",
    "should-charge row")

c = replace_once(c,
    "pane.innerHTML = (_csStats ? _cleanStatsSummaryHtml(_csStats) : '')",
    "pane.innerHTML = (_csStats ? _cleanStatsSummaryHtml(_csStats, _historyClient) : '')",
    "summary call passes client")

# 2. Client card line.
c = replace_once(c,
    "    + '<div style=\"font-size:11px;color:var(--muted);margin-top:2px\">' + st.completed + ' completed · ' + st.cancelled + ' cancelled' + flags + '</div></div>';",
    "    + (function(){ var sg = window.PentaCleanPricing ? window.PentaCleanPricing.suggest(st, c) : null; return sg ? '<div class=\"d-val\" style=\"margin-top:3px\">💲 Should charge <b>$' + sg.price + '</b> <span style=\"font-size:12px\">' + _cleanSuggestLine(sg) + '</span></div>' : ''; })()\n"
    "    + '<div style=\"font-size:11px;color:var(--muted);margin-top:2px\">' + st.completed + ' completed · ' + st.cancelled + ' cancelled' + flags + '</div></div>';",
    "client card should-charge")

# 3. Sort.
c = replace_once(c,
    "  { id: 'rate_asc',          label: '$ per cleaning hour (lowest first)' },\n",
    "  { id: 'rate_asc',          label: '$ per cleaning hour (lowest first)' },\n"
    "  { id: 'raise_desc',        label: 'Biggest raise needed (your $/cleaner-hr)' },\n",
    "sort option")
c = replace_once(c,
    "    case 'ln_asc':\n    default:\n      return list.slice().sort(_clientSortCmp(function(c){ return _strKey(c.ln); }, false));",
    "    case 'raise_desc':\n"
    "      var _cs2 = window.PentaCleanStats ? window.PentaCleanStats.all() : {};\n"
    "      return list.slice().sort(_clientSortCmp(function(c){\n"
    "        var sg = window.PentaCleanPricing ? window.PentaCleanPricing.suggest(_cs2[c.id], c) : null;\n"
    "        return sg && sg.gap != null ? sg.gap : null;\n"
    "      }, true));\n"
    "    case 'ln_asc':\n    default:\n      return list.slice().sort(_clientSortCmp(function(c){ return _strKey(c.ln); }, false));",
    "sort case")

# 4. Admin section, before Client Health.
_inp = ('style="flex:0 0 76px;background:rgba(255,255,255,0.08);border:1px solid rgba(255,255,255,0.18);'
        'color:#fff;font-family:\'DM Sans\',sans-serif;font-size:14px;padding:8px;border-radius:8px;text-align:center"')
c = replace_once(c,
    "    <!-- Client Health Scoring. Config lives in\n",
    """    <!-- cs02: what Tom charges per cleaner per hour (business_settings->'clean_pricing'). -->
    <div class="admin-sec" id="admin-clean-pricing-sec">
      <div style="padding:12px 14px 4px;font-size:11px;font-weight:700;color:rgba(255,255,255,0.60);text-transform:uppercase;letter-spacing:0.08em">Price per cleaner hour</div>
      <div style="padding:0 14px 8px;font-size:12px;color:rgba(255,255,255,0.6);line-height:1.4">What you charge for one cleaner for one hour. 3 cleaners × 1 hour at $50 = $150. Each client's "Should charge" = their typical crew minutes × this rate. Leave a frequency blank to use the default.</div>
      <div class="admin-row">
        <div class="admin-row-label"><div style="font-size:14px;font-weight:600;line-height:1.3">Default</div><div id="cp-now-default" style="font-size:11px;color:rgba(255,255,255,0.55);margin-top:3px"></div></div>
        <input id="cp-rate-default" type="number" min="0" step="1" inputmode="decimal" placeholder="$" onchange="_saveCleanPricing()" """ + _inp + """>
      </div>
      <div id="cp-freq-rows"></div>
      <div id="admin-clean-pricing-status" style="padding:0 14px 12px;font-size:12px;color:rgba(255,255,255,0.6)"></div>
    </div>

    <!-- Client Health Scoring. Config lives in
""", "admin section")

# 4b. Admin load/save functions + hook into admin open.
c = replace_once(c,
    "// ─── Client Health config (businesses.business_settings->'client_health') ───\n",
    r"""// ─── cs02: Price per cleaner hour (business_settings->'clean_pricing') ───
// What clients pay now per cleaner-hour, by frequency (median of each
// client's $/hr), shown next to each box so Tom has a starting point.
function _cleanPricingNowByFreq() {
  var out = {}, all = window.PentaCleanStats ? window.PentaCleanStats.all() : {};
  var list = (window.PentaClients && window.PentaClients.list) ? window.PentaClients.list() : [];
  var by = { _all: [] };
  list.forEach(function (c) {
    if (c.status && c.status !== 'active') return;
    var s = all[c.id]; if (!s || !s.perHour || s.samples < 2) return;
    var k = window.PentaCleanPricing.key(c.fc || c.freq);
    (by[k] = by[k] || []).push(s.perHour); by._all.push(s.perHour);
  });
  Object.keys(by).forEach(function (k) {
    var a = by[k].slice().sort(function (x, y) { return x - y; });
    if (a.length) out[k] = { med: a[Math.floor(a.length / 2)], n: a.length };
  });
  return out;
}
async function _loadCleanPricing() {
  if (!window.PentaCleanPricing) return;
  var cfg = {};
  try { cfg = (await window.PentaCleanPricing.load(true)) || {}; } catch (e) {}
  var now = {}; try { now = _cleanPricingNowByFreq(); } catch (e) {}
  var fmt = function (k) { var x = now[k]; return x ? 'Clients pay about $' + x.med + ' now (' + x.n + ')' : ''; };
  var d = document.getElementById('cp-rate-default');
  if (d) d.value = cfg.per_cleaner_hour || '';
  var dn = document.getElementById('cp-now-default'); if (dn) dn.textContent = fmt('_all');
  var rows = document.getElementById('cp-freq-rows');
  if (rows) {
    var by = cfg.by_freq || {};
    rows.innerHTML = CLEAN_PRICE_FREQS.map(function (f) {
      return '<div class="admin-row"><div class="admin-row-label"><div style="font-size:14px;font-weight:600;line-height:1.3">' + f[1] + '</div>'
        + '<div style="font-size:11px;color:rgba(255,255,255,0.55);margin-top:3px">' + fmt(f[0]) + '</div></div>'
        + '<input id="cp-rate-' + f[0] + '" data-freq="' + f[0] + '" type="number" min="0" step="1" inputmode="decimal" placeholder="default" value="' + (by[f[0]] || '') + '" onchange="_saveCleanPricing()" '
        + 'style="flex:0 0 76px;background:rgba(255,255,255,0.08);border:1px solid rgba(255,255,255,0.18);color:#fff;font-family:\'DM Sans\',sans-serif;font-size:14px;padding:8px;border-radius:8px;text-align:center"></div>';
    }).join('');
  }
}
async function _saveCleanPricing() {
  var status = document.getElementById('admin-clean-pricing-status');
  var pos = function (v) { var n = parseFloat(v); return isNaN(n) || n <= 0 ? null : Math.round(n * 100) / 100; };
  var next = { per_cleaner_hour: pos((document.getElementById('cp-rate-default') || {}).value), by_freq: {} };
  CLEAN_PRICE_FREQS.forEach(function (f) {
    var v = pos((document.getElementById('cp-rate-' + f[0]) || {}).value);
    if (v) next.by_freq[f[0]] = v;
  });
  try {
    await window.PentaCleanPricing.save(next);
    if (status) status.textContent = 'Saved.';
  } catch (e) {
    if (status) status.textContent = 'Save failed: ' + (e.message || e);
  }
}
window._loadCleanPricing = _loadCleanPricing;
window._saveCleanPricing = _saveCleanPricing;

// ─── Client Health config (businesses.business_settings->'client_health') ───
""", "admin load/save")

c = replace_once(c,
    "  try { _loadClientHealthConfig(); } catch(e){}\n  try { _loadGpsVerificationStartDate(); } catch(e){}",
    "  try { _loadCleanPricing(); } catch(e){}\n  try { _loadClientHealthConfig(); } catch(e){}\n  try { _loadGpsVerificationStartDate(); } catch(e){}",
    "admin open hook")

save(c)
print("cs02 applied")
