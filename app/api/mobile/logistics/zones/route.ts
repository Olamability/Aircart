import { NextRequest, NextResponse } from "next/server";
import { clerkClient } from "@clerk/nextjs/server";

import { authenticateMobileRequest } from "@/lib/mobileAuth";
import { getCorsHeaders } from "@/lib/cors";
import { supabaseAdmin } from "@/lib/supabase/admin";

export const runtime = "nodejs";

export async function OPTIONS(request: NextRequest) {
  return new NextResponse(null, {
    status: 204,
    headers: getCorsHeaders(request),
  });
}

export async function GET(request: NextRequest) {
  const headers = getCorsHeaders(request);

  try {
    const authenticatedUser = await authenticateMobileRequest(request);

    if (!authenticatedUser) {
      return NextResponse.json(
        { error: "Unauthorized. Please sign in again." },
        { status: 401, headers },
      );
    }

    const clerk = await clerkClient();
    const user = await clerk.users.getUser(authenticatedUser.userId);

    if (user.banned || user.locked) {
      return NextResponse.json(
        { error: "Your account is not permitted to perform this action." },
        { status: 403, headers },
      );
    }

    const { data, error } = await supabaseAdmin
      .from("logistics_delivery_zones")
      .select(
        "id, zone_code, name, country, state, city",
      )
      .eq("status", "active")
      .order("state", { ascending: true })
      .order("city", { ascending: true })
      .order("name", { ascending: true });

    if (error) {
      console.error("Mobile delivery zones retrieval failed:", error);

      return NextResponse.json(
        { error: "Unable to retrieve delivery zones right now." },
        { status: 500, headers },
      );
    }

    return NextResponse.json(
      { zones: data ?? [] },
      { status: 200, headers },
    );
  } catch (error) {
    console.error("Mobile delivery zones request failed:", error);

    return NextResponse.json(
      { error: "Unable to retrieve delivery zones right now." },
      { status: 500, headers },
    );
  }
}
