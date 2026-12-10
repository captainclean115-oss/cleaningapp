# Penta — Current Roadmap

This document tracks what's being built now, what's next, and what's deferred. Update this when priorities shift.

## Active Priorities (next 60-90 days)

### Priority 1: Maids Sync Report (Phase 1) — SHIPPED 2026-05-12 (v11.0.6)

**Why:** Required before first paying Maids franchisee onboards. Makes the mirror-with-report compliance framework actually work in practice.

**Phase 1 shipped:**
- Daily diff surface (`#sync-report-view`, opened via the "Maids Sync" home tile)
- Source: `audit_log` (filled by triggers attached to 8 tenant-scoped tables in mig 043 + app-level supplements)
- Sections: new clients, schedule changes, time entries, client deletions, new applications — each with count badge + drill-down rows
- Date selector (today / yesterday / picker) + recent-14-days strip for back-fill
- "Mark as Synced to Maids" action persists to `sync_reports` (per-tenant, per-date state) AND writes a corresponding `'approved'/'system'` audit_log row for compliance
- RLS gated to owner/admin/manager; RPC `get_daily_sync_data` and `mark_sync_report_synced` enforce same role check

**Open items (Phase 1 polish, not blocking onboarding):**
- Home-tile status pill (green/yellow/red dot based on yesterday's sync state)
- Daily nudge banner if previous day's sync is not marked synced
- Dedupe schedule-change rows when soft-delete + hard-delete fire on same entity

**Important (preserved for Phase 2):**
- Franchisee is the actor entering data (legal cleanness)
- No automated access to Maids' system
- Future browser extension consumes the same `get_daily_sync_data` JSON and posts `mark_sync_report_synced` — no UI changes needed when the manual step is replaced

### Priority 2: Financial Intelligence Layer (Beginner Tier Foundation)

**Why:** Tom needs this for Manna Maids himself. Becomes the wedge feature for early customer acquisition. Replaces bookkeeping cost for customers (real value capture).

**Build duration:** 4-8 weeks for full Phase 1

**Components:**
- Plaid integration (with manual entry fallback)
- Auto-categorized transaction layer
- Basic P&L (revenue, expenses by category, net)
- Year-over-year revenue trend
- Top expense categories and trends
- "Are you profitable" answer (yes/no with margin)
- Basic CPA-ready year-end export

**Important:**
- Plaid must be optional, not mandatory
- Manual entry fallback always available
- Operators wary of bank integration get useful features without Plaid
- Plaid as upgrade unlocks real-time accuracy

### Priority 3: Testing Infrastructure

**Why:** Tom currently spends ~80% of build time on bug-finding and bug-fixing. Automated testing dramatically compresses this loop.

**Build duration:** 2-4 weeks

**Components:**
- Playwright end-to-end tests for major workflows
- Unit tests for critical functions
- Tests run automatically on every code change (GitHub Actions)
- Each new feature ships with tests written alongside
- Tests must pass before features declared complete

**Workflow change:**
- Claude Code writes tests for every feature
- Claude Code runs tests before declaring done
- Failures get fixed and re-tested in same session
- Tom verifies behavior, not mechanics

## Recently Shipped

### v11.0.0 — Multi-tenant hardening (2026-05-11)

Foundational push to make Penta production-safe for a second paying tenant. Four items in sequence, each tested before the next:

- **Item 1 — Replace hardcoded `BUSINESS_ID` with auth-resolved tenant.** New `window.PentaTenant` module declared at the very top of the script. Boot router fetches `business_id` in the same round-trip as role + perms, calls `PentaTenant._set` before routing fires. PentaClients reads `_bizId()` (throws if unresolved — fail-loud). Hydrate gates through `PentaTenant.ready()`. `renderApplicantsList` and the static home-greeting both unbound from Manna Maids.
- **Item 2 — INSERT WITH CHECK audit (Migration 036).** 96 tenant-scoped tables inspected; 95 already gated via `auth_belongs_to_business(business_id)`; 9 additionally role-gated. One real gap: `job_applications_public_insert` had `WITH CHECK true` on `anon`. Tightened to require `business_id` references a real non-deleted business.
- **Item 3 — Application form tenant resolution (Migration 037).** Added `businesses.slug` + UNIQUE index + backfill for the 4 existing tenants. New `get_business_by_slug(slug)` returning `(id, name)` and `submit_job_application(slug, payload)` SECURITY DEFINER RPCs. Browser no longer sends `business_id` for public applicants — the RPC resolves slug → tenant server-side. Form auto-opens when `?biz=<slug>` is in the URL. Manager-side share-link surface with Copy button at the top of the Applicants tab. `REVOKE INSERT ON job_applications FROM anon` to close the direct path.
- **Item 4 — RLS audit on 9 non-business_id tables (Migration 038).** 6 already FK-joined to business_id-bearing parents; 3 catalog (vendors / products / vendor_products) intentionally global; 1 (`aggregation_snapshots`) had role=PUBLIC tightened to `authenticated`. No accidentally unscoped tables remained.

Verified end-to-end against the Manna Maids Test and Test Business Two tenants — slug resolution returns correct ids, submit RPC writes applications to the right tenant, hardened policy rejects unknown business_ids. Manna Maids stayed on stable code during the work via the `feat/multi-tenant-hardening` branch.

- **Item A (additional) — Dynamic tenant resolution for all string literals.** PentaTenant gained `name() / operatorFirst() / operatorPhone() / nameSlugCompact()` readers. Boot router fetches `business_id` + `first_name` + `phone` in the same round-trip; business name is side-fetched into `_setName`. New `_getClaireGeoClause()` resolves "in {metro}" / "in the {zip} area" / empty from `businesses.metro_area`/`zip_code`. New `_getClaireScaleContext()` returns live `COUNT(teams)` + `COUNT(clients)` for the Claire system prompt's scale clause. Replaced occurrences: 4 social caption hashtag fallbacks, the Claire system prompt's identity claim plus ~15 internal "Tom"/"his"/"he" references, 2 SMS templates (schedule-change + invoice reminder) with operator-and-business interpolation, the weekly-hours report header, mailto subject, On-My-Way SMS, 4 handbook H1s across language versions via `{{BUSINESS_NAME_UPPER}}` placeholder substituted at render time + in the print-modal builder. Zero live runtime references to "Manna Maids" / "MannaMaids" / "MANNA MAIDS" remain.

- **Item B (additional) — Per-tenant phone provider integrations (Migration 039).** New `business_phone_integrations` table (provider check constraint, status enum, soft delete, credentials JSONB), RLS gated to owner+admin, three SECURITY DEFINER RPCs (`get_active_phone_integration`, `mark_phone_integration_used`, `mark_phone_integration_error`). `send-sms` Edge Function v2 deployed: resolves caller's tenant from JWT → looks up integration → branches on `credentials.source === 'env'` (Manna Maids' transitional state pulling from existing Supabase env vars) vs in-DB credentials. Manna Maids migrated via an INSERT that points to env-source — SMS keeps working with no behavior change. Client: hardcoded `RC_NUMBERS` array gone, `_loadTenantPhoneNumbers()` pulls active integration + `business_phone_numbers` rows. Claire's `send_response_to` "me/Tom" hardcoded branch resolves via `PentaTenant.operatorFirst()`/`operatorPhone()`. New Admin → Phone & SMS settings panel with status line + credentials modal for owners/admins.

