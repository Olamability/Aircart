
BEGIN;

-- ============================================================
-- SPAAZR LOGISTICS PAYMENT FOUNDATION
-- One row per Stripe payment attempt.
-- Existing marketplace payment tables and workflows untouched.
-- ============================================================

CREATE TABLE public.logistics_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),

  payment_reference text NOT NULL UNIQUE,

  shipment_id uuid NOT NULL
    REFERENCES public.logistics_shipments(id) ON DELETE RESTRICT,

  quote_id uuid NOT NULL
    REFERENCES public.logistics_quotes(id) ON DELETE RESTRICT,

  idempotency_key text NOT NULL UNIQUE,

  amount numeric(12,2) NOT NULL,
  currency text NOT NULL DEFAULT 'NGN',

  status text NOT NULL DEFAULT 'pending',

  stripe_checkout_session_id text UNIQUE,
  stripe_payment_intent_id text UNIQUE,
  stripe_customer_id text,

  checkout_expires_at timestamptz,

  paid_at timestamptz,
  failed_at timestamptz,
  refunded_at timestamptz,

  failure_code text,
  failure_message text,

  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT logistics_payments_reference_check
    CHECK (char_length(btrim(payment_reference)) BETWEEN 5 AND 100),

  CONSTRAINT logistics_payments_idempotency_check
    CHECK (char_length(btrim(idempotency_key)) BETWEEN 8 AND 200),

  CONSTRAINT logistics_payments_amount_check
    CHECK (amount > 0),

  CONSTRAINT logistics_payments_currency_check
    CHECK (currency ~ '^[A-Z]{3}$'),

  CONSTRAINT logistics_payments_status_check
    CHECK (
      status IN (
        'pending',
        'paid',
        'failed',
        'cancelled',
        'refunded'
      )
    ),

  CONSTRAINT logistics_payments_stripe_session_check
    CHECK (
      stripe_checkout_session_id IS NULL
      OR char_length(btrim(stripe_checkout_session_id)) > 0
    ),

  CONSTRAINT logistics_payments_payment_intent_check
    CHECK (
      stripe_payment_intent_id IS NULL
      OR char_length(btrim(stripe_payment_intent_id)) > 0
    )
);

-- Query attempts belonging to a shipment.
CREATE INDEX logistics_payments_shipment_idx
  ON public.logistics_payments (shipment_id, created_at DESC);

-- Query payments by quote.
CREATE INDEX logistics_payments_quote_idx
  ON public.logistics_payments (quote_id, created_at DESC);

-- Operational payment reconciliation.
CREATE INDEX logistics_payments_status_idx
  ON public.logistics_payments (status, created_at DESC);

-- At most one active payment attempt per shipment.
CREATE UNIQUE INDEX logistics_payments_one_pending_per_shipment
  ON public.logistics_payments (shipment_id)
  WHERE status = 'pending';

-- At most one successful payment per shipment.
CREATE UNIQUE INDEX logistics_payments_one_paid_per_shipment
  ON public.logistics_payments (shipment_id)
  WHERE status = 'paid';


-- ============================================================
-- STRIPE WEBHOOK EVENT DEDUPLICATION
-- An event is recorded in the same database transaction as
-- its corresponding payment/shipment state change.
-- ============================================================

CREATE TABLE public.logistics_stripe_events (
  event_id text PRIMARY KEY,

  event_type text NOT NULL,

  payment_id uuid
    REFERENCES public.logistics_payments(id) ON DELETE RESTRICT,

  stripe_checkout_session_id text,

  processed_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT logistics_stripe_events_id_check
    CHECK (char_length(btrim(event_id)) BETWEEN 5 AND 255),

  CONSTRAINT logistics_stripe_events_type_check
    CHECK (char_length(btrim(event_type)) BETWEEN 5 AND 150)
);

CREATE INDEX logistics_stripe_events_payment_idx
  ON public.logistics_stripe_events (payment_id, processed_at DESC)
  WHERE payment_id IS NOT NULL;


-- ============================================================
-- IMMUTABLE PAYMENT FINANCIAL IDENTITY
-- A payment attempt cannot be reassigned to another shipment
-- or quote, or have its amount/currency altered after creation.
-- Stripe identifiers may be attached once, but not replaced.
-- ============================================================

CREATE OR REPLACE FUNCTION public.protect_logistics_payment_identity()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.shipment_id IS DISTINCT FROM OLD.shipment_id
     OR NEW.quote_id IS DISTINCT FROM OLD.quote_id
     OR NEW.amount IS DISTINCT FROM OLD.amount
     OR NEW.currency IS DISTINCT FROM OLD.currency
     OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key
     OR NEW.payment_reference IS DISTINCT FROM OLD.payment_reference
  THEN
    RAISE EXCEPTION
      'Logistics payment financial identity cannot be changed.';
  END IF;

  IF OLD.stripe_checkout_session_id IS NOT NULL
     AND NEW.stripe_checkout_session_id
         IS DISTINCT FROM OLD.stripe_checkout_session_id
  THEN
    RAISE EXCEPTION
      'Stripe Checkout Session reference cannot be replaced.';
  END IF;

  IF OLD.stripe_payment_intent_id IS NOT NULL
     AND NEW.stripe_payment_intent_id
         IS DISTINCT FROM OLD.stripe_payment_intent_id
  THEN
    RAISE EXCEPTION
      'Stripe Payment Intent reference cannot be replaced.';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER logistics_payments_identity_protection
  BEFORE UPDATE ON public.logistics_payments
  FOR EACH ROW
  EXECUTE FUNCTION public.protect_logistics_payment_identity();


-- Keep updated_at consistent.
CREATE TRIGGER logistics_payments_set_updated_at
  BEFORE UPDATE ON public.logistics_payments
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();


-- ============================================================
-- ACCESS CONTROL
-- Only trusted server-side service_role may access these tables.
-- ============================================================

ALTER TABLE public.logistics_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.logistics_stripe_events ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.logistics_payments
  FROM PUBLIC, anon, authenticated;

REVOKE ALL ON public.logistics_stripe_events
  FROM PUBLIC, anon, authenticated;

GRANT SELECT, INSERT, UPDATE
  ON public.logistics_payments
  TO service_role;

GRANT SELECT, INSERT
  ON public.logistics_stripe_events
  TO service_role;

REVOKE ALL ON FUNCTION public.protect_logistics_payment_identity()
  FROM PUBLIC, anon, authenticated;

COMMIT;
