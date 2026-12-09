CREATE OR REPLACE FUNCTION public.register_logistics_vehicle(
  p_actor_clerk_user_id text,
  p_registration_number text,
  p_vehicle_type text,
  p_make text DEFAULT NULL,
  p_model text DEFAULT NULL,
  p_color text DEFAULT NULL,
  p_manufacture_year integer DEFAULT NULL,
  p_capacity_kg numeric DEFAULT NULL,
  p_capacity_volume_cm3 numeric DEFAULT NULL,
  p_request_id text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_vehicle public.logistics_vehicles%ROWTYPE;
BEGIN
  IF p_actor_clerk_user_id IS NULL
     OR char_length(btrim(p_actor_clerk_user_id)) = 0 THEN
    RAISE EXCEPTION 'A valid actor is required'
      USING ERRCODE = '22023';
  END IF;

  IF p_registration_number IS NULL
     OR char_length(btrim(p_registration_number)) NOT BETWEEN 2 AND 40 THEN
    RAISE EXCEPTION 'Registration number must be between 2 and 40 characters'
      USING ERRCODE = '22023';
  END IF;

  IF p_vehicle_type NOT IN ('motorcycle', 'car', 'van', 'truck', 'other') THEN
    RAISE EXCEPTION 'Invalid vehicle type'
      USING ERRCODE = '22023';
  END IF;

  IF p_manufacture_year IS NOT NULL
     AND p_manufacture_year NOT BETWEEN 1900 AND 2100 THEN
    RAISE EXCEPTION 'Invalid manufacture year'
      USING ERRCODE = '22023';
  END IF;

  IF (p_capacity_kg IS NOT NULL AND p_capacity_kg <= 0)
     OR (p_capacity_volume_cm3 IS NOT NULL AND p_capacity_volume_cm3 <= 0) THEN
    RAISE EXCEPTION 'Vehicle capacities must be positive'
      USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.logistics_vehicles (
    registration_number,
    vehicle_type,
    make,
    model,
    color,
    manufacture_year,
    capacity_kg,
    capacity_volume_cm3,
    created_by_clerk_user_id
  )
  VALUES (
    upper(btrim(p_registration_number)),
    p_vehicle_type,
    NULLIF(btrim(p_make), ''),
    NULLIF(btrim(p_model), ''),
    NULLIF(btrim(p_color), ''),
    p_manufacture_year,
    p_capacity_kg,
    p_capacity_volume_cm3,
    p_actor_clerk_user_id
  )
  RETURNING * INTO v_vehicle;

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
    'VEHICLE_REGISTERED',
    'logistics_vehicle',
    v_vehicle.id,
    NULL,
    to_jsonb(v_vehicle),
    jsonb_build_object(
      'source', 'logistics_vehicle_registration'
    ),
    p_request_id
  );

  RETURN jsonb_build_object(
    'vehicle', to_jsonb(v_vehicle)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.register_logistics_vehicle(
  text, text, text, text, text, text, integer, numeric, numeric, text
) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.register_logistics_vehicle(
  text, text, text, text, text, text, integer, numeric, numeric, text
) TO service_role;