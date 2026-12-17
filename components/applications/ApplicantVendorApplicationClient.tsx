"use client";

import React, { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "react-hot-toast";
import {
  ArrowRight,
  ExternalLink,
  FileText,
  History,
  Loader2,
  PencilLine,
  ShieldCheck,
  Store,
  XCircle,
} from "lucide-react";
import StatusBadge from "@/components/dashboard/StatusBadge";
import VendorApplicationForm from "@/components/applications/VendorApplicationForm";
import { withdrawVendorApplicationAction } from "@/actions/vendorApplicationActions";
import type {
  ApplicantApplicationDTO,
  VendorApplicationData,
} from "@/lib/applications/types";

interface Props {
  application: ApplicantApplicationDTO<VendorApplicationData>;
  hasVendorCapability: boolean;
}

const STATUS_GUIDANCE: Record<
  string,
  { title: string; summary: string; tone: string }
> = {
  submitted: {
    title: "Application Submitted — Pending Review",
    summary:
      "We have received your vendor application and verification documents. Our team will begin reviewing your submission shortly.",
    tone: "border-sky-200 bg-sky-50/70 text-sky-900",
  },
  under_review: {
    title: "Under Administrative Review",
    summary:
      "An onboarding reviewer is inspecting your business details and uploaded supporting documents.",
    tone: "border-indigo-200 bg-indigo-50/70 text-indigo-900",
  },
  changes_requested: {
    title: "Corrections / Additional Information Requested",
    summary:
      "Please review the feedback from our verification team below, update your application details or documents, and resubmit.",
    tone: "border-amber-200 bg-amber-50/80 text-amber-950",
  },
  resubmitted: {
    title: "Resubmitted — Awaiting Reviewer Verification",
    summary:
      "Thank you for submitting the requested updates. Your application is queued for follow-up review.",
    tone: "border-violet-200 bg-violet-50/70 text-violet-900",
  },
  approved: {
    title: "Application Approved — Merchant Portal Unlocked",
    summary:
      "Congratulations! Your business has been verified and your vendor operational capability is active. Use the Store Profile inside the Merchant Portal for future store updates.",
    tone: "border-emerald-200 bg-emerald-50/70 text-emerald-950",
  },
  rejected: {
    title: "Application Not Approved",
    summary:
      "Your application could not be approved at this time. Review the explanation provided below before submitting a new application.",
    tone: "border-rose-200 bg-rose-50/70 text-rose-950",
  },
  withdrawn: {
    title: "Application Withdrawn",
    summary:
      "You withdrew this vendor application. You may start a fresh application whenever you are ready.",
    tone: "border-slate-200 bg-slate-100 text-slate-800",
  },
};

export default function ApplicantVendorApplicationClient({
  application,
  hasVendorCapability,
}: Props) {
  const router = useRouter();
  const [showEditForm, setShowEditForm] = useState(
    application.status === "changes_requested",
  );
  const [isPending, startTransition] = useTransition();

  const guidance =
    STATUS_GUIDANCE[application.status] || STATUS_GUIDANCE.submitted;

  const canWithdraw = [
    "submitted",
    "under_review",
    "changes_requested",
    "resubmitted",
  ].includes(application.status);

  const handleOpenDocument = async (documentId: string) => {
    try {
      const res = await fetch(`/api/applications/documents/${documentId}`);
      const body = await res.json();
      if (!res.ok || !body.url) {
        throw new Error(body.error || "Unable to access document.");
      }
      window.open(body.url, "_blank", "noopener,noreferrer");
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Failed to load document link.",
      );
    }
  };

  const handleWithdraw = () => {
    if (
      !confirm(
        "Withdraw this vendor application? You will need to submit a new application later if you wish to reapply.",
      )
    ) {
      return;
    }

    startTransition(async () => {
      try {
        await withdrawVendorApplicationAction(application.id);
        toast.success("Application withdrawn.");
        router.refresh();
      } catch (err) {
        toast.error(
          err instanceof Error
            ? err.message
            : "Could not withdraw application.",
        );
      }
    });
  };

  return (
    <div className="space-y-6">
      {/* Status Banner */}
      <section className={`rounded-2xl border p-6 shadow-xs ${guidance.tone}`}>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-xs font-bold opacity-75">
                {application.applicationReference}
              </span>
              <StatusBadge status={application.status} />
            </div>
            <h2 className="text-lg font-bold">{guidance.title}</h2>
            <p className="max-w-2xl text-sm leading-relaxed opacity-90">
              {guidance.summary}
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            {application.status === "approved" && hasVendorCapability && (
              <Link
                href="/vendor"
                className="inline-flex items-center gap-2 rounded-xl bg-shop-dark-green px-4 py-2.5 text-xs font-bold text-white shadow-xs hover:bg-shop-light-green transition"
              >
                <Store className="h-4 w-4" />
                Open Merchant Portal
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            )}

            {(application.status === "rejected" ||
              application.status === "withdrawn") && (
              <Link
                href="/become-a-partner/vendor"
                className="inline-flex items-center gap-2 rounded-xl bg-shop-dark-green px-4 py-2.5 text-xs font-bold text-white shadow-xs hover:bg-shop-light-green transition"
              >
                Start New Application
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            )}

            {application.status === "changes_requested" && (
              <button
                type="button"
                onClick={() => setShowEditForm((v) => !v)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-amber-700 px-4 py-2.5 text-xs font-bold text-white shadow-xs hover:bg-amber-800 transition"
              >
                <PencilLine className="h-3.5 w-3.5" />
                {showEditForm ? "Hide Correction Form" : "Edit & Resubmit"}
              </button>
            )}

            {canWithdraw && (
              <button
                type="button"
                disabled={isPending}
                onClick={handleWithdraw}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition disabled:opacity-50"
              >
                {isPending ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <XCircle className="h-3.5 w-3.5 text-rose-600" />
                )}
                Withdraw
              </button>
            )}
          </div>
        </div>

        {/* Applicant-Visible Reviewer Feedback */}
        {application.applicantFeedback && (
          <div className="mt-4 rounded-xl border border-black/10 bg-white/80 p-4 text-sm text-slate-800">
            <p className="text-xs font-bold uppercase tracking-wider text-slate-500">
              Reviewer Feedback
            </p>
            <p className="mt-1 whitespace-pre-line text-sm">
              {application.applicantFeedback}
            </p>
          </div>
        )}
      </section>

      {/* Resubmission Form when Changes Requested */}
      {application.status === "changes_requested" && showEditForm && (
        <section className="space-y-3">
          <div className="rounded-xl border border-amber-200 bg-white px-5 py-3 text-xs font-semibold text-amber-800">
            Update the required fields or replace verification documents below,
            then submit to send your application back to review.
          </div>
          <VendorApplicationForm
            mode="resubmit"
            applicationId={application.id}
            initialData={application.submittedData}
            initialDocuments={application.documents}
            onResubmitSuccess={() => setShowEditForm(false)}
          />
        </section>
      )}

      {/* Application Summary + Documents + Timeline */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-6 shadow-xs lg:col-span-7">
          <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
            <Store className="h-4 w-4 text-shop-dark-green" />
            <h3 className="text-sm font-bold text-slate-900">
              Submitted Business Information
            </h3>
          </div>

          <dl className="grid grid-cols-1 gap-4 text-xs sm:grid-cols-2">
            <div>
              <dt className="font-semibold text-slate-400">Store Name</dt>
              <dd className="mt-1 text-sm font-semibold text-slate-900">
                {application.submittedData.businessName}
              </dd>
            </div>
            <div>
              <dt className="font-semibold text-slate-400">Category</dt>
              <dd className="mt-1 text-sm text-slate-800">
                {application.submittedData.storeCategory}
              </dd>
            </div>
            <div>
              <dt className="font-semibold text-slate-400">Store Email</dt>
              <dd className="mt-1 text-sm text-slate-800">
                {application.submittedData.storeEmail}
              </dd>
            </div>
            <div>
              <dt className="font-semibold text-slate-400">Phone</dt>
              <dd className="mt-1 text-sm text-slate-800">
                {application.submittedData.phone}
              </dd>
            </div>
            <div>
              <dt className="font-semibold text-slate-400">Business Type</dt>
              <dd className="mt-1 text-sm capitalize text-slate-800">
                {application.submittedData.businessType?.replace(/_/g, " ")}
              </dd>
            </div>
            <div>
              <dt className="font-semibold text-slate-400">Submitted On</dt>
              <dd className="mt-1 text-sm text-slate-800">
                {application.submittedAt
                  ? new Date(application.submittedAt).toLocaleString()
                  : new Date(application.createdAt).toLocaleString()}
              </dd>
            </div>
            <div className="sm:col-span-2">
              <dt className="font-semibold text-slate-400">Store Location</dt>
              <dd className="mt-1 text-sm text-slate-800">
                {[
                  application.submittedData.storeAddress,
                  application.submittedData.storeCity,
                  application.submittedData.storeState,
                  application.submittedData.storeLga,
                ]
                  .filter(Boolean)
                  .join(", ")}
              </dd>
            </div>
            {application.submittedData.cacRegistrationNumber && (
              <div>
                <dt className="font-semibold text-slate-400">CAC Number</dt>
                <dd className="mt-1 font-mono text-sm text-slate-800">
                  {application.submittedData.cacRegistrationNumber}
                </dd>
              </div>
            )}
            {application.submittedData.taxIdentificationNumber && (
              <div>
                <dt className="font-semibold text-slate-400">TIN</dt>
                <dd className="mt-1 font-mono text-sm text-slate-800">
                  {application.submittedData.taxIdentificationNumber}
                </dd>
              </div>
            )}
          </dl>

          {/* Documents List */}
          <div className="border-t border-slate-100 pt-4">
            <div className="mb-3 flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-shop-dark-green" />
              <h4 className="text-xs font-bold uppercase tracking-wider text-slate-600">
                Supporting Verification Documents (
                {application.documents.length})
              </h4>
            </div>

            {application.documents.length === 0 ? (
              <p className="text-xs text-slate-400">No documents attached.</p>
            ) : (
              <div className="space-y-2">
                {application.documents.map((doc) => (
                  <div
                    key={doc.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 text-xs"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <FileText className="h-4 w-4 shrink-0 text-shop-dark-green" />
                      <div className="min-w-0">
                        <p className="truncate font-semibold text-slate-800">
                          {doc.originalFilename}
                        </p>
                        <p className="text-[11px] capitalize text-slate-500">
                          {doc.documentType.replace(/_/g, " ")} ·{" "}
                          {doc.documentStatus}
                        </p>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => handleOpenDocument(doc.id)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
                    >
                      <ExternalLink className="h-3 w-3" />
                      View
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>

        {/* Safe Applicant Status Timeline */}
        <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-6 shadow-xs lg:col-span-5">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2">
              <History className="h-4 w-4 text-shop-dark-green" />
              <h3 className="text-sm font-bold text-slate-900">
                Application Progress History
              </h3>
            </div>
            <span className="text-[11px] text-slate-400">
              Attempt #{application.submissionCount}
            </span>
          </div>

          {application.timeline.length === 0 ? (
            <p className="text-xs text-slate-400">No events recorded yet.</p>
          ) : (
            <ol className="relative space-y-4 border-l border-slate-200 pl-5">
              {application.timeline.map((event) => (
                <li key={event.id} className="relative">
                  <span className="absolute -left-5.75 top-1 flex h-3.5 w-3.5 items-center justify-center rounded-full bg-shop-dark-green ring-2 ring-white" />
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-1">
                      <span className="text-xs font-bold capitalize text-slate-800">
                        {event.action.replace(/_/g, " ").toLowerCase()}
                      </span>
                      <span className="font-mono text-[10px] text-slate-400">
                        {new Date(event.createdAt).toLocaleString()}
                      </span>
                    </div>
                    {event.applicantFeedback && (
                      <p className="rounded-lg border border-slate-100 bg-slate-50 p-2 text-xs text-slate-600">
                        {event.applicantFeedback}
                      </p>
                    )}
                  </div>
                </li>
              ))}
            </ol>
          )}
        </section>
      </div>
    </div>
  );
}
