-- 154: tenant isolation fixes: job-application files, applicant uploads, shared SMS login.
--
-- Found by the tenant-isolation probe (tests/live/tenant-isolation-probe.sql):
-- the 'applications' bucket holds applicants' driver's licenses, SSN cards
-- and passports, and its read policy was only `bucket_id = 'applications'`,
-- so ANY signed-in user of ANY business could list and open every file.
-- The upload policy let a signed-out visitor write anywhere in the bucket.
--
-- Files are stored as <business_id>/<application_id>/<field>.<ext>
-- (index.html, the apply form). After this migration:
--   * read:   owner / admin / manager of that business only
--             (the applicant viewer, openApplicantDetail, is manager-only)
--   * upload: signed-out applicant form only, and only into
--             <an existing business id>/<uuid>/<one of the 4 field names>.<ext>
--   * no update / delete for anyone but the service role (unchanged).
--
-- Folder checks compare text, never cast, so a malformed path can't raise.

-- A signed-out visitor can't read public.businesses (row-level security),
-- so the upload check asks this helper. It answers only yes/no for one id.
CREATE OR REPLACE FUNCTION public._application_business_ok(p_folder text)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.businesses b
     WHERE b.id::text = p_folder AND b.deleted_at IS NULL
  );
$$;
REVOKE ALL ON FUNCTION public._application_business_ok(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public._application_business_ok(text) TO anon, authenticated;

DROP POLICY IF EXISTS "Authenticated can read applications bucket fhzllv_0" ON storage.objects;
DROP POLICY IF EXISTS "Anon can upload to applications bucket fhzllv_0" ON storage.objects;
DROP POLICY IF EXISTS applications_select_own_business ON storage.objects;
DROP POLICY IF EXISTS applications_insert_apply_form ON storage.objects;

CREATE POLICY applications_select_own_business ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'applications'
    AND (storage.foldername(name))[1] IN (
      SELECT u.business_id::text
        FROM public.users u
       WHERE u.auth_user_id = auth.uid()
         AND u.deleted_at IS NULL
         AND u.role IN ('owner', 'admin', 'manager')
    )
  );

CREATE POLICY applications_insert_apply_form ON storage.objects
  FOR INSERT TO anon
  WITH CHECK (
    bucket_id = 'applications'
    AND name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/(driver_license_front_url|driver_license_back_url|ssn_card_url|passport_url)\.[a-z0-9]{1,5}$'
    AND public._application_business_ok((storage.foldername(name))[1])
  );

-- The reward-submissions storage policies were written for role PUBLIC and
-- read public.users, which a signed-out visitor has no access to. Postgres
-- checks every policy for the role, so ANY signed-out upload (the apply
-- form) failed with "permission denied for table users" -- the last
-- applicant document saved was on 2026-04-29. They only ever served
-- signed-in users, so scope them to that role.
ALTER POLICY reward_submissions_storage_select ON storage.objects TO authenticated;
ALTER POLICY reward_submissions_storage_insert ON storage.objects TO authenticated;
ALTER POLICY reward_submissions_storage_update ON storage.objects TO authenticated;
ALTER POLICY reward_submissions_storage_delete ON storage.objects TO authenticated;

-- Shared RingCentral fallback removed (found by the edge-function review):
-- credentials {"source":"env"} made send-sms / rc-inbox / rc-mark-read use
-- the platform's RingCentral account, and any owner can write their own
-- integration row. The functions no longer honour it; the database refuses
-- to store it.
ALTER TABLE public.business_phone_integrations
  DROP CONSTRAINT IF EXISTS business_phone_integrations_no_shared_creds;
ALTER TABLE public.business_phone_integrations
  ADD CONSTRAINT business_phone_integrations_no_shared_creds
  CHECK (credentials IS NULL OR NOT (credentials ? 'source'));
