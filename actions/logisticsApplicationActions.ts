"use server";

import { revalidatePath } from "next/cache";
import { auth, clerkClient } from "@clerk/nextjs/server";
import {
  getApplicantDocumentsForIds,
  getApplicantLatestApplication,
  resubmitPlatformApplication,
  submitPlatformApplication,
  withdrawPlatformApplication,
} from "@/lib/applications/service";
import {
  validateAndNormalizeLogisticsApplication,
  validateLogisticsDocuments,
} from "@/lib/applications/logisticsValidation";
import type { LogisticsApplicationData } from "@/lib/applications/types";
import { supabaseAdmin } from "@/lib/supabase/admin";

type LogisticsApplicationType = "driver" | "rider";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function normalizeDocumentIds(rawIds: unknown): string[] {
  if (!Array.isArray(rawIds) || rawIds.length > 20) {
    throw new Error("Please provide a valid supporting documents list.");
  }

  const ids = rawIds.filter(
    (value): value is string => typeof value === "string",
  );

  if (ids.length !== rawIds.length) {
    throw new Error("Invalid supporting document identifier.");
  }

  const uniqueIds = [...new Set(ids)];

  if (
    uniqueIds.length !== ids.length ||
    uniqueIds.some((id) => !UUID_REGEX.test(id))
  ) {
    throw new Error(
      "Supporting document identifiers must be valid and unique.",
    );
  }

  return uniqueIds;
}

function normalizeSubmissionPayload(payload: unknown): {
  data: unknown;
  documentIds: unknown;
} {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new Error("Invalid application submission payload.");
  }

  const value = payload as Record<string, unknown>;
  if (!("data" in value) || !("documentIds" in value)) {
    throw new Error(
      "Application details and supporting documents are required.",
    );
  }

  return { data: value.data, documentIds: value.documentIds };
}

async function requireApplicant(type: LogisticsApplicationType) {
  const { userId } = await auth();

  if (!userId) {
    throw new Error("Please sign in before submitting an application.");
  }

  const clerk = await clerkClient();
  const user = await clerk.users.getUser(userId);

  if (user.banned || user.locked) {
    throw new Error("Your account is currently restricted.");
  }

  const primaryEmail = user.emailAddresses.find(
    (item) => item.id === user.primaryEmailAddressId,
  );

  if (!primaryEmail || primaryEmail.verification?.status !== "verified") {
    throw new Error(
      "Please verify your primary account email before applying.",
    );
  }

  return {
    userId,
    email: primaryEmail.emailAddress.trim().toLowerCase(),
    type,
  };
}

async function validateSubmission(
  userId: string,
  verifiedEmail: string,
  type: LogisticsApplicationType,
  rawData: unknown,
  rawDocumentIds: unknown,
  applicationId?: string,
): Promise<{
  data: LogisticsApplicationData;
  documentIds: string[];
}> {
  const data = validateAndNormalizeLogisticsApplication(type, rawData);

  const { data: activeZones, error: zonesError } = await supabaseAdmin
    .from("logistics_delivery_zones")
    .select("id")
    .in("id", data.preferredZoneIds)
    .eq("status", "active");

  if (zonesError) {
    console.error(
      "Failed to validate Logistics application zones:",
      zonesError.code,
    );
    throw new Error(
      "Service zones are temporarily unavailable. Please try again.",
    );
  }

  if ((activeZones?.length ?? 0) !== data.preferredZoneIds.length) {
    throw new Error(
      "One or more selected service zones are no longer active. Please review your selections.",
    );
  }

  if (data.email !== verifiedEmail) {
    throw new Error(
      "The application email must match your verified account email.",
    );
  }

  const documentIds = normalizeDocumentIds(rawDocumentIds);

  const ownedDocuments = await getApplicantDocumentsForIds(userId, documentIds);

  if (
    ownedDocuments.some((document) => {
      const isNewStagedDocument =
        document.applicationId === null && document.documentStatus === "staged";

      const isRetainedDocument =
        applicationId !== undefined &&
        document.applicationId === applicationId &&
        ["uploaded", "verified"].includes(document.documentStatus);

      return !isNewStagedDocument && !isRetainedDocument;
    })
  ) {
    throw new Error(
      "Use newly uploaded documents or valid documents already attached to this application. Rejected or superseded documents must be replaced.",
    );
  }

  const submittedDocumentTypes = ownedDocuments.map(
    (document) => document.documentType,
  );

  validateLogisticsDocuments(
    type,
    submittedDocumentTypes.map((documentType) => ({ documentType })),
  );

  const requiredDocumentTypes =
    type === "driver"
      ? [
          "government_id",
          "driver_license",
          "vehicle_registration",
          "proof_of_vehicle_ownership",
          "proof_of_address",
          "profile_photo",
        ]
      : [
          "government_id",
          "rider_permit",
          "vehicle_registration",
          "proof_of_vehicle_ownership",
          "proof_of_address",
          "profile_photo",
        ];

  const invalidRequiredType = requiredDocumentTypes.find(
    (documentType) =>
      submittedDocumentTypes.filter((item) => item === documentType).length !== 1,
  );

  if (invalidRequiredType) {
    throw new Error(
      "Submit exactly one current document for each required category. Replace outdated documents before resubmitting.",
    );
  }

  return { data, documentIds };
}

