import Link from "next/link";
import { auth } from "@clerk/nextjs/server";
import { redirect } from "next/navigation";

import { getLogisticsAuthorization } from "@/lib/logistics/authorization";
import { permissions } from "@/lib/permissions";

const workspaceSections = [
  {
    title: "Drivers",
    description:
      "Onboard existing Spaazr accounts and monitor driver profile readiness.",
    href: "/logistics-admin/drivers",
    permission: permissions.logistics_drivers_manage,
  },
  {
    title: "Dispatch & Assignments",
    description:
      "Monitor dispatch operations, inspect assignment history, and coordinate driver and vehicle allocation.",
    href: "/logistics-admin/dispatch",
    permission: permissions.logistics_dispatch_view,
  },
  {
    title: "Delivery Zones",
    description: "Configure the locations where Spaazr Logistics operates.",
    href: "/logistics-admin/zones",
    permission: permissions.logistics_zones_manage,
  },
  {
    title: "Pricing",
    description: "Manage delivery pricing rules and their approval lifecycle.",
    href: "/logistics-admin/pricing",
    permission: permissions.logistics_pricing_view,
  },
];

export default async function LogisticsAdminPage() {
  const { userId } = await auth();

  if (!userId) redirect("/");

  const authorizationResults = await Promise.all(
    workspaceSections.map((section) =>
      getLogisticsAuthorization(userId, section.permission),
    ),
  );

  const visibleSections = workspaceSections.filter(
    (_, index) => authorizationResults[index].allowed,
  );

  return (
    <div className="space-y-8">
      <div>
        <p className="text-sm font-semibold uppercase tracking-wider text-shop-light-green">
          Operations workspace
        </p>
        <h1 className="mt-2 text-2xl font-bold text-slate-900 sm:text-3xl">
          Logistics Dashboard
        </h1>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-500">
          Manage Spaazr delivery operations, drivers, coverage, dispatch
          assignments, and pricing from one workspace.
        </p>
      </div>

      <div className="rounded-2xl border border-orange-200 bg-orange-50 p-5">
        <h2 className="font-semibold text-orange-900">Ondo State pilot</h2>
        <p className="mt-1 text-sm leading-6 text-orange-800">
          Akure is the first configured delivery zone. Additional locations and
          pricing will be enabled as operations and approved rates are prepared.
        </p>
      </div>

      {visibleSections.length > 0 ? (
        <section>
          <h2 className="text-lg font-bold text-slate-900">
            Operations management
          </h2>

          <div className="mt-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {visibleSections.map((section) => (
              <Link
                key={section.href}
                href={section.href}
                className="group rounded-2xl border border-slate-200 bg-white p-5 transition hover:border-shop-light-green hover:shadow-sm"
              >
                <h3 className="font-semibold text-slate-900 group-hover:text-shop-dark-green">
                  {section.title}
                </h3>
                <p className="mt-2 text-sm leading-6 text-slate-500">
                  {section.description}
                </p>
                <span className="mt-4 inline-flex text-sm font-semibold text-shop-light-green">
                  Open section →
                </span>
              </Link>
            ))}
          </div>
        </section>
      ) : (
        <p className="rounded-xl border border-slate-200 bg-white p-5 text-sm text-slate-600">
          You do not currently have access to any logistics management sections.
        </p>
      )}

      <p className="text-xs leading-5 text-slate-400">
        Access to each operational module is controlled by your Spaazr
        permissions and logistics role.
      </p>
    </div>
  );
}
