-- Scheduling Intelligence Engine, Phase 1 -- employee-to-employee
-- compatibility ("Cannot work with" = hard, "Prefers not to work with" =
-- soft). Tom's explicit requirement: the relationship is mutual -- if
-- Nadia lists Joanna as cannot-work-with, Joanna's own profile must show
-- Nadia too, automatically.
--
-- Design choice: ONE canonical row per unordered pair
-- (employee_id_low < employee_id_high, enforced + auto-normalized by the
-- trigger below), not two mirrored rows written together. This repo has
-- its own named, repeated bug class -- "mirrored algorithm copies
-- diverge" (6+ confirmed past instances: GPS day-start, revenue filters,
-- frequency badges, drag coordinates, name-split logic, chrome show/hide
-- lists) -- every time the same fact has been stored twice in this
-- codebase, the two copies have eventually disagreed. A single row makes
-- that structurally impossible here: there is only one `hard` flag to be
-- wrong, not two to keep in sync. The mutual-visibility requirement is
-- satisfied by the READ query (see tools/verify_127.sql and the
-- PentaEmployeeCompat facade), which checks both sides of the row --
-- never by writing a second copy.
--
-- The normalize trigger means callers never have to know or compute
-- which id is "low" -- INSERT with either argument order is always safe.
--
-- Role tier: owner/admin/manager only (no dispatcher) -- matches
-- employees_update/employees_delete's existing tier, since this is an
-- HR/staffing-profile setting, not a day-to-day scheduling action.
--
-- Run twice safely: IF NOT EXISTS / DROP POLICY IF EXISTS / DROP TRIGGER
-- IF EXISTS before every CREATE throughout.

CREATE TABLE IF NOT EXISTS public.employee_compatibility (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id       uuid NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  employee_id_low   uuid NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
  employee_id_high  uuid NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
  -- true = "cannot work with" (hard); false = "prefers not to work with"
  -- (soft). A pair is in exactly one list by construction -- one row, one
  -- flag, no way to be both hard and soft for the same pair at once.
  hard              boolean NOT NULL DEFAULT true,
  note              text,
  created_at        timestamptz NOT NULL DEFAULT now(),
  created_by        uuid REFERENCES public.users(id) ON DELETE SET NULL,
  updated_at        timestamptz NOT NULL DEFAULT now(),
  updated_by        uuid REFERENCES public.users(id) ON DELETE SET NULL,
  CONSTRAINT employee_compatibility_no_self CHECK (employee_id_low <> employee_id_high),
  CONSTRAINT employee_compatibility_canonical_order CHECK (employee_id_low < employee_id_high),
  CONSTRAINT employee_compatibility_unique_pair UNIQUE (employee_id_low, employee_id_high)
);

CREATE INDEX IF NOT EXISTS idx_employee_compatibility_business ON public.employee_compatibility(business_id);
CREATE INDEX IF NOT EXISTS idx_employee_compatibility_high    ON public.employee_compatibility(employee_id_high);
-- (employee_id_low is already the leading column of the UNIQUE index above.)

-- Normalizes insert/update order into (low, high) BEFORE the CHECK/UNIQUE
-- constraints evaluate, and validates both employees are real, distinct,
-- and share the row's own business_id (RLS's WITH CHECK only validates
-- the row's OWN business_id column -- it cannot see that the two
-- referenced employee ids actually belong to that tenant, so this
-- trigger is the real cross-tenant guard for this table, not RLS alone).
CREATE OR REPLACE FUNCTION public._employee_compatibility_normalize()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_low_biz uuid;
  v_high_biz uuid;
BEGIN
  IF NEW.employee_id_low = NEW.employee_id_high THEN
    RAISE EXCEPTION 'employee_compatibility: an employee cannot be paired with themself';
  END IF;

  IF NEW.employee_id_low > NEW.employee_id_high THEN
    SELECT NEW.employee_id_high, NEW.employee_id_low
      INTO NEW.employee_id_low, NEW.employee_id_high;
  END IF;

  SELECT business_id INTO v_low_biz  FROM public.employees WHERE id = NEW.employee_id_low;
  SELECT business_id INTO v_high_biz FROM public.employees WHERE id = NEW.employee_id_high;

  IF v_low_biz IS NULL OR v_high_biz IS NULL THEN
    RAISE EXCEPTION 'employee_compatibility: both employee ids must reference existing employees';
  END IF;
  IF v_low_biz <> v_high_biz OR v_low_biz <> NEW.business_id THEN
    RAISE EXCEPTION 'employee_compatibility: both employees and business_id must all belong to the same business';
  END IF;

  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS employee_compatibility_normalize ON public.employee_compatibility;
