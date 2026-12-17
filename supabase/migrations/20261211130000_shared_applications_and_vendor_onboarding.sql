-- ============================================================
-- Spaazr: Shared Application Foundation, Private Documents,
-- Append-Only Auditing & Independent Operational Capabilities
--
-- Identity provider: Clerk
-- Operational database: Supabase PostgreSQL
-- Security model:
--   All table & RPC operations execute through trusted
--   Next.js server code using the Supabase service-role client.
--   Direct anon/authenticated database and storage access is denied.
-- ============================================================

-- ------------------------------------------------------------
-- 1. Shared platform_applications table
-- ------------------------------------------------------------

CREATE TABLE public.platform_applications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),

  application_reference text NOT NULL UNIQUE
    CHECK (char_length(btrim(application_reference)) BETWEEN 6 AND 64),

  applicant_clerk_user_id text NOT NULL
    CHECK (char_length(btrim(applicant_clerk_user_id)) > 0),

  application_type text NOT NULL
    CHECK (application_type IN ('vendor', 'driver', 'rider')),

  status text NOT NULL DEFAULT 'submitted'
    CHECK (
      status IN (
        'draft',
        'submitted',
        'under_review',
        'changes_requested',
        'resubmitted',
        'approved',
        'rejected',
        'withdrawn'
      )
    ),

  submitted_data jsonb NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(submitted_data) = 'object'),

  submission_count integer NOT NULL DEFAULT 1
    CHECK (submission_count >= 1),

  submitted_at timestamptz,
  resubmitted_at timestamptz,

  reviewed_by_clerk_user_id text
    CHECK (
      reviewed_by_clerk_user_id IS NULL
      OR char_length(btrim(reviewed_by_clerk_user_id)) > 0
    ),
  reviewed_by_email text,
  reviewed_at timestamptz,
  approved_at timestamptz,
  rejected_at timestamptz,
  withdrawn_at timestamptz,

  -- Feedback safe to display to the applicant
  applicant_feedback text
    CHECK (
      applicant_feedback IS NULL
      OR char_length(applicant_feedback) <= 4000
    ),

  -- Confidential administrative notes (never exposed to applicants)
  internal_notes text
    CHECK (
      internal_notes IS NULL
      OR char_length(internal_notes) <= 8000
    ),

  -- For vendor applications: linked Sanity vendor document ID on approval
  linked_vendor_sanity_id text
    CHECK (
      linked_vendor_sanity_id IS NULL
      OR char_length(btrim(linked_vendor_sanity_id)) > 0
    ),

  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Enforce at most one active (non-terminal) application per user and type
CREATE UNIQUE INDEX platform_applications_one_active_per_user_type_idx
  ON public.platform_applications (applicant_clerk_user_id, application_type)
  WHERE status IN (
    'draft',
    'submitted',
    'under_review',
    'changes_requested',
    'resubmitted'
  );

CREATE INDEX platform_applications_applicant_idx
  ON public.platform_applications (applicant_clerk_user_id, application_type, created_at DESC);

CREATE INDEX platform_applications_type_status_idx
  ON public.platform_applications (application_type, status, updated_at DESC);

CREATE INDEX platform_applications_status_created_idx
  ON public.platform_applications (status, created_at DESC);

CREATE INDEX platform_applications_vendor_sanity_idx
  ON public.platform_applications (linked_vendor_sanity_id)
  WHERE linked_vendor_sanity_id IS NOT NULL;

CREATE TRIGGER set_platform_applications_updated_at
BEFORE UPDATE ON public.platform_applications
FOR EACH ROW
EXECUTE FUNCTION public.set_updated_at();

-- ------------------------------------------------------------
-- 2. Private supporting documents table
-- ------------------------------------------------------------

