import React from "react";
import { getAdminApprovals } from "@/sanity/queries/adminQueries";
import { getAdminApplicationsList } from "@/lib/applications/service";
import DashboardHeader from "@/components/dashboard/DashboardHeader";
import ApprovalsHub from "@/components/dashboard/ApprovalsHub";
import VendorApplicationsQueue from "@/components/dashboard/VendorApplicationsQueue";
import LogisticsApplicationsQueue from "@/components/dashboard/LogisticsApplicationsQueue";
import { PermissionGuard } from "@/lib/permissionGuard";
import { permissions } from "@/lib/permissions";

export const dynamic = "force-dynamic";

interface AdminApprovalsPageProps {
  searchParams: Promise<{
    appStatus?: string;
    appPage?: string;
    logisticsStatus?: string;
    logisticsPage?: string;
  }>;
}

const AdminApprovalsPage = async ({
  searchParams,
}: AdminApprovalsPageProps) => {
  const sp = await searchParams;
  const appPage = sp.appPage ? parseInt(sp.appPage, 10) || 1 : 1;
  const appStatus = sp.appStatus || "all";
  const logisticsPage = sp.logisticsPage
    ? parseInt(sp.logisticsPage, 10) || 1
    : 1;
  const logisticsStatus = sp.logisticsStatus || "all";

  const [
    { pendingVendors, suspendedVendors, rejectedVendors },
    applicationsData,
    logisticsApplicationsData,
  ] = await Promise.all([
    getAdminApprovals(),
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
  ]);

  return (
    <PermissionGuard permission={permissions.approvals_view}>
      <div className="space-y-8 pb-12">
        <DashboardHeader
          title="Administrative Approvals Queue"
          description="Verify vendor onboarding applications, confidential supporting documents, and legacy merchant store moderation."
        />

        <VendorApplicationsQueue
          items={applicationsData.items}
          total={applicationsData.total}
          page={applicationsData.page}
          totalPages={applicationsData.totalPages}
          counts={applicationsData.counts}
          baseApprovalsPath="/admin/approvals"
          activeStatus={appStatus}
          migrationPending={applicationsData.migrationPending}
        />

        <LogisticsApplicationsQueue
          items={logisticsApplicationsData.items}
          total={logisticsApplicationsData.total}
          page={logisticsApplicationsData.page}
          totalPages={logisticsApplicationsData.totalPages}
          counts={logisticsApplicationsData.counts}
          baseApprovalsPath="/admin/approvals"
          activeStatus={logisticsStatus}
          migrationPending={logisticsApplicationsData.migrationPending}
        />

        <div className="space-y-3">
          <div>
            <h2 className="text-base font-bold text-slate-900">
              Vendor Stores & Legacy Moderation Queue
            </h2>
            <p className="text-xs text-slate-500">
              Review Sanity merchant profiles, suspensions, and legacy
              submissions.
            </p>
          </div>
          <ApprovalsHub
            pendingVendors={pendingVendors ?? []}
            suspendedVendors={suspendedVendors ?? []}
            rejectedVendors={rejectedVendors ?? []}
          />
        </div>
      </div>
    </PermissionGuard>
  );
};

export default AdminApprovalsPage;
