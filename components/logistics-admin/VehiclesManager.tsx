"use client";

import { useAuth } from "@clerk/nextjs";
import {
  AlertCircle,
  CheckCircle2,
  ClipboardCheck,
  LoaderCircle,
  Plus,
  RefreshCw,
  ShieldCheck,
  Truck,
  Package,
  XCircle,
  Power,
  PowerOff,
  CalendarCheck,
} from "lucide-react";
import {
  type FormEvent,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from "react";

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
  verification_notes: string | null;
  verification_reviewed_by_clerk_user_id: string | null;
  verification_reviewed_at: string | null;
  availability_status: string;
  created_at: string;
  updated_at: string;
}

interface VehiclesResponse {
  vehicles?: Vehicle[];
  vehicle?: Vehicle | null;
  can_manage?: boolean;
  error?: string;
  message?: string;
}

interface Notice {
  type: "success" | "error";
  message: string;
}

type VerificationAction = "start_review" | "approve" | "reject";

type VehicleOperation = "activate" | "set_available" | "set_unavailable";

interface VerificationDialog {
  vehicle: Vehicle;
  action: VerificationAction;
}

interface OperationDialog {
  vehicle: Vehicle;
  action: VehicleOperation;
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
    normalized === "available" ||
    normalized === "completed"
      ? "bg-emerald-50 text-emerald-700 ring-emerald-200"
      : normalized === "rejected" ||
          normalized === "suspended" ||
          normalized === "retired" ||
          normalized === "maintenance"
        ? "bg-red-50 text-red-700 ring-red-200"
        : normalized === "assigned" || normalized === "in_use"
          ? "bg-blue-50 text-blue-700 ring-blue-200"
          : "bg-amber-50 text-amber-800 ring-amber-200";

  return (
    <span
      className={`inline-flex whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold ring-1 ring-inset ${styles}`}
    >
      {formatStatus(value)}
    </span>
  );
}

function getAvailableOperation(vehicle: Vehicle): VehicleOperation | null {
  if (vehicle.verification_status !== "verified") {
    return null;
  }

  if (
    vehicle.availability_status === "assigned" ||
    vehicle.availability_status === "in_use"
  ) {
    return null;
  }

  if (vehicle.status === "inactive") {
    return "activate";
  }

  if (
    vehicle.status === "active" &&
    vehicle.availability_status === "unavailable"
  ) {
    return "set_available";
  }

  if (
    vehicle.status === "active" &&
    vehicle.availability_status === "available"
  ) {
    return "set_unavailable";
  }

  return null;
}

function operationDetails(action: VehicleOperation) {
  switch (action) {
    case "activate":
      return {
        title: "Activate vehicle",
        description:
          "This will move the verified vehicle into active fleet operations. It will remain unavailable until you separately make it available for dispatch.",
        button: "Activate vehicle",
        success: "Vehicle activated. It is still unavailable for dispatch.",
      };

    case "set_available":
      return {
        title: "Make vehicle available",
        description:
          "This will make the active, verified vehicle eligible for dispatch, subject to the dispatch system's other eligibility checks.",
        button: "Make available",
        success: "Vehicle is now available for dispatch.",
      };

    case "set_unavailable":
      return {
        title: "Make vehicle unavailable",
        description:
          "This will prevent the vehicle from receiving new dispatch assignments. Vehicles with an active assignment cannot be changed.",
        button: "Make unavailable",
        success: "Vehicle is now unavailable for dispatch.",
      };
  }
}

