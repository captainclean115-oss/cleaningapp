-- 148: only take the day's plan copy in the morning (6:30-10:00 AM business
-- time). 146 copied any time after 6:30, so a copy taken the first time it ran
-- late in the day was really the end-of-day schedule. Also drops such late
-- copies (taken after 10:00 AM local), so those days fall back to the
-- "schedule as it is now + anything cancelled that day" view.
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
    IF local_now::time < time '06:30' OR local_now::time >= time '10:00' THEN CONTINUE; END IF;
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

DELETE FROM public.day_plan_snapshots s
USING public.businesses b
WHERE b.id = s.business_id
  AND (s.taken_at AT TIME ZONE coalesce(nullif(b.timezone, ''), 'America/New_York'))::time >= time '10:00';
