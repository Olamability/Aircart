import { NextRequest, NextResponse } from "next/server";

import stripe from "@/lib/stripe";
import { supabaseAdmin } from "@/lib/supabase/admin";

export const runtime = "nodejs";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function getWebResultUrl(
  sessionId?: string,
  shipmentId?: string,
  paymentId?: string,
) {
  const baseUrl = process.env.NEXT_PUBLIC_BASE_URL;

  if (!baseUrl) {
    throw new Error("NEXT_PUBLIC_BASE_URL is not configured.");
  }

  const url = new URL(
    "/logistics/payment/result",
    baseUrl.replace(/\/+$/, "") + "/",
  );

  if (sessionId) {
    url.searchParams.set("session_id", sessionId);
  }

  if (shipmentId && UUID_PATTERN.test(shipmentId)) {
    url.searchParams.set("shipment_id", shipmentId);
  }

  if (paymentId && UUID_PATTERN.test(paymentId)) {
    url.searchParams.set("payment_id", paymentId);
  }

  return url;
}

export async function GET(request: NextRequest) {
  try {
    const sessionId = request.nextUrl.searchParams.get("session_id");

    if (!sessionId || !/^cs_(test|live)_/.test(sessionId)) {
      return NextResponse.redirect(getWebResultUrl(), 303);
    }

    const session = await stripe.checkout.sessions.retrieve(sessionId);
    const metadata = session.metadata;

    if (
      metadata?.paymentType !== "logistics" ||
      !metadata.logisticsPaymentId ||
      !UUID_PATTERN.test(metadata.logisticsPaymentId) ||
      !metadata.shipmentId ||
      !UUID_PATTERN.test(metadata.shipmentId)
    ) {
      return NextResponse.redirect(getWebResultUrl(), 303);
    }

    const platform = metadata.platform;

    if (platform !== "web" && platform !== "ios" && platform !== "android") {
      return NextResponse.redirect(getWebResultUrl(), 303);
    }

    const { data: payment, error } = await supabaseAdmin
      .from("logistics_payments")
      .select("id, shipment_id, stripe_checkout_session_id")
      .eq("id", metadata.logisticsPaymentId)
      .maybeSingle();

    if (error) {
      throw error;
    }

    if (
      !payment ||
      payment.stripe_checkout_session_id !== session.id ||
      payment.shipment_id !== metadata.shipmentId
    ) {
      return NextResponse.redirect(getWebResultUrl(), 303);
    }

    if (platform === "web") {
      return NextResponse.redirect(
        getWebResultUrl(undefined, payment.shipment_id, payment.id),
        303,
      );
    }

    // Stripe's Checkout Session status determines the callback hint.
    // The authenticated mobile payment-status endpoint remains authoritative.
    const outcome =
      session.payment_status === "paid" ? "success" : "pending";

    const deepLink = new URL("spaazr://logistics/payment/return");
    deepLink.searchParams.set("outcome", outcome);
    deepLink.searchParams.set("shipment_id", payment.shipment_id);
    deepLink.searchParams.set("payment_id", payment.id);

    return NextResponse.redirect(deepLink, 303);
  } catch (error) {
    console.error("Logistics payment return verification failed:", error);

    try {
      return NextResponse.redirect(getWebResultUrl(), 303);
    } catch (redirectError) {
      console.error(
        "Unable to construct Logistics payment result URL:",
        redirectError,
      );

      return NextResponse.json(
        { error: "Unable to process the payment return." },
        { status: 500 },
      );
    }
  }
}