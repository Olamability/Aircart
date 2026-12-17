import "server-only";

import type { ApplicationStatus, ApplicationType } from "./types";

export interface ApplicationNotificationEvent {
  applicationId: string;
  applicationReference: string;
  applicationType: ApplicationType;
  applicantClerkUserId: string;
  status: ApplicationStatus;
  applicantFeedback?: string | null;
}

/**
 * Dispatches safe lifecycle notifications for application milestones.
 * NOTE: Internal administrative notes and private storage URLs/paths are
 * strictly excluded from notification payloads.
 *
 * No transactional email provider (e.g. Resend/Postmark/SendGrid) is installed
 * in this codebase yet; events are logged structurally for integration follow-up
 * while applicant status banners remain live in /account/applications/vendor.
 */
export async function notifyApplicantStatusChange(
  event: ApplicationNotificationEvent,
): Promise<void> {
  try {
    const safeFeedback = event.applicantFeedback
      ? event.applicantFeedback.slice(0, 300)
      : null;

    console.info(
      JSON.stringify({
        event: "platform_application_notification",
        applicationId: event.applicationId,
        applicationReference: event.applicationReference,
        applicationType: event.applicationType,
        applicantClerkUserId: event.applicantClerkUserId,
        status: event.status,
        hasFeedback: Boolean(safeFeedback),
        timestamp: new Date().toISOString(),
        deliveryStatus: "pending_email_provider_integration",
      }),
    );
  } catch (error) {
    console.warn("Non-fatal notification dispatch log failure:", error);
  }
}
