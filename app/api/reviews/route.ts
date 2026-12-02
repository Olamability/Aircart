import { auth } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";
import {
  getProductReviews,
  getProductReviewSummary,
  submitProductReview,
} from "@/actions/productReviews";

interface ReviewRequestBody {
  orderId?: unknown;
  productId?: unknown;
  rating?: unknown;
  comment?: unknown;
}

export async function GET(req: Request) {
  const productId = new URL(req.url).searchParams.get("productId") ?? "";
  if (!productId) {
    return NextResponse.json(
      { error: "productId is required." },
      { status: 400 },
    );
  }

  const [summary, reviews] = await Promise.all([
    getProductReviewSummary(productId),
    getProductReviews(productId),
  ]);

  return NextResponse.json(
    { summary, reviews },
    {
      headers: {
        "Cache-Control": "public, s-maxage=60, stale-while-revalidate=300",
      },
    },
  );
}

export async function POST(req: Request) {
  const { userId } = await auth();
  if (!userId) {
    return NextResponse.json(
      { error: "Please sign in to submit a review." },
      { status: 401 },
    );
  }

  let body: ReviewRequestBody;
  try {
    body = (await req.json()) as ReviewRequestBody;
  } catch {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }

  if (
    typeof body?.orderId !== "string" ||
    typeof body?.productId !== "string"
  ) {
    return NextResponse.json(
      { error: "orderId and productId are required." },
      { status: 400 },
    );
  }

  // submitProductReview re-checks ownership, paid, delivered, purchased and duplicates.
  const result = await submitProductReview({
    orderId: body.orderId,
    productId: body.productId,
    rating: Number(body.rating),
    comment: typeof body.comment === "string" ? body.comment : "",
  });

  if (!result.success) {
    return NextResponse.json({ error: result.message }, { status: 400 });
  }
  return NextResponse.json({ message: result.message }, { status: 201 });
}
