-- 152: Penta API keys -- Grokbot (and later other tools) talk to the app
-- directly instead of clicking through screens.
--
--   * api_keys: the owner makes a key in Admin. Only a sha256 hash is
--     stored; the key itself is shown once. Each key has scopes:
--       read     look up days, cleans, clients, teams, staff
--       jobs     move / cancel / restore / add / edit cleans
--       clients  edit clients, add clients, add a client note
--       teams    put people on teams for a day, mark who is out
--   * api_key_log: every call, ok or not (what, which record, error).
--   * penta_api_call(key, action, args): the one entry point. Called only
--     by the penta-api Edge Function with the service role; never by
--     anon/authenticated.
--
-- Rules kept here, not in the caller:
--   * key / alarm / gate codes: never returned (key_code, gate_code are
--     not read) and text that looks like a code is refused.
--   * no customer messaging of any kind.
--   * 120 calls a minute per key.
--   * changes made with a key are NOT sent back to Grokbot's webhook
--     (the outbox only captures signed-in people), so there is no loop.

CREATE TABLE IF NOT EXISTS public.api_keys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  name text NOT NULL,
  key_hash text NOT NULL UNIQUE,
  key_hint text NOT NULL,
  scopes text[] NOT NULL,
  active boolean NOT NULL DEFAULT true,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz,
  revoked_at timestamptz,
  CONSTRAINT api_keys_scopes_ok CHECK (scopes <@ ARRAY['read','jobs','clients','teams']::text[] AND cardinality(scopes) > 0)
);
CREATE INDEX IF NOT EXISTS api_keys_business ON public.api_keys (business_id);

CREATE TABLE IF NOT EXISTS public.api_key_log (
  id bigserial PRIMARY KEY,
  key_id uuid NOT NULL REFERENCES public.api_keys(id) ON DELETE CASCADE,
  business_id uuid NOT NULL,
  at timestamptz NOT NULL DEFAULT now(),
  action text,
  ref text,
  ok boolean NOT NULL,
  error text,
  summary text
);
CREATE INDEX IF NOT EXISTS api_key_log_key_at ON public.api_key_log (key_id, at DESC);
CREATE INDEX IF NOT EXISTS api_key_log_business_at ON public.api_key_log (business_id, at DESC);

ALTER TABLE public.api_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.api_key_log ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.api_keys, public.api_key_log FROM anon, authenticated;

