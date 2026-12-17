"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useAuth } from "@clerk/nextjs";
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ClipboardList,
  Loader2,
  RefreshCw,
  Truck,
} from "lucide-react";

import { Button } from "@/components/ui/button";

type EligibleDriver = {
  id: string;
  name: string;
  driver_type: "driver" | "rider";
  employment_status: string;
  verification_status: string;
  availability_status: string;
};

type EligibleVehicle = {
  id: string;
  registration_number: string;
  vehicle_type: string;
  make: string | null;
  model: string | null;
  color: string | null;
  manufacture_year: number | null;
  capacity_kg: number | null;
  capacity_volume_cm3: number | null;
};

type EligibleShipment = {
  id: string;
  shipment_number: string;
  owner_type: string;
  delivery_type: string;
  status: string;
  payment_status: string;
  scheduled_pickup_at: string | null;
  created_at: string;
  pickup: {
    address: string;
    city: string;
    state: string;
    zone_id: string | null;
    zone_name: string | null;
  } | null;
  destination: {
    address: string;
    city: string;
    state: string;
    zone_id: string | null;
    zone_name: string | null;
  } | null;
  package_summary: {
    package_count: number;
    total_weight_kg: number;
    total_volume_cm3: number | null;
  };
  eligible: boolean;
  blockers: string[];
  eligible_drivers: EligibleDriver[];
  eligible_vehicles: EligibleVehicle[];
};

type EligibilityResult = {
  shipments?: EligibleShipment[];
  error?: string;
};

type TokenGetter = () => Promise<string | null>;

async function requestEligibility(
  getToken: TokenGetter,
): Promise<EligibleShipment[]> {
  const token = await getToken();

  if (!token) {
    throw new Error("Your session could not be verified. Sign in again.");
  }

  const response = await fetch("/api/logistics/dispatches/eligibility", {
    method: "GET",
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/json",
    },
    cache: "no-store",
  });

  const result = (await response.json()) as EligibilityResult;

  if (!response.ok) {
    throw new Error(result.error || "Unable to load dispatch eligibility.");
  }

  return Array.isArray(result.shipments) ? result.shipments : [];
}

function isCompatibleVehicle(driverType: string, vehicleType: string) {
  if (driverType === "rider") return vehicleType === "motorcycle";

  if (driverType === "driver") {
    return ["car", "van", "truck", "other"].includes(vehicleType);
  }

  return false;
}

