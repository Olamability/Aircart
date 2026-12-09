import { NextRequest, NextResponse } from "next/server";
import { clerkClient } from "@clerk/nextjs/server";

import { authenticateMobileRequest } from "@/lib/mobileAuth";
import { getCorsHeaders } from "@/lib/cors";
import { getLogisticsAuthorization } from "@/lib/logistics/authorization";
import { permissions } from "@/lib/permissions";
import { supabaseAdmin } from "@/lib/supabase/admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type JsonObject = Record<string, unknown>;

interface DriverCreateBody extends JsonObject {
  clerk_user_id?: unknown;
  first_name?: unknown;
  last_name?: unknown;
  phone?: unknown;
}

interface DriverRecord {
  id: string;
  clerk_user_id: string;
  first_name: string;
  last_name: string;
  phone: string | null;
  verification_status: string;
  employment_status: string;
  availability_status: string;
  created_at: string;
  updated_at: string;
}

function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function cleanString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function jsonError(message: string, status: number, headers: HeadersInit) {
  return NextResponse.json({ error: message }, { status, headers });
}

function getLogisticsRoles(metadata: Record<string, unknown>): string[] {
  const value = metadata.logisticsRoles;

  return Array.isArray(value)
    ? [
        ...new Set(
          value.filter((role): role is string => typeof role === "string"),
        ),
      ]
    : [];
}

async function authenticateRequest(request: NextRequest) {
  const authenticatedUser = await authenticateMobileRequest(request);

  if (!authenticatedUser) {
    return null;
  }

  return {
    userId: authenticatedUser.userId,
    clerk: await clerkClient(),
  };
}

async function requireDriverPermission(
  userId: string,
  permission:
    | typeof permissions.logistics_drivers_view
    | typeof permissions.logistics_drivers_manage,
) {
  return getLogisticsAuthorization(userId, permission);
}

export async function OPTIONS(request: NextRequest) {
  return new NextResponse(null, {
    status: 204,
    headers: getCorsHeaders(request),
  });
}

/**
 * GET /api/logistics/drivers
 *
 * Requires logistics_drivers_view.
 *
 * Optional:
 *   ?q=search-term
 *
 * Users eligible for onboarding are returned only to users
 * who also have logistics_drivers_manage.
 */
export async function GET(request: NextRequest) {
  const headers = getCorsHeaders(request);

  try {
    const authenticated = await authenticateRequest(request);

    if (!authenticated) {
      return jsonError("Unauthorized.", 401, headers);
    }

    const { userId, clerk } = authenticated;

    const authorization = await requireDriverPermission(
      userId,
      permissions.logistics_drivers_view,
    );

    if (!authorization.allowed) {
      return jsonError(
        "You do not have permission to view driver profiles.",
        403,
        headers,
      );
    }

    const searchParams = request.nextUrl.searchParams;
    const search = cleanString(searchParams.get("q"));

    if (search.length > 100) {
      return jsonError("Search query is too long.", 400, headers);
    }

    const { data: drivers, error: driversError } = await supabaseAdmin
      .from("logistics_drivers")
      .select(
        [
          "id",
          "clerk_user_id",
          "first_name",
          "last_name",
          "phone",
          "verification_status",
          "employment_status",
          "availability_status",
          "created_at",
          "updated_at",
        ].join(","),
      )
      .order("created_at", { ascending: false })
      .limit(200);

    if (driversError) {
      throw driversError;
    }

    const manageAuthorization = await requireDriverPermission(
      userId,
      permissions.logistics_drivers_manage,
    );

    let eligibleUsers: Array<{
      id: string;
      first_name: string;
      last_name: string;
      email: string | null;
      phone: string | null;
      platform_role: string;
    }> = [];

    // Do not expose the Clerk user directory to view-only staff.
    // Require a search term to avoid unnecessarily listing accounts.
    if (manageAuthorization.allowed && search.length >= 2) {
      const driverRows = (drivers ?? []) as unknown as DriverRecord[];

      const linkedUserIds = new Set(
        driverRows.map((driver) => driver.clerk_user_id),
      );

      const userList = await clerk.users.getUserList({
        query: search,
        limit: 50,
        orderBy: "-created_at",
      });

      eligibleUsers = userList.data
        .filter((user) => {
          return !user.banned && !user.locked && !linkedUserIds.has(user.id);
        })
        .map((user) => ({
          id: user.id,
          first_name: user.firstName ?? "",
          last_name: user.lastName ?? "",
          email: user.emailAddresses?.[0]?.emailAddress ?? null,
          phone: user.phoneNumbers?.[0]?.phoneNumber ?? null,
          platform_role:
            typeof user.publicMetadata?.role === "string"
              ? user.publicMetadata.role
              : "customer",
        }));
    }

    return NextResponse.json(
      {
        drivers: drivers ?? [],
        eligible_users: eligibleUsers,
        can_manage: manageAuthorization.allowed,
      },
      { status: 200, headers },
    );
  } catch (error) {
    console.error("Logistics driver retrieval failed:", error);

    return jsonError(
      "Unable to retrieve driver information right now.",
      500,
      headers,
    );
  }
}

