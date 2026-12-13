-- 142_pref_breaks_count_after_completion.sql
--
-- Tom 2026-12-13: a preference break only counts against the client's
-- health score once the cleaning has actually happened, and only if the
-- cleaning was STILL off her preferences when it happened. A move today
-- that gets moved back tomorrow never counts. And once counted, it counts
-- forever (no 90-day window).
--
-- So the scorer no longer reads raw schedule_pref_breaks rows. It reads
-- this function, which for each cleaning + kind (team / time / day):
--   * takes the latest decision logged (okayed or not),
--   * keeps it only if the cleaning is done (its day is over in the
--     business's timezone, or status = 'completed') and not cancelled,
--   * and only if the cleaning's FINAL team / start time / day still
--     breaks her saved preference.

-- Preferred time window -> [start, end] in minutes after midnight.
-- Same buckets the app uses (PentaMoveGuard.timeWindow).
CREATE OR REPLACE FUNCTION public.pref_window_bounds(p text)
RETURNS int[] LANGUAGE sql IMMUTABLE SET search_path = public, pg_temp AS $$
  SELECT CASE
    WHEN p IS NULL OR p = '' OR p = 'anytime' THEN NULL
    WHEN p = 'morning'   THEN ARRAY[0, 720]
    WHEN p = 'afternoon' THEN ARRAY[720, 1440]
    WHEN p = 'evening'   THEN ARRAY[960, 1440]
    WHEN p = 'before_10' THEN ARRAY[0, 600]
    WHEN p = 'before_12' THEN ARRAY[0, 720]
    WHEN p = 'after_12'  THEN ARRAY[720, 1440]
    WHEN p = 'after_2'   THEN ARRAY[840, 1440]
    WHEN p = '9_to_12'   THEN ARRAY[540, 720]
    WHEN p = '10_to_1'   THEN ARRAY[600, 780]
    WHEN p = '12_to_3'   THEN ARRAY[720, 900]
    WHEN p = '1_to_4'    THEN ARRAY[780, 960]
    WHEN p ~ '^\d{1,2}:\d{2}-\d{1,2}:\d{2}$' THEN ARRAY[
      split_part(split_part(p, '-', 1), ':', 1)::int * 60 + split_part(split_part(p, '-', 1), ':', 2)::int,
      split_part(split_part(p, '-', 2), ':', 1)::int * 60 + split_part(split_part(p, '-', 2), ':', 2)::int]
    ELSE NULL END;
$$;

DROP FUNCTION IF EXISTS public.list_schedule_breaks_for_scoring(uuid, timestamptz);

CREATE OR REPLACE FUNCTION public.list_schedule_breaks_for_scoring(p_business_id uuid)
RETURNS TABLE(client_id uuid, job_id text, job_date date, kind text, hard boolean, okayed boolean, source text, created_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  WITH latest AS (
    SELECT DISTINCT ON (b.job_id, b.kind) b.*
      FROM public.schedule_pref_breaks b
     WHERE b.business_id = p_business_id AND b.job_id IS NOT NULL
     ORDER BY b.job_id, b.kind, b.created_at DESC
  ), today AS (
    SELECT (now() AT TIME ZONE coalesce(nullif(bz.timezone, ''), 'America/New_York'))::date AS d
      FROM public.businesses bz WHERE bz.id = p_business_id
  )
  SELECT l.client_id, l.job_id, j.date, l.kind, l.hard, l.okayed, l.source, l.created_at
    FROM latest l
    JOIN public.jobs j    ON j.id::text = l.job_id AND j.business_id = l.business_id
    JOIN public.clients c ON c.id = l.client_id
    LEFT JOIN public.teams t ON t.id = c.preferred_team_id
    CROSS JOIN today
   WHERE j.cancelled_at IS NULL
     AND (j.date < today.d OR j.status = 'completed')
     AND CASE l.kind
       WHEN 'team' THEN t.name IS NOT NULL AND j.team IS DISTINCT FROM t.name
       WHEN 'day'  THEN coalesce(c.preferred_day, '') <> ''
                    AND position(to_char(j.date, 'dy') IN lower(c.preferred_day)) = 0
       WHEN 'time' THEN NOT coalesce(j.flexible, false)
                    AND public.pref_window_bounds(c.preferred_time_window) IS NOT NULL
                    AND j.time ~ '^\d{1,2}:\d{2}'
                    AND ( (split_part(j.time, ':', 1)::int * 60 + split_part(j.time, ':', 2)::int)
                            < (public.pref_window_bounds(c.preferred_time_window))[1]
                       OR (split_part(j.time, ':', 1)::int * 60 + split_part(j.time, ':', 2)::int)
                            > (public.pref_window_bounds(c.preferred_time_window))[2] )
       ELSE false END;
$$;

REVOKE ALL ON FUNCTION public.list_schedule_breaks_for_scoring(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.list_schedule_breaks_for_scoring(uuid) TO service_role;
