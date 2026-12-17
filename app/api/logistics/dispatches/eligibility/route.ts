import { NextRequest, NextResponse } from "next/server";
import { clerkClient } from "@clerk/nextjs/server";

import { authenticateMobileRequest } from "@/lib/mobileAuth";
import { getCorsHeaders } from "@/lib/cors";
import { getLogisticsAuthorization } from "@/lib/logistics/authorization";
import { permissions } from "@/lib/permissions";
import { supabaseAdmin } from "@/lib/supabase/admin";

export const runtime = "nodejs";

type ShipmentLocation = {
  shipment_id: string;
  location_type: "pickup" | "destination";
  zone_id: string | null;
  address_line_1: string;
  city: string;
  state: string;
};

type ShipmentPackage = {
  shipment_id: string;
  quantity: number;
  weight_kg: number | null;
  length_cm: number | null;
  width_cm: number | null;
  height_cm: number | null;
};

type Driver = {
  id: string;
  clerk_user_id: string;
  first_name: string;
  last_name: string;
  driver_type: string;
  verification_status: string;
  verification_expires_at: string | null;
  employment_status: string;
  availability_status: string;
};

type CapabilityRow = {
  clerk_user_id: string;
  capability: string;
  status: string;
};

type Vehicle = {
  id: string;
  registration_number: string;
  vehicle_type: string;
  make: string | null;
  model: string | null;
  color: string | null;
  manufacture_year: number | null;
  capacity_kg: number | null;
  capacity_volume_cm3: number | null;
  status: string;
  verification_status: string;
  availability_status: string;
};

function jsonError(message: string, status: number, headers: HeadersInit) {
  return NextResponse.json({ error: message }, { status, headers });
}

async function ensureActiveClerkUser(userId: string): Promise<boolean> {
  const clerk = await clerkClient();
  const user = await clerk.users.getUser(userId);

  return !user.banned && !user.locked;
}

function isCompatibleVehicle(driverType: string, vehicleType: string) {
  if (driverType === "rider") {
    return vehicleType === "motorcycle";
  }

  if (driverType === "driver") {
    return ["car", "van", "truck", "other"].includes(vehicleType);
  }

  return false;
}

export async function OPTIONS(request: NextRequest) {
  return new NextResponse(null, {
    status: 204,
    headers: getCorsHeaders(request),
  });
}

