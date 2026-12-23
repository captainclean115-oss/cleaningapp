-- 157: let the server (service role) read and write the texting / GPS
-- connection tables.
--
-- The connect-setup Edge Function (onboarding part 4) reads and saves these
-- rows with the service role, but the service role only ever had
-- TRUNCATE/REFERENCES/TRIGGER on them, so its reads came back empty and
-- Admin showed "Not set up yet." even with RingCentral connected. Every
-- other server path (send-sms, rc-inbox, geotab-call, poll-geotab-clocks)
-- goes through SECURITY DEFINER functions and was not affected.
-- The browser roles stay as migration 156 left them.

GRANT SELECT, INSERT, UPDATE ON public.business_phone_integrations  TO service_role;
GRANT SELECT, INSERT, UPDATE ON public.business_geotab_integrations TO service_role;
