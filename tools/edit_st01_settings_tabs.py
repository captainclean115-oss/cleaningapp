#!/usr/bin/env python3
"""st01: Admin becomes Settings (gear icon) with tabs.

Tom 2026-12-23: Admin had ~30 things in one long list. Now:
  Company      plan, prices + pay, offices, scheduling rules
  Connections  texting, GPS, API keys, Grokbot (MaidsCore), Claire's agents
  Onboarding   import clients, import staff, handbook, Maids import
  Team         reports, employee banners, preview as employee
  More         show / hide icons, data tools
Moved out of Settings:
  * Client health scoring settings -> gear button inside Churn Risk
    (and the Churn icon now opens the real Churn Risk screen, not the demo)
  * Schedule audit -> button in Open Items
Every section keeps its ids and handlers; the blocks are moved whole.
Run from anywhere: python3 tools/edit_st01_settings_tabs.py
"""
import os
import re
import sys

os.chdir(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
sys.path.insert(0, 'tools')
from _apply_edits import load, save, replace_once  # noqa: E402

s = load()

# ---------------------------------------------------------------- blocks
start = s.index('<div class="admin-body">', s.index('<div id="admin-view"')) + len('<div class="admin-body">')
end = s.index('    <div style="padding:20px 0 0">\n      <button onclick="pentaSignOut()"', start)
body = s[start:end]
TOK = re.compile(r'<(/?)(div|details)\b')


def top_blocks(text):
    out, i = [], 0
    while True:
        m = re.search(r'<(div|details)\b', text[i:])
        if not m:
            return out
        st, d = i + m.start(), 0
        for t in TOK.finditer(text, st):
            d += -1 if t.group(1) else 1
            if d == 0:
                en = text.index('>', t.end()) + 1
                break
        out.append(text[st:en])
        i = en


blocks = top_blocks(body)
if len(blocks) != 30:
    raise SystemExit('FAIL: expected 30 admin blocks, found %d' % len(blocks))


def find(key):
    hits = [b for b in blocks if key in b[:400]]
    if len(hits) != 1:
        raise SystemExit('FAIL: block %r found %d times' % (key, len(hits)))
    return hits[0]


B = {k: find(v) for k, v in {
    'plan': 'id="admin-plan-sec"', 'pricing': 'id="admin-clean-pricing-sec"', 'target': 'id="admin-payroll-target-sec"',
    'payroll': 'id="admin-payroll-sec"', 'payweek': 'id="admin-pay-week-sec"', 'rules': 'id="admin-scheduling-rules-sec"',
    'audit': 'id="admin-schedule-audit-sec"', 'offices': 'id="admin-offices-sec"', 'cimport': 'id="admin-client-import-sec"',
    'health': 'id="admin-client-health-sec"', 'simport': 'id="admin-staff-import-sec"', 'handbook': 'id="admin-handbook-sec"',
    'reports': 'data-permission="admin_hours_report"', 'banner': 'data-permission="send_employee_banner"',
    'preview': 'data-permission="preview_as_employee"', 'agents': 'id="admin-agents-sec"', 'phone': 'id="admin-phone-sms-sec"',
    'grok': 'id="admin-grokbot-sec"', 'keys': 'id="admin-apikeys-sec"', 'gps': 'id="admin-geotab-sec"',
    'icons': '<b>Show / hide icons</b>', 'data': '<b>Data tools</b>'}.items()}
used = set(B.values())
groups = [b for b in blocks if b not in used]
if not all(g.startswith('<div class="admin-group"') for g in groups) or len(groups) != 8:
    raise SystemExit('FAIL: unexpected leftover blocks')

# Maids import moves from the Data tools fold to Onboarding.
data = B['data']
mi = re.search(r'\n    <div class="admin-sec" id="admin-maids-import-sec" data-plan="maids">', data)
inner = top_blocks(data[mi.start():])
maids = inner[0]
data = replace_once(data, '\n    ' + maids + '\n', '\n', 'pull maids import out of data tools')
data = replace_once(data, '<small>Maids import, schedule projection, sqft check, GPS cutover, write queue</small>',
                    '<small>Schedule projection, sqft check, GPS cutover, write queue</small>', 'data tools summary')


def grp(label, plan=None):
    return '<div class="admin-group"%s>%s</div>' % (' data-plan="%s"' % plan if plan else '', label)


TABS = [
    ('company', 'Company', [grp('Plan'), B['plan'], grp('Prices &amp; pay'), B['pricing'], B['target'], B['payroll'], B['payweek'],
                            grp('Offices &amp; schedule'), B['offices'], B['rules']]),
    ('connect', 'Connect', [grp('Texting &amp; GPS'), B['phone'], B['gps'],
                                grp('MaidsCore &amp; other apps', 'standard,maids'), B['grok'], B['keys'],
                                grp("Claire's agents", 'standard,maids'), B['agents']]),
    ('onboard', 'Onboard', [grp('Clients'), B['cimport'], grp('Staff'), B['simport'], B['handbook'], maids]),
    ('team', 'Team', [B['reports'], B['banner'], B['preview']]),
    ('more', 'More', [B['icons'], data]),
]
bar = ('\n    <div class="set-tabs" id="set-tabs" role="tablist">'
       + ''.join('<button type="button" class="set-tab" id="set-tab-%s" role="tab" onclick="PentaSettingsTabs.show(\'%s\')">%s</button>' % (k, k, t)
                 for k, t, _ in TABS)
       + '</div>\n')
panes = ''.join('\n    <div class="set-pane" id="set-pane-%s" role="tabpanel">\n    %s\n    </div>\n' % (k, '\n\n    '.join(items))
                for k, _, items in TABS)
s = s[:start] + bar + panes + '\n' + s[end:]

# ---------------------------------------------------------------- title + icon
s = replace_once(s, '      <div class="admin-title">Admin</div>\n      <div class="admin-sub">Settings</div>\n',
                 '      <div class="admin-title">Settings</div>\n', 'title')
s = replace_once(s, "  { id: 'admin',      label: 'Admin',      grad: 'linear-gradient(135deg,#64748B 0%,#475569 100%)',\n    iconHtml: LUCIDE['sliders-horizontal'],",
                 "  { id: 'admin',      label: 'Settings',   grad: 'linear-gradient(135deg,#64748B 0%,#475569 100%)',\n    iconHtml: LUCIDE['settings'],", 'launcher icon')
s = replace_once(s, "  'sliders-horizontal': ",
                 "  'settings': '<svg viewBox=\"0 0 24 24\" xmlns=\"http://www.w3.org/2000/svg\" fill=\"none\" stroke=\"white\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z\"/><circle cx=\"12\" cy=\"12\" r=\"3\"/></svg>',\n  'sliders-horizontal': ",
                 'gear icon')

# ---------------------------------------------------------------- tab css + js
s = replace_once(s, '#admin-view .admin-body { background: #F6F5FB; }\n',
                 '#admin-view .admin-body { background: #F6F5FB; }\n'
                 '#admin-view .set-tabs { position: sticky; top: -14px; z-index: 3; display: flex; gap: 5px; overflow-x: auto; scrollbar-width: none; '
                 '-webkit-overflow-scrolling: touch; margin: -14px -14px 4px; padding: 10px 10px; background: #F6F5FB; border-bottom: 1px solid rgba(42,40,64,0.08); }\n'
                 '#admin-view .set-tabs::-webkit-scrollbar { display: none; }\n'
                 '#admin-view .set-tab { flex: 0 0 auto; font-family: \'DM Sans\', sans-serif; font-size: 13px; font-weight: 700; padding: 7px 10px; border-radius: 999px; '
                 'border: 1px solid rgba(42,40,64,0.14); background: #fff; color: var(--text); cursor: pointer; }\n'
                 '#admin-view .set-tab.active { background: #2A2840; border-color: #2A2840; color: #fff; }\n'
                 '#admin-view .set-pane { display: none; }\n#admin-view .set-pane.active { display: block; }\n',
                 'tab css')

JS = r'''// st01: Settings tabs. Remembers the last tab; a tab with nothing this
// person can use (plan / permission hidden) is hidden.
window.PentaSettingsTabs = (function() {
  var TABS = ['company', 'connect', 'onboard', 'team', 'more'];
  function _usable(id) {
    var p = document.getElementById('set-pane-' + id);
    if (!p) return false;
    var els = p.querySelectorAll(':scope > .admin-sec, :scope > details, :scope > .admin-composer');
    for (var i = 0; i < els.length; i++) { if (els[i].style.display !== 'none' && getComputedStyle(els[i]).display !== 'none') return true; }
    return false;
  }
  function show(id) {
    if (TABS.indexOf(id) === -1) id = 'company';
    TABS.forEach(function(t) {
      var b = document.getElementById('set-tab-' + t), p = document.getElementById('set-pane-' + t);
      if (b) { b.classList.toggle('active', t === id); b.setAttribute('aria-selected', t === id ? 'true' : 'false'); }
      if (p) p.classList.toggle('active', t === id);
    });
    try { localStorage.setItem('penta_settings_tab', id); } catch (e) {}
    var body = document.querySelector('#admin-view .admin-body'); if (body) body.scrollTop = 0;
  }
  function refresh() {
    var ok = TABS.filter(function(t) { var u = _usable(t), b = document.getElementById('set-tab-' + t); if (b) b.style.display = u ? '' : 'none'; return u; });
    var want = null; try { want = localStorage.getItem('penta_settings_tab'); } catch (e) {}
    show(ok.indexOf(want) !== -1 ? want : (ok[0] || 'company'));
  }
  return { show: show, refresh: refresh, _usable: _usable };
})();

function openAdminScreen() {'''
s = replace_once(s, '\nfunction openAdminScreen() {', '\n' + JS, 'tabs js')
s = replace_once(s, "  try { PentaAgentsPanel.refreshBadge(); } catch(e){}\n}\n",
                 "  try { PentaAgentsPanel.refreshBadge(); } catch(e){}\n  try { PentaSettingsTabs.refresh(); } catch(e){}\n}\n", 'refresh on open')

# ---------------------------------------------------------------- health settings -> Churn Risk
s = replace_once(s, '''      style="background:var(--accent);color:#fff;border:none;border-radius:8px;padding:7px 12px;font-family:'DM Sans',sans-serif;font-size:12px;font-weight:700;cursor:pointer;margin-left:auto">Rescore</button>
  </div>
  <div class="ch-summary-strip" id="ch-summary-strip"></div>''',
                 '''      style="background:var(--accent);color:#fff;border:none;border-radius:8px;padding:7px 12px;font-family:'DM Sans',sans-serif;font-size:12px;font-weight:700;cursor:pointer;margin-left:auto">Rescore</button>
    <button id="ch-settings-btn" onclick="_toggleClientHealthSettings()" type="button" aria-label="Scoring settings"
      style="background:none;border:1px solid rgba(42,40,64,0.22);color:var(--text);border-radius:8px;width:34px;height:30px;margin-left:6px;font-size:16px;cursor:pointer">⚙︎</button>
  </div>
  <div id="ch-settings" style="display:none;margin:10px 14px 4px;padding:12px 14px;border:1px solid rgba(42,40,64,0.22);border-radius:12px;background:var(--surface);color:var(--text)">
    <div style="font-size:15px;font-weight:800;margin-bottom:6px">Scoring settings</div>
    <label style="display:flex;align-items:center;gap:10px;padding:8px 0;border-bottom:1px solid var(--border)">
      <span style="flex:1"><b style="font-size:14px">Scoring on</b><br><span style="font-size:12px;color:var(--muted)">When off, no new scores are made.</span></span>
      <input type="checkbox" id="ch-cfg-enabled" onchange="_saveClientHealthConfig()" style="width:22px;height:22px">
    </label>
    <label style="display:flex;align-items:center;gap:10px;padding:8px 0;border-bottom:1px solid var(--border)">
      <span style="flex:1"><b style="font-size:14px">Sharp-drop points</b><br><span style="font-size:12px;color:var(--muted)">How far a client's score must fall to show under Drops.</span></span>
      <input id="ch-cfg-drop" type="number" min="1" max="100" step="1" onchange="_saveClientHealthConfig()" style="width:64px;font-size:16px;padding:6px;border:1px solid rgba(42,40,64,0.22);border-radius:8px;text-align:center;background:var(--surface2);color:var(--text)">
    </label>
    <label style="display:flex;align-items:center;gap:10px;padding:8px 0">
      <span style="flex:1"><b style="font-size:14px">Texts to read (months)</b><br><span style="font-size:12px;color:var(--muted)">How far back texts are read for client tone. 1 to 12.</span></span>
      <input id="ch-cfg-sms" type="number" min="1" max="12" step="1" onchange="_saveClientHealthConfig()" style="width:64px;font-size:16px;padding:6px;border:1px solid rgba(42,40,64,0.22);border-radius:8px;text-align:center;background:var(--surface2);color:var(--text)">
    </label>
    <div id="admin-client-health-status" style="font-size:12px;color:var(--muted);padding-top:4px"></div>
  </div>
  <div class="ch-summary-strip" id="ch-summary-strip"></div>''', 'health settings panel')
s = replace_once(s, "        : 'No scores yet — open Client Health and tap Rescore.';", "        : 'No scores yet. Tap Rescore.';", 'status text')
s = replace_once(s, "window._loadClientHealthConfig = _loadClientHealthConfig;\n",
                 "window._loadClientHealthConfig = _loadClientHealthConfig;\n"
                 "// st01: scoring settings live behind the gear in Churn Risk now.\n"
                 "function _toggleClientHealthSettings() {\n"
                 "  var p = document.getElementById('ch-settings'); if (!p) return;\n"
                 "  var open = p.style.display === 'none';\n"
                 "  p.style.display = open ? 'block' : 'none';\n"
                 "  if (open) { try { _loadClientHealthConfig(); } catch (e) {} }\n"
                 "}\nwindow._toggleClientHealthSettings = _toggleClientHealthSettings;\n", 'toggle fn')
s = replace_once(s, "  try { _loadClientHealthConfig(); } catch(e){}\n  try { _loadGpsVerificationStartDate(); }",
                 "  try { _loadGpsVerificationStartDate(); }", 'no health load in settings')
s = replace_once(s, "    go: function(){ if (typeof openChurnDemo === 'function') openChurnDemo(); } },",
                 "    go: function(){ if (typeof openClientHealthView === 'function') openClientHealthView(); } },", 'churn icon -> real view')

# ---------------------------------------------------------------- schedule audit -> Open Items
s = replace_once(s, '''      <div class="mr-title">Open Items</div>
      <div class="mr-subtitle" id="oi-count">…</div>
    </div>
  </div>''', '''      <div class="mr-title">Open Items</div>
      <div class="mr-subtitle" id="oi-count">…</div>
    </div>
    <button id="oi-audit-btn" onclick="openScheduleAuditView('open_items')" type="button"
      style="background:none;border:1px solid rgba(42,40,64,0.22);color:var(--text);border-radius:8px;padding:7px 10px;font-family:'DM Sans',sans-serif;font-size:12px;font-weight:700;cursor:pointer;margin-left:auto">Schedule audit</button>
  </div>''', 'open items audit button')
s = replace_once(s, "async function openScheduleAuditView() {\n  var v = document.getElementById('schedule-audit-view');\n  if (!v) return;\n",
                 "var _scheduleAuditFrom = 'admin';\nasync function openScheduleAuditView(from) {\n  var v = document.getElementById('schedule-audit-view');\n  if (!v) return;\n"
                 "  _scheduleAuditFrom = from === 'open_items' ? 'open_items' : 'admin';\n", 'audit from')
s = replace_once(s, "  try { closeAdminScreen(); } catch (e) {}\n  v.classList.add('active'); v.setAttribute('aria-hidden', 'false');",
                 "  // st01: opened from Open Items now (it sits later in the DOM, so it\n  // shows on top); Settings is only closed/reopened when opened from there.\n"
                 "  if (_scheduleAuditFrom === 'admin') { try { closeAdminScreen(); } catch (e) {} }\n  v.classList.add('active'); v.setAttribute('aria-hidden', 'false');", 'audit open')
s = replace_once(s, "  document.body.classList.remove('overlay-open');\n  try { openAdminScreen(); } catch (e) {}\n}",
                 "  if (_scheduleAuditFrom === 'admin') { document.body.classList.remove('overlay-open'); try { openAdminScreen(); } catch (e) {} }\n}", 'audit close')

save(s)
print('st01 applied')
