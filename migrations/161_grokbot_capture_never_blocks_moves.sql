-- 161: a Grokbot notice must never make a team move fail.
--
-- Tom 2026-12-28: moves for tomorrow didn't stick. Every move on one day
-- upserts the same pending 'day' outbox row, so moves queue up behind
-- each other's row lock. Under load the add step of a move hit the 8s
-- statement timeout (500) after its remove step had already saved, and
-- the person ended up on no team.
--
-- For 'day' notices the payload is rebuilt from the live schedule at send
-- time, so if the pending row is busy we can skip bumping it: it already
-- exists and will still be sent with the latest moves. Job and client
-- notices are unchanged.
CREATE OR REPLACE FUNCTION public.grokbot_capture()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_bid uuid; v_kind text; v_ref text; v_b jsonb; v_a jsonb;
  v_quiet interval; v_user uuid; v_name text; v_tz text; v_d date; v_lt text;
BEGIN
  IF coalesce(auth.role(), '') <> 'authenticated' THEN RETURN NULL; END IF;
  IF current_query() ~* '(import_maids_|project_recurring_jobs)' THEN RETURN NULL; END IF;

  v_bid := CASE WHEN TG_OP = 'DELETE' THEN OLD.business_id ELSE NEW.business_id END;
  IF NOT EXISTS (SELECT 1 FROM grokbot_hooks h JOIN businesses b ON b.id = h.business_id
                  WHERE h.business_id = v_bid AND h.active AND b.plan = 'maids') THEN
    RETURN NULL;
  END IF;

  IF TG_TABLE_NAME = 'daily_assignments' THEN
    v_d := CASE WHEN TG_OP = 'DELETE' THEN OLD.date ELSE NEW.date END;
    SELECT coalesce(nullif(timezone, ''), 'America/New_York') INTO v_tz FROM businesses WHERE id = v_bid;
    IF v_d < (now() AT TIME ZONE v_tz)::date THEN RETURN NULL; END IF;
    v_lt := current_setting('lock_timeout');
    BEGIN
      PERFORM set_config('lock_timeout', '1500ms', true);
      IF TG_OP = 'UPDATE' AND OLD.date IS DISTINCT FROM NEW.date AND OLD.date >= (now() AT TIME ZONE v_tz)::date THEN
        INSERT INTO grokbot_outbox (business_id, kind, ref, send_after)
        VALUES (v_bid, 'day', OLD.date::text, now() + interval '3 minutes')
        ON CONFLICT (business_id, kind, ref) WHERE status = 'pending'
        DO UPDATE SET last_at = now(), send_after = EXCLUDED.send_after;
      END IF;
      SELECT u.id, nullif(trim(coalesce(u.first_name, '') || ' ' || coalesce(u.last_name, '')), '')
        INTO v_user, v_name
        FROM users u WHERE u.auth_user_id = auth.uid() AND u.business_id = v_bid AND u.deleted_at IS NULL LIMIT 1;
      INSERT INTO grokbot_outbox (business_id, kind, ref, before, after, changed_by, changed_by_name, send_after)
      VALUES (v_bid, 'day', v_d::text, NULL, NULL, v_user, v_name, now() + interval '3 minutes')
      ON CONFLICT (business_id, kind, ref) WHERE status = 'pending'
      DO UPDATE SET last_at = now(), send_after = EXCLUDED.send_after,
                    changed_by = coalesce(EXCLUDED.changed_by, grokbot_outbox.changed_by),
                    changed_by_name = coalesce(EXCLUDED.changed_by_name, grokbot_outbox.changed_by_name);
      PERFORM set_config('lock_timeout', v_lt, true);
    EXCEPTION WHEN lock_not_available THEN
      -- The pending notice for this day is busy, so it exists; it is
      -- built from the live schedule when sent. Let the move save.
      PERFORM set_config('lock_timeout', v_lt, true);
    END;
    RETURN NULL;
  END IF;

  v_kind := CASE WHEN TG_TABLE_NAME = 'jobs' THEN 'job' ELSE 'client' END;
  v_b := CASE WHEN TG_OP = 'INSERT' THEN NULL
              ELSE grokbot_pick(to_jsonb(OLD), CASE WHEN v_kind = 'job' THEN grokbot_job_fields() ELSE grokbot_client_fields() END) END;
  v_a := CASE WHEN TG_OP = 'DELETE' THEN NULL
              ELSE grokbot_pick(to_jsonb(NEW), CASE WHEN v_kind = 'job' THEN grokbot_job_fields() ELSE grokbot_client_fields() END) END;
  IF TG_OP = 'UPDATE' AND cardinality(grokbot_changes(v_kind, v_b, v_a)) = 0 THEN RETURN NULL; END IF;
  v_ref := coalesce(v_a ->> 'id', v_b ->> 'id');
  v_quiet := interval '2 minutes';

  SELECT u.id, nullif(trim(coalesce(u.first_name, '') || ' ' || coalesce(u.last_name, '')), '')
    INTO v_user, v_name
    FROM users u WHERE u.auth_user_id = auth.uid() AND u.business_id = v_bid AND u.deleted_at IS NULL LIMIT 1;

  INSERT INTO grokbot_outbox (business_id, kind, ref, before, after, changed_by, changed_by_name, send_after)
  VALUES (v_bid, v_kind, v_ref, v_b, v_a, v_user, v_name, now() + v_quiet)
  ON CONFLICT (business_id, kind, ref) WHERE status = 'pending'
  DO UPDATE SET after = EXCLUDED.after, last_at = now(), send_after = EXCLUDED.send_after,
                changed_by = coalesce(EXCLUDED.changed_by, grokbot_outbox.changed_by),
                changed_by_name = coalesce(EXCLUDED.changed_by_name, grokbot_outbox.changed_by_name);
  RETURN NULL;
END $function$;
