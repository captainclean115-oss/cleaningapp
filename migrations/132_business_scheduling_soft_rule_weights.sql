-- Scheduling Intelligence Engine, Phase 1 -- tenant-configurable
-- soft-rule priority ordering + on/off toggles. Tom's explicit
-- requirement: operators can reorder the 11 soft rules' priority and
-- disable specific ones (e.g. an operator who doesn't care about team
-- consistency).
--
-- The 11 (rule_key, default priority) pairs are the highest
-- duplication-risk part of this whole feature -- needed in at least
-- two places (the existing-business backfill below and the seed-on-
-- new-business trigger) and likely a third (a settings-UI rendering
-- the 11 rows). Defined EXACTLY ONCE, in the SQL function below --
-- every consumer, including the settings UI, must read this table
-- (ORDER BY priority) rather than keeping its own hardcoded copy of
-- the same 11 labels/order. This is the same "mirrored copies diverge"
-- risk named in migration 127/131's comments, just with a list instead
-- of a single fact.
--
-- Why DB-seeded, not an app-code fallback-when-missing: an app-code
-- "if no row, use these hardcoded defaults" fallback would itself be a
-- second, independent copy of the 11-item list, living in JS, that
-- could drift from this SQL list the moment either side changes. By
-- guaranteeing the row always exists (backfill + trigger), app code
-- never needs its own notion of "default" -- it just reads the table.
--
-- No DELETE policy, by design: with the CHECK(rule_key IN (...)) list
-- and no delete path, every business always has exactly these 11 rows
-- forever -- "disable" is enabled=false via UPDATE, never a missing
-- row the app would have to guess a default for.
--
-- Run twice safely: IF NOT EXISTS / DROP POLICY IF EXISTS / DROP
-- TRIGGER IF EXISTS before every CREATE throughout.

-- Single source of truth for the 11 default soft-rule priorities.
CREATE OR REPLACE FUNCTION public._default_scheduling_soft_rule_weights()
RETURNS TABLE(rule_key text, priority smallint)
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  VALUES
    ('client_preferred_time',              1::smallint),
    ('client_preferred_team',              2::smallint),
    ('client_preferred_day',               3::smallint),
    ('route_geographic_clustering',        4::smallint),
    ('revenue_per_employee_target',        5::smallint),
    ('team_consistency',                   6::smallint),
    ('soft_employee_incompatibilities',    7::smallint),
    ('overtime_avoidance',                 8::smallint),
    ('workload_balance',                   9::smallint),
    ('preferred_driver_assignment',       10::smallint),
    ('preferred_team_leader_assignment',  11::smallint)
$$;

CREATE TABLE IF NOT EXISTS public.business_scheduling_soft_rule_weights (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id  uuid NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  rule_key     text NOT NULL CHECK (rule_key IN (
                 'client_preferred_time','client_preferred_team','client_preferred_day',
                 'route_geographic_clustering','revenue_per_employee_target','team_consistency',
                 'soft_employee_incompatibilities','overtime_avoidance','workload_balance',
                 'preferred_driver_assignment','preferred_team_leader_assignment')),
  priority     smallint NOT NULL CHECK (priority BETWEEN 1 AND 11),
  enabled      boolean NOT NULL DEFAULT true,
  updated_at   timestamptz NOT NULL DEFAULT now(),
  updated_by   uuid REFERENCES public.users(id) ON DELETE SET NULL,
  UNIQUE (business_id, rule_key)
);

CREATE INDEX IF NOT EXISTS idx_business_scheduling_soft_rule_weights_business_priority
  ON public.business_scheduling_soft_rule_weights(business_id, priority);

-- Backfill all EXISTING businesses from the one shared default function.
INSERT INTO public.business_scheduling_soft_rule_weights (business_id, rule_key, priority)
SELECT b.id, d.rule_key, d.priority
FROM public.businesses b
CROSS JOIN public._default_scheduling_soft_rule_weights() d
ON CONFLICT (business_id, rule_key) DO NOTHING;

