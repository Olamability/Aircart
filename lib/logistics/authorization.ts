import "server-only";

import { getClerkUserWithRetry } from "@/lib/clerkAccount";

import {
  permissions,
  rolePermissions,
  logisticsRolePermissions,
} from "@/lib/permissions";

import type { Role, LogisticsRole } from "@/lib/roles";

type Permission = (typeof permissions)[keyof typeof permissions];

export interface LogisticsAuthorization {
  userId: string;
  role: Role;
  logisticsRoles: LogisticsRole[];
  allowed: boolean;
  staffAllowed: boolean;
}

export async function getLogisticsAuthorization(
  userId: string,
  permission: Permission,
): Promise<LogisticsAuthorization> {
  if (!userId?.trim()) {
    throw new Error("A valid authenticated user is required.");
  }

  const user = await getClerkUserWithRetry(userId);

  const metadata = user.publicMetadata;

  const roleValue = metadata?.role;

  const role: Role =
    typeof roleValue === "string" &&
    Object.prototype.hasOwnProperty.call(rolePermissions, roleValue)
      ? (roleValue as Role)
      : "customer";

  const rawLogisticsRoles = metadata?.logisticsRoles;

  const logisticsRoles: LogisticsRole[] = Array.isArray(rawLogisticsRoles)
    ? [
        ...new Set(
          rawLogisticsRoles.filter(
            (value): value is LogisticsRole =>
              typeof value === "string" &&
              Object.prototype.hasOwnProperty.call(
                logisticsRolePermissions,
                value,
              ),
          ),
        ),
      ]
    : [];

  const platformAllowed = (rolePermissions[role] as readonly string[]).includes(
    permission,
  );

  const logisticsAllowed = logisticsRoles.some((logisticsRole) =>
    (logisticsRolePermissions[logisticsRole] as readonly string[]).includes(
      permission,
    ),
  );

  const staffLogisticsAllowed = logisticsRoles.some((logisticsRole) =>
    (logisticsRolePermissions[logisticsRole] as readonly string[]).includes(
      permission,
    ),
  );

  const accountIsActive = !user.banned && !user.locked;

  return {
    userId,
    role,
    logisticsRoles,
    allowed: accountIsActive && (platformAllowed || logisticsAllowed),
    staffAllowed: accountIsActive && (platformAllowed || staffLogisticsAllowed),
  };
}

export async function hasLogisticsPermission(
  userId: string,
  permission: Permission,
): Promise<boolean> {
  const authorization = await getLogisticsAuthorization(userId, permission);

  return authorization.allowed;
}
