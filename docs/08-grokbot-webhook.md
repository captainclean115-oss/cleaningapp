# Penta → Grokbot (MaidsCore) webhook

Penta sends a message to Grokbot each time someone changes the schedule,
a client, or the day's teams in the app. Grokbot makes the same change in
MaidsCore. Set up in **Admin → Connections → Grokbot (MaidsCore)**
(Penta for Maids plan only). Built in migration 150.

## How it is sent

- `POST` to the address Grokbot gave, body is JSON, `Content-Type: application/json`.
- If a key is saved in Admin → Grokbot, every message also carries `Authorization: Bearer <key>`. The key is kept in Supabase Vault and is never shown in the app (only its last 4 characters).
- Answer with any 2xx when you have it. Anything else (or no answer within
  ~15 seconds) is tried again after 1, 5, 15 and 60 minutes, then marked
  **Failed** in Penta and an alert is raised.
- Every message has an `id`. **If the same `id` comes twice, do it once**
  (a retry can repeat a message whose answer got lost).
- Messages about the same clean / client / day arrive in order. A newer
  one is held until the older one gets through.
- Changes wait to settle before they go: 2 minutes for a clean or a client,
  3 minutes after the last change for a day's teams. Moving a clean three
  times sends one "moved from the first time to the last time". Moving it
  and moving it back sends nothing.

Only changes a person makes in Penta are sent. Not sent: the Maids import
(it came from MaidsCore), the nightly schedule fill, crews finishing a
clean, map-location updates, and anything support does directly in the
database. Key codes, gate codes, map location and pay are never sent.

## Every message has

| field | meaning |
|---|---|
| `id` | unique id of this message |
| `event` | what happened (list below) |
| `summary` | one plain sentence saying what to do |
| `business` | company name |
| `changed_by` | who made the change in Penta |
| `changed_at` | when |
| `source`, `version` | always `"penta"`, `1` |

## Events

| event | when | extra fields |
|---|---|---|
| `job.added` | a clean was added | `client`, `clean_after` |
| `job.moved` | date and/or time changed | `client`, `clean_before`, `clean_after` |
| `job.cancelled` | a clean was cancelled | `client`, `clean_before`, `clean_after` (has `cancel_reason`) |
| `job.uncancelled` | a cancelled clean is back on | `client`, `clean_before`, `clean_after` |
| `job.team_changed` | only the team changed | `client`, `clean_before`, `clean_after` |
| `job.price_changed` | only this clean's price changed | `client`, `clean_before`, `clean_after` |
| `job.updated` | anything else about a clean | `client`, `clean_before`, `clean_after`, `changes` |
| `job.deleted` | a clean was removed | `client`, `clean_before` |
| `client.added` | new client | `client_after` (everything) |
| `client.updated` | name, address, phone, email, how often, preferred day/time… | `client_before`, `client_after`, `changes` |
| `client.price_changed` | only the client's price changed | `client_before`, `client_after` |
| `client.notes_changed` | only the notes changed | `client_before`, `client_after`, `new_note` |
| `client.removed` | client removed in Penta | `client_before`, `client_after` |
| `day.teams` | the teams for a day changed | `date`, `teams`, `out` |
| `payment.received` | a client paid by check or cash and Claire matched the photo to the clean, or a manager approved it (migration 158) | `client`, `clean`, `payment` |
| `payment.voided` | a payment already sent was voided in Penta | `client`, `clean`, `payment` (has `void_reason`) |
| `test` | owner tapped "Send test" | nothing — no change needed |

`clean_*`: `date`, `date_label`, `time`, `time_label`, `arrival_window`
(time ±1 hour), `end_time`, `team`, `status`, `price`, `duration_minutes`,
`job_notes`, `cancel_reason`, `cancellation_type`.

