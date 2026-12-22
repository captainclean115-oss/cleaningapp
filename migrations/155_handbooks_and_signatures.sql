-- 155: Per-business employee handbook + signatures saved in the database.
--
-- Before this, every business saw the same built-in handbook text and a
-- signature was kept only in the employee's own browser (localStorage), so
-- the office could not see it and it vanished if the phone was cleared.
--
-- handbooks            one row per published version (per language). The
--                      owner/admin/manager publishes; publishing a new
--                      version retires the old one, so everyone signs again.
-- handbook_signatures  append-only. Written only by sign_handbook(), which
--                      takes the employee from the login (auth.uid()), the
--                      time from the server and a fingerprint of the exact
--                      text signed. Nobody can edit or delete a signature.
-- Storage bucket "handbooks" (private): <business_id>/<uuid>.pdf, the
--                      original file the owner uploaded.

CREATE TABLE IF NOT EXISTS public.handbooks (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id    uuid NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  language       text NOT NULL DEFAULT 'en' CHECK (language IN ('en','es','pt','cv')),
  version        integer NOT NULL CHECK (version >= 1),
  title          text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  body           text NOT NULL CHECK (length(body) BETWEEN 1 AND 400000),
  file_path      text CHECK (file_path IS NULL OR file_path ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.pdf$'),
  content_sha256 text NOT NULL,
  published_at   timestamptz NOT NULL DEFAULT now(),
  published_by   uuid REFERENCES public.users(id),
  retired_at     timestamptz,
  UNIQUE (business_id, language, version)
);
CREATE UNIQUE INDEX IF NOT EXISTS handbooks_one_current
  ON public.handbooks (business_id, language) WHERE retired_at IS NULL;

CREATE TABLE IF NOT EXISTS public.handbook_signatures (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id       uuid NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  employee_id       uuid NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
  handbook_id       uuid REFERENCES public.handbooks(id) ON DELETE RESTRICT,
  builtin_version   text,           -- set when the built-in handbook was signed (no handbook row)
  language          text NOT NULL DEFAULT 'en',
  typed_name        text NOT NULL CHECK (length(btrim(typed_name)) BETWEEN 2 AND 120),
  content_sha256    text,
  signed_at         timestamptz NOT NULL DEFAULT now(),
  device_signed_at  timestamptz,    -- earlier signature found on the phone, copied up
  user_agent        text,
  CHECK ((handbook_id IS NULL) <> (builtin_version IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS handbook_signatures_once
  ON public.handbook_signatures (employee_id, handbook_id) WHERE handbook_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS handbook_signatures_builtin_once
  ON public.handbook_signatures (employee_id, builtin_version) WHERE builtin_version IS NOT NULL;
CREATE INDEX IF NOT EXISTS handbook_signatures_business ON public.handbook_signatures (business_id, signed_at DESC);

ALTER TABLE public.handbooks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.handbook_signatures ENABLE ROW LEVEL SECURITY;

-- Anyone in the business (crew included) can read their business's handbooks.
DROP POLICY IF EXISTS handbooks_select ON public.handbooks;
CREATE POLICY handbooks_select ON public.handbooks FOR SELECT TO authenticated
  USING (public._sec_caller_role_in(business_id) IS NOT NULL);
-- No direct writes: publish_handbook() only.

-- Office sees every signature in its business; an employee sees their own.
DROP POLICY IF EXISTS handbook_signatures_select ON public.handbook_signatures;
CREATE POLICY handbook_signatures_select ON public.handbook_signatures FOR SELECT TO authenticated
  USING (
    public._sec_caller_role_in(business_id) IN ('owner','admin','manager')
    OR employee_id IN (SELECT e.id FROM public.employees e
                       WHERE e.auth_user_id = auth.uid() AND e.business_id = handbook_signatures.business_id AND e.deleted_at IS NULL)
  );
-- No direct writes: sign_handbook() only. No update, no delete.

REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.handbooks, public.handbook_signatures FROM anon, authenticated;
GRANT SELECT ON public.handbooks, public.handbook_signatures TO authenticated;

-- Publish a new handbook version for the caller's business.
CREATE OR REPLACE FUNCTION public.publish_handbook(
  p_business_id uuid, p_title text, p_body text, p_language text DEFAULT 'en', p_file_path text DEFAULT NULL)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_role text := public._sec_caller_role_in(p_business_id);
  v_user uuid;
  v_ver  integer;
  v_id   uuid;
BEGIN
  IF v_role IS NULL OR v_role NOT IN ('owner','admin','manager') THEN
    RAISE EXCEPTION 'Only an owner or manager can publish the handbook' USING ERRCODE = '42501';
  END IF;
  IF p_language NOT IN ('en','es','pt','cv') THEN RAISE EXCEPTION 'Unknown language'; END IF;
  IF p_file_path IS NOT NULL AND split_part(p_file_path, '/', 1) <> p_business_id::text THEN
    RAISE EXCEPTION 'File belongs to another business' USING ERRCODE = '42501';
  END IF;
  SELECT id INTO v_user FROM public.users WHERE auth_user_id = auth.uid() AND business_id = p_business_id AND deleted_at IS NULL LIMIT 1;
  PERFORM pg_advisory_xact_lock(hashtextextended('handbook:' || p_business_id || ':' || p_language, 0));
  SELECT COALESCE(max(version), 0) + 1 INTO v_ver FROM public.handbooks WHERE business_id = p_business_id AND language = p_language;
  UPDATE public.handbooks SET retired_at = now()
   WHERE business_id = p_business_id AND language = p_language AND retired_at IS NULL;
  INSERT INTO public.handbooks (business_id, language, version, title, body, file_path, content_sha256, published_by)
  VALUES (p_business_id, p_language, v_ver, btrim(p_title), p_body, p_file_path,
          encode(sha256(convert_to(btrim(p_title) || E'\n' || p_body, 'UTF8')), 'hex'), v_user)
  RETURNING id INTO v_id;
  RETURN v_id;
END $$;

-- Go back to the built-in handbook (retires the current version).
CREATE OR REPLACE FUNCTION public.retire_handbook(p_business_id uuid, p_language text DEFAULT 'en')
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  IF COALESCE(public._sec_caller_role_in(p_business_id), '') NOT IN ('owner','admin','manager') THEN
    RAISE EXCEPTION 'Only an owner or manager can change the handbook' USING ERRCODE = '42501';
  END IF;
  UPDATE public.handbooks SET retired_at = now()
   WHERE business_id = p_business_id AND language = p_language AND retired_at IS NULL;
END $$;

-- The signed-in employee signs. Employee, business, time and fingerprint
-- all come from the server, never from the browser.
--   p_handbook_id   the published version shown, or NULL for the built-in one
--   p_builtin       built-in version label, only when p_handbook_id is NULL
--   p_builtin_sha   fingerprint of the built-in text shown (the server has no copy)
--   p_device_signed_at  an earlier signature found on this phone (copied up once)
CREATE OR REPLACE FUNCTION public.sign_handbook(
  p_handbook_id uuid, p_typed_name text, p_language text DEFAULT 'en',
  p_builtin text DEFAULT NULL, p_builtin_sha text DEFAULT NULL,
  p_device_signed_at timestamptz DEFAULT NULL, p_user_agent text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_emp  public.employees%ROWTYPE;
  v_hb   public.handbooks%ROWTYPE;
  v_id   uuid;
  v_name text := btrim(COALESCE(p_typed_name, ''));
BEGIN
  SELECT e.* INTO v_emp FROM public.employees e
   WHERE e.auth_user_id = auth.uid() AND e.deleted_at IS NULL LIMIT 1;
  IF v_emp.id IS NULL THEN RAISE EXCEPTION 'Sign in as an employee to sign' USING ERRCODE = '42501'; END IF;
  IF length(v_name) < 2 OR length(v_name) > 120 THEN RAISE EXCEPTION 'Type your full name to sign'; END IF;
  IF p_device_signed_at IS NOT NULL AND (p_device_signed_at > now() OR p_device_signed_at < now() - interval '5 years') THEN
    p_device_signed_at := NULL;
  END IF;

  IF p_handbook_id IS NOT NULL THEN
    SELECT * INTO v_hb FROM public.handbooks WHERE id = p_handbook_id;
    IF v_hb.id IS NULL OR v_hb.business_id <> v_emp.business_id THEN
      RAISE EXCEPTION 'Handbook not found' USING ERRCODE = '42501';
    END IF;
    IF v_hb.retired_at IS NOT NULL THEN RAISE EXCEPTION 'A newer handbook was published. Reload and read the new one.'; END IF;
    INSERT INTO public.handbook_signatures (business_id, employee_id, handbook_id, language, typed_name, content_sha256, user_agent)
    VALUES (v_emp.business_id, v_emp.id, v_hb.id, v_hb.language, v_name, v_hb.content_sha256, left(p_user_agent, 300))
    ON CONFLICT (employee_id, handbook_id) WHERE handbook_id IS NOT NULL DO NOTHING
    RETURNING id INTO v_id;
  ELSE
    IF p_builtin IS NULL OR p_builtin !~ '^builtin-[a-z0-9.\-]{1,40}$' THEN RAISE EXCEPTION 'Unknown handbook'; END IF;
    IF EXISTS (SELECT 1 FROM public.handbooks WHERE business_id = v_emp.business_id AND language = COALESCE(p_language,'en') AND retired_at IS NULL) THEN
      RAISE EXCEPTION 'Your company published its own handbook. Reload and read it.';
    END IF;
    INSERT INTO public.handbook_signatures (business_id, employee_id, builtin_version, language, typed_name, content_sha256, device_signed_at, user_agent)
    VALUES (v_emp.business_id, v_emp.id, p_builtin, COALESCE(p_language,'en'), v_name,
            CASE WHEN p_builtin_sha ~ '^[0-9a-f]{64}$' THEN p_builtin_sha END, p_device_signed_at, left(p_user_agent, 300))
    ON CONFLICT (employee_id, builtin_version) WHERE builtin_version IS NOT NULL DO NOTHING
    RETURNING id INTO v_id;
  END IF;

  RETURN jsonb_build_object('ok', true, 'already_signed', v_id IS NULL);
END $$;

REVOKE ALL ON FUNCTION public.publish_handbook(uuid, text, text, text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.retire_handbook(uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.sign_handbook(uuid, text, text, text, text, timestamptz, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.publish_handbook(uuid, text, text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.retire_handbook(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.sign_handbook(uuid, text, text, text, text, timestamptz, text) TO authenticated;

-- Storage: original handbook PDFs.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('handbooks', 'handbooks', false, 20971520, ARRAY['application/pdf'])
ON CONFLICT (id) DO NOTHING;

-- Folder names are compared as text (never cast), like migration 154, so a
-- non-uuid folder in another bucket can never make a storage query fail.
DROP POLICY IF EXISTS handbooks_storage_select ON storage.objects;
CREATE POLICY handbooks_storage_select ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'handbooks'
         AND (storage.foldername(name))[1] IN (
           SELECT u.business_id::text FROM public.users u
            WHERE u.auth_user_id = auth.uid() AND u.deleted_at IS NULL));
DROP POLICY IF EXISTS handbooks_storage_insert ON storage.objects;
CREATE POLICY handbooks_storage_insert ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'handbooks'
              AND name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.pdf$'
              AND (storage.foldername(name))[1] IN (
                SELECT u.business_id::text FROM public.users u
                 WHERE u.auth_user_id = auth.uid() AND u.deleted_at IS NULL
                   AND u.role IN ('owner','admin','manager')));
