import { auth, clerkClient } from "@clerk/nextjs/server";
import {
  rolePermissions,
  logisticsRolePermissions,
  type OperationalCapability,
} from "./permissions";
import { client as sanityClient } from "@/sanity/lib/client";
import { getUserOperationalCapabilitiesSummary } from "./capabilities";

export type Role = keyof typeof rolePermissions;

export type LogisticsRole = keyof typeof logisticsRolePermissions;

// =============================================================
// ROLE VALIDATION
// =============================================================

export const isRole = (value: unknown): value is Role => {
  return (
    typeof value === "string" &&
    Object.prototype.hasOwnProperty.call(rolePermissions, value)
  );
};

export const isLogisticsRole = (value: unknown): value is LogisticsRole => {
  return (
    typeof value === "string" &&
    Object.prototype.hasOwnProperty.call(logisticsRolePermissions, value)
  );
};

// =============================================================
// PLATFORM ROLE
// =============================================================

export const getUserRole = async (): Promise<Role | null> => {
  const { sessionClaims } = await auth();

  if (!sessionClaims) {
    return null;
  }

  const role = sessionClaims.metadata?.role;

  if (isRole(role)) {
    return role;
  }

  // Preserve existing behavior for authenticated users
  // whose role is missing or invalid.
  return "customer";
};

// =============================================================
// LOGISTICS OPERATIONAL ROLES
// =============================================================

export const getUserLogisticsRoles = async (): Promise<LogisticsRole[]> => {
  const { sessionClaims } = await auth();

  if (!sessionClaims) {
    return [];
  }

  // Clerk's generated session type currently declares only
  // the platform role. Read additional metadata safely.
  const metadata = sessionClaims.metadata as
    Record<string, unknown> | undefined;

  const assignedRoles = metadata?.logisticsRoles;

  if (!Array.isArray(assignedRoles)) {
    return [];
  }

  return [...new Set(assignedRoles.filter(isLogisticsRole))];
};

// =============================================================
// CLERK USER METRICS
// =============================================================

export interface ClerkUserMetrics {
  totalUsers: number;
  activeUsers: number;
  restrictedUsers: number;
  customers: number;
  vendors: number;
  administrators: number;
  productManagers: number;
  superAdmins: number;
  recentUsers: Array<{
    id: string;
    name: string;
    email: string;
    role: string;
    createdAt: number;
    banned: boolean;
  }>;
  isAvailable: boolean;
  error?: string;
}

// =============================================================
// AUDIT LOG
// =============================================================

export interface AuditLogEntry {
  id: string;
  action: string;
  performedBy: string;
  timestamp: number;
  details?: string;
}

// =============================================================
// CLERK USER DATA
// =============================================================

export interface ClerkUserData {
  id: string;
  firstName: string | null;
  lastName: string | null;
  username: string | null;
  email: string;
  phone: string | null;
  imageUrl: string;

  // Existing platform role
  role: Role;

  // Additional Logistics operational roles
  logisticsRoles: LogisticsRole[];

  // Active capabilities from the authoritative database records.
  operationalCapabilities?: OperationalCapability[];
  operationalCapabilityRecords?: Array<{
    capability: OperationalCapability;
    status: "active" | "suspended" | "revoked";
    statusReason: string | null;
  }>;
  operationalCapabilitiesAvailable?: boolean;

  banned: boolean;
  locked: boolean;
  verificationStatus: "verified" | "pending" | "unverified";
  flagged: boolean;
  flagReason?: string;
  createdAt: number;
  lastSignInAt: number | null;
  lastActiveAt: number | null;
  auditLog: AuditLogEntry[];
}

// =============================================================
// METADATA HELPERS
// =============================================================

const getLogisticsRolesFromMetadata = (value: unknown): LogisticsRole[] => {
  if (!Array.isArray(value)) {
    return [];
  }

  return [...new Set(value.filter(isLogisticsRole))];
};

// =============================================================
// CLERK API RETRY
// =============================================================

const executeWithRetry = async <T>(
  fn: () => Promise<T>,
  retries = 3,
  delay = 500,
): Promise<T> => {
  let lastError: unknown;

  for (let i = 0; i < retries; i++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;

      if (i < retries - 1) {
        await new Promise((resolve) => setTimeout(resolve, delay * (i + 1)));
      }
    }
  }

  throw lastError;
};

// =============================================================
// CLERK USER METRICS
// =============================================================

