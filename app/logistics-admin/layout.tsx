import type { ReactNode } from "react";
import { auth } from "@clerk/nextjs/server";
import { redirect } from "next/navigation";

import DashboardLayoutShell from "@/components/dashboard/DashboardLayoutShell";
import { logisticsAdminNavigation } from "@/constants/logisticsDashboard";
import { getVisibleNavigation } from "@/lib/dashboardNavigation";
import { getLogisticsAuthorization } from "@/lib/logistics/authorization";
import { permissions } from "@/lib/permissions";

export default async function LogisticsAdminLayout({
  children,
}: {
  children: ReactNode;
}) {
  const { userId } = await auth();

  if (!userId) {
    redirect("/");
  }

  const authorization = await getLogisticsAuthorization(
    userId,
    permissions.logistics_dashboard_view,
  );

  if (!authorization.allowed) {
    redirect("/");
  }

  const navigation = await getVisibleNavigation(
    [...logisticsAdminNavigation],
  );

  return (
    <DashboardLayoutShell
      navigation={navigation}
      roleTitle="Spaazr Logistics"
      dashboardRoot="/logistics-admin"
      badgeLabel="Logistics Operations"
      badgeColor="bg-orange-50 text-orange-700 border-orange-200"
    >
      {children}
    </DashboardLayoutShell>
  );
}
