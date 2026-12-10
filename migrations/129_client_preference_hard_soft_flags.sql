-- Scheduling Intelligence Engine, Phase 1 -- hard/soft designation for
-- client scheduling preferences. clients.preferred_day,
-- preferred_time_window (and the long-unwired preferred_time,
-- preferred_team_id) already exist as plain informational columns --
-- nothing in the app enforces them today. These three new booleans let
-- Tom mark specific clients' preferences as a hard constraint instead
-- of a soft one.
--
-- Migration default, per Tom's explicit instruction: every existing
-- client's preferences become SOFT (false) on migration. He will
-- manually promote specific ones to hard as he reviews.
--
-- One flag covers BOTH preferred_time and preferred_time_window --
-- they are one "time" preference at two granularities, not two
-- independent ones, and the literal preferred_time column has zero
-- real consumers in the app today (preferred_time_window is the one
-- actually read/written everywhere) -- see the facade-wiring PR for
-- that detail. If a future need for separately-hard-flaggable time
-- granularities shows up, adding a 4th boolean is a trivial, non-
-- breaking follow-up.
--
-- Backfill cost note: NOT NULL DEFAULT false on 948 existing rows is a
-- metadata-only operation on Postgres 11+ (no table rewrite) -- this is
-- not a real backfill cost regardless of row count.
--
-- Run twice safely: ADD COLUMN IF NOT EXISTS throughout. No RLS policy
-- changes needed -- plain columns on an existing RLS-enabled table
-- (public.clients); RLS is row-level, not column-level, and clients'
-- existing policies (tenant-match only, no role gate) already cover
-- these new columns.

ALTER TABLE public.clients
  ADD COLUMN IF NOT EXISTS preferred_time_is_hard  boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS preferred_day_is_hard   boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS preferred_team_is_hard  boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.clients.preferred_time_is_hard IS 'true = preferred_time_window (the field actually surfaced in the UI; preferred_time itself is an unused legacy column) is a hard scheduling constraint; false (default) = soft preference.';
COMMENT ON COLUMN public.clients.preferred_day_is_hard  IS 'true = preferred_day is a hard scheduling constraint; false (default) = soft preference.';
COMMENT ON COLUMN public.clients.preferred_team_is_hard IS 'true = preferred_team_id is a hard scheduling constraint; false (default) = soft preference. preferred_team_id itself predates this feature and had zero app wiring before it -- see the facade-wiring PR.';

-- ═══════════════════════════════════════════════════════════════════════
-- ROLLBACK (not applied -- run this block to undo everything above)
-- ═══════════════════════════════════════════════════════════════════════
-- ALTER TABLE public.clients DROP COLUMN IF EXISTS preferred_time_is_hard;
-- ALTER TABLE public.clients DROP COLUMN IF EXISTS preferred_day_is_hard;
-- ALTER TABLE public.clients DROP COLUMN IF EXISTS preferred_team_is_hard;

-- ═══════════════════════════════════════════════════════════════════════
-- VERIFICATION (read-only -- run after applying; see also tools/verify_129.sql)
-- ═══════════════════════════════════════════════════════════════════════
-- SELECT column_name, data_type, is_nullable, column_default FROM information_schema.columns
-- WHERE table_schema='public' AND table_name='clients'
--   AND column_name IN ('preferred_time_is_hard','preferred_day_is_hard','preferred_team_is_hard');