CREATE TABLE public.platform_application_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),

  -- Nullable briefly while staged in the form before submission;
  -- strictly bound to applicant_clerk_user_id and linked on submit.
  application_id uuid
    REFERENCES public.platform_applications (id)
    ON DELETE CASCADE,

  applicant_clerk_user_id text NOT NULL
    CHECK (char_length(btrim(applicant_clerk_user_id)) > 0),

  uploaded_by_clerk_user_id text NOT NULL
    CHECK (char_length(btrim(uploaded_by_clerk_user_id)) > 0),

  application_type text NOT NULL
    CHECK (application_type IN ('vendor', 'driver', 'rider')),

  document_type text NOT NULL
    CHECK (char_length(btrim(document_type)) BETWEEN 2 AND 80),

  storage_bucket text NOT NULL DEFAULT 'platform-application-documents'
    CHECK (storage_bucket = 'platform-application-documents'),

  storage_path text NOT NULL UNIQUE
    CHECK (
      char_length(btrim(storage_path)) BETWEEN 5 AND 500
      AND storage_path NOT LIKE '%..%'
      AND storage_path NOT LIKE '/%'
    ),

  original_filename text NOT NULL
    CHECK (char_length(btrim(original_filename)) BETWEEN 1 AND 255),

  mime_type text NOT NULL
    CHECK (
      mime_type IN (
        'application/pdf',
        'image/jpeg',
        'image/png',
        'image/webp'
      )
    ),

  file_size_bytes bigint NOT NULL
    CHECK (file_size_bytes > 0 AND file_size_bytes <= 10485760),

  document_status text NOT NULL DEFAULT 'staged'
    CHECK (
      document_status IN (
        'staged',
        'uploaded',
        'verified',
        'rejected',
        'superseded'
      )
    ),

  review_note text
    CHECK (
      review_note IS NULL
      OR char_length(review_note) <= 1000
    ),

  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT platform_application_docs_owner_match_check
    CHECK (applicant_clerk_user_id = uploaded_by_clerk_user_id)
);

CREATE INDEX platform_application_documents_app_idx
  ON public.platform_application_documents (application_id, document_status, created_at DESC)
  WHERE application_id IS NOT NULL;

CREATE INDEX platform_application_documents_applicant_idx
  ON public.platform_application_documents (applicant_clerk_user_id, application_type, created_at DESC);

CREATE TRIGGER set_platform_application_documents_updated_at
BEFORE UPDATE ON public.platform_application_documents
FOR EACH ROW
EXECUTE FUNCTION public.set_updated_at();

-- ------------------------------------------------------------
-- 3. Append-only application audit logs
-- ------------------------------------------------------------

CREATE TABLE public.platform_application_audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),

  application_id uuid NOT NULL
    REFERENCES public.platform_applications (id)
    ON DELETE RESTRICT,

  actor_clerk_user_id text
    CHECK (
      actor_clerk_user_id IS NULL
      OR char_length(btrim(actor_clerk_user_id)) > 0
    ),

  actor_type text NOT NULL
    CHECK (actor_type IN ('applicant', 'admin', 'super_admin', 'system')),

  action text NOT NULL
    CHECK (char_length(btrim(action)) BETWEEN 1 AND 120),

  previous_state text,
  new_state text,

  metadata jsonb NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(metadata) = 'object'),

  request_id text,

  created_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT platform_app_audit_actor_identity_check
    CHECK (
      actor_type = 'system'
      OR actor_clerk_user_id IS NOT NULL
    )
);

CREATE INDEX platform_application_audit_logs_app_idx
  ON public.platform_application_audit_logs (application_id, created_at DESC);

CREATE INDEX platform_application_audit_logs_actor_idx
  ON public.platform_application_audit_logs (actor_clerk_user_id, created_at DESC)
  WHERE actor_clerk_user_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.prevent_platform_application_audit_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'Platform application audit records are append-only.'
    USING ERRCODE = '55000';
END;
$$;
REVOKE ALL ON FUNCTION public.prevent_platform_application_audit_mutation()
FROM PUBLIC, anon, authenticated;

CREATE TRIGGER prevent_platform_application_audit_update
BEFORE UPDATE OR DELETE ON public.platform_application_audit_logs
FOR EACH ROW
EXECUTE FUNCTION public.prevent_platform_application_audit_mutation();

-- ------------------------------------------------------------
-- 4. Independent user operational capabilities & audit logs
--    Strictly separate from primary platform roles.
-- ------------------------------------------------------------

