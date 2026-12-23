// Tom 2026-12-14: Admin was white-on-white and cluttered. Grouped, re-themed,
// Phase 3C diagnostics removed; every other setting keeps its id/handler.
const fs = require('fs'); const path = require('path'); const assert = require('assert');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const a = html.indexOf('<div id="admin-view"'), b = html.indexOf('<!-- Phase 3C — divergence log modal -->', a);
const admin = html.slice(a, b);
let n = 0; const ok = (name, cond) => { assert(cond, name); n++; console.log('  ok  ' + name); };
['admin-clean-pricing-sec','admin-payroll-sec','admin-pay-week-sec','admin-scheduling-rules-sec',
 'admin-offices-sec','admin-phone-sms-sec','admin-geotab-sec','admin-maids-import-sec',
 'admin-recurring-projection-sec','admin-sqft-discrepancy-sec','admin-gps-verification-sec','admin-rows','admin-role-tab-employee',
 'pentaBannerBody','signed-in-as','p3d-pending-count'].forEach(id => ok('keeps #' + id, admin.split('id="' + id + '"').length === 2));
ok('Phase 3C diagnostics panel removed', !admin.includes('data-permission="admin_phase3c"') && !admin.includes('id="p3c-dashboard"'));
// st01 (2026-12-23): grouped into Settings tabs; health settings + schedule audit moved out.
const order = ['id="set-pane-company"', 'Prices &amp; pay', 'id="set-pane-connect"', 'Texting &amp; GPS', 'id="set-pane-onboard"', 'id="set-pane-team"', 'id="set-pane-more"', 'Show / hide icons', 'Data tools', 'pentaSignOut()'];
ok('grouped in order', order.every((s, i) => i === 0 || admin.indexOf(order[i - 1]) < admin.indexOf(s)));
ok('icon switches folded away', /<details class="admin-fold">[\s\S]*?id="admin-rows"[\s\S]*?<\/details>/.test(admin));
ok('pricing is first', admin.indexOf('admin-clean-pricing-sec') < admin.indexOf('admin-payroll-sec'));
ok('light theme overrides white text', html.includes('#admin-view [style*="color:rgba(255,255,255"] { color: var(--muted) !important; }'));
ok('admin-view tags balanced', (admin.match(/<div\b/g) || []).length === (admin.match(/<\/div>/g) || []).length);
ok('details balanced', (admin.match(/<details/g) || []).length === 2 && (admin.match(/<\/details>/g) || []).length === 2);
ok('health settings + schedule audit left Settings', !admin.includes('admin-client-health-sec') && !admin.includes('admin-schedule-audit-sec'));
console.log(n + ' passed');
