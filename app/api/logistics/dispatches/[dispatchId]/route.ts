import { NextRequest, NextResponse } from "next/server";
import { auth, clerkClient } from "@clerk/nextjs/server";

import { getCorsHeaders } from "@/lib/cors";
import { getLogisticsAuthorization } from "@/lib/logistics/authorization";
import { permissions } from "@/lib/permissions";
import { supabaseAdmin } from "@/lib/supabase/admin";

export const runtime = "nodejs";

type RouteContext = {
  params: Promise<{ dispatchId: string }>;
};

function jsonError(request: NextRequest, message: string, status: number) {
  return NextResponse.json(
    { success: false, error: message },
    { status, headers: getCorsHeaders(request) },
  );
}

async function ensureActiveClerkUser(userId: string) {
  const clerk = await clerkClient();
  const user = await clerk.users.getUser(userId);

  return !user.banned && !user.locked;
}

export async function OPTIONS(request: NextRequest) {
  return new NextResponse(null, {
    status: 204,
    headers: getCorsHeaders(request),
  });
}

export async function GET(request: NextRequest, context: RouteContext) {
  const headers = getCorsHeaders(request);

  try {
    const { userId } = await auth();

    if (!userId) {
      return jsonError(request, "Authentication required.", 401);
    }

    if (!(await ensureActiveClerkUser(userId))) {
      return jsonError(request, "Your account is unavailable.", 403);
    }

    const authorization = await getLogisticsAuthorization(
      userId,
      permissions.logistics_dispatch_view,
    );

    if (!authorization.allowed) {
      return jsonError(
        request,
        "You do not have permission to view dispatches.",
        403,
      );
    }

    if (authorization.logisticsRoles.includes("driver")) {
      return jsonError(
        request,
        "Dispatch access is restricted to logistics staff.",
        403,
      );
    }

    const { dispatchId } = await context.params;

    const uuidPattern =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

    if (!uuidPattern.test(dispatchId)) {
      return jsonError(request, "Invalid dispatch ID.", 400);
    }

    const { data: dispatch, error: dispatchError } = await supabaseAdmin
      .from("logistics_dispatches")
      .select(
        `
          id,
          shipment_id,
          dispatch_number,
          status,
          priority,
          created_by_clerk_user_id,
          updated_by_clerk_user_id,
          notes,
          created_at,
          updated_at,
          completed_at,
          cancelled_at
        `,
      )
      .eq("id", dispatchId)
      .maybeSingle();

    if (dispatchError) {
      console.error("Dispatch detail lookup failed:", dispatchError);
      return jsonError(request, "Unable to retrieve dispatch.", 500);
    }

    if (!dispatch) {
      return jsonError(request, "Dispatch not found.", 404);
    }

    const [
      { data: shipment, error: shipmentError },
      { data: assignments, error: assignmentsError },
    ] = await Promise.all([
      supabaseAdmin
        .from("logistics_shipments")
        .select(
          `
            id,
            shipment_number,
            owner_type,
            delivery_type,
            status,
            payment_status,
            scheduled_pickup_at,
            created_at,
            updated_at
          `,
        )
        .eq("id", dispatch.shipment_id)
        .maybeSingle(),

      supabaseAdmin
        .from("logistics_assignments")
        .select(
          `
            id,
            dispatch_id,
            shipment_id,
            driver_id,
            vehicle_id,
            status,
            assigned_by_clerk_user_id,
            responded_at,
            decline_reason,
            cancellation_reason,
            driver_snapshot,
            vehicle_snapshot,
            created_at,
            updated_at,
            completed_at
          `,
        )
        .eq("dispatch_id", dispatchId)
        .order("created_at", { ascending: false }),
    ]);

    if (shipmentError) {
      console.error("Dispatch shipment lookup failed:", shipmentError);
      return jsonError(request, "Unable to retrieve dispatch shipment.", 500);
    }

    if (assignmentsError) {
      console.error(
        "Dispatch assignment history lookup failed:",
        assignmentsError,
      );
      return jsonError(request, "Unable to retrieve assignment history.", 500);
    }

    return NextResponse.json(
      {
        success: true,
        data: {
          ...dispatch,
          shipment,
          assignments: assignments ?? [],
        },
      },
      { headers },
    );
  } catch (error) {
    console.error("Dispatch detail API error:", error);
    return jsonError(request, "An unexpected error occurred.", 500);
  }
}
