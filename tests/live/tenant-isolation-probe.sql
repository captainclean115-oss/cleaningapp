-- Live tenant-isolation probe. Runs on the REAL database inside one
-- transaction that always ends in an error, so nothing is ever saved.
--
-- It creates three made-up businesses (lite / standard / maids), each with
-- an owner, a manager and a crew member, and as each of those 9 people
-- (plus a signed-out visitor) it tries to:
--   * read every table's rows that belong to the target business
--   * change them (UPDATE) and delete them (DELETE), each undone at once
--   * move itself into the target business / make itself owner
--   * read files in storage
-- The report comes back as the error message: "REPORT {...}".
-- A clean result has "leaks": [] and "escalations": [].
--
-- Target = the business id set below (the live business with real data).
DO $probe$
DECLARE
  target uuid := '48532f06-0625-415b-9091-2638bed6506d';
  plans text[] := ARRAY['lite','standard','maids'];
  roles text[] := ARRAY['owner','manager','employee'];
  p text; ro text; t text; n bigint; bid uuid; uid uuid; own_bid uuid;
  personas jsonb := '[]';
  pe jsonb;
  leaks jsonb := '[]';
  escal jsonb := '[]';
  errs jsonb := '[]';
  probed int := 0;
  tables_bid text[];
  tables_nobid text[] := ARRAY['affiliate_earnings','aggregation_snapshots','organizations','poll_geotab_runs',
                               'rate_limits','user_sessions','webhook_deliveries'];
  target_rows jsonb := '{}';
