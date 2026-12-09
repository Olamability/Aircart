"use client";

import { useAuth } from "@clerk/nextjs";
import {
  AlertCircle,
  CheckCircle2,
  LoaderCircle,
  RefreshCw,
  ShieldCheck,
  Truck,
  Plus,
  Package,
} from "lucide-react";
import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

interface Vehicle {
  id: string;
  registration_number: string;
  vehicle_type: string;
  make: string | null;
  model: string | null;
  color: string | null;
  status: string;
  manufacture_year: number | null;
  capacity_kg: number | null;
  capacity_volume_cm3: number | null;
  verification_status: string;
  availability_status: string;
  created_at: string;
  updated_at: string;
}

interface VehiclesResponse {
  vehicles?: Vehicle[];
  can_manage?: boolean;
  error?: string;
  message?: string;
}

interface Notice {
  type: "success" | "error";
  message: string;
}

const initialForm = {
  registration_number: "",
  vehicle_type: "motorcycle",
  make: "",
  model: "",
  color: "",
  manufacture_year: "",
  capacity_kg: "",
  capacity_volume_cm3: "",
};

function formatStatus(value: string) {
  return value
    .replaceAll("_", " ")
    .replace(/\b\w/g, (character) => character.toUpperCase());
}

function StatusBadge({ value }: { value: string }) {
  const normalized = value.toLowerCase();

  const styles =
    normalized === "verified" ||
    normalized === "active" ||
    normalized === "available"
      ? "bg-emerald-50 text-emerald-700 ring-emerald-200"
      : normalized === "rejected" ||
          normalized === "suspended" ||
          normalized === "retired" ||
          normalized === "maintenance"
        ? "bg-red-50 text-red-700 ring-red-200"
        : "bg-amber-50 text-amber-800 ring-amber-200";

  return (
    <span
      className={`inline-flex whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold ring-1 ring-inset ${styles}`}
    >
      {formatStatus(value)}
    </span>
  );
}

