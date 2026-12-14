#!/usr/bin/env python3
"""ad01 -- Tom 2026-12-14: "Admin section is a mess. I think a lot of unused
stuff. Can you clean it up. Make things legible too."

- The app went white (--bg-gradient #FFFFFF) but Admin kept its dark-panel
  colors: white headings, white inputs, pale buttons on white. Re-themed
  light, scoped to #admin-view (also covers JS-rendered status lines).
- Regrouped: Pricing & pay / Schedule / Clients / Team / Connections, then
  two tap-to-open groups: "Show / hide icons" (the 19 on/off switches) and
  "Data tools" (Maids import, schedule projection, sqft check, GPS cutover
  date, write queue).
- Removed the Phase 3C "Client Data Sync" diagnostics panel (CLIENTS-array
  vs Supabase divergence log from the 2025 migration; Supabase has been the
  only source for months). Its JS is null-guarded on the missing container.
Nothing else is removed: every setting and button keeps its id and handler.
"""
import re
import sys
sys.path.insert(0, 'tools')
from _apply_edits import load, save, replace_once

c = load()

# ── 1. Re-order the admin body ───────────────────────────────────────────
OPEN = '  <div class="admin-body">\n'
start = c.index(OPEN, c.index('<div id="admin-view" aria-hidden="true">')) + len(OPEN)
tok = re.compile(r'<!--.*?-->|<div\b|</div>', re.S)
i, depth, blocks, cur_start = start, 0, [], None
while True:
    m = tok.search(c, i)
    t = m.group(0)
    if t.startswith('<!--'):
        i = m.end(); continue
    if t == '<div':
        if depth == 0: cur_start = m.start()
        depth += 1
    else:
        if depth == 0:            # closes admin-body
            end = m.start(); break
        depth -= 1
        if depth == 0: blocks.append(c[cur_start:m.end()])
    i = m.end()

def pick(pred, label):
    hits = [b for b in blocks if pred(b.split('\n', 1)[0])]
    assert len(hits) == 1, (label, len(hits))
    blocks.remove(hits[0])
    return hits[0]

by_id = lambda s: (lambda h: ('id="%s"' % s) in h)
tabs     = pick(lambda h: 'class="admin-tabs"' in h, 'tabs')
rows     = pick(lambda h: h.strip() == '<div class="admin-sec">', 'admin-rows')
reports  = pick(lambda h: 'data-permission="admin_hours_report"' in h, 'reports')
phone    = pick(by_id('admin-phone-sms-sec'), 'phone')
geotab   = pick(by_id('admin-geotab-sec'), 'geotab')
payroll  = pick(by_id('admin-payroll-sec'), 'payroll')
rules    = pick(by_id('admin-scheduling-rules-sec'), 'rules')
audit    = pick(by_id('admin-schedule-audit-sec'), 'audit')
pricing  = pick(by_id('admin-clean-pricing-sec'), 'pricing')
health   = pick(by_id('admin-client-health-sec'), 'health')
offices  = pick(by_id('admin-offices-sec'), 'offices')
maids    = pick(by_id('admin-maids-import-sec'), 'maids')
proj     = pick(by_id('admin-recurring-projection-sec'), 'projection')
sqft     = pick(by_id('admin-sqft-discrepancy-sec'), 'sqft')
gps      = pick(by_id('admin-gps-verification-sec'), 'gps')
payweek  = pick(by_id('admin-pay-week-sec'), 'payweek')
p3c      = pick(lambda h: 'data-permission="admin_phase3c"' in h, 'p3c')
p3d      = pick(lambda h: 'data-permission="admin_phase3d"' in h, 'p3d')
banners  = pick(lambda h: 'data-permission="send_employee_banner"' in h, 'banners')
preview  = pick(lambda h: 'data-permission="preview_as_employee"' in h, 'preview')
signout  = pick(lambda h: h.strip() == '<div style="padding:16px;border-top:1px solid var(--border);margin-top:4px">', 'signout')
assert not blocks, ('unplaced admin blocks', [b[:80] for b in blocks])
del p3c  # removed (see docstring)

