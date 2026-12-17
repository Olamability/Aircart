import "server-only";

import { clerkClient } from "@clerk/nextjs/server";
import { writeClient } from "@/sanity/lib/writeClient";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { syncOperationalCapabilityToClerkMetadata } from "@/lib/capabilities";
import { getAdminApplicationDetail } from "./service";
import { notifyApplicantStatusChange } from "./notifications";
import type { VendorApplicationData } from "./types";

interface SanityVendorSnapshot {
  _id: string;
  status?: string;
  businessName?: string;
  slug?: { current?: string };
}

/**
 * Generates a unique vendor store slug and guards against concurrent slug collisions.
 */
async function generateRaceSafeVendorSlug(
  businessName: string,
  excludeVendorId?: string,
): Promise<string> {
  const rawSlug = businessName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

  const baseSlug =
    (rawSlug.length > 72 ? rawSlug.slice(0, 72).replace(/-+$/, "") : rawSlug) ||
    "vendor";

  const cleanExclude = excludeVendorId?.replace(/^drafts\./, "") || "";

  let candidate = baseSlug;
  for (let attempt = 0; attempt < 5; attempt++) {
    const existingCount = await writeClient.fetch<number>(
      `count(*[_type == "vendor" && slug.current == $candidate && !(_id in [$cleanExclude, "drafts." + $cleanExclude])])`,
      { candidate, cleanExclude },
    );

    if (existingCount === 0) {
      return candidate;
    }

    const suffix = crypto.randomUUID().slice(0, 6);
    candidate = `${baseSlug}-${suffix}`;
  }

  return `${baseSlug}-${crypto.randomUUID().slice(0, 8)}`;
}

async function resolveSlugCollisionIfNeeded(
  vendorId: string,
  slugCurrent: string,
): Promise<string> {
  const collisionCount = await writeClient.fetch<number>(
    `count(*[_type == "vendor" && slug.current == $slug && _id != $vendorId])`,
    { slug: slugCurrent, vendorId },
  );

  if (collisionCount === 0) {
    return slugCurrent;
  }

  const base = slugCurrent.slice(0, 72).replace(/-+$/, "") || "vendor";
  const uniqueSlug = `${base}-${crypto.randomUUID().slice(0, 6)}`;
  await writeClient
    .patch(vendorId)
    .set({ slug: { _type: "slug", current: uniqueSlug } })
    .commit();

  return uniqueSlug;
}

/**
 * Creates or safely links a Sanity vendor store record for an approved onboarding application.
 * Never overwrites an already-approved store's customized storefront data and prevents
 * duplicate Sanity vendor profiles using deterministic createIfNotExists per Clerk user ID.
 */
