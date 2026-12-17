"use server";

import { writeClient } from "@/sanity/lib/writeClient";
import { requirePermission } from "@/lib/guards";
import { permissions } from "@/lib/permissions";
import { revalidatePath } from "next/cache";
import { auth, currentUser } from "@clerk/nextjs/server";
import { client } from "@/sanity/lib/client";
import { getUserRole } from "@/lib/roles";
import { isClerkUserActive } from "@/lib/clerkAccount";
import { setUserOperationalCapability } from "@/lib/capabilities";
import { supabaseAdmin } from "@/lib/supabase/admin";

// ─── helpers ────────────────────────────────────────────────────────────────

const REVALIDATE_PATHS = [
  "/admin/vendors",
  "/admin/approvals",
  "/super-admin/approvals",
  "/super-admin",
  "/vendor",
];

function revalidateAll(vendorId?: string) {
  for (const path of REVALIDATE_PATHS) revalidatePath(path);

  if (vendorId) {
    revalidatePath(`/admin/vendors/${vendorId}`);
    revalidatePath(`/super-admin/approvals/${vendorId}`);
  }

  revalidatePath("/admin/compliance");
}

async function getReviewerInfo(): Promise<{
  userId: string;
  email: string;
  actorType: "admin" | "super_admin";
}> {
  const [{ userId }, role, user] = await Promise.all([
    auth(),
    getUserRole(),
    currentUser(),
  ]);

  if (!userId) throw new Error("Unauthorized");

  if (role !== "admin" && role !== "super_admin") {
    throw new Error("An authorized administrator is required.");
  }

  const email = user?.emailAddresses?.[0]?.emailAddress ?? userId;

  return {
    userId,
    email,
    actorType: role,
  };
}

interface VendorRecord {
  _id: string;
  clerkUserId: string;
  status: string;
}

type VendorCapabilityStatus = "active" | "suspended" | "revoked";

async function fetchVendor(vendorId: string): Promise<VendorRecord> {
  if (!vendorId?.trim()) {
    throw new Error("A valid vendor ID is required.");
  }

  const vendor = await client.fetch<VendorRecord | null>(
    `*[_type == "vendor" && _id == $vendorId][0]{
      _id,
      clerkUserId,
      status
    }`,
    { vendorId },
  );

  if (!vendor) throw new Error("Vendor not found.");

  if (!vendor.clerkUserId?.trim()) {
    throw new Error("This vendor has no linked Clerk account.");
  }

  return vendor;
}

async function assertVendorAccountActive(userId: string) {
  try {
    const active = await isClerkUserActive(userId);

    if (!active) {
      throw new Error(
        "This vendor's Clerk account is banned or locked. Restore the account before granting vendor access.",
      );
    }
  } catch (error) {
    if (error instanceof Error && error.message.includes("banned or locked")) {
      throw error;
    }

    console.error("[vendor-actions] Unable to verify Clerk account status.");

    throw new Error(
      "The vendor's account status could not be verified. No capability was granted.",
    );
  }
}

async function getVendorCapabilityStatus(
  userId: string,
): Promise<VendorCapabilityStatus | null> {
  const { data, error } = await supabaseAdmin
    .from("platform_user_capabilities")
    .select("status")
    .eq("clerk_user_id", userId)
    .eq("capability", "vendor")
    .maybeSingle();

  if (error) {
    console.error(
      "[vendor-actions] Unable to verify existing vendor capability:",
      error.code,
    );

    throw new Error(
      "Existing vendor capability state could not be verified. The action cannot safely continue.",
    );
  }

  if (!data) return null;

  if (
    data.status !== "active" &&
    data.status !== "suspended" &&
    data.status !== "revoked"
  ) {
    throw new Error("The existing vendor capability has an invalid status.");
  }

  return data.status;
}

