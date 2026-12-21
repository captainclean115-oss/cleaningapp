-- 150: send schedule / client / day-team changes to Grokbot by webhook, so
-- Grokbot can make the same change in MaidsCore.
--
-- How it works
--   * Triggers on jobs, clients and daily_assignments write each change a
--     PERSON makes in the app into grokbot_outbox. Changes from the nightly
--     schedule fill, the Maids import, cron jobs, edge functions and SQL by
--     support are NOT sent (they are not changes Tom made).
--   * Changes wait a short time to settle, so dragging a clean three times
--     sends one "moved from A to B": jobs/clients 2 minutes, a day's teams
--     3 minutes after the last change.
--   * Every minute grokbot_send_due() posts what is due to the Grokbot URL
--     (kept in the Vault), checks the answers, retries failures (1, 5, 15,
--     60 min) and raises an alert after 5 failed tries.
--   * Only for the Maids plan, and only once the owner saves the URL.
--   * Never sent: key codes, gate codes, map location, pay info.
--
-- Events
--   job.added  job.moved  job.cancelled  job.uncancelled  job.team_changed
--   job.price_changed  job.updated  job.deleted
--   client.added  client.updated  client.price_changed  client.notes_changed
--   client.removed
--   day.teams (who is on each team that day, and who is out and why)
--   test

-- ── tables ──
CREATE TABLE IF NOT EXISTS public.grokbot_hooks (
  business_id uuid PRIMARY KEY REFERENCES public.businesses(id) ON DELETE CASCADE,
  vault_secret_id uuid NOT NULL,
  url_hint text,
  active boolean NOT NULL DEFAULT true,
  last_ok_at timestamptz,
  last_error text,
  consecutive_failures integer NOT NULL DEFAULT 0,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.grokbot_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('job', 'client', 'day', 'test')),
  ref text NOT NULL,
  before jsonb,
  after jsonb,
  changed_by uuid,
  changed_by_name text,
  first_at timestamptz NOT NULL DEFAULT now(),
  last_at timestamptz NOT NULL DEFAULT now(),
  send_after timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sending', 'retry', 'sent', 'failed', 'skipped')),
  attempts integer NOT NULL DEFAULT 0,
  last_attempt_at timestamptz,
  request_id bigint,
  response_status integer,
  last_error text,
  event text,
  summary text,
  payload jsonb,
  sent_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS grokbot_outbox_one_pending
  ON public.grokbot_outbox (business_id, kind, ref) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS grokbot_outbox_due ON public.grokbot_outbox (status, send_after);
CREATE INDEX IF NOT EXISTS grokbot_outbox_recent ON public.grokbot_outbox (business_id, last_at DESC);

ALTER TABLE public.grokbot_hooks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.grokbot_outbox ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.grokbot_hooks, public.grokbot_outbox FROM anon, authenticated;

-- ── small helpers ──
CREATE OR REPLACE FUNCTION public.grokbot_time_label(t text)
RETURNS text LANGUAGE plpgsql IMMUTABLE AS $$
BEGIN
  IF t ~ '^\s*\d{1,2}:\d{2}' THEN RETURN to_char(t::time, 'FMHH12:MI AM'); END IF;
  RETURN t;
EXCEPTION WHEN others THEN RETURN t;
END $$;

CREATE OR REPLACE FUNCTION public.grokbot_window_label(t text)
RETURNS text LANGUAGE plpgsql IMMUTABLE AS $$
BEGIN
  IF t ~ '^\s*\d{1,2}:\d{2}' THEN
    RETURN to_char(t::time - interval '1 hour', 'FMHH12:MI AM') || ' - ' || to_char(t::time + interval '1 hour', 'FMHH12:MI AM');
  END IF;
  RETURN NULL;
EXCEPTION WHEN others THEN RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION public.grokbot_date_label(d date)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN d IS NULL THEN NULL ELSE to_char(d, 'FMDy Mon FMDD, YYYY') END;
$$;

-- Fields that matter to MaidsCore. Nothing else triggers a send.
CREATE OR REPLACE FUNCTION public.grokbot_pick(r jsonb, keys text[])
RETURNS jsonb LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN r IS NULL THEN NULL
         ELSE coalesce((SELECT jsonb_object_agg(k, r -> k) FROM unnest(keys) k), '{}'::jsonb) END;
$$;

CREATE OR REPLACE FUNCTION public.grokbot_job_fields() RETURNS text[] LANGUAGE sql IMMUTABLE AS $$
  SELECT ARRAY['id','client_id','date','time','end_time','team','status','price','duration_minutes',
               'notes','cancel_reason','cancellation_type'];