**Explicitly deferred:** Claire's Anthropic API calls still run direct-from-browser with the key in localStorage. This is a budget security risk (key leak = quota drain), not a tenant isolation risk (RLS still scopes Claire's inputs). Migrating Claire behind an Edge Function is scheduled as a separate focused block.

### Sprint 11.5 — Rewards system v1 (manual loop)

Done as of 2026-05-10. PentaRewards facade + Supabase-backed rewards schema (Migration 027), peer-to-peer gifting (Migration 029), teammate display RPC (Migration 030). Three UI surfaces: Manager Rewards (Leaderboard/Queue/Grant/Settings/Ledger) for approval+grant workflow, EmpRewards employee UI (balance+rank, submit photo, send gift, redeem, leaderboard, recent activity), and the legacy localStorage demo retired to thin delegates. Auto-rewards (rules engine: clock-in attendance, 5-star reviews, referrals, etc.) deferred to Sprint 11.6 Phase 2.

## Financial Intelligence and Adaptive Operations Layer (Future Features)

Captured from a strategy session (2026-08-10). **Not being built now.** Current active work — audit_log foundation, Sync Report Phase 1 — continues as planned. This section exists so the ideas aren't lost and so the build sequence is clear when it's time to pick this up.

### Group 1: Financial Intelligence Layer (Premium tier)

