import Link from "next/link";
import LogisticsApplicationForm from "@/components/applications/LogisticsApplicationForm";

type Props = {
  type: "driver" | "rider";
  defaultValues?: {
    firstName?: string;
    lastName?: string;
    email?: string;
  };
};

export function LogisticsApplicationEntry({ type, defaultValues }: Props) {
  const isDriver = type === "driver";
  const title = isDriver
    ? "Become a Spaazr Driver"
    : "Become a Spaazr Dispatch Rider";

  return (
    <main className="mx-auto w-full max-w-5xl px-4 py-12">
      <div className="mb-8">
        <Link
          href="/"
          className="text-sm font-medium text-green-800 hover:underline"
        >
          ← Back to Spaazr
        </Link>
        <p className="mt-6 text-sm font-semibold uppercase tracking-wider text-orange-600">
          Spaazr Logistics
        </p>
        <h1 className="mt-2 text-3xl font-bold tracking-tight text-gray-900">
          {title}
        </h1>
        <p className="mt-3 max-w-2xl text-gray-600">
          {isDriver
            ? "Apply to join the Spaazr Logistics driver network. Submit your details and supporting documents for review. You can track your application from your account."
            : "Apply to join the Spaazr Logistics dispatch-rider network. Submit your details and supporting documents for review. You can track your application from your account."}
        </p>
      </div>

      <LogisticsApplicationForm type={type} defaultValues={defaultValues} />

      <p className="mt-8 text-sm text-gray-500">
        Already submitted an application?{" "}
        <Link
          href={`/account/applications/logistics/${type}`}
          className="font-medium text-green-800 hover:underline"
        >
          View your application
        </Link>
      </p>
    </main>
  );
}
