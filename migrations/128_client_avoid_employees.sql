-- Scheduling Intelligence Engine, Phase 1 -- client "avoid_employees"
-- hard list. Discovered while mapping the spec's Section D hard rules to
-- the data model: hard rule #6 ("no client scheduled with their
-- avoid_employees") needs a client -> employee relationship that was
-- never in the original employee/client preference UI scope -- this is
-- that table.
--
-- Directional, hard-only (no soft variant in the spec), one-directional
-- storage -- no mirrored row on the employee side. An employee's
-- profile can show "which clients avoid me" as a read-only reverse
-- lookup (see query below) without duplicating any data, so there is
-- nothing here that can drift the way migration 127's symmetric table
-- would have if built the naive way.
--
-- Role tier: owner/admin/manager/dispatcher -- deliberately broader
-- than migration 127 (an HR-only setting) and tighter than the parent
-- clients table (which has no role gate at all) -- matches
-- business_payroll_settings' precedent tier, because a dispatcher
-- plausibly needs to set this straight from a client phone call.
--
-- Run twice safely: IF NOT EXISTS / DROP POLICY IF EXISTS / DROP TRIGGER
-- IF EXISTS before every CREATE throughout.

CREATE TABLE IF NOT EXISTS public.client_avoid_employees (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id  uuid NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  client_id    uuid NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  employee_id  uuid NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
  note         text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  created_by   uuid REFERENCES public.users(id) ON DELETE SET NULL,
  UNIQUE (client_id, employee_id)
);

CREATE INDEX IF NOT EXISTS idx_client_avoid_employees_business_client   ON public.client_avoid_employees(business_id, client_id);
CREATE INDEX IF NOT EXISTS idx_client_avoid_employees_business_employee ON public.client_avoid_employees(business_id, employee_id);

-- Same cross-tenant guard reasoning as migration 127's trigger: RLS's
-- WITH CHECK only validates this row's OWN business_id, not that the
-- client and employee it references actually belong to that tenant.
CREATE OR REPLACE FUNCTION public._client_avoid_employees_validate_business()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_client_biz uuid;
  v_emp_biz    uuid;
BEGIN
  SELECT business_id INTO v_client_biz FROM public.clients   WHERE id = NEW.client_id;
  SELECT business_id INTO v_emp_biz    FROM public.employees WHERE id = NEW.employee_id;
  IF v_client_biz IS NULL OR v_emp_biz IS NULL OR v_client_biz <> v_emp_biz OR v_client_biz <> NEW.business_id THEN
    RAISE EXCEPTION 'client_avoid_employees: client, employee, and business_id must all belong to the same business';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS client_avoid_employees_validate_business ON public.client_avoid_employees;
CREATE TRIGGER client_avoid_employees_validate_business
  BEFORE INSERT OR UPDATE ON public.client_avoid_employees
  FOR EACH ROW EXECUTE FUNCTION public._client_avoid_employees_validate_business();

ALTER TABLE public.client_avoid_employees ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS client_avoid_employees_select ON public.client_avoid_employees;
CREATE POLICY client_avoid_employees_select ON public.client_avoid_employees FOR SELECT
USING (
  auth_belongs_to_business(business_id)
  AND EXISTS (SELECT 1 FROM public.users u WHERE u.id = auth.uid() AND u.role IN ('owner','admin','manager','dispatcher'))
);

DROP POLICY IF EXISTS client_avoid_employees_insert ON public.client_avoid_employees;
CREATE POLICY client_avoid_employees_insert ON public.client_avoid_employees FOR INSERT
WITH CHECK (
  auth_belongs_to_business(business_id)
  AND EXISTS (SELECT 1 FROM public.users u WHERE u.id = auth.uid() AND u.role IN ('owner','admin','manager','dispatcher'))
);

DROP POLICY IF EXISTS client_avoid_employees_update ON public.client_avoid_employees;
CREATE POLICY client_avoid_employees_update ON public.client_avoid_employees FOR UPDATE
USING (
  auth_belongs_to_business(business_id)
  AND EXISTS (SELECT 1 FROM public.users u WHERE u.id = auth.uid() AND u.role IN ('owner','admin','manager','dispatcher'))
)
WITH CHECK (
  auth_belongs_to_business(business_id)
  AND EXISTS (SELECT 1 FROM public.users u WHERE u.id = auth.uid() AND u.role IN ('owner','admin','manager','dispatcher'))
);

DROP POLICY IF EXISTS client_avoid_employees_delete ON public.client_avoid_employees;
CREATE POLICY client_avoid_employees_delete ON public.client_avoid_employees FOR DELETE
USING (
  auth_belongs_to_business(business_id)
  AND EXISTS (SELECT 1 FROM public.users u WHERE u.id = auth.uid() AND u.role IN ('owner','admin','manager','dispatcher'))
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.client_avoid_employees TO authenticated;

-- ═══════════════════════════════════════════════════════════════════════
-- Forward (scheduler-facing) and reverse (employee-profile-facing)
-- queries -- for the app facade, not applied by this migration:
-- ═══════════════════════════════════════════════════════════════════════
-- -- which employees must this client avoid (used by the rules engine)
-- SELECT e.id, e.first_name, e.last_name
-- FROM public.client_avoid_employees cae
-- JOIN public.employees e ON e.id = cae.employee_id
-- WHERE cae.business_id = $business_id AND cae.client_id = $client_id;
--
-- -- which clients avoid me (read-only reverse lookup, no stored duplicate)
-- SELECT c.id, c.external_id, c.first_name, c.last_name
-- FROM public.client_avoid_employees cae
-- JOIN public.clients c ON c.id = cae.client_id
-- WHERE cae.business_id = $business_id AND cae.employee_id = $employee_id;

-- ═══════════════════════════════════════════════════════════════════════
-- ROLLBACK (not applied -- run this block to undo everything above)
-- ═══════════════════════════════════════════════════════════════════════
-- DROP POLICY IF EXISTS client_avoid_employees_select ON public.client_avoid_employees;
-- DROP POLICY IF EXISTS client_avoid_employees_insert ON public.client_avoid_employees;
-- DROP POLICY IF EXISTS client_avoid_employees_update ON public.client_avoid_employees;
-- DROP POLICY IF EXISTS client_avoid_employees_delete ON public.client_avoid_employees;
-- DROP TRIGGER IF EXISTS client_avoid_employees_validate_business ON public.client_avoid_employees;
-- DROP FUNCTION IF EXISTS public._client_avoid_employees_validate_business();
-- DROP TABLE IF EXISTS public.client_avoid_employees;

-- ═══════════════════════════════════════════════════════════════════════
-- VERIFICATION (read-only -- run after applying; see also tools/verify_128.sql)
-- ═══════════════════════════════════════════════════════════════════════
-- SELECT column_name, data_type, is_nullable FROM information_schema.columns
-- WHERE table_schema='public' AND table_name='client_avoid_employees' ORDER BY ordinal_position;
--
-- SELECT polname, polcmd FROM pg_policy WHERE polrelid = 'public.client_avoid_employees'::regclass;
