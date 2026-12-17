import React from "react";
import Link from "next/link";
import {
  ArrowLeft,
  ArrowRight,
  Building2,
  Clock,
  Eye,
  FileCheck2,
  AlertTriangle,
} from "lucide-react";
import StatusBadge from "@/components/dashboard/StatusBadge";
import EmptyState from "@/components/dashboard/EmptyState";
import type { AdminApplicationListItem } from "@/lib/applications/types";

interface VendorApplicationsQueueProps {
  items: AdminApplicationListItem[];
  total: number;
  page: number;
  totalPages: number;
  counts: {
    total: number;
    needsReview: number;
    changesRequested: number;
    approved: number;
    rejected: number;
  };
  baseApprovalsPath: "/admin/approvals" | "/super-admin/approvals";
  activeStatus?: string;
  migrationPending?: boolean;
}

const STATUS_TABS = [
  { key: "all", label: "All Applications" },
  { key: "needs_review", label: "Needs Review" },
  { key: "changes_requested", label: "Changes Requested" },
  { key: "approved", label: "Approved" },
  { key: "rejected", label: "Rejected" },
];

export default function VendorApplicationsQueue({
  items,
  total,
  page,
  totalPages,
  counts,
  baseApprovalsPath,
  activeStatus = "all",
  migrationPending = false,
}: VendorApplicationsQueueProps) {
  return (
    <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs sm:p-6">
      <div className="flex flex-col gap-3 border-b border-slate-100 pb-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-shop-dark-green">
            <FileCheck2 className="h-5 w-5" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-bold text-slate-900">
                Vendor Onboarding Applications
              </h2>
              {counts.needsReview > 0 && (
                <span className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-800">
                  <Clock className="h-3 w-3" />
                  {counts.needsReview} awaiting review
                </span>
              )}
            </div>
            <p className="mt-0.5 text-xs text-slate-500">
              End-to-end vendor applications with private compliance documents and
              audit history.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap gap-2 text-xs">
          <span className="rounded-lg bg-slate-100 px-2.5 py-1 font-semibold text-slate-700">
            Total: {counts.total}
          </span>
          <span className="rounded-lg bg-amber-50 px-2.5 py-1 font-semibold text-amber-800">
            Changes: {counts.changesRequested}
          </span>
          <span className="rounded-lg bg-emerald-50 px-2.5 py-1 font-semibold text-emerald-700">
            Approved: {counts.approved}
          </span>
          <span className="rounded-lg bg-rose-50 px-2.5 py-1 font-semibold text-rose-700">
            Rejected: {counts.rejected}
          </span>
        </div>
      </div>

      {migrationPending ? (
        <div className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
          <div>
            <p className="font-semibold">
              Shared applications migration not yet applied to this database
            </p>
            <p className="mt-0.5">
              Apply migration{" "}
              <code className="font-mono">
                20261211130000_shared_applications_and_vendor_onboarding.sql
              </code>{" "}
              to enable Supabase-backed onboarding applications. Legacy Sanity
              vendor approvals below remain active.
            </p>
          </div>
        </div>
      ) : (
        <>
          {/* Filter Tabs */}
          <div className="flex flex-wrap gap-2">
            {STATUS_TABS.map((tab) => {
              const selected = activeStatus === tab.key;
              return (
                <Link
                  key={tab.key}
                  href={`${baseApprovalsPath}?appStatus=${tab.key}`}
                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                    selected
                      ? "bg-shop-dark-green text-white shadow-xs"
                      : "border border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                  }`}
                >
                  {tab.label}
                </Link>
              );
            })}
          </div>

          {items.length === 0 ? (
            <EmptyState
              icon={Building2}
              title="No matching onboarding applications"
              description="Vendor applications submitted through /become-a-partner/vendor will appear here for review."
            />
          ) : (
            <>
              {/* Desktop Table */}
              <div className="hidden overflow-x-auto rounded-xl border border-slate-200 md:block">
                <table className="w-full text-left text-sm text-slate-600">
                  <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold uppercase tracking-wider text-slate-500">
                    <tr>
                      <th className="px-4 py-3">Reference</th>
                      <th className="px-4 py-3">Business & Contact</th>
                      <th className="px-4 py-3">Entity Type</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-4 py-3">Updated</th>
                      <th className="px-4 py-3 text-right">Inspect</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {items.map((item) => (
                      <tr key={item.id} className="hover:bg-slate-50/80 transition">
                        <td className="px-4 py-3.5">
                          <span className="font-mono text-xs font-bold text-slate-900 block">
                            {item.applicationReference}
                          </span>
                          <span className="text-[11px] text-slate-400">
                            Submission #{item.submissionCount}
                          </span>
                        </td>
                        <td className="px-4 py-3.5">
                          <span className="font-semibold text-slate-900 block">
                            {item.businessName}
                          </span>
                          <span className="text-xs text-slate-500">
                            {item.applicantEmail || "No email"}
                          </span>
                        </td>
                        <td className="px-4 py-3.5 text-xs capitalize text-slate-600">
                          {item.businessType.replace(/_/g, " ")}
                        </td>
                        <td className="px-4 py-3.5">
                          <StatusBadge status={item.status} />
                        </td>
                        <td className="px-4 py-3.5 text-xs text-slate-500 whitespace-nowrap">
                          {new Date(item.updatedAt).toLocaleDateString("en-US", {
                            month: "short",
                            day: "numeric",
                            year: "numeric",
                          })}
                        </td>
                        <td className="px-4 py-3.5 text-right">
                          <Link
                            href={`${baseApprovalsPath}/applications/${item.id}`}
                            className="inline-flex items-center gap-1 rounded-lg bg-shop-dark-green px-3 py-1.5 text-xs font-semibold text-white hover:bg-shop-light-green transition"
                          >
                            <Eye className="h-3.5 w-3.5" />
                            Review
                          </Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Mobile Cards */}
              <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 md:hidden">
                {items.map((item) => (
                  <div key={item.id} className="p-4 space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <span className="font-mono text-[11px] font-bold text-slate-500">
                          {item.applicationReference}
                        </span>
                        <p className="text-sm font-bold text-slate-900">
                          {item.businessName}
                        </p>
                      </div>
                      <StatusBadge status={item.status} />
                    </div>
                    <p className="text-xs text-slate-500">
                      {item.applicantEmail} ·{" "}
                      <span className="capitalize">
                        {item.businessType.replace(/_/g, " ")}
                      </span>
                    </p>
                    <div className="flex items-center justify-between border-t border-slate-100 pt-2 text-xs">
                      <span className="text-slate-400">
                        {new Date(item.updatedAt).toLocaleDateString()}
                      </span>
                      <Link
                        href={`${baseApprovalsPath}/applications/${item.id}`}
                        className="inline-flex items-center gap-1 font-semibold text-shop-dark-green hover:underline"
                      >
                        Review Application →
                      </Link>
                    </div>
                  </div>
                ))}
              </div>

              {/* Pagination */}
              {totalPages > 1 && (
                <div className="flex items-center justify-between pt-2 text-xs text-slate-500">
                  <span>
                    Page {page} of {totalPages} ({total} total)
                  </span>
                  <div className="flex gap-2">
                    {page > 1 && (
                      <Link
                        href={`${baseApprovalsPath}?appStatus=${activeStatus}&appPage=${page - 1}`}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50"
                      >
                        <ArrowLeft className="h-3.5 w-3.5" /> Prev
                      </Link>
                    )}
                    {page < totalPages && (
                      <Link
                        href={`${baseApprovalsPath}?appStatus=${activeStatus}&appPage=${page + 1}`}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50"
                      >
                        Next <ArrowRight className="h-3.5 w-3.5" />
                      </Link>
                    )}
                  </div>
                </div>
              )}
            </>
          )}
        </>
      )}
    </section>
  );
}
