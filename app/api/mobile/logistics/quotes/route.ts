import { NextRequest, NextResponse } from "next/server";
import { clerkClient } from "@clerk/nextjs/server";

import { authenticateMobileRequest } from "@/lib/mobileAuth";
import { getCorsHeaders } from "@/lib/cors";
import { getLogisticsAuthorization } from "@/lib/logistics/authorization";
import { permissions } from "@/lib/permissions";
import { supabaseAdmin } from "@/lib/supabase/admin";

export const runtime = "nodejs";

type JsonObject = Record<string, unknown>;

type LocationInput = {
  location_type: "pickup" | "destination";
  zone_id: string;
  address_line_1: string;
  city: string;
  state: string;
  country: string;
};

type PackageInput = {
  description: string;
  quantity: number;
  weight_kg: number;
};

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const DELIVERY_TYPES = [
  "standard",
  "express",
  "scheduled",
  "intercity",
] as const;

function isObject(value: unknown): value is JsonObject {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value)
  );
}

function cleanString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function normalize(value: string): string {
  return value.trim().toLocaleLowerCase().replace(/\s+/g, " ");
}

function parseLocation(value: unknown): LocationInput | null {
  if (!isObject(value)) return null;

  const locationType = value.location_type;
  const zoneId = cleanString(value.zone_id);
  const address = cleanString(value.address_line_1);
  const city = cleanString(value.city);
  const state = cleanString(value.state);
  const country = cleanString(value.country);

  if (
    (locationType !== "pickup" &&
      locationType !== "destination") ||
    !UUID_PATTERN.test(zoneId) ||
    address.length < 5 ||
    address.length > 250 ||
    city.length < 2 ||
    city.length > 120 ||
    state.length < 2 ||
    state.length > 100 ||
    country.length < 2 ||
    country.length > 100
  ) {
    return null;
  }

  return {
    location_type: locationType,
    zone_id: zoneId,
    address_line_1: address,
    city,
    state,
    country,
  };
}

function parsePackages(value: unknown): {
  packages?: PackageInput[];
  totalWeight?: number;
  error?: string;
} {
  if (!Array.isArray(value) || value.length === 0 || value.length > 20) {
    return {
      error: "Provide between 1 and 20 shipment packages.",
    };
  }

  const packages: PackageInput[] = [];
  let totalWeight = 0;

  for (const entry of value) {
    if (!isObject(entry)) {
      return { error: "Invalid package details." };
    }

    const description = cleanString(entry.description);
    const quantity = entry.quantity;
    const weight = entry.weight_kg;

    if (
      description.length < 2 ||
      description.length > 250 ||
      typeof quantity !== "number" ||
      !Number.isInteger(quantity) ||
      quantity < 1 ||
      quantity > 100 ||
      typeof weight !== "number" ||
      !Number.isFinite(weight) ||
      weight <= 0 ||
      weight > 1000
    ) {
      return {
        error:
          "Each package requires a description, a valid quantity, and a weight greater than 0 kg.",
      };
    }

    totalWeight += quantity * weight;

    packages.push({
      description,
      quantity,
      weight_kg: weight,
    });
  }

  if (
    !Number.isFinite(totalWeight) ||
    totalWeight <= 0 ||
    totalWeight > 10000
  ) {
    return {
      error: "The combined shipment weight is outside the permitted range.",
    };
  }

  return { packages, totalWeight };
}

function formatRouteAddress(location: LocationInput): string {
  return [
    location.address_line_1,
    location.city,
    location.state,
    location.country,
  ].join(", ");
}

async function ensureActiveUser(userId: string): Promise<boolean> {
  const clerk = await clerkClient();
  const user = await clerk.users.getUser(userId);

  return !user.banned && !user.locked;
}

async function validateBusinessAccess(
  userId: string,
  businessId: string,
): Promise<boolean> {
  const { data: business, error: businessError } = await supabaseAdmin
    .from("logistics_businesses")
    .select("id")
    .eq("id", businessId)
    .eq("status", "active")
    .maybeSingle();

  if (businessError) throw businessError;
  if (!business) return false;

  const { data: membership, error: membershipError } = await supabaseAdmin
    .from("logistics_business_members")
    .select("membership_role")
    .eq("business_id", businessId)
    .eq("clerk_user_id", userId)
    .eq("status", "active")
    .maybeSingle();

  if (membershipError) throw membershipError;

  return (
    membership?.membership_role === "owner" ||
    membership?.membership_role === "admin"
  );
}

