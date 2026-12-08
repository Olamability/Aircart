import { NextRequest, NextResponse } from "next/server";
import { clerkClient } from "@clerk/nextjs/server";

import { authenticateMobileRequest } from "@/lib/mobileAuth";
import { getCorsHeaders } from "@/lib/cors";
import { getLogisticsAuthorization } from "@/lib/logistics/authorization";
import { permissions } from "@/lib/permissions";
import { supabaseAdmin } from "@/lib/supabase/admin";

export const runtime = "nodejs";

type PricingPermission =
  | typeof permissions.logistics_pricing_view
  | typeof permissions.logistics_pricing_manage
  | typeof permissions.logistics_pricing_approve;

type PricingAction =
  "create" | "submit" | "approve" | "reject" | "activate" | "deactivate";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function authorizeRequest(
  request: NextRequest,
  permission: PricingPermission,
) {
  const authenticated = await authenticateMobileRequest(request);

  if (!authenticated) {
    return {
      response: NextResponse.json(
        { error: "Unauthorized. Please sign in again." },
        { status: 401, headers: getCorsHeaders(request) },
      ),
    };
  }

  const userId = authenticated.userId;
  const clerk = await clerkClient();
  const user = await clerk.users.getUser(userId);

  if (user.banned || user.locked) {
    return {
      response: NextResponse.json(
        { error: "Your account is not permitted to perform this action." },
        { status: 403, headers: getCorsHeaders(request) },
      ),
    };
  }

  const authorization = await getLogisticsAuthorization(userId, permission);

  if (!authorization.allowed) {
    return {
      response: NextResponse.json(
        {
          error:
            "You do not have permission to perform this pricing operation.",
        },
        { status: 403, headers: getCorsHeaders(request) },
      ),
    };
  }

  return { userId };
}

function rpcErrorResponse(
  request: NextRequest,
  error: { code?: string; message?: string },
) {
  const headers = getCorsHeaders(request);
  const message = error.message ?? "";

  console.error("Logistics pricing RPC failed:", error);

  if (error.code === "23505") {
    return NextResponse.json(
      { error: "A conflicting pricing rule already exists." },
      { status: 409, headers },
    );
  }

  if (message.includes("not found") || message.includes("does not exist")) {
    return NextResponse.json(
      { error: "The pricing rule was not found. Refresh and try again." },
      { status: 404, headers },
    );
  }

  return NextResponse.json(
    {
      error:
        message.length > 0
          ? message
          : "Unable to complete the pricing operation.",
    },
    { status: 422, headers },
  );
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

    return NextResponse.json(
      { pricingRules: data ?? [] },
      { status: 200, headers },
    );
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
    const body: unknown = await request.json().catch(() => null);

    if (!isObject(body) || typeof body.action !== "string") {
      return NextResponse.json(
        { error: "A valid pricing action is required." },
        { status: 400, headers },
      );
    }

    const action = body.action as PricingAction;

    if (
      ![
        "create",
        "submit",
        "approve",
        "reject",
        "activate",
        "deactivate",
      ].includes(action)
    ) {
      return NextResponse.json(
        { error: "Unsupported pricing action." },
        { status: 400, headers },
      );
    }

    const permission =
      action === "approve" || action === "reject"
        ? permissions.logistics_pricing_approve
        : permissions.logistics_pricing_manage;

    const authorization = await authorizeRequest(request, permission);

    if ("response" in authorization) return authorization.response;

    const actorId = authorization.userId;

    if (action === "create") {
      if (!isObject(body.rule)) {
        return NextResponse.json(
          { error: "Pricing rule details are required." },
          { status: 400, headers },
        );
      }

      const { data, error } = await supabaseAdmin.rpc(
        "create_logistics_pricing_rule",
        {
          p_actor_id: actorId,
          p_rule: body.rule,
        },
      );

      if (error) return rpcErrorResponse(request, error);

      return NextResponse.json({ pricingRule: data }, { status: 201, headers });
    }

    const ruleId = typeof body.rule_id === "string" ? body.rule_id.trim() : "";

    if (!UUID_REGEX.test(ruleId)) {
      return NextResponse.json(
        { error: "A valid pricing rule ID is required." },
        { status: 400, headers },
      );
    }

    let data;
    let error;

    switch (action) {
      case "submit":
        ({ data, error } = await supabaseAdmin.rpc(
          "submit_logistics_pricing_rule",
          {
            p_actor_id: actorId,
            p_rule_id: ruleId,
          },
        ));
        break;

      case "approve":
        ({ data, error } = await supabaseAdmin.rpc(
          "approve_logistics_pricing_rule",
          {
            p_actor_id: actorId,
            p_rule_id: ruleId,
          },
        ));
        break;

      case "reject": {
        const reason =
          typeof body.reason === "string" ? body.reason.trim() : "";

        if (reason.length < 5 || reason.length > 1000) {
          return NextResponse.json(
            { error: "A rejection reason of 5–1000 characters is required." },
            { status: 400, headers },
          );
        }

        ({ data, error } = await supabaseAdmin.rpc(
          "reject_logistics_pricing_rule",
          {
            p_actor_id: actorId,
            p_rule_id: ruleId,
            p_reason: reason,
          },
        ));
        break;
      }

      case "activate":
        ({ data, error } = await supabaseAdmin.rpc(
          "activate_logistics_pricing_rule",
          {
            p_actor_id: actorId,
            p_rule_id: ruleId,
          },
        ));
        break;

      case "deactivate":
        ({ data, error } = await supabaseAdmin.rpc(
          "deactivate_logistics_pricing_rule",
          {
            p_actor_id: actorId,
            p_rule_id: ruleId,
          },
        ));
        break;
    }

    if (error) return rpcErrorResponse(request, error);

    return NextResponse.json({ pricingRule: data }, { status: 200, headers });
  } catch (error) {
    console.error("Logistics pricing operation failed:", error);

    return NextResponse.json(
      { error: "Unable to complete the pricing operation right now." },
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

    const body: unknown = await request.json().catch(() => null);

    if (!isObject(body) || !isObject(body.rule)) {
      return NextResponse.json(
        { error: "Valid pricing rule details are required." },
        { status: 400, headers },
      );
    }

    const ruleId = typeof body.rule_id === "string" ? body.rule_id.trim() : "";

    if (!UUID_REGEX.test(ruleId)) {
      return NextResponse.json(
        { error: "A valid pricing rule ID is required." },
        { status: 400, headers },
      );
    }

    const { data, error } = await supabaseAdmin.rpc(
      "update_logistics_pricing_rule",
      {
        p_actor_id: authorization.userId,
        p_rule_id: ruleId,
        p_rule: body.rule,
      },
    );

    if (error) return rpcErrorResponse(request, error);

    return NextResponse.json({ pricingRule: data }, { status: 200, headers });
  } catch (error) {
    console.error("Logistics pricing update failed:", error);

    return NextResponse.json(
      { error: "Unable to update the pricing rule right now." },
      { status: 500, headers },
    );
  }
}
