import { NextRequest, NextResponse } from "next/server";
import { clerkClient } from "@clerk/nextjs/server";

import { syncOperationalCapabilityToClerkMetadata } from "@/lib/capabilities";
import { authenticateMobileRequest } from "@/lib/mobileAuth";
import { getCorsHeaders } from "@/lib/cors";
import { getLogisticsAuthorization } from "@/lib/logistics/authorization";
import { permissions } from "@/lib/permissions";
import { supabaseAdmin } from "@/lib/supabase/admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const verificationActions = [
  "start_review",
  "start_reverification",
  "approve_verification",
  "reject_verification",
  "suspend_verification",
  "revoke_verification",
  "expire_verification",
] as const;

const managementActions = [
  "activate_employment",
  "deactivate_employment",
  "reactivate_employment",
  "suspend_employment",
  "reinstate_employment",
  "terminate_employment",
  "set_available",
  "set_unavailable",
] as const;

const reasonRequiredActions = new Set<string>([
  "start_reverification",
  "reject_verification",
  "suspend_verification",
  "revoke_verification",
  "expire_verification",
  "deactivate_employment",
  "reactivate_employment",
  "suspend_employment",
  "reinstate_employment",
  "terminate_employment",
]);

const selfProtectedActions = new Set<string>([
  "approve_verification",
  "activate_employment",
  "reactivate_employment",
  "reinstate_employment",
]);

const activeAccountRequiredActions = new Set<string>([
  "approve_verification",
  "activate_employment",
  "reactivate_employment",
  "reinstate_employment",
  "set_available",
]);

type VerificationAction = (typeof verificationActions)[number];
type ManagementAction = (typeof managementActions)[number];
type DriverAction = VerificationAction | ManagementAction;

interface StatusRequestBody {
  driver_id?: unknown;
  action?: unknown;
  reason?: unknown;
}

