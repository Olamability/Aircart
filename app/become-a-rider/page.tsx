import { auth, currentUser } from "@clerk/nextjs/server";
import { SignInButton } from "@clerk/nextjs";
import LandingHeader from "@/components/landing/LandingHeader";
import Footer from "@/components/Footer";
import { LogisticsApplicationEntry } from "@/components/applications/LogisticsApplicationEntry";
import ApplicantLogisticsApplicationClient from "@/components/applications/ApplicantLogisticsApplicationClient";
import { getApplicantLatestApplication } from "@/lib/applications/service";
import type { LogisticsApplicationData } from "@/lib/applications/types";
import { getDriverOperationalCapabilityForUser } from "@/lib/capabilities";

export default async function BecomeARiderPage() {
  const { userId } = await auth();

  if (!userId) {
    return (
      <>
        <LandingHeader />
        <main className="mx-auto max-w-3xl px-4 py-20 text-center">
          <h1 className="text-3xl font-bold">Become a Spaazr Dispatch Rider</h1>
          <p className="mt-4 text-gray-600">
            Sign in or create your Spaazr account to start your dispatch-rider
            application.
          </p>
          <div className="mt-8">
            <SignInButton mode="modal">
              <button className="rounded-lg bg-green-800 px-6 py-3 font-semibold text-white">
                Sign in to apply
              </button>
            </SignInButton>
          </div>
        </main>
        <Footer />
      </>
    );
  }

  const [user, application, capability] = await Promise.all([
    currentUser(),
    getApplicantLatestApplication<LogisticsApplicationData>(userId, "rider"),
    getDriverOperationalCapabilityForUser(userId),
  ]);

  if (application && !["rejected", "withdrawn"].includes(application.status)) {
    return (
      <>
        <LandingHeader />
        <ApplicantLogisticsApplicationClient
          application={application}
          type="rider"
          hasActiveCapability={
            capability.authorized && capability.capability === "rider"
          }
        />
        <Footer />
      </>
    );
  }

  const email = user?.emailAddresses.find(
    (item) => item.id === user.primaryEmailAddressId,
  )?.emailAddress;

  return (
    <>
      <LandingHeader />
      <LogisticsApplicationEntry
        type="rider"
        defaultValues={{
          firstName: user?.firstName ?? "",
          lastName: user?.lastName ?? "",
          email: email ?? "",
        }}
      />
      <Footer />
    </>
  );
}
