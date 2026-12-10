-- Scheduling Intelligence Engine, Phase 1 -- employees.is_trainee.
-- Discovered while mapping hard rule #3 ("crew size 2 to 4, 5 with
-- trainee") to the data model: the crew-size check needs to know
-- whether a team-day's crew includes a trainee, and no such flag
-- existed on employees before this.
--
-- Backfill cost note: same as migrations 129/130 -- NOT NULL DEFAULT
-- false is metadata-only, no real cost on 76 existing rows.
--
-- Run twice safely: ADD COLUMN IF NOT EXISTS. No RLS policy changes
-- needed -- plain column on an existing RLS-enabled table
-- (public.employees).

ALTER TABLE public.employees
  ADD COLUMN IF NOT EXISTS is_trainee boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.employees.is_trainee IS 'Marks a trainee-in-training employee, so the crew-size hard rule (business_scheduling_rules_config.max_crew_size_with_trainee) can distinguish a trainee-augmented crew from a normal one.';

-- ═══════════════════════════════════════════════════════════════════════
-- ROLLBACK (not applied -- run this block to undo everything above)
-- ═══════════════════════════════════════════════════════════════════════
-- ALTER TABLE public.employees DROP COLUMN IF EXISTS is_trainee;

-- ═══════════════════════════════════════════════════════════════════════
-- VERIFICATION (read-only -- run after applying; see also tools/verify_133.sql)
-- ═══════════════════════════════════════════════════════════════════════
-- SELECT column_name, data_type, is_nullable, column_default FROM information_schema.columns
-- WHERE table_schema='public' AND table_name='employees' AND column_name='is_trainee';
