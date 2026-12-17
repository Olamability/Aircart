import "server-only";

import { supabaseAdmin } from "@/lib/supabase/admin";
import { notifyApplicantStatusChange } from "./notifications";
import type {
  AdminApplicationDetailDTO,
  AdminApplicationListItem,
  AdminAuditTimelineItem,
  ApplicantApplicationDTO,
  ApplicantAuditTimelineItem,
  ApplicationDocumentDTO,
  ApplicationStatus,
  ApplicationType,
  LogisticsVehicleType,
} from "./types";
import { LOGISTICS_VEHICLE_TYPES } from "./types";

interface DbApplicationRow {
  id: string;
  application_reference: string;
  applicant_clerk_user_id: string;
  application_type: ApplicationType;
  status: ApplicationStatus;
  submitted_data: Record<string, unknown>;
  submission_count: number;
  submitted_at: string | null;
  resubmitted_at: string | null;
  reviewed_by_clerk_user_id: string | null;
  reviewed_by_email: string | null;
  reviewed_at: string | null;
  approved_at: string | null;
  rejected_at: string | null;
  withdrawn_at: string | null;
  applicant_feedback: string | null;
  internal_notes: string | null;
  linked_vendor_sanity_id: string | null;
  created_at: string;
  updated_at: string;
}

interface DbDocumentRow {
  id: string;
  application_id: string | null;
  document_type: string;
  original_filename: string;
  mime_type: string;
  file_size_bytes: number;
  document_status: ApplicationDocumentDTO["documentStatus"];
  review_note: string | null;
  created_at: string;
}

interface DbAuditRow {
  id: string;
  action: string;
  actor_clerk_user_id: string | null;
  actor_type: string;
  previous_state: string | null;
  new_state: string | null;
  metadata: Record<string, unknown> | null;
  request_id: string | null;
  created_at: string;
}

function mapDocumentRow(row: DbDocumentRow): ApplicationDocumentDTO {
  return {
    id: row.id,
    applicationId: row.application_id,
    documentType: row.document_type,
    originalFilename: row.original_filename,
    mimeType: row.mime_type,
    fileSizeBytes: Number(row.file_size_bytes),
    documentStatus: row.document_status,
    reviewNote: row.review_note,
    createdAt: row.created_at,
  };
}

async function dispatchApplicationNotificationSafely(
  event: Parameters<typeof notifyApplicantStatusChange>[0],
): Promise<void> {
  try {
    await notifyApplicantStatusChange(event);
  } catch (error) {
    console.error("Application notification dispatch failed:", {
      applicationId: event.applicationId,
      applicationType: event.applicationType,
      status: event.status,
      error:
        error instanceof Error ? error.message : "Unknown notification error",
    });
  }
}

function generateApplicationReference(type: ApplicationType): string {
  const prefixMap: Record<ApplicationType, string> = {
    vendor: "VEN",
    driver: "DRV",
    rider: "RDR",
  };
  const datePart = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  const randomPart = crypto
    .randomUUID()
    .replace(/-/g, "")
    .slice(0, 8)
    .toUpperCase();
  return `APP-${prefixMap[type]}-${datePart}-${randomPart}`;
}

function isMissingRelationError(error: { code?: string } | null): boolean {
  return error?.code === "42P01" || error?.code === "PGRST205";
}

export async function getApplicantLatestApplication<
  TData = Record<string, unknown>,
