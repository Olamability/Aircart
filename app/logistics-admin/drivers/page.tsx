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

  const authorization = await getLogisticsAuthorization(
    userId,
    permissions.logistics_drivers_manage,
  );

  if (!authorization.allowed) {
    redirect("/");
  }

  return <DriversManager />;
}