async function assertApprovalWillNotReactivateRestrictedCapability(
  userId: string,
) {
  const status = await getVendorCapabilityStatus(userId);

  if (status === "suspended" || status === "revoked") {
    throw new Error(
      `The existing vendor capability is ${status}. Normal approval cannot reactivate it. Use the explicit reinstatement workflow where permitted.`,
    );
  }
}

async function syncVendorCapability(params: {
  targetUserId: string;
  nextStatus: VendorCapabilityStatus;
  actorUserId: string;
  actorType: "admin" | "super_admin";
  actorLabel: string;
  reason: string;
}) {
  await setUserOperationalCapability({
    targetUserId: params.targetUserId,
    capability: "vendor",
    nextStatus: params.nextStatus,
    actorUserId: params.actorUserId,
    actorType: params.actorType,
    actorLabel: params.actorLabel,
    reason: params.reason,
  });
}

function buildHistoryEntry(
  action: string,
  reviewedBy: string,
  reason?: string,
) {
  return {
    _type: "object",
    _key: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    action,
    reason: reason ?? "",
    reviewedBy,
    reviewedAt: new Date().toISOString(),
  };
}

function validateReason(reason: string, label: string): string {
  const value = reason?.trim();

  if (!value) {
    throw new Error(`${label} is required.`);
  }

  if (value.length > 1000) {
    throw new Error(`${label} cannot exceed 1,000 characters.`);
  }

  return value;
}

/**
 * Activate the authoritative capability after updating the vendor record.
 *
 * If activation fails, restore the previous Sanity status. Supabase remains
 * authoritative throughout, so a failed activation never grants access.
 *
 * If compensation also fails, surface that condition for manual reconciliation.
 */
async function activateVendorCapabilityOrRestoreVendorStatus(params: {
  vendorId: string;
  previousStatus: "pending" | "suspended";
  targetUserId: string;
  actorUserId: string;
  actorType: "admin" | "super_admin";
  actorLabel: string;
  reason: string;
}) {
  try {
    await syncVendorCapability({
      targetUserId: params.targetUserId,
      nextStatus: "active",
      actorUserId: params.actorUserId,
      actorType: params.actorType,
      actorLabel: params.actorLabel,
      reason: params.reason,
    });
  } catch (activationError) {
    console.error(
      "[vendor-actions] Capability activation failed; restoring previous vendor status.",
      activationError,
    );

    try {
      await writeClient
        .patch(params.vendorId)
        .set({
          status: params.previousStatus,
          updatedAt: new Date().toISOString(),
        })
        .append("approvalHistory", [
          buildHistoryEntry(
            "capability_activation_failed_status_restored",
            params.actorLabel,
            "Supabase capability activation failed; previous vendor status restored.",
          ),
        ])
        .commit();
    } catch (compensationError) {
      console.error(
        "[vendor-actions] Vendor status compensation also failed. Manual reconciliation required.",
        compensationError,
      );

      revalidateAll(params.vendorId);

      throw new Error(
        "Capability activation failed and the vendor status could not be restored. Manual reconciliation is required. Do not treat this vendor as operationally approved.",
      );
    }

    revalidateAll(params.vendorId);

    throw new Error(
      `Vendor capability activation failed. The previous "${params.previousStatus}" status was restored; no operational access was granted.`,
    );
  }
}

// ─── approval and lifecycle actions ────────────────────────────────────────

