-- 146: Save each morning's schedule so the Day Recap report can compare
-- "how the day was planned" with "what GPS says actually got done".
--
-- Supabase copies that day's jobs (every status, as they stand) once a day,
-- the first time the 15-minute cron runs at or after 6:30 AM business time.
-- Read-only for office roles; nobody edits a snapshot from the app.

CREATE TABLE IF NOT EXISTS public.day_plan_snapshots (
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  plan_date   date NOT NULL,
  taken_at    timestamptz NOT NULL DEFAULT now(),
  jobs        jsonb NOT NULL DEFAULT '[]'::jsonb,
  PRIMARY KEY (business_id, plan_date)
);

ALTER TABLE public.day_plan_snapshots ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS day_plan_snapshots_select ON public.day_plan_snapshots;
CREATE POLICY day_plan_snapshots_select ON public.day_plan_snapshots
  FOR SELECT USING (
    auth_belongs_to_business(business_id)
    AND _sec_caller_role_in(business_id) IN ('owner','admin','manager','dispatcher')
  );

GRANT SELECT ON public.day_plan_snapshots TO authenticated;

CREATE OR REPLACE FUNCTION public.snapshot_day_plans()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  b record;
  local_now timestamp;
  n integer := 0;
BEGIN
  FOR b IN SELECT id, coalesce(nullif(timezone, ''), 'America/New_York') AS tz FROM public.businesses LOOP
    local_now := now() AT TIME ZONE b.tz;
    IF local_now::time < time '06:30' THEN CONTINUE; END IF;
    INSERT INTO public.day_plan_snapshots (business_id, plan_date, jobs)
    SELECT b.id, local_now::date,
           coalesce((SELECT jsonb_agg(to_jsonb(j) ORDER BY j.team, j.time)
                     FROM public.jobs j
                     WHERE j.business_id = b.id AND j.date = local_now::date), '[]'::jsonb)
    ON CONFLICT (business_id, plan_date) DO NOTHING;
    IF FOUND THEN n := n + 1; END IF;
  END LOOP;
  RETURN n;
END;
$$;

REVOKE ALL ON FUNCTION public.snapshot_day_plans() FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
  PERFORM cron.unschedule('snapshot-day-plans') WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'snapshot-day-plans');
  PERFORM cron.schedule('snapshot-day-plans', '*/15 * * * *', 'SELECT public.snapshot_day_plans()');
END $$;