CREATE TRIGGER employee_compatibility_normalize
  BEFORE INSERT OR UPDATE ON public.employee_compatibility
  FOR EACH ROW EXECUTE FUNCTION public._employee_compatibility_normalize();

ALTER TABLE public.employee_compatibility ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS employee_compatibility_select ON public.employee_compatibility;
CREATE POLICY employee_compatibility_select ON public.employee_compatibility FOR SELECT
USING (
  auth_belongs_to_business(business_id)
  AND EXISTS (SELECT 1 FROM public.users u WHERE u.id = auth.uid() AND u.role IN ('owner','admin','manager'))
);

DROP POLICY IF EXISTS employee_compatibility_insert ON public.employee_compatibility;
CREATE POLICY employee_compatibility_insert ON public.employee_compatibility FOR INSERT
WITH CHECK (
  auth_belongs_to_business(business_id)
  AND EXISTS (SELECT 1 FROM public.users u WHERE u.id = auth.uid() AND u.role IN ('owner','admin','manager'))
);

DROP POLICY IF EXISTS employee_compatibility_update ON public.employee_compatibility;
CREATE POLICY employee_compatibility_update ON public.employee_compatibility FOR UPDATE
USING (
  auth_belongs_to_business(business_id)
  AND EXISTS (SELECT 1 FROM public.users u WHERE u.id = auth.uid() AND u.role IN ('owner','admin','manager'))
)
WITH CHECK (
  auth_belongs_to_business(business_id)
  AND EXISTS (SELECT 1 FROM public.users u WHERE u.id = auth.uid() AND u.role IN ('owner','admin','manager'))
);

DROP POLICY IF EXISTS employee_compatibility_delete ON public.employee_compatibility;
CREATE POLICY employee_compatibility_delete ON public.employee_compatibility FOR DELETE
USING (
  auth_belongs_to_business(business_id)
  AND EXISTS (SELECT 1 FROM public.users u WHERE u.id = auth.uid() AND u.role IN ('owner','admin','manager'))
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.employee_compatibility TO authenticated;

-- ═══════════════════════════════════════════════════════════════════════
-- WRITE PATH (for the app facade, not applied by this migration) --
-- a plain upsert works because the trigger normalizes order BEFORE
-- Postgres evaluates the ON CONFLICT target, so $employee_a/$employee_b
-- can be passed in either order:
-- ═══════════════════════════════════════════════════════════════════════
-- INSERT INTO public.employee_compatibility (business_id, employee_id_low, employee_id_high, hard, note, created_by, updated_by)
-- VALUES ($business_id, $employee_a, $employee_b, $hard, $note, auth.uid(), auth.uid())
-- ON CONFLICT (employee_id_low, employee_id_high)
-- DO UPDATE SET hard = EXCLUDED.hard, note = EXCLUDED.note, updated_by = auth.uid(), updated_at = now();

-- ═══════════════════════════════════════════════════════════════════════
-- ROLLBACK (not applied -- run this block to undo everything above)
-- ═══════════════════════════════════════════════════════════════════════
-- DROP POLICY IF EXISTS employee_compatibility_select ON public.employee_compatibility;
-- DROP POLICY IF EXISTS employee_compatibility_insert ON public.employee_compatibility;
-- DROP POLICY IF EXISTS employee_compatibility_update ON public.employee_compatibility;
-- DROP POLICY IF EXISTS employee_compatibility_delete ON public.employee_compatibility;
-- DROP TRIGGER IF EXISTS employee_compatibility_normalize ON public.employee_compatibility;
-- DROP FUNCTION IF EXISTS public._employee_compatibility_normalize();
-- DROP TABLE IF EXISTS public.employee_compatibility;

-- ═══════════════════════════════════════════════════════════════════════
-- VERIFICATION (read-only -- run after applying; see also tools/verify_127.sql)
-- ═══════════════════════════════════════════════════════════════════════
-- SELECT column_name, data_type, is_nullable FROM information_schema.columns
-- WHERE table_schema='public' AND table_name='employee_compatibility' ORDER BY ordinal_position;
--
-- SELECT polname, polcmd FROM pg_policy WHERE polrelid = 'public.employee_compatibility'::regclass;
