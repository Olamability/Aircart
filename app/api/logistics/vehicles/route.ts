import { NextRequest, NextResponse } from "next/server";

import { authenticateMobileRequest } from "@/lib/mobileAuth";
import { getCorsHeaders } from "@/lib/cors";
import { getLogisticsAuthorization } from "@/lib/logistics/authorization";
import { permissions } from "@/lib/permissions";
import { supabaseAdmin } from "@/lib/supabase/admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const VEHICLE_TYPES = ["motorcycle", "car", "van", "truck", "other"] as const;

interface VehicleInput {
  registration_number: string;
  vehicle_type: (typeof VEHICLE_TYPES)[number];
  make: string | null;
  model: string | null;
  color: string | null;
  manufacture_year: number | null;
  capacity_kg: number | null;
  capacity_volume_cm3: number | null;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function optionalText(
  value: unknown,
  label: string,
  maxLength: number,
): { value: string | null; error?: string } {
  if (value === undefined || value === null || value === "") {
    return { value: null };
  }

  if (typeof value !== "string") {
    return { value: null, error: `${label} must be text.` };
  }

  const normalized = value.trim();

  if (normalized.length > maxLength) {
    return {
      value: null,
      error: `${label} cannot exceed ${maxLength} characters.`,
    };
  }

  return { value: normalized || null };
}

function optionalPositiveNumber(
  value: unknown,
  label: string,
): { value: number | null; error?: string } {
  if (value === undefined || value === null || value === "") {
    return { value: null };
  }

  const parsed =
    typeof value === "number"
      ? value
      : typeof value === "string"
        ? Number(value.trim())
        : Number.NaN;

  if (!Number.isFinite(parsed) || parsed <= 0) {
    return { value: null, error: `${label} must be a positive number.` };
  }

  return { value: parsed };
}

function parseVehicleInput(body: Record<string, unknown>): {
  value?: VehicleInput;
  error?: string;
} {
  const registration =
    typeof body.registration_number === "string"
      ? body.registration_number.trim().toUpperCase()
      : "";

  if (registration.length < 2 || registration.length > 40) {
    return {
      error: "Registration number must be between 2 and 40 characters.",
    };
  }

  const vehicleType = body.vehicle_type;

  if (
    typeof vehicleType !== "string" ||
    !VEHICLE_TYPES.includes(vehicleType as VehicleInput["vehicle_type"])
  ) {
    return { error: "Select a valid vehicle type." };
  }

  const make = optionalText(body.make, "Make", 100);
  const model = optionalText(body.model, "Model", 100);
  const color = optionalText(body.color, "Colour", 60);
  const capacityKg = optionalPositiveNumber(
    body.capacity_kg,
    "Weight capacity",
  );
  const capacityVolume = optionalPositiveNumber(
    body.capacity_volume_cm3,
    "Volume capacity",
  );

  for (const result of [make, model, color, capacityKg, capacityVolume]) {
    if (result.error) return { error: result.error };
  }

  let manufactureYear: number | null = null;

  if (
    body.manufacture_year !== undefined &&
    body.manufacture_year !== null &&
    body.manufacture_year !== ""
  ) {
    manufactureYear = Number(body.manufacture_year);

    if (
      !Number.isInteger(manufactureYear) ||
      manufactureYear < 1900 ||
      manufactureYear > 2100
    ) {
      return { error: "Enter a valid manufacture year." };
    }
  }

  return {
    value: {
      registration_number: registration,
      vehicle_type: vehicleType as VehicleInput["vehicle_type"],
      make: make.value,
      model: model.value,
      color: color.value,
      manufacture_year: manufactureYear,
      capacity_kg: capacityKg.value,
      capacity_volume_cm3: capacityVolume.value,
    },
  };
}

async function authorize(
  request: NextRequest,
  permission:
    | typeof permissions.logistics_vehicles_view
    | typeof permissions.logistics_vehicles_manage,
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

  const authorization = await getLogisticsAuthorization(
    authenticated.userId,
    permission,
  );

  if (!authorization.allowed) {
    return {
      response: NextResponse.json(
        { error: "You do not have permission to perform this action." },
        { status: 403, headers: getCorsHeaders(request) },
      ),
    };
  }

  return { userId: authenticated.userId };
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
    const authorization = await authorize(
      request,
      permissions.logistics_vehicles_view,
    );

    if ("response" in authorization) return authorization.response;

    const { data, error } = await supabaseAdmin
      .from("logistics_vehicles")
      .select(
        [
          "id",
          "registration_number",
          "vehicle_type",
          "make",
          "model",
          "color",
          "status",
          "manufacture_year",
          "capacity_kg",
          "capacity_volume_cm3",
          "verification_status",
          "availability_status",
          "created_by_clerk_user_id",
          "created_at",
          "updated_at",
          "verification_notes",
          "verification_reviewed_by_clerk_user_id",
          "verification_reviewed_at",
        ].join(", "),
      )
      .order("created_at", { ascending: false })
      .limit(200);

    if (error) throw error;

    const manageAuthorization = await getLogisticsAuthorization(
      authorization.userId,
      permissions.logistics_vehicles_manage,
    );

    return NextResponse.json(
      {
        vehicles: data ?? [],
        can_manage: manageAuthorization.allowed,
      },
      { status: 200, headers },
    );
  } catch (error) {
    console.error("Logistics vehicle retrieval failed:", error);

    return NextResponse.json(
      { error: "Unable to retrieve the vehicle fleet right now." },
      { status: 500, headers },
    );
  }
}

export async function POST(request: NextRequest) {
  const headers = getCorsHeaders(request);

  try {
    const authorization = await authorize(
      request,
      permissions.logistics_vehicles_manage,
    );

    if ("response" in authorization) return authorization.response;

    const body: unknown = await request.json();

    if (!isObject(body)) {
      return NextResponse.json(
        { error: "Invalid vehicle registration request." },
        { status: 400, headers },
      );
    }

    const parsed = parseVehicleInput(body);

    if (!parsed.value) {
      return NextResponse.json(
        { error: parsed.error },
        { status: 400, headers },
      );
    }

    const { value } = parsed;

    const { data, error } = await supabaseAdmin.rpc(
      "register_logistics_vehicle",
      {
        p_actor_clerk_user_id: authorization.userId,
        p_registration_number: value.registration_number,
        p_vehicle_type: value.vehicle_type,
        p_make: value.make,
        p_model: value.model,
        p_color: value.color,
        p_manufacture_year: value.manufacture_year,
        p_capacity_kg: value.capacity_kg,
        p_capacity_volume_cm3: value.capacity_volume_cm3,
        p_request_id: crypto.randomUUID(),
      },
    );

    if (error) {
      console.error("Vehicle registration RPC failed:", error);

      if (error.code === "23505") {
        return NextResponse.json(
          {
            error:
              "A vehicle with this registration number is already registered.",
          },
          { status: 409, headers },
        );
      }

      if (error.code === "22023") {
        return NextResponse.json(
          { error: error.message },
          { status: 400, headers },
        );
      }

      return NextResponse.json(
        { error: "Unable to register this vehicle. Verify the details." },
        { status: 422, headers },
      );
    }

    return NextResponse.json(
      {
        success: true,
        vehicle: data?.vehicle ?? null,
        message:
          "Vehicle registered successfully. Verification is still pending.",
      },
      { status: 201, headers },
    );
  } catch (error) {
    console.error("Logistics vehicle registration failed:", error);

    return NextResponse.json(
      { error: "Unable to register the vehicle right now." },
      { status: 500, headers },
    );
  }
}
