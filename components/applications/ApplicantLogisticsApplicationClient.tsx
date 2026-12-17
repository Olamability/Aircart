"use client";

import React, { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "react-hot-toast";
import {
  ArrowRight,
  CheckCircle2,
  Clock3,
  FileText,
  History,
  Loader2,
  PencilLine,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import StatusBadge from "@/components/dashboard/StatusBadge";
import LogisticsApplicationForm from "@/components/applications/LogisticsApplicationForm";
import { withdrawLogisticsApplicationAction } from "@/actions/logisticsApplicationActions";
import type {
  ApplicantApplicationDTO,
  LogisticsApplicationData,
} from "@/lib/applications/types";

interface Props {
  application: ApplicantApplicationDTO<LogisticsApplicationData>;
  type: "driver" | "rider";
  hasActiveCapability: boolean;
}

const GUIDANCE: Record<
  string,
  { title: string; summary: string; tone: string }
> = {
  draft: {
    title: "Application draft",
    summary:
      "Your application is saved as a draft. Complete and submit it for review.",
    tone: "border-slate-200 bg-slate-50 text-slate-900",
  },
  submitted: {
    title: "Application submitted",
    summary:
      "Your application has been received and is awaiting review by the Spaazr onboarding team.",
    tone: "border-sky-200 bg-sky-50 text-sky-950",
  },
  under_review: {
    title: "Application under review",
    summary:
      "An authorised reviewer is checking your details and supporting documents.",
    tone: "border-indigo-200 bg-indigo-50 text-indigo-950",
  },
  changes_requested: {
    title: "Changes requested",
    summary:
      "Review the feedback below, update the requested information or documents, and resubmit.",
    tone: "border-amber-200 bg-amber-50 text-amber-950",
  },
  resubmitted: {
    title: "Application resubmitted",
    summary:
      "Your updates have been received and your application is awaiting further review.",
    tone: "border-violet-200 bg-violet-50 text-violet-950",
  },
  approved: {
    title: "Application approved",
    summary:
      "Your application has been approved. Your Logistics capability is available when your account and operational profile meet activation requirements.",
    tone: "border-emerald-200 bg-emerald-50 text-emerald-950",
  },
  rejected: {
    title: "Application not approved",
    summary:
      "Your application was not approved. Review the feedback below. Contact Spaazr support if you need clarification before applying again.",
    tone: "border-rose-200 bg-rose-50 text-rose-950",
  },
  withdrawn: {
    title: "Application withdrawn",
    summary:
      "This application has been withdrawn. You can start a new application if you wish to apply again.",
    tone: "border-slate-200 bg-slate-100 text-slate-800",
  },
};

const ACTION_LABELS: Record<string, string> = {
  APPLICATION_SUBMITTED: "Application submitted",
  APPLICATION_RESUBMITTED: "Application resubmitted",
  APPLICATION_REVIEW_STARTED: "Review started",
  APPLICATION_CHANGES_REQUESTED: "Changes requested",
  APPLICATION_APPROVED: "Application approved",
  APPLICATION_REJECTED: "Application rejected",
  APPLICATION_WITHDRAWN: "Application withdrawn",
  DOCUMENT_UPLOADED: "Supporting document uploaded",
  DOCUMENT_VERIFIED: "Document verified",
  DOCUMENT_REJECTED: "Document requires attention",
};

export default function ApplicantLogisticsApplicationClient({
  application,
  type,
  hasActiveCapability,
}: Props) {
  const router = useRouter();
  const [showEditForm, setShowEditForm] = useState(
    application.status === "changes_requested",
  );
  const [isPending, startTransition] = useTransition();

  const guidance = GUIDANCE[application.status] || GUIDANCE.submitted;
  const canWithdraw = [
    "draft",
    "submitted",
    "under_review",
    "changes_requested",
    "resubmitted",
  ].includes(application.status);
  const label = type === "driver" ? "Driver" : "Dispatch Rider";
  const entryHref = type === "driver" ? "/become-a-driver" : "/become-a-rider";

  const openDocument = async (documentId: string) => {
    try {
      const response = await fetch(
        `/api/applications/documents/${documentId}`,
        {
          cache: "no-store",
        },
      );
      const body = await response.json();
      if (!response.ok || !body.url) {
        throw new Error(body.error || "Unable to access this document.");
      }
      window.location.assign(body.url);
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Unable to open document.",
      );
    }
  };

  const withdraw = () => {
    if (
      !window.confirm(
        `Withdraw your ${label.toLowerCase()} application? This cannot be undone.`,
      )
    )
      return;

    startTransition(async () => {
      try {
        await withdrawLogisticsApplicationAction(type, application.id);
        toast.success("Application withdrawn.");
        router.refresh();
      } catch (error) {
        toast.error(
          error instanceof Error
            ? error.message
            : "Unable to withdraw application.",
        );
      }
    });
  };

  return (
    <div className="space-y-6">
      <section
        className={`rounded-2xl border p-5 shadow-xs sm:p-6 ${guidance.tone}`}
      >
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 space-y-2">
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
            {application.status === "approved" && hasActiveCapability && (
              <Link
                href="/logistics"
                className="inline-flex items-center gap-2 rounded-xl bg-shop-dark-green px-4 py-2.5 text-xs font-bold text-white hover:bg-shop-light-green"
              >
                Open Logistics <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            )}
            {application.status === "changes_requested" && (
              <button
                type="button"
                onClick={() => setShowEditForm((value) => !value)}
                className="inline-flex items-center gap-2 rounded-xl bg-amber-700 px-4 py-2.5 text-xs font-bold text-white hover:bg-amber-800"
              >
                <PencilLine className="h-3.5 w-3.5" />
                {showEditForm ? "Hide correction form" : "Edit and resubmit"}
              </button>
            )}
            {canWithdraw && (
              <button
                type="button"
                disabled={isPending}
                onClick={withdraw}
                className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                {isPending ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <XCircle className="h-3.5 w-3.5 text-rose-600" />
                )}
                Withdraw
              </button>
            )}
            {(application.status === "rejected" ||
              application.status === "withdrawn") && (
              <Link
                href={entryHref}
                className="inline-flex items-center gap-2 rounded-xl bg-shop-dark-green px-4 py-2.5 text-xs font-bold text-white hover:bg-shop-light-green"
              >
                Start a new application <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            )}
          </div>
        </div>

        {application.applicantFeedback && (
          <div className="mt-4 rounded-xl border border-black/10 bg-white/80 p-4 text-sm text-slate-800">
            <p className="text-xs font-bold uppercase tracking-wider text-slate-500">
              Feedback from the review team
            </p>
            <p className="mt-1 whitespace-pre-line">
              {application.applicantFeedback}
            </p>
          </div>
        )}
      </section>

      {application.status === "changes_requested" && showEditForm && (
        <section className="space-y-3">
          <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-medium text-amber-900">
            Make the requested corrections and replace any documents that need
            attention. Your existing application reference will be retained.
          </div>
          <LogisticsApplicationForm
            type={type}
            mode="resubmit"
            applicationId={application.id}
            initialData={application.submittedData}
            initialDocuments={application.documents}
            onSuccess={() => setShowEditForm(false)}
          />
        </section>
      )}

      <div className="grid gap-6 lg:grid-cols-12">
        <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs lg:col-span-7 sm:p-6">
          <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
            <FileText className="h-4 w-4 text-shop-dark-green" />
            <h3 className="text-sm font-bold text-slate-900">
              Submitted information
            </h3>
          </div>
          <dl className="grid gap-4 text-xs sm:grid-cols-2">
            {(
              [
                [
                  "Full name",
                  `${application.submittedData.firstName} ${application.submittedData.lastName}`,
                ],
                ["Email", application.submittedData.email],
                ["Phone", application.submittedData.phone],
                ["Address", application.submittedData.address],
                [
                  "City / State",
                  [
                    application.submittedData.city,
                    application.submittedData.state,
                  ]
                    .filter(Boolean)
                    .join(", "),
                ],
                [
                  "Licence / permit",
                  application.submittedData.licenceOrPermitNumber,
                ],
                [
                  "Vehicle",
                  `${application.submittedData.vehicleMake} ${application.submittedData.vehicleModel}`,
                ],
                ["Vehicle type", application.submittedData.vehicleType],
                [
                  "Registration",
                  application.submittedData.vehicleRegistrationNumber,
                ],
                ["Ownership", application.submittedData.vehicleOwnership],
                [
                  "Emergency contact",
                  application.submittedData.emergencyContactName,
                ],
                [
                  "Emergency phone",
                  application.submittedData.emergencyContactPhone,
                ],
              ] as [string, string][]
            ).map(([name, value]) => (
              <div key={name}>
                <dt className="font-semibold text-slate-400">{name}</dt>
                <dd className="mt-1 wrap-break-word text-sm font-medium text-slate-800">
                  {value || "—"}
                </dd>
              </div>
            ))}
          </dl>
          <div className="border-t border-slate-100 pt-4">
            <p className="text-xs font-semibold text-slate-400">
              Preferred service zones
            </p>
            <p className="mt-1 text-sm text-slate-700">
              {application.submittedData.preferredZoneIds.length} zone(s)
              selected
            </p>
          </div>
        </section>

        <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs lg:col-span-5 sm:p-6">
          <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
            <ShieldCheck className="h-4 w-4 text-shop-dark-green" />
            <h3 className="text-sm font-bold text-slate-900">
              Supporting documents
            </h3>
          </div>
          {application.documents.length === 0 ? (
            <p className="text-sm text-slate-500">
              No documents are attached to this application.
            </p>
          ) : (
            <ul className="space-y-3">
              {application.documents.map((document) => (
                <li
                  key={document.id}
                  className="flex items-start justify-between gap-3"
                >
                  <div className="min-w-0">
                    <p className="wrap-break-wordbreak-words text-xs font-semibold text-slate-800">
                      {document.originalFilename}
                    </p>
                    <p className="mt-1 text-[11px] capitalize text-slate-500">
                      {document.documentType.replace(/_/g, " ")} ·{" "}
                      {document.documentStatus}
                    </p>
                    {document.reviewNote && (
                      <p className="mt-1 text-xs text-rose-700">
                        {document.reviewNote}
                      </p>
                    )}
                  </div>
                  {document.documentStatus !== "staged" && (
                    <button
                      type="button"
                      onClick={() => void openDocument(document.id)}
                      className="shrink-0 text-xs font-semibold text-shop-dark-green underline"
                    >
                      Preview
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs sm:p-6">
        <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
          <History className="h-4 w-4 text-shop-dark-green" />
          <h3 className="text-sm font-bold text-slate-900">
            Application activity
          </h3>
        </div>
        {application.timeline.length === 0 ? (
          <p className="mt-4 text-sm text-slate-500">
            No activity has been recorded yet.
          </p>
        ) : (
          <ol className="mt-4 space-y-4">
            {application.timeline.map((item) => (
              <li key={item.id} className="flex gap-3">
                <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-slate-100 text-slate-600">
                  {item.newState === "approved" ? (
                    <CheckCircle2 className="h-4 w-4" />
                  ) : (
                    <Clock3 className="h-4 w-4" />
                  )}
                </span>
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-slate-800">
                    {ACTION_LABELS[item.action] ||
                      item.action.replace(/_/g, " ").toLowerCase()}
                  </p>
                  <p className="mt-0.5 text-xs text-slate-500">
                    {new Date(item.createdAt).toLocaleString()}
                  </p>
                  {item.applicantFeedback && (
                    <p className="mt-2 whitespace-pre-line text-sm text-slate-700">
                      {item.applicantFeedback}
                    </p>
                  )}
                </div>
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}
