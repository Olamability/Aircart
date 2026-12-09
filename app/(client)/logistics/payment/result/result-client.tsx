"use client";

import { useAuth } from "@clerk/nextjs";
import Link from "next/link";
import { useEffect, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Home,
  LoaderCircle,
  RefreshCw,
  RotateCcw,
} from "lucide-react";

interface PaymentStatusResponse {
  status: string;
  paid: boolean;
  shipment: {
    id: string;
    shipmentNumber: string;
    status: string;
    paymentStatus: string;
  };
  payment: {
    id: string;
    reference: string;
    amount: string | number;
    currency: string;
    status: string;
    checkoutExpiresAt: string | null;
    paidAt: string | null;
    failedAt: string | null;
    refundedAt: string | null;
    createdAt: string;
  };
}

type ViewState =
  | "loading"
  | "paid"
  | "pending"
  | "failed"
  | "cancelled"
  | "refunded"
  | "error"
  | "signed_out";

const TERMINAL_STATUSES = new Set(["paid", "failed", "cancelled", "refunded"]);

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function formatAmount(amount: string | number, currency: string): string {
  const value = Number(amount);

  if (!Number.isFinite(value)) {
    return `${amount} ${currency.toUpperCase()}`;
  }

  try {
    return new Intl.NumberFormat("en-NG", {
      style: "currency",
      currency: currency.toUpperCase(),
    }).format(value);
  } catch {
    return `${value.toFixed(2)} ${currency.toUpperCase()}`;
  }
}

function delay(milliseconds: number) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

export default function LogisticsPaymentResultClient({
  shipmentId,
  paymentId,
}: {
  shipmentId: string;
  paymentId: string;
}) {
  const { getToken, isLoaded, isSignedIn } = useAuth();

  const validShipmentId = UUID_PATTERN.test(shipmentId);
  const validPaymentId = UUID_PATTERN.test(paymentId);
  const validReferences = validShipmentId && validPaymentId;

  const [viewState, setViewState] = useState<ViewState>("loading");
  const [payment, setPayment] = useState<PaymentStatusResponse | null>(null);
  const [errorMessage, setErrorMessage] = useState("");
  const [retryKey, setRetryKey] = useState(0);
  const [checking, setChecking] = useState(true);

  const displayedViewState: ViewState = !isLoaded
    ? "loading"
    : !isSignedIn
      ? "signed_out"
      : !validReferences
        ? "error"
        : viewState;

  const displayedErrorMessage = !validShipmentId
    ? "The payment return did not contain a valid shipment reference."
    : !validPaymentId
      ? "The payment return did not contain a valid payment reference."
      : errorMessage;

  useEffect(() => {
    if (!isLoaded || !isSignedIn || !validReferences) return;

    let active = true;
    const controller = new AbortController();

    async function checkPayment() {
      setChecking(true);
      setViewState("loading");
      setErrorMessage("");
      setPayment(null);

      try {
        const token = await getToken();

        if (!token) {
          throw new Error(
            "Your session could not be verified. Please sign in again.",
          );
        }

        for (let attempt = 0; attempt < 16; attempt += 1) {
          if (!active) return;

          const query = new URLSearchParams({
            shipment_id: shipmentId,
            payment_id: paymentId,
          });

          const response = await fetch(
            `/api/mobile/logistics/payments/status?${query.toString()}`,
            {
              method: "GET",
              headers: {
                Authorization: `Bearer ${token}`,
                Accept: "application/json",
              },
              cache: "no-store",
              signal: controller.signal,
            },
          );

          const result = await response.json();

          if (!response.ok) {
            if (response.status === 401) {
              throw new Error(
                "Your session has expired. Please sign in again.",
              );
            }

            if (response.status === 403 || response.status === 404) {
              throw new Error(
                "You are not authorized to view this shipment payment, or the shipment/payment could not be found.",
              );
            }

            throw new Error(
              result.error || "Unable to retrieve payment status.",
            );
          }

          const data = result as PaymentStatusResponse;

          if (
            !data.shipment ||
            data.shipment.id !== shipmentId ||
            typeof data.paid !== "boolean" ||
            !data.payment ||
            data.payment.id !== paymentId
          ) {
            throw new Error(
              "The server returned an invalid shipment or payment response.",
            );
          }

          if (!active) return;

          setPayment(data);

          const status = data.paid ? "paid" : data.status;

          if (TERMINAL_STATUSES.has(status)) {
            setViewState(status as ViewState);
            return;
          }

          setViewState("pending");

          if (attempt < 15) {
            await delay(2500);
          }
        }
      } catch (error) {
        if (!active || controller.signal.aborted) return;

        setViewState("error");
        setErrorMessage(
          error instanceof Error
            ? error.message
            : "Unable to verify your payment.",
        );
      } finally {
        if (active) {
          setChecking(false);
        }
      }
    }

    void checkPayment();

    return () => {
      active = false;
      controller.abort();
    };
  }, [
    getToken,
    isLoaded,
    isSignedIn,
    shipmentId,
    paymentId,
    validReferences,
    retryKey,
  ]);

  const isPending = displayedViewState === "pending";
  const isPaid = displayedViewState === "paid";
  const isFailed = displayedViewState === "failed";
  const isCancelled = displayedViewState === "cancelled";
  const isRefunded = displayedViewState === "refunded";

  let title = "Verifying your payment";
  let description =
    "Please wait while Spaazr confirms your payment with our payment records.";
  let icon = <LoaderCircle className="h-11 w-11 animate-spin" />;
  let iconStyle = "bg-orange-100 text-orange-700";

  if (isPaid) {
    title = "Payment confirmed";
    description =
      "Your Logistics payment has been confirmed. Your shipment will continue through the Spaazr delivery process.";
    icon = <CheckCircle2 className="h-11 w-11" />;
    iconStyle = "bg-green-100 text-green-700";
  } else if (isPending) {
    title = "Payment confirmation pending";
    description =
      "Your checkout has returned, but payment confirmation is not yet available. We are checking the payment record. Please do not pay again while this status is pending.";
    icon = <Clock className="h-11 w-11" />;
    iconStyle = "bg-orange-100 text-orange-700";
  } else if (isFailed) {
    title = "Payment unsuccessful";
    description =
      "The payment provider has confirmed that this payment attempt was unsuccessful. You can return to Logistics to review your shipment.";
    icon = <AlertCircle className="h-11 w-11" />;
    iconStyle = "bg-red-100 text-red-700";
  } else if (isCancelled) {
    title = "Payment cancelled";
    description =
      "This payment attempt was cancelled. No successful payment has been recorded for this attempt.";
    icon = <RotateCcw className="h-11 w-11" />;
    iconStyle = "bg-orange-100 text-orange-700";
  } else if (isRefunded) {
    title = "Payment refunded";
    description =
      "The payment record indicates that this payment has been refunded.";
    icon = <RotateCcw className="h-11 w-11" />;
    iconStyle = "bg-slate-100 text-slate-700";
  } else if (displayedViewState === "error") {
    title = "Unable to verify payment";
    description = displayedErrorMessage;
    icon = <AlertCircle className="h-11 w-11" />;
    iconStyle = "bg-red-100 text-red-700";
  } else if (displayedViewState === "signed_out") {
    title = "Sign in to view payment status";
    description =
      "Your payment return has been received. Sign in to the Spaazr account associated with this shipment to view its verified payment status.";
    icon = <AlertCircle className="h-11 w-11" />;
    iconStyle = "bg-orange-100 text-orange-700";
  }

  return (
    <section className="mx-auto flex min-h-[65vh] max-w-3xl items-center justify-center px-4 py-12">
      <div className="w-full rounded-3xl border border-slate-100 bg-white p-6 text-center shadow-xl sm:p-10">
        <div
          className={`mx-auto flex h-20 w-20 items-center justify-center rounded-full ${iconStyle}`}
        >
          {icon}
        </div>

        <h1 className="mt-6 text-2xl font-extrabold text-shop-dark-green sm:text-3xl">
          {title}
        </h1>

        <p className="mx-auto mt-3 max-w-xl text-sm leading-7 text-slate-600">
          {description}
        </p>

        {payment && (
          <div className="mt-7 space-y-4 rounded-2xl bg-slate-50 p-5 text-left">
            <div className="flex items-center justify-between gap-4">
              <span className="text-sm text-slate-500">Shipment</span>
              <span className="text-sm font-semibold text-slate-900">
                {payment.shipment.shipmentNumber}
              </span>
            </div>

            <div className="flex items-center justify-between gap-4">
              <span className="text-sm text-slate-500">Payment reference</span>
              <span className="break-all text-right text-sm font-semibold text-slate-900">
                {payment.payment.reference}
              </span>
            </div>

            <div className="flex items-center justify-between gap-4">
              <span className="text-sm text-slate-500">Amount</span>
              <span className="text-sm font-bold text-slate-900">
                {formatAmount(payment.payment.amount, payment.payment.currency)}
              </span>
            </div>

            <div className="flex items-center justify-between gap-4">
              <span className="text-sm text-slate-500">Payment status</span>
              <span className="text-sm font-bold capitalize text-slate-900">
                {payment.status.replaceAll("_", " ")}
              </span>
            </div>
          </div>
        )}

        {isPending && !checking && (
          <p className="mt-4 text-xs leading-6 text-slate-500">
            Confirmation may take a little longer. You can safely leave this
            page and check your shipment again later.
          </p>
        )}

        <div className="mt-8 flex flex-col justify-center gap-3 sm:flex-row">
          {(isPending || displayedViewState === "error") && (
            <button
              type="button"
              onClick={() => setRetryKey((value) => value + 1)}
              disabled={checking}
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-shop-dark-green px-5 py-3 text-sm font-semibold text-white transition hover:bg-[#052F20] disabled:cursor-not-allowed disabled:opacity-60"
            >
              {checking ? (
                <LoaderCircle className="h-4 w-4 animate-spin" />
              ) : (
                <RefreshCw className="h-4 w-4" />
              )}
              Check payment again
            </button>
          )}

          <Link
            href="/"
            className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 px-5 py-3 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"
          >
            <Home className="h-4 w-4" />
            Return home
          </Link>
        </div>

        {displayedViewState === "signed_out" && (
          <p className="mt-5 text-xs text-slate-500">
            After signing in, reopen this payment result page to check the
            latest status.
          </p>
        )}
      </div>
    </section>
  );
}
