# Claude Code handoff — scheduling reliability

Review branch `codex/scheduling-reliability` based on `1271a6d`. Tom wants no live changes yet. No production migration, deployment, sync or messages were run. Use `git diff 1271a6d...origin/codex/scheduling-reliability` after fetching. Migration 152 is reserved on this branch. Check its number against main before merging.

## Morning triage

- The forms engine recognizes legacy roster IDs and both role codes and flags. It excludes completed and cancelled visits from the workload needing reassignment. A transfer requires a driver and team leader on both crews, at least two people each, and a feasible donor schedule after scaling cleaning time for the smaller crew. Avoid lists are checked.
- For moving houses the engine tries stops chronologically. It reserves each accepted stop before evaluating the next one. It ranks by added minutes for the receiving route including office travel, while preserving scheduled times, required team, time preferences marked strict and the historical house-count limit. It checks travel between visits. Review flexible stops, unmapped routes and unresolved staffing manually.
- Travel uses PentaDriveLegs.peek. The existing cache treats reverse trips as equal and falls back to estimates. The summary labels estimated times. No real-time traffic, new requests, or fleet-wide optimality guarantee. The displayed change is for receiving routes only. Schedule Audit also flags insufficient travel gaps between timed stops with known coordinates.
- Recompute old suggestions. The executor compares a fresh plan from local data at approval and rejects obsolete moves. It waits for assignment persistence and reports queued or failed batches as incomplete. Partial writes can persist. Refresh and reconcile both devices before retrying.

## Calendar agreements

Tom distinguishes first Tuesday of the month from every four weeks. Existing contracts remain unchanged by migration 152. The client editor exposes calendar scheduling when clients.calendar_monthly is available. Choose Monthly by weekday and an actual anchor on day 1–28. This stores RMS-MON with calendar_monthly true. Legacy RMS-MON without the flag and RMS-EFW both retain 28-day behavior. Never infer a conversion from frequency alone. No fifth or last weekday rule. Claire redirects monthly changes to the editor.

The tests cover first Tuesdays on 2026-09-01 and 2026-10-06, compared with four-week visits on 2026-09-01 and 2026-09-29. A shifted next visit covers its calendar month. Review moves across month boundaries separately. Projection is insert-only and skips a month already containing a visit, including cancellations. It does not clean up previously booked future appointments. Confirm the actual agreement and review future jobs before switching a client.

## Verification

All 191 JavaScript test files passed on the final run, plus the separate SQL fixture. This includes 46 engine checks and 19 Chrome smoke checks.

Run the targeted checks with Node 22.

    TZ=America/New_York node tests/coverage-reliability.test.js
    node tests/scheduling-engine.test.js
    node tests/schedule-restructure-tool.test.js

Run tests/calendar-projection.sql only with psql in a new, empty, disposable database. It creates fixture roles and tables and includes migration 152. It exercises projection, date shifts, repeat runs, cancellations and drift reporting. The fixture substitutes the 28-day interval lookup and uses a minimal schema.

Mac verification used local Chrome for Playwright and Puppeteer, a temporary Deno install for the simulated Browserbase login, and PostgreSQL 17 with private socket directories and en_US.UTF-8. Local test launchers substituted platform-specific binary paths, including PostgreSQL 17 for the Linux-only 16 path. Tests use mock data. The GPS click fixture now supplies the missing no-manual-override lookup. Legacy roster and team hours fixtures still log auxiliary helper warnings.

## Before production

1. Test migration 152 against a complete staging schema, with webhooks disabled. Exercise the editor, existing slot overrides and reload on a second device. Reconcile existing future jobs. Leave cron unchanged.
2. Replay representative multi-absence mornings, including simultaneous dispatchers, partial saves, break windows, depot departures, shift end, and real route comparisons. The engine considers one form and its worst date at a time. It does not jointly optimize multiple absences.
3. Keep dispatcher approval and the January optimizer cutoff. No automatic messages or live deployment authorized.

## Follow-up on morning planning

See [Morning coverage preview](10-morning-preview.md) for the separate multi-team sandbox, browser controls, test cases and operating limits. Single-form suggestions still work independently. The new preview has no execution path.
