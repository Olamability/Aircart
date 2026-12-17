import "server-only";

import { cache } from "react";
import { auth, clerkClient } from "@clerk/nextjs/server";
import { getClerkUserWithRetry } from "@/lib/clerkAccount";
import { supabaseAdmin } from "@/lib/supabase/admin";
import {
  rolePermissions,
  isOperationalCapability,
  type OperationalCapability,
  type Role,
} from "@/lib/permissions";

export type CapabilityStatus = "active" | "suspended" | "revoked" | "none";

export type CapabilitySource =
  "capability_table" | "clerk_metadata" | "legacy_role" | "none";

export interface VendorCapabilityAuthorization {
  userId: string;
  platformRole: Role;
  hasVendorCapability: boolean;
  canAccessVendorWorkspace: boolean;
  capabilityStatus: CapabilityStatus;
  source: CapabilitySource;
  statusReason: string | null;
  accountRestricted: boolean;
}

export interface DriverOperationalCapabilityAuthorization {
  userId: string;
  authorized: boolean;
  capability: "driver" | "rider" | null;
  driverId: string | null;
  capabilityStatus: CapabilityStatus;
  verificationStatus: string | null;
  verificationExpiresAt: string | null;
  employmentStatus: string | null;
  availabilityStatus: string | null;
  accountRestricted: boolean;
  resolutionError: boolean;
  reason: string | null;
}

interface CapabilityRow {
  id: string;
  clerk_user_id: string;
  capability: OperationalCapability;
  status: "active" | "suspended" | "revoked";
  source_application_id: string | null;
  status_reason: string | null;
  granted_at: string;
  updated_at: string;
}

interface DriverProfileAuthorizationRow {
  id: string;
  clerk_user_id: string;
  driver_type: "driver" | "rider";
  verification_status: string;
  verification_expires_at: string | null;
  employment_status: string;
  availability_status: string;
}


function resolvePlatformRoleFromMetadata(metadata: unknown): Role {
  if (typeof metadata === "object" && metadata !== null && "role" in metadata) {
    const rawRole = (metadata as Record<string, unknown>).role;
    if (
      typeof rawRole === "string" &&
      Object.prototype.hasOwnProperty.call(rolePermissions, rawRole)
    ) {
      return rawRole as Role;
    }
  }

  return "customer";
}

function getCapabilitiesFromClerkMetadata(
  metadata: unknown,
): OperationalCapability[] {
  if (
    typeof metadata !== "object" ||
    metadata === null ||
    !("operationalCapabilities" in metadata)
  ) {
    return [];
  }

  const raw = (metadata as Record<string, unknown>).operationalCapabilities;
  if (!Array.isArray(raw)) {
    return [];
  }

  return [...new Set(raw.filter(isOperationalCapability))];
}

function isMissingRelationError(error: { code?: string } | null): boolean {
  return error?.code === "42P01" || error?.code === "PGRST205";
}

/**
 * Resolves driver/rider operational access from authoritative Supabase records.
 *
 * Clerk operationalCapabilities and legacy logisticsRoles are deliberately
 * not consulted here. A capability is usable only when it matches the user's
 * driver profile and that profile is verified and actively employed.
 * Availability is intentionally excluded; it is an assignment-readiness state.
 */
