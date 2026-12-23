# Texting + GPS setup (onboarding, part 4)

Admin → Connections → **Set up texting** / **Set up GPS**. Every login is
checked with the provider by the `connect-setup` Edge Function before it is
saved, and the owner picks their line or number from a list instead of
typing it. Owner/admin only, 60 tries an hour per business.

## Texting (one connection per business)
- **My own phone**: nothing to set up. Each text opens in the phone's
  Messages app; replies go to the phone.
- **Text Request**: paste the API key (Text Request → Integrations), pick the
  line. send-sms posts to
  `api.textrequest.com/api/v3/dashboards/<line>/contacts/<10 digits>/messages`
  with header `x-api-key` (taken from Text Request's published API
  definition). Replies stay in Text Request for now.
- **RingCentral**: paste Client ID, Client Secret and JWT; Penta lists the
  login's numbers and only allows one that can text. Saved as JWT auth;
  send + inbox work as before.
- The STOP list, recipient check and rate limits apply to every option.

## GPS
- **MyGeotab**: database, user name, password (server optional). Checked
  with Geotab's `Authenticate` before saving; the cached session is cleared.
  The password is never shown again.
- **Bouncie**: not built yet. Its developer docs couldn't be reached from
  the build environment, and it won't be built from guesses.

## Migration 156
The browser can no longer read keys/passwords back or write either
connection table; only the non-secret columns of its own business's rows
are readable. Live dry run (`tests/live/156-dry-run.sql`, rolled back),
2026-12-23: owner reads own provider/status only; secrets, `select *`,
direct insert/update blocked; another business and signed-out callers see
nothing; server-side lookups still work.

## Deploy
Deploy `connect-setup` (verify_jwt true) and `send-sms` (verify_jwt false,
as before), then apply migration 156.
