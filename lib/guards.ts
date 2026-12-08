import { getUserRole, getUserLogisticsRoles } from "./roles";

import {
  permissions,
  rolePermissions,
  logisticsRolePermissions,
} from "./permissions";

type Permission = (typeof permissions)[keyof typeof permissions];

export const hasPermission = async (
  permission: Permission,
): Promise<boolean> => {
  const [role, assignedLogisticsRoles] = await Promise.all([
    getUserRole(),
    getUserLogisticsRoles(),
  ]);

  // Unauthenticated users receive no permissions.
  if (!role) {
    return false;
  }

  // Check existing platform permissions first.
  const platformPermissions = rolePermissions[role] as readonly string[];

  if (platformPermissions.includes(permission)) {
    return true;
  }

  // Check additional Logistics operational permissions.
  const hasLogisticsPermission = assignedLogisticsRoles.some(
    (logisticsRole) => {
      const assignedPermissions = logisticsRolePermissions[
        logisticsRole
      ] as readonly string[];

      return assignedPermissions.includes(permission);
    },
  );

  return hasLogisticsPermission;
};

export const requirePermission = async (
  permission: Permission,
): Promise<void> => {
  const allowed = await hasPermission(permission);

  if (!allowed) {
    throw new Error("Unauthorized");
  }
};
