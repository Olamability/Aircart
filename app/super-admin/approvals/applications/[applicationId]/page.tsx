import Link from "next/link";
import { notFound } from "next/navigation";
import { auth } from "@clerk/nextjs/server";
import { ArrowLeft } from "lucide-react";
import { PermissionGuard } from "@/lib/permissionGuard";
import { permissions } from "@/lib/permissions";
import { getAdminApplicationDetail } from "@/lib/applications/service";
import type {
  LogisticsApplicationData,
  VendorApplicationData,
} from "@/lib/applications/types";
import DashboardHeader from "@/components/dashboard/DashboardHeader";
import StatusBadge from "@/components/dashboard/StatusBadge";
import PlatformApplicationReviewClient from "@/components/dashboard/PlatformApplicationReviewClient";
import LogisticsApplicationReviewClient from "@/components/dashboard/LogisticsApplicationReviewClient";

export const dynamic = "force-dynamic";

export default async function SuperAdminApplicationDetailPage({
  params,
}: {
  params: Promise<{ applicationId: string }>;
}) {
  const { applicationId } = await params;
  const [{ userId }, application] = await Promise.all([
    auth(),
    getAdminApplicationDetail(applicationId),
  ]);

  if (!application) {
    notFound();
  }

  const applicantProfileHref = `/super-admin/users/${application.applicantClerkUserId}`;
  let title: string;
  let description: string;
  let reviewContent: React.ReactNode;

  if (application.applicationType === "vendor") {
    const vendorApplication = application as typeof application & {
      submittedData: VendorApplicationData;
    };

    title = vendorApplication.submittedData.businessName;
    description = `Vendor Onboarding Application · ${application.applicationReference}`;
    reviewContent = (
      <PlatformApplicationReviewClient
        application={vendorApplication}
        reviewerClerkUserId={userId || ""}
        applicantProfileHref={applicantProfileHref}
      />
    );
  } else if (
    application.applicationType === "driver" ||
    application.applicationType === "rider"
  ) {
    const logisticsApplication = application as typeof application & {
      submittedData: LogisticsApplicationData;
    };

    const applicantName = [
      logisticsApplication.submittedData.firstName,
      logisticsApplication.submittedData.lastName,
    ]
      .filter(Boolean)
      .join(" ");

    title = `${application.applicationType === "driver" ? "Driver" : "Dispatch Rider"} Application`;
    description = `${applicantName} · ${application.applicationReference}`;
    reviewContent = (
      <LogisticsApplicationReviewClient
        application={logisticsApplication}
        reviewerClerkUserId={userId || ""}
        applicantProfileHref={applicantProfileHref}
      />
    );
  } else {
    notFound();
  }

  return (
    <PermissionGuard permission={permissions.approvals_view}>
      <div className="space-y-6 pb-12">
        <Link
          href="/super-admin/approvals"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-500 transition hover:text-slate-800"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to Approvals Queue
        </Link>

        <DashboardHeader
          title={title}
          description={description}
          badge={<StatusBadge status={application.status} />}
        />

        {reviewContent}
      </div>
    </PermissionGuard>
  );
}
