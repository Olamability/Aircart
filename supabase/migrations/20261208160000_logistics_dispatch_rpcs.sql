
BEGIN;

-- ============================================================
-- Spaazr Logistics: Transactional Dispatch RPCs
--
-- All calls are made by trusted server-side service-role code.
-- Clerk authorization is enforced by the API before invocation.
--
-- Shared lock order:
--   shipment -> driver(s) -> vehicle(s) -> assignment -> dispatch
--
-- This reduces deadlock risk between assignment creation,
-- driver responses, cancellation and reassignment.
-- ============================================================


-- ============================================================
-- 1. CREATE AND RESERVE AN ASSIGNMENT
-- ============================================================

CREATE OR REPLACE FUNCTION public.create_logistics_assignment(
  p_actor_id text,
  p_shipment_id uuid,
  p_driver_id uuid,
  p_vehicle_id uuid,
  p_priority text DEFAULT 'normal',
  p_notes text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_shipment public.logistics_shipments%ROWTYPE;
  v_driver public.logistics_drivers%ROWTYPE;
  v_vehicle public.logistics_vehicles%ROWTYPE;
  v_dispatch public.logistics_dispatches%ROWTYPE;
  v_assignment public.logistics_assignments%ROWTYPE;

  v_pickup_zone uuid;
  v_destination_zone uuid;
  v_package_count integer;
  v_missing_weights boolean;
  v_total_weight numeric;
  v_missing_dimensions boolean;
  v_total_volume numeric;
BEGIN
  IF p_actor_id IS NULL OR char_length(btrim(p_actor_id)) = 0 THEN
    RAISE EXCEPTION 'Actor ID is required.';
  END IF;

  IF p_shipment_id IS NULL
     OR p_driver_id IS NULL
     OR p_vehicle_id IS NULL THEN
    RAISE EXCEPTION 'Shipment, driver and vehicle are required.';
  END IF;

  IF p_priority IS NULL
     OR p_priority NOT IN ('low', 'normal', 'high', 'urgent') THEN
    RAISE EXCEPTION 'Invalid dispatch priority.';
  END IF;

  -- Lock order: shipment first.
  SELECT *
  INTO v_shipment
  FROM public.logistics_shipments
  WHERE id = p_shipment_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Shipment not found.';
  END IF;

  IF v_shipment.status <> 'awaiting_assignment'
     OR v_shipment.payment_status <> 'paid' THEN
    RAISE EXCEPTION
      'Shipment must be paid and awaiting assignment.';
  END IF;

  -- Then driver.
  SELECT *
  INTO v_driver
  FROM public.logistics_drivers
  WHERE id = p_driver_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Driver not found.';
  END IF;

  IF v_driver.employment_status <> 'active'
     OR v_driver.verification_status <> 'verified'
     OR v_driver.availability_status <> 'available' THEN
    RAISE EXCEPTION 'Driver is not eligible for assignment.';
  END IF;

  -- Then vehicle.
  SELECT *
  INTO v_vehicle
  FROM public.logistics_vehicles
  WHERE id = p_vehicle_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Vehicle not found.';
  END IF;

  IF v_vehicle.status <> 'active'
     OR v_vehicle.verification_status <> 'verified'
     OR v_vehicle.availability_status <> 'available' THEN
    RAISE EXCEPTION 'Vehicle is not eligible for assignment.';
  END IF;

  IF v_vehicle.capacity_kg IS NULL THEN
    RAISE EXCEPTION 'Vehicle weight capacity must be configured.';
  END IF;

  -- Validate pickup and destination zones.
  SELECT zone_id
  INTO v_pickup_zone
  FROM public.logistics_shipment_locations
  WHERE shipment_id = p_shipment_id
    AND location_type = 'pickup';

  SELECT zone_id
  INTO v_destination_zone
  FROM public.logistics_shipment_locations
  WHERE shipment_id = p_shipment_id
    AND location_type = 'destination';

  IF v_pickup_zone IS NULL OR v_destination_zone IS NULL THEN
    RAISE EXCEPTION
      'Shipment pickup and destination zones are required.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.logistics_delivery_zones
    WHERE id = v_pickup_zone
      AND status = 'active'
  ) OR NOT EXISTS (
    SELECT 1
    FROM public.logistics_delivery_zones
    WHERE id = v_destination_zone
      AND status = 'active'
  ) THEN
    RAISE EXCEPTION 'Shipment contains an inactive delivery zone.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.logistics_driver_zones
    WHERE driver_id = p_driver_id
      AND zone_id = v_pickup_zone
  ) OR NOT EXISTS (
    SELECT 1
    FROM public.logistics_driver_zones
    WHERE driver_id = p_driver_id
      AND zone_id = v_destination_zone
  ) THEN
    RAISE EXCEPTION 'Driver does not cover both shipment zones.';
  END IF;

  -- Validate package weights and dimensions.
  SELECT
    count(*)::integer,
    COALESCE(bool_or(weight_kg IS NULL), true),
    COALESCE(sum(weight_kg * quantity), 0),
    COALESCE(
      bool_or(
        length_cm IS NULL
        OR width_cm IS NULL
        OR height_cm IS NULL
      ),
      true
    ),
    COALESCE(
      sum(length_cm * width_cm * height_cm * quantity),
      0
    )
  INTO
    v_package_count,
    v_missing_weights,
    v_total_weight,
    v_missing_dimensions,
    v_total_volume
  FROM public.logistics_shipment_packages
  WHERE shipment_id = p_shipment_id;

  IF v_package_count = 0 THEN
    RAISE EXCEPTION 'Shipment must contain at least one package.';
  END IF;

  IF v_missing_weights THEN
    RAISE EXCEPTION 'All package weights must be provided.';
  END IF;

  IF v_total_weight > v_vehicle.capacity_kg THEN
    RAISE EXCEPTION 'Shipment exceeds vehicle weight capacity.';
  END IF;

  IF v_vehicle.capacity_volume_cm3 IS NOT NULL THEN
    IF v_missing_dimensions THEN
      RAISE EXCEPTION
        'Package dimensions are required for this vehicle.';
    END IF;

    IF v_total_volume > v_vehicle.capacity_volume_cm3 THEN
      RAISE EXCEPTION 'Shipment exceeds vehicle volume capacity.';
    END IF;
  END IF;

  -- Find an existing dispatch or create one.
  SELECT *
  INTO v_dispatch
  FROM public.logistics_dispatches
  WHERE shipment_id = p_shipment_id
    AND status IN ('open', 'reassignment_required')
  FOR UPDATE;

  IF NOT FOUND THEN
    INSERT INTO public.logistics_dispatches (
      shipment_id,
      status,
      priority,
      created_by_clerk_user_id,
      updated_by_clerk_user_id,
      notes
    )
    VALUES (
      p_shipment_id,
      'open',
      p_priority,
      p_actor_id,
      p_actor_id,
      p_notes
    )
    RETURNING * INTO v_dispatch;
  ELSE
    UPDATE public.logistics_dispatches
    SET priority = p_priority,
        updated_by_clerk_user_id = p_actor_id,
        notes = COALESCE(p_notes, notes)
    WHERE id = v_dispatch.id
    RETURNING * INTO v_dispatch;
  END IF;

  -- Create assignment history.
  INSERT INTO public.logistics_assignments (
    dispatch_id,
    shipment_id,
    driver_id,
    vehicle_id,
    status,
    assigned_by_clerk_user_id,
    driver_snapshot,
    vehicle_snapshot
  )
  VALUES (
    v_dispatch.id,
    p_shipment_id,
    p_driver_id,
    p_vehicle_id,
    'offered',
    p_actor_id,
    jsonb_build_object(
      'clerk_user_id', v_driver.clerk_user_id,
      'first_name', v_driver.first_name,
      'last_name', v_driver.last_name,
      'phone', v_driver.phone,
      'driver_type', v_driver.driver_type
    ),
    jsonb_build_object(
      'registration_number', v_vehicle.registration_number,
      'vehicle_type', v_vehicle.vehicle_type,
      'make', v_vehicle.make,
      'model', v_vehicle.model,
      'manufacture_year', v_vehicle.manufacture_year,
      'capacity_kg', v_vehicle.capacity_kg,
      'capacity_volume_cm3', v_vehicle.capacity_volume_cm3
    )
  )
  RETURNING * INTO v_assignment;

  -- Reserve both resources immediately.
  UPDATE public.logistics_drivers
  SET availability_status = 'busy'
  WHERE id = p_driver_id;

  UPDATE public.logistics_vehicles
  SET availability_status = 'assigned'
  WHERE id = p_vehicle_id;

  UPDATE public.logistics_shipments
  SET status = 'assigned'
  WHERE id = p_shipment_id;

  UPDATE public.logistics_dispatches
  SET status = 'assigned',
      updated_by_clerk_user_id = p_actor_id
  WHERE id = v_dispatch.id;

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
    p_actor_id,
    'assignment.created',
    'logistics_assignment',
    v_assignment.id,
    jsonb_build_object(
      'shipment_id', p_shipment_id,
      'driver_id', p_driver_id,
      'vehicle_id', p_vehicle_id,
      'status', 'offered'
    ),
    jsonb_build_object(
      'dispatch_id', v_dispatch.id,
      'priority', p_priority
    )
  );

  RETURN jsonb_build_object(
    'success', true,
    'dispatch_id', v_dispatch.id,
    'assignment_id', v_assignment.id,
    'status', v_assignment.status
  );
