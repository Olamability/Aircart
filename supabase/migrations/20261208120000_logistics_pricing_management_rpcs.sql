BEGIN;

-- ------------------------------------------------------------
-- Restrict direct writes. Pricing changes must use these RPCs.
-- ------------------------------------------------------------
REVOKE ALL ON public.logistics_pricing_rules FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.logistics_pricing_rules TO service_role;


-- ------------------------------------------------------------
-- CREATE PRICING RULE
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.create_logistics_pricing_rule(
  p_actor_id text,
  p_rule jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_rule public.logistics_pricing_rules%ROWTYPE;
BEGIN
  IF p_actor_id IS NULL OR btrim(p_actor_id) = '' THEN
    RAISE EXCEPTION 'Authenticated staff actor is required';
  END IF;

  IF p_rule IS NULL OR jsonb_typeof(p_rule) <> 'object' THEN
    RAISE EXCEPTION 'Pricing rule details are required';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.logistics_delivery_zones
    WHERE id = (p_rule->>'origin_zone_id')::uuid
      AND status = 'active'
  ) OR NOT EXISTS (
    SELECT 1 FROM public.logistics_delivery_zones
    WHERE id = (p_rule->>'destination_zone_id')::uuid
      AND status = 'active'
  ) THEN
    RAISE EXCEPTION 'Both pricing zones must exist and be active';
  END IF;

  INSERT INTO public.logistics_pricing_rules (
    name, origin_zone_id, destination_zone_id, delivery_type,
    vehicle_type, currency, base_fee, per_km_fee, per_kg_fee,
    minimum_fee, priority, is_active, valid_from, valid_until,
    approval_status, created_by_clerk_user_id
  )
  VALUES (
    p_rule->>'name',
    (p_rule->>'origin_zone_id')::uuid,
    (p_rule->>'destination_zone_id')::uuid,
    p_rule->>'delivery_type',
    NULLIF(p_rule->>'vehicle_type', ''),
    COALESCE(NULLIF(p_rule->>'currency', ''), 'NGN'),
    COALESCE(NULLIF(p_rule->>'base_fee', '')::numeric, 0),
    COALESCE(NULLIF(p_rule->>'per_km_fee', '')::numeric, 0),
    COALESCE(NULLIF(p_rule->>'per_kg_fee', '')::numeric, 0),
    COALESCE(NULLIF(p_rule->>'minimum_fee', '')::numeric, 0),
    COALESCE(NULLIF(p_rule->>'priority', '')::integer, 100),
    false,
    COALESCE(NULLIF(p_rule->>'valid_from', '')::timestamptz, now()),
    NULLIF(p_rule->>'valid_until', '')::timestamptz,
    'draft',
    p_actor_id
  )
  RETURNING * INTO v_rule;

  INSERT INTO public.logistics_audit_logs (
    actor_type, actor_clerk_user_id, action, entity_type,
    entity_id, new_data
  )
  VALUES (
    'staff', p_actor_id, 'pricing_rule_created',
    'logistics_pricing_rule', v_rule.id, to_jsonb(v_rule)
  );

  RETURN to_jsonb(v_rule);
END;
$$;