async function calculateDrivingDistanceMeters(
  origin: LocationInput,
  destination: LocationInput,
): Promise<number> {
  const apiKey = process.env.GOOGLE_MAPS_API_KEY;

  if (!apiKey) {
    throw new Error("Google Maps Routes API is not configured.");
  }

  const response = await fetch(
    "https://routes.googleapis.com/directions/v2:computeRoutes",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Goog-Api-Key": apiKey,
        "X-Goog-FieldMask": "routes.distanceMeters",
      },
      body: JSON.stringify({
        origin: {
          address: formatRouteAddress(origin),
        },
        destination: {
          address: formatRouteAddress(destination),
        },
        travelMode: "DRIVE",
        routingPreference: "TRAFFIC_UNAWARE",
        computeAlternativeRoutes: false,
      }),
      signal: AbortSignal.timeout(15000),
      cache: "no-store",
    },
  );

  if (!response.ok) {
    const providerError = await response.text();

    console.error(
      "Google Routes API request failed:",
      response.status,
      providerError.slice(0, 1000),
    );

    throw new Error("Unable to calculate the delivery route.");
  }

  const result: unknown = await response.json();

  if (!isObject(result) || !Array.isArray(result.routes)) {
    throw new Error("Google Routes API returned an invalid response.");
  }

  const firstRoute = result.routes[0];

  if (
    !isObject(firstRoute) ||
    typeof firstRoute.distanceMeters !== "number" ||
    !Number.isFinite(firstRoute.distanceMeters) ||
    firstRoute.distanceMeters <= 0
  ) {
    throw new Error("No valid driving route was found.");
  }

  return firstRoute.distanceMeters;
}

export async function OPTIONS(request: NextRequest) {
  return new NextResponse(null, {
    status: 204,
    headers: getCorsHeaders(request),
  });
}