async function createOrLinkSanityVendorForApproval(params: {
  applicantClerkUserId: string;
  applicantEmail: string;
  linkedVendorSanityId: string | null;
  submittedData: VendorApplicationData;
  reviewerEmail: string;
  feedback?: string;
}): Promise<{
  vendorId: string;
  createdNew: boolean;
  previousStatus: string | null;
}> {
  const {
    applicantClerkUserId,
    applicantEmail,
    linkedVendorSanityId,
    submittedData,
    reviewerEmail,
    feedback,
  } = params;

  const existing = await writeClient.fetch<SanityVendorSnapshot | null>(
    `*[_type == "vendor" && (_id == $linkedId || clerkUserId == $clerkUserId)][0]{
      _id,
      status,
      businessName,
      slug
    }`,
    {
      linkedId: linkedVendorSanityId || "",
      clerkUserId: applicantClerkUserId,
    },
  );

  const now = new Date().toISOString();
  const historyEntry = {
    _type: "object",
    _key: crypto.randomUUID(),
    action: "approved",
    reason: feedback || "Approved via vendor onboarding application",
    reviewedBy: reviewerEmail,
    reviewedAt: now,
  };

  if (existing) {
    // Preserve customized storefront data when vendor store is already approved
    if (existing.status === "approved") {
      return {
        vendorId: existing._id,
        createdNew: false,
        previousStatus: "approved",
      };
    }

    await writeClient
      .patch(existing._id)
      .set({
        status: "approved",
        reviewedBy: reviewerEmail,
        reviewedAt: now,
        rejectionReason: "",
        reviewerNote: "",
        updatedAt: now,
      })
      .setIfMissing({ approvalHistory: [] })
      .append("approvalHistory", [historyEntry])
      .commit();

    return {
      vendorId: existing._id,
      createdNew: false,
      previousStatus: existing.status || "pending",
    };
  }

  // Deterministic document ID prevents concurrent duplicate store creation for the same user
  const safeUserIdSuffix = applicantClerkUserId.replace(/[^a-zA-Z0-9_-]/g, "_");
  const deterministicVendorId = `vendor-${safeUserIdSuffix}`;
  const slugCurrent = await generateRaceSafeVendorSlug(
    submittedData.businessName,
    deterministicVendorId,
  );

  const logoRef = submittedData.logoAssetId
    ? {
        _type: "image" as const,
        asset: {
          _type: "reference" as const,
          _ref: submittedData.logoAssetId,
        },
      }
    : undefined;

  await writeClient.createIfNotExists({
    _id: deterministicVendorId,
    _type: "vendor",
    businessName: submittedData.businessName,
    slug: { _type: "slug", current: slugCurrent },
    ...(logoRef ? { logo: logoRef } : {}),
    description: submittedData.description,
    email: applicantEmail || submittedData.storeEmail,
    storeEmail: submittedData.storeEmail,
    phone: submittedData.phone,
    storeCategory: submittedData.storeCategory,
    storeSubcategory: submittedData.storeSubcategory || "",
    storeAddress: submittedData.storeAddress,
    storeCity: submittedData.storeCity,
    storeState: submittedData.storeState,
    storeLga: submittedData.storeLga || "",
    registeredBusinessName: submittedData.registeredBusinessName || "",
    businessType: submittedData.businessType,
    cacRegistrationNumber: submittedData.cacRegistrationNumber || "",
    taxIdentificationNumber: submittedData.taxIdentificationNumber || "",
    registeredBusinessAddress: submittedData.registeredBusinessAddress || "",
    registeredBusinessCity: submittedData.registeredBusinessCity || "",
    registeredBusinessState: submittedData.registeredBusinessState || "",
    registeredBusinessLga: submittedData.registeredBusinessLga || "",
    clerkUserId: applicantClerkUserId,
    status: "approved",
    rejectionReason: "",
    reviewerNote: "",
    reviewedBy: reviewerEmail,
    reviewedAt: now,
    approvalHistory: [historyEntry],
    createdAt: now,
    updatedAt: now,
  });

  await resolveSlugCollisionIfNeeded(deterministicVendorId, slugCurrent);

  return {
    vendorId: deterministicVendorId,
    createdNew: true,
    previousStatus: null,
  };
}

/**
 * Executes the end-to-end vendor onboarding approval workflow:
 * 1. Validates reviewer permission and strict self-approval guard.
 * 2. Safely creates or links the Sanity vendor store record (idempotent & slug-safe).
 * 3. Atomically marks the Supabase application approved & grants active `vendor` operational capability.
 *    Compensates/rolls back the newly created Sanity vendor if Supabase approval fails.
 * 4. Syncs the independent `vendor` operational capability to Clerk publicMetadata without
 *    modifying the applicant's primary platform role.
 */
