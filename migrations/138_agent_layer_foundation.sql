-- 138 -- Penta Agent Layer, Week 1 foundation.
--
-- Replaces the Grok agents with Claude-native agents (Claire + Scheduling,
-- Client, Sales). This migration is the data layer every agent stands on:
--
--   business_agent_settings     per-tenant agent rules (window, quiet hours, ...)
--   business_agent_config       per-tenant, per-agent, per-capability mode:
--                                 off | shadow | approval | live
--   agent_runs                  one row per agent invocation (Claire or specialist)
--   agent_actions               every action an agent WANTS to take. Shadow mode
--                               logs it; approval mode queues it for Tom;
--                               live executes. This table IS the approval queue.
--   agent_alerts                things only Claire may tell Tom (rule: only Claire
--                               talks to Tom)
--   contact_suppressions        the ONE STOP / do-not-contact list. Enforced at
--                               send (send-sms) so no agent can text a STOP client.
--   business_maidscore_integrations
--                               per-tenant MaidsCore login. Password lives in
--                               Supabase Vault (encrypted), never in a column, never
--                               in a prompt. One failed login blocks further tries
--                               until the owner re-confirms (the Grok failure mode).
--
-- Locked decisions encoded here:
--   * Outbound customer SMS/email can never be 'live' in Phase 1 (CHECK).
--   * Arrival window = scheduled time -60/+60 min (settings default).
--   * Key/alarm/gate codes are never exposed to agents (read RPCs omit them).
--   * Everything is business_id scoped; every agent table writes audit_log.

-- ── audit_log vocabulary ──────────────────────────────────────────────
ALTER TABLE public.audit_log DROP CONSTRAINT audit_log_action_type_chk;
ALTER TABLE public.audit_log ADD CONSTRAINT audit_log_action_type_chk CHECK (action_type = ANY (ARRAY[
  'created','updated','deleted','restored','moved','cancelled','started','ended','submitted',
  'approved','rejected','manual_note','manual_override','received','refunded','resolved',
  'acknowledged','terminated','rehired',
  'proposed','shadowed','executed','blocked','failed'
]));
ALTER TABLE public.audit_log DROP CONSTRAINT audit_log_entity_type_chk;
ALTER TABLE public.audit_log ADD CONSTRAINT audit_log_entity_type_chk CHECK (entity_type = ANY (ARRAY[
  'job','client','employee','payment','application','time_entry','lunch_break','daily_assignment',
  'client_key','office','team','system','job_issue','incident','client_request','chat_message',
  'form_submission','user','team_device_assignment','reward_ledger','reward_submission',
  'reward_redemption','employee_invite',
  'agent_action','agent_run','agent_config','agent_alert','integration','contact_suppression'
]));

-- ── helpers ───────────────────────────────────────────────────────────
-- Caller's users row role in a given tenant ('owner' | 'manager' | ...), NULL if none.
CREATE OR REPLACE FUNCTION public.agent_caller_role(p_business_id uuid)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT u.role::text FROM users u
   WHERE u.auth_user_id = auth.uid() AND u.business_id = p_business_id AND u.deleted_at IS NULL
   LIMIT 1;
$$;
CREATE OR REPLACE FUNCTION public.agent_caller_user_id(p_business_id uuid)
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT u.id FROM users u
   WHERE u.auth_user_id = auth.uid() AND u.business_id = p_business_id AND u.deleted_at IS NULL
   LIMIT 1;
$$;
CREATE OR REPLACE FUNCTION public.agent_phone_last10(p text)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT NULLIF(right(regexp_replace(coalesce(p,''), '\D', '', 'g'), 10), '');
$$;