CREATE TABLE public.platform_user_capabilities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),

  clerk_user_id text NOT NULL
    CHECK (char_length(btrim(clerk_user_id)) > 0),

  capability text NOT NULL
    CHECK (capability IN ('vendor', 'driver', 'rider')),

  status text NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'suspended', 'revoked')),

  source_application_id uuid
    REFERENCES public.platform_applications (id)
    ON DELETE SET NULL,

  granted_by_clerk_user_id text NOT NULL
    CHECK (char_length(btrim(granted_by_clerk_user_id)) > 0),

  granted_at timestamptz NOT NULL DEFAULT now(),

  updated_by_clerk_user_id text
    CHECK (
      updated_by_clerk_user_id IS NULL
      OR char_length(btrim(updated_by_clerk_user_id)) > 0
    ),

  status_reason text
    CHECK (
      status_reason IS NULL
      OR char_length(status_reason) <= 1000
    ),

  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT platform_user_capabilities_user_cap_unique
    UNIQUE (clerk_user_id, capability)
);

CREATE INDEX platform_user_capabilities_user_status_idx
  ON public.platform_user_capabilities (clerk_user_id, capability, status);

CREATE INDEX platform_user_capabilities_capability_status_idx
  ON public.platform_user_capabilities (capability, status);

CREATE TRIGGER set_platform_user_capabilities_updated_at
BEFORE UPDATE ON public.platform_user_capabilities
FOR EACH ROW
EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE public.platform_capability_audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),

  capability_record_id uuid NOT NULL
    REFERENCES public.platform_user_capabilities (id)
    ON DELETE RESTRICT,

  target_clerk_user_id text NOT NULL
    CHECK (char_length(btrim(target_clerk_user_id)) > 0),

  capability text NOT NULL
    CHECK (capability IN ('vendor', 'driver', 'rider')),

  actor_clerk_user_id text
    CHECK (
      actor_clerk_user_id IS NULL
      OR char_length(btrim(actor_clerk_user_id)) > 0
    ),

  actor_type text NOT NULL
    CHECK (actor_type IN ('admin', 'super_admin', 'system')),

  action text NOT NULL
    CHECK (char_length(btrim(action)) BETWEEN 1 AND 120),

  previous_status text,
  new_status text NOT NULL,

  reason text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(metadata) = 'object'),

  created_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT platform_cap_audit_actor_identity_check
    CHECK (
      actor_type = 'system'
      OR actor_clerk_user_id IS NOT NULL
    )
);

CREATE INDEX platform_capability_audit_logs_target_idx
  ON public.platform_capability_audit_logs (target_clerk_user_id, capability, created_at DESC);

CREATE INDEX platform_capability_audit_logs_record_idx
  ON public.platform_capability_audit_logs (capability_record_id, created_at DESC);

CREATE TRIGGER prevent_platform_capability_audit_update
BEFORE UPDATE OR DELETE ON public.platform_capability_audit_logs
FOR EACH ROW
EXECUTE FUNCTION public.prevent_platform_application_audit_mutation();

-- ------------------------------------------------------------
-- 5. Row Level Security and strict API privileges
-- ------------------------------------------------------------

ALTER TABLE public.platform_applications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_application_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_application_audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_user_capabilities ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_capability_audit_logs ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE
  public.platform_applications,
  public.platform_application_documents,
  public.platform_application_audit_logs,
  public.platform_user_capabilities,
  public.platform_capability_audit_logs
FROM PUBLIC, anon, authenticated;

GRANT SELECT, INSERT, UPDATE ON TABLE
  public.platform_applications,
  public.platform_user_capabilities
TO service_role;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  public.platform_application_documents
TO service_role;

-- Audit tables are strictly append-only even for service_role
GRANT SELECT, INSERT ON TABLE
  public.platform_application_audit_logs,
  public.platform_capability_audit_logs
TO service_role;

REVOKE UPDATE, DELETE ON TABLE
  public.platform_application_audit_logs,
  public.platform_capability_audit_logs
FROM service_role;

-- ------------------------------------------------------------
-- 6. Private Supabase Storage bucket for supporting evidence
--    Zero anonymous or authenticated storage object policies;
--    all uploads & short-lived signed URLs go through backend.
-- ------------------------------------------------------------

INSERT INTO storage.buckets (
  id,
  name,
  public,
  file_size_limit,
  allowed_mime_types
)
VALUES (
  'platform-application-documents',
  'platform-application-documents',
  false,
  10485760,
  ARRAY['application/pdf', 'image/jpeg', 'image/png', 'image/webp']
)
ON CONFLICT (id) DO UPDATE
SET
  public = false,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

