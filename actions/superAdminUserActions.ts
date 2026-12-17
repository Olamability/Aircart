"use server";

import { auth, clerkClient, currentUser } from "@clerk/nextjs/server";
import { writeClient } from "@/sanity/lib/writeClient";
import { requirePermission } from "@/lib/guards";
import { isOperationalCapability, permissions } from "@/lib/permissions";
import {
  getUserRole,
  isLogisticsRole,
  type Role,
  type LogisticsRole,
  type AuditLogEntry,
} from "@/lib/roles";
import { setUserOperationalCapability } from "@/lib/capabilities";
import { isClerkUserActive } from "@/lib/clerkAccount";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { revalidatePath } from "next/cache";

// Helper to append timestamped audit trail to user metadata
const appendAuditLog = (
  existingLogs: unknown,
  action: string,
  performedBy: string,
  details?: string,
): AuditLogEntry[] => {
  const logs = Array.isArray(existingLogs)
    ? (existingLogs as AuditLogEntry[])
    : [];
  const newEntry: AuditLogEntry = {
    id: `audit_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`,
    action,
    performedBy,
    timestamp: Date.now(),
    details,
  };
  // Maintain up to 50 latest audit records
  return [newEntry, ...logs].slice(0, 50);
};

const getActorIdentifier = async () => {
  const { userId } = await auth();
  const user = await currentUser();
  return (
    user?.emailAddresses?.[0]?.emailAddress ||
    user?.username ||
    userId ||
    "Super Admin"
  );
};

/**
 * Assign or change a user's role across the platform.
 */
export const updateUserRoleAction = async (userId: string, newRole: Role) => {
  const currentRole = await getUserRole();
  if (currentRole !== "super_admin") {
    throw new Error(
      "Unauthorized: Only super administrators can modify authority roles.",
    );
  }

  await requirePermission(permissions.role_delegation);

  const actor = await getActorIdentifier();
  const client = await clerkClient();
  const user = await client.users.getUser(userId);

  const prevRole = user.publicMetadata?.role || "customer";
  if (prevRole === newRole) {
    return { success: true, message: "Role is already assigned." };
  }

  // Prevent super admin from accidentally demoting themselves
  const { userId: currentAuthId } = await auth();
  if (userId === currentAuthId && newRole !== "super_admin") {
    throw new Error("Cannot demote your own active super admin account.");
  }

  const updatedAuditLog = appendAuditLog(
    user.publicMetadata?.auditLog,
    "ROLE_CHANGE",
    actor,
    `Role changed from '${prevRole}' to '${newRole}'`,
  );

  await client.users.updateUserMetadata(userId, {
    publicMetadata: {
      ...user.publicMetadata,
      role: newRole,
      auditLog: updatedAuditLog,
    },
  });

  revalidatePath("/super-admin/users");
  revalidatePath(`/super-admin/users/${userId}`);
  revalidatePath("/super-admin");
  revalidatePath("/super-admin/roles");
  revalidatePath("/super-admin/admins");

  return { success: true, message: `Role successfully updated to ${newRole}` };
};

/**
 * Assign or revoke a user's Logistics operational roles.
 *
 * This does not modify the user's primary platform role.
 * Existing active sessions are revoked so the user must
 * authenticate again with updated Clerk session claims.
 */
