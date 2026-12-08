import { NextRequest, NextResponse } from "next/server";
import { clerkClient } from "@clerk/nextjs/server";

import { authenticateMobileRequest } from "@/lib/mobileAuth";
import { getCorsHeaders } from "@/lib/cors";
import { getLogisticsAuthorization } from "@/lib/logistics/authorization";
import { permissions } from "@/lib/permissions";
import { supabaseAdmin } from "@/lib/supabase/admin";

export const runtime = "nodejs";

const DISPATCH_STATUSES = [
  "open",
  "assigned",
  "reassignment_required",
  "completed",
  "cancelled",
] as const;

const PRIORITIES = ["low", "normal", "high", "urgent"] as const;

function jsonError(message: string, status: number, headers: HeadersInit) {
  return NextResponse.json({ error: message }, { status, headers });
}

async function ensureActiveClerkUser(userId: string): Promise<boolean> {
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

/**
 * GET /api/logistics/dispatches
 *
 * Requires logistics_dispatch_view.
 *
 * Optional query parameters:
 * status, priority, shipment_id, limit, offset
 */
export async function GET(request: NextRequest) {
  const headers = getCorsHeaders(request);

  try {
    const authenticatedUser = await authenticateMobileRequest(request);

    if (!authenticatedUser) {
      return jsonError("Unauthorized", 401, headers);
    }

    const userId = authenticatedUser.userId;

    if (!(await ensureActiveClerkUser(userId))) {
      return jsonError(
        "Your account is not permitted to perform this action.",
        403,
        headers,
      );
    }

    const authorization = await getLogisticsAuthorization(
      userId,
      permissions.logistics_dispatch_view,
    );

    if (
      !authorization.allowed ||
      authorization.logisticsRoles.includes("driver")
    ) {
      return jsonError(
        "You do not have permission to view dispatch operations.",
        403,
        headers,
      );
    }

    const searchParams = request.nextUrl.searchParams;

    const status = searchParams.get("status");
    const priority = searchParams.get("priority");
    const shipmentId = searchParams.get("shipment_id");

    const requestedLimit = Number(searchParams.get("limit") ?? "50");
    const requestedOffset = Number(searchParams.get("offset") ?? "0");

    const limit = Number.isInteger(requestedLimit)
      ? Math.min(Math.max(requestedLimit, 1), 100)
      : 50;

    const offset = Number.isInteger(requestedOffset)
      ? Math.max(requestedOffset, 0)
      : 0;

    if (
      status &&
      !DISPATCH_STATUSES.includes(status as (typeof DISPATCH_STATUSES)[number])
    ) {
      return jsonError("Invalid dispatch status.", 400, headers);
    }

    if (
      priority &&
      !PRIORITIES.includes(priority as (typeof PRIORITIES)[number])
    ) {
      return jsonError("Invalid dispatch priority.", 400, headers);
    }

    if (
      shipmentId &&
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
        shipmentId,
      )
    ) {
      return jsonError("Invalid shipment ID.", 400, headers);
    }

    let query = supabaseAdmin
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
        { count: "exact" },
      )
      .order("created_at", { ascending: false })
      .range(offset, offset + limit - 1);

    if (status) {
      query = query.eq("status", status);
    }

    if (priority) {
      query = query.eq("priority", priority);
    }

    if (shipmentId) {
      query = query.eq("shipment_id", shipmentId);
    }

    const { data: dispatches, error, count } = await query;

    if (error) {
      throw error;
    }

    const dispatchRows = dispatches ?? [];

    const shipmentIds = [
      ...new Set(dispatchRows.map((dispatch) => dispatch.shipment_id)),
    ];

    const dispatchIds = dispatchRows.map((dispatch) => dispatch.id);

    const shipments = shipmentIds.length
      ? await supabaseAdmin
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
            created_at
          `,
          )
          .in("id", shipmentIds)
      : null;

    if (shipments?.error) {
      throw shipments.error;
    }

    const assignmentHistory = dispatchIds.length
      ? await supabaseAdmin
          .from("logistics_assignments")
          .select(
            `
            id,
            dispatch_id,
            driver_id,
            vehicle_id,
            status,
            responded_at,
            created_at,
            completed_at
          `,
          )
          .in("dispatch_id", dispatchIds)
          .order("created_at", { ascending: false })
      : null;

    if (assignmentHistory?.error) {
      throw assignmentHistory.error;
    }

    const shipmentsById = new Map(
      (shipments?.data ?? []).map((shipment) => [shipment.id, shipment]),
    );

    const assignmentsByDispatch = new Map<
      string,
      NonNullable<typeof assignmentHistory>["data"]
    >();

    for (const assignment of assignmentHistory?.data ?? []) {
      const existing = assignmentsByDispatch.get(assignment.dispatch_id) ?? [];

      existing.push(assignment);
      assignmentsByDispatch.set(assignment.dispatch_id, existing);
    }

    const results = dispatchRows.map((dispatch) => ({
      ...dispatch,
      shipment: shipmentsById.get(dispatch.shipment_id) ?? null,
      assignments: assignmentsByDispatch.get(dispatch.id) ?? [],
    }));

    return NextResponse.json(
      {
        dispatches: results,
        pagination: {
          total: count ?? 0,
          limit,
          offset,
          hasMore: offset + dispatchRows.length < (count ?? 0),
        },
      },
      { status: 200, headers },
    );
  } catch (error) {
    console.error("Logistics dispatch retrieval failed:", error);

    return jsonError("Unable to retrieve dispatches right now.", 500, headers);
  }
}