-- ------------------------------------------------------------
-- 7. Transactional Application & Capability RPCs
-- ------------------------------------------------------------

-- A. Submit a new application atomically and bind staged documents
CREATE OR REPLACE FUNCTION public.submit_platform_application(
  p_applicant_clerk_user_id text,
  p_application_type text,
  p_application_reference text,
  p_submitted_data jsonb,
  p_document_ids uuid[] DEFAULT ARRAY[]::uuid[],
  p_request_id text DEFAULT NULL
)
RETURNS public.platform_applications
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_existing_id uuid;
  v_app public.platform_applications%ROWTYPE;
  v_doc_id uuid;
  v_doc public.platform_application_documents%ROWTYPE;
BEGIN
  IF p_applicant_clerk_user_id IS NULL OR char_length(btrim(p_applicant_clerk_user_id)) = 0 THEN
    RAISE EXCEPTION 'Authenticated applicant user ID is required' USING ERRCODE = '22023';
  END IF;

  IF p_application_type NOT IN ('vendor', 'driver', 'rider') THEN
    RAISE EXCEPTION 'Invalid application type' USING ERRCODE = '22023';
  END IF;

  -- Serialize checks per applicant + type via existing capability & active application check
  SELECT id
  INTO v_existing_id
  FROM public.platform_applications
  WHERE applicant_clerk_user_id = p_applicant_clerk_user_id
    AND application_type = p_application_type
    AND status IN ('draft', 'submitted', 'under_review', 'changes_requested', 'resubmitted')
  FOR UPDATE;

  IF v_existing_id IS NOT NULL THEN
    RAISE EXCEPTION 'An active application already exists for this account'
      USING ERRCODE = '23505';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.platform_user_capabilities
    WHERE clerk_user_id = p_applicant_clerk_user_id
      AND capability = p_application_type
      AND status = 'active'
  ) THEN
    RAISE EXCEPTION 'This account already holds an active capability for this type'
      USING ERRCODE = '23505';
  END IF;

  INSERT INTO public.platform_applications (
    application_reference,
    applicant_clerk_user_id,
    application_type,
    status,
    submitted_data,
    submission_count,
    submitted_at
  )
  VALUES (
    btrim(p_application_reference),
    btrim(p_applicant_clerk_user_id),
    p_application_type,
    'submitted',
    COALESCE(p_submitted_data, '{}'::jsonb),
    1,
    now()
  )
  RETURNING * INTO v_app;

  IF p_document_ids IS NOT NULL AND array_length(p_document_ids, 1) > 0 THEN
    FOREACH v_doc_id IN ARRAY p_document_ids LOOP
      SELECT *
      INTO v_doc
      FROM public.platform_application_documents
      WHERE id = v_doc_id
      FOR UPDATE;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'Referenced document does not exist' USING ERRCODE = 'P0002';
      END IF;

      IF v_doc.applicant_clerk_user_id <> v_app.applicant_clerk_user_id THEN
        RAISE EXCEPTION 'Unauthorized document ownership reference' USING ERRCODE = '42501';
      END IF;

      IF v_doc.application_type <> v_app.application_type THEN
        RAISE EXCEPTION 'Document application type mismatch' USING ERRCODE = '22023';
      END IF;

      IF v_doc.application_id IS NOT NULL OR v_doc.document_status <> 'staged' THEN
        RAISE EXCEPTION 'Document is already bound to another submission' USING ERRCODE = '22023';
      END IF;

      UPDATE public.platform_application_documents
      SET
        application_id = v_app.id,
        document_status = 'uploaded'
      WHERE id = v_doc.id;
    END LOOP;
  END IF;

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
    v_app.applicant_clerk_user_id,
    'applicant',
    'APPLICATION_SUBMITTED',
    NULL,
    'submitted',
    jsonb_build_object(
      'application_type', v_app.application_type,
      'document_count', COALESCE(array_length(p_document_ids, 1), 0)
    ),
    p_request_id
  );

  RETURN v_app;
END;
$$;

