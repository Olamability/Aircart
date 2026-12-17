"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@clerk/nextjs/server";
import { client } from "@/sanity/lib/client";
import { getCurrentVendorCapability } from "@/lib/capabilities";
import {
  getApplicantDocumentsForIds,
  getApplicantLatestApplication,
  resubmitPlatformApplication,
  submitPlatformApplication,
  withdrawPlatformApplication,
} from "@/lib/applications/service";
import {
  validateAndNormalizeVendorApplication,
  validateVendorDocumentsForBusinessType,
} from "@/lib/applications/vendorValidation";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function normalizeDocumentIds(rawIds: unknown): string[] {
  if (!Array.isArray(rawIds)) {
    throw new Error("Supporting documents list must be an array.");
  }

  const cleaned = [...new Set(rawIds.filter((id): id is string => typeof id === "string"))];
  for (const id of cleaned) {
    if (!UUID_REGEX.test(id)) {
      throw new Error("Invalid supporting document identifier.");
    }
  }
  return cleaned;
}

async function verifyLogoAssetIfProvided(logoAssetId?: string) {
  if (!logoAssetId) return;

  const asset = await client.fetch<{ _id: string } | null>(
    `*[_type == "sanity.imageAsset" && _id == $assetId][0]{ _id }`,
    { assetId: logoAssetId },
  );

  if (!asset) {
    throw new Error("Selected store logo image asset could not be verified.");
  }
}

export const submitVendorApplicationAction = async (payload: {
  data: unknown;
  documentIds: unknown;
}) => {
  const { userId } = await auth();
  if (!userId) {
    throw new Error("Please sign in before submitting a vendor application.");
  }

  const vendorAuth = await getCurrentVendorCapability();
  if (vendorAuth?.accountRestricted) {
    throw new Error("Your account is currently restricted.");
  }
  if (vendorAuth?.hasVendorCapability) {
    throw new Error(
      "This account already has an active vendor capability.",
    );
  }

  const normalizedData = validateAndNormalizeVendorApplication(payload.data);
  const documentIds = normalizeDocumentIds(payload.documentIds);

  await verifyLogoAssetIfProvided(normalizedData.logoAssetId);

  // Verify every referenced document belongs to this authenticated applicant
  const ownedDocs = await getApplicantDocumentsForIds(userId, documentIds);
  validateVendorDocumentsForBusinessType(
    normalizedData.businessType,
    ownedDocs.map((d) => ({ documentType: d.documentType })),
  );

  const created = await submitPlatformApplication({
    applicantClerkUserId: userId,
    applicationType: "vendor",
    submittedData: normalizedData as unknown as Record<string, unknown>,
    documentIds,
  });

  revalidatePath("/become-a-partner/vendor");
  revalidatePath("/account/applications/vendor");
  revalidatePath("/account");
  revalidatePath("/admin/approvals");
  revalidatePath("/super-admin/approvals");

  return {
    success: true,
    applicationId: created.id,
    applicationReference: created.application_reference,
    status: created.status,
  };
};

export const resubmitVendorApplicationAction = async (
  applicationId: string,
  payload: {
    data: unknown;
    documentIds: unknown;
  },
) => {
  const { userId } = await auth();
  if (!userId) {
    throw new Error("Authentication required.");
  }

  if (!UUID_REGEX.test(applicationId)) {
    throw new Error("Invalid application ID.");
  }

  // Ensure an approved application / vendor profile cannot be edited via application endpoint
  const existingApp = await getApplicantLatestApplication(userId, "vendor");
  if (!existingApp || existingApp.id !== applicationId) {
    throw new Error("Vendor application not found for your account.");
  }
  if (existingApp.status === "approved") {
    throw new Error(
      "Approved vendor profiles must be managed through the Vendor Store Profile workspace.",
    );
  }
  if (existingApp.status !== "changes_requested") {
    throw new Error(
      "Your application can only be edited when changes have been requested.",
    );
  }

  const normalizedData = validateAndNormalizeVendorApplication(payload.data);
  const documentIds = normalizeDocumentIds(payload.documentIds);

  await verifyLogoAssetIfProvided(normalizedData.logoAssetId);

  const ownedDocs = await getApplicantDocumentsForIds(userId, documentIds);
  validateVendorDocumentsForBusinessType(
    normalizedData.businessType,
    ownedDocs.map((d) => ({ documentType: d.documentType })),
  );

  const updated = await resubmitPlatformApplication({
    applicationId,
    applicantClerkUserId: userId,
    submittedData: normalizedData as unknown as Record<string, unknown>,
    documentIds,
  });

  revalidatePath("/account/applications/vendor");
  revalidatePath("/account");
  revalidatePath("/admin/approvals");
  revalidatePath("/super-admin/approvals");
  revalidatePath(`/admin/approvals/applications/${applicationId}`);
  revalidatePath(`/super-admin/approvals/applications/${applicationId}`);

  return {
    success: true,
    applicationId: updated.id,
    applicationReference: updated.application_reference,
    status: updated.status,
  };
};

export const withdrawVendorApplicationAction = async (
  applicationId: string,
  reason?: string,
) => {
  const { userId } = await auth();
  if (!userId) {
    throw new Error("Authentication required.");
  }

  if (!UUID_REGEX.test(applicationId)) {
    throw new Error("Invalid application ID.");
  }

  const updated = await withdrawPlatformApplication({
    applicationId,
    applicantClerkUserId: userId,
    reason,
  });

  revalidatePath("/become-a-partner/vendor");
  revalidatePath("/account/applications/vendor");
  revalidatePath("/account");
  revalidatePath("/admin/approvals");
  revalidatePath("/super-admin/approvals");

  return {
    success: true,
    status: updated.status,
  };
};
