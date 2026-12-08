-- Spaazr Logistics: Atomic shipment creation
-- All shipment records are created in one database transaction.
-- Only the trusted server service_role may execute this function.

CREATE OR REPLACE FUNCTION public.create_logistics_shipment(
  p_user_id text,
  p_payload jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_owner_type text;
  v_business_id uuid;
  v_quote_id uuid;
  v_delivery_type text;
  v_scheduled_pickup_at timestamptz;
  v_shipment_id uuid;
  v_shipment_number text;
  v_quote record;
  v_shipment jsonb;
  v_item jsonb;
  v_count integer := 0;
BEGIN
  IF p_user_id IS NULL OR btrim(p_user_id) = '' THEN
    RAISE EXCEPTION 'Authenticated user is required';
  END IF;

  IF jsonb_typeof(p_payload) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'Invalid shipment payload';
  END IF;

  v_owner_type := p_payload->>'owner_type';
  v_delivery_type := p_payload->>'delivery_type';

  IF v_owner_type IS NULL OR v_owner_type NOT IN ('customer', 'business') THEN
    RAISE EXCEPTION 'Invalid shipment owner type';
  END IF;

  IF v_delivery_type IS NULL OR v_delivery_type NOT IN (
    'standard', 'express', 'scheduled', 'intercity'
  ) THEN
    RAISE EXCEPTION 'Invalid delivery type';
  END IF;

  IF v_owner_type = 'business' THEN
    BEGIN
      v_business_id := (p_payload->>'business_id')::uuid;
    EXCEPTION WHEN OTHERS THEN
      RAISE EXCEPTION 'A valid business ID is required';
    END;

    PERFORM 1
    FROM logistics_businesses b
    JOIN logistics_business_members m
      ON m.business_id = b.id
    WHERE b.id = v_business_id
      AND b.status = 'active'
      AND m.clerk_user_id = p_user_id
      AND m.membership_role IN ('owner', 'admin')
      AND m.status = 'active';

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Active business membership required';
    END IF;
  END IF;

  IF v_delivery_type = 'scheduled' THEN
    BEGIN
      v_scheduled_pickup_at :=
        (p_payload->>'scheduled_pickup_at')::timestamptz;
    EXCEPTION WHEN OTHERS THEN
      RAISE EXCEPTION 'A valid scheduled pickup time is required';
    END;

    IF v_scheduled_pickup_at IS NULL
       OR v_scheduled_pickup_at <= now() THEN
      RAISE EXCEPTION 'Scheduled pickup must be in the future';
    END IF;
  END IF;

  BEGIN
    v_quote_id := (p_payload->>'quote_id')::uuid;
  EXCEPTION WHEN OTHERS THEN
    RAISE EXCEPTION 'A valid accepted quote ID is required';
  END;

  SELECT *
  INTO v_quote
  FROM logistics_quotes
  WHERE id = v_quote_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Quote not found';
  END IF;

  IF v_quote.status IS DISTINCT FROM 'accepted'
     OR v_quote.valid_until <= now()
     OR v_quote.owner_type IS DISTINCT FROM v_owner_type
     OR v_quote.business_id IS DISTINCT FROM v_business_id
     OR v_quote.delivery_type IS DISTINCT FROM v_delivery_type THEN
    RAISE EXCEPTION 'Quote is invalid, expired, or does not match shipment';
  END IF;

  IF v_owner_type = 'customer'
     AND v_quote.customer_clerk_user_id IS DISTINCT FROM p_user_id THEN
    RAISE EXCEPTION 'Quote does not belong to this customer';
  END IF;

  IF v_owner_type = 'business'
     AND v_quote.submitted_by_clerk_user_id IS DISTINCT FROM p_user_id THEN
    RAISE EXCEPTION 'Quote was not submitted by this business member';
  END IF;

  IF jsonb_typeof(p_payload->'parties') IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Shipment parties must be an array';
  END IF;

  IF jsonb_array_length(p_payload->'parties') <> 2 THEN
    RAISE EXCEPTION 'Exactly two shipment parties are required';
  END IF;

  IF jsonb_typeof(p_payload->'locations') IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Shipment locations must be an array';
  END IF;

  IF jsonb_array_length(p_payload->'locations') <> 2 THEN
    RAISE EXCEPTION 'Pickup and destination locations are required';
  END IF;

  IF jsonb_typeof(p_payload->'packages') IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Shipment packages must be an array';
  END IF;

  IF jsonb_array_length(p_payload->'packages') < 1
     OR jsonb_array_length(p_payload->'packages') > 50 THEN
    RAISE EXCEPTION 'Between 1 and 50 packages are required';
  END IF;

  v_shipment_id := gen_random_uuid();

  v_shipment_number :=
    'SPZL-' ||
    to_char(now() AT TIME ZONE 'UTC', 'YYYYMMDD') ||
    '-' ||
    upper(substr(replace(v_shipment_id::text, '-', ''), 1, 8));

  INSERT INTO logistics_shipments (
    id,
    shipment_number,
    owner_type,
    customer_clerk_user_id,
    business_id,
    submitted_by_clerk_user_id,
    marketplace_order_ref,
    quote_id,
    delivery_type,
    status,
    payment_status,
    scheduled_pickup_at,
    customer_notes
  )
  VALUES (
    v_shipment_id,
    v_shipment_number,
    v_owner_type,
    CASE WHEN v_owner_type = 'customer' THEN p_user_id ELSE NULL END,
    v_business_id,
    p_user_id,
    NULLIF(btrim(p_payload->>'marketplace_order_ref'), ''),
    v_quote_id,
    v_delivery_type,
    'requested',
    'unpaid',
    v_scheduled_pickup_at,
    NULLIF(btrim(p_payload->>'customer_notes'), '')
  );

  FOR v_item IN
    SELECT value FROM jsonb_array_elements(p_payload->'parties')
  LOOP
    IF jsonb_typeof(v_item) IS DISTINCT FROM 'object' THEN
      RAISE EXCEPTION 'Each shipment party must be an object';
    END IF;

    IF v_item->>'party_role' IS NULL
       OR v_item->>'party_role' NOT IN ('sender', 'recipient') THEN
      RAISE EXCEPTION 'Invalid party role';
    END IF;

    INSERT INTO logistics_shipment_parties (
      shipment_id,
      party_role,
      party_type,
      clerk_user_id,
      name,
      phone,
      email,
      organization_name
    )
    VALUES (
      v_shipment_id,
      v_item->>'party_role',
      COALESCE(v_item->>'party_type', 'individual'),
      CASE
        WHEN v_item->>'party_role' = 'sender'
          AND v_item->>'same_as_submitter' = 'true'
        THEN p_user_id
        ELSE NULL
      END,
      btrim(v_item->>'name'),
      btrim(v_item->>'phone'),
      NULLIF(btrim(v_item->>'email'), ''),
      NULLIF(btrim(v_item->>'organization_name'), '')
    );

    v_count := v_count + 1;
  END LOOP;

  IF v_count <> 2 THEN
    RAISE EXCEPTION 'Sender and recipient must both be provided';
  END IF;

  v_count := 0;

  FOR v_item IN
    SELECT value FROM jsonb_array_elements(p_payload->'locations')
  LOOP
    IF jsonb_typeof(v_item) IS DISTINCT FROM 'object' THEN
      RAISE EXCEPTION 'Each shipment location must be an object';
    END IF;

    IF v_item->>'location_type' IS NULL
       OR v_item->>'location_type' NOT IN ('pickup', 'destination') THEN
      RAISE EXCEPTION 'Invalid shipment location type';
    END IF;

    INSERT INTO logistics_shipment_locations (
      shipment_id,
      location_type,
      zone_id,
      address_line_1,
      address_line_2,
      landmark,
      city,
      state,
      postal_code,
      country,
      latitude,
      longitude
    )
    VALUES (
      v_shipment_id,
      v_item->>'location_type',
      NULLIF(v_item->>'zone_id', '')::uuid,
      btrim(v_item->>'address_line_1'),
      NULLIF(btrim(v_item->>'address_line_2'), ''),
      NULLIF(btrim(v_item->>'landmark'), ''),
      btrim(v_item->>'city'),
      btrim(v_item->>'state'),
      NULLIF(btrim(v_item->>'postal_code'), ''),
      COALESCE(NULLIF(btrim(v_item->>'country'), ''), 'Nigeria'),
      NULLIF(v_item->>'latitude', '')::numeric,
      NULLIF(v_item->>'longitude', '')::numeric
    );

    v_count := v_count + 1;
  END LOOP;

  IF v_count <> 2 THEN
    RAISE EXCEPTION 'Pickup and destination must both be provided';
  END IF;

  FOR v_item IN
    SELECT value FROM jsonb_array_elements(p_payload->'packages')
  LOOP
    IF jsonb_typeof(v_item) IS DISTINCT FROM 'object' THEN
      RAISE EXCEPTION 'Each shipment package must be an object';
    END IF;

    INSERT INTO logistics_shipment_packages (
      shipment_id,
      description,
      category,
      quantity,
      weight_kg,
      length_cm,
      width_cm,
      height_cm,
      is_fragile,
      special_handling_instructions
    )
    VALUES (
      v_shipment_id,
      btrim(v_item->>'description'),
      NULLIF(btrim(v_item->>'category'), ''),
      COALESCE((v_item->>'quantity')::integer, 1),
      NULLIF(v_item->>'weight_kg', '')::numeric,
      NULLIF(v_item->>'length_cm', '')::numeric,
      NULLIF(v_item->>'width_cm', '')::numeric,
      NULLIF(v_item->>'height_cm', '')::numeric,
      COALESCE((v_item->>'is_fragile')::boolean, false),
      NULLIF(btrim(v_item->>'special_handling_instructions'), '')
    );
  END LOOP;

  INSERT INTO logistics_pricing_snapshots (
    shipment_id,
    quote_id,
    revision,
    currency,
    base_fee,
    distance_fee,
    weight_fee,
    surcharge,
    discount,
    tax_amount,
    total_amount,
    pricing_details,
    created_by_clerk_user_id
  )
  VALUES (
    v_shipment_id,
    v_quote.id,
    1,
    v_quote.currency,
    v_quote.base_fee,
    v_quote.distance_fee,
    v_quote.weight_fee,
    v_quote.surcharge,
    v_quote.discount,
    v_quote.tax_amount,
    v_quote.total_amount,
    jsonb_build_object(
      'source', 'accepted_quote',
      'quote_number', v_quote.quote_number,
      'estimated_distance_km', v_quote.estimated_distance_km,
      'estimated_weight_kg', v_quote.estimated_weight_kg
    ),
    p_user_id
  );

  SELECT to_jsonb(s)
  INTO v_shipment
  FROM logistics_shipments s
  WHERE s.id = v_shipment_id;

  RETURN v_shipment;
END;
$$;

REVOKE ALL ON FUNCTION public.create_logistics_shipment(text, jsonb)
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.create_logistics_shipment(text, jsonb)
TO service_role;
