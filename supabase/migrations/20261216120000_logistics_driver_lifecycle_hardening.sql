-- ============================================================================
-- Stage 4: Driver Status and Capability Lifecycle Hardening
-- Forward-only migration:
--   1. Adds inactive employment status & expired verification status + expiry column
--   2. Synchronizes platform_user_capabilities & availability across lifecycle transitions
--   3. Enforces self-approval prevention, re-verification separation, & busy-driver protection
--   4. Hardens cancel/reassign/create/respond RPCs and capability RPC locks
-- Existing migrations remain untouched.
-- ============================================================================

BEGIN;

-- Preserve deterministic insertion order for capability audit events.
-- created_at uses the transaction timestamp and UUID ordering is arbitrary.
ALTER TABLE public.platform_capability_audit_logs
  ADD COLUMN IF NOT EXISTS audit_sequence bigint GENERATED ALWAYS AS IDENTITY;

CREATE INDEX IF NOT EXISTS platform_capability_audit_logs_record_sequence_idx
  ON public.platform_capability_audit_logs
  (capability_record_id, audit_sequence DESC);

-- ----------------------------------------------------------------------------
-- 1. Schema extensions on public.logistics_drivers
-- ----------------------------------------------------------------------------

ALTER TABLE public.logistics_drivers
  ADD COLUMN IF NOT EXISTS verification_expires_at timestamptz;

ALTER TABLE public.logistics_drivers
  DROP CONSTRAINT IF EXISTS logistics_drivers_verification_status_check,
  DROP CONSTRAINT IF EXISTS logistics_drivers_employment_status_check;

ALTER TABLE public.logistics_drivers
  ADD CONSTRAINT logistics_drivers_verification_status_check
    CHECK (
      verification_status IN (
        'pending',
        'in_review',
        'verified',
        'rejected',
        'suspended',
        'expired'
      )
    ),
  ADD CONSTRAINT logistics_drivers_employment_status_check
    CHECK (
      employment_status IN (
        'pending',
        'active',
        'inactive',
        'suspended',
        'terminated'
      )
    );

-- ----------------------------------------------------------------------------
-- 2. Harden manage_user_operational_capability for driver/rider consistency
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.manage_user_operational_capability(
  p_target_clerk_user_id text,
  p_capability text,
  p_next_status text,
  p_actor_clerk_user_id text,
  p_actor_type text,
  p_reason text DEFAULT NULL,
  p_source_application_id uuid DEFAULT NULL
)
RETURNS public.platform_user_capabilities
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_existing public.platform_user_capabilities%ROWTYPE;
  v_result public.platform_user_capabilities%ROWTYPE;
  v_driver public.logistics_drivers%ROWTYPE;
  v_previous_driver public.logistics_drivers%ROWTYPE;
  v_has_active_assignment boolean := false;
  v_prev_status text;
  v_reason text;
  v_target_id text;
  v_actor_id text;