export default function VehiclesManager() {
  const { getToken, isLoaded, isSignedIn } = useAuth();

  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [canManage, setCanManage] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [verificationSaving, setVerificationSaving] = useState(false);
  const [operationSaving, setOperationSaving] = useState(false);

  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState(initialForm);

  const [notice, setNotice] = useState<Notice | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);

  const [verificationDialog, setVerificationDialog] =
    useState<VerificationDialog | null>(null);
  const [verificationReason, setVerificationReason] = useState("");

  const [operationDialog, setOperationDialog] =
    useState<OperationDialog | null>(null);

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
        (vehicle) =>
          vehicle.verification_status === "pending" ||
          vehicle.verification_status === "in_review",
      ).length,
      verified: vehicles.filter(
        (vehicle) => vehicle.verification_status === "verified",
      ).length,
      active: vehicles.filter((vehicle) => vehicle.status === "active").length,
      available: vehicles.filter(
        (vehicle) =>
          vehicle.status === "active" &&
          vehicle.verification_status === "verified" &&
          vehicle.availability_status === "available",
      ).length,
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

  function openVerificationDialog(
    vehicle: Vehicle,
    action: VerificationAction,
  ) {
    setNotice(null);
    setVerificationReason("");
    setVerificationDialog({ vehicle, action });
  }

  function closeVerificationDialog() {
    if (verificationSaving) return;

    setVerificationDialog(null);
    setVerificationReason("");
  }

  function openOperationDialog(vehicle: Vehicle, action: VehicleOperation) {
    setNotice(null);
    setOperationDialog({ vehicle, action });
  }

  function closeOperationDialog() {
    if (operationSaving) return;
    setOperationDialog(null);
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

  async function handleVerificationSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!canManage || !verificationDialog) return;

    const { vehicle, action } = verificationDialog;
    const reason = verificationReason.trim();

    if (action === "reject" && reason.length < 10) {
      setNotice({
        type: "error",
        message: "Enter a rejection reason of at least 10 characters.",
      });
      return;
    }

    setVerificationSaving(true);
    setNotice(null);

    try {
      const token = await getToken();

      if (!token) {
        throw new Error("Your session has expired. Please sign in again.");
      }

      const response = await fetch("/api/logistics/vehicles/verification", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          vehicle_id: vehicle.id,
          action,
          reason: reason || null,
        }),
      });

      const result = (await response.json()) as VehiclesResponse;

      if (!response.ok) {
        throw new Error(
          result.error || "Unable to update vehicle verification.",
        );
      }

      setVerificationDialog(null);
      setVerificationReason("");
      setNotice({
        type: "success",
        message: result.message || "Vehicle verification updated.",
      });
      setRefreshKey((current) => current + 1);
    } catch (error) {
      setNotice({
        type: "error",
        message:
          error instanceof Error
            ? error.message
            : "Unable to update vehicle verification.",
      });
    } finally {
      setVerificationSaving(false);
    }
  }

  async function handleOperationSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!canManage || !operationDialog) return;

    const { vehicle, action } = operationDialog;

    // Recheck the current vehicle state before sending the request.
    // The database RPC remains the authoritative enforcement layer.
    const currentOperation = getAvailableOperation(vehicle);

    if (currentOperation !== action) {
      setOperationDialog(null);
      setNotice({
        type: "error",
        message:
          "This vehicle's operational state has changed. Refresh the fleet and try again.",
      });
      setRefreshKey((current) => current + 1);
      return;
    }

    setOperationSaving(true);
    setNotice(null);

    try {
      const token = await getToken();

      if (!token) {
        throw new Error("Your session has expired. Please sign in again.");
      }

      const response = await fetch("/api/logistics/vehicles/operations", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          vehicle_id: vehicle.id,
          action,
        }),
      });

      const result = (await response.json()) as VehiclesResponse;

      if (!response.ok) {
        throw new Error(result.error || "Unable to update vehicle operations.");
      }

      setOperationDialog(null);
      setNotice({
        type: "success",
        message: result.message || operationDetails(action).success,
      });
      setRefreshKey((current) => current + 1);
    } catch (error) {
      setNotice({
        type: "error",
        message:
          error instanceof Error
            ? error.message
            : "Unable to update vehicle operations.",
      });
    } finally {
      setOperationSaving(false);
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

  const dialogAction = verificationDialog?.action;
  const selectedOperation = operationDialog
    ? operationDetails(operationDialog.action)
    : null;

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
            Register Spaazr fleet vehicles and manage their verification,
            operational status and dispatch availability.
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
          aria-live="polite"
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

      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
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
              Awaiting verification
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
              Active vehicles
            </p>
            <Package className="h-5 w-5 text-shop-light-green" />
          </div>
          <p className="mt-3 text-3xl font-bold text-slate-900">
            {statistics.active}
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between">
            <p className="text-sm font-medium text-slate-500">
              Dispatch available
            </p>
            <CalendarCheck className="h-5 w-5 text-emerald-600" />
          </div>
          <p className="mt-3 text-3xl font-bold text-slate-900">
            {statistics.available}
          </p>
        </div>
      </section>

      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
        <div className="border-b border-slate-200 px-5 py-4 sm:px-6">
          <h2 className="font-semibold text-slate-900">Registered vehicles</h2>
          <p className="mt-1 text-sm text-slate-500">
            Review vehicle documentation and manage fleet operational readiness.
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
            <table className="w-full min-w-275 text-left text-sm">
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
                  {canManage && (
                    <th className="px-5 py-3 font-semibold">Fleet actions</th>
                  )}
                </tr>
              </thead>

              <tbody className="divide-y divide-slate-100">
                {vehicles.map((vehicle) => {
                  const operation = getAvailableOperation(vehicle);

                  return (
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
                        {vehicle.verification_status === "rejected" &&
                          vehicle.verification_notes && (
                            <p className="mt-2 max-w-xs text-xs leading-5 text-red-700">
                              Rejection reason: {vehicle.verification_notes}
                            </p>
                          )}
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
                        {vehicle.verification_reviewed_at && (
                          <p className="mt-1 whitespace-nowrap text-xs text-slate-400">
                            {new Date(
                              vehicle.verification_reviewed_at,
                            ).toLocaleDateString()}
                          </p>
                        )}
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

                      {canManage && (
                        <td className="px-5 py-4">
                          <div className="flex min-w-45 flex-col items-start gap-2">
                            {vehicle.verification_status === "pending" && (
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                className="gap-1.5 whitespace-nowrap"
                                onClick={() =>
                                  openVerificationDialog(
                                    vehicle,
                                    "start_review",
                                  )
                                }
                              >
                                <ClipboardCheck className="h-4 w-4" />
                                Start review
                              </Button>
                            )}

                            {vehicle.verification_status === "in_review" && (
                              <div className="flex flex-wrap gap-2">
                                <Button
                                  type="button"
                                  size="sm"
                                  className="gap-1.5 bg-emerald-700 hover:bg-emerald-800"
                                  onClick={() =>
                                    openVerificationDialog(vehicle, "approve")
                                  }
                                >
                                  <CheckCircle2 className="h-4 w-4" />
                                  Approve
                                </Button>

                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  className="gap-1.5 border-red-200 text-red-700 hover:bg-red-50"
                                  onClick={() =>
                                    openVerificationDialog(vehicle, "reject")
                                  }
                                >
                                  <XCircle className="h-4 w-4" />
                                  Reject
                                </Button>
                              </div>
                            )}

                            {vehicle.verification_status !== "pending" &&
                              vehicle.verification_status !== "in_review" && (
                                <span className="text-xs text-slate-400">
                                  Verification reviewed
                                </span>
                              )}

                            {operation === "activate" && (
                              <Button
                                type="button"
                                size="sm"
                                className="gap-1.5 bg-shop-dark-green hover:bg-shop-light-green"
                                onClick={() =>
                                  openOperationDialog(vehicle, "activate")
                                }
                              >
                                <Power className="h-4 w-4" />
                                Activate vehicle
                              </Button>
                            )}

                            {operation === "set_available" && (
                              <Button
                                type="button"
                                size="sm"
                                className="gap-1.5 bg-emerald-700 hover:bg-emerald-800"
                                onClick={() =>
                                  openOperationDialog(vehicle, "set_available")
                                }
                              >
                                <CheckCircle2 className="h-4 w-4" />
                                Make available
                              </Button>
                            )}

                            {operation === "set_unavailable" && (
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                className="gap-1.5 border-amber-300 text-amber-800 hover:bg-amber-50"
                                onClick={() =>
                                  openOperationDialog(
                                    vehicle,
                                    "set_unavailable",
                                  )
                                }
                              >
                                <PowerOff className="h-4 w-4" />
                                Make unavailable
                              </Button>
                            )}

                            {!operation &&
                              vehicle.verification_status === "verified" &&
                              (vehicle.availability_status === "assigned" ||
                                vehicle.availability_status === "in_use") && (
                                <span className="text-xs font-medium text-blue-700">
                                  Reserved by an active assignment
                                </span>
                              )}

                            {!operation &&
                              vehicle.verification_status !== "verified" && (
                                <span className="text-xs text-slate-400">
                                  Verification required
                                </span>
                              )}

                            {!operation &&
                              vehicle.verification_status === "verified" &&
                              vehicle.status !== "inactive" &&
                              vehicle.status !== "active" && (
                                <span className="text-xs text-slate-400">
                                  {formatStatus(vehicle.status)} vehicles cannot
                                  be dispatched
                                </span>
                              )}
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })}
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
              Verification and dispatch availability are managed separately.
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
                Registration does not verify the vehicle, activate it or make it
                available for dispatch.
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

      {verificationDialog && canManage && (
        <div
          className="fixed inset-0 z-60 flex items-center justify-center overflow-y-auto bg-slate-950/50 p-4"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) {
              closeVerificationDialog();
            }
          }}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="vehicle-verification-title"
            className="my-8 w-full max-w-lg rounded-2xl bg-white p-6 shadow-xl"
          >
            <div className="flex items-start gap-3">
              <div className="rounded-xl bg-slate-100 p-2.5">
                <ShieldCheck className="h-6 w-6 text-shop-dark-green" />
              </div>

              <div>
                <h2
                  id="vehicle-verification-title"
                  className="font-bold text-slate-900"
                >
                  {dialogAction === "start_review"
                    ? "Start vehicle verification"
                    : dialogAction === "approve"
                      ? "Approve vehicle verification"
                      : "Reject vehicle verification"}
                </h2>
                <p className="mt-1 text-sm text-slate-500">
                  {verificationDialog.vehicle.registration_number}
                </p>
              </div>
            </div>

            <form
              onSubmit={handleVerificationSubmit}
              className="mt-5 space-y-4"
            >
              {dialogAction === "start_review" && (
                <p className="text-sm leading-6 text-slate-600">
                  Move this vehicle into the review queue. Inspect its
                  registration and supporting documents before making a
                  decision.
                </p>
              )}

              {dialogAction === "approve" && (
                <>
                  <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm leading-6 text-emerald-800">
                    Approval confirms that the vehicle has passed verification.
                    It will remain inactive and unavailable until separately
                    activated and made available for operations.
                  </div>

                  <label
                    htmlFor="vehicle-approval-notes"
                    className="block text-sm font-medium text-slate-700"
                  >
                    Review notes (optional)
                  </label>

                  <textarea
                    id="vehicle-approval-notes"
                    value={verificationReason}
                    onChange={(event) =>
                      setVerificationReason(event.target.value)
                    }
                    maxLength={1000}
                    rows={3}
                    placeholder="Add any verification observations..."
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-shop-light-green focus:ring-2 focus:ring-shop-light-green/20"
                  />
                </>
              )}

              {dialogAction === "reject" && (
                <>
                  <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm leading-6 text-red-800">
                    Rejection keeps the vehicle unavailable. Provide a clear
                    reason so the issue can be understood and addressed.
                  </div>

                  <label
                    htmlFor="vehicle-rejection-reason"
                    className="block text-sm font-medium text-slate-700"
                  >
                    Rejection reason *
                  </label>

                  <textarea
                    id="vehicle-rejection-reason"
                    value={verificationReason}
                    onChange={(event) =>
                      setVerificationReason(event.target.value)
                    }
                    required
                    minLength={10}
                    maxLength={1000}
                    rows={4}
                    placeholder="Explain why the vehicle did not pass verification..."
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-red-400 focus:ring-2 focus:ring-red-100"
                  />

                  <p className="text-xs text-slate-400">
                    At least 10 characters. Maximum 1000 characters.
                  </p>
                </>
              )}

              <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
                <Button
                  type="button"
                  variant="outline"
                  onClick={closeVerificationDialog}
                  disabled={verificationSaving}
                >
                  Cancel
                </Button>

                <Button
                  type="submit"
                  disabled={
                    verificationSaving ||
                    (dialogAction === "reject" &&
                      verificationReason.trim().length < 10)
                  }
                  className={
                    dialogAction === "reject"
                      ? "gap-2 bg-red-700 hover:bg-red-800"
                      : "gap-2 bg-shop-dark-green hover:bg-shop-light-green"
                  }
                >
                  {verificationSaving && (
                    <LoaderCircle className="h-4 w-4 animate-spin" />
                  )}

                  {dialogAction === "start_review"
                    ? "Start review"
                    : dialogAction === "approve"
                      ? "Confirm approval"
                      : "Confirm rejection"}
                </Button>
              </div>
            </form>
          </section>
        </div>
      )}

      {operationDialog && selectedOperation && canManage && (
        <div
          className="fixed inset-0 z-70 flex items-center justify-center overflow-y-auto bg-slate-950/50 p-4"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) {
              closeOperationDialog();
            }
          }}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="vehicle-operation-title"
            className="my-8 w-full max-w-lg rounded-2xl bg-white p-6 shadow-xl"
          >
            <div className="flex items-start gap-3">
              <div className="rounded-xl bg-slate-100 p-2.5">
                <Truck className="h-6 w-6 text-shop-dark-green" />
              </div>

              <div>
                <h2
                  id="vehicle-operation-title"
                  className="font-bold text-slate-900"
                >
                  {selectedOperation.title}
                </h2>
                <p className="mt-1 text-sm text-slate-500">
                  {operationDialog.vehicle.registration_number}
                </p>
              </div>
            </div>

            <div className="mt-5 space-y-4">
              <p className="text-sm leading-6 text-slate-600">
                {selectedOperation.description}
              </p>

              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Current vehicle state
                </p>

                <div className="mt-3 flex flex-wrap gap-2">
                  <StatusBadge
                    value={operationDialog.vehicle.verification_status}
                  />
                  <StatusBadge value={operationDialog.vehicle.status} />
                  <StatusBadge
                    value={operationDialog.vehicle.availability_status}
                  />
                </div>
              </div>

              <form
                onSubmit={handleOperationSubmit}
                className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end"
              >
                <Button
                  type="button"
                  variant="outline"
                  onClick={closeOperationDialog}
                  disabled={operationSaving}
                >
                  Cancel
                </Button>

                <Button
                  type="submit"
                  disabled={operationSaving}
                  className={
                    operationDialog.action === "set_unavailable"
                      ? "gap-2 bg-amber-700 hover:bg-amber-800"
                      : "gap-2 bg-shop-dark-green hover:bg-shop-light-green"
                  }
                >
                  {operationSaving ? (
                    <LoaderCircle className="h-4 w-4 animate-spin" />
                  ) : operationDialog.action === "set_unavailable" ? (
                    <PowerOff className="h-4 w-4" />
                  ) : (
                    <Power className="h-4 w-4" />
                  )}

                  {selectedOperation.button}
                </Button>
              </form>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
