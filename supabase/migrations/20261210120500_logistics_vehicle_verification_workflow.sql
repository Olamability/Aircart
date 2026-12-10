
-- Vehicle verification workflow.
-- Verification is deliberately separate from operational activation.

ALTER TABLE public.logistics_vehicles
  ADD COLUMN verification_notes text,
  ADD COLUMN verification_reviewed_by_clerk_user_id text,
  ADD COLUMN verification_reviewed_at timestamptz;

ALTER TABLE public.logistics_vehicles
  ADD CONSTRAINT logistics_vehicles_verification_notes_check
  CHECK (
    verification_notes IS NULL
    OR char_length(verification_notes) <= 1000
  );

CREATE OR REPLACE FUNCTION public.review_logistics_vehicle(
  p_actor_clerk_user_id text,
  p_vehicle_id uuid,
  p_action text,
  p_reason text DEFAULT NULL,
  p_request_id text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_vehicle public.logistics_vehicles%ROWTYPE;
  v_previous public.logistics_vehicles%ROWTYPE;
  v_next_status text;
  v_reason text;
  v_audit_action text;
BEGIN
  IF p_actor_clerk_user_id IS NULL
     OR char_length(btrim(p_actor_clerk_user_id)) = 0 THEN
    RAISE EXCEPTION 'A valid reviewing actor is required'
      USING ERRCODE = '22023';
  END IF;

  IF p_vehicle_id IS NULL THEN
    RAISE EXCEPTION 'A valid vehicle ID is required'
      USING ERRCODE = '22023';
  END IF;

  IF p_action IS NULL
     OR p_action NOT IN ('start_review', 'approve', 'reject') THEN
    RAISE EXCEPTION 'Invalid vehicle verification action'
      USING ERRCODE = '22023';
  END IF;

  v_reason := NULLIF(btrim(p_reason), '');

  IF v_reason IS NOT NULL AND char_length(v_reason) > 1000 THEN
    RAISE EXCEPTION 'Verification notes cannot exceed 1000 characters'
      USING ERRCODE = '22023';
  END IF;

  IF p_action = 'reject'
     AND (
       v_reason IS NULL
       OR char_length(v_reason) < 10
     ) THEN
    RAISE EXCEPTION 'A rejection reason of at least 10 characters is required'
      USING ERRCODE = '22023';
  END IF;

  SELECT *
  INTO v_vehicle
  FROM public.logistics_vehicles
  WHERE id = p_vehicle_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Vehicle not found'
      USING ERRCODE = 'P0002';
  END IF;

  v_previous := v_vehicle;

  IF p_action = 'start_review' THEN
    IF v_vehicle.verification_status <> 'pending' THEN
      RAISE EXCEPTION 'Only pending vehicles can enter verification review'
        USING ERRCODE = 'P0001';
    END IF;

    v_next_status := 'in_review';
    v_audit_action := 'VEHICLE_VERIFICATION_REVIEW_STARTED';

    UPDATE public.logistics_vehicles
    SET
      verification_status = v_next_status,
      verification_notes = NULL,
      verification_reviewed_by_clerk_user_id = NULL,
      verification_reviewed_at = NULL
    WHERE id = p_vehicle_id
    RETURNING * INTO v_vehicle;

  ELSIF p_action = 'approve' THEN
    IF v_vehicle.verification_status <> 'in_review' THEN
      RAISE EXCEPTION 'Only vehicles under review can be approved'
        USING ERRCODE = 'P0001';
    END IF;

    v_next_status := 'verified';
    v_audit_action := 'VEHICLE_VERIFICATION_APPROVED';

    UPDATE public.logistics_vehicles
    SET
      verification_status = v_next_status,
      verification_notes = v_reason,
      verification_reviewed_by_clerk_user_id = p_actor_clerk_user_id,
      verification_reviewed_at = now()
    WHERE id = p_vehicle_id
    RETURNING * INTO v_vehicle;

  ELSE
    IF v_vehicle.verification_status <> 'in_review' THEN
      RAISE EXCEPTION 'Only vehicles under review can be rejected'
        USING ERRCODE = 'P0001';
    END IF;

    v_next_status := 'rejected';
    v_audit_action := 'VEHICLE_VERIFICATION_REJECTED';

    UPDATE public.logistics_vehicles
    SET
      verification_status = v_next_status,
      verification_notes = v_reason,
      verification_reviewed_by_clerk_user_id = p_actor_clerk_user_id,
      verification_reviewed_at = now(),
      availability_status = 'unavailable'
    WHERE id = p_vehicle_id
    RETURNING * INTO v_vehicle;
  END IF;

  INSERT INTO public.logistics_audit_logs (
    actor_type,
    actor_clerk_user_id,
    action,
    entity_type,
    entity_id,
    previous_data,
    new_data,
    metadata,
    request_id
  )
  VALUES (
    'staff',
    p_actor_clerk_user_id,
    v_audit_action,
    'logistics_vehicle',
    v_vehicle.id,
    to_jsonb(v_previous),
    to_jsonb(v_vehicle),
    jsonb_build_object(
      'source', 'logistics_vehicle_verification',
      'action', p_action
    ),
    p_request_id
  );

  RETURN jsonb_build_object(
    'vehicle', to_jsonb(v_vehicle)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.review_logistics_vehicle(
  text, uuid, text, text, text
) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.review_logistics_vehicle(
  text, uuid, text, text, text
) TO service_role;