$$;
CREATE OR REPLACE FUNCTION public.grokbot_client_fields() RETURNS text[] LANGUAGE sql IMMUTABLE AS $$
  SELECT ARRAY['id','external_id','first_name','last_name','address','city','state','zip_code','phone',
               'additional_phones','email','frequency','frequency_days','preferred_day','preferred_time',
               'preferred_time_window','current_price','package','sqft','bedrooms','bathrooms','property_type',
               'pet_info','parking_instructions','preferred_team_id','status','active','pause_start','pause_end',
               'pause_reason','notes','deleted_at','cancellation_reason'];
$$;

-- Which fields differ (job status only counts when a cancel is involved:
-- crews marking a clean done is not a MaidsCore change).
CREATE OR REPLACE FUNCTION public.grokbot_changes(kind text, b jsonb, a jsonb)
RETURNS text[] LANGUAGE sql IMMUTABLE AS $$
  SELECT coalesce(array_agg(k ORDER BY k), '{}')
    FROM unnest(CASE WHEN kind = 'job' THEN public.grokbot_job_fields() ELSE public.grokbot_client_fields() END) k
   WHERE k <> 'id'
     AND (b -> k) IS DISTINCT FROM (a -> k)
     AND NOT (kind = 'job' AND k = 'status'
              AND coalesce(b ->> 'status', '') <> 'cancelled' AND coalesce(a ->> 'status', '') <> 'cancelled');
$$;

-- ── capture trigger ──
CREATE OR REPLACE FUNCTION public.grokbot_capture()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_bid uuid; v_kind text; v_ref text; v_b jsonb; v_a jsonb;
  v_quiet interval; v_user uuid; v_name text; v_tz text; v_d date;
BEGIN
  -- Only changes a person makes in the app.
  IF coalesce(auth.role(), '') <> 'authenticated' THEN RETURN NULL; END IF;
  IF current_query() ~* '(import_maids_|project_recurring_jobs)' THEN RETURN NULL; END IF;

  v_bid := CASE WHEN TG_OP = 'DELETE' THEN OLD.business_id ELSE NEW.business_id END;
  IF NOT EXISTS (SELECT 1 FROM grokbot_hooks h JOIN businesses b ON b.id = h.business_id
                  WHERE h.business_id = v_bid AND h.active AND b.plan = 'maids') THEN
    RETURN NULL;
  END IF;

  IF TG_TABLE_NAME = 'daily_assignments' THEN
    v_kind := 'day';
    v_d := CASE WHEN TG_OP = 'DELETE' THEN OLD.date ELSE NEW.date END;
    SELECT coalesce(nullif(timezone, ''), 'America/New_York') INTO v_tz FROM businesses WHERE id = v_bid;
    IF v_d < (now() AT TIME ZONE v_tz)::date THEN RETURN NULL; END IF;
    IF TG_OP = 'UPDATE' AND OLD.date IS DISTINCT FROM NEW.date AND OLD.date >= (now() AT TIME ZONE v_tz)::date THEN
      -- moved to another day: both days changed
      INSERT INTO grokbot_outbox (business_id, kind, ref, send_after)
      VALUES (v_bid, 'day', OLD.date::text, now() + interval '3 minutes')
      ON CONFLICT (business_id, kind, ref) WHERE status = 'pending'
      DO UPDATE SET last_at = now(), send_after = EXCLUDED.send_after;
    END IF;
    v_ref := v_d::text;
    v_quiet := interval '3 minutes';
  ELSE
    v_kind := CASE WHEN TG_TABLE_NAME = 'jobs' THEN 'job' ELSE 'client' END;
    v_b := CASE WHEN TG_OP = 'INSERT' THEN NULL
                ELSE grokbot_pick(to_jsonb(OLD), CASE WHEN v_kind = 'job' THEN grokbot_job_fields() ELSE grokbot_client_fields() END) END;
    v_a := CASE WHEN TG_OP = 'DELETE' THEN NULL
                ELSE grokbot_pick(to_jsonb(NEW), CASE WHEN v_kind = 'job' THEN grokbot_job_fields() ELSE grokbot_client_fields() END) END;
    IF TG_OP = 'UPDATE' AND cardinality(grokbot_changes(v_kind, v_b, v_a)) = 0 THEN RETURN NULL; END IF;
    v_ref := coalesce(v_a ->> 'id', v_b ->> 'id');
    v_quiet := interval '2 minutes';
  END IF;

  SELECT u.id, nullif(trim(coalesce(u.first_name, '') || ' ' || coalesce(u.last_name, '')), '')
    INTO v_user, v_name
    FROM users u WHERE u.auth_user_id = auth.uid() AND u.business_id = v_bid AND u.deleted_at IS NULL LIMIT 1;

  -- One waiting row per thing: keep the first "before", update the "after".
  INSERT INTO grokbot_outbox (business_id, kind, ref, before, after, changed_by, changed_by_name, send_after)
  VALUES (v_bid, v_kind, v_ref, v_b, v_a, v_user, v_name, now() + v_quiet)
  ON CONFLICT (business_id, kind, ref) WHERE status = 'pending'
  DO UPDATE SET after = EXCLUDED.after, last_at = now(), send_after = EXCLUDED.send_after,
                changed_by = coalesce(EXCLUDED.changed_by, grokbot_outbox.changed_by),
                changed_by_name = coalesce(EXCLUDED.changed_by_name, grokbot_outbox.changed_by_name);
  RETURN NULL;