/**
 * POST /api/logistics/drivers
 *
 * Creates a pending driver profile for an existing Clerk account.
 *
 * Does not verify, activate or make the driver available.
 */
export async function POST(request: NextRequest) {
  const headers = getCorsHeaders(request);

  let createdDriverId: string | null = null;
  let targetUserId: string | null = null;
  let roleWasAdded = false;

  try {
    const authenticated = await authenticateRequest(request);

    if (!authenticated) {
      return jsonError("Unauthorized.", 401, headers);
    }

    const { userId: actorId, clerk } = authenticated;

    const authorization = await requireDriverPermission(
      actorId,
      permissions.logistics_drivers_manage,
    );

    if (
      !authorization.allowed ||
      authorization.logisticsRoles.includes("driver")
    ) {
      return jsonError(
        "You do not have permission to onboard drivers.",
        403,
        headers,
      );
    }

    const body: unknown = await request.json();

    if (!isObject(body)) {
      return jsonError("Invalid driver onboarding request.", 400, headers);
    }

    const payload = body as DriverCreateBody;

    targetUserId = cleanString(payload.clerk_user_id);

    const firstName = cleanString(payload.first_name);
    const lastName = cleanString(payload.last_name);
    const phone = cleanString(payload.phone);

    if (!targetUserId || targetUserId.length > 255) {
      return jsonError("A valid Clerk user ID is required.", 400, headers);
    }

    if (firstName.length < 1 || firstName.length > 100) {
      return jsonError(
        "First name must contain between 1 and 100 characters.",
        400,
        headers,
      );
    }

    if (lastName.length < 1 || lastName.length > 100) {
      return jsonError(
        "Last name must contain between 1 and 100 characters.",
        400,
        headers,
      );
    }

    if (
      phone.length > 25 ||
      (phone.length > 0 && !/^[+()\d\s.-]+$/.test(phone))
    ) {
      return jsonError("Enter a valid phone number.", 400, headers);
    }

    // Confirm that the target account exists and is not restricted.
    const targetUser = await clerk.users.getUser(targetUserId);

    if (targetUser.banned || targetUser.locked) {
      return jsonError(
        "This account is restricted and cannot be onboarded.",
        409,
        headers,
      );
    }

    // A driver must use their own existing Spaazr identity.
    // Never create a duplicate Clerk account.
    const { data: existingDriver, error: existingDriverError } =
      await supabaseAdmin
        .from("logistics_drivers")
        .select("id")
        .eq("clerk_user_id", targetUserId)
        .maybeSingle();

    if (existingDriverError) {
      throw existingDriverError;
    }

    if (existingDriver) {
      return jsonError(
        "This account already has a Logistics driver profile.",
        409,
        headers,
      );
    }

    const existingMetadata = {
      ...(targetUser.publicMetadata as Record<string, unknown>),
    };

    const previousRoles = getLogisticsRoles(existingMetadata);
    const nextRoles = previousRoles.includes("driver")
      ? previousRoles
      : [...previousRoles, "driver"];

    // Create the profile first. Database defaults deliberately
    // leave verification and employment pending and availability off.
    const { data: driver, error: insertError } = await supabaseAdmin
      .from("logistics_drivers")
      .insert({
        clerk_user_id: targetUserId,
        first_name: firstName,
        last_name: lastName,
        phone: phone || null,
      })
      .select(
        [
          "id",
          "clerk_user_id",
          "first_name",
          "last_name",
          "phone",
          "verification_status",
          "employment_status",
          "availability_status",
          "created_at",
          "updated_at",
        ].join(","),
      )
      .single();

    if (insertError) {
      if (insertError.code === "23505") {
        return jsonError(
          "A driver profile already exists for this account.",
          409,
          headers,
        );
      }

      throw insertError;
    }

    const createdDriver = driver as unknown as DriverRecord;

    createdDriverId = createdDriver.id;

    // Add the operational role while preserving all other metadata.
    if (!previousRoles.includes("driver")) {
      await clerk.users.updateUserMetadata(targetUserId, {
        publicMetadata: {
          ...existingMetadata,
          logisticsRoles: nextRoles,
        },
      });

      roleWasAdded = true;
    }

    // Existing sessions may have stale Clerk claims.
    const sessions = await clerk.sessions.getSessionList({
      userId: targetUserId,
    });

    await Promise.all(
      sessions.data.map((session) => clerk.sessions.revokeSession(session.id)),
    );

    // Record the onboarding operation in the append-only
    // Logistics operational audit table.
    const { error: auditError } = await supabaseAdmin
      .from("logistics_audit_logs")
      .insert({
        actor_type: "staff",
        actor_clerk_user_id: actorId,
        action: "DRIVER_PROFILE_CREATED",
        entity_type: "logistics_driver",
        entity_id: createdDriver.id,
        previous_data: null,
        new_data: {
          clerk_user_id: targetUserId,
          first_name: firstName,
          last_name: lastName,
          verification_status: createdDriver.verification_status,
          employment_status: createdDriver.employment_status,
          availability_status: createdDriver.availability_status,
        },
        metadata: {
          source: "logistics_admin_driver_onboarding",
        },
        request_id: request.headers.get("x-request-id"),
      });

    if (auditError) {
      throw auditError;
    }

    return NextResponse.json(
      {
        success: true,
        message:
          "Driver profile created. Verification and operational approval are still required.",
        driver: createdDriver,
      },
      { status: 201, headers },
    );
  } catch (error) {
    console.error("Logistics driver onboarding failed:", error);

    // Compensating rollback: remove only the role this operation
    // introduced, preserving other metadata fields.
    if (targetUserId && roleWasAdded) {
      try {
        const client = await clerkClient();
        const currentUser = await client.users.getUser(targetUserId);

        const currentMetadata = {
          ...(currentUser.publicMetadata as Record<string, unknown>),
        };

        const currentRoles = getLogisticsRoles(currentMetadata);

        await client.users.updateUserMetadata(targetUserId, {
          publicMetadata: {
            ...currentMetadata,
            logisticsRoles: currentRoles.filter((role) => role !== "driver"),
          },
        });
      } catch (rollbackError) {
        console.error(
          "Driver role rollback failed. Manual review is required:",
          rollbackError,
        );
      }
    }

    if (createdDriverId) {
      const { error: deleteError } = await supabaseAdmin
        .from("logistics_drivers")
        .delete()
        .eq("id", createdDriverId);

      if (deleteError) {
        console.error(
          "Driver profile rollback failed. Manual review is required:",
          deleteError,
        );
      }
    }

    return jsonError(
      "Unable to complete driver onboarding. No new driver access should be assumed; check the account and driver records before retrying.",
      500,
      headers,
    );
  }
}
