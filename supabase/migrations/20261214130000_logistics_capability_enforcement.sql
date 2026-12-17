
-- Enforce independent driver/rider capabilities at assignment RPC boundaries.
-- Employment termination revokes the matching capability atomically.
-- Existing migrations are intentionally left unchanged.

BEGIN;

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
  v_capability public.platform_user_capabilities%ROWTYPE;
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

  IF v_driver.driver_type IS NULL
     OR v_driver.driver_type NOT IN ('driver', 'rider') THEN
    RAISE EXCEPTION 'Driver classification is invalid.';
  END IF;

  SELECT *
  INTO v_capability
  FROM public.platform_user_capabilities
  WHERE clerk_user_id = v_driver.clerk_user_id
    AND capability = v_driver.driver_type
  FOR UPDATE;

  IF NOT FOUND OR v_capability.status <> 'active' THEN
    RAISE EXCEPTION 'Driver does not have an active matching operational capability.';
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
  v_capability public.platform_user_capabilities%ROWTYPE;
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

  IF v_driver.driver_type IS NULL
     OR v_driver.driver_type NOT IN ('driver', 'rider') THEN
    RAISE EXCEPTION 'Driver classification is invalid.';
  END IF;

  SELECT *
  INTO v_capability
  FROM public.platform_user_capabilities
  WHERE clerk_user_id = v_driver.clerk_user_id
    AND capability = v_driver.driver_type
  FOR UPDATE;

  IF NOT FOUND OR v_capability.status <> 'active' THEN
    RAISE EXCEPTION 'An active matching operational capability is required.';
  END IF;

  IF v_driver.employment_status <> 'active'
     OR v_driver.verification_status <> 'verified' THEN
    RAISE EXCEPTION 'Driver is no longer eligible to respond.';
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

