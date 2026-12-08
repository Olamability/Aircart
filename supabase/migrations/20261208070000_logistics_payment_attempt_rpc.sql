
BEGIN;
ALTER TABLE public.logistics_quotes
  ADD COLUMN payment_expires_at timestamptz;

ALTER TABLE public.logistics_quotes
  ADD CONSTRAINT logistics_quotes_payment_expiry_check
  CHECK (
    (
      status = 'accepted'
      AND payment_expires_at IS NOT NULL
    )
    OR (
      status <> 'accepted'
      AND payment_expires_at IS NULL
    )
  );

CREATE INDEX logistics_quotes_payment_expiry_idx
  ON public.logistics_quotes (payment_expires_at)
  WHERE status = 'accepted';

CREATE OR REPLACE FUNCTION public.create_logistics_payment_attempt(
  p_user_id text,
  p_shipment_id uuid,
  p_idempotency_key text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_shipment public.logistics_shipments%ROWTYPE;
  v_quote public.logistics_quotes%ROWTYPE;
  v_payment public.logistics_payments%ROWTYPE;
  v_scoped_key text;
BEGIN
  IF p_user_id IS NULL
     OR btrim(p_user_id) = ''
     OR p_shipment_id IS NULL
     OR p_idempotency_key IS NULL
     OR char_length(btrim(p_idempotency_key)) NOT BETWEEN 8 AND 200
  THEN
    RAISE EXCEPTION 'Invalid payment request.'
      USING ERRCODE = '22023';
  END IF;

  -- Scope the caller's key to their identity and shipment.
  v_scoped_key := 'logistics:' || md5(
    p_user_id || ':' ||
    p_shipment_id::text || ':' ||
    btrim(p_idempotency_key)
  );

  -- Serialize payment attempts for this shipment.
  SELECT *
  INTO v_shipment
  FROM public.logistics_shipments
  WHERE id = p_shipment_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Shipment not found.'
      USING ERRCODE = 'P0002';
  END IF;

  -- Enforce shipment ownership independently of API authorization.
  IF v_shipment.owner_type = 'customer' THEN
    IF v_shipment.customer_clerk_user_id IS DISTINCT FROM p_user_id THEN
      RAISE EXCEPTION 'You are not authorized to pay for this shipment.'
        USING ERRCODE = '42501';
    END IF;

  ELSIF v_shipment.owner_type = 'business' THEN
    IF NOT EXISTS (
      SELECT 1
      FROM public.logistics_businesses b
      JOIN public.logistics_business_members m
        ON m.business_id = b.id
      WHERE b.id = v_shipment.business_id
        AND b.status = 'active'
        AND m.clerk_user_id = p_user_id
        AND m.status = 'active'
        AND m.membership_role IN ('owner', 'admin')
    ) THEN
      RAISE EXCEPTION 'An active business owner or admin is required.'
        USING ERRCODE = '42501';
    END IF;

  ELSE
    RAISE EXCEPTION 'Invalid shipment ownership.'
      USING ERRCODE = '22023';
  END IF;

  IF v_shipment.payment_status IN (
    'paid',
    'partially_refunded',
    'refunded'
  ) THEN
    RAISE EXCEPTION 'This shipment has already been paid.'
      USING ERRCODE = '23505';
  END IF;

  IF v_shipment.status NOT IN ('requested', 'confirmed') THEN
    RAISE EXCEPTION 'This shipment is not available for payment.'
      USING ERRCODE = '22023';
  END IF;

  IF v_shipment.quote_id IS NULL THEN
    RAISE EXCEPTION 'Shipment has no associated quote.'
      USING ERRCODE = '22023';
  END IF;

  SELECT *
  INTO v_quote
  FROM public.logistics_quotes
  WHERE id = v_shipment.quote_id
  FOR SHARE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Shipment quote not found.'
      USING ERRCODE = 'P0002';
  END IF;

  IF v_quote.status IS DISTINCT FROM 'accepted'
     OR v_quote.payment_expires_at IS NULL
     OR v_quote.payment_expires_at <= now()
  THEN
    RAISE EXCEPTION 'The accepted quote payment window has expired or is no longer valid.'
      USING ERRCODE = '22023';
  END IF;

  IF v_quote.owner_type IS DISTINCT FROM v_shipment.owner_type
     OR (
       v_shipment.owner_type = 'customer'
       AND v_quote.customer_clerk_user_id
           IS DISTINCT FROM v_shipment.customer_clerk_user_id
     )
     OR (
       v_shipment.owner_type = 'business'
       AND v_quote.business_id IS DISTINCT FROM v_shipment.business_id
     )
  THEN
    RAISE EXCEPTION 'Quote ownership does not match shipment ownership.'
      USING ERRCODE = '22023';
  END IF;

  IF v_quote.total_amount <= 0
     OR v_quote.currency <> 'NGN'
  THEN
    RAISE EXCEPTION 'Quote amount or currency is not supported for payment.'
      USING ERRCODE = '22023';
  END IF;

  -- Repeated requests with the same idempotency key reuse the same record.
  SELECT *
  INTO v_payment
  FROM public.logistics_payments
  WHERE idempotency_key = v_scoped_key;

  IF FOUND THEN
    IF v_payment.shipment_id IS DISTINCT FROM v_shipment.id
       OR v_payment.quote_id IS DISTINCT FROM v_quote.id
       OR v_payment.amount IS DISTINCT FROM v_quote.total_amount
       OR v_payment.currency IS DISTINCT FROM v_quote.currency
    THEN
      RAISE EXCEPTION 'Existing payment does not match the accepted quote.'
        USING ERRCODE = '22023';
    END IF;
    RETURN jsonb_build_object(
      'payment_id', v_payment.id,
      'payment_reference', v_payment.payment_reference,
      'amount', v_payment.amount,
      'currency', v_payment.currency,
      'status', v_payment.status,
      'stripe_checkout_session_id', v_payment.stripe_checkout_session_id,
      'checkout_expires_at', v_payment.checkout_expires_at,
      'reused', true
    );
  END IF;

  -- A different request key must not create a second pending attempt.
  SELECT *
  INTO v_payment
  FROM public.logistics_payments
  WHERE shipment_id = p_shipment_id
    AND status = 'pending'
  ORDER BY created_at DESC
  LIMIT 1;

  IF FOUND THEN
    IF v_payment.shipment_id IS DISTINCT FROM v_shipment.id
       OR v_payment.quote_id IS DISTINCT FROM v_quote.id
       OR v_payment.amount IS DISTINCT FROM v_quote.total_amount
       OR v_payment.currency IS DISTINCT FROM v_quote.currency
    THEN
      RAISE EXCEPTION 'Existing payment does not match the accepted quote.'
        USING ERRCODE = '22023';
    END IF;
    RETURN jsonb_build_object(
      'payment_id', v_payment.id,
      'payment_reference', v_payment.payment_reference,
      'amount', v_payment.amount,
      'currency', v_payment.currency,
      'status', v_payment.status,
      'stripe_checkout_session_id', v_payment.stripe_checkout_session_id,
      'checkout_expires_at', v_payment.checkout_expires_at,
      'reused', true
    );
  END IF;

  INSERT INTO public.logistics_payments (
    payment_reference,
    shipment_id,
    quote_id,
    idempotency_key,
    amount,
    currency,
    status
  )
  VALUES (
    'SPZL-' || upper(replace(gen_random_uuid()::text, '-', '')),
    v_shipment.id,
    v_quote.id,
    v_scoped_key,
    v_quote.total_amount,
    v_quote.currency,
    'pending'
  )
  RETURNING * INTO v_payment;

  UPDATE public.logistics_shipments
  SET payment_status = 'pending'
  WHERE id = v_shipment.id;

  RETURN jsonb_build_object(
    'payment_id', v_payment.id,
    'payment_reference', v_payment.payment_reference,
    'amount', v_payment.amount,
    'currency', v_payment.currency,
    'status', v_payment.status,
    'stripe_checkout_session_id', v_payment.stripe_checkout_session_id,
    'checkout_expires_at', v_payment.checkout_expires_at,
    'reused', false
  );
END;
$$;

REVOKE ALL ON FUNCTION public.create_logistics_payment_attempt(
  text, uuid, text
) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.create_logistics_payment_attempt(
  text, uuid, text
) TO service_role;

COMMIT;