export const updateUserLogisticsRolesAction = async (
  userId: string,
  newRoles: LogisticsRole[],
) => {
  // Only Super Admin can delegate Logistics operational roles.
  const currentRole = await getUserRole();

  if (currentRole !== "super_admin") {
    throw new Error(
      "Unauthorized: Only Super Admin can manage Logistics roles.",
    );
  }

  await requirePermission(permissions.role_delegation);

  // Validate target user ID.
  if (typeof userId !== "string" || !userId.trim()) {
    throw new Error("A valid target user ID is required.");
  }

  // Runtime validation is required because TypeScript types
  // do not protect server actions from manipulated requests.
  if (!Array.isArray(newRoles) || !newRoles.every(isLogisticsRole)) {
    throw new Error("One or more Logistics roles are invalid.");
  }

  // Prevent accidental modification of the active administrator.
  const { userId: currentAuthId } = await auth();

  if (!currentAuthId) {
    throw new Error("Authentication required.");
  }

  if (userId === currentAuthId) {
    throw new Error("You cannot modify your own Logistics operational roles.");
  }

  // Remove duplicate role entries.
  const normalizedRoles = [...new Set(newRoles)];

  const actor = await getActorIdentifier();
  const client = await clerkClient();
  const user = await client.users.getUser(userId);

  const previousRoles = Array.isArray(user.publicMetadata?.logisticsRoles)
    ? user.publicMetadata.logisticsRoles.filter(isLogisticsRole)
    : [];

  // Avoid unnecessary metadata updates and session revocations.
  const previousSorted = [...previousRoles].sort();
  const nextSorted = [...normalizedRoles].sort();

  const unchanged =
    previousSorted.length === nextSorted.length &&
    previousSorted.every((role, index) => role === nextSorted[index]);

  if (unchanged) {
    return {
      success: true,
      message: "Logistics roles are already up to date.",
    };
  }

  const addedRoles = normalizedRoles.filter(
    (role) => !previousRoles.includes(role),
  );

  const removedRoles = previousRoles.filter(
    (role) => !normalizedRoles.includes(role),
  );

  const details = [
    addedRoles.length ? `Assigned: ${addedRoles.join(", ")}` : "",
    removedRoles.length ? `Revoked: ${removedRoles.join(", ")}` : "",
  ]
    .filter(Boolean)
    .join("; ");

  const updatedAuditLog = appendAuditLog(
    user.publicMetadata?.auditLog,
    "LOGISTICS_ROLES_UPDATED",
    actor,
    details,
  );

  // Preserve all existing Clerk Public Metadata.
  await client.users.updateUserMetadata(userId, {
    publicMetadata: {
      ...user.publicMetadata,
      logisticsRoles: normalizedRoles,
      auditLog: updatedAuditLog,
    },
  });

  // Revoke existing sessions so old JWT claims cannot continue
  // granting previously assigned Logistics permissions.
  try {
    const sessions = await client.sessions.getSessionList({
      userId,
    });

    await Promise.all(
      sessions.data.map((session) => client.sessions.revokeSession(session.id)),
    );
  } catch (error) {
    console.error(
      "Logistics roles were updated, but session revocation failed:",
      error,
    );

    throw new Error(
      "Logistics roles were saved, but existing sessions could not all be revoked. Please revoke the user's sessions before allowing further access.",
    );
  }

  revalidatePath("/super-admin/users");
  revalidatePath(`/super-admin/users/${userId}`);
  revalidatePath("/super-admin");
  revalidatePath("/super-admin/roles");
  revalidatePath("/super-admin/admins");

  return {
    success: true,
    message:
      "Logistics operational roles successfully updated. The user must sign in again.",
  };
};

async function restrictLogisticsAvailabilityForRestrictedUser(
  targetUserId: string,
  actorId: string,
  reason: string,
) {
  const { data: driver } = await supabaseAdmin
    .from("logistics_drivers")
    .select(
      "id, availability_status, verification_status, employment_status",
    )
    .eq("clerk_user_id", targetUserId)
    .maybeSingle();

  if (!driver || driver.availability_status === "unavailable") {
    return;
  }

  const { data: activeAssignments } = await supabaseAdmin
    .from("logistics_assignments")
    .select("id")
    .eq("driver_id", driver.id)
    .in("status", ["offered", "acknowledged"])
    .limit(1);

  if ((activeAssignments ?? []).length > 0 || driver.availability_status === "busy") {
    return;
  }

  const { data: updatedDriver } = await supabaseAdmin
    .from("logistics_drivers")
    .update({ availability_status: "unavailable" })
    .eq("id", driver.id)
    .neq("availability_status", "busy")
    .select(
      "id, availability_status, verification_status, employment_status",
    )
    .maybeSingle();

  if (updatedDriver) {
    await supabaseAdmin.from("logistics_audit_logs").insert({
      actor_type: "staff",
      actor_clerk_user_id: actorId,
      action: "DRIVER_AVAILABILITY_RESTRICTED_BY_ACCOUNT_STATUS",
      entity_type: "logistics_driver",
      entity_id: driver.id,
      previous_data: driver,
      new_data: updatedDriver,
      metadata: { reason, source: "super_admin_account_action" },
    });
  }
}

