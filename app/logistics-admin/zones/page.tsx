import { auth } from "@clerk/nextjs/server";
import { redirect } from "next/navigation";

import DeliveryZonesManager from "@/components/logistics-admin/DeliveryZonesManager";
import { getLogisticsAuthorization } from "@/lib/logistics/authorization";
import { permissions } from "@/lib/permissions";

export const dynamic = "force-dynamic";

export default async function LogisticsZonesPage() {
  const { userId } = await auth();

  if (!userId) redirect("/");

  const authorization = await getLogisticsAuthorization(
    userId,
    permissions.logistics_zones_manage,
  );

  if (!authorization.allowed) redirect("/");

  return <DeliveryZonesManager />;
}
