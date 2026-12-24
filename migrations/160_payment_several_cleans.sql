-- 160: one check can pay several cleans.
--
-- Tom's first big stack (2026-12-24): a client pays a month ahead, one
-- check per address: $532 = 2 cleans at $266, $1,816 = 4 cleans at $454,
-- all in January. A payment had one job_id, so Claire couldn't match them.
--
-- payments.job_ids: every clean the payment covers (job_id stays the first
-- one, so everything that reads job_id keeps working). Only the server
-- (read-payment-photo, service role) sets it; the guard keeps the app from
-- writing it, like expected_amount.
-- Grokbot: a payment for several cleans says so ("for 4 cleans: Wed Jan 6,
-- ...") and carries them in "cleans".
-- read-payment-photo also reads the client's address now, to tell two
-- accounts of the same person apart from the address printed on a check.

ALTER TABLE public.payments ADD COLUMN IF NOT EXISTS job_ids uuid[];

GRANT SELECT (address) ON public.clients TO service_role;

CREATE OR REPLACE FUNCTION public.payments_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_role text; v_uid uuid; v_price numeric;
BEGIN
  IF coalesce(auth.role(), '') <> 'authenticated' THEN RETURN NEW; END IF;   -- service_role / SQL
  SELECT u.role::text, u.id INTO v_role, v_uid FROM users u
   WHERE u.auth_user_id = auth.uid() AND u.business_id = NEW.business_id AND u.deleted_at IS NULL LIMIT 1;

  IF TG_OP = 'INSERT' THEN
    IF NEW.review_status IS NOT NULL OR NEW.photo_path IS NOT NULL THEN
      -- photo payments always start unread
      IF NEW.job_id IS NOT NULL THEN
        SELECT j.price INTO v_price FROM jobs j WHERE j.id = NEW.job_id AND j.business_id = NEW.business_id;
      END IF;
      NEW.review_status := 'reading';
      NEW.expected_amount := v_price;
    END IF;
    NEW.review_reasons := NULL; NEW.reviewed_by := NULL; NEW.reviewed_at := NULL; NEW.job_ids := NULL;
    NEW.ocr_results := NULL; NEW.ocr_status := NULL; NEW.ocr_confidence := NULL; NEW.ocr_processed_at := NULL;
    RETURN NEW;
  END IF;

  -- UPDATE (RLS lets only owner / admin / manager get here)
  IF NEW.ocr_results IS DISTINCT FROM OLD.ocr_results OR NEW.ocr_status IS DISTINCT FROM OLD.ocr_status
     OR NEW.ocr_confidence IS DISTINCT FROM OLD.ocr_confidence OR NEW.ocr_processed_at IS DISTINCT FROM OLD.ocr_processed_at
     OR NEW.expected_amount IS DISTINCT FROM OLD.expected_amount OR NEW.review_reasons IS DISTINCT FROM OLD.review_reasons
     OR NEW.job_ids IS DISTINCT FROM OLD.job_ids THEN
    RAISE EXCEPTION 'Only Claire writes what she read from the photo';
  END IF;
  IF NEW.review_status IS DISTINCT FROM OLD.review_status THEN
    IF NEW.review_status <> 'approved' OR coalesce(v_role, '') NOT IN ('owner', 'admin', 'manager') THEN
      RAISE EXCEPTION 'Only an owner or manager can approve a payment';
    END IF;
    NEW.reviewed_by := v_uid; NEW.reviewed_at := now();
  ELSE
    NEW.reviewed_by := OLD.reviewed_by; NEW.reviewed_at := OLD.reviewed_at;
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.grokbot_build_payload(p_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  o grokbot_outbox; p payments; v_biz text; v_client jsonb; v_job jsonb; v_nm text; v_ev text; v_sum text;
  v_method text; v_amt text; v_for text; v_by text; v_cleans jsonb; v_n int;
BEGIN
  SELECT * INTO o FROM grokbot_outbox WHERE id = p_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF o.kind <> 'payment' THEN RETURN grokbot_build_payload_core(p_id); END IF;

  SELECT * INTO p FROM payments WHERE id = o.ref::uuid AND business_id = o.business_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT name INTO v_biz FROM businesses WHERE id = o.business_id;

  IF p.voided THEN
    -- only take it back out of MaidsCore if it was sent there
    IF NOT EXISTS (SELECT 1 FROM grokbot_outbox y WHERE y.business_id = o.business_id AND y.kind = 'payment'
                     AND y.ref = o.ref AND y.id <> o.id AND y.status = 'sent' AND y.event = 'payment.received') THEN
      RETURN NULL;
    END IF;
    v_ev := 'payment.voided';
  ELSIF p.review_status IN ('matched', 'approved') THEN
    IF EXISTS (SELECT 1 FROM grokbot_outbox y WHERE y.business_id = o.business_id AND y.kind = 'payment'
                 AND y.ref = o.ref AND y.id <> o.id AND y.status IN ('sent', 'sending', 'retry') AND y.event = 'payment.received') THEN
      RETURN NULL;   -- already on its way
    END IF;
    v_ev := 'payment.received';
  ELSE
    RETURN NULL;
  END IF;

  SELECT grokbot_client_profile(o.business_id, grokbot_pick(to_jsonb(c), grokbot_client_fields()))
    INTO v_client FROM clients c WHERE c.id = p.client_id AND c.business_id = o.business_id;
  v_client := coalesce(v_client, '{}'::jsonb);
  v_nm := coalesce(v_client ->> 'name', 'a client');
  IF p.job_id IS NOT NULL THEN
    SELECT grokbot_job_view(grokbot_pick(to_jsonb(j), grokbot_job_fields())) INTO v_job
      FROM jobs j WHERE j.id = p.job_id AND j.business_id = o.business_id;
  END IF;

  -- one check can pay several cleans (job_ids, migration 160)
  v_n := coalesce(array_length(p.job_ids, 1), 0);
  IF v_n > 1 THEN
    SELECT jsonb_agg(grokbot_job_view(grokbot_pick(to_jsonb(j), grokbot_job_fields())) ORDER BY j.date, j.time)
      INTO v_cleans FROM jobs j WHERE j.id = ANY (p.job_ids) AND j.business_id = o.business_id;
  END IF;

  v_method := CASE p.method WHEN 'check' THEN 'check' || coalesce(' #' || nullif(p.check_number, ''), '')
                            WHEN 'cash' THEN 'cash' WHEN 'credit_card' THEN 'card' ELSE p.method END;
  v_amt := '$' || to_char(p.amount, 'FM999999990.00');
  IF v_n > 1 AND v_cleans IS NOT NULL THEN
    v_for := format(' for %s cleans: %s', jsonb_array_length(v_cleans),
                    (SELECT string_agg(x ->> 'date_label', ', ') FROM jsonb_array_elements(v_cleans) x));
  ELSE
    v_for := coalesce(' for the clean on ' || (v_job ->> 'date_label'), '');
  END IF;
  v_by := CASE WHEN p.review_status = 'approved' THEN 'checked by a manager' ELSE 'read and matched by Claire' END;

  IF v_ev = 'payment.received' THEN
    v_sum := format('Payment received: %s %s from %s%s (%s). Please log it in MaidsCore.', v_amt, v_method, v_nm, v_for, v_by);
  ELSE
    v_sum := format('Payment voided in Penta: %s %s from %s%s. Please remove it in MaidsCore.%s', v_amt, v_method, v_nm, v_for,
                    coalesce(' Reason: ' || nullif(p.void_reason, '') || '.', ''));
  END IF;

  RETURN jsonb_build_object('source', 'penta', 'version', 1, 'id', o.id, 'event', v_ev, 'business', v_biz,
           'changed_by', o.changed_by_name, 'changed_at', o.last_at, 'summary', v_sum,
           'client', v_client, 'clean', v_job,
           'payment', jsonb_strip_nulls(jsonb_build_object(
             'amount', p.amount, 'method', p.method, 'check_number', nullif(p.check_number, ''),
             'check_date', p.check_date, 'received_at', p.received_at,
             'checked_by', CASE WHEN p.review_status = 'approved' THEN 'manager' ELSE 'claire' END,
             'void_reason', CASE WHEN p.voided THEN p.void_reason END)))
         || CASE WHEN v_cleans IS NOT NULL THEN jsonb_build_object('cleans', v_cleans) ELSE '{}'::jsonb END;
END $$;
REVOKE ALL ON FUNCTION public.grokbot_build_payload(uuid) FROM PUBLIC, anon, authenticated;