>(
  applicantClerkUserId: string,
  applicationType: ApplicationType,
): Promise<ApplicantApplicationDTO<TData> | null> {
  if (!applicantClerkUserId?.trim()) return null;

  const { data: app, error } = await supabaseAdmin
    .from("platform_applications")
    .select(
      "id, application_reference, applicant_clerk_user_id, application_type, status, submitted_data, submission_count, submitted_at, resubmitted_at, reviewed_at, approved_at, rejected_at, withdrawn_at, applicant_feedback, linked_vendor_sanity_id, created_at, updated_at",
    )
    .eq("applicant_clerk_user_id", applicantClerkUserId)
    .eq("application_type", applicationType)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle<
      Omit<
        DbApplicationRow,
        "internal_notes" | "reviewed_by_clerk_user_id" | "reviewed_by_email"
      >
    >();

  if (error) {
    if (isMissingRelationError(error)) {
      return null;
    }
    console.error("Error fetching applicant application:", error);
    throw new Error("Unable to load application status.");
  }

  if (!app) return null;

  const [docsRes, logsRes] = await Promise.all([
    supabaseAdmin
      .from("platform_application_documents")
      .select(
        "id, application_id, document_type, original_filename, mime_type, file_size_bytes, document_status, review_note, created_at",
      )
      .eq("application_id", app.id)
      .eq("applicant_clerk_user_id", applicantClerkUserId)
      .neq("document_status", "superseded")
      .order("created_at", { ascending: true }),
    supabaseAdmin
      .from("platform_application_audit_logs")
      .select(
        "id, action, actor_type, previous_state, new_state, metadata, created_at",
      )
      .eq("application_id", app.id)
      .neq("action", "INTERNAL_NOTES_UPDATED")
      .order("created_at", { ascending: false }),
  ]);

  const documents = (docsRes.data || []).map((d) =>
    mapDocumentRow(d as DbDocumentRow),
  );

  // Strictly omit internal notes & admin identity details from applicant-visible timeline
  const timeline: ApplicantAuditTimelineItem[] = (logsRes.data || []).map(
    (log) => {
      const meta = (log.metadata || {}) as Record<string, unknown>;
      return {
        id: log.id,
        action: log.action,
        actorType: log.actor_type,
        previousState: log.previous_state,
        newState: log.new_state,
        applicantFeedback:
          typeof meta.applicant_feedback === "string"
            ? meta.applicant_feedback
            : null,
        createdAt: log.created_at,
      };
    },
  );

  return {
    id: app.id,
    applicationReference: app.application_reference,
    applicationType: app.application_type,
    status: app.status,
    submittedData: app.submitted_data as TData,
    submissionCount: app.submission_count,
    submittedAt: app.submitted_at,
    resubmittedAt: app.resubmitted_at,
    reviewedAt: app.reviewed_at,
    approvedAt: app.approved_at,
    rejectedAt: app.rejected_at,
    withdrawnAt: app.withdrawn_at,
    applicantFeedback: app.applicant_feedback,
    linkedVendorSanityId: app.linked_vendor_sanity_id,
    documents,
    timeline,
    createdAt: app.created_at,
    updatedAt: app.updated_at,
  };
}

export async function getApplicantDocumentsForIds(
  applicantClerkUserId: string,
  documentIds: string[],
): Promise<ApplicationDocumentDTO[]> {
  if (!documentIds.length) return [];

  const { data, error } = await supabaseAdmin
    .from("platform_application_documents")
    .select(
      "id, application_id, applicant_clerk_user_id, document_type, original_filename, mime_type, file_size_bytes, document_status, review_note, created_at",
    )
    .in("id", documentIds)
    .eq("applicant_clerk_user_id", applicantClerkUserId);

  if (error) {
    throw new Error("Unable to verify supporting documents.");
  }

  if (!data || data.length !== documentIds.length) {
    throw new Error(
      "One or more uploaded documents are missing or do not belong to your account.",
    );
  }

  return data.map((row) => mapDocumentRow(row as DbDocumentRow));
}

export async function submitPlatformApplication(params: {
  applicantClerkUserId: string;
  applicationType: ApplicationType;
  submittedData: Record<string, unknown>;
  documentIds: string[];
  requestId?: string;
}): Promise<DbApplicationRow> {
  const reference = generateApplicationReference(params.applicationType);

  const { data, error } = await supabaseAdmin.rpc(
    "submit_platform_application",
    {
      p_applicant_clerk_user_id: params.applicantClerkUserId,
      p_application_type: params.applicationType,
      p_application_reference: reference,
      p_submitted_data: params.submittedData,
      p_document_ids: params.documentIds,
      p_request_id: params.requestId ?? null,
    },
  );

  if (error) {
    if (error.code === "23505") {
      const message =
        params.applicationType === "vendor"
          ? "You already have an active vendor application or approved vendor capability on this account."
          : params.applicationType === "driver"
            ? "You already have an active driver application or approved driver capability on this account."
            : "You already have an active dispatch rider application or approved rider capability on this account.";
      throw new Error(message);
    }
    throw new Error(error.message || "Failed to submit application.");
  }

  const app = data as DbApplicationRow;

  await dispatchApplicationNotificationSafely({
    applicationId: app.id,
    applicationReference: app.application_reference,
    applicationType: app.application_type,
    applicantClerkUserId: app.applicant_clerk_user_id,
    status: app.status,
  });

  return app;
}

