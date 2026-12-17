import { NextRequest, NextResponse } from "next/server";
import { isClerkUserActive } from "@/lib/clerkAccount";

import { authenticateMobileRequest } from "@/lib/mobileAuth";
import { getCorsHeaders } from "@/lib/cors";
import { getLogisticsAuthorization } from "@/lib/logistics/authorization";
import { permissions } from "@/lib/permissions";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { checkAssignmentTargetDriverAccount } from "@/lib/logistics/assignmentSecurity";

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

function jsonError(message: string, status: number, headers: HeadersInit) {
  return NextResponse.json({ error: message }, { status, headers });
}



type RouteContext = {
  params: Promise<{
    assignmentId: string;
  }>;
};

/**
 * POST /api/logistics/assignments/:assignmentId/reassign
 *
 * Authorized dispatchers and logistics managers can atomically
 * replace the driver and vehicle on an assignment.
 */
export async function OPTIONS(request: NextRequest) {
  return new NextResponse(null, {
    status: 204,
    headers: getCorsHeaders(request),
  });
}

export async function POST(request: NextRequest, context: RouteContext) {
  const headers = getCorsHeaders(request);

  try {
    const authenticatedUser = await authenticateMobileRequest(request);

    if (!authenticatedUser) {
      return jsonError("Unauthorized", 401, headers);
    }

    const userId = authenticatedUser.userId;

    if (!(await isClerkUserActive(userId))) {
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

    if (!authorization.allowed) {
      return jsonError(
        "You do not have permission to reassign shipments.",
        403,
        headers,
      );
    }

    const { assignmentId } = await context.params;

    if (!UUID_PATTERN.test(assignmentId)) {
      return jsonError("Invalid assignment ID.", 400, headers);
    }

    const body: unknown = await request.json();

    if (!isObject(body)) {
      return jsonError("Invalid reassignment request.", 400, headers);
    }

    const newDriverId = body.driver_id;
    const newVehicleId = body.vehicle_id;

    if (
      typeof newDriverId !== "string" ||
      typeof newVehicleId !== "string"
    ) {
      return jsonError(
        "Valid replacement driver and vehicle IDs are required.",
        400,
        headers,
      );
    }

    if (!UUID_PATTERN.test(newDriverId)) {
      return jsonError(
        "A valid replacement driver ID is required.",
        400,
        headers,
      );
    }

    if (!UUID_PATTERN.test(newVehicleId)) {
      return jsonError(
        "A valid replacement vehicle ID is required.",
        400,
        headers,
      );
    }

    const targetDriverAccount = await checkAssignmentTargetDriverAccount(newDriverId);

    if (targetDriverAccount === "unavailable") {
      return jsonError(
        "The selected driver's account could not be verified. Please try again.",
        503,
        headers,
      );
    }

    if (targetDriverAccount !== "active") {
      return jsonError(
        "The selected driver is not eligible for assignment.",
        422,
        headers,
      );
    }


    const reason = optionalString(body.reason);

    if (!reason) {
      return jsonError("A reassignment reason is required.", 400, headers);
    }

    if (reason.length > 1000) {
      return jsonError(
        "Reassignment reason cannot exceed 1,000 characters.",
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
      "reassign_logistics_assignment",
      {
        p_actor_id: userId,
        p_assignment_id: assignmentId,
        p_new_driver_id: newDriverId,
        p_new_vehicle_id: newVehicleId,
        p_reason: reason,
        p_priority: priority,
        p_notes: notes ?? null,
      },
    );

    if (error) {
      console.error("Logistics assignment reassignment RPC failed:", error);

      return jsonError(
        "Unable to reassign shipment. Check the replacement driver's and vehicle's eligibility.",
        422,
        headers,
      );
    }

    return NextResponse.json(
      {
        message: "Shipment reassigned successfully.",
        assignment: data,
      },
      { status: 200, headers },
    );
  } catch (error) {
    console.error("Logistics assignment reassignment failed:", error);

    return jsonError("Unable to reassign shipment right now.", 500, headers);
  }
}
