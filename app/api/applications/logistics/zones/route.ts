import { NextResponse } from "next/server";
import { auth, clerkClient } from "@clerk/nextjs/server";

import { supabaseAdmin } from "@/lib/supabase/admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const { userId } = await auth();

    if (!userId) {
      return NextResponse.json(
        { error: "Please sign in to view available service zones." },
        { status: 401 },
      );
    }

    const clerk = await clerkClient();
    const user = await clerk.users.getUser(userId);

    if (user.banned || user.locked) {
      return NextResponse.json(
        { error: "Your account is not permitted to access this resource." },
        { status: 403 },
      );
    }

    const { data, error } = await supabaseAdmin
      .from("logistics_delivery_zones")
      .select("id, zone_code, name, country, state, city")
      .eq("status", "active")
      .order("state", { ascending: true })
      .order("city", { ascending: true })
      .order("name", { ascending: true });

    if (error) {
      console.error("Applicant delivery-zone retrieval failed:", error.code);
      return NextResponse.json(
        { error: "Unable to retrieve available service zones." },
        { status: 503 },
      );
    }

    return NextResponse.json({ zones: data ?? [] });
  } catch (error) {
    console.error(
      "Applicant delivery-zone request failed:",
      error instanceof Error ? error.message : "Unknown error",
    );

    return NextResponse.json(
      { error: "Unable to retrieve available service zones right now." },
      { status: 500 },
    );
  }
}