-- ── small helpers ──────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.api_hash(p_key text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = public, extensions, pg_temp AS $$
  SELECT encode(digest(p_key, 'sha256'), 'hex')
$$;

-- Text that looks like a key / alarm / gate code. Those never go in Penta.
CREATE OR REPLACE FUNCTION public.api_looks_like_code(t text) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$
  SELECT coalesce(t, '') ~* '(key|alarm|gate|lock ?box|door|garage|keypad)[^a-z0-9]{0,3}(code|pin|combo|#)'
      OR coalesce(t, '') ~* '\m(code|pin|combo)\M[^0-9a-z]{0,4}(is[^0-9a-z]{0,3})?[0-9]{3,}'
$$;

CREATE OR REPLACE FUNCTION public.api_err(msg text) RETURNS void
LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION '%', msg USING ERRCODE = 'P0001'; END $$;

CREATE OR REPLACE FUNCTION public.api_date(v text, label text DEFAULT 'date') RETURNS date
LANGUAGE plpgsql IMMUTABLE AS $$
BEGIN
  IF v IS NULL OR v !~ '^\d{4}-\d{2}-\d{2}$' THEN PERFORM api_err(label || ' must look like 2027-01-15'); END IF;
  RETURN v::date;
EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN
  PERFORM api_err(label || ' is not a real date'); RETURN NULL;
END $$;

-- '9:05', '09:05', '9:05 AM', '14:30' -> '09:05' / '14:30'
CREATE OR REPLACE FUNCTION public.api_time(v text) RETURNS text
LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE m text[]; h int; mi int;
BEGIN
  m := regexp_match(upper(trim(coalesce(v, ''))), '^(\d{1,2}):(\d{2})\s*(AM|PM)?$');
  IF m IS NULL THEN PERFORM api_err('time must look like 09:30 or 2:15 PM'); END IF;
  h := m[1]::int; mi := m[2]::int;
  IF m[3] = 'PM' AND h < 12 THEN h := h + 12; END IF;
  IF m[3] = 'AM' AND h = 12 THEN h := 0; END IF;
  IF h > 23 OR mi > 59 OR (m[3] IS NOT NULL AND m[1]::int > 12) THEN PERFORM api_err('time is not a real time'); END IF;
  RETURN lpad(h::text, 2, '0') || ':' || lpad(mi::text, 2, '0');
END $$;

CREATE OR REPLACE FUNCTION public.api_minutes(t text) RETURNS int
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN t ~ '^\d{1,2}:\d{2}' THEN split_part(t, ':', 1)::int * 60 + left(split_part(t, ':', 2), 2)::int END
$$;

CREATE OR REPLACE FUNCTION public.api_hhmm(m int) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN m IS NULL OR m < 0 OR m >= 1440 THEN NULL
              ELSE lpad((m / 60)::text, 2, '0') || ':' || lpad((m % 60)::text, 2, '0') END
$$;

CREATE OR REPLACE FUNCTION public.api_team(p_bid uuid, v text) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE t text;
BEGIN
  SELECT name INTO t FROM teams WHERE business_id = p_bid AND deleted_at IS NULL AND upper(name) = upper(trim(coalesce(v, ''))) LIMIT 1;
  IF t IS NULL THEN
    PERFORM api_err('No team called "' || coalesce(v, '') || '". Teams: ' ||
      coalesce((SELECT string_agg(name, ', ' ORDER BY display_order, name) FROM teams WHERE business_id = p_bid AND deleted_at IS NULL), 'none'));
  END IF;
  RETURN t;
END $$;

CREATE OR REPLACE FUNCTION public.api_client(p_bid uuid, a jsonb) RETURNS public.clients
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE c clients;
BEGIN
  IF a ? 'client_id' AND (a ->> 'client_id') ~* '^[0-9a-f-]{36}$' THEN
    SELECT * INTO c FROM clients WHERE business_id = p_bid AND id = (a ->> 'client_id')::uuid;
  ELSIF coalesce(a ->> 'customer_number', '') <> '' THEN
    SELECT * INTO c FROM clients WHERE business_id = p_bid AND external_id = a ->> 'customer_number' ORDER BY deleted_at NULLS FIRST LIMIT 1;
  ELSE
    PERFORM api_err('Give client_id or customer_number');
  END IF;
  IF c.id IS NULL THEN PERFORM api_err('Client not found'); END IF;
  RETURN c;
END $$;

CREATE OR REPLACE FUNCTION public.api_job(p_bid uuid, a jsonb) RETURNS public.jobs
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE j jobs;
BEGIN
  IF coalesce(a ->> 'job_id', '') !~* '^[0-9a-f-]{36}$' THEN PERFORM api_err('Give job_id'); END IF;
  SELECT * INTO j FROM jobs WHERE business_id = p_bid AND id = (a ->> 'job_id')::uuid;
  IF j.id IS NULL THEN PERFORM api_err('Clean not found'); END IF;
  RETURN j;
END $$;

CREATE OR REPLACE FUNCTION public.api_employee(p_bid uuid, a jsonb) RETURNS public.employees
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE e employees; n int; v text := trim(coalesce(a ->> 'employee_id', a ->> 'employee', ''));
BEGIN
  IF v ~* '^[0-9a-f-]{36}$' THEN
    SELECT * INTO e FROM employees WHERE business_id = p_bid AND id = v::uuid AND deleted_at IS NULL;
    IF e.id IS NULL THEN PERFORM api_err('Employee not found'); END IF;
    RETURN e;
  END IF;
  IF v = '' THEN PERFORM api_err('Give employee (full name) or employee_id'); END IF;
  SELECT count(*) INTO n FROM employees WHERE business_id = p_bid AND deleted_at IS NULL
     AND lower(first_name || ' ' || last_name) = lower(regexp_replace(v, '\s+', ' ', 'g'));
  IF n = 0 THEN PERFORM api_err('No employee called "' || v || '"'); END IF;
  IF n > 1 THEN PERFORM api_err('More than one employee is called "' || v || '". Use employee_id'); END IF;
  SELECT * INTO e FROM employees WHERE business_id = p_bid AND deleted_at IS NULL
     AND lower(first_name || ' ' || last_name) = lower(regexp_replace(v, '\s+', ' ', 'g'));
  RETURN e;
END $$;

-- What a caller sees for a client. Same fields as the Grokbot webhook,
-- plus ids. Never key_code / gate_code.
CREATE OR REPLACE FUNCTION public.api_client_view(p_bid uuid, c public.clients) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT jsonb_build_object('client_id', c.id) ||
         coalesce(grokbot_client_profile(p_bid, to_jsonb(c) - 'key_code' - 'gate_code'), '{}'::jsonb)
$$;

CREATE OR REPLACE FUNCTION public.api_job_out(p_bid uuid, j public.jobs) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT jsonb_build_object('job_id', j.id, 'customer_number', j.client_id) ||
         coalesce(grokbot_job_view(to_jsonb(j)), '{}'::jsonb) ||
         jsonb_strip_nulls(jsonb_build_object('customer', (
           SELECT jsonb_strip_nulls(jsonb_build_object('client_id', c.id,
                    'name', nullif(trim(coalesce(c.first_name, '') || ' ' || coalesce(c.last_name, '')), ''),
                    'full_address', nullif(trim(both ', ' FROM concat_ws(', ', nullif(c.address, ''), nullif(c.city, ''),
                       nullif(trim(coalesce(c.state, '') || ' ' || coalesce(c.zip_code, '')), ''))), ''),
                    'phone', c.phone))
             FROM clients c WHERE c.business_id = p_bid AND c.external_id = j.client_id
             ORDER BY c.deleted_at NULLS FIRST LIMIT 1)))
$$;

CREATE OR REPLACE FUNCTION public.api_day_teams(p_bid uuid, d date) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT jsonb_build_object(
    'teams', coalesce((SELECT jsonb_object_agg(team, people) FROM (
        SELECT da.team, jsonb_agg(jsonb_build_object('employee_id', e.id, 'name', e.first_name || ' ' || e.last_name) ORDER BY e.first_name) people
          FROM daily_assignments da JOIN employees e ON e.id = da.employee_id
         WHERE da.business_id = p_bid AND da.date = d AND da.deleted_at IS NULL AND da.team <> 'OFF'
         GROUP BY da.team) t), '{}'::jsonb),
    'out', coalesce((SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object('employee_id', e.id, 'name', e.first_name || ' ' || e.last_name,
                                     'reason', da.status_type, 'notes', da.notes)) ORDER BY e.first_name)
          FROM daily_assignments da JOIN employees e ON e.id = da.employee_id
         WHERE da.business_id = p_bid AND da.date = d AND da.deleted_at IS NULL AND da.team = 'OFF'), '[]'::jsonb))