async function getActiveOperationalCapabilities(userId: string) {
  const { data, error } = await supabaseAdmin
    .from("platform_user_capabilities")
    .select("capability")
    .eq("clerk_user_id", userId)
    .eq("status", "active");

  if (error) {
    console.error(
      "[super-admin] Unable to verify operational capabilities:",
      error.code,
    );
    throw new Error(
      "Operational capability state could not be verified. The account action cannot safely continue.",
    );
  }

  return data ?? [];
}

async function suspendExistingOperationalCapabilities(
  targetUserId: string,
  actorUserId: string,
  actorLabel: string,
  reason: string,
) {
  const activeCapabilities =
    await getActiveOperationalCapabilities(targetUserId);

  for (const row of activeCapabilities) {
    if (!isOperationalCapability(row.capability)) {
      throw new Error(
        "An unknown operational capability was found. Manual reconciliation is required.",
      );
    }

    await setUserOperationalCapability({
      targetUserId,
      capability: row.capability,
      nextStatus: "suspended",
      actorUserId,
      actorType: "super_admin",
      actorLabel,
      reason,
    });
  }
}

async function assertNoActiveOperationalCapabilities(userId: string) {
  const activeCapabilities = await getActiveOperationalCapabilities(userId);

  if (activeCapabilities.length > 0) {
    throw new Error(
      "The account still has active operational capabilities. Reconcile or explicitly suspend them before unbanning or unlocking this account. No capability will be reactivated automatically.",
    );
  }
}

/**
 * Suspend (ban) or reactivate (unban) a user account.
 */
export const toggleUserSuspensionAction = async (
  userId: string,
  suspend: boolean,
  reason?: string,
) => {
  const currentRole = await getUserRole();
  if (currentRole !== "super_admin") {
    throw new Error(
      "Unauthorized: Only super administrators can suspend accounts.",
    );
  }

  await requirePermission(permissions.admin_manage);

  const { userId: currentAuthId } = await auth();
  if (!currentAuthId) {
    throw new Error("Authentication required.");
  }

  if (userId === currentAuthId) {
    throw new Error("Cannot suspend your own active administrator account.");
  }

  const actor = await getActorIdentifier();
  const client = await clerkClient();
  const user = await client.users.getUser(userId);

  let updatedAuditLog: AuditLogEntry[];

  if (suspend) {
    await client.users.banUser(userId);

    // The Clerk restriction is applied first. If subsequent reconciliation
    // fails, the account remains banned and cannot be safely reactivated.
    const sessions = await client.sessions.getSessionList({ userId });
    for (const session of sessions.data) {
      await client.sessions.revokeSession(session.id).catch((error) => {
        console.error(
          "[super-admin] Session revocation failed for a banned account:",
          error,
        );
      });
    }

    await suspendExistingOperationalCapabilities(
      userId,
      currentAuthId,
      actor,
      reason?.trim() || "Account suspended by Super Admin",
    );

    await restrictLogisticsAvailabilityForRestrictedUser(
      userId,
      currentAuthId,
      reason?.trim() || "Account suspended by Super Admin",
    ).catch((err) => {
      console.warn(
        "[super-admin] Driver availability restriction needs reconciliation:",
        err,
      );
    });

    // Only transition an approved vendor to suspended. Never overwrite
    // pending, rejected, or independently suspended vendor states.
    const vendorDoc = await writeClient.fetch(
      `*[_type == "vendor" && clerkUserId == $userId][0]{ _id, status }`,
      { userId },
    );

    if (vendorDoc?._id && vendorDoc.status === "approved") {
      await writeClient
        .patch(vendorDoc._id)
        .set({ status: "suspended" })
        .commit();
    }

    updatedAuditLog = appendAuditLog(
      user.publicMetadata?.auditLog,
      "ACCOUNT_SUSPENDED",
      actor,
      reason
        ? `Account suspended: ${reason}`
        : "Account suspended by Super Admin",
    );
  } else {
    // Never unban while an operational capability remains active, or when
    // Supabase cannot prove that all existing capabilities are restricted.
    await assertNoActiveOperationalCapabilities(userId);
    await client.users.unbanUser(userId);

    // Vendor approval and capability reinstatement require separate,
    // explicit administrative workflows.
    updatedAuditLog = appendAuditLog(
      user.publicMetadata?.auditLog,
      "ACCOUNT_REACTIVATED",
      actor,
      "Account reactivated by Super Admin",
    );
  }

  await client.users.updateUserMetadata(userId, {
    publicMetadata: {
      ...user.publicMetadata,
      auditLog: updatedAuditLog,
    },
  });

  revalidatePath("/super-admin/users");
  revalidatePath(`/super-admin/users/${userId}`);
  revalidatePath("/super-admin");
  revalidatePath("/admin/vendors");
  revalidatePath("/admin/compliance");

  return {
    success: true,
    message: suspend
      ? "Account suspended and active sessions terminated."
      : "Account reactivated.",
  };
};

