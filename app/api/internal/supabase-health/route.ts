import "server-only";

import { NextResponse } from "next/server";
import { getUserRole } from "@/lib/roles";
import { hasPermission } from "@/lib/guards";
import { permissions } from "@/lib/permissions";
import { supabaseAdmin } from "@/lib/supabase/admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const role = await getUserRole();

    if (!role) {
      return NextResponse.json(
        { error: "Authentication required." },
        { status: 401 },
      );
    }

    if (role !== "super_admin") {
      return NextResponse.json({ error: "Forbidden." }, { status: 403 });
    }

    const allowed = await hasPermission(permissions.logistics_settings_manage);

    if (!allowed) {
      return NextResponse.json(
        { error: "Insufficient permissions." },
        { status: 403 },
      );
    }

    const { error } = await supabaseAdmin
      .from("logistics_connection_check")
      .select("id")
      .limit(1);

    if (error && error.code !== "42P01" && error.code !== "PGRST205") {
      console.error("Supabase connection test failed:", error.code);

      return NextResponse.json(
        { error: "Database connection failed." },
        { status: 503 },
      );
    }

    return NextResponse.json({
      success: true,
      database: "connected",
      logisticsTableExists: !error,
    });
  } catch (error) {
    console.error(
      "Supabase health check failed:",
      error instanceof Error ? error.message : "Unknown error",
    );

    return NextResponse.json(
      { error: "Unable to verify database connection." },
      { status: 500 },
    );
  }
}