$$;

-- Columns a key may set on a client (never codes, money balances, ids).
CREATE OR REPLACE FUNCTION public.api_client_columns() RETURNS text[]
LANGUAGE sql IMMUTABLE AS $$
  SELECT ARRAY['first_name','last_name','address','city','state','zip_code','phone','email','frequency','frequency_days',
               'preferred_day','preferred_time','preferred_time_window','current_price','package','sqft','bedrooms','bathrooms',
               'property_type','pet_info','parking_instructions','notes','status','pause_start','pause_end','pause_reason']
$$;

CREATE OR REPLACE FUNCTION public.api_set_client(p_id uuid, f jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE k text; v_sets text[] := '{}'; v_type text;
BEGIN
  IF f IS NULL OR jsonb_typeof(f) <> 'object' OR f = '{}'::jsonb THEN PERFORM api_err('Give fields: { ... }'); END IF;
  FOR k IN SELECT jsonb_object_keys(f) LOOP
    IF k IN ('key_code', 'gate_code', 'alarm_code') THEN
      PERFORM api_err('Key, alarm and gate codes are never stored in Penta. Keep them in MaidsCore.');
    END IF;
    IF NOT (k = ANY (api_client_columns())) THEN
      PERFORM api_err('Unknown or locked field: ' || k || '. Allowed: ' || array_to_string(api_client_columns(), ', '));
    END IF;
    IF jsonb_typeof(f -> k) = 'string' AND api_looks_like_code(f ->> k) THEN
      PERFORM api_err('That ' || k || ' looks like a key/alarm code. Codes stay in MaidsCore only.');
    END IF;
    SELECT format_type(a.atttypid, a.atttypmod) INTO v_type FROM pg_attribute a
     WHERE a.attrelid = 'public.clients'::regclass AND a.attname = k AND NOT a.attisdropped;
    IF v_type IS NULL THEN PERFORM api_err('Unknown field: ' || k); END IF;
    v_sets := v_sets || format('%I = ($1 ->> %L)::%s', k, k, v_type);
  END LOOP;
  BEGIN
    EXECUTE format('UPDATE clients SET %s WHERE id = $2', array_to_string(v_sets, ', ')) USING f, p_id;
  EXCEPTION WHEN invalid_text_representation OR datetime_field_overflow OR invalid_datetime_format
             OR numeric_value_out_of_range OR check_violation OR not_null_violation THEN
    PERFORM api_err('A field has a value Penta cannot use: ' || SQLERRM);
  END;
END $$;

-- ── the one entry point ────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.penta_api_call(p_key text, p_action text, p_args jsonb DEFAULT '{}'::jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  k api_keys;
  a jsonb := coalesce(p_args, '{}'::jsonb);
  v_bid uuid;
  v_need text;
  v_out jsonb;
  v_ref text;
  v_sum text;
  j jobs; j2 jobs; c clients; e employees;
  d date; t text; v_team text; v_shift int; v_note text; v_type text; v_q text; v_digits text;
BEGIN
  IF coalesce(p_key, '') = '' THEN RAISE EXCEPTION 'Invalid API key' USING ERRCODE = '28000'; END IF;
  SELECT * INTO k FROM api_keys WHERE key_hash = api_hash(p_key) AND active AND revoked_at IS NULL;
  IF k.id IS NULL THEN RAISE EXCEPTION 'Invalid API key' USING ERRCODE = '28000'; END IF;
  v_bid := k.business_id;

  IF (SELECT count(*) FROM api_key_log WHERE key_id = k.id AND at > now() - interval '1 minute') >= 120 THEN
    RAISE EXCEPTION 'Too many calls: 120 a minute per key' USING ERRCODE = '54000';
  END IF;
  UPDATE api_keys SET last_used_at = now() WHERE id = k.id;

  v_need := CASE
    WHEN p_action IN ('help', 'get_day', 'get_job', 'find_clients', 'get_client', 'list_teams', 'list_employees') THEN 'read'
    WHEN p_action IN ('move_job', 'cancel_job', 'restore_job', 'add_job', 'update_job') THEN 'jobs'
    WHEN p_action IN ('update_client', 'add_client', 'add_client_note') THEN 'clients'
    WHEN p_action IN ('set_team', 'mark_out', 'remove_from_day') THEN 'teams'
  END;
  IF v_need IS NULL THEN
    INSERT INTO api_key_log (key_id, business_id, action, ok, error) VALUES (k.id, v_bid, left(p_action, 60), false, 'unknown action');
    RETURN jsonb_build_object('ok', false, 'error', 'Unknown action "' || coalesce(p_action, '') || '". Call action "help" for the list.');
  END IF;
  IF p_action <> 'help' AND NOT (v_need = ANY (k.scopes)) THEN
    INSERT INTO api_key_log (key_id, business_id, action, ok, error) VALUES (k.id, v_bid, p_action, false, 'not allowed');
    RETURN jsonb_build_object('ok', false, 'error', 'This key is not allowed to ' || p_action || ' (needs "' || v_need || '")');
  END IF;

  BEGIN
    CASE p_action
    WHEN 'help' THEN
      v_out := jsonb_build_object('key', k.name, 'scopes', to_jsonb(k.scopes), 'actions', jsonb_build_object(
        'get_day', '{date}', 'get_job', '{job_id}', 'find_clients', '{query}', 'get_client', '{client_id | customer_number}',
        'list_teams', '{}', 'list_employees', '{}',
        'move_job', '{job_id, date?, time?, team?}', 'cancel_job', '{job_id, reason?, type?: client_initiated|company_closure}',
        'restore_job', '{job_id}', 'add_job', '{client_id | customer_number, date, time, team?, price?, duration_minutes?, notes?}',
        'update_job', '{job_id, price?, duration_minutes?, notes?}',
        'update_client', '{client_id | customer_number, fields: {...}}', 'add_client', '{customer_number, fields: {first_name, ...}}',
        'add_client_note', '{client_id | customer_number, note}',
        'set_team', '{date, employee | employee_id, team}', 'mark_out', '{date, employee | employee_id, reason, notes?}',
        'remove_from_day', '{date, employee | employee_id}'));

    WHEN 'get_day' THEN
      d := api_date(a ->> 'date');
      v_ref := d::text;
      v_out := jsonb_build_object('date', d, 'date_label', grokbot_date_label(d),
        'cleans', coalesce((SELECT jsonb_agg(api_job_out(v_bid, x) ORDER BY x.team, x.time) FROM jobs x
                             WHERE x.business_id = v_bid AND x.date = d), '[]'::jsonb)) || api_day_teams(v_bid, d);

    WHEN 'get_job' THEN
      j := api_job(v_bid, a); v_ref := j.id::text;
      v_out := jsonb_build_object('clean', api_job_out(v_bid, j));

    WHEN 'find_clients' THEN
      v_q := trim(coalesce(a ->> 'query', ''));
      IF length(v_q) < 2 THEN PERFORM api_err('query needs at least 2 characters'); END IF;
      v_digits := regexp_replace(v_q, '\D', '', 'g');
      v_ref := left(v_q, 60);
      v_out := jsonb_build_object('clients', coalesce((SELECT jsonb_agg(api_client_view(v_bid, x) ORDER BY x.last_name, x.first_name)
          FROM clients x WHERE x.id IN (
          SELECT x.id FROM clients x WHERE x.business_id = v_bid AND x.deleted_at IS NULL AND (
                 (x.first_name || ' ' || coalesce(x.last_name, '')) ILIKE '%' || v_q || '%'
              OR coalesce(x.address, '') ILIKE '%' || v_q || '%'
              OR x.external_id = v_q
              OR (length(v_digits) >= 7 AND regexp_replace(coalesce(x.phone, ''), '\D', '', 'g') LIKE '%' || v_digits || '%'))
          ORDER BY x.status, x.last_name, x.first_name LIMIT 20)), '[]'::jsonb));

    WHEN 'get_client' THEN
      c := api_client(v_bid, a); v_ref := c.external_id;
      v_out := jsonb_build_object('client', api_client_view(v_bid, c),
        'upcoming_cleans', coalesce((SELECT jsonb_agg(api_job_out(v_bid, x) ORDER BY x.date, x.time) FROM jobs x WHERE x.id IN (
            SELECT y.id FROM jobs y WHERE y.business_id = v_bid AND y.client_id = c.external_id AND y.date >= current_date
             ORDER BY y.date, y.time LIMIT 12)), '[]'::jsonb));

    WHEN 'list_teams' THEN
      v_out := jsonb_build_object('teams', coalesce((SELECT jsonb_agg(name ORDER BY display_order, name) FROM teams
                                                     WHERE business_id = v_bid AND deleted_at IS NULL), '[]'::jsonb));

    WHEN 'list_employees' THEN
      v_out := jsonb_build_object('employees', coalesce((SELECT jsonb_agg(jsonb_build_object('employee_id', id,
                 'name', first_name || ' ' || last_name) ORDER BY first_name, last_name) FROM employees
                 WHERE business_id = v_bid AND deleted_at IS NULL AND coalesce(status, 'active') = 'active'), '[]'::jsonb));

    WHEN 'move_job' THEN
      j := api_job(v_bid, a); v_ref := j.id::text;
      IF j.status <> 'scheduled' THEN PERFORM api_err('Only a scheduled clean can be moved (this one is ' || j.status || ')'); END IF;
      IF NOT (a ? 'date' OR a ? 'time' OR a ? 'team') THEN PERFORM api_err('Give date, time and/or team'); END IF;
      j2 := j;
      IF a ? 'date' THEN j2.date := api_date(a ->> 'date'); END IF;
      IF a ? 'time' THEN
        j2.time := api_time(a ->> 'time');
        v_shift := api_minutes(j2.time) - api_minutes(j.time);
        IF v_shift IS NOT NULL AND api_minutes(j.end_time) IS NOT NULL THEN j2.end_time := coalesce(api_hhmm(api_minutes(j.end_time) + v_shift), j.end_time); END IF;
      END IF;
      IF a ? 'team' THEN j2.team := api_team(v_bid, a ->> 'team'); END IF;
      UPDATE jobs SET date = j2.date, time = j2.time, end_time = j2.end_time, team = j2.team WHERE id = j.id RETURNING * INTO j2;
      v_sum := concat_ws(' ', j.date || ' ' || coalesce(j.time, '') || ' ' || coalesce(j.team, ''), '->',
                         j2.date || ' ' || coalesce(j2.time, '') || ' ' || coalesce(j2.team, ''));
      v_out := jsonb_build_object('before', api_job_out(v_bid, j), 'clean', api_job_out(v_bid, j2));

    WHEN 'cancel_job' THEN
      j := api_job(v_bid, a); v_ref := j.id::text;
      IF j.status = 'cancelled' THEN PERFORM api_err('That clean is already cancelled'); END IF;
      IF j.status = 'completed' THEN PERFORM api_err('That clean is already done'); END IF;
      v_type := coalesce(nullif(a ->> 'type', ''), 'client_initiated');
      IF v_type NOT IN ('client_initiated', 'company_closure') THEN PERFORM api_err('type must be client_initiated or company_closure'); END IF;
      IF api_looks_like_code(a ->> 'reason') THEN PERFORM api_err('The reason looks like a key/alarm code. Codes stay in MaidsCore only.'); END IF;
      UPDATE jobs SET status = 'cancelled', cancel_reason = nullif(left(a ->> 'reason', 500), ''), cancellation_type = v_type,
             cancelled_at = now() WHERE id = j.id RETURNING * INTO j2;
      v_sum := 'cancelled ' || j.date || ' ' || coalesce(j.time, '');
      v_out := jsonb_build_object('clean', api_job_out(v_bid, j2));

    WHEN 'restore_job' THEN
      j := api_job(v_bid, a); v_ref := j.id::text;
      IF j.status <> 'cancelled' THEN PERFORM api_err('That clean is not cancelled'); END IF;
      UPDATE jobs SET status = 'scheduled', cancel_reason = NULL, cancellation_type = NULL, cancelled_at = NULL, cancelled_by = NULL
       WHERE id = j.id RETURNING * INTO j2;
      v_sum := 'restored ' || j.date || ' ' || coalesce(j.time, '');
      v_out := jsonb_build_object('clean', api_job_out(v_bid, j2));

    WHEN 'add_job' THEN
      c := api_client(v_bid, a);
      IF c.deleted_at IS NOT NULL THEN PERFORM api_err('That client was removed from Penta'); END IF;
      d := api_date(a ->> 'date'); t := api_time(a ->> 'time');
      v_team := CASE WHEN coalesce(a ->> 'team', '') <> '' THEN api_team(v_bid, a ->> 'team') END;
      IF api_looks_like_code(a ->> 'notes') THEN PERFORM api_err('Those notes look like a key/alarm code. Codes stay in MaidsCore only.'); END IF;
      IF EXISTS (SELECT 1 FROM jobs WHERE business_id = v_bid AND client_id = c.external_id AND date = d AND time = t AND status <> 'cancelled') THEN
        PERFORM api_err('That client already has a clean at that date and time');
      END IF;
      INSERT INTO jobs (business_id, client_id, date, time, end_time, team, status, price, duration_minutes, notes, projection_source)
      VALUES (v_bid, c.external_id, d, t,
              CASE WHEN (a ->> 'duration_minutes') ~ '^\d{1,4}$' THEN api_hhmm(api_minutes(t) + (a ->> 'duration_minutes')::int) END,
              v_team, 'scheduled',
              coalesce(CASE WHEN (a ->> 'price') ~ '^\d+(\.\d{1,2})?$' THEN (a ->> 'price')::numeric END, c.current_price),
              CASE WHEN (a ->> 'duration_minutes') ~ '^\d{1,4}$' THEN (a ->> 'duration_minutes')::int END,
              nullif(left(a ->> 'notes', 2000), ''), 'manual')
      RETURNING * INTO j2;
      v_ref := j2.id::text; v_sum := 'added ' || d || ' ' || t || coalesce(' ' || v_team, '');
      v_out := jsonb_build_object('clean', api_job_out(v_bid, j2));

    WHEN 'update_job' THEN
      j := api_job(v_bid, a); v_ref := j.id::text;
      IF NOT (a ? 'price' OR a ? 'duration_minutes' OR a ? 'notes') THEN PERFORM api_err('Give price, duration_minutes and/or notes'); END IF;
      IF a ? 'price' AND coalesce(a ->> 'price', '') !~ '^\d+(\.\d{1,2})?$' THEN PERFORM api_err('price must be a number like 150 or 149.50'); END IF;
      IF a ? 'duration_minutes' AND coalesce(a ->> 'duration_minutes', '') !~ '^\d{1,4}$' THEN PERFORM api_err('duration_minutes must be a whole number'); END IF;
      IF api_looks_like_code(a ->> 'notes') THEN PERFORM api_err('Those notes look like a key/alarm code. Codes stay in MaidsCore only.'); END IF;
      UPDATE jobs SET
        price = CASE WHEN a ? 'price' THEN (a ->> 'price')::numeric ELSE price END,
        duration_minutes = CASE WHEN a ? 'duration_minutes' THEN (a ->> 'duration_minutes')::int ELSE duration_minutes END,
        end_time = CASE WHEN a ? 'duration_minutes' AND api_minutes(time) IS NOT NULL
                        THEN coalesce(api_hhmm(api_minutes(time) + (a ->> 'duration_minutes')::int), end_time) ELSE end_time END,
        notes = CASE WHEN a ? 'notes' THEN nullif(left(a ->> 'notes', 2000), '') ELSE notes END
      WHERE id = j.id RETURNING * INTO j2;
      v_out := jsonb_build_object('before', api_job_out(v_bid, j), 'clean', api_job_out(v_bid, j2));

    WHEN 'update_client' THEN
      c := api_client(v_bid, a); v_ref := c.external_id;
      PERFORM api_set_client(c.id, a -> 'fields');
      SELECT * INTO c FROM clients WHERE id = c.id;
      v_sum := 'changed ' || (SELECT string_agg(x, ', ') FROM jsonb_object_keys(a -> 'fields') x);
      v_out := jsonb_build_object('client', api_client_view(v_bid, c));

    WHEN 'add_client' THEN
      IF coalesce(a ->> 'customer_number', '') = '' THEN PERFORM api_err('Give customer_number (the MaidsCore customer number)'); END IF;
      IF EXISTS (SELECT 1 FROM clients WHERE business_id = v_bid AND external_id = a ->> 'customer_number') THEN
        PERFORM api_err('A client with that customer_number is already in Penta');
      END IF;
      IF coalesce(a -> 'fields' ->> 'first_name', '') = '' THEN PERFORM api_err('fields.first_name is required'); END IF;
      INSERT INTO clients (business_id, external_id, first_name) VALUES (v_bid, left(a ->> 'customer_number', 40), a -> 'fields' ->> 'first_name')
      RETURNING * INTO c;
      PERFORM api_set_client(c.id, a -> 'fields');
      SELECT * INTO c FROM clients WHERE id = c.id;
      v_ref := c.external_id; v_sum := 'added client';
      v_out := jsonb_build_object('client', api_client_view(v_bid, c));

    WHEN 'add_client_note' THEN
      c := api_client(v_bid, a); v_ref := c.external_id;
      v_note := trim(coalesce(a ->> 'note', ''));
      IF v_note = '' THEN PERFORM api_err('Give note'); END IF;
      IF api_looks_like_code(v_note) THEN PERFORM api_err('That note looks like a key/alarm code. Codes stay in MaidsCore only.'); END IF;
      UPDATE clients SET notes = concat_ws(E'\n', nullif(notes, ''),
             '[' || to_char((now() AT TIME ZONE 'America/New_York')::date, 'Mon DD') || '] ' || left(v_note, 1000))
       WHERE id = c.id RETURNING * INTO c;
      v_out := jsonb_build_object('client', api_client_view(v_bid, c));

    WHEN 'set_team', 'mark_out', 'remove_from_day' THEN
      d := api_date(a ->> 'date'); e := api_employee(v_bid, a);
      v_ref := d::text;
      IF p_action = 'set_team' THEN
        v_team := api_team(v_bid, a ->> 'team'); v_type := NULL; v_note := NULL;
      ELSIF p_action = 'mark_out' THEN
        v_team := 'OFF';
        v_type := coalesce(nullif(a ->> 'reason', ''), 'excused_absence');
        IF v_type NOT IN ('vacation', 'excused_absence', 'unexcused_absence', 'no_call_no_show', 'not_scheduled') THEN
          PERFORM api_err('reason must be vacation, excused_absence, unexcused_absence, no_call_no_show or not_scheduled');
        END IF;
        v_note := nullif(left(a ->> 'notes', 500), '');
      END IF;
      UPDATE daily_assignments SET deleted_at = now()
       WHERE business_id = v_bid AND date = d AND employee_id = e.id AND deleted_at IS NULL;
      IF p_action <> 'remove_from_day' THEN
        INSERT INTO daily_assignments (business_id, date, team, employee_id, status_type, notes)
        VALUES (v_bid, d, v_team, e.id, v_type, v_note);
      END IF;
      v_sum := e.first_name || ' ' || e.last_name || ' -> ' || coalesce(v_team, 'not on a team') || coalesce(' (' || v_type || ')', '');
      v_out := jsonb_build_object('date', d) || api_day_teams(v_bid, d);
    END CASE;
  EXCEPTION WHEN OTHERS THEN
    -- everything inside the block is undone; the failure is logged.
    INSERT INTO api_key_log (key_id, business_id, action, ref, ok, error) VALUES (k.id, v_bid, p_action, left(v_ref, 80), false, left(SQLERRM, 300));
    RETURN jsonb_build_object('ok', false, 'error', SQLERRM);
  END;

  INSERT INTO api_key_log (key_id, business_id, action, ref, ok, summary)
  VALUES (k.id, v_bid, p_action, left(v_ref, 80), true, left(v_sum, 300));
  RETURN jsonb_build_object('ok', true) || coalesce(v_out, '{}'::jsonb);
END $$;

-- ── owner tools (Admin -> API keys) ────────────────────────────────────

CREATE OR REPLACE FUNCTION public.create_api_key(p_business_id uuid, p_name text, p_scopes text[])
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp AS $$
DECLARE v_key text; v_id uuid; v_name text := trim(coalesce(p_name, ''));
BEGIN
  IF agent_caller_role(p_business_id) IS DISTINCT FROM 'owner' THEN
    RAISE EXCEPTION 'Only the owner can make API keys' USING ERRCODE = '42501';
  END IF;
  IF v_name = '' OR length(v_name) > 60 THEN RAISE EXCEPTION 'Give the key a short name, like Grokbot'; END IF;
  IF p_scopes IS NULL OR cardinality(p_scopes) = 0 OR NOT (p_scopes <@ ARRAY['read','jobs','clients','teams']::text[]) THEN
    RAISE EXCEPTION 'Pick what the key may do: read, jobs, clients, teams';
  END IF;
  IF (SELECT count(*) FROM api_keys WHERE business_id = p_business_id AND active) >= 10 THEN
    RAISE EXCEPTION 'You already have 10 keys. Turn one off first.';
  END IF;
  v_key := 'pk_' || encode(gen_random_bytes(24), 'hex');
  INSERT INTO api_keys (business_id, name, key_hash, key_hint, scopes, created_by)
  VALUES (p_business_id, v_name, api_hash(v_key), '...' || right(v_key, 4),
          ARRAY(SELECT DISTINCT s FROM unnest(p_scopes) s ORDER BY 1), agent_caller_user_id(p_business_id))
  RETURNING id INTO v_id;
  RETURN jsonb_build_object('id', v_id, 'key', v_key);
END $$;

CREATE OR REPLACE FUNCTION public.revoke_api_key(p_business_id uuid, p_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF agent_caller_role(p_business_id) IS DISTINCT FROM 'owner' THEN
    RAISE EXCEPTION 'Only the owner can turn off API keys' USING ERRCODE = '42501';
  END IF;
  UPDATE api_keys SET active = false, revoked_at = now() WHERE business_id = p_business_id AND id = p_id AND active;
END $$;

CREATE OR REPLACE FUNCTION public.list_api_keys(p_business_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF agent_caller_role(p_business_id) IS DISTINCT FROM 'owner' THEN
    RAISE EXCEPTION 'Only the owner can see API keys' USING ERRCODE = '42501';
  END IF;
  RETURN jsonb_build_object(
    'keys', coalesce((SELECT jsonb_agg(jsonb_build_object('id', id, 'name', name, 'hint', key_hint, 'scopes', to_jsonb(scopes),
              'active', active, 'created_at', created_at, 'last_used_at', last_used_at) ORDER BY active DESC, created_at DESC)
              FROM api_keys WHERE business_id = p_business_id), '[]'::jsonb),
    'recent', coalesce((SELECT jsonb_agg(x ORDER BY x.at DESC) FROM (
              SELECT l.at, k.name AS key_name, l.action, l.ok, l.error, l.summary FROM api_key_log l JOIN api_keys k ON k.id = l.key_id
               WHERE l.business_id = p_business_id ORDER BY l.at DESC LIMIT 25) x), '[]'::jsonb));
END $$;

-- Keep the log to 90 days.
CREATE OR REPLACE FUNCTION public.api_key_log_trim() RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  DELETE FROM api_key_log WHERE at < now() - interval '90 days'
$$;
DO $$ BEGIN
  PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname = 'api-key-log-trim';
  PERFORM cron.schedule('api-key-log-trim', '17 4 * * *', 'SELECT public.api_key_log_trim()');
END $$;

-- Who may call what.
REVOKE ALL ON FUNCTION public.penta_api_call(text, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.penta_api_call(text, text, jsonb) TO service_role;
DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY['api_hash(text)','api_looks_like_code(text)','api_err(text)','api_date(text,text)','api_time(text)',
    'api_minutes(text)','api_hhmm(integer)','api_team(uuid,text)','api_client(uuid,jsonb)','api_job(uuid,jsonb)',
    'api_employee(uuid,jsonb)','api_client_view(uuid,public.clients)','api_job_out(uuid,public.jobs)','api_day_teams(uuid,date)',
    'api_client_columns()','api_set_client(uuid,jsonb)','api_key_log_trim()'] LOOP
    EXECUTE 'REVOKE ALL ON FUNCTION public.' || f || ' FROM PUBLIC, anon, authenticated';
  END LOOP;
END $$;
REVOKE ALL ON FUNCTION public.create_api_key(uuid, text, text[]) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.revoke_api_key(uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.list_api_keys(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_api_key(uuid, text, text[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.revoke_api_key(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.list_api_keys(uuid) TO authenticated;