/**
 * GET /api/logistics/dispatches/eligibility
 *
 * Returns paid shipments awaiting assignment, with compatible
 * drivers and vehicles and reasons for any eligibility blockers.
 *
 * Requires logistics_dispatch_view and logistics_assignments_manage.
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

    const viewAuthorization = await getLogisticsAuthorization(
      userId,
      permissions.logistics_dispatch_view,
    );

    const manageAuthorization = await getLogisticsAuthorization(
      userId,
      permissions.logistics_assignments_manage,
    );

    if (!viewAuthorization.allowed || !manageAuthorization.allowed) {
      return jsonError(
        "You do not have permission to manage dispatch assignments.",
        403,
        headers,
      );
    }

    const { data: shipments, error: shipmentError } = await supabaseAdmin
      .from("logistics_shipments")
      .select(
        "id, shipment_number, owner_type, delivery_type, status, payment_status, scheduled_pickup_at, created_at",
      )
      .eq("status", "awaiting_assignment")
      .eq("payment_status", "paid")
      .order("created_at", { ascending: true })
      .limit(50);

    if (shipmentError) {
      console.error(
        "[logistics/dispatches/eligibility] Shipments:",
        shipmentError,
      );

      return jsonError(
        "Unable to load shipments awaiting assignment.",
        500,
        headers,
      );
    }

    if (!shipments?.length) {
      return NextResponse.json(
        { shipments: [], total: 0 },
        { status: 200, headers },
      );
    }

    const shipmentIds = shipments.map((shipment) => shipment.id);

    const [locationsResult, packagesResult, driversResult, vehiclesResult] =
      await Promise.all([
        supabaseAdmin
          .from("logistics_shipment_locations")
          .select(
            "shipment_id, location_type, zone_id, address_line_1, city, state",
          )
          .in("shipment_id", shipmentIds),

        supabaseAdmin
          .from("logistics_shipment_packages")
          .select(
            "shipment_id, quantity, weight_kg, length_cm, width_cm, height_cm",
          )
          .in("shipment_id", shipmentIds),

        supabaseAdmin
          .from("logistics_drivers")
          .select(
            "id, clerk_user_id, first_name, last_name, driver_type, verification_status, verification_expires_at, employment_status, availability_status",
          ),

        supabaseAdmin
          .from("logistics_vehicles")
          .select(
            "id, registration_number, vehicle_type, make, model, color, manufacture_year, capacity_kg, capacity_volume_cm3, status, verification_status, availability_status",
          ),
      ]);

    const queryErrors = [
      locationsResult.error,
      packagesResult.error,
      driversResult.error,
      vehiclesResult.error,
    ].filter(Boolean);

    if (queryErrors.length) {
      console.error(
        "[logistics/dispatches/eligibility] Supporting data:",
        queryErrors,
      );

      return jsonError(
        "Unable to load dispatch eligibility data.",
        500,
        headers,
      );
    }

    const locations = (locationsResult.data ?? []) as ShipmentLocation[];
    const packages = (packagesResult.data ?? []) as ShipmentPackage[];
    const drivers = (driversResult.data ?? []) as Driver[];
    const vehicles = (vehiclesResult.data ?? []) as Vehicle[];

    const activeDrivers = drivers.filter((driver) => {
      if (!["driver", "rider"].includes(driver.driver_type)) return false;
      if (driver.employment_status !== "active") return false;
      if (driver.verification_status !== "verified") return false;
      if (
        driver.verification_expires_at &&
        new Date(driver.verification_expires_at).getTime() <= Date.now()
      ) {
        return false;
      }
      if (driver.availability_status !== "available") return false;
      return true;
    });

    const activeDriverClerkIds = [
      ...new Set(activeDrivers.map((driver) => driver.clerk_user_id)),
    ];

    const activeCapabilityKeys = new Set<string>();
    const activeClerkUserIds = new Set<string>();

    if (activeDriverClerkIds.length > 0) {
      const { data: capabilitiesData, error: capabilitiesError } =
        await supabaseAdmin
          .from("platform_user_capabilities")
          .select("clerk_user_id, capability, status")
          .in("clerk_user_id", activeDriverClerkIds)
          .in("capability", ["driver", "rider"])
          .eq("status", "active");

      if (capabilitiesError) {
        console.error(
          "[logistics/dispatches/eligibility] Capability lookup failed:",
          capabilitiesError,
        );
        return jsonError(
          "Unable to verify driver operational capabilities.",
          500,
          headers,
        );
      }

      for (const row of (capabilitiesData ?? []) as CapabilityRow[]) {
        activeCapabilityKeys.add(`${row.clerk_user_id}:${row.capability}`);
      }

      const capabilityEligibleClerkIds = activeDriverClerkIds.filter((id) =>
        activeDrivers.some(
          (driver) =>
            driver.clerk_user_id === id &&
            activeCapabilityKeys.has(`${id}:${driver.driver_type}`),
        ),
      );

      if (capabilityEligibleClerkIds.length > 0) {
        const clerk = await clerkClient();
        for (let i = 0; i < capabilityEligibleClerkIds.length; i += 100) {
          const chunk = capabilityEligibleClerkIds.slice(i, i + 100);
          const batch = await clerk.users.getUserList({
            userId: chunk,
            limit: chunk.length,
          });
          for (const clerkUser of batch.data) {
            if (!clerkUser.banned && !clerkUser.locked) {
              activeClerkUserIds.add(clerkUser.id);
            }
          }
        }
      }
    }

    const operationallyEligibleDrivers = activeDrivers.filter(
      (driver) =>
        activeCapabilityKeys.has(
          `${driver.clerk_user_id}:${driver.driver_type}`,
        ) && activeClerkUserIds.has(driver.clerk_user_id),
    );

    const zoneIds = [
      ...new Set(
        locations
          .map((location) => location.zone_id)
          .filter((id): id is string => Boolean(id)),
      ),
    ];

    const driverIds = drivers.map((driver) => driver.id);

    const [zonesResult, driverZonesResult] = await Promise.all([
      zoneIds.length
        ? supabaseAdmin
            .from("logistics_delivery_zones")
            .select("id, zone_code, name, status")
            .in("id", zoneIds)
        : Promise.resolve({ data: [], error: null }),

      driverIds.length
        ? supabaseAdmin
            .from("logistics_driver_zones")
            .select("driver_id, zone_id")
            .in("driver_id", driverIds)
        : Promise.resolve({ data: [], error: null }),
    ]);

    if (zonesResult.error || driverZonesResult.error) {
      console.error(
        "[logistics/dispatches/eligibility] Zones:",
        zonesResult.error,
        driverZonesResult.error,
      );

      return jsonError(
        "Unable to verify dispatch service zones.",
        500,
        headers,
      );
    }

    const zones = zonesResult.data ?? [];
    const driverZoneAssignments = driverZonesResult.data ?? [];

    const zoneMap = new Map(zones.map((zone) => [zone.id, zone]));
    const driverZoneMap = new Map<string, Set<string>>();

    for (const assignment of driverZoneAssignments) {
      const existing = driverZoneMap.get(assignment.driver_id) ?? new Set();

      existing.add(assignment.zone_id);
      driverZoneMap.set(assignment.driver_id, existing);
    }

    const locationsByShipment = new Map<string, ShipmentLocation[]>();
    const packagesByShipment = new Map<string, ShipmentPackage[]>();

    for (const location of locations) {
      const existing = locationsByShipment.get(location.shipment_id) ?? [];
      existing.push(location);
      locationsByShipment.set(location.shipment_id, existing);
    }

    for (const item of packages) {
      const existing = packagesByShipment.get(item.shipment_id) ?? [];
      existing.push(item);
      packagesByShipment.set(item.shipment_id, existing);
    }

    const result = shipments.map((shipment) => {
      const shipmentLocations = locationsByShipment.get(shipment.id) ?? [];
      const shipmentPackages = packagesByShipment.get(shipment.id) ?? [];

      const pickup = shipmentLocations.find(
        (location) => location.location_type === "pickup",
      );

      const destination = shipmentLocations.find(
        (location) => location.location_type === "destination",
      );

      const blockers: string[] = [];

      if (!pickup?.zone_id) {
        blockers.push("Pickup location has no assigned delivery zone.");
      }

      if (!destination?.zone_id) {
        blockers.push("Destination has no assigned delivery zone.");
      }

      if (pickup?.zone_id) {
        const zone = zoneMap.get(pickup.zone_id);

        if (!zone || zone.status !== "active") {
          blockers.push("Pickup delivery zone is inactive or unavailable.");
        }
      }

      if (destination?.zone_id) {
        const zone = zoneMap.get(destination.zone_id);

        if (!zone || zone.status !== "active") {
          blockers.push(
            "Destination delivery zone is inactive or unavailable.",
          );
        }
      }

      if (!shipmentPackages.length) {
        blockers.push("Shipment has no registered packages.");
      }

      if (
        shipmentPackages.some(
          (item) => item.weight_kg === null || item.weight_kg === undefined,
        )
      ) {
        blockers.push("Every package must have a recorded weight.");
      }

      const totalWeight = shipmentPackages.reduce(
        (total, item) =>
          total + Number(item.weight_kg ?? 0) * Number(item.quantity),
        0,
      );

      const hasCompleteDimensions = shipmentPackages.every(
        (item) =>
          item.length_cm !== null &&
          item.width_cm !== null &&
          item.height_cm !== null,
      );

      const totalVolume = shipmentPackages.reduce(
        (total, item) =>
          total +
          Number(item.length_cm ?? 0) *
            Number(item.width_cm ?? 0) *
            Number(item.height_cm ?? 0) *
            Number(item.quantity),
        0,
      );

      const zoneEligibleDrivers = operationallyEligibleDrivers.filter((driver) => {
        if (!pickup?.zone_id || !destination?.zone_id) return false;

        const assignedZones = driverZoneMap.get(driver.id);

        return Boolean(
          assignedZones?.has(pickup.zone_id) &&
          assignedZones.has(destination.zone_id),
        );
      });

      const capacityEligibleVehicles = vehicles.filter((vehicle) => {
        if (vehicle.status !== "active") return false;
        if (vehicle.verification_status !== "verified") return false;
        if (vehicle.availability_status !== "available") return false;
        if (vehicle.capacity_kg === null) return false;
        if (blockers.length > 0) return false;
        if (totalWeight > Number(vehicle.capacity_kg)) return false;

        if (vehicle.capacity_volume_cm3 !== null) {
          if (!hasCompleteDimensions) return false;
          if (totalVolume > Number(vehicle.capacity_volume_cm3)) return false;
        }

        return true;
      });

      const compatiblePairs = zoneEligibleDrivers.flatMap((driver) =>
        capacityEligibleVehicles
          .filter((vehicle) =>
            isCompatibleVehicle(driver.driver_type, vehicle.vehicle_type),
          )
          .map((vehicle) => ({
            driver,
            vehicle,
          })),
      );

      const eligibleDriverIds = new Set(
        compatiblePairs.map((pair) => pair.driver.id),
      );

      const eligibleVehicleIds = new Set(
        compatiblePairs.map((pair) => pair.vehicle.id),
      );

      const eligibleDrivers = zoneEligibleDrivers
        .filter((driver) => eligibleDriverIds.has(driver.id))
        .map((driver) => ({
          id: driver.id,
          name: `${driver.first_name} ${driver.last_name}`.trim(),
          driver_type: driver.driver_type,
          employment_status: driver.employment_status,
          verification_status: driver.verification_status,
          availability_status: driver.availability_status,
        }));

      const eligibleVehicles = capacityEligibleVehicles
        .filter((vehicle) => eligibleVehicleIds.has(vehicle.id))
        .map((vehicle) => ({
          id: vehicle.id,
          registration_number: vehicle.registration_number,
          vehicle_type: vehicle.vehicle_type,
          make: vehicle.make,
          model: vehicle.model,
          color: vehicle.color,
          manufacture_year: vehicle.manufacture_year,
          capacity_kg: vehicle.capacity_kg,
          capacity_volume_cm3: vehicle.capacity_volume_cm3,
        }));

      if (!eligibleDrivers.length) {
        if (!zoneEligibleDrivers.length) {
          blockers.push(
            "No available verified driver or rider covers both shipment zones.",
          );
        } else if (!capacityEligibleVehicles.length) {
          blockers.push(
            "No available verified vehicle meets this shipment's capacity requirements.",
          );
        } else {
          blockers.push(
            "No available driver or rider has a compatible vehicle for this shipment.",
          );
        }
      }

      if (
        zoneEligibleDrivers.length > 0 &&
        !capacityEligibleVehicles.length &&
        !blockers.some((blocker) => blocker.includes("vehicle"))
      ) {
        blockers.push(
          "No available verified vehicle meets this shipment's capacity requirements.",
        );
      }

      return {
        ...shipment,
        pickup: pickup
          ? {
              address: pickup.address_line_1,
              city: pickup.city,
              state: pickup.state,
              zone_id: pickup.zone_id,
              zone_name: pickup.zone_id
                ? (zoneMap.get(pickup.zone_id)?.name ?? null)
                : null,
            }
          : null,
        destination: destination
          ? {
              address: destination.address_line_1,
              city: destination.city,
              state: destination.state,
              zone_id: destination.zone_id,
              zone_name: destination.zone_id
                ? (zoneMap.get(destination.zone_id)?.name ?? null)
                : null,
            }
          : null,
        package_summary: {
          package_count: shipmentPackages.length,
          total_weight_kg: totalWeight,
          total_volume_cm3: hasCompleteDimensions ? totalVolume : null,
        },
        eligible: blockers.length === 0,
        blockers,
        eligible_drivers: eligibleDrivers,
        eligible_vehicles: eligibleVehicles,
      };
    });

    return NextResponse.json(
      {
        shipments: result,
        total: result.length,
      },
      { status: 200, headers },
    );
  } catch (error) {
    console.error("[logistics/dispatches/eligibility] Error:", error);

    return jsonError(
      "An unexpected error occurred while checking dispatch eligibility.",
      500,
      headers,
    );
  }
}
