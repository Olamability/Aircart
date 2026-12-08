import stripe from "@/lib/stripe";
import { createOrderInSanity } from "@/app/checkout/orderService";
import { releaseCheckoutReservation } from "@/app/checkout/reservationService";
import { supabaseAdmin } from "@/lib/supabase/admin";

import { NextRequest, NextResponse } from "next/server";
import type Stripe from "stripe";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

async function processPaidSession(
  session: Stripe.Checkout.Session,
  eventId: string,
) {
  if (session.payment_status !== "paid") {
    return null;
  }

  let invoice: Stripe.Invoice | null = null;

  if (session.invoice) {
    const invoiceId =
      typeof session.invoice === "string"
        ? session.invoice
        : session.invoice.id;

    invoice = await stripe.invoices.retrieve(invoiceId);
  }

  return createOrderInSanity(session, eventId, invoice);
}

async function processLogisticsPayment(
  session: Stripe.Checkout.Session,
  event: Stripe.Event,
) {
  const paymentId = session.metadata?.logisticsPaymentId;

  if (!paymentId || !UUID_REGEX.test(paymentId)) {
    throw new Error("Logistics webhook is missing a valid payment ID.");
  }

  if (
    !session.metadata?.shipmentId ||
    !UUID_REGEX.test(session.metadata.shipmentId)
  ) {
    throw new Error("Logistics webhook is missing a valid shipment ID.");
  }

  if (!session.currency) {
    throw new Error("Logistics Checkout Session has no currency.");
  }

  let outcome: "paid" | "expired" | "failed";

  switch (event.type) {
    case "checkout.session.expired":
      // Preserve the Stripe event's actual outcome.
      // The database independently protects payments already marked paid.
      outcome = "expired";
      break;

    case "checkout.session.async_payment_failed":
      outcome = "failed";
      break;

    case "checkout.session.completed":
    case "checkout.session.async_payment_succeeded":
      if (session.payment_status !== "paid") {
        console.warn(
          `Logistics Checkout Session ${session.id} is not paid yet.`,
        );

        return {
          success: true,
          result: "payment_not_completed",
        };
      }

      outcome = "paid";
      break;

    default:
      throw new Error(`Unsupported Logistics event: ${event.type}`);
  }

  const paymentIntentId =
    typeof session.payment_intent === "string"
      ? session.payment_intent
      : (session.payment_intent?.id ?? null);

  const { data, error } = await supabaseAdmin.rpc(
    "process_logistics_stripe_webhook",
    {
      p_event_id: event.id,
      p_event_type: event.type,
      p_payment_id: paymentId,
      p_session_id: session.id,
      p_payment_intent_id: paymentIntentId,
      p_amount_total: session.amount_total,
      p_currency: session.currency,
      p_outcome: outcome,
    },
  );

  if (error) {
    throw new Error(`Logistics payment webhook RPC failed: ${error.message}`);
  }

  if (!data?.success) {
    throw new Error(
      "Logistics payment webhook RPC returned an unsuccessful result.",
    );
  }

  console.log(`Logistics Stripe event ${event.id} processed: ${data.result}.`);

  return data;
}

export async function POST(req: NextRequest) {
  const body = await req.text();
  const signature = req.headers.get("stripe-signature");
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;

  if (!signature) {
    return NextResponse.json(
      { error: "Missing Stripe signature." },
      { status: 400 },
    );
  }

  if (!webhookSecret) {
    console.error("STRIPE_WEBHOOK_SECRET is not configured.");

    return NextResponse.json(
      { error: "Webhook configuration error." },
      { status: 500 },
    );
  }

  let event: Stripe.Event;

  try {
    event = stripe.webhooks.constructEvent(body, signature, webhookSecret);
  } catch (error) {
    console.error("Stripe webhook signature verification failed:", error);

    return NextResponse.json(
      { error: "Invalid webhook signature." },
      { status: 400 },
    );
  }

  const supportedEvents = [
    "checkout.session.completed",
    "checkout.session.async_payment_succeeded",
    "checkout.session.async_payment_failed",
    "checkout.session.expired",
  ];

  if (!supportedEvents.includes(event.type)) {
    return NextResponse.json({ received: true });
  }

  const session = event.data.object as Stripe.Checkout.Session;

  try {
    // =========================================================
    // SPAAZR LOGISTICS PAYMENT PROCESSING
    // =========================================================

    if (session.metadata?.paymentType === "logistics") {
      const result = await processLogisticsPayment(session, event);

      return NextResponse.json({
        received: true,
        logistics: true,
        result,
      });
    }

    // Async payment failures are currently handled only
    // by the Logistics payment workflow.
    if (event.type === "checkout.session.async_payment_failed") {
      return NextResponse.json({
        received: true,
        message: "No marketplace action is required for this event.",
      });
    }

    // =========================================================
    // EXISTING MARKETPLACE PAYMENT PROCESSING
    // Keep this flow independent of Logistics.
    // =========================================================

    if (event.type === "checkout.session.expired") {
      if (session.payment_status === "paid") {
        const order = await processPaidSession(session, event.id);

        return NextResponse.json({
          received: true,
          orderId: order?._id,
        });
      }

      const reservationId = session.metadata?.reservationId;

      // Older sessions created before reservations were deployed
      // do not have reservation metadata.
      if (!reservationId) {
        console.warn(
          `Expired legacy checkout session ${session.id} has no reservation.`,
        );

        return NextResponse.json({
          received: true,
          message: "No reservation was associated with this session.",
        });
      }

      const result = await releaseCheckoutReservation(
        reservationId,
        session.id,
      );

      console.log(`Expired checkout session ${session.id}: ${result.reason}.`);

      return NextResponse.json({
        received: true,
        reservationReleased: result.released,
        reason: result.reason,
      });
    }

    if (session.payment_status !== "paid") {
      console.warn(
        `Checkout session ${session.id} completed without a paid status.`,
      );

      return NextResponse.json({
        received: true,
        message: "Payment is not complete. No order was created.",
      });
    }

    const order = await processPaidSession(session, event.id);

    console.log(
      `Stripe event ${event.id} processed for session ${session.id}.`,
    );

    return NextResponse.json({
      received: true,
      orderId: order?._id,
    });
  } catch (error) {
    console.error(`Failed to process Stripe event ${event.id}:`, error);

    return NextResponse.json(
      {
        error: "Checkout processing failed. Stripe can retry this event.",
      },
      { status: 500 },
    );
  }
}
