BEGIN;
-- ============================================================
-- SPAAZR LOGISTICS: QUOTE CREATION AND ACCEPTANCE
-- ============================================================
-- All pricing is calculated from trusted server-supplied route
-- distance and existing database pricing rules.
-- Only service_role may execute these functions.
-- ============================================================


-- ------------------------------------------------------------
-- 1. CREATE LOGISTICS QUOTE
-- ------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.create_logistics_quote(
  p_user_id text,
  p_owner_type text,
  p_business_id uuid,
  p_origin_zone_id uuid,
  p_destination_zone_id uuid,
  p_delivery_type text,
  p_distance_km numeric,
  p_weight_kg numeric
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_rule record;
  v_quote_id uuid;
  v_quote_number text;
  v_base_fee numeric(12,2);
  v_distance_fee numeric(12,2);
  v_weight_fee numeric(12,2);
  v_total_amount numeric(12,2);
  v_customer_id text;
  v_origin_zone record;
  v_destination_zone record;
  v_quote jsonb;
BEGIN
  IF p_user_id IS NULL OR btrim(p_user_id) = '' THEN
    RAISE EXCEPTION 'Authenticated user is required';
  END IF;

  IF p_owner_type IS NULL OR p_owner_type NOT IN ('customer', 'business') THEN
    RAISE EXCEPTION 'Invalid quote owner type';
  END IF;

  IF p_delivery_type IS NULL OR p_delivery_type NOT IN (
    'standard', 'express', 'scheduled', 'intercity'
  ) THEN
    RAISE EXCEPTION 'Invalid delivery type';
  END IF;

  IF p_distance_km IS NULL OR p_distance_km <= 0 THEN
    RAISE EXCEPTION 'A valid route distance is required';
  END IF;

  IF p_weight_kg IS NULL OR p_weight_kg <= 0 THEN
    RAISE EXCEPTION 'A valid package weight is required';
  END IF;

  IF p_owner_type = 'customer' THEN
    IF p_business_id IS NOT NULL THEN
      RAISE EXCEPTION 'Customer quotes cannot have a business ID';
    END IF;

    v_customer_id := p_user_id;

  ELSE
    IF p_business_id IS NULL THEN
      RAISE EXCEPTION 'Business ID is required';
    END IF;

    PERFORM 1
    FROM public.logistics_businesses b
    JOIN public.logistics_business_members m
      ON m.business_id = b.id
    WHERE b.id = p_business_id
      AND b.status = 'active'
      AND m.clerk_user_id = p_user_id
      AND m.membership_role IN ('owner', 'admin')
      AND m.status = 'active';

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Active business owner or admin membership required';
    END IF;
  END IF;

  SELECT id, status
  INTO v_origin_zone
  FROM public.logistics_delivery_zones
  WHERE id = p_origin_zone_id;

  IF NOT FOUND OR v_origin_zone.status <> 'active' THEN
    RAISE EXCEPTION 'Origin delivery zone is unavailable';
  END IF;

  SELECT id, status
  INTO v_destination_zone
  FROM public.logistics_delivery_zones
  WHERE id = p_destination_zone_id;

  IF NOT FOUND OR v_destination_zone.status <> 'active' THEN
    RAISE EXCEPTION 'Destination delivery zone is unavailable';
  END IF;

  SELECT *
  INTO v_rule
  FROM public.logistics_pricing_rules
  WHERE origin_zone_id = p_origin_zone_id
    AND destination_zone_id = p_destination_zone_id
    AND delivery_type = p_delivery_type
    AND vehicle_type IS NULL
    AND is_active = true
    AND valid_from <= now()
    AND (valid_until IS NULL OR valid_until > now())
  ORDER BY priority ASC, created_at DESC, id ASC
  LIMIT 1
  FOR SHARE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'No active pricing rule exists for this route and delivery type';
  END IF;

  IF v_rule.currency <> 'NGN' THEN
    RAISE EXCEPTION 'Only NGN pricing is currently supported';
  END IF;

  v_base_fee := v_rule.base_fee;

  v_distance_fee := ROUND(
    p_distance_km * v_rule.per_km_fee,
    2
  );

  v_weight_fee := ROUND(
    p_weight_kg * v_rule.per_kg_fee,
    2
  );

  v_total_amount := GREATEST(
    v_rule.minimum_fee,
    v_base_fee + v_distance_fee + v_weight_fee
  );

  v_quote_id := gen_random_uuid();

  v_quote_number :=
    'SPZQ-' ||
    to_char(now() AT TIME ZONE 'UTC', 'YYYYMMDD') ||
    '-' ||
    upper(substr(replace(v_quote_id::text, '-', ''), 1, 8));

  INSERT INTO public.logistics_quotes (
    id,
    quote_number,
    owner_type,
    customer_clerk_user_id,
    business_id,
    submitted_by_clerk_user_id,
    origin_zone_id,
    destination_zone_id,
    delivery_type,
    currency,
    estimated_distance_km,
    estimated_weight_kg,
    base_fee,
    distance_fee,
    weight_fee,
    surcharge,
    discount,
    tax_amount,
    total_amount,
    status,
    valid_until
  )
  VALUES (
    v_quote_id,
    v_quote_number,
    p_owner_type,
    v_customer_id,
    p_business_id,
    p_user_id,
    p_origin_zone_id,
    p_destination_zone_id,
    p_delivery_type,
    v_rule.currency,
    ROUND(p_distance_km, 2),
    ROUND(p_weight_kg, 2),
    v_base_fee,
    v_distance_fee,
    v_weight_fee,
    0,
    0,
    0,
    v_total_amount,
    'issued',
    now() + interval '15 minutes'
  );

  SELECT to_jsonb(q)
  INTO v_quote
  FROM public.logistics_quotes q
  WHERE q.id = v_quote_id;

  RETURN v_quote;
END;
$$;


-- ------------------------------------------------------------
-- 2. ACCEPT LOGISTICS QUOTE
-- ------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.accept_logistics_quote(
  p_user_id text,
  p_quote_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_quote public.logistics_quotes%ROWTYPE;
BEGIN
  IF p_user_id IS NULL OR btrim(p_user_id) = '' THEN
    RAISE EXCEPTION 'Authenticated user is required';
  END IF;

  IF p_quote_id IS NULL THEN
    RAISE EXCEPTION 'Quote ID is required';
  END IF;

  SELECT *
  INTO v_quote
  FROM public.logistics_quotes
  WHERE id = p_quote_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Quote not found';
  END IF;

  -- Verify ownership before revealing or changing quote state.
  IF v_quote.owner_type = 'customer' THEN
    IF v_quote.customer_clerk_user_id IS DISTINCT FROM p_user_id THEN
      RAISE EXCEPTION 'Quote does not belong to this customer';
    END IF;

  ELSIF v_quote.owner_type = 'business' THEN
    IF v_quote.submitted_by_clerk_user_id IS DISTINCT FROM p_user_id THEN
      RAISE EXCEPTION 'Quote was not submitted by this business member';
    END IF;

    PERFORM 1
    FROM public.logistics_businesses b
    JOIN public.logistics_business_members m
      ON m.business_id = b.id
    WHERE b.id = v_quote.business_id
      AND b.status = 'active'
      AND m.clerk_user_id = p_user_id
      AND m.membership_role IN ('owner', 'admin')
      AND m.status = 'active';

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Active business owner or admin membership required';
    END IF;

  ELSE
    RAISE EXCEPTION 'Invalid quote ownership';
  END IF;

  -- Safe retry: return an already accepted quote to its owner.
  IF v_quote.status = 'accepted' THEN
    RETURN to_jsonb(v_quote);
  END IF;

  IF v_quote.status = 'expired' THEN
    RAISE EXCEPTION 'Quote has expired';
  END IF;

  IF v_quote.status <> 'issued' THEN
    RAISE EXCEPTION 'Only issued quotes can be accepted';
  END IF;

  -- Persist expiration instead of raising and rolling back.
  IF v_quote.valid_until <= now() THEN
    UPDATE public.logistics_quotes
    SET status = 'expired'
    WHERE id = p_quote_id
    RETURNING * INTO v_quote;

    RETURN to_jsonb(v_quote);
  END IF;

  UPDATE public.logistics_quotes
  SET
    status = 'accepted',
    payment_expires_at = now() + interval '24 hours'
  WHERE id = p_quote_id
    AND status = 'issued'
    AND valid_until > now()
  RETURNING * INTO v_quote;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Quote could not be accepted';
  END IF;

  RETURN to_jsonb(v_quote);
END;
$$;


-- ------------------------------------------------------------
-- 3. EXECUTION PERMISSIONS
-- ------------------------------------------------------------

REVOKE ALL ON FUNCTION public.create_logistics_quote(
  text, text, uuid, uuid, uuid, text, numeric, numeric
) FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.accept_logistics_quote(
  text, uuid
) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.create_logistics_quote(
  text, text, uuid, uuid, uuid, text, numeric, numeric
) TO service_role;

GRANT EXECUTE ON FUNCTION public.accept_logistics_quote(
  text, uuid
) TO service_role;

-- ------------------------------------------------------------
-- 4. VALIDATE SHIPMENTS AGAINST PAYMENT EXPIRY
-- ------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.validate_logistics_shipment_quote()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  quote_record record;
BEGIN
  IF NEW.quote_id IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT
    owner_type,
    customer_clerk_user_id,
    business_id,
    status,
    payment_expires_at
  INTO quote_record
  FROM public.logistics_quotes
  WHERE id = NEW.quote_id
  FOR SHARE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Logistics quote not found';
  END IF;

  IF quote_record.owner_type IS DISTINCT FROM NEW.owner_type
     OR quote_record.customer_clerk_user_id
        IS DISTINCT FROM NEW.customer_clerk_user_id
     OR quote_record.business_id
        IS DISTINCT FROM NEW.business_id THEN
    RAISE EXCEPTION 'Quote ownership does not match shipment ownership';
  END IF;

  IF quote_record.status IS DISTINCT FROM 'accepted'
     OR quote_record.payment_expires_at IS NULL
     OR quote_record.payment_expires_at <= now() THEN
    RAISE EXCEPTION 'Quote must be accepted and within its payment window';
  END IF;

  RETURN NEW;
END;
$$;
-- ------------------------------------------------------------
-- 5. UPDATE SHIPMENT CREATION TO USE PAYMENT EXPIRY
-- ------------------------------------------------------------

DO $$
DECLARE
  v_definition text;
  v_old_condition text := 'v_quote.valid_until <= now()';
  v_new_condition text :=
    'v_quote.payment_expires_at IS NULL OR v_quote.payment_expires_at <= now()';
  v_occurrences integer;
BEGIN
  SELECT pg_get_functiondef(
    'public.create_logistics_shipment(text, jsonb)'::regprocedure
  )
  INTO v_definition;

  IF v_definition IS NULL THEN
    RAISE EXCEPTION 'Shipment creation function was not found';
  END IF;

  v_occurrences := (
    length(v_definition)
    - length(replace(v_definition, v_old_condition, ''))
  ) / length(v_old_condition);

  IF v_occurrences <> 1 THEN
    RAISE EXCEPTION
      'Expected exactly one shipment quote expiry condition; found %',
      v_occurrences;
  END IF;

  v_definition := replace(
    v_definition,
    v_old_condition,
    v_new_condition
  );

  EXECUTE v_definition;
END;
$$;
COMMIT;