-- ── settings (one row per tenant) ─────────────────────────────────────
CREATE TABLE public.business_agent_settings (
  business_id uuid PRIMARY KEY REFERENCES public.businesses(id) ON DELETE CASCADE,
  settings    jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_by  uuid,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.business_agent_settings IS
  'Per-tenant agent rules. Keys read by penta-agents: timezone, arrival_window_before_min, arrival_window_after_min, quiet_hours_start, quiet_hours_end, client_text_earliest_hour, maidscore_blocked_office_ids, approver_roles.';

CREATE OR REPLACE FUNCTION public.agent_default_settings()
RETURNS jsonb LANGUAGE sql IMMUTABLE AS $$
  SELECT jsonb_build_object(
    'timezone', 'America/New_York',
    'arrival_window_before_min', 60,
    'arrival_window_after_min', 60,
    'quiet_hours_start', 22,
    'quiet_hours_end', 7,
    'client_text_earliest_hour', 9,
    'maidscore_blocked_office_ids', '[]'::jsonb,
    'approver_roles', '["owner"]'::jsonb
  );
$$;

-- ── per-agent, per-capability mode ────────────────────────────────────
CREATE TABLE public.business_agent_config (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  agent       text NOT NULL CHECK (agent IN ('claire','scheduling','client','sales')),
  capability  text NOT NULL,
  mode        text NOT NULL DEFAULT 'shadow' CHECK (mode IN ('off','shadow','approval','live')),
  settings    jsonb NOT NULL DEFAULT '{}'::jsonb,
  description text,
  updated_by  uuid,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (business_id, agent, capability),
  -- Locked decision #2: no automatic outbound customer messaging in Phase 1.
  CONSTRAINT business_agent_config_no_live_outbound
    CHECK (NOT (capability IN ('outbound_sms','outbound_email') AND mode = 'live'))
);

CREATE OR REPLACE FUNCTION public.agent_capability_catalog()
RETURNS TABLE(agent text, capability text, description text) LANGUAGE sql IMMUTABLE AS $$
  VALUES
    ('claire','route',            'Route Tom''s requests and inbound events to the right agent'),
    ('claire','report',           'Daily reports to Tom (8 AM / 3 PM / 7 PM)'),
    ('scheduling','schedule_suggest','Suggest schedule changes from the engine'),
    ('scheduling','app_schedule_write','Write schedule changes into the Penta app'),
    ('scheduling','maidscore_read', 'Read MaidsCore through the cloud browser'),
    ('scheduling','maidscore_write','Write schedule changes into MaidsCore'),
    ('scheduling','gps_timesheet',  'Close time sheets from MyGeotab GPS'),
    ('scheduling','card_run',       'Card run / Day Close in MaidsCore'),
    ('client','inbound_triage',    'Read and route inbound texts'),
    ('client','draft_reply',       'Draft replies for Tom''s review'),
    ('client','outbound_sms',      'Send a text to a customer (approval only in Phase 1)'),
    ('client','outbound_email',    'Send an email to a customer (approval only in Phase 1)'),
    ('client','stop_list_write',   'Add a number to the STOP list'),
    ('client','churn_log',         'Log churn and save attempts'),
    ('sales','lead_qualify',       'Qualify new leads'),
    ('sales','quote_draft',        'Draft quotes ($70/cleaner/hr, sq ft / 750)'),
    ('sales','outbound_sms',       'Text a lead (approval only in Phase 1)'),
    ('sales','booking_handoff',    'Hand a booked lead to Scheduling')
$$;

-- ── runs ──────────────────────────────────────────────────────────────
CREATE TABLE public.agent_runs (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id       uuid NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  agent             text NOT NULL CHECK (agent IN ('claire','scheduling','client','sales')),
  parent_run_id     uuid REFERENCES public.agent_runs(id) ON DELETE SET NULL,
  trigger           text NOT NULL CHECK (trigger IN ('tom','cron','webhook','agent','test')),
  requested_by      uuid,
  conversation_id   uuid,
  input             text,
  output            text,
  status            text NOT NULL DEFAULT 'running' CHECK (status IN ('running','done','error')),
  model             text,
  input_tokens      integer NOT NULL DEFAULT 0,
  output_tokens     integer NOT NULL DEFAULT 0,
  cache_read_tokens integer NOT NULL DEFAULT 0,
  tool_calls        integer NOT NULL DEFAULT 0,
  error             text,
  started_at        timestamptz NOT NULL DEFAULT now(),
  ended_at          timestamptz
);
CREATE INDEX agent_runs_biz_started_idx ON public.agent_runs (business_id, started_at DESC);
CREATE INDEX agent_runs_conversation_idx ON public.agent_runs (conversation_id, started_at) WHERE conversation_id IS NOT NULL;

-- ── actions (shadow log + approval queue) ─────────────────────────────
CREATE TABLE public.agent_actions (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id       uuid NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  run_id            uuid REFERENCES public.agent_runs(id) ON DELETE SET NULL,
  agent             text NOT NULL CHECK (agent IN ('claire','scheduling','client','sales')),
  capability        text NOT NULL,
  kind              text NOT NULL,
  summary           text NOT NULL,
  payload           jsonb NOT NULL DEFAULT '{}'::jsonb,
  target_type       text,
  target_id         text,
  mode_at_proposal  text NOT NULL CHECK (mode_at_proposal IN ('off','shadow','approval','live')),
  status            text NOT NULL CHECK (status IN
                      ('shadow_logged','pending_approval','approved','rejected','executed','failed','blocked','expired')),
  block_reason      text,
  decided_by        uuid,
  decided_at        timestamptz,
  decision_note     text,
  executed_at       timestamptz,
  result            jsonb,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX agent_actions_queue_idx ON public.agent_actions (business_id, created_at DESC) WHERE status = 'pending_approval';
CREATE INDEX agent_actions_biz_created_idx ON public.agent_actions (business_id, created_at DESC);

-- ── alerts (Claire -> Tom) ────────────────────────────────────────────
CREATE TABLE public.agent_alerts (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id     uuid NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  agent           text NOT NULL DEFAULT 'claire',
  severity        text NOT NULL DEFAULT 'info' CHECK (severity IN ('info','warn','high')),
  kind            text NOT NULL,
  title           text NOT NULL,
  body            text,
  dedupe_key      text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  acknowledged_at timestamptz,
  acknowledged_by uuid
);
CREATE UNIQUE INDEX agent_alerts_open_dedupe_uq ON public.agent_alerts (business_id, dedupe_key)
  WHERE acknowledged_at IS NULL AND dedupe_key IS NOT NULL;
CREATE INDEX agent_alerts_open_idx ON public.agent_alerts (business_id, created_at DESC) WHERE acknowledged_at IS NULL;

-- ── STOP list ─────────────────────────────────────────────────────────
CREATE TABLE public.contact_suppressions (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id      uuid NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  phone_last10     text,
  email            text,
  client_id        uuid,
  reason           text NOT NULL CHECK (reason IN ('stop_keyword','customer_request','do_not_contact','legal','manual')),
  source           text,
  note             text,
  created_by       uuid,
  created_by_agent text,
  created_at       timestamptz NOT NULL DEFAULT now(),
  revoked_at       timestamptz,
  revoked_by       uuid,
  revoke_note      text,
  CONSTRAINT contact_suppressions_has_target CHECK (phone_last10 IS NOT NULL OR email IS NOT NULL),
  CONSTRAINT contact_suppressions_phone_fmt CHECK (phone_last10 IS NULL OR phone_last10 ~ '^\d{10}$'),
  CONSTRAINT contact_suppressions_email_lower CHECK (email IS NULL OR email = lower(email))
);
CREATE UNIQUE INDEX contact_suppressions_phone_uq ON public.contact_suppressions (business_id, phone_last10)
  WHERE revoked_at IS NULL AND phone_last10 IS NOT NULL;
CREATE UNIQUE INDEX contact_suppressions_email_uq ON public.contact_suppressions (business_id, email)
  WHERE revoked_at IS NULL AND email IS NOT NULL;

-- ── MaidsCore login (password in Vault) ───────────────────────────────
CREATE TABLE public.business_maidscore_integrations (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id            uuid NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  username               text NOT NULL,
  login_url              text NOT NULL DEFAULT 'https://www.maidscore.com/login',
  vault_secret_id        uuid NOT NULL,
  status                 text NOT NULL DEFAULT 'active'
                           CHECK (status IN ('active','login_failed','expiring','disconnected')),
  blocked_until_reset    boolean NOT NULL DEFAULT false,
  password_set_at        timestamptz NOT NULL DEFAULT now(),
  password_max_age_days  integer NOT NULL DEFAULT 90 CHECK (password_max_age_days BETWEEN 7 AND 3650),
  last_login_ok_at       timestamptz,
  last_login_failed_at   timestamptz,
  failure_count          integer NOT NULL DEFAULT 0,
  last_error             text,
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now(),
  deleted_at             timestamptz
);
CREATE UNIQUE INDEX business_maidscore_integrations_active_uq
  ON public.business_maidscore_integrations (business_id) WHERE deleted_at IS NULL;

-- ── RLS ───────────────────────────────────────────────────────────────
ALTER TABLE public.business_agent_settings        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.business_agent_config          ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agent_runs                     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agent_actions                  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agent_alerts                   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.contact_suppressions           ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.business_maidscore_integrations ENABLE ROW LEVEL SECURITY;

-- Read: owner + manager of the tenant. All writes go through the RPCs below
-- (SECURITY DEFINER) or the penta-agents Edge Function (service_role).
CREATE POLICY bas_select ON public.business_agent_settings FOR SELECT
  USING (public.agent_caller_role(business_id) IN ('owner','manager'));
CREATE POLICY bac_select ON public.business_agent_config FOR SELECT
  USING (public.agent_caller_role(business_id) IN ('owner','manager'));
CREATE POLICY ar_select ON public.agent_runs FOR SELECT
  USING (public.agent_caller_role(business_id) IN ('owner','manager'));
CREATE POLICY aa_select ON public.agent_actions FOR SELECT
  USING (public.agent_caller_role(business_id) IN ('owner','manager'));
CREATE POLICY aal_select ON public.agent_alerts FOR SELECT
  USING (public.agent_caller_role(business_id) IN ('owner','manager'));
CREATE POLICY cs_select ON public.contact_suppressions FOR SELECT
  USING (public.agent_caller_role(business_id) IN ('owner','manager'));
-- No SELECT policy on business_maidscore_integrations: status is read via
-- get_maidscore_status(), which never returns the secret id.

GRANT SELECT ON public.business_agent_settings, public.business_agent_config, public.agent_runs,
  public.agent_actions, public.agent_alerts, public.contact_suppressions TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.business_agent_settings, public.business_agent_config,
  public.agent_runs, public.agent_actions, public.agent_alerts, public.contact_suppressions,
  public.business_maidscore_integrations TO service_role;

-- ── audit trigger for agent tables ────────────────────────────────────
CREATE OR REPLACE FUNCTION public.agent_audit_trg()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_entity text := TG_ARGV[0];
  v_action text;
  v_new jsonb := to_jsonb(NEW);
  v_old jsonb := CASE WHEN TG_OP = 'UPDATE' THEN to_jsonb(OLD) ELSE NULL END;
BEGIN
  IF TG_TABLE_NAME = 'agent_actions' THEN
    v_action := CASE NEW.status
      WHEN 'shadow_logged' THEN 'shadowed'
      WHEN 'pending_approval' THEN 'proposed'
      WHEN 'approved' THEN 'approved'
      WHEN 'rejected' THEN 'rejected'
      WHEN 'executed' THEN 'executed'
      WHEN 'failed' THEN 'failed'
      WHEN 'blocked' THEN 'blocked'
      ELSE 'updated' END;
    IF TG_OP = 'UPDATE' AND OLD.status = NEW.status THEN RETURN NEW; END IF;
  ELSIF TG_OP = 'INSERT' THEN
    v_action := 'created';
  ELSE
    IF v_new - 'updated_at' = v_old - 'updated_at' THEN RETURN NEW; END IF;
    v_action := 'updated';
  END IF;
  -- Never copy secret handles into the audit trail.
  v_new := v_new - 'vault_secret_id';
  v_old := v_old - 'vault_secret_id';
  INSERT INTO audit_log (business_id, user_id, action_type, entity_type, entity_id, old_values, new_values)
  VALUES (NEW.business_id, NULL, v_action, v_entity, NEW.id, v_old, v_new);
  RETURN NEW;
END $$;

CREATE TRIGGER agent_actions_audit AFTER INSERT OR UPDATE ON public.agent_actions
  FOR EACH ROW EXECUTE FUNCTION public.agent_audit_trg('agent_action');
CREATE TRIGGER business_agent_config_audit AFTER INSERT OR UPDATE ON public.business_agent_config
  FOR EACH ROW EXECUTE FUNCTION public.agent_audit_trg('agent_config');
CREATE TRIGGER contact_suppressions_audit AFTER INSERT OR UPDATE ON public.contact_suppressions
  FOR EACH ROW EXECUTE FUNCTION public.agent_audit_trg('contact_suppression');
CREATE TRIGGER agent_alerts_audit AFTER INSERT ON public.agent_alerts
  FOR EACH ROW EXECUTE FUNCTION public.agent_audit_trg('agent_alert');
CREATE TRIGGER maidscore_integration_audit AFTER INSERT OR UPDATE ON public.business_maidscore_integrations
  FOR EACH ROW EXECUTE FUNCTION public.agent_audit_trg('integration');

-- ── seeding: every tenant gets settings + every capability in shadow ──
CREATE OR REPLACE FUNCTION public.agent_seed_business(p_business_id uuid)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  INSERT INTO business_agent_settings (business_id, settings)
  VALUES (p_business_id, agent_default_settings())
  ON CONFLICT (business_id) DO NOTHING;
  INSERT INTO business_agent_config (business_id, agent, capability, mode, description)
  SELECT p_business_id, c.agent, c.capability,
         CASE WHEN c.agent = 'claire' AND c.capability = 'route' THEN 'live' ELSE 'shadow' END,
         c.description
    FROM agent_capability_catalog() c
  ON CONFLICT (business_id, agent, capability) DO NOTHING;
$$;

CREATE OR REPLACE FUNCTION public.agent_seed_business_trg()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN PERFORM agent_seed_business(NEW.id); RETURN NEW; END $$;
CREATE TRIGGER businesses_agent_seed AFTER INSERT ON public.businesses
  FOR EACH ROW EXECUTE FUNCTION public.agent_seed_business_trg();

SELECT public.agent_seed_business(id) FROM public.businesses;
-- Manna Maids: MaidsCore Close never touches Marlborough (office 340292).
UPDATE public.business_agent_settings
   SET settings = settings || '{"maidscore_blocked_office_ids":["340292"]}'::jsonb
 WHERE business_id = '48532f06-0625-415b-9091-2638bed6506d';

-- ── owner/manager RPCs (browser) ──────────────────────────────────────
CREATE OR REPLACE FUNCTION public.set_agent_mode(p_business_id uuid, p_agent text, p_capability text, p_mode text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF agent_caller_role(p_business_id) IS DISTINCT FROM 'owner' THEN
    RAISE EXCEPTION 'Only the owner can change agent modes' USING ERRCODE = '42501';
  END IF;
  UPDATE business_agent_config
     SET mode = p_mode, updated_by = agent_caller_user_id(p_business_id), updated_at = now()
   WHERE business_id = p_business_id AND agent = p_agent AND capability = p_capability;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unknown agent capability %.%', p_agent, p_capability; END IF;
END $$;

CREATE OR REPLACE FUNCTION public.decide_agent_action(p_action_id uuid, p_decision text, p_note text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  a agent_actions;
  v_roles jsonb;
BEGIN
  SELECT * INTO a FROM agent_actions WHERE id = p_action_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Action not found' USING ERRCODE = 'P0002'; END IF;
  SELECT coalesce(settings->'approver_roles', '["owner"]'::jsonb) INTO v_roles
    FROM business_agent_settings WHERE business_id = a.business_id;
  IF NOT coalesce(v_roles, '["owner"]'::jsonb) ? coalesce(agent_caller_role(a.business_id), '') THEN
    RAISE EXCEPTION 'You are not an approver for this business' USING ERRCODE = '42501';
  END IF;
  IF a.status <> 'pending_approval' THEN
    RAISE EXCEPTION 'Action is %, not waiting for approval', a.status;
  END IF;
  IF p_decision NOT IN ('approve','reject') THEN RAISE EXCEPTION 'Decision must be approve or reject'; END IF;
  UPDATE agent_actions
     SET status = CASE WHEN p_decision = 'approve' THEN 'approved' ELSE 'rejected' END,
         decided_by = agent_caller_user_id(a.business_id), decided_at = now(),
         decision_note = left(p_note, 1000), updated_at = now()
   WHERE id = p_action_id;
  RETURN jsonb_build_object('id', p_action_id, 'status', CASE WHEN p_decision = 'approve' THEN 'approved' ELSE 'rejected' END);
END $$;

CREATE OR REPLACE FUNCTION public.acknowledge_agent_alert(p_alert_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_biz uuid;
BEGIN
  SELECT business_id INTO v_biz FROM agent_alerts WHERE id = p_alert_id;
  IF coalesce(agent_caller_role(v_biz),'') NOT IN ('owner','manager') THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501';
  END IF;
  UPDATE agent_alerts SET acknowledged_at = now(), acknowledged_by = agent_caller_user_id(v_biz)
   WHERE id = p_alert_id AND acknowledged_at IS NULL;
END $$;

-- STOP list: any owner/manager can add; only the owner can remove.
CREATE OR REPLACE FUNCTION public.add_contact_suppression(
  p_business_id uuid, p_phone text, p_email text, p_reason text, p_note text DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_id uuid; v_phone text := agent_phone_last10(p_phone); v_email text := lower(nullif(trim(p_email),''));
BEGIN
  IF coalesce(agent_caller_role(p_business_id),'') NOT IN ('owner','manager') THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501';
  END IF;
  IF v_phone IS NOT NULL AND length(v_phone) <> 10 THEN RAISE EXCEPTION 'Phone must have 10 digits'; END IF;
  SELECT id INTO v_id FROM contact_suppressions
   WHERE business_id = p_business_id AND revoked_at IS NULL
     AND ((v_phone IS NOT NULL AND phone_last10 = v_phone) OR (v_email IS NOT NULL AND email = v_email))
   LIMIT 1;
  IF v_id IS NOT NULL THEN RETURN v_id; END IF;
  INSERT INTO contact_suppressions (business_id, phone_last10, email, client_id, reason, source, note, created_by)
  VALUES (p_business_id, v_phone, v_email,
          (SELECT c.id FROM clients c WHERE c.business_id = p_business_id AND c.deleted_at IS NULL
              AND v_phone IS NOT NULL AND agent_phone_last10(c.phone) = v_phone LIMIT 1),
          p_reason, 'manual', left(p_note, 500), agent_caller_user_id(p_business_id))
  RETURNING id INTO v_id;
  RETURN v_id;
END $$;

CREATE OR REPLACE FUNCTION public.revoke_contact_suppression(p_id uuid, p_note text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_biz uuid;
BEGIN
  SELECT business_id INTO v_biz FROM contact_suppressions WHERE id = p_id;
  IF agent_caller_role(v_biz) IS DISTINCT FROM 'owner' THEN
    RAISE EXCEPTION 'Only the owner can remove someone from the STOP list' USING ERRCODE = '42501';
  END IF;
  IF coalesce(trim(p_note),'') = '' THEN RAISE EXCEPTION 'A reason is required'; END IF;
  UPDATE contact_suppressions SET revoked_at = now(), revoked_by = agent_caller_user_id(v_biz), revoke_note = left(p_note, 500)
   WHERE id = p_id AND revoked_at IS NULL;
END $$;

-- The send-layer check. Callable by signed-in users (own tenant only) and
-- service_role (any tenant; Edge Functions resolve the tenant from the JWT).
CREATE OR REPLACE FUNCTION public.is_contact_suppressed(p_business_id uuid, p_phone text, p_email text DEFAULT NULL)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_phone text := agent_phone_last10(p_phone); v_email text := lower(nullif(trim(p_email),''));
BEGIN
  IF coalesce(auth.role(), '') <> 'service_role' AND NOT auth_belongs_to_business(p_business_id) THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501';
  END IF;
  RETURN EXISTS (
    SELECT 1 FROM contact_suppressions
     WHERE business_id = p_business_id AND revoked_at IS NULL
       AND ((v_phone IS NOT NULL AND phone_last10 = v_phone) OR (v_email IS NOT NULL AND email = v_email)));
END $$;

-- MaidsCore credentials: owner sets; nobody reads the password back except
-- the penta-agents function (service_role) at login time.
CREATE OR REPLACE FUNCTION public.set_maidscore_credentials(
  p_business_id uuid, p_username text, p_password text, p_login_url text DEFAULT NULL, p_max_age_days integer DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE r business_maidscore_integrations; v_secret uuid;
BEGIN
  IF agent_caller_role(p_business_id) IS DISTINCT FROM 'owner' THEN
    RAISE EXCEPTION 'Only the owner can set the MaidsCore login' USING ERRCODE = '42501';
  END IF;
  IF coalesce(trim(p_username),'') = '' OR coalesce(p_password,'') = '' THEN
    RAISE EXCEPTION 'Username and password are required';
  END IF;
  SELECT * INTO r FROM business_maidscore_integrations WHERE business_id = p_business_id AND deleted_at IS NULL;
  IF FOUND THEN
    PERFORM vault.update_secret(r.vault_secret_id, p_password);
    UPDATE business_maidscore_integrations
       SET username = trim(p_username), login_url = coalesce(nullif(trim(p_login_url),''), login_url),
           password_max_age_days = coalesce(p_max_age_days, password_max_age_days),
           status = 'active', blocked_until_reset = false, failure_count = 0, last_error = NULL,
           password_set_at = now(), updated_at = now()
     WHERE id = r.id;
  ELSE
    v_secret := vault.create_secret(p_password, 'maidscore_pw_' || p_business_id::text, 'MaidsCore password (penta-agents)');
    INSERT INTO business_maidscore_integrations (business_id, username, login_url, vault_secret_id, password_max_age_days)
    VALUES (p_business_id, trim(p_username), coalesce(nullif(trim(p_login_url),''), 'https://www.maidscore.com/login'),
            v_secret, coalesce(p_max_age_days, 90));
  END IF;
  UPDATE agent_alerts SET acknowledged_at = now()
   WHERE business_id = p_business_id AND acknowledged_at IS NULL AND kind LIKE 'maidscore_%';
END $$;

CREATE OR REPLACE FUNCTION public.get_maidscore_status(p_business_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE r business_maidscore_integrations;
BEGIN
  IF coalesce(agent_caller_role(p_business_id),'') NOT IN ('owner','manager') AND coalesce(auth.role(),'') <> 'service_role' THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO r FROM business_maidscore_integrations WHERE business_id = p_business_id AND deleted_at IS NULL;
  IF NOT FOUND THEN RETURN jsonb_build_object('configured', false); END IF;
  RETURN jsonb_build_object(
    'configured', true,
    'username', r.username,
    'login_url', r.login_url,
    'status', r.status,
    'blocked_until_reset', r.blocked_until_reset,
    'password_set_at', r.password_set_at,
    'password_expires_on', (r.password_set_at + make_interval(days => r.password_max_age_days))::date,
    'days_until_expiry', ((r.password_set_at + make_interval(days => r.password_max_age_days))::date - current_date),
    'last_login_ok_at', r.last_login_ok_at,
    'last_login_failed_at', r.last_login_failed_at,
    'failure_count', r.failure_count,
    'last_error', r.last_error);
END $$;

-- Owner says "I fixed the login, try again" without retyping the password.
CREATE OR REPLACE FUNCTION public.reset_maidscore_login_block(p_business_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF agent_caller_role(p_business_id) IS DISTINCT FROM 'owner' THEN
    RAISE EXCEPTION 'Only the owner can clear the MaidsCore block' USING ERRCODE = '42501';
  END IF;
  UPDATE business_maidscore_integrations
     SET blocked_until_reset = false, status = 'active', updated_at = now()
   WHERE business_id = p_business_id AND deleted_at IS NULL;
END $$;

-- ── service_role RPCs (penta-agents Edge Function only) ───────────────
CREATE OR REPLACE FUNCTION public.agent_raise_alert(
  p_business_id uuid, p_agent text, p_severity text, p_kind text, p_title text, p_body text, p_dedupe_key text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_id uuid;
BEGIN
  IF p_dedupe_key IS NOT NULL THEN
    SELECT id INTO v_id FROM agent_alerts
     WHERE business_id = p_business_id AND dedupe_key = p_dedupe_key AND acknowledged_at IS NULL;
    IF v_id IS NOT NULL THEN RETURN v_id; END IF;
  END IF;
  INSERT INTO agent_alerts (business_id, agent, severity, kind, title, body, dedupe_key)
  VALUES (p_business_id, p_agent, p_severity, p_kind, left(p_title, 200), left(p_body, 2000), p_dedupe_key)
  RETURNING id INTO v_id;
  RETURN v_id;
END $$;

-- One-try rule: returns the password only when the login is not blocked.
CREATE OR REPLACE FUNCTION public.agent_get_maidscore_login(p_business_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE r business_maidscore_integrations; v_pw text;
BEGIN
  SELECT * INTO r FROM business_maidscore_integrations WHERE business_id = p_business_id AND deleted_at IS NULL;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'reason', 'not_configured'); END IF;
  IF r.blocked_until_reset THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'blocked_after_failure', 'last_error', r.last_error);
  END IF;
  SELECT decrypted_secret INTO v_pw FROM vault.decrypted_secrets WHERE id = r.vault_secret_id;
  IF v_pw IS NULL THEN RETURN jsonb_build_object('ok', false, 'reason', 'secret_missing'); END IF;
  RETURN jsonb_build_object('ok', true, 'username', r.username, 'password', v_pw, 'login_url', r.login_url);
END $$;

CREATE OR REPLACE FUNCTION public.agent_record_maidscore_login(p_business_id uuid, p_ok boolean, p_error text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF p_ok THEN
    UPDATE business_maidscore_integrations
       SET status = CASE WHEN status = 'login_failed' THEN 'active' ELSE status END,
           last_login_ok_at = now(), failure_count = 0, last_error = NULL, updated_at = now()
     WHERE business_id = p_business_id AND deleted_at IS NULL;
  ELSE
    UPDATE business_maidscore_integrations
       SET status = 'login_failed', blocked_until_reset = true, last_login_failed_at = now(),
           failure_count = failure_count + 1, last_error = left(p_error, 500), updated_at = now()
     WHERE business_id = p_business_id AND deleted_at IS NULL;
    PERFORM agent_raise_alert(p_business_id, 'scheduling', 'high', 'maidscore_login_failed',
      'MaidsCore login failed',
      'The agents tried the MaidsCore login once and it failed: ' || coalesce(left(p_error, 300), 'unknown error')
        || '. They will not try again until you update the login or press "Try again" in Agents > MaidsCore. The password was not reset.',
      'maidscore_login_failed');
  END IF;
END $$;

-- Daily: warn 14 days before the MaidsCore password ages out.
CREATE OR REPLACE FUNCTION public.agent_check_maidscore_expiry()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE r record; n integer := 0; v_days integer;
BEGIN
  FOR r IN SELECT * FROM business_maidscore_integrations WHERE deleted_at IS NULL LOOP
    v_days := (r.password_set_at + make_interval(days => r.password_max_age_days))::date - current_date;
    IF v_days <= 14 THEN
      UPDATE business_maidscore_integrations SET status = 'expiring', updated_at = now()
       WHERE id = r.id AND status = 'active';
      PERFORM agent_raise_alert(r.business_id, 'scheduling', CASE WHEN v_days <= 3 THEN 'high' ELSE 'warn' END,
        'maidscore_password_expiring', 'MaidsCore password expires in ' || greatest(v_days,0) || ' days',
        'Change it in MaidsCore, then enter the new one in Agents > MaidsCore.', 'maidscore_password_expiring');
      n := n + 1;
    END IF;
  END LOOP;
  RETURN n;
END $$;

-- Agent read tools. Never return key_code / gate_code / alarm details.
CREATE OR REPLACE FUNCTION public.agent_day_schedule(p_business_id uuid, p_date date, p_team text DEFAULT NULL)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'job_id', j.id, 'time', j.time, 'end_time', j.end_time, 'team', j.team, 'status', j.status,
           'duration_minutes', j.duration_minutes, 'price', j.price,
           'client_id', c.id, 'client', trim(coalesce(c.first_name,'') || ' ' || coalesce(c.last_name,'')),
           'city', c.city, 'preferred_time_window', c.preferred_time_window,
           'preferred_time_is_hard', c.preferred_time_is_hard, 'has_key_alarm_note', c.has_key_alarm_note)
         ORDER BY j.team, j.time), '[]'::jsonb)
    FROM jobs j
    LEFT JOIN clients c ON c.business_id = j.business_id AND c.external_id = j.client_id
   WHERE j.business_id = p_business_id AND j.date = p_date
     AND (p_team IS NULL OR j.team = p_team);
$$;

CREATE OR REPLACE FUNCTION public.agent_find_clients(p_business_id uuid, p_query text, p_limit integer DEFAULT 10)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH q AS (SELECT trim(p_query) t, agent_phone_last10(p_query) ph)
  SELECT coalesce(jsonb_agg(x), '[]'::jsonb) FROM (
    SELECT jsonb_build_object(
             'client_id', c.id, 'maidscore_id', c.external_id,
             'name', trim(coalesce(c.first_name,'') || ' ' || coalesce(c.last_name,'')),
             'city', c.city, 'status', c.status, 'active', c.active, 'frequency', c.frequency,
             'next_service_date', c.next_service_date,
             'stop_listed', EXISTS (SELECT 1 FROM contact_suppressions s WHERE s.business_id = c.business_id
                                     AND s.revoked_at IS NULL AND s.phone_last10 = agent_phone_last10(c.phone))) x
      FROM clients c, q
     WHERE c.business_id = p_business_id AND c.deleted_at IS NULL
       AND (  (q.ph IS NOT NULL AND length(q.ph) = 10 AND agent_phone_last10(c.phone) = q.ph)
           OR (length(q.t) >= 2 AND (coalesce(c.first_name,'') || ' ' || coalesce(c.last_name,'')) ILIKE '%' || q.t || '%')
           OR c.external_id = q.t)
     ORDER BY c.active DESC NULLS LAST, c.last_name
     LIMIT least(greatest(coalesce(p_limit,10),1), 25)) s;
$$;

CREATE OR REPLACE FUNCTION public.agent_client_profile(p_business_id uuid, p_client_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT jsonb_build_object(
    'client_id', c.id, 'maidscore_id', c.external_id,
    'name', trim(coalesce(c.first_name,'') || ' ' || coalesce(c.last_name,'')),
    'city', c.city, 'zip', c.zip_code, 'status', c.status, 'active', c.active,
    'frequency', c.frequency, 'preferred_day', c.preferred_day, 'preferred_day_is_hard', c.preferred_day_is_hard,
    'preferred_time_window', c.preferred_time_window, 'preferred_time_is_hard', c.preferred_time_is_hard,
    'preferred_team', (SELECT t.name FROM teams t WHERE t.id = c.preferred_team_id),
    'preferred_team_is_hard', c.preferred_team_is_hard,
    'preferred_contact_method', c.preferred_contact_method,
    'has_key_alarm_note', c.has_key_alarm_note,
    'pet_info', c.pet_info, 'sqft', c.sqft, 'current_price', c.current_price, 'balance', c.balance,
    'payment_method', c.payment_method, 'last_service_date', c.last_service_date,
    'next_service_date', c.next_service_date, 'profile', c.pref_profile,
    'stop_listed', EXISTS (SELECT 1 FROM contact_suppressions s WHERE s.business_id = c.business_id
                            AND s.revoked_at IS NULL AND s.phone_last10 = agent_phone_last10(c.phone)),
    'recent_jobs', (SELECT coalesce(jsonb_agg(jsonb_build_object('date', j.date, 'time', j.time, 'team', j.team, 'status', j.status)
                                              ORDER BY j.date DESC), '[]'::jsonb)
                      FROM (SELECT * FROM jobs j WHERE j.business_id = c.business_id AND j.client_id = c.external_id
                             ORDER BY j.date DESC LIMIT 8) j))
    FROM clients c
   WHERE c.business_id = p_business_id AND c.id = p_client_id AND c.deleted_at IS NULL;
$$;

-- Shadow-mode daily report (what each agent would have done).
CREATE OR REPLACE FUNCTION public.get_agent_shadow_report(p_business_id uuid, p_date date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_tz text;
BEGIN
  IF coalesce(agent_caller_role(p_business_id),'') NOT IN ('owner','manager') AND coalesce(auth.role(),'') <> 'service_role' THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501';
  END IF;
  SELECT coalesce(settings->>'timezone','America/New_York') INTO v_tz FROM business_agent_settings WHERE business_id = p_business_id;
  v_tz := coalesce(v_tz, 'America/New_York');
  RETURN jsonb_build_object(
    'date', p_date,
    'runs', (SELECT count(*) FROM agent_runs r WHERE r.business_id = p_business_id AND (r.started_at AT TIME ZONE v_tz)::date = p_date),
    'by_agent', (SELECT coalesce(jsonb_object_agg(agent, n), '{}'::jsonb) FROM (
                   SELECT agent, jsonb_object_agg(status, cnt) n FROM (
                     SELECT agent, status, count(*) cnt FROM agent_actions a
                      WHERE a.business_id = p_business_id AND (a.created_at AT TIME ZONE v_tz)::date = p_date
                      GROUP BY 1,2) s GROUP BY agent) t),
    'actions', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'at', a.created_at, 'agent', a.agent,
                   'capability', a.capability, 'kind', a.kind, 'summary', a.summary, 'status', a.status,
                   'block_reason', a.block_reason) ORDER BY a.created_at), '[]'::jsonb)
                  FROM agent_actions a WHERE a.business_id = p_business_id
                   AND (a.created_at AT TIME ZONE v_tz)::date = p_date));
END $$;

-- ── grants ────────────────────────────────────────────────────────────
REVOKE ALL ON FUNCTION
  public.agent_caller_role(uuid), public.agent_caller_user_id(uuid),
  public.agent_seed_business(uuid), public.agent_seed_business_trg(), public.agent_audit_trg(),
  public.set_agent_mode(uuid,text,text,text), public.decide_agent_action(uuid,text,text),
  public.acknowledge_agent_alert(uuid), public.add_contact_suppression(uuid,text,text,text,text),
  public.revoke_contact_suppression(uuid,text), public.is_contact_suppressed(uuid,text,text),
  public.set_maidscore_credentials(uuid,text,text,text,integer), public.get_maidscore_status(uuid),
  public.reset_maidscore_login_block(uuid), public.agent_raise_alert(uuid,text,text,text,text,text,text),
  public.agent_get_maidscore_login(uuid), public.agent_record_maidscore_login(uuid,boolean,text),
  public.agent_check_maidscore_expiry(), public.agent_day_schedule(uuid,date,text),
  public.agent_find_clients(uuid,text,integer), public.agent_client_profile(uuid,uuid),
  public.get_agent_shadow_report(uuid,date)
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION
  public.agent_caller_role(uuid), public.agent_caller_user_id(uuid),
  public.set_agent_mode(uuid,text,text,text), public.decide_agent_action(uuid,text,text),
  public.acknowledge_agent_alert(uuid), public.add_contact_suppression(uuid,text,text,text,text),
  public.revoke_contact_suppression(uuid,text), public.is_contact_suppressed(uuid,text,text),
  public.set_maidscore_credentials(uuid,text,text,text,integer), public.get_maidscore_status(uuid),
  public.reset_maidscore_login_block(uuid), public.get_agent_shadow_report(uuid,date)
TO authenticated;

GRANT EXECUTE ON FUNCTION
  public.is_contact_suppressed(uuid,text,text), public.get_maidscore_status(uuid),
  public.agent_seed_business(uuid), public.agent_raise_alert(uuid,text,text,text,text,text,text),
  public.agent_get_maidscore_login(uuid), public.agent_record_maidscore_login(uuid,boolean,text),
  public.agent_check_maidscore_expiry(), public.agent_day_schedule(uuid,date,text),
  public.agent_find_clients(uuid,text,integer), public.agent_client_profile(uuid,uuid),
  public.get_agent_shadow_report(uuid,date)
TO service_role;

-- Daily expiry check, 7:05 AM Eastern (12:05 UTC).
SELECT cron.schedule('agent-maidscore-expiry', '5 12 * * *', $$SELECT public.agent_check_maidscore_expiry()$$);
