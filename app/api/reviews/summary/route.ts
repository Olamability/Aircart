import { NextRequest, NextResponse } from "next/server";

import { backendClient } from "@/sanity/lib/backendClient";
import { getCorsHeaders } from "@/lib/cors";

export async function OPTIONS(req: NextRequest) {
  return new NextResponse(null, {
    status: 204,
    headers: getCorsHeaders(req),
  });
}

export async function GET(req: NextRequest) {
  try {
    const ids = (req.nextUrl.searchParams.get("ids") ?? "")
      .split(",")
      .map((id) => id.trim())
      .filter(
        (id) => id.length > 0 && id.length <= 128 && !id.startsWith("drafts."),
      )
      .slice(0, 50);

    if (ids.length === 0) {
      return NextResponse.json(
        { summaries: {} },
        {
          headers: getCorsHeaders(req),
        },
      );
    }

    const rows = await backendClient.fetch<
      { productId: string; rating: number }[]
    >(
      `*[_type == "review" && status == "approved" && product._ref in $ids]{
        "productId": product._ref,
        rating
      }`,
      { ids },
    );

    const totals: Record<string, { sum: number; count: number }> = {};

    for (const review of rows ?? []) {
      const total = (totals[review.productId] ??= {
        sum: 0,
        count: 0,
      });

      total.sum += review.rating;
      total.count += 1;
    }

    const summaries = Object.fromEntries(
      Object.entries(totals).map(([id, total]) => [
        id,
        {
          averageRating: Number((total.sum / total.count).toFixed(1)),
          reviewCount: total.count,
        },
      ]),
    );

    const headers = getCorsHeaders(req);

    headers.set(
      "Cache-Control",
      "public, s-maxage=60, stale-while-revalidate=300",
    );

    return NextResponse.json({ summaries }, { headers });
  } catch (error) {
    console.error("GET review summaries error:", error);

    return NextResponse.json(
      { error: "Unable to retrieve review summaries." },
      {
        status: 500,
        headers: getCorsHeaders(req),
      },
    );
  }
}
