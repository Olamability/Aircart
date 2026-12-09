import { auth } from "@clerk/nextjs/server";
import { redirect } from "next/navigation";

import VehiclesManager from "@/components/logistics-admin/VehiclesManager";
import { getLogisticsAuthorization } from "@/lib/logistics/authorization";
import { permissions } from "@/lib/permissions";

export const dynamic = "force-dynamic";

export default async function LogisticsVehiclesPage() {
  const { userId } = await auth();

  if (!userId) redirect("/");

  const authorization = await getLogisticsAuthorization(
    userId,
    permissions.logistics_vehicles_view,
  );

  if (!authorization.allowed) redirect("/");

  return <VehiclesManager />;
}
