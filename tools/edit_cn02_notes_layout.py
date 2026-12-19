#!/usr/bin/env python3
"""cn02: crew client notes, easy to read.

"Tap for client details" -> Client Notes now shows:
  * Rooms  -- one box per room ("3 Bedrooms", "Kitchen", "Living room"),
              taken from the room lists in the notes
  * Notes  -- one bullet per instruction; important ones (do NOT, never,
              careful, must, always, shouting in CAPS, "!") in red
Works with the translated notes too: lines are matched 1:1 with the
English so red/hidden rules and room boxes come from the English text,
and the words shown are the translation.

Run: python3 tools/edit_cn02_notes_layout.py
"""
import sys, os
sys.path.insert(0, os.path.dirname(__file__))
from _apply_edits import load, save, replace_once

c = load()

# 1. CSS
CSS_ANCHOR = "/* ═════ ADMIN SCREEN (tight build — manager only) ═════ */"
CSS = r"""/* cn02: client notes on the crew job card -- room boxes + bullets. */
.cn-sec-h { font-size: 13px; font-weight: 800; color: var(--muted); text-transform: uppercase; letter-spacing: .05em; margin: 2px 0 6px; }
.cn-rooms { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 12px; }
.cn-room { display: inline-block; padding: 6px 10px; border: 1.5px solid var(--accent); border-radius: 10px; background: #fff;
  color: var(--text); font-size: 15px; font-weight: 700; line-height: 1.2; }
.cn-list { list-style: none; margin: 0; padding: 0; }
.cn-list li { position: relative; padding: 5px 0 5px 18px; font-size: 15px; line-height: 1.45; color: var(--text); }
.cn-list li::before { content: '•'; position: absolute; left: 4px; top: 4px; font-weight: 800; color: var(--muted); }
.cn-list li.cn-imp { color: #DC2626; font-weight: 700; }
.cn-list li.cn-imp::before { content: '!'; color: #DC2626; }
"""
c = replace_once(c, CSS_ANCHOR, CSS + "\n" + CSS_ANCHOR, "css")