export const getClerkUserMetrics = async (): Promise<ClerkUserMetrics> => {
  try {
    const client = await clerkClient();

    const [totalUsers, userList] = await Promise.all([
      executeWithRetry(() => client.users.getCount()),
      executeWithRetry(() =>
        client.users.getUserList({
          limit: 100,
          orderBy: "-created_at",
        }),
      ),
    ]);

    let activeUsers = 0;
    let restrictedUsers = 0;
    let customers = 0;
    let vendors = 0;
    let administrators = 0;
    let productManagers = 0;
    let superAdmins = 0;

    const recentUsers: ClerkUserMetrics["recentUsers"] = [];

    for (const user of userList.data) {
      const isRestricted = Boolean(user.banned || user.locked);

      if (isRestricted) {
        restrictedUsers++;
      } else {
        activeUsers++;
      }

      const role = user.publicMetadata?.role;

      if (role === "super_admin") {
        superAdmins++;
      } else if (role === "admin") {
        administrators++;
      } else if (role === "product_manager") {
        productManagers++;
      } else if (role === "vendor") {
        vendors++;
      } else {
        customers++;
      }

      if (recentUsers.length < 5) {
        const name =
          [user.firstName, user.lastName].filter(Boolean).join(" ") ||
          user.username ||
          "User";

        const email =
          user.emailAddresses?.[0]?.emailAddress || "No email on record";

        recentUsers.push({
          id: user.id,
          name,
          email,
          role: isRole(role) ? role : "customer",
          createdAt: user.createdAt,
          banned: isRestricted,
        });
      }
    }

    return {
      totalUsers,
      activeUsers,
      restrictedUsers,
      customers,
      vendors,
      administrators,
      productManagers,
      superAdmins,
      recentUsers,
      isAvailable: true,
    };
  } catch (error) {
    console.error("Error fetching Clerk user metrics:", error);

    return {
      totalUsers: 0,
      activeUsers: 0,
      restrictedUsers: 0,
      customers: 0,
      vendors: 0,
      administrators: 0,
      productManagers: 0,
      superAdmins: 0,
      recentUsers: [],
      isAvailable: false,
      error:
        error instanceof Error ? error.message : "Clerk service unavailable",
    };
  }
};

// =============================================================
// SUPER ADMIN USER FILTERS
// =============================================================

export interface SuperAdminUserFilters {
  query?: string;
  role?: string;
  status?: string;
  verification?: string;
}

// =============================================================
// SUPER ADMIN USER LIST
// =============================================================

export const getSuperAdminUsers = async (
  filters: SuperAdminUserFilters = {},
) => {
  try {
    const clerk = await clerkClient();

    const userList = await executeWithRetry(() =>
      clerk.users.getUserList({
        limit: 200,
        orderBy: "-created_at",
      }),
    );

    const users: ClerkUserData[] = userList.data.map((u) => {
      const email = u.emailAddresses?.[0]?.emailAddress || "No email on record";

      const phone = u.phoneNumbers?.[0]?.phoneNumber || null;

      const roleStr = u.publicMetadata?.role;

      const role: Role = isRole(roleStr) ? roleStr : "customer";

      const assignedLogisticsRoles = getLogisticsRolesFromMetadata(
        u.publicMetadata?.logisticsRoles,
      );

      const verificationStatus =
        (u.publicMetadata?.verificationStatus as
          "verified" | "pending" | "unverified") ||
        (u.emailAddresses?.[0]?.verification?.status === "verified"
          ? "verified"
          : "unverified");

      const flagged = Boolean(u.publicMetadata?.flagged);

      const flagReason =
        typeof u.publicMetadata?.flagReason === "string"
          ? u.publicMetadata.flagReason
          : undefined;

      const auditLog = Array.isArray(u.publicMetadata?.auditLog)
        ? (u.publicMetadata.auditLog as AuditLogEntry[])
        : [];

      return {
        id: u.id,
        firstName: u.firstName,
        lastName: u.lastName,
        username: u.username,
        email,
        phone,
        imageUrl: u.imageUrl,
        role,
        logisticsRoles: assignedLogisticsRoles,
        banned: Boolean(u.banned),
        locked: Boolean(u.locked),
        verificationStatus,
        flagged,
        flagReason,
        createdAt: u.createdAt,
        lastSignInAt: u.lastSignInAt,
        lastActiveAt: u.lastActiveAt,
        auditLog,
      };
    });

    let filtered = users;

    if (filters.query && filters.query.trim()) {
      const q = filters.query.trim().toLowerCase();

      filtered = filtered.filter((u) => {
        const fullName =
          `${u.firstName || ""} ${u.lastName || ""}`.toLowerCase();

        return (
          fullName.includes(q) ||
          u.email.toLowerCase().includes(q) ||
          (u.username && u.username.toLowerCase().includes(q)) ||
          u.id.toLowerCase().includes(q)
        );
      });
    }

    if (filters.role && filters.role !== "all") {
      filtered = filtered.filter((u) => u.role === filters.role);
    }

    if (filters.status && filters.status !== "all") {
      if (filters.status === "active") {
        filtered = filtered.filter((u) => !u.banned && !u.locked && !u.flagged);
      } else if (filters.status === "suspended") {
        filtered = filtered.filter((u) => u.banned);
      } else if (filters.status === "locked") {
        filtered = filtered.filter((u) => u.locked);
      } else if (filters.status === "flagged") {
        filtered = filtered.filter((u) => u.flagged);
      }
    }

    if (filters.verification && filters.verification !== "all") {
      filtered = filtered.filter(
        (u) => u.verificationStatus === filters.verification,
      );
    }

    return {
      users: filtered,
      totalCount: users.length,
      filteredCount: filtered.length,
      isAvailable: true,
    };
  } catch (error) {
    console.error("Error fetching super admin users:", error);

    return {
      users: [],
      totalCount: 0,
      filteredCount: 0,
      isAvailable: false,
      error: error instanceof Error ? error.message : "Clerk user query failed",
    };
  }
};

