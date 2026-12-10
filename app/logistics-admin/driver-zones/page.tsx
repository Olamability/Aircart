import { auth } from "@clerk/nextjs/server";
import { redirect } from "next/navigation";

import DriverZonesManager from "@/components/logistics-admin/DriverZonesManager";
import { getLogisticsAuthorization } from "@/lib/logistics/authorization";
import { permissions } from "@/lib/permissions";

export const dynamic = "force-dynamic";

export default async function LogisticsDriverZonesPage() {
  const { userId } = await auth();

  if (!userId) redirect("/");

  const authorization = await getLogisticsAuthorization(
    userId,
    permissions.logistics_drivers_manage,
  );

  if (!authorization.allowed) redirect("/");

  return <DriverZonesManager />;
}
