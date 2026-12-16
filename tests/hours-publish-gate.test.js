// Staff see a week's hours only after the owner taps "Publish to staff".
const fs = require('fs'); const path = require('path');
const R = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
let pass = 0, fail = 0;
const check = (name, ok) => { if (ok) { pass++; console.log('  ok   ' + name); } else { fail++; console.log('  FAIL ' + name); } };

const mig = R('migrations/145_hours_week_releases.sql');
check('release table exists', /CREATE TABLE IF NOT EXISTS public\.hours_week_releases/.test(mig));
check('staff rows need a released week', /published_employee_hours_select[\s\S]*e\.auth_user_id = auth\.uid\(\)\)[\s\S]{0,80}AND EXISTS \(SELECT 1 FROM public\.hours_week_releases r/.test(mig));
check('released week covers 7 days from its start', /work_date >= r\.week_start[\s\S]{0,80}work_date <  r\.week_start \+ 7/.test(mig));
check('office roles still see everything', /OR EXISTS \(SELECT 1 FROM public\.users u[\s\S]{0,80}u\.auth_user_id = auth\.uid\(\)/.test(mig));
check('only office roles can publish/unpublish', /hours_week_releases_write[\s\S]{0,200}_sec_caller_role_in\(business_id\) IN \('owner','admin','manager','dispatcher'\)/.test(mig));
check('hour corrections hidden from staff', /manual_hour_overrides_select[\s\S]{0,200}_sec_caller_role_in\(business_id\) IN \('owner','admin','manager','dispatcher'\)/.test(mig));
check('past weeks stay visible, current week hidden', /WHERE p\.work_date < \(current_date -/.test(mig));

const html = R('index.html');
check('Publish to staff button', /id="hours-publish-now-btn"[^>]*>Publish to staff</.test(html));
check('Hide from staff button', /onclick="unpublishWeekHours\(\)" id="hours-unpublish-btn"/.test(html));
check('old "Publish last 4 weeks" button removed', !/id="hours-publish-backfill-btn"/.test(html));
check('Publish asks first, then releases the week', /if \(!confirm\('Publish this week\\'s hours to staff\?[\s\S]{0,200}await _releaseHoursWeek\(dateKey\(days\[0\]\)\)/.test(html));
check('background refresh never releases a week', !/_schedulePublishWeekHours[\s\S]{0,1500}_releaseHoursWeek/.test(html.slice(html.indexOf('function _schedulePublishWeekHours'), html.indexOf('async function _republishAfterHoursEdit'))));
check('status line says whether staff can see the week', /Staff can see this week \(published /.test(html) && /Not published\. Staff can\\'t see this week yet\./.test(html));
check('status refreshes when the hours week loads', /_schedulePublishWeekHours\(days, weekHours, window\._empHoursMap\); \}[\s\S]{0,120}_refreshReleaseIndicator\(dateKey\(days\[0\]\)\)/.test(html));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
