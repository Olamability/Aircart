"use client";

import React, { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "react-hot-toast";
import {
  Building2,
  CheckCircle2,
  ExternalLink,
  FileText,
  History,
  Loader2,
  Lock,
  Mail,
  MapPin,
  MessageSquare,
  Phone,
  Play,
  Save,
  ShieldCheck,
  Store,
  User,
  XCircle,
} from "lucide-react";
import StatusBadge from "@/components/dashboard/StatusBadge";
import {
  approveVendorApplicationAction,
  rejectApplicationAction,
  requestApplicationChangesAction,
  saveApplicationInternalNotesAction,
  startApplicationReviewAction,
} from "@/actions/adminApplicationActions";
import type {
  AdminApplicationDetailDTO,
  VendorApplicationData,
} from "@/lib/applications/types";

interface Props {
  application: AdminApplicationDetailDTO<VendorApplicationData>;
  reviewerClerkUserId: string;
  applicantProfileHref?: string;
}

export default function PlatformApplicationReviewClient({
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
      const res = await fetch(`/api/applications/documents/${documentId}`);
      const body = await res.json();
      if (!res.ok || !body.url) {
        throw new Error(
          body.error || "Unable to generate signed document URL.",
        );
      }
      window.open(body.url, "_blank", "noopener,noreferrer");
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Failed to open document.",
      );
    }
  };

  const handleStartReview = () => {
    startTransition(async () => {
      try {
        await startApplicationReviewAction(application.id);
        toast.success("Application moved to Under Review.");
        router.refresh();
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "Action failed.");
      }
    });
  };

  const handleApprove = () => {
    if (
      !confirm(
        `Approve "${application.submittedData.businessName}"? This activates the vendor store and grants the independent vendor capability.`,
      )
    ) {
      return;
    }

    startTransition(async () => {
      try {
        const res = await approveVendorApplicationAction(
          application.id,
          applicantFeedback.trim() || undefined,
          internalNotes.trim() || undefined,
        );
        if (res.clerkSynced === false) {
          toast(
            "Vendor approved successfully, but Clerk metadata synchronization failed. The Supabase capability is active; reconciliation is required.",
            {
              icon: "⚠️",
              duration: 8000,
            },
          );
        } else {
          toast.success(
            res.idempotentReplay
              ? "Application approval & capability verified cleanly."
              : "Vendor application approved and capability granted!",
          );
        }
        setActivePanel(null);
        setApplicantFeedback("");
        router.refresh();
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "Approval failed.");
      }
    });
  };

  const handleRequestChanges = () => {
    if (applicantFeedback.trim().length < 5) {
      toast.error(
        "Please provide clear correction instructions for the applicant.",
      );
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
      } catch (err) {
        toast.error(
          err instanceof Error ? err.message : "Failed to request changes.",
        );
      }
    });
  };

  const handleReject = () => {
    if (applicantFeedback.trim().length < 5) {
      toast.error("Please enter a clear rejection reason.");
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
      } catch (err) {
        toast.error(
          err instanceof Error ? err.message : "Failed to reject application.",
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
      } catch (err) {
        toast.error(
          err instanceof Error ? err.message : "Failed to save notes.",
        );
      }
    });
  };

  const data = application.submittedData;

  return (
    <div className="space-y-6">
      {/* Self-Approval Restriction Banner */}
      {isSelfApplication && (
        <div className="flex items-start gap-3 rounded-xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-900">
          <Lock className="mt-0.5 h-4 w-4 shrink-0 text-rose-700" />
          <div>
            <p className="font-bold">Self-Review & Self-Approval Restricted</p>
            <p className="mt-0.5">
              This application belongs to your own Clerk account. Another
              authorized administrator must inspect, approve, or reject it.
            </p>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left 8 Cols: Business Details & Confidential Evidence */}
        <div className="space-y-6 lg:col-span-8">
          {/* Store Identity & Contact */}
          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs sm:p-6 space-y-5">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <Store className="h-4 w-4 text-shop-dark-green" />
                <h3 className="text-sm font-bold text-slate-900">
                  Store Identity & Location
                </h3>
              </div>
              <StatusBadge status={application.status} />
            </div>

            <dl className="grid grid-cols-1 gap-4 text-xs sm:grid-cols-2">
              <div>
                <dt className="font-semibold uppercase tracking-wider text-slate-400 text-[10px]">
                  Store Name
                </dt>
                <dd className="mt-1 text-sm font-bold text-slate-900">
                  {data.businessName}
                </dd>
              </div>
              <div>
                <dt className="font-semibold uppercase tracking-wider text-slate-400 text-[10px]">
                  Category / Subcategory
                </dt>
                <dd className="mt-1 text-sm text-slate-800">
                  {data.storeCategory}
                  {data.storeSubcategory ? ` · ${data.storeSubcategory}` : ""}
                </dd>
              </div>
              <div>
                <dt className="font-semibold uppercase tracking-wider text-slate-400 text-[10px]">
                  Store Email
                </dt>
                <dd className="mt-1 flex items-center gap-1.5 text-sm text-slate-800">
                  <Mail className="h-3.5 w-3.5 text-slate-400" />
                  {data.storeEmail}
                </dd>
              </div>
              <div>
                <dt className="font-semibold uppercase tracking-wider text-slate-400 text-[10px]">
                  Phone Number
                </dt>
                <dd className="mt-1 flex items-center gap-1.5 text-sm text-slate-800">
                  <Phone className="h-3.5 w-3.5 text-slate-400" />
                  {data.phone}
                </dd>
              </div>
              <div className="sm:col-span-2">
                <dt className="font-semibold uppercase tracking-wider text-slate-400 text-[10px]">
                  Dispatch Address
                </dt>
                <dd className="mt-1 flex items-start gap-1.5 text-sm text-slate-800">
                  <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
                  {[
                    data.storeAddress,
                    data.storeCity,
                    data.storeState,
                    data.storeLga,
                  ]
                    .filter(Boolean)
                    .join(", ")}
                </dd>
              </div>
              <div className="sm:col-span-2 border-t border-slate-100 pt-3">
                <dt className="font-semibold uppercase tracking-wider text-slate-400 text-[10px]">
                  Store Description
                </dt>
                <dd className="mt-1 text-sm leading-relaxed text-slate-700">
                  {data.description}
                </dd>
              </div>
            </dl>
          </section>

          {/* Business Registration & Legal */}
          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs sm:p-6 space-y-5">
            <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
              <Building2 className="h-4 w-4 text-shop-dark-green" />
              <h3 className="text-sm font-bold text-slate-900">
                Business Registration Details
              </h3>
            </div>

            <dl className="grid grid-cols-1 gap-4 text-xs sm:grid-cols-2">
              <div>
                <dt className="font-semibold uppercase tracking-wider text-slate-400 text-[10px]">
                  Business Type
                </dt>
                <dd className="mt-1 text-sm font-semibold capitalize text-slate-800">
                  {data.businessType?.replace(/_/g, " ")}
                </dd>
              </div>
              <div>
                <dt className="font-semibold uppercase tracking-wider text-slate-400 text-[10px]">
                  Registered Legal Name
                </dt>
                <dd className="mt-1 text-sm text-slate-800">
                  {data.registeredBusinessName || "—"}
                </dd>
              </div>
              <div>
                <dt className="font-semibold uppercase tracking-wider text-slate-400 text-[10px]">
                  CAC Registration Number
                </dt>
                <dd className="mt-1 font-mono text-sm text-slate-800">
                  {data.cacRegistrationNumber || "Not provided"}
                </dd>
              </div>
              <div>
                <dt className="font-semibold uppercase tracking-wider text-slate-400 text-[10px]">
                  Tax Identification Number (TIN)
                </dt>
                <dd className="mt-1 font-mono text-sm text-slate-800">
                  {data.taxIdentificationNumber || "Not provided"}
                </dd>
              </div>
              <div className="sm:col-span-2">
                <dt className="font-semibold uppercase tracking-wider text-slate-400 text-[10px]">
                  Registered Address
                </dt>
                <dd className="mt-1 text-sm text-slate-800">
                  {[
                    data.registeredBusinessAddress,
                    data.registeredBusinessCity,
                    data.registeredBusinessState,
                    data.registeredBusinessLga,
                  ]
                    .filter(Boolean)
                    .join(", ") || "—"}
                </dd>
              </div>
            </dl>
          </section>

          {/* Confidential Supporting Documents */}
          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs sm:p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-shop-dark-green" />
                <h3 className="text-sm font-bold text-slate-900">
                  Confidential Verification Documents (
                  {application.documents.length})
                </h3>
              </div>
              <span className="text-[11px] font-semibold text-slate-400">
                Short-lived signed preview (120s)
              </span>
            </div>

            {application.documents.length === 0 ? (
              <p className="text-xs text-slate-400">No documents attached.</p>
            ) : (
              <div className="space-y-2.5">
                {application.documents.map((doc) => (
                  <div
                    key={doc.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/70 px-4 py-3 text-xs"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <FileText className="h-4 w-4 shrink-0 text-shop-dark-green" />
                      <div className="min-w-0">
                        <p className="truncate font-semibold text-slate-900">
                          {doc.originalFilename}
                        </p>
                        <p className="text-[11px] capitalize text-slate-500">
                          {doc.documentType.replace(/_/g, " ")} · {doc.mimeType}{" "}
                          ·{" "}
                          <span className="font-semibold">
                            {doc.documentStatus}
                          </span>
                        </p>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => handleOpenDocument(doc.id)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-shop-dark-green/30 bg-white px-3 py-1.5 text-xs font-semibold text-shop-dark-green hover:bg-shop-dark-green hover:text-white transition"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      Inspect Document
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Append-only Audit History */}
          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs sm:p-6 space-y-4">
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
                    <span className="absolute -left-5.75 top-1 flex h-3.5 w-3.5 items-center justify-center rounded-full bg-slate-400 ring-2 ring-white" />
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

        {/* Right 4 Cols: Reviewer Controls, Internal Notes & Metadata */}
        <div className="space-y-6 lg:col-span-4">
          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
            <div className="border-b border-slate-100 pb-3">
              <h3 className="text-sm font-bold text-slate-900">
                Reviewer Decision Controls
              </h3>
              <p className="mt-0.5 text-xs text-slate-500">
                Approval creates/links the Sanity store and activates the
                independent vendor capability without changing platform roles.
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
                  className="flex w-full items-center justify-center gap-2 rounded-xl border border-indigo-200 bg-indigo-50 px-4 py-2.5 text-xs font-bold text-indigo-800 hover:bg-indigo-100 transition disabled:opacity-50"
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
                  className="flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-xs font-bold text-white hover:bg-emerald-700 transition disabled:opacity-50"
                >
                  <CheckCircle2 className="h-4 w-4" />
                  {canReconcileApproval
                    ? "Verify / Reconcile Approval"
                    : "Approve Vendor Application"}
                </button>
              )}

              {canDecide && (
                <button
                  type="button"
                  disabled={isPending}
                  onClick={() =>
                    setActivePanel(activePanel === "changes" ? null : "changes")
                  }
                  className="flex w-full items-center justify-center gap-2 rounded-xl border border-amber-300 bg-amber-50 px-4 py-2.5 text-xs font-bold text-amber-800 hover:bg-amber-100 transition disabled:opacity-50"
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
                  className="flex w-full items-center justify-center gap-2 rounded-xl border border-rose-300 bg-rose-50 px-4 py-2.5 text-xs font-bold text-rose-800 hover:bg-rose-100 transition disabled:opacity-50"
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
                  onChange={(e) => setApplicantFeedback(e.target.value)}
                  placeholder="Optional welcome message visible to applicant..."
                  className="w-full rounded-xl border border-slate-200 p-2.5 text-xs outline-none focus:border-emerald-500"
                />
                <button
                  type="button"
                  disabled={isPending}
                  onClick={handleApprove}
                  className="w-full rounded-xl bg-emerald-600 py-2 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
                >
                  Confirm Approval & Activate Vendor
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
                  onChange={(e) => setApplicantFeedback(e.target.value)}
                  placeholder="Specify missing documents or fields the applicant should correct..."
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
                  onChange={(e) => setApplicantFeedback(e.target.value)}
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

            {application.linkedVendorSanityId && (
              <div className="border-t border-slate-100 pt-3">
                <Link
                  href={`/admin/vendors/${application.linkedVendorSanityId}`}
                  className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-shop-dark-green/30 bg-emerald-50/50 py-2 text-xs font-bold text-shop-dark-green hover:bg-shop-dark-green hover:text-white transition"
                >
                  <Store className="h-3.5 w-3.5" />
                  Open Linked Vendor Store
                </Link>
              </div>
            )}
          </section>

          {/* Private Internal Administrative Notes */}
          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-3">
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
              onChange={(e) => setInternalNotes(e.target.value)}
              placeholder="Record verification observations, CAC lookup notes..."
              className="w-full rounded-xl border border-slate-200 p-2.5 text-xs outline-none focus:border-shop-dark-green"
            />
            <button
              type="button"
              disabled={isPending}
              onClick={handleSaveNotes}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition disabled:opacity-50"
            >
              <Save className="h-3.5 w-3.5" />
              Save Internal Notes
            </button>
          </section>

          {/* Applicant & Submission Metadata */}
          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-2.5 text-xs">
            <div className="flex items-center gap-2 border-b border-slate-100 pb-2">
              <User className="h-4 w-4 text-slate-500" />
              <h3 className="text-sm font-bold text-slate-900">
                Application Metadata
              </h3>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">Reference</span>
              <span className="font-mono font-semibold text-slate-800">
                {application.applicationReference}
              </span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-slate-500">Applicant ID</span>
              <span className="truncate font-mono text-slate-700">
                {application.applicantClerkUserId}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">Submissions</span>
              <span className="font-semibold text-slate-800">
                {application.submissionCount}
              </span>
            </div>
            {application.reviewedByEmail && (
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Last Reviewer</span>
                <span className="truncate text-slate-800">
                  {application.reviewedByEmail}
                </span>
              </div>
            )}
            {applicantProfileHref && (
              <div className="border-t border-slate-100 pt-2">
                <Link
                  href={applicantProfileHref}
                  className="inline-flex items-center gap-1 font-semibold text-shop-dark-green hover:underline"
                >
                  Inspect User Governance Profile →
                </Link>
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
