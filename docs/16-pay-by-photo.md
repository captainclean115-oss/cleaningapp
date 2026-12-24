# Pay by photo

Built 2026-12-24 (migration 158, Edge Function `read-payment-photo`,
`tools/edit_pp01_pay_by_photo.py`).

## Crews

On a clean, **Receive Payment** opens the camera. One photo of the check
or the cash, nothing to type. Claire reads it and compares it with the clean:

| result | what the crew sees | what happens |
|---|---|---|
| matches | "Recorded: $180.00 check" | counts as received, sent to Grokbot → MaidsCore |
| something is off | "Saved. Your manager will check it." | alert + Open Items > Payments |
| already logged | "Already logged. This photo was not saved again." | the new photo and row are deleted |
| Claire can't reach | "Saved. Claire will read it later." | stays "Not read yet" in Open Items |

Shown in English, Spanish, Portuguese or Cape Verdean Creole.

## Managers: $ Payments (home screen)

**Scan checks**: take a photo of each check, one at a time. Claire reads
the name and the amount, finds the client and the clean (unpaid cleans from
the last 45 days, up to tomorrow; the one dated closest to the check, since a
check is often written a few days before or after the clean), and records it exactly like a crew photo.
If she can't tell which clean, she lists the likely ones to tap. If the crew
already logged that check, the new photo is thrown away. The subtitle
("3 to check ›") opens Open Items > Payments. Owners can turn the tile
off for a manager like the other tiles (`payments_icon`).

## What "matches" means

Everything must be true, otherwise it is flagged with the reason:

- the amount equals the clean's price (a tip or a short payment is flagged)
- Claire is sure of what she read
- a check: dated today or earlier and within the last 60 days, the name on
  the check includes the client's last name, signed, and the amount in words
  agrees with the number
- cash: the bills and coins she can count add up to the price
- anything odd she notices (crossed out, "VOID", torn) is flagged

## Already logged

- checks: same check number and amount (and client, when known); or, if a
  check number couldn't be read, same client, date and amount
- cash: same clean and amount
- looks back 180 days; voided payments don't count

## Open Items > Payments

Each flagged payment shows the client, what Claire read, the clean's price
and her reasons, with **Photo**, **Approve $X**, **Change amount**
(approves with the amount you type), **Read again** and **Void**. A payment
not read yet can't be approved until it is read or its amount is set.
Approved payments go to MaidsCore. Voiding one already sent sends
`payment.voided` (docs/08-grokbot-webhook.md).

## Who can do what (migration 158)

- Crews can only add a payment as "reading". They can't write what Claire
  read or mark anything matched (database trigger `payments_guard`).
- Only owners, admins and managers can approve; who and when are recorded.
- Only the Edge Function writes what Claire read.

## Photos

- Private bucket `payment-photos`, sent to Claire as a JPEG no bigger
  than 1600 px.
- Deleted after **90 days** (`photo_expires_at`); the payment itself stays.
  Scans never matched to a clean are deleted after 2 days. Every call to the
  function tidies up to 100 of these for the business.
- Claire is told never to read out routing or account numbers, and there is
  no place to store them.

The function reads only the client, clean and business columns it needs
(migration 159; this project gives the server no table access by default).

Tests: `tests/read-payment-photo.test.js`, `tests/pay-by-photo.pg.test.js`,
`tests/pay-by-photo.playwright.test.js`.

## Where the photos are (pp03)

Photos live in the private `payment-photos` storage bucket: crew photos under
`<business>/<payment>/`, manager scans under `<business>/scan/`. Only people
in that business can open them, through short-lived links.

Scan checks has two tabs:

- **Scans**: this session's results, plus every scan photo that isn't a
  payment yet (screen closed, another phone, "no clean fits"). Each has
  **Read again** (same photo back to Claire) and **Delete photo**. Unrecorded
  scans are deleted by the server after 2 days.
- **Recorded**: payments from the last 90 days, newest first: photo (tap to
  open), client, amount, check #, clean date, and Recorded / To check /
  Voided. Photos go after 90 days; the payment record stays.

## Fixing a flagged payment (pp04, pp05)

Wherever a payment that needs checking shows (scan card, Recorded tab, Open
Items > Payments) it has **Approve $X**, **Change amount** and **More
fixes…**:

- Approve as is / Change amount received: recorded as approved, goes to
  Grokbot.
- Change this clean's price: saves the new price on the clean (Grokbot gets
  the usual price-changed message), then checks the payment again.
- Different clean / date, Different client: pick the clean; the server
  (`read-payment-photo` with `{ payment_id, job_id }`, managers only, only
  for "needs checking") moves the payment and checks it again from what
  Claire already read. A match is recorded and goes to Grokbot.
- Read the photo again, Void.

## Adding up a stack of checks (pp06)

Scan checks shows **This batch: N checks · $X** under the scan button: every
check Claire read an amount from (also ones already logged, since the paper
check is still in the stack; not unreadable photos). Tap it for the list,
**Start over** for a new batch (clears the total only). Kept on the phone in
`localStorage` (`pp_batch_<business>`), keyed by photo, so re-reads don't
count twice; Change amount updates the line, Delete photo removes it.
The Recorded tab is grouped by the day logged, with each day's total
(voided payments don't count).

## pp09: one check, several cleans (paid ahead) — migration 160

Some clients pay a month ahead, one check per address (e.g. $532 = two
$266 cleans in January). A payment now has `job_ids` (every clean it
covers; `job_id` stays the first one).

- Claire reads the memo / account line (`memo`). The address printed on a
  bill-pay check ("Account: NAME - 12 MAIN ST") picks between two accounts
  of the same person.
- The scan looks at cleans up to 62 days ahead. If one clean's price
  doesn't fit, Claire looks for cleans in a row (up to 8) that add up to
  the check. She is sure only when one way adds up, or the memo month
  ("January 2027") settles it; otherwise she shows the choices on the pick
  card ("Jan 6, Jan 20 · 2 cleans · $532.00").
- More fixes > Different clean / date lists cleans 45 days back to 2
  months ahead. "Pays more than one clean? Tick them" shows a running
  total against the check.
- Only the server sets `job_ids` (the guard blocks the app). Cleans in a
  several-clean payment count as paid for the duplicate check.
- Grokbot: "Payment received: $532.00 check #… from … for 2 cleans: Wed,
  Jan 6, Wed, Jan 20 …" with the cleans in `cleans`. One message per check.
- Claire no longer lists normal things as problems (bill-pay checks,
  printed signatures, papers in the background, "void after 90 days").
- Batch total sheet also shows "All recorded today (any phone)" from the
  server, and the gap to the batch. The batch only counts checks scanned
  on that phone since "Start over".
