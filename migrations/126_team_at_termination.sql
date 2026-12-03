-- Terminated-history-preserved fix. terminateEmployee() clears an
-- employee's permanent team slot (employees.team_text / team_id) at
-- termination -- intentional, "going forward" only. But every past-
-- date lookup that falls back to that same live field (getUnifiedRoster,
-- getEmployeeTeam, the Hours tab, the Export Hours Report, Team Day
-- Report, Close Day, payroll cost, client/schedule history) had no
-- other source to resolve her team from once it was blanked, on any
-- day that never needed an explicit daily-assignment override (the
-- normal case). Confirmed live: this is why a terminated employee who
-- worked a completely ordinary week stopped appearing on the Hours tab
-- for that week after being terminated, even though nothing about her
-- actual hours was ever deleted.
--
-- Fix: freeze her team at the moment of termination into a new column,
-- written once by terminateEmployee (as a separate, best-effort
-- follow-up patch -- see its own code comment), read by
-- getUnifiedRoster for any date BEFORE her termination when the live
-- field is empty. Before this migration is applied (or for an older
-- termination this column was never backfilled for), the app already
-- falls back to deriving the same value live from her most recent
-- assignment/override on file -- this migration/backfill just makes
-- that permanent and no longer dependent on live derivation succeeding.
--
-- Run twice safely: ADD COLUMN IF NOT EXISTS.

ALTER TABLE public.employees
  ADD COLUMN IF NOT EXISTS team_at_termination text;

COMMENT ON COLUMN public.employees.team_at_termination IS 'Frozen snapshot of team_text/team at the moment terminateEmployee() ran, so every past-date lookup (Hours, payroll, reports, client/schedule history) can keep resolving her team forever, even though team_text/team_id itself is cleared going forward. Null for an active employee, and null for an employee terminated before this migration/backfill (the app derives it live from her most recent assignment/override in that case).';

-- No RLS policy changes needed: a plain column on an existing
-- RLS-enabled table (public.employees) -- Postgres RLS is row-level,
-- not column-level, so the existing policies already cover it.

-- ROLLBACK
-- ALTER TABLE public.employees DROP COLUMN IF EXISTS team_at_termination;

-- ═══════════════════════════════════════════════════════════════════════
-- VERIFICATION (read-only -- run after applying; see also tools/verify_126.sql)
-- ═══════════════════════════════════════════════════════════════════════
-- SELECT column_name, data_type, is_nullable FROM information_schema.columns
-- WHERE table_schema='public' AND table_name='employees' AND column_name='team_at_termination';
