import React from "react";
import Link from "next/link";
import { auth } from "@clerk/nextjs/server";
import { redirect } from "next/navigation";
import { ArrowRight, FileCheck2, Store } from "lucide-react";
import Header from "@/components/Header";
import Footer from "@/components/Footer";
import { getAddresses } from "@/actions/address";
import AddressList from "@/components/AddressList";
import StatusBadge from "@/components/dashboard/StatusBadge";
import { getApplicantLatestApplication } from "@/lib/applications/service";
import { getCurrentVendorCapability } from "@/lib/capabilities";
import type {
  LogisticsApplicationData,
  VendorApplicationData,
} from "@/lib/applications/types";

export const dynamic = "force-dynamic";

const AccountPage = async () => {
  const { userId } = await auth();

  if (!userId) {
    redirect("/");
  }

  const [
    addresses,
    latestVendorApplication,
    latestDriverApplication,
    latestRiderApplication,
    vendorAuth,
  ] = await Promise.all([
    getAddresses(),
    getApplicantLatestApplication<VendorApplicationData>(userId, "vendor"),
    getApplicantLatestApplication<LogisticsApplicationData>(userId, "driver"),
    getApplicantLatestApplication<LogisticsApplicationData>(userId, "rider"),
    getCurrentVendorCapability(),
  ]);

  const hasVendorCapability = Boolean(vendorAuth?.hasVendorCapability);

  return (
    <div className="flex min-h-screen flex-col bg-shop-light-bg">
      <Header />

      <main className="flex-1 py-10">
        <div className="max-w-7xl mx-auto px-4 space-y-6">
          <div>
            <h1 className="text-2xl sm:text-3xl font-bold text-shop-dark-green">
              My Account
            </h1>

            <p className="text-sm text-shop-light-text mt-1">
              Manage your account, partner applications, and delivery addresses.
            </p>
          </div>

          {/* Partner & Vendor Applications Entry Card */}
          <section className="rounded-xl border border-slate-200 bg-white p-5 sm:p-6 shadow-xs">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-start gap-3.5">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-shop-dark-green">
                  <Store className="h-5 w-5" />
                </div>
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-base font-bold text-slate-900">
                      Partner & Vendor Applications
                    </h2>
                    {latestVendorApplication && (
                      <StatusBadge status={latestVendorApplication.status} />
                    )}
                  </div>
                  <p className="mt-1 text-xs text-slate-500 sm:text-sm">
                    {hasVendorCapability
                      ? "Your vendor operational capability is active. Access your Merchant Portal or review your application record."
                      : latestVendorApplication
                        ? `Reference ${latestVendorApplication.applicationReference} · Business: ${latestVendorApplication.submittedData.businessName}`
                        : "Interested in selling on Spaazr? Apply to open a verified merchant store without altering your account."}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                {hasVendorCapability && (
                  <Link
                    href="/vendor"
                    className="inline-flex items-center gap-1.5 rounded-xl bg-shop-dark-green px-4 py-2.5 text-xs font-bold text-white hover:bg-shop-light-green transition"
                  >
                    <Store className="h-3.5 w-3.5" />
                    Merchant Portal
                  </Link>
                )}

                {latestVendorApplication ? (
                  <Link
                    href="/account/applications/vendor"
                    className="inline-flex items-center gap-1.5 rounded-xl border border-shop-dark-green/30 bg-emerald-50/50 px-4 py-2.5 text-xs font-bold text-shop-dark-green hover:bg-shop-dark-green hover:text-white transition"
                  >
                    <FileCheck2 className="h-3.5 w-3.5" />
                    {latestVendorApplication.status === "changes_requested"
                      ? "Respond to Review Feedback"
                      : "View Vendor Application"}
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                ) : (
                  <Link
                    href="/become-a-partner/vendor"
                    className="inline-flex items-center gap-1.5 rounded-xl bg-shop-dark-green px-4 py-2.5 text-xs font-bold text-white hover:bg-shop-light-green transition"
                  >
                    Apply to Become a Vendor
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                )}
              </div>
            </div>
          </section>

          <section className="space-y-3">
            <div>
              <h2 className="text-lg font-bold text-shop-dark-green">
                Logistics Applications
              </h2>
              <p className="mt-1 text-sm text-shop-light-text">
                Apply to deliver with Spaazr using your existing account, or
                track an application you have already submitted.
              </p>
            </div>

            <div className="grid gap-4 md:grid-cols-2">
              {[
                {
                  type: "driver" as const,
                  title: "Driver Application",
                  description:
                    "Apply to deliver using an eligible car, van, or truck.",
                  application: latestDriverApplication,
                  applyHref: "/become-a-driver",
                },
                {
                  type: "rider" as const,
                  title: "Dispatch Rider Application",
                  description: "Apply to deliver using an eligible motorcycle.",
                  application: latestRiderApplication,
                  applyHref: "/become-a-rider",
                },
              ].map((item) => (
                <article
                  key={item.type}
                  className="flex flex-col justify-between gap-4 rounded-xl border border-slate-200 bg-white p-5 shadow-xs"
                >
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="font-bold text-slate-900">{item.title}</h3>
                      {item.application && (
                        <StatusBadge status={item.application.status} />
                      )}
                    </div>
                    <p className="mt-1 text-sm text-slate-500">
                      {item.application
                        ? `Reference ${item.application.applicationReference} � ${item.application.submittedData.vehicleType}`
                        : item.description}
                    </p>
                  </div>

                  <Link
                    href={
                      item.application
                        ? `/account/applications/logistics/${item.type}`
                        : item.applyHref
                    }
                    className="inline-flex w-fit items-center gap-1.5 rounded-xl bg-shop-dark-green px-4 py-2.5 text-xs font-bold text-white transition hover:bg-shop-light-green"
                  >
                    {item.application
                      ? item.application.status === "changes_requested"
                        ? "Respond to Review Feedback"
                        : "View Application"
                      : `Apply as ${item.type === "driver" ? "a Driver" : "a Dispatch Rider"}`}
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                </article>
              ))}
            </div>
          </section>

          <div className="bg-white rounded-xl border border-slate-200 p-4 sm:p-6 shadow-xs">
            <AddressList addresses={addresses} />
          </div>
        </div>
      </main>

      <Footer />
    </div>
  );
};

export default AccountPage;
