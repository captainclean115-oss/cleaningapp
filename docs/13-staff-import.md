# Staff import (onboarding, part 3b)

Admin → Team → **Import staff**. Same pipeline as the client import
(docs/11): files are read in the browser (pinned PDF reader), sent in parts
to the `client-import` Edge Function with `kind: "staff"`, and Claire returns
only the fields in `STAFF_SCHEMA`.

## Never saved
Social Security / ITIN / tax ID, bank account or routing, driver's license,
passport, date of birth, passwords, PINs. The schema has no field for them,
the prompt forbids copying them, and `scrubSensitive` cuts any such number
out of every text field (records with one are counted and the owner is told).

## Review
- One entry per person, matched across files by phone, email or first + last
  name.
- Someone already in Penta (same match) is unticked; if ticked, only blank
  fields are filled (a placeholder email can be replaced by a real one).
- Former employees are unticked.
- Names and notes from files are escaped.

## Save
- New `employees` rows (status active) for the signed-in owner's business,
  through normal RLS. No real email → `@employees.penta.internal`
  placeholder, as the hire flow does.
- Tagged `legacy_roster_id = imp<8 hex>_<n>` and recorded in `import_runs`
  (`warnings_json.kind = 'staff_import'`).
- **Nobody is texted or invited.** Logins are still sent from the Staff tab.
- **Undo** archives the import's people, except anyone who already has a
  login or clocked hours.

## Tests
`tests/client-import-extract.test.js` (staff rules) and
`tests/staff-import-admin.playwright.test.js`.

## Deploy
Redeploy `client-import` (verify_jwt stays true). No migration.
