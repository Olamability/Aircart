"use client";

import { useAuth } from "@clerk/nextjs";
import { useCallback, useEffect, useState } from "react";
import type { FormEvent } from "react";
import {
  MapPin,
  Plus,
  RefreshCw,
  Pencil,
  Power,
  LoaderCircle,
  AlertCircle,
  CheckCircle2,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

interface DeliveryZone {
  id: string;
  zone_code: string;
  name: string;
  country: string;
  state: string;
  city: string | null;
  status: "active" | "inactive";
  created_at: string;
  updated_at: string;
}

interface ZoneForm {
  zone_code: string;
  name: string;
  country: string;
  state: string;
  city: string;
  status: "active" | "inactive";
}

const EMPTY_FORM: ZoneForm = {
  zone_code: "",
  name: "",
  country: "Nigeria",
  state: "Ondo",
  city: "",
  status: "inactive",
};

export default function DeliveryZonesManager() {
  const { getToken, isLoaded, isSignedIn } = useAuth();

  const [zones, setZones] = useState<DeliveryZone[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingZone, setEditingZone] = useState<DeliveryZone | null>(null);
  const [form, setForm] = useState<ZoneForm>(EMPTY_FORM);
  const [refreshKey, setRefreshKey] = useState(0);

  const loadZones = useCallback(async () => {
    if (!isLoaded || !isSignedIn) {
      setLoading(false);
      return;
    }

    setLoading(true);
    setError("");

    try {
      const token = await getToken();
      if (!token) throw new Error("Your session could not be verified. Sign in again.");

      const response = await fetch("/api/logistics/zones", {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "application/json",
        },
        cache: "no-store",
      });

      const result = await response.json();

      if (!response.ok) {
        throw new Error(result.error || "Unable to load delivery zones.");
      }

      setZones(Array.isArray(result.zones) ? result.zones : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load delivery zones.");
    } finally {
      setLoading(false);
    }
  }, [getToken, isLoaded, isSignedIn]);

  useEffect(() => {
    const timeout = window.setTimeout(() => {
      void loadZones();
    }, 0);

    return () => window.clearTimeout(timeout);
  }, [loadZones, refreshKey]);

  function openCreateDialog() {
    setEditingZone(null);
    setForm(EMPTY_FORM);
    setError("");
    setNotice("");
    setDialogOpen(true);
  }

  function openEditDialog(zone: DeliveryZone) {
    setEditingZone(zone);
    setForm({
      zone_code: zone.zone_code,
      name: zone.name,
      country: zone.country,
      state: zone.state,
      city: zone.city ?? "",
      status: zone.status,
    });
    setError("");
    setNotice("");
    setDialogOpen(true);
  }

  function updateField<K extends keyof ZoneForm>(key: K, value: ZoneForm[K]) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  async function saveZone(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError("");
    setNotice("");

    try {
      const token = await getToken();
      if (!token) throw new Error("Your session could not be verified. Sign in again.");

      const editing = Boolean(editingZone);
      const response = await fetch("/api/logistics/zones", {
        method: editing ? "PATCH" : "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          ...(editing ? { zone_id: editingZone?.id } : {}),
          ...form,
          city: form.city.trim() || null,
        }),
      });

      const result = await response.json();

      if (!response.ok) {
        throw new Error(result.error || "Unable to save this delivery zone.");
      }

      setDialogOpen(false);
      setNotice(editing ? "Delivery zone updated successfully." : "Delivery zone created as inactive. Review it before activation.");
      setRefreshKey((current) => current + 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to save this delivery zone.");
    } finally {
      setSaving(false);
    }
  }

  async function toggleZoneStatus(zone: DeliveryZone) {
    const nextStatus = zone.status === "active" ? "inactive" : "active";
    const action = nextStatus === "active" ? "activate" : "deactivate";

    if (!window.confirm(
      `Are you sure you want to ${action} ${zone.name} (${zone.zone_code})?`,
    )) return;

    setError("");
    setNotice("");

    try {
      const token = await getToken();
      if (!token) throw new Error("Your session could not be verified. Sign in again.");

      const response = await fetch("/api/logistics/zones", {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          zone_id: zone.id,
          zone_code: zone.zone_code,
          name: zone.name,
          country: zone.country,
          state: zone.state,
          city: zone.city,
          status: nextStatus,
        }),
      });

      const result = await response.json();

      if (!response.ok) {
        throw new Error(result.error || `Unable to ${action} this zone.`);
      }

      setNotice(`${zone.name} is now ${nextStatus}.`);
      setRefreshKey((current) => current + 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : `Unable to ${action} this zone.`);
    }
  }

  const activeCount = zones.filter((zone) => zone.status === "active").length;
  const inactiveCount = zones.length - activeCount;

  if (!isLoaded || loading) {
    return (
      <div className="flex min-h-64 items-center justify-center gap-3 text-sm text-slate-500">
        <LoaderCircle className="size-5 animate-spin" />
        Loading delivery zones…
      </div>
    );
  }

  if (!isSignedIn) {
    return (
      <div className="rounded-xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900">
        Please sign in to manage delivery zones.
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <p className="text-sm font-semibold uppercase tracking-wider text-[#3B9C3C]">
            Logistics configuration
          </p>
          <h1 className="mt-2 text-2xl font-bold text-slate-900 sm:text-3xl">
            Delivery Zones
          </h1>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-500">
            Configure the geographic coverage for Spaazr Logistics. New zones
            are inactive until an authorized manager activates them.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => setRefreshKey((value) => value + 1)}>
            <RefreshCw className="size-4" />
            Refresh
          </Button>
          <Button onClick={openCreateDialog}>
            <Plus className="size-4" />
            Add delivery zone
          </Button>
        </div>
      </div>

      {error && (
        <div role="alert" className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
          <AlertCircle className="mt-0.5 size-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {notice && (
        <div role="status" className="flex items-start gap-2 rounded-xl border border-green-200 bg-green-50 p-4 text-sm text-green-800">
          <CheckCircle2 className="mt-0.5 size-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-3">
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-sm text-slate-500">Total zones</p>
          <p className="mt-2 text-3xl font-bold text-slate-900">{zones.length}</p>
        </div>
        <div className="rounded-xl border border-green-200 bg-green-50 p-5">
          <p className="text-sm text-green-800">Active coverage</p>
          <p className="mt-2 text-3xl font-bold text-green-900">{activeCount}</p>
        </div>
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-5">
          <p className="text-sm text-amber-800">Inactive zones</p>
          <p className="mt-2 text-3xl font-bold text-amber-900">{inactiveCount}</p>
        </div>
      </div>

      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <div className="flex items-center gap-2 border-b border-slate-200 px-5 py-4">
          <MapPin className="size-5 text-[#3B9C3C]" />
          <div>
            <h2 className="font-semibold text-slate-900">Configured coverage</h2>
            <p className="text-xs text-slate-500">
              Zone changes are recorded in the immutable logistics audit log.
            </p>
          </div>
        </div>

        {zones.length === 0 ? (
          <div className="px-5 py-14 text-center">
            <MapPin className="mx-auto size-9 text-slate-300" />
            <h3 className="mt-3 font-semibold text-slate-900">No delivery zones found</h3>
            <p className="mt-1 text-sm text-slate-500">
              Add the first service area when it is ready to be configured.
            </p>
            <Button className="mt-4" onClick={openCreateDialog}>
              <Plus className="size-4" />
              Add delivery zone
            </Button>
          </div>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Zone</TableHead>
                <TableHead>Location</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {zones.map((zone) => (
                <TableRow key={zone.id}>
                  <TableCell>
                    <div className="font-semibold text-slate-900">{zone.name}</div>
                    <div className="text-xs text-slate-500">{zone.zone_code}</div>
                  </TableCell>
                  <TableCell>
                    <div className="text-sm text-slate-800">
                      {[zone.city, zone.state].filter(Boolean).join(", ")}
                    </div>
                    <div className="text-xs text-slate-500">{zone.country}</div>
                  </TableCell>
                  <TableCell>
                    <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ${
                      zone.status === "active"
                        ? "bg-green-100 text-green-800"
                        : "bg-amber-100 text-amber-800"
                    }`}>
                      {zone.status === "active" ? "Active" : "Inactive"}
                    </span>
                  </TableCell>
                  <TableCell>
                    <div className="flex justify-end gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => openEditDialog(zone)}
                      >
                        <Pencil className="size-3.5" />
                        Edit
                      </Button>
                      <Button
                        size="sm"
                        variant={zone.status === "active" ? "destructive" : "outline"}
                        onClick={() => void toggleZoneStatus(zone)}
                      >
                        <Power className="size-3.5" />
                        {zone.status === "active" ? "Deactivate" : "Activate"}
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </div>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>
              {editingZone ? "Edit delivery zone" : "Add delivery zone"}
            </DialogTitle>
            <DialogDescription>
              {editingZone
                ? "Update this service area's details and operational status."
                : "New zones are created inactive. Activate them only when coverage is operationally ready."}
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={saveZone} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="space-y-1.5 text-sm font-medium text-slate-700">
                Zone code
                <Input
                  required
                  minLength={2}
                  maxLength={40}
                  value={form.zone_code}
                  onChange={(event) => updateField("zone_code", event.target.value.toUpperCase())}
                  placeholder="AKURE-CENTRAL"
                />
              </label>
              <label className="space-y-1.5 text-sm font-medium text-slate-700">
                Zone name
                <Input
                  required
                  minLength={2}
                  maxLength={120}
                  value={form.name}
                  onChange={(event) => updateField("name", event.target.value)}
                  placeholder="Akure Central"
                />
              </label>
              <label className="space-y-1.5 text-sm font-medium text-slate-700">
                Country
                <Input
                  required
                  value={form.country}
                  onChange={(event) => updateField("country", event.target.value)}
                />
              </label>
              <label className="space-y-1.5 text-sm font-medium text-slate-700">
                State
                <Input
                  required
                  value={form.state}
                  onChange={(event) => updateField("state", event.target.value)}
                  placeholder="Ondo"
                />
              </label>
              <label className="space-y-1.5 text-sm font-medium text-slate-700 sm:col-span-2">
                City or locality (optional)
                <Input
                  value={form.city}
                  onChange={(event) => updateField("city", event.target.value)}
                  placeholder="Akure"
                />
              </label>

              {editingZone && (
                <label className="space-y-1.5 text-sm font-medium text-slate-700 sm:col-span-2">
                  Operational status
                  <select
                    value={form.status}
                    onChange={(event) => updateField("status", event.target.value as ZoneForm["status"])}
                    className="h-9 w-full rounded-lg border border-input bg-background px-3 text-sm"
                  >
                    <option value="inactive">Inactive</option>
                    <option value="active">Active</option>
                  </select>
                </label>
              )}
            </div>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setDialogOpen(false)}
                disabled={saving}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={saving}>
                {saving && <LoaderCircle className="size-4 animate-spin" />}
                {saving ? "Saving…" : editingZone ? "Save changes" : "Create inactive zone"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
