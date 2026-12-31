// Tom 2026-12-31: Hours shows the team on every worked day, not only on
// days someone was moved off their usual team.
const fs = require('fs'); const path = require('path'); const assert = require('assert');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
assert(html.includes("const teamTag = dayTeam\n          ? '<div class=\"hrs-day-time\" style=\"color:' + _pentaTeamColor(dayTeam"), 'team tag shown whenever there is a team that day');
assert(!html.includes('const teamTag = dayTeam !== team'), 'no longer only on moved days');
console.log('  ok  team shows every worked day\n2 passed');
