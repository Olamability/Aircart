
import nextEnv from "@next/env";

const { loadEnvConfig } = nextEnv;
import { createClerkClient } from "@clerk/backend";
import { createClient } from "@supabase/supabase-js";

loadEnvConfig(process.cwd());

const CLERK_PAGE_SIZE = 500;
const SUPABASE_PAGE_SIZE = 1000;
const CAPABILITIES = ["vendor", "driver", "rider"];
const VALID_STATUSES = ["active", "suspended", "revoked"];

function requiredEnv(name) {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

async function fetchAllClerkUsers(clerk) {
  const users = [];
  let offset = 0;
  let expectedTotal = null;

  while (true) {
    const page = await clerk.users.getUserList({
      limit: CLERK_PAGE_SIZE,
      offset,
    });

    if (expectedTotal === null) expectedTotal = page.totalCount;
    users.push(...page.data);

    if (page.data.length === 0 || users.length >= expectedTotal) break;
    offset += page.data.length;
  }

  if (users.length !== expectedTotal) {
    throw new Error(
      `Incomplete Clerk scan: expected ${expectedTotal}, received ${users.length}.`,
    );
  }

  const ids = new Set(users.map((user) => user.id));
  if (ids.size !== users.length) {
    throw new Error("Clerk scan returned duplicate user IDs.");
  }

  return users;
}

async function fetchAllRows(supabase, table) {
  const rows = [];
  let offset = 0;
  let expectedTotal = null;

  while (true) {
    const { data, error, count } = await supabase
      .from(table)
      .select("*", { count: "exact" })
      .order("id", { ascending: true })
      .range(offset, offset + SUPABASE_PAGE_SIZE - 1);

    if (error) throw new Error(`${table} scan failed: ${error.message}`);

    if (expectedTotal === null) {
      if (count === null) {
        throw new Error(`${table} scan did not return an exact row count.`);
      }
      expectedTotal = count;
    }

    rows.push(...(data ?? []));
    if (!data?.length || rows.length >= expectedTotal) break;
    offset += data.length;
  }

  if (rows.length !== expectedTotal) {
    throw new Error(
      `Incomplete ${table} scan: expected ${expectedTotal}, received ${rows.length}.`,
    );
  }

  return rows;
}

function parseClerkCapabilities(user, issues) {
  const value = user.publicMetadata?.operationalCapabilities;

  if (value === undefined) return [];
  if (!Array.isArray(value)) {
    issues.push({
      type: "malformed_clerk_capabilities",
      clerkUserId: user.id,
      detail: "operationalCapabilities must be an array.",
    });
    return [];
  }

  const valid = [];
  const seen = new Set();

  for (const capability of value) {
    if (!CAPABILITIES.includes(capability)) {
      issues.push({
        type: "invalid_clerk_capability",
        clerkUserId: user.id,
        capability,
      });
      continue;
    }

    if (seen.has(capability)) {
      issues.push({
        type: "duplicate_clerk_capability",
        clerkUserId: user.id,
        capability,
      });
      continue;
    }

    seen.add(capability);
    valid.push(capability);
  }

  return valid;
}

function isRestricted(user) {
  return Boolean(user.banned || user.locked);
}

function isEligibleProfile(profile, now) {
  if (
    profile.employment_status !== "active" ||
    profile.verification_status !== "verified"
  ) {
    return false;
  }

  if (!profile.verification_expires_at) return true;

  const expiry = Date.parse(profile.verification_expires_at);
  return Number.isFinite(expiry) && expiry > now;
}

async function main() {
  const clerk = createClerkClient({
    secretKey: requiredEnv("CLERK_SECRET_KEY"),
  });

  const supabase = createClient(
    requiredEnv("SUPABASE_URL"),
    requiredEnv("SUPABASE_SECRET_KEY"),
    {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
      },
    },
  );

  console.log("Starting read-only operational capability reconciliation...");

  const [clerkUsers, capabilityRows, driverProfiles] = await Promise.all([
    fetchAllClerkUsers(clerk),
    fetchAllRows(supabase, "platform_user_capabilities"),
    fetchAllRows(supabase, "logistics_drivers"),
  ]);

  const issues = [];
  const now = Date.now();

  const clerkById = new Map(clerkUsers.map((user) => [user.id, user]));
  const metadataById = new Map();

  for (const user of clerkUsers) {
    metadataById.set(
      user.id,
      parseClerkCapabilities(user, issues),
    );
  }

  const capabilitiesByUser = new Map();

  for (const row of capabilityRows) {
    if (!CAPABILITIES.includes(row.capability)) {
      issues.push({
        type: "invalid_supabase_capability",
        capabilityId: row.id,
        clerkUserId: row.clerk_user_id,
        capability: row.capability,
      });
      continue;
    }

    if (!VALID_STATUSES.includes(row.status)) {
      issues.push({
        type: "invalid_capability_status",
        capabilityId: row.id,
        clerkUserId: row.clerk_user_id,
        capability: row.capability,
        status: row.status,
      });
    }

    if (!capabilitiesByUser.has(row.clerk_user_id)) {
      capabilitiesByUser.set(row.clerk_user_id, []);
    }

    capabilitiesByUser.get(row.clerk_user_id).push(row);

    if (!clerkById.has(row.clerk_user_id)) {
      issues.push({
        type: "capability_references_missing_clerk_user",
        capabilityId: row.id,
        clerkUserId: row.clerk_user_id,
        capability: row.capability,
      });
    }
  }

  // Compare Clerk's capability mirror against Supabase authority.
  for (const user of clerkUsers) {
    const clerkCapabilities = metadataById.get(user.id) ?? [];
    const rows = capabilitiesByUser.get(user.id) ?? [];

    for (const capability of clerkCapabilities) {
      const hasActiveAuthority = rows.some(
        (row) =>
          row.capability === capability && row.status === "active",
      );

      if (!hasActiveAuthority) {
        issues.push({
          type: "clerk_mirror_without_active_authority",
          clerkUserId: user.id,
          capability,
        });
      }
    }

    for (const row of rows) {
      if (
        row.status === "active" &&
        !clerkCapabilities.includes(row.capability)
      ) {
        issues.push({
          type: "active_authority_missing_from_clerk_mirror",
          clerkUserId: user.id,
          capability: row.capability,
          capabilityId: row.id,
        });
      }

      if (row.status === "active" && isRestricted(user)) {
        issues.push({
          type: "restricted_clerk_account_has_active_capability",
          clerkUserId: user.id,
          capability: row.capability,
          capabilityId: row.id,
        });
      }
    }

    if (
      user.publicMetadata?.role === "vendor" &&
      !rows.some(
        (row) => row.capability === "vendor" && row.status === "active",
      )
    ) {
      issues.push({
        type: "legacy_vendor_role_without_active_capability",
        clerkUserId: user.id,
      });
    }
  }

  // Index logistics profiles by user and capability type.
  const profilesByUserAndType = new Map();

  for (const profile of driverProfiles) {
    const capability = profile.driver_type;

    if (!["driver", "rider"].includes(capability)) {
      issues.push({
        type: "invalid_logistics_profile_type",
        profileId: profile.id,
        clerkUserId: profile.clerk_user_id,
        driverType: capability,
      });
      continue;
    }

    const key = `${profile.clerk_user_id}:${capability}`;

    if (!profilesByUserAndType.has(key)) {
      profilesByUserAndType.set(key, []);
    }

    profilesByUserAndType.get(key).push(profile);

    if (!clerkById.has(profile.clerk_user_id)) {
      issues.push({
        type: "logistics_profile_references_missing_clerk_user",
        profileId: profile.id,
        clerkUserId: profile.clerk_user_id,
        capability,
      });
    }

    if (
      profile.verification_expires_at &&
      !Number.isFinite(Date.parse(profile.verification_expires_at))
    ) {
      issues.push({
        type: "invalid_profile_verification_expiry",
        profileId: profile.id,
        clerkUserId: profile.clerk_user_id,
        expiry: profile.verification_expires_at,
      });
    }
  }

  for (const profiles of profilesByUserAndType.values()) {
    if (profiles.length > 1) {
      issues.push({
        type: "duplicate_logistics_profiles",
        clerkUserId: profiles[0].clerk_user_id,
        capability: profiles[0].driver_type,
        profileIds: profiles.map((profile) => profile.id),
      });
    }

    for (const profile of profiles) {
      const capability = profile.driver_type;
      const rows = capabilitiesByUser.get(profile.clerk_user_id) ?? [];
      const hasActiveCapability = rows.some(
        (row) =>
          row.capability === capability && row.status === "active",
      );
      const eligible = isEligibleProfile(profile, now);

      // Only eligible profiles are expected to hold active authority.
      if (eligible && !hasActiveCapability) {
        issues.push({
          type: "eligible_logistics_profile_without_active_capability",
          profileId: profile.id,
          clerkUserId: profile.clerk_user_id,
          capability,
          employmentStatus: profile.employment_status,
          verificationStatus: profile.verification_status,
        });
      }

      // Active authority must not survive an ineligible profile state.
      if (!eligible && hasActiveCapability) {
        issues.push({
          type: "active_capability_for_ineligible_logistics_profile",
          profileId: profile.id,
          clerkUserId: profile.clerk_user_id,
          capability,
          employmentStatus: profile.employment_status,
          verificationStatus: profile.verification_status,
          verificationExpiresAt: profile.verification_expires_at,
        });
      }
    }
  }

  // An active driver/rider capability must have a corresponding profile.
  for (const row of capabilityRows) {
    if (
      row.status !== "active" ||
      !["driver", "rider"].includes(row.capability)
    ) {
      continue;
    }

    const key = `${row.clerk_user_id}:${row.capability}`;
    if (!profilesByUserAndType.has(key)) {
      issues.push({
        type: "active_logistics_capability_without_profile",
        clerkUserId: row.clerk_user_id,
        capability: row.capability,
        capabilityId: row.id,
      });
    }
  }

  const issueCounts = {};
  for (const issue of issues) {
    issueCounts[issue.type] = (issueCounts[issue.type] ?? 0) + 1;
  }

  const report = {
    reportType: "operational-capability-reconciliation",
    generatedAt: new Date().toISOString(),
    mode: "read-only",
    complete: true,
    scanned: {
      clerkUsers: clerkUsers.length,
      supabaseCapabilityRows: capabilityRows.length,
      logisticsDriverProfiles: driverProfiles.length,
    },
    issueCount: issues.length,
    issueCounts,
    issues,
    repairsPerformed: 0,
  };

  console.log("\nReconciliation report:");
  console.log(JSON.stringify(report, null, 2));

  console.log(
    issues.length
      ? "\nDiscrepancies found. No records were modified. Review each issue before approving any repair."
      : "\nNo discrepancies found in the completed scan.",
  );
}

main().catch((error) => {
  console.error(
    "\nRECONCILIATION INCOMPLETE — no clean result can be reported.",
  );
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
