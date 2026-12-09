-- ============================================================
-- SPAAZR LOGISTICS
-- Enforce shipment location integrity against accepted quotes.
--
-- Deferred constraint triggers validate at transaction commit,
-- after shipment and location changes have been completed.
--
-- Location moves validate BOTH the previous and new shipment.
-- ============================================================

CREATE OR REPLACE FUNCTION public.enforce_logistics_shipment_quote_location_integrity()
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

  v_pickup_zone_id uuid;
  v_destination_zone_id uuid;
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

    -- Retrieve each location's delivery zone.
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

    -- Ensure the actual locations match the accepted quote.
    IF v_pickup_zone_id IS DISTINCT FROM v_quote_origin_zone_id THEN
      RAISE EXCEPTION
        'Pickup zone does not match the accepted quote origin zone';
    END IF;

    IF v_destination_zone_id IS DISTINCT FROM v_quote_destination_zone_id THEN
      RAISE EXCEPTION
        'Destination zone does not match the accepted quote destination zone';
    END IF;
  END LOOP;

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

-- Restrict direct function execution to trusted server operations.
REVOKE ALL
ON FUNCTION public.enforce_logistics_shipment_quote_location_integrity()
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE
ON FUNCTION public.enforce_logistics_shipment_quote_location_integrity()
TO service_role;

COMMENT ON FUNCTION public.enforce_logistics_shipment_quote_location_integrity()
IS 'Ensures shipment pickup and destination locations exactly match the zones used by the accepted logistics quote, including validation of both shipments when a location is moved.';
