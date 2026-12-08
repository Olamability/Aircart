import { NextResponse } from "next/server";
import { backendClient } from "@/sanity/lib/backendClient";

export async function GET(req: Request) {
  const vendorId = new URL(req.url).searchParams.get("vendorId") ?? "";

  if (!vendorId || vendorId.length > 128 || vendorId.startsWith("drafts.")) {
    return NextResponse.json(
      { error: "A valid vendorId is required." },
      { status: 400 },
    );
  }

  try {
    const rows = await backendClient.fetch<{ rating: number }[]>(
      `*[
        _type == "review" &&
        status == "approved" &&
        product->vendor._ref == $vendorId
      ]{
        rating
      }`,
      { vendorId },
    );

    const ratings = (rows ?? [])
      .map((row) => Number(row.rating))
      .filter(
        (rating) => Number.isFinite(rating) && rating >= 1 && rating <= 5,
      );

    const reviewCount = ratings.length;

    const averageRating = reviewCount
      ? Number(
          (
            ratings.reduce((sum, rating) => sum + rating, 0) / reviewCount
          ).toFixed(1),
        )
      : 0;

    const positiveCount = ratings.filter((rating) => rating >= 4).length;

    return NextResponse.json(
      {
        averageRating,
        reviewCount,
        positiveCount,
      },
      {
        headers: {
          "Cache-Control": "public, s-maxage=60, stale-while-revalidate=300",
        },
      },
    );
  } catch (error) {
    console.error("Vendor review summary error:", error);

    return NextResponse.json(
      { error: "Unable to retrieve vendor reviews." },
      { status: 500 },
    );
  }
}
