import { auth } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";
import { backendClient } from "@/sanity/lib/backendClient";

export async function GET(req: Request) {
  const { userId } = await auth();
  if (!userId)
    return NextResponse.json({ error: "Please sign in." }, { status: 401 });

  const orderId = new URL(req.url).searchParams.get("orderId") ?? "";
  if (!orderId || orderId.length > 128) {
    return NextResponse.json(
      { error: "orderId is required." },
      { status: 400 },
    );
  }

  const reviews = await backendClient.fetch(
    `*[_type == "review" && clerkUserId == $userId && order._ref == $orderId]{
      "productId": product._ref, status, rating
    }`,
    { userId, orderId },
  );

  return NextResponse.json({ reviews: reviews ?? [] });
}
