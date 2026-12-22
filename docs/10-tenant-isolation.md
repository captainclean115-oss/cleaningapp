# Tenant isolation: proving business A can't see business B

Run before letting a new business in, and after any migration that adds a
table, policy, storage bucket or database function.

## Live probes (real database, nothing kept)

Each file in `tests/live/` is one `DO` block that always ends with
`RAISE EXCEPTION 'REPORT ...'` / `'RESULT ...'`, so the whole transaction
rolls back. They create made-up businesses and people
(`@example.invalid`) and attack the target business id at the top of the
file. Run each with the Supabase SQL tool and read the error text.

| File | What it does | Pass |
|---|---|---|
| `tenant-isolation-probe.sql` | 3 plans (lite / standard / maids) × owner, manager, crew, plus a signed-out visitor. Each tries to read, change and delete the target's rows in every table with a `business_id` (142 today), reads tables without one, `businesses`, `employees_self` and storage, and tries to move into the target business or promote itself to owner / franchisor. | `"leaks": []`, `"escalations": []`, `"errors": []` |
| `tenant-function-probe.sql` | An outside owner calls every database function signed-in users may call (44 today), aimed at the target's ids. | everything under `"answered"` returns only the caller's own business or nothing |
| `154-dry-run.sql` | Applies migration 154 inside the rolled-back transaction and checks applicant files, uploads and phone credentials. | outsider 0 files, owner all, crew 0, apply upload allowed, junk blocked, shared SMS login blocked |

## Results 2026-12-22

- Tables: 4,260 checks, 0 leaks, 0 escalations. Sign-up always makes a
  new business; nobody can join or move into an existing one.
- Database functions: 33 of 44 refuse an outsider; the other 11 only
  return the caller's own data.
- Live updates (realtime) use the same table rules.
- Fixed in migration 154 and the SMS functions:
  1. Any signed-in user could open every job applicant's license / SSN /
     passport photos. Now owner, admin and manager of that business only.
  2. Applicant uploads had silently failed since 2026-04-29 (a
     reward-photos rule broke every signed-out upload). Fixed.
  3. A new business could switch its phone setup to the shared
     RingCentral login and read / send Manna Maids' texts. Fallback
     removed; the database refuses it.

## Still open (next PRs)

- Crew can send any text to any client from the business line (send-sms).
- A manager could take over another manager's login via an invite link
  (accept-invite).
- phone-login limits tries per phone number only; add per-IP and global.
- set-employee-password creates the login from a typed email.
- Edge functions don't skip removed (`deleted_at`) users.
- Manager permission switches are enforced in the app only, not the
  database.