BEGIN
  v_target_id := NULLIF(btrim(p_target_clerk_user_id), '');
  v_actor_id := NULLIF(btrim(p_actor_clerk_user_id), '');

  IF v_target_id IS NULL THEN
    RAISE EXCEPTION 'Target user ID is required' USING ERRCODE = '22023';
  END IF;

  IF p_capability IS NULL OR p_capability NOT IN ('vendor', 'driver', 'rider') THEN
    RAISE EXCEPTION 'Invalid operational capability' USING ERRCODE = '22023';
  END IF;

  IF p_next_status IS NULL OR p_next_status NOT IN ('active', 'suspended', 'revoked') THEN
    RAISE EXCEPTION 'Invalid capability status' USING ERRCODE = '22023';
  END IF;

  IF p_actor_type IS NULL OR p_actor_type NOT IN ('admin', 'super_admin', 'system') THEN
    RAISE EXCEPTION 'Invalid actor type' USING ERRCODE = '22023';
  END IF;

  IF p_actor_type <> 'system' AND v_actor_id IS NULL THEN
    RAISE EXCEPTION 'Actor Clerk user ID is required' USING ERRCODE = '22023';
  END IF;

  v_reason := NULLIF(btrim(p_reason), '');

  IF p_capability IN ('driver', 'rider') AND p_next_status = 'active' THEN
    IF v_actor_id IS NOT NULL AND v_target_id = v_actor_id THEN
      RAISE EXCEPTION 'You cannot activate your own operational capability'
        USING ERRCODE = '42501';
    END IF;

    -- Lock driver profile first to follow shared lock ordering (driver -> capability).
    SELECT *
    INTO v_driver
    FROM public.logistics_drivers
    WHERE clerk_user_id = v_target_id
    FOR UPDATE;

    IF NOT FOUND OR v_driver.driver_type IS DISTINCT FROM p_capability THEN
      RAISE EXCEPTION
        'A matching % driver profile is required before capability activation.',
        p_capability
        USING ERRCODE = 'P0001';
    END IF;

    IF v_driver.verification_status IS DISTINCT FROM 'verified'
       OR (
         v_driver.verification_expires_at IS NOT NULL
         AND v_driver.verification_expires_at <= now()
       ) THEN
      RAISE EXCEPTION
        'Driver verification must be valid before activating this capability.'
        USING ERRCODE = 'P0001';
    END IF;

    IF v_driver.employment_status IS DISTINCT FROM 'active' THEN
      RAISE EXCEPTION
        'Driver employment must be active before activating this capability.'
        USING ERRCODE = 'P0001';
    END IF;
  ELSIF p_capability IN ('driver', 'rider') THEN
    -- Lock matching driver row first if one exists, preventing lock-order inversion.
    SELECT *
    INTO v_driver
    FROM public.logistics_drivers
    WHERE clerk_user_id = v_target_id
    FOR UPDATE;
  END IF;

  SELECT *
  INTO v_existing
  FROM public.platform_user_capabilities
  WHERE clerk_user_id = v_target_id
    AND capability = p_capability
  FOR UPDATE;

  IF FOUND THEN
    v_prev_status := v_existing.status;

    IF v_existing.status <> p_next_status THEN
      UPDATE public.platform_user_capabilities
      SET
        status = p_next_status,
        updated_by_clerk_user_id = COALESCE(v_actor_id, updated_by_clerk_user_id),
        status_reason = COALESCE(v_reason, status_reason),
        source_application_id = COALESCE(p_source_application_id, source_application_id)
      WHERE id = v_existing.id
      RETURNING * INTO v_result;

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
        v_result.id,
        v_result.clerk_user_id,
        v_result.capability,
        v_actor_id,
        p_actor_type,
        'CAPABILITY_' || upper(p_next_status),
        v_prev_status,
        p_next_status,
        v_reason,
        '{}'::jsonb
      );
    ELSIF p_next_status = 'suspended'
       AND p_actor_type IN ('admin', 'super_admin') THEN
      -- Preserve explicit administrator suspension intent even when the
      -- capability was already suspended by an automated lifecycle event.
      v_result := v_existing;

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
        v_existing.id,
        v_existing.clerk_user_id,
        v_existing.capability,
        v_actor_id,
        p_actor_type,
        'CAPABILITY_SUSPENSION_CONFIRMED',
        v_existing.status,
        v_existing.status,
        v_reason,
        jsonb_build_object(
          'source', 'manage_user_operational_capability',
          'explicit_confirmation', true
        )
      );
    ELSE
      v_result := v_existing;
    END IF;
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
      v_target_id,
      p_capability,
      p_next_status,
      p_source_application_id,
      COALESCE(v_actor_id, 'system'),
      v_actor_id,
      v_reason
    )
    RETURNING * INTO v_result;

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
      v_result.id,
      v_result.clerk_user_id,
      v_result.capability,
      v_actor_id,
      p_actor_type,
      'CAPABILITY_' || upper(p_next_status),
      NULL,
      p_next_status,
      v_reason,
      '{}'::jsonb
    );
  END IF;

  -- Reconcile availability whenever driver/rider capability is restricted.
  -- Active assignments must remain busy; otherwise the driver must be unavailable.
  IF p_capability IN ('driver', 'rider')
     AND p_next_status IN ('suspended', 'revoked')
     AND v_driver.id IS NOT NULL
     AND v_driver.driver_type = p_capability THEN
    SELECT EXISTS (
      SELECT 1
      FROM public.logistics_assignments
      WHERE driver_id = v_driver.id
        AND status IN ('offered', 'acknowledged')
    )
    INTO v_has_active_assignment;

    IF v_driver.availability_status IS DISTINCT FROM
       (CASE WHEN v_has_active_assignment THEN 'busy' ELSE 'unavailable' END) THEN
      v_previous_driver := v_driver;

      UPDATE public.logistics_drivers
      SET availability_status =
        CASE WHEN v_has_active_assignment THEN 'busy' ELSE 'unavailable' END
      WHERE id = v_driver.id
      RETURNING * INTO v_driver;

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
        CASE WHEN p_actor_type = 'system' THEN 'system' ELSE 'staff' END,
        v_actor_id,
        'DRIVER_AVAILABILITY_RESTRICTED_BY_CAPABILITY',
        'logistics_driver',
        v_driver.id,
        to_jsonb(v_previous_driver),
        to_jsonb(v_driver),
        jsonb_strip_nulls(
          jsonb_build_object(
            'capability', p_capability,
            'capability_status', p_next_status,
            'has_active_assignment', v_has_active_assignment,
            'reason', v_reason
          )
        )
      );
    END IF;
  END IF;

  RETURN v_result;
END;
$$;

-- ----------------------------------------------------------------------------
-- 3. Replace manage_logistics_driver_status with full Stage 4 lifecycle rules
-- ----------------------------------------------------------------------------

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
  v_capability public.platform_user_capabilities%ROWTYPE;
  v_has_capability boolean := false;
  v_capability_previous_status text;
  v_latest_cap_audit_action text;
  v_has_active_assignment boolean := false;
  v_active_assignment_ids uuid[] := ARRAY[]::uuid[];
  v_next_availability text;
  v_reason text;
  v_audit_action text;
  v_cap_audit_action text;
  v_actor_id text;
