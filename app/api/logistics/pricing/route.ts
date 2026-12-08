import { NextRequest, NextResponse } from "next/server";
import { clerkClient } from "@clerk/nextjs/server";
import type { Permission } from "@/lib/permissions";

import { authenticateMobileRequest } from "@/lib/mobileAuth";
import { getCorsHeaders } from "@/lib/cors";
import { getLogisticsAuthorization } from "@/lib/logistics/authorization";
import { permissions } from "@/lib/permissions";
import { supabaseAdmin } from "@/lib/supabase/admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const DELIVERY_TYPES = ["standard", "express", "scheduled", "intercity"];
const VEHICLE_TYPES = ["motorcycle", "car", "van", "truck", "other"];

type PricingInput = {
  name: string;
  origin_zone_id: string;
  destination_zone_id: string;
  delivery_type: string;
  vehicle_type: string | null;
  currency: string;
  base_fee: number;
  per_km_fee: number;
  per_kg_fee: number;
  minimum_fee: number;
  priority: number;
  valid_from: string | null;
  valid_until: string | null;
};

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function jsonError(request: NextRequest, message: string, status: number) {
  return NextResponse.json(
    { error: message },
    { status, headers: getCorsHeaders(request) },
  );
}

async function authorizeRequest(request: NextRequest, permission: Permission) {
  const authenticated = await authenticateMobileRequest(request);

  if (!authenticated) {
    return {
      response: jsonError(request, "Unauthorized. Please sign in again.", 401),
    };
  }

  const userId = authenticated.userId;
  const clerk = await clerkClient();
  const user = await clerk.users.getUser(userId);

  if (user.banned || user.locked) {
    return {
      response: jsonError(
        request,
        "Your account is not permitted to perform this action.",
        403,
      ),
    };
  }

  const authorization = await getLogisticsAuthorization(userId, permission);

  if (!authorization.allowed) {
    return {
      response: jsonError(
        request,
        "You do not have permission to perform this pricing action.",
        403,
      ),
    };
  }

  return { userId };
}

function parsePricingInput(body: Record<string, unknown>): {
  value?: PricingInput;
  error?: string;
} {
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const originZoneId =
    typeof body.origin_zone_id === "string" ? body.origin_zone_id.trim() : "";
  const destinationZoneId =
    typeof body.destination_zone_id === "string"
      ? body.destination_zone_id.trim()
      : "";
  const deliveryType =
    typeof body.delivery_type === "string" ? body.delivery_type : "";
  const vehicleType =
    typeof body.vehicle_type === "string" && body.vehicle_type.trim()
      ? body.vehicle_type.trim()
      : null;
  const currency =
    typeof body.currency === "string"
      ? body.currency.trim().toUpperCase()
      : "NGN";

  if (name.length < 3 || name.length > 120) {
    return { error: "Pricing rule name must be between 3 and 120 characters." };
  }

  if (!UUID_REGEX.test(originZoneId) || !UUID_REGEX.test(destinationZoneId)) {
    return { error: "Select valid origin and destination zones." };
  }

  if (originZoneId === destinationZoneId) {
    return { error: "Origin and destination zones must be different." };
  }

  if (!DELIVERY_TYPES.includes(deliveryType)) {
    return { error: "Select a valid delivery type." };
  }

  if (vehicleType && !VEHICLE_TYPES.includes(vehicleType)) {
    return { error: "Select a valid vehicle type." };
  }

  if (!/^[A-Z]{3}$/.test(currency)) {
    return { error: "Currency must be a valid three-letter currency code." };
  }

  const numericFields = [
    ["base_fee", body.base_fee],
    ["per_km_fee", body.per_km_fee],
    ["per_kg_fee", body.per_kg_fee],
    ["minimum_fee", body.minimum_fee],
  ] as const;

  const amounts: Record<string, number> = {};

  for (const [field, rawValue] of numericFields) {
    const value =
      typeof rawValue === "number"
        ? rawValue
        : typeof rawValue === "string" && rawValue.trim() !== ""
          ? Number(rawValue)
          : Number.NaN;

    if (!Number.isFinite(value) || value < 0 || value > 1_000_000_000) {
      return {
        error: `${field.replaceAll("_", " ")} must be a valid non-negative amount.`,
      };
    }

    amounts[field] = value;
  }

  const rawPriority = body.priority;
  const priority =
    typeof rawPriority === "number"
      ? rawPriority
      : typeof rawPriority === "string" && rawPriority.trim() !== ""
        ? Number(rawPriority)
        : 100;

  if (!Number.isInteger(priority) || priority < 0 || priority > 1_000_000) {
    return { error: "Priority must be a non-negative whole number." };
  }

  const parseDate = (value: unknown): string | null | undefined => {
    if (value === null || value === undefined || value === "") return null;
    if (typeof value !== "string") return undefined;

    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
  };

  const validFrom = parseDate(body.valid_from);
  const validUntil = parseDate(body.valid_until);

  if (validFrom === undefined || validUntil === undefined) {
    return { error: "Enter valid pricing validity dates." };
  }

  if (
    validFrom &&
    validUntil &&
    new Date(validUntil).getTime() <= new Date(validFrom).getTime()
  ) {
    return { error: "The end date must be later than the start date." };
  }

  return {
    value: {
      name,
      origin_zone_id: originZoneId,
      destination_zone_id: destinationZoneId,
      delivery_type: deliveryType,
      vehicle_type: vehicleType,
      currency,
      base_fee: amounts.base_fee,
      per_km_fee: amounts.per_km_fee,
      per_kg_fee: amounts.per_kg_fee,
      minimum_fee: amounts.minimum_fee,
      priority,
      valid_from: validFrom ?? null,
      valid_until: validUntil ?? null,
    },
  };
}

