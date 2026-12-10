import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";

import { authenticateMobileRequest } from "@/lib/mobileAuth";
import { getCorsHeaders } from "@/lib/cors";
import { getLogisticsAuthorization } from "@/lib/logistics/authorization";
import { permissions } from "@/lib/permissions";
import { supabaseAdmin } from "@/lib/supabase/admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ALLOWED_ACTIONS = [
  "activate",
  "set_available",
  "set_unavailable",
] as const;

type VehicleOperation = (typeof ALLOWED_ACTIONS)[number];

interface OperationRequest {
  vehicle_id?: unknown;
  action?: unknown;
}

function jsonResponse(
  request: NextRequest,
  body: Record<string, unknown>,
  status = 200,
) {
  return NextResponse.json(body, {
    status,
    headers: getCorsHeaders(request),
  });
}

function isValidUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    value,
  );
}

export async function OPTIONS(request: NextRequest) {
  return new NextResponse(null, {
    status: 204,
    headers: getCorsHeaders(request),
  });
}

export async function POST(request: NextRequest) {
  try {
    const authenticated = await authenticateMobileRequest(request);

    if (!authenticated) {
      return jsonResponse(
        request,
        { error: "Unauthorized. Please sign in again." },
        401,
      );
    }

    const authorization = await getLogisticsAuthorization(
      authenticated.userId,
      permissions.logistics_vehicles_manage,
    );

    if (!authorization.allowed) {
      return jsonResponse(
        request,
        {
          error: "You do not have permission to manage fleet operations.",
        },
        403,
      );
    }

    let body: OperationRequest;

    try {
      body = (await request.json()) as OperationRequest;
    } catch {
      return jsonResponse(
        request,
        { error: "Invalid JSON request body." },
        400,
      );
    }

    if (
      typeof body.vehicle_id !== "string" ||
      !isValidUuid(body.vehicle_id.trim())
    ) {
      return jsonResponse(
        request,
        { error: "A valid vehicle ID is required." },
        400,
      );
    }

    if (
      typeof body.action !== "string" ||
      !ALLOWED_ACTIONS.includes(body.action as VehicleOperation)
    ) {
      return jsonResponse(
        request,
        { error: "Select a valid vehicle operation." },
        400,
      );
    }

    const vehicleId = body.vehicle_id.trim();
    const action = body.action as VehicleOperation;

    const { data, error } = await supabaseAdmin.rpc(
      "manage_logistics_vehicle_operations",
      {
        p_actor_clerk_user_id: authenticated.userId,
        p_vehicle_id: vehicleId,
        p_action: action,
        p_request_id: randomUUID(),
      },
    );

    if (error) {
      console.error("Vehicle operations RPC failed:", {
        code: error.code,
        message: error.message,
        vehicleId,
        action,
      });

      if (error.code === "PGRST202" || error.code === "42883") {
        return jsonResponse(
          request,
          {
            error:
              "Vehicle operations are not available yet. Please try again after the database update.",
          },
          503,
        );
      }

      if (error.code === "P0002") {
        return jsonResponse(
          request,
          { error: "The requested vehicle could not be found." },
          404,
        );
      }

      if (error.code === "23505") {
        return jsonResponse(
          request,
          {
            error: "This vehicle already has an active dispatch assignment.",
          },
          409,
        );
      }

      return jsonResponse(
        request,
        {
          error:
            error.message ||
            "Unable to update the vehicle's operational status.",
        },
        409,
      );
    }

    const result =
      typeof data === "object" && data !== null
        ? (data as Record<string, unknown>)
        : {};

    return jsonResponse(
      request,
      {
        success: true,
        message: "Vehicle operation completed successfully.",
        vehicle: result.vehicle ?? null,
      },
      200,
    );
  } catch (error) {
    console.error("Vehicle operation request failed:", error);

    return jsonResponse(
      request,
      {
        error:
          "Unable to process the vehicle operation right now. Please try again.",
      },
      500,
    );
  }
}
