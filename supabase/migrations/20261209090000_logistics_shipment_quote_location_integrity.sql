-- Spaazr Logistics:
-- Enforce shipment location integrity against its accepted quote.
--
-- Deferred constraint triggers run at transaction commit, after the
-- shipment and both locations have been inserted.
--
-- This preserves the existing shipment creation RPC and its permissions.

CREATE OR REPLACE FUNCTION public.enforce_logistics_shipment_quote_location_integrity()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_shipment_id uuid;
  v_quote_id uuid;
  v_quote_origin_zone_id uuid;
  v_quote_destination_zone_id uuid;

  v_location_count integer;
  v_pickup_count integer;
  v_destination_count integer;

  v_pickup_zone_id uuid;
  v_destination_zone_id uuid;
BEGIN
  -- Determine which shipment needs validation.
  IF TG_TABLE_NAME = 'logistics_shipments' THEN
    v_shipment_id := NEW.id;
  ELSE
    IF TG_OP = 'DELETE' THEN
      v_shipment_id := OLD.shipment_id;
    ELSE
      v_shipment_id := NEW.shipment_id;
    END IF;
  END IF;

  -- A shipment may have been deleted with cascading location deletion.
  IF NOT EXISTS (
    SELECT 1
    FROM public.logistics_shipments
    WHERE id = v_shipment_id
  ) THEN
    RETURN NULL;
  END IF;

  -- Retrieve the shipment's quote and its original pricing zones.
  SELECT
    s.quote_id,
    q.origin_zone_id,
    q.destination_zone_id
  INTO
    v_quote_id,
    v_quote_origin_zone_id,
    v_quote_destination_zone_id
  FROM public.logistics_shipments s
  JOIN public.logistics_quotes q
    ON q.id = s.quote_id
  WHERE s.id = v_shipment_id;

  IF NOT FOUND OR v_quote_id IS NULL THEN
    RAISE EXCEPTION
      'Shipment must reference a valid logistics quote';
  END IF;

  -- Count all locations and verify the two required roles.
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

  -- Retrieve the zone assigned to each location.
  SELECT zone_id
  INTO v_pickup_zone_id
  FROM public.logistics_shipment_locations
  WHERE shipment_id = v_shipment_id
    AND location_type = 'pickup';

  SELECT zone_id
  INTO v_destination_zone_id
  FROM public.logistics_shipment_locations
  WHERE shipment_id = v_shipment_id
    AND location_type = 'destination';

  IF v_pickup_zone_id IS NULL
     OR v_destination_zone_id IS NULL THEN
    RAISE EXCEPTION
      'Pickup and destination must both have valid delivery zones';
  END IF;

  -- Ensure shipment locations match the zones used to price the quote.
  IF v_pickup_zone_id IS DISTINCT FROM v_quote_origin_zone_id THEN
    RAISE EXCEPTION
      'Pickup zone does not match the accepted quote origin zone';
  END IF;

  IF v_destination_zone_id IS DISTINCT FROM v_quote_destination_zone_id THEN
    RAISE EXCEPTION
      'Destination zone does not match the accepted quote destination zone';
  END IF;

  RETURN NULL;
END;
$$;

-- Validate shipment creation and changes at transaction commit.
CREATE CONSTRAINT TRIGGER logistics_shipment_quote_integrity_check
AFTER INSERT OR UPDATE
ON public.logistics_shipments
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW
EXECUTE FUNCTION public.enforce_logistics_shipment_quote_location_integrity();

-- Validate location insertion, modification, and deletion at commit.
CREATE CONSTRAINT TRIGGER logistics_location_quote_integrity_check
AFTER INSERT OR UPDATE OR DELETE
ON public.logistics_shipment_locations
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW
EXECUTE FUNCTION public.enforce_logistics_shipment_quote_location_integrity();

-- Keep the validation function unavailable to ordinary API roles.
REVOKE ALL
ON FUNCTION public.enforce_logistics_shipment_quote_location_integrity()
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE
ON FUNCTION public.enforce_logistics_shipment_quote_location_integrity()
TO service_role;

COMMENT ON FUNCTION public.enforce_logistics_shipment_quote_location_integrity()
IS 'Ensures shipment pickup and destination locations exactly match the zones used by the accepted logistics quote.';