REVOKE ALL ON FUNCTION public.submit_platform_application(text, text, text, jsonb, uuid[], text)
FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.submit_platform_application(text, text, text, jsonb, uuid[], text)
TO service_role;

-- B. Resubmit an application after changes were requested
CREATE OR REPLACE FUNCTION public.resubmit_platform_application(
  p_application_id uuid,
  p_applicant_clerk_user_id text,
  p_submitted_data jsonb,
  p_document_ids uuid[] DEFAULT ARRAY[]::uuid[],
  p_request_id text DEFAULT NULL
)
RETURNS public.platform_applications
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_app public.platform_applications%ROWTYPE;
  v_prev_status text;
  v_doc_id uuid;
  v_doc public.platform_application_documents%ROWTYPE;
BEGIN
  SELECT *
  INTO v_app
  FROM public.platform_applications
  WHERE id = p_application_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Application not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_app.applicant_clerk_user_id <> p_applicant_clerk_user_id THEN
    RAISE EXCEPTION 'Unauthorized application access' USING ERRCODE = '42501';
  END IF;

  IF v_app.status <> 'changes_requested' THEN
    RAISE EXCEPTION 'Only applications with requested changes can be edited and resubmitted'
      USING ERRCODE = '22023';
  END IF;

  v_prev_status := v_app.status;

  UPDATE public.platform_applications
  SET
    submitted_data = COALESCE(p_submitted_data, submitted_data),
    status = 'resubmitted',
    submission_count = submission_count + 1,
    resubmitted_at = now()
  WHERE id = v_app.id
  RETURNING * INTO v_app;

  -- Bind any newly staged documents; retain already attached documents in p_document_ids
  -- and mark omitted previously-uploaded documents as superseded.
  UPDATE public.platform_application_documents
  SET document_status = 'superseded'
  WHERE application_id = v_app.id
    AND document_status IN ('uploaded', 'rejected')
    AND NOT (id = ANY(COALESCE(p_document_ids, ARRAY[]::uuid[])));

  IF p_document_ids IS NOT NULL AND array_length(p_document_ids, 1) > 0 THEN
    FOREACH v_doc_id IN ARRAY p_document_ids LOOP
      SELECT *
      INTO v_doc
      FROM public.platform_application_documents
      WHERE id = v_doc_id
      FOR UPDATE;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'Referenced document does not exist' USING ERRCODE = 'P0002';
      END IF;

      IF v_doc.applicant_clerk_user_id <> v_app.applicant_clerk_user_id THEN
        RAISE EXCEPTION 'Unauthorized document ownership reference' USING ERRCODE = '42501';
      END IF;

      IF v_doc.application_type <> v_app.application_type THEN
        RAISE EXCEPTION 'Document application type mismatch' USING ERRCODE = '22023';
      END IF;

      IF v_doc.application_id IS NOT NULL AND v_doc.application_id <> v_app.id THEN
        RAISE EXCEPTION 'Document belongs to a different application' USING ERRCODE = '42501';
      END IF;

      IF v_doc.application_id IS NULL THEN
        UPDATE public.platform_application_documents
        SET
          application_id = v_app.id,
          document_status = 'uploaded'
        WHERE id = v_doc.id;
      END IF;
    END LOOP;
  END IF;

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
    v_app.applicant_clerk_user_id,
    'applicant',
    'APPLICATION_RESUBMITTED',
    v_prev_status,
    'resubmitted',
    jsonb_build_object(
      'submission_count', v_app.submission_count,
      'document_count', COALESCE(array_length(p_document_ids, 1), 0)
    ),
    p_request_id
  );

  RETURN v_app;
END;
$$;

REVOKE ALL ON FUNCTION public.resubmit_platform_application(uuid, text, jsonb, uuid[], text)
FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.resubmit_platform_application(uuid, text, jsonb, uuid[], text)
TO service_role;

-- C. Withdraw an active application by its applicant
CREATE OR REPLACE FUNCTION public.withdraw_platform_application(
  p_application_id uuid,
  p_applicant_clerk_user_id text,
  p_reason text DEFAULT NULL,
  p_request_id text DEFAULT NULL
)
RETURNS public.platform_applications
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_app public.platform_applications%ROWTYPE;
  v_prev_status text;
  v_reason text;
