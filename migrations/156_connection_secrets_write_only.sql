-- 156: texting + GPS logins are write-only from the app.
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
