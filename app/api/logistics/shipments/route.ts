import { NextRequest, NextResponse } from "next/server";
import { clerkClient } from "@clerk/nextjs/server";

import { authenticateMobileRequest } from "@/lib/mobileAuth";
import { getCorsHeaders } from "@/lib/cors";
import { getLogisticsAuthorization } from "@/lib/logistics/authorization";
import { permissions } from "@/lib/permissions";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { backendClient } from "@/sanity/lib/backendClient";

export const runtime = "nodejs";

type JsonObject = Record<string, unknown>;
type BusinessMembershipRole = "owner" | "admin" | "member";

function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function optionalString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function numberOrUndefined(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value)
    ? value
    : undefined;
}

function pickStringFields(source: JsonObject, fields: string[]): JsonObject {
  const result: JsonObject = {};

  for (const field of fields) {
    const value = optionalString(source[field]);

    if (value !== undefined) {
      result[field] = value;
    }
  }

  return result;
}

async function ensureActiveClerkUser(userId: string) {
  const clerk = await clerkClient();
  const user = await clerk.users.getUser(userId);

  return !user.banned && !user.locked;
}

async function getActiveBusinessIds(userId: string): Promise<string[]> {
  const { data: memberships, error: membershipError } = await supabaseAdmin
    .from("logistics_business_members")
    .select("business_id")
    .eq("clerk_user_id", userId)
    .eq("status", "active");

  if (membershipError) {
    throw membershipError;
  }

  const businessIds = [
    ...new Set(
      (memberships ?? [])
        .map((membership) => membership.business_id)
        .filter((id): id is string => typeof id === "string"),
    ),
  ];

  if (businessIds.length === 0) {
    return [];
  }

  const { data: businesses, error: businessError } = await supabaseAdmin
    .from("logistics_businesses")
    .select("id")
    .in("id", businessIds)
    .eq("status", "active");

  if (businessError) {
    throw businessError;
  }

  return (businesses ?? []).map((business) => business.id);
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

  if (businessError) {
    throw businessError;
  }

  if (!business) {
    return null;
  }

  const { data: membership, error: membershipError } = await supabaseAdmin
    .from("logistics_business_members")
    .select("membership_role")
    .eq("business_id", businessId)
    .eq("clerk_user_id", userId)
    .eq("status", "active")
    .maybeSingle();

  if (membershipError) {
    throw membershipError;
  }

  const role = membership?.membership_role;

  if (role === "owner" || role === "admin" || role === "member") {
    return role;
  }

  return null;
}

async function validateMarketplaceOrder(orderNumber: string, userId: string) {
  const order = await backendClient.fetch(
    `*[
            _type == "order" &&
            orderNumber == $orderNumber &&
            clerkUserId == $userId
        ][0] {
            _id,
            orderNumber,
            clerkUserId,
            paymentStatus,
            status
        }`,
    { orderNumber, userId },
  );

  if (
    !order ||
    order.clerkUserId !== userId ||
    order.paymentStatus !== "paid" ||
    order.status === "cancelled"
  ) {
    return false;
  }

  return true;
}

function buildShipmentPayload(body: JsonObject): JsonObject {
  const payload: JsonObject = {
    ...pickStringFields(body, [
      "owner_type",
      "business_id",
      "quote_id",
      "delivery_type",
      "marketplace_order_ref",
      "customer_notes",
      "scheduled_pickup_at",
    ]),
  };

  if (Array.isArray(body.parties)) {
    payload.parties = body.parties.map((entry) => {
      if (!isObject(entry)) {
        return entry;
      }

      return {
        ...pickStringFields(entry, [
          "party_role",
          "party_type",
          "name",
          "phone",
          "email",
          "organization_name",
        ]),
        ...(entry.same_as_submitter === true
          ? { same_as_submitter: true }
          : {}),
      };
    });
  }

    if (Array.isArray(body.locations)) {
    payload.locations = body.locations.map((entry) => {
      if (!isObject(entry)) {
        return entry;
      }

      return {
        ...pickStringFields(entry, [
          "location_type",
          "landmark",
          "postal_code",
        ]),
      };
    });
  }

  if (Array.isArray(body.packages)) {
    payload.packages = body.packages.map((entry) => {
      if (!isObject(entry)) {
        return entry;
      }

      return {
        ...pickStringFields(entry, [
          "description",
          "category",
          "special_handling_instructions",
        ]),
        ...(numberOrUndefined(entry.quantity) !== undefined
          ? { quantity: entry.quantity }
          : {}),
        ...(numberOrUndefined(entry.weight_kg) !== undefined
          ? { weight_kg: entry.weight_kg }
          : {}),
        ...(numberOrUndefined(entry.length_cm) !== undefined
          ? { length_cm: entry.length_cm }
          : {}),
        ...(numberOrUndefined(entry.width_cm) !== undefined
          ? { width_cm: entry.width_cm }
          : {}),
        ...(numberOrUndefined(entry.height_cm) !== undefined
          ? { height_cm: entry.height_cm }
          : {}),
        ...(typeof entry.is_fragile === "boolean"
          ? { is_fragile: entry.is_fragile }
          : {}),
      };
    });
  }

  return payload;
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
    const authenticatedUser = await authenticateMobileRequest(request);

    if (!authenticatedUser) {
      return NextResponse.json(
        { error: "Unauthorized" },
        { status: 401, headers },
      );
    }

    const userId = authenticatedUser.userId;

    if (!(await ensureActiveClerkUser(userId))) {
      return NextResponse.json(
        { error: "Your account is not permitted to perform this action." },
        { status: 403, headers },
      );
    }

    const body: unknown = await request.json();

    if (!isObject(body)) {
      return NextResponse.json(
        { error: "Invalid shipment request." },
        { status: 400, headers },
      );
    }

    const ownerType = body.owner_type;

    if (ownerType !== "customer" && ownerType !== "business") {
      return NextResponse.json(
        { error: "Invalid shipment owner type." },
        { status: 400, headers },
      );
    }

    if (ownerType === "customer") {
      const authorization = await getLogisticsAuthorization(
        userId,
        permissions.logistics_shipments_manage,
      );

      if (authorization.role !== "customer" && !authorization.allowed) {
        return NextResponse.json(
          {
            error:
              "Customer shipment creation is not permitted for this account.",
          },
          { status: 403, headers },
        );
      }
    } else {
      const businessId = optionalString(body.business_id);

      if (!businessId) {
        return NextResponse.json(
          { error: "A business ID is required." },
          { status: 400, headers },
        );
      }

      const membershipRole = await getActiveBusinessMembershipRole(
        userId,
        businessId,
      );

      if (!membershipRole) {
        return NextResponse.json(
          { error: "An active business membership is required." },
          { status: 403, headers },
        );
      }

      if (membershipRole === "member") {
        return NextResponse.json(
          {
            error:
              "Only business owners and admins can create business shipments.",
          },
          { status: 403, headers },
        );
      }
    }

    const marketplaceOrderRef = optionalString(body.marketplace_order_ref);

    if (marketplaceOrderRef) {
      if (ownerType !== "customer") {
        return NextResponse.json(
          {
            error:
              "Marketplace order references are currently supported for customer shipments only.",
          },
          { status: 400, headers },
        );
      }

      const validOrder = await validateMarketplaceOrder(
        marketplaceOrderRef,
        userId,
      );

      if (!validOrder) {
        return NextResponse.json(
          {
            error:
              "The marketplace order was not found, is unpaid, or cannot be used for this shipment.",
          },
          { status: 422, headers },
        );
      }
    }

    const payload = buildShipmentPayload(body);

    // The authenticated Clerk user ID is supplied by the server.
    // The database generates shipment status and pricing snapshots.
    const { data, error } = await supabaseAdmin.rpc(
      "create_logistics_shipment",
      {
        p_user_id: userId,
        p_payload: payload,
      },
    );

    if (error) {
      console.error("Logistics shipment creation RPC failed:", error);

      return NextResponse.json(
        {
          error:
            "Unable to create shipment. Please check the quote and shipment details.",
        },
        { status: 422, headers },
      );
    }

    return NextResponse.json({ shipment: data }, { status: 201, headers });
  } catch (error) {
    console.error("Logistics shipment creation failed:", error);

    return NextResponse.json(
      { error: "Unable to create shipment right now." },
      { status: 500, headers },
    );
  }
}

