// as02: team assignments page in a stable order (date, then id).
const fs = require('fs'); const path = require('path');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const s = html.indexOf("var pageRes = await sb.from('daily_assignments')");
const block = html.slice(s, html.indexOf('.range(from, from + PAGE - 1);', s));
const ok = s > 0 && /\.order\('date', \{ ascending: true \}\)\s*\.order\('id', \{ ascending: true \}\)/.test(block);
console.log((ok ? '  ok   ' : '  FAIL ') + 'assignments pages ordered by date then id');
process.exit(ok ? 0 : 1);
