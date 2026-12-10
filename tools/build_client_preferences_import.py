#!/usr/bin/env python3
"""Phase 1 Step 7 -- build the SQL that imports the client-preferences
roster (output of tools/parse_client_preferences_pdf.py) into clients.

Usage:
  python3 -I tools/build_client_preferences_import.py rows.json out.sql report.md

What the SQL does (one transaction, Manna Maids business only):
  * matches each roster client to clients.external_id (MaidsCore id), or
    via NAME_MATCHES for clients whose app record is a draft/older id
  * FILLS ONLY BLANK preference fields (preferred_day, preferred_team_id,
    preferred_time_window + its hard flag); a client's existing value is
    kept and, if it differs, flagged 'pref_conflict_review'
  * sets roster_verified (+ _at/_source), has_key_alarm_note, pref_profile
  * appends review_flags; never removes any
  * writes one audit_log row per client with old and new values
  * never deletes anything, never touches jobs / the schedule
  * never stores key or alarm codes (access text is scrubbed)

Rule mapping:
  Strict  -> hard, when the rule is a single arrival range we can express
             exactly (after X / not before X / before X / arrive by X /
             X-Y / first of day). Other strict rules (finish-by, "or",
             specific slots) stay soft + 'pref_rule_review'.
  Flexible / no rule -> soft, using the roster's 2-hour arrival window.
"""
import json, re, sys

BUSINESS_ID = '48532f06-0625-415b-9091-2638bed6506d'
SOURCE = 'client-preferences-2026-12-10.pdf'

# Roster id -> app external_id, for clients whose app record is a draft or
# carries a different id. Checked by hand against first+last name and town.
NAME_MATCHES = {
    '11028292': 'draft_1794978969928',  # Kristin Brimmer
    '11040308': 'draft_1795471304795',  # John Crowley
    '11035038': 'draft_1794845745850',  # Marc Dean
    '11039160': 'draft_1794842741643',  # Jane Dickstein
    'pending':  '10855854',             # Kim Dimodugno
    '11035822': 'draft_1795035592555',  # Lindsey Furfari
    '11007418': 'draft_1794969945503',  # Linda Manna
    '11027002': 'draft_1794968425936',  # Erin Sweeney
    '11035148': 'draft_1794962551383',  # Kate Templeton - Rental
    '11035280': 'draft_1794845766774',  # Alex Wang
    '10994574': 'draft_1794981075028',  # Carol Zyrkowski
    '10508471': 'draft_1794968460120',  # Toiya Fontes
    '11040559': 'draft_1795472747568',  # Father Michael Medas
    'none':     '10906798',             # Christian Clinton (app has names swapped)
    '11017686': 'draft_1794937971884',  # Meghan Frazier
    '10481188': 'draft_1794845796843',  # Christopher Galli
    '10372606': 'draft_1794975867881',  # Doug Goodwin
    '11034589': 'draft_1794970012228',  # Rebecca Merkosky
    '11008786': 'draft_1794977501381',  # Brian Nason / Gas Path Solutions
    '11031039': 'draft_1794977551742',  # Susan Scotti
}
# Name matches that are not a clean first+last+town match: Tom checks these.
UNSURE_MATCHES = {'none', '11008786', '11035148'}

DAYS = {'monday': 'mon', 'tuesday': 'tue', 'wednesday': 'wed', 'thursday': 'thu',
        'friday': 'fri', 'saturday': 'sat', 'sunday': 'sun'}
TEAMS = {'B1', 'B3', 'B5', 'S1', 'S2', 'S3', 'M1', 'M2', 'M3'}
COLOR_TEAM = re.compile(r'\b([1-3])\s+(RED|BLUE|GREEN)\b', re.I)

SECRET_RE = re.compile(r'\b(key|keys|alarm|code|codes|lockbox|lock box|keypad|combo|combination|mailbox|'
                       r'password|passcode|garage door|under the mat|under mat|hidden|pin)\b', re.I)

T = r'(\d{1,2}(?::\d{2})?\s*(?:AM|PM)?|noon)'


def mins(tok, default_ampm=None):
    tok = tok.strip().upper()
    if tok == 'NOON':
        return 720
    m = re.match(r'^(\d{1,2})(?::(\d{2}))?\s*(AM|PM)?$', tok)
    if not m:
        return None
    h, mm, ap = int(m.group(1)), int(m.group(2) or 0), m.group(3) or default_ampm
    if ap is None:
        ap = 'AM' if 7 <= h <= 11 else 'PM'
    if ap == 'PM' and h != 12:
        h += 12
    if ap == 'AM' and h == 12:
        h = 0
    return h * 60 + mm


