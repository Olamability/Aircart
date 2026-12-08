import { permissions } from "@/lib/permissions";

export const logisticsAdminNavigation = [
  {
    title: "Dashboard",
    href: "/logistics-admin",
  },
  {
    title: "Dispatch & Assignments",
    href: "/logistics-admin/dispatch",
    permission: permissions.logistics_dispatch_view,
  },
  {
    title: "Delivery Zones",
    href: "/logistics-admin/zones",
    permission: permissions.logistics_zones_manage,
  },
  {
    title: "Pricing",
    href: "/logistics-admin/pricing",
    permission: permissions.logistics_pricing_view,
  },
] as const;