// =============================================================
// SUPER ADMIN USER DETAIL
// =============================================================

export const getSuperAdminUserDetail = async (userId: string) => {
  try {
    const clerk = await clerkClient();

    const [user, sessions, sanityData, capabilitiesSummary] = await Promise.all(
      [
        executeWithRetry(() => clerk.users.getUser(userId)),
        executeWithRetry(() => clerk.sessions.getSessionList({ userId })).catch(
          () => ({ data: [] }),
        ),
        sanityClient.fetch(
          `{
        "orders": *[_type == "order" && (clerkUserId == $userId)] | order(createdAt desc) {
          _id,
          orderNumber,
          totalPrice,
          currency,
          status,
          paymentStatus,
          paymentReference,
          orderDate,
          createdAt,
          "itemCount": count(products)
        },
        "vendor": *[_type == "vendor" && (clerkUserId == $userId)][0] {
          _id,
          businessName,
          slug,
          status,
          email,
          description,
          createdAt,
          "productCount": count(*[_type == "product" && vendor._ref == ^._id])
        }
      }`,
          { userId },
        ),
        getUserOperationalCapabilitiesSummary(userId).catch(() => ({
          records: [],
          metadataCapabilities: [],
          effectiveVendorStatus: "none" as const,
          isLegacyVendorRole: false,
          isAvailable: false,
        })),
      ],
    );

    const email = user.emailAddresses?.[0]?.emailAddress || "";

    const phone = user.phoneNumbers?.[0]?.phoneNumber || null;

    const roleStr = user.publicMetadata?.role;

    const role: Role = isRole(roleStr) ? roleStr : "customer";

    const assignedLogisticsRoles = getLogisticsRolesFromMetadata(
      user.publicMetadata?.logisticsRoles,
    );

    const verificationStatus =
      (user.publicMetadata?.verificationStatus as
        "verified" | "pending" | "unverified") ||
      (user.emailAddresses?.[0]?.verification?.status === "verified"
        ? "verified"
        : "unverified");

    const flagged = Boolean(user.publicMetadata?.flagged);

    const flagReason =
      typeof user.publicMetadata?.flagReason === "string"
        ? user.publicMetadata.flagReason
        : undefined;

    const auditLog = Array.isArray(user.publicMetadata?.auditLog)
      ? (user.publicMetadata.auditLog as AuditLogEntry[])
      : [];

    const userData: ClerkUserData = {
      id: user.id,
      firstName: user.firstName,
      lastName: user.lastName,
      username: user.username,
      email,
      phone,
      imageUrl: user.imageUrl,
      role,
      logisticsRoles: assignedLogisticsRoles,
      operationalCapabilities: capabilitiesSummary.records
        .filter((record) => record.status === "active")
        .map((record) => record.capability),
      operationalCapabilityRecords: capabilitiesSummary.records.map(
        (record) => ({
          capability: record.capability,
          status: record.status,
          statusReason: record.status_reason,
        }),
      ),
      operationalCapabilitiesAvailable: capabilitiesSummary.isAvailable,
      banned: Boolean(user.banned),
      locked: Boolean(user.locked),
      verificationStatus,
      flagged,
      flagReason,
      createdAt: user.createdAt,
      lastSignInAt: user.lastSignInAt,
      lastActiveAt: user.lastActiveAt,
      auditLog,
    };

    const extraEmailSanityData =
      email && !sanityData.orders?.length && !sanityData.vendor
        ? await sanityClient.fetch(
            `{
        "orders": *[_type == "order" && customerEmail == $email] | order(createdAt desc) {
          _id,
          orderNumber,
          totalPrice,
          currency,
          status,
          paymentStatus,
          paymentReference,
          orderDate,
          createdAt,
          "itemCount": count(products)
        },
        "vendor": *[_type == "vendor" && email == $email][0] {
          _id,
          businessName,
          slug,
          status,
          email,
          description,
          createdAt,
          "productCount": count(*[_type == "product" && vendor._ref == ^._id])
        }
      }`,
            { email },
          )
        : sanityData;

    const mergedOrders =
      sanityData.orders?.length > 0
        ? sanityData.orders
        : extraEmailSanityData.orders || [];
    const mergedVendor =
      sanityData.vendor || extraEmailSanityData.vendor || null;

    const totalSpend = mergedOrders.reduce(
      (
        acc: number,
        o: {
          paymentStatus?: string;
          status?: string;
          totalPrice?: number;
        },
      ) => {
        if (o.paymentStatus === "paid" || o.status === "delivered") {
          return acc + (o.totalPrice || 0);
        }

        return acc;
      },
      0,
    );

    return {
      user: userData,
      activeSessionsCount: sessions.data?.length || 0,
      orders: mergedOrders,
      totalSpend,
      vendor: mergedVendor,
      vendorCapabilityStatus: capabilitiesSummary.effectiveVendorStatus,
      isAvailable: true,
    };
  } catch (error) {
    console.error("Error fetching super admin user detail:", error);

    return null;
  }
};
