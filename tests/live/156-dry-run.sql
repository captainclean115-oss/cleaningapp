-- Dry run of migration 156 on the live database, always rolled back.
-- Two made-up businesses (A, B), each with an owner; A has a texting and a
-- GPS login saved. Checks the secrets can't be read or written from the app.
-- Ends in RAISE, so nothing is kept. All emails are @example.invalid.
DO $t$
DECLARE
  ba uuid; bb uuid; oa uuid := gen_random_uuid(); ob uuid := gen_random_uuid(); n int; s text; r jsonb := '{}';
BEGIN
  EXECUTE $mig$-- 156: texting + GPS logins are write-only from the app.
--
-- Before: an owner's browser could SELECT the RingCentral client secret /
-- JWT and the MyGeotab password back out of business_phone_integrations /
-- business_geotab_integrations (RLS kept other businesses out, but the
-- secrets still reached the browser, and the old forms wrote them straight
-- from it). Now the connect-setup Edge Function checks a login with the
-- provider and saves it with the service role; the browser can only read
-- the non-secret columns of its own business's rows (RLS unchanged), and
-- can't write either table at all. send-sms, rc-inbox, geotab-call and
-- poll-geotab-clocks already read credentials with the service role.

REVOKE ALL ON public.business_phone_integrations  FROM anon, authenticated;
REVOKE ALL ON public.business_geotab_integrations FROM anon, authenticated;

GRANT SELECT (id, business_id, provider, phone_number_e164, status, last_used_at, last_error, created_at, updated_at, deleted_at)
  ON public.business_phone_integrations TO authenticated;
GRANT SELECT (id, business_id, server, database, username, status, last_used_at, last_error, created_at, updated_at, deleted_at)
  ON public.business_geotab_integrations TO authenticated;
$mig$;

  INSERT INTO businesses (name, owner_email, plan) VALUES ('CS Probe A', 'cs-a@example.invalid', 'standard') RETURNING id INTO ba;
  INSERT INTO businesses (name, owner_email, plan) VALUES ('CS Probe B', 'cs-b@example.invalid', 'standard') RETURNING id INTO bb;
  INSERT INTO auth.users (id, email, aud, role, raw_user_meta_data) VALUES
    (oa, 'cs-oa@example.invalid', 'authenticated', 'authenticated', '{"is_employee":"true"}'),
    (ob, 'cs-ob@example.invalid', 'authenticated', 'authenticated', '{"is_employee":"true"}');
  INSERT INTO users (business_id, auth_user_id, email, first_name, last_name, role) VALUES
    (ba, oa, 'cs-oa@example.invalid', 'O', 'A', 'owner'), (bb, ob, 'cs-ob@example.invalid', 'O', 'B', 'owner');
  INSERT INTO business_phone_integrations (business_id, provider, phone_number_e164, credentials, status)
    VALUES (ba, 'text_request', '+15550100001', '{"api_key":"made-up-key","dashboard_id":"1"}', 'active');
  INSERT INTO business_geotab_integrations (business_id, database, username, password)
    VALUES (ba, 'probe_db', 'probe@example.invalid', 'made-up-password');

  PERFORM set_config('request.jwt.claims', json_build_object('sub', oa, 'role', 'authenticated')::text, true); SET LOCAL ROLE authenticated;
  SELECT count(*) INTO n FROM business_phone_integrations WHERE business_id = ba; r := r || jsonb_build_object('owner_a_sees_own_phone_row', n);
  SELECT provider INTO s FROM business_phone_integrations WHERE business_id = ba; r := r || jsonb_build_object('owner_a_reads_provider', s);
  SELECT count(*) INTO n FROM business_geotab_integrations WHERE business_id = ba; r := r || jsonb_build_object('owner_a_sees_own_gps_row', n);
  BEGIN SELECT credentials::text INTO s FROM business_phone_integrations WHERE business_id = ba; r := r || jsonb_build_object('owner_a_reads_phone_secret', 'ALLOWED');
  EXCEPTION WHEN OTHERS THEN r := r || jsonb_build_object('owner_a_reads_phone_secret', 'blocked: ' || left(SQLERRM, 60)); END;
  BEGIN SELECT password INTO s FROM business_geotab_integrations WHERE business_id = ba; r := r || jsonb_build_object('owner_a_reads_gps_password', 'ALLOWED');
  EXCEPTION WHEN OTHERS THEN r := r || jsonb_build_object('owner_a_reads_gps_password', 'blocked: ' || left(SQLERRM, 60)); END;
  BEGIN PERFORM * FROM business_phone_integrations; r := r || jsonb_build_object('owner_a_select_star', 'ALLOWED');
  EXCEPTION WHEN OTHERS THEN r := r || jsonb_build_object('owner_a_select_star', 'blocked: ' || left(SQLERRM, 60)); END;
  BEGIN INSERT INTO business_phone_integrations (business_id, provider, phone_number_e164, credentials) VALUES (ba, 'ringcentral', '+15550100002', '{}');
    r := r || jsonb_build_object('owner_a_direct_insert', 'ALLOWED');
  EXCEPTION WHEN OTHERS THEN r := r || jsonb_build_object('owner_a_direct_insert', 'blocked: ' || left(SQLERRM, 60)); END;
  BEGIN UPDATE business_geotab_integrations SET password = 'x' WHERE business_id = ba; r := r || jsonb_build_object('owner_a_direct_update', 'ALLOWED');
  EXCEPTION WHEN OTHERS THEN r := r || jsonb_build_object('owner_a_direct_update', 'blocked: ' || left(SQLERRM, 60)); END;
  SELECT count(*) INTO n FROM get_phone_provider_summary(ba); r := r || jsonb_build_object('owner_a_summary_rpc_rows', n);

  RESET ROLE; PERFORM set_config('request.jwt.claims', json_build_object('sub', ob, 'role', 'authenticated')::text, true); SET LOCAL ROLE authenticated;
  SELECT count(*) INTO n FROM business_phone_integrations WHERE business_id = ba; r := r || jsonb_build_object('owner_b_sees_a_phone_rows', n);
  SELECT count(*) INTO n FROM business_geotab_integrations WHERE business_id = ba; r := r || jsonb_build_object('owner_b_sees_a_gps_rows', n);
  BEGIN PERFORM get_phone_provider_summary(ba); r := r || jsonb_build_object('owner_b_summary_of_a', 'ALLOWED');
  EXCEPTION WHEN OTHERS THEN r := r || jsonb_build_object('owner_b_summary_of_a', 'blocked'); END;

  RESET ROLE; PERFORM set_config('request.jwt.claims', '{}', true); SET LOCAL ROLE anon;
  BEGIN PERFORM 1 FROM business_phone_integrations; r := r || jsonb_build_object('anon_reads', 'ALLOWED');
  EXCEPTION WHEN OTHERS THEN r := r || jsonb_build_object('anon_reads', 'blocked'); END;
  RESET ROLE;
  SELECT count(*) INTO n FROM get_active_phone_integration(ba, 'text_request'); r := r || jsonb_build_object('server_side_lookup_still_works', n);
  RAISE EXCEPTION 'RESULT %', r;
END $t$;
