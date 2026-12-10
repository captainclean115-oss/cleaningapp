#!/usr/bin/env python3
"""Phase 1 Step 7 -- parse the operator's client-preferences PDF
(e.g. client-preferences-2026-12-10.pdf) into JSON, one row per client.

Usage: python3 -I tools/parse_client_preferences_pdf.py <in.pdf> <out.json>

The PDF is a 5-column table per office section:
  Client | Schedule (day / time / team) | Rooms | Do's & don'ts | Access & home
Each client's name column ends with an "ID <maidscore id>" line. A client
block starts at the first name line above that ID line (names can wrap
to 2-3 lines) and ends where the next block starts.

Read-only: produces JSON, touches nothing else. Needs pdfplumber.
"""
import json, re, sys
import pdfplumber

LABELS = ['Frequency', 'Day', 'Time', 'Arrival window', 'Team', 'Arrival rule']


def _lines(words, x0, x1):
    """Group words whose x0 is inside [x0,x1) into text lines by y."""
    ws = sorted([w for w in words if x0 <= w['x0'] < x1], key=lambda w: (round(w['top']), w['x0']))
    out = []
    for w in ws:
        if out and abs(out[-1]['top'] - w['top']) < 2:
            out[-1]['text'] += ' ' + w['text']
        else:
            out.append({'top': w['top'], 'text': w['text']})
    return out


def parse(pdf_path):
    rows, office = [], None
    with pdfplumber.open(pdf_path) as pdf:
        for pg in pdf.pages:
            words = pg.extract_words(use_text_flow=False)
            head = ' '.join(w['text'] for w in words if w['top'] < 60)
            m = re.search(r'\((34029\d)\)', head)
            if m:
                office = m.group(1)
            sch = [w for w in words if w['text'] == 'Schedule']
            if not sch:
                continue
            hy = sch[0]['top']
            hdr = {w['text']: w for w in words if abs(w['top'] - hy) < 2}
            if 'Rooms' not in hdr:
                continue
            xs = [0, hdr['Schedule']['x0'] - 2, hdr['Rooms']['x0'] - 2,
                  hdr["Do's"]['x0'] - 2, hdr['Access']['x0'] - 2, pg.width + 1]
            bottom = min([w['top'] for w in words if w['text'] == 'Page' and w['top'] > hy] or [pg.height]) - 2
            body = [w for w in words if hy + 8 < w['top'] < bottom]
            cols = [_lines(body, xs[i], xs[i + 1]) for i in range(5)]
            names = cols[0]
            # line pitch inside a block
            gaps = [b['top'] - a['top'] for a, b in zip(names, names[1:])]
            pitch = min([g for g in gaps if g > 3] or [10])
            starts = []
            for i, ln in enumerate(names):
                mm = re.match(r'^ID (\S+)', ln['text'])
                if not mm:
                    continue
                j = i
                while j - 1 >= 0 and names[j]['top'] - names[j - 1]['top'] < pitch * 1.6 \
                        and not names[j - 1]['text'].startswith('ID '):
                    j -= 1
                starts.append((names[j]['top'] - 1, mm.group(1), [n['text'] for n in names[j:i]]))
            for k, (top, cid, name_lines) in enumerate(starts):
                end = starts[k + 1][0] if k + 1 < len(starts) else bottom
                seg = lambda c: '\n'.join(l['text'] for l in cols[c] if top <= l['top'] < end).strip()
                rows.append({
                    'office': office, 'id': cid, 'page': pg.page_number,
                    'name': ' '.join(name_lines).strip(),
                    'sched': seg(1), 'rooms': seg(2), 'dos': seg(3), 'access': seg(4)})
    return rows


def fields(sched):
    """Split the schedule column into its labelled fields."""
    flat = ' '.join(sched.split())
    pat = r'(' + '|'.join(re.escape(l) for l in LABELS) + r'):'
    parts = re.split(pat, flat)
    out = {}
    for i in range(1, len(parts) - 1, 2):
        key, val = parts[i], parts[i + 1].strip()
        out[key] = (out[key] + ' ' + val) if key in out else val
    return out


if __name__ == '__main__':
    rows = parse(sys.argv[1])
    for r in rows:
        r['fields'] = fields(r['sched'])
    json.dump(rows, open(sys.argv[2], 'w'), indent=1, ensure_ascii=False)
    print(len(rows), 'clients parsed')