export const approveVendor = async (vendorId: string) => {
  await requirePermission(permissions.vendors_approve);

  const { userId, email, actorType } = await getReviewerInfo();
  const vendor = await fetchVendor(vendorId);

  if (vendor.clerkUserId === userId) {
    throw new Error("A vendor cannot approve their own application.");
  }

  if (vendor.status !== "pending") {
    throw new Error("Only pending vendor applications can be approved.");
  }

  await assertVendorAccountActive(vendor.clerkUserId);
  await assertApprovalWillNotReactivateRestrictedCapability(vendor.clerkUserId);

  const now = new Date().toISOString();

  await writeClient
    .patch(vendorId)
    .set({
      status: "approved",
      reviewedAt: now,
      reviewedBy: email,
      rejectionReason: "",
      reviewerNote: "",
      updatedAt: now,
    })
    .append("approvalHistory", [buildHistoryEntry("approved", email)])
    .commit();

  await activateVendorCapabilityOrRestoreVendorStatus({
    vendorId,
    previousStatus: "pending",
    targetUserId: vendor.clerkUserId,
    actorUserId: userId,
    actorType,
    actorLabel: email,
    reason: "Vendor store approved by administrator",
  });

  revalidateAll(vendorId);

  return { success: true };
};

export const suspendVendor = async (vendorId: string, reason?: string) => {
  await requirePermission(permissions.vendors_suspend);

  const { userId, email, actorType } = await getReviewerInfo();
  const vendor = await fetchVendor(vendorId);
  const suspensionReason = validateReason(
    reason?.trim() || "Suspended by administrator",
    "A suspension reason",
  );

  if (vendor.status !== "approved") {
    throw new Error("Only approved vendors can be suspended.");
  }

  // Restrict the authoritative capability before changing Sanity.
  await syncVendorCapability({
    targetUserId: vendor.clerkUserId,
    nextStatus: "suspended",
    actorUserId: userId,
    actorType,
    actorLabel: email,
    reason: suspensionReason,
  });

  const now = new Date().toISOString();

  try {
    await writeClient
      .patch(vendorId)
      .set({
        status: "suspended",
        reviewedAt: now,
        reviewedBy: email,
        rejectionReason: suspensionReason,
        updatedAt: now,
      })
      .append("approvalHistory", [
        buildHistoryEntry("suspended", email, suspensionReason),
      ])
      .commit();
  } catch (error) {
    console.error(
      "[vendor-actions] Sanity update failed after capability suspension.",
      error,
    );

    throw new Error(
      "The vendor capability has been suspended, but the vendor record could not be updated. Reconcile the vendor record before further action.",
    );
  }

  revalidateAll(vendorId);

  return { success: true };
};

export const updateVendorAdmin = async (
  vendorId: string,
  data: {
    businessName?: string;
    description?: string;
  },
) => {
  await requirePermission(permissions.vendors_update);

  if (!vendorId?.trim()) {
    throw new Error("A valid vendor ID is required.");
  }

  // Whitelist editable fields. Never accept lifecycle status here,
  // including values supplied by an untyped client.
  const updates: {
    businessName?: string;
    description?: string;
    updatedAt: string;
  } = {
    updatedAt: new Date().toISOString(),
  };

  if (typeof data.businessName === "string") {
    updates.businessName = data.businessName.trim();
  }

  if (typeof data.description === "string") {
    updates.description = data.description.trim();
  }

  if (updates.businessName === undefined && updates.description === undefined) {
    throw new Error("No valid vendor profile changes were supplied.");
  }

  await writeClient.patch(vendorId).set(updates).commit();

  revalidateAll(vendorId);

  return { success: true };
};

export const rejectVendorAction = async (vendorId: string, reason: string) => {
  await requirePermission(permissions.approvals_manage);

  const { userId, email, actorType } = await getReviewerInfo();
  const vendor = await fetchVendor(vendorId);
  const rejectionReason = validateReason(reason, "A rejection reason");

  if (vendor.clerkUserId === userId) {
    throw new Error("A vendor cannot reject their own application.");
  }

  if (vendor.status !== "pending") {
    throw new Error("Only pending vendor applications can be rejected.");
  }

  // Revoke capability before recording rejection.
  await syncVendorCapability({
    targetUserId: vendor.clerkUserId,
    nextStatus: "revoked",
    actorUserId: userId,
    actorType,
    actorLabel: email,
    reason: `Vendor store rejected: ${rejectionReason}`,
  });

  const now = new Date().toISOString();

  try {
    await writeClient
      .patch(vendorId)
      .set({
        status: "rejected",
        rejectionReason,
        reviewerNote: "",
        reviewedAt: now,
        reviewedBy: email,
        updatedAt: now,
      })
      .append("approvalHistory", [
        buildHistoryEntry("rejected", email, rejectionReason),
      ])
      .commit();
  } catch (error) {
    console.error(
      "[vendor-actions] Sanity update failed after capability revocation.",
      error,
    );

    throw new Error(
      "The vendor capability was revoked, but the rejection record could not be saved. Reconcile the application before further action.",
    );
  }

  revalidateAll(vendorId);

  return { success: true };
};