**Cash flow forecast dashboard.** Shows daily and weekly projected cash position based on scheduled jobs, projected labor costs, Plaid recurring expenses, and known obligations. Highlights tight spots visually. Includes breakeven indicators per day/week. Extends to a 30-day forward view. Data sources: schedule, employee pay rates, in-home minutes, drive times, Plaid transactions, tax rates. Depends on Plaid integration.

**Labor optimization recommendations.** Multiple sub-features:
- Team sizing recommendations based on revenue per labor hour
- Overtime prevention with specific job reassignment suggestions
- Under-capacity detection with call-off suggestions weighted by employee preference and retention risk
- Weekly cross-team rebalancing to level hours and eliminate overtime
- Right-sizing recommendations by job type (2-person handles this efficiently, 3-person is overstaffed)
- Pay rate optimization recommendations for high performers
- Underperforming team pattern intervention

**Per-client profitability with margin tier.** Live view showing revenue, cost, and margin per client. Flags clients below margin targets with suggested price adjustments. Extends to per-team and geographic profitability views.

**Debt deployment recommendations.** When the cash flow forecast shows surplus weeks, Claire recommends optimal debt paydown or investment based on interest rates and cash flow security.

### Group 2: Adaptive Operations Layer (Premium/Full Stack tier)

**Client health scoring engine.** Composite score from ratings trend, complaint frequency, payment behavior, communication sentiment, last-minute cancellations, response to previous reschedules, price change reactions, time since last complaint. Display on client cards. Used by other features to drive recommendations.

**Employee profile enrichment.** Add fields: availability pattern with exceptions, default team assignments, capabilities array (driver, team leader, trained skills, languages), incompatible employees list, incompatible clients list, physical constraints, preferences (preferred hours, wants overtime, wants time off).

**Intelligent team assembly.** One-click auto-assemble teams for a date range. Claire reads default teams, availability, PTO, callouts, job requirements. Suggests team compositions with reasoning. Operator reviews and approves. Learns compatibility patterns over time. Suggest-and-approve pattern, not auto-assign.

**Adaptive schedule triage.** When callouts happen (any size from single person to major staffing crisis), Claire produces triage plans that combine operational capacity with client health scoring. Ranks options by which clients can be safely rescheduled vs which must be protected. Drafts appropriate outreach based on client health tier. Operator reviews and approves.

### Group 3: Role-Based Dashboards (Late-stage feature)

Two distinct dashboard experiences based on user role.

**Owner dashboard:** business health at a glance. Cash position, weekly profit trajectory, team status rollup, client health summary, cash flow forecast peek, employee health indicators, pipeline status, monthly targets. Green/yellow/red status indicators. Glanceable, not readable. Tap to drill in.

**Manager dashboard:** operational pulse. Today's schedule status with team progress, team callouts, urgent client communications, job issues in flight, revenue trajectory for the day, tomorrow's prep needs, applications needing review.

Both dashboards feature an "Ask Claire" prompt for conversational queries. Same Claire, different response depth based on role.

**Build only after underlying data feeds are live** (cash flow forecast, per-client profitability, client health scoring, labor optimization). Empty dashboard shells before data flows in creates rework.

### Group 4: Schedule Enhancement (Near-term tactical)

Real-time team progress indicators on the schedule. Grey out completed jobs. Highlight current job per team. Progress bar per team showing on-time status (green/yellow/red). Team status header showing all teams at a glance for manager view. Tap any team indicator for drill-down.

Smaller in scope than the other groups — could ship earlier as a schedule improvement, before the full adaptive operations layer.

### Build sequence

1. Complete current work: audit_log foundation, Sync Report Phase 1
2. Ship first paying customer
3. Credentials architecture block (Claire + Geotab + Weather to Edge Functions)
4. Plaid integration foundation
5. Cash flow forecast on top of Plaid
6. Labor optimization sub-features (some can ship early, some need more data)
7. Real-time schedule progress indicators (can ship early if wanted)
8. Client health scoring engine
9. Employee profile enrichment
10. Intelligent team assembly
11. Adaptive schedule triage (the crown jewel that ties everything together)
12. Role-based dashboards last (once all data feeds exist)

### Design principles

- **Information appears where decisions happen.** Dashboards are the exception — they're the bird's-eye pulse-check when nothing specific needs attention.
- **Claire is a single AI entity across all features.** No named specialist assistants. Different modes and depths of reasoning based on what's being asked.
- **Data foundation reminder:** the audit_log currently being built must capture all operational events (ratings, complaints, responses, communications, schedule changes, team assignments) so that when client health scoring and other features ship, they have historical data ready.

