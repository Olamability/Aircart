import { NextRequest, NextResponse } from "next/server";
import { clerkClient } from "@clerk/nextjs/server";

import { authenticateMobileRequest } from "@/lib/mobileAuth";
import { getCorsHeaders } from "@/lib/cors";
import { getLogisticsAuthorization } from "@/lib/logistics/authorization";
import { permissions } from "@/lib/permissions";
import { supabaseAdmin } from "@/lib/supabase/admin";

export const runtime = "nodejs";

type JsonObject = Record<string, unknown>;

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const PRIORITIES = ["low", "normal", "high", "urgent"] as const;

function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function optionalString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_PATTERN.test(value);
}

function jsonError(message: string, status: number, headers: HeadersInit) {
  return NextResponse.json({ error: message }, { status, headers });
}

async function ensureActiveClerkUser(userId: string): Promise<boolean> {
  const clerk = await clerkClient();
  const user = await clerk.users.getUser(userId);

  return !user.banned && !user.locked;
}

export async function OPTIONS(request: NextRequest) {
  return new NextResponse(null, {
    status: 204,
    headers: getCorsHeaders(request),
  });
}

/**
 * GET /api/logistics/assignments
 *
 * Staff:
 *   Requires logistics_assignments_view.
 *   Can filter by shipment_id and status.
 *
 * Drivers:
 *   Can only retrieve assignments belonging to their own driver record.
 */
export async function GET(request: NextRequest) {
  const headers = getCorsHeaders(request);

  try {
    const authenticatedUser = await authenticateMobileRequest(request);

    if (!authenticatedUser) {
      return jsonError("Unauthorized", 401, headers);
    }

    const userId = authenticatedUser.userId;

    if (!(await ensureActiveClerkUser(userId))) {
      return jsonError(
        "Your account is not permitted to perform this action.",
        403,
        headers,
      );
    }

    const authorization = await getLogisticsAuthorization(
      userId,
      permissions.logistics_assignments_view,
    );

    const isDriver = authorization.logisticsRoles.includes("driver");

    let driverId: string | undefined;

    // Drivers must always be restricted to their own assignments,
    // even if they also have another operational role.
    if (isDriver) {
      const { data: driver, error: driverError } = await supabaseAdmin
        .from("logistics_drivers")
        .select("id")
        .eq("clerk_user_id", userId)
        .eq("employment_status", "active")
        .maybeSingle();

      if (driverError) {
        throw driverError;
      }

      if (!driver) {
        return jsonError("An active driver profile is required.", 403, headers);
      }

      driverId = driver.id;
    } else if (!authorization.allowed) {
      return jsonError(
        "You do not have permission to view assignments.",
        403,
        headers,
      );
    }

    const searchParams = request.nextUrl.searchParams;
    const shipmentId = searchParams.get("shipment_id");
    const requestedStatus = searchParams.get("status");
    const requestedLimit = Number(searchParams.get("limit") ?? "50");

    const limit = Number.isInteger(requestedLimit)
      ? Math.min(Math.max(requestedLimit, 1), 100)
      : 50;

    if (shipmentId && !isUuid(shipmentId)) {
      return jsonError("Invalid shipment ID.", 400, headers);
    }

    const validStatuses = [
      "offered",
      "acknowledged",
      "declined",
      "reassignment_required",
      "cancelled",
      "completed",
    ];

    if (requestedStatus && !validStatuses.includes(requestedStatus)) {
      return jsonError("Invalid assignment status.", 400, headers);
    }

    let query = supabaseAdmin
      .from("logistics_assignments")
      .select(
        [
          "id",
          "dispatch_id",
          "shipment_id",
          "driver_id",
          "vehicle_id",
          "status",
          "assigned_by_clerk_user_id",
          "responded_at",
          "decline_reason",
          "cancellation_reason",
          "driver_snapshot",
          "vehicle_snapshot",
          "created_at",
          "updated_at",
          "completed_at",
        ].join(","),
      )
      .order("created_at", { ascending: false })
      .limit(limit);

    if (driverId) {
      query = query.eq("driver_id", driverId);
    }

    if (shipmentId) {
      query = query.eq("shipment_id", shipmentId);
    }

    if (requestedStatus) {
      query = query.eq("status", requestedStatus);
    }

    const { data, error } = await query;

    if (error) {
      throw error;
    }

    return NextResponse.json(
      { assignments: data ?? [] },
      { status: 200, headers },
    );
  } catch (error) {
    console.error("Logistics assignment retrieval failed:", error);

    return jsonError("Unable to retrieve assignments right now.", 500, headers);
  }
}

/**
 * POST /api/logistics/assignments
 *
 * Staff-only assignment creation.
 */
export async function POST(request: NextRequest) {
  const headers = getCorsHeaders(request);

  try {
    const authenticatedUser = await authenticateMobileRequest(request);

    if (!authenticatedUser) {
      return jsonError("Unauthorized", 401, headers);
    }

    const userId = authenticatedUser.userId;

    if (!(await ensureActiveClerkUser(userId))) {
      return jsonError(
        "Your account is not permitted to perform this action.",
        403,
        headers,
      );
    }

    const authorization = await getLogisticsAuthorization(
      userId,
      permissions.logistics_assignments_manage,
    );

    if (
      !authorization.allowed ||
      authorization.logisticsRoles.includes("driver")
    ) {
      return jsonError(
        "You do not have permission to create assignments.",
        403,
        headers,
      );
    }

    const body: unknown = await request.json();

    if (!isObject(body)) {
      return jsonError("Invalid assignment request.", 400, headers);
    }

    const shipmentId = body.shipment_id;
    const driverId = body.driver_id;
    const vehicleId = body.vehicle_id;

    if (!isUuid(shipmentId) || !isUuid(driverId) || !isUuid(vehicleId)) {
      return jsonError(
        "Valid shipment, driver and vehicle IDs are required.",
        400,
        headers,
      );
    }

    const priority = body.priority === undefined ? "normal" : body.priority;

    if (
      typeof priority !== "string" ||
      !PRIORITIES.includes(priority as (typeof PRIORITIES)[number])
    ) {
      return jsonError("Invalid assignment priority.", 400, headers);
    }

    const notes = optionalString(body.notes);

    if (notes && notes.length > 2000) {
      return jsonError(
        "Assignment notes cannot exceed 2,000 characters.",
        400,
        headers,
      );
    }

    const { data, error } = await supabaseAdmin.rpc(
      "create_logistics_assignment",
      {
        p_actor_id: userId,
        p_shipment_id: shipmentId,
        p_driver_id: driverId,
        p_vehicle_id: vehicleId,
        p_priority: priority,
        p_notes: notes ?? null,
      },
    );

    if (error) {
      console.error("Logistics assignment creation RPC failed:", error);

      return jsonError(
        "Unable to create assignment. Check shipment, driver, vehicle and capacity eligibility.",
        422,
        headers,
      );
    }

    return NextResponse.json({ assignment: data }, { status: 201, headers });
  } catch (error) {
    console.error("Logistics assignment creation failed:", error);

    return jsonError("Unable to create assignment right now.", 500, headers);
  }
}