function rpcFailure(
  request: NextRequest,
  error: { code?: string; message?: string },
  fallback: string,
) {
  console.error("Logistics pricing RPC failed:", error);

  const message = error.message ?? "";

  if (error.code === "23505") {
    return jsonError(
      request,
      "A conflicting pricing rule already exists.",
      409,
    );
  }

  if (/not found/i.test(message)) {
    return jsonError(
      request,
      "The pricing rule was not found. Refresh the list.",
      404,
    );
  }

  if (
    /only .*pricing rules? can be|only draft|only pending|must be approved|must be active|must exist and be active|cannot approve or reject|cannot approve a pricing rule you created or submitted/i.test(
      message,
    )
  ) {
    return jsonError(request, message, 422);
  }

  if (/rejection reason/i.test(message)) {
    return jsonError(request, message, 400);
  }

  return jsonError(request, fallback, 422);
}

export async function OPTIONS(request: NextRequest) {
  return new NextResponse(null, {
    status: 204,
    headers: getCorsHeaders(request),
  });
}

export async function GET(request: NextRequest) {
  const headers = getCorsHeaders(request);

  try {
    const authorization = await authorizeRequest(
      request,
      permissions.logistics_pricing_view,
    );

    if ("response" in authorization) return authorization.response;

    const { data, error } = await supabaseAdmin
      .from("logistics_pricing_rules")
      .select("*")
      .order("created_at", { ascending: false });

    if (error) throw error;

    return NextResponse.json({ rules: data ?? [] }, { status: 200, headers });
  } catch (error) {
    console.error("Logistics pricing retrieval failed:", error);

    return NextResponse.json(
      { error: "Unable to retrieve pricing rules right now." },
      { status: 500, headers },
    );
  }
}

