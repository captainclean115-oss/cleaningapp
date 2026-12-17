// Board drag: the clean stays where it's dropped while checks/saves run.
const fs = require('fs'); const path = require('path');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
let pass = 0, fail = 0;
const check = (name, ok) => { if (ok) { pass++; console.log('  ok   ' + name); } else { fail++; console.log('  FAIL ' + name); } };
const s = html.indexOf('// dg01: show the clean where it was dropped right away');
const end = html.indexOf('recalcTeamTimes(_movedTeam, _movedDate, _movedId);', s);
const tail = html.slice(s, end);
check('redraws right after the drop, before the checks', s > 0 && /try \{ renderCal\(\); \}/.test(tail) && tail.indexOf('renderCal()') < tail.indexOf('PentaMoveGuard.review('));
check('redraw happens before the save', tail.indexOf('renderCal()') < tail.indexOf("_pentaJobWrite('update'"));
check('cancel still puts it back', /_gDecision\.action === 'cancel'\) \{\n\s*_gJob\.team = _dragOrigTeam;[\s\S]{0,400}renderCal\(\);\n\s*return;/.test(tail));
check('drag state released at the drop', /var _thisJob = _dragJob;[\s\S]{0,200}_dragActive = false; _dragJob = null; _dragEl = null; _dragSnappedMins = null;/.test(tail));
check('rest of the drop uses its own copy', !/_dragJob/.test(tail.slice(tail.indexOf('var _thisJob = _dragJob;') + 30).replace('_dragActive = false; _dragJob = null; _dragEl = null; _dragSnappedMins = null;', '')));
check('office texts fetched when the drag starts', /_dragMoved = true;\n\s*try \{ if \(window\.PentaMoveGuard && window\.PentaMoveGuard\.prefetch\) window\.PentaMoveGuard\.prefetch\(\); \}/.test(html) && /function prefetch\(\) \{ try \{ officeTexts\(\)/.test(html));
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
