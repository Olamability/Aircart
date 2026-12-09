import { NextRequest, NextResponse } from "next/server";
import { clerkClient } from "@clerk/nextjs/server";

import { authenticateMobileRequest } from "@/lib/mobileAuth";
import { getCorsHeaders } from "@/lib/cors";
import { supabaseAdmin } from "@/lib/supabase/admin";

export const runtime = "nodejs";

type RouteContext = {
  params: Promise<{
    quoteId: string;
  }>;
};

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function OPTIONS(request: NextRequest) {
  return new NextResponse(null, {
    status: 204,
    headers: getCorsHeaders(request),
  });
}

export async function POST(
  request: NextRequest,
  context: RouteContext,
) {
  const headers = getCorsHeaders(request);

  try {
    const authenticatedUser = await authenticateMobileRequest(request);

    if (!authenticatedUser) {
      return NextResponse.json(
        { error: "Unauthorized. Please sign in again." },
        { status: 401, headers },
      );
    }

    const userId = authenticatedUser.userId;

    const clerk = await clerkClient();
    const user = await clerk.users.getUser(userId);

    if (user.banned || user.locked) {
      return NextResponse.json(
        { error: "Your account is not permitted to perform this action." },
        { status: 403, headers },
      );
    }

    const { quoteId } = await context.params;

    if (!UUID_PATTERN.test(quoteId)) {
      return NextResponse.json(
        { error: "A valid quote ID is required." },
        { status: 400, headers },
      );
    }

    const { data: quote, error } = await supabaseAdmin.rpc(
      "accept_logistics_quote",
      {
        p_user_id: userId,
        p_quote_id: quoteId,
      },
    );

    if (error) {
      console.error("Logistics quote acceptance RPC failed:", error);

      const message = error.message ?? "";

      if (
        message.includes("Quote not found") ||
        message.includes("does not belong") ||
        message.includes("not submitted by this business member")
      ) {
        return NextResponse.json(
          { error: "This quote is unavailable or does not belong to you." },
          { status: 404, headers },
        );
      }

      if (
        message.includes("Active business owner or admin membership")
      ) {
        return NextResponse.json(
          {
            error:
              "An active business owner or admin membership is required.",
          },
          { status: 403, headers },
        );
      }

      if (message.includes("Quote has expired")) {
        return NextResponse.json(
          { error: "This quote has expired. Request a new quote." },
          { status: 410, headers },
        );
      }

      if (
        message.includes("Only issued quotes can be accepted") ||
        message.includes("Quote could not be accepted")
      ) {
        return NextResponse.json(
          {
            error:
              "This quote cannot be accepted in its current state.",
          },
          { status: 409, headers },
        );
      }

      return NextResponse.json(
        { error: "Unable to accept this delivery quote." },
        { status: 422, headers },
      );
    }

    if (
      typeof quote !== "object" ||
      quote === null ||
      Array.isArray(quote)
    ) {
      console.error("Quote acceptance returned an invalid response.");

      return NextResponse.json(
        { error: "Unable to confirm quote acceptance." },
        { status: 500, headers },
      );
    }

    const acceptedQuote = quote as Record<string, unknown>;

    if (acceptedQuote.status === "expired") {
      return NextResponse.json(
        {
          error: "This quote has expired. Request a new quote.",
          quote: acceptedQuote,
        },
        { status: 410, headers },
      );
    }

    if (acceptedQuote.status !== "accepted") {
      return NextResponse.json(
        {
          error: "This quote could not be accepted.",
          quote: acceptedQuote,
        },
        { status: 409, headers },
      );
    }

    return NextResponse.json(
      {
        message: "Delivery quote accepted successfully.",
        quote: acceptedQuote,
        payment_window_expires_at:
          acceptedQuote.payment_expires_at ?? null,
      },
      { status: 200, headers },
    );
  } catch (error) {
    console.error("Mobile logistics quote acceptance failed:", error);

    return NextResponse.json(
      { error: "Unable to accept this delivery quote right now." },
      { status: 500, headers },
    );
  }
}
