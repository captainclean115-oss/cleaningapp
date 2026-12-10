-- 134 -- Security hardening (multi-tenant isolation + privilege escalation).
--
-- Why: a security review confirmed several paths where a signed-in user
-- (role `authenticated`) -- or in one case an anonymous caller -- could
-- read another tenant's secrets or escalate inside / across tenants.
-- Each section below names the object, the latest migration that
-- defined it, what was wrong, and what legitimately uses it (verified
-- by grepping index.html, worker.js and supabase/functions/*/index.ts).
--
--   1. get_active_phone_integration(uuid,text) (mig 039) -- SECURITY
--      DEFINER, granted to authenticated, takes p_business_id with no
--      caller check and returns RingCentral `credentials`. Any user of
--      any tenant could read any tenant's RC client secret / refresh
--      token / JWT. Every Edge Function that calls it (send-sms,
--      rc-inbox, rc-mark-read, send-invite, request-password-reset) uses
--      the service-role `admin` client. The one browser call
--      (_loadTenantPhoneNumbers) now uses get_phone_provider_summary
--      (mig 064, tenant-checked, never returns credentials).
--      -> service_role only.
--
--   2. Service-role-only SECURITY DEFINER helpers that only did
--      `REVOKE ALL ... FROM PUBLIC`. On Supabase that is NOT enough:
--      the platform's default privileges grant EXECUTE on every new
--      public function directly to anon and authenticated (and
--      service_role), and REVOKE ... FROM PUBLIC does not touch those
--      direct grants. So e.g. get_geotab_session / write_job_gps_clock
--      / record_client_health_run / rate-limit counters were callable
--      by any browser (or anon key) with an arbitrary p_business_id.
--      Every caller is an Edge Function using the service-role `admin`
--      client (poll-geotab-clocks, geotab-call, score-client-health,
--      send-sms, rc-inbox, rc-mark-read, send-invite,
--      request-password-reset, phone-login, get-weather, claire-chat)
--      or pg_cron (trigger_poll_geotab_clocks, runs as the owner). No
--      browser call, no user-JWT Edge Function call.
--      -> REVOKE EXECUTE FROM PUBLIC, anon, authenticated; GRANT to
--         service_role. Done by name over pg_proc so every overload is
--         covered and a function missing in this DB is skipped, not an
--         error.
--      RECOMMENDATION (not done here -- it changes the behavior of
--      every future migration): consider
--        ALTER DEFAULT PRIVILEGES IN SCHEMA public
--          REVOKE EXECUTE ON FUNCTIONS FROM anon, authenticated;
--      so new functions are closed by default and each migration must
--      GRANT explicitly. Until then, every new service-role-only
--      function must say `FROM PUBLIC, anon, authenticated`.
--
--   3. delete_employee_with_auth (mig 109) deleted public.users AND
--      auth.users for the employee's auth_user_id without checking
--      whose login that is. Combined with #4, a manager could point an
--      employee row at the owner's (or another tenant's) auth id and
--      delete that account. Now refuses when the linked login is the
--      caller's own, belongs to another business, is owner/admin and
--      the caller is not an owner, or is also linked to an employees
--      row in another business. Body otherwise copied verbatim.
--
--   4. employees.auth_user_id was writable by managers via RLS
--      (employees_update, mig 119). Linking a login to an employee row
--      is only ever done by Edge Functions with the service-role client
--      (accept-invite, set-employee-password); the browser's
--      PentaEmployees.update only ever echoes back the existing value.
--      -> BEFORE INSERT/UPDATE trigger: a non-trusted session may keep
--         or clear (NULL) auth_user_id but never set it to a new value.
--
--   5. public.users self-update: the browser updates its own users row
--      (settings, timezone). The users RLS policies pre-date this repo
--      (mig 001-015), so we can't see whether they restrict columns.
--      Defensive BEFORE INSERT/UPDATE trigger:
--        * id / business_id / auth_user_id: never changed by a
--          non-trusted session.
--        * role: never your own; owner/admin (and franchisor_admin)
--          granted/removed only by an owner of that business; other
--          role changes by owner/admin/manager of that business (the
--          Staff edit "position=manager" path and the owner/admin
--          "Manager access" switch, both in index.html).
--        * manager_permissions: only owner/admin of that business.
--        * deleted_at: only owner/admin of that business, never self,
--          owner/admin rows only by an owner.
--        * INSERT (manager-invite rows): caller must be owner/admin/
--          manager of NEW.business_id; owner/admin rows only by an
--          owner; non-empty manager_permissions only by owner/admin.
--          (Closes the accept-invite "preserve role" escalation: a
--          pre-created users row with role=owner would be inherited.)
--
--   6. time_entries (mig 032): employees could UPDATE any of their own
--      past shifts and INSERT shifts with arbitrary times. The browser
--      clockIn() inserts {business_id, employee_id, lat/lng} (clock_in_at
--      defaults to now()); clockOut() patches the OPEN shift with
--      clock_out_at = now + lat/lng. There is no offline queue for
--      clock events. GPS clocks go through SECURITY DEFINER functions.
--      -> manager-tier unrestricted in tenant; employees: INSERT only an
--         open shift stamped ~now; UPDATE only an open shift, only the
--         clock-out columns (trigger), future clock_out_at clamped to
--         now().
--
--   7. reward_ledger_insert (mig 027) let any tenant member insert any
--      delta for anyone. The browser inserts directly for: manager
--      grant / approve / reject-reversal / manual reversal (manager
--      screens), redemption (employee: own row, -cost, reference =
--      redemption row) and gifting (employee: own gift_out row -pts,
--      then recipient's gift_in row +pts referencing it).
--      -> manager-tier unrestricted; everyone else only those exact
--         shapes, checked by _reward_ledger_employee_insert_ok():
--         own debit, no overdraft, gift <= 100 pts, no self-gift,
--         recipient in tenant, gift_in must mirror an unclaimed gift_out
--         the caller just made. (Calendar-day gift caps remain JS-only.)
--
--   8. chat_messages (mig 057): any member could INSERT as
--      sender_role='manager' into any thread, and UPDATE any column
--      (incl. text) of any message in the tenant. The app never edits
--      or deletes message text; the only UPDATE is markThreadRead
--      (read_at_admin / read_at_emp).
--      -> non-manager INSERT must be sender_role='employee' in the
--         caller's own thread; UPDATE limited to own thread (or
--         manager-tier) and, via column privileges, to the two
--         read-marker columns.
--
--   9. job_applications_public_insert (mig 036) still allowed
--      `authenticated` from ANY tenant to insert into any business
--      (anon was revoked in 037; the public form uses the
--      submit_job_application SECURITY DEFINER RPC).
--      -> replaced by job_applications_manager_insert: authenticated,
--         own tenant, manager-tier.
--
-- "Trusted session" (_sec_is_trusted_session): current_user is not
-- `authenticated`/`anon` (SQL editor / postgres, pg_cron, and statements
-- running inside SECURITY DEFINER functions owned by postgres) OR the
-- request JWT role is service_role (Edge Function admin clients).
-- Anonymous callers (auth.uid() NULL but role anon) are NOT trusted.
--
-- Applying: paste into the Supabase SQL editor and run once. The whole
-- file is one transaction; every statement is CREATE OR REPLACE /
-- DROP ... IF EXISTS / REVOKE / GRANT so a re-run is safe.
-- Applied: (record date here)

BEGIN;

-- ═══════════════════════════════════════════════════════════════════════
-- 0. Shared helpers
-- ═══════════════════════════════════════════════════════════════════════

-- SECURITY INVOKER on purpose: current_user must be the caller's role.
CREATE OR REPLACE FUNCTION public._sec_is_trusted_session()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
  SELECT current_user::text NOT IN ('authenticated', 'anon')
      OR COALESCE(
           NULLIF(current_setting('request.jwt.claim.role', true), ''),
           NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'
         ) = 'service_role';
$$;

-- Caller's role in a given business ('owner','admin',...), or NULL if
-- the caller has no live users row in that business. SECURITY DEFINER
-- so it works regardless of the (unversioned) users RLS policies.
CREATE OR REPLACE FUNCTION public._sec_caller_role_in(p_business_id uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT u.role::text
  FROM public.users u
  WHERE u.id = auth.uid()
    AND u.business_id = p_business_id
    AND u.deleted_at IS NULL
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public._sec_is_trusted_session() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public._sec_caller_role_in(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._sec_is_trusted_session() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public._sec_caller_role_in(uuid) TO authenticated, service_role;

-- ═══════════════════════════════════════════════════════════════════════
-- 1 + 2. Service-role-only SECURITY DEFINER functions
-- ═══════════════════════════════════════════════════════════════════════
DO $$
DECLARE
  v_names text[] := ARRAY[
    -- 1. returns RingCentral credentials
    'get_active_phone_integration',
    -- phone telemetry
    'mark_phone_integration_used', 'mark_phone_integration_error',
    -- Geotab integration / sessions / devices
    'list_active_geotab_integrations', 'get_active_geotab_integration',
    'get_geotab_session', 'set_geotab_session', 'delete_geotab_session',
    'mark_geotab_integration_used', 'mark_geotab_integration_error',
    'upsert_geotab_device_seen',
    -- GPS clock poller
    'write_office_gps_clock', 'write_job_gps_clock', 'resolve_job_from_gps_stop',
    'record_poll_geotab_run', 'trigger_poll_geotab_clocks',
    'record_geotab_poll_failure', 'get_team_device_for_poll',
    'get_business_offices_for_polling',
    -- client health scorer
    'list_active_clients_for_scoring', 'list_jobs_for_scoring',
    'record_client_health_run', 'get_client_health_config',
    -- rate limiting
    'check_rate_limit', 'check_rate_limit_dual', 'cleanup_rate_limits',
    'rate_limit_check', 'rate_limit_increment'
  ];
  r record;
BEGIN
  FOR r IN
    SELECT p.oid::regprocedure AS sig
    FROM pg_proc p
    WHERE p.pronamespace = 'public'::regnamespace
      AND p.proname = ANY (v_names)
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', r.sig);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', r.sig);
    RAISE NOTICE '[134] service_role-only: %', r.sig;
  END LOOP;
END $$;

-- ═══════════════════════════════════════════════════════════════════════
-- 3. delete_employee_with_auth -- never delete someone else's login
-- ═══════════════════════════════════════════════════════════════════════
CREATE OR REPLACE FUNCTION public.delete_employee_with_auth(p_employee_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_employee_business_id uuid;
  v_auth_user_id         uuid;
  v_caller_business_id   uuid;
  v_caller_role          user_role;
  v_target_business_id   uuid;
  v_target_role          text;
BEGIN
  SELECT business_id, role INTO v_caller_business_id, v_caller_role
  FROM public.users WHERE id = auth.uid();

  IF v_caller_role IS NULL OR v_caller_role NOT IN ('owner', 'admin', 'manager') THEN
    RAISE EXCEPTION 'Not authorized to delete employees';
  END IF;

  SELECT business_id, auth_user_id INTO v_employee_business_id, v_auth_user_id
  FROM public.employees WHERE id = p_employee_id;

  IF v_employee_business_id IS NULL THEN
    RAISE EXCEPTION 'Employee not found';
  END IF;
  IF v_employee_business_id IS DISTINCT FROM v_caller_business_id THEN
    RAISE EXCEPTION 'Not authorized to delete this employee';
  END IF;

  -- mig 134: make sure the linked login really is this employee's own,
  -- in this business, before deleting it. Checked BEFORE any delete so a
  -- refusal leaves everything untouched.
  IF v_auth_user_id IS NOT NULL THEN
    IF v_auth_user_id = auth.uid() THEN
      RAISE EXCEPTION 'You cannot delete your own login';
    END IF;

    SELECT business_id, role::text INTO v_target_business_id, v_target_role
    FROM public.users WHERE id = v_auth_user_id;

    IF FOUND AND v_target_business_id IS DISTINCT FROM v_caller_business_id THEN
      RAISE EXCEPTION 'Not authorized: this employee''s login belongs to a different business';
    END IF;
    IF v_target_role IN ('owner', 'admin', 'franchisor_admin') AND v_caller_role::text <> 'owner' THEN
      RAISE EXCEPTION 'Only an owner can delete an owner/admin login';
    END IF;
    IF EXISTS (
      SELECT 1 FROM public.employees e
      WHERE e.auth_user_id = v_auth_user_id
        AND e.id <> p_employee_id
        AND e.business_id IS DISTINCT FROM v_caller_business_id
    ) THEN
      RAISE EXCEPTION 'Not authorized: this login is also linked to another business';
    END IF;
  END IF;

  DELETE FROM public.employees WHERE id = p_employee_id;

  IF v_auth_user_id IS NOT NULL THEN
    BEGIN
      DELETE FROM public.users WHERE id = v_auth_user_id;
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING '[delete_employee_with_auth] could not delete public.users row % (non-fatal, employee/auth deletion still completes): %', v_auth_user_id, SQLERRM;
    END;
    DELETE FROM auth.users WHERE id = v_auth_user_id;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.delete_employee_with_auth(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_employee_with_auth(uuid) TO authenticated;

-- ═══════════════════════════════════════════════════════════════════════
-- 4. employees.auth_user_id -- only trusted sessions may link a login
-- ═══════════════════════════════════════════════════════════════════════
CREATE OR REPLACE FUNCTION public.employees_guard_auth_user_id()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF public._sec_is_trusted_session() THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.auth_user_id IS NOT NULL THEN
      RAISE EXCEPTION 'employees.auth_user_id can only be set by the invite / password flow'
        USING ERRCODE = '42501';
    END IF;
  ELSIF NEW.auth_user_id IS DISTINCT FROM OLD.auth_user_id
        AND NEW.auth_user_id IS NOT NULL THEN
    RAISE EXCEPTION 'employees.auth_user_id can only be changed by the invite / password flow'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS employees_guard_auth_user_id ON public.employees;
CREATE TRIGGER employees_guard_auth_user_id
  BEFORE INSERT OR UPDATE OF auth_user_id ON public.employees
  FOR EACH ROW EXECUTE FUNCTION public.employees_guard_auth_user_id();

-- ═══════════════════════════════════════════════════════════════════════
-- 5. public.users -- privileged columns
-- ═══════════════════════════════════════════════════════════════════════
CREATE OR REPLACE FUNCTION public.users_guard_privileged_columns()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_caller    text;
  v_protected text[] := ARRAY['owner', 'admin', 'franchisor_admin'];
BEGIN
  IF public._sec_is_trusted_session() THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    v_caller := public._sec_caller_role_in(NEW.business_id);
    IF v_caller IS NULL OR v_caller NOT IN ('owner', 'admin', 'manager') THEN
      RAISE EXCEPTION 'Not authorized to create users in this business' USING ERRCODE = '42501';
    END IF;
    IF NEW.role::text = ANY (v_protected) AND v_caller <> 'owner' THEN
      RAISE EXCEPTION 'Only an owner can create owner/admin users' USING ERRCODE = '42501';
    END IF;
    IF COALESCE(NEW.manager_permissions, '{}'::jsonb) <> '{}'::jsonb
       AND v_caller NOT IN ('owner', 'admin') THEN
      RAISE EXCEPTION 'Only an owner or admin can set manager permissions' USING ERRCODE = '42501';
    END IF;
    IF NEW.deleted_at IS NOT NULL THEN
      RAISE EXCEPTION 'Cannot create a deleted user' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;

  -- UPDATE
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.business_id IS DISTINCT FROM OLD.business_id
     OR NEW.auth_user_id IS DISTINCT FROM OLD.auth_user_id THEN
    RAISE EXCEPTION 'users.id / business_id / auth_user_id cannot be changed from the app'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.role IS DISTINCT FROM OLD.role
     OR NEW.manager_permissions IS DISTINCT FROM OLD.manager_permissions
     OR NEW.deleted_at IS DISTINCT FROM OLD.deleted_at THEN
    v_caller := public._sec_caller_role_in(OLD.business_id);
  ELSE
    RETURN NEW;  -- settings / timezone / name / phone etc.: unchanged rules
  END IF;

  IF NEW.role IS DISTINCT FROM OLD.role THEN
    IF OLD.id = auth.uid() OR OLD.auth_user_id = auth.uid() THEN
      RAISE EXCEPTION 'You cannot change your own role' USING ERRCODE = '42501';
    END IF;
    IF OLD.role::text = ANY (v_protected) OR NEW.role::text = ANY (v_protected) THEN
      IF v_caller IS DISTINCT FROM 'owner' THEN
        RAISE EXCEPTION 'Only an owner can grant or remove owner/admin' USING ERRCODE = '42501';
      END IF;
    ELSIF v_caller IS NULL OR v_caller NOT IN ('owner', 'admin', 'manager') THEN
      RAISE EXCEPTION 'Not authorized to change roles' USING ERRCODE = '42501';
    END IF;
  END IF;

  IF NEW.manager_permissions IS DISTINCT FROM OLD.manager_permissions THEN
    IF v_caller IS NULL OR v_caller NOT IN ('owner', 'admin') THEN
      RAISE EXCEPTION 'Only an owner or admin can change manager permissions' USING ERRCODE = '42501';
    END IF;
  END IF;

  IF NEW.deleted_at IS DISTINCT FROM OLD.deleted_at THEN
    IF OLD.id = auth.uid() OR OLD.auth_user_id = auth.uid() OR v_caller IS NULL OR v_caller NOT IN ('owner', 'admin') THEN
      RAISE EXCEPTION 'Not authorized to delete/restore this user' USING ERRCODE = '42501';
    END IF;
    IF OLD.role::text = ANY (v_protected) AND v_caller <> 'owner' THEN
      RAISE EXCEPTION 'Only an owner can delete/restore an owner/admin user' USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS users_guard_privileged_columns ON public.users;
CREATE TRIGGER users_guard_privileged_columns
  BEFORE INSERT OR UPDATE ON public.users
  FOR EACH ROW EXECUTE FUNCTION public.users_guard_privileged_columns();

-- users DELETE: the live policy (verified 2026-12-05) was
-- `USING auth_belongs_to_business(business_id)`, so any member --
-- employees included -- could delete any login row in their business,
-- the owner's too. The browser never deletes users rows directly
-- (delete_employee_with_auth is SECURITY DEFINER and bypasses RLS), so
-- narrow direct deletes to owner/admin, never their own row, and only
-- an owner may remove an owner/admin row.
DROP POLICY IF EXISTS users_delete ON public.users;
CREATE POLICY users_delete ON public.users FOR DELETE
USING (
  auth_belongs_to_business(business_id)
  AND public._sec_caller_role_in(business_id) IN ('owner', 'admin')
  AND id IS DISTINCT FROM auth.uid()
  AND auth_user_id IS DISTINCT FROM auth.uid()
  AND (role::text NOT IN ('owner', 'admin', 'franchisor_admin')
       OR public._sec_caller_role_in(business_id) = 'owner')
);

-- ═══════════════════════════════════════════════════════════════════════
-- 6. time_entries -- employees: open shift only
-- ═══════════════════════════════════════════════════════════════════════
DROP POLICY IF EXISTS time_entries_insert ON public.time_entries;
CREATE POLICY time_entries_insert ON public.time_entries FOR INSERT
WITH CHECK (
  auth_belongs_to_business(business_id) AND (
    EXISTS (
      SELECT 1 FROM public.users u
      WHERE u.id = auth.uid()
      AND u.role IN ('owner','admin','manager','dispatcher')
    )
    OR (
      EXISTS (
        SELECT 1 FROM public.employees e
        WHERE e.id = time_entries.employee_id AND e.auth_user_id = auth.uid()
      )
      AND clock_out_at IS NULL
      AND deleted_at IS NULL
      -- clockIn() never sends clock_in_at; the column default now() applies.
      AND clock_in_at BETWEEN now() - interval '10 minutes' AND now() + interval '2 minutes'
    )
  )
);

DROP POLICY IF EXISTS time_entries_update ON public.time_entries;
CREATE POLICY time_entries_update ON public.time_entries FOR UPDATE
USING (
  auth_belongs_to_business(business_id) AND (
    EXISTS (
      SELECT 1 FROM public.users u
      WHERE u.id = auth.uid()
      AND u.role IN ('owner','admin','manager','dispatcher')
    )
    OR (
      EXISTS (
        SELECT 1 FROM public.employees e
        WHERE e.id = time_entries.employee_id AND e.auth_user_id = auth.uid()
      )
      AND clock_out_at IS NULL
      AND deleted_at IS NULL
    )
  )
)
WITH CHECK (
  auth_belongs_to_business(business_id) AND (
    EXISTS (
      SELECT 1 FROM public.users u
      WHERE u.id = auth.uid()
      AND u.role IN ('owner','admin','manager','dispatcher')
    )
    OR EXISTS (
      SELECT 1 FROM public.employees e
      WHERE e.id = time_entries.employee_id AND e.auth_user_id = auth.uid()
    )
  )
);

-- Column-level rules for the employee branch (RLS can't compare OLD/NEW).
CREATE OR REPLACE FUNCTION public.time_entries_employee_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF public._sec_is_trusted_session()
     OR public._sec_caller_role_in(OLD.business_id) IN ('owner','admin','manager','dispatcher') THEN
    RETURN NEW;
  END IF;
  IF NEW.business_id   IS DISTINCT FROM OLD.business_id
     OR NEW.employee_id  IS DISTINCT FROM OLD.employee_id
     OR NEW.clock_in_at  IS DISTINCT FROM OLD.clock_in_at
     OR NEW.clock_in_lat IS DISTINCT FROM OLD.clock_in_lat
     OR NEW.clock_in_lng IS DISTINCT FROM OLD.clock_in_lng
     OR NEW.deleted_at   IS DISTINCT FROM OLD.deleted_at THEN
    RAISE EXCEPTION 'Employees can only clock out of their open shift' USING ERRCODE = '42501';
  END IF;
  IF NEW.clock_out_at IS NOT NULL THEN
    IF NEW.clock_out_at < OLD.clock_in_at THEN
      RAISE EXCEPTION 'Clock-out cannot be before clock-in' USING ERRCODE = '22007';
    END IF;
    -- Phone clocks drift; never error on a slightly-future stamp, just
    -- never let it run past the server's now().
    IF NEW.clock_out_at > now() THEN
      NEW.clock_out_at := now();
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS time_entries_employee_guard ON public.time_entries;
CREATE TRIGGER time_entries_employee_guard
  BEFORE UPDATE ON public.time_entries
  FOR EACH ROW EXECUTE FUNCTION public.time_entries_employee_guard();

-- ═══════════════════════════════════════════════════════════════════════
-- 7. reward_ledger -- manager-tier, or the employee redeem/gift shapes
-- ═══════════════════════════════════════════════════════════════════════
CREATE OR REPLACE FUNCTION public._reward_ledger_employee_insert_ok(
  p_business_id       uuid,
  p_employee_id       uuid,
  p_delta             integer,
  p_source            text,
  p_reference_id      uuid,
  p_gift_recipient_id uuid
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_balance bigint;
BEGIN
  IF auth.uid() IS NULL OR p_delta IS NULL THEN
    RETURN false;
  END IF;

  IF p_source IN ('redeem', 'gift_out') THEN
    -- Debit of the caller's OWN balance, never overdrawn.
    IF p_delta >= 0 THEN RETURN false; END IF;
    IF NOT EXISTS (
      SELECT 1 FROM public.employees e
      WHERE e.id = p_employee_id AND e.business_id = p_business_id
        AND e.auth_user_id = auth.uid()
    ) THEN RETURN false; END IF;
    SELECT COALESCE(SUM(l.delta), 0) INTO v_balance
    FROM public.reward_ledger l
    WHERE l.business_id = p_business_id AND l.employee_id = p_employee_id;
    IF v_balance + p_delta < 0 THEN RETURN false; END IF;

    IF p_source = 'gift_out' THEN
      -- giftPoints(): per-gift cap 100 (GIFT_PAIR_DAILY_CAP), no self-gift,
      -- recipient in the same tenant.
      IF -p_delta > 100 THEN RETURN false; END IF;
      IF p_gift_recipient_id IS NULL OR p_gift_recipient_id = p_employee_id THEN RETURN false; END IF;
      IF NOT EXISTS (
        SELECT 1 FROM public.employees r
        WHERE r.id = p_gift_recipient_id AND r.business_id = p_business_id
      ) THEN RETURN false; END IF;
      RETURN true;
    END IF;

    -- requestRedemption(): must reference the caller's own redemption row
    -- for exactly this cost, not already charged.
    IF p_reference_id IS NULL THEN RETURN false; END IF;
    IF NOT EXISTS (
      SELECT 1 FROM public.reward_redemptions rd
      WHERE rd.id = p_reference_id AND rd.business_id = p_business_id
        AND rd.employee_id = p_employee_id AND rd.cost_points = -p_delta
    ) THEN RETURN false; END IF;
    IF EXISTS (
      SELECT 1 FROM public.reward_ledger l
      WHERE l.reference_id = p_reference_id AND l.source = 'redeem'
    ) THEN RETURN false; END IF;
    RETURN true;
  END IF;

  IF p_source = 'gift_in' THEN
    -- Must mirror exactly one unclaimed gift_out the CALLER made to this
    -- recipient.
    IF p_delta <= 0 OR p_reference_id IS NULL THEN RETURN false; END IF;
    IF NOT EXISTS (
      SELECT 1
      FROM public.reward_ledger g
      JOIN public.employees s ON s.id = g.employee_id
      WHERE g.id = p_reference_id
        AND g.business_id = p_business_id
        AND g.source = 'gift_out'
        AND g.gift_recipient_id = p_employee_id
        AND g.delta = -p_delta
        AND s.auth_user_id = auth.uid()
    ) THEN RETURN false; END IF;
    IF EXISTS (
      SELECT 1 FROM public.reward_ledger l
      WHERE l.reference_id = p_reference_id AND l.source = 'gift_in'
    ) THEN RETURN false; END IF;
    RETURN true;
  END IF;

  RETURN false;
END;
$$;

REVOKE ALL ON FUNCTION public._reward_ledger_employee_insert_ok(uuid, uuid, integer, text, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._reward_ledger_employee_insert_ok(uuid, uuid, integer, text, uuid, uuid) TO authenticated, service_role;

DROP POLICY IF EXISTS reward_ledger_insert ON public.reward_ledger;
CREATE POLICY reward_ledger_insert ON public.reward_ledger FOR INSERT
WITH CHECK (
  auth_belongs_to_business(business_id) AND (
    EXISTS (SELECT 1 FROM public.users u WHERE u.id = auth.uid()
            AND u.role IN ('owner','admin','manager','dispatcher'))
    OR (
      (granted_by IS NULL OR granted_by = auth.uid())
      AND public._reward_ledger_employee_insert_ok(
            business_id, employee_id, delta, source, reference_id, gift_recipient_id)
    )
  )
);

-- ═══════════════════════════════════════════════════════════════════════
-- 8. chat_messages -- sender_role / own thread / read-marker-only updates
-- ═══════════════════════════════════════════════════════════════════════
DROP POLICY IF EXISTS chat_messages_insert ON public.chat_messages;
CREATE POLICY chat_messages_insert ON public.chat_messages FOR INSERT
WITH CHECK (
  business_id = (SELECT business_id FROM public.users WHERE auth_user_id = auth.uid())
  AND sender_user_id = (SELECT id FROM public.users WHERE auth_user_id = auth.uid())
  AND (
    EXISTS (
      SELECT 1 FROM public.users u
      WHERE u.auth_user_id = auth.uid()
        AND u.role IN ('owner','admin','manager','dispatcher')
    )
    OR (
      sender_role = 'employee'
      AND thread_employee_id IN (
        SELECT id FROM public.employees WHERE auth_user_id = auth.uid() AND deleted_at IS NULL
      )
    )
  )
);

DROP POLICY IF EXISTS chat_messages_update ON public.chat_messages;
CREATE POLICY chat_messages_update ON public.chat_messages FOR UPDATE
USING (
  business_id = (SELECT business_id FROM public.users WHERE auth_user_id = auth.uid())
  AND (
    EXISTS (
      SELECT 1 FROM public.users u
      WHERE u.auth_user_id = auth.uid()
        AND u.role IN ('owner','admin','manager','dispatcher')
    )
    OR thread_employee_id IN (
      SELECT id FROM public.employees WHERE auth_user_id = auth.uid() AND deleted_at IS NULL
    )
  )
)
WITH CHECK (
  business_id = (SELECT business_id FROM public.users WHERE auth_user_id = auth.uid())
  AND (
    EXISTS (
      SELECT 1 FROM public.users u
      WHERE u.auth_user_id = auth.uid()
        AND u.role IN ('owner','admin','manager','dispatcher')
    )
    OR thread_employee_id IN (
      SELECT id FROM public.employees WHERE auth_user_id = auth.uid() AND deleted_at IS NULL
    )
  )
);

-- Only the read markers are updatable from the app (markThreadRead).
REVOKE UPDATE ON public.chat_messages FROM anon, authenticated;
GRANT UPDATE (read_at_admin, read_at_emp) ON public.chat_messages TO authenticated;

-- ═══════════════════════════════════════════════════════════════════════
-- 9. job_applications -- authenticated INSERT only into own tenant, manager-tier
-- ═══════════════════════════════════════════════════════════════════════
DROP POLICY IF EXISTS job_applications_public_insert ON public.job_applications;
DROP POLICY IF EXISTS job_applications_manager_insert ON public.job_applications;
CREATE POLICY job_applications_manager_insert ON public.job_applications
FOR INSERT
TO authenticated
WITH CHECK (
  business_id IS NOT NULL
  AND auth_belongs_to_business(business_id)
  AND EXISTS (
    SELECT 1 FROM public.users u
    WHERE u.id = auth.uid()
      AND u.role IN ('owner','admin','manager','dispatcher')
  )
);

COMMIT;

-- ROLLBACK (manual; restores the pre-134 behavior -- NOT recommended):
--   GRANT EXECUTE ON FUNCTION public.get_active_phone_integration(uuid, text) TO authenticated;
--   DROP TRIGGER IF EXISTS employees_guard_auth_user_id ON public.employees;
--   DROP TRIGGER IF EXISTS users_guard_privileged_columns ON public.users;
--   DROP TRIGGER IF EXISTS time_entries_employee_guard ON public.time_entries;
--   GRANT UPDATE ON public.chat_messages TO authenticated;
--   then re-run the policy bodies from migrations 027, 032, 036, 057 and
--   the function body from 109.

-- ═══════════════════════════════════════════════════════════════════════
-- VERIFICATION (read-only -- run after applying)
-- ═══════════════════════════════════════════════════════════════════════
-- a) No service-role-only function is executable by anon/authenticated
--    (expect zero rows):
-- SELECT p.oid::regprocedure, r.rolname
-- FROM pg_proc p CROSS JOIN (VALUES ('anon'), ('authenticated')) r(rolname)
-- WHERE p.pronamespace = 'public'::regnamespace
--   AND p.proname IN ('get_active_phone_integration','mark_phone_integration_used',
--     'mark_phone_integration_error','list_active_geotab_integrations',
--     'get_active_geotab_integration','get_geotab_session','set_geotab_session',
--     'delete_geotab_session','mark_geotab_integration_used','mark_geotab_integration_error',
--     'upsert_geotab_device_seen','write_office_gps_clock','write_job_gps_clock',
--     'resolve_job_from_gps_stop','record_poll_geotab_run','trigger_poll_geotab_clocks',
--     'record_geotab_poll_failure','get_team_device_for_poll','get_business_offices_for_polling',
--     'list_active_clients_for_scoring','list_jobs_for_scoring','record_client_health_run',
--     'get_client_health_config','check_rate_limit','check_rate_limit_dual',
--     'cleanup_rate_limits','rate_limit_check','rate_limit_increment')
--   AND has_function_privilege(r.rolname, p.oid, 'EXECUTE');
--
-- b) Every OTHER SECURITY DEFINER function anon can execute (review the
--    list; only get_business_by_slug / submit_job_application should be
--    intended for anon):
-- SELECT p.oid::regprocedure FROM pg_proc p
-- WHERE p.pronamespace = 'public'::regnamespace AND p.prosecdef
--   AND has_function_privilege('anon', p.oid, 'EXECUTE') ORDER BY 1;
--
-- c) Triggers present:
-- SELECT tgrelid::regclass, tgname FROM pg_trigger
-- WHERE tgname IN ('employees_guard_auth_user_id','users_guard_privileged_columns',
--                  'time_entries_employee_guard');
--
-- d) All policies on the touched tables (look for any OTHER permissive
--    INSERT/UPDATE policy from migrations 001-015 that would OR around
--    these):
-- SELECT tablename, policyname, cmd, roles, qual, with_check FROM pg_policies
-- WHERE schemaname = 'public'
--   AND tablename IN ('users','employees','time_entries','reward_ledger',
--                     'chat_messages','job_applications')
-- ORDER BY tablename, cmd, policyname;
--
-- e) chat_messages column privileges (expect UPDATE only on the two
--    read_at_* columns for authenticated):
-- SELECT grantee, privilege_type, column_name FROM information_schema.column_privileges
-- WHERE table_schema = 'public' AND table_name = 'chat_messages'
--   AND grantee IN ('anon','authenticated') AND privilege_type = 'UPDATE';
-- SELECT has_table_privilege('authenticated', 'public.chat_messages', 'UPDATE'); -- expect false
--
-- f) Function owners (the "trusted session" rule treats statements inside
--    SECURITY DEFINER functions as trusted only because they run as the
--    owner, expected postgres):
-- SELECT p.oid::regprocedure, pg_get_userbyid(p.proowner) FROM pg_proc p
-- WHERE p.pronamespace = 'public'::regnamespace AND p.prosecdef ORDER BY 2, 1;
--
-- g) Existing data that the new rules would have refused (informational):
-- SELECT e.id, e.business_id, u.business_id AS login_business
-- FROM public.employees e JOIN public.users u ON u.id = e.auth_user_id
-- WHERE u.business_id IS DISTINCT FROM e.business_id;
