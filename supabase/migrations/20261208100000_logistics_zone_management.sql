BEGIN;

CREATE OR REPLACE FUNCTION public.manage_logistics_delivery_zone(
  p_actor_clerk_user_id text,
  p_action text,
  p_zone_id uuid DEFAULT NULL,
  p_zone_code text DEFAULT NULL,
  p_name text DEFAULT NULL,
  p_country text DEFAULT 'Nigeria',
  p_state text DEFAULT NULL,
  p_city text DEFAULT NULL,
  p_status text DEFAULT 'inactive'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_zone public.logistics_delivery_zones%ROWTYPE;
  v_previous_data jsonb;
  v_new_data jsonb;
BEGIN
  IF p_actor_clerk_user_id IS NULL
     OR char_length(btrim(p_actor_clerk_user_id)) = 0 THEN
    RAISE EXCEPTION 'A valid staff actor is required.';
  END IF;

  IF p_action IS NULL OR p_action NOT IN ('create', 'update') THEN
    RAISE EXCEPTION 'Unsupported zone action.';
  END IF;

  IF p_zone_code IS NULL
     OR char_length(btrim(p_zone_code)) NOT BETWEEN 2 AND 40 THEN
    RAISE EXCEPTION 'Zone code must contain between 2 and 40 characters.';
  END IF;

  IF p_name IS NULL
     OR char_length(btrim(p_name)) NOT BETWEEN 2 AND 120 THEN
    RAISE EXCEPTION 'Zone name must contain between 2 and 120 characters.';
  END IF;

  IF p_country IS NULL
     OR char_length(btrim(p_country)) NOT BETWEEN 2 AND 100 THEN
    RAISE EXCEPTION 'A valid country is required.';
  END IF;

  IF p_state IS NULL
     OR char_length(btrim(p_state)) NOT BETWEEN 2 AND 100 THEN
    RAISE EXCEPTION 'A valid state is required.';
  END IF;

  IF p_city IS NOT NULL
     AND char_length(btrim(p_city)) NOT BETWEEN 2 AND 120 THEN
    RAISE EXCEPTION 'City must contain between 2 and 120 characters.';
  END IF;

  IF p_status IS NULL OR p_status NOT IN ('active', 'inactive') THEN
    RAISE EXCEPTION 'Invalid zone status.';
  END IF;

  IF p_action = 'create' THEN
    IF p_zone_id IS NOT NULL THEN
      RAISE EXCEPTION 'A zone ID cannot be supplied when creating a zone.';
    END IF;

    -- Newly created coverage must be reviewed before activation.
    IF p_status <> 'inactive' THEN
      RAISE EXCEPTION 'New delivery zones must be created inactive.';
    END IF;

    INSERT INTO public.logistics_delivery_zones (
      zone_code,
      name,
      country,
      state,
      city,
      status
    )
    VALUES (
      upper(btrim(p_zone_code)),
      btrim(p_name),
      btrim(p_country),
      btrim(p_state),
      NULLIF(btrim(p_city), ''),
      'inactive'
    )
    RETURNING * INTO v_zone;

    v_new_data := to_jsonb(v_zone);

    INSERT INTO public.logistics_audit_logs (
      actor_type,
      actor_clerk_user_id,
      action,
      entity_type,
      entity_id,
      new_data,
      metadata
    )
    VALUES (
      'staff',
      p_actor_clerk_user_id,
      'zone.created',
      'logistics_delivery_zone',
      v_zone.id,
      v_new_data,
      jsonb_build_object('source', 'logistics_admin_api')
    );

  ELSE
    IF p_zone_id IS NULL THEN
      RAISE EXCEPTION 'A zone ID is required for updates.';
    END IF;

    SELECT *
    INTO v_zone
    FROM public.logistics_delivery_zones
    WHERE id = p_zone_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Delivery zone not found.';
    END IF;

    v_previous_data := to_jsonb(v_zone);

    UPDATE public.logistics_delivery_zones
    SET
      zone_code = upper(btrim(p_zone_code)),
      name = btrim(p_name),
      country = btrim(p_country),
      state = btrim(p_state),
      city = NULLIF(btrim(p_city), ''),
      status = p_status
    WHERE id = p_zone_id
    RETURNING * INTO v_zone;

    v_new_data := to_jsonb(v_zone);

    INSERT INTO public.logistics_audit_logs (
      actor_type,
      actor_clerk_user_id,
      action,
      entity_type,
      entity_id,
      previous_data,
      new_data,
      metadata
    )
    VALUES (
      'staff',
      p_actor_clerk_user_id,
      CASE
        WHEN v_previous_data->>'status' IS DISTINCT FROM v_new_data->>'status'
          THEN 'zone.status_updated'
        ELSE 'zone.updated'
      END,
      'logistics_delivery_zone',
      v_zone.id,
      v_previous_data,
      v_new_data,
      jsonb_build_object('source', 'logistics_admin_api')
    );
  END IF;

  RETURN to_jsonb(v_zone);
END;
$$;

REVOKE ALL ON FUNCTION public.manage_logistics_delivery_zone(
  text, text, uuid, text, text, text, text, text, text
) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.manage_logistics_delivery_zone(
  text, text, uuid, text, text, text, text, text, text
) TO service_role;

COMMIT;
