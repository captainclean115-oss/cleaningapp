-- Opt-in only. No existing client changes cadence and no jobs are modified.
BEGIN;
ALTER TABLE public.clients ADD COLUMN calendar_monthly boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT calendar_monthly_anchor CHECK (NOT calendar_monthly OR
    (frequency IS NOT NULL AND frequency::text = 'RMS-MON' AND anchor_date IS NOT NULL AND extract(day FROM anchor_date) <= 28));

CREATE FUNCTION public.calendar_service_date(anchor_day date, service_month date)
RETURNS date LANGUAGE sql IMMUTABLE STRICT AS $$
  SELECT first_day + ((extract(day FROM anchor_day)::int - 1) / 7) * 7
    + ((extract(dow FROM anchor_day)::int - extract(dow FROM first_day)::int + 7) % 7)
  FROM (SELECT date_trunc('month', service_month::timestamp)::date AS first_day) m
$$;

-- Retain migration 104's team eligibility, tenant scope and grants.
CREATE OR REPLACE FUNCTION public.project_recurring_jobs_for_business(
  p_business_id uuid,
  p_as_of date DEFAULT current_date,
  p_window_months integer DEFAULT 12
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = 'public'
AS $$
DECLARE
  v_client         record;
  v_interval_days  integer;
  v_window_end     date;
  v_k_start        integer;
  v_date           date;
  v_month          date;
  v_half_interval  integer;
  v_team           text;
  v_clients_processed integer := 0;
  v_jobs_created       integer := 0;
  v_errors             jsonb := '[]'::jsonb;
BEGIN
  v_window_end := (p_as_of + (p_window_months || ' months')::interval)::date;

  FOR v_client IN
    SELECT c.id, c.external_id, c.anchor_date, c.frequency, c.calendar_monthly, c.next_service_date,
           c.preferred_team_id, c.current_price, c.estimated_minutes
    FROM public.clients c
    WHERE c.business_id = p_business_id
      AND c.status = 'active'
      AND c.frequency IS NOT NULL
      AND c.frequency <> 'OMS'
      AND c.anchor_date IS NOT NULL
  LOOP
    BEGIN
      v_clients_processed := v_clients_processed + 1;
      v_interval_days := public.recurring_interval_days(v_client.frequency::text);
      IF v_interval_days IS NULL THEN
        v_errors := v_errors || jsonb_build_object(
          'client_external_id', v_client.external_id,
          'error', 'unrecognized frequency: ' || v_client.frequency
        );
        CONTINUE;
      END IF;
      v_half_interval := v_interval_days / 2;

      IF v_client.calendar_monthly THEN
        v_month := date_trunc('month', greatest(p_as_of, v_client.anchor_date))::date;
      ELSE
        v_k_start := GREATEST(0, CEIL((p_as_of - v_client.anchor_date)::numeric / v_interval_days));
        v_date := v_client.anchor_date + (v_k_start * v_interval_days);
      END IF;

      LOOP
        IF v_client.calendar_monthly THEN
          EXIT WHEN v_month > v_window_end;
          v_date := public.calendar_service_date(v_client.anchor_date, v_month);
          IF date_trunc('month', v_client.next_service_date)::date = v_month THEN
            v_date := v_client.next_service_date;
          END IF;
          v_month := (v_month + interval '1 month')::date;
          CONTINUE WHEN v_date < p_as_of OR v_date < v_client.anchor_date;
        END IF;
        EXIT WHEN v_date > v_window_end;
        IF EXISTS (
          SELECT 1 FROM public.jobs j
          WHERE j.business_id = p_business_id
            AND j.client_id = v_client.external_id
            AND j.date = v_date
        ) THEN
          NULL;
        ELSIF EXISTS (
          SELECT 1 FROM public.jobs j
          WHERE j.business_id = p_business_id
            AND j.client_id = v_client.external_id
            AND j.date <> v_date
            AND CASE WHEN v_client.calendar_monthly THEN
              j.date >= date_trunc('month', v_date)::date AND j.date < v_month
            ELSE j.date BETWEEN (v_date - v_half_interval) AND (v_date + v_half_interval) END
        ) THEN
          NULL;
        ELSE
          -- PR #149: preferred team, but only if it still has ≥1 active
          -- employee -- a terminated-out roster is treated the same as
          -- "no preferred team," falling through to the completed-job
          -- fallback below.
          v_team := NULL;
          IF v_client.preferred_team_id IS NOT NULL THEN
            SELECT t.name INTO v_team
            FROM public.teams t
            WHERE t.id = v_client.preferred_team_id
              AND t.business_id = p_business_id
              AND EXISTS (
                SELECT 1 FROM public.employees e
                WHERE e.team_id = t.id AND e.business_id = p_business_id AND e.status = 'active'
              );
          END IF;
          IF v_team IS NULL THEN
            -- PR #149: same active-employee guard on the fallback team --
            -- if the client's historically-serviced team has also been
            -- fully terminated out, leave v_team NULL (admin assigns),
            -- matching the existing "no preferred team" null fallback.
            SELECT j.team INTO v_team
            FROM public.jobs j
            WHERE j.business_id = p_business_id
              AND j.client_id = v_client.external_id
              AND j.status = 'completed'
              AND j.team IS NOT NULL
              AND EXISTS (
                SELECT 1 FROM public.employees e
                JOIN public.teams t2 ON t2.name = j.team AND t2.business_id = p_business_id
                WHERE e.team_id = t2.id AND e.business_id = p_business_id AND e.status = 'active'
              )
            ORDER BY j.date DESC
            LIMIT 1;
          END IF;

          INSERT INTO public.jobs (
            business_id, client_id, date, team, price, duration_minutes,
            status, auto_generated, projection_source
          ) VALUES (
            p_business_id, v_client.external_id, v_date, v_team,
            v_client.current_price, v_client.estimated_minutes,
            'scheduled', true, 'auto_projected'
          );
          v_jobs_created := v_jobs_created + 1;
        END IF;

        IF NOT v_client.calendar_monthly THEN v_date := v_date + v_interval_days; END IF;
      END LOOP;
    EXCEPTION WHEN OTHERS THEN
      v_errors := v_errors || jsonb_build_object(
        'client_external_id', v_client.external_id,
        'error', SQLERRM
      );
    END;
  END LOOP;

  RETURN jsonb_build_object(
    'business_id', p_business_id,
    'as_of', p_as_of,
    'window_end', v_window_end,
    'clients_processed', v_clients_processed,
    'jobs_created', v_jobs_created,
    'errors', v_errors
  );
END;
$$;

REVOKE ALL ON FUNCTION public.project_recurring_jobs_for_business(uuid,date,integer) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.flag_recurring_projection_issues()
RETURNS TABLE (
  client_id uuid,
  external_id text,
  first_name text,
  last_name text,
  frequency text,
  anchor_date date,
  issue text
)
LANGUAGE sql
STABLE
AS $$
  SELECT c.id, c.external_id, c.first_name, c.last_name, c.frequency::text, c.anchor_date,
         'missing_anchor_date'
  FROM public.clients c
  WHERE c.status = 'active'
    AND c.frequency IS NOT NULL
    AND c.frequency <> 'OMS'
    AND c.anchor_date IS NULL

  UNION ALL
  SELECT c.id, c.external_id, c.first_name, c.last_name, c.frequency::text, c.anchor_date,
         'missing_frequency'
  FROM public.clients c
  WHERE c.status = 'active'
    AND c.frequency IS NULL

  UNION ALL
  -- Cadence drift: the client's most recent completed clean doesn't land
  -- on the anchor's day-of-week pattern (more than a few days off), meaning
  -- the real-world cadence has drifted away from anchor_date/frequency.
  -- Report only -- Tom decides whether to update the anchor, per instruction.
  SELECT d.id, d.external_id, d.first_name, d.last_name, d.frequency, d.anchor_date,
         'cadence_drifted'
  FROM (
    SELECT c.id, c.external_id, c.first_name, c.last_name, c.frequency::text, c.anchor_date,
           -- normalize (last_completed - anchor) mod interval into [0, interval),
           -- then remap into a signed (-interval/2, interval/2] "days off cycle"
           -- so e.g. 26 days off a 28-day cycle reads as -2 (early), not +26.
           CASE WHEN c.calendar_monthly THEN
             last_completed.date - public.calendar_service_date(c.anchor_date, last_completed.date)
           ELSE (
             MOD(MOD((last_completed.date - c.anchor_date), iv.days) + iv.days, iv.days)
             - CASE WHEN MOD(MOD((last_completed.date - c.anchor_date), iv.days) + iv.days, iv.days) * 2 > iv.days
                    THEN iv.days ELSE 0 END
           ) END AS days_off_cycle
    FROM public.clients c
    JOIN LATERAL (
      SELECT j.date FROM public.jobs j
      WHERE j.business_id = c.business_id AND j.client_id = c.external_id AND j.status = 'completed'
      ORDER BY j.date DESC LIMIT 1
    ) last_completed ON true
    CROSS JOIN LATERAL (SELECT public.recurring_interval_days(c.frequency::text) AS days) iv
    WHERE c.status = 'active'
      AND c.frequency IS NOT NULL
      AND c.frequency <> 'OMS'
      AND c.anchor_date IS NOT NULL
      AND iv.days IS NOT NULL
  ) d
  WHERE ABS(d.days_off_cycle) > 3
$$;
COMMIT;
