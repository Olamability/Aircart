
-- ============================================================
-- SPAAZR LOGISTICS
-- Verified location snapshots and shipment address integrity.
--
-- 1. Immutable pickup/destination snapshots per quote.
-- 2. Atomic database-backed location API rate limiting.
-- 3. Quote creation and snapshot insertion in one transaction.
-- 4. Restrict direct quote creation to the secure wrapper.
-- 5. Force shipment locations to use quote snapshots.
-- 6. Validate canonical addresses at transaction commit.
-- ============================================================


-- ============================================================
-- 1. IMMUTABLE QUOTE LOCATION SNAPSHOTS
-- ============================================================

CREATE TABLE IF NOT EXISTS public.logistics_quote_location_snapshots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),

  quote_id uuid NOT NULL
    REFERENCES public.logistics_quotes(id)
    ON DELETE RESTRICT,

  location_type text NOT NULL
    CHECK (location_type IN ('pickup', 'destination')),

  zone_id uuid NOT NULL
    REFERENCES public.logistics_delivery_zones(id)
    ON DELETE RESTRICT,

  place_id text,

  address_line_1 text NOT NULL,
  address_line_2 text,

  city text NOT NULL,
  state text NOT NULL,
  country text NOT NULL DEFAULT 'Nigeria',

  latitude numeric(10, 7) NOT NULL,
  longitude numeric(10, 7) NOT NULL,

  created_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT logistics_quote_location_snapshots_unique
    UNIQUE (quote_id, location_type),

  CONSTRAINT logistics_quote_location_snapshots_address_check
    CHECK (
      char_length(btrim(address_line_1)) BETWEEN 3 AND 240
      AND char_length(btrim(city)) BETWEEN 2 AND 120
      AND char_length(btrim(state)) BETWEEN 2 AND 100
      AND lower(btrim(country)) = 'nigeria'
      AND (
        address_line_2 IS NULL
        OR char_length(address_line_2) <= 240
      )
      AND (
        place_id IS NULL
        OR char_length(place_id) <= 255
      )
    ),

  CONSTRAINT logistics_quote_location_snapshots_coordinates_check
    CHECK (
      latitude BETWEEN -90 AND 90
      AND longitude BETWEEN -180 AND 180
    )
);

CREATE INDEX IF NOT EXISTS
  logistics_quote_location_snapshots_zone_idx
ON public.logistics_quote_location_snapshots(zone_id);


-- Prevent snapshots from being changed or removed after creation.

CREATE OR REPLACE FUNCTION
public.prevent_logistics_quote_location_snapshot_mutation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION
    'Verified logistics quote location snapshots are immutable';
END;
$$;

DROP TRIGGER IF EXISTS
  logistics_quote_location_snapshot_immutable
ON public.logistics_quote_location_snapshots;

CREATE TRIGGER logistics_quote_location_snapshot_immutable
BEFORE UPDATE OR DELETE
ON public.logistics_quote_location_snapshots
FOR EACH ROW
EXECUTE FUNCTION
  public.prevent_logistics_quote_location_snapshot_mutation();


-- Only trusted SECURITY DEFINER functions may access snapshots.

REVOKE ALL
ON TABLE public.logistics_quote_location_snapshots
FROM PUBLIC, anon, authenticated, service_role;

REVOKE ALL
ON FUNCTION
  public.prevent_logistics_quote_location_snapshot_mutation()
FROM PUBLIC, anon, authenticated, service_role;


-- ============================================================
-- 2. ATOMIC LOCATION API RATE LIMITING
-- ============================================================

CREATE TABLE IF NOT EXISTS public.logistics_location_rate_limits (
  user_id text NOT NULL,
  endpoint text NOT NULL,

  window_started_at timestamptz NOT NULL DEFAULT now(),
  request_count integer NOT NULL DEFAULT 0,

  updated_at timestamptz NOT NULL DEFAULT now(),

  PRIMARY KEY (user_id, endpoint),

  CONSTRAINT logistics_location_rate_limits_endpoint_check
    CHECK (endpoint IN ('autocomplete', 'reverse_geocode', 'quote')),

  CONSTRAINT logistics_location_rate_limits_count_check
    CHECK (request_count >= 0)
);

REVOKE ALL
ON TABLE public.logistics_location_rate_limits
FROM PUBLIC, anon, authenticated, service_role;