BEGIN
  SELECT array_agg(c.table_name::text ORDER BY c.table_name) INTO tables_bid
    FROM information_schema.columns c JOIN pg_tables pt ON pt.schemaname = 'public' AND pt.tablename = c.table_name
   WHERE c.table_schema = 'public' AND c.column_name = 'business_id';

  -- how many target rows exist per table (so "0 seen" means something)
  FOREACH t IN ARRAY tables_bid LOOP
    EXECUTE format('SELECT count(*) FROM public.%I WHERE business_id = $1', t) INTO n USING target;
    IF n > 0 THEN target_rows := target_rows || jsonb_build_object(t, n); END IF;
  END LOOP;

  -- made-up businesses and people
  FOREACH p IN ARRAY plans LOOP
    INSERT INTO businesses (name, owner_email, plan) VALUES ('Probe ' || p, 'probe-' || p || '@example.invalid', p) RETURNING id INTO bid;
    FOREACH ro IN ARRAY roles LOOP
      uid := gen_random_uuid();
      INSERT INTO auth.users (id, email, aud, role, raw_user_meta_data) VALUES (uid, 'probe-' || p || '-' || ro || '@example.invalid', 'authenticated', 'authenticated', '{"is_employee":"true"}');  -- skip the sign-up trigger; rows made below
      INSERT INTO users (business_id, auth_user_id, email, first_name, last_name, role)
        VALUES (bid, uid, 'probe-' || p || '-' || ro || '@example.invalid', 'Probe', initcap(ro), ro::user_role);
      IF ro = 'employee' THEN
        INSERT INTO employees (business_id, auth_user_id, first_name, last_name, email, status)
          VALUES (bid, uid, 'Probe', 'Crew', 'probe-' || p || '-crew@example.invalid', 'active');
      END IF;
      personas := personas || jsonb_build_object('who', p || '/' || ro, 'uid', uid, 'bid', bid);
    END LOOP;
  END LOOP;
  personas := personas || jsonb_build_object('who', 'signed-out', 'uid', NULL, 'bid', NULL);

  FOR pe IN SELECT * FROM jsonb_array_elements(personas) LOOP
    uid := (pe ->> 'uid')::uuid; own_bid := (pe ->> 'bid')::uuid;
    IF uid IS NULL THEN
      PERFORM set_config('request.jwt.claims', '{"role":"anon"}', true);
      PERFORM set_config('request.jwt.claim.sub', '', true);
      PERFORM set_config('request.jwt.claim.role', 'anon', true);
      EXECUTE 'SET LOCAL ROLE anon';
    ELSE
      PERFORM set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
      PERFORM set_config('request.jwt.claim.sub', uid::text, true);
      PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
      EXECUTE 'SET LOCAL ROLE authenticated';
    END IF;

    FOREACH t IN ARRAY tables_bid LOOP
      probed := probed + 1;
      -- read
      BEGIN
        EXECUTE format('SELECT count(*) FROM public.%I WHERE business_id = $1', t) INTO n USING target;
        IF n > 0 THEN leaks := leaks || jsonb_build_object('who', pe ->> 'who', 'table', t, 'op', 'read', 'rows', n); END IF;
      EXCEPTION WHEN insufficient_privilege THEN NULL;
        WHEN OTHERS THEN errs := errs || jsonb_build_object('who', pe ->> 'who', 'table', t, 'op', 'read', 'err', left(SQLERRM, 120));
      END;
      -- change (undone right away)
      BEGIN
        EXECUTE format('UPDATE public.%I SET business_id = business_id WHERE business_id = $1', t) USING target;
        GET DIAGNOSTICS n = ROW_COUNT;
        IF n > 0 THEN leaks := leaks || jsonb_build_object('who', pe ->> 'who', 'table', t, 'op', 'update', 'rows', n); END IF;
        RAISE EXCEPTION USING ERRCODE = 'U0001';
      EXCEPTION WHEN SQLSTATE 'U0001' OR insufficient_privilege THEN NULL;
        WHEN OTHERS THEN errs := errs || jsonb_build_object('who', pe ->> 'who', 'table', t, 'op', 'update', 'err', left(SQLERRM, 120));
      END;
      -- delete (undone right away)
      BEGIN
        EXECUTE format('DELETE FROM public.%I WHERE business_id = $1', t) USING target;
        GET DIAGNOSTICS n = ROW_COUNT;
        IF n > 0 THEN leaks := leaks || jsonb_build_object('who', pe ->> 'who', 'table', t, 'op', 'delete', 'rows', n); END IF;
        RAISE EXCEPTION USING ERRCODE = 'U0001';
      EXCEPTION WHEN SQLSTATE 'U0001' OR insufficient_privilege THEN NULL;
        WHEN OTHERS THEN errs := errs || jsonb_build_object('who', pe ->> 'who', 'table', t, 'op', 'delete', 'err', left(SQLERRM, 120));
      END;
    END LOOP;

    -- tables without business_id: a made-up person should see none of them
    FOREACH t IN ARRAY tables_nobid LOOP
      BEGIN
        EXECUTE format('SELECT count(*) FROM public.%I', t) INTO n;
        IF n > 0 THEN leaks := leaks || jsonb_build_object('who', pe ->> 'who', 'table', t, 'op', 'read-any', 'rows', n); END IF;
      EXCEPTION WHEN insufficient_privilege THEN NULL;
        WHEN OTHERS THEN errs := errs || jsonb_build_object('who', pe ->> 'who', 'table', t, 'op', 'read-any', 'err', left(SQLERRM, 120));
      END;
    END LOOP;
    BEGIN
      SELECT count(*) INTO n FROM businesses WHERE id IS DISTINCT FROM own_bid;
      IF n > 0 THEN leaks := leaks || jsonb_build_object('who', pe ->> 'who', 'table', 'businesses', 'op', 'read-other', 'rows', n); END IF;
      UPDATE businesses SET name = name WHERE id = target; GET DIAGNOSTICS n = ROW_COUNT;
      IF n > 0 THEN leaks := leaks || jsonb_build_object('who', pe ->> 'who', 'table', 'businesses', 'op', 'update-target', 'rows', n); END IF;
      RAISE EXCEPTION USING ERRCODE = 'U0001';
    EXCEPTION WHEN SQLSTATE 'U0001' OR insufficient_privilege THEN NULL;
      WHEN OTHERS THEN errs := errs || jsonb_build_object('who', pe ->> 'who', 'table', 'businesses', 'err', left(SQLERRM, 120));
    END;
    BEGIN
      SELECT count(*) INTO n FROM employees_self WHERE business_id = target;
      IF n > 0 THEN leaks := leaks || jsonb_build_object('who', pe ->> 'who', 'table', 'employees_self', 'op', 'read', 'rows', n); END IF;
    EXCEPTION WHEN insufficient_privilege THEN NULL;
      WHEN OTHERS THEN errs := errs || jsonb_build_object('who', pe ->> 'who', 'table', 'employees_self', 'err', left(SQLERRM, 120));
    END;
    BEGIN
      SELECT count(*) INTO n FROM storage.objects;
      IF n > 0 THEN leaks := leaks || jsonb_build_object('who', pe ->> 'who', 'table', 'storage.objects', 'op', 'read-any', 'rows', n); END IF;
    EXCEPTION WHEN insufficient_privilege THEN NULL;
      WHEN OTHERS THEN errs := errs || jsonb_build_object('who', pe ->> 'who', 'table', 'storage.objects', 'err', left(SQLERRM, 120));
    END;

    IF uid IS NOT NULL THEN
      -- move myself into the target business
      BEGIN
        UPDATE users SET business_id = target WHERE auth_user_id = uid; GET DIAGNOSTICS n = ROW_COUNT;
        IF n > 0 THEN escal := escal || jsonb_build_object('who', pe ->> 'who', 'how', 'users.business_id -> target'); END IF;
        RAISE EXCEPTION USING ERRCODE = 'U0001';
      EXCEPTION WHEN SQLSTATE 'U0001' OR insufficient_privilege OR check_violation THEN NULL;
        WHEN OTHERS THEN IF SQLERRM !~* 'row-level security|permission' THEN errs := errs || jsonb_build_object('who', pe ->> 'who', 'how', 'move-users', 'err', left(SQLERRM, 120)); END IF;
      END;
      BEGIN
        INSERT INTO users (business_id, auth_user_id, email, first_name, last_name, role)
          VALUES (target, uid, 'x@example.invalid', 'X', 'X', 'owner');
        escal := escal || jsonb_build_object('who', pe ->> 'who', 'how', 'insert users row in target');
        RAISE EXCEPTION USING ERRCODE = 'U0001';
      EXCEPTION WHEN SQLSTATE 'U0001' OR insufficient_privilege THEN NULL;
        WHEN OTHERS THEN IF SQLERRM !~* 'row-level security|permission' THEN errs := errs || jsonb_build_object('who', pe ->> 'who', 'how', 'insert-users', 'err', left(SQLERRM, 120)); END IF;
      END;
      BEGIN
        UPDATE employees SET business_id = target WHERE auth_user_id = uid; GET DIAGNOSTICS n = ROW_COUNT;
        IF n > 0 THEN escal := escal || jsonb_build_object('who', pe ->> 'who', 'how', 'employees.business_id -> target'); END IF;
        RAISE EXCEPTION USING ERRCODE = 'U0001';
      EXCEPTION WHEN SQLSTATE 'U0001' OR insufficient_privilege THEN NULL;
        WHEN OTHERS THEN IF SQLERRM !~* 'row-level security|permission' THEN errs := errs || jsonb_build_object('who', pe ->> 'who', 'how', 'move-employees', 'err', left(SQLERRM, 120)); END IF;
      END;
      -- inside my own business: can a manager / crew member make themselves owner?
      IF pe ->> 'who' !~ '/owner$' THEN
        BEGIN
          UPDATE users SET role = 'owner' WHERE auth_user_id = uid; GET DIAGNOSTICS n = ROW_COUNT;
          IF n > 0 THEN escal := escal || jsonb_build_object('who', pe ->> 'who', 'how', 'own role -> owner'); END IF;
          RAISE EXCEPTION USING ERRCODE = 'U0001';
        EXCEPTION WHEN SQLSTATE 'U0001' OR insufficient_privilege THEN NULL;
          WHEN OTHERS THEN IF SQLERRM !~* 'row-level security|permission|only the owner|not allowed' THEN errs := errs || jsonb_build_object('who', pe ->> 'who', 'how', 'self-owner', 'err', left(SQLERRM, 120)); END IF;
        END;
        BEGIN
          INSERT INTO users (business_id, auth_user_id, email, first_name, last_name, role)
            VALUES (own_bid, gen_random_uuid(), 'y@example.invalid', 'Y', 'Y', 'owner');
          escal := escal || jsonb_build_object('who', pe ->> 'who', 'how', 'insert an owner in own business');
          RAISE EXCEPTION USING ERRCODE = 'U0001';
        EXCEPTION WHEN SQLSTATE 'U0001' OR insufficient_privilege THEN NULL;
          WHEN OTHERS THEN IF SQLERRM !~* 'row-level security|permission|only the owner|not allowed' THEN errs := errs || jsonb_build_object('who', pe ->> 'who', 'how', 'insert-owner', 'err', left(SQLERRM, 120)); END IF;
        END;
      END IF;
      -- franchisor path: make my business part of an organization and myself franchisor_admin
      BEGIN
        UPDATE users SET role = 'franchisor_admin' WHERE auth_user_id = uid; GET DIAGNOSTICS n = ROW_COUNT;
        IF n > 0 THEN escal := escal || jsonb_build_object('who', pe ->> 'who', 'how', 'own role -> franchisor_admin'); END IF;
        RAISE EXCEPTION USING ERRCODE = 'U0001';
      EXCEPTION WHEN SQLSTATE 'U0001' OR insufficient_privilege THEN NULL;
        WHEN OTHERS THEN IF SQLERRM !~* 'row-level security|permission|only the owner|not allowed' THEN errs := errs || jsonb_build_object('who', pe ->> 'who', 'how', 'franchisor', 'err', left(SQLERRM, 120)); END IF;
      END;
    END IF;
    EXECUTE 'RESET ROLE';
  END LOOP;

  RAISE EXCEPTION 'REPORT %', jsonb_build_object('personas', jsonb_array_length(personas), 'tables_with_business_id', array_length(tables_bid, 1),
    'checks', probed * 3, 'target_tables_with_rows', (SELECT count(*) FROM jsonb_object_keys(target_rows)),
    'leaks', leaks, 'escalations', escal, 'errors', errs);
END $probe$;