BEGIN
  SELECT *
  INTO v_app
  FROM public.platform_applications
  WHERE id = p_application_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Application not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_app.applicant_clerk_user_id <> p_applicant_clerk_user_id THEN
    RAISE EXCEPTION 'Unauthorized application access' USING ERRCODE = '42501';
  END IF;

  IF v_app.status NOT IN ('draft', 'submitted', 'under_review', 'changes_requested', 'resubmitted') THEN
    RAISE EXCEPTION 'Terminal applications cannot be withdrawn' USING ERRCODE = '22023';
  END IF;

  v_prev_status := v_app.status;
  v_reason := NULLIF(btrim(p_reason), '');

  UPDATE public.platform_applications
  SET
    status = 'withdrawn',
    withdrawn_at = now(),
    applicant_feedback = COALESCE(v_reason, applicant_feedback)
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
    v_app.applicant_clerk_user_id,
    'applicant',
    'APPLICATION_WITHDRAWN',
    v_prev_status,
    'withdrawn',
    jsonb_build_object('reason', COALESCE(v_reason, 'Withdrawn by applicant')),
    p_request_id
  );

  RETURN v_app;
END;
$$;

REVOKE ALL ON FUNCTION public.withdraw_platform_application(uuid, text, text, text)
FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.withdraw_platform_application(uuid, text, text, text)
TO service_role;

-- D. Administrative non-approval review transitions
--    Actions: start_review, request_changes, reject, update_internal_notes
CREATE OR REPLACE FUNCTION public.transition_platform_application_review(
  p_application_id uuid,
  p_actor_clerk_user_id text,
  p_actor_email text,
  p_actor_type text,
  p_action text,
  p_applicant_feedback text DEFAULT NULL,
  p_internal_notes text DEFAULT NULL,
  p_request_id text DEFAULT NULL
)
RETURNS public.platform_applications
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_app public.platform_applications%ROWTYPE;
  v_prev_status text;
  v_next_status text;
  v_feedback text;
  v_notes text;
  v_audit_action text;
BEGIN
  IF p_actor_type NOT IN ('admin', 'super_admin') THEN
    RAISE EXCEPTION 'Invalid reviewer actor type' USING ERRCODE = '22023';
  END IF;

  IF p_action NOT IN ('start_review', 'request_changes', 'reject', 'update_internal_notes') THEN
    RAISE EXCEPTION 'Invalid review action' USING ERRCODE = '22023';
  END IF;

  SELECT *
  INTO v_app
  FROM public.platform_applications
  WHERE id = p_application_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Application not found' USING ERRCODE = 'P0002';
  END IF;

  -- Prevent self-review / self-rejection / self-modification by admin applicant
  IF p_action <> 'update_internal_notes'
     AND v_app.applicant_clerk_user_id = p_actor_clerk_user_id THEN
    RAISE EXCEPTION 'An applicant cannot review or make decisions on their own application'
      USING ERRCODE = '42501';
  END IF;

  v_prev_status := v_app.status;
  v_feedback := NULLIF(btrim(p_applicant_feedback), '');
  v_notes := NULLIF(btrim(p_internal_notes), '');

  IF p_action = 'start_review' THEN
    IF v_app.status NOT IN ('submitted', 'resubmitted') THEN
      RAISE EXCEPTION 'Only submitted or resubmitted applications can enter review'
        USING ERRCODE = '22023';
    END IF;
    v_next_status := 'under_review';
    v_audit_action := 'REVIEW_STARTED';

    UPDATE public.platform_applications
    SET
      status = v_next_status,
      reviewed_by_clerk_user_id = p_actor_clerk_user_id,
      reviewed_by_email = p_actor_email,
      reviewed_at = now(),
      internal_notes = COALESCE(v_notes, internal_notes)
    WHERE id = v_app.id
    RETURNING * INTO v_app;

  ELSIF p_action = 'request_changes' THEN
    IF v_app.status NOT IN ('submitted', 'under_review', 'resubmitted') THEN
      RAISE EXCEPTION 'Changes can only be requested for active applications under review'
        USING ERRCODE = '22023';
    END IF;
    IF v_feedback IS NULL OR char_length(v_feedback) < 5 THEN
      RAISE EXCEPTION 'An explanation for the applicant is required when requesting changes'
        USING ERRCODE = '22023';
    END IF;
    v_next_status := 'changes_requested';
    v_audit_action := 'CHANGES_REQUESTED';

    UPDATE public.platform_applications
    SET
      status = v_next_status,
      applicant_feedback = v_feedback,
      internal_notes = COALESCE(v_notes, internal_notes),
      reviewed_by_clerk_user_id = p_actor_clerk_user_id,
      reviewed_by_email = p_actor_email,
      reviewed_at = now()
    WHERE id = v_app.id
    RETURNING * INTO v_app;

  ELSIF p_action = 'reject' THEN
    IF v_app.status NOT IN ('submitted', 'under_review', 'resubmitted', 'changes_requested') THEN
      RAISE EXCEPTION 'Only pending or active applications can be rejected'
        USING ERRCODE = '22023';
    END IF;
    IF v_feedback IS NULL OR char_length(v_feedback) < 5 THEN
      RAISE EXCEPTION 'A clear rejection reason is required'
        USING ERRCODE = '22023';
    END IF;
    v_next_status := 'rejected';
    v_audit_action := 'APPLICATION_REJECTED';

    UPDATE public.platform_applications
    SET
      status = v_next_status,
      applicant_feedback = v_feedback,
      internal_notes = COALESCE(v_notes, internal_notes),
      reviewed_by_clerk_user_id = p_actor_clerk_user_id,
      reviewed_by_email = p_actor_email,
      reviewed_at = now(),
      rejected_at = now()
    WHERE id = v_app.id
    RETURNING * INTO v_app;

  ELSIF p_action = 'update_internal_notes' THEN
    v_next_status := v_app.status;
    v_audit_action := 'INTERNAL_NOTES_UPDATED';

    UPDATE public.platform_applications
    SET
      internal_notes = v_notes
    WHERE id = v_app.id
    RETURNING * INTO v_app;
  END IF;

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
    v_audit_action,
    v_prev_status,
    v_next_status,
    jsonb_strip_nulls(
      jsonb_build_object(
        'reviewer_email', p_actor_email,
        'applicant_feedback', v_feedback,
        'internal_notes_updated', (v_notes IS NOT NULL)
      )
    ),
    p_request_id
  );

  RETURN v_app;
