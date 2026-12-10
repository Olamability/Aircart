-- Atomically replace a driver's service-zone coverage.
-- Existing logistics_driver_zones table and dispatch eligibility checks remain unchanged.

CREATE OR REPLACE FUNCTION public.set_logistics_driver_zones(
  p_actor_clerk_user_id text,
  p_driver_id uuid,
  p_zone_ids uuid[],
  p_request_id text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_previous_zone_ids uuid[];
  v_new_zone_ids uuid[];
  v_valid_zone_count integer;
BEGIN
  IF p_actor_clerk_user_id IS NULL
     OR char_length(btrim(p_actor_clerk_user_id)) = 0 THEN
    RAISE EXCEPTION 'A valid staff actor is required.';
  END IF;

  IF p_driver_id IS NULL THEN
    RAISE EXCEPTION 'A valid driver is required.';
  END IF;

  IF p_zone_ids IS NULL THEN
    RAISE EXCEPTION 'Zone IDs must be supplied as an array.';
  END IF;

  IF cardinality(p_zone_ids) > 100 THEN
    RAISE EXCEPTION 'A driver cannot be assigned more than 100 zones.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM unnest(p_zone_ids) AS requested(zone_id)
    WHERE requested.zone_id IS NULL
  ) THEN
    RAISE EXCEPTION 'Invalid zone ID.';
  END IF;

  IF cardinality(p_zone_ids) <>
     (SELECT count(DISTINCT requested.zone_id)
      FROM unnest(p_zone_ids) AS requested(zone_id)) THEN
    RAISE EXCEPTION 'Duplicate service zones are not allowed.';
  END IF;

  -- Serialize concurrent updates for this driver.
  PERFORM 1
  FROM public.logistics_drivers
  WHERE id = p_driver_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Driver not found.';
  END IF;

  -- Only active zones may be assigned.
  SELECT count(*)
  INTO v_valid_zone_count
  FROM public.logistics_delivery_zones
  WHERE id = ANY(p_zone_ids)
    AND status = 'active';

  IF v_valid_zone_count <> cardinality(p_zone_ids) THEN
    RAISE EXCEPTION 'One or more selected zones do not exist or are inactive.';
  END IF;

  SELECT COALESCE(
    array_agg(driver_zone.zone_id ORDER BY driver_zone.zone_id),
    ARRAY[]::uuid[]
  )
  INTO v_previous_zone_ids
  FROM public.logistics_driver_zones AS driver_zone
  WHERE driver_zone.driver_id = p_driver_id;

  v_new_zone_ids := ARRAY(
    SELECT requested.zone_id
    FROM unnest(p_zone_ids) AS requested(zone_id)
    ORDER BY requested.zone_id
  );

  -- Avoid unnecessary writes and duplicate audit events.
  IF v_previous_zone_ids IS DISTINCT FROM v_new_zone_ids THEN
    DELETE FROM public.logistics_driver_zones
    WHERE driver_id = p_driver_id;

    INSERT INTO public.logistics_driver_zones (driver_id, zone_id)
    SELECT p_driver_id, requested.zone_id
    FROM unnest(v_new_zone_ids) AS requested(zone_id);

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
      btrim(p_actor_clerk_user_id),
      'DRIVER_SERVICE_ZONES_UPDATED',
      'logistics_driver',
      p_driver_id,
      jsonb_build_object('zone_ids', to_jsonb(v_previous_zone_ids)),
      jsonb_build_object('zone_ids', to_jsonb(v_new_zone_ids)),
      jsonb_build_object(
        'previous_zone_count', cardinality(v_previous_zone_ids),
        'new_zone_count', cardinality(v_new_zone_ids)
      ),
      nullif(btrim(p_request_id), '')
    );
  END IF;

  RETURN jsonb_build_object(
    'driver_id', p_driver_id,
    'zone_ids', to_jsonb(v_new_zone_ids),
    'zone_count', cardinality(v_new_zone_ids)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.set_logistics_driver_zones(text, uuid, uuid[], text)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.set_logistics_driver_zones(text, uuid, uuid[], text)
  TO service_role;