# Banners composer becomes a normal admin card.
banners = banners.replace('<div class="penta-composer-section penta-composer"', '<div class="admin-sec admin-composer penta-composer"', 1)
preview = preview.replace('style="padding:16px;border-top:1px solid var(--border);margin-top:20px"', 'class="admin-sec" style="padding:14px"', 1)
signout = signout.replace('style="padding:16px;border-top:1px solid var(--border);margin-top:4px"', 'style="padding:20px 0 0"', 1)

def group(title, *parts):
    return '    <div class="admin-group">' + title + '</div>\n    ' + '\n\n    '.join(parts) + '\n\n'

def fold(title, sub, *parts):
    return ('    <details class="admin-fold">\n'
            '      <summary><span><b>' + title + '</b><small>' + sub + '</small></span><span class="admin-fold-caret">›</span></summary>\n'
            '      <div class="admin-fold-body">\n    ' + '\n\n    '.join(parts) + '\n      </div>\n    </details>\n\n')

body = ('\n'
    + group('Pricing &amp; pay', pricing, payroll, payweek)
    + group('Schedule', rules, audit, offices)
    + group('Clients', health)
    + group('Team', reports, banners, preview)
    + group('Connections', phone, geotab)
    + '    <div class="admin-group">More</div>\n'
    + fold('Show / hide icons', 'Turn app icons on or off for managers and employees', tabs, rows)
    + fold('Data tools', 'Maids import, schedule projection, sqft check, GPS cutover, write queue', maids, proj, sqft, gps, p3d)
    + '    ' + signout + '\n  ')
c = c[:start] + body + c[end:]

c = replace_once(c, '<div class="admin-sub">Feature visibility</div>', '<div class="admin-sub">Settings</div>', 'subtitle')

