import "server-only";

import { clerkClient } from "@clerk/nextjs/server";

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
}

export async function getLogisticsAuthorization(
  userId: string,
  permission: Permission,
): Promise<LogisticsAuthorization> {
  const clerk = await clerkClient();
  const user = await clerk.users.getUser(userId);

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

  const platformAllowed = (
    rolePermissions[role] as readonly string[]
  ).includes(permission);

  const logisticsAllowed = logisticsRoles.some((logisticsRole) =>
    (
      logisticsRolePermissions[logisticsRole] as readonly string[]
    ).includes(permission),
  );

  return {
    userId,
    role,
    logisticsRoles,
    allowed: !user.banned && !user.locked &&
      (platformAllowed || logisticsAllowed),
  };
}

export async function hasLogisticsPermission(
  userId: string,
  permission: Permission,
): Promise<boolean> {
  const authorization = await getLogisticsAuthorization(
    userId,
    permission,
  );

  return authorization.allowed;
}