/**
 * Lock or unlock a user account.
 */
export const toggleUserLockAction = async (
  userId: string,
  lock: boolean,
  reason?: string,
) => {
  const currentRole = await getUserRole();
  if (currentRole !== "super_admin") {
    throw new Error(
      "Unauthorized: Only super administrators can lock accounts.",
    );
  }

  await requirePermission(permissions.admin_manage);

  const { userId: currentAuthId } = await auth();
  if (!currentAuthId) {
    throw new Error("Authentication required.");
  }

  if (userId === currentAuthId) {
    throw new Error("Cannot lock your own active administrator account.");
  }

  const actor = await getActorIdentifier();
  const client = await clerkClient();
  const user = await client.users.getUser(userId);

  let updatedAuditLog: AuditLogEntry[];

  if (lock) {
    await client.users.lockUser(userId);

    const sessions = await client.sessions.getSessionList({ userId });
    for (const session of sessions.data) {
      await client.sessions.revokeSession(session.id).catch((error) => {
        console.error(
          "[super-admin] Session revocation failed for a locked account:",
          error,
        );
      });
    }

    await suspendExistingOperationalCapabilities(
      userId,
      currentAuthId,
      actor,
      reason?.trim() || "Account locked by Super Admin",
    );

    await restrictLogisticsAvailabilityForRestrictedUser(
      userId,
      currentAuthId,
      reason?.trim() || "Account locked by Super Admin",
    ).catch((err) => {
      console.warn(
        "[super-admin] Failed to restrict driver availability on lock:",
        err,
      );
    });

    updatedAuditLog = appendAuditLog(
      user.publicMetadata?.auditLog,
      "ACCOUNT_LOCKED",
      actor,
      reason
        ? `Account locked: ${reason}`
        : "Account restricted/locked by Super Admin",
    );
  } else {
    await assertNoActiveOperationalCapabilities(userId);
    await client.users.unlockUser(userId);

    updatedAuditLog = appendAuditLog(
      user.publicMetadata?.auditLog,
      "ACCOUNT_UNLOCKED",
      actor,
      "Account unlocked by Super Admin",
    );
  }

  await client.users.updateUserMetadata(userId, {
    publicMetadata: {
      ...user.publicMetadata,
      auditLog: updatedAuditLog,
    },
  });

  revalidatePath("/super-admin/users");
  revalidatePath(`/super-admin/users/${userId}`);
  revalidatePath("/super-admin");

  return {
    success: true,
    message: lock
      ? "Account locked and access restricted."
      : "Account unlocked.",
  };
};

/**
 * Edit permitted user information (First Name, Last Name, Username).
 */
