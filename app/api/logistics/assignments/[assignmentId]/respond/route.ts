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

function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function optionalString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function jsonError(message: string, status: number, headers: HeadersInit) {
  return NextResponse.json({ error: message }, { status, headers });
}

async function ensureActiveClerkUser(userId: string): Promise<boolean> {
  const clerk = await clerkClient();
  const user = await clerk.users.getUser(userId);

  return !user.banned && !user.locked;
}

type RouteContext = {
  params: Promise<{
    assignmentId: string;
  }>;
};

/**
 * POST /api/logistics/assignments/:assignmentId/respond
 *
 * Driver accepts or declines an offered assignment.
 *
 * Request body:
 * { "response": "accept" }
 * { "response": "decline", "decline_reason": "..." }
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

    if (!(await ensureActiveClerkUser(userId))) {
      return jsonError(
        "Your account is not permitted to perform this action.",
        403,
        headers,
      );
    }

    const authorization = await getLogisticsAuthorization(
      userId,
      permissions.logistics_shipments_view,
    );

    if (!authorization.logisticsRoles.includes("driver")) {
      return jsonError(
        "Only registered logistics drivers can respond to assignments.",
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
      return jsonError("Invalid response request.", 400, headers);
    }

    const response = body.response;

    if (response !== "accept" && response !== "decline") {
      return jsonError(
        "Response must be either accept or decline.",
        400,
        headers,
      );
    }

    const declineReason = optionalString(body.decline_reason);

    if (response === "decline" && !declineReason) {
      return jsonError(
        "A reason is required when declining an assignment.",
        400,
        headers,
      );
    }

    if (declineReason && declineReason.length > 1000) {
      return jsonError(
        "Decline reason cannot exceed 1,000 characters.",
        400,
        headers,
      );
    }

    const { data, error } = await supabaseAdmin.rpc(
      "respond_to_logistics_assignment",
      {
        p_driver_clerk_user_id: userId,
        p_assignment_id: assignmentId,
        p_response: response,
        p_decline_reason: declineReason ?? null,
      },
    );

    if (error) {
      console.error("Logistics assignment response RPC failed:", error);

      return jsonError(
        "Unable to process your response. The assignment may no longer be available.",
        422,
        headers,
      );
    }

    return NextResponse.json(
      {
        message:
          response === "accept"
            ? "Assignment accepted successfully."
            : "Assignment declined successfully.",
        assignment: data,
      },
      { status: 200, headers },
    );
  } catch (error) {
    console.error("Logistics assignment response failed:", error);

    return jsonError(
      "Unable to process assignment response right now.",
      500,
      headers,
    );
  }
}
