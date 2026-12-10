import { NextRequest, NextResponse } from "next/server";

import { authenticateMobileRequest } from "@/lib/mobileAuth";
import { getCorsHeaders } from "@/lib/cors";
import { getLogisticsAuthorization } from "@/lib/logistics/authorization";
import { permissions } from "@/lib/permissions";
import { supabaseAdmin } from "@/lib/supabase/admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function jsonError(message: string, status: number, headers: HeadersInit) {
  return NextResponse.json({ error: message }, { status, headers });
}

async function authorize(request: NextRequest) {
  const authenticated = await authenticateMobileRequest(request);

  if (!authenticated) {
    return {
      userId: null,
      response: jsonError(
        "Unauthorized. Please sign in again.",
        401,
        getCorsHeaders(request),
      ),
    };
  }

  const authorization = await getLogisticsAuthorization(
    authenticated.userId,
    permissions.logistics_drivers_manage,
  );

  if (!authorization.allowed) {
    return {
      userId: null,
      response: jsonError(
        "You do not have permission to manage driver service zones.",
        403,
        getCorsHeaders(request),
      ),
    };
  }

  return { userId: authenticated.userId, response: null };
}

export async function OPTIONS(request: NextRequest) {
  return new NextResponse(null, {
    status: 204,
    headers: getCorsHeaders(request),
  });
}

/**
 * GET /api/logistics/drivers/zones
 *
 * Returns driver profiles, delivery zones and current assignments.
 * Requires logistics_drivers_manage.
 */
export async function GET(request: NextRequest) {
  const headers = getCorsHeaders(request);

  try {
    const authorization = await authorize(request);
    if (authorization.response) return authorization.response;

    const [driversResult, zonesResult, assignmentsResult] =
      await Promise.all([
        supabaseAdmin
          .from("logistics_drivers")
          .select(
            "id, first_name, last_name, phone, verification_status, employment_status, availability_status",
          )
          .order("created_at", { ascending: false })
          .limit(200),

        supabaseAdmin
          .from("logistics_delivery_zones")
          .select("id, zone_code, name, country, state, city, status")
          .order("state", { ascending: true })
          .order("city", { ascending: true }),

        supabaseAdmin
          .from("logistics_driver_zones")
          .select("driver_id, zone_id"),
      ]);

    if (driversResult.error) throw driversResult.error;
    if (zonesResult.error) throw zonesResult.error;
    if (assignmentsResult.error) throw assignmentsResult.error;

    return NextResponse.json(
      {
        drivers: driversResult.data ?? [],
        zones: zonesResult.data ?? [],
        assignments: assignmentsResult.data ?? [],
      },
      { status: 200, headers },
    );
  } catch (error) {
    console.error("Driver service-zone retrieval failed:", error);

    return jsonError(
      "Unable to retrieve driver service zones right now.",
      500,
      headers,
    );
  }
}

/**
 * POST /api/logistics/drivers/zones
 *
 * Replaces the complete service-zone list for one driver.
 * An empty zone_ids array removes all assignments.
 */
export async function POST(request: NextRequest) {
  const headers = getCorsHeaders(request);

  try {
    const authorization = await authorize(request);
    if (authorization.response) return authorization.response;

    const body: unknown = await request.json();

    if (
      typeof body !== "object" ||
      body === null ||
      Array.isArray(body)
    ) {
      return jsonError("Invalid service-zone assignment request.", 400, headers);
    }

    const payload = body as Record<string, unknown>;
    const driverId =
      typeof payload.driver_id === "string"
        ? payload.driver_id.trim()
        : "";

    if (!UUID_REGEX.test(driverId)) {
      return jsonError("A valid driver ID is required.", 400, headers);
    }

    if (
      !Array.isArray(payload.zone_ids) ||
      payload.zone_ids.length > 100 ||
      !payload.zone_ids.every(
        (zoneId) =>
          typeof zoneId === "string" && UUID_REGEX.test(zoneId),
      )
    ) {
      return jsonError("Provide a valid list of service-zone IDs.", 400, headers);
    }

    const zoneIds = [...(payload.zone_ids as string[])];

    if (new Set(zoneIds.map((id) => id.toLowerCase())).size !== zoneIds.length) {
      return jsonError("Duplicate service zones are not allowed.", 400, headers);
    }

    const { data, error } = await supabaseAdmin.rpc(
      "set_logistics_driver_zones",
      {
        p_actor_clerk_user_id: authorization.userId,
        p_driver_id: driverId,
        p_zone_ids: zoneIds,
        p_request_id: crypto.randomUUID(),
      },
    );

    if (error) {
      console.error("Driver service-zone assignment RPC failed:", error);

      if (error.message?.includes("Driver not found")) {
        return jsonError("This driver no longer exists. Refresh the list.", 404, headers);
      }

      if (
        error.message?.includes("inactive") ||
        error.message?.includes("Duplicate") ||
        error.message?.includes("more than 100")
      ) {
        return jsonError(error.message, 422, headers);
      }

      return jsonError(
        "Unable to save these service-zone assignments. Please refresh and try again.",
        422,
        headers,
      );
    }

    return NextResponse.json(
      { assignment: data },
      { status: 200, headers },
    );
  } catch (error) {
    console.error("Driver service-zone update failed:", error);

    return jsonError(
      "Unable to update driver service zones right now.",
      500,
      headers,
    );
  }
}