END;
$$;

REVOKE ALL ON FUNCTION public.transition_platform_application_review(uuid, text, text, text, text, text, text, text)
FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.transition_platform_application_review(uuid, text, text, text, text, text, text, text)
TO service_role;

-- E. Transactional, idempotent approval + independent operational capability grant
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
BEGIN
  IF p_actor_type NOT IN ('admin', 'super_admin') THEN
    RAISE EXCEPTION 'Invalid reviewer actor type' USING ERRCODE = '22023';
  END IF;

  SELECT *
  INTO v_app
  FROM public.platform_applications
  WHERE id = p_application_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Application not found' USING ERRCODE = 'P0002';
  END IF;

  -- Strictly block self-approval regardless of role
  IF v_app.applicant_clerk_user_id = p_actor_clerk_user_id THEN
    RAISE EXCEPTION 'An applicant cannot approve their own application'
      USING ERRCODE = '42501';
  END IF;

  v_prev_status := v_app.status;
  v_feedback := NULLIF(btrim(p_applicant_feedback), '');
  v_notes := NULLIF(btrim(p_internal_notes), '');
  v_sanity_id := NULLIF(btrim(p_linked_vendor_sanity_id), '');

  -- Check eligible lifecycle states (allow idempotent reconciliation if already approved)
  IF v_app.status = 'approved' THEN
    v_was_already_approved := true;
  ELSIF v_app.status NOT IN ('submitted', 'under_review', 'resubmitted') THEN
    RAISE EXCEPTION 'Application in status "%" cannot be approved', v_app.status
      USING ERRCODE = '22023';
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
    -- Idempotent linking repair if previous partial step missed linked_vendor_sanity_id
    UPDATE public.platform_applications
    SET linked_vendor_sanity_id = v_sanity_id
    WHERE id = v_app.id
    RETURNING * INTO v_app;
  END IF;

  -- Check existing capability row atomically
  SELECT *
  INTO v_existing_cap
  FROM public.platform_user_capabilities
  WHERE clerk_user_id = v_app.applicant_clerk_user_id
    AND capability = v_app.application_type
  FOR UPDATE;

  IF FOUND THEN
    v_prev_cap_status := v_existing_cap.status;

    IF v_existing_cap.status <> 'active' OR v_existing_cap.source_application_id IS DISTINCT FROM v_app.id THEN
      UPDATE public.platform_user_capabilities
      SET
        status = 'active',
        source_application_id = COALESCE(source_application_id, v_app.id),
        updated_by_clerk_user_id = p_actor_clerk_user_id,
        status_reason = 'Granted via application approval'
      WHERE id = v_existing_cap.id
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
        'CAPABILITY_ACTIVATED_BY_APPROVAL',
        v_prev_cap_status,
        'active',
        'Granted via vendor application approval',
        jsonb_build_object('application_id', v_app.id)
      );
    ELSE
      v_cap := v_existing_cap;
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
      v_app.applicant_clerk_user_id,
      v_app.application_type,
      'active',
      v_app.id,
      p_actor_clerk_user_id,
      p_actor_clerk_user_id,
      'Granted via application approval'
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
      'Granted via application approval',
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

