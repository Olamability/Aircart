import { auth } from "@clerk/nextjs/server";
import { redirect } from "next/navigation";

import PricingRulesManager from "@/components/logistics-admin/PricingRulesManager";
import { getLogisticsAuthorization } from "@/lib/logistics/authorization";
import { permissions } from "@/lib/permissions";

export const dynamic = "force-dynamic";

export default async function LogisticsPricingPage() {
  const { userId } = await auth();

  if (!userId) redirect("/");

  const authorization = await getLogisticsAuthorization(
    userId,
    permissions.logistics_pricing_view,
  );

  if (!authorization.allowed) redirect("/");

  return <PricingRulesManager />;
}
