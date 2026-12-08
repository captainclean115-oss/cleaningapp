-- 136_geocode_clients_rpcs.sql
--
-- The geocode-clients Edge Function (migration 135) runs as service_role,
-- which in this project has no table grants on clients or
-- business_offices (only REFERENCES). Instead of granting it the whole
-- clients table, these narrow SECURITY DEFINER functions expose exactly
-- what the geocoder needs. service_role only.

BEGIN;

-- Clients still waiting for coordinates (optionally one business).
CREATE OR REPLACE FUNCTION public.geocode_clients_todo(
  p_business_id uuid,
  p_limit       integer,
  p_exclude     uuid[]
)
RETURNS TABLE (id uuid, business_id uuid, address text, city text, state text, zip_code text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT c.id, c.business_id, c.address, c.city, c.state, c.zip_code
  FROM public.clients c
  WHERE c.lat IS NULL
    AND c.deleted_at IS NULL
    AND coalesce(trim(c.address), '') <> ''
    AND (c.geocode_status IS NULL OR c.geocode_status = 'pending')
    AND (p_business_id IS NULL OR c.business_id = p_business_id)
    AND NOT (c.id = ANY (coalesce(p_exclude, '{}'::uuid[])))
  ORDER BY c.updated_at DESC NULLS LAST
  LIMIT greatest(1, least(coalesce(p_limit, 60), 200));
$$;

CREATE OR REPLACE FUNCTION public.geocode_clients_remaining(p_business_id uuid)
RETURNS integer
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT count(*)::int
  FROM public.clients c
  WHERE c.lat IS NULL
    AND c.deleted_at IS NULL
    AND coalesce(trim(c.address), '') <> ''
    AND (c.geocode_status IS NULL OR c.geocode_status = 'pending')
    AND (p_business_id IS NULL OR c.business_id = p_business_id);
$$;

-- Save one result. Only fills clients that still have no coordinates, so
-- it can never overwrite a location someone already set.
CREATE OR REPLACE FUNCTION public.geocode_client_save(
  p_client_id uuid,
  p_lat       double precision,
  p_lng       double precision,
  p_status    text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF p_status NOT IN ('ok', 'failed') THEN
    RAISE EXCEPTION 'bad status %', p_status;
  END IF;
  IF p_status = 'ok' AND (p_lat IS NULL OR p_lng IS NULL
      OR p_lat NOT BETWEEN -90 AND 90 OR p_lng NOT BETWEEN -180 AND 180) THEN
    RAISE EXCEPTION 'bad coordinates';
  END IF;
  UPDATE public.clients
  SET lat = CASE WHEN p_status = 'ok' THEN p_lat END,
      lng = CASE WHEN p_status = 'ok' THEN p_lng END,
      geocode_status = p_status,
      geocoded_at = now()
  WHERE id = p_client_id AND lat IS NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.geocode_business_offices(p_business_id uuid)
RETURNS TABLE (lat double precision, lng double precision)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT o.lat::double precision, o.lng::double precision
  FROM public.business_offices o
  WHERE o.business_id = p_business_id AND o.lat IS NOT NULL AND o.lng IS NOT NULL;
$$;

REVOKE ALL ON FUNCTION public.geocode_clients_todo(uuid, integer, uuid[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.geocode_clients_remaining(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.geocode_client_save(uuid, double precision, double precision, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.geocode_business_offices(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.geocode_clients_todo(uuid, integer, uuid[]) TO service_role;
GRANT EXECUTE ON FUNCTION public.geocode_clients_remaining(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.geocode_client_save(uuid, double precision, double precision, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.geocode_business_offices(uuid) TO service_role;

COMMIT;
