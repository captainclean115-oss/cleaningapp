#!/usr/bin/env python3
"""pl01: one app, three plans (Lite / Penta / Penta for Maids).

businesses.plan (migration 149) says which plan a company is on. The app
reads it at sign-in and hides what the plan doesn't include:
  * home icons (grid, folders, dock, manager icon checklist)
  * Admin sections tagged data-plan="..."
  * the MaidsCore tab and MaidsCore modes in Claire's agents
Admin shows the plan at the top. The owner can preview a smaller plan on
this device (to see what Lite looks like) -- never a bigger one.

Run: python3 tools/edit_pl01_plans.py
"""
import sys, os
sys.path.insert(0, os.path.dirname(__file__))
from _apply_edits import load, save, replace_once

c = load()

PLAN_JS = r"""// pl01: plans. One app, three plans; businesses.plan picks one.
//   lite: the basics. standard: Penta. maids: Penta for Maids.
// Home icons not listed for 'lite' are hidden on Lite; MAIDS_ONLY icons
// only show on the Maids plan. Admin sections use data-plan="a,b".
window.PentaPlan = (function() {
  var ORDER = ['lite', 'standard', 'maids'];
  var NAMES = { lite: 'Penta Lite', standard: 'Penta', maids: 'Penta for Maids' };
  var LITE_APPS = ['cal', 'gps', 'messages', 'clients', 'staff', 'quote', 'payments', 'admin', 'logout'];
  var MAIDS_ONLY_APPS = ['sync'];
  function _valid(p) { return ORDER.indexOf(p) >= 0; }
  function _ls(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  var _real = _ls('penta_plan');
  if (!_valid(_real)) _real = 'standard';
  function real() { return _real; }
  function current() {
    var pv = _ls('penta_plan_preview');
    if (_valid(pv) && ORDER.indexOf(pv) < ORDER.indexOf(_real)) return pv;
    return _real;
  }
  function name(p) { return NAMES[p || current()] || 'Penta'; }
  function allowsApp(id) {
    var p = current();
    if (MAIDS_ONLY_APPS.indexOf(id) >= 0) return p === 'maids';
    if (p === 'lite') return LITE_APPS.indexOf(id) >= 0;
    return true;
  }
  function allows(list) {
    if (!list) return true;
    return String(list).split(',').map(function(s) { return s.trim(); }).indexOf(current()) >= 0;
  }
  function apply() {
    var nodes = document.querySelectorAll('[data-plan]');
    for (var i = 0; i < nodes.length; i++) {
      nodes[i].classList.toggle('penta-plan-off', !allows(nodes[i].getAttribute('data-plan')));
    }
  }
  function _changed() {
    apply();
    try { if (document.getElementById('home-pages-wrap') && typeof renderHomeScreen === 'function') renderHomeScreen(); } catch (e) {}
    try { renderAdmin(); } catch (e) {}
    try { window.dispatchEvent(new CustomEvent('penta:plan-changed', { detail: { plan: current() } })); } catch (e) {}
  }
  function _set(p) {
    if (!_valid(p)) return;
    try { localStorage.setItem('penta_plan', p); } catch (e) {}
    if (p === _real) { apply(); return; }
    _real = p;
    _changed();
  }
  function setPreview(p) {
    try {
      if (_valid(p) && ORDER.indexOf(p) < ORDER.indexOf(_real)) localStorage.setItem('penta_plan_preview', p);
      else localStorage.removeItem('penta_plan_preview');
    } catch (e) {}
    _changed();
  }
  function renderAdmin() {
    var box = document.getElementById('admin-plan-body'); if (!box) return;
    var cur = current(), isPreview = cur !== _real;
    var owner = (typeof getCurrentAppRole === 'function') && getCurrentAppRole() === 'owner';
    var html = '<div class="admin-row"><div class="admin-row-label">Your plan</div><b id="admin-plan-name">' + name(_real) + '</b></div>';
    if (owner && ORDER.indexOf(_real) > 0) {
      var opts = ORDER.slice(0, ORDER.indexOf(_real) + 1).map(function(p) {
        return '<option value="' + p + '"' + (p === cur ? ' selected' : '') + '>' + NAMES[p] + (p === _real ? ' (yours)' : '') + '</option>';
      }).join('');
      html += '<div class="admin-row" style="gap:8px"><label class="admin-row-label" for="admin-plan-preview">See the app as</label>'
        + '<select id="admin-plan-preview" onchange="PentaPlan.setPreview(this.value)" style="background:rgba(255,255,255,0.06);border:1px solid rgba(255,255,255,0.16);color:#fff;font-family:\'DM Sans\',sans-serif;font-size:13px;padding:8px 10px;border-radius:8px">' + opts + '</select></div>';
    }
    if (isPreview) {
      html += '<div id="admin-plan-preview-note" style="padding:0 14px 12px;font-size:12px;color:#fde68a">Preview only, on this phone. Nothing is changed for your team. Set it back to ' + name(_real) + ' to see everything.</div>';
    }
    box.innerHTML = html;
  }
  return { real: real, current: current, name: name, allowsApp: allowsApp, allows: allows,
           apply: apply, renderAdmin: renderAdmin, setPreview: setPreview, _set: _set };
})();
function _pentaPlanAllowsApp(id) {
  try { return !window.PentaPlan || window.PentaPlan.allowsApp(id); } catch (e) { return true; }
}

var HOME_APPS = ["""

