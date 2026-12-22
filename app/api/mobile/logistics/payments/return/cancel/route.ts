import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function getWebCancelledUrl(shipmentId: string | null) {
  const baseUrl = process.env.NEXT_PUBLIC_BASE_URL;

  if (!baseUrl) {
    throw new Error("NEXT_PUBLIC_BASE_URL is not configured.");
  }

  const url = new URL(
    "/logistics/payment/cancelled",
    baseUrl.replace(/\/+$/, "") + "/",
  );

  if (shipmentId && UUID_PATTERN.test(shipmentId)) {
    url.searchParams.set("shipment_id", shipmentId);
  }

  return url;
}

export async function GET(request: NextRequest) {
  const platform = request.nextUrl.searchParams.get("platform");
  const shipmentId = request.nextUrl.searchParams.get("shipment_id");

  try {
    if (platform === "ios" || platform === "android") {
      const deepLink = new URL("spaazr://logistics/payment/return");
      deepLink.searchParams.set("outcome", "cancelled");

      if (shipmentId && UUID_PATTERN.test(shipmentId)) {
        deepLink.searchParams.set("shipment_id", shipmentId);
      }

      return NextResponse.redirect(deepLink, 303);
    }

    return NextResponse.redirect(getWebCancelledUrl(shipmentId), 303);
  } catch (error) {
    console.error("Logistics payment cancellation redirect failed:", error);

    return NextResponse.json(
      { error: "Unable to process the cancellation return." },
      { status: 500 },
    );
  }
}
