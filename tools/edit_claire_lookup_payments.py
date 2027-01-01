import os, sys
os.chdir(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
sys.path.insert(0, 'tools')
from _apply_edits import load, save, replace_once

c = load()
# Tom 1/1: "Do you have a check from <client> for their 10/30 clean?" -- Claire
# could only see the balance. New read-only tool: a client's recorded
# payments (checks, cash...), and whether a given clean has one.
c = replace_once(c,
"""  { name: 'lookup_balance', description:""",
"""  { name: 'lookup_payments', description: 'Look up payments recorded in this app for a client: each check/cash/card payment with amount, check number, the clean it paid for, when it was logged, and whether it still needs checking or was voided. Pass clean_date to answer "did they pay for the clean on <date>?" Use this (not lookup_balance) whenever the user asks whether a check or payment was received.', input_schema: { type:'object', properties: { client:{type:'string',description:'Client name'}, clean_date:{type:'string',description:'Optional YYYY-MM-DD of a clean to check payment for'} }, required:['client'] } },
  { name: 'lookup_balance', description:""", 'tool def')
c = replace_once(c,
"""  lookup_balance:                { gate: false },""",
"""  lookup_balance:                { gate: false },
  lookup_payments:               { gate: false },""", 'gate')
c = replace_once(c,
"""  lookup_client: 1, lookup_schedule: 1, lookup_balance: 1, lookup_employee: 1,
  count_jobs: 1, get_revenue: 1, locate_team: 1""",
"""  lookup_client: 1, lookup_schedule: 1, lookup_balance: 1, lookup_employee: 1,
  count_jobs: 1, get_revenue: 1, locate_team: 1, lookup_payments: 1""", 'query tool')
c = replace_once(c,
"""  batch_edit_employee_hours: 1, lookup_balance: 1, get_revenue: 1
};""",
"""  batch_edit_employee_hours: 1, lookup_balance: 1, get_revenue: 1, lookup_payments: 1
};""", 'redact')
c = replace_once(c,
"""  } else if (name === 'lookup_balance') {""",
"""  } else if (name === 'lookup_payments') {
    _claireLastToolResult = await _claireLookupPayments(input);

  } else if (name === 'lookup_balance') {""", 'handler')
c = replace_once(c,
"""async function _executeClaireToolCallInner(toolCall, message) {""",
"""async function _claireLookupPayments(input) {
  var lk = findClientWithSuggestions(input.client || '');
  var nm = function (x) { return ((x.fn || '') + ' ' + (x.ln || '')).trim(); };
  if (!lk.matches.length) return JSON.stringify({ error: 'client_not_found', query: input.client, suggestions: lk.suggestions.map(function (x) { return { name: nm(x), city: x.city }; }) });
  if (lk.matches.length > 1) return JSON.stringify({ error: 'ambiguous_client', query: input.client, candidates: lk.matches.slice(0, 5).map(function (x) { return { name: nm(x), city: x.city }; }) });
  var cl = lk.matches[0];
  var sb = window.supabaseClient || (window.PentaAuth && window.PentaAuth.client) || null;
  var bid = null; try { bid = window.PentaTenant && PentaTenant.current && PentaTenant.current(); } catch (e) {}
  if (!sb || !bid || !cl.uuid) return JSON.stringify({ error: 'not_available', note: 'Payments could not be loaded right now.' });
  var res = await sb.from('payments').select('id, job_id, job_ids, amount, expected_amount, method, check_number, review_status, voided, created_at, received_at')
    .eq('business_id', bid).eq('client_id', cl.uuid).order('created_at', { ascending: false }).limit(50);
  if (res.error) return JSON.stringify({ error: 'load_failed', message: res.error.message });
  var rows = res.data || [];
  var jobDate = {};
  (typeof jobs !== 'undefined' ? jobs : []).forEach(function (j) { if (j && j.id) jobDate[j.id] = j.date; });
  var need = [];
  rows.forEach(function (p) { [p.job_id].concat(p.job_ids || []).forEach(function (id) { if (id && !jobDate[id]) need.push(id); }); });
  if (need.length) {
    try { var jr = await sb.from('jobs').select('id, date').in('id', need); (jr.data || []).forEach(function (j) { jobDate[j.id] = j.date; }); } catch (e) {}
  }
  var out = {
    client: nm(cl),
    payments: rows.map(function (p) {
      var ids = (p.job_ids && p.job_ids.length) ? p.job_ids : (p.job_id ? [p.job_id] : []);
      return { amount: Number(p.amount), method: p.method, check_number: p.check_number || null,
        for_cleans: ids.map(function (id) { return jobDate[id] || null; }).filter(Boolean),
        logged: String(p.created_at || p.received_at || '').slice(0, 10),
        status: p.voided ? 'voided' : (p.review_status === 'needs_review' || p.review_status === 'reading') ? 'needs checking' : 'recorded' };
    }),
    note: 'Only payments recorded in this app (scanned checks, crew photos, Record payment). Payments handled only in MaidsCore before this app took payments are not here.'
  };
  if (input.clean_date) {
    var d = String(input.clean_date).slice(0, 10);
    var cleans = (typeof jobs !== 'undefined' ? jobs : []).filter(function (j) { return j.date === d && j.clientId === cl.id; });
    out.clean_on_date = cleans.length ? cleans.map(function (j) {
      var paid = out.payments.filter(function (p, i) { var r = rows[i]; return !r.voided && (r.job_id === j.id || (r.job_ids || []).indexOf(j.id) >= 0); });
      return { date: d, price: j.price === '' ? null : Number(j.price), cancelled: !!j.cancelled, payment_recorded: paid.length > 0, payments: paid };
    }) : 'No clean for ' + nm(cl) + ' on ' + d + '.';
  }
  return JSON.stringify(out);
}

async function _executeClaireToolCallInner(toolCall, message) {""", 'fn')
save(c)
print('ok')
