-- 144: Look up the signed-in person by users.auth_user_id, never users.id.
--
-- For most people the two ids are the same, but 6 users rows (4 owners of
-- other businesses, 2 Manna managers with no login) have auth_user_id <> id.
-- Rules written as "u.id = auth.uid()" silently shut those owners out.
-- No auth id equals another person's users.id, so this was a lock-out bug,
-- not a leak. Nothing changes for anyone whose two ids already match.

-- 1. Row-level policies: "u.id = auth.uid()" -> "u.auth_user_id = auth.uid()".
DO $$
DECLARE
  r record;
  v_sql text;
  v_n int := 0;
BEGIN
  FOR r IN
    SELECT schemaname, tablename, policyname, qual, with_check
    FROM pg_policies
    WHERE coalesce(qual, '') LIKE '%u.id = auth.uid()%'
       OR coalesce(with_check, '') LIKE '%u.id = auth.uid()%'
  LOOP
    v_sql := format('ALTER POLICY %I ON %I.%I', r.policyname, r.schemaname, r.tablename);
    IF r.qual IS NOT NULL THEN
      v_sql := v_sql || ' USING (' || replace(r.qual, 'u.id = auth.uid()', 'u.auth_user_id = auth.uid()') || ')';
    END IF;
    IF r.with_check IS NOT NULL THEN
      v_sql := v_sql || ' WITH CHECK (' || replace(r.with_check, 'u.id = auth.uid()', 'u.auth_user_id = auth.uid()') || ')';
    END IF;
    EXECUTE v_sql;
    v_n := v_n + 1;
  END LOOP;
  RAISE NOTICE '144: rewrote % policies', v_n;

  IF EXISTS (
    SELECT 1 FROM pg_policies
    WHERE coalesce(qual, '') || coalesce(with_check, '') LIKE '%u.id = auth.uid()%'
  ) THEN
    RAISE EXCEPTION '144: a policy still uses u.id = auth.uid()';
  END IF;
END $$;

-- 2. Functions. Each listed text must be found, or the migration stops.
DO $$
DECLARE
  f record;
  v_def text;
  v_new text;
BEGIN
  FOR f IN
    SELECT * FROM (VALUES
      ('_sec_caller_role_in',        'u.id = auth.uid()',                        'u.auth_user_id = auth.uid()'),
      ('project_recurring_jobs_now', 'u.id = auth.uid()',                        'u.auth_user_id = auth.uid()'),
      ('set_job_actual_time',        'u.id = auth.uid()',                        'u.auth_user_id = auth.uid()'),
      ('get_business_teammates',     'u.id = auth.uid()',                        'u.auth_user_id = auth.uid()'),
      ('set_show_pay_in_about_me',   'FROM public.users WHERE id = auth.uid()', 'FROM public.users WHERE auth_user_id = auth.uid()'),
      ('delete_employee_with_auth',  'FROM public.users WHERE id = auth.uid()', 'FROM public.users WHERE auth_user_id = auth.uid()'),
      ('import_maids_start',         'FROM public.users WHERE id = auth.uid()', 'FROM public.users WHERE auth_user_id = auth.uid()'),
      ('import_maids_jobs_batch',    'FROM public.users WHERE id = auth.uid()', 'FROM public.users WHERE auth_user_id = auth.uid()'),
      ('import_maids_finish',        'FROM public.users WHERE id = auth.uid()', 'FROM public.users WHERE auth_user_id = auth.uid()')
    ) AS t(fname, old_txt, new_txt)
  LOOP
    SELECT pg_get_functiondef(p.oid) INTO v_def
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = f.fname;
    IF v_def IS NULL THEN
      RAISE EXCEPTION '144: function % not found', f.fname;
    END IF;
    IF position(f.old_txt IN v_def) = 0 THEN
      RAISE EXCEPTION '144: % does not contain expected text', f.fname;
    END IF;
    v_new := replace(v_def, f.old_txt, f.new_txt);
    EXECUTE v_new;
  END LOOP;
END $$;