BEGIN
  v_actor_id := NULLIF(btrim(p_actor_clerk_user_id), '');

  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION 'A valid reviewing actor is required'
      USING ERRCODE = '22023';
  END IF;

  IF p_driver_id IS NULL THEN
    RAISE EXCEPTION 'A valid driver ID is required'
      USING ERRCODE = '22023';
  END IF;

  IF p_action IS NULL OR p_action NOT IN (
    'start_review',
    'start_reverification',
    'approve_verification',
    'reject_verification',
    'suspend_verification',
    'revoke_verification',
    'expire_verification',
    'activate_employment',
    'deactivate_employment',
    'reactivate_employment',
    'suspend_employment',
    'reinstate_employment',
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
    'start_reverification',
    'reject_verification',
    'suspend_verification',
    'revoke_verification',
    'expire_verification',
    'deactivate_employment',
    'reactivate_employment',
    'suspend_employment',
    'reinstate_employment',
    'terminate_employment'
  ) AND (
    v_reason IS NULL OR char_length(v_reason) < 10
  ) THEN
    RAISE EXCEPTION 'A reason of at least 10 characters is required'
      USING ERRCODE = '22023';
  END IF;

  -- Lock driver row first (shared lock order: driver -> capability).
  SELECT *
  INTO v_driver
  FROM public.logistics_drivers
  WHERE id = p_driver_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Driver not found'
      USING ERRCODE = 'P0002';
  END IF;

  IF v_driver.driver_type IS NULL
     OR v_driver.driver_type NOT IN ('driver', 'rider') THEN
    RAISE EXCEPTION 'Driver classification is invalid'
      USING ERRCODE = 'P0001';
  END IF;

  v_previous := v_driver;

  -- Prevent self-approval or self-activation/reinstatement across administrative actions.
  IF v_driver.clerk_user_id = v_actor_id AND p_action IN (
    'approve_verification',
    'activate_employment',
    'reactivate_employment',
    'reinstate_employment'
  ) THEN
    RAISE EXCEPTION 'You cannot approve or activate your own driver lifecycle status'
      USING ERRCODE = '42501';
  END IF;

  -- Inspect active assignments cleanly without cancelling or corrupting active dispatches.
  SELECT COALESCE(array_agg(id ORDER BY created_at), ARRAY[]::uuid[])
  INTO v_active_assignment_ids
  FROM public.logistics_assignments
  WHERE driver_id = p_driver_id
    AND status IN ('offered', 'acknowledged');

  v_has_active_assignment := cardinality(v_active_assignment_ids) > 0;
  v_next_availability := CASE WHEN v_has_active_assignment THEN 'busy' ELSE 'unavailable' END;

  -- Lock the matching capability record if present.
  SELECT *
  INTO v_capability
  FROM public.platform_user_capabilities
  WHERE clerk_user_id = v_driver.clerk_user_id
    AND capability = v_driver.driver_type
  FOR UPDATE;

  v_has_capability := FOUND;

  IF v_has_capability THEN
    SELECT action
    INTO v_latest_cap_audit_action
    FROM public.platform_capability_audit_logs
    WHERE capability_record_id = v_capability.id
    ORDER BY audit_sequence DESC
    LIMIT 1;
  END IF;

  CASE p_action
    WHEN 'start_review' THEN
      IF v_driver.employment_status = 'terminated' THEN
        RAISE EXCEPTION 'Terminated driver profiles cannot enter verification review'
          USING ERRCODE = 'P0001';
      END IF;

      IF v_driver.verification_status NOT IN ('pending', 'rejected', 'suspended', 'expired') THEN
        RAISE EXCEPTION 'Only pending, rejected, suspended, or expired profiles can enter verification review'
          USING ERRCODE = 'P0001';
      END IF;

      UPDATE public.logistics_drivers
      SET
        verification_status = 'in_review',
        verification_notes = COALESCE(v_reason, NULL),
        verification_reviewed_by_clerk_user_id = NULL,
        verification_reviewed_at = NULL,
        verification_expires_at = NULL,
        availability_status = v_next_availability
      WHERE id = p_driver_id
      RETURNING * INTO v_driver;

      IF v_has_capability AND v_capability.status = 'active' THEN
        v_capability_previous_status := v_capability.status;

        UPDATE public.platform_user_capabilities
        SET
          status = 'suspended',
          updated_by_clerk_user_id = v_actor_id,
          status_reason = COALESCE(v_reason, 'Driver entered verification review')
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
          'CAPABILITY_SUSPENDED_BY_VERIFICATION_CHANGE',
          v_capability_previous_status,
          'suspended',
          COALESCE(v_reason, 'Driver entered verification review'),
          jsonb_strip_nulls(
            jsonb_build_object(
              'driver_id', v_driver.id,
              'actor_clerk_user_id', v_actor_id,
              'request_id', p_request_id,
              'source', 'manage_logistics_driver_status'
            )
          )
        );
      END IF;

      v_audit_action := 'DRIVER_VERIFICATION_REVIEW_STARTED';

    WHEN 'start_reverification' THEN
      IF v_driver.employment_status = 'terminated' THEN
        RAISE EXCEPTION 'Terminated driver profiles cannot enter re-verification'
          USING ERRCODE = 'P0001';
      END IF;

      IF v_driver.verification_status NOT IN ('verified', 'rejected', 'suspended', 'expired') THEN
        RAISE EXCEPTION 'This driver profile cannot enter re-verification from its current state'
          USING ERRCODE = 'P0001';
      END IF;

      UPDATE public.logistics_drivers
      SET
        verification_status = 'in_review',
        verification_notes = v_reason,
        verification_reviewed_by_clerk_user_id = NULL,
        verification_reviewed_at = NULL,
        verification_expires_at = NULL,
        availability_status = v_next_availability
      WHERE id = p_driver_id
      RETURNING * INTO v_driver;

      IF v_has_capability AND v_capability.status = 'active' THEN
        v_capability_previous_status := v_capability.status;

        UPDATE public.platform_user_capabilities
        SET
          status = 'suspended',
          updated_by_clerk_user_id = v_actor_id,
          status_reason = v_reason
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
          'CAPABILITY_SUSPENDED_BY_VERIFICATION_CHANGE',
          v_capability_previous_status,
          'suspended',
          v_reason,
          jsonb_strip_nulls(
            jsonb_build_object(
              'driver_id', v_driver.id,
              'actor_clerk_user_id', v_actor_id,
              'request_id', p_request_id,
              'reason', v_reason,
              'source', 'manage_logistics_driver_status'
            )
          )
        );
      END IF;

      v_audit_action := 'DRIVER_REVERIFICATION_STARTED';

    WHEN 'approve_verification' THEN
      IF v_driver.verification_status <> 'in_review' THEN
        RAISE EXCEPTION 'Only drivers under review can be approved'
          USING ERRCODE = 'P0001';
      END IF;

      UPDATE public.logistics_drivers
      SET
        verification_status = 'verified',
        verification_notes = v_reason,
        verification_reviewed_by_clerk_user_id = v_actor_id,
        verification_reviewed_at = now(),
        verification_expires_at = NULL,
        availability_status = CASE WHEN v_has_active_assignment THEN 'busy' ELSE 'unavailable' END
      WHERE id = p_driver_id
      RETURNING * INTO v_driver;

      -- Re-verification does not override employment restrictions or revoked/admin-suspended capabilities.
      -- Only restore capability if employment is active and suspension originated strictly from verification change.
      IF v_driver.employment_status = 'active'
         AND v_has_capability
         AND v_capability.status = 'suspended'
         AND v_latest_cap_audit_action = 'CAPABILITY_SUSPENDED_BY_VERIFICATION_CHANGE' THEN
        v_capability_previous_status := v_capability.status;

        UPDATE public.platform_user_capabilities
        SET
          status = 'active',
          updated_by_clerk_user_id = v_actor_id,
          status_reason = COALESCE(v_reason, 'Restored after driver re-verification approval')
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
          'CAPABILITY_RESTORED_BY_DRIVER_REVERIFICATION',
          v_capability_previous_status,
          'active',
          COALESCE(v_reason, 'Restored after driver re-verification approval'),
          jsonb_strip_nulls(
            jsonb_build_object(
              'driver_id', v_driver.id,
              'actor_clerk_user_id', v_actor_id,
              'request_id', p_request_id,
              'source', 'manage_logistics_driver_status'
            )
          )
        );
      END IF;

      v_audit_action := 'DRIVER_VERIFICATION_APPROVED';

    WHEN 'reject_verification', 'revoke_verification' THEN
      IF p_action = 'reject_verification' AND v_driver.verification_status <> 'in_review' THEN
        RAISE EXCEPTION 'Only drivers under review can be rejected'
          USING ERRCODE = 'P0001';
      END IF;

      IF p_action = 'revoke_verification' AND v_driver.verification_status NOT IN ('verified', 'in_review') THEN
        RAISE EXCEPTION 'Only verified or under-review drivers can have verification revoked'
          USING ERRCODE = 'P0001';
      END IF;

      UPDATE public.logistics_drivers
      SET
        verification_status = 'rejected',
        verification_notes = v_reason,
        verification_reviewed_by_clerk_user_id = v_actor_id,
        verification_reviewed_at = now(),
        availability_status = v_next_availability
      WHERE id = p_driver_id
      RETURNING * INTO v_driver;

      IF v_has_capability AND v_capability.status = 'active' THEN
        v_capability_previous_status := v_capability.status;

        UPDATE public.platform_user_capabilities
        SET
          status = 'suspended',
          updated_by_clerk_user_id = v_actor_id,
          status_reason = v_reason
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
          'CAPABILITY_SUSPENDED_BY_VERIFICATION_CHANGE',
          v_capability_previous_status,
          'suspended',
          v_reason,
          jsonb_strip_nulls(
            jsonb_build_object(
              'driver_id', v_driver.id,
              'actor_clerk_user_id', v_actor_id,
              'request_id', p_request_id,
              'reason', v_reason,
              'source', 'manage_logistics_driver_status'
            )
          )
        );
      END IF;

      v_audit_action := CASE
        WHEN p_action = 'revoke_verification' THEN 'DRIVER_VERIFICATION_REVOKED'
        ELSE 'DRIVER_VERIFICATION_REJECTED'
      END;

    WHEN 'suspend_verification' THEN
      IF v_driver.verification_status <> 'verified' THEN
        RAISE EXCEPTION 'Only verified drivers can have verification suspended'
          USING ERRCODE = 'P0001';
      END IF;

      UPDATE public.logistics_drivers
      SET
        verification_status = 'suspended',
        verification_notes = v_reason,
        verification_reviewed_by_clerk_user_id = v_actor_id,
        verification_reviewed_at = now(),
        availability_status = v_next_availability
      WHERE id = p_driver_id
      RETURNING * INTO v_driver;

      IF v_has_capability AND v_capability.status = 'active' THEN
        v_capability_previous_status := v_capability.status;

        UPDATE public.platform_user_capabilities
        SET
          status = 'suspended',
          updated_by_clerk_user_id = v_actor_id,
          status_reason = v_reason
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
          'CAPABILITY_SUSPENDED_BY_VERIFICATION_CHANGE',
          v_capability_previous_status,
          'suspended',
          v_reason,
          jsonb_strip_nulls(
            jsonb_build_object(
              'driver_id', v_driver.id,
              'actor_clerk_user_id', v_actor_id,
              'request_id', p_request_id,
              'reason', v_reason,
              'source', 'manage_logistics_driver_status'
            )
          )
        );
      END IF;

      v_audit_action := 'DRIVER_VERIFICATION_SUSPENDED';

    WHEN 'expire_verification' THEN
      IF v_driver.verification_status <> 'verified' THEN
        RAISE EXCEPTION 'Only verified drivers can be marked verification expired'
          USING ERRCODE = 'P0001';
      END IF;

      UPDATE public.logistics_drivers
      SET
        verification_status = 'expired',
        verification_notes = v_reason,
        verification_reviewed_by_clerk_user_id = v_actor_id,
        verification_reviewed_at = now(),
        verification_expires_at = LEAST(COALESCE(verification_expires_at, now()), now()),
        availability_status = v_next_availability
      WHERE id = p_driver_id
      RETURNING * INTO v_driver;

      IF v_has_capability AND v_capability.status = 'active' THEN
        v_capability_previous_status := v_capability.status;

        UPDATE public.platform_user_capabilities
        SET
          status = 'suspended',
          updated_by_clerk_user_id = v_actor_id,
          status_reason = v_reason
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
          'CAPABILITY_SUSPENDED_BY_VERIFICATION_CHANGE',
          v_capability_previous_status,
          'suspended',
          v_reason,
          jsonb_strip_nulls(
            jsonb_build_object(
              'driver_id', v_driver.id,
              'actor_clerk_user_id', v_actor_id,
              'request_id', p_request_id,
              'reason', v_reason,
              'source', 'manage_logistics_driver_status'
            )
          )
        );
      END IF;

      v_audit_action := 'DRIVER_VERIFICATION_EXPIRED';

    WHEN 'activate_employment', 'reactivate_employment', 'reinstate_employment' THEN
      IF v_driver.verification_status <> 'verified'
         OR (
           v_driver.verification_expires_at IS NOT NULL
           AND v_driver.verification_expires_at <= now()
         ) THEN
        RAISE EXCEPTION 'Driver verification must be valid before employment activation or reinstatement'
          USING ERRCODE = 'P0001';
      END IF;

      IF p_action = 'activate_employment'
         AND v_driver.employment_status NOT IN ('pending', 'inactive', 'suspended') THEN
        RAISE EXCEPTION 'Only pending, inactive, or suspended employment can be activated'
          USING ERRCODE = 'P0001';
      END IF;

      IF p_action = 'reactivate_employment' AND v_driver.employment_status <> 'inactive' THEN
        RAISE EXCEPTION 'Only inactive employment can be reactivated'
          USING ERRCODE = 'P0001';
      END IF;

      IF p_action = 'reinstate_employment' AND v_driver.employment_status <> 'suspended' THEN
        RAISE EXCEPTION 'Only suspended employment can be reinstated'
          USING ERRCODE = 'P0001';
      END IF;

      UPDATE public.logistics_drivers
      SET
        employment_status = 'active',
        employment_notes = COALESCE(v_reason, employment_notes),
        employment_reviewed_by_clerk_user_id = v_actor_id,
        employment_reviewed_at = now(),
        availability_status = v_next_availability
      WHERE id = p_driver_id
      RETURNING * INTO v_driver;

      v_cap_audit_action := CASE
        WHEN p_action = 'reinstate_employment' THEN 'CAPABILITY_RESTORED_BY_DRIVER_REINSTATEMENT'
        WHEN p_action = 'reactivate_employment' THEN 'CAPABILITY_RESTORED_BY_DRIVER_REACTIVATION'
        ELSE 'CAPABILITY_RESTORED_BY_DRIVER_ACTIVATION'
      END;

      IF NOT v_has_capability THEN
        INSERT INTO public.platform_user_capabilities (
          clerk_user_id,
          capability,
          status,
          granted_by_clerk_user_id,
          updated_by_clerk_user_id,
          status_reason
        )
        VALUES (
          v_driver.clerk_user_id,
          v_driver.driver_type,
          'active',
          v_actor_id,
          v_actor_id,
          COALESCE(v_reason, 'Granted via driver employment activation')
        )
        RETURNING * INTO v_capability;

        v_has_capability := true;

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
          'CAPABILITY_GRANTED_BY_DRIVER_ACTIVATION',
          NULL,
          'active',
          COALESCE(v_reason, 'Granted via driver employment activation'),
          jsonb_strip_nulls(
            jsonb_build_object(
              'driver_id', v_driver.id,
              'actor_clerk_user_id', v_actor_id,
              'request_id', p_request_id,
              'source', 'manage_logistics_driver_status'
            )
          )
        );
      ELSIF v_capability.status = 'suspended'
         AND v_latest_cap_audit_action NOT IN (
           'CAPABILITY_SUSPENDED',
           'CAPABILITY_SUSPENSION_CONFIRMED'
         ) THEN
        v_capability_previous_status := v_capability.status;

        UPDATE public.platform_user_capabilities
        SET
          status = 'active',
          updated_by_clerk_user_id = v_actor_id,
          status_reason = COALESCE(v_reason, 'Restored upon driver employment reactivation')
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
          v_cap_audit_action,
          v_capability_previous_status,
          'active',
          COALESCE(v_reason, 'Restored upon driver employment reactivation'),
          jsonb_strip_nulls(
            jsonb_build_object(
              'driver_id', v_driver.id,
              'actor_clerk_user_id', v_actor_id,
              'request_id', p_request_id,
              'source', 'manage_logistics_driver_status'
            )
          )
        );
      END IF;

      v_audit_action := CASE
        WHEN p_action = 'reinstate_employment' OR (p_action = 'activate_employment' AND v_previous.employment_status = 'suspended')
          THEN 'DRIVER_EMPLOYMENT_REINSTATED'
        WHEN p_action = 'reactivate_employment' OR (p_action = 'activate_employment' AND v_previous.employment_status = 'inactive')
          THEN 'DRIVER_EMPLOYMENT_REACTIVATED'
        ELSE 'DRIVER_EMPLOYMENT_ACTIVATED'
      END;

    WHEN 'deactivate_employment' THEN
      IF v_driver.employment_status <> 'active' THEN
        RAISE EXCEPTION 'Only active employment can be deactivated'
          USING ERRCODE = 'P0001';
      END IF;

      UPDATE public.logistics_drivers
      SET
        employment_status = 'inactive',
        employment_notes = v_reason,
        employment_reviewed_by_clerk_user_id = v_actor_id,
        employment_reviewed_at = now(),
        availability_status = v_next_availability
      WHERE id = p_driver_id
      RETURNING * INTO v_driver;

      IF v_has_capability AND v_capability.status = 'active' THEN
        v_capability_previous_status := v_capability.status;

        UPDATE public.platform_user_capabilities
        SET
          status = 'suspended',
          updated_by_clerk_user_id = v_actor_id,
          status_reason = v_reason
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
          'CAPABILITY_SUSPENDED_BY_DRIVER_DEACTIVATION',
          v_capability_previous_status,
          'suspended',
          v_reason,
          jsonb_strip_nulls(
            jsonb_build_object(
              'driver_id', v_driver.id,
              'actor_clerk_user_id', v_actor_id,
              'request_id', p_request_id,
              'reason', v_reason,
              'source', 'manage_logistics_driver_status'
            )
          )
        );
      END IF;

      v_audit_action := 'DRIVER_EMPLOYMENT_DEACTIVATED';

    WHEN 'suspend_employment' THEN
      IF v_driver.employment_status <> 'active' THEN
        RAISE EXCEPTION 'Only active employment can be suspended'
          USING ERRCODE = 'P0001';
      END IF;

      UPDATE public.logistics_drivers
      SET
        employment_status = 'suspended',
        employment_notes = v_reason,
        employment_reviewed_by_clerk_user_id = v_actor_id,
        employment_reviewed_at = now(),
        availability_status = v_next_availability
      WHERE id = p_driver_id
      RETURNING * INTO v_driver;

      IF v_has_capability AND v_capability.status = 'active' THEN
        v_capability_previous_status := v_capability.status;

        UPDATE public.platform_user_capabilities
        SET
          status = 'suspended',
          updated_by_clerk_user_id = v_actor_id,
          status_reason = v_reason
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
          'CAPABILITY_SUSPENDED_BY_DRIVER_SUSPENSION',
          v_capability_previous_status,
          'suspended',
          v_reason,
          jsonb_strip_nulls(
            jsonb_build_object(
              'driver_id', v_driver.id,
              'actor_clerk_user_id', v_actor_id,
              'request_id', p_request_id,
              'reason', v_reason,
              'source', 'manage_logistics_driver_status'
            )
          )
        );
      END IF;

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
        employment_reviewed_by_clerk_user_id = v_actor_id,
        employment_reviewed_at = now(),
        availability_status = v_next_availability
      WHERE id = p_driver_id
      RETURNING * INTO v_driver;

      IF NOT v_has_capability THEN
        INSERT INTO public.platform_user_capabilities (
          clerk_user_id,
          capability,
          status,
          granted_by_clerk_user_id,
          updated_by_clerk_user_id,
          status_reason
        )
        VALUES (
          v_driver.clerk_user_id,
          v_driver.driver_type,
          'revoked',
          v_actor_id,
          v_actor_id,
          v_reason
        )
        RETURNING * INTO v_capability;

        v_has_capability := true;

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
          NULL,
          'revoked',
          v_reason,
          jsonb_strip_nulls(
            jsonb_build_object(
              'driver_id', v_driver.id,
              'actor_clerk_user_id', v_actor_id,
              'request_id', p_request_id,
              'reason', v_reason,
              'source', 'manage_logistics_driver_status'
            )
          )
        );
      ELSIF v_capability.status <> 'revoked' THEN
        v_capability_previous_status := v_capability.status;

        UPDATE public.platform_user_capabilities
        SET
          status = 'revoked',
          updated_by_clerk_user_id = v_actor_id,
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
              'actor_clerk_user_id', v_actor_id,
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
         OR (
           v_driver.verification_expires_at IS NOT NULL
           AND v_driver.verification_expires_at <= now()
         )
         OR v_driver.employment_status <> 'active' THEN
        RAISE EXCEPTION 'Only verified drivers with active employment can become available'
          USING ERRCODE = 'P0001';
      END IF;

      IF NOT v_has_capability OR v_capability.status <> 'active' THEN
        RAISE EXCEPTION 'Only drivers with an active operational capability can become available'
          USING ERRCODE = 'P0001';
      END IF;

      IF v_driver.availability_status = 'busy' OR v_has_active_assignment THEN
        RAISE EXCEPTION 'A driver currently on an assignment cannot be manually made available'
          USING ERRCODE = 'P0001';
      END IF;

      UPDATE public.logistics_drivers
      SET availability_status = 'available'
      WHERE id = p_driver_id
      RETURNING * INTO v_driver;

      v_audit_action := 'DRIVER_MADE_AVAILABLE';

    WHEN 'set_unavailable' THEN
      IF v_driver.availability_status = 'busy' OR v_has_active_assignment THEN
        RAISE EXCEPTION 'A driver with an active assignment cannot be manually marked unavailable until the assignment is reassigned or cancelled'
          USING ERRCODE = 'P0001';
      END IF;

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
    v_actor_id,
    v_audit_action,
    'logistics_driver',
    v_driver.id,
    to_jsonb(v_previous),
    to_jsonb(v_driver),
    jsonb_strip_nulls(
      jsonb_build_object(
        'source', 'logistics_driver_status_workflow',
        'action', p_action,
        'reason', v_reason,
        'capability_status', CASE WHEN v_has_capability THEN v_capability.status ELSE 'none' END,
        'has_active_assignment', v_has_active_assignment,
        'active_assignment_ids', CASE WHEN v_has_active_assignment THEN to_jsonb(v_active_assignment_ids) ELSE NULL END
      )
    ),
    p_request_id
  );

  RETURN jsonb_build_object(
    'driver', to_jsonb(v_driver),
    'capability_status', CASE WHEN v_has_capability THEN v_capability.status ELSE 'none' END,
    'has_active_assignment', v_has_active_assignment,
    'active_assignment_ids', to_jsonb(v_active_assignment_ids)
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- 4. Harden dispatch & assignment RPCs with verification expiry + capability release checks
-- ----------------------------------------------------------------------------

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

  -- Lock order: shipment -> driver -> capability -> vehicle.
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

  SELECT *
  INTO v_driver
  FROM public.logistics_drivers
  WHERE id = p_driver_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Driver not found.';
  END IF;

  -- Never assign a driver who already has an offered or acknowledged job,
  -- even if the mutable availability flag is stale.
  IF EXISTS (
    SELECT 1
    FROM public.logistics_assignments
    WHERE driver_id = p_driver_id
      AND status IN ('offered', 'acknowledged')
  ) THEN
    RAISE EXCEPTION 'Driver already has an active assignment.';
  END IF;

  IF v_driver.employment_status <> 'active'
     OR v_driver.verification_status <> 'verified'
     OR (
       v_driver.verification_expires_at IS NOT NULL
       AND v_driver.verification_expires_at <= now()
     )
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

  SELECT *
  INTO v_vehicle
  FROM public.logistics_vehicles
  WHERE id = p_vehicle_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Vehicle not found.';
  END IF;

  -- Never assign a vehicle that already has an offered or acknowledged job,
  -- even if its mutable availability flag is stale.
  IF EXISTS (
    SELECT 1
    FROM public.logistics_assignments
    WHERE vehicle_id = p_vehicle_id
      AND status IN ('offered', 'acknowledged')
  ) THEN
    RAISE EXCEPTION 'Vehicle already has an active assignment.';
  END IF;

  IF v_vehicle.status <> 'active'
     OR v_vehicle.verification_status <> 'verified'
     OR v_vehicle.availability_status <> 'available' THEN
    RAISE EXCEPTION 'Vehicle is not eligible for assignment.';
  END IF;

  IF v_vehicle.capacity_kg IS NULL THEN
    RAISE EXCEPTION 'Vehicle weight capacity must be configured.';
  END IF;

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
  v_driver_eligible boolean := false;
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

  SELECT shipment_id, driver_id, vehicle_id
  INTO v_shipment_id, v_driver_id, v_vehicle_id
  FROM public.logistics_assignments
  WHERE id = p_assignment_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Assignment not found.';
  END IF;

  -- Lock order: shipment -> driver -> capability -> vehicle -> assignment.
  SELECT *
  INTO v_shipment
  FROM public.logistics_shipments
  WHERE id = v_shipment_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Shipment not found.';
  END IF;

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

  v_driver_eligible := FOUND
    AND v_capability.status = 'active'
    AND v_driver.employment_status = 'active'
    AND v_driver.verification_status = 'verified'
    AND (
      v_driver.verification_expires_at IS NULL
      OR v_driver.verification_expires_at > now()
    );

  IF NOT v_driver_eligible THEN
    RAISE EXCEPTION 'Driver is no longer eligible to respond to operational assignments.';
  END IF;

  SELECT *
  INTO v_vehicle
  FROM public.logistics_vehicles
  WHERE id = v_vehicle_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Assigned vehicle not found.';
  END IF;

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
    IF NOT v_driver_eligible OR v_driver.availability_status <> 'busy' THEN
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

    UPDATE public.logistics_drivers
    SET availability_status = CASE
      WHEN EXISTS (
        SELECT 1
        FROM public.logistics_assignments a
        WHERE a.driver_id = v_driver_id
          AND a.status IN ('offered', 'acknowledged')
      ) THEN 'busy'
      WHEN v_driver_eligible THEN 'available'
      ELSE 'unavailable'
    END
    WHERE id = v_driver_id
      AND availability_status = 'busy';

    UPDATE public.logistics_vehicles
    SET availability_status = CASE
      WHEN EXISTS (
        SELECT 1
        FROM public.logistics_assignments a
        WHERE a.vehicle_id = v_vehicle_id
          AND a.status IN ('offered', 'acknowledged')
      ) THEN 'assigned'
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
  v_capability public.platform_user_capabilities%ROWTYPE;
  v_capability_active boolean := false;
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

  SELECT shipment_id, driver_id, vehicle_id
  INTO v_shipment_id, v_driver_id, v_vehicle_id
  FROM public.logistics_assignments
  WHERE id = p_assignment_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Assignment not found.';
  END IF;

  -- Shared lock order: shipment -> driver -> capability -> vehicle -> assignment.
  SELECT *
  INTO v_shipment
  FROM public.logistics_shipments
  WHERE id = v_shipment_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Shipment not found.';
  END IF;

  SELECT *
  INTO v_driver
  FROM public.logistics_drivers
  WHERE id = v_driver_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Assigned driver not found.';
  END IF;

  SELECT *
  INTO v_capability
  FROM public.platform_user_capabilities
  WHERE clerk_user_id = v_driver.clerk_user_id
    AND capability = v_driver.driver_type
  FOR UPDATE;

  v_capability_active := FOUND AND v_capability.status = 'active';

  SELECT *
  INTO v_vehicle
  FROM public.logistics_vehicles
  WHERE id = v_vehicle_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Assigned vehicle not found.';
  END IF;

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

  -- Never release an ineligible or capability-restricted driver into available.
  UPDATE public.logistics_drivers
  SET availability_status = CASE
    WHEN EXISTS (
      SELECT 1
      FROM public.logistics_assignments a
      WHERE a.driver_id = v_driver_id
        AND a.status IN ('offered', 'acknowledged')
    ) THEN 'busy'
    WHEN employment_status = 'active'
     AND verification_status = 'verified'
     AND (
       verification_expires_at IS NULL
       OR verification_expires_at > now()
     )
     AND v_capability_active
      THEN 'available'
    ELSE 'unavailable'
  END
  WHERE id = v_driver_id
    AND availability_status = 'busy';

  UPDATE public.logistics_vehicles
  SET availability_status = CASE
    WHEN EXISTS (
      SELECT 1
      FROM public.logistics_assignments a
      WHERE a.vehicle_id = v_vehicle_id
        AND a.status IN ('offered', 'acknowledged')
    ) THEN 'assigned'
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
  v_old_driver public.logistics_drivers%ROWTYPE;
  v_old_capability public.platform_user_capabilities%ROWTYPE;
  v_old_capability_active boolean := false;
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

  SELECT shipment_id, driver_id, vehicle_id
  INTO v_shipment_id, v_old_driver_id, v_old_vehicle_id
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

  -- Lock drivers in deterministic ID order, then capabilities in deterministic ID order.
  PERFORM d.id
  FROM public.logistics_drivers AS d
  WHERE d.id IN (v_old_driver_id, p_new_driver_id)
  ORDER BY d.id
  FOR UPDATE;

  PERFORM c.id
  FROM public.platform_user_capabilities AS c
  JOIN public.logistics_drivers AS d
    ON d.clerk_user_id = c.clerk_user_id
   AND d.driver_type = c.capability
  WHERE d.id IN (v_old_driver_id, p_new_driver_id)
  ORDER BY c.id
  FOR UPDATE;

  SELECT *
  INTO v_old_driver
  FROM public.logistics_drivers
  WHERE id = v_old_driver_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Previous driver not found.';
  END IF;

  SELECT *
  INTO v_old_capability
  FROM public.platform_user_capabilities
  WHERE clerk_user_id = v_old_driver.clerk_user_id
    AND capability = v_old_driver.driver_type;

  v_old_capability_active := FOUND AND v_old_capability.status = 'active';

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

  UPDATE public.logistics_assignments
  SET status = 'cancelled',
      cancellation_reason = 'Reassigned: ' || btrim(p_reason)
  WHERE id = p_assignment_id;

  -- Release the old driver reservation safely without exposing ineligible drivers.
  UPDATE public.logistics_drivers
  SET availability_status = CASE
    WHEN EXISTS (
      SELECT 1
      FROM public.logistics_assignments a
      WHERE a.driver_id = v_old_driver_id
        AND a.status IN ('offered', 'acknowledged')
    ) THEN 'busy'
    WHEN employment_status = 'active'
     AND verification_status = 'verified'
     AND (
       verification_expires_at IS NULL
       OR verification_expires_at > now()
     )
     AND v_old_capability_active
      THEN 'available'
    ELSE 'unavailable'
  END
  WHERE id = v_old_driver_id
    AND availability_status = 'busy';

  UPDATE public.logistics_vehicles
  SET availability_status = CASE
    WHEN EXISTS (
      SELECT 1
      FROM public.logistics_assignments a
      WHERE a.vehicle_id = v_old_vehicle_id
        AND a.status IN ('offered', 'acknowledged')
    ) THEN 'assigned'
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

-- ----------------------------------------------------------------------------
-- 5. Restrict execution strictly to service_role
-- ----------------------------------------------------------------------------

REVOKE ALL ON FUNCTION public.manage_user_operational_capability(
  text, text, text, text, text, text, uuid
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.manage_user_operational_capability(
  text, text, text, text, text, text, uuid
) TO service_role;

REVOKE ALL ON FUNCTION public.manage_logistics_driver_status(
  text, uuid, text, text, text
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.manage_logistics_driver_status(
  text, uuid, text, text, text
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

REVOKE ALL ON FUNCTION public.cancel_logistics_assignment(
  text, uuid, text
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_logistics_assignment(
  text, uuid, text
) TO service_role;

REVOKE ALL ON FUNCTION public.reassign_logistics_assignment(
  text, uuid, uuid, uuid, text, text, text
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reassign_logistics_assignment(
  text, uuid, uuid, uuid, text, text, text
) TO service_role;

COMMIT;
