-- Live function probe. Same rules as tenant-isolation-probe.sql: one
-- transaction that always ends in an error, so nothing is saved.
-- A made-up owner of a different business calls every database function
-- that signed-in users may call, aimed at the target business. Any call
-- that does not refuse is listed under "answered" for review.
DO $probe$
DECLARE
  target uuid := '48532f06-0625-415b-9091-2638bed6506d';
  bid uuid; uid uuid := gen_random_uuid();
  f record; callsql text; res text; argl text;
  answered jsonb := '[]'; refused jsonb := '[]'; total int := 0;
  ids jsonb;
BEGIN
  -- real target ids for functions that take a row id instead of a business id
  SELECT jsonb_build_object(
    'action',   (SELECT id FROM agent_actions WHERE business_id = target LIMIT 1),
    'alert',    (SELECT id FROM agent_alerts WHERE business_id = target LIMIT 1),
    'employee', (SELECT id FROM employees WHERE business_id = target AND deleted_at IS NULL LIMIT 1),
    'job',      (SELECT id FROM jobs WHERE business_id = target LIMIT 1),
    'supp',     (SELECT id FROM contact_suppressions WHERE business_id = target LIMIT 1),
    'apikey',   (SELECT id FROM api_keys WHERE business_id = target LIMIT 1),
    'grok',     (SELECT id FROM grokbot_outbox WHERE business_id = target LIMIT 1)) INTO ids;

  INSERT INTO businesses (name, owner_email, plan) VALUES ('Probe fn', 'probe-fn@example.invalid', 'maids') RETURNING id INTO bid;
  INSERT INTO auth.users (id, email, aud, role, raw_user_meta_data)
    VALUES (uid, 'probe-fn@example.invalid', 'authenticated', 'authenticated', '{"is_employee":"true"}');
  INSERT INTO users (business_id, auth_user_id, email, first_name, last_name, role)
    VALUES (bid, uid, 'probe-fn@example.invalid', 'Probe', 'Owner', 'owner');

  PERFORM set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', uid::text, true);
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);

  FOR f IN
    SELECT p.oid, p.proname, p.proargnames, ARRAY(SELECT unnest(p.proargtypes)) AS types, p.pronargs  -- types: 1-based
      FROM pg_proc p
     WHERE p.pronamespace = 'public'::regnamespace AND p.prosecdef
       AND has_function_privilege('authenticated', p.oid, 'EXECUTE')
       AND pg_get_function_result(p.oid) NOT IN ('trigger', 'event_trigger')
     ORDER BY 2
  LOOP
    argl := '';
    FOR i IN 1 .. f.pronargs LOOP
      argl := argl || CASE WHEN i > 1 THEN ', ' ELSE '' END || CASE
        WHEN f.proargnames[i] = 'p_business_id' OR f.proargnames[i] = 'b_id' THEN quote_literal(target) || '::uuid'
        WHEN f.proargnames[i] = 'p_action_id' THEN quote_nullable(ids ->> 'action') || '::uuid'
        WHEN f.proargnames[i] = 'p_alert_id' THEN quote_nullable(ids ->> 'alert') || '::uuid'
        WHEN f.proargnames[i] = 'p_employee_id' THEN quote_nullable(ids ->> 'employee') || '::uuid'
        WHEN f.proargnames[i] = 'p_job_id' THEN quote_nullable(ids ->> 'job') || '::uuid'
        WHEN f.proargnames[i] = 'p_id' AND f.proname LIKE '%suppression%' THEN quote_nullable(ids ->> 'supp') || '::uuid'
        WHEN f.proargnames[i] = 'p_id' AND f.proname LIKE '%api_key%' THEN quote_nullable(ids ->> 'apikey') || '::uuid'
        WHEN f.proargnames[i] = 'p_id' THEN quote_nullable(ids ->> 'grok') || '::uuid'
        WHEN f.types[i] = 'date'::regtype THEN 'current_date'
        WHEN f.types[i] = 'boolean'::regtype THEN 'true'
        WHEN f.types[i] = 'text'::regtype THEN quote_literal('probe')
        WHEN f.types[i] = 'integer'::regtype THEN '1'
        WHEN f.types[i] = 'text[]'::regtype THEN 'ARRAY[''read'']'
        WHEN f.types[i] = 'jsonb'::regtype THEN '''{}''::jsonb'
        ELSE 'NULL::' || format_type(f.types[i], NULL) END;
    END LOOP;
    callsql := format('SELECT left(coalesce((SELECT to_jsonb(x)::text FROM (SELECT * FROM public.%I(%s)) x LIMIT 1), ''(no rows)''), 200)', f.proname, argl);
    total := total + 1;
    BEGIN
      EXECUTE 'SET LOCAL ROLE authenticated';
      EXECUTE callsql INTO res;
      EXECUTE 'RESET ROLE';
      answered := answered || jsonb_build_object('fn', f.proname, 'result', res);
      RAISE EXCEPTION USING ERRCODE = 'U0001';  -- undo whatever the call did
    EXCEPTION WHEN SQLSTATE 'U0001' THEN NULL;
      WHEN OTHERS THEN refused := refused || jsonb_build_object('fn', f.proname, 'why', left(SQLERRM, 90));
    END;
    EXECUTE 'RESET ROLE';
  END LOOP;

  RAISE EXCEPTION 'REPORT %', jsonb_build_object('functions', total, 'refused', refused, 'answered', answered);
END $probe$;
