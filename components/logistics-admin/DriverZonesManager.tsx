"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useAuth } from "@clerk/nextjs";
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  MapPin,
  RefreshCw,
  Save,
  Search,
  X,
} from "lucide-react";

type Driver = {
  id: string;
  first_name: string;
  last_name: string;
  phone: string | null;
  verification_status: string;
  employment_status: string;
  availability_status: string;
};

type Zone = {
  id: string;
  zone_code: string;
  name: string;
  country: string;
  state: string;
  city: string | null;
  status: "active" | "inactive";
};

type Assignment = {
  driver_id: string;
  zone_id: string;
};

type Notice = {
  type: "success" | "error";
  message: string;
};

function statusLabel(value: string) {
  return value.replaceAll("_", " ");
}

function StatusPill({ value }: { value: string }) {
  const color =
    value === "verified" || value === "active" || value === "available"
      ? "bg-green-50 text-green-700"
      : value === "rejected" || value === "suspended" || value === "terminated"
        ? "bg-red-50 text-red-700"
        : "bg-amber-50 text-amber-700";

  return (
    <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-medium capitalize ${color}`}>
      {statusLabel(value)}
    </span>
  );
}

export default function DriverZonesManager() {
  const { getToken, isLoaded, isSignedIn } = useAuth();

  const [drivers, setDrivers] = useState<Driver[]>([]);
  const [zones, setZones] = useState<Zone[]>([]);
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [search, setSearch] = useState("");
  const [editingDriver, setEditingDriver] = useState<Driver | null>(null);
  const [selectedZoneIds, setSelectedZoneIds] = useState<string[]>([]);
  const [notice, setNotice] = useState<Notice | null>(null);

  const loadData = useCallback(async () => {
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

      const response = await fetch("/api/logistics/drivers/zones", {
        method: "GET",
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      });

      const result = await response.json();

      if (!response.ok) {
        throw new Error(result.error || "Unable to load service-zone data.");
      }

      setDrivers(result.drivers ?? []);
      setZones(result.zones ?? []);
      setAssignments(result.assignments ?? []);
    } catch (error) {
      setNotice({
        type: "error",
        message:
          error instanceof Error
            ? error.message
            : "Unable to load service-zone data.",
      });
    } finally {
      setLoading(false);
    }
  }, [getToken, isLoaded, isSignedIn]);

  useEffect(() => {
    const timeout = window.setTimeout(() => {
      void loadData();
    }, 0);

    return () => window.clearTimeout(timeout);
  }, [loadData]);

  const filteredDrivers = useMemo(() => {
    const query = search.trim().toLowerCase();

    if (!query) return drivers;

    return drivers.filter((driver) => {
      const name = `${driver.first_name} ${driver.last_name}`.toLowerCase();
      return (
        name.includes(query) ||
        (driver.phone ?? "").toLowerCase().includes(query)
      );
    });
  }, [drivers, search]);

  const assignmentsByDriver = useMemo(() => {
    const result = new Map<string, string[]>();

    for (const assignment of assignments) {
      const current = result.get(assignment.driver_id) ?? [];
      current.push(assignment.zone_id);
      result.set(assignment.driver_id, current);
    }

    return result;
  }, [assignments]);

  const zonesById = useMemo(
    () => new Map(zones.map((zone) => [zone.id, zone])),
    [zones],
  );

  function startEditing(driver: Driver) {
    setNotice(null);
    setEditingDriver(driver);
    setSelectedZoneIds(assignmentsByDriver.get(driver.id) ?? []);
  }

  function toggleZone(zoneId: string) {
    setSelectedZoneIds((current) =>
      current.includes(zoneId)
        ? current.filter((id) => id !== zoneId)
        : [...current, zoneId],
    );
  }

  async function saveAssignments() {
    if (!editingDriver || saving) return;

    setSaving(true);
    setNotice(null);

    try {
      const token = await getToken();

      if (!token) {
        throw new Error("Your session has expired. Please sign in again.");
      }

      const response = await fetch("/api/logistics/drivers/zones", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          driver_id: editingDriver.id,
          zone_ids: selectedZoneIds,
        }),
      });

      const result = await response.json();

      if (!response.ok) {
        throw new Error(result.error || "Unable to save service zones.");
      }

      setAssignments((current) => [
        ...current.filter((item) => item.driver_id !== editingDriver.id),
        ...selectedZoneIds.map((zone_id) => ({
          driver_id: editingDriver.id,
          zone_id,
        })),
      ]);

      setEditingDriver(null);
      setNotice({
        type: "success",
        message: "Driver service zones updated successfully.",
      });
    } catch (error) {
      setNotice({
        type: "error",
        message:
          error instanceof Error
            ? error.message
            : "Unable to save service zones.",
      });
    } finally {
      setSaving(false);
    }
  }

  if (!isLoaded || loading) {
    return (
      <div className="flex min-h-64 items-center justify-center gap-3 text-sm text-gray-500">
        <Loader2 className="h-5 w-5 animate-spin" />
        Loading driver service zones...
      </div>
    );
  }

  if (!isSignedIn) {
    return (
      <div className="rounded-xl border border-gray-200 bg-white p-6 text-sm text-gray-600">
        Please sign in to manage driver service zones.
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-2xl font-semibold text-gray-900">
            Driver Service Zones
          </h1>
          <p className="mt-1 max-w-2xl text-sm text-gray-500">
            Define the delivery areas each driver is permitted to serve.
            Dispatch checks both pickup and destination coverage.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadData()}
          disabled={loading}
          className="inline-flex items-center justify-center gap-2 rounded-lg border border-gray-200 bg-white px-4 py-2.5 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50"
        >
          <RefreshCw className="h-4 w-4" />
          Refresh
        </button>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-xl border border-gray-200 bg-white p-4">
          <p className="text-sm text-gray-500">Registered drivers</p>
          <p className="mt-1 text-2xl font-semibold text-gray-900">
            {drivers.length}
          </p>
        </div>
        <div className="rounded-xl border border-gray-200 bg-white p-4">
          <p className="text-sm text-gray-500">Active service zones</p>
          <p className="mt-1 text-2xl font-semibold text-gray-900">
            {zones.filter((zone) => zone.status === "active").length}
          </p>
        </div>
        <div className="rounded-xl border border-gray-200 bg-white p-4">
          <p className="text-sm text-gray-500">Zone assignments</p>
          <p className="mt-1 text-2xl font-semibold text-gray-900">
            {assignments.length}
          </p>
        </div>
      </div>

      {notice && (
        <div
          role="status"
          className={`flex items-start gap-3 rounded-lg border p-3 text-sm ${
            notice.type === "success"
              ? "border-green-200 bg-green-50 text-green-800"
              : "border-red-200 bg-red-50 text-red-800"
          }`}
        >
          {notice.type === "success" ? (
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
          ) : (
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          )}
          {notice.message}
        </div>
      )}

      <div className="rounded-xl border border-gray-200 bg-white">
        <div className="border-b border-gray-100 p-4">
          <div className="relative max-w-md">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search drivers by name or phone..."
              className="w-full rounded-lg border border-gray-200 py-2.5 pl-9 pr-3 text-sm outline-none focus:border-green-700 focus:ring-1 focus:ring-green-700"
            />
          </div>
        </div>

        {filteredDrivers.length === 0 ? (
          <div className="p-10 text-center">
            <MapPin className="mx-auto h-8 w-8 text-gray-300" />
            <p className="mt-3 font-medium text-gray-800">
              {drivers.length === 0 ? "No drivers registered" : "No matching drivers"}
            </p>
            <p className="mt-1 text-sm text-gray-500">
              {drivers.length === 0
                ? "Register a driver before configuring service coverage."
                : "Try another name or phone number."}
            </p>
          </div>
        ) : (
          <div className="divide-y divide-gray-100">
            {filteredDrivers.map((driver) => {
              const driverZoneIds = assignmentsByDriver.get(driver.id) ?? [];
              const assignedZones = driverZoneIds
                .map((id) => zonesById.get(id))
                .filter((zone): zone is Zone => Boolean(zone));

              return (
                <div
                  key={driver.id}
                  className="flex flex-col gap-4 p-4 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="font-semibold text-gray-900">
                        {driver.first_name} {driver.last_name}
                      </h2>
                      <span className="text-xs text-gray-400">
                        {driver.phone || "No phone number"}
                      </span>
                    </div>

                    <div className="mt-2 flex flex-wrap gap-2">
                      <StatusPill value={driver.verification_status} />
                      <StatusPill value={driver.employment_status} />
                      <StatusPill value={driver.availability_status} />
                    </div>

                    <div className="mt-3 flex flex-wrap items-center gap-2">
                      <span className="text-xs font-medium text-gray-500">
                        Service coverage:
                      </span>

                      {assignedZones.length === 0 ? (
                        <span className="text-xs text-gray-400">
                          No zones assigned
                        </span>
                      ) : (
                        assignedZones.map((zone) => (
                          <span
                            key={zone.id}
                            className={`rounded-md px-2 py-1 text-xs ${
                              zone.status === "active"
                                ? "bg-green-50 text-green-800"
                                : "bg-red-50 text-red-700"
                            }`}
                          >
                            {zone.name}
                            {zone.status === "inactive" ? " (inactive)" : ""}
                          </span>
                        ))
                      )}

                      {driverZoneIds.length > assignedZones.length && (
                        <span className="text-xs text-gray-400">
                          {driverZoneIds.length - assignedZones.length} unavailable zone(s)
                        </span>
                      )}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => startEditing(driver)}
                    className="inline-flex shrink-0 items-center justify-center gap-2 rounded-lg bg-green-800 px-4 py-2.5 text-sm font-medium text-white hover:bg-green-900"
                  >
                    <MapPin className="h-4 w-4" />
                    Manage zones
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div className="rounded-lg border border-blue-100 bg-blue-50 p-4 text-sm text-blue-900">
        <p className="font-semibold">Dispatch eligibility is separate from zone coverage.</p>
        <p className="mt-1">
          A driver must still be verified, employed, and available. The assigned
          vehicle must also be active, verified, available, and meet shipment
          capacity requirements.
        </p>
      </div>

      {editingDriver && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !saving) {
              setEditingDriver(null);
            }
          }}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="driver-zone-title"
            className="flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl bg-white shadow-xl"
          >
            <div className="flex items-center justify-between border-b border-gray-100 p-5">
              <div>
                <h2 id="driver-zone-title" className="text-lg font-semibold text-gray-900">
                  Manage service zones
                </h2>
                <p className="mt-1 text-sm text-gray-500">
                  {editingDriver.first_name} {editingDriver.last_name}
                </p>
              </div>
              <button
                type="button"
                disabled={saving}
                onClick={() => setEditingDriver(null)}
                aria-label="Close"
                className="rounded-lg p-2 text-gray-500 hover:bg-gray-100 disabled:opacity-50"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="overflow-y-auto p-5">
              <div className="mb-4 flex items-center justify-between">
                <p className="text-sm text-gray-600">
                  Select every active zone this driver can serve.
                </p>
                <span className="shrink-0 rounded-full bg-green-50 px-3 py-1 text-xs font-semibold text-green-800">
                  {selectedZoneIds.length} selected
                </span>
              </div>

              {zones.length === 0 ? (
                <div className="rounded-lg border border-dashed border-gray-300 p-8 text-center text-sm text-gray-500">
                  No delivery zones exist yet. Create zones first.
                </div>
              ) : (
                <div className="space-y-2">
                  {zones.map((zone) => {
                    const checked = selectedZoneIds.includes(zone.id);
                    const inactive = zone.status !== "active";

                    return (
                      <label
                        key={zone.id}
                        className={`flex items-start gap-3 rounded-lg border p-3 ${
                          inactive
                            ? "border-gray-100 bg-gray-50"
                            : checked
                              ? "border-green-300 bg-green-50/60"
                              : "border-gray-200 hover:bg-gray-50"
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={saving || (inactive && !checked)}
                          onChange={() => toggleZone(zone.id)}
                          className="mt-1 h-4 w-4 rounded border-gray-300 accent-green-800"
                        />
                        <span className="min-w-0 flex-1">
                          <span className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-medium text-gray-900">
                              {zone.name}
                            </span>
                            <span className="text-xs text-gray-400">
                              {zone.zone_code}
                            </span>
                            {inactive && (
                              <span className="rounded-full bg-red-50 px-2 py-0.5 text-xs text-red-700">
                                Inactive — remove assignment
                              </span>
                            )}
                          </span>
                          <span className="mt-1 block text-xs text-gray-500">
                            {[zone.city, zone.state, zone.country]
                              .filter(Boolean)
                              .join(", ")}
                          </span>
                        </span>
                      </label>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="flex flex-col-reverse justify-between gap-3 border-t border-gray-100 p-5 sm:flex-row sm:items-center">
              <button
                type="button"
                disabled={saving || selectedZoneIds.length === 0}
                onClick={() => setSelectedZoneIds([])}
                className="text-sm font-medium text-red-700 hover:text-red-800 disabled:opacity-40"
              >
                Clear all zones
              </button>

              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => setEditingDriver(null)}
                  className="rounded-lg border border-gray-200 px-4 py-2.5 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void saveAssignments()}
                  className="inline-flex items-center justify-center gap-2 rounded-lg bg-green-800 px-4 py-2.5 text-sm font-medium text-white hover:bg-green-900 disabled:opacity-50"
                >
                  {saving ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Save className="h-4 w-4" />
                  )}
                  {saving ? "Saving..." : "Save assignments"}
                </button>
              </div>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
