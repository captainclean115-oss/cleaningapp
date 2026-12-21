# Claude Code handoff — scheduling reliability

Branch `codex/scheduling-reliability` from `1271a6d` on 2026-12-21. Review only. No deployment, schema changes, messages or production writes. On another checkout, fetch the branch and inspect it with `git diff 1271a6d...origin/codex/scheduling-reliability`. Keep unrelated work on its existing branch.

## Changes in index.html

- Coverage waits for assignment persistence. Denial and rejection do not mark the form executed. Moves reject stale source jobs and report incomplete batches if writes fail or queue. A batch can partially persist. Reconcile queued changes before retrying.
- Each candidate move consumes capacity and time on the receiving team. The existing historical count remains a heuristic. Strict team IDs resolve through PentaTeams. Unresolved locks block recommendations.
- Hard validation catches overlapping timed jobs, repeated client visits, missing strict times and unresolved required teams. Verify legitimate second visits manually. Back-to-back visits still need travel checks.
- Cancelled dates count as accounted for. Missing visits request review. A shifted next date replaces the nearest cycle within half an interval. Midpoints remain ambiguous. The preview advances by local calendar days, seeks past old anchors and returns eight slots. Client edits also use this preview to regenerate jobs.

## Verification

Run these from the repository root with Node 22.

    TZ=America/New_York node tests/coverage-reliability.test.js
    node tests/scheduling-engine.test.js
    node tests/schedule-restructure-tool.test.js
    node tests/index-html-loads-without-uncaught-errors.puppeteer.test.js

173 isolated test files passed, plus client preference import, legacy roster, team hours rollback and the Chrome smoke suite (19 checks across three mock session types). The legacy roster and team hours fixtures logged missing auxiliary helper warnings but exited successfully. 14 other files were not run (six Playwright, four Puppeteer, three PostgreSQL and Browserbase). Browser smoke verifies boot and selected controls, not a complete dispatch session.

## Before release

1. Run remaining integration suites in an isolated environment. Exercise simultaneous dispatchers, queued writes, and refresh from a second device. Check move approval against current receiving capacity and staff availability. Reconcile partial saves. No live webhook or notification tests.
2. Compare preview, client-edit slot overrides and migration 102 projection with synthetic moved and cancelled occurrences. A next date alone cannot represent every exception. Preserve MON and EFW as 28 days until explicit calendar recurrence is added across storage, editor and projection. Never silently convert existing clients.
3. Check travel gaps, flexible stops and staffing in the full plan before automatic dispatch. Keep the January optimizer cutoff intact.
