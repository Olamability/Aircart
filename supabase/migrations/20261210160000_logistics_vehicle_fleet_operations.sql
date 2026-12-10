-- Spaazr vehicle operational activation and availability workflow.
-- Verification remains a separate process.

CREATE OR REPLACE FUNCTION public.manage_logistics_vehicle_operations(
  p_actor_clerk_user_id text,
  p_vehicle_id uuid,
  p_action text,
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
  v_audit_action text;
  v_has_active_assignment boolean;
BEGIN
  IF p_actor_clerk_user_id IS NULL
     OR char_length(btrim(p_actor_clerk_user_id)) = 0 THEN
    RAISE EXCEPTION 'A valid operational actor is required'
      USING ERRCODE = '22023';
  END IF;

  IF p_vehicle_id IS NULL THEN
    RAISE EXCEPTION 'A valid vehicle ID is required'
      USING ERRCODE = '22023';
  END IF;

  IF p_action IS NULL
     OR p_action NOT IN (
       'activate',
       'set_available',
       'set_unavailable'
     ) THEN
    RAISE EXCEPTION 'Invalid vehicle operational action'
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

  -- An offered or acknowledged assignment reserves the vehicle.
  SELECT EXISTS (
    SELECT 1
    FROM public.logistics_assignments
    WHERE vehicle_id = p_vehicle_id
      AND status IN ('offered', 'acknowledged')
  )
  INTO v_has_active_assignment;

  IF p_action = 'activate' THEN
    IF v_vehicle.verification_status <> 'verified' THEN
      RAISE EXCEPTION 'Only verified vehicles can be activated'
        USING ERRCODE = 'P0001';
    END IF;

    IF v_vehicle.status <> 'inactive' THEN
      RAISE EXCEPTION 'Only inactive vehicles can be activated'
        USING ERRCODE = 'P0001';
    END IF;

    IF v_vehicle.availability_status <> 'unavailable' THEN
      RAISE EXCEPTION 'Vehicle must be unavailable before activation'
        USING ERRCODE = 'P0001';
    END IF;

    IF v_has_active_assignment THEN
      RAISE EXCEPTION 'Vehicle has an active assignment'
        USING ERRCODE = 'P0001';
    END IF;

    UPDATE public.logistics_vehicles
    SET status = 'active',
        availability_status = 'unavailable'
    WHERE id = p_vehicle_id
    RETURNING * INTO v_vehicle;

    v_audit_action := 'VEHICLE_OPERATIONALLY_ACTIVATED';

  ELSIF p_action = 'set_available' THEN
    IF v_vehicle.status <> 'active'
       OR v_vehicle.verification_status <> 'verified' THEN
      RAISE EXCEPTION
        'Only active, verified vehicles can become available'
        USING ERRCODE = 'P0001';
    END IF;

    IF v_vehicle.availability_status <> 'unavailable' THEN
      RAISE EXCEPTION 'Vehicle must be unavailable before this action'
        USING ERRCODE = 'P0001';
    END IF;

    IF v_has_active_assignment THEN
      RAISE EXCEPTION 'Vehicle is reserved by an active assignment'
        USING ERRCODE = 'P0001';
    END IF;

    UPDATE public.logistics_vehicles
    SET availability_status = 'available'
    WHERE id = p_vehicle_id
    RETURNING * INTO v_vehicle;

    v_audit_action := 'VEHICLE_MADE_AVAILABLE';

  ELSE
    IF v_vehicle.status <> 'active' THEN
      RAISE EXCEPTION 'Only active vehicles can change availability'
        USING ERRCODE = 'P0001';
    END IF;

    IF v_vehicle.availability_status <> 'available' THEN
      RAISE EXCEPTION 'Only available vehicles can be made unavailable'
        USING ERRCODE = 'P0001';
    END IF;

    IF v_has_active_assignment
       OR v_vehicle.availability_status IN ('assigned', 'in_use') THEN
      RAISE EXCEPTION
        'Vehicle cannot be made unavailable while assigned or in use'
        USING ERRCODE = 'P0001';
    END IF;

    UPDATE public.logistics_vehicles
    SET availability_status = 'unavailable'
    WHERE id = p_vehicle_id
    RETURNING * INTO v_vehicle;

    v_audit_action := 'VEHICLE_MADE_UNAVAILABLE';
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
      'source', 'logistics_vehicle_operations',
      'action', p_action
    ),
    p_request_id
  );

  RETURN jsonb_build_object(
    'vehicle', to_jsonb(v_vehicle)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.manage_logistics_vehicle_operations(
  text, uuid, text, text
) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.manage_logistics_vehicle_operations(
  text, uuid, text, text
) TO service_role;