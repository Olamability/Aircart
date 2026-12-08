import { NextRequest, NextResponse } from "next/server";
import { clerkClient } from "@clerk/nextjs/server";

import { authenticateMobileRequest } from "@/lib/mobileAuth";
import { getCorsHeaders } from "@/lib/cors";
import { getLogisticsAuthorization } from "@/lib/logistics/authorization";
import { permissions } from "@/lib/permissions";
import { supabaseAdmin } from "@/lib/supabase/admin";

export const runtime = "nodejs";

type ZoneInput = {
  zone_code: string;
  name: string;
  country: string;
  state: string;
  city: string | null;
  status: "active" | "inactive";
};

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseZoneInput(
  body: Record<string, unknown>,
  creating: boolean,
): { value?: ZoneInput; error?: string } {
  const zone_code =
    typeof body.zone_code === "string" ? body.zone_code.trim().toUpperCase() : "";
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const country =
    typeof body.country === "string" ? body.country.trim() : "Nigeria";
  const state = typeof body.state === "string" ? body.state.trim() : "";
  const city =
    typeof body.city === "string" && body.city.trim()
      ? body.city.trim()
      : null;
  const status = creating ? "inactive" : body.status;

  if (zone_code.length < 2 || zone_code.length > 40 ||
      !/^[A-Z0-9_-]+$/.test(zone_code)) {
    return { error: "Zone code must be 2–40 characters using letters, numbers, hyphens or underscores." };
  }
  if (name.length < 2 || name.length > 120) {
    return { error: "Zone name must be between 2 and 120 characters." };
  }
  if (country.length < 2 || country.length > 100) {
    return { error: "Enter a valid country." };
  }
  if (state.length < 2 || state.length > 100) {
    return { error: "Enter a valid state." };
  }
  if (city !== null && (city.length < 2 || city.length > 120)) {
    return { error: "City must be between 2 and 120 characters." };
  }
  if (status !== "active" && status !== "inactive") {
    return { error: "Invalid zone status." };
  }

  return {
    value: { zone_code, name, country, state, city, status },
  };
}

async function authorizeRequest(request: NextRequest) {
  const authenticated = await authenticateMobileRequest(request);
  if (!authenticated) {
    return { response: NextResponse.json(
      { error: "Unauthorized. Please sign in again." },
      { status: 401, headers: getCorsHeaders(request) },
    ) };
  }

  const userId = authenticated.userId;
  const clerk = await clerkClient();
  const user = await clerk.users.getUser(userId);

  if (user.banned || user.locked) {
    return { response: NextResponse.json(
      { error: "Your account is not permitted to perform this action." },
      { status: 403, headers: getCorsHeaders(request) },
    ) };
  }

  const authorization = await getLogisticsAuthorization(
    userId,
    permissions.logistics_zones_manage,
  );

  if (!authorization.allowed) {
    return { response: NextResponse.json(
      { error: "You do not have permission to manage delivery zones." },
      { status: 403, headers: getCorsHeaders(request) },
    ) };
  }

  return { userId };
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
    const authorization = await authorizeRequest(request);
    if ("response" in authorization) return authorization.response;

    const { data, error } = await supabaseAdmin
      .from("logistics_delivery_zones")
      .select("id, zone_code, name, country, state, city, status, created_at, updated_at")
      .order("state", { ascending: true })
      .order("city", { ascending: true });

    if (error) throw error;

    return NextResponse.json({ zones: data ?? [] }, { status: 200, headers });
  } catch (error) {
    console.error("Logistics zones retrieval failed:", error);
    return NextResponse.json(
      { error: "Unable to retrieve delivery zones right now." },
      { status: 500, headers },
    );
  }
}

export async function POST(request: NextRequest) {
  const headers = getCorsHeaders(request);

  try {
    const authorization = await authorizeRequest(request);
    if ("response" in authorization) return authorization.response;

    const body: unknown = await request.json();
    if (!isObject(body)) {
      return NextResponse.json(
        { error: "Invalid delivery zone request." },
        { status: 400, headers },
      );
    }

    const parsed = parseZoneInput(body, true);
    if (!parsed.value) {
      return NextResponse.json(
        { error: parsed.error },
        { status: 400, headers },
      );
    }

    const { value } = parsed;

    const { data, error } = await supabaseAdmin.rpc(
      "manage_logistics_delivery_zone",
      {
        p_actor_clerk_user_id: authorization.userId,
        p_action: "create",
        p_zone_id: null,
        p_zone_code: value.zone_code,
        p_name: value.name,
        p_country: value.country,
        p_state: value.state,
        p_city: value.city,
        p_status: "inactive",
      },
    );

    if (error) {
      console.error("Delivery zone creation RPC failed:", error);
      if (error.code === "23505") {
        return NextResponse.json(
          { error: "A delivery zone with this code already exists." },
          { status: 409, headers },
        );
      }
      return NextResponse.json(
        { error: "Unable to create the delivery zone. Please verify the details." },
        { status: 422, headers },
      );
    }

    return NextResponse.json({ zone: data }, { status: 201, headers });
  } catch (error) {
    console.error("Delivery zone creation failed:", error);
    return NextResponse.json(
      { error: "Unable to create the delivery zone right now." },
      { status: 500, headers },
    );
  }
}

export async function PATCH(request: NextRequest) {
  const headers = getCorsHeaders(request);

  try {
    const authorization = await authorizeRequest(request);
    if ("response" in authorization) return authorization.response;

    const body: unknown = await request.json();
    if (!isObject(body)) {
      return NextResponse.json(
        { error: "Invalid delivery zone update." },
        { status: 400, headers },
      );
    }

    const zoneId =
      typeof body.zone_id === "string" ? body.zone_id.trim() : "";

    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(zoneId)) {
      return NextResponse.json(
        { error: "A valid delivery zone ID is required." },
        { status: 400, headers },
      );
    }

    const parsed = parseZoneInput(body, false);
    if (!parsed.value) {
      return NextResponse.json(
        { error: parsed.error },
        { status: 400, headers },
      );
    }

    const { value } = parsed;

    const { data, error } = await supabaseAdmin.rpc(
      "manage_logistics_delivery_zone",
      {
        p_actor_clerk_user_id: authorization.userId,
        p_action: "update",
        p_zone_id: zoneId,
        p_zone_code: value.zone_code,
        p_name: value.name,
        p_country: value.country,
        p_state: value.state,
        p_city: value.city,
        p_status: value.status,
      },
    );

    if (error) {
      console.error("Delivery zone update RPC failed:", error);
      if (error.code === "23505") {
        return NextResponse.json(
          { error: "A delivery zone with this code already exists." },
          { status: 409, headers },
        );
      }
      if (error.message?.includes("Delivery zone not found")) {
        return NextResponse.json(
          { error: "This delivery zone no longer exists. Refresh the list." },
          { status: 404, headers },
        );
      }
      return NextResponse.json(
        { error: "Unable to update the delivery zone. Please verify the details." },
        { status: 422, headers },
      );
    }

    return NextResponse.json({ zone: data }, { status: 200, headers });
  } catch (error) {
    console.error("Delivery zone update failed:", error);
    return NextResponse.json(
      { error: "Unable to update the delivery zone right now." },
      { status: 500, headers },
    );
  }
}
