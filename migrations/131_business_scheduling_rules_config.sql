-- Scheduling Intelligence Engine, Phase 1 -- tenant-configurable
-- scheduling thresholds. Every operator-tunable number the engine
-- reads lives here (or in 132's soft-rule-priority table) -- NEVER
-- hardcoded in app JS -- so another cleaning operator adopting Penta
-- later can plug in their own numbers without touching code. One row
-- per business, flat typed columns, money in cents -- matches the
-- existing business_profit_targets/business_payroll_settings precedent
-- (migrations 117/121) exactly, not a jsonb blob.
--
-- IMPORTANT: this table deliberately does NOT have a
-- "revenue_per_employee_target" column. business_profit_targets.
-- target_revenue_per_employee_hour_cents (migration 121, already live)
-- is that exact concept. Adding a second, separately-editable "target"
-- number here would be a second copy of the same fact that could
-- silently disagree with the first -- precisely the "mirrored copies
-- diverge" bug class this codebase has hit 6+ times already. The
-- scheduling engine reads business_profit_targets' column directly;
-- this table adds only the genuinely new concept, the FLOOR (a minimum
-- acceptable bound, which did not exist anywhere before this feature).
--
-- Default values below are Tom's own stated numbers for Manna Maids
-- (revenue floor $200, max 6 houses/team/day, crew 2-4 normal / 5 with
-- trainee -- the crew bounds come from the spec's universal hard rule
-- #3, NOT reinvented here). min_houses_per_team_per_day (1) and
-- max_weekly_hours_before_overtime (40, the standard US weekly
-- threshold) are the only two values NOT explicitly given by Tom --
-- flagged as sensible-but-assumed defaults for him to confirm/correct
-- in the Settings UI once built. preferred_crew_size is left NULL
-- (genuinely unspecified -- "not configured yet" is the honest answer,
-- matching business_payroll_settings' own precedent for fields nobody
-- has given a real number for yet, rather than guessing one).
--
-- Note: max_weekly_hours_before_overtime here is a SCHEDULING-AVOIDANCE
-- threshold (the soft rule tries not to schedule someone past it) --
-- NOT the same thing as business_payroll_settings.overtime_enabled
-- (migration 117, a PAYROLL-CALCULATION toggle). Related, genuinely
-- distinct, intentionally two different tables -- do not merge them.
--
-- Seeded for every EXISTING business now, and auto-seeded for every
-- FUTURE business via an AFTER INSERT trigger on businesses, so the
-- app never needs its own "if no row, assume these defaults" fallback
-- in JS -- there is exactly one place the default values live (the
-- column DEFAULTs below), used identically by this migration's backfill
-- and the trigger.
--
-- Role tier: dispatcher can READ (needs these numbers to operate the
-- schedule day-to-day, matching this app's "dispatcher: same as manager
-- for schedule + assignments, no settings" role doc), only owner/admin/
-- manager can WRITE.
--
-- Run twice safely: IF NOT EXISTS / DROP POLICY IF EXISTS / DROP
-- TRIGGER IF EXISTS before every CREATE throughout.

CREATE TABLE IF NOT EXISTS public.business_scheduling_rules_config (
  business_id                        uuid PRIMARY KEY REFERENCES public.businesses(id) ON DELETE CASCADE,
  revenue_per_employee_floor_cents   integer NOT NULL DEFAULT 20000 CHECK (revenue_per_employee_floor_cents >= 0),
  max_houses_per_team_per_day        smallint NOT NULL DEFAULT 6 CHECK (max_houses_per_team_per_day > 0),
  min_houses_per_team_per_day        smallint NOT NULL DEFAULT 1 CHECK (min_houses_per_team_per_day >= 0),
  max_weekly_hours_before_overtime   numeric(5,2) NOT NULL DEFAULT 40.00 CHECK (max_weekly_hours_before_overtime > 0),
  preferred_crew_size                smallint CHECK (preferred_crew_size IS NULL OR preferred_crew_size > 0),
  max_crew_size_normal               smallint NOT NULL DEFAULT 4 CHECK (max_crew_size_normal > 0),
  max_crew_size_with_trainee         smallint NOT NULL DEFAULT 5 CHECK (max_crew_size_with_trainee > 0),
  allow_cross_office_coverage        boolean NOT NULL DEFAULT false,
  updated_at                         timestamptz NOT NULL DEFAULT now(),
  updated_by                         uuid REFERENCES public.users(id) ON DELETE SET NULL,
  CONSTRAINT scheduling_rules_min_le_max_houses CHECK (min_houses_per_team_per_day <= max_houses_per_team_per_day),
  CONSTRAINT scheduling_rules_crew_size_order    CHECK (preferred_crew_size IS NULL OR (preferred_crew_size <= max_crew_size_normal AND max_crew_size_normal <= max_crew_size_with_trainee))
);

-- Seed one row per EXISTING business now (defaults apply automatically).
INSERT INTO public.business_scheduling_rules_config (business_id)
SELECT id FROM public.businesses
ON CONFLICT (business_id) DO NOTHING;

CREATE OR REPLACE FUNCTION public._seed_business_scheduling_rules_config()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  INSERT INTO public.business_scheduling_rules_config (business_id) VALUES (NEW.id)
  ON CONFLICT (business_id) DO NOTHING;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_businesses_seed_scheduling_rules_config ON public.businesses;
CREATE TRIGGER trg_businesses_seed_scheduling_rules_config
  AFTER INSERT ON public.businesses
  FOR EACH ROW EXECUTE FUNCTION public._seed_business_scheduling_rules_config();

ALTER TABLE public.business_scheduling_rules_config ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS business_scheduling_rules_config_select ON public.business_scheduling_rules_config;
CREATE POLICY business_scheduling_rules_config_select ON public.business_scheduling_rules_config FOR SELECT
USING (
  auth_belongs_to_business(business_id)
  AND EXISTS (SELECT 1 FROM public.users u WHERE u.id = auth.uid() AND u.role IN ('owner','admin','manager','dispatcher'))
);

DROP POLICY IF EXISTS business_scheduling_rules_config_insert ON public.business_scheduling_rules_config;
CREATE POLICY business_scheduling_rules_config_insert ON public.business_scheduling_rules_config FOR INSERT
WITH CHECK (
  auth_belongs_to_business(business_id)
  AND EXISTS (SELECT 1 FROM public.users u WHERE u.id = auth.uid() AND u.role IN ('owner','admin','manager'))
);

DROP POLICY IF EXISTS business_scheduling_rules_config_update ON public.business_scheduling_rules_config;
CREATE POLICY business_scheduling_rules_config_update ON public.business_scheduling_rules_config FOR UPDATE
USING (
  auth_belongs_to_business(business_id)
  AND EXISTS (SELECT 1 FROM public.users u WHERE u.id = auth.uid() AND u.role IN ('owner','admin','manager'))
)
WITH CHECK (
  auth_belongs_to_business(business_id)
  AND EXISTS (SELECT 1 FROM public.users u WHERE u.id = auth.uid() AND u.role IN ('owner','admin','manager'))
);

-- No DELETE policy, matching business_profit_targets' precedent --
-- every business always has exactly one row; corrections are UPDATEs.

GRANT SELECT, INSERT, UPDATE ON public.business_scheduling_rules_config TO authenticated;

-- ═══════════════════════════════════════════════════════════════════════
-- ROLLBACK (not applied -- run this block to undo everything above)
-- ═══════════════════════════════════════════════════════════════════════
-- DROP POLICY IF EXISTS business_scheduling_rules_config_select ON public.business_scheduling_rules_config;
-- DROP POLICY IF EXISTS business_scheduling_rules_config_insert ON public.business_scheduling_rules_config;
-- DROP POLICY IF EXISTS business_scheduling_rules_config_update ON public.business_scheduling_rules_config;
-- DROP TRIGGER IF EXISTS trg_businesses_seed_scheduling_rules_config ON public.businesses;
-- DROP FUNCTION IF EXISTS public._seed_business_scheduling_rules_config();
-- DROP TABLE IF EXISTS public.business_scheduling_rules_config;

-- ═══════════════════════════════════════════════════════════════════════
-- VERIFICATION (read-only -- run after applying; see also tools/verify_131.sql)
-- ═══════════════════════════════════════════════════════════════════════
-- SELECT * FROM public.business_scheduling_rules_config WHERE business_id = '48532f06-0625-415b-9091-2638bed6506d';
--
-- SELECT polname, polcmd FROM pg_policy WHERE polrelid = 'public.business_scheduling_rules_config'::regclass;