END $$;

DROP TRIGGER IF EXISTS grokbot_capture ON public.jobs;
CREATE TRIGGER grokbot_capture AFTER INSERT OR UPDATE OR DELETE ON public.jobs
  FOR EACH ROW EXECUTE FUNCTION public.grokbot_capture();
DROP TRIGGER IF EXISTS grokbot_capture ON public.clients;
CREATE TRIGGER grokbot_capture AFTER INSERT OR UPDATE OR DELETE ON public.clients
  FOR EACH ROW EXECUTE FUNCTION public.grokbot_capture();
DROP TRIGGER IF EXISTS grokbot_capture ON public.daily_assignments;
CREATE TRIGGER grokbot_capture AFTER INSERT OR UPDATE OR DELETE ON public.daily_assignments
  FOR EACH ROW EXECUTE FUNCTION public.grokbot_capture();

-- ── what Grokbot gets ──
-- Client profile. No key codes, gate codes, map location or money owed.
CREATE OR REPLACE FUNCTION public.grokbot_client_profile(p_bid uuid, s jsonb)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT CASE WHEN s IS NULL THEN NULL ELSE jsonb_strip_nulls(jsonb_build_object(
    'customer_number', s ->> 'external_id',
    'first_name', s ->> 'first_name',
    'last_name', s ->> 'last_name',
    'name', nullif(trim(coalesce(s ->> 'first_name', '') || ' ' || coalesce(s ->> 'last_name', '')), ''),
    'address', s ->> 'address',
    'city', s ->> 'city',
    'state', s ->> 'state',
    'zip', s ->> 'zip_code',
    'full_address', nullif(trim(both ', ' FROM concat_ws(', ', nullif(s ->> 'address', ''), nullif(s ->> 'city', ''),
                       nullif(trim(coalesce(s ->> 'state', '') || ' ' || coalesce(s ->> 'zip_code', '')), ''))), ''),
    'phone', s ->> 'phone',
    'other_phones', s -> 'additional_phones',
    'email', s ->> 'email',
    'frequency', s ->> 'frequency',
    'frequency_days', s -> 'frequency_days',
    'preferred_day', s ->> 'preferred_day',
    'preferred_time', s ->> 'preferred_time',
    'time_window', s ->> 'preferred_time_window',
    'price', s -> 'current_price',
    'package', s ->> 'package',
    'sqft', s -> 'sqft',
    'bedrooms', s -> 'bedrooms',
    'bathrooms', s -> 'bathrooms',
    'property_type', s ->> 'property_type',
    'pets', s ->> 'pet_info',
    'parking', s ->> 'parking_instructions',
    'preferred_team', (SELECT t.name FROM teams t WHERE t.id::text = s ->> 'preferred_team_id' AND t.business_id = p_bid),
    'status', s ->> 'status',
    'active', s -> 'active',
    'paused_from', s ->> 'pause_start',
    'paused_to', s ->> 'pause_end',
    'pause_reason', s ->> 'pause_reason',
    'cancellation_reason', s ->> 'cancellation_reason',
    'notes', s ->> 'notes',
    'removed_from_penta', CASE WHEN s ->> 'deleted_at' IS NOT NULL THEN true END
  )) END;
$$;

CREATE OR REPLACE FUNCTION public.grokbot_job_view(s jsonb)
RETURNS jsonb LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN s IS NULL THEN NULL ELSE jsonb_strip_nulls(jsonb_build_object(
    'date', s ->> 'date',
    'date_label', public.grokbot_date_label((s ->> 'date')::date),
    'time', s ->> 'time',
    'time_label', public.grokbot_time_label(s ->> 'time'),
    'arrival_window', public.grokbot_window_label(s ->> 'time'),
    'end_time', s ->> 'end_time',
    'team', s ->> 'team',
    'status', s ->> 'status',
    'price', s -> 'price',
    'duration_minutes', s -> 'duration_minutes',
    'job_notes', s ->> 'notes',
    'cancel_reason', s ->> 'cancel_reason',
    'cancellation_type', s ->> 'cancellation_type'
  )) END;