-- Seed every FUTURE business the same way, from the same function.
CREATE OR REPLACE FUNCTION public._seed_business_scheduling_soft_rule_weights()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  INSERT INTO public.business_scheduling_soft_rule_weights (business_id, rule_key, priority)
  SELECT NEW.id, d.rule_key, d.priority FROM public._default_scheduling_soft_rule_weights() d
  ON CONFLICT (business_id, rule_key) DO NOTHING;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_businesses_seed_scheduling_soft_rule_weights ON public.businesses;
CREATE TRIGGER trg_businesses_seed_scheduling_soft_rule_weights
  AFTER INSERT ON public.businesses
  FOR EACH ROW EXECUTE FUNCTION public._seed_business_scheduling_soft_rule_weights();

ALTER TABLE public.business_scheduling_soft_rule_weights ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS business_scheduling_soft_rule_weights_select ON public.business_scheduling_soft_rule_weights;
CREATE POLICY business_scheduling_soft_rule_weights_select ON public.business_scheduling_soft_rule_weights FOR SELECT
USING (
  auth_belongs_to_business(business_id)
  AND EXISTS (SELECT 1 FROM public.users u WHERE u.id = auth.uid() AND u.role IN ('owner','admin','manager','dispatcher'))
);

DROP POLICY IF EXISTS business_scheduling_soft_rule_weights_insert ON public.business_scheduling_soft_rule_weights;
CREATE POLICY business_scheduling_soft_rule_weights_insert ON public.business_scheduling_soft_rule_weights FOR INSERT
WITH CHECK (
  auth_belongs_to_business(business_id)
  AND EXISTS (SELECT 1 FROM public.users u WHERE u.id = auth.uid() AND u.role IN ('owner','admin','manager'))
);

DROP POLICY IF EXISTS business_scheduling_soft_rule_weights_update ON public.business_scheduling_soft_rule_weights;
CREATE POLICY business_scheduling_soft_rule_weights_update ON public.business_scheduling_soft_rule_weights FOR UPDATE
USING (
  auth_belongs_to_business(business_id)
  AND EXISTS (SELECT 1 FROM public.users u WHERE u.id = auth.uid() AND u.role IN ('owner','admin','manager'))
)
WITH CHECK (
  auth_belongs_to_business(business_id)
  AND EXISTS (SELECT 1 FROM public.users u WHERE u.id = auth.uid() AND u.role IN ('owner','admin','manager'))
);

GRANT SELECT, INSERT, UPDATE ON public.business_scheduling_soft_rule_weights TO authenticated;

-- ═══════════════════════════════════════════════════════════════════════
-- ROLLBACK (not applied -- run this block to undo everything above)
-- ═══════════════════════════════════════════════════════════════════════
-- DROP POLICY IF EXISTS business_scheduling_soft_rule_weights_select ON public.business_scheduling_soft_rule_weights;
-- DROP POLICY IF EXISTS business_scheduling_soft_rule_weights_insert ON public.business_scheduling_soft_rule_weights;
-- DROP POLICY IF EXISTS business_scheduling_soft_rule_weights_update ON public.business_scheduling_soft_rule_weights;
-- DROP TRIGGER IF EXISTS trg_businesses_seed_scheduling_soft_rule_weights ON public.businesses;
-- DROP FUNCTION IF EXISTS public._seed_business_scheduling_soft_rule_weights();
-- DROP TABLE IF EXISTS public.business_scheduling_soft_rule_weights;
-- DROP FUNCTION IF EXISTS public._default_scheduling_soft_rule_weights();

-- ═══════════════════════════════════════════════════════════════════════
-- VERIFICATION (read-only -- run after applying; see also tools/verify_132.sql)
-- ═══════════════════════════════════════════════════════════════════════
-- SELECT rule_key, priority, enabled FROM public.business_scheduling_soft_rule_weights
-- WHERE business_id = '48532f06-0625-415b-9091-2638bed6506d' ORDER BY priority;
--
-- SELECT count(*) FROM public.business_scheduling_soft_rule_weights
-- WHERE business_id = '48532f06-0625-415b-9091-2638bed6506d';
-- (expected: 11)