export const updateUserProfileInfoAction = async (
  userId: string,
  data: { firstName?: string; lastName?: string; username?: string },
) => {
  const currentRole = await getUserRole();
  if (currentRole !== "super_admin") {
    throw new Error(
      "Unauthorized: Only super administrators can edit account profiles.",
    );
  }

  await requirePermission(permissions.admin_manage);

  const actor = await getActorIdentifier();
  const client = await clerkClient();
  const user = await client.users.getUser(userId);

  await client.users.updateUser(userId, {
    firstName: data.firstName?.trim() || undefined,
    lastName: data.lastName?.trim() || undefined,
    username: data.username?.trim() || undefined,
  });

  const updatedAuditLog = appendAuditLog(
    user.publicMetadata?.auditLog,
    "PROFILE_EDIT",
    actor,
    `Profile details updated: ${[
      data.firstName ? `first: ${data.firstName}` : "",
      data.lastName ? `last: ${data.lastName}` : "",
      data.username ? `username: ${data.username}` : "",
    ]
      .filter(Boolean)
      .join(", ")}`,
  );

  await client.users.updateUserMetadata(userId, {
    publicMetadata: {
      ...user.publicMetadata,
      auditLog: updatedAuditLog,
    },
  });

  revalidatePath("/super-admin/users");
  revalidatePath(`/super-admin/users/${userId}`);

  return { success: true, message: "Profile details updated successfully." };
};

/**
 * Manage account verification status (verified, pending, unverified).
 */
export const updateUserVerificationAction = async (
  userId: string,
  status: "verified" | "pending" | "unverified",
) => {
  const currentRole = await getUserRole();
  if (currentRole !== "super_admin") {
    throw new Error(
      "Unauthorized: Only super administrators can manage verification.",
    );
  }

  await requirePermission(permissions.admin_manage);

  const actor = await getActorIdentifier();
  const client = await clerkClient();
  const user = await client.users.getUser(userId);

  const updatedAuditLog = appendAuditLog(
    user.publicMetadata?.auditLog,
    "VERIFICATION_UPDATE",
    actor,
    `Verification status set to '${status}'`,
  );

  await client.users.updateUserMetadata(userId, {
    publicMetadata: {
      ...user.publicMetadata,
      verificationStatus: status,
      auditLog: updatedAuditLog,
    },
  });

  revalidatePath("/super-admin/users");
  revalidatePath(`/super-admin/users/${userId}`);

  return {
    success: true,
    message: `Account verification updated to ${status}.`,
  };
};

/**
 * Flag or unflag an account for suspicious activity or reported violations.
 */
export const toggleUserFlagAction = async (
  userId: string,
  flagged: boolean,
  reason?: string,
) => {
  const currentRole = await getUserRole();
  if (currentRole !== "super_admin") {
    throw new Error(
      "Unauthorized: Only super administrators can flag accounts.",
    );
  }

  await requirePermission(permissions.admin_manage);

  const actor = await getActorIdentifier();
  const client = await clerkClient();
  const user = await client.users.getUser(userId);

  const updatedAuditLog = appendAuditLog(
    user.publicMetadata?.auditLog,
    flagged ? "ACCOUNT_FLAGGED" : "ACCOUNT_UNFLAGGED",
    actor,
    flagged
      ? `Account flagged for review: ${reason || "Suspicious activity detected"}`
      : "Account flag cleared by Super Admin",
  );

  await client.users.updateUserMetadata(userId, {
    publicMetadata: {
      ...user.publicMetadata,
      flagged,
      flagReason: flagged ? reason || "Flagged for review" : null,
      auditLog: updatedAuditLog,
    },
  });

  revalidatePath("/super-admin/users");
  revalidatePath(`/super-admin/users/${userId}`);
  revalidatePath("/super-admin");

  return {
    success: true,
    message: flagged
      ? "Account flagged for administrative review."
      : "Account flag cleared.",
  };
};

/**
 * Revoke all active sessions for a user, forcing immediate logout.
 */