def hhmm(a, b):
    return '%02d:%02d-%02d:%02d' % (a // 60, a % 60, b // 60, b % 60)


def window_from_text(s):
    m = re.search(T + r'\s*[–-]\s*' + T, s or '', re.I)
    if not m:
        return None
    b = mins(m.group(2))
    ap2 = 'PM' if b is not None and b >= 720 else 'AM'
    a = mins(m.group(1), None if re.search(r'AM|PM', m.group(1), re.I) else ap2)
    if a is None or b is None or a >= b:
        return None
    return hhmm(a, b)


def strict_window(rule, roster_win):
    """Return (window, hard) for a Strict rule."""
    r = rule.lower()
    if re.search(r'\bor\b|out by|finish|done by|complete|second clean|only|\b4 pm arrival', r):
        return roster_win, False
    if re.search(r'first (of day|clean|slot)', r):
        return roster_win, bool(roster_win)
    m = re.search(r'no earlier than ' + T + r' and no later than ' + T, rule, re.I)
    if m:
        return hhmm(mins(m.group(1)), mins(m.group(2))), True
    w = window_from_text(rule)
    if w:
        return w, True
    m = re.search(r'(?:after|not before|no earlier than|cannot arrive before)\s+' + T, rule, re.I)
    if m and mins(m.group(1)) is not None:
        return hhmm(mins(m.group(1)), 1440), True
    m = re.search(r'(?:before|arrive by|by)\s+' + T, rule, re.I)
    if m and mins(m.group(1)) is not None:
        return hhmm(0, mins(m.group(1))), True
    return roster_win, False


def scrub(text):
    if not text:
        return ''
    keep = []
    for bullet in re.split(r'\s*•\s*', ' '.join(text.split())):
        parts = [p for p in re.split(r';\s*', bullet) if p and not SECRET_RE.search(p)]
        if parts:
            keep.append('; '.join(parts))
    return '\n'.join(k for k in keep if k.strip())


def build(rows):
    out = []
    for r in rows:
        f = r.get('fields', {})
        flags = []
        ext = NAME_MATCHES.get(r['id'], r['id'])
        match = 'name' if r['id'] in NAME_MATCHES else 'id'
        if r['id'] in UNSURE_MATCHES:
            flags.append('roster_match_review')
        day_txt = f.get('Day', '')
        found = [DAYS[w] for w in re.findall(r'[A-Za-z]+', day_txt.lower()) if w in DAYS]
        day = found[0] if found and 'no preferred' not in day_txt.lower() else None
        if len(set(found)) > 1:
            flags.append('pref_day_review')
        team_txt = f.get('Team', '')
        tm = re.search(r'\b([BMS][1-5])\b', team_txt)
        team = tm.group(1) if tm else None
        if not team:
            cm = COLOR_TEAM.search(team_txt)
            team = ('M' + cm.group(1)) if cm else None
        if team not in TEAMS:
            team = None
        roster_win = window_from_text(f.get('Arrival window', ''))
        rule = f.get('Arrival rule', '')
        if rule.lower().startswith('strict'):
            win, hard = strict_window(rule, roster_win)
            if not hard:
                flags.append('pref_rule_review')
        else:
            win, hard = roster_win, False
        access = r.get('access', '')
        profile = {
            'source': SOURCE, 'maidscore_id': r['id'], 'office': r['office'], 'match': match,
            'name_on_roster': r['name'],
            'frequency_text': f.get('Frequency'), 'day_text': day_txt or None,
            'time_text': f.get('Time'), 'arrival_window_text': f.get('Arrival window'),
            'arrival_rule': scrub(rule) or None, 'team_text': team_txt or None,
            'rooms': scrub(r.get('rooms')) or None, 'dos_donts': scrub(r.get('dos')) or None,
            'access_notes': scrub(access) or None,
        }
        out.append(dict(ext=ext, day=day, team=team, win=win, hard=hard, flags=flags,
                        has_key=bool(re.search(r'has key/alarm note', access, re.I)),
                        profile={k: v for k, v in profile.items() if v is not None},
                        name=r['name'], roster_id=r['id'], rule=rule))
    return out


def q(v):
    if v is None:
        return 'NULL'
    if isinstance(v, bool):
        return 'true' if v else 'false'
    return "'" + str(v).replace("'", "''") + "'"


def sql(items):
    vals = ',\n'.join('(%s,%s,%s,%s,%s,%s,%s,%s::jsonb)' % (
        q(i['ext']), q(i['day']), q(i['team']), q(i['win']), q(i['hard']),
        "ARRAY[%s]::text[]" % ','.join(q(f) for f in i['flags']),
        q(i['has_key']), q(json.dumps(i['profile'], ensure_ascii=False))) for i in items)
    return f"""BEGIN;
CREATE TEMP TABLE _imp(ext text, day text, team text, win text, hard boolean, flags text[], has_key boolean, profile jsonb) ON COMMIT DROP;
INSERT INTO _imp VALUES
{vals};
CREATE TEMP TABLE _new ON COMMIT DROP AS
SELECT c.id,
  coalesce(nullif(c.preferred_day,''), i.day) AS preferred_day,
  coalesce(c.preferred_team_id, t.id) AS preferred_team_id,
  coalesce(nullif(c.preferred_time_window,''), i.win) AS preferred_time_window,
  CASE WHEN coalesce(c.preferred_time_window,'') = '' THEN i.hard ELSE c.preferred_time_is_hard END AS preferred_time_is_hard,
  i.has_key, i.profile,
  ARRAY(SELECT DISTINCT x FROM unnest(coalesce(c.review_flags,'{{}}'::text[]) || i.flags
     || CASE WHEN (coalesce(c.preferred_day,'') <> '' AND i.day IS NOT NULL AND c.preferred_day <> i.day)
              OR (coalesce(c.preferred_time_window,'') <> '' AND i.win IS NOT NULL AND c.preferred_time_window <> i.win)
             THEN ARRAY['pref_conflict_review'] ELSE ARRAY[]::text[] END) x) AS review_flags
FROM _imp i
JOIN public.clients c ON c.business_id = '{BUSINESS_ID}' AND c.external_id = i.ext
LEFT JOIN public.teams t ON t.business_id = c.business_id AND t.name = i.team;
INSERT INTO public.audit_log(business_id, action_type, entity_type, entity_id, old_values, new_values)
SELECT c.business_id, 'updated', 'client', c.id,
  jsonb_build_object('preferred_day', c.preferred_day, 'preferred_team_id', c.preferred_team_id,
    'preferred_time_window', c.preferred_time_window, 'preferred_time_is_hard', c.preferred_time_is_hard,
    'has_key_alarm_note', c.has_key_alarm_note, 'pref_profile', c.pref_profile, 'review_flags', c.review_flags,
    'roster_verified', c.roster_verified, 'roster_verified_at', c.roster_verified_at, 'roster_verified_source', c.roster_verified_source),
  jsonb_build_object('preferred_day', n.preferred_day, 'preferred_team_id', n.preferred_team_id,
    'preferred_time_window', n.preferred_time_window, 'preferred_time_is_hard', n.preferred_time_is_hard,
    'has_key_alarm_note', n.has_key, 'review_flags', n.review_flags, 'roster_verified', true,
    'roster_verified_source', '{SOURCE}', 'import', 'client_pref_roster_import')
FROM _new n JOIN public.clients c ON c.id = n.id;
UPDATE public.clients c SET
  preferred_day = n.preferred_day, preferred_team_id = n.preferred_team_id,
  preferred_time_window = n.preferred_time_window, preferred_time_is_hard = n.preferred_time_is_hard,
  has_key_alarm_note = n.has_key, pref_profile = n.profile, review_flags = n.review_flags,
  roster_verified = true, roster_verified_at = now(), roster_verified_source = '{SOURCE}'
FROM _new n WHERE c.id = n.id;
SELECT count(*) AS updated FROM _new;
COMMIT;
"""


def report(items):
    from collections import Counter
    lines = ['# Client preferences import -- ' + SOURCE, '',
             f'- Roster clients: {len(items)}',
             f'- Matched by MaidsCore id: {sum(1 for i in items if i["profile"]["match"] == "id")}',
             f'- Matched by name: {sum(1 for i in items if i["profile"]["match"] == "name")}',
             f'- Hard time window: {sum(1 for i in items if i["hard"])}',
             f'- Has key/alarm note: {sum(1 for i in items if i["has_key"])}', '']
    c = Counter(f for i in items for f in i['flags'])
    lines.append('## Flags for review')
    for k, v in sorted(c.items()):
        lines.append(f'- {k}: {v}')
    for flag, title in [('roster_match_review', 'Unsure name matches'),
                        ('pref_rule_review', 'Strict rules kept soft (one window cannot express them)'),
                        ('pref_day_review', 'Day text names more than one day')]:
        lines += ['', '## ' + title]
        for i in items:
            if flag in i['flags']:
                detail = i['profile'].get('day_text', '') if flag == 'pref_day_review' else (i['rule'] or '')
                lines.append(f'- {i["name"]} (roster {i["roster_id"]} -> app {i["ext"]}): {detail}')
    return '\n'.join(lines) + '\n'


if __name__ == '__main__':
    rows = json.load(open(sys.argv[1]))
    items = build(rows)
    open(sys.argv[2], 'w').write(sql(items))
    open(sys.argv[3], 'w').write(report(items))
    print(len(items), 'rows ->', sys.argv[2])