$$;

CREATE OR REPLACE FUNCTION public.grokbot_build_payload(p_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  o grokbot_outbox; v_biz text; v_ev text; v_sum text; v_ch text[]; v_out jsonb;
  b jsonb; a jsonb; v_client jsonb; v_cid text; v_nm text; v_addr text; jb jsonb; ja jsonb;
  v_note text; v_labels text[]; v_teams jsonb; v_off jsonb; v_d date;
BEGIN
  SELECT * INTO o FROM grokbot_outbox WHERE id = p_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT name INTO v_biz FROM businesses WHERE id = o.business_id;
  b := o.before; a := o.after;

  IF o.kind = 'test' THEN
    v_ev := 'test';
    v_sum := 'Test from Penta. If you can read this, Penta can reach Grokbot. No change is needed in MaidsCore.';
    v_out := '{}'::jsonb;

  ELSIF o.kind = 'job' THEN
    IF b IS NULL AND a IS NULL THEN RETURN NULL; END IF;
    v_ch := grokbot_changes('job', b, a);
    IF b IS NOT NULL AND a IS NOT NULL AND cardinality(v_ch) = 0 THEN RETURN NULL; END IF;
    v_cid := coalesce(a ->> 'client_id', b ->> 'client_id');
    SELECT grokbot_client_profile(o.business_id, grokbot_pick(to_jsonb(c), grokbot_client_fields()))
      INTO v_client FROM clients c WHERE c.business_id = o.business_id AND c.external_id = v_cid LIMIT 1;
    v_client := coalesce(v_client, jsonb_build_object('customer_number', v_cid));
    v_nm := coalesce(v_client ->> 'name', 'Customer ' || coalesce(v_cid, '?'));
    v_addr := coalesce(', ' || (v_client ->> 'full_address'), '');
    jb := grokbot_job_view(b); ja := grokbot_job_view(a);
    IF b IS NULL THEN
      v_ev := 'job.added';
      v_sum := format('New clean: %s%s on %s at %s with team %s.', v_nm, v_addr, ja ->> 'date_label', ja ->> 'time_label', coalesce(ja ->> 'team', '?'));
    ELSIF a IS NULL THEN
      v_ev := 'job.deleted';
      v_sum := format('Removed from the schedule: %s%s on %s at %s (team %s).', v_nm, v_addr, jb ->> 'date_label', jb ->> 'time_label', coalesce(jb ->> 'team', '?'));
    ELSIF coalesce(b ->> 'status', '') <> 'cancelled' AND a ->> 'status' = 'cancelled' THEN
      v_ev := 'job.cancelled';
      v_sum := format('Cancelled: %s%s on %s at %s (team %s).%s', v_nm, v_addr, ja ->> 'date_label', ja ->> 'time_label',
                      coalesce(ja ->> 'team', '?'), coalesce(' Reason: ' || nullif(a ->> 'cancel_reason', '') || '.', ''));
    ELSIF b ->> 'status' = 'cancelled' AND coalesce(a ->> 'status', '') <> 'cancelled' THEN
      v_ev := 'job.uncancelled';
      v_sum := format('Back on the schedule (was cancelled): %s%s on %s at %s with team %s.', v_nm, v_addr, ja ->> 'date_label', ja ->> 'time_label', coalesce(ja ->> 'team', '?'));
    ELSIF v_ch && ARRAY['date', 'time'] THEN
      v_ev := 'job.moved';
      v_sum := format('Moved %s%s from %s at %s (team %s) to %s at %s (team %s).', v_nm, v_addr,
                      jb ->> 'date_label', jb ->> 'time_label', coalesce(jb ->> 'team', '?'),
                      ja ->> 'date_label', ja ->> 'time_label', coalesce(ja ->> 'team', '?'));
    ELSIF v_ch = ARRAY['team'] THEN
      v_ev := 'job.team_changed';
      v_sum := format('%s%s on %s at %s: team %s changed to team %s.', v_nm, v_addr, ja ->> 'date_label', ja ->> 'time_label',
                      coalesce(jb ->> 'team', '?'), coalesce(ja ->> 'team', '?'));
    ELSIF v_ch = ARRAY['price'] THEN
      v_ev := 'job.price_changed';
      v_sum := format('%s%s on %s: price for this clean changed from $%s to $%s.', v_nm, v_addr, ja ->> 'date_label',
                      coalesce(b ->> 'price', '?'), coalesce(a ->> 'price', '?'));
    ELSE
      v_ev := 'job.updated';
      v_sum := format('%s%s on %s at %s: changed %s.', v_nm, v_addr, ja ->> 'date_label', ja ->> 'time_label', array_to_string(v_ch, ', '));
    END IF;
    v_out := jsonb_build_object('client', v_client, 'clean_before', jb, 'clean_after', ja, 'changes', to_jsonb(v_ch));

  ELSIF o.kind = 'client' THEN
    IF b IS NULL AND a IS NULL THEN RETURN NULL; END IF;
    v_ch := grokbot_changes('client', b, a);
    IF b IS NOT NULL AND a IS NOT NULL AND cardinality(v_ch) = 0 THEN RETURN NULL; END IF;
    v_client := grokbot_client_profile(o.business_id, coalesce(a, b));
    v_nm := coalesce(v_client ->> 'name', 'Customer ' || coalesce(v_client ->> 'customer_number', '?'));
    v_addr := coalesce(', ' || (v_client ->> 'full_address'), '');
    SELECT coalesce(array_agg(DISTINCT lbl), '{}') INTO v_labels FROM (
      SELECT CASE
        WHEN k IN ('first_name', 'last_name') THEN 'name'
        WHEN k IN ('address', 'city', 'state', 'zip_code') THEN 'address'
        WHEN k IN ('phone', 'additional_phones') THEN 'phone'
        WHEN k = 'email' THEN 'email'
        WHEN k = 'current_price' THEN 'price'
        WHEN k = 'notes' THEN 'notes'
        WHEN k IN ('frequency', 'frequency_days') THEN 'how often'
        WHEN k IN ('preferred_day', 'preferred_time', 'preferred_time_window') THEN 'preferred day/time'
        WHEN k = 'preferred_team_id' THEN 'preferred team'
        WHEN k IN ('status', 'active', 'pause_start', 'pause_end', 'pause_reason', 'cancellation_reason', 'deleted_at') THEN 'status'
        WHEN k = 'external_id' THEN 'customer number'
        ELSE 'home details' END AS lbl
      FROM unnest(v_ch) k) x;
    IF b IS NULL THEN
      v_ev := 'client.added';
      v_sum := format('New client: %s%s. Please add them in MaidsCore.', v_nm, v_addr);
    ELSIF a IS NULL OR (a ->> 'deleted_at' IS NOT NULL AND b ->> 'deleted_at' IS NULL) THEN
      v_ev := 'client.removed';
      v_sum := format('Client removed in Penta: %s%s.', v_nm, v_addr);
    ELSIF v_ch = ARRAY['current_price'] THEN
      v_ev := 'client.price_changed';
      v_sum := format('%s%s: price changed from $%s to $%s.', v_nm, v_addr, coalesce(b ->> 'current_price', '?'), coalesce(a ->> 'current_price', '?'));
    ELSIF v_ch = ARRAY['notes'] THEN
      v_ev := 'client.notes_changed';
      IF coalesce(b ->> 'notes', '') <> '' AND left(coalesce(a ->> 'notes', ''), length(b ->> 'notes')) = b ->> 'notes' THEN
        v_note := nullif(regexp_replace(substr(a ->> 'notes', length(b ->> 'notes') + 1), '^[\s;,.\-]+|\s+$', '', 'g'), '');
      ELSE
        v_note := nullif(trim(coalesce(a ->> 'notes', '')), '');
      END IF;
      v_sum := format('%s%s: notes changed.%s', v_nm, v_addr, coalesce(' New note: ' || v_note, ' The notes were cleared.'));
    ELSE
      v_ev := 'client.updated';
      v_sum := format('%s%s: updated %s.', v_nm, v_addr, array_to_string(v_labels, ', '));
    END IF;
    v_out := jsonb_build_object('client_before', grokbot_client_profile(o.business_id, b),
                                'client_after', grokbot_client_profile(o.business_id, a),
                                'changes', to_jsonb(v_labels), 'changed_fields', to_jsonb(v_ch));
    IF v_ev = 'client.notes_changed' THEN v_out := v_out || jsonb_build_object('new_note', v_note); END IF;

  ELSIF o.kind = 'day' THEN
    v_d := o.ref::date;
    SELECT coalesce(jsonb_agg(jsonb_build_object('team', tm.team, 'members', tm.members) ORDER BY tm.ord, tm.team), '[]'::jsonb)
      INTO v_teams FROM (
        SELECT da.team, min(coalesce(t.display_order, 999)) AS ord,
               jsonb_agg(DISTINCT jsonb_build_object('first_name', e.first_name, 'last_name', e.last_name,
                         'name', trim(coalesce(e.first_name, '') || ' ' || coalesce(e.last_name, '')))) AS members
          FROM daily_assignments da
          JOIN employees e ON e.id = da.employee_id
          LEFT JOIN teams t ON t.business_id = da.business_id AND t.name = da.team AND t.deleted_at IS NULL
         WHERE da.business_id = o.business_id AND da.date = v_d AND da.deleted_at IS NULL
           AND coalesce(upper(da.team), '') <> 'OFF' AND da.status_type IS NULL
         GROUP BY da.team) tm;
    SELECT coalesce(jsonb_agg(DISTINCT jsonb_build_object('first_name', e.first_name, 'last_name', e.last_name,
                    'name', trim(coalesce(e.first_name, '') || ' ' || coalesce(e.last_name, '')),
                    'reason', CASE da.status_type
                      WHEN 'vacation' THEN 'Vacation'
                      WHEN 'excused_absence' THEN 'Excused absence'
                      WHEN 'unexcused_absence' THEN 'Unexcused absence'
                      WHEN 'no_call_no_show' THEN 'No call / no show'
                      WHEN 'not_scheduled' THEN 'Not scheduled'
                      ELSE 'Off' END)), '[]'::jsonb)
      INTO v_off
      FROM daily_assignments da JOIN employees e ON e.id = da.employee_id
     WHERE da.business_id = o.business_id AND da.date = v_d AND da.deleted_at IS NULL
       AND (upper(coalesce(da.team, '')) = 'OFF' OR da.status_type IS NOT NULL);
    v_ev := 'day.teams';
    v_sum := 'Teams for ' || grokbot_date_label(v_d) || ': '
      || coalesce((SELECT string_agg((x ->> 'team') || ' = ' ||
                     (SELECT string_agg(m ->> 'name', ', ' ORDER BY m ->> 'name') FROM jsonb_array_elements(x -> 'members') m), '; ')
                   FROM jsonb_array_elements(v_teams) x), 'no teams set')
      || '.' || coalesce(' Out: ' || (SELECT string_agg((x ->> 'name') || ' (' || (x ->> 'reason') || ')', ', ' ORDER BY x ->> 'name')
                                       FROM jsonb_array_elements(v_off) x) || '.', '');
    v_out := jsonb_build_object('date', v_d::text, 'date_label', grokbot_date_label(v_d), 'teams', v_teams, 'out', v_off);
  ELSE
    RETURN NULL;
  END IF;

  RETURN jsonb_build_object('source', 'penta', 'version', 1, 'id', o.id, 'event', v_ev, 'business', v_biz,
                            'changed_by', o.changed_by_name, 'changed_at', o.last_at, 'summary', v_sum) || v_out;
END $$;

-- ── sender (cron, every minute) ──
CREATE OR REPLACE FUNCTION public.grokbot_send_due()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  r record; o record; v_payload jsonb; v_url text; v_req bigint; n integer := 0; v_err text;
BEGIN
  -- 1) Answers for what was sent.
  FOR r IN
    SELECT x.id, x.business_id, x.attempts, x.summary, x.last_attempt_at, resp.status_code, resp.error_msg, resp.timed_out
      FROM grokbot_outbox x LEFT JOIN net._http_response resp ON resp.id = x.request_id
     WHERE x.status = 'sending'
  LOOP
    IF r.status_code BETWEEN 200 AND 299 THEN
      UPDATE grokbot_outbox SET status = 'sent', sent_at = now(), response_status = r.status_code, last_error = NULL WHERE id = r.id;
      UPDATE grokbot_hooks SET last_ok_at = now(), consecutive_failures = 0, last_error = NULL WHERE business_id = r.business_id;
    ELSIF r.status_code IS NOT NULL OR r.error_msg IS NOT NULL OR r.timed_out OR r.last_attempt_at < now() - interval '3 minutes' THEN
      v_err := left(coalesce(CASE WHEN r.status_code IS NOT NULL THEN 'Grokbot answered ' || r.status_code END,
                             r.error_msg, 'no answer from Grokbot'), 300);
      UPDATE grokbot_hooks SET consecutive_failures = consecutive_failures + 1, last_error = v_err WHERE business_id = r.business_id;
      IF r.attempts >= 5 THEN
        UPDATE grokbot_outbox SET status = 'failed', response_status = r.status_code, last_error = v_err WHERE id = r.id;
        PERFORM agent_raise_alert(r.business_id, 'scheduling', 'high', 'grokbot_send_failed',
          'A change did not reach Grokbot',
          coalesce(r.summary, 'A change') || ' -- tried 5 times (' || v_err || '). Make this change in MaidsCore by hand, or tap Retry in Admin > Grokbot.',
          'grokbot_failed_' || r.id::text);
      ELSE
        UPDATE grokbot_outbox SET status = 'retry', response_status = r.status_code, last_error = v_err,
               send_after = now() + CASE r.attempts WHEN 1 THEN interval '1 minute' WHEN 2 THEN interval '5 minutes'
                                                     WHEN 3 THEN interval '15 minutes' ELSE interval '60 minutes' END
         WHERE id = r.id;
      END IF;
    END IF;
  END LOOP;

  -- 2) Send what is due, oldest first, one at a time per thing.
  FOR o IN
    SELECT x.* FROM grokbot_outbox x
      JOIN grokbot_hooks h ON h.business_id = x.business_id AND h.active
      JOIN businesses b ON b.id = x.business_id AND b.plan = 'maids'
     WHERE x.status IN ('pending', 'retry') AND x.send_after <= now()
       AND NOT EXISTS (SELECT 1 FROM grokbot_outbox y
                        WHERE y.business_id = x.business_id AND y.kind = x.kind AND y.ref = x.ref AND y.id <> x.id
                          AND y.status IN ('sending', 'retry') AND y.first_at < x.first_at)
     ORDER BY x.first_at
     LIMIT 25
  LOOP
    v_payload := grokbot_build_payload(o.id);
    IF v_payload IS NULL THEN
      UPDATE grokbot_outbox SET status = 'skipped', last_error = 'nothing changed in the end' WHERE id = o.id;
      CONTINUE;
    END IF;
    SELECT ds.decrypted_secret INTO v_url
      FROM grokbot_hooks h JOIN vault.decrypted_secrets ds ON ds.id = h.vault_secret_id
     WHERE h.business_id = o.business_id;
    IF v_url IS NULL THEN CONTINUE; END IF;
    v_req := net.http_post(url := v_url, body := v_payload,
                           headers := jsonb_build_object('Content-Type', 'application/json', 'User-Agent', 'Penta-Grokbot/1'),
                           timeout_milliseconds := 15000);
    UPDATE grokbot_outbox SET status = 'sending', attempts = attempts + 1, last_attempt_at = now(), request_id = v_req,
           payload = v_payload, event = v_payload ->> 'event', summary = v_payload ->> 'summary'
     WHERE id = o.id;
    n := n + 1;
  END LOOP;
  RETURN n;
