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

const CLERK_MAX_ATTEMPTS = 3;
const CLERK_RETRY_DELAYS = [300, 700];

function isRetryableClerkError(error: unknown): boolean {
  if (typeof error !== "object" || error === null) {
    return true;
  }

  const status = "status" in error ? error.status : undefined;

  // Network failures generally have no HTTP status.
  if (typeof status !== "number") {
    return true;
  }

  return status === 429 || status >= 500;
}

async function getClerkUserWithRetry(userId: string) {
  const clerk = await clerkClient();

  let lastError: unknown;

  for (let attempt = 0; attempt < CLERK_MAX_ATTEMPTS; attempt++) {
    try {
      return await clerk.users.getUser(userId);
    } catch (error) {
      lastError = error;

      if (attempt === CLERK_MAX_ATTEMPTS - 1 || !isRetryableClerkError(error)) {
        break;
      }

      console.warn(
        `Clerk user lookup failed. Retrying (${attempt + 1}/${CLERK_MAX_ATTEMPTS - 1}).`,
      );

      await new Promise((resolve) =>
        setTimeout(resolve, CLERK_RETRY_DELAYS[attempt]),
      );
    }
  }

  throw lastError;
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

  return {
    userId,
    role,
    logisticsRoles,
    allowed:
      !user.banned && !user.locked && (platformAllowed || logisticsAllowed),
  };
}

export async function hasLogisticsPermission(
  userId: string,
  permission: Permission,
): Promise<boolean> {
  const authorization = await getLogisticsAuthorization(userId, permission);

  return authorization.allowed;
}