# 2. Formatter (next to translateAndUpdateNote)
FN_ANCHOR = "async function translateAndUpdateNote(text, lang, elementId, cacheKey) {"
FN = r"""// cn02: Client Notes as room boxes + bullet points. `orig` is the English
// note; `shown` is what to display (the translation, or orig itself).
// When both have the same number of lines, every decision (red, hidden,
// room list) is made on the English line and the translated words shown.
var _CN_ROOMS = [
  ['bed',    /(?:(\d+)\s*)?\b(?:(?:master |guest |spare )?bed ?rooms?|beds)\b(?:\s*x\s*(\d+))?/i,                 { en: ['Bedroom', 'Bedrooms'], es: ['Recámara', 'Recámaras'], pt: ['Quarto', 'Quartos'], cv: ['Kuartu', 'Kuartus'] }],
  ['half',   /(?:(\d+)\s*)?\b(?:1\/2|half)[ -]?bath(?:room)?s?\b/i,                      { en: ['Half bath', 'Half baths'], es: ['Medio baño', 'Medios baños'], pt: ['Lavabo', 'Lavabos'], cv: ['Meiu banheru', 'Meiu banherus'] }],
  ['bath',   /(?:(\d+(?:\.5)?)\s*)?\b(?:full |master |guest |hall )?bath(?:room)?s?\b(?:\s*x\s*(\d+))?/i,   { en: ['Bathroom', 'Bathrooms'], es: ['Baño', 'Baños'], pt: ['Banheiro', 'Banheiros'], cv: ['Banheru', 'Banherus'] }],
  ['living', /(?:(\d+)\s*)?\bliving(?: ?rooms?)?\b/i,                                    { en: ['Living room', 'Living rooms'], es: ['Sala', 'Salas'], pt: ['Sala', 'Salas'], cv: ['Sala', 'Salas'] }],
  ['kitchen',/(?:(\d+)\s*)?\bkitchens?\b/i,                                              { en: ['Kitchen', 'Kitchens'], es: ['Cocina', 'Cocinas'], pt: ['Cozinha', 'Cozinhas'], cv: ['Kuzinha', 'Kuzinhas'] }],
  ['dining', /(?:(\d+)\s*)?\bdining(?: ?rooms?)?\b/i,                                    { en: ['Dining room', 'Dining rooms'], es: ['Comedor', 'Comedores'], pt: ['Sala de jantar', 'Salas de jantar'], cv: ['Sala di jantar', 'Salas di jantar'] }],
  ['dinette',/(?:(\d+)\s*)?\bdinettes?\b/i,                                              { en: ['Dinette', 'Dinettes'], es: ['Antecomedor', 'Antecomedores'], pt: ['Copa', 'Copas'], cv: ['Kopa', 'Kopas'] }],
  ['family', /(?:(\d+)\s*)?\bfamily ?rooms?\b/i,                                         { en: ['Family room', 'Family rooms'], es: ['Cuarto familiar', 'Cuartos familiares'], pt: ['Sala de estar', 'Salas de estar'], cv: ['Sala di familia', 'Salas di familia'] }],
  ['den',    /(?:(\d+)\s*)?\b(?:den\/study|dens?|study)\b/i,                             { en: ['Den / Study', 'Dens'], es: ['Estudio', 'Estudios'], pt: ['Escritório', 'Escritórios'], cv: ['Studu', 'Studus'] }],
  ['office', /(?:(\d+)\s*)?\boffices?\b(?:\s*(?:\/\s*study\s*)?x\s*(\d+))?/i,           { en: ['Office', 'Offices'], es: ['Oficina', 'Oficinas'], pt: ['Escritório', 'Escritórios'], cv: ['Ofisina', 'Ofisinas'] }],
  ['laundry',/(?:(\d+)\s*)?\blaundry(?: room)?\b/i,                                      { en: ['Laundry', 'Laundry'], es: ['Lavandería', 'Lavandería'], pt: ['Lavanderia', 'Lavanderia'], cv: ['Lavanderia', 'Lavanderia'] }],
  ['base',   /(?:(\d+)\s*)?\bbasements?\b/i,                                             { en: ['Basement', 'Basement'], es: ['Sótano', 'Sótano'], pt: ['Porão', 'Porão'], cv: ['Poron', 'Poron'] }],
  ['rec',    /(?:(\d+)\s*)?\brec(?:reation)? ?rooms?\b/i,                                { en: ['Rec room', 'Rec rooms'], es: ['Cuarto de juegos', 'Cuartos de juegos'], pt: ['Sala de jogos', 'Salas de jogos'], cv: ['Sala di jogu', 'Salas di jogu'] }],
  ['entry',  /(?:(\d+)\s*)?\b(?:entry(?:\/foyer)?|foyer|entryway)\b/i,                   { en: ['Entry', 'Entries'], es: ['Entrada', 'Entradas'], pt: ['Entrada', 'Entradas'], cv: ['Entrada', 'Entradas'] }],
  ['sun',    /(?:(\d+)\s*)?\b(?:sun ?porch|sun ?room|three-season porch)\b/i,             { en: ['Sun porch', 'Sun porches'], es: ['Porche', 'Porches'], pt: ['Varanda', 'Varandas'], cv: ['Varanda', 'Varandas'] }],
  ['mud',    /(?:(\d+)\s*)?\bmud ?rooms?\b/i,                                            { en: ['Mudroom', 'Mudrooms'], es: ['Cuarto de entrada', 'Cuartos de entrada'], pt: ['Entrada de serviço', 'Entradas de serviço'], cv: ['Entrada di servisu', 'Entradas di servisu'] }],
  ['stairs', /(?:(\d+)\s*)?\b(?:stairs|stairway)\b/i,                                    { en: ['Stairs', 'Stairs'], es: ['Escaleras', 'Escaleras'], pt: ['Escadas', 'Escadas'], cv: ['Skadas', 'Skadas'] }],
  ['hall',   /(?:(\d+)\s*)?\b(?:halls?|hallways?)\b(?:\s*x\s*(\d+))?/i,                  { en: ['Hallway', 'Hallways'], es: ['Pasillo', 'Pasillos'], pt: ['Corredor', 'Corredores'], cv: ['Koredor', 'Koredoris'] }],
  ['pantry', /(?:(\d+)\s*)?\bpantry\b/i,                                                 { en: ['Pantry', 'Pantry'], es: ['Despensa', 'Despensa'], pt: ['Despensa', 'Despensa'], cv: ['Dispensa', 'Dispensa'] }],
  ['play',   /(?:(\d+)\s*)?\bplay ?rooms?\b/i,                                           { en: ['Playroom', 'Playrooms'], es: ['Cuarto de juegos', 'Cuartos de juegos'], pt: ['Brinquedoteca', 'Brinquedotecas'], cv: ['Sala di brinka', 'Salas di brinka'] }]
];
var _CN_TXT = { en: ['Rooms', 'Notes'], es: ['Habitaciones', 'Notas'], pt: ['Cômodos', 'Notas'], cv: ['Kumodus', 'Notas'] };
var _CN_IMPORTANT = /\b(do not|donot|don'?t|never|not|no|must|careful|always|important|allerg\w*|only|skip|lock)\b|!/i;
var _CN_SHOUT = /\b[A-Z]{3,}(?:\W+[A-Z]{2,})+/;
var _CN_HIDE = /^(not home likely|pets listed as plan item.*|no notes?|no other (?:touch|notes).*|(?:\d+ )?pets?|other|(?:\d+\+?|\d+ to \d+) people|people: .*|has garage|has directions only|has driving directions only|q\/f(?:unction)?: .*|customer note:? '?q\/f.*)$/i;
var _CN_LABEL = /^(?:customer note|plan note|card note|plan room list|room list|plan instruction|plan room notes|per notes|note|rooms?)(?:\s*\([^)]*\))?\s*:\s*/i;
function _cnIsRoomList(seg) {
  if (/^(?:plan room lists?|room list|plan items)\b/i.test(seg)) return true;
  var hits = 0, i;
  for (i = 0; i < _CN_ROOMS.length; i++) if (_CN_ROOMS[i][1].test(seg)) hits++;
  return hits >= 3 && !/\b(do not|don'?t|never|not|skip|only)\b/i.test(seg);
}
function _cnClean(x) { return String(x || '').replace(_CN_LABEL, '').replace(/^(?:\d{1,2}|[a-z])[.,)]\s+/i, '').trim(); }
function _cnSplit(s) {
  return String(s || '').split(/;\s+|\.\s+(?=[A-Z0-9])|\.\s*$|\s+(?=(?:plan room lists?|customer note|plan note|card note)\b)/i)
    .map(_cnClean).filter(function(x) { return /[a-z]{2}/i.test(x); });
}
function _fmtClientNotesHtml(orig, shown, lang) {
  lang = _CN_TXT[lang] ? lang : 'en';
  var oLines = String(orig || '').split('\n'), sLines = String(shown == null ? orig : shown).split('\n');
  var aligned = oLines.length === sLines.length;
  var rooms = {}, order = [], bullets = [], seen = {};
  function addRoomsFrom(seg) {
    _CN_ROOMS.forEach(function(r) {
      var m = (r[0] === 'bath' ? seg.replace(/(?:\d+\s*)?(?:1\/2|half)[ -]?bath\w*/ig, '') : seg).match(r[1]); if (!m) return;
      var n = Number(m[2] || m[1] || 1) || 1;
      if (!(r[0] in rooms)) order.push(r[0]);
      rooms[r[0]] = Math.max(rooms[r[0]] || 0, n);
    });
  }
  function addBullet(text, engForRules) {
    var t = String(text || '').replace(/^[•\-\*]\s*/, '').trim();
    if (!/[a-z\u00c0-\u024f]{2}/i.test(t)) return;
    var e = String(engForRules == null ? t : engForRules).replace(/^[•\-\*]\s*/, '').trim();
    if (!t || _CN_HIDE.test(e)) return;
    var key = t.toLowerCase().replace(/\W+/g, ' ').trim();
    if (seen[key]) return; seen[key] = 1;
    var shout = _CN_SHOUT.test(e);
    if (t === t.toUpperCase() && /[A-Z]{4}/.test(t)) t = t.charAt(0) + t.slice(1).toLowerCase();
    t = t.charAt(0).toUpperCase() + t.slice(1);
    bullets.push({ t: t, imp: _CN_IMPORTANT.test(e) || shout });
  }
  for (var i = 0; i < oLines.length; i++) {
    var o = oLines[i].trim(), s = aligned ? sLines[i].trim() : null;
    if (!o) continue;
    if (/^from client file\b/i.test(o) || /\(\w{3} \d{1,2}, \d{4}\):\s*$/.test(o)) continue;
    var roomLine = /^rooms?\s*:/i.test(o);
    if (roomLine || (!/^[•\-\*]/.test(o) && _cnIsRoomList(o))) {
      var oSegs = _cnSplit(o.replace(/^rooms?\s*:\s*/i, ''));
      var sSegs = s ? _cnSplit(s.replace(/^[^:]{2,20}:\s*/, '')) : null;
      var segAligned = sSegs && sSegs.length === oSegs.length;
      oSegs.forEach(function(seg, k) {
        if (_cnIsRoomList(seg)) { addRoomsFrom(seg); return; }
        addBullet(segAligned ? sSegs[k] : (s ? null : seg), seg);
      });
      if (s && !segAligned) sSegs.forEach(function(seg) { if ((seg.match(/,/g) || []).length < 3) addBullet(seg, seg); });
      continue;
    }
    var oParts = o.replace(/^[•\-\*]\s*/, '').split(/;\s+/), sParts = aligned ? s.replace(/^[•\-\*]\s*/, '').split(/;\s+/) : null;
    if (sParts && sParts.length === oParts.length) oParts.forEach(function(op, k) { addBullet(_cnClean(sParts[k]), _cnClean(op)); });
    else if (aligned) addBullet(_cnClean(s), _cnClean(o));
    else oParts.forEach(function(op) { addBullet(_cnClean(op), _cnClean(op)); });
  }
  if (!aligned) {
    // Translation changed the line count: show its lines as plain bullets.
    bullets = []; seen = {};
    sLines.forEach(function(l) { l = l.trim(); if (!l || /\d{4}\)?:\s*$/.test(l)) return; l.replace(/^[•\-\*]\s*/, '').split(/;\s+/).forEach(function(x) { addBullet(_cnClean(x), _cnClean(x)); }); });
  }
  var T = _CN_TXT[lang], h = '';
  if (order.length) {
    h += '<div class="cn-sec-h">🏠 ' + escapeHtml(T[0]) + '</div><div class="cn-rooms">'
      + order.map(function(k) {
        var r = _CN_ROOMS.filter(function(x) { return x[0] === k; })[0], n = rooms[k], lbl = (r[2][lang] || r[2].en);
        return '<span class="cn-room">' + (n > 1 ? escapeHtml(String(n)) + ' ' + escapeHtml(lbl[1]) : escapeHtml(lbl[0])) + '</span>';
      }).join('') + '</div>';
  }
  if (bullets.length) {
    h += (order.length ? '<div class="cn-sec-h">📝 ' + escapeHtml(T[1]) + '</div>' : '')
      + '<ul class="cn-list">' + bullets.map(function(b) { return '<li' + (b.imp ? ' class="cn-imp"' : '') + '>' + escapeHtml(b.t) + '</li>'; }).join('') + '</ul>';
  }
  return h || '<div style="font-size:14px;color:var(--muted)">' + escapeHtml(t('noNotes')) + '</div>';
}

"""
c = replace_once(c, FN_ANCHOR, FN + FN_ANCHOR, "formatter")

# 3. translated notes keep the layout
c = replace_once(c,
  "  if (el2) { el2.textContent = translated; el2.style.opacity = '1'; }\n}",
  "  if (el2) {\n    if (el2.getAttribute('data-cn') === '1') el2.innerHTML = _fmtClientNotesHtml(text, translated, lang);\n    else el2.textContent = translated;\n    el2.style.opacity = '1';\n  }\n}",
  "translate hook")

# 4. job card uses the layout
c = replace_once(c,
  '? `<div style="font-size:14px;color:var(--text);line-height:1.6;white-space:pre-wrap" id="pn-detail-${j.id}">${escapeHtml(permanentNotes)}</div>`',
  '? `<div id="pn-detail-${j.id}" data-cn="1">${_fmtClientNotesHtml(permanentNotes, permanentNotes, \'en\')}</div>`',
  "job card")

save(c)
print("cn02 applied")
