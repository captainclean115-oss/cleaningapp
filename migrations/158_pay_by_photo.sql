-- 158: pay by photo (Tom 2026-12-24).
--
-- Crews tap "Receive payment", take one photo of the check or cash, and
-- Claire (read-payment-photo Edge Function) reads it and compares it with
-- the clean. A match is recorded as received and sent to Grokbot so it is
-- logged in MaidsCore. Anything off is flagged for an owner / manager.
--
--   payments.review_status
--     reading       photo saved, Claire hasn't read it yet
--     matched       Claire read it and it matches the clean   -> Grokbot
--     needs_review  something is off (reasons in review_reasons)
--     approved      an owner / manager OK'd it                -> Grokbot
--     NULL          payments from before this change
--
-- Who can set what (payments_guard):
--   * crews and the browser can only add a payment as 'reading'; they can't
--     write what Claire read (ocr_*) or mark anything matched
--   * owners / admins / managers (RLS already limits updates to them) can
--     move a payment to 'approved' and fix the amount / method; who and when
--     are filled in here
--   * the Edge Function (service_role) writes Claire's result
--
-- Grokbot: a new message kind 'payment' (event payment.received, or
-- payment.voided if one already sent is voided later). No photo, bank or
-- account numbers are ever sent.

ALTER TABLE public.payments
  ADD COLUMN IF NOT EXISTS review_status text,
  ADD COLUMN IF NOT EXISTS review_reasons text[],
  ADD COLUMN IF NOT EXISTS expected_amount numeric,
  ADD COLUMN IF NOT EXISTS reviewed_by uuid REFERENCES public.users(id),
  ADD COLUMN IF NOT EXISTS reviewed_at timestamptz;

ALTER TABLE public.payments DROP CONSTRAINT IF EXISTS payments_review_status_chk;
ALTER TABLE public.payments ADD CONSTRAINT payments_review_status_chk
  CHECK (review_status IS NULL OR review_status IN ('reading', 'matched', 'needs_review', 'approved'));

CREATE INDEX IF NOT EXISTS payments_review_open
  ON public.payments (business_id, created_at) WHERE review_status IN ('reading', 'needs_review') AND NOT voided;

-- ── guard ──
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
    NEW.review_reasons := NULL; NEW.reviewed_by := NULL; NEW.reviewed_at := NULL;
    NEW.ocr_results := NULL; NEW.ocr_status := NULL; NEW.ocr_confidence := NULL; NEW.ocr_processed_at := NULL;
    RETURN NEW;
  END IF;

  -- UPDATE (RLS lets only owner / admin / manager get here)
  IF NEW.ocr_results IS DISTINCT FROM OLD.ocr_results OR NEW.ocr_status IS DISTINCT FROM OLD.ocr_status
     OR NEW.ocr_confidence IS DISTINCT FROM OLD.ocr_confidence OR NEW.ocr_processed_at IS DISTINCT FROM OLD.ocr_processed_at
     OR NEW.expected_amount IS DISTINCT FROM OLD.expected_amount OR NEW.review_reasons IS DISTINCT FROM OLD.review_reasons THEN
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

DROP TRIGGER IF EXISTS payments_guard ON public.payments;
CREATE TRIGGER payments_guard BEFORE INSERT OR UPDATE ON public.payments
  FOR EACH ROW EXECUTE FUNCTION public.payments_guard();

-- ── Grokbot: queue a payment when it counts as received (or is voided after) ──
ALTER TABLE public.grokbot_outbox DROP CONSTRAINT IF EXISTS grokbot_outbox_kind_check;
ALTER TABLE public.grokbot_outbox ADD CONSTRAINT grokbot_outbox_kind_check
  CHECK (kind IN ('job', 'client', 'day', 'test', 'payment'));

CREATE OR REPLACE FUNCTION public.grokbot_capture_payment()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_ok_new boolean; v_ok_old boolean; v_user uuid; v_name text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM grokbot_hooks h JOIN businesses b ON b.id = h.business_id
                  WHERE h.business_id = NEW.business_id AND h.active AND b.plan = 'maids') THEN
    RETURN NULL;
  END IF;
  v_ok_new := NEW.review_status IN ('matched', 'approved') AND NOT NEW.voided;
  v_ok_old := TG_OP = 'UPDATE' AND OLD.review_status IN ('matched', 'approved') AND NOT OLD.voided;
  IF v_ok_new = v_ok_old THEN RETURN NULL; END IF;

  v_user := coalesce(NEW.reviewed_by, NEW.recorded_by);
  IF NEW.voided THEN v_user := coalesce(NEW.voided_by, v_user); END IF;
  SELECT nullif(trim(coalesce(u.first_name, '') || ' ' || coalesce(u.last_name, '')), '') INTO v_name
    FROM users u WHERE u.id = v_user;

  INSERT INTO grokbot_outbox (business_id, kind, ref, changed_by, changed_by_name, send_after)
  VALUES (NEW.business_id, 'payment', NEW.id::text, v_user, v_name, now() + interval '1 minute')
  ON CONFLICT (business_id, kind, ref) WHERE status = 'pending'
  DO UPDATE SET last_at = now(), send_after = EXCLUDED.send_after,
                changed_by = coalesce(EXCLUDED.changed_by, grokbot_outbox.changed_by),
                changed_by_name = coalesce(EXCLUDED.changed_by_name, grokbot_outbox.changed_by_name);
  RETURN NULL;
END $$;

DROP TRIGGER IF EXISTS grokbot_capture_payment ON public.payments;
CREATE TRIGGER grokbot_capture_payment AFTER INSERT OR UPDATE ON public.payments
  FOR EACH ROW EXECUTE FUNCTION public.grokbot_capture_payment();

-- The message builder from 150 keeps doing jobs / clients / days; payments
-- are added in front of it.
DO $$
BEGIN
  IF to_regprocedure('public.grokbot_build_payload_core(uuid)') IS NULL THEN
    ALTER FUNCTION public.grokbot_build_payload(uuid) RENAME TO grokbot_build_payload_core;
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.grokbot_build_payload_core(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.grokbot_build_payload(p_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  o grokbot_outbox; p payments; v_biz text; v_client jsonb; v_job jsonb; v_nm text; v_ev text; v_sum text;
  v_method text; v_amt text; v_for text; v_by text;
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

  v_method := CASE p.method WHEN 'check' THEN 'check' || coalesce(' #' || nullif(p.check_number, ''), '')
                            WHEN 'cash' THEN 'cash' WHEN 'credit_card' THEN 'card' ELSE p.method END;
  v_amt := '$' || to_char(p.amount, 'FM999999990.00');
  v_for := coalesce(' for the clean on ' || (v_job ->> 'date_label'), '');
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
             'void_reason', CASE WHEN p.voided THEN p.void_reason END)));
END $$;
REVOKE ALL ON FUNCTION public.grokbot_build_payload(uuid) FROM PUBLIC, anon, authenticated;
