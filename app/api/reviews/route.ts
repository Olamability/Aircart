import { auth } from "@clerk/nextjs/server";
import { NextRequest, NextResponse } from "next/server";

import {
  getProductReviews,
  getProductReviewSummary,
  submitProductReview,
} from "@/actions/productReviews";

import { getCorsHeaders } from "@/lib/cors";

interface ReviewRequestBody {
  orderId?: unknown;
  productId?: unknown;
  rating?: unknown;
  comment?: unknown;
}

export async function OPTIONS(req: NextRequest) {
  return new NextResponse(null, {
    status: 204,
    headers: getCorsHeaders(req),
  });
}

export async function GET(req: NextRequest) {
  try {
    const productId = req.nextUrl.searchParams.get("productId") ?? "";

    if (!productId) {
      return NextResponse.json(
        { error: "productId is required." },
        {
          status: 400,
          headers: getCorsHeaders(req),
        },
      );
    }

    const [summary, reviews] = await Promise.all([
      getProductReviewSummary(productId),
      getProductReviews(productId),
    ]);

    const headers = getCorsHeaders(req);

    headers.set(
      "Cache-Control",
      "public, s-maxage=60, stale-while-revalidate=300",
    );

    return NextResponse.json({ summary, reviews }, { headers });
  } catch (error) {
    console.error("GET product reviews error:", error);

    return NextResponse.json(
      { error: "Unable to retrieve product reviews." },
      {
        status: 500,
        headers: getCorsHeaders(req),
      },
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const { userId } = await auth();

    if (!userId) {
      return NextResponse.json(
        { error: "Please sign in to submit a review." },
        {
          status: 401,
          headers: getCorsHeaders(req),
        },
      );
    }

    let body: ReviewRequestBody;

    try {
      body = (await req.json()) as ReviewRequestBody;
    } catch {
      return NextResponse.json(
        { error: "Invalid request." },
        {
          status: 400,
          headers: getCorsHeaders(req),
        },
      );
    }

    if (
      typeof body?.orderId !== "string" ||
      typeof body?.productId !== "string"
    ) {
      return NextResponse.json(
        { error: "orderId and productId are required." },
        {
          status: 400,
          headers: getCorsHeaders(req),
        },
      );
    }

    // The server action re-checks:
    // - Order ownership
    // - Payment status
    // - Delivery status
    // - Product purchase eligibility
    // - Duplicate review submissions
    const result = await submitProductReview({
      orderId: body.orderId,
      productId: body.productId,
      rating: Number(body.rating),
      comment: typeof body.comment === "string" ? body.comment : "",
    });

    if (!result.success) {
      return NextResponse.json(
        { error: result.message },
        {
          status: 400,
          headers: getCorsHeaders(req),
        },
      );
    }

    return NextResponse.json(
      { message: result.message },
      {
        status: 201,
        headers: getCorsHeaders(req),
      },
    );
  } catch (error) {
    console.error("POST product review error:", error);

    return NextResponse.json(
      { error: "Unable to submit your review." },
      {
        status: 500,
        headers: getCorsHeaders(req),
      },
    );
  }
}