c = replace_once(c, "var HOME_APPS = [", PLAN_JS, "PentaPlan module")

# Icons: lookups skip apps the plan hides.
c = replace_once(c,
  "function _homeGetSlotApp(id) { return HOME_APPS.find(function(a){ return a.id === id; }); }",
  "function _homeGetSlotApp(id) { if (!(typeof _pentaPlanAllowsApp !== 'function' || _pentaPlanAllowsApp(id))) return undefined; return HOME_APPS.find(function(a){ return a.id === id; }); }",
  "slot lookup")
c = replace_once(c,
  "      var slot = page[si];\n      var html = slot ? _homeRenderSlot(slot, pi, si) : '';",
  "      var slot = page[si];\n      // pl01: an icon the plan hides takes no cell (the next icon moves up).\n      if (slot && slot.type === 'app' && !(typeof _pentaPlanAllowsApp !== 'function' || _pentaPlanAllowsApp(slot.id))) continue;\n      var html = slot ? _homeRenderSlot(slot, pi, si) : '';",
  "grid skip")
c = replace_once(c,
  "function _renderDockBtn(appId) {\n  var app = HOME_APPS.find(function(a){ return a.id === appId; });\n  if (!app) return '';",
  "function _renderDockBtn(appId) {\n  var app = HOME_APPS.find(function(a){ return a.id === appId; });\n  if (!app || !(typeof _pentaPlanAllowsApp !== 'function' || _pentaPlanAllowsApp(appId))) return '';",
  "dock")
c = replace_once(c,
  "      HOME_APPS.forEach(function(a) {\n        if (!a.permKey) return;\n        var enabled = (perms[a.permKey] !== false);",
  "      HOME_APPS.forEach(function(a) {\n        if (!a.permKey) return;\n        if (!(typeof _pentaPlanAllowsApp !== 'function' || _pentaPlanAllowsApp(a.id))) return;\n        var enabled = (perms[a.permKey] !== false);",
  "manager checklist")

# Boot: read the plan with the business row.
c = replace_once(c,
  "sbBoot.from('businesses').select('name, legal_name, timezone, pay_week_start_day').eq('id', dbBusinessId).maybeSingle()",
  "sbBoot.from('businesses').select('name, legal_name, timezone, pay_week_start_day, plan').eq('id', dbBusinessId).maybeSingle()",
  "boot select")
