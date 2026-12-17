import Link from "next/link";
import { auth, currentUser } from "@clerk/nextjs/server";
import { SignInButton } from "@clerk/nextjs";
import {
  ArrowRight,
  CheckCircle2,
  Clock,
  FileCheck2,
  ShieldCheck,
  Store,
  UserCheck,
} from "lucide-react";
import LandingHeader from "@/components/landing/LandingHeader";
import Footer from "@/components/Footer";
import VendorApplicationForm from "@/components/applications/VendorApplicationForm";
import StatusBadge from "@/components/dashboard/StatusBadge";
import { getCurrentVendorCapability } from "@/lib/capabilities";
import { getApplicantLatestApplication } from "@/lib/applications/service";
import {
  ACTIVE_APPLICATION_STATUSES,
  type VendorApplicationData,
} from "@/lib/applications/types";

export const dynamic = "force-dynamic";

const ONBOARDING_STEPS = [
  {
    step: "1",
    title: "Submit Business Details",
    description:
      "Provide your store identity, dispatch location, and conditional CAC/TIN registration info.",
  },
  {
    step: "2",
    title: "Upload Verification Evidence",
    description:
      "Attach government ID or CAC certificates securely into private encrypted storage.",
  },
  {
    step: "3",
    title: "Administrative Review",
    description:
      "Our compliance team verifies your documents and sends updates or change requests.",
  },
  {
    step: "4",
    title: "Vendor Capability Activation",
    description:
      "Upon approval, your vendor capability and storefront are activated independently of your account role.",
  },
];

