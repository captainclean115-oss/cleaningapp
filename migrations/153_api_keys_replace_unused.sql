-- 153: finish 152 on databases that already had an old, unused api_keys
-- table (production did: columns key_name / created_by_user_id / expires_at,
-- 0 rows, no code using it, loose "any member of the business" policies).
-- 152's CREATE TABLE IF NOT EXISTS skipped it, so penta_api_call /
-- create_api_key could not work. Here: if the old shape is there AND it is
-- empty, drop it (and 152's empty api_key_log that points at it) and create
-- both tables as 152 meant. If the old table has rows, stop and change
-- nothing.

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
              WHERE table_schema = 'public' AND table_name = 'api_keys' AND column_name = 'key_name') THEN
    IF EXISTS (SELECT 1 FROM public.api_keys) THEN
      RAISE EXCEPTION 'Old api_keys table has rows; not replacing it';
    END IF;
    IF to_regclass('public.api_key_log') IS NOT NULL AND EXISTS (SELECT 1 FROM public.api_key_log) THEN
      RAISE EXCEPTION 'api_key_log has rows; not replacing it';
    END IF;
    DROP TABLE IF EXISTS public.api_key_log;
    DROP TABLE public.api_keys;
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.api_keys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  name text NOT NULL,
  key_hash text NOT NULL UNIQUE,
  key_hint text NOT NULL,
  scopes text[] NOT NULL,
  active boolean NOT NULL DEFAULT true,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz,
  revoked_at timestamptz,
  CONSTRAINT api_keys_scopes_ok CHECK (scopes <@ ARRAY['read','jobs','clients','teams']::text[] AND cardinality(scopes) > 0)
);
CREATE INDEX IF NOT EXISTS api_keys_business ON public.api_keys (business_id);

CREATE TABLE IF NOT EXISTS public.api_key_log (
  id bigserial PRIMARY KEY,
  key_id uuid NOT NULL REFERENCES public.api_keys(id) ON DELETE CASCADE,
  business_id uuid NOT NULL,
  at timestamptz NOT NULL DEFAULT now(),
  action text,
  ref text,
  ok boolean NOT NULL,
  error text,
  summary text
);
CREATE INDEX IF NOT EXISTS api_key_log_key_at ON public.api_key_log (key_id, at DESC);
CREATE INDEX IF NOT EXISTS api_key_log_business_at ON public.api_key_log (business_id, at DESC);

ALTER TABLE public.api_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.api_key_log ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.api_keys, public.api_key_log FROM anon, authenticated;
