import { permissions } from "@/lib/permissions";

export const logisticsAdminNavigation = [
  {
    title: "Dashboard",
    href: "/logistics-admin",
  },
  {
    title: "Drivers",
    href: "/logistics-admin/drivers",
    permission: permissions.logistics_drivers_manage,
  },
  {
    title: "Driver Service Zones",
    href: "/logistics-admin/driver-zones",
    permission: permissions.logistics_drivers_manage,
  },
  {
    title: "Vehicles",
    href: "/logistics-admin/vehicles",
    permission: permissions.logistics_vehicles_view,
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