export default function VehiclesManager() {
  const { getToken, isLoaded, isSignedIn } = useAuth();

  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [canManage, setCanManage] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState(initialForm);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);

  const loadVehicles = useCallback(async () => {
    if (!isLoaded || !isSignedIn) {
      setLoading(false);
      return;
    }

    setLoading(true);

    try {
      const token = await getToken();

      if (!token) {
        throw new Error("Your session has expired. Please sign in again.");
      }

      const response = await fetch("/api/logistics/vehicles", {
        method: "GET",
        headers: {
          Authorization: `Bearer ${token}`,
        },
        cache: "no-store",
      });

      const result = (await response.json()) as VehiclesResponse;

      if (!response.ok) {
        throw new Error(result.error || "Unable to load the vehicle fleet.");
      }

      setVehicles(result.vehicles ?? []);
      setCanManage(result.can_manage === true);
      setNotice(null);
    } catch (error) {
      setNotice({
        type: "error",
        message:
          error instanceof Error
            ? error.message
            : "Unable to load the vehicle fleet.",
      });
    } finally {
      setLoading(false);
    }
  }, [getToken, isLoaded, isSignedIn]);

  useEffect(() => {
    const timeout = window.setTimeout(() => {
      void loadVehicles();
    }, 0);

    return () => window.clearTimeout(timeout);
  }, [loadVehicles, refreshKey]);

  const statistics = useMemo(
    () => ({
      total: vehicles.length,
      pending: vehicles.filter(
        (vehicle) => vehicle.verification_status === "pending",
      ).length,
      verified: vehicles.filter(
        (vehicle) => vehicle.verification_status === "verified",
      ).length,
      active: vehicles.filter((vehicle) => vehicle.status === "active").length,
    }),
    [vehicles],
  );

  function updateField(field: keyof typeof initialForm, value: string) {
    setForm((current) => ({ ...current, [field]: value }));
  }

  function closeForm() {
    if (saving) return;

    setShowForm(false);
    setForm(initialForm);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!canManage) return;

    setSaving(true);
    setNotice(null);

    try {
      const token = await getToken();

      if (!token) {
        throw new Error("Your session has expired. Please sign in again.");
      }

      const response = await fetch("/api/logistics/vehicles", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          registration_number: form.registration_number.trim(),
          vehicle_type: form.vehicle_type,
          make: form.make.trim() || null,
          model: form.model.trim() || null,
          color: form.color.trim() || null,
          manufacture_year: form.manufacture_year || null,
          capacity_kg: form.capacity_kg || null,
          capacity_volume_cm3: form.capacity_volume_cm3 || null,
        }),
      });

      const result = (await response.json()) as VehiclesResponse;

      if (!response.ok) {
        throw new Error(result.error || "Vehicle registration failed.");
      }

      setShowForm(false);
      setForm(initialForm);
      setNotice({
        type: "success",
        message: result.message || "Vehicle registered successfully.",
      });
      setRefreshKey((current) => current + 1);
    } catch (error) {
      setNotice({
        type: "error",
        message:
          error instanceof Error
            ? error.message
            : "Unable to register the vehicle.",
      });
    } finally {
      setSaving(false);
    }
  }

  if (!isLoaded) {
    return (
      <div className="flex min-h-60 items-center justify-center">
        <LoaderCircle className="h-6 w-6 animate-spin text-shop-light-green" />
      </div>
    );
  }

  if (!isSignedIn) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-600">
        Please sign in to access fleet management.
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
        <div>
          <p className="text-sm font-semibold uppercase tracking-wider text-shop-light-green">
            Logistics operations
          </p>
          <h1 className="mt-2 text-2xl font-bold text-slate-900 sm:text-3xl">
            Vehicle Fleet
          </h1>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-500">
            Register Spaazr fleet vehicles and monitor their verification,
            operational status and availability.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          {canManage && (
            <Button
              type="button"
              onClick={() => {
                setNotice(null);
                setShowForm(true);
              }}
              className="gap-2 bg-shop-dark-green hover:bg-shop-light-green"
            >
              <Plus className="h-4 w-4" />
              Register vehicle
            </Button>
          )}

          <Button
            type="button"
            variant="outline"
            onClick={() => setRefreshKey((current) => current + 1)}
            disabled={loading}
            className="gap-2"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </Button>
        </div>
      </div>

      {notice && (
        <div
          role="status"
          className={`flex items-start gap-3 rounded-xl border p-4 text-sm ${
            notice.type === "success"
              ? "border-emerald-200 bg-emerald-50 text-emerald-800"
              : "border-red-200 bg-red-50 text-red-800"
          }`}
        >
          {notice.type === "success" ? (
            <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0" />
          ) : (
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0" />
          )}
          <span>{notice.message}</span>
        </div>
      )}

      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-2xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between">
            <p className="text-sm font-medium text-slate-500">Total vehicles</p>
            <Truck className="h-5 w-5 text-slate-400" />
          </div>
          <p className="mt-3 text-3xl font-bold text-slate-900">
            {statistics.total}
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between">
            <p className="text-sm font-medium text-slate-500">
              Pending verification
            </p>
            <ShieldCheck className="h-5 w-5 text-amber-500" />
          </div>
          <p className="mt-3 text-3xl font-bold text-slate-900">
            {statistics.pending}
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between">
            <p className="text-sm font-medium text-slate-500">
              Verified vehicles
            </p>
            <CheckCircle2 className="h-5 w-5 text-emerald-600" />
          </div>
          <p className="mt-3 text-3xl font-bold text-slate-900">
            {statistics.verified}
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between">
            <p className="text-sm font-medium text-slate-500">
              Operational status: active
            </p>
            <Package className="h-5 w-5 text-shop-light-green" />
          </div>
          <p className="mt-3 text-3xl font-bold text-slate-900">
            {statistics.active}
          </p>
        </div>
      </section>

      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
        <div className="border-b border-slate-200 px-5 py-4 sm:px-6">
          <h2 className="font-semibold text-slate-900">Registered vehicles</h2>
          <p className="mt-1 text-sm text-slate-500">
            Fleet records and current operational readiness.
          </p>
        </div>

        {loading ? (
          <div className="flex items-center justify-center gap-2 py-12 text-sm text-slate-500">
            <LoaderCircle className="h-5 w-5 animate-spin" />
            Loading vehicle fleet...
          </div>
        ) : vehicles.length === 0 ? (
          <div className="px-5 py-12 text-center">
            <Truck className="mx-auto h-9 w-9 text-slate-300" />
            <p className="mt-3 font-medium text-slate-700">
              No vehicles registered yet
            </p>
            <p className="mt-1 text-sm text-slate-500">
              {canManage
                ? "Register the first Spaazr fleet vehicle to get started."
                : "There are no registered fleet vehicles to display."}
            </p>
            {canManage && (
              <Button
                type="button"
                onClick={() => setShowForm(true)}
                className="mt-4 gap-2 bg-shop-dark-green hover:bg-shop-light-green"
              >
                <Plus className="h-4 w-4" />
                Register first vehicle
              </Button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-260 text-left text-sm">
              <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-5 py-3 font-semibold">Vehicle</th>
                  <th className="px-5 py-3 font-semibold">Type</th>
                  <th className="px-5 py-3 font-semibold">Year</th>
                  <th className="px-5 py-3 font-semibold">Capacity</th>
                  <th className="px-5 py-3 font-semibold">Verification</th>
                  <th className="px-5 py-3 font-semibold">Status</th>
                  <th className="px-5 py-3 font-semibold">Availability</th>
                  <th className="px-5 py-3 font-semibold">Registered</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {vehicles.map((vehicle) => (
                  <tr key={vehicle.id} className="hover:bg-slate-50/70">
                    <td className="px-5 py-4">
                      <p className="font-semibold text-slate-900">
                        {vehicle.registration_number}
                      </p>
                      <p className="mt-1 text-xs text-slate-500">
                        {[vehicle.make, vehicle.model, vehicle.color]
                          .filter(Boolean)
                          .join(" · ") || "Vehicle details not supplied"}
                      </p>
                    </td>
                    <td className="px-5 py-4 text-slate-600">
                      {formatStatus(vehicle.vehicle_type)}
                    </td>
                    <td className="px-5 py-4 text-slate-600">
                      {vehicle.manufacture_year ?? "—"}
                    </td>
                    <td className="px-5 py-4 text-slate-600">
                      {vehicle.capacity_kg
                        ? `${Number(vehicle.capacity_kg).toLocaleString()} kg`
                        : "Not specified"}
                    </td>
                    <td className="px-5 py-4">
                      <StatusBadge value={vehicle.verification_status} />
                    </td>
                    <td className="px-5 py-4">
                      <StatusBadge value={vehicle.status} />
                    </td>
                    <td className="px-5 py-4">
                      <StatusBadge value={vehicle.availability_status} />
                    </td>
                    <td className="whitespace-nowrap px-5 py-4 text-slate-500">
                      {new Date(vehicle.created_at).toLocaleDateString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {showForm && canManage && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-slate-950/50 p-4"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) closeForm();
          }}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="vehicle-registration-title"
            className="my-8 w-full max-w-2xl rounded-2xl bg-white p-6 shadow-xl"
          >
            <h2
              id="vehicle-registration-title"
              className="text-lg font-bold text-slate-900"
            >
              Register fleet vehicle
            </h2>
            <p className="mt-1 text-sm leading-6 text-slate-500">
              Enter the vehicle&apos;s registration and capacity details.
              Approval and dispatch availability are managed separately.
            </p>

            <form onSubmit={handleSubmit} className="mt-5 space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="vehicle-registration"
                    className="mb-1.5 block text-sm font-medium text-slate-700"
                  >
                    Registration number *
                  </label>
                  <Input
                    id="vehicle-registration"
                    value={form.registration_number}
                    onChange={(event) =>
                      updateField("registration_number", event.target.value)
                    }
                    required
                    minLength={2}
                    maxLength={40}
                    placeholder="e.g. ABC-123XY"
                  />
                </div>

                <div>
                  <label
                    htmlFor="vehicle-type"
                    className="mb-1.5 block text-sm font-medium text-slate-700"
                  >
                    Vehicle type *
                  </label>
                  <select
                    id="vehicle-type"
                    value={form.vehicle_type}
                    onChange={(event) =>
                      updateField("vehicle_type", event.target.value)
                    }
                    required
                    className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                  >
                    <option value="motorcycle">Motorcycle</option>
                    <option value="car">Car</option>
                    <option value="van">Van</option>
                    <option value="truck">Truck</option>
                    <option value="other">Other</option>
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="vehicle-make"
                    className="mb-1.5 block text-sm font-medium text-slate-700"
                  >
                    Make
                  </label>
                  <Input
                    id="vehicle-make"
                    value={form.make}
                    onChange={(event) =>
                      updateField("make", event.target.value)
                    }
                    maxLength={100}
                    placeholder="e.g. Toyota"
                  />
                </div>

                <div>
                  <label
                    htmlFor="vehicle-model"
                    className="mb-1.5 block text-sm font-medium text-slate-700"
                  >
                    Model
                  </label>
                  <Input
                    id="vehicle-model"
                    value={form.model}
                    onChange={(event) =>
                      updateField("model", event.target.value)
                    }
                    maxLength={100}
                    placeholder="e.g. Hiace"
                  />
                </div>

                <div>
                  <label
                    htmlFor="vehicle-color"
                    className="mb-1.5 block text-sm font-medium text-slate-700"
                  >
                    Colour
                  </label>
                  <Input
                    id="vehicle-color"
                    value={form.color}
                    onChange={(event) =>
                      updateField("color", event.target.value)
                    }
                    maxLength={60}
                    placeholder="e.g. White"
                  />
                </div>

                <div>
                  <label
                    htmlFor="vehicle-year"
                    className="mb-1.5 block text-sm font-medium text-slate-700"
                  >
                    Manufacture year
                  </label>
                  <Input
                    id="vehicle-year"
                    type="number"
                    value={form.manufacture_year}
                    onChange={(event) =>
                      updateField("manufacture_year", event.target.value)
                    }
                    min={1900}
                    max={2100}
                    step={1}
                    placeholder="e.g. 2022"
                  />
                </div>

                <div>
                  <label
                    htmlFor="vehicle-capacity"
                    className="mb-1.5 block text-sm font-medium text-slate-700"
                  >
                    Weight capacity (kg)
                  </label>
                  <Input
                    id="vehicle-capacity"
                    type="number"
                    value={form.capacity_kg}
                    onChange={(event) =>
                      updateField("capacity_kg", event.target.value)
                    }
                    min="0.01"
                    step="0.01"
                    placeholder="e.g. 1000"
                  />
                </div>

                <div>
                  <label
                    htmlFor="vehicle-volume"
                    className="mb-1.5 block text-sm font-medium text-slate-700"
                  >
                    Volume capacity (cm³)
                  </label>
                  <Input
                    id="vehicle-volume"
                    type="number"
                    value={form.capacity_volume_cm3}
                    onChange={(event) =>
                      updateField("capacity_volume_cm3", event.target.value)
                    }
                    min="0.01"
                    step="0.01"
                    placeholder="Optional"
                  />
                </div>
              </div>

              <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs leading-5 text-amber-800">
                This registration does not verify the vehicle, activate it or
                make it available for dispatch. Those actions require separate
                operational approval.
              </div>

              <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
                <Button
                  type="button"
                  variant="outline"
                  onClick={closeForm}
                  disabled={saving}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  disabled={
                    saving || form.registration_number.trim().length < 2
                  }
                  className="gap-2 bg-shop-dark-green hover:bg-shop-light-green"
                >
                  {saving && <LoaderCircle className="h-4 w-4 animate-spin" />}
                  Register vehicle
                </Button>
              </div>
            </form>
          </section>
        </div>
      )}
    </div>
  );
}