REVOKE ALL ON FUNCTION public.approve_platform_application_and_grant_capability(uuid, text, text, text, text, text, text, text)
FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.approve_platform_application_and_grant_capability(uuid, text, text, text, text, text, text, text)
TO service_role;

-- F. Explicit authorized management of operational capabilities (independent of platform role)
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
  v_prev_status text;
  v_reason text;
BEGIN
  IF p_target_clerk_user_id IS NULL OR char_length(btrim(p_target_clerk_user_id)) = 0 THEN
    RAISE EXCEPTION 'Target user ID is required' USING ERRCODE = '22023';
  END IF;

  IF p_capability NOT IN ('vendor', 'driver', 'rider') THEN
    RAISE EXCEPTION 'Invalid operational capability' USING ERRCODE = '22023';
  END IF;

  IF p_next_status NOT IN ('active', 'suspended', 'revoked') THEN
    RAISE EXCEPTION 'Invalid capability status' USING ERRCODE = '22023';
  END IF;

  IF p_actor_type NOT IN ('admin', 'super_admin', 'system') THEN
    RAISE EXCEPTION 'Invalid actor type' USING ERRCODE = '22023';
  END IF;

  v_reason := NULLIF(btrim(p_reason), '');

  SELECT *
  INTO v_existing
  FROM public.platform_user_capabilities
  WHERE clerk_user_id = btrim(p_target_clerk_user_id)
    AND capability = p_capability
  FOR UPDATE;

  IF FOUND THEN
    v_prev_status := v_existing.status;

    IF v_existing.status = p_next_status THEN
      RETURN v_existing;
    END IF;

    UPDATE public.platform_user_capabilities
    SET
      status = p_next_status,
      updated_by_clerk_user_id = p_actor_clerk_user_id,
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
      p_actor_clerk_user_id,
      p_actor_type,
      'CAPABILITY_' || upper(p_next_status),
      v_prev_status,
      p_next_status,
      v_reason,
      '{}'::jsonb
    );

    RETURN v_result;
  ELSE
    IF p_next_status <> 'active' THEN
      -- Creating a suspended/revoked record (e.g. revoking legacy capability)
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
        btrim(p_target_clerk_user_id),
        p_capability,
        p_next_status,
        p_source_application_id,
        COALESCE(p_actor_clerk_user_id, 'system'),
        p_actor_clerk_user_id,
        v_reason
      )
      RETURNING * INTO v_result;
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
        btrim(p_target_clerk_user_id),
        p_capability,
        'active',
        p_source_application_id,
        COALESCE(p_actor_clerk_user_id, 'system'),
        p_actor_clerk_user_id,
        v_reason
      )
      RETURNING * INTO v_result;
    END IF;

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
      p_actor_clerk_user_id,
      p_actor_type,
      'CAPABILITY_' || upper(p_next_status),
      NULL,
      p_next_status,
      v_reason,
      '{}'::jsonb
    );

    RETURN v_result;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.manage_user_operational_capability(text, text, text, text, text, text, uuid)
FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.manage_user_operational_capability(text, text, text, text, text, text, uuid)
TO service_role;