CREATE OR REPLACE FUNCTION public.manage_logistics_driver_status(
  p_actor_clerk_user_id text,
  p_driver_id uuid,
  p_action text,
  p_reason text DEFAULT NULL,
  p_request_id text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_driver public.logistics_drivers%ROWTYPE;
  v_capability public.platform_user_capabilities%ROWTYPE;
  v_capability_previous_status text;
  v_previous public.logistics_drivers%ROWTYPE;
  v_reason text;
  v_audit_action text;
BEGIN
  IF p_actor_clerk_user_id IS NULL
     OR char_length(btrim(p_actor_clerk_user_id)) = 0 THEN
    RAISE EXCEPTION 'A valid reviewing actor is required'
      USING ERRCODE = '22023';
  END IF;

  IF p_driver_id IS NULL THEN
    RAISE EXCEPTION 'A valid driver ID is required'
      USING ERRCODE = '22023';
  END IF;

  IF p_action IS NULL OR p_action NOT IN (
    'start_review',
    'approve_verification',
    'reject_verification',
    'activate_employment',
    'suspend_employment',
    'terminate_employment',
    'set_available',
    'set_unavailable'
  ) THEN
    RAISE EXCEPTION 'Invalid driver status action'
      USING ERRCODE = '22023';
  END IF;

  v_reason := NULLIF(btrim(p_reason), '');

  IF v_reason IS NOT NULL AND char_length(v_reason) > 1000 THEN
    RAISE EXCEPTION 'The reason cannot exceed 1000 characters'
      USING ERRCODE = '22023';
  END IF;

  IF p_action IN (
    'reject_verification',
    'suspend_employment',
    'terminate_employment'
  ) AND (
    v_reason IS NULL OR char_length(v_reason) < 10
  ) THEN
    RAISE EXCEPTION 'A reason of at least 10 characters is required'
      USING ERRCODE = '22023';
  END IF;

  SELECT *
  INTO v_driver
  FROM public.logistics_drivers
  WHERE id = p_driver_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Driver not found'
      USING ERRCODE = 'P0002';
  END IF;

  v_previous := v_driver;

  CASE p_action
    WHEN 'start_review' THEN
      IF v_driver.verification_status <> 'pending' THEN
        RAISE EXCEPTION 'Only pending drivers can enter verification review'
          USING ERRCODE = 'P0001';
      END IF;

      UPDATE public.logistics_drivers
      SET
        verification_status = 'in_review',
        verification_notes = NULL,
        verification_reviewed_by_clerk_user_id = NULL,
        verification_reviewed_at = NULL
      WHERE id = p_driver_id
      RETURNING * INTO v_driver;

      v_audit_action := 'DRIVER_VERIFICATION_REVIEW_STARTED';

    WHEN 'approve_verification' THEN
      IF v_driver.verification_status <> 'in_review' THEN
        RAISE EXCEPTION 'Only drivers under review can be approved'
          USING ERRCODE = 'P0001';
      END IF;

      UPDATE public.logistics_drivers
      SET
        verification_status = 'verified',
        verification_notes = v_reason,
        verification_reviewed_by_clerk_user_id = p_actor_clerk_user_id,
        verification_reviewed_at = now()
      WHERE id = p_driver_id
      RETURNING * INTO v_driver;

      v_audit_action := 'DRIVER_VERIFICATION_APPROVED';

    WHEN 'reject_verification' THEN
      IF v_driver.verification_status <> 'in_review' THEN
        RAISE EXCEPTION 'Only drivers under review can be rejected'
          USING ERRCODE = 'P0001';
      END IF;

      UPDATE public.logistics_drivers
      SET
        verification_status = 'rejected',
        verification_notes = v_reason,
        verification_reviewed_by_clerk_user_id = p_actor_clerk_user_id,
        verification_reviewed_at = now(),
        availability_status = 'unavailable'
      WHERE id = p_driver_id
      RETURNING * INTO v_driver;

      v_audit_action := 'DRIVER_VERIFICATION_REJECTED';

    WHEN 'activate_employment' THEN
      IF v_driver.verification_status <> 'verified' THEN
        RAISE EXCEPTION 'Driver verification must be approved before employment activation'
          USING ERRCODE = 'P0001';
      END IF;

      IF v_driver.employment_status NOT IN ('pending', 'suspended') THEN
        RAISE EXCEPTION 'Only pending or suspended employment can be activated'
          USING ERRCODE = 'P0001';
      END IF;

      UPDATE public.logistics_drivers
      SET
        employment_status = 'active',
        employment_notes = v_reason,
        employment_reviewed_by_clerk_user_id = p_actor_clerk_user_id,
        employment_reviewed_at = now(),
        availability_status = 'unavailable'
      WHERE id = p_driver_id
      RETURNING * INTO v_driver;

      v_audit_action := 'DRIVER_EMPLOYMENT_ACTIVATED';

    WHEN 'suspend_employment' THEN
      IF v_driver.employment_status <> 'active' THEN
        RAISE EXCEPTION 'Only active employment can be suspended'
          USING ERRCODE = 'P0001';
      END IF;

      UPDATE public.logistics_drivers
      SET
        employment_status = 'suspended',
        employment_notes = v_reason,
        employment_reviewed_by_clerk_user_id = p_actor_clerk_user_id,
        employment_reviewed_at = now(),
        availability_status = 'unavailable'
      WHERE id = p_driver_id
      RETURNING * INTO v_driver;

      v_audit_action := 'DRIVER_EMPLOYMENT_SUSPENDED';

    WHEN 'terminate_employment' THEN
      IF v_driver.employment_status = 'terminated' THEN
        RAISE EXCEPTION 'Employment is already terminated'
          USING ERRCODE = 'P0001';
      END IF;

      UPDATE public.logistics_drivers
      SET
        employment_status = 'terminated',
        employment_notes = v_reason,
        employment_reviewed_by_clerk_user_id = p_actor_clerk_user_id,
        employment_reviewed_at = now(),
        availability_status = 'unavailable'
      WHERE id = p_driver_id
      RETURNING * INTO v_driver;

      IF v_driver.driver_type IS NULL
         OR v_driver.driver_type NOT IN ('driver', 'rider') THEN
        RAISE EXCEPTION 'Driver classification is invalid'
          USING ERRCODE = 'P0001';
      END IF;

      SELECT *
      INTO v_capability
      FROM public.platform_user_capabilities
      WHERE clerk_user_id = v_driver.clerk_user_id
        AND capability = v_driver.driver_type
      FOR UPDATE;

      IF FOUND AND v_capability.status <> 'revoked' THEN
        v_capability_previous_status := v_capability.status;

        UPDATE public.platform_user_capabilities
        SET
          status = 'revoked',
          updated_by_clerk_user_id = p_actor_clerk_user_id,
          status_reason = COALESCE(v_reason, status_reason)
        WHERE id = v_capability.id
        RETURNING * INTO v_capability;

        INSERT INTO public.platform_capability_audit_logs (
          capability_record_id,
          target_clerk_user_id,
          capability,
          actor_clerk_user_id,
          actor_type,
          action,
          previous_status,
          new_status,
          reason,
          metadata
        )
        VALUES (
          v_capability.id,
          v_capability.clerk_user_id,
          v_capability.capability,
          NULL,
          'system',
          'CAPABILITY_REVOKED_BY_DRIVER_TERMINATION',
          v_capability_previous_status,
          'revoked',
          v_reason,
          jsonb_strip_nulls(
            jsonb_build_object(
              'driver_id', v_driver.id,
              'actor_clerk_user_id', p_actor_clerk_user_id,
              'request_id', p_request_id,
              'reason', v_reason,
              'source', 'manage_logistics_driver_status'
            )
          )
        );
      END IF;

      v_audit_action := 'DRIVER_EMPLOYMENT_TERMINATED';

    WHEN 'set_available' THEN
      IF v_driver.verification_status <> 'verified'
         OR v_driver.employment_status <> 'active' THEN
        RAISE EXCEPTION 'Only verified drivers with active employment can become available'
          USING ERRCODE = 'P0001';
      END IF;

      IF v_driver.availability_status = 'busy' THEN
        RAISE EXCEPTION 'A driver currently on an assignment cannot be manually made available'
          USING ERRCODE = 'P0001';
      END IF;

      UPDATE public.logistics_drivers
      SET availability_status = 'available'
      WHERE id = p_driver_id
      RETURNING * INTO v_driver;

      v_audit_action := 'DRIVER_MADE_AVAILABLE';

    WHEN 'set_unavailable' THEN
      UPDATE public.logistics_drivers
      SET availability_status = 'unavailable'
      WHERE id = p_driver_id
      RETURNING * INTO v_driver;

      v_audit_action := 'DRIVER_MADE_UNAVAILABLE';
  END CASE;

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
    v_audit_action,
    'logistics_driver',
    v_driver.id,
    to_jsonb(v_previous),
    to_jsonb(v_driver),
    jsonb_build_object(
      'source', 'logistics_driver_status_workflow',
      'action', p_action,
      'reason', v_reason
    ),
    p_request_id
  );

  RETURN jsonb_build_object(
    'driver', to_jsonb(v_driver)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.approve_platform_application_and_grant_capability(
  p_application_id uuid,
  p_actor_clerk_user_id text,
  p_actor_email text,
  p_actor_type text,
  p_linked_vendor_sanity_id text DEFAULT NULL,
  p_applicant_feedback text DEFAULT NULL,
  p_internal_notes text DEFAULT NULL,
  p_request_id text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_app public.platform_applications%ROWTYPE;
  v_cap public.platform_user_capabilities%ROWTYPE;
  v_existing_cap public.platform_user_capabilities%ROWTYPE;
  v_prev_status text;
  v_prev_cap_status text;
  v_feedback text;
  v_notes text;
  v_sanity_id text;
  v_was_already_approved boolean := false;
  v_driver public.logistics_drivers%ROWTYPE;
  v_zone_ids uuid[];
  v_zone_count integer;
  v_active_zone_count integer;
  v_first_name text;
  v_last_name text;
  v_phone text;
  v_emergency_contact_name text;
  v_emergency_contact_phone text;
  v_required_document_types text[];
  v_required_document_type text;
  v_matching_document_count integer;
BEGIN
  IF NULLIF(btrim(p_actor_clerk_user_id), '') IS NULL THEN
    RAISE EXCEPTION 'Reviewer Clerk user ID is required'
      USING ERRCODE = '22023';
  END IF;

  IF p_actor_type IS NULL OR p_actor_type NOT IN ('admin', 'super_admin') THEN
    RAISE EXCEPTION 'Invalid reviewer actor type'
      USING ERRCODE = '22023';
  END IF;

  SELECT *
  INTO v_app
  FROM public.platform_applications
  WHERE id = p_application_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Application not found' USING ERRCODE = 'P0002';
  END IF;

  -- Strictly block self-approval regardless of role.
  IF v_app.applicant_clerk_user_id = p_actor_clerk_user_id THEN
    RAISE EXCEPTION 'An applicant cannot approve their own application'
      USING ERRCODE = '42501';
  END IF;

  v_prev_status := v_app.status;
  v_feedback := NULLIF(btrim(p_applicant_feedback), '');
  v_notes := NULLIF(btrim(p_internal_notes), '');
  v_sanity_id := NULLIF(btrim(p_linked_vendor_sanity_id), '');

  -- Check eligible lifecycle states (allow idempotent reconciliation if already approved).
  IF v_app.status = 'approved' THEN
    v_was_already_approved := true;
  ELSIF v_app.status NOT IN ('submitted', 'under_review', 'resubmitted') THEN
    RAISE EXCEPTION 'Application in status "%" cannot be approved', v_app.status
      USING ERRCODE = '22023';
  END IF;

  IF v_app.application_type IN ('driver', 'rider') THEN
    v_required_document_types := CASE
      WHEN v_app.application_type = 'driver' THEN ARRAY[
        'government_id',
        'driver_license',
        'vehicle_registration',
        'proof_of_vehicle_ownership',
        'proof_of_address',
        'profile_photo'
      ]
      ELSE ARRAY[
        'government_id',
        'rider_permit',
        'vehicle_registration',
        'proof_of_vehicle_ownership',
        'proof_of_address',
        'profile_photo'
      ]
    END;

    -- Lock all attached documents to prevent concurrent replacement during approval.
    PERFORM id
    FROM public.platform_application_documents
    WHERE application_id = v_app.id
    ORDER BY id
    FOR UPDATE;

    IF EXISTS (
      SELECT 1
      FROM public.platform_application_documents
      WHERE application_id = v_app.id
        AND (
          applicant_clerk_user_id IS DISTINCT FROM v_app.applicant_clerk_user_id
          OR uploaded_by_clerk_user_id IS DISTINCT FROM v_app.applicant_clerk_user_id
          OR application_type IS DISTINCT FROM v_app.application_type
          OR document_type NOT IN (
            SELECT unnest(v_required_document_types)
            UNION
            SELECT 'other_supporting_document'
          )
        )
    ) THEN
      RAISE EXCEPTION 'Application contains an invalid or incorrectly owned supporting document'
        USING ERRCODE = '42501';
    END IF;

    FOREACH v_required_document_type IN ARRAY v_required_document_types LOOP
      SELECT count(*)
      INTO v_matching_document_count
      FROM public.platform_application_documents
      WHERE application_id = v_app.id
        AND document_type = v_required_document_type
        AND document_status IN ('uploaded', 'verified');

      IF v_matching_document_count <> 1 THEN
        RAISE EXCEPTION 'Required supporting document "%" must have exactly one uploaded or verified file',
          v_required_document_type
          USING ERRCODE = '22023';
      END IF;
    END LOOP;

    IF EXISTS (
      SELECT 1
      FROM public.platform_application_documents
      WHERE application_id = v_app.id
        AND document_status NOT IN ('uploaded', 'verified')
    ) THEN
      RAISE EXCEPTION 'All attached supporting documents must be uploaded and not rejected or superseded'
        USING ERRCODE = '22023';
    END IF;

    -- Verification is part of this transaction; any later failure rolls it back.
    UPDATE public.platform_application_documents
    SET document_status = 'verified'
    WHERE application_id = v_app.id
      AND document_status = 'uploaded';
  END IF;

  IF NOT v_was_already_approved THEN
    UPDATE public.platform_applications
    SET
      status = 'approved',
      linked_vendor_sanity_id = COALESCE(v_sanity_id, linked_vendor_sanity_id),
      applicant_feedback = COALESCE(v_feedback, applicant_feedback),
      internal_notes = COALESCE(v_notes, internal_notes),
      reviewed_by_clerk_user_id = p_actor_clerk_user_id,
      reviewed_by_email = p_actor_email,
      reviewed_at = now(),
      approved_at = now()
    WHERE id = v_app.id
    RETURNING * INTO v_app;

    INSERT INTO public.platform_application_audit_logs (
      application_id,
      actor_clerk_user_id,
      actor_type,
      action,
      previous_state,
      new_state,
      metadata,
      request_id
    )
    VALUES (
      v_app.id,
      p_actor_clerk_user_id,
      p_actor_type,
      'APPLICATION_APPROVED',
      v_prev_status,
      'approved',
      jsonb_strip_nulls(
        jsonb_build_object(
          'reviewer_email', p_actor_email,
          'linked_vendor_sanity_id', v_app.linked_vendor_sanity_id,
          'applicant_feedback', v_feedback
        )
      ),
      p_request_id
    );
  ELSIF v_sanity_id IS NOT NULL AND v_app.linked_vendor_sanity_id IS NULL THEN
    -- Idempotent linking repair if previous partial step missed linked_vendor_sanity_id.
    UPDATE public.platform_applications
    SET linked_vendor_sanity_id = v_sanity_id
    WHERE id = v_app.id
    RETURNING * INTO v_app;
  END IF;

  -- Provision the operational profile for approved driver/rider applicants.
  -- Capability approval does not verify the person or activate employment.
  IF v_app.application_type IN ('driver', 'rider') THEN
    v_first_name := NULLIF(btrim(v_app.submitted_data->>'firstName'), '');
    v_last_name := NULLIF(btrim(v_app.submitted_data->>'lastName'), '');
    v_phone := NULLIF(btrim(v_app.submitted_data->>'phone'), '');
    v_emergency_contact_name := NULLIF(btrim(v_app.submitted_data->>'emergencyContactName'), '');
    v_emergency_contact_phone := NULLIF(btrim(v_app.submitted_data->>'emergencyContactPhone'), '');

    IF v_first_name IS NULL OR char_length(v_first_name) > 100
       OR v_last_name IS NULL OR char_length(v_last_name) > 100 THEN
      RAISE EXCEPTION 'Approved Logistics application must contain valid first and last names'
        USING ERRCODE = '22023';
    END IF;

    IF v_phone IS NOT NULL AND char_length(v_phone) > 40 THEN
      RAISE EXCEPTION 'Applicant phone number is too long'
        USING ERRCODE = '22023';
    END IF;

    IF v_emergency_contact_name IS NOT NULL
       AND char_length(v_emergency_contact_name) > 100 THEN
      RAISE EXCEPTION 'Emergency contact name is too long'
        USING ERRCODE = '22023';
    END IF;

    IF v_emergency_contact_phone IS NOT NULL
       AND char_length(v_emergency_contact_phone) > 40 THEN
      RAISE EXCEPTION 'Emergency contact phone number is too long'
        USING ERRCODE = '22023';
    END IF;

    IF jsonb_typeof(v_app.submitted_data->'preferredZoneIds') IS DISTINCT FROM 'array' THEN
      RAISE EXCEPTION 'Preferred service zones must be supplied as an array'
        USING ERRCODE = '22023';
    END IF;

    IF jsonb_array_length(v_app.submitted_data->'preferredZoneIds') NOT BETWEEN 1 AND 100 THEN
      RAISE EXCEPTION 'Select between 1 and 100 preferred active service zones'
        USING ERRCODE = '22023';
    END IF;

    IF EXISTS (
      SELECT 1
      FROM jsonb_array_elements(v_app.submitted_data->'preferredZoneIds') AS item(value)
      WHERE jsonb_typeof(item.value) IS DISTINCT FROM 'string'
         OR (item.value #>> '{}') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    ) THEN
      RAISE EXCEPTION 'One or more preferred service-zone IDs are invalid'
        USING ERRCODE = '22023';
    END IF;

    SELECT array_agg(value::uuid ORDER BY ordinal)
    INTO v_zone_ids
    FROM jsonb_array_elements_text(v_app.submitted_data->'preferredZoneIds')
      WITH ORDINALITY AS zones(value, ordinal);

    SELECT count(*), count(DISTINCT zone_id)
    INTO v_zone_count, v_active_zone_count
    FROM unnest(v_zone_ids) AS selected(zone_id);

    IF v_zone_count <> v_active_zone_count THEN
      RAISE EXCEPTION 'Duplicate preferred service zones are not allowed'
        USING ERRCODE = '22023';
    END IF;

    -- Follow the staff zone-management lock order: driver, then zones.
    SELECT *
    INTO v_driver
    FROM public.logistics_drivers
    WHERE clerk_user_id = v_app.applicant_clerk_user_id
    FOR UPDATE;

    IF FOUND AND v_driver.driver_type IS DISTINCT FROM v_app.application_type THEN
      RAISE EXCEPTION 'Existing Logistics profile classification does not match this application'
        USING ERRCODE = '23514';
    END IF;

    -- Lock selected active zones until their assignments are committed.
    PERFORM id
    FROM public.logistics_delivery_zones
    WHERE id = ANY(v_zone_ids)
      AND status = 'active'
    ORDER BY id
    FOR SHARE;
    GET DIAGNOSTICS v_active_zone_count = ROW_COUNT;

    IF v_active_zone_count <> v_zone_count THEN
      RAISE EXCEPTION 'Every preferred service zone must exist and be active'
        USING ERRCODE = '22023';
    END IF;

    IF v_driver.id IS NULL THEN
      INSERT INTO public.logistics_drivers (
        clerk_user_id,
        first_name,
        last_name,
        phone,
        driver_type,
        emergency_contact_name,
        emergency_contact_phone,
        verification_status,
        employment_status,
        availability_status
      )
      VALUES (
        v_app.applicant_clerk_user_id,
        v_first_name,
        v_last_name,
        v_phone,
        v_app.application_type,
        v_emergency_contact_name,
        v_emergency_contact_phone,
        'pending',
        'pending',
        'unavailable'
      )
      RETURNING * INTO v_driver;
    END IF;

    -- On first approval, reconcile applicant contact details without changing
    -- verification, employment, or availability. Replays never rewrite the profile.
    IF NOT v_was_already_approved THEN
      UPDATE public.logistics_drivers
      SET
        first_name = v_first_name,
        last_name = v_last_name,
        phone = COALESCE(v_phone, phone),
        emergency_contact_name = COALESCE(v_emergency_contact_name, emergency_contact_name),
        emergency_contact_phone = COALESCE(v_emergency_contact_phone, emergency_contact_phone)
      WHERE id = v_driver.id;
    END IF;

    -- Add selected zones only; never remove existing operational assignments.
    INSERT INTO public.logistics_driver_zones (driver_id, zone_id)
    SELECT v_driver.id, selected.zone_id
    FROM unnest(v_zone_ids) AS selected(zone_id)
    ON CONFLICT (driver_id, zone_id) DO NOTHING;
  END IF;

  -- Check existing capability row atomically.
  SELECT *
  INTO v_existing_cap
  FROM public.platform_user_capabilities
  WHERE clerk_user_id = v_app.applicant_clerk_user_id
    AND capability = v_app.application_type
  FOR UPDATE;

  IF FOUND THEN
    -- Approval replay must never reactivate a suspended or revoked
    -- capability, regardless of capability type.
    IF v_existing_cap.status <> 'active' THEN
      RAISE EXCEPTION
        'Existing % capability is %. Explicit administrative reinstatement is required.',
        v_app.application_type,
        v_existing_cap.status
        USING ERRCODE = 'P0001';
    END IF;

    -- Reuse active capability without changing its provenance.
    v_cap := v_existing_cap;
  ELSE
    INSERT INTO public.platform_user_capabilities (
      clerk_user_id,
      capability,
      status,
      source_application_id,
      granted_by_clerk_user_id,
      updated_by_clerk_user_id,
      status_reason
    )
    VALUES (
      v_app.applicant_clerk_user_id,
      v_app.application_type,
      'active',
      v_app.id,
      p_actor_clerk_user_id,
      p_actor_clerk_user_id,
      CASE
        WHEN v_app.application_type = 'vendor'
          THEN 'Granted via application approval'
        ELSE format('Granted via %s application approval', v_app.application_type)
      END
    )
    RETURNING * INTO v_cap;

    INSERT INTO public.platform_capability_audit_logs (
      capability_record_id,
      target_clerk_user_id,
      capability,
      actor_clerk_user_id,
      actor_type,
      action,
      previous_status,
      new_status,
      reason,
      metadata
    )
    VALUES (
      v_cap.id,
      v_app.applicant_clerk_user_id,
      v_app.application_type,
      p_actor_clerk_user_id,
      p_actor_type,
      'CAPABILITY_GRANTED_BY_APPROVAL',
      NULL,
      'active',
      CASE
        WHEN v_app.application_type = 'vendor'
          THEN 'Granted via application approval'
        ELSE format('Granted via %s application approval', v_app.application_type)
      END,
      jsonb_build_object('application_id', v_app.id)
    );
  END IF;

  RETURN jsonb_build_object(
    'application', to_jsonb(v_app),
    'capability', to_jsonb(v_cap),
    'idempotent_replay', v_was_already_approved
  );
END;
$$;

REVOKE ALL ON FUNCTION public.approve_platform_application_and_grant_capability(
  uuid, text, text, text, text, text, text, text
) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.approve_platform_application_and_grant_capability(
  uuid, text, text, text, text, text, text, text
) TO service_role;

REVOKE ALL ON FUNCTION public.create_logistics_assignment(
  text, uuid, uuid, uuid, text, text
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_logistics_assignment(
  text, uuid, uuid, uuid, text, text
) TO service_role;

REVOKE ALL ON FUNCTION public.respond_to_logistics_assignment(
  text, uuid, text, text
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.respond_to_logistics_assignment(
  text, uuid, text, text
) TO service_role;

REVOKE ALL ON FUNCTION public.manage_logistics_driver_status(
  text, uuid, text, text, text
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.manage_logistics_driver_status(
  text, uuid, text, text, text
) TO service_role;

COMMIT;