export const revokeUserSessionsAction = async (userId: string) => {
  const currentRole = await getUserRole();
  if (currentRole !== "super_admin") {
    throw new Error(
      "Unauthorized: Only super administrators can revoke sessions.",
    );
  }

  await requirePermission(permissions.admin_manage);

  const actor = await getActorIdentifier();
  const client = await clerkClient();
  const sessions = await client.sessions.getSessionList({ userId });

  let revokedCount = 0;
  for (const session of sessions.data) {
    await client.sessions.revokeSession(session.id);
    revokedCount++;
  }

  const user = await client.users.getUser(userId);
  const updatedAuditLog = appendAuditLog(
    user.publicMetadata?.auditLog,
    "SESSIONS_REVOKED",
    actor,
    `Revoked ${revokedCount} active session${revokedCount === 1 ? "" : "s"}`,
  );

  await client.users.updateUserMetadata(userId, {
    publicMetadata: {
      ...user.publicMetadata,
      auditLog: updatedAuditLog,
    },
  });

  revalidatePath("/super-admin/users");
  revalidatePath(`/super-admin/users/${userId}`);

  return {
    success: true,
    message: `Revoked ${revokedCount} active session${revokedCount === 1 ? "" : "s"}.`,
  };
};

/**
 * Explicitly grant, suspend, or revoke the independent `vendor` operational capability.
 * Never modifies the user's primary platform role (`publicMetadata.role`) or admin permissions.
 */
export const updateUserVendorCapabilityAction = async (
  userId: string,
  nextStatus: "active" | "suspended" | "revoked",
  reason?: string,
) => {
  const currentRole = await getUserRole();
  if (currentRole !== "super_admin") {
    throw new Error(
      "Unauthorized: Only super administrators can assign or revoke operational capabilities.",
    );
  }

  await requirePermission(permissions.role_delegation);
  await requirePermission(permissions.vendors_approve);

  const { userId: currentAuthId } = await auth();
  if (!currentAuthId) {
    throw new Error("Authentication required.");
  }

  const targetUserId = typeof userId === "string" ? userId.trim() : "";
  if (!targetUserId) {
    throw new Error("A valid target user ID is required.");
  }

  if (targetUserId === currentAuthId && nextStatus === "active") {
    throw new Error(
      "You cannot grant vendor operational capability to your own account directly.",
    );
  }

  if (nextStatus === "active") {
    let accountIsActive = false;

    try {
      accountIsActive = await isClerkUserActive(targetUserId);
    } catch {
      throw new Error(
        "The target Clerk account could not be verified. Vendor capability activation is blocked.",
      );
    }

    if (!accountIsActive) {
      throw new Error(
        "A banned or locked account cannot receive active vendor capability.",
      );
    }

    const vendor = await writeClient.fetch(
      `*[_type == "vendor" && clerkUserId == $userId][0]{ _id, status }`,
      { userId: targetUserId },
    );

    if (!vendor || vendor.status !== "approved") {
      throw new Error(
        "Vendor capability activation requires an approved vendor record. Use the vendor approval or reinstatement workflow first.",
      );
    }
  }

  if (
    (nextStatus === "suspended" || nextStatus === "revoked") &&
    (!reason || reason.trim().length < 5)
  ) {
    throw new Error(
      "Please enter a clear reason (minimum 5 characters) when suspending or revoking vendor capability.",
    );
  }

  const actor = await getActorIdentifier();

  await setUserOperationalCapability({
    targetUserId,
    capability: "vendor",
    nextStatus,
    actorUserId: currentAuthId,
    actorType: "super_admin",
    actorLabel: actor,
    reason:
      reason?.trim() || "Explicit operational capability update by Super Admin",
  });

  revalidatePath("/super-admin/users");
  revalidatePath(`/super-admin/users/${targetUserId}`);
  revalidatePath("/vendor");
  revalidatePath("/account");

  const statusLabels: Record<typeof nextStatus, string> = {
    active: "Vendor operational capability granted.",
    suspended:
      "Vendor operational capability suspended (platform role preserved).",
    revoked: "Vendor operational capability revoked (platform role preserved).",
  };

  return {
    success: true,
    message: statusLabels[nextStatus],
  };
};