## Mid-Term (3-6 months)

### Sprint 11.6 — Auto-rewards (rules engine)

The Phase 2 follow-up to Sprint 11.5. Earn events fire automatically from operational signals: clock-in for perfect-attendance bonuses, 5-star client reviews, referral conversions, birthdays/anniversaries, profitable-job bonuses. DB triggers or Edge Functions watch operational tables and write ledger rows when conditions hit. Manager Rewards Settings grows a "Rules" tab to define triggers (event → award amount). Not started; scoped after the three top-priority items above.

### AI Quote with Margin Selection (Standard Tier)

- Phase A: Basic profit-aware quote generation with manual cost entry, 15/20/25% margin options
- Phase B: Smart job parameter capture, photo-based estimation, historical Penta data informs predictions
- Phase C: Claire-integrated quoting via voice or text command

### Per-Client Profitability View (Standard Tier)

Real-time profitability per client. Surface on client card. "Sarah Henderson: 18-month customer, 47 cleans, $4,235 revenue, $3,118 cost, $1,117 profit, 26% margin."

### Anomaly Detection on Costs (Standard Tier)

"Your supply spend was $1,847 this month versus $1,200 average. Top driver: 3 unusually large purchases at Costco."

### Quarterly Pricing Recommendations (Standard Tier)

Claire surfaces under-margin clients quarterly with drafted price increase notices.

## Longer-Term (6-12 months)

### Cash Flow Forecasting (Premium Tier)

CFO-level cash flow visibility for operators who don't have a CFO.

### Margin-Aware Scheduling (Premium Tier)

Claire's schedule reassignment factors in margin. Operations decisions become profit-aware.

### Apple Watch Field Tool

Native watchOS app for team leaders, 4-8 weeks alongside native iOS transition.

### Native iOS Transition

PWA → native, with watchOS in parallel.

### Maids Sync Browser Extension (Phase 2)

Triggered at 15+ paying Maids franchisees. Removes manual copy-paste friction. 4-8 weeks plus Chrome Web Store approval.

## 2027+

### Voice AI Receptionist (Phase C, Full Stack Tier)

The big one. AI voice receptionist powered by Claire. 24/7 inbound call handling with quoting, booking, account questions, schedule changes. Concurrent call handling unlimited per customer.

### Vertical Expansion

Decision deferred to mid-2027 with 50-100 customers providing data on whether to stay cleaning-deep or expand to adjacent verticals.

### Claire Customization Architecture

Three-layer admin board for operators to customize Claire's behavior, capabilities, and instructions.

## Deferred / Not Now

### Build Voice Internally

Use ElevenLabs for TTS. Architecturally keep provider swappable. Revisit self-hosting at 100,000+ minutes/month scale (probably 2028+).

### General Browser Automation Platform

2027+ consideration as platform expansion. Premature for current stage.

### Autonomous AI Agent for Building

Stay with Tom + Claude Code workflow. AI agents not yet good enough at strategic judgment to replace Tom in the loop. Revisit as agent capabilities mature.

### Submitting Penta for Formal TMI Approval

Don't do it now. Wait for 12-18 months and 30+ Maids franchisees on Penta with outcome data. Then ask with leverage.

## Capacity Planning

- 5 paying customers: manageable for Tom solo
- 15 paying customers: hard
- 20 paying customers: trigger first hire (Customer Success role)
- Hiring sequence: customer success first, sales/BD second, ops/admin third, engineering LAST

## Decision Log (recent significant decisions)