END;
$$;


-- ============================================================
-- 2. DRIVER ACCEPTANCE OR DECLINE
-- ============================================================

CREATE OR REPLACE FUNCTION public.respond_to_logistics_assignment(
  p_driver_clerk_user_id text,
  p_assignment_id uuid,
  p_response text,
  p_decline_reason text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_assignment public.logistics_assignments%ROWTYPE;
  v_driver public.logistics_drivers%ROWTYPE;
  v_vehicle public.logistics_vehicles%ROWTYPE;
  v_shipment public.logistics_shipments%ROWTYPE;

  v_shipment_id uuid;
  v_driver_id uuid;
  v_vehicle_id uuid;
BEGIN
  IF p_driver_clerk_user_id IS NULL
     OR char_length(btrim(p_driver_clerk_user_id)) = 0 THEN
    RAISE EXCEPTION 'Driver identity is required.';
  END IF;

  IF p_assignment_id IS NULL THEN
    RAISE EXCEPTION 'Assignment ID is required.';
  END IF;

  IF p_response IS NULL
     OR p_response NOT IN ('accept', 'decline') THEN
    RAISE EXCEPTION 'Response must be accept or decline.';
  END IF;

  -- Initial non-locking lookup to discover the lock targets.
  SELECT shipment_id, driver_id, vehicle_id
  INTO v_shipment_id, v_driver_id, v_vehicle_id
  FROM public.logistics_assignments
  WHERE id = p_assignment_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Assignment not found.';
  END IF;

  -- Lock shipment first.
  SELECT *
  INTO v_shipment
  FROM public.logistics_shipments
  WHERE id = v_shipment_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Shipment not found.';
  END IF;

  -- Then driver.
  SELECT *
  INTO v_driver
  FROM public.logistics_drivers
  WHERE id = v_driver_id
  FOR UPDATE;

  IF NOT FOUND
     OR v_driver.clerk_user_id <> p_driver_clerk_user_id THEN
    RAISE EXCEPTION 'You are not authorized for this assignment.';
  END IF;

  -- Then vehicle.
  SELECT *
  INTO v_vehicle
  FROM public.logistics_vehicles
  WHERE id = v_vehicle_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Assigned vehicle not found.';
  END IF;

  -- Finally lock and revalidate the assignment.
  SELECT *
  INTO v_assignment
  FROM public.logistics_assignments
  WHERE id = p_assignment_id
  FOR UPDATE;

  IF NOT FOUND
     OR v_assignment.status <> 'offered'
     OR v_assignment.shipment_id <> v_shipment_id
     OR v_assignment.driver_id <> v_driver_id
     OR v_assignment.vehicle_id <> v_vehicle_id THEN
    RAISE EXCEPTION 'Active offered assignment not found.';
  END IF;

  IF v_shipment.status <> 'assigned' THEN
    RAISE EXCEPTION
      'Shipment is no longer awaiting driver response.';
  END IF;

  IF p_response = 'accept' THEN

    -- Do not allow acceptance if eligibility changed after dispatch.
    IF v_driver.employment_status <> 'active'
       OR v_driver.verification_status <> 'verified'
       OR v_driver.availability_status <> 'busy' THEN
      RAISE EXCEPTION 'Driver is no longer eligible to accept.';
    END IF;

    IF v_vehicle.status <> 'active'
       OR v_vehicle.verification_status <> 'verified'
       OR v_vehicle.availability_status <> 'assigned' THEN
      RAISE EXCEPTION 'Assigned vehicle is no longer eligible.';
    END IF;

    UPDATE public.logistics_assignments
    SET status = 'acknowledged',
        responded_at = now()
    WHERE id = p_assignment_id;

    UPDATE public.logistics_shipments
    SET status = 'accepted'
    WHERE id = v_shipment_id;

  ELSE

    IF p_decline_reason IS NULL
       OR char_length(btrim(p_decline_reason)) < 3 THEN
      RAISE EXCEPTION 'A decline reason is required.';
    END IF;

    UPDATE public.logistics_assignments
    SET status = 'declined',
        responded_at = now(),
        decline_reason = p_decline_reason
    WHERE id = p_assignment_id;

    -- Never make an ineligible driver available.
    UPDATE public.logistics_drivers
    SET availability_status = CASE
      WHEN employment_status = 'active'
       AND verification_status = 'verified'
        THEN 'available'
      ELSE 'unavailable'
    END
    WHERE id = v_driver_id
      AND availability_status = 'busy';

    -- Never make an inactive or unverified vehicle available.
    UPDATE public.logistics_vehicles
    SET availability_status = CASE
      WHEN status = 'active'
       AND verification_status = 'verified'
        THEN 'available'
      ELSE 'unavailable'
    END
    WHERE id = v_vehicle_id
      AND availability_status = 'assigned';

    UPDATE public.logistics_shipments
    SET status = 'awaiting_assignment'
    WHERE id = v_shipment_id
      AND status = 'assigned';

    UPDATE public.logistics_dispatches
    SET status = 'reassignment_required'
    WHERE id = v_assignment.dispatch_id;

  END IF;

  INSERT INTO public.logistics_audit_logs (
    actor_type,
    actor_clerk_user_id,
    action,
    entity_type,
    entity_id,
    previous_data,
    new_data
  )
  VALUES (
    'driver',
    p_driver_clerk_user_id,
    CASE
      WHEN p_response = 'accept'
        THEN 'assignment.acknowledged'
      ELSE 'assignment.declined'
    END,
    'logistics_assignment',
    p_assignment_id,
    jsonb_build_object('status', 'offered'),
    jsonb_build_object(
      'status',
      CASE
        WHEN p_response = 'accept' THEN 'acknowledged'
        ELSE 'declined'
      END,
      'decline_reason', p_decline_reason
    )
  );

  RETURN jsonb_build_object(
    'success', true,
    'assignment_id', p_assignment_id,
    'response', p_response
  );
END;
$$;


-- ============================================================
-- 3. CANCEL AN OFFERED OR ACKNOWLEDGED ASSIGNMENT
-- ============================================================

CREATE OR REPLACE FUNCTION public.cancel_logistics_assignment(
  p_actor_id text,
  p_assignment_id uuid,
  p_reason text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_assignment public.logistics_assignments%ROWTYPE;
  v_driver public.logistics_drivers%ROWTYPE;
  v_vehicle public.logistics_vehicles%ROWTYPE;
  v_shipment public.logistics_shipments%ROWTYPE;

  v_shipment_id uuid;
  v_driver_id uuid;
  v_vehicle_id uuid;
BEGIN
  IF p_actor_id IS NULL
     OR char_length(btrim(p_actor_id)) = 0
     OR p_reason IS NULL
     OR char_length(btrim(p_reason)) < 3 THEN
    RAISE EXCEPTION
      'Actor ID and a valid cancellation reason are required.';
  END IF;

  IF p_assignment_id IS NULL THEN
    RAISE EXCEPTION 'Assignment ID is required.';
  END IF;

  -- Initial lookup only; acquire locks in the shared order below.
  SELECT shipment_id, driver_id, vehicle_id
  INTO v_shipment_id, v_driver_id, v_vehicle_id
  FROM public.logistics_assignments
  WHERE id = p_assignment_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Assignment not found.';
  END IF;

  -- Shipment first.
  SELECT *
  INTO v_shipment
  FROM public.logistics_shipments
  WHERE id = v_shipment_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Shipment not found.';
  END IF;

  -- Driver second.
  SELECT *
  INTO v_driver
  FROM public.logistics_drivers
  WHERE id = v_driver_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Assigned driver not found.';
  END IF;

  -- Vehicle third.
  SELECT *
  INTO v_vehicle
  FROM public.logistics_vehicles
  WHERE id = v_vehicle_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Assigned vehicle not found.';
  END IF;

  -- Assignment last.
  SELECT *
  INTO v_assignment
  FROM public.logistics_assignments
  WHERE id = p_assignment_id
  FOR UPDATE;

  IF NOT FOUND
     OR v_assignment.shipment_id <> v_shipment_id
     OR v_assignment.driver_id <> v_driver_id
     OR v_assignment.vehicle_id <> v_vehicle_id
     OR v_assignment.status NOT IN ('offered', 'acknowledged') THEN
    RAISE EXCEPTION 'Assignment cannot be cancelled.';
  END IF;

  IF v_shipment.status NOT IN ('assigned', 'accepted') THEN
    RAISE EXCEPTION
      'Shipment cannot be reassigned from its current state.';
  END IF;

  UPDATE public.logistics_assignments
  SET status = 'cancelled',
      cancellation_reason = p_reason
  WHERE id = p_assignment_id;

  -- Release only resources reserved by this assignment.
  -- Preserve unavailable/offline states and never release an
  -- in-use vehicle into the available pool.
  UPDATE public.logistics_drivers
  SET availability_status = CASE
    WHEN employment_status = 'active'
     AND verification_status = 'verified'
      THEN 'available'
    ELSE 'unavailable'
  END
  WHERE id = v_driver_id
    AND availability_status = 'busy';

  UPDATE public.logistics_vehicles
  SET availability_status = CASE
    WHEN status = 'active'
     AND verification_status = 'verified'
      THEN 'available'
    ELSE 'unavailable'
  END
  WHERE id = v_vehicle_id
    AND availability_status = 'assigned';

  UPDATE public.logistics_shipments
  SET status = 'awaiting_assignment'
  WHERE id = v_shipment_id;

  UPDATE public.logistics_dispatches
  SET status = 'reassignment_required',
      updated_by_clerk_user_id = p_actor_id
  WHERE id = v_assignment.dispatch_id;

  INSERT INTO public.logistics_audit_logs (
    actor_type,
    actor_clerk_user_id,
    action,
    entity_type,
    entity_id,
    previous_data,
    new_data
  )
  VALUES (
    'staff',
    p_actor_id,
    'assignment.cancelled',
    'logistics_assignment',
    p_assignment_id,
    jsonb_build_object('status', v_assignment.status),
    jsonb_build_object(
      'status', 'cancelled',
      'reason', p_reason
    )
  );

  RETURN jsonb_build_object(
    'success', true,
    'assignment_id', p_assignment_id,
    'status', 'cancelled'
  );
END;
$$;


-- ============================================================
-- 4. ATOMIC REASSIGNMENT
--
-- Cancels the previous assignment, releases its reservations,
-- and creates the replacement assignment in the SAME transaction.
--
-- If replacement validation or creation fails, PostgreSQL rolls
-- back the cancellation and all resource changes automatically.
-- ============================================================

CREATE OR REPLACE FUNCTION public.reassign_logistics_assignment(
  p_actor_id text,
  p_assignment_id uuid,
  p_new_driver_id uuid,
  p_new_vehicle_id uuid,
  p_reason text,
  p_priority text DEFAULT 'normal',
  p_notes text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_assignment public.logistics_assignments%ROWTYPE;
  v_shipment public.logistics_shipments%ROWTYPE;
  v_new_result jsonb;
  v_new_assignment_id uuid;

  v_shipment_id uuid;
  v_old_driver_id uuid;
  v_old_vehicle_id uuid;
BEGIN
  IF p_actor_id IS NULL
     OR char_length(btrim(p_actor_id)) = 0 THEN
    RAISE EXCEPTION 'Actor ID is required.';
  END IF;

  IF p_assignment_id IS NULL
     OR p_new_driver_id IS NULL
     OR p_new_vehicle_id IS NULL THEN
    RAISE EXCEPTION
      'Assignment, replacement driver and replacement vehicle are required.';
  END IF;

  IF p_reason IS NULL OR char_length(btrim(p_reason)) < 3 THEN
    RAISE EXCEPTION 'A valid reassignment reason is required.';
  END IF;

  IF p_priority IS NULL
     OR p_priority NOT IN ('low', 'normal', 'high', 'urgent') THEN
    RAISE EXCEPTION 'Invalid dispatch priority.';
  END IF;

  -- Initial lookup to discover all lock targets.
  SELECT shipment_id, driver_id, vehicle_id
  INTO v_shipment_id, v_old_driver_id, v_old_vehicle_id
  FROM public.logistics_assignments
  WHERE id = p_assignment_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Assignment not found.';
  END IF;

  -- Shipment first.
  SELECT *
  INTO v_shipment
  FROM public.logistics_shipments
  WHERE id = v_shipment_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Shipment not found.';
  END IF;

  -- Lock both drivers in deterministic ID order.
  PERFORM d.id
  FROM public.logistics_drivers AS d
  WHERE d.id IN (v_old_driver_id, p_new_driver_id)
  ORDER BY d.id
  FOR UPDATE;

  -- Lock both vehicles in deterministic ID order.
  PERFORM v.id
  FROM public.logistics_vehicles AS v
  WHERE v.id IN (v_old_vehicle_id, p_new_vehicle_id)
  ORDER BY v.id
  FOR UPDATE;

  -- Lock and revalidate the old assignment.
  SELECT *
  INTO v_assignment
  FROM public.logistics_assignments
  WHERE id = p_assignment_id
  FOR UPDATE;

  IF NOT FOUND
     OR v_assignment.shipment_id <> v_shipment_id
     OR v_assignment.driver_id <> v_old_driver_id
     OR v_assignment.vehicle_id <> v_old_vehicle_id
     OR v_assignment.status NOT IN ('offered', 'acknowledged') THEN
    RAISE EXCEPTION 'Assignment is no longer eligible for reassignment.';
  END IF;

  IF v_shipment.status NOT IN ('assigned', 'accepted') THEN
    RAISE EXCEPTION
      'Shipment cannot be reassigned from its current state.';
  END IF;

  -- Retire the previous assignment record.
  UPDATE public.logistics_assignments
  SET status = 'cancelled',
      cancellation_reason = 'Reassigned: ' || btrim(p_reason)
  WHERE id = p_assignment_id;

  -- Release the old driver's reservation safely.
  UPDATE public.logistics_drivers
  SET availability_status = CASE
    WHEN employment_status = 'active'
     AND verification_status = 'verified'
      THEN 'available'
    ELSE 'unavailable'
  END
  WHERE id = v_old_driver_id
    AND availability_status = 'busy';

  -- Release the old vehicle's reservation safely.
  UPDATE public.logistics_vehicles
  SET availability_status = CASE
    WHEN status = 'active'
     AND verification_status = 'verified'
      THEN 'available'
    ELSE 'unavailable'
  END
  WHERE id = v_old_vehicle_id
    AND availability_status = 'assigned';

  UPDATE public.logistics_shipments
  SET status = 'awaiting_assignment'
  WHERE id = v_shipment_id;

  UPDATE public.logistics_dispatches
  SET status = 'reassignment_required',
      updated_by_clerk_user_id = p_actor_id
  WHERE id = v_assignment.dispatch_id;

  -- Reuse the normal assignment validation and reservation logic.
  -- This call is part of the same database transaction.
  v_new_result := public.create_logistics_assignment(
    p_actor_id,
    v_shipment_id,
    p_new_driver_id,
    p_new_vehicle_id,
    p_priority,
    p_notes
  );

  v_new_assignment_id := (v_new_result ->> 'assignment_id')::uuid;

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
    p_actor_id,
    'assignment.reassigned',
    'logistics_assignment',
    v_new_assignment_id,
    jsonb_build_object(
      'previous_assignment_id', p_assignment_id,
      'previous_driver_id', v_old_driver_id,
      'previous_vehicle_id', v_old_vehicle_id
    ),
    jsonb_build_object(
      'assignment_id', v_new_assignment_id,
      'driver_id', p_new_driver_id,
      'vehicle_id', p_new_vehicle_id,
      'status', 'offered'
    ),
    jsonb_build_object(
      'shipment_id', v_shipment_id,
      'reason', p_reason
    )
  );

  RETURN jsonb_build_object(
    'success', true,
    'previous_assignment_id', p_assignment_id,
    'assignment_id', v_new_assignment_id,
    'dispatch_id', v_new_result ->> 'dispatch_id',
    'status', 'offered'
  );
END;
$$;


-- ============================================================
-- 5. RESTRICT EXECUTION TO TRUSTED SERVER-SIDE SERVICE ROLE
-- ============================================================

REVOKE ALL ON FUNCTION public.create_logistics_assignment(
  text, uuid, uuid, uuid, text, text
) FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.respond_to_logistics_assignment(
  text, uuid, text, text
) FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.cancel_logistics_assignment(
  text, uuid, text
) FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.reassign_logistics_assignment(
  text, uuid, uuid, uuid, text, text, text
) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.create_logistics_assignment(
  text, uuid, uuid, uuid, text, text
) TO service_role;

GRANT EXECUTE ON FUNCTION public.respond_to_logistics_assignment(
  text, uuid, text, text
) TO service_role;

GRANT EXECUTE ON FUNCTION public.cancel_logistics_assignment(
  text, uuid, text
) TO service_role;

GRANT EXECUTE ON FUNCTION public.reassign_logistics_assignment(
  text, uuid, uuid, uuid, text, text, text
) TO service_role;

COMMIT;