export async function resubmitPlatformApplication(params: {
  applicationId: string;
  applicantClerkUserId: string;
  submittedData: Record<string, unknown>;
  documentIds: string[];
  requestId?: string;
}): Promise<DbApplicationRow> {
  const { data, error } = await supabaseAdmin.rpc(
    "resubmit_platform_application",
    {
      p_application_id: params.applicationId,
      p_applicant_clerk_user_id: params.applicantClerkUserId,
      p_submitted_data: params.submittedData,
      p_document_ids: params.documentIds,
      p_request_id: params.requestId ?? null,
    },
  );

  if (error) {
    throw new Error(error.message || "Failed to resubmit application.");
  }

  const app = data as DbApplicationRow;

  await dispatchApplicationNotificationSafely({
    applicationId: app.id,
    applicationReference: app.application_reference,
    applicationType: app.application_type,
    applicantClerkUserId: app.applicant_clerk_user_id,
    status: app.status,
  });

  return app;
}

export async function withdrawPlatformApplication(params: {
  applicationId: string;
  applicantClerkUserId: string;
  reason?: string;
  requestId?: string;
}): Promise<DbApplicationRow> {
  const { data, error } = await supabaseAdmin.rpc(
    "withdraw_platform_application",
    {
      p_application_id: params.applicationId,
      p_applicant_clerk_user_id: params.applicantClerkUserId,
      p_reason: params.reason ?? null,
      p_request_id: params.requestId ?? null,
    },
  );

  if (error) {
    throw new Error(error.message || "Failed to withdraw application.");
  }

  return data as DbApplicationRow;
}

export interface AdminApplicationsFilterOptions {
  applicationType?: ApplicationType | "logistics";
  status?: string;
  query?: string;
  page?: number;
  limit?: number;
}

