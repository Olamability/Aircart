BEGIN;

-- Pricing rules must be approved before activation.
ALTER TABLE public.logistics_pricing_rules
  ADD COLUMN approval_status text NOT NULL DEFAULT 'draft',
  ADD COLUMN created_by_clerk_user_id text,
  ADD COLUMN submitted_by_clerk_user_id text,
  ADD COLUMN submitted_at timestamptz,
  ADD COLUMN approved_by_clerk_user_id text,
  ADD COLUMN approved_at timestamptz,
  ADD COLUMN rejected_by_clerk_user_id text,
  ADD COLUMN rejected_at timestamptz,
  ADD COLUMN rejection_reason text;

-- Existing rules must not remain active without approval.
UPDATE public.logistics_pricing_rules
SET is_active = false,
    approval_status = 'draft';

ALTER TABLE public.logistics_pricing_rules
  ALTER COLUMN is_active SET DEFAULT false,
  ALTER COLUMN created_by_clerk_user_id SET NOT NULL;

ALTER TABLE public.logistics_pricing_rules
  ADD CONSTRAINT logistics_pricing_rules_approval_status_check
    CHECK (
      approval_status IN (
        'draft',
        'pending_approval',
        'approved',
        'rejected'
      )
    ),
  ADD CONSTRAINT logistics_pricing_rules_activation_check
    CHECK (NOT is_active OR approval_status = 'approved'),
  ADD CONSTRAINT logistics_pricing_rules_approval_metadata_check
    CHECK (
      (approval_status <> 'pending_approval'
        OR (submitted_by_clerk_user_id IS NOT NULL AND submitted_at IS NOT NULL))
      AND
      (approval_status <> 'approved'
        OR (approved_by_clerk_user_id IS NOT NULL AND approved_at IS NOT NULL))
      AND
      (approval_status <> 'rejected'
        OR (
          rejected_by_clerk_user_id IS NOT NULL
          AND rejected_at IS NOT NULL
          AND rejection_reason IS NOT NULL
          AND char_length(btrim(rejection_reason)) BETWEEN 5 AND 1000
        ))
    );

CREATE INDEX logistics_pricing_rules_approval_status_idx
  ON public.logistics_pricing_rules (approval_status, created_at DESC);

CREATE INDEX logistics_pricing_rules_creator_idx
  ON public.logistics_pricing_rules (created_by_clerk_user_id);

COMMIT;
