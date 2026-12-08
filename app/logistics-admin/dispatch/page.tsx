import { auth } from "@clerk/nextjs/server";
import { redirect } from "next/navigation";

import DispatchManager from "@/components/logistics-admin/DispatchManager";
import { getLogisticsAuthorization } from "@/lib/logistics/authorization";
import { permissions } from "@/lib/permissions";

export const dynamic = "force-dynamic";

export default async function LogisticsDispatchPage() {
  const { userId } = await auth();

  if (!userId) {
    redirect("/");
  }

  const authorization = await getLogisticsAuthorization(
    userId,
    permissions.logistics_dispatch_view,
  );

  if (
    !authorization.allowed ||
    authorization.logisticsRoles.includes("driver")
  ) {
    redirect("/logistics-admin");
  }

  return <DispatchManager />;
}