export const getDriverOperationalCapabilityForUser = cache(
  async (userId: string): Promise<DriverOperationalCapabilityAuthorization> => {
    const denied = (
      overrides: Partial<DriverOperationalCapabilityAuthorization> = {},
    ): DriverOperationalCapabilityAuthorization => ({
      userId,
      authorized: false,
      capability: null,
      driverId: null,
      capabilityStatus: "none",
      verificationStatus: null,
      verificationExpiresAt: null,
      employmentStatus: null,
      availabilityStatus: null,
      accountRestricted: false,
      resolutionError: false,
      reason: null,
      ...overrides,
    });

    if (!userId?.trim()) {
      return denied({ reason: "An authenticated user is required." });
    }

    const [clerkUser, capabilityQuery, driverQuery] = await Promise.all([
      getClerkUserWithRetry(userId),
      supabaseAdmin
        .from("platform_user_capabilities")
        .select(
          "id, clerk_user_id, capability, status, source_application_id, status_reason, granted_at, updated_at",
        )
        .eq("clerk_user_id", userId)
        .in("capability", ["driver", "rider"])
        .returns<CapabilityRow[]>(),
      supabaseAdmin
        .from("logistics_drivers")
        .select(
          "id, clerk_user_id, driver_type, verification_status, verification_expires_at, employment_status, availability_status",
        )
        .eq("clerk_user_id", userId)
        .maybeSingle<DriverProfileAuthorizationRow>(),
    ]);

    if (clerkUser.banned || clerkUser.locked) {
      return denied({
        accountRestricted: true,
        capabilityStatus: "suspended",
        reason: "The account is banned or locked.",
      });
    }

    if (capabilityQuery.error || driverQuery.error) {
      console.error("Failed to resolve driver/rider authorization:", {
        capabilityError: capabilityQuery.error?.code,
        driverProfileError: driverQuery.error?.code,
      });

      return denied({
        resolutionError: true,
        reason: "Operational authorization could not be verified.",
      });
    }

    const profile = driverQuery.data;

    if (!profile) {
      return denied({
        reason: "No Logistics driver profile is linked to this account.",
      });
    }

    const capability = profile.driver_type;

    if (capability !== "driver" && capability !== "rider") {
      return denied({
        driverId: profile.id,
        verificationStatus: profile.verification_status,
        verificationExpiresAt: profile.verification_expires_at,
        employmentStatus: profile.employment_status,
        availabilityStatus: profile.availability_status,
        reason: "The driver profile has an invalid operational classification.",
      });
    }

    const capabilityRow = (capabilityQuery.data ?? []).find(
      (row) => row.capability === capability,
    );

    if (!capabilityRow) {
      return denied({
        capability,
        driverId: profile.id,
        verificationStatus: profile.verification_status,
        verificationExpiresAt: profile.verification_expires_at,
        employmentStatus: profile.employment_status,
        availabilityStatus: profile.availability_status,
        reason: "No matching operational capability has been granted.",
      });
    }

    if (capabilityRow.status !== "active") {
      return denied({
        capability,
        driverId: profile.id,
        capabilityStatus: capabilityRow.status,
        verificationStatus: profile.verification_status,
        verificationExpiresAt: profile.verification_expires_at,
        employmentStatus: profile.employment_status,
        availabilityStatus: profile.availability_status,
        reason:
          capabilityRow.status_reason ??
          `The ${capability} capability is ${capabilityRow.status}.`,
      });
    }

    const verificationExpired =
      Boolean(profile.verification_expires_at) &&
      new Date(profile.verification_expires_at as string).getTime() <=
        Date.now();

    if (profile.verification_status !== "verified" || verificationExpired) {
      return denied({
        capability,
        driverId: profile.id,
        capabilityStatus: "active",
        verificationStatus: verificationExpired
          ? "expired"
          : profile.verification_status,
        verificationExpiresAt: profile.verification_expires_at,
        employmentStatus: profile.employment_status,
        availabilityStatus: profile.availability_status,
        reason: verificationExpired
          ? "The driver verification has expired."
          : "The driver profile has not been verified.",
      });
    }

    if (profile.employment_status !== "active") {
      return denied({
        capability,
        driverId: profile.id,
        capabilityStatus: "active",
        verificationStatus: profile.verification_status,
        verificationExpiresAt: profile.verification_expires_at,
        employmentStatus: profile.employment_status,
        availabilityStatus: profile.availability_status,
        reason: "The driver is not actively employed.",
      });
    }

    return {
      userId,
      authorized: true,
      capability,
      driverId: profile.id,
      capabilityStatus: "active",
      verificationStatus: profile.verification_status,
      verificationExpiresAt: profile.verification_expires_at,
      employmentStatus: profile.employment_status,
      availabilityStatus: profile.availability_status,
      accountRestricted: false,
      resolutionError: false,
      reason: null,
    };
  },
);

/**
 * Resolves a user's independent vendor operational capability for the current request.
 * Platform administrative roles (super_admin, admin, product_manager) never implicitly
 * grant vendor operational access.
 */