export async function GET(request: NextRequest) {
  const headers = getCorsHeaders(request);

  try {
    const authenticatedUser = await authenticateMobileRequest(request);

    if (!authenticatedUser) {
      return NextResponse.json(
        { error: "Unauthorized" },
        { status: 401, headers },
      );
    }

    const userId = authenticatedUser.userId;

    if (!(await ensureActiveClerkUser(userId))) {
      return NextResponse.json(
        { error: "Your account is not permitted to perform this action." },
        { status: 403, headers },
      );
    }

    const authorization = await getLogisticsAuthorization(
      userId,
      permissions.logistics_shipments_view,
    );

    // A quote-specific lookup is strictly limited to the authenticated
    // customer's own shipment. It never exposes business or staff records.
    const quoteId = request.nextUrl.searchParams.get("quote_id");

    if (quoteId !== null) {
      const uuidPattern =
        /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

      if (!uuidPattern.test(quoteId)) {
        return NextResponse.json(
          { error: "A valid quote_id is required." },
          { status: 400, headers },
        );
      }

      const { data: shipment, error } = await supabaseAdmin
        .from("logistics_shipments")
        .select("*")
        .eq("quote_id", quoteId)
        .eq("customer_clerk_user_id", userId)
        .maybeSingle();

      if (error) {
        throw error;
      }

      return NextResponse.json(
        { shipment: shipment ?? null },
        { status: 200, headers },
      );
    }

    // Only platform-authorized users and Logistics staff may view the
    // unrestricted operational shipment list. Driver/rider capabilities
    // do not grant staff-wide shipment visibility.
    if (authorization.staffAllowed) {
      const { data, error } = await supabaseAdmin
        .from("logistics_shipments")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(100);

      if (error) {
        throw error;
      }

      return NextResponse.json(
        { shipments: data ?? [] },
        { status: 200, headers },
      );
    }

    const [businessIds, customerResult] = await Promise.all([
      getActiveBusinessIds(userId),
      supabaseAdmin
        .from("logistics_shipments")
        .select("*")
        .eq("customer_clerk_user_id", userId)
        .order("created_at", { ascending: false })
        .limit(100),
    ]);

    if (customerResult.error) {
      throw customerResult.error;
    }

    let businessShipments: typeof customerResult.data = [];

    if (businessIds.length > 0) {
      const { data, error } = await supabaseAdmin
        .from("logistics_shipments")
        .select("*")
        .in("business_id", businessIds)
        .order("created_at", { ascending: false })
        .limit(100);

      if (error) {
        throw error;
      }

      businessShipments = data ?? [];
    }

    const shipmentsById = new Map<
      string,
      (typeof customerResult.data)[number]
    >();

    for (const shipment of [
      ...(customerResult.data ?? []),
      ...businessShipments,
    ]) {
      shipmentsById.set(shipment.id, shipment);
    }

    const shipments = [...shipmentsById.values()].sort(
      (a, b) =>
        new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
    );

    return NextResponse.json({ shipments }, { status: 200, headers });
  } catch (error) {
    console.error("Logistics shipment retrieval failed:", error);

    return NextResponse.json(
      { error: "Unable to retrieve shipments right now." },
      { status: 500, headers },
    );
  }
}
