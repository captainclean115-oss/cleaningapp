-- 140_agent_text_approvals.sql
--
-- Claire drafts customer text replies; Tom approves (optionally after
-- editing), rejects, and Penta sends only what he approved.
--
--   * client.outbound_sms and sales.outbound_sms move from shadow to
--     approval, so drafts land in Tom's queue instead of a hidden log.
--     (They can never be 'live': CHECK business_agent_config_no_live_outbound.)
--   * approve_agent_message: approve one waiting text, with Tom's final
--     wording. Returns the phone + exact text the browser then sends
--     through the normal send path (send-sms / native SMS), so the STOP
--     list, rate limits and tenant checks all still apply.
--   * record_agent_action_result: marks the approved text sent or failed.

-- New tenants: outbound customer messages start in approval, not shadow.
CREATE OR REPLACE FUNCTION public.agent_seed_business(p_business_id uuid)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  INSERT INTO business_agent_settings (business_id, settings)
  VALUES (p_business_id, agent_default_settings())
  ON CONFLICT (business_id) DO NOTHING;
  INSERT INTO business_agent_config (business_id, agent, capability, mode, description)
  SELECT p_business_id, c.agent, c.capability,
         CASE WHEN c.agent = 'claire' AND c.capability = 'route' THEN 'live'
              WHEN c.capability IN ('outbound_sms') THEN 'approval'
              ELSE 'shadow' END,
         c.description
    FROM agent_capability_catalog() c
  ON CONFLICT (business_id, agent, capability) DO NOTHING;
$$;

UPDATE public.business_agent_config
   SET mode = 'approval', updated_at = now()
 WHERE capability = 'outbound_sms' AND mode = 'shadow';

CREATE OR REPLACE FUNCTION public.approve_agent_message(p_action_id uuid, p_final_text text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  a agent_actions;
  v_roles jsonb;
  v_text text := btrim(coalesce(p_final_text, ''));
  v_orig text;
BEGIN
  SELECT * INTO a FROM agent_actions WHERE id = p_action_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Draft not found' USING ERRCODE = 'P0002'; END IF;
  SELECT coalesce(settings->'approver_roles', '["owner"]'::jsonb) INTO v_roles
    FROM business_agent_settings WHERE business_id = a.business_id;
  IF NOT coalesce(v_roles, '["owner"]'::jsonb) ? coalesce(agent_caller_role(a.business_id), '') THEN
    RAISE EXCEPTION 'You are not an approver for this business' USING ERRCODE = '42501';
  END IF;
  IF a.capability <> 'outbound_sms' THEN RAISE EXCEPTION 'Not a text message draft'; END IF;
  IF a.status <> 'pending_approval' THEN
    RAISE EXCEPTION 'This draft is %, not waiting for approval', a.status;
  END IF;
  IF v_text = '' THEN RAISE EXCEPTION 'The text is empty'; END IF;
  IF length(v_text) > 1600 THEN RAISE EXCEPTION 'The text is too long (max 1600 characters)'; END IF;
  IF length(public.agent_phone_last10(a.payload->>'to_phone')) <> 10 THEN
    RAISE EXCEPTION 'The draft has no valid phone number';
  END IF;
  v_orig := coalesce(a.payload->>'message_text', '');
  UPDATE agent_actions
     SET status = 'approved',
         payload = payload || jsonb_build_object('final_text', v_text, 'edited_by_approver', v_text <> btrim(v_orig)),
         decided_by = agent_caller_user_id(a.business_id), decided_at = now(), updated_at = now()
   WHERE id = p_action_id;
  RETURN jsonb_build_object('id', p_action_id, 'to_phone', a.payload->>'to_phone', 'text', v_text);
END $$;

CREATE OR REPLACE FUNCTION public.record_agent_action_result(p_action_id uuid, p_ok boolean, p_detail text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE a agent_actions;
BEGIN
  SELECT * INTO a FROM agent_actions WHERE id = p_action_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Action not found' USING ERRCODE = 'P0002'; END IF;
  IF coalesce(agent_caller_role(a.business_id),'') NOT IN ('owner','manager') THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501';
  END IF;
  IF a.status <> 'approved' THEN RAISE EXCEPTION 'Action is %, not approved', a.status; END IF;
  UPDATE agent_actions
     SET status = CASE WHEN p_ok THEN 'executed' ELSE 'failed' END,
         executed_at = CASE WHEN p_ok THEN now() END,
         result = jsonb_build_object('ok', p_ok, 'detail', left(p_detail, 500)),
         updated_at = now()
   WHERE id = p_action_id;
END $$;

REVOKE ALL ON FUNCTION public.approve_agent_message(uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.record_agent_action_result(uuid, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.approve_agent_message(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.record_agent_action_result(uuid, boolean, text) TO authenticated;
REVOKE ALL ON FUNCTION public.agent_seed_business(uuid) FROM PUBLIC, anon, authenticated;