/**
 * Explicitly manage driver/rider capabilities without bypassing onboarding.
 * Activation requires an existing matching, verified, active driver profile.
 */
export const updateUserDriverCapabilityAction = async (
  userId: string,
  capability: "driver" | "rider",
  nextStatus: "active" | "suspended" | "revoked",
  reason?: string,
) => {
  const currentRole = await getUserRole();
  if (currentRole !== "super_admin") {
    throw new Error(
      "Unauthorized: Only super administrators can manage driver capabilities.",
    );
  }

  await requirePermission(permissions.role_delegation);
  await requirePermission(permissions.logistics_drivers_manage);

  const { userId: currentAuthId } = await auth();
  if (!currentAuthId) {
    throw new Error("Authentication required.");
  }

  const targetUserId = typeof userId === "string" ? userId.trim() : "";
  if (!targetUserId) {
    throw new Error("A valid target user ID is required.");
  }

  if (
    !isOperationalCapability(capability) ||
    (capability !== "driver" && capability !== "rider")
  ) {
    throw new Error(
      "Only driver and dispatch rider capabilities can be managed here.",
    );
  }

  if (!["active", "suspended", "revoked"].includes(nextStatus)) {
    throw new Error("The requested capability status is invalid.");
  }

  if (
    (nextStatus === "suspended" || nextStatus === "revoked") &&
    (typeof reason !== "string" || reason.trim().length < 5)
  ) {
    throw new Error(
      "Please provide a reason of at least 5 characters when suspending or revoking this capability.",
    );
  }

  if (nextStatus === "active") {
    if (targetUserId === currentAuthId) {
      throw new Error("You cannot activate your own driver/rider capability.");
    }

    const clerk = await clerkClient();
    const target = await clerk.users.getUser(targetUserId);

    if (target.banned || target.locked) {
      throw new Error(
        "A suspended or locked account cannot receive an active driver/rider capability.",
      );
    }

    const { data: profile, error } = await supabaseAdmin
      .from("logistics_drivers")
      .select(
        "id, driver_type, verification_status, verification_expires_at, employment_status",
      )
      .eq("clerk_user_id", targetUserId)
      .maybeSingle();

    if (error) {
      console.error(
        "[super-admin] Driver capability profile lookup failed:",
        error.code,
      );
      throw new Error("Unable to verify driver eligibility. Please try again.");
    }

    const verificationExpired =
      Boolean(profile?.verification_expires_at) &&
      new Date(profile?.verification_expires_at as string).getTime() <=
        Date.now();

    if (
      !profile ||
      profile.driver_type !== capability ||
      profile.verification_status !== "verified" ||
      verificationExpired ||
      profile.employment_status !== "active"
    ) {
      throw new Error(
        "Activation requires an existing matching driver profile with valid verification and active employment. Complete the application and approval workflow first.",
      );
    }
  }

  const actor = await getActorIdentifier();

  await setUserOperationalCapability({
    targetUserId,
    capability,
    nextStatus,
    actorUserId: currentAuthId,
    actorType: "super_admin",
    actorLabel: actor,
    reason:
      typeof reason === "string" && reason.trim()
        ? reason.trim()
        : `Explicit ${capability} capability update by Super Admin`,
  });

  revalidatePath("/super-admin/users");
  revalidatePath(`/super-admin/users/${targetUserId}`);
  revalidatePath("/logistics-admin");
  revalidatePath("/logistics-admin/drivers");
  revalidatePath("/account");

  const labels: Record<typeof nextStatus, string> = {
    active: `${capability === "rider" ? "Dispatch rider" : "Driver"} capability activated.`,
    suspended: `${capability === "rider" ? "Dispatch rider" : "Driver"} capability suspended.`,
    revoked: `${capability === "rider" ? "Dispatch rider" : "Driver"} capability revoked.`,
  };

  return { success: true, message: labels[nextStatus] };
};
