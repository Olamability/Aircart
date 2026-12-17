import { auth, currentUser } from "@clerk/nextjs/server";
import { notFound, redirect } from "next/navigation";
import Header from "@/components/Header";
import Footer from "@/components/Footer";
import LogisticsApplicationForm from "@/components/applications/LogisticsApplicationForm";
import ApplicantLogisticsApplicationClient from "@/components/applications/ApplicantLogisticsApplicationClient";
import { getApplicantLatestApplication } from "@/lib/applications/service";
import type { LogisticsApplicationData } from "@/lib/applications/types";
import { getDriverOperationalCapabilityForUser } from "@/lib/capabilities";

type Props = {
  params: Promise<{ type: string }>;
};

export default async function LogisticsApplicationAccountPage({
  params,
}: Props) {
  const { type } = await params;

  if (type !== "driver" && type !== "rider") notFound();

  const { userId } = await auth();

  if (!userId) {
    redirect(type === "driver" ? "/become-a-driver" : "/become-a-rider");
  }

  const [user, application, capability] = await Promise.all([
    currentUser(),
    getApplicantLatestApplication<LogisticsApplicationData>(userId, type),
    getDriverOperationalCapabilityForUser(userId),
  ]);

  const email = user?.emailAddresses.find(
    (item) => item.id === user.primaryEmailAddressId,
  )?.emailAddress;

  return (
    <>
      <Header />
      <main className="min-h-[60vh]">
        {application ? (
          <ApplicantLogisticsApplicationClient
            application={application}
            type={type}
            hasActiveCapability={
              capability.authorized && capability.capability === type
            }
          />
        ) : (
          <div className="mx-auto max-w-5xl px-4 py-10">
            <h1 className="mb-6 text-2xl font-bold">
              {type === "driver"
                ? "Driver application"
                : "Dispatch rider application"}
            </h1>
            <LogisticsApplicationForm
              type={type}
              defaultValues={{
                firstName: user?.firstName ?? "",
                lastName: user?.lastName ?? "",
                email: email ?? "",
              }}
            />
          </div>
        )}
      </main>
      <Footer />
    </>
  );
}