export const requestVendorChangesAction = async (
  vendorId: string,
  note: string,
) => {
  await requirePermission(permissions.approvals_manage);

  const { email } = await getReviewerInfo();
  const vendor = await fetchVendor(vendorId);
  const changeNote = validateReason(note, "A change request note");

  if (vendor.status !== "pending") {
    throw new Error(
      "Changes can only be requested on pending vendor applications.",
    );
  }

  const now = new Date().toISOString();

  await writeClient
    .patch(vendorId)
    .set({
      status: "pending",
      reviewerNote: changeNote,
      reviewedAt: now,
      reviewedBy: email,
      updatedAt: now,
    })
    .append("approvalHistory", [
      buildHistoryEntry("changes_requested", email, changeNote),
    ])
    .commit();

  revalidateAll(vendorId);

  return { success: true };
};

export const reinstateVendorAction = async (vendorId: string) => {
  await requirePermission(permissions.vendors_approve);

  const { userId, email, actorType } = await getReviewerInfo();
  const vendor = await fetchVendor(vendorId);

  if (vendor.clerkUserId === userId) {
    throw new Error("A vendor cannot reinstate their own account.");
  }

  if (vendor.status !== "suspended") {
    throw new Error("Only suspended vendors can be reinstated.");
  }

  await assertVendorAccountActive(vendor.clerkUserId);

  const capabilityStatus = await getVendorCapabilityStatus(vendor.clerkUserId);

  if (capabilityStatus !== "suspended") {
    throw new Error(
      capabilityStatus === "revoked"
        ? "This vendor capability is revoked and cannot be reinstated through the suspension workflow."
        : "The vendor does not have a suspended capability to reinstate.",
    );
  }

  const now = new Date().toISOString();

  await writeClient
    .patch(vendorId)
    .set({
      status: "approved",
      rejectionReason: "",
      reviewerNote: "",
      reviewedAt: now,
      reviewedBy: email,
      updatedAt: now,
    })
    .append("approvalHistory", [buildHistoryEntry("reinstated", email)])
    .commit();

  await activateVendorCapabilityOrRestoreVendorStatus({
    vendorId,
    previousStatus: "suspended",
    targetUserId: vendor.clerkUserId,
    actorUserId: userId,
    actorType,
    actorLabel: email,
    reason: "Vendor store reinstated by administrator",
  });

  revalidateAll(vendorId);

  return { success: true };
};

export const reopenVendorApplicationAction = async (vendorId: string) => {
  await requirePermission(permissions.approvals_manage);

  const { email } = await getReviewerInfo();
  const vendor = await fetchVendor(vendorId);

  if (vendor.status !== "rejected") {
    throw new Error("Only rejected applications can be reopened.");
  }

  const now = new Date().toISOString();

  await writeClient
    .patch(vendorId)
    .set({
      status: "pending",
      rejectionReason: "",
      reviewerNote: "",
      reviewedAt: now,
      reviewedBy: email,
      updatedAt: now,
    })
    .append("approvalHistory", [
      buildHistoryEntry(
        "reopened",
        email,
        "Application reconsidered and returned to pending review.",
      ),
    ])
    .commit();

  // Reopening does not grant or restore operational capability.
  revalidateAll(vendorId);

  return { success: true };
};
