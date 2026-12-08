
BEGIN;

CREATE OR REPLACE FUNCTION public.process_logistics_stripe_webhook(
  p_event_id text,
  p_event_type text,
  p_payment_id uuid,
  p_session_id text,
  p_payment_intent_id text,
  p_amount_total bigint,
  p_currency text,
  p_outcome text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_payment public.logistics_payments%ROWTYPE;
  v_shipment public.logistics_shipments%ROWTYPE;
  v_existing_event public.logistics_stripe_events%ROWTYPE;
  v_inserted_count integer;
  v_expected_amount bigint;
BEGIN
  -- Validate the webhook payload before accessing financial records.
  IF p_event_id IS NULL
     OR char_length(btrim(p_event_id)) NOT BETWEEN 5 AND 255
     OR p_event_type IS NULL
     OR char_length(btrim(p_event_type)) NOT BETWEEN 5 AND 150
     OR p_payment_id IS NULL
     OR p_session_id IS NULL
     OR btrim(p_session_id) = ''
     OR p_currency IS NULL
     OR p_outcome IS NULL
     OR p_outcome NOT IN ('paid', 'expired', 'failed')
  THEN
    RAISE EXCEPTION 'Invalid Logistics webhook payload.'
      USING ERRCODE = '22023';
  END IF;

  IF p_event_type NOT IN (
    'checkout.session.completed',
    'checkout.session.async_payment_succeeded',
    'checkout.session.async_payment_failed',
    'checkout.session.expired'
  ) THEN
    RAISE EXCEPTION 'Unsupported Logistics Stripe event type.'
      USING ERRCODE = '22023';
  END IF;

  -- Enforce the expected outcome for each Stripe event type.
  IF (
    p_event_type IN (
      'checkout.session.completed',
      'checkout.session.async_payment_succeeded'
    )
    AND p_outcome <> 'paid'
  ) OR (
    p_event_type = 'checkout.session.async_payment_failed'
    AND p_outcome <> 'failed'
  ) OR (
    p_event_type = 'checkout.session.expired'
    AND p_outcome <> 'expired'
  ) THEN
    RAISE EXCEPTION 'Stripe event type does not match payment outcome.'
      USING ERRCODE = '22023';
  END IF;

  -- Lock the payment record to serialize concurrent webhook processing.
  SELECT *
  INTO v_payment
  FROM public.logistics_payments
  WHERE id = p_payment_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Logistics payment record not found.'
      USING ERRCODE = 'P0002';
  END IF;

  -- Never accept an event for a different Checkout Session.
  IF v_payment.stripe_checkout_session_id IS NULL
     OR v_payment.stripe_checkout_session_id <> p_session_id
  THEN
    RAISE EXCEPTION 'Stripe Checkout Session does not match payment record.'
      USING ERRCODE = '22023';
  END IF;

  -- Verify currency for every event.
  IF lower(v_payment.currency) <> lower(p_currency) THEN
    RAISE EXCEPTION 'Stripe currency does not match payment record.'
      USING ERRCODE = '22023';
  END IF;

  -- Successful payments must match the exact expected Stripe amount.
  IF p_outcome = 'paid' THEN
    IF p_amount_total IS NULL OR p_amount_total <= 0 THEN
      RAISE EXCEPTION 'Paid Stripe session has an invalid amount.'
        USING ERRCODE = '22023';
    END IF;

    v_expected_amount := round(v_payment.amount * 100)::bigint;

    IF p_amount_total <> v_expected_amount THEN
      RAISE EXCEPTION 'Stripe amount does not match the stored Logistics quote.'
        USING ERRCODE = '22023';
    END IF;
  END IF;

  -- Lock the associated shipment and verify the quote relationship.
  SELECT *
  INTO v_shipment
  FROM public.logistics_shipments
  WHERE id = v_payment.shipment_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Associated Logistics shipment not found.'
      USING ERRCODE = 'P0002';
  END IF;

  IF v_shipment.quote_id IS DISTINCT FROM v_payment.quote_id THEN
    RAISE EXCEPTION 'Payment quote does not match shipment quote.'
      USING ERRCODE = '22023';
  END IF;

  -- Check for a previously processed Stripe event.
  SELECT *
  INTO v_existing_event
  FROM public.logistics_stripe_events
  WHERE event_id = p_event_id;

  IF FOUND THEN
    IF v_existing_event.payment_id IS DISTINCT FROM p_payment_id
       OR v_existing_event.stripe_checkout_session_id IS DISTINCT FROM p_session_id
       OR v_existing_event.event_type IS DISTINCT FROM p_event_type
    THEN
      RAISE EXCEPTION 'Stripe event ID was previously used for a different payment.'
        USING ERRCODE = '23505';
    END IF;

    RETURN jsonb_build_object(
      'success', true,
      'result', 'duplicate',
      'payment_id', p_payment_id,
      'shipment_id', v_payment.shipment_id
    );
  END IF;

  -- Record the event inside the same transaction as the financial updates.
  INSERT INTO public.logistics_stripe_events (
    event_id,
    event_type,
    payment_id,
    stripe_checkout_session_id
  )
  VALUES (
    p_event_id,
    p_event_type,
    p_payment_id,
    p_session_id
  )
  ON CONFLICT (event_id) DO NOTHING;

  GET DIAGNOSTICS v_inserted_count = ROW_COUNT;

  -- A concurrent webhook may have inserted the event first.
  IF v_inserted_count = 0 THEN
    SELECT *
    INTO v_existing_event
    FROM public.logistics_stripe_events
    WHERE event_id = p_event_id;

    IF v_existing_event.payment_id IS DISTINCT FROM p_payment_id
       OR v_existing_event.stripe_checkout_session_id IS DISTINCT FROM p_session_id
       OR v_existing_event.event_type IS DISTINCT FROM p_event_type
    THEN
      RAISE EXCEPTION 'Stripe event ID conflicts with another payment.'
        USING ERRCODE = '23505';
    END IF;

    RETURN jsonb_build_object(
      'success', true,
      'result', 'duplicate',
      'payment_id', p_payment_id,
      'shipment_id', v_payment.shipment_id
    );
  END IF;

  -- A paid payment must never be downgraded by a later expired/failed event.
  IF v_payment.status = 'paid' THEN
    RETURN jsonb_build_object(
      'success', true,
      'result', 'already_paid',
      'payment_id', p_payment_id,
      'shipment_id', v_payment.shipment_id
    );
  END IF;

  IF v_payment.status = 'refunded' THEN
    RAISE EXCEPTION 'A refunded payment cannot be marked paid again.'
      USING ERRCODE = '22023';
  END IF;

  IF p_outcome = 'paid' THEN
    -- A cancelled shipment must not enter the dispatch workflow.
    IF v_shipment.status IN (
      'cancelled',
      'returned',
      'completed'
    ) THEN
      RAISE EXCEPTION 'Payment cannot be accepted for this shipment status.'
        USING ERRCODE = '22023';
    END IF;

    IF v_shipment.payment_status IN (
      'paid',
      'partially_refunded',
      'refunded'
    ) THEN
      RAISE EXCEPTION 'Shipment already has a completed or refunded payment.'
        USING ERRCODE = '23505';
    END IF;

    IF v_shipment.status NOT IN (
      'requested',
      'confirmed',
      'awaiting_assignment'
    ) THEN
      RAISE EXCEPTION 'Shipment is not in a payable status.'
        USING ERRCODE = '22023';
    END IF;

    -- Do not replace an existing Stripe Payment Intent reference.
    IF v_payment.stripe_payment_intent_id IS NOT NULL
       AND p_payment_intent_id IS NOT NULL
       AND v_payment.stripe_payment_intent_id <> p_payment_intent_id
    THEN
      RAISE EXCEPTION 'Stripe Payment Intent does not match payment record.'
        USING ERRCODE = '22023';
    END IF;

    UPDATE public.logistics_payments
    SET
      status = 'paid',
      stripe_payment_intent_id = COALESCE(
        stripe_payment_intent_id,
        NULLIF(p_payment_intent_id, '')
      ),
      paid_at = COALESCE(paid_at, now()),
      failed_at = NULL,
      failure_code = NULL,
      failure_message = NULL
    WHERE id = p_payment_id;

    UPDATE public.logistics_shipments
    SET
      payment_status = 'paid',
      status = CASE
        WHEN status IN ('requested', 'confirmed')
          THEN 'awaiting_assignment'
        ELSE status
      END
    WHERE id = v_shipment.id;

    RETURN jsonb_build_object(
      'success', true,
      'result', 'paid',
      'payment_id', p_payment_id,
      'shipment_id', v_shipment.id
    );
  END IF;

  -- Expired and failed Checkout Sessions remain retryable.
  IF p_outcome IN ('expired', 'failed') THEN
    IF v_payment.status = 'pending' THEN
      UPDATE public.logistics_payments
      SET
        status = CASE
          WHEN p_outcome = 'expired' THEN 'cancelled'
          ELSE 'failed'
        END,
        failed_at = COALESCE(failed_at, now()),
        failure_code = p_event_type,
        failure_message = CASE
          WHEN p_outcome = 'expired'
            THEN 'Stripe Checkout Session expired.'
          ELSE 'Stripe payment attempt failed.'
        END
      WHERE id = p_payment_id;

      UPDATE public.logistics_shipments
      SET payment_status = 'failed'
      WHERE id = v_shipment.id
        AND payment_status IN ('unpaid', 'pending');
    END IF;

    RETURN jsonb_build_object(
      'success', true,
      'result', p_outcome,
      'payment_id', p_payment_id,
      'shipment_id', v_shipment.id
    );
  END IF;

  RAISE EXCEPTION 'Unsupported Logistics payment outcome.'
    USING ERRCODE = '22023';
END;
$$;

-- Only the trusted server-side service role may invoke this function.
REVOKE ALL ON FUNCTION public.process_logistics_stripe_webhook(
  text, text, uuid, text, text, bigint, text, text
) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.process_logistics_stripe_webhook(
  text, text, uuid, text, text, bigint, text, text
) TO service_role;

COMMIT;