- May 5, 2026: Maids CEO/COO meeting, strong validation, no immediate deal, board invitation pending response
- May 6, 2026: 5-6 Maids franchisees expressing organic interest in Penta
- May 7, 2026: Mirror-with-report compliance framework locked, Maids Sync Report prioritized
- May 10, 2026: Sprint 11.5 manual rewards loop shipped to main (v10.5.0). Auto-rewards rules engine deferred to Sprint 11.6 Phase 2.
- May 11, 2026: v11.0.0 multi-tenant hardening (4-item push) shipped on `feat/multi-tenant-hardening`. Penta is production-safe for a second paying tenant. Claire Edge Function migration explicitly deferred — acceptable because Claire's current architecture is a budget security risk, not a tenant isolation risk.
- May 11, 2026: v11.0.1 + v11.0.2 added two more items (A: dynamic tenant resolution for all string literals; B: per-tenant phone provider integrations). Branch now genuinely multi-tenant clean throughout — zero hardcoded tenant-specific values in runtime code.
- May 12, 2026: v11.0.3 hotfix (seed jobs + auth column-name + soft-deleted test users), v11.0.4 (office pins per-tenant + chat seed retired + Issue B audit), v11.0.5 (B-1 client_keys migration + B-6 legal name + B-5 last SMS templates + B-4 weather location). Comprehensive Issue B audit complete; all four prioritized findings fixed. Per-tenant clean across all surfaces covered by audit. Item D (Geotab per-tenant credentials) + Claire Edge Function migration remain as separate scoped work.
- Pricing tier structure locked: $149/$349/$599-799/$1,499 (with voice usage overage)
- Voice receptionist locked as Full Stack tier driver
- Financial intelligence layer foundational (not premium add-on)
- Don't use ElevenLabs Conversational AI bundle — keep architecture decoupled
- August 10, 2026: Strategy session captured the Financial Intelligence and Adaptive Operations Layer as a future-features section (cash flow forecasting, labor optimization, client health scoring, employee profile enrichment, intelligent team assembly, adaptive schedule triage, role-based dashboards, real-time schedule progress indicators). Not being built now — current active work (audit_log foundation, Sync Report Phase 1) continues unchanged. Build sequence and design principles documented for when it's picked up.

## Scheduling Intelligence Engine Phase 1 -- Steps 7 and 8 (2026-12-10)

- **Step 7, client-preferences roster import (done, live data):** source was the operator's `client-preferences-2026-12-10.pdf` (312 clients across Abington B 340290, Abington-Stoughton 340291, Marlborough 340292), not the xlsx originally planned. `tools/parse_client_preferences_pdf.py` reads it; `tools/build_client_preferences_import.py` builds one audited transaction. Result: all 314 roster rows matched (294 by MaidsCore id, 20 by name to draft/older records), `roster_verified=true` on each, preferred day / team / exact 2-hour arrival window filled where blank (existing values kept; 4 differ and are flagged `pref_conflict_review`). Strict rules that are a single arrival range (after X, not before X, before X, X-Y, first of day) are hard; other strict rules (finish-by, "or", fixed slots) stay soft with `pref_rule_review`. `has_key_alarm_note` is a flag only -- codes are never stored. One `audit_log` row per client (`new_values.import = client_pref_roster_import`) holds the old values for undo. Migration 137 adds `has_key_alarm_note`, `pref_profile` (jsonb), and lets `preferred_time_window` hold exact windows like `09:30-11:30`. Rooms / do's-and-don'ts text was not loaded yet; it moves with the Week 3 client-profile migration.
- **Step 8, restructure tool (done):** Schedule Audit -> Restructure. 30-90 day look-back for clients persistently far from their team-day route; suggests a better weekday/team and drafts a day-change text with the 2-hour arrival window. Suggestions only.

## Known Bugs (Not Yet Investigated)

Surfaced via browser console while smoke-testing the Scheduling Intelligence Engine Phase 1 branch (2026-12-04) — unrelated to that feature, flagged for later investigation rather than fixed in passing.

- **`get_team_device` RPC returning 400, repeatedly, in the browser console.** Not yet investigated — unknown whether this is a missing parameter, a stale call site, or a real backend issue. Need to reproduce and check Edge Function/RPC logs before diagnosing.
- **`[hours] renderHoursTable team-lookup assertion FAILED` warning.** An existing internal assertion in the Hours table's team-lookup logic is firing. Not yet investigated — need to find the assertion, understand what it expects, and determine whether the underlying team-lookup data is actually wrong or the assertion itself is stale/too strict.
- **`#client-health-view` is invisible when opened from its button inside the Admin screen.** Confirmed root cause (found while debugging an identical symptom in the new Schedule Audit view, fixed there): `#admin-view` and `#client-health-view` both have `z-index: 260`, and `#client-health-view` sits earlier in the DOM than `#admin-view` — with equal z-index, later-in-DOM wins the stacking fight, so `#admin-view` (never closed by `openClientHealthView()`) renders on top of it. Client Health's OTHER entry point (the home-screen icon) doesn't hit this, since `#admin-view` isn't active in that path — that's almost certainly why it's gone unnoticed. Same fix pattern as Schedule Audit's would apply (close `#admin-view` on open, reopen it on close) but not applied here — flagged for later, not fixed now.
