import { clerkClient } from "@clerk/nextjs/server";
import { NextRequest, NextResponse } from "next/server";

import stripe from "@/lib/stripe";
import { authenticateMobileRequest } from "@/lib/mobileAuth";
import { getCorsHeaders } from "@/lib/cors";
import { getLogisticsAuthorization } from "@/lib/logistics/authorization";
import { permissions } from "@/lib/permissions";
import { supabaseAdmin } from "@/lib/supabase/admin";

export const runtime = "nodejs";

type CheckoutPlatform = "web" | "ios" | "android";
type JsonObject = Record<string, unknown>;

interface PaymentRequestBody {
  shipmentId?: unknown;
  platform?: unknown;
  idempotencyKey?: unknown;
}

interface PaymentAttempt {
  payment_id: string;
  payment_reference: string;
  amount: string | number;
  currency: string;
  status: string;
  stripe_checkout_session_id: string | null;
  checkout_expires_at: string | null;
  reused: boolean;
}

function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isPaymentAttempt(value: unknown): value is PaymentAttempt {
  if (!isObject(value)) return false;

  return (
    typeof value.payment_id === "string" &&
    typeof value.payment_reference === "string" &&
    (typeof value.amount === "string" || typeof value.amount === "number") &&
    typeof value.currency === "string" &&
    typeof value.status === "string" &&
    (value.stripe_checkout_session_id === null ||
      typeof value.stripe_checkout_session_id === "string")
  );
}

/**
 * Convert a decimal NGN amount into kobo without floating-point arithmetic.
 */
function nairaToKobo(value: string | number): number {
  const amount = String(value).trim();
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(amount);

  if (!match) {
    throw new Error("The stored payment amount is invalid.");
  }

  const naira = Number(match[1]);
  const kobo = Number((match[2] ?? "").padEnd(2, "0") || "0");

  if (
    !Number.isSafeInteger(naira) ||
    !Number.isSafeInteger(kobo) ||
    naira < 0
  ) {
    throw new Error(
      "The stored payment amount is outside the supported range.",
    );
  }

  if (naira > Math.floor((Number.MAX_SAFE_INTEGER - kobo) / 100)) {
    throw new Error(
      "The stored payment amount is outside the supported range.",
    );
  }

  const result = naira * 100 + kobo;

  if (!Number.isSafeInteger(result) || result <= 0) {
    throw new Error("The stored payment amount is invalid.");
  }

  return result;
}

async function ensureActiveClerkUser(userId: string) {
  const clerk = await clerkClient();
  const user = await clerk.users.getUser(userId);

  return !user.banned && !user.locked ? user : null;
}

async function getActiveBusinessMembershipRole(
  userId: string,
  businessId: string,
): Promise<"owner" | "admin" | "member" | null> {
  const { data: business, error: businessError } = await supabaseAdmin
    .from("logistics_businesses")
    .select("id")
    .eq("id", businessId)
    .eq("status", "active")
    .maybeSingle();

  if (businessError) throw businessError;
  if (!business) return null;

  const { data: membership, error: membershipError } = await supabaseAdmin
    .from("logistics_business_members")
    .select("membership_role")
    .eq("business_id", businessId)
    .eq("clerk_user_id", userId)
    .eq("status", "active")
    .maybeSingle();

  if (membershipError) throw membershipError;

  const role = membership?.membership_role;

  if (role === "owner" || role === "admin" || role === "member") {
    return role;
  }

  return null;
}

async function getExistingCheckoutSession(sessionId: string) {
  const session = await stripe.checkout.sessions.retrieve(sessionId);

  if (session.status === "open" && session.url) {
    return {
      checkoutUrl: session.url,
      sessionId: session.id,
      expiresAt: session.expires_at,
    };
  }

  return null;
}

export async function OPTIONS(request: NextRequest) {
  return new NextResponse(null, {
    status: 204,
    headers: getCorsHeaders(request),
  });
}

