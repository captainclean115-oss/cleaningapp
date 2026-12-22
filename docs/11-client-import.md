# Client import (onboarding, part 2)

Admin → Clients → **Import clients**. Owner, admin or manager only.

1. Pick every file exported from the old software (client list, notes, keys,
   preferences). PDF, CSV, TSV or TXT. Excel: save as CSV first.
2. The browser pulls the text out (PDF reader pdfjs-dist 3.11.174, pinned with
   sha384 integrity, loaded only when this screen is used). Scanned PDFs with
   no text are skipped with a note.
3. Each part (≤12,000 characters; CSV parts repeat the header row) goes to the
   `client-import` Edge Function (verify_jwt **true**). It checks the caller's
   role, limits each business to 400 parts an hour, has Claude return clients
   in a fixed JSON shape, and runs every field through `extract.ts`. It saves
   nothing and never logs the file text.
4. The same client across files becomes one: matched by customer number,
   phone, or last name + house number + street. A record with only a name (a
   key list) joins the one client with that exact name; if two share the name
   it stays separate.
5. Review: new clients are ticked; clients already in Penta are unticked and,
   if ticked, only fill fields that are blank in Penta.
6. Save writes with the owner's own login (row-level security), tagged
   `import:<run>`, and records an `import_runs` row (`warnings_json.kind =
   client_import`). **Undo** soft-deletes that import's clients that have no
   cleans yet.

## Key tags kept, codes never stored

Office key tag (key hook) numbers are kept: Claude puts them only in
`key_tag`, which is saved to `clients.key_code` (new clients, or existing
clients whose key code is blank). A tag must be 1-3 digits with an optional
letter ("23", "12B"); anything longer could be a code, so it is dropped and the
client is flagged.

Claude is told never to copy alarm, gate, lockbox, garage, door or keypad
codes, PINs or passwords. `extract.ts` also cuts anything code-like near
those words from every other field. Such clients get `has_key_alarm_note =
true` and a "Key / alarm info" badge. Nothing is written to `gate_code` or
the older `client_keys` table.

## Deploy

`client-import` with verify_jwt true. Uses the existing `ANTHROPIC_API_KEY`
secret. No migration.

## Tests

- `tests/client-import-extract.test.js`: code scrubbing, field cleaning, schema,
  function guards.
- `tests/client-import-admin.playwright.test.js`: two made-up files → merge →
  review → save → undo, crew refused, a real PDF through the pinned reader.