function revalidateLogisticsApplicationPaths(
  type: LogisticsApplicationType,
  applicationId?: string,
) {
  revalidatePath(`/account/applications/logistics/${type}`);
  revalidatePath("/account");
  revalidatePath("/admin/approvals");
  revalidatePath("/super-admin/approvals");

  if (applicationId) {
    revalidatePath(`/admin/approvals/applications/${applicationId}`);
    revalidatePath(`/super-admin/approvals/applications/${applicationId}`);
  }
}

export async function submitLogisticsApplicationAction(
  type: LogisticsApplicationType,
  payload: { data: unknown; documentIds: unknown },
) {
  if (type !== "driver" && type !== "rider") {
    throw new Error("Invalid Logistics application type.");
  }

  const normalizedPayload = normalizeSubmissionPayload(payload);
  const applicant = await requireApplicant(type);
  const { data, documentIds } = await validateSubmission(
    applicant.userId,
    applicant.email,
    type,
    normalizedPayload.data,
    normalizedPayload.documentIds,
  );

  const created = await submitPlatformApplication({
    applicantClerkUserId: applicant.userId,
    applicationType: type,
    submittedData: data as unknown as Record<string, unknown>,
    documentIds,
  });

  revalidateLogisticsApplicationPaths(type, created.id);

  return {
    success: true,
    applicationId: created.id,
    applicationReference: created.application_reference,
    status: created.status,
  };
}

export async function resubmitLogisticsApplicationAction(
  type: LogisticsApplicationType,
  applicationId: string,
  payload: { data: unknown; documentIds: unknown },
) {
  if (type !== "driver" && type !== "rider") {
    throw new Error("Invalid Logistics application type.");
  }

  const applicant = await requireApplicant(type);

  if (!UUID_REGEX.test(applicationId)) {
    throw new Error("Invalid application ID.");
  }

  const existing = await getApplicantLatestApplication(applicant.userId, type);

  if (!existing || existing.id !== applicationId) {
    throw new Error("Application not found for your account.");
  }

  if (existing.status !== "changes_requested") {
    throw new Error(
      "Your application can only be edited when changes have been requested.",
    );
  }

  const normalizedPayload = normalizeSubmissionPayload(payload);
  const { data, documentIds } = await validateSubmission(
    applicant.userId,
    applicant.email,
    type,
    normalizedPayload.data,
    normalizedPayload.documentIds,
    applicationId,
  );

  const updated = await resubmitPlatformApplication({
    applicationId,
    applicantClerkUserId: applicant.userId,
    submittedData: data as unknown as Record<string, unknown>,
    documentIds,
  });

  revalidateLogisticsApplicationPaths(type, updated.id);

  return {
    success: true,
    applicationId: updated.id,
    applicationReference: updated.application_reference,
    status: updated.status,
  };
}

export async function withdrawLogisticsApplicationAction(
  type: LogisticsApplicationType,
  applicationId: string,
  reason?: string,
) {
  if (type !== "driver" && type !== "rider") {
    throw new Error("Invalid Logistics application type.");
  }

  const applicant = await requireApplicant(type);

  if (!UUID_REGEX.test(applicationId)) {
    throw new Error("Invalid application ID.");
  }

  const existing = await getApplicantLatestApplication(applicant.userId, type);

  if (!existing || existing.id !== applicationId) {
    throw new Error("Application not found for your account.");
  }

  if (
    ![
      "draft",
      "submitted",
      "under_review",
      "changes_requested",
      "resubmitted",
    ].includes(existing.status)
  ) {
    throw new Error("This application can no longer be withdrawn.");
  }

  const normalizedReason =
    typeof reason === "string" ? reason.trim().slice(0, 500) : undefined;

  const updated = await withdrawPlatformApplication({
    applicationId,
    applicantClerkUserId: applicant.userId,
    reason: normalizedReason,
  });

  revalidateLogisticsApplicationPaths(type, updated.id);

  return {
    success: true,
    status: updated.status,
  };
}
