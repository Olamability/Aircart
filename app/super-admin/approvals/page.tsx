import React from "react";
import {
  AlertCircle,
  Store,
  Clock,
  CheckCircle2,
  XCircle,
  Ban,
} from "lucide-react";
import { PermissionGuard } from "@/lib/permissionGuard";
import { permissions } from "@/lib/permissions";
import { getAdminApprovals } from "@/sanity/queries/adminQueries";
import { getAdminApplicationsList } from "@/lib/applications/service";
import DashboardHeader from "@/components/dashboard/DashboardHeader";
import ApprovalsTabView from "@/components/dashboard/SuperAdminApprovalsTabView";
import VendorApplicationsQueue from "@/components/dashboard/VendorApplicationsQueue";
import LogisticsApplicationsQueue from "@/components/dashboard/LogisticsApplicationsQueue";

export const dynamic = "force-dynamic";

interface VendorRow {
  _id: string;
  businessName: string;
  email: string;
  logo?: { asset?: { _ref: string } };
  status: string;
  rejectionReason?: string;
  reviewedBy?: string;
  reviewedAt?: string;
  createdAt?: string;
}

interface ApprovalsData {
  pendingVendors: VendorRow[];
  suspendedVendors: VendorRow[];
  rejectedVendors: VendorRow[];
  approvedVendors: VendorRow[];
  counts: {
    total: number;
    pending: number;
    approved: number;
    rejected: number;
    suspended: number;
  };
}

interface SuperAdminApprovalsPageProps {
  searchParams: Promise<{
    appStatus?: string;
    appPage?: string;
    logisticsStatus?: string;
    logisticsPage?: string;
  }>;
}

const SuperAdminApprovalsPage = async ({
  searchParams,
}: SuperAdminApprovalsPageProps) => {
  const sp = await searchParams;
  const appPage = sp.appPage ? parseInt(sp.appPage, 10) || 1 : 1;
  const appStatus = sp.appStatus || "all";
  const logisticsPage = sp.logisticsPage
    ? parseInt(sp.logisticsPage, 10) || 1
    : 1;
  const logisticsStatus = sp.logisticsStatus || "all";

  const [data, applicationsData, logisticsApplicationsData] = await Promise.all(
    [
      getAdminApprovals() as Promise<ApprovalsData>,
      getAdminApplicationsList({
        applicationType: "vendor",
        status: appStatus,
        page: appPage,
        limit: 12,
      }),
      getAdminApplicationsList({
        applicationType: "logistics",
        status: logisticsStatus,
        page: logisticsPage,
        limit: 12,
      }),
    ],
  );

  const {
    pendingVendors,
    suspendedVendors,
    rejectedVendors,
    approvedVendors,
    counts,
  } = data;

  const kpis = [
    {
      label: "Vendor Stores",
      value: counts.total,
      icon: Store,
      color: "text-slate-600 bg-slate-100",
      urgent: false,
    },
    {
      label: "Onboarding Queue",
      value: applicationsData.counts.needsReview,
      icon: Clock,
      color: "text-amber-700 bg-amber-100",
      urgent: applicationsData.counts.needsReview > 0,
    },
    {
      label: "Approved Stores",
      value: counts.approved,
      icon: CheckCircle2,
      color: "text-emerald-700 bg-emerald-100",
      urgent: false,
    },
    {
      label: "Rejected Stores",
      value: counts.rejected,
      icon: XCircle,
      color: "text-rose-700 bg-rose-100",
      urgent: false,
    },
    {
      label: "Suspended Stores",
      value: counts.suspended,
      icon: Ban,
      color: "text-orange-700 bg-orange-100",
      urgent: false,
    },
  ];

  return (
    <PermissionGuard permission={permissions.approvals_view}>
      <div className="space-y-8 pb-12">
        <DashboardHeader
          title="Vendor Application Management"
          description="Review onboarding applications, inspect confidential verification documents, and manage merchant store statuses."
          badge={
            applicationsData.counts.needsReview + counts.pending > 0 ? (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-100 px-3 py-1 text-xs font-semibold text-amber-800 border border-amber-200">
                <AlertCircle className="h-3.5 w-3.5" />
                {applicationsData.counts.needsReview} application review(s)
                pending
              </span>
            ) : undefined
          }
        />

        {/* KPI bar */}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          {kpis.map((k) => {
            const Icon = k.icon;
            return (
              <div
                key={k.label}
                className={`rounded-xl border bg-white p-4 shadow-xs space-y-2 ${k.urgent ? "border-amber-300 ring-1 ring-amber-200" : "border-slate-200"}`}
              >
                <div
                  className={`inline-flex h-8 w-8 items-center justify-center rounded-lg ${k.color}`}
                >
                  <Icon className="h-4 w-4" />
                </div>
                <p className="text-2xl font-bold text-slate-900">{k.value}</p>
                <p className="text-xs text-slate-500">{k.label}</p>
              </div>
            );
          })}
        </div>

        <VendorApplicationsQueue
          items={applicationsData.items}
          total={applicationsData.total}
          page={applicationsData.page}
          totalPages={applicationsData.totalPages}
          counts={applicationsData.counts}
          baseApprovalsPath="/super-admin/approvals"
          activeStatus={appStatus}
          migrationPending={applicationsData.migrationPending}
        />

        <LogisticsApplicationsQueue
          items={logisticsApplicationsData.items}
          total={logisticsApplicationsData.total}
          page={logisticsApplicationsData.page}
          totalPages={logisticsApplicationsData.totalPages}
          counts={logisticsApplicationsData.counts}
          baseApprovalsPath="/super-admin/approvals"
          activeStatus={logisticsStatus}
          migrationPending={logisticsApplicationsData.migrationPending}
        />

        <div className="space-y-3">
          <div>
            <h2 className="text-base font-bold text-slate-900">
              Sanity Vendor Store Registry
            </h2>
            <p className="text-xs text-slate-500">
              Manage active, legacy pending, rejected, and suspended vendor
              storefronts.
            </p>
          </div>
          <ApprovalsTabView
            pendingVendors={pendingVendors}
            approvedVendors={approvedVendors}
            rejectedVendors={rejectedVendors}
            suspendedVendors={suspendedVendors}
            counts={counts}
          />
        </div>
      </div>
    </PermissionGuard>
  );
};

export default SuperAdminApprovalsPage;
