-- 147: index for the schedule loader (business_id, date, id order).
-- Without it every page of jobs re-sorted the whole table and, with RLS,
-- pages hit the statement timeout (500s on iPhone, 2026-12-18 02:31 UTC).
-- Applied live 2026-12-18 with CONCURRENTLY; page time 666ms -> 38ms.
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_jobs_business_date_id ON public.jobs (business_id, date, id);
