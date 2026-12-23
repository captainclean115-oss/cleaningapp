# Employee handbook + e-signature (onboarding, part 3a)

Migration **155**. Before it, every business saw the same built-in handbook
and a signature lived only in the employee's own browser (localStorage).

## Owner / manager: Admin → Team → Employee handbook

- Upload a PDF (text pulled out with the same pinned PDF reader as the client
  import) or a .txt, or paste text. Check the text, set title and language,
  **Publish** (asks first). The original PDF is kept in the private
  `handbooks` bucket under `<business_id>/<uuid>.pdf`.
- Publishing a new version retires the old one, so everyone signs again.
  **Use built-in** goes back to the built-in handbook.
- Shows how many active employees signed the current version, and who has
  not (and who has no login yet).

## Employee portal

- Shows the company's current handbook in the employee's language (falls back
  to English, then to the built-in one). The text is escaped, never run.
  "# Heading" and ALL CAPS lines become headings. "Open the original PDF"
  uses a 10-minute signed link.
- **Sign** calls `sign_handbook()`. The server takes the employee from the
  login, the time from its own clock, and stores a fingerprint (SHA-256) of
  the exact version. Nobody can edit or delete a signature, the office
  included.
- A signature that was saved only on the phone (old behavior) is copied up
  once, for the built-in handbook, keeping its original date in
  `device_signed_at`.
- A manager previewing the portal can't sign for the employee.

## Staff profile

"✓ Handbook Signed" now reads the saved signature for the current version
first, then the old browser copy.

## Tests

- `tests/live/155-dry-run.sql`: run on the live database, always rolled back.
  Two made-up businesses, owner + employee each. Result 2026-12-23: every
  cross-business read, write, sign, publish, retire and upload blocked; own
  business allowed; signed-out blocked.
- `tests/handbook-migration-guards.test.js`, `tests/handbook-esign.playwright.test.js`.

## Deploy

Apply migration 155 at merge. No Edge Function changes.
