
import { NextRequest, NextResponse } from "next/server";
import { clerkClient } from "@clerk/nextjs/server";

import { authenticateMobileRequest } from "@/lib/mobileAuth";
import { getCorsHeaders } from "@/lib/cors";
import { supabaseAdmin } from "@/lib/supabase/admin";
import {
  reverseGeoapifyCoordinates,
  type LogisticsZone,
} from "@/lib/logistics/geoapify";
import { createLocationToken } from "@/lib/logistics/locationTokens";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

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
  try {
    const auth = await authenticateMobileRequest(request);

    if (!auth?.userId) {
      return json(request, { error: "Unauthorized." }, 401);
    }

    const clerk = await clerkClient();
    const user = await clerk.users.getUser(auth.userId);

    if (user.banned || user.locked) {
      return json(request, { error: "Account access is restricted." }, 403);
    }

    let body: Record<string, unknown>;

    try {
      const parsed = await request.json();

      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return json(request, { error: "Invalid request body." }, 400);
      }

      body = parsed as Record<string, unknown>;
    } catch {
      return json(request, { error: "Invalid request body." }, 400);
    }

    const zoneId =
      typeof body.zone_id === "string" ? body.zone_id.trim() : "";
    const locationType = body.location_type;
    const latitude = body.latitude;
    const longitude = body.longitude;

    if (
      !UUID_PATTERN.test(zoneId) ||
      (locationType !== "pickup" && locationType !== "destination") ||
      typeof latitude !== "number" ||
      !Number.isFinite(latitude) ||
      latitude < -90 ||
      latitude > 90 ||
      typeof longitude !== "number" ||
      !Number.isFinite(longitude) ||
      longitude < -180 ||
      longitude > 180
    ) {
      return json(request, { error: "Invalid location details." }, 400);
    }

    const { data: rateLimitAllowed, error: rateLimitError } =
      await supabaseAdmin.rpc("consume_logistics_location_rate_limit", {
        p_user_id: auth.userId,
        p_endpoint: "reverse_geocode",
        p_limit: 10,
        p_window_seconds: 60,
      });

    if (rateLimitError) {
      console.error("Logistics reverse-geocode rate-limit check failed.");
      return json(
        request,
        { error: "Location verification is temporarily unavailable." },
        503,
      );
    }

    if (rateLimitAllowed !== true) {
      return NextResponse.json(
        { error: "Too many location verification requests. Please wait and try again." },
        {
          status: 429,
          headers: {
            ...getCorsHeaders(request),
            "Retry-After": "60",
          },
        },
      );
    }

    const { data: zone, error: zoneError } = await supabaseAdmin
      .from("logistics_delivery_zones")
      .select("id, country, state, city")
      .eq("id", zoneId)
      .eq("status", "active")
      .maybeSingle();

    if (zoneError) {
      console.error("Logistics reverse-geocode zone lookup failed.");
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

    const location = await reverseGeoapifyCoordinates(
      latitude,
      longitude,
      logisticsZone,
    );

    if (!location) {
      return json(
        request,
        { error: "These coordinates could not be verified within the selected delivery zone." },
        422,
      );
    }

    const locationToken = createLocationToken({
      user_id: auth.userId,
      zone_id: zone.id,
      location_type: locationType,
      place_id: location.place_id ?? null,
      address_line_1: location.address_line_1,
      address_line_2: location.address_line_2 ?? null,
      city: location.city,
      state: location.state,
      country: location.country,
      latitude: location.latitude,
      longitude: location.longitude,
    });

    return json(request, {
      location: {
        location_type: locationType,
        zone_id: zone.id,
        place_id: location.place_id ?? null,
        address_line_1: location.address_line_1,
        address_line_2: location.address_line_2 ?? null,
        city: location.city,
        state: location.state,
        country: location.country,
        latitude: location.latitude,
        longitude: location.longitude,
        location_token: locationToken,
      },
    });
  } catch (error) {
    console.error("Mobile logistics reverse-geocoding failed.");

    const message =
      error instanceof Error && error.message.includes("configuration")
        ? "Location services are temporarily unavailable."
        : "Unable to verify these coordinates right now.";

    return json(request, { error: message }, 500);
  }
}
