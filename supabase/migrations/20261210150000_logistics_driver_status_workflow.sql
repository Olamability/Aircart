-- Driver verification, employment approval and operational availability.
-- All transitions are serialized, validated and audited in one transaction.

ALTER TABLE public.logistics_drivers
  ADD COLUMN verification_notes text,
  ADD COLUMN verification_reviewed_by_clerk_user_id text,
  ADD COLUMN verification_reviewed_at timestamptz,
  ADD COLUMN employment_notes text,
  ADD COLUMN employment_reviewed_by_clerk_user_id text,
  ADD COLUMN employment_reviewed_at timestamptz;

ALTER TABLE public.logistics_drivers
  ADD CONSTRAINT logistics_drivers_verification_notes_check
    CHECK (
      verification_notes IS NULL
      OR char_length(verification_notes) <= 1000
    ),
  ADD CONSTRAINT logistics_drivers_employment_notes_check
    CHECK (
      employment_notes IS NULL
      OR char_length(employment_notes) <= 1000
    );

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

REVOKE ALL ON FUNCTION public.manage_logistics_driver_status(
  text, uuid, text, text, text
) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.manage_logistics_driver_status(
  text, uuid, text, text, text
) TO service_role;