import Link from "next/link";
import { Home, XCircle } from "lucide-react";

export default function LogisticsPaymentCancelledPage() {
  return (
    <section className="mx-auto flex min-h-[65vh] max-w-3xl items-center justify-center px-4 py-12">
      <div className="w-full rounded-3xl border border-slate-100 bg-white p-6 text-center shadow-xl sm:p-10">
        <div className="mx-auto flex h-20 w-20 items-center justify-center rounded-full bg-orange-100 text-orange-700">
          <XCircle className="h-11 w-11" />
        </div>

        <h1 className="mt-6 text-2xl font-extrabold text-shop-dark-green sm:text-3xl">
          Checkout cancelled
        </h1>

        <p className="mx-auto mt-3 max-w-xl text-sm leading-7 text-slate-600">
          You left the payment checkout before completing the process. No
          payment success has been assumed.
        </p>

        <div className="mt-6 rounded-2xl bg-slate-50 p-5 text-sm leading-7 text-slate-600">
          Your payment record may remain pending until the payment provider
          confirms the checkout outcome. You can check your shipment status
          again from Spaazr.
        </div>

        <Link
          href="/"
          className="mt-8 inline-flex items-center justify-center gap-2 rounded-xl bg-shop-dark-green px-6 py-3 text-sm font-semibold text-white transition hover:bg-[#052F20]"
        >
          <Home className="h-4 w-4" />
          Return to Spaazr
        </Link>
      </div>
    </section>
  );
}
