import LogisticsPaymentResultClient from "./result-client";

interface PageProps {
  searchParams: Promise<{
    shipment_id?: string | string[];
    payment_id?: string | string[];
  }>;
}

export default async function LogisticsPaymentResultPage({
  searchParams,
}: PageProps) {
  const params = await searchParams;

  const shipmentId = Array.isArray(params.shipment_id)
    ? (params.shipment_id[0] ?? "")
    : (params.shipment_id ?? "");

  const paymentId = Array.isArray(params.payment_id)
    ? (params.payment_id[0] ?? "")
    : (params.payment_id ?? "");

  return (
    <LogisticsPaymentResultClient
      shipmentId={shipmentId}
      paymentId={paymentId}
    />
  );
}