c = replace_once(c,
  "              window.PentaTenant._setPayWeekStartDay(pwsd);\n            }\n",
  "              window.PentaTenant._setPayWeekStartDay(pwsd);\n            }\n"
  "            // pl01: which plan this business is on (migration 149).\n"
  "            var plan = bres && bres.data && bres.data.plan;\n"
  "            if (plan && window.PentaPlan) window.PentaPlan._set(plan);\n",
  "boot plan")

# CSS
c = replace_once(c, ".home-app {", ".penta-plan-off { display: none !important; }\n.home-app {", "plan css")

# Admin: plan section at the top + tags.
c = replace_once(c,
  "  <div class=\"admin-body\">\n\n    <div class=\"admin-group\">Pricing &amp; pay</div>",
  "  <div class=\"admin-body\">\n\n"
  "    <div class=\"admin-group\">Plan</div>\n"
  "    <div class=\"admin-sec\" id=\"admin-plan-sec\"><div id=\"admin-plan-body\"></div></div>\n\n"
  "    <div class=\"admin-group\">Pricing &amp; pay</div>",
  "admin plan sec")
c = replace_once(c,
  "    <div class=\"admin-group\">Claire's agents</div>\n    <div class=\"admin-sec\" id=\"admin-agents-sec\">",
  "    <div class=\"admin-group\" data-plan=\"standard,maids\">Claire's agents</div>\n    <div class=\"admin-sec\" id=\"admin-agents-sec\" data-plan=\"standard,maids\">",
  "agents tag")
c = replace_once(c,
  "<div class=\"admin-sec\" id=\"admin-geotab-sec\">",
  "<div class=\"admin-sec\" id=\"admin-geotab-sec\" data-plan=\"standard,maids\">",
  "geotab tag")
c = replace_once(c,
  "    <details class=\"admin-fold\">\n      <summary><span><b>Data tools</b>",
  "    <details class=\"admin-fold\" data-plan=\"standard,maids\">\n      <summary><span><b>Data tools</b>",
  "data tools tag")
c = replace_once(c,
  "<div class=\"admin-sec\" id=\"admin-maids-import-sec\">",
  "<div class=\"admin-sec\" id=\"admin-maids-import-sec\" data-plan=\"maids\">",
  "maids import tag")
c = replace_once(c,
  "<button class=\"ag-tab\" data-tab=\"maidscore\" onclick=",
  "<button class=\"ag-tab\" data-tab=\"maidscore\" data-plan=\"maids\" onclick=",
  "maidscore tab tag")
c = replace_once(c,
  "<div class=\"ag-pane\" id=\"ag-pane-maidscore\">",
  "<div class=\"ag-pane\" id=\"ag-pane-maidscore\" data-plan=\"maids\">",
  "maidscore pane tag")

# Admin open: draw the plan line, apply tags.
c = replace_once(c,
  "  renderAdminRows();\n  try { applyPermissions(); } catch(e){}\n  try { updateP3CStatus(); } catch(e){}",
  "  renderAdminRows();\n  try { applyPermissions(); } catch(e){}\n"
  "  try { PentaPlan.renderAdmin(); PentaPlan.apply(); } catch(e){}\n"
  "  try { updateP3CStatus(); } catch(e){}",
  "admin open hook")

# Agents panel: no MaidsCore modes off the Maids plan; tab falls back.
c = replace_once(c,
  "      var rows = (by[ag] || []).sort(function(a, b) { return a.capability < b.capability ? -1 : 1; });",
  "      var rows = (by[ag] || []).filter(function(x) {\n"
  "        return !(/^maidscore/.test(x.capability) && window.PentaPlan && !PentaPlan.allows('maids'));\n"
  "      }).sort(function(a, b) { return a.capability < b.capability ? -1 : 1; });",
  "modes filter")
c = replace_once(c,
  "  function show(tab) {\n    _tab = tab;",
  "  function show(tab) {\n    if (tab === 'maidscore' && window.PentaPlan && !PentaPlan.allows('maids')) tab = 'waiting';\n    try { if (window.PentaPlan) PentaPlan.apply(); } catch (e) {}\n    _tab = tab;",
  "panel tab guard")

save(c)
print("pl01 applied")