-- ------------------------------------------------------------
-- UPDATE DRAFT OR REJECTED RULE
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.update_logistics_pricing_rule(
  p_actor_id text,
  p_rule_id uuid,
  p_rule jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_before public.logistics_pricing_rules%ROWTYPE;
  v_after public.logistics_pricing_rules%ROWTYPE;
BEGIN
  IF p_actor_id IS NULL OR btrim(p_actor_id) = '' THEN
    RAISE EXCEPTION 'Authenticated staff actor is required';
  END IF;
  IF p_actor_id IS NULL OR btrim(p_actor_id) = '' THEN
  RAISE EXCEPTION 'Authenticated staff actor is required';
END IF;

  SELECT * INTO v_before
  FROM public.logistics_pricing_rules
  WHERE id = p_rule_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pricing rule not found';
  END IF;

  IF v_before.approval_status NOT IN ('draft', 'rejected') THEN
    RAISE EXCEPTION 'Only draft or rejected pricing rules can be edited';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.logistics_delivery_zones
    WHERE id = (p_rule->>'origin_zone_id')::uuid
      AND status = 'active'
  ) OR NOT EXISTS (
    SELECT 1 FROM public.logistics_delivery_zones
    WHERE id = (p_rule->>'destination_zone_id')::uuid
      AND status = 'active'
  ) THEN
    RAISE EXCEPTION 'Both pricing zones must exist and be active';
  END IF;

  UPDATE public.logistics_pricing_rules
  SET
    name = p_rule->>'name',
    origin_zone_id = (p_rule->>'origin_zone_id')::uuid,
    destination_zone_id = (p_rule->>'destination_zone_id')::uuid,
    delivery_type = p_rule->>'delivery_type',
    vehicle_type = NULLIF(p_rule->>'vehicle_type', ''),
    currency = COALESCE(NULLIF(p_rule->>'currency', ''), 'NGN'),
    base_fee = COALESCE(NULLIF(p_rule->>'base_fee', '')::numeric, 0),
    per_km_fee = COALESCE(NULLIF(p_rule->>'per_km_fee', '')::numeric, 0),
    per_kg_fee = COALESCE(NULLIF(p_rule->>'per_kg_fee', '')::numeric, 0),
    minimum_fee = COALESCE(NULLIF(p_rule->>'minimum_fee', '')::numeric, 0),
    priority = COALESCE(NULLIF(p_rule->>'priority', '')::integer, 100),
    valid_from = COALESCE(NULLIF(p_rule->>'valid_from', '')::timestamptz, now()),
    valid_until = NULLIF(p_rule->>'valid_until', '')::timestamptz,
    is_active = false,
    approval_status = 'draft',
    submitted_by_clerk_user_id = NULL,
    submitted_at = NULL,
    approved_by_clerk_user_id = NULL,
    approved_at = NULL,
    rejected_by_clerk_user_id = NULL,
    rejected_at = NULL,
    rejection_reason = NULL
  WHERE id = p_rule_id
  RETURNING * INTO v_after;

  INSERT INTO public.logistics_audit_logs (
    actor_type, actor_clerk_user_id, action, entity_type,
    entity_id, previous_data, new_data
  )
  VALUES (
    'staff', p_actor_id, 'pricing_rule_updated',
    'logistics_pricing_rule', p_rule_id,
    to_jsonb(v_before), to_jsonb(v_after)
  );

  RETURN to_jsonb(v_after);
END;
$$;