export default async function BecomeAVendorPage() {
  const [{ userId }, user] = await Promise.all([auth(), currentUser()]);

  const email = user?.emailAddresses?.[0]?.emailAddress || "";

  const [vendorAuth, latestApplication] = userId
    ? await Promise.all([
        getCurrentVendorCapability(),
        getApplicantLatestApplication<VendorApplicationData>(userId, "vendor"),
      ])
    : [null, null];

  const hasActiveApplication = Boolean(
    latestApplication &&
      ACTIVE_APPLICATION_STATUSES.includes(latestApplication.status),
  );
  const isApprovedVendor = Boolean(vendorAuth?.hasVendorCapability);

  return (
    <div className="flex min-h-screen flex-col bg-slate-50">
      <LandingHeader />

      <main className="flex-1 px-4 py-10 sm:px-6 lg:py-14">
        <div className="mx-auto max-w-5xl space-y-8">
          {/* Hero Header */}
          <section className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-shop-dark-green via-[#075232] to-[#042d1e] p-6 text-white shadow-md sm:p-10">
            <div className="relative z-10 max-w-3xl space-y-3">
              <div className="inline-flex items-center gap-2 rounded-full border border-white/20 bg-white/10 px-3.5 py-1 text-xs font-semibold text-emerald-100">
                <Store className="h-3.5 w-3.5 text-shop-darkOrange" />
                Spaazr Merchant Onboarding
              </div>
              <h1 className="text-2xl font-extrabold tracking-tight sm:text-4xl">
                Apply to Sell on Spaazr
              </h1>
              <p className="text-sm leading-relaxed text-emerald-50/85 sm:text-base">
                Join our verified marketplace network. Every vendor application
                undergoes verification before store publication and merchant
                capabilities are enabled.
              </p>
            </div>
          </section>

          {/* How It Works */}
          <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {ONBOARDING_STEPS.map((item) => (
              <div
                key={item.step}
                className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs"
              >
                <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-emerald-50 text-xs font-bold text-shop-dark-green">
                  {item.step}
                </span>
                <h2 className="mt-2.5 text-sm font-bold text-slate-900">
                  {item.title}
                </h2>
                <p className="mt-1 text-xs leading-relaxed text-slate-500">
                  {item.description}
                </p>
              </div>
            ))}
          </section>

          {/* Authentication / State Gate */}
          {!userId ? (
            <section className="rounded-3xl border border-slate-200 bg-white p-8 text-center shadow-xs sm:p-12">
              <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-emerald-50 text-shop-dark-green">
                <UserCheck className="h-7 w-7" />
              </div>
              <h2 className="mt-4 text-xl font-bold text-slate-900">
                Sign in to start your vendor application
              </h2>
              <p className="mx-auto mt-2 max-w-md text-sm text-slate-500">
                Use your existing Spaazr account to submit your application,
                track verification progress, and receive reviewer updates.
              </p>
              <div className="mt-6 flex flex-wrap justify-center gap-3">
                <SignInButton mode="modal">
                  <button
                    type="button"
                    className="inline-flex items-center gap-2 rounded-xl bg-shop-dark-green px-6 py-3 text-sm font-bold text-white shadow-sm transition hover:bg-shop-light-green"
                  >
                    Sign In to Continue
                    <ArrowRight className="h-4 w-4" />
                  </button>
                </SignInButton>
                <Link
                  href="/become-a-partner"
                  className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-5 py-3 text-sm font-semibold text-slate-700 hover:bg-slate-50 transition"
                >
                  Partner Overview
                </Link>
              </div>
            </section>
          ) : isApprovedVendor ? (
            <section className="rounded-3xl border border-emerald-200 bg-white p-8 shadow-xs sm:p-10 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-start gap-4">
                  <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-700">
                    <CheckCircle2 className="h-6 w-6" />
                  </div>
                  <div>
                    <h2 className="text-lg font-bold text-slate-900">
                      Vendor Capability Already Active
                    </h2>
                    <p className="mt-1 text-sm text-slate-600">
                      Your account already holds an active vendor capability.
                      You can manage products, orders, and your storefront from
                      the Merchant Portal.
                    </p>
                  </div>
                </div>
                <StatusBadge status="approved" />
              </div>
              <div className="flex flex-wrap gap-3 pt-2">
                <Link
                  href="/vendor"
                  className="inline-flex items-center gap-2 rounded-xl bg-shop-dark-green px-5 py-2.5 text-sm font-bold text-white hover:bg-shop-light-green transition"
                >
                  Open Merchant Portal
                  <ArrowRight className="h-4 w-4" />
                </Link>
                <Link
                  href="/account/applications/vendor"
                  className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-5 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 transition"
                >
                  <FileCheck2 className="h-4 w-4" />
                  View Application Record
                </Link>
              </div>
            </section>
          ) : hasActiveApplication && latestApplication ? (
            <section className="rounded-3xl border border-amber-200 bg-white p-8 shadow-xs sm:p-10 space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="flex items-start gap-4">
                  <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-amber-50 text-amber-700">
                    <Clock className="h-6 w-6" />
                  </div>
                  <div>
                    <p className="font-mono text-xs font-semibold text-slate-500">
                      Reference: {latestApplication.applicationReference}
                    </p>
                    <h2 className="mt-1 text-lg font-bold text-slate-900">
                      You have an active vendor application
                    </h2>
                    <p className="mt-1 text-sm text-slate-600">
                      Duplicate active vendor applications are prevented so your
                      submission stays tracked cleanly in one place.
                    </p>
                  </div>
                </div>
                <StatusBadge status={latestApplication.status} />
              </div>

              {latestApplication.status === "changes_requested" &&
                latestApplication.applicantFeedback && (
                  <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900">
                    <strong>Changes requested by reviewer:</strong>{" "}
                    {latestApplication.applicantFeedback}
                  </div>
                )}

              <div className="flex flex-wrap gap-3">
                <Link
                  href="/account/applications/vendor"
                  className="inline-flex items-center gap-2 rounded-xl bg-shop-dark-green px-5 py-2.5 text-sm font-bold text-white hover:bg-shop-light-green transition"
                >
                  {latestApplication.status === "changes_requested"
                    ? "Update & Resubmit Application"
                    : "Track Application Status"}
                  <ArrowRight className="h-4 w-4" />
                </Link>
                <Link
                  href="/account"
                  className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-5 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 transition"
                >
                  Go to My Account
                </Link>
              </div>
            </section>
          ) : (
            <div className="space-y-4">
              {latestApplication?.status === "rejected" && (
                <div className="rounded-2xl border border-rose-200 bg-rose-50/70 p-4 text-xs text-rose-900">
                  <strong>Previous application ({latestApplication.applicationReference}) was rejected:</strong>{" "}
                  {latestApplication.applicantFeedback ||
                    "You may address the issues and submit a fresh application below."}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-white px-5 py-3.5 text-xs text-slate-600">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="h-4 w-4 text-shop-dark-green" />
                  <span>
                    Applying as account:{" "}
                    <strong className="text-slate-900">{email || userId}</strong>
                  </span>
                </div>
                <Link
                  href="/account/applications/vendor"
                  className="font-semibold text-shop-dark-green hover:underline"
                >
                  View Previous Applications →
                </Link>
              </div>

              <VendorApplicationForm mode="create" defaultEmail={email} />
            </div>
          )}
        </div>
      </main>

      <Footer />
    </div>
  );
}