CREATE OR REPLACE FUNCTION
public.consume_logistics_location_rate_limit(
  p_user_id text,
  p_endpoint text,
  p_limit integer,
  p_window_seconds integer
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_count integer;
  v_now timestamptz := clock_timestamp();
BEGIN
  IF p_user_id IS NULL OR btrim(p_user_id) = '' THEN
    RAISE EXCEPTION 'Authenticated user is required';
  END IF;

  IF p_endpoint NOT IN (
    'autocomplete',
    'reverse_geocode',
    'quote'
  ) THEN
    RAISE EXCEPTION 'Invalid logistics rate limit endpoint';
  END IF;

  IF p_limit IS NULL OR p_limit < 1
     OR p_window_seconds IS NULL OR p_window_seconds < 1 THEN
    RAISE EXCEPTION 'Invalid rate limit configuration';
  END IF;

  INSERT INTO public.logistics_location_rate_limits AS current_limit (
    user_id,
    endpoint,
    window_started_at,
    request_count,
    updated_at
  )
  VALUES (
    p_user_id,
    p_endpoint,
    v_now,
    1,
    v_now
  )
  ON CONFLICT (user_id, endpoint)
  DO UPDATE SET
    window_started_at =
      CASE
        WHEN current_limit.window_started_at
             + make_interval(secs => p_window_seconds)
             <= v_now
        THEN v_now
        ELSE current_limit.window_started_at
      END,

    request_count =
      CASE
        WHEN current_limit.window_started_at
             + make_interval(secs => p_window_seconds)
             <= v_now
        THEN 1
        ELSE current_limit.request_count + 1
      END,

    updated_at = v_now

  RETURNING request_count INTO v_count;

  RETURN v_count <= p_limit;
END;
$$;

REVOKE ALL
ON FUNCTION public.consume_logistics_location_rate_limit(
  text, text, integer, integer
)
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE
ON FUNCTION public.consume_logistics_location_rate_limit(
  text, text, integer, integer
)
TO service_role;


-- ============================================================
-- 3. SECURE QUOTE CREATION WITH VERIFIED LOCATION SNAPSHOTS
-- ============================================================

CREATE OR REPLACE FUNCTION
public.create_logistics_quote_with_locations(
  p_user_id text,
  p_owner_type text,
  p_business_id uuid,
  p_origin_zone_id uuid,
  p_destination_zone_id uuid,
  p_delivery_type text,
  p_distance_km numeric,
  p_weight_kg numeric,
  p_locations jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_quote jsonb;
  v_quote_id uuid;

  v_location_count integer;
  v_pickup_count integer;
  v_destination_count integer;

  v_pickup_zone_id uuid;
  v_destination_zone_id uuid;
BEGIN
  IF p_locations IS NULL
     OR jsonb_typeof(p_locations) <> 'array' THEN
    RAISE EXCEPTION 'Verified pickup and destination locations are required';
  END IF;

  SELECT
    COUNT(*)::integer,
    COUNT(*) FILTER (
      WHERE location_type = 'pickup'
    )::integer,
    COUNT(*) FILTER (
      WHERE location_type = 'destination'
    )::integer
  INTO
    v_location_count,
    v_pickup_count,
    v_destination_count
  FROM jsonb_to_recordset(p_locations) AS locations(
    location_type text
  );

  IF v_location_count <> 2
     OR v_pickup_count <> 1
     OR v_destination_count <> 1 THEN
    RAISE EXCEPTION
      'Exactly one pickup and one destination location are required';
  END IF;

  -- Validate the canonical location data before creating the quote.
  IF EXISTS (
    SELECT 1
    FROM jsonb_to_recordset(p_locations) AS locations(
      location_type text,
      zone_id uuid,
      place_id text,
      address_line_1 text,
      address_line_2 text,
      city text,
      state text,
      country text,
      latitude numeric,
      longitude numeric
    )
    WHERE
      location_type NOT IN ('pickup', 'destination')
      OR zone_id IS NULL
      OR address_line_1 IS NULL
      OR char_length(btrim(address_line_1)) NOT BETWEEN 3 AND 240
      OR city IS NULL
      OR char_length(btrim(city)) NOT BETWEEN 2 AND 120
      OR state IS NULL
      OR char_length(btrim(state)) NOT BETWEEN 2 AND 100
      OR country IS NULL
      OR lower(btrim(country)) <> 'nigeria'
      OR (
        address_line_2 IS NOT NULL
        AND char_length(address_line_2) > 240
      )
      OR (
        place_id IS NOT NULL
        AND char_length(place_id) > 255
      )
      OR latitude IS NULL
      OR longitude IS NULL
      OR latitude NOT BETWEEN -90 AND 90
      OR longitude NOT BETWEEN -180 AND 180
  ) THEN
    RAISE EXCEPTION 'One or more verified locations are invalid';
  END IF;

  SELECT zone_id
  INTO v_pickup_zone_id
  FROM jsonb_to_recordset(p_locations) AS locations(
    location_type text,
    zone_id uuid
  )
  WHERE location_type = 'pickup';

  SELECT zone_id
  INTO v_destination_zone_id
  FROM jsonb_to_recordset(p_locations) AS locations(
    location_type text,
    zone_id uuid
  )
  WHERE location_type = 'destination';

  IF v_pickup_zone_id IS DISTINCT FROM p_origin_zone_id THEN
    RAISE EXCEPTION 'Pickup location does not match quote origin zone';
  END IF;

  IF v_destination_zone_id IS DISTINCT FROM p_destination_zone_id THEN
    RAISE EXCEPTION
      'Destination location does not match quote destination zone';
  END IF;

  -- Existing quote function validates ownership, membership,
  -- active zones, delivery type, and pricing rules.
  v_quote := public.create_logistics_quote(
    p_user_id,
    p_owner_type,
    p_business_id,
    p_origin_zone_id,
    p_destination_zone_id,
    p_delivery_type,
    p_distance_km,
    p_weight_kg
  );

  v_quote_id := (v_quote ->> 'id')::uuid;

  IF v_quote_id IS NULL THEN
    RAISE EXCEPTION 'Quote creation did not return a valid quote ID';
  END IF;

  -- Insert both snapshots atomically with the quote.
  INSERT INTO public.logistics_quote_location_snapshots (
    quote_id,
    location_type,
    zone_id,
    place_id,
    address_line_1,
    address_line_2,
    city,
    state,
    country,
    latitude,
    longitude
  )
  SELECT
    v_quote_id,
    locations.location_type,
    locations.zone_id,
    locations.place_id,
    locations.address_line_1,
    locations.address_line_2,
    locations.city,
    locations.state,
    locations.country,
    locations.latitude,
    locations.longitude
  FROM jsonb_to_recordset(p_locations) AS locations(
    location_type text,
    zone_id uuid,
    place_id text,
    address_line_1 text,
    address_line_2 text,
    city text,
    state text,
    country text,
    latitude numeric,
    longitude numeric
  );

  RETURN v_quote;
END;
$$;


-- Prevent direct calls from bypassing snapshot creation.
-- The SECURITY DEFINER wrapper invokes the original function
-- under its owner privileges.

REVOKE ALL
ON FUNCTION public.create_logistics_quote(
  text, text, uuid, uuid, uuid, text, numeric, numeric
)
FROM PUBLIC, anon, authenticated, service_role;

REVOKE ALL
ON FUNCTION public.create_logistics_quote_with_locations(
  text, text, uuid, uuid, uuid, text, numeric, numeric, jsonb
)
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE
ON FUNCTION public.create_logistics_quote_with_locations(
  text, text, uuid, uuid, uuid, text, numeric, numeric, jsonb
)
TO service_role;


-- ============================================================
-- 4. FORCE SHIPMENT LOCATIONS TO USE QUOTE SNAPSHOTS
-- ============================================================

CREATE OR REPLACE FUNCTION
public.apply_logistics_quote_location_snapshot()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_quote_id uuid;
  v_snapshot public.logistics_quote_location_snapshots%ROWTYPE;
BEGIN
  SELECT quote_id
  INTO v_quote_id
  FROM public.logistics_shipments
  WHERE id = NEW.shipment_id;

  IF v_quote_id IS NULL THEN
    RAISE EXCEPTION 'Shipment must reference a valid quote';
  END IF;

  SELECT *
  INTO v_snapshot
  FROM public.logistics_quote_location_snapshots
  WHERE quote_id = v_quote_id
    AND location_type = NEW.location_type;

  IF NOT FOUND THEN
    RAISE EXCEPTION
      'Verified location snapshot is missing for this shipment quote';
  END IF;

  -- Never trust client-supplied canonical address fields.
  -- Preserve only supplemental landmark and postal code.
  NEW.zone_id := v_snapshot.zone_id;
  NEW.address_line_1 := v_snapshot.address_line_1;
  NEW.address_line_2 := v_snapshot.address_line_2;
  NEW.city := v_snapshot.city;
  NEW.state := v_snapshot.state;
  NEW.country := v_snapshot.country;
  NEW.latitude := v_snapshot.latitude;
  NEW.longitude := v_snapshot.longitude;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS
  logistics_shipment_location_apply_quote_snapshot
ON public.logistics_shipment_locations;

CREATE TRIGGER logistics_shipment_location_apply_quote_snapshot
BEFORE INSERT OR UPDATE
ON public.logistics_shipment_locations
FOR EACH ROW
EXECUTE FUNCTION
  public.apply_logistics_quote_location_snapshot();

REVOKE ALL
ON FUNCTION public.apply_logistics_quote_location_snapshot()
FROM PUBLIC, anon, authenticated, service_role;


-- ============================================================
-- 5. STRENGTHEN DEFERRED SHIPMENT LOCATION INTEGRITY
-- ============================================================

CREATE OR REPLACE FUNCTION
public.enforce_logistics_shipment_quote_location_integrity()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_shipment_ids uuid[];
  v_shipment_id uuid;

  v_quote_id uuid;
  v_quote_origin_zone_id uuid;
  v_quote_destination_zone_id uuid;

  v_location_count integer;
  v_pickup_count integer;
  v_destination_count integer;

  v_snapshot_count integer;

  v_pickup_location public.logistics_shipment_locations%ROWTYPE;
  v_destination_location public.logistics_shipment_locations%ROWTYPE;

  v_pickup_snapshot public.logistics_quote_location_snapshots%ROWTYPE;
  v_destination_snapshot public.logistics_quote_location_snapshots%ROWTYPE;
BEGIN
  -- Identify every shipment affected by this operation.
  IF TG_TABLE_NAME = 'logistics_shipments' THEN
    v_shipment_ids := ARRAY[NEW.id];

  ELSIF TG_OP = 'INSERT' THEN
    v_shipment_ids := ARRAY[NEW.shipment_id];

  ELSIF TG_OP = 'DELETE' THEN
    v_shipment_ids := ARRAY[OLD.shipment_id];

  ELSE
    -- An update can affect both the previous and new shipment.
    v_shipment_ids := ARRAY[
      OLD.shipment_id,
      NEW.shipment_id
    ];
  END IF;

  -- Validate every affected shipment against its final
  -- transaction state.
  FOR v_shipment_id IN
    SELECT DISTINCT affected.shipment_id
    FROM unnest(v_shipment_ids) AS affected(shipment_id)
    WHERE affected.shipment_id IS NOT NULL
  LOOP
    -- Cascading location deletion may leave no shipment to validate.
    IF NOT EXISTS (
      SELECT 1
      FROM public.logistics_shipments
      WHERE id = v_shipment_id
    ) THEN
      CONTINUE;
    END IF;

    -- Retrieve the shipment's quote and original pricing zones.
    SELECT
      s.quote_id,
      q.origin_zone_id,
      q.destination_zone_id
    INTO
      v_quote_id,
      v_quote_origin_zone_id,
      v_quote_destination_zone_id
    FROM public.logistics_shipments AS s
    LEFT JOIN public.logistics_quotes AS q
      ON q.id = s.quote_id
    WHERE s.id = v_shipment_id;

    IF NOT FOUND OR v_quote_id IS NULL
       OR v_quote_origin_zone_id IS NULL
       OR v_quote_destination_zone_id IS NULL THEN
      RAISE EXCEPTION
        'Shipment must reference a valid logistics quote with valid pricing zones';
    END IF;

    -- Both immutable quote snapshots must exist.
    SELECT COUNT(*)::integer
    INTO v_snapshot_count
    FROM public.logistics_quote_location_snapshots
    WHERE quote_id = v_quote_id;

    IF v_snapshot_count <> 2 THEN
      RAISE EXCEPTION
        'Shipment quote must have exactly two verified location snapshots';
    END IF;

    -- Exactly one pickup and one destination are required.
    SELECT
      COUNT(*)::integer,
      COUNT(*) FILTER (
        WHERE location_type = 'pickup'
      )::integer,
      COUNT(*) FILTER (
        WHERE location_type = 'destination'
      )::integer
    INTO
      v_location_count,
      v_pickup_count,
      v_destination_count
    FROM public.logistics_shipment_locations
    WHERE shipment_id = v_shipment_id;

    IF v_location_count <> 2
       OR v_pickup_count <> 1
       OR v_destination_count <> 1 THEN
      RAISE EXCEPTION
        'Shipment must have exactly one pickup and one destination location';
    END IF;

    SELECT *
    INTO v_pickup_location
    FROM public.logistics_shipment_locations
    WHERE shipment_id = v_shipment_id
      AND location_type = 'pickup';

    SELECT *
    INTO v_destination_location
    FROM public.logistics_shipment_locations
    WHERE shipment_id = v_shipment_id
      AND location_type = 'destination';

    SELECT *
    INTO v_pickup_snapshot
    FROM public.logistics_quote_location_snapshots
    WHERE quote_id = v_quote_id
      AND location_type = 'pickup';

    SELECT *
    INTO v_destination_snapshot
    FROM public.logistics_quote_location_snapshots
    WHERE quote_id = v_quote_id
      AND location_type = 'destination';

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Verified quote location snapshot is missing';
    END IF;

    -- Validate pickup against both the quote and its snapshot.
    IF v_pickup_location.zone_id
         IS DISTINCT FROM v_quote_origin_zone_id
       OR v_pickup_location.zone_id
         IS DISTINCT FROM v_pickup_snapshot.zone_id
       OR v_pickup_location.address_line_1
         IS DISTINCT FROM v_pickup_snapshot.address_line_1
       OR v_pickup_location.address_line_2
         IS DISTINCT FROM v_pickup_snapshot.address_line_2
       OR v_pickup_location.city
         IS DISTINCT FROM v_pickup_snapshot.city
       OR v_pickup_location.state
         IS DISTINCT FROM v_pickup_snapshot.state
       OR v_pickup_location.country
         IS DISTINCT FROM v_pickup_snapshot.country
       OR v_pickup_location.latitude
         IS DISTINCT FROM v_pickup_snapshot.latitude
       OR v_pickup_location.longitude
         IS DISTINCT FROM v_pickup_snapshot.longitude THEN
      RAISE EXCEPTION
        'Shipment pickup does not match its verified quote location snapshot';
    END IF;

    -- Validate destination against both the quote and its snapshot.
    IF v_destination_location.zone_id
         IS DISTINCT FROM v_quote_destination_zone_id
       OR v_destination_location.zone_id
         IS DISTINCT FROM v_destination_snapshot.zone_id
       OR v_destination_location.address_line_1
         IS DISTINCT FROM v_destination_snapshot.address_line_1
       OR v_destination_location.address_line_2
         IS DISTINCT FROM v_destination_snapshot.address_line_2
       OR v_destination_location.city
         IS DISTINCT FROM v_destination_snapshot.city
       OR v_destination_location.state
         IS DISTINCT FROM v_destination_snapshot.state
       OR v_destination_location.country
         IS DISTINCT FROM v_destination_snapshot.country
       OR v_destination_location.latitude
         IS DISTINCT FROM v_destination_snapshot.latitude
       OR v_destination_location.longitude
         IS DISTINCT FROM v_destination_snapshot.longitude THEN
      RAISE EXCEPTION
        'Shipment destination does not match its verified quote location snapshot';
    END IF;
  END LOOP;

  RETURN NULL;
END;
$$;

-- Existing constraint triggers remain attached to this function.
-- Recreate them defensively so this migration is self-contained.

DROP TRIGGER IF EXISTS
  logistics_shipment_quote_integrity_check
ON public.logistics_shipments;

DROP TRIGGER IF EXISTS
  logistics_location_quote_integrity_check
ON public.logistics_shipment_locations;

CREATE CONSTRAINT TRIGGER logistics_shipment_quote_integrity_check
AFTER INSERT OR UPDATE
ON public.logistics_shipments
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW
EXECUTE FUNCTION
  public.enforce_logistics_shipment_quote_location_integrity();

CREATE CONSTRAINT TRIGGER logistics_location_quote_integrity_check
AFTER INSERT OR UPDATE OR DELETE
ON public.logistics_shipment_locations
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW
EXECUTE FUNCTION
  public.enforce_logistics_shipment_quote_location_integrity();

REVOKE ALL
ON FUNCTION
  public.enforce_logistics_shipment_quote_location_integrity()
FROM PUBLIC, anon, authenticated, service_role;

COMMENT ON FUNCTION
public.enforce_logistics_shipment_quote_location_integrity()
IS
'Validates shipment pickup and destination against immutable verified quote location snapshots and original quote zones, including both shipments when a location is moved.';


-- ============================================================
-- 6. FUNCTION PERMISSIONS
-- ============================================================

REVOKE ALL
ON FUNCTION public.create_logistics_quote_with_locations(
  text, text, uuid, uuid, uuid, text, numeric, numeric, jsonb
)
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE
ON FUNCTION public.create_logistics_quote_with_locations(
  text, text, uuid, uuid, uuid, text, numeric, numeric, jsonb
)
TO service_role;

-- ============================================================
-- END
-- ============================================================
