import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { getCurrentVendorCapability } from "./capabilities";

export const VendorCapabilityGuard = async ({
  children,
}: {
  children: ReactNode;
}) => {
  const authz = await getCurrentVendorCapability();

  if (!authz || !authz.canAccessVendorWorkspace) {
    redirect("/");
  }

  return children;
};