export async function POST(request: NextRequest) {
  const headers = getCorsHeaders(request);

  try {
    const body: unknown = await request.json();

    if (!isObject(body) || typeof body.action !== "string") {
      return jsonError(request, "Invalid pricing request.", 400);
    }

    const action = body.action;

    const approvalAction = action === "approve" || action === "reject";
    const permission = approvalAction
      ? permissions.logistics_pricing_approve
      : permissions.logistics_pricing_manage;

    const authorization = await authorizeRequest(request, permission);

    if ("response" in authorization) return authorization.response;

    const userId = authorization.userId;

    if (action === "create") {
      const parsed = parsePricingInput(
        body.rule && isObject(body.rule) ? body.rule : {},
      );

      if (!parsed.value) {
        return jsonError(request, parsed.error ?? "Invalid pricing rule.", 400);
      }

      const { data, error } = await supabaseAdmin.rpc(
        "create_logistics_pricing_rule",
        {
          p_actor_id: userId,
          p_rule: parsed.value,
        },
      );

      if (error) {
        return rpcFailure(request, error, "Unable to create the pricing rule.");
      }

      return NextResponse.json({ rule: data }, { status: 201, headers });
    }

    const ruleId = typeof body.rule_id === "string" ? body.rule_id.trim() : "";

    if (!UUID_REGEX.test(ruleId)) {
      return jsonError(request, "A valid pricing rule ID is required.", 400);
    }

    let data: unknown;
    let error: { code?: string; message?: string } | null = null;

    switch (action) {
      case "submit": {
        ({ data, error } = await supabaseAdmin.rpc(
          "submit_logistics_pricing_rule",
          { p_actor_id: userId, p_rule_id: ruleId },
        ));
        break;
      }
      case "approve": {
        ({ data, error } = await supabaseAdmin.rpc(
          "approve_logistics_pricing_rule",
          { p_actor_id: userId, p_rule_id: ruleId },
        ));
        break;
      }
      case "reject": {
        const reason =
          typeof body.reason === "string" ? body.reason.trim() : "";

        if (reason.length < 5 || reason.length > 1000) {
          return jsonError(
            request,
            "Rejection reason must be between 5 and 1000 characters.",
            400,
          );
        }

        ({ data, error } = await supabaseAdmin.rpc(
          "reject_logistics_pricing_rule",
          {
            p_actor_id: userId,
            p_rule_id: ruleId,
            p_reason: reason,
          },
        ));
        break;
      }
      case "activate": {
        ({ data, error } = await supabaseAdmin.rpc(
          "activate_logistics_pricing_rule",
          { p_actor_id: userId, p_rule_id: ruleId },
        ));
        break;
      }
      case "deactivate": {
        ({ data, error } = await supabaseAdmin.rpc(
          "deactivate_logistics_pricing_rule",
          { p_actor_id: userId, p_rule_id: ruleId },
        ));
        break;
      }
      default:
        return jsonError(request, "Unsupported pricing action.", 400);
    }

    if (error) {
      return rpcFailure(
        request,
        error,
        "Unable to complete the pricing action.",
      );
    }

    return NextResponse.json({ rule: data }, { status: 200, headers });
  } catch (error) {
    console.error("Logistics pricing action failed:", error);

    return NextResponse.json(
      { error: "Unable to complete the pricing action right now." },
      { status: 500, headers },
    );
  }
}

export async function PATCH(request: NextRequest) {
  const headers = getCorsHeaders(request);

  try {
    const authorization = await authorizeRequest(
      request,
      permissions.logistics_pricing_manage,
    );

    if ("response" in authorization) return authorization.response;

    const body: unknown = await request.json();

    if (!isObject(body)) {
      return jsonError(request, "Invalid pricing rule update.", 400);
    }

    const ruleId = typeof body.rule_id === "string" ? body.rule_id.trim() : "";

    if (!UUID_REGEX.test(ruleId)) {
      return jsonError(request, "A valid pricing rule ID is required.", 400);
    }

    const parsed = parsePricingInput(
      body.rule && isObject(body.rule) ? body.rule : {},
    );

    if (!parsed.value) {
      return jsonError(request, parsed.error ?? "Invalid pricing rule.", 400);
    }

    const { data, error } = await supabaseAdmin.rpc(
      "update_logistics_pricing_rule",
      {
        p_actor_id: authorization.userId,
        p_rule_id: ruleId,
        p_rule: parsed.value,
      },
    );

    if (error) {
      return rpcFailure(request, error, "Unable to update the pricing rule.");
    }

    return NextResponse.json({ rule: data }, { status: 200, headers });
  } catch (error) {
    console.error("Logistics pricing update failed:", error);

    return NextResponse.json(
      { error: "Unable to update the pricing rule right now." },
      { status: 500, headers },
    );
  }
}