export async function approveVendorApplicationEndToEnd(params: {
  applicationId: string;
  reviewerUserId: string;
  reviewerEmail: string;
  reviewerActorType: "admin" | "super_admin";
  applicantFeedback?: string;
  internalNotes?: string;
  requestId?: string;
}) {
  const application = await getAdminApplicationDetail<VendorApplicationData>(
    params.applicationId,
  );

  if (!application) {
    throw new Error("Vendor application not found.");
  }

  if (application.applicationType !== "vendor") {
    throw new Error("Application type mismatch: expected vendor application.");
  }

  // Strictly block self-approval even when reviewer holds super_admin authority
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

  // Look up applicant email from Clerk as authoritative fallback for Sanity vendor doc
  const clerk = await clerkClient();
  const applicantUser = await clerk.users.getUser(
    application.applicantClerkUserId,
  );
  const applicantAccountEmail =
    applicantUser.emailAddresses?.[0]?.emailAddress ||
    application.submittedData.storeEmail ||
    "";

  // Step 1: Create or link Sanity vendor store safely
  const sanityResult = await createOrLinkSanityVendorForApproval({
    applicantClerkUserId: application.applicantClerkUserId,
    applicantEmail: applicantAccountEmail,
    linkedVendorSanityId: application.linkedVendorSanityId,
    submittedData: application.submittedData,
    reviewerEmail: params.reviewerEmail,
    feedback: params.applicantFeedback,
  });

  // Step 2: Transactionally approve application & grant active `vendor` capability in Supabase
  const { data: rpcData, error: rpcError } = await supabaseAdmin.rpc(
    "approve_platform_application_and_grant_capability",
    {
      p_application_id: application.id,
      p_actor_clerk_user_id: params.reviewerUserId,
      p_actor_email: params.reviewerEmail,
      p_actor_type: params.reviewerActorType,
      p_linked_vendor_sanity_id: sanityResult.vendorId,
      p_applicant_feedback: params.applicantFeedback ?? null,
      p_internal_notes: params.internalNotes ?? null,
      p_request_id: params.requestId ?? null,
    },
  );

  if (rpcError) {
    // Compensating rollback so Sanity does not hold an active store while DB approval failed
    if (sanityResult.createdNew) {
      await writeClient
        .delete(sanityResult.vendorId)
        .catch((rollbackErr) =>
          console.error(
            "Failed compensating Sanity vendor delete:",
            rollbackErr,
          ),
        );
    } else if (
      sanityResult.previousStatus &&
      sanityResult.previousStatus !== "approved"
    ) {
      await writeClient
        .patch(sanityResult.vendorId)
        .set({ status: sanityResult.previousStatus })
        .commit()
        .catch((rollbackErr) =>
          console.error(
            "Failed compensating Sanity vendor revert:",
            rollbackErr,
          ),
        );
    }

    throw new Error(
      `Approval failed during capability persistence: ${rpcError.message}`,
    );
  }

  // Step 3: Mark attached documents as verified on initial approval
  if (application.status !== "approved") {
    await supabaseAdmin
      .from("platform_application_documents")
      .update({ document_status: "verified" })
      .eq("application_id", application.id)
      .eq("document_status", "uploaded");
  }

  // Step 4: Sync independent `vendor` operational capability to Clerk publicMetadata
  // Retry briefly; does not touch `publicMetadata.role`.
  let clerkSynced = false;
  let lastClerkErr: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      await syncOperationalCapabilityToClerkMetadata(
        application.applicantClerkUserId,
        "vendor",
        true,
        {
          action: "VENDOR_CAPABILITY_GRANTED",
          performedBy: params.reviewerEmail,
          details: `Approved vendor application ${application.applicationReference} (Store ID: ${sanityResult.vendorId})`,
        },
      );
      clerkSynced = true;
      break;
    } catch (err) {
      lastClerkErr = err;
      await new Promise((r) => setTimeout(r, 250 * (attempt + 1)));
    }
  }

  if (!clerkSynced) {
    console.error(
      "Application approved in Supabase and Sanity, but Clerk capability metadata synchronization failed. Supabase remains authoritative; reconciliation is required.",
      {
        applicationId: application.id,
        applicantClerkUserId: application.applicantClerkUserId,
        error:
          lastClerkErr instanceof Error
            ? lastClerkErr.message
            : "Unknown Clerk synchronization error",
      },
    );
  }

  const resultPayload = (rpcData || {}) as {
    idempotent_replay?: boolean;
  };

  if (!resultPayload.idempotent_replay) {
    await notifyApplicantStatusChange({
      applicationId: application.id,
      applicationReference: application.applicationReference,
      applicationType: "vendor",
      applicantClerkUserId: application.applicantClerkUserId,
      status: "approved",
      applicantFeedback: params.applicantFeedback,
    });
  }

  return {
    success: true,
    vendorId: sanityResult.vendorId,
    applicationId: application.id,
    idempotentReplay: Boolean(resultPayload.idempotent_replay),
    clerkSynced,
  };
}
