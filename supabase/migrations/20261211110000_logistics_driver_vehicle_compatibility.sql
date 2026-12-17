
BEGIN;

-- Enforce driver/rider and vehicle compatibility for every assignment.
-- The existing assignment RPC and its transactional locking remain intact.

CREATE OR REPLACE FUNCTION public.enforce_logistics_driver_vehicle_compatibility()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_driver_type text;
  v_vehicle_type text;
BEGIN
  SELECT driver_type
  INTO v_driver_type
  FROM public.logistics_drivers
  WHERE id = NEW.driver_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Assignment driver does not exist.';
  END IF;

  SELECT vehicle_type
  INTO v_vehicle_type
  FROM public.logistics_vehicles
  WHERE id = NEW.vehicle_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Assignment vehicle does not exist.';
  END IF;

  IF v_driver_type = 'rider' AND v_vehicle_type <> 'motorcycle' THEN
    RAISE EXCEPTION
      'A rider can only be assigned to a motorcycle.';
  END IF;

  IF v_driver_type = 'driver'
     AND v_vehicle_type NOT IN ('car', 'van', 'truck', 'other') THEN
    RAISE EXCEPTION
      'A driver can only be assigned to a car, van, truck or other non-motorcycle vehicle.';
  END IF;

  IF v_driver_type NOT IN ('driver', 'rider') THEN
    RAISE EXCEPTION 'Invalid driver type for logistics assignment.';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS logistics_assignment_vehicle_compatibility
  ON public.logistics_assignments;

CREATE TRIGGER logistics_assignment_vehicle_compatibility
BEFORE INSERT OR UPDATE OF driver_id, vehicle_id
ON public.logistics_assignments
FOR EACH ROW
EXECUTE FUNCTION public.enforce_logistics_driver_vehicle_compatibility();

COMMIT;
