import { NextRequest, NextResponse } from "next/server";

import { authenticateMobileRequest } from "@/lib/mobileAuth";
import { getCorsHeaders } from "@/lib/cors";
import { getLogisticsAuthorization } from "@/lib/logistics/authorization";
import { permissions } from "@/lib/permissions";
import { supabaseAdmin } from "@/lib/supabase/admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ACTIONS = ["activate", "set_available", "set_unavailable"] as const;

type VehicleAction = (typeof ACTIONS)[number];

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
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
    const authenticated = await authenticateMobileRequest(request);

    if (!authenticated) {
      return NextResponse.json(
        { error: "Unauthorized. Please sign in again." },
        { status: 401, headers },
      );
    }

    const authorization = await getLogisticsAuthorization(
      authenticated.userId,
      permissions.logistics_vehicles_manage,
    );

    if (!authorization.allowed) {
      return NextResponse.json(
        { error: "You do not have permission to manage fleet operations." },
        { status: 403, headers },
      );
    }

    const body: unknown = await request.json();

    if (!isObject(body)) {
      return NextResponse.json(
        { error: "Invalid vehicle operation request." },
        { status: 400, headers },
      );
    }

    const vehicleId =
      typeof body.vehicle_id === "string" ? body.vehicle_id.trim() : "";

    const action = body.action;

    if (
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
        vehicleId,
      )
    ) {
      return NextResponse.json(
        { error: "A valid vehicle ID is required." },
        { status: 400, headers },
      );
    }

    if (
      typeof action !== "string" ||
      !ACTIONS.includes(action as VehicleAction)
    ) {
      return NextResponse.json(
        { error: "Select a valid vehicle operation." },
        { status: 400, headers },
      );
    }

    const { data, error } = await supabaseAdmin.rpc(
      "manage_logistics_vehicle_operations",
      {
        p_actor_clerk_user_id: authenticated.userId,
        p_vehicle_id: vehicleId,
        p_action: action,
        p_request_id: crypto.randomUUID(),
      },
    );

    if (error) {
      console.error("Vehicle operational update failed:", error);

      if (error.code === "P0002") {
        return NextResponse.json(
          { error: "Vehicle not found." },
          { status: 404, headers },
        );
      }

      if (error.code === "22023" || error.code === "P0001") {
        return NextResponse.json(
          { error: error.message },
          { status: 409, headers },
        );
      }

      return NextResponse.json(
        { error: "Unable to update vehicle operational status." },
        { status: 500, headers },
      );
    }

    const messages: Record<VehicleAction, string> = {
      activate: "Vehicle activated successfully. It is still unavailable.",
      set_available: "Vehicle is now available for dispatch.",
      set_unavailable: "Vehicle is now unavailable for dispatch.",
    };

    return NextResponse.json(
      {
        success: true,
        vehicle: data?.vehicle ?? null,
        message: messages[action as VehicleAction],
      },
      { status: 200, headers },
    );
  } catch (error) {
    console.error("Vehicle operations API failed:", error);

    return NextResponse.json(
      { error: "Unable to process the vehicle operation right now." },
      { status: 500, headers },
    );
  }
}