export async function POST(request: NextRequest) {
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

    if (!(await ensureActiveUser(userId))) {
      return NextResponse.json(
        { error: "Your account is not permitted to perform this action." },
        { status: 403, headers },
      );
    }

    const body: unknown = await request.json();

    if (!isObject(body)) {
      return NextResponse.json(
        { error: "Invalid quote request." },
        { status: 400, headers },
      );
    }

    const ownerType = body.owner_type;

    if (ownerType !== "customer" && ownerType !== "business") {
      return NextResponse.json(
        { error: "Invalid quote owner type." },
        { status: 400, headers },
      );
    }

    let businessId: string | null = null;

    if (ownerType === "customer") {
      const authorization = await getLogisticsAuthorization(
        userId,
        permissions.logistics_shipments_manage,
      );

      if (
        authorization.role !== "customer" &&
        !authorization.allowed
      ) {
        return NextResponse.json(
          {
            error:
              "Customer delivery quotes are not permitted for this account.",
          },
          { status: 403, headers },
        );
      }

      if (body.business_id !== undefined && body.business_id !== null) {
        return NextResponse.json(
          { error: "Customer quotes cannot contain a business ID." },
          { status: 400, headers },
        );
      }
    } else {
      const suppliedBusinessId = cleanString(body.business_id);

      if (!UUID_PATTERN.test(suppliedBusinessId)) {
        return NextResponse.json(
          { error: "A valid business ID is required." },
          { status: 400, headers },
        );
      }

      if (
        !(await validateBusinessAccess(userId, suppliedBusinessId))
      ) {
        return NextResponse.json(
          {
            error:
              "An active business owner or admin membership is required.",
          },
          { status: 403, headers },
        );
      }

      businessId = suppliedBusinessId;
    }

    const deliveryType = body.delivery_type;

    if (
      typeof deliveryType !== "string" ||
      !DELIVERY_TYPES.includes(
        deliveryType as (typeof DELIVERY_TYPES)[number],
      )
    ) {
      return NextResponse.json(
        { error: "Select a valid delivery type." },
        { status: 400, headers },
      );
    }

    const rawLocations = body.locations;

    if (!Array.isArray(rawLocations) || rawLocations.length !== 2) {
      return NextResponse.json(
        {
          error:
            "A pickup location and a destination location are required.",
        },
        { status: 400, headers },
      );
    }

    const parsedLocations = rawLocations.map(parseLocation);

    if (parsedLocations.some((location) => location === null)) {
      return NextResponse.json(
        {
          error:
            "Both locations require valid addresses and zone IDs.",
        },
        { status: 400, headers },
      );
    }

    const locations = parsedLocations as LocationInput[];

    const pickup = locations.find(
      (location) => location.location_type === "pickup",
    );

    const destination = locations.find(
      (location) => location.location_type === "destination",
    );

    if (!pickup || !destination) {
      return NextResponse.json(
        {
          error:
            "Provide exactly one pickup location and one destination location.",
        },
        { status: 400, headers },
      );
    }

    const pickupAddress = normalize(formatRouteAddress(pickup));
    const destinationAddress = normalize(formatRouteAddress(destination));

    if (pickupAddress === destinationAddress) {
      return NextResponse.json(
        { error: "Provide distinct pickup and destination addresses." },
        { status: 400, headers },
      );
    }

    const parsedPackages = parsePackages(body.packages);

    if (
      !parsedPackages.packages ||
      parsedPackages.totalWeight === undefined
    ) {
      return NextResponse.json(
        { error: parsedPackages.error ?? "Invalid package details." },
        { status: 400, headers },
      );
    }

    const zoneIds = [...new Set([pickup.zone_id, destination.zone_id])];

    const { data: zones, error: zonesError } = await supabaseAdmin
      .from("logistics_delivery_zones")
      .select("id, country, state, city, status")
      .in("id", zoneIds);

    if (zonesError) {
      throw zonesError;
    }

    if (
      !zones ||
      zones.length !== zoneIds.length ||
      zones.some((zone) => zone.status !== "active")
    ) {
      return NextResponse.json(
        { error: "One or both selected delivery zones are unavailable." },
        { status: 422, headers },
      );
    }

    const originZone = zones.find((zone) => zone.id === pickup.zone_id);

    const destinationZone = zones.find(
      (zone) => zone.id === destination.zone_id,
    );

    function matchesZone(
      location: LocationInput,
      zone: NonNullable<typeof originZone>,
    ): boolean {
      return (
        normalize(location.country) === normalize(zone.country) &&
        normalize(location.state) === normalize(zone.state) &&
        (zone.city === null ||
          normalize(location.city) === normalize(zone.city))
      );
    }

    if (
      !originZone ||
      !destinationZone ||
      !matchesZone(pickup, originZone) ||
      !matchesZone(destination, destinationZone)
    ) {
      return NextResponse.json(
        {
          error:
            "The pickup or destination address does not match its selected delivery zone.",
        },
        { status: 422, headers },
      );
    }

    const distanceMeters = await calculateDrivingDistanceMeters(
      pickup,
      destination,
    );

    const distanceKm = distanceMeters / 1000;

    const { data: quote, error: quoteError } = await supabaseAdmin.rpc(
      "create_logistics_quote",
      {
        p_user_id: userId,
        p_owner_type: ownerType,
        p_business_id: businessId,
        p_origin_zone_id: pickup.zone_id,
        p_destination_zone_id: destination.zone_id,
        p_delivery_type: deliveryType,
        p_distance_km: distanceKm,
        p_weight_kg: parsedPackages.totalWeight,
      },
    );

    if (quoteError) {
      console.error("Logistics quote creation RPC failed:", quoteError);

      const message = quoteError.message ?? "";

      if (
        message.includes("No active pricing rule") ||
        message.includes("delivery zone is unavailable")
      ) {
        return NextResponse.json(
          {
            error:
              "Delivery pricing is not currently available for this route and delivery type.",
          },
          { status: 422, headers },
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

      return NextResponse.json(
        { error: "Unable to create a delivery quote for these details." },
        { status: 422, headers },
      );
    }

    return NextResponse.json(
      {
        quote,
        route: {
          distance_meters: distanceMeters,
          distance_km: Number(distanceKm.toFixed(2)),
        },
        estimated_weight_kg: Number(
          parsedPackages.totalWeight.toFixed(2),
        ),
      },
      { status: 201, headers },
    );
  } catch (error) {
    console.error("Mobile logistics quote creation failed:", error);

    if (
      error instanceof Error &&
      (error.name === "TimeoutError" || error.name === "AbortError")
    ) {
      return NextResponse.json(
        { error: "Route calculation timed out. Please try again." },
        { status: 504, headers },
      );
    }

    return NextResponse.json(
      { error: "Unable to create a delivery quote right now." },
      { status: 500, headers },
    );
  }
}
