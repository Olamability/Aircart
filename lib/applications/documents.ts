import "server-only";

import path from "node:path";
import { supabaseAdmin } from "@/lib/supabase/admin";
import type { ApplicationDocumentDTO, ApplicationType } from "./types";

export const APPLICATION_DOCUMENTS_BUCKET = "platform-application-documents";
export const MAX_APPLICATION_DOCUMENT_BYTES = 10 * 1024 * 1024; // 10MB
export const SIGNED_URL_EXPIRY_SECONDS = 120; // Short-lived 2-minute view URL

const ALLOWED_MIME_EXTENSIONS: Record<string, string[]> = {
  "application/pdf": [".pdf"],
  "image/jpeg": [".jpg", ".jpeg"],
  "image/png": [".png"],
  "image/webp": [".webp"],
};

const SAFE_EXTENSION_FOR_MIME: Record<string, string> = {
  "application/pdf": "pdf",
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

function matchesMagicBytes(buffer: Buffer, mimeType: string): boolean {
  if (buffer.length < 12) return false;

  if (mimeType === "application/pdf") {
    return (
      buffer[0] === 0x25 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x44 &&
      buffer[3] === 0x46 &&
      buffer[4] === 0x2d
    );
  }

  if (mimeType === "image/jpeg") {
    return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  }

  if (mimeType === "image/png") {
    return (
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47 &&
      buffer[4] === 0x0d &&
      buffer[5] === 0x0a &&
      buffer[6] === 0x1a &&
      buffer[7] === 0x0a
    );
  }

  if (mimeType === "image/webp") {
    return (
      buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
      buffer.subarray(8, 12).toString("ascii") === "WEBP"
    );
  }

  return false;
}

function sanitizeOriginalFilename(rawName: string): string {
  const base = path.basename(rawName || "document").replace(/[\r\n\0]/g, "");
  const cleaned = base.replace(/[^a-zA-Z0-9._-\s]/g, "_").trim();
  if (!cleaned) return "document";
  return cleaned.slice(0, 200);
}

function isSafeStoragePath(storagePath: string): boolean {
  if (
    !storagePath ||
    storagePath.includes("..") ||
    storagePath.startsWith("/")
  ) {
    return false;
  }
  return /^(vendor|driver|rider)\/[a-zA-Z0-9_-]+\/[a-f0-9-]{36}\.(pdf|jpg|png|webp)$/.test(
    storagePath,
  );
}

export interface DocumentUploadParams {
  userId: string;
  applicationType: ApplicationType;
  documentType: string;
  file: File;
}

/**
 * Validates file signature, extension, and size, uploads to Supabase private bucket
 * with an unpredictable UUID storage path, and records a staged metadata row
 * bound strictly to the authenticated applicant.
 */
export async function uploadPrivateApplicationDocument(
  params: DocumentUploadParams,
): Promise<ApplicationDocumentDTO> {
  const { userId, applicationType, documentType, file } = params;

  if (!userId?.trim()) {
    throw new Error("Authentication required.");
  }

  if (!file || file.size <= 0) {
    throw new Error("A non-empty file is required.");
  }

  if (file.size > MAX_APPLICATION_DOCUMENT_BYTES) {
    throw new Error("Document size cannot exceed 10MB.");
  }

  const mimeType = file.type.toLowerCase();
  const allowedExts = ALLOWED_MIME_EXTENSIONS[mimeType];
  if (!allowedExts) {
    throw new Error(
      "Unsupported file format. Only PDF, JPG, PNG, and WEBP files are accepted.",
    );
  }

  const sanitizedName = sanitizeOriginalFilename(file.name);
  const ext = path.extname(sanitizedName).toLowerCase();
  if (!allowedExts.includes(ext)) {
    throw new Error(
      `File extension "${ext || "none"}" does not match declared file type (${mimeType}).`,
    );
  }

  const arrayBuffer = await file.arrayBuffer();
  const buffer = Buffer.from(arrayBuffer);

  if (!matchesMagicBytes(buffer, mimeType)) {
    throw new Error(
      "File content does not match its declared PDF/image signature.",
    );
  }

  const safeExt = SAFE_EXTENSION_FOR_MIME[mimeType];
  const objectUuid = crypto.randomUUID();
  const cleanUserId = userId.replace(/[^a-zA-Z0-9_-]/g, "_");
  const storagePath = `${applicationType}/${cleanUserId}/${objectUuid}.${safeExt}`;

  if (!isSafeStoragePath(storagePath)) {
    throw new Error("Generated storage path failed safety validation.");
  }

  const uploadResult = await supabaseAdmin.storage
    .from(APPLICATION_DOCUMENTS_BUCKET)
    .upload(storagePath, buffer, {
      contentType: mimeType,
      upsert: false,
    });

  if (uploadResult.error) {
    console.error(
      "Supabase private storage upload failed:",
      uploadResult.error,
    );
    throw new Error("Failed to store verification document securely.");
  }

  // Persist DB metadata; clean up storage object if DB insert fails so no orphans linger.
  const { data: docRow, error: insertError } = await supabaseAdmin
    .from("platform_application_documents")
    .insert({
      application_id: null,
      applicant_clerk_user_id: userId,
      uploaded_by_clerk_user_id: userId,
      application_type: applicationType,
      document_type: documentType,
      storage_bucket: APPLICATION_DOCUMENTS_BUCKET,
      storage_path: storagePath,
      original_filename: sanitizedName,
      mime_type: mimeType,
      file_size_bytes: file.size,
      document_status: "staged",
    })
    .select(
      "id, application_id, document_type, original_filename, mime_type, file_size_bytes, document_status, review_note, created_at",
    )
    .single();

  if (insertError || !docRow) {
    await supabaseAdmin.storage
      .from(APPLICATION_DOCUMENTS_BUCKET)
      .remove([storagePath])
      .catch((cleanupErr) =>
        console.error("Failed orphan cleanup after DB error:", cleanupErr),
      );
    throw new Error(
      insertError?.message ||
        "Failed to record uploaded verification document.",
    );
  }

  return {
    id: docRow.id,
    applicationId: docRow.application_id,
    documentType: docRow.document_type,
    originalFilename: docRow.original_filename,
    mimeType: docRow.mime_type,
    fileSizeBytes: Number(docRow.file_size_bytes),
    documentStatus: docRow.document_status,
    reviewNote: docRow.review_note,
    createdAt: docRow.created_at,
  };
}

/**
 * Generates a short-lived signed URL for viewing a private document after
 * ownership or reviewer authorization has been verified by the caller.
 */
export async function createPrivateDocumentSignedUrl(
  documentId: string,
  requesterUserId: string,
  canReviewAnyApplication: boolean,
): Promise<{
  url: string;
  expiresIn: number;
  filename: string;
  mimeType: string;
}> {
  const { data: doc, error } = await supabaseAdmin
    .from("platform_application_documents")
    .select(
      "id, applicant_clerk_user_id, application_id, document_status, storage_bucket, storage_path, original_filename, mime_type",
    )
    .eq("id", documentId)
    .maybeSingle();

  if (error || !doc) {
    throw new Error("Document not found.");
  }

  const isOwner = doc.applicant_clerk_user_id === requesterUserId;
  if (
    !isOwner &&
    (!canReviewAnyApplication ||
      doc.application_id === null ||
      doc.document_status === "staged")
  ) {
    throw new Error("Unauthorized document access.");
  }

  if (!isSafeStoragePath(doc.storage_path)) {
    throw new Error("Invalid document storage reference.");
  }

  const signed = await supabaseAdmin.storage
    .from(doc.storage_bucket)
    .createSignedUrl(doc.storage_path, SIGNED_URL_EXPIRY_SECONDS);

  if (signed.error || !signed.data?.signedUrl) {
    throw new Error("Unable to generate secure document preview URL.");
  }

  return {
    url: signed.data.signedUrl,
    expiresIn: SIGNED_URL_EXPIRY_SECONDS,
    filename: doc.original_filename,
    mimeType: doc.mime_type,
  };
}

/**
 * Deletes an unattached (staged) upload owned by the authenticated user.
 */
export async function deleteStagedApplicationDocument(
  documentId: string,
  requesterUserId: string,
): Promise<void> {
  const { data: doc, error } = await supabaseAdmin
    .from("platform_application_documents")
    .select(
      "id, applicant_clerk_user_id, application_id, document_status, storage_bucket, storage_path",
    )
    .eq("id", documentId)
    .maybeSingle();

  if (error || !doc) {
    throw new Error("Document not found.");
  }

  if (doc.applicant_clerk_user_id !== requesterUserId) {
    throw new Error("Unauthorized document access.");
  }

  if (doc.application_id !== null || doc.document_status !== "staged") {
    throw new Error("Submitted documents cannot be deleted directly.");
  }

  const { data: deletedDocument, error: deleteRowError } = await supabaseAdmin
    .from("platform_application_documents")
    .delete()
    .eq("id", doc.id)
    .eq("applicant_clerk_user_id", requesterUserId)
    .is("application_id", null)
    .eq("document_status", "staged")
    .select("id")
    .maybeSingle();

  if (deleteRowError || !deletedDocument) {
    throw new Error("Document is no longer available for deletion.");
  }

  await supabaseAdmin.storage
    .from(doc.storage_bucket)
    .remove([doc.storage_path])
    .catch((err) =>
      console.warn("Non-fatal storage object removal warning:", err),
    );
}
