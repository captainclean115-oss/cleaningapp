-- 143: security hardening (Dec 2026 review)
-- 1. Phone login / password reset look up ONE phone number instead of
--    loading every company's active employees into the function.
-- 2. aggregation_snapshots (cross-company benchmark numbers, no
--    business_id column, empty today) is no longer readable by every
--    signed-in user. Server-side only until the benchmarks feature is
--    built with real anonymity rules.

CREATE OR REPLACE FUNCTION public.login_employees_by_phone(p_last10 text)
RETURNS TABLE (id uuid, phone text, business_id uuid, status text, auth_user_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
  SELECT e.id, e.phone::text, e.business_id, e.status::text, e.auth_user_id
  FROM employees e
  WHERE p_last10 ~ '^[0-9]{10}$'
    AND e.status = 'active'
    AND e.phone IS NOT NULL
    -- same rule as normalizePhone(): 10 digits, or 11 starting with 1
    AND regexp_replace(e.phone, '\D', '', 'g') IN (p_last10, '1' || p_last10);
$$;
REVOKE ALL ON FUNCTION public.login_employees_by_phone(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.login_employees_by_phone(text) TO service_role;

DROP POLICY IF EXISTS aggregation_snapshots_select ON public.aggregation_snapshots;
REVOKE ALL ON public.aggregation_snapshots FROM anon, authenticated;

-- 3. penta-agents no longer accepts the shared internal secret; the
--    company always comes from the signed-in user's login.
DROP FUNCTION IF EXISTS public.agent_verify_internal_secret(text);
DELETE FROM vault.secrets WHERE name = 'penta_agents_internal_secret';