export async function POST(request: NextRequest) {
  const headers = getCorsHeaders(request);

  try {
    // 1. Authenticate the caller.
    const authenticatedUser = await authenticateMobileRequest(request);

    if (!authenticatedUser) {
      return NextResponse.json(
        { error: "Your session has expired. Please sign in again." },
        { status: 401, headers },
      );
    }

    const userId = authenticatedUser.userId;

    // 2. Validate the request body.
    let body: PaymentRequestBody;

    try {
      body = (await request.json()) as PaymentRequestBody;
    } catch {
      return NextResponse.json(
        { error: "Invalid payment request body." },
        { status: 400, headers },
      );
    }

    if (
      typeof body.shipmentId !== "string" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
        body.shipmentId,
      )
    ) {
      return NextResponse.json(
        { error: "A valid shipment ID is required." },
        { status: 400, headers },
      );
    }

    if (
      body.platform !== "web" &&
      body.platform !== "ios" &&
      body.platform !== "android"
    ) {
      return NextResponse.json(
        { error: "A valid checkout platform is required." },
        { status: 400, headers },
      );
    }

    if (
      typeof body.idempotencyKey !== "string" ||
      body.idempotencyKey.trim().length < 8 ||
      body.idempotencyKey.trim().length > 200
    ) {
      return NextResponse.json(
        { error: "A valid payment idempotency key is required." },
        { status: 400, headers },
      );
    }

    const shipmentId = body.shipmentId;
    const idempotencyKey = body.idempotencyKey.trim();
    const platform = body.platform as CheckoutPlatform;

    // 3. Reject banned or locked accounts.
    const user = await ensureActiveClerkUser(userId);

    if (!user) {
      return NextResponse.json(
        {
          error: "Your account is not permitted to make this payment.",
        },
        { status: 403, headers },
      );
    }

    // 4. Load the shipment. The RPC independently verifies ownership.
    const { data: shipment, error: shipmentError } = await supabaseAdmin
      .from("logistics_shipments")
      .select(
        "id, owner_type, customer_clerk_user_id, business_id, quote_id, status, payment_status",
      )
      .eq("id", shipmentId)
      .maybeSingle();

    if (shipmentError) throw shipmentError;

    if (!shipment) {
      return NextResponse.json(
        { error: "Shipment not found." },
        { status: 404, headers },
      );
    }

    // 5. Enforce the same ownership rules as shipment creation.
    if (shipment.owner_type === "customer") {
      const authorization = await getLogisticsAuthorization(
        userId,
        permissions.logistics_shipments_manage,
      );

      if (
        (authorization.role !== "customer" && !authorization.allowed) ||
        shipment.customer_clerk_user_id !== userId
      ) {
        return NextResponse.json(
          {
            error: "You are not authorized to pay for this shipment.",
          },
          { status: 403, headers },
        );
      }
    } else if (shipment.owner_type === "business") {
      if (!shipment.business_id) {
        return NextResponse.json(
          { error: "The shipment business is invalid." },
          { status: 422, headers },
        );
      }

      const membershipRole = await getActiveBusinessMembershipRole(
        userId,
        shipment.business_id,
      );

      if (membershipRole !== "owner" && membershipRole !== "admin") {
        return NextResponse.json(
          {
            error:
              "Only active business owners and admins can pay for business shipments.",
          },
          { status: 403, headers },
        );
      }
    } else {
      return NextResponse.json(
        { error: "Invalid shipment ownership." },
        { status: 422, headers },
      );
    }

    if (!shipment.quote_id) {
      return NextResponse.json(
        { error: "This shipment has no associated quote." },
        { status: 422, headers },
      );
    }

    // 6. Read the accepted quote's validity window.
    const { data: quote, error: quoteError } = await supabaseAdmin
      .from("logistics_quotes")
      .select("id, payment_expires_at, status")
      .eq("id", shipment.quote_id)
      .maybeSingle();

    if (quoteError) throw quoteError;

    if (!quote || quote.status !== "accepted") {
      return NextResponse.json(
        { error: "An accepted quote is required for payment." },
        { status: 422, headers },
      );
    }

    if (!quote.payment_expires_at) {
      return NextResponse.json(
        { error: "The accepted quote has no payment expiry." },
        { status: 422, headers },
      );
    }

    const quoteExpiryMilliseconds = new Date(
      quote.payment_expires_at,
    ).getTime();

    if (!Number.isFinite(quoteExpiryMilliseconds)) {
      throw new Error("The accepted quote has an invalid payment expiry.");
    }

    if (quoteExpiryMilliseconds <= Date.now()) {
      return NextResponse.json(
        {
          error:
            "The payment window for this quote has expired. Please request a new quote.",
        },
        { status: 422, headers },
      );
    }

    // 7. Resolve the approved browser/native checkout flow.
    const requestOrigin = request.headers.get("origin");
    const approvedWebOrigin = headers.get("Access-Control-Allow-Origin");

    const isApprovedBrowserRequest =
      Boolean(requestOrigin) && approvedWebOrigin === requestOrigin;

    const isWebCheckout = platform === "web" || isApprovedBrowserRequest;

    if (isWebCheckout && !isApprovedBrowserRequest) {
      return NextResponse.json(
        {
          error: "This browser origin is not approved for checkout.",
        },
        { status: 403, headers },
      );
    }

    // The server determines the actual checkout platform.
    // An approved browser request must always return to the website,
    // regardless of the platform value supplied by the client.
    const checkoutPlatform: CheckoutPlatform = isWebCheckout ? "web" : platform;

    const baseUrl = process.env.NEXT_PUBLIC_BASE_URL;

    if (!baseUrl) {
      throw new Error("The checkout base URL is not configured.");
    }

    const normalizedBaseUrl = baseUrl.replace(/\/+$/, "");

    const successUrl =
      `${normalizedBaseUrl}/api/mobile/logistics/payments/return` +
      "?session_id={CHECKOUT_SESSION_ID}";

    const cancelUrl =
      `${normalizedBaseUrl}/api/mobile/logistics/payments/return/cancel` +
      `?platform=${encodeURIComponent(checkoutPlatform)}` +
      `&shipment_id=${encodeURIComponent(shipmentId)}`;

    // 8. Get the payment record through the protected database RPC.
    const { data: attemptData, error: attemptError } = await supabaseAdmin.rpc(
      "create_logistics_payment_attempt",
      {
        p_user_id: userId,
        p_shipment_id: shipmentId,
        p_idempotency_key: idempotencyKey,
      },
    );

    if (attemptError) {
      console.error("Logistics payment attempt RPC failed:", attemptError);

      return NextResponse.json(
        {
          error:
            "Unable to prepare payment. Please check the shipment and accepted quote.",
        },
        { status: 422, headers },
      );
    }

    if (!isPaymentAttempt(attemptData)) {
      throw new Error("The payment service returned an invalid response.");
    }

    const payment = attemptData;

    if (payment.status !== "pending") {
      return NextResponse.json(
        {
          error: "This payment attempt is no longer payable.",
          paymentReference: payment.payment_reference,
          status: payment.status,
        },
        { status: 409, headers },
      );
    }

    // 9. Reuse an existing Stripe session if one was already created.
    if (payment.stripe_checkout_session_id) {
      const existingSession = await getExistingCheckoutSession(
        payment.stripe_checkout_session_id,
      );

      if (existingSession) {
        return NextResponse.json(
          {
            checkoutUrl: existingSession.checkoutUrl,
            sessionId: existingSession.sessionId,
            paymentId: payment.payment_id,
            paymentReference: payment.payment_reference,
            reused: true,
          },
          { status: 200, headers },
        );
      }

      // The webhook may still be processing an expired or completed
      // session. Never create a replacement session for this payment.
      return NextResponse.json(
        {
          error:
            "This checkout session is no longer open. Please wait for payment status confirmation before retrying.",
          paymentReference: payment.payment_reference,
        },
        { status: 409, headers },
      );
    }

    // 10. Never create a Checkout Session that outlives its payment window.
    const nowSeconds = Math.floor(Date.now() / 1000);
    const quoteExpirySeconds = Math.floor(quoteExpiryMilliseconds / 1000);

    const checkoutExpirySeconds = Math.min(
      quoteExpirySeconds,
      nowSeconds + 24 * 60 * 60,
    );

    if (checkoutExpirySeconds < nowSeconds + 30 * 60) {
      return NextResponse.json(
        {
          error:
            "The payment window is too close to expiry to start a new checkout. Please request a new quote.",
        },
        { status: 422, headers },
      );
    }

    // 11. Resolve the user's email address.
    const primaryEmail = user.emailAddresses.find(
      (email) => email.id === user.primaryEmailAddressId,
    );

    const customerEmail =
      primaryEmail?.emailAddress ?? user.emailAddresses[0]?.emailAddress;

    if (!customerEmail) {
      return NextResponse.json(
        {
          error: "A verified email address is required to complete payment.",
        },
        { status: 422, headers },
      );
    }

    const amountInKobo = nairaToKobo(payment.amount);

    if (payment.currency.toLowerCase() !== "ngn") {
      return NextResponse.json(
        { error: "This payment currency is not supported." },
        { status: 422, headers },
      );
    }

    // 12. Create Stripe metadata for the dedicated Logistics webhook path.
    const metadata = {
      paymentType: "logistics",
      logisticsPaymentId: payment.payment_id,
      paymentReference: payment.payment_reference,
      shipmentId,
      quoteId: shipment.quote_id,
      clerkUserId: userId,
      platform: checkoutPlatform,
    };

    // 13. Stripe idempotency prevents duplicate sessions during retries
    // and concurrent requests for the same payment record.
    const session = await stripe.checkout.sessions.create(
      {
        mode: "payment",
        payment_method_types: ["card"],
        client_reference_id: payment.payment_id,
        customer_email: customerEmail,
        expires_at: checkoutExpirySeconds,
        line_items: [
          {
            quantity: 1,
            price_data: {
              currency: "ngn",
              unit_amount: amountInKobo,
              product_data: {
                name: "Spaazr Logistics Delivery",
                description: `Shipment payment ${payment.payment_reference}`,
              },
            },
          },
        ],
        metadata,
        payment_intent_data: {
          metadata,
        },
        success_url: successUrl,
        cancel_url: cancelUrl,
      },
      {
        idempotencyKey: `spaazr-logistics-checkout-${payment.payment_id}`,
      },
    );

    if (!session.url) {
      throw new Error("Stripe did not return a Checkout URL.");
    }

    // 14. Persist the Stripe session. The conditional update protects
    // against replacing an already attached session.
    const stripeCustomerId =
      typeof session.customer === "string"
        ? session.customer
        : (session.customer?.id ?? null);

    const { data: updatedPayment, error: updateError } = await supabaseAdmin
      .from("logistics_payments")
      .update({
        stripe_checkout_session_id: session.id,
        stripe_customer_id: stripeCustomerId,
        checkout_expires_at: new Date(session.expires_at * 1000).toISOString(),
      })
      .eq("id", payment.payment_id)
      .is("stripe_checkout_session_id", null)
      .eq("status", "pending")
      .select("id, stripe_checkout_session_id")
      .maybeSingle();

    if (updateError) throw updateError;

    // Another concurrent request may have attached the same Stripe
    // session first. Verify that the stored session is identical.
    if (!updatedPayment) {
      const { data: storedPayment, error: storedPaymentError } =
        await supabaseAdmin
          .from("logistics_payments")
          .select("stripe_checkout_session_id, status")
          .eq("id", payment.payment_id)
          .maybeSingle();

      if (storedPaymentError) throw storedPaymentError;

      if (
        storedPayment?.stripe_checkout_session_id !== session.id ||
        storedPayment.status !== "pending"
      ) {
        throw new Error(
          "Unable to safely attach the Stripe session to the payment record.",
        );
      }
    }

    console.info("[Spaazr Logistics Checkout]", {
      paymentReference: payment.payment_reference,
      shipmentId,
      platform: checkoutPlatform,
      checkoutType: isWebCheckout ? "web" : "native",
      reused: payment.reused,
    });

    return NextResponse.json(
      {
        checkoutUrl: session.url,
        sessionId: session.id,
        paymentId: payment.payment_id,
        paymentReference: payment.payment_reference,
        reused: payment.reused,
      },
      { status: 201, headers },
    );
  } catch (error) {
    // Keep detailed diagnostics in server logs only.
    console.error("Spaazr Logistics payment creation failed:", error);

    // Never expose internal database, Stripe, or implementation errors.
    return NextResponse.json(
      {
        error: "Unable to start Logistics payment. Please try again.",
      },
      { status: 500, headers },
    );
  }
}