-- 151: Grokbot key.
-- The Grokbot address answers 401 "Use Authorization: Bearer <key>". The
-- owner pastes the key in Admin -> Grokbot; it is kept in Vault (like the
-- address), sent as Authorization: Bearer <key>, and only its last 4
-- characters are ever shown. Saving a key re-sends changes that were turned
-- away for lacking it (401).

ALTER TABLE public.grokbot_hooks ADD COLUMN IF NOT EXISTS key_secret_id uuid;
ALTER TABLE public.grokbot_hooks ADD COLUMN IF NOT EXISTS key_hint text;

CREATE OR REPLACE FUNCTION public.set_grokbot_key(p_business_id uuid, p_key text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_key text := trim(coalesce(p_key, '')); v_old uuid;
BEGIN
  IF agent_caller_role(p_business_id) IS DISTINCT FROM 'owner' THEN
    RAISE EXCEPTION 'Only the owner can set the Grokbot key' USING ERRCODE = '42501';
  END IF;
  SELECT key_secret_id INTO v_old FROM grokbot_hooks WHERE business_id = p_business_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Save the Grokbot address first'; END IF;
  v_key := regexp_replace(v_key, '^bearer\s+', '', 'i');
  IF v_key = '' THEN
    -- empty key: stop sending one
    UPDATE grokbot_hooks SET key_secret_id = NULL, key_hint = NULL, updated_at = now() WHERE business_id = p_business_id;
    IF v_old IS NOT NULL THEN DELETE FROM vault.secrets WHERE id = v_old; END IF;
    RETURN;
  END IF;
  IF v_key ~ '\s' OR length(v_key) < 8 OR length(v_key) > 4000 THEN
    RAISE EXCEPTION 'That does not look like a key. Paste just the key, with no spaces.';
  END IF;
  IF v_old IS NOT NULL THEN
    PERFORM vault.update_secret(v_old, v_key);
  ELSE
    v_old := vault.create_secret(v_key, 'grokbot_key_' || p_business_id::text, 'Grokbot key');
  END IF;
  UPDATE grokbot_hooks SET key_secret_id = v_old, key_hint = '...' || right(v_key, 4), last_error = NULL,
         consecutive_failures = 0, updated_at = now()
   WHERE business_id = p_business_id;
  -- Send again what Grokbot turned away for want of a key.
  UPDATE grokbot_outbox SET status = 'retry', attempts = 0, send_after = now(), last_error = NULL
   WHERE business_id = p_business_id AND status IN ('retry', 'failed') AND response_status = 401;
END $$;

CREATE OR REPLACE FUNCTION public.grokbot_send_due()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  r record; o record; v_payload jsonb; v_url text; v_req bigint; n integer := 0; v_err text;
  v_key text; v_headers jsonb;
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
    SELECT ds.decrypted_secret, dk.decrypted_secret INTO v_url, v_key
      FROM grokbot_hooks h JOIN vault.decrypted_secrets ds ON ds.id = h.vault_secret_id
      LEFT JOIN vault.decrypted_secrets dk ON dk.id = h.key_secret_id
     WHERE h.business_id = o.business_id;
    IF v_url IS NULL THEN CONTINUE; END IF;
    v_headers := jsonb_build_object('Content-Type', 'application/json', 'User-Agent', 'Penta-Grokbot/1');
    IF v_key IS NOT NULL THEN v_headers := v_headers || jsonb_build_object('Authorization', 'Bearer ' || v_key); END IF;
    v_req := net.http_post(url := v_url, body := v_payload, headers := v_headers, timeout_milliseconds := 15000);
    UPDATE grokbot_outbox SET status = 'sending', attempts = attempts + 1, last_attempt_at = now(), request_id = v_req,
           payload = v_payload, event = v_payload ->> 'event', summary = v_payload ->> 'summary'
     WHERE id = o.id;
    n := n + 1;
  END LOOP;
  RETURN n;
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
    'has_key', h.key_secret_id IS NOT NULL, 'key_hint', h.key_hint,
    'last_ok_at', h.last_ok_at, 'last_error', h.last_error, 'consecutive_failures', coalesce(h.consecutive_failures, 0),
    'waiting', (SELECT count(*) FROM grokbot_outbox WHERE business_id = p_business_id AND status IN ('pending', 'retry', 'sending')),
    'failed', (SELECT count(*) FROM grokbot_outbox WHERE business_id = p_business_id AND status = 'failed'),
    'recent', v_recent);
END $$;

CREATE OR REPLACE FUNCTION public.remove_grokbot_webhook(p_business_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_old uuid; v_key uuid;
BEGIN
  IF agent_caller_role(p_business_id) IS DISTINCT FROM 'owner' THEN
    RAISE EXCEPTION 'Only the owner can remove Grokbot' USING ERRCODE = '42501';
  END IF;
  DELETE FROM grokbot_hooks WHERE business_id = p_business_id RETURNING vault_secret_id, key_secret_id INTO v_old, v_key;
  IF v_old IS NOT NULL THEN DELETE FROM vault.secrets WHERE id = v_old; END IF;
  IF v_key IS NOT NULL THEN DELETE FROM vault.secrets WHERE id = v_key; END IF;
  UPDATE grokbot_outbox SET status = 'skipped', last_error = 'Grokbot was removed'
   WHERE business_id = p_business_id AND status IN ('pending', 'retry');
END $$;

REVOKE ALL ON FUNCTION public.set_grokbot_key(uuid, text), public.grokbot_send_due(), public.get_grokbot_status(uuid),
  public.remove_grokbot_webhook(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_grokbot_key(uuid, text), public.get_grokbot_status(uuid),
  public.remove_grokbot_webhook(uuid) TO authenticated;
