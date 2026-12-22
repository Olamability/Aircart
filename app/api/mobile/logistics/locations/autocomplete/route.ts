
import { NextRequest, NextResponse } from "next/server";
import { clerkClient } from "@clerk/nextjs/server";

import { authenticateMobileRequest } from "@/lib/mobileAuth";
import { getCorsHeaders } from "@/lib/cors";
import { supabaseAdmin } from "@/lib/supabase/admin";
import {
  GeoapifyError,
  searchGeoapifyAddresses,
  type LogisticsZone,
} from "@/lib/logistics/geoapify";
import { createLocationToken } from "@/lib/logistics/locationTokens";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{12}$/i;

type LocationType = "pickup" | "destination";

function json(
  request: NextRequest,
  body: Record<string, unknown>,
  status = 200,
) {
  return NextResponse.json(body, {
    status,
    headers: getCorsHeaders(request),
  });
}

export async function OPTIONS(request: NextRequest) {
  return new NextResponse(null, {
    status: 204,
    headers: getCorsHeaders(request),
  });
}

export async function POST(request: NextRequest) {
  let failedAt = "mobile_authentication";

  try {
    const auth = await authenticateMobileRequest(request);

    if (!auth?.userId) {
      return json(request, { error: "Unauthorized." }, 401);
    }

    failedAt = "clerk_user_lookup";

    const clerk = await clerkClient();
    const user = await clerk.users.getUser(auth.userId);

    if (user.banned || user.locked) {
      return json(request, { error: "Account access is restricted." }, 403);
    }

    failedAt = "request_validation";

    let body: Record<string, unknown>;

    try {
      const parsed: unknown = await request.json();

      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return json(request, { error: "Invalid request body." }, 400);
      }

      body = parsed as Record<string, unknown>;
    } catch {
      return json(request, { error: "Invalid request body." }, 400);
    }

    const zoneId =
      typeof body.zone_id === "string" ? body.zone_id.trim() : "";

    const locationType: LocationType | null =
      body.location_type === "pickup" ||
      body.location_type === "destination"
        ? body.location_type
        : null;

    const query =
      typeof body.query === "string" ? body.query.trim() : "";

    const invalidFields = {
      zone_id: !UUID_PATTERN.test(zoneId),
      location_type: locationType === null,
      query: query.length < 3 || query.length > 200,
    };

    if (Object.values(invalidFields).some(Boolean)) {
      console.error("Logistics autocomplete validation failed.", {
        invalidFields,
        zoneIdLength: zoneId.length,
        locationType:
          typeof body.location_type === "string"
            ? body.location_type
            : "invalid_type",
        queryLength: query.length,
      });

      return json(
        request,
        {
          error: "Invalid address search details.",
          invalid_fields: invalidFields,
        },
        400,
      );
    }

    if (locationType === null) {
      return json(request, { error: "Invalid location type." }, 400);
    }

    failedAt = "rate_limit_rpc";

    const { data: rateLimitAllowed, error: rateLimitError } =
      await supabaseAdmin.rpc("consume_logistics_location_rate_limit", {
        p_user_id: auth.userId,
        p_endpoint: "autocomplete",
        p_limit: 30,
        p_window_seconds: 60,
      });

    if (rateLimitError) {
      console.error("Logistics autocomplete rate-limit check failed.");

      return json(
        request,
        { error: "Address search is temporarily unavailable." },
        503,
      );
    }

    if (rateLimitAllowed !== true) {
      return NextResponse.json(
        { error: "Too many address searches. Please wait and try again." },
        {
          status: 429,
          headers: {
            ...getCorsHeaders(request),
            "Retry-After": "60",
          },
        },
      );
    }

    failedAt = "delivery_zone_lookup";

    const { data: zone, error: zoneError } = await supabaseAdmin
      .from("logistics_delivery_zones")
      .select("id, country, state, city")
      .eq("id", zoneId)
      .eq("status", "active")
      .maybeSingle();

    if (zoneError) {
      console.error("Logistics autocomplete zone lookup failed.");

      return json(
        request,
        { error: "Unable to verify the delivery zone." },
        500,
      );
    }

    if (!zone) {
      return json(
        request,
        { error: "The selected delivery zone is unavailable." },
        400,
      );
    }

    const logisticsZone: LogisticsZone = {
      id: zone.id,
      country: zone.country,
      state: zone.state,
      city: zone.city,
    };

    failedAt = "geoapify_address_search";

    const results = await searchGeoapifyAddresses(query, logisticsZone);

    failedAt = "location_token_creation";

    const locations = results.map((location) => ({
      location_type: locationType,
      zone_id: zone.id,
      place_id: location.place_id,
      address_line_1: location.address_line_1,
      address_line_2: location.address_line_2,
      city: location.city,
      state: location.state,
      country: location.country,
      latitude: location.latitude,
      longitude: location.longitude,
      location_token: createLocationToken({
        user_id: auth.userId,
        zone_id: zone.id,
        location_type: locationType,
        place_id: location.place_id,
        address_line_1: location.address_line_1,
        address_line_2: location.address_line_2,
        city: location.city,
        state: location.state,
        country: location.country,
        latitude: location.latitude,
        longitude: location.longitude,
      }),
    }));

    return json(request, { locations });
  } catch (error) {
    if (error instanceof GeoapifyError) {
      console.error("Mobile logistics Geoapify request failed.", {
        message: error.message,
        status: error.status,
      });

      return json(request, { error: error.message }, error.status);
    }

    console.error("Mobile logistics address autocomplete failed.", {
      failedAt,
      errorName: error instanceof Error ? error.name : "UnknownError",
    });

    return json(
      request,
      { error: "Unable to search addresses right now." },
      500,
    );
  }
}
