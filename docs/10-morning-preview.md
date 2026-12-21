# Morning coverage preview

Branch `codex/scheduling-reliability`. Review only. Tom has not authorized a live push, migration, client contact, or changes to the operating schedule. The earlier [scheduling handoff](09-scheduling-reliability.md) covers single-absence forms and the calendar migration. This addition works without that migration.

## Try it locally

From the repository root run `node tools/morning-stage.cjs` and visit http://127.0.0.1:48731/ in the same machine's browser. Stop with Ctrl+C. Run `node tools/morning-stage.cjs --export /path/to/Penta-Morning.html` for an offline copy. Node alone is sufficient. The server exposes one synthetic page on loopback, using the same engine and UI as Penta. Its content policy disables connections, external assets and form submissions. All inputs reset on reload. No Supabase instance, secrets, customer data or employee records are needed. Use fictional scenarios only.

1. Start with Ana and Rosa out, Faye late until 9:15, and Elm and Ivy cancelled. Keeping original teams and times accommodates 6 of 10 active visits. The preview covers all 10 by transferring Bo from B2 to B1 and holding Faye on standby. No client appointment has to change. The simulated routes total 196 drive minutes including office returns.
2. Set Bo to Out as well and compare. Inspect the original and revised team and time beside changed visits. Lock Ash House and compare again. Now a locked visit cannot be covered with the remaining crew. It must appear under Needs coverage.
3. Reset, change several employees to Late, and compare with no arrival shifts allowed. Check the return cutoff, late departures and open exceptions. Cancelling a visit removes it from the visit count and releases its route time.

## Inside Penta

On the schedule board select a single future day or a day before departures, with no team filter, and open Morning coverage below Smart Day. A dispatcher needs both team assignment and job move permissions. Only visible teams are considered. The preview takes a snapshot of the schedule, active staff, daily assignments, client preferences, employee restrictions, office coordinates and cached drive legs. Existing cancellations and recorded days off are respected. Enter new disruptions manually. Close and reopen for a fresh snapshot if someone edits the board. There is no Apply, send, or sync action. Smart Day's own Apply behavior remains separate.

The adapter requires loaded data and scheduling rules. It declines days with started or completed work because it models departures from the office. Unmapped or flexible stops need review. Availability uses the employee adapter's availDays field as well as available_days. Keep UUIDs for exclusions, compatibility and assignment lookups.

## Search and limits

- Start with the current roster and a simultaneous attempt to repair each short crew. Explore alternative transfers and standby choices, retaining a bounded number of promising rosters. A person can serve one crew for the day. Each route needs two people, a driver and a lead. Moves stay within each office. The whole crew leaves after its latest available member.
- Consider each remaining visit in each feasible insertion position on eligible routes. Check team, time, exclusions, maximum house count, crew size, drive time and return deadline. Work backward from the return time, then forward to keep arrivals near the booking. Service time is estimated by dividing quoted labor minutes by crew size. Confirm labor estimates before operational use.
- Rank fewer missed locked stops first, then more visits served, then a cost including driving, reassignments, delays and soft preferences. The baseline is a feasible subset with original staff after absences, original teams and fixed times. Neither the baseline nor the recommended plan is an exhaustive mathematical optimum. An exception means this search found no placement.
- The default 7:30 AM to 5 PM day and 60-minute shift allowance are adjustable assumptions. No automated break, overtime, individual shift, live traffic or midday pickup model. The synthetic page uses a distance-based travel model. The app uses the existing cache and labels estimated routes. Client review counts track time, team and preference changes, not individual crew substitutions. No live results are claimed.

## Developer checks

Edit `tools/morning.js` or `tools/morning-board.js` then run `python3 tools/sync_morning.py` to refresh the inline app code. The staging page reads the source directly. The single-file app test guards against divergence.

- `node tests/morning.test.js` checks route feasibility, privacy filters, readiness, no input mutation, impossible cases, 36 disruption combinations and replicated 8-, 16- and 24-team fixtures. These larger examples are deliberately recoverable. They exercise the simultaneous repair pass.
- `node tests/morning-preview.playwright.test.js` uses Playwright with Chromium. It tests mobile width, recalculation, reset, locking, changes in availability, cancellations and no network activity.
- Before considering deployment, run the full app against a separate staging tenant with synthetic schedules and all outbound integrations disabled. Verify recorded staff availability, travel observations, changes by two dispatchers and route feasibility with paid breaks. Keep the preview separate from actual form execution.

Verification on this branch passed all 193 JavaScript test files, including 174 isolated files and 19 integration or compatibility files. The Mac setup used the same local browser and temporary PostgreSQL adaptations as the scheduling handoff. The staging server was checked on loopback and stopped. No production systems were tested.