END $$;

-- ── owner / manager RPCs ──
CREATE OR REPLACE FUNCTION public.set_grokbot_webhook(p_business_id uuid, p_url text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_url text := trim(coalesce(p_url, '')); v_old uuid; v_secret uuid; v_host text;
BEGIN
  IF agent_caller_role(p_business_id) IS DISTINCT FROM 'owner' THEN
    RAISE EXCEPTION 'Only the owner can set the Grokbot address' USING ERRCODE = '42501';
  END IF;
  IF (SELECT plan FROM businesses WHERE id = p_business_id) IS DISTINCT FROM 'maids' THEN
    RAISE EXCEPTION 'Grokbot for MaidsCore is on the Penta for Maids plan';
  END IF;
  IF v_url !~ '^https://[^\s/]+\.[^\s]+$' OR length(v_url) > 2000 THEN
    RAISE EXCEPTION 'That does not look like a web address. It should start with https://';
  END IF;
  v_host := substring(v_url FROM '^https://([^/?#]+)');
  SELECT vault_secret_id INTO v_old FROM grokbot_hooks WHERE business_id = p_business_id;
  IF v_old IS NOT NULL THEN
    PERFORM vault.update_secret(v_old, v_url);
    UPDATE grokbot_hooks SET url_hint = v_host || ' ...' || right(v_url, 4), active = true, last_error = NULL,
           consecutive_failures = 0, updated_at = now()
     WHERE business_id = p_business_id;
  ELSE
    v_secret := vault.create_secret(v_url, 'grokbot_url_' || p_business_id::text, 'Grokbot webhook address');
    INSERT INTO grokbot_hooks (business_id, vault_secret_id, url_hint, created_by)
    VALUES (p_business_id, v_secret, v_host || ' ...' || right(v_url, 4), agent_caller_user_id(p_business_id));
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.set_grokbot_active(p_business_id uuid, p_active boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF agent_caller_role(p_business_id) IS DISTINCT FROM 'owner' THEN
    RAISE EXCEPTION 'Only the owner can turn Grokbot on or off' USING ERRCODE = '42501';
  END IF;
  UPDATE grokbot_hooks SET active = coalesce(p_active, false), updated_at = now() WHERE business_id = p_business_id;
END $$;

CREATE OR REPLACE FUNCTION public.remove_grokbot_webhook(p_business_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_old uuid;
BEGIN
  IF agent_caller_role(p_business_id) IS DISTINCT FROM 'owner' THEN
    RAISE EXCEPTION 'Only the owner can remove Grokbot' USING ERRCODE = '42501';
  END IF;
  DELETE FROM grokbot_hooks WHERE business_id = p_business_id RETURNING vault_secret_id INTO v_old;
  IF v_old IS NOT NULL THEN DELETE FROM vault.secrets WHERE id = v_old; END IF;
  UPDATE grokbot_outbox SET status = 'skipped', last_error = 'Grokbot was removed'
   WHERE business_id = p_business_id AND status IN ('pending', 'retry');
END $$;

CREATE OR REPLACE FUNCTION public.send_grokbot_test(p_business_id uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_id uuid;
BEGIN
  IF agent_caller_role(p_business_id) IS DISTINCT FROM 'owner' THEN
    RAISE EXCEPTION 'Only the owner can send a test' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM grokbot_hooks WHERE business_id = p_business_id) THEN
    RAISE EXCEPTION 'Save the Grokbot address first';
  END IF;
  INSERT INTO grokbot_outbox (business_id, kind, ref, changed_by, changed_by_name, send_after)
  SELECT p_business_id, 'test', gen_random_uuid()::text, u.id,
         nullif(trim(coalesce(u.first_name, '') || ' ' || coalesce(u.last_name, '')), ''), now()
    FROM (SELECT agent_caller_user_id(p_business_id) AS uid) q LEFT JOIN users u ON u.id = q.uid
  RETURNING id INTO v_id;
  RETURN v_id;
END $$;

CREATE OR REPLACE FUNCTION public.retry_grokbot_send(p_business_id uuid, p_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF agent_caller_role(p_business_id) NOT IN ('owner', 'manager') OR agent_caller_role(p_business_id) IS NULL THEN
    RAISE EXCEPTION 'Owners and managers only' USING ERRCODE = '42501';
  END IF;
  UPDATE grokbot_outbox SET status = 'retry', attempts = 0, send_after = now(), last_error = NULL
   WHERE id = p_id AND business_id = p_business_id AND status = 'failed';
END $$;

CREATE OR REPLACE FUNCTION public.get_grokbot_status(p_business_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE h grokbot_hooks; v_recent jsonb;
BEGIN
  IF agent_caller_role(p_business_id) NOT IN ('owner', 'manager') OR agent_caller_role(p_business_id) IS NULL THEN
    RAISE EXCEPTION 'Owners and managers only' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO h FROM grokbot_hooks WHERE business_id = p_business_id;
  SELECT coalesce(jsonb_agg(row_to_json(q)::jsonb ORDER BY q.last_at DESC), '[]'::jsonb) INTO v_recent FROM (
    SELECT y.id, y.kind, y.status, y.attempts, y.last_at, y.sent_at, y.last_error,
           coalesce(y.event, y.p ->> 'event') AS event, coalesce(y.summary, y.p ->> 'summary') AS summary
      FROM (SELECT x.*, CASE WHEN x.status = 'pending' THEN grokbot_build_payload(x.id) END AS p
              FROM grokbot_outbox x
             WHERE x.business_id = p_business_id
             ORDER BY x.last_at DESC LIMIT 30) y) q;
  RETURN jsonb_build_object(
    'configured', h.business_id IS NOT NULL, 'active', coalesce(h.active, false), 'url_hint', h.url_hint,
    'last_ok_at', h.last_ok_at, 'last_error', h.last_error, 'consecutive_failures', coalesce(h.consecutive_failures, 0),
    'waiting', (SELECT count(*) FROM grokbot_outbox WHERE business_id = p_business_id AND status IN ('pending', 'retry', 'sending')),
    'failed', (SELECT count(*) FROM grokbot_outbox WHERE business_id = p_business_id AND status = 'failed'),
    'recent', v_recent);
END $$;

REVOKE ALL ON FUNCTION
  public.grokbot_capture(), public.grokbot_client_profile(uuid, jsonb), public.grokbot_build_payload(uuid),
  public.grokbot_send_due(), public.set_grokbot_webhook(uuid, text), public.set_grokbot_active(uuid, boolean),
  public.remove_grokbot_webhook(uuid), public.send_grokbot_test(uuid), public.retry_grokbot_send(uuid, uuid),
  public.get_grokbot_status(uuid)
FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION
  public.set_grokbot_webhook(uuid, text), public.set_grokbot_active(uuid, boolean),
  public.remove_grokbot_webhook(uuid), public.send_grokbot_test(uuid), public.retry_grokbot_send(uuid, uuid),
  public.get_grokbot_status(uuid)
TO authenticated;

-- Every minute.
DO $$
BEGIN
  PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname = 'grokbot-send';
  PERFORM cron.schedule('grokbot-send', '* * * * *', 'SELECT public.grokbot_send_due()');
END $$;