export const getVendorCapabilityForUser = cache(
  async (userId: string): Promise<VendorCapabilityAuthorization> => {
    if (!userId?.trim()) {
      return {
        userId: "",
        platformRole: "customer",
        hasVendorCapability: false,
        canAccessVendorWorkspace: false,
        capabilityStatus: "none",
        source: "none",
        statusReason: null,
        accountRestricted: false,
      };
    }

    const [clerkUser, capabilityQuery] = await Promise.all([
      getClerkUserWithRetry(userId),
      supabaseAdmin
        .from("platform_user_capabilities")
        .select(
          "id, clerk_user_id, capability, status, source_application_id, status_reason, granted_at, updated_at",
        )
        .eq("clerk_user_id", userId)
        .eq("capability", "vendor")
        .maybeSingle<CapabilityRow>(),
    ]);

    const platformRole = resolvePlatformRoleFromMetadata(
      clerkUser.publicMetadata,
    );
    const accountRestricted = Boolean(clerkUser.banned || clerkUser.locked);

    if (accountRestricted) {
      return {
        userId,
        platformRole,
        hasVendorCapability: false,
        canAccessVendorWorkspace: false,
        capabilityStatus: "suspended",
        source: "none",
        statusReason: "Account is suspended or locked.",
        accountRestricted: true,
      };
    }

    if (
      capabilityQuery.error &&
      !isMissingRelationError(capabilityQuery.error)
    ) {
      console.error(
        "Failed to inspect vendor operational capability:",
        capabilityQuery.error.code,
      );
      return {
        userId,
        platformRole,
        hasVendorCapability: false,
        canAccessVendorWorkspace: false,
        capabilityStatus: "none",
        source: "none",
        statusReason: null,
        accountRestricted: false,
      };
    }

    const capRow = capabilityQuery.data;

    if (capRow) {
      if (capRow.status === "active") {
        return {
          userId,
          platformRole,
          hasVendorCapability: true,
          canAccessVendorWorkspace: true,
          capabilityStatus: "active",
          source: "capability_table",
          statusReason: capRow.status_reason,
          accountRestricted: false,
        };
      }

      if (capRow.status === "suspended") {
        // Suspended vendor capability denies operational mutations while permitting
        // the vendor to see their suspension status in the vendor workspace.
        return {
          userId,
          platformRole,
          hasVendorCapability: false,
          canAccessVendorWorkspace: true,
          capabilityStatus: "suspended",
          source: "capability_table",
          statusReason: capRow.status_reason,
          accountRestricted: false,
        };
      }

      return {
        userId,
        platformRole,
        hasVendorCapability: false,
        canAccessVendorWorkspace: false,
        capabilityStatus: "revoked",
        source: "capability_table",
        statusReason: capRow.status_reason,
        accountRestricted: false,
      };
    }

    // Clerk operationalCapabilities and the legacy primary vendor role are
    // mirrors/history only. Neither can grant access without an authoritative
    // Supabase capability record. Missing-table errors also fail closed.
    return {
      userId,
      platformRole,
      hasVendorCapability: false,
      canAccessVendorWorkspace: false,
      capabilityStatus: "none",
      source: "none",
      statusReason: null,
      accountRestricted: false,
    };
  },
);

export const getCurrentVendorCapability =
  async (): Promise<VendorCapabilityAuthorization | null> => {
    const { userId } = await auth();
    if (!userId) {
      return null;
    }

    return getVendorCapabilityForUser(userId);
  };

export const hasActiveVendorCapability = async (): Promise<boolean> => {
  const authz = await getCurrentVendorCapability();
  return Boolean(authz?.hasVendorCapability);
};

export const requireVendorCapability =
  async (): Promise<VendorCapabilityAuthorization> => {
    const authz = await getCurrentVendorCapability();
    if (!authz || !authz.hasVendorCapability) {
      throw new Error("Unauthorized: Active vendor capability required.");
    }

    return authz;
  };

/**
 * Fetches all independent operational capabilities for a user from Supabase + Clerk metadata.
 * Used by Super Admin user governance and diagnostics.
 */
