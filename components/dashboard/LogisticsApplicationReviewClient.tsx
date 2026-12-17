"use client";

import React, { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { toast } from "react-hot-toast";
import {
  CheckCircle2,
  ExternalLink,
  FileText,
  History,
  Loader2,
  Lock,
  MapPin,
  MessageSquare,
  Play,
  Save,
  ShieldCheck,
  User,
  XCircle,
} from "lucide-react";
import StatusBadge from "@/components/dashboard/StatusBadge";
import {
  approveLogisticsApplicationAction,
  rejectApplicationAction,
  requestApplicationChangesAction,
  saveApplicationInternalNotesAction,
  startApplicationReviewAction,
} from "@/actions/adminApplicationActions";
import type {
  AdminApplicationDetailDTO,
  LogisticsApplicationData,
} from "@/lib/applications/types";

interface Props {
  application: AdminApplicationDetailDTO<LogisticsApplicationData>;
  reviewerClerkUserId: string;
  applicantProfileHref?: string;
}

function Detail({ label, value }: { label: string; value: unknown }) {
  const display =
    typeof value === "boolean"
      ? value
        ? "Accepted"
        : "Not accepted"
      : typeof value === "string" || typeof value === "number"
        ? String(value).trim() || "—"
        : "—";

  return (
    <div className="min-w-0">
      <dt className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
        {label}
      </dt>
      <dd className="mt-1 break-words text-sm font-medium text-slate-800">
        {display}
      </dd>
    </div>
  );
}

export default function LogisticsApplicationReviewClient({
  application,
  reviewerClerkUserId,
  applicantProfileHref,
}: Props) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [activePanel, setActivePanel] = useState<
    "approve" | "changes" | "reject" | null
  >(null);
  const [applicantFeedback, setApplicantFeedback] = useState("");
  const [internalNotes, setInternalNotes] = useState(
    application.internalNotes || "",
  );

  const data = application.submittedData;
  const isDriver = application.applicationType === "driver";
  const applicantLabel = isDriver ? "Driver" : "Dispatch Rider";
  const isSelfApplication =
    application.applicantClerkUserId === reviewerClerkUserId;

  const canStartReview =
    !isSelfApplication &&
    ["submitted", "resubmitted"].includes(application.status);
  const canDecide =
    !isSelfApplication &&
    ["submitted", "under_review", "resubmitted"].includes(application.status);
  const canReconcileApproval =
    !isSelfApplication && application.status === "approved";
  const canReject =
    !isSelfApplication &&
    ["submitted", "under_review", "resubmitted", "changes_requested"].includes(
      application.status,
    );

  const handleOpenDocument = async (documentId: string) => {
    try {
      const response = await fetch(`/api/applications/documents/${documentId}`);
      const body = await response.json();

      if (!response.ok || !body.url) {
        throw new Error(
          body.error || "Unable to generate a secure document preview.",
        );
      }

      window.open(body.url, "_blank", "noopener,noreferrer");
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Failed to open document.",
      );
    }
  };

  const handleStartReview = () => {
    startTransition(async () => {
      try {
        await startApplicationReviewAction(application.id);
        toast.success("Application moved to Under Review.");
        router.refresh();
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "Action failed.");
      }
    });
  };

  const handleApprove = () => {
    if (
      !confirm(
        `${canReconcileApproval ? "Verify/reconcile" : "Approve"} this ${applicantLabel.toLowerCase()} application? This grants the ${application.applicationType} operational capability and provisions the Logistics profile.`,
      )
    ) {
      return;
    }

    startTransition(async () => {
      try {
        const result = await approveLogisticsApplicationAction(
          application.id,
          applicantFeedback.trim() || undefined,
          internalNotes.trim() || undefined,
        );

        toast.success(
          result.idempotentReplay
            ? "Existing approval and capability verified."
            : `${applicantLabel} application approved and capability granted.`,
        );
        setActivePanel(null);
        setApplicantFeedback("");
        router.refresh();
      } catch (error) {
        toast.error(
          error instanceof Error ? error.message : "Approval failed.",
        );
      }
    });
  };

  const handleRequestChanges = () => {
    if (applicantFeedback.trim().length < 5) {
      toast.error("Provide clear correction instructions for the applicant.");
      return;
    }

    startTransition(async () => {
      try {
        await requestApplicationChangesAction(
          application.id,
          applicantFeedback.trim(),
          internalNotes.trim() || undefined,
        );
        toast.success("Change request sent to applicant.");
        setActivePanel(null);
        setApplicantFeedback("");
        router.refresh();
      } catch (error) {
        toast.error(
          error instanceof Error ? error.message : "Failed to request changes.",
        );
      }
    });
  };

  const handleReject = () => {
    if (applicantFeedback.trim().length < 5) {
      toast.error("Provide a clear rejection reason.");
      return;
    }

    startTransition(async () => {
      try {
        await rejectApplicationAction(
          application.id,
          applicantFeedback.trim(),
          internalNotes.trim() || undefined,
        );
        toast.success("Application rejected.");
        setActivePanel(null);
        setApplicantFeedback("");
        router.refresh();
      } catch (error) {
        toast.error(
          error instanceof Error
            ? error.message
            : "Failed to reject application.",
        );
      }
    });
  };

  const handleSaveNotes = () => {
    startTransition(async () => {
      try {
        await saveApplicationInternalNotesAction(application.id, internalNotes);
        toast.success("Internal reviewer notes saved.");
        router.refresh();
      } catch (error) {
        toast.error(
          error instanceof Error ? error.message : "Failed to save notes.",
        );
      }
    });
  };

  const preferredZones = Array.isArray(data.preferredZoneIds)
    ? data.preferredZoneIds
    : [];

  return (
    <div className="space-y-6">
      {isSelfApplication && (
        <div className="flex items-start gap-3 rounded-xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-900">
          <Lock className="mt-0.5 h-4 w-4 shrink-0 text-rose-700" />
          <div>
            <p className="font-bold">Self-Review & Self-Approval Restricted</p>
            <p className="mt-0.5">
              Another authorized administrator must review and decide this
              application.
            </p>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="space-y-6 lg:col-span-8">
          <section className="space-y-5 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs sm:p-6">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <User className="h-4 w-4 text-shop-dark-green" />
                <h3 className="text-sm font-bold text-slate-900">
                  Applicant Identity & Contact
                </h3>
              </div>
              <StatusBadge status={application.status} />
            </div>

            <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Detail
                label="Full name"
                value={`${data.firstName} ${data.lastName}`}
              />
              <Detail label="Email" value={data.email} />
              <Detail label="Phone" value={data.phone} />
              <Detail label="Address" value={data.address} />
              <Detail label="City" value={data.city} />
              <Detail label="State" value={data.state} />
              <Detail label="LGA" value={data.lga} />
            </dl>
          </section>

          <section className="space-y-5 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs sm:p-6">
            <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
              <ShieldCheck className="h-4 w-4 text-shop-dark-green" />
              <h3 className="text-sm font-bold text-slate-900">
                Licence / Permit & Vehicle
              </h3>
            </div>

            <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Detail
                label={
                  isDriver ? "Driver licence number" : "Rider permit number"
                }
                value={data.licenceOrPermitNumber}
              />
              <Detail
                label="Licence / permit expiry"
                value={data.licenceOrPermitExpiryDate || "Not provided"}
              />
              <Detail label="Vehicle ownership" value={data.vehicleOwnership} />
              <Detail label="Registered owner" value={data.vehicleOwnerName} />
              <Detail label="Vehicle type" value={data.vehicleType} />
              <Detail
                label="Registration number"
                value={data.vehicleRegistrationNumber}
              />
              <Detail label="Make" value={data.vehicleMake} />
              <Detail label="Model" value={data.vehicleModel} />
              <Detail label="Year" value={data.vehicleYear} />
              <Detail label="Capacity (kg)" value={data.vehicleCapacityKg} />
            </dl>
          </section>

          <section className="space-y-5 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs sm:p-6">
            <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
              <MapPin className="h-4 w-4 text-shop-dark-green" />
              <h3 className="text-sm font-bold text-slate-900">
                Preferred Service Zones
              </h3>
            </div>

            {preferredZones.length === 0 ? (
              <p className="text-xs text-slate-500">
                No preferred zones were submitted.
              </p>
            ) : (
              <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {preferredZones.map((zoneId) => (
                  <li
                    key={zoneId}
                    className="break-all rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-700"
                  >
                    {zoneId}
                  </li>
                ))}
              </ul>
            )}
            <p className="text-[11px] text-slate-500">
              Zone identifiers are shown here; approval validates the selected
              zones against the active Logistics zone records.
            </p>
          </section>

          <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs sm:p-6">
            <div className="border-b border-slate-100 pb-3">
              <h3 className="text-sm font-bold text-slate-900">
                Emergency Contact
              </h3>
            </div>
            <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Detail label="Name" value={data.emergencyContactName} />
              <Detail label="Phone" value={data.emergencyContactPhone} />
              <Detail
                label="Relationship"
                value={data.emergencyContactRelationship}
              />
            </dl>
          </section>

          <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs sm:p-6">
            <div className="border-b border-slate-100 pb-3">
              <h3 className="text-sm font-bold text-slate-900">
                Applicant Declarations & Consent
              </h3>
            </div>
            <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Detail
                label="Information is accurate"
                value={data.declarations.informationAccurate}
              />
              <Detail
                label="Documents are authentic"
                value={data.declarations.documentsAuthentic}
              />
              <Detail
                label="Background check consent"
                value={data.declarations.backgroundCheckConsent}
              />
              <Detail
                label="Safety terms accepted"
                value={data.declarations.safetyTermsAccepted}
              />
            </dl>
          </section>

          <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs sm:p-6">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-shop-dark-green" />
                <h3 className="text-sm font-bold text-slate-900">
                  Confidential Verification Documents (
                  {application.documents.length})
                </h3>
              </div>
              <span className="text-[11px] font-semibold text-slate-400">
                Short-lived signed preview
              </span>
            </div>

            {application.documents.length === 0 ? (
              <p className="text-xs text-slate-400">No documents attached.</p>
            ) : (
              <div className="space-y-2.5">
                {application.documents.map((document) => (
                  <div
                    key={document.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/70 px-4 py-3 text-xs"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <FileText className="h-4 w-4 shrink-0 text-shop-dark-green" />
                      <div className="min-w-0">
                        <p className="truncate font-semibold text-slate-900">
                          {document.originalFilename}
                        </p>
                        <p className="text-[11px] capitalize text-slate-500">
                          {document.documentType.replace(/_/g, " ")} ·{" "}
                          {document.mimeType} ·{" "}
                          <span className="font-semibold">
                            {document.documentStatus}
                          </span>
                        </p>
                        {document.reviewNote && (
                          <p className="mt-1 text-[11px] text-rose-700">
                            Review note: {document.reviewNote}
                          </p>
                        )}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleOpenDocument(document.id)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-shop-dark-green/30 bg-white px-3 py-1.5 text-xs font-semibold text-shop-dark-green transition hover:bg-shop-dark-green hover:text-white"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      Inspect Document
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs sm:p-6">
            <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
              <History className="h-4 w-4 text-shop-dark-green" />
              <h3 className="text-sm font-bold text-slate-900">
                Application Audit Trail (Append-Only)
              </h3>
            </div>
            {application.auditLogs.length === 0 ? (
              <p className="text-xs text-slate-400">No audit entries yet.</p>
            ) : (
              <ol className="relative space-y-4 border-l border-slate-200 pl-5">
                {application.auditLogs.map((log) => (
                  <li key={log.id} className="relative text-xs">
                    <span className="absolute -left-[23px] top-1 flex h-3.5 w-3.5 items-center justify-center rounded-full bg-slate-400 ring-2 ring-white" />
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono font-bold text-slate-800">
                        {log.action}
                      </span>
                      <span className="font-mono text-[11px] text-slate-400">
                        {new Date(log.createdAt).toLocaleString()}
                      </span>
                    </div>
                    <p className="mt-0.5 text-slate-500">
                      Actor: <span className="capitalize">{log.actorType}</span>{" "}
                      ({log.actorClerkUserId || "system"}) ·{" "}
                      {log.previousState || "none"} →{" "}
                      <strong>{log.newState || "unchanged"}</strong>
                    </p>
                  </li>
                ))}
              </ol>
            )}
          </section>
        </div>

        <aside className="space-y-6 lg:col-span-4">
          <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
            <div className="border-b border-slate-100 pb-3">
              <h3 className="text-sm font-bold text-slate-900">
                Reviewer Decision Controls
              </h3>
              <p className="mt-1 text-xs text-slate-500">
                Approval grants the independent {application.applicationType}{" "}
                capability and provisions the Logistics operational profile. It
                does not grant platform or Logistics staff roles.
              </p>
            </div>

            {isPending && (
              <div className="flex items-center gap-2 text-xs text-slate-500">
                <Loader2 className="h-4 w-4 animate-spin" />
                Executing review operation...
              </div>
            )}

            <div className="space-y-2.5">
              {canStartReview && (
                <button
                  type="button"
                  disabled={isPending}
                  onClick={handleStartReview}
                  className="flex w-full items-center justify-center gap-2 rounded-xl border border-indigo-200 bg-indigo-50 px-4 py-2.5 text-xs font-bold text-indigo-800 transition hover:bg-indigo-100 disabled:opacity-50"
                >
                  <Play className="h-3.5 w-3.5" />
                  Mark as Under Review
                </button>
              )}

              {(canDecide || canReconcileApproval) && (
                <button
                  type="button"
                  disabled={isPending}
                  onClick={() =>
                    setActivePanel(activePanel === "approve" ? null : "approve")
                  }
                  className="flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-xs font-bold text-white transition hover:bg-emerald-700 disabled:opacity-50"
                >
                  <CheckCircle2 className="h-4 w-4" />
                  {canReconcileApproval
                    ? "Verify / Reconcile Approval"
                    : `Approve ${applicantLabel} Application`}
                </button>
              )}

              {canDecide && (
                <button
                  type="button"
                  disabled={isPending}
                  onClick={() =>
                    setActivePanel(activePanel === "changes" ? null : "changes")
                  }
                  className="flex w-full items-center justify-center gap-2 rounded-xl border border-amber-300 bg-amber-50 px-4 py-2.5 text-xs font-bold text-amber-800 transition hover:bg-amber-100 disabled:opacity-50"
                >
                  <MessageSquare className="h-4 w-4" />
                  Request Changes
                </button>
              )}

              {canReject && (
                <button
                  type="button"
                  disabled={isPending}
                  onClick={() =>
                    setActivePanel(activePanel === "reject" ? null : "reject")
                  }
                  className="flex w-full items-center justify-center gap-2 rounded-xl border border-rose-300 bg-rose-50 px-4 py-2.5 text-xs font-bold text-rose-800 transition hover:bg-rose-100 disabled:opacity-50"
                >
                  <XCircle className="h-4 w-4" />
                  Reject Application
                </button>
              )}
            </div>

            {activePanel === "approve" && (
              <div className="space-y-3 border-t border-slate-100 pt-3">
                <label className="block text-xs font-semibold text-slate-700">
                  Applicant Message (Optional)
                </label>
                <textarea
                  rows={2}
                  value={applicantFeedback}
                  onChange={(event) => setApplicantFeedback(event.target.value)}
                  placeholder="Optional approval message visible to the applicant..."
                  className="w-full rounded-xl border border-slate-200 p-2.5 text-xs outline-none focus:border-emerald-500"
                />
                <button
                  type="button"
                  disabled={isPending}
                  onClick={handleApprove}
                  className="w-full rounded-xl bg-emerald-600 py-2 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
                >
                  Confirm Approval & Grant Capability
                </button>
              </div>
            )}

            {activePanel === "changes" && (
              <div className="space-y-3 border-t border-slate-100 pt-3">
                <label className="block text-xs font-semibold text-slate-700">
                  Required Corrections (Visible to Applicant){" "}
                  <span className="text-rose-500">*</span>
                </label>
                <textarea
                  rows={3}
                  value={applicantFeedback}
                  onChange={(event) => setApplicantFeedback(event.target.value)}
                  placeholder="Specify missing documents or fields to correct..."
                  className="w-full rounded-xl border border-slate-200 p-2.5 text-xs outline-none focus:border-amber-500"
                />
                <button
                  type="button"
                  disabled={isPending}
                  onClick={handleRequestChanges}
                  className="w-full rounded-xl bg-amber-600 py-2 text-xs font-bold text-white hover:bg-amber-700 disabled:opacity-50"
                >
                  Send Change Request
                </button>
              </div>
            )}

            {activePanel === "reject" && (
              <div className="space-y-3 border-t border-slate-100 pt-3">
                <label className="block text-xs font-semibold text-slate-700">
                  Rejection Reason (Visible to Applicant){" "}
                  <span className="text-rose-500">*</span>
                </label>
                <textarea
                  rows={3}
                  value={applicantFeedback}
                  onChange={(event) => setApplicantFeedback(event.target.value)}
                  placeholder="Explain why this application is rejected..."
                  className="w-full rounded-xl border border-slate-200 p-2.5 text-xs outline-none focus:border-rose-500"
                />
                <button
                  type="button"
                  disabled={isPending}
                  onClick={handleReject}
                  className="w-full rounded-xl bg-rose-600 py-2 text-xs font-bold text-white hover:bg-rose-700 disabled:opacity-50"
                >
                  Confirm Rejection
                </button>
              </div>
            )}
          </section>

          <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
            <div className="flex items-center gap-2 border-b border-slate-100 pb-2.5">
              <Lock className="h-4 w-4 text-slate-500" />
              <h3 className="text-sm font-bold text-slate-900">
                Internal Admin Notes
              </h3>
            </div>
            <p className="text-[11px] text-slate-500">
              Confidential compliance notes. Never visible to applicants.
            </p>
            <textarea
              rows={4}
              value={internalNotes}
              onChange={(event) => setInternalNotes(event.target.value)}
              placeholder="Record identity, licence, vehicle and verification observations..."
              className="w-full rounded-xl border border-slate-200 p-2.5 text-xs outline-none focus:border-shop-dark-green"
            />
            <button
              type="button"
              disabled={isPending}
              onClick={handleSaveNotes}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
            >
              <Save className="h-3.5 w-3.5" />
              Save Internal Notes
            </button>
          </section>

          <section className="space-y-2.5 rounded-2xl border border-slate-200 bg-white p-5 text-xs shadow-xs">
            <div className="flex items-center gap-2 border-b border-slate-100 pb-2">
              <User className="h-4 w-4 text-slate-500" />
              <h3 className="text-sm font-bold text-slate-900">
                Application Metadata
              </h3>
            </div>
            <Detail
              label="Reference"
              value={application.applicationReference}
            />
            <Detail
              label="Applicant ID"
              value={application.applicantClerkUserId}
            />
            {applicantProfileHref && (
              <Link
                href={applicantProfileHref}
                className="inline-flex items-center gap-1 font-semibold text-shop-dark-green hover:underline"
              >
                View Applicant Profile
                <ExternalLink className="h-3.5 w-3.5" />
              </Link>
            )}
            <Detail label="Application type" value={applicantLabel} />
            <Detail
              label="Submission count"
              value={application.submissionCount}
            />
            <Detail label="Submitted" value={application.submittedAt || "—"} />
            <Detail label="Reviewed" value={application.reviewedAt || "—"} />
            <Detail
              label="Reviewed by"
              value={application.reviewedByEmail || "—"}
            />
            <Detail label="Created" value={application.createdAt} />
            <Detail label="Last updated" value={application.updatedAt} />
          </section>
        </aside>
      </div>
    </div>
  );
}