`client*`: `customer_number`, `first_name`, `last_name`, `name`, `address`,
`city`, `state`, `zip`, `full_address`, `phone`, `other_phones`, `email`,
`frequency`, `preferred_day`, `preferred_time`, `time_window`, `price`,
`package`, `sqft`, `bedrooms`, `bathrooms`, `property_type`, `pets`,
`parking`, `preferred_team`, `status`, `paused_from`, `paused_to`,
`pause_reason`, `notes`. Empty fields are left out.

## Examples (made-up data)

```json
{
  "id": "6b1f…", "event": "job.moved", "source": "penta", "version": 1,
  "business": "Made Up Maids", "changed_by": "Pat Owner", "changed_at": "2026-12-21T17:09:42Z",
  "summary": "Moved Jane Sample, 12 Fake St, Testville, MA 01000 from Thu Dec 24, 2026 at 10:00 AM (team B1) to Sat Dec 26, 2026 at 12:30 PM (team B1).",
  "client": { "customer_number": "C100", "name": "Jane Sample", "full_address": "12 Fake St, Testville, MA 01000", "phone": "5085550100" },
  "clean_before": { "date": "2026-12-24", "time": "10:00", "time_label": "10:00 AM", "arrival_window": "9:00 AM - 11:00 AM", "team": "B1", "status": "scheduled", "price": 150 },
  "clean_after":  { "date": "2026-12-26", "time": "12:30", "time_label": "12:30 PM", "arrival_window": "11:30 AM - 1:30 PM", "team": "B1", "status": "scheduled", "price": 150 },
  "changes": ["date", "time"]
}
```

```json
{
  "id": "9c4e…", "event": "day.teams",
  "summary": "Teams for Tue Dec 22, 2026: B1 = Ana Alpha, Bea Beta; S3 = Cy Gamma. Out: Dee Delta (Vacation), Eli Echo (No call / no show).",
  "date": "2026-12-22", "date_label": "Tue Dec 22, 2026",
  "teams": [
    { "team": "B1", "members": [ { "first_name": "Ana", "last_name": "Alpha", "name": "Ana Alpha" }, { "first_name": "Bea", "last_name": "Beta", "name": "Bea Beta" } ] },
    { "team": "S3", "members": [ { "first_name": "Cy", "last_name": "Gamma", "name": "Cy Gamma" } ] }
  ],
  "out": [
    { "name": "Dee Delta", "first_name": "Dee", "last_name": "Delta", "reason": "Vacation" },
    { "name": "Eli Echo", "first_name": "Eli", "last_name": "Echo", "reason": "No call / no show" }
  ]
}
```

`day.teams` is the whole day each time (not just what changed): make
MaidsCore match it. `out` reasons: Vacation, Excused absence, Unexcused
absence, No call / no show, Not scheduled, Off.

### Payment (`payment.received`)

Log the payment on the client in MaidsCore. `payment.checked_by` is
`claire` (Claire read the photo and it matched the clean) or `manager`. No
photo and no bank or account numbers are ever sent. Sent about 1 minute
after it is recorded.

```json
{
  "id": "9b0c…", "event": "payment.received", "business": "Made Up Maids",
  "changed_by": "Cam Crew", "changed_at": "2026-12-23T15:02:11Z",
  "summary": "Payment received: $180.00 check #1042 from Jane Sample for the clean on Wed Dec 23, 2026 (read and matched by Claire). Please log it in MaidsCore.",
  "client": { "customer_number": "C100", "name": "Jane Sample", "...": "..." },
  "clean": { "date": "2026-12-23", "date_label": "Wed Dec 23, 2026", "time_label": "9:00 AM", "team": "B1" },
  "payment": { "amount": 180, "method": "check", "check_number": "1042", "check_date": "2026-12-23",
               "received_at": "2026-12-23T15:01:02Z", "checked_by": "claire" }
}
```

`payment.voided` has the same fields plus `payment.void_reason`: remove
that payment in MaidsCore.

## MaidsCore rules for Grokbot

- One login attempt. If it fails, stop and tell Tom. Never reset the password.
- Never touch the blocked office.
- Codes (key / alarm / gate) stay in MaidsCore only.
- Don't text or email customers unless Tom says so.
