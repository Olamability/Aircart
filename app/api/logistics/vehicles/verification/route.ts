import { NextRequest, NextResponse } from "next/server";

import { authenticateMobileRequest } from "@/lib/mobileAuth";
import { getCorsHeaders } from "@/lib/cors";
import { getLogisticsAuthorization } from "@/lib/logistics/authorization";
import { permissions } from "@/lib/permissions";
import { supabaseAdmin } from "@/lib/supabase/admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type VerificationAction = "start_review" | "approve" | "reject";

interface VerificationRequest {
  vehicle_id: string;
  action: VerificationAction;
  reason?: string | null;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseRequest(
  body: unknown,
): { value: VerificationRequest } | { error: string } {
  if (!isObject(body)) {
    return { error: "Invalid vehicle verification request." };
  }

  const vehicleId = body.vehicle_id;
  const action = body.action;
  const reason = body.reason;

  if (
    typeof vehicleId !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      vehicleId,
    )
  ) {
    return { error: "A valid vehicle ID is required." };
  }

  if (
    action !== "start_review" &&
    action !== "approve" &&
    action !== "reject"
  ) {
    return { error: "Select a valid verification action." };
  }

  if (reason !== undefined && reason !== null && typeof reason !== "string") {
    return { error: "Verification notes must be text." };
  }

  const normalizedReason = typeof reason === "string" ? reason.trim() : "";

  if (normalizedReason.length > 1000) {
    return { error: "Verification notes cannot exceed 1000 characters." };
  }

  if (action === "reject" && normalizedReason.length < 10) {
    return {
      error: "Enter a rejection reason of at least 10 characters.",
    };
  }

  return {
    value: {
      vehicle_id: vehicleId,
      action,
      reason: normalizedReason || null,
    },
  };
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
        { error: "You do not have permission to review fleet vehicles." },
        { status: 403, headers },
      );
    }

    let body: unknown;

    try {
      body = await request.json();
    } catch {
      return NextResponse.json(
        { error: "Invalid JSON request body." },
        { status: 400, headers },
      );
    }

    const parsed = parseRequest(body);

    if (!("value" in parsed)) {
      return NextResponse.json(
        { error: parsed.error },
        { status: 400, headers },
      );
    }

    const { value } = parsed;

    const { data, error } = await supabaseAdmin.rpc(
      "review_logistics_vehicle",
      {
        p_actor_clerk_user_id: authenticated.userId,
        p_vehicle_id: value.vehicle_id,
        p_action: value.action,
        p_reason: value.reason,
        p_request_id: crypto.randomUUID(),
      },
    );

    if (error) {
      console.error("Vehicle verification RPC failed:", error);

      if (error.code === "P0002") {
        return NextResponse.json(
          { error: "The requested vehicle was not found." },
          { status: 404, headers },
        );
      }

      if (error.code === "P0001") {
        return NextResponse.json(
          {
            error:
              error.message ||
              "This vehicle is no longer in the expected state.",
          },
          { status: 409, headers },
        );
      }

      if (error.code === "22023") {
        return NextResponse.json(
          { error: error.message },
          { status: 400, headers },
        );
      }

      return NextResponse.json(
        { error: "Unable to update vehicle verification." },
        { status: 422, headers },
      );
    }

    const messages: Record<VerificationAction, string> = {
      start_review: "Vehicle moved into verification review.",
      approve:
        "Vehicle verification approved. Operational activation is still required.",
      reject: "Vehicle verification rejected. The vehicle remains unavailable.",
    };

    return NextResponse.json(
      {
        success: true,
        vehicle: data?.vehicle ?? null,
        message: messages[value.action],
      },
      { status: 200, headers },
    );
  } catch (error) {
    console.error("Vehicle verification request failed:", error);

    return NextResponse.json(
      { error: "Unable to process vehicle verification right now." },
      { status: 500, headers },
    );
  }
}
