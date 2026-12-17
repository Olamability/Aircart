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
  driver_type?: unknown;
}

interface DriverRecord {
  id: string;
  clerk_user_id: string;
  first_name: string;
  last_name: string;
  phone: string | null;
  driver_type: "driver" | "rider";
  verification_status: string;
  verification_notes?: string | null;
  verification_expires_at?: string | null;
  employment_status: string;
  employment_notes?: string | null;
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

    let { data: drivers, error: driversError } = await supabaseAdmin
      .from("logistics_drivers")
      .select(
        [
          "id",
          "clerk_user_id",
          "first_name",
          "last_name",
          "phone",
          "driver_type",
          "verification_status",
          "verification_notes",
          "verification_expires_at",
          "employment_status",
          "employment_notes",
          "availability_status",
          "created_at",
          "updated_at",
        ].join(","),
      )
      .order("created_at", { ascending: false })
      .limit(200);

    if (driversError) {
      const errorText = [
        driversError.message,
        driversError.details,
        driversError.hint,
      ]
        .filter(Boolean)
        .join(" ");

      const missingExpiryColumn =
        ["42703", "PGRST204"].includes(driversError.code ?? "") &&
        errorText.includes("verification_expires_at");

      if (!missingExpiryColumn) {
        throw driversError;
      }

      console.info(
        "Driver listing is using the pre-Stage-4 schema; verification expiry is unavailable.",
      );

      const legacyResult = await supabaseAdmin
        .from("logistics_drivers")
        .select(
          [
            "id",
            "clerk_user_id",
            "first_name",
            "last_name",
            "phone",
            "driver_type",
            "verification_status",
            "verification_notes",
            "employment_status",
            "employment_notes",
            "availability_status",
            "created_at",
            "updated_at",
          ].join(","),
        )
        .order("created_at", { ascending: false })
        .limit(200);

      drivers = legacyResult.data;
      driversError = legacyResult.error;
    }

    if (driversError) {
      throw driversError;
    }

    const driverRows = (drivers ?? []) as unknown as DriverRecord[];
    const driverClerkIds = [
      ...new Set(driverRows.map((driver) => driver.clerk_user_id)),
    ];
    const driverIds = driverRows.map((driver) => driver.id);

    const capabilityMap = new Map<
      string,
      { status: string; reason: string | null }
    >();
    const activeAssignmentDriverIds = new Set<string>();
    const restrictedClerkUserIds = new Set<string>();
    const unknownClerkUserIds = new Set<string>();
    let capabilitySchemaAvailable = true;

    if (driverIds.length > 0) {
      const [capResult, assignmentResult] = await Promise.all([
        supabaseAdmin
          .from("platform_user_capabilities")
          .select("clerk_user_id, capability, status, status_reason")
          .in("clerk_user_id", driverClerkIds)
          .in("capability", ["driver", "rider"]),
        supabaseAdmin
          .from("logistics_assignments")
          .select("driver_id")
          .in("driver_id", driverIds)
          .in("status", ["offered", "acknowledged"]),
      ]);

      if (assignmentResult.error) {
        throw assignmentResult.error;
      }

      if (capResult.error) {
        const capabilityErrorText = [
          capResult.error.message,
          capResult.error.details,
          capResult.error.hint,
        ]
          .filter(Boolean)
          .join(" ");

        const missingCapabilityTable =
          ["PGRST205", "42P01"].includes(capResult.error.code ?? "") &&
          capabilityErrorText.includes("platform_user_capabilities");

        if (!missingCapabilityTable) {
          throw capResult.error;
        }

        capabilitySchemaAvailable = false;
        console.info(
          "Driver listing is continuing without operational capability data because the capability-enforcement schema is unavailable.",
        );
      }

      for (const row of capResult.data ?? []) {
        capabilityMap.set(`${row.clerk_user_id}:${row.capability}`, {
          status: row.status,
          reason: row.status_reason ?? null,
        });
      }

      for (const row of assignmentResult.data ?? []) {
        activeAssignmentDriverIds.add(row.driver_id);
      }

      for (let i = 0; i < driverClerkIds.length; i += 100) {
        const chunk = driverClerkIds.slice(i, i + 100);

        try {
          const batch = await clerk.users.getUserList({
            userId: chunk,
            limit: chunk.length,
          });

          const returnedIds = new Set<string>();

          for (const clerkUser of batch.data) {
            returnedIds.add(clerkUser.id);

            if (clerkUser.banned || clerkUser.locked) {
              restrictedClerkUserIds.add(clerkUser.id);
            }
          }

          for (const id of chunk) {
            if (!returnedIds.has(id)) {
              unknownClerkUserIds.add(id);
            }
          }
        } catch (clerkErr) {
          for (const id of chunk) {
            unknownClerkUserIds.add(id);
          }

          console.warn(
            "Unable to verify Clerk restriction state for a driver batch:",
            clerkErr,
          );
        }
      }
    }

    const enrichedDrivers = driverRows.map((driver) => {
      const cap = capabilityMap.get(
        `${driver.clerk_user_id}:${driver.driver_type}`,
      );

      return {
        ...driver,
        capability_status: capabilitySchemaAvailable
          ? cap?.status ?? "none"
          : "unavailable",
        capability_reason: cap?.reason ?? null,
        has_active_assignment: activeAssignmentDriverIds.has(driver.id),
        account_restriction_status: restrictedClerkUserIds.has(
          driver.clerk_user_id,
        )
          ? "restricted"
          : unknownClerkUserIds.has(driver.clerk_user_id)
            ? "unknown"
            : "unrestricted",
      };
    });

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
        drivers: enrichedDrivers,
        eligible_users: eligibleUsers,
        can_manage: manageAuthorization.allowed,
        capability_schema_available: capabilitySchemaAvailable,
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

    if (!authorization.allowed) {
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
    const driverType = payload.driver_type;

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

    if (driverType !== "driver" && driverType !== "rider") {
      return jsonError("Select either Driver or Dispatch rider.", 400, headers);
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

    // Create the profile first. Database defaults deliberately
    // leave verification and employment pending and availability off.
    const { data: driver, error: insertError } = await supabaseAdmin
      .from("logistics_drivers")
      .insert({
        clerk_user_id: targetUserId,
        first_name: firstName,
        last_name: lastName,
        phone: phone || null,
        driver_type: driverType,
      })
      .select(
        [
          "id",
          "clerk_user_id",
          "first_name",
          "last_name",
          "phone",
          "driver_type",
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
          driver_type: createdDriver.driver_type,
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
        message: `${driverType === "driver" ? "Driver" : "Dispatch rider"} profile created. Verification and operational approval are still required.`,
        driver: createdDriver,
      },
      { status: 201, headers },
    );
  } catch (error) {
    console.error("Logistics driver onboarding failed:", error);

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