-- ------------------------------------------------------------
-- SUBMIT FOR APPROVAL
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.submit_logistics_pricing_rule(
  p_actor_id text,
  p_rule_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_before public.logistics_pricing_rules%ROWTYPE;
  v_after public.logistics_pricing_rules%ROWTYPE;
BEGIN
  IF p_actor_id IS NULL OR btrim(p_actor_id) = '' THEN
    RAISE EXCEPTION 'Authenticated staff actor is required';
  END IF;

  SELECT * INTO v_before
  FROM public.logistics_pricing_rules
  WHERE id = p_rule_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pricing rule not found';
  END IF;

  IF v_before.approval_status <> 'draft' THEN
    RAISE EXCEPTION 'Only draft pricing rules can be submitted';
  END IF;

  UPDATE public.logistics_pricing_rules
  SET approval_status = 'pending_approval',
      submitted_by_clerk_user_id = p_actor_id,
      submitted_at = now()
  WHERE id = p_rule_id
  RETURNING * INTO v_after;

  INSERT INTO public.logistics_audit_logs (
    actor_type, actor_clerk_user_id, action, entity_type,
    entity_id, previous_data, new_data
  )
  VALUES (
    'staff', p_actor_id, 'pricing_rule_submitted',
    'logistics_pricing_rule', p_rule_id,
    to_jsonb(v_before), to_jsonb(v_after)
  );

  RETURN to_jsonb(v_after);
END;
$$;


-- ------------------------------------------------------------
-- APPROVE RULE (NO SELF-APPROVAL)
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.approve_logistics_pricing_rule(
  p_actor_id text,
  p_rule_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_before public.logistics_pricing_rules%ROWTYPE;
  v_after public.logistics_pricing_rules%ROWTYPE;
BEGIN
  IF p_actor_id IS NULL OR btrim(p_actor_id) = '' THEN
    RAISE EXCEPTION 'Approving staff actor is required';
  END IF;

  SELECT * INTO v_before
  FROM public.logistics_pricing_rules
  WHERE id = p_rule_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pricing rule not found';
  END IF;

  IF v_before.approval_status <> 'pending_approval' THEN
    RAISE EXCEPTION 'Only pending pricing rules can be approved';
  END IF;

  IF p_actor_id IN (
    v_before.created_by_clerk_user_id,
    v_before.submitted_by_clerk_user_id
  ) THEN
    RAISE EXCEPTION 'You cannot approve a pricing rule you created or submitted';
  END IF;

  UPDATE public.logistics_pricing_rules
  SET approval_status = 'approved',
      approved_by_clerk_user_id = p_actor_id,
      approved_at = now()
  WHERE id = p_rule_id
  RETURNING * INTO v_after;

  INSERT INTO public.logistics_audit_logs (
    actor_type, actor_clerk_user_id, action, entity_type,
    entity_id, previous_data, new_data
  )
  VALUES (
    'staff', p_actor_id, 'pricing_rule_approved',
    'logistics_pricing_rule', p_rule_id,
    to_jsonb(v_before), to_jsonb(v_after)
  );

  RETURN to_jsonb(v_after);
END;
$$;


-- ------------------------------------------------------------
-- REJECT RULE (NO SELF-REJECTION)
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.reject_logistics_pricing_rule(
  p_actor_id text,
  p_rule_id uuid,
  p_reason text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_before public.logistics_pricing_rules%ROWTYPE;
  v_after public.logistics_pricing_rules%ROWTYPE;
BEGIN
  IF p_actor_id IS NULL OR btrim(p_actor_id) = '' THEN
    RAISE EXCEPTION 'Rejecting staff actor is required';
  END IF;

  IF p_reason IS NULL OR char_length(btrim(p_reason)) NOT BETWEEN 5 AND 1000 THEN
    RAISE EXCEPTION 'A rejection reason of 5 to 1000 characters is required';
  END IF;

  SELECT * INTO v_before
  FROM public.logistics_pricing_rules
  WHERE id = p_rule_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pricing rule not found';
  END IF;

  IF v_before.approval_status <> 'pending_approval' THEN
    RAISE EXCEPTION 'Only pending pricing rules can be rejected';
  END IF;

  IF p_actor_id IN (
    v_before.created_by_clerk_user_id,
    v_before.submitted_by_clerk_user_id
  ) THEN
    RAISE EXCEPTION 'You cannot reject a pricing rule you created or submitted';
  END IF;

  UPDATE public.logistics_pricing_rules
  SET approval_status = 'rejected',
      rejected_by_clerk_user_id = p_actor_id,
      rejected_at = now(),
      rejection_reason = btrim(p_reason)
  WHERE id = p_rule_id
  RETURNING * INTO v_after;

  INSERT INTO public.logistics_audit_logs (
    actor_type, actor_clerk_user_id, action, entity_type,
    entity_id, previous_data, new_data
  )
  VALUES (
    'staff', p_actor_id, 'pricing_rule_rejected',
    'logistics_pricing_rule', p_rule_id,
    to_jsonb(v_before), to_jsonb(v_after)
  );

  RETURN to_jsonb(v_after);
END;
$$;


-- ------------------------------------------------------------
-- ACTIVATE APPROVED RULE
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.activate_logistics_pricing_rule(
  p_actor_id text,
  p_rule_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_before public.logistics_pricing_rules%ROWTYPE;
  v_after public.logistics_pricing_rules%ROWTYPE;
BEGIN
  IF p_actor_id IS NULL OR btrim(p_actor_id) = '' THEN
    RAISE EXCEPTION 'Authenticated staff actor is required';
  END IF;

  SELECT * INTO v_before
  FROM public.logistics_pricing_rules
  WHERE id = p_rule_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pricing rule not found';
  END IF;

  IF v_before.approval_status <> 'approved' THEN
    RAISE EXCEPTION 'Only approved pricing rules can be activated';
  END IF;

  IF v_before.valid_from > now()
     OR (v_before.valid_until IS NOT NULL AND v_before.valid_until <= now()) THEN
    RAISE EXCEPTION 'Pricing rule is outside its validity period';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.logistics_delivery_zones
    WHERE id = v_before.origin_zone_id AND status = 'active'
  ) OR NOT EXISTS (
    SELECT 1 FROM public.logistics_delivery_zones
    WHERE id = v_before.destination_zone_id AND status = 'active'
  ) THEN
    RAISE EXCEPTION 'Both pricing zones must be active';
  END IF;

  UPDATE public.logistics_pricing_rules
  SET is_active = true
  WHERE id = p_rule_id
  RETURNING * INTO v_after;

  INSERT INTO public.logistics_audit_logs (
    actor_type, actor_clerk_user_id, action, entity_type,
    entity_id, previous_data, new_data
  )
  VALUES (
    'staff', p_actor_id, 'pricing_rule_activated',
    'logistics_pricing_rule', p_rule_id,
    to_jsonb(v_before), to_jsonb(v_after)
  );

  RETURN to_jsonb(v_after);
END;
$$;


-- ------------------------------------------------------------
-- DEACTIVATE RULE
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.deactivate_logistics_pricing_rule(
  p_actor_id text,
  p_rule_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_before public.logistics_pricing_rules%ROWTYPE;
  v_after public.logistics_pricing_rules%ROWTYPE;
BEGIN
  IF p_actor_id IS NULL OR btrim(p_actor_id) = '' THEN
    RAISE EXCEPTION 'Authenticated staff actor is required';
  END IF;

  SELECT * INTO v_before
  FROM public.logistics_pricing_rules
  WHERE id = p_rule_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pricing rule not found';
  END IF;

  IF NOT v_before.is_active THEN
    RAISE EXCEPTION 'Pricing rule is already inactive';
  END IF;

  UPDATE public.logistics_pricing_rules
  SET is_active = false
  WHERE id = p_rule_id
  RETURNING * INTO v_after;

  INSERT INTO public.logistics_audit_logs (
    actor_type, actor_clerk_user_id, action, entity_type,
    entity_id, previous_data, new_data
  )
  VALUES (
    'staff', p_actor_id, 'pricing_rule_deactivated',
    'logistics_pricing_rule', p_rule_id,
    to_jsonb(v_before), to_jsonb(v_after)
  );

  RETURN to_jsonb(v_after);
END;
$$;


-- ------------------------------------------------------------
-- RPC ACCESS: server-side service role only
-- ------------------------------------------------------------
REVOKE ALL ON FUNCTION public.create_logistics_pricing_rule(text, jsonb)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.update_logistics_pricing_rule(text, uuid, jsonb)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.submit_logistics_pricing_rule(text, uuid)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.approve_logistics_pricing_rule(text, uuid)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.reject_logistics_pricing_rule(text, uuid, text)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.activate_logistics_pricing_rule(text, uuid)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.deactivate_logistics_pricing_rule(text, uuid)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.create_logistics_pricing_rule(text, jsonb)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.update_logistics_pricing_rule(text, uuid, jsonb)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.submit_logistics_pricing_rule(text, uuid)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.approve_logistics_pricing_rule(text, uuid)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.reject_logistics_pricing_rule(text, uuid, text)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.activate_logistics_pricing_rule(text, uuid)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.deactivate_logistics_pricing_rule(text, uuid)
  TO service_role;

COMMIT;