function formatDate(value: string | null) {
  if (!value) return "Not scheduled";

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) return "Not scheduled";

  return date.toLocaleString("en-NG", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatLabel(value: string) {
  return value
    .replaceAll("_", " ")
    .replace(/\b\w/g, (character) => character.toUpperCase());
}

export default function DispatchAssignmentWorkbench() {
  const { getToken, isLoaded, isSignedIn } = useAuth();

  const [shipments, setShipments] = useState<EligibleShipment[]>([]);
  const [selectedShipmentId, setSelectedShipmentId] = useState("");
  const [selectedDriverId, setSelectedDriverId] = useState("");
  const [selectedVehicleId, setSelectedVehicleId] = useState("");

  const [priority, setPriority] = useState("normal");
  const [notes, setNotes] = useState("");

  const [loading, setLoading] = useState(true);
  const [assigning, setAssigning] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  const loadEligibility = useCallback(async () => {
    if (!isLoaded || !isSignedIn) return;

    try {
      const records = await requestEligibility(getToken);

      setShipments(records);

      setSelectedShipmentId((current) =>
        records.some((shipment) => shipment.id === current)
          ? current
          : (records[0]?.id ?? ""),
      );

      setError("");
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Unable to load dispatch eligibility.",
      );
    } finally {
      setLoading(false);
    }
  }, [getToken, isLoaded, isSignedIn]);

  useEffect(() => {
    let cancelled = false;

    async function fetchInitialEligibility() {
      try {
        const records = await requestEligibility(getToken);

        if (cancelled) return;

        setShipments(records);

        setSelectedShipmentId((current) =>
          records.some((shipment) => shipment.id === current)
            ? current
            : (records[0]?.id ?? ""),
        );

        setError("");
      } catch (err) {
        if (cancelled) return;

        setError(
          err instanceof Error
            ? err.message
            : "Unable to load dispatch eligibility.",
        );
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    if (isLoaded && isSignedIn) {
      void fetchInitialEligibility();
    }

    return () => {
      cancelled = true;
    };
  }, [getToken, isLoaded, isSignedIn]);

  const selectedShipment = shipments.find(
    (shipment) => shipment.id === selectedShipmentId,
  );

  const selectedDriver = selectedShipment?.eligible_drivers.find(
    (driver) => driver.id === selectedDriverId,
  );

  const selectedVehicle = selectedShipment?.eligible_vehicles.find(
    (vehicle) => vehicle.id === selectedVehicleId,
  );

  const availableVehicles = useMemo(() => {
    if (!selectedShipment) return [];

    if (selectedDriver) {
      return selectedShipment.eligible_vehicles.filter((vehicle) =>
        isCompatibleVehicle(selectedDriver.driver_type, vehicle.vehicle_type),
      );
    }

    return selectedShipment.eligible_vehicles;
  }, [selectedShipment, selectedDriver]);

  const availableDrivers = useMemo(() => {
    if (!selectedShipment) return [];

    if (selectedVehicle) {
      return selectedShipment.eligible_drivers.filter((driver) =>
        isCompatibleVehicle(driver.driver_type, selectedVehicle.vehicle_type),
      );
    }

    return selectedShipment.eligible_drivers;
  }, [selectedShipment, selectedVehicle]);

  function handleShipmentChange(shipmentId: string) {
    setSelectedShipmentId(shipmentId);
    setSelectedDriverId("");
    setSelectedVehicleId("");
    setError("");
    setSuccess("");
  }

  function handleDriverChange(driverId: string) {
    const nextDriver = selectedShipment?.eligible_drivers.find(
      (driver) => driver.id === driverId,
    );

    const currentVehicle = selectedShipment?.eligible_vehicles.find(
      (vehicle) => vehicle.id === selectedVehicleId,
    );

    setSelectedDriverId(driverId);

    // Keep the selected vehicle if it is compatible with this driver.
    if (
      currentVehicle &&
      nextDriver &&
      !isCompatibleVehicle(nextDriver.driver_type, currentVehicle.vehicle_type)
    ) {
      setSelectedVehicleId("");
    }

    setError("");
    setSuccess("");
  }

  function handleVehicleChange(vehicleId: string) {
    const nextVehicle = selectedShipment?.eligible_vehicles.find(
      (vehicle) => vehicle.id === vehicleId,
    );

    const currentDriver = selectedShipment?.eligible_drivers.find(
      (driver) => driver.id === selectedDriverId,
    );

    setSelectedVehicleId(vehicleId);

    // Keep the selected driver if compatible with this vehicle.
    if (
      currentDriver &&
      nextVehicle &&
      !isCompatibleVehicle(currentDriver.driver_type, nextVehicle.vehicle_type)
    ) {
      setSelectedDriverId("");
    }

    setError("");
    setSuccess("");
  }

  async function refreshEligibility() {
    setLoading(true);
    setError("");
    setSuccess("");
    setSelectedDriverId("");
    setSelectedVehicleId("");

    await loadEligibility();
  }

  async function createAssignment() {
    if (!selectedShipment || !selectedShipment.eligible) return;
    if (!selectedDriver || !selectedVehicle) return;

    if (
      !isCompatibleVehicle(
        selectedDriver.driver_type,
        selectedVehicle.vehicle_type,
      )
    ) {
      setError("The selected driver and vehicle types are incompatible.");
      return;
    }

    setAssigning(true);
    setError("");
    setSuccess("");

    try {
      const token = await getToken();

      if (!token) {
        throw new Error("Your session could not be verified. Sign in again.");
      }

      const response = await fetch("/api/logistics/assignments", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          shipment_id: selectedShipment.id,
          driver_id: selectedDriver.id,
          vehicle_id: selectedVehicle.id,
          priority,
          notes: notes.trim() || null,
        }),
      });

      const result = await response.json();

      if (!response.ok) {
        throw new Error(
          result.error ||
            "Assignment could not be created. Refresh eligibility and try again.",
        );
      }

      setSuccess(
        `Assignment created successfully for ${selectedShipment.shipment_number}.`,
      );

      setSelectedDriverId("");
      setSelectedVehicleId("");
      setNotes("");

      await loadEligibility();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Unable to create the assignment.",
      );
    } finally {
      setAssigning(false);
    }
  }

  if (!isLoaded || !isSignedIn) return null;

  return (
    <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 p-5">
        <div className="flex items-start gap-3">
          <div className="rounded-xl bg-shop-light-green/10 p-2.5">
            <Truck className="h-5 w-5 text-shop-light-green" />
          </div>

          <div>
            <h2 className="font-semibold text-slate-900">
              Assignment workbench
            </h2>

            <p className="mt-1 text-sm text-slate-500">
              Allocate paid shipments to compatible drivers and vehicles.
            </p>
          </div>
        </div>

        <Button
          variant="outline"
          size="sm"
          onClick={refreshEligibility}
          disabled={loading || assigning}
        >
          <RefreshCw
            className={`mr-2 h-4 w-4 ${loading ? "animate-spin" : ""}`}
          />
          Refresh eligibility
        </Button>
      </div>

      {error && (
        <div
          role="alert"
          className="m-5 flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800"
        >
          <AlertCircle className="mt-0.5 h-5 w-5 shrink-0" />
          <p>{error}</p>
        </div>
      )}

      {success && (
        <div
          role="status"
          className="m-5 flex items-start gap-3 rounded-xl border border-green-200 bg-green-50 p-4 text-sm text-green-800"
        >
          <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0" />
          <p>{success}</p>
        </div>
      )}

      {loading ? (
        <div className="flex min-h-48 items-center justify-center gap-3 text-sm text-slate-500">
          <Loader2 className="h-5 w-5 animate-spin" />
          Checking shipment, driver and vehicle eligibility...
        </div>
      ) : shipments.length === 0 ? (
        <div className="flex min-h-48 flex-col items-center justify-center px-5 text-center">
          <ClipboardList className="h-10 w-10 text-slate-300" />

          <h3 className="mt-3 font-semibold text-slate-800">
            No shipments awaiting assignment
          </h3>

          <p className="mt-1 max-w-md text-sm text-slate-500">
            Paid shipments will appear here when they reach the awaiting
            assignment stage.
          </p>
        </div>
      ) : (
        <div className="grid gap-6 p-5 xl:grid-cols-[minmax(0,1fr)_minmax(320px,0.85fr)]">
          <div className="space-y-4">
            <div>
              <label
                htmlFor="assignment-shipment"
                className="mb-2 block text-sm font-medium text-slate-700"
              >
                Shipment awaiting assignment
              </label>

              <div className="relative">
                <select
                  id="assignment-shipment"
                  value={selectedShipmentId}
                  onChange={(event) => handleShipmentChange(event.target.value)}
                  className="h-11 w-full appearance-none rounded-md border border-input bg-background px-3 pr-10 text-sm"
                >
                  {shipments.map((shipment) => (
                    <option key={shipment.id} value={shipment.id}>
                      {shipment.shipment_number} —{" "}
                      {shipment.eligible ? "Eligible" : "Blocked"}
                    </option>
                  ))}
                </select>

                <ChevronDown className="pointer-events-none absolute right-3 top-3 h-4 w-4 text-slate-400" />
              </div>
            </div>

            {selectedShipment && (
              <>
                <div className="rounded-xl border border-slate-200 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="font-semibold text-slate-900">
                        {selectedShipment.shipment_number}
                      </p>

                      <p className="mt-1 text-xs text-slate-500">
                        {formatLabel(selectedShipment.delivery_type)} ·{" "}
                        {formatLabel(selectedShipment.owner_type)}
                      </p>
                    </div>

                    <span
                      className={`rounded-full px-3 py-1 text-xs font-semibold ${
                        selectedShipment.eligible
                          ? "bg-green-100 text-green-800"
                          : "bg-amber-100 text-amber-800"
                      }`}
                    >
                      {selectedShipment.eligible
                        ? "Eligible for assignment"
                        : "Eligibility blocked"}
                    </span>
                  </div>

                  <div className="mt-4 grid gap-4 text-sm sm:grid-cols-2">
                    <div>
                      <p className="text-xs font-semibold uppercase text-slate-400">
                        Pickup
                      </p>

                      <p className="mt-1 font-medium text-slate-800">
                        {selectedShipment.pickup?.city ?? "Unavailable"}
                        {selectedShipment.pickup?.state
                          ? `, ${selectedShipment.pickup.state}`
                          : ""}
                      </p>

                      <p className="mt-1 text-xs text-slate-500">
                        {selectedShipment.pickup?.zone_name ?? "No active zone"}
                      </p>
                    </div>

                    <div>
                      <p className="text-xs font-semibold uppercase text-slate-400">
                        Destination
                      </p>

                      <p className="mt-1 font-medium text-slate-800">
                        {selectedShipment.destination?.city ?? "Unavailable"}
                        {selectedShipment.destination?.state
                          ? `, ${selectedShipment.destination.state}`
                          : ""}
                      </p>

                      <p className="mt-1 text-xs text-slate-500">
                        {selectedShipment.destination?.zone_name ??
                          "No active zone"}
                      </p>
                    </div>
                  </div>

                  <div className="mt-4 grid grid-cols-3 gap-3 border-t border-slate-100 pt-4 text-sm">
                    <div>
                      <p className="text-xs text-slate-500">Packages</p>
                      <p className="mt-1 font-semibold text-slate-900">
                        {selectedShipment.package_summary.package_count}
                      </p>
                    </div>

                    <div>
                      <p className="text-xs text-slate-500">Total weight</p>
                      <p className="mt-1 font-semibold text-slate-900">
                        {selectedShipment.package_summary.total_weight_kg.toFixed(
                          2,
                        )}{" "}
                        kg
                      </p>
                    </div>

                    <div>
                      <p className="text-xs text-slate-500">Scheduled pickup</p>
                      <p className="mt-1 font-semibold text-slate-900">
                        {formatDate(selectedShipment.scheduled_pickup_at)}
                      </p>
                    </div>
                  </div>
                </div>

                {!selectedShipment.eligible && (
                  <div className="rounded-xl border border-amber-200 bg-amber-50 p-4">
                    <h3 className="text-sm font-semibold text-amber-900">
                      Assignment requirements not met
                    </h3>

                    <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-amber-800">
                      {selectedShipment.blockers.map((blocker) => (
                        <li key={blocker}>{blocker}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </>
            )}
          </div>

          <div className="space-y-4">
            <div>
              <label
                htmlFor="assignment-driver"
                className="mb-2 block text-sm font-medium text-slate-700"
              >
                Eligible driver or rider
              </label>

              <select
                id="assignment-driver"
                value={selectedDriverId}
                onChange={(event) => handleDriverChange(event.target.value)}
                disabled={
                  !selectedShipment?.eligible || availableDrivers.length === 0
                }
                className="h-11 w-full rounded-md border border-input bg-background px-3 text-sm disabled:cursor-not-allowed disabled:opacity-60"
              >
                <option value="">Select a driver or rider</option>

                {availableDrivers.map((driver) => (
                  <option key={driver.id} value={driver.id}>
                    {driver.name} ({formatLabel(driver.driver_type)})
                  </option>
                ))}
              </select>

              <p className="mt-1 text-xs text-slate-500">
                {availableDrivers.length} compatible driver(s) available for the
                selected vehicle.
              </p>
            </div>

            <div>
              <label
                htmlFor="assignment-vehicle"
                className="mb-2 block text-sm font-medium text-slate-700"
              >
                Compatible vehicle
              </label>

              <select
                id="assignment-vehicle"
                value={selectedVehicleId}
                onChange={(event) => handleVehicleChange(event.target.value)}
                disabled={
                  !selectedShipment?.eligible || availableVehicles.length === 0
                }
                className="h-11 w-full rounded-md border border-input bg-background px-3 text-sm disabled:cursor-not-allowed disabled:opacity-60"
              >
                <option value="">Select a vehicle</option>

                {availableVehicles.map((vehicle) => (
                  <option key={vehicle.id} value={vehicle.id}>
                    {vehicle.registration_number} —{" "}
                    {vehicle.make ?? vehicle.vehicle_type} {vehicle.model ?? ""}{" "}
                    · {vehicle.capacity_kg} kg
                  </option>
                ))}
              </select>

              <p className="mt-1 text-xs text-slate-500">
                {availableVehicles.length} compatible vehicle(s) meet the
                capacity requirements.
              </p>
            </div>

            <div>
              <label
                htmlFor="assignment-priority"
                className="mb-2 block text-sm font-medium text-slate-700"
              >
                Assignment priority
              </label>

              <select
                id="assignment-priority"
                value={priority}
                onChange={(event) => setPriority(event.target.value)}
                className="h-11 w-full rounded-md border border-input bg-background px-3 text-sm"
              >
                <option value="low">Low</option>
                <option value="normal">Normal</option>
                <option value="high">High</option>
                <option value="urgent">Urgent</option>
              </select>
            </div>

            <div>
              <label
                htmlFor="assignment-notes"
                className="mb-2 block text-sm font-medium text-slate-700"
              >
                Assignment notes
              </label>

              <textarea
                id="assignment-notes"
                value={notes}
                onChange={(event) => setNotes(event.target.value)}
                maxLength={2000}
                rows={3}
                placeholder="Optional operational instructions..."
                className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
              />
            </div>

            <Button
              className="w-full"
              onClick={createAssignment}
              disabled={
                assigning ||
                !selectedShipment?.eligible ||
                !selectedDriver ||
                !selectedVehicle ||
                !isCompatibleVehicle(
                  selectedDriver?.driver_type ?? "",
                  selectedVehicle?.vehicle_type ?? "",
                )
              }
            >
              {assigning ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Creating assignment...
                </>
              ) : (
                <>
                  <Truck className="mr-2 h-4 w-4" />
                  Create driver assignment
                </>
              )}
            </Button>

            <p className="text-xs leading-5 text-slate-400">
              The server and database revalidate driver type, vehicle type,
              shipment, service-zone coverage and capacity before reserving
              resources.
            </p>
          </div>
        </div>
      )}
    </section>
  );
}
