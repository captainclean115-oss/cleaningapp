#!/usr/bin/env python3
"""cn01 -- build the client-notes import from the client-preferences PDF.

Usage:
  python3 -I tools/parse_client_preferences_pdf.py <prefs.pdf> <prefs.json>
  python3 -I tools/build_client_notes_import.py <prefs.json> <out.sql>

Writes SQL (to a scratch path -- NEVER into this public repo: it holds
client notes) that fills clients.notes for Manna Maids from the PDF's
"Rooms to clean or skip", "Do's & don'ts" and "Access & home" columns,
matched by MaidsCore id (clients.pref_profile->>'maidscore_id').

Rules:
  - "Promise: ..." bullets (office scheduling promises) are left out.
  - "has key/alarm note" is left out, and any line that looks like it
    holds a key/alarm/door code (a code word near 3+ digits) is refused
    outright -- codes are never stored.
  - A client's existing notes are kept; the PDF notes are added below
    them under a "From client file (Dec 10, 2026):" line, and only if not
    already there (safe to run twice).
"""
import json
import re
import sys

BID = '48532f06-0625-415b-9091-2638bed6506d'
HEADER = 'From client file (Dec 10, 2026):'
CODE = re.compile(r'\b(code|codes|alarm|passcode|pin|lockbox|combo|combination|keypad)\b[^;.]{0,30}\d{3,}'
                  r'|\d{3,}[^;.]{0,15}\b(code|alarm|keypad)\b', re.I)


def bullets(t):
    out = []
    for ln in (t or '').split('\n'):
        ln = ln.strip()
        if not ln:
            continue
        if ln.startswith('•') or not out:
            out.append(ln.lstrip('• ').strip())
        else:
            out[-1] += ' ' + ln
    return out


# cn01b: crew-facing only -- leave out quoted client texts, money, emails,
# and office-only bookkeeping lines.
QUOTE = re.compile(r'^\d{4}-\d{2}-\d{2}.{0,20}[“"]')
OFFICE = re.compile(r'\$\s?\d|@|\binvoice|\bvenmo\b|\bbalance\b|\bdiscount\b|\bbudget\b|\bblast\b|'
                    r'\btom/scheduling|\boffice line\b|\btexted the office\b|\bpriority list\b|\btexts go to\b|\bnote by\b|\bcash\b|\bfor office only\b|'
                    r'\bpays?\b|\bpaid\b|\bpricing\b|\bbest price\b|\bbilled\b|\bflat rate\b|\bcc (on file|under)\b|'
                    r'\breminders?\b|\bstop list\b|\breplied stop\b|\bmarketing text\b|\bmismatch\b|\bgoing forward\b|'
                    r'\barrival window\b|\bcall the office a day before\b|\bnotification\b|_{5,}', re.I)


def clean(b):
    """Drop office-only clauses inside a bullet; '' if nothing is left."""
    if QUOTE.search(b) or '“' in b or re.search(r'\binbound\b', b, re.I):
        return ''
    keep = [cl for cl in re.split(r';\s*', b) if cl.strip() and not OFFICE.search(cl)]
    return '; '.join(x.strip() for x in keep)


def note_for(r):
    parts = []
    rooms = clean(' '.join(bullets(r.get('rooms'))))
    if rooms:
        parts.append('Rooms: ' + rooms)
    for b in bullets(r.get('dos')) + bullets(r.get('access')):
        if b.lower().startswith('promise:') or re.fullmatch(r'has key/alarm note', b, re.I):
            continue
        b = clean(b)
        if b and '• ' + b not in parts:
            parts.append('• ' + b)
    text = '\n'.join(parts)
    if CODE.search(text):
        raise SystemExit('refusing: looks like an access code for MaidsCore id %s' % r.get('id'))
    return text


def q(s):
    return "'" + s.replace("'", "''") + "'"


def main(inp, outp):
    rows = json.load(open(inp))
    vals = []
    for r in rows:
        n = note_for(r)
        # ids like 'pending' / 'none' aren't real MaidsCore ids -- skip.
        if n and re.fullmatch(r'\d+', str(r.get('id') or '')):
            vals.append('(%s, %s)' % (q(str(r['id'])), q(HEADER + '\n' + n)))
    sql = ("with src(mc, note) as (values\n  " + ',\n  '.join(vals) + "\n)\n"
           "update public.clients c set notes = case when coalesce(btrim(c.notes), '') = '' then s.note\n"
           "  else c.notes || E'\\n\\n' || s.note end, updated_at = now()\n"
           "from src s\n"
           "where c.business_id = '%s' and c.deleted_at is null\n"
           "  and c.pref_profile->>'maidscore_id' = s.mc\n"
           "  and position('%s' in coalesce(c.notes, '')) = 0\n"
           "returning c.id;\n") % (BID, HEADER)
    open(outp, 'w').write(sql)
    print('%d notes written to %s' % (len(vals), outp))


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2])
