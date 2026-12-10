import { auth } from "@clerk/nextjs/server";
import { redirect } from "next/navigation";

import DriversManager from "@/components/logistics-admin/DriversManager";
import { getLogisticsAuthorization } from "@/lib/logistics/authorization";
import { permissions } from "@/lib/permissions";

export const dynamic = "force-dynamic";

export default async function LogisticsDriversPage() {
  const { userId } = await auth();

  if (!userId) {
    redirect("/");
  }

  const [viewAuthorization, manageAuthorization, verifyAuthorization] =
    await Promise.all([
      getLogisticsAuthorization(userId, permissions.logistics_drivers_view),
      getLogisticsAuthorization(userId, permissions.logistics_drivers_manage),
      getLogisticsAuthorization(
        userId,
        permissions.logistics_driver_verification,
      ),
    ]);

  if (
    !viewAuthorization.allowed ||
    (!manageAuthorization.allowed && !verifyAuthorization.allowed)
  ) {
    redirect("/");
  }

  return <DriversManager />;
}
