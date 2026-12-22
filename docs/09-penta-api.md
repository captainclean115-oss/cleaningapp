# Penta API (for Grokbot and other trusted tools)

Grokbot talks to Penta directly with a key instead of clicking through screens.

## Setup (owner)

1. Admin → **API keys** → name it "Grokbot", tick what it may do → **Make key**.
2. Copy the key. It is shown once. Penta keeps only a scrambled copy.
3. Give Grokbot the key and these instructions.
4. **Turn off** stops a key at once.

## Calling it

```
POST https://wymoezilyjmyibmuqqmr.supabase.co/functions/v1/penta-api
Authorization: Bearer pk_...
Content-Type: application/json

{ "action": "get_day", "date": "2027-01-12" }
```

Several actions in one call (up to 25, run in order; one failure doesn't stop the rest):

```
{ "calls": [ { "action": "move_job", "job_id": "…", "time": "10:30" },
             { "action": "get_day",  "date": "2027-01-12" } ] }
```

Every answer has `"ok": true|false`. When `ok` is false, `"error"` says why in plain words.
HTTP 401 = bad or turned-off key. 429 = more than 120 calls a minute.

## Actions

| Needs | Action | Fields |
|---|---|---|
| read | `help` | — lists everything below |
| read | `get_day` | `date` (YYYY-MM-DD). Cleans with customer name/address/phone, teams with people, who is out |
| read | `get_job` | `job_id` |
| read | `find_clients` | `query` (name, address, phone or customer number) |
| read | `get_client` | `client_id` or `customer_number`. Profile + next 12 cleans |
| read | `list_teams`, `list_employees` | — |
| jobs | `move_job` | `job_id`, any of `date`, `time` (09:30 or 9:30 AM), `team`. End time moves with it |
| jobs | `cancel_job` | `job_id`, `reason`?, `type`? (`client_initiated` default, or `company_closure`) |
| jobs | `restore_job` | `job_id` (un-cancel) |
| jobs | `add_job` | `client_id`/`customer_number`, `date`, `time`, `team`?, `price`? (default: client's price), `duration_minutes`?, `notes`? |
| jobs | `update_job` | `job_id`, any of `price`, `duration_minutes`, `notes` |
| clients | `update_client` | `client_id`/`customer_number`, `fields: {…}` |
| clients | `add_client` | `customer_number` (MaidsCore number), `fields: { first_name, … }` |
| clients | `add_client_note` | `client_id`/`customer_number`, `note` (added with today's date) |
| teams | `set_team` | `date`, `employee` (full name) or `employee_id`, `team` |
| teams | `mark_out` | `date`, `employee`/`employee_id`, `reason` (vacation, excused_absence, unexcused_absence, no_call_no_show, not_scheduled), `notes`? |
| teams | `remove_from_day` | `date`, `employee`/`employee_id` |

Client fields that can be set: first_name, last_name, address, city, state, zip_code, phone, email,
frequency, frequency_days, preferred_day, preferred_time, preferred_time_window, current_price,
package, sqft, bedrooms, bathrooms, property_type, pet_info, parking_instructions, notes, status,
pause_start, pause_end, pause_reason.

## Rules

- **Key, alarm and gate codes are never returned and never accepted.** Text that looks like a code is refused. Codes stay in MaidsCore.
- No texts or emails to customers are sent by this API.
- Changes made with a key are **not** sent back to Grokbot's webhook (no loop). Changes people make in the app still are.
- Every call is logged (Admin → API keys → Recent calls), kept 90 days.
- Built from: `migrations/152_penta_api_keys.sql`, `supabase/functions/penta-api/`.
