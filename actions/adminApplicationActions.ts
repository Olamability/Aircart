"use server";

import { revalidatePath } from "next/cache";
import { auth, currentUser } from "@clerk/nextjs/server";
import { requirePermission } from "@/lib/guards";
import { permissions } from "@/lib/permissions";
import { getUserRole } from "@/lib/roles";
import { transitionApplicationReview } from "@/lib/applications/service";
import { approveVendorApplicationEndToEnd } from "@/lib/applications/vendorOnboarding";
import { approveLogisticsApplicationEndToEnd } from "@/lib/applications/logisticsOnboarding";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

async function getReviewerContext() {
  const { userId } = await auth();
  if (!userId) {
    throw new Error("Unauthorized");
  }

  const [role, user] = await Promise.all([getUserRole(), currentUser()]);
  if (role !== "admin" && role !== "super_admin") {
    throw new Error(
      "Unauthorized: Only administrators can review applications.",
    );
  }

  const email = user?.emailAddresses?.[0]?.emailAddress || userId;
  const actorType: "admin" | "super_admin" =
    role === "super_admin" ? "super_admin" : "admin";

  return { userId, email, actorType };
}

function revalidateApplicationPaths(applicationId: string) {
  revalidatePath("/admin/approvals");
  revalidatePath("/super-admin/approvals");
  revalidatePath(`/admin/approvals/applications/${applicationId}`);
  revalidatePath(`/super-admin/approvals/applications/${applicationId}`);
  revalidatePath("/admin/vendors");
  revalidatePath("/super-admin");
  revalidatePath("/account/applications/vendor");
  revalidatePath("/account");
  revalidatePath("/vendor");
}

export const startApplicationReviewAction = async (applicationId: string) => {
  await requirePermission(permissions.approvals_manage);
  if (!UUID_REGEX.test(applicationId)) {
    throw new Error("Invalid application ID.");
  }

  const ctx = await getReviewerContext();
  const updated = await transitionApplicationReview({
    applicationId,
    actorClerkUserId: ctx.userId,
    actorEmail: ctx.email,
    actorType: ctx.actorType,
    action: "start_review",
  });

  revalidateApplicationPaths(applicationId);
  return { success: true, status: updated.status };
};

export const requestApplicationChangesAction = async (
  applicationId: string,
  applicantFeedback: string,
  internalNotes?: string,
) => {
  await requirePermission(permissions.approvals_manage);
  if (!UUID_REGEX.test(applicationId)) {
    throw new Error("Invalid application ID.");
  }

  if (!applicantFeedback?.trim() || applicantFeedback.trim().length < 5) {
    throw new Error(
      "Please enter clear instructions explaining the required corrections.",
    );
  }

  const ctx = await getReviewerContext();
  const updated = await transitionApplicationReview({
    applicationId,
    actorClerkUserId: ctx.userId,
    actorEmail: ctx.email,
    actorType: ctx.actorType,
    action: "request_changes",
    applicantFeedback: applicantFeedback.trim(),
    internalNotes: internalNotes?.trim() || undefined,
  });

  revalidateApplicationPaths(applicationId);
  return { success: true, status: updated.status };
};

export const rejectApplicationAction = async (
  applicationId: string,
  applicantFeedback: string,
  internalNotes?: string,
) => {
  await requirePermission(permissions.approvals_manage);
  if (!UUID_REGEX.test(applicationId)) {
    throw new Error("Invalid application ID.");
  }

  if (!applicantFeedback?.trim() || applicantFeedback.trim().length < 5) {
    throw new Error("A clear rejection reason is required.");
  }

  const ctx = await getReviewerContext();
  const updated = await transitionApplicationReview({
    applicationId,
    actorClerkUserId: ctx.userId,
    actorEmail: ctx.email,
    actorType: ctx.actorType,
    action: "reject",
    applicantFeedback: applicantFeedback.trim(),
    internalNotes: internalNotes?.trim() || undefined,
  });

  revalidateApplicationPaths(applicationId);
  return { success: true, status: updated.status };
};

export const saveApplicationInternalNotesAction = async (
  applicationId: string,
  internalNotes: string,
) => {
  await requirePermission(permissions.approvals_manage);
  if (!UUID_REGEX.test(applicationId)) {
    throw new Error("Invalid application ID.");
  }

  const ctx = await getReviewerContext();
  await transitionApplicationReview({
    applicationId,
    actorClerkUserId: ctx.userId,
    actorEmail: ctx.email,
    actorType: ctx.actorType,
    action: "update_internal_notes",
    internalNotes: internalNotes.trim(),
  });

  revalidateApplicationPaths(applicationId);
  return { success: true };
};

export const approveVendorApplicationAction = async (
  applicationId: string,
  applicantFeedback?: string,
  internalNotes?: string,
) => {
  await requirePermission(permissions.approvals_manage);
  if (!UUID_REGEX.test(applicationId)) {
    throw new Error("Invalid application ID.");
  }

  const ctx = await getReviewerContext();
  const result = await approveVendorApplicationEndToEnd({
    applicationId,
    reviewerUserId: ctx.userId,
    reviewerEmail: ctx.email,
    reviewerActorType: ctx.actorType,
    applicantFeedback: applicantFeedback?.trim() || undefined,
    internalNotes: internalNotes?.trim() || undefined,
  });

  revalidateApplicationPaths(applicationId);
  return result;
};

export const approveLogisticsApplicationAction = async (
  applicationId: string,
  applicantFeedback?: string,
  internalNotes?: string,
) => {
  await requirePermission(permissions.approvals_manage);
  if (!UUID_REGEX.test(applicationId)) {
    throw new Error("Invalid application ID.");
  }

  const ctx = await getReviewerContext();
  const result = await approveLogisticsApplicationEndToEnd({
    applicationId,
    reviewerUserId: ctx.userId,
    reviewerEmail: ctx.email,
    reviewerActorType: ctx.actorType,
    applicantFeedback: applicantFeedback?.trim() || undefined,
    internalNotes: internalNotes?.trim() || undefined,
  });

  revalidateApplicationPaths(applicationId);
  revalidatePath("/account/applications/logistics/driver");
  revalidatePath("/account/applications/logistics/rider");
  revalidatePath("/logistics-admin");
  return result;
};
