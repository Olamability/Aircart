import Link from "next/link";
import { auth } from "@clerk/nextjs/server";
import { redirect } from "next/navigation";
import { ArrowLeft, ArrowRight, FileCheck2, Store } from "lucide-react";
import Header from "@/components/Header";
import Footer from "@/components/Footer";
import ApplicantVendorApplicationClient from "@/components/applications/ApplicantVendorApplicationClient";
import { getApplicantLatestApplication } from "@/lib/applications/service";
import { getCurrentVendorCapability } from "@/lib/capabilities";
import type { VendorApplicationData } from "@/lib/applications/types";

export const dynamic = "force-dynamic";

export default async function AccountVendorApplicationPage() {
  const { userId } = await auth();
  if (!userId) {
    redirect("/become-a-partner/vendor");
  }

  const [application, vendorAuth] = await Promise.all([
    getApplicantLatestApplication<VendorApplicationData>(userId, "vendor"),
    getCurrentVendorCapability(),
  ]);

  const hasVendorCapability = Boolean(vendorAuth?.hasVendorCapability);

  return (
    <div className="flex min-h-screen flex-col bg-shop-light-bg">
      <Header />

      <main className="flex-1 py-8 sm:py-10">
        <div className="mx-auto max-w-6xl space-y-6 px-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Link
              href="/account"
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-shop-dark-green transition"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to My Account
            </Link>

            {hasVendorCapability && (
              <Link
                href="/vendor"
                className="inline-flex items-center gap-1.5 rounded-lg bg-shop-dark-green px-3.5 py-2 text-xs font-bold text-white hover:bg-shop-light-green transition"
              >
                <Store className="h-3.5 w-3.5" />
                Merchant Portal
              </Link>
            )}
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
            <h1 className="text-2xl font-bold text-shop-dark-green sm:text-3xl">
              Vendor Onboarding Application
            </h1>
            <p className="mt-1 text-sm text-slate-500">
              Track verification status, inspect submitted documents, and respond
              to reviewer requests.
            </p>
          </div>

          {!application ? (
            <section className="rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-xs sm:p-12">
              <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-emerald-50 text-shop-dark-green">
                <FileCheck2 className="h-7 w-7" />
              </div>
              <h2 className="mt-4 text-lg font-bold text-slate-900">
                No Vendor Application Found
              </h2>
              <p className="mx-auto mt-2 max-w-md text-sm text-slate-500">
                You haven&apos;t submitted a vendor onboarding application on this
                account yet.
              </p>
              <div className="mt-6">
                <Link
                  href="/become-a-partner/vendor"
                  className="inline-flex items-center gap-2 rounded-xl bg-shop-dark-green px-5 py-3 text-sm font-bold text-white hover:bg-shop-light-green transition"
                >
                  Apply to Become a Vendor
                  <ArrowRight className="h-4 w-4" />
                </Link>
              </div>
            </section>
          ) : (
            <ApplicantVendorApplicationClient
              application={application}
              hasVendorCapability={hasVendorCapability}
            />
          )}
        </div>
      </main>

      <Footer />
    </div>
  );
}
