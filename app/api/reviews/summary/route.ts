import { NextResponse } from "next/server";
import { backendClient } from "@/sanity/lib/backendClient";

export async function GET(req: Request) {
  const ids = (new URL(req.url).searchParams.get("ids") ?? "")
    .split(",")
    .map((id) => id.trim())
    .filter((id) => id && id.length <= 128 && !id.startsWith("drafts."))
    .slice(0, 50);

  if (ids.length === 0) return NextResponse.json({ summaries: {} });

  const rows = await backendClient.fetch<
    { productId: string; rating: number }[]
  >(
    `*[_type == "review" && status == "approved" && product._ref in $ids]{
      "productId": product._ref, rating
    }`,
    { ids },
  );

  const totals: Record<string, { sum: number; count: number }> = {};
  for (const r of rows ?? []) {
    const t = (totals[r.productId] ??= { sum: 0, count: 0 });
    t.sum += r.rating;
    t.count += 1;
  }

  const summaries = Object.fromEntries(
    Object.entries(totals).map(([id, t]) => [
      id,
      {
        averageRating: Number((t.sum / t.count).toFixed(1)),
        reviewCount: t.count,
      },
    ]),
  );

  return NextResponse.json(
    { summaries },
    {
      headers: {
        "Cache-Control": "public, s-maxage=60, stale-while-revalidate=300",
      },
    },
  );
}