# ── 2. Light theme for Admin ─────────────────────────────────────────────
c = replace_once(c, "/* ═════ ADMIN SCREEN (tight build — manager only) ═════ */\n", r"""/* ═════ ADMIN SCREEN (tight build — manager only) ═════ */
/* ad01 (2026-12-14): the app background is white now; these rules re-theme
   the old dark-panel Admin (and its JS-rendered bits) so text is legible. */
#admin-view .admin-topbar { background: rgba(255,255,255,0.92) !important; border-bottom: 1px solid rgba(42,40,64,0.10) !important; }
#admin-view .admin-back { background: #F1F0F7 !important; border-color: rgba(42,40,64,0.14) !important; color: var(--text) !important; }
#admin-view .admin-sub { color: var(--muted) !important; }
#admin-view .admin-body { background: #F6F5FB; }
#admin-view .admin-group { font-size: 13px; font-weight: 800; color: var(--muted); text-transform: uppercase; letter-spacing: 0.06em; margin: 22px 4px 8px; }
#admin-view .admin-group:first-child { margin-top: 4px; }
#admin-view .admin-sec { background: #FFFFFF !important; border: 1px solid rgba(42,40,64,0.10) !important; box-shadow: 0 1px 3px rgba(42,40,64,0.05); }
#admin-view .admin-row { border-top-color: rgba(42,40,64,0.08) !important; }
#admin-view .admin-row-label { color: var(--text); }
/* Section titles: were 11px uppercase at 60% white. */
#admin-view .admin-sec > div:first-child[style*="text-transform:uppercase"] { font-size: 16px !important; font-weight: 800 !important; text-transform: none !important; letter-spacing: 0 !important; color: var(--text) !important; padding-top: 12px !important; }
/* Inline dark-panel colors -> readable on white. */
#admin-view [style*="color:rgba(255,255,255"] { color: var(--muted) !important; }
#admin-view [style*="color:#fff"] { color: var(--text) !important; }
#admin-view [style*="background:rgba(255,255,255,0.0"], #admin-view [style*="background:rgba(255,255,255,0.1"] { background: #F4F3FA !important; }
#admin-view [style*="border:1px solid rgba(255,255,255"] { border-color: rgba(42,40,64,0.18) !important; }
#admin-view input, #admin-view select, #admin-view textarea { color: var(--text) !important; font-size: 16px !important; }
#admin-view input::placeholder, #admin-view textarea::placeholder { color: #9b98ad; }
#admin-view [style*="color:#cbd6ff"] { color: #3046b8 !important; }
#admin-view [style*="color:#bfdbfe"] { color: #1d4ed8 !important; }
#admin-view [style*="color:#a7f3d0"], #admin-view [style*="color:#6ee7b7"] { color: #047857 !important; }
#admin-view [style*="color:#fde68a"] { color: #92400e !important; }
#admin-view [style*="color:#ffc9d4"] { color: #be123c !important; }
#admin-view [style*="color:#f87171"] { color: #dc2626 !important; }
#admin-view button[style*="font-size:13px"] { font-size: 15px !important; }
#admin-view .admin-tab { color: var(--muted) !important; }
#admin-view .admin-tab.active { background: #fff !important; color: var(--text) !important; }
#admin-view .admin-tabs { background: #F1F0F7 !important; border-color: rgba(42,40,64,0.10) !important; margin: 6px 0 10px !important; }
#admin-view .admin-switch-track { background: rgba(42,40,64,0.20); }
#admin-view .admin-switch input:checked + .admin-switch-track { background: #30D158; }
#admin-view .admin-composer { padding: 14px !important; margin-top: 0 !important; border-top: 1px solid rgba(42,40,64,0.10) !important; }
#admin-view .admin-fold { background: #fff; border: 1px solid rgba(42,40,64,0.10); border-radius: 16px; margin-bottom: 12px; overflow: hidden; }
#admin-view .admin-fold > summary { list-style: none; display: flex; align-items: center; gap: 10px; padding: 14px; cursor: pointer; }
#admin-view .admin-fold > summary::-webkit-details-marker { display: none; }
#admin-view .admin-fold > summary > span:first-child { flex: 1; min-width: 0; }
#admin-view .admin-fold > summary b { display: block; font-size: 16px; color: var(--text); }
#admin-view .admin-fold > summary small { display: block; font-size: 13px; color: var(--muted); margin-top: 2px; line-height: 1.35; }
#admin-view .admin-fold-caret { font-size: 22px; color: var(--muted); transition: transform 0.2s; }
#admin-view .admin-fold[open] .admin-fold-caret { transform: rotate(90deg); }
#admin-view .admin-fold-body { padding: 0 10px 2px; }
#admin-view .admin-fold-body > .admin-sec { box-shadow: none; }
#admin-view [style*="font-size:11px"] { font-size: 13px !important; }
#admin-view [style*="font-size:12px"] { font-size: 14px !important; }
#admin-view input:not([type=checkbox]):not([type=radio]), #admin-view select, #admin-view textarea { background: #F4F3FA !important; border: 1px solid rgba(42,40,64,0.20) !important; border-radius: 10px !important; }
#admin-view .admin-row > input[type=number] { flex: 0 0 92px !important; width: 92px !important; min-width: 0; padding: 9px 8px !important; }
#admin-view [style*="var(--border)"] { border-color: rgba(42,40,64,0.18) !important; }
#admin-view .admin-composer .penta-composer-title { font-size: 16px !important; font-weight: 800 !important; text-transform: none !important; letter-spacing: 0 !important; color: var(--text) !important; }
#admin-view .admin-composer .penta-composer-sub, #admin-view .admin-composer .penta-composer-label, #admin-view .admin-composer .penta-composer-count { color: var(--muted) !important; font-size: 13px !important; }
#admin-view .admin-composer .penta-composer-radio { color: var(--text) !important; font-size: 15px !important; }
""", 'admin light css')

save(c)
print('ad01 applied')