function jsonError(message: string, status: number, headers: HeadersInit) {
  return NextResponse.json({ error: message }, { status, headers });
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function cleanString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function isVerificationAction(value: string): value is VerificationAction {
  return (verificationActions as readonly string[]).includes(value);
}

function isManagementAction(value: string): value is ManagementAction {
  return (managementActions as readonly string[]).includes(value);
}

async function authenticate(request: NextRequest) {
  const user = await authenticateMobileRequest(request);
  return user?.userId ?? null;
}

export async function OPTIONS(request: NextRequest) {
  return new NextResponse(null, {
    status: 204,
    headers: getCorsHeaders(request),
  });
}

/**
 * GET /api/logistics/drivers/status
 * Returns the current actor's driver-workflow capabilities.
 */
export async function GET(request: NextRequest) {
  const headers = getCorsHeaders(request);

  try {
    const userId = await authenticate(request);

    if (!userId) {
      return jsonError("Unauthorized.", 401, headers);
    }

    const [verification, management] = await Promise.all([
      getLogisticsAuthorization(
        userId,
        permissions.logistics_driver_verification,
      ),
      getLogisticsAuthorization(userId, permissions.logistics_drivers_manage),
    ]);

    return NextResponse.json(
      {
        can_verify: verification.allowed,
        can_manage: management.allowed,
      },
      { status: 200, headers },
    );
  } catch (error) {
    console.error("Driver workflow permission lookup failed:", error);

    return jsonError(
      "Unable to retrieve driver workflow permissions.",
      500,
      headers,
    );
  }
}

/**
 * POST /api/logistics/drivers/status
 * Executes one audited driver status transition.
 */
export async function POST(request: NextRequest) {
  const headers = getCorsHeaders(request);

  try {
    const actorId = await authenticate(request);

    if (!actorId) {
      return jsonError("Unauthorized.", 401, headers);
    }

    const body: unknown = await request.json();

    if (!isObject(body)) {
      return jsonError("Invalid driver status request.", 400, headers);
    }

    const payload = body as StatusRequestBody;
    const driverId = cleanString(payload.driver_id);
    const action = cleanString(payload.action);
    const reason = cleanString(payload.reason);

    if (
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
        driverId,
      )
    ) {
      return jsonError("A valid driver ID is required.", 400, headers);
    }

    if (!isVerificationAction(action) && !isManagementAction(action)) {
      return jsonError("Invalid driver status action.", 400, headers);
    }

    if (reason.length > 1000) {
      return jsonError(
        "The reason cannot exceed 1000 characters.",
        400,
        headers,
      );
    }

    if (reasonRequiredActions.has(action) && reason.length < 10) {
      return jsonError(
        "Please provide a reason of at least 10 characters.",
        400,
        headers,
      );
    }

    const requiredPermission = isVerificationAction(action)
      ? permissions.logistics_driver_verification
      : permissions.logistics_drivers_manage;

    const authorization = await getLogisticsAuthorization(
      actorId,
      requiredPermission,
    );

    if (!authorization.allowed) {
      return jsonError(
        "You do not have permission to perform this driver action.",
        403,
        headers,
      );
    }

    const { data: targetDriver, error: targetLookupError } = await supabaseAdmin
      .from("logistics_drivers")
      .select("id, clerk_user_id, driver_type")
      .eq("id", driverId)
      .maybeSingle<{
        id: string;
        clerk_user_id: string;
        driver_type: "driver" | "rider";
      }>();

    if (targetLookupError) {
      throw targetLookupError;
    }

    if (!targetDriver) {
      return jsonError("Driver profile not found.", 404, headers);
    }

    if (
      selfProtectedActions.has(action) &&
      targetDriver.clerk_user_id === actorId
    ) {
      return jsonError(
        "You cannot approve or activate your own driver lifecycle status.",
        403,
        headers,
      );
    }

    if (activeAccountRequiredActions.has(action)) {
      const clerk = await clerkClient();
      const targetUser = await clerk.users
        .getUser(targetDriver.clerk_user_id)
        .catch(() => null);

      if (!targetUser || targetUser.banned || targetUser.locked) {
        return jsonError(
          "This user's platform account is suspended, locked, or unavailable and cannot be activated or made available.",
          409,
          headers,
        );
      }
    }

    const { data, error } = await supabaseAdmin.rpc(
      "manage_logistics_driver_status",
      {
        p_actor_clerk_user_id: actorId,
        p_driver_id: driverId,
        p_action: action as DriverAction,
        p_reason: reason || null,
        p_request_id: request.headers.get("x-request-id"),
      },
    );

    if (error) {
      if (error.code === "42501") {
        return jsonError(error.message, 403, headers);
      }

      if (error.code === "P0002") {
        return jsonError("Driver profile not found.", 404, headers);
      }

      if (error.code === "P0001") {
        return jsonError(error.message, 409, headers);
      }

      if (error.code === "22023") {
        return jsonError(error.message, 400, headers);
      }

      throw error;
    }

    const rpcResult = (data ?? {}) as {
      driver?: { clerk_user_id?: string; driver_type?: string } | null;
      capability_status?: string;
      has_active_assignment?: boolean;
      active_assignment_ids?: string[];
    };

    const capabilityType =
      rpcResult.driver?.driver_type === "driver" ||
      rpcResult.driver?.driver_type === "rider"
        ? rpcResult.driver.driver_type
        : targetDriver.driver_type;

    if (
      capabilityType &&
      rpcResult.capability_status &&
      rpcResult.capability_status !== "none"
    ) {
      try {
        await syncOperationalCapabilityToClerkMetadata(
          targetDriver.clerk_user_id,
          capabilityType,
          rpcResult.capability_status === "active",
          {
            action: `DRIVER_LIFECYCLE_${action.toUpperCase()}`,
            performedBy: actorId,
            details: reason || `Driver lifecycle action '${action}'`,
          },
        );
      } catch (mirrorError) {
        console.warn(
          "Driver lifecycle committed in Supabase, but Clerk capability metadata sync failed:",
          mirrorError,
        );
      }
    }

    const hasActiveAssignment = Boolean(rpcResult.has_active_assignment);

    return NextResponse.json(
      {
        success: true,
        message: hasActiveAssignment
          ? "Driver status updated. Notice: this driver still has an active assignment that must be reassigned or cancelled before clearing busy status."
          : "Driver status updated successfully.",
        driver: rpcResult.driver ?? null,
        capability_status: rpcResult.capability_status ?? "none",
        has_active_assignment: hasActiveAssignment,
        active_assignment_ids: rpcResult.active_assignment_ids ?? [],
      },
      { status: 200, headers },
    );
  } catch (error) {
    console.error("Driver status update failed:", error);

    return jsonError(
      "Unable to update the driver status right now.",
      500,
      headers,
    );
  }
}