export async function getUserOperationalCapabilitiesSummary(userId: string) {
  const [clerkUser, { data: rows, error }] = await Promise.all([
    getClerkUserWithRetry(userId),
    supabaseAdmin
      .from("platform_user_capabilities")
      .select(
        "id, capability, status, source_application_id, granted_by_clerk_user_id, granted_at, updated_by_clerk_user_id, status_reason, updated_at",
      )
      .eq("clerk_user_id", userId),
  ]);

  const role = resolvePlatformRoleFromMetadata(clerkUser.publicMetadata);
  const metadataCaps = getCapabilitiesFromClerkMetadata(
    clerkUser.publicMetadata,
  );

  if (error && !isMissingRelationError(error)) {
    console.error("Failed to load operational capability summary:", error.code);
    throw new Error("Operational capability records are unavailable.");
  }

  const safeRows = rows || [];
  const vendorRow = safeRows.find((r) => r.capability === "vendor");

  // Legacy Clerk metadata and the old primary vendor role are diagnostic
  // signals only. They never establish an effective operational capability.
  const effectiveVendorStatus: CapabilityStatus = vendorRow
    ? (vendorRow.status as CapabilityStatus)
    : "none";

  return {
    records: safeRows,
    metadataCapabilities: metadataCaps,
    effectiveVendorStatus,
    isLegacyVendorRole: role === "vendor",
    isAvailable: !(error && isMissingRelationError(error)),
  };
}

/**
 * Synchronizes a single operational capability inside Clerk publicMetadata.operationalCapabilities
 * without modifying the user's primary platform role or logisticsRoles.
 */
export async function syncOperationalCapabilityToClerkMetadata(
  targetUserId: string,
  capability: OperationalCapability,
  active: boolean,
  auditEntry?: {
    action: string;
    performedBy: string;
    details?: string;
  },
) {
  const clerk = await clerkClient();
  const user = await getClerkUserWithRetry(targetUserId);

  const currentMeta = (user.publicMetadata || {}) as Record<string, unknown>;
  const existingCaps = getCapabilitiesFromClerkMetadata(currentMeta);

  const nextCaps = active
    ? [...new Set([...existingCaps, capability])]
    : existingCaps.filter((c) => c !== capability);

  const existingLogs = Array.isArray(currentMeta.auditLog)
    ? (currentMeta.auditLog as Array<Record<string, unknown>>)
    : [];

  const updatedLogs = auditEntry
    ? [
        {
          id: `audit_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`,
          action: auditEntry.action,
          performedBy: auditEntry.performedBy,
          timestamp: Date.now(),
          details: auditEntry.details,
        },
        ...existingLogs,
      ].slice(0, 50)
    : existingLogs;

  await clerk.users.updateUserMetadata(targetUserId, {
    publicMetadata: {
      ...currentMeta,
      operationalCapabilities: nextCaps,
      ...(auditEntry ? { auditLog: updatedLogs } : {}),
    },
  });
}

/**
 * Updates an operational capability in Supabase (transactional + audited) and mirrors
 * the independent capability flag to Clerk publicMetadata without altering platform roles.
 */
export async function setUserOperationalCapability(params: {
  targetUserId: string;
  capability: OperationalCapability;
  nextStatus: "active" | "suspended" | "revoked";
  actorUserId: string;
  actorType: "admin" | "super_admin" | "system";
  actorLabel: string;
  reason?: string;
  sourceApplicationId?: string | null;
}) {
  const { data, error } = await supabaseAdmin.rpc(
    "manage_user_operational_capability",
    {
      p_target_clerk_user_id: params.targetUserId,
      p_capability: params.capability,
      p_next_status: params.nextStatus,
      p_actor_clerk_user_id: params.actorUserId,
      p_actor_type: params.actorType,
      p_reason: params.reason ?? null,
      p_source_application_id: params.sourceApplicationId ?? null,
    },
  );

  if (error) {
    throw new Error(
      `Failed to update ${params.capability} operational capability: ${error.message}`,
    );
  }

  try {
    await syncOperationalCapabilityToClerkMetadata(
      params.targetUserId,
      params.capability,
      params.nextStatus === "active",
      {
        action: `CAPABILITY_${params.capability.toUpperCase()}_${params.nextStatus.toUpperCase()}`,
        performedBy: params.actorLabel,
        details: params.reason
          ? `${params.capability} capability set to '${params.nextStatus}': ${params.reason}`
          : `${params.capability} capability set to '${params.nextStatus}'`,
      },
    );
  } catch (mirrorError) {
    console.error(
      "Operational capability committed in Supabase, but Clerk metadata synchronization failed:",
      {
        capability: params.capability,
        targetUserId: params.targetUserId,
        error:
          mirrorError instanceof Error
            ? mirrorError.message
            : "Unknown Clerk synchronization error",
      },
    );
  }

  return data;
}