export async function getAdminApplicationsList(
  options: AdminApplicationsFilterOptions = {},
): Promise<{
  items: AdminApplicationListItem[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  counts: {
    total: number;
    needsReview: number;
    changesRequested: number;
    approved: number;
    rejected: number;
  };
  migrationPending?: boolean;
}> {
  const {
    applicationType = "vendor",
    status,
    query,
    page = 1,
    limit = 15,
  } = options;

  const applicationTypes =
    applicationType === "logistics" ? ["driver", "rider"] : [applicationType];
  const safePage = Math.max(1, page);
  const safeLimit = Math.min(50, Math.max(5, limit));
  const from = (safePage - 1) * safeLimit;
  const to = from + safeLimit - 1;

  let listQuery = supabaseAdmin
    .from("platform_applications")
    .select(
      "id, application_reference, applicant_clerk_user_id, application_type, status, submitted_data, submission_count, submitted_at, reviewed_at, reviewed_by_email, linked_vendor_sanity_id, created_at, updated_at",
      { count: "exact" },
    )
    .in("application_type", applicationTypes);

  if (status && status !== "all") {
    if (status === "needs_review") {
      listQuery = listQuery.in("status", [
        "submitted",
        "under_review",
        "resubmitted",
      ]);
    } else {
      listQuery = listQuery.eq("status", status);
    }
  }

  if (query && query.trim()) {
    const q = query.trim().replace(/[,%()]/g, "");
    listQuery = listQuery.or(
      applicationType === "logistics"
        ? `application_reference.ilike.%${q}%,submitted_data->>firstName.ilike.%${q}%,submitted_data->>lastName.ilike.%${q}%,submitted_data->>email.ilike.%${q}%,submitted_data->>phone.ilike.%${q}%`
        : `application_reference.ilike.%${q}%,submitted_data->>businessName.ilike.%${q}%,submitted_data->>storeEmail.ilike.%${q}%`,
    );
  }

  const [
    listRes,
    totalRes,
    needsReviewRes,
    changesRes,
    approvedRes,
    rejectedRes,
  ] = await Promise.all([
    listQuery.order("updated_at", { ascending: false }).range(from, to),
    supabaseAdmin
      .from("platform_applications")
      .select("id", { count: "exact", head: true })
      .in("application_type", applicationTypes),
    supabaseAdmin
      .from("platform_applications")
      .select("id", { count: "exact", head: true })
      .in("application_type", applicationTypes)
      .in("status", ["submitted", "under_review", "resubmitted"]),
    supabaseAdmin
      .from("platform_applications")
      .select("id", { count: "exact", head: true })
      .in("application_type", applicationTypes)
      .eq("status", "changes_requested"),
    supabaseAdmin
      .from("platform_applications")
      .select("id", { count: "exact", head: true })
      .in("application_type", applicationTypes)
      .eq("status", "approved"),
    supabaseAdmin
      .from("platform_applications")
      .select("id", { count: "exact", head: true })
      .in("application_type", applicationTypes)
      .eq("status", "rejected"),
  ]);

  if (listRes.error) {
    if (isMissingRelationError(listRes.error)) {
      return {
        items: [],
        total: 0,
        page: safePage,
        limit: safeLimit,
        totalPages: 0,
        counts: {
          total: 0,
          needsReview: 0,
          changesRequested: 0,
          approved: 0,
          rejected: 0,
        },
        migrationPending: true,
      };
    }
    throw new Error("Failed to fetch platform applications.");
  }

  const items: AdminApplicationListItem[] = (listRes.data || []).map((row) => {
    const submitted = (row.submitted_data || {}) as Record<string, unknown>;
    return {
      id: row.id,
      applicationReference: row.application_reference,
      applicantClerkUserId: row.applicant_clerk_user_id,
      applicationType: row.application_type,
      status: row.status,
      businessName:
        typeof submitted.businessName === "string"
          ? submitted.businessName
          : "Unnamed Business",
      applicantEmail:
        typeof submitted.email === "string"
          ? submitted.email
          : typeof submitted.storeEmail === "string"
            ? submitted.storeEmail
            : "",
      businessType:
        typeof submitted.businessType === "string"
          ? submitted.businessType
          : "other",
      applicantName:
        [submitted.firstName, submitted.lastName]
          .filter(
            (part): part is string =>
              typeof part === "string" && Boolean(part.trim()),
          )
          .join(" ") || "Unknown Applicant",
      applicantPhone:
        typeof submitted.phone === "string" ? submitted.phone : "",
      vehicleType:
        typeof submitted.vehicleType === "string" &&
        LOGISTICS_VEHICLE_TYPES.includes(
          submitted.vehicleType as LogisticsVehicleType,
        )
          ? (submitted.vehicleType as LogisticsVehicleType)
          : null,
      submissionCount: row.submission_count,
      submittedAt: row.submitted_at,
      reviewedAt: row.reviewed_at,
      reviewedByEmail: row.reviewed_by_email,
      linkedVendorSanityId: row.linked_vendor_sanity_id,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  });

  const total = listRes.count || 0;

  return {
    items,
    total,
    page: safePage,
    limit: safeLimit,
    totalPages: Math.ceil(total / safeLimit),
    counts: {
      total: totalRes.count || 0,
      needsReview: needsReviewRes.count || 0,
      changesRequested: changesRes.count || 0,
      approved: approvedRes.count || 0,
      rejected: rejectedRes.count || 0,
    },
  };
}

export async function getAdminApplicationDetail<
  TData = Record<string, unknown>,
>(applicationId: string): Promise<AdminApplicationDetailDTO<TData> | null> {
  if (!applicationId?.trim()) return null;

  const { data: app, error } = await supabaseAdmin
    .from("platform_applications")
    .select("*")
    .eq("id", applicationId)
    .maybeSingle<DbApplicationRow>();

  if (error) {
    if (isMissingRelationError(error)) return null;
    console.error("Failed to fetch admin application detail:", error);
    return null;
  }

  if (!app) return null;

  const [docsRes, logsRes] = await Promise.all([
    supabaseAdmin
      .from("platform_application_documents")
      .select(
        "id, application_id, document_type, original_filename, mime_type, file_size_bytes, document_status, review_note, created_at",
      )
      .eq("application_id", app.id)
      .order("created_at", { ascending: false }),
    supabaseAdmin
      .from("platform_application_audit_logs")
      .select("*")
      .eq("application_id", app.id)
      .order("created_at", { ascending: false }),
  ]);

  if (docsRes.error || logsRes.error) {
    console.error("Failed to fetch application review records.");
    throw new Error("Application review records are temporarily unavailable.");
  }

  const documents = (docsRes.data || []).map((d) =>
    mapDocumentRow(d as DbDocumentRow),
  );
  const auditLogs: AdminAuditTimelineItem[] = (logsRes.data || []).map((l) => {
    const row = l as DbAuditRow;
    return {
      id: row.id,
      action: row.action,
      actorClerkUserId: row.actor_clerk_user_id,
      actorType: row.actor_type,
      previousState: row.previous_state,
      newState: row.new_state,
      metadata: row.metadata || {},
      requestId: row.request_id,
      createdAt: row.created_at,
    };
  });

  return {
    id: app.id,
    applicationReference: app.application_reference,
    applicantClerkUserId: app.applicant_clerk_user_id,
    applicationType: app.application_type,
    status: app.status,
    submittedData: app.submitted_data as TData,
    submissionCount: app.submission_count,
    submittedAt: app.submitted_at,
    resubmittedAt: app.resubmitted_at,
    reviewedByClerkUserId: app.reviewed_by_clerk_user_id,
    reviewedByEmail: app.reviewed_by_email,
    reviewedAt: app.reviewed_at,
    approvedAt: app.approved_at,
    rejectedAt: app.rejected_at,
    withdrawnAt: app.withdrawn_at,
    applicantFeedback: app.applicant_feedback,
    internalNotes: app.internal_notes,
    linkedVendorSanityId: app.linked_vendor_sanity_id,
    documents,
    auditLogs,
    createdAt: app.created_at,
    updatedAt: app.updated_at,
  };
}

export async function getLinkedApplicationIdForVendor(
  vendorSanityId: string,
): Promise<{
  id: string;
  applicationReference: string;
  status: string;
} | null> {
  if (!vendorSanityId?.trim()) return null;

  const { data, error } = await supabaseAdmin
    .from("platform_applications")
    .select("id, application_reference, status")
    .eq("linked_vendor_sanity_id", vendorSanityId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error || !data) return null;

  return {
    id: data.id,
    applicationReference: data.application_reference,
    status: data.status,
  };
}

export async function transitionApplicationReview(params: {
  applicationId: string;
  actorClerkUserId: string;
  actorEmail: string;
  actorType: "admin" | "super_admin";
  action:
    "start_review" | "request_changes" | "reject" | "update_internal_notes";
  applicantFeedback?: string;
  internalNotes?: string;
  requestId?: string;
}): Promise<DbApplicationRow> {
  const { data, error } = await supabaseAdmin.rpc(
    "transition_platform_application_review",
    {
      p_application_id: params.applicationId,
      p_actor_clerk_user_id: params.actorClerkUserId,
      p_actor_email: params.actorEmail,
      p_actor_type: params.actorType,
      p_action: params.action,
      p_applicant_feedback: params.applicantFeedback ?? null,
      p_internal_notes: params.internalNotes ?? null,
      p_request_id: params.requestId ?? null,
    },
  );

  if (error) {
    throw new Error(
      error.message || "Failed to execute application review action.",
    );
  }

  const app = data as DbApplicationRow;

  if (params.action !== "update_internal_notes") {
    await dispatchApplicationNotificationSafely({
      applicationId: app.id,
      applicationReference: app.application_reference,
      applicationType: app.application_type,
      applicantClerkUserId: app.applicant_clerk_user_id,
      status: app.status,
      applicantFeedback: app.applicant_feedback,
    });
  }

  return app;
}
