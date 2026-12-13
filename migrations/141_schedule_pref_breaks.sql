-- 141_schedule_pref_breaks.sql
--
-- Tom 2026-12-12: when a cleaning is moved in a way that breaks the
-- client's preferred team / time / day, record it so it counts against
-- her client health score.
--   * okayed = false: Penta (or the office) broke her preference without
--     her saying it was fine -- a full dent in the score.
--   * okayed = true: she said OK, but we are still breaking her
--     preference -- a smaller dent.
-- Written by the browser's move safeguard (PentaMoveGuard) when Tom
-- taps "Move anyway" / "She said OK", and for automatic drive-time
-- shifts that push her out of her window. Read by score-client-health.

CREATE TABLE IF NOT EXISTS public.schedule_pref_breaks (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  client_id   uuid NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  job_id      text,
  job_date    date,
  kind        text NOT NULL CHECK (kind IN ('team', 'time', 'day')),
  hard        boolean NOT NULL DEFAULT false,
  okayed      boolean NOT NULL DEFAULT false,
  source      text NOT NULL DEFAULT 'move'
              CHECK (source IN ('drag', 'edit', 'nudge', 'claire', 'coverage', 'team_change', 'auto_shift', 'move')),
  detail      text CHECK (detail IS NULL OR length(detail) <= 300),
  created_by  uuid DEFAULT auth.uid(),
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS schedule_pref_breaks_client_idx
  ON public.schedule_pref_breaks (business_id, client_id, created_at DESC);

ALTER TABLE public.schedule_pref_breaks ENABLE ROW LEVEL SECURITY;

-- Same tenant scoping as client_health_scores. Insert-only from the app:
-- no UPDATE/DELETE policy, so a logged break can't be quietly erased.
CREATE POLICY schedule_pref_breaks_select ON public.schedule_pref_breaks FOR SELECT
USING (business_id = (SELECT business_id FROM public.users WHERE auth_user_id = auth.uid()));

CREATE POLICY schedule_pref_breaks_insert ON public.schedule_pref_breaks FOR INSERT
WITH CHECK (
  business_id = (SELECT business_id FROM public.users WHERE auth_user_id = auth.uid())
  AND client_id IN (SELECT c.id FROM public.clients c WHERE c.business_id = schedule_pref_breaks.business_id)
);

GRANT SELECT, INSERT ON public.schedule_pref_breaks TO authenticated;

-- For the scorer (service_role only), same pattern as list_jobs_for_scoring.
CREATE OR REPLACE FUNCTION public.list_schedule_breaks_for_scoring(
  p_business_id uuid,
  p_since       timestamptz
)
RETURNS TABLE(client_id uuid, job_id text, job_date date, kind text, hard boolean, okayed boolean, source text, created_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  SELECT b.client_id, b.job_id, b.job_date, b.kind, b.hard, b.okayed, b.source, b.created_at
    FROM public.schedule_pref_breaks b
   WHERE b.business_id = p_business_id
     AND b.created_at >= p_since;
$$;

REVOKE ALL ON FUNCTION public.list_schedule_breaks_for_scoring(uuid, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.list_schedule_breaks_for_scoring(uuid, timestamptz) TO service_role;
