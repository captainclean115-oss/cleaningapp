-- 159: let read-payment-photo (service role) read what it needs.
--
-- Tom's first real scans (2026-12-24) all came back "Which clean is this
-- for?" with no cleans listed: the Edge Function's reads of clients and
-- jobs were refused (403). This project gives the service role no table
-- grants by default (see 101, 110, 157), and migration 158 didn't add any.
-- Payments reads / writes and the business time zone were refused too,
-- so crew photos would have failed the same way.
--
-- Only the columns the function uses. The browser roles are unchanged.

GRANT SELECT (id, business_id, external_id, first_name, last_name, deleted_at) ON public.clients TO service_role;
GRANT SELECT (id, business_id, client_id, date, time, price, status) ON public.jobs TO service_role;
GRANT SELECT (id, timezone) ON public.businesses TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.payments TO service_role;
