import "server-only";

import { syncOperationalCapabilityToClerkMetadata } from "@/lib/capabilities";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { notifyApplicantStatusChange } from "./notifications";
import { getAdminApplicationDetail } from "./service";
import type { LogisticsApplicationData } from "./types";

export async function approveLogisticsApplicationEndToEnd(params: {
  applicationId: string;
  reviewerUserId: string;
  reviewerEmail: string;
  reviewerActorType: "admin" | "super_admin";
  applicantFeedback?: string;
  internalNotes?: string;
  requestId?: string;
}) {
  const application = await getAdminApplicationDetail<LogisticsApplicationData>(
    params.applicationId,
  );

  if (
    !application ||
    !["driver", "rider"].includes(application.applicationType)
  ) {
    throw new Error("Logistics application not found.");
  }

  if (application.applicantClerkUserId === params.reviewerUserId) {
    throw new Error("An applicant cannot approve their own application.");
  }

  if (
    !["submitted", "under_review", "resubmitted", "approved"].includes(
      application.status,
    )
  ) {
    throw new Error(
      `Applications in "${application.status}" status cannot be approved.`,
    );
  }

  const { data, error } = await supabaseAdmin.rpc(
    "approve_platform_application_and_grant_capability",
    {
      p_application_id: application.id,
      p_actor_clerk_user_id: params.reviewerUserId,
      p_actor_email: params.reviewerEmail,
      p_actor_type: params.reviewerActorType,
      p_linked_vendor_sanity_id: null,
      p_applicant_feedback: params.applicantFeedback ?? null,
      p_internal_notes: params.internalNotes ?? null,
      p_request_id: params.requestId ?? null,
    },
  );

  if (error) {
    console.error("Logistics application approval RPC failed:", {
      applicationId: application.id,
      applicationType: application.applicationType,
      code: error.code,
    });
    throw new Error("Failed to approve the Logistics application.");
  }

  const result = data as { idempotent_replay?: boolean } | null;
  const idempotentReplay = Boolean(result?.idempotent_replay);
  const capability = application.applicationType;

  try {
    await syncOperationalCapabilityToClerkMetadata(
      application.applicantClerkUserId,
      capability,
      true,
      {
        action: `${capability.toUpperCase()}_CAPABILITY_GRANTED`,
        performedBy: params.reviewerEmail,
        details: `Approved ${capability} application ${application.applicationReference}`,
      },
    );
  } catch (error) {
    console.error("Logistics capability Clerk mirror sync failed:", {
      applicationId: application.id,
      capability,
      error: error instanceof Error ? error.message : "Unknown error",
    });
  }

  if (!idempotentReplay) {
    await notifyApplicantStatusChange({
      applicationId: application.id,
      applicationReference: application.applicationReference,
      applicationType: capability,
      applicantClerkUserId: application.applicantClerkUserId,
      status: "approved",
      applicantFeedback: params.applicantFeedback,
    });
  }

  return {
    success: true,
    applicationId: application.id,
    applicationReference: application.applicationReference,
    capability,
    idempotentReplay,
  };
}
