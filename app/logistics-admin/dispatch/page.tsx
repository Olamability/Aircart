import { auth } from "@clerk/nextjs/server";
import { redirect } from "next/navigation";

import DispatchManager from "@/components/logistics-admin/DispatchManager";
import DispatchAssignmentWorkbench from "@/components/logistics-admin/DispatchAssignmentWorkbench";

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

  if (!authorization.staffAllowed) {
    redirect("/logistics-admin");
  }

  const assignmentAuthorization = await getLogisticsAuthorization(
    userId,
    permissions.logistics_assignments_manage,
  );

  const canManageAssignments = assignmentAuthorization.staffAllowed;

  return (
    <div className="space-y-6">
      {canManageAssignments && <DispatchAssignmentWorkbench />}
      <DispatchManager />
    </div>
  );
}
