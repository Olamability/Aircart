import LogisticsPaymentResultClient from "./result-client";

interface PageProps {
  searchParams: Promise<{
    shipment_id?: string | string[];
  }>;
}

export default async function LogisticsPaymentResultPage({
  searchParams,
}: PageProps) {
  const params = await searchParams;

  const shipmentId = Array.isArray(params.shipment_id)
    ? (params.shipment_id[0] ?? "")
    : (params.shipment_id ?? "");

  return <LogisticsPaymentResultClient shipmentId={shipmentId} />;
}
