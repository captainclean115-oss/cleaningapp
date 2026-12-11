-- 139 -- penta-agents helpers.
--   agent_business_name()          service_role cannot read businesses directly.
--   agent_verify_internal_secret() shared secret (in Vault) for cron / webhook /
--                                  test calls to penta-agents (x-agents-secret).

CREATE OR REPLACE FUNCTION public.agent_business_name(p_business_id uuid)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT name FROM businesses WHERE id = p_business_id;
$$;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM vault.secrets WHERE name = 'penta_agents_internal_secret') THEN
    PERFORM vault.create_secret(encode(gen_random_bytes(32), 'hex'), 'penta_agents_internal_secret',
      'Shared secret for cron/webhook calls to the penta-agents Edge Function (x-agents-secret header)');
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.agent_verify_internal_secret(p_secret text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT coalesce(length(p_secret) >= 32 AND p_secret = (
    SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'penta_agents_internal_secret'), false);
$$;

REVOKE ALL ON FUNCTION public.agent_business_name(uuid), public.agent_verify_internal_secret(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.agent_business_name(uuid), public.agent_verify_internal_secret(text) TO service_role;
