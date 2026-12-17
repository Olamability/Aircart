import { auth } from "@clerk/nextjs/server";
import { getUserRole, getUserLogisticsRoles } from "./roles";
import { isClerkUserActive } from "./clerkAccount";
import { hasActiveVendorCapability } from "./capabilities";
import {
  permissions,
  rolePermissions,
  logisticsRolePermissions,
  vendorCapabilityPermissions,
} from "./permissions";

type Permission = (typeof permissions)[keyof typeof permissions];

export const hasPermission = async (
  permission: Permission,
): Promise<boolean> => {
  const { userId } = await auth();

  if (!userId) {
    return false;
  }

  // A live Clerk account check takes precedence over session metadata.
  // Lookup failures fail closed rather than granting permissions.
  try {
    if (!(await isClerkUserActive(userId))) {
      return false;
    }
  } catch (error) {
    console.error("Unable to verify Clerk account status for permission check.", error);
    return false;
  }

  const [role, assignedLogisticsRoles] = await Promise.all([
    getUserRole(),
    getUserLogisticsRoles(),
  ]);

  if (!role) {
    return false;
  }

  const isVendorPermission = (
    vendorCapabilityPermissions as readonly string[]
  ).includes(permission);

  if (isVendorPermission) {
    // Vendor platform roles do not independently grant operational access.
    if (role === "vendor") {
      return hasActiveVendorCapability();
    }

    // Other platform roles retain only their explicitly configured grants.
    const platformPermissions = rolePermissions[role] as readonly string[];
    return platformPermissions.includes(permission);
  }

  const platformPermissions = rolePermissions[role] as readonly string[];

  if (platformPermissions.includes(permission)) {
    return true;
  }

  return assignedLogisticsRoles.some((logisticsRole) => {
    const assignedPermissions = logisticsRolePermissions[
      logisticsRole
    ] as readonly string[];

    return assignedPermissions.includes(permission);
  });
};

export const requirePermission = async (
  permission: Permission,
): Promise<void> => {
  const allowed = await hasPermission(permission);

  if (!allowed) {
    throw new Error("Unauthorized");
  }
};
