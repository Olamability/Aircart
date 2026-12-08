import { clerkClient } from "@clerk/nextjs/server";
import { NextRequest, NextResponse } from "next/server";

import { authenticateMobileRequest } from "@/lib/mobileAuth";
import { getCorsHeaders } from "@/lib/cors";
import { getLogisticsAuthorization } from "@/lib/logistics/authorization";
import { permissions } from "@/lib/permissions";
import { supabaseAdmin } from "@/lib/supabase/admin";

export const runtime = "nodejs";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type BusinessMembershipRole = "owner" | "admin" | "member";

interface ShipmentStatusRow {
  id: string;
  shipment_number: string;
  owner_type: string;
  customer_clerk_user_id: string | null;
  business_id: string | null;
  status: string;
  payment_status: string;
}

interface PaymentStatusRow {
  id: string;
  payment_reference: string;
  amount: string | number;
  currency: string;
  status: string;
  checkout_expires_at: string | null;
  paid_at: string | null;
  failed_at: string | null;
  refunded_at: string | null;
  created_at: string;
}

async function getActiveBusinessMembershipRole(
  userId: string,
  businessId: string,
): Promise<BusinessMembershipRole | null> {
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

export async function OPTIONS(request: NextRequest) {
  return new NextResponse(null, {
    status: 204,
    headers: getCorsHeaders(request),
  });
}

export async function GET(request: NextRequest) {
  const headers = getCorsHeaders(request);

  try {
    // 1. Authenticate the mobile or Expo Web request.
    const authenticatedUser = await authenticateMobileRequest(request);

    if (!authenticatedUser) {
      return NextResponse.json(
        {
          error: "Your session has expired. Please sign in again.",
        },
        { status: 401, headers },
      );
    }

    const userId = authenticatedUser.userId;

    // 2. Validate both identifiers.
    const shipmentId = request.nextUrl.searchParams.get("shipment_id");
    const paymentId = request.nextUrl.searchParams.get("payment_id");

    if (!shipmentId || !UUID_REGEX.test(shipmentId)) {
      return NextResponse.json(
        {
          error: "A valid shipment ID is required.",
        },
        { status: 400, headers },
      );
    }

    if (!paymentId || !UUID_REGEX.test(paymentId)) {
      return NextResponse.json(
        {
          error: "A valid payment ID is required.",
        },
        { status: 400, headers },
      );
    }

    // 3. Reject banned or locked Clerk accounts.
    const clerk = await clerkClient();
    const clerkUser = await clerk.users.getUser(userId);

    if (clerkUser.banned || clerkUser.locked) {
      return NextResponse.json(
        {
          error: "Your account is not permitted to access this resource.",
        },
        { status: 403, headers },
      );
    }

    // 4. Retrieve the shipment.
    const { data: shipment, error: shipmentError } = await supabaseAdmin
      .from("logistics_shipments")
      .select(
        [
          "id",
          "shipment_number",
          "owner_type",
          "customer_clerk_user_id",
          "business_id",
          "status",
          "payment_status",
        ].join(","),
      )
      .eq("id", shipmentId)
      .returns<ShipmentStatusRow[]>()
      .maybeSingle();

    if (shipmentError) throw shipmentError;

    if (!shipment) {
      return NextResponse.json(
        { error: "Shipment not found." },
        { status: 404, headers },
      );
    }

    // 5. Enforce shipment ownership and access permissions.
    if (shipment.owner_type === "customer") {
      const authorization = await getLogisticsAuthorization(
        userId,
        permissions.logistics_shipments_view,
      );

      if (
        !authorization.allowed ||
        authorization.role !== "customer" ||
        shipment.customer_clerk_user_id !== userId
      ) {
        return NextResponse.json(
          {
            error: "You are not authorized to view this shipment payment.",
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
              "Only active business owners and admins can view business shipment payments.",
          },
          { status: 403, headers },
        );
      }
    } else {
      return NextResponse.json(
        { error: "The shipment ownership type is invalid." },
        { status: 422, headers },
      );
    }

    // 6. Retrieve the exact payment attempt.
    // Both IDs must match. Never substitute another attempt for this one.
    const { data: payment, error: paymentError } = await supabaseAdmin
      .from("logistics_payments")
      .select(
        [
          "id",
          "payment_reference",
          "amount",
          "currency",
          "status",
          "checkout_expires_at",
          "paid_at",
          "failed_at",
          "refunded_at",
          "created_at",
        ].join(","),
      )
      .eq("id", paymentId)
      .eq("shipment_id", shipment.id)
      .returns<PaymentStatusRow[]>()
      .maybeSingle();

    if (paymentError) throw paymentError;

    if (!payment) {
      return NextResponse.json(
        {
          error:
            "The requested payment attempt was not found for this shipment.",
        },
        { status: 404, headers },
      );
    }

    // 7. Return only customer-safe information for this exact attempt.
    const paid = payment.status === "paid";

    return NextResponse.json(
      {
        status: payment.status,
        paid,
        shipment: {
          id: shipment.id,
          shipmentNumber: shipment.shipment_number,
          status: shipment.status,
          paymentStatus: shipment.payment_status,
        },
        payment: {
          id: payment.id,
          reference: payment.payment_reference,
          amount: payment.amount,
          currency: payment.currency,
          status: payment.status,
          checkoutExpiresAt: payment.checkout_expires_at,
          paidAt: payment.paid_at,
          failedAt: payment.failed_at,
          refundedAt: payment.refunded_at,
          createdAt: payment.created_at,
        },
      },
      { status: 200, headers },
    );
  } catch (error) {
    console.error("Logistics payment status lookup failed:", error);

    return NextResponse.json(
      {
        error: "Unable to retrieve payment status right now.",
      },
      { status: 500, headers },
    );
  }
}
