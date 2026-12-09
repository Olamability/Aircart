BEGIN;

-- ============================================================
-- SPAAZR LOGISTICS
-- Automatically enqueue paid shipments for dispatch.
--
-- Dispatch creation is transactional with the shipment update.
-- The submitter is retained as the initiating audit actor.
-- Existing active dispatches are never duplicated or overwritten.
-- ============================================================

CREATE OR REPLACE FUNCTION public.enqueue_paid_logistics_shipment()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.payment_status = 'paid'
     AND NEW.status = 'awaiting_assignment'
  THEN
    INSERT INTO public.logistics_dispatches (
      shipment_id,
      status,
      priority,
      created_by_clerk_user_id,
      notes
    )
    VALUES (
      NEW.id,
      'open',
      'normal',
      NEW.submitted_by_clerk_user_id,
      'Automatically enqueued after payment confirmation.'
    )
    ON CONFLICT (shipment_id)
      WHERE status IN ('open', 'assigned', 'reassignment_required')
    DO NOTHING;
  END IF;

  RETURN NEW;
END;
$$;

-- Replace the trigger safely if this migration is reapplied.
DROP TRIGGER IF EXISTS
  enqueue_paid_logistics_shipment_trigger
ON public.logistics_shipments;

CREATE TRIGGER enqueue_paid_logistics_shipment_trigger
AFTER UPDATE OF payment_status, status
ON public.logistics_shipments
FOR EACH ROW
WHEN (
  NEW.payment_status = 'paid'
  AND NEW.status = 'awaiting_assignment'
)
EXECUTE FUNCTION public.enqueue_paid_logistics_shipment();

-- Only trusted server-side database operations should invoke
-- the trigger function directly.
REVOKE ALL ON FUNCTION
  public.enqueue_paid_logistics_shipment()
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION
  public.enqueue_paid_logistics_shipment()
TO service_role;

-- ============================================================
-- BACKFILL
-- Enqueue existing paid shipments that are still awaiting
-- assignment. This includes shipments paid before this migration.
-- ============================================================

INSERT INTO public.logistics_dispatches (
  shipment_id,
  status,
  priority,
  created_by_clerk_user_id,
  notes
)
SELECT
  s.id,
  'open',
  'normal',
  s.submitted_by_clerk_user_id,
  'Automatically enqueued after payment confirmation (backfill).'
FROM public.logistics_shipments AS s
WHERE s.payment_status = 'paid'
  AND s.status = 'awaiting_assignment'
ON CONFLICT (shipment_id)
  WHERE status IN ('open', 'assigned', 'reassignment_required')
DO NOTHING;

COMMIT;
