-- 135_geocode_clients_cron.sql
--
-- Server-side client geocoding. 562 of 938 Manna clients had no map
-- coordinates; the only way to fill them was a phone loop that had to
-- stay open ~30 min. The geocode-clients Edge Function now does it in
-- the background; this migration schedules it.
--
-- Auth for the cron call: a random secret generated here and kept only
-- in Vault. trigger_geocode_clients() sends it as x-cron-secret; the Edge
-- Function asks the database to check it (_verify_geocode_cron_secret),
-- so the value never leaves the database and never needs copying into
-- function settings.

BEGIN;

-- 1. Secret (created once; re-running keeps the existing one).
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM vault.secrets WHERE name = 'geocode_cron_secret') THEN
    PERFORM vault.create_secret(
      encode(extensions.gen_random_bytes(32), 'hex'),
      'geocode_cron_secret',
      'x-cron-secret for the geocode-clients Edge Function (migration 135)'
    );
  END IF;
END $$;

-- 2. Checker, called by the Edge Function with the service-role key.
CREATE OR REPLACE FUNCTION public._verify_geocode_cron_secret(p_secret text)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_secret text;
BEGIN
  IF p_secret IS NULL OR length(p_secret) < 32 THEN
    RETURN false;
  END IF;
  SELECT decrypted_secret INTO v_secret
  FROM vault.decrypted_secrets WHERE name = 'geocode_cron_secret' LIMIT 1;
  RETURN v_secret IS NOT NULL
     AND extensions.digest(v_secret, 'sha256') = extensions.digest(p_secret, 'sha256');
END;
$$;

REVOKE ALL ON FUNCTION public._verify_geocode_cron_secret(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._verify_geocode_cron_secret(text) TO service_role;

-- 3. Trigger, called by pg_cron.
CREATE OR REPLACE FUNCTION public.trigger_geocode_clients()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_secret text;
BEGIN
  -- Nothing to do: don't spin up the function at all.
  IF NOT EXISTS (
    SELECT 1 FROM public.clients
    WHERE lat IS NULL AND deleted_at IS NULL
      AND coalesce(trim(address), '') <> ''
      AND (geocode_status IS NULL OR geocode_status = 'pending')
  ) THEN
    RETURN;
  END IF;

  SELECT decrypted_secret INTO v_secret
  FROM vault.decrypted_secrets WHERE name = 'geocode_cron_secret' LIMIT 1;
  IF v_secret IS NULL THEN
    RAISE WARNING 'trigger_geocode_clients: geocode_cron_secret missing from Vault, skipping';
    RETURN;
  END IF;

  PERFORM net.http_post(
    url     := 'https://wymoezilyjmyibmuqqmr.supabase.co/functions/v1/geocode-clients',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', v_secret),
    body    := '{}'::jsonb,
    timeout_milliseconds := 5000
  );
END;
$$;

REVOKE ALL ON FUNCTION public.trigger_geocode_clients() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.trigger_geocode_clients() TO service_role;

-- 4. Schedule: every 10 minutes (each run works ~2 min, then stops).
DO $$
BEGIN
  PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname = 'geocode-clients-every-10-min';
  PERFORM cron.schedule('geocode-clients-every-10-min', '*/10 * * * *', 'SELECT public.trigger_geocode_clients();');
END $$;

COMMIT;

-- Verify:
--   SELECT jobname, schedule, active FROM cron.job WHERE jobname = 'geocode-clients-every-10-min';
--   SELECT count(*) FROM vault.secrets WHERE name = 'geocode_cron_secret';   -- 1
--   SELECT has_function_privilege('authenticated', 'public.trigger_geocode_clients()', 'EXECUTE');  -- false
--   SELECT has_function_privilege('authenticated', 'public._verify_geocode_cron_secret(text)', 'EXECUTE');  -- false
-- Progress:
--   SELECT geocode_status, count(*) FROM clients WHERE deleted_at IS NULL GROUP BY 1;
