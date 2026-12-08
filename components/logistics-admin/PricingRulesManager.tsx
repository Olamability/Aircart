"use client";

import { useAuth } from "@clerk/nextjs";
import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  LoaderCircle,
  Pencil,
  Plus,
  Power,
  RefreshCw,
  ShieldCheck,
  Tags,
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
}

type ApprovalStatus = "draft" | "pending_approval" | "approved" | "rejected";

interface PricingRule {
  id: string;
  name: string;
  origin_zone_id: string;
  destination_zone_id: string;
  delivery_type: "standard" | "express" | "scheduled" | "intercity";
  vehicle_type: string | null;
  currency: string;
  base_fee: number;
  per_km_fee: number;
  per_kg_fee: number;
  minimum_fee: number;
  priority: number;
  is_active: boolean;
  valid_from: string;
  valid_until: string | null;
  approval_status: ApprovalStatus;
  rejection_reason: string | null;
  created_at: string;
  submitted_at: string | null;
  approved_at: string | null;
}

interface PricingForm {
  name: string;
  origin_zone_id: string;
  destination_zone_id: string;
  delivery_type: PricingRule["delivery_type"];
  vehicle_type: string;
  currency: string;
  base_fee: string;
  per_km_fee: string;
  per_kg_fee: string;
  minimum_fee: string;
  priority: string;
  valid_from: string;
  valid_until: string;
}

const EMPTY_FORM: PricingForm = {
  name: "",
  origin_zone_id: "",
  destination_zone_id: "",
  delivery_type: "standard",
  vehicle_type: "",
  currency: "NGN",
  base_fee: "0",
  per_km_fee: "0",
  per_kg_fee: "0",
  minimum_fee: "0",
  priority: "100",
  valid_from: "",
  valid_until: "",
};

const DELIVERY_TYPES = [
  { value: "standard", label: "Standard" },
  { value: "express", label: "Express" },
  { value: "scheduled", label: "Scheduled" },
  { value: "intercity", label: "Intercity" },
] as const;

const VEHICLE_TYPES = [
  { value: "", label: "Any vehicle" },
  { value: "motorcycle", label: "Motorcycle" },
  { value: "car", label: "Car" },
  { value: "van", label: "Van" },
  { value: "truck", label: "Truck" },
  { value: "other", label: "Other" },
] as const;

function toDateInput(value: string | null | undefined) {
  if (!value) return "";

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";

  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");

  return `${year}-${month}-${day}`;
}

function dateInputToIso(value: string, endOfDay = false): string | null {
  if (!value) return null;

  const [year, month, day] = value.split("-").map(Number);

  if (!year || !month || !day) return null;

  const date = new Date(
    year,
    month - 1,
    day,
    endOfDay ? 23 : 0,
    endOfDay ? 59 : 0,
    endOfDay ? 59 : 0,
    endOfDay ? 999 : 0,
  );

  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day
  ) {
    return null;
  }

  return date.toISOString();
}

function formatDate(value: string | null | undefined) {
  if (!value) return "No end date";

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Invalid date";

  return date.toLocaleDateString("en-NG", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function formatMoney(value: number, currency: string) {
  return new Intl.NumberFormat("en-NG", {
    style: "currency",
    currency: currency || "NGN",
    maximumFractionDigits: 2,
  }).format(Number(value) || 0);
}

function statusStyle(status: ApprovalStatus) {
  switch (status) {
    case "approved":
      return "bg-green-100 text-green-800";
    case "pending_approval":
      return "bg-blue-100 text-blue-800";
    case "rejected":
      return "bg-red-100 text-red-800";
    default:
      return "bg-amber-100 text-amber-800";
  }
}

function statusLabel(status: ApprovalStatus) {
  switch (status) {
    case "pending_approval":
      return "Pending approval";
    default:
      return status.charAt(0).toUpperCase() + status.slice(1);
  }
}

export default function PricingRulesManager() {
  const { getToken, isLoaded, isSignedIn } = useAuth();

  const [rules, setRules] = useState<PricingRule[]>([]);
  const [zones, setZones] = useState<DeliveryZone[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [workingId, setWorkingId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingRule, setEditingRule] = useState<PricingRule | null>(null);
  const [form, setForm] = useState<PricingForm>(EMPTY_FORM);
  const [refreshKey, setRefreshKey] = useState(0);

  // Load pricing rules and delivery zones.
  // State updates happen only after the asynchronous token request resolves.
  useEffect(() => {
    let active = true;

    async function fetchData() {
      if (!isLoaded || !isSignedIn) {
        return;
      }

      try {
        const token = await getToken();

        if (!active) return;

        if (!token) {
          throw new Error("Your session could not be verified. Sign in again.");
        }

        setLoading(true);
        setError("");

        const headers = {
          Authorization: `Bearer ${token}`,
          Accept: "application/json",
        };

        const [rulesResponse, zonesResponse] = await Promise.all([
          fetch("/api/logistics/pricing", {
            headers,
            cache: "no-store",
          }),
          fetch("/api/logistics/zones", {
            headers,
            cache: "no-store",
          }),
        ]);

        const [rulesResult, zonesResult] = await Promise.all([
          rulesResponse.json(),
          zonesResponse.json(),
        ]);

        if (!active) return;

        if (!rulesResponse.ok) {
          throw new Error(rulesResult.error || "Unable to load pricing rules.");
        }

        if (!zonesResponse.ok) {
          throw new Error(
            zonesResult.error ||
              "Unable to load delivery zones. Check your zone permissions.",
          );
        }

        setRules(Array.isArray(rulesResult.rules) ? rulesResult.rules : []);
        setZones(Array.isArray(zonesResult.zones) ? zonesResult.zones : []);
      } catch (err) {
        if (active) {
          setError(
            err instanceof Error ? err.message : "Unable to load pricing data.",
          );
        }
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    }

    void fetchData();

    return () => {
      active = false;
    };
  }, [getToken, isLoaded, isSignedIn, refreshKey]);

  function updateField<K extends keyof PricingForm>(
    key: K,
    value: PricingForm[K],
  ) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  function openCreateDialog() {
    const activeZones = zones.filter((zone) => zone.status === "active");

    setEditingRule(null);
    setForm({
      ...EMPTY_FORM,
      origin_zone_id: activeZones[0]?.id ?? "",
      destination_zone_id: activeZones[1]?.id ?? "",
    });
    setError("");
    setNotice("");
    setDialogOpen(true);
  }

  function openEditDialog(rule: PricingRule) {
    setEditingRule(rule);
    setForm({
      name: rule.name,
      origin_zone_id: rule.origin_zone_id,
      destination_zone_id: rule.destination_zone_id,
      delivery_type: rule.delivery_type,
      vehicle_type: rule.vehicle_type ?? "",
      currency: rule.currency,
      base_fee: String(rule.base_fee),
      per_km_fee: String(rule.per_km_fee),
      per_kg_fee: String(rule.per_kg_fee),
      minimum_fee: String(rule.minimum_fee),
      priority: String(rule.priority),
      valid_from: toDateInput(rule.valid_from),
      valid_until: toDateInput(rule.valid_until),
    });
    setError("");
    setNotice("");
    setDialogOpen(true);
  }

  function buildRulePayload() {
    return {
      name: form.name.trim(),
      origin_zone_id: form.origin_zone_id,
      destination_zone_id: form.destination_zone_id,
      delivery_type: form.delivery_type,
      vehicle_type: form.vehicle_type || null,
      currency: form.currency.trim().toUpperCase(),
      base_fee: Number(form.base_fee),
      per_km_fee: Number(form.per_km_fee),
      per_kg_fee: Number(form.per_kg_fee),
      minimum_fee: Number(form.minimum_fee),
      priority: Number(form.priority),
      valid_from: dateInputToIso(form.valid_from),
      valid_until: dateInputToIso(form.valid_until, true),
    };
  }

  async function saveRule(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const validFromIso = dateInputToIso(form.valid_from);
    const validUntilIso = form.valid_until
      ? dateInputToIso(form.valid_until, true)
      : null;

    if (form.valid_from && !validFromIso) {
      setError("Please enter a valid start date.");
      return;
    }

    if (form.valid_until && !validUntilIso) {
      setError("Please enter a valid end date.");
      return;
    }

    if (
      form.valid_from &&
      form.valid_until &&
      form.valid_until < form.valid_from
    ) {
      setError("The end date must be on or after the start date.");
      return;
    }

    if (form.origin_zone_id === form.destination_zone_id) {
      setError("Origin and destination zones must be different.");
      return;
    }

    if (
      !zones.some(
        (zone) => zone.id === form.origin_zone_id && zone.status === "active",
      ) ||
      !zones.some(
        (zone) =>
          zone.id === form.destination_zone_id && zone.status === "active",
      )
    ) {
      setError("Both selected zones must be active.");
      return;
    }

    setSaving(true);
    setError("");
    setNotice("");

    try {
      const token = await getToken();

      if (!token) {
        throw new Error("Your session could not be verified. Sign in again.");
      }

      const editing = Boolean(editingRule);

      const response = await fetch("/api/logistics/pricing", {
        method: editing ? "PATCH" : "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify(
          editing
            ? {
                rule_id: editingRule?.id,
                rule: buildRulePayload(),
              }
            : {
                action: "create",
                rule: buildRulePayload(),
              },
        ),
      });

      const result = await response.json();

      if (!response.ok) {
        throw new Error(result.error || "Unable to save this pricing rule.");
      }

      setDialogOpen(false);
      setNotice(
        editing
          ? "Pricing rule updated. It has returned to draft status and requires approval again."
          : "Pricing rule created as a draft. Submit it for approval when ready.",
      );
      setRefreshKey((value) => value + 1);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Unable to save pricing rule.",
      );
    } finally {
      setSaving(false);
    }
  }

  async function performAction(
    rule: PricingRule,
    action: "submit" | "approve" | "reject" | "activate" | "deactivate",
    reason?: string,
  ) {
    setWorkingId(rule.id);
    setError("");
    setNotice("");

    try {
      const token = await getToken();

      if (!token) {
        throw new Error("Your session could not be verified. Sign in again.");
      }

      const response = await fetch("/api/logistics/pricing", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          action,
          rule_id: rule.id,
          ...(reason ? { reason } : {}),
        }),
      });

      const result = await response.json();

      if (!response.ok) {
        throw new Error(result.error || "Unable to complete this action.");
      }

      const messages: Record<typeof action, string> = {
        submit: "Pricing rule submitted for approval.",
        approve: "Pricing rule approved. It is not active until activated.",
        reject: "Pricing rule rejected.",
        activate: "Pricing rule activated.",
        deactivate: "Pricing rule deactivated.",
      };

      setNotice(messages[action]);
      setRefreshKey((value) => value + 1);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Unable to complete this action.",
      );
    } finally {
      setWorkingId(null);
    }
  }

  function handleReject(rule: PricingRule) {
    const reason = window.prompt(
      "Enter the reason for rejecting this pricing rule (at least 5 characters):",
    );

    if (reason === null) return;

    if (reason.trim().length < 5) {
      setError("Please provide a rejection reason of at least 5 characters.");
      return;
    }

    if (reason.trim().length > 1000) {
      setError("The rejection reason cannot exceed 1000 characters.");
      return;
    }

    void performAction(rule, "reject", reason.trim());
  }

  const activeCount = rules.filter((rule) => rule.is_active).length;

  const pendingCount = rules.filter(
    (rule) => rule.approval_status === "pending_approval",
  ).length;

  const draftCount = rules.filter(
    (rule) => rule.approval_status === "draft",
  ).length;

  function zoneName(id: string) {
    const zone = zones.find((item) => item.id === id);
    return zone ? `${zone.name} (${zone.zone_code})` : "Unknown zone";
  }

  if (!isLoaded) {
    return (
      <div className="flex min-h-64 items-center justify-center gap-3 text-sm text-slate-500">
        <LoaderCircle className="size-5 animate-spin" />
        Loading pricing rules…
      </div>
    );
  }

  if (!isSignedIn) {
    return (
      <div className="rounded-xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900">
        Please sign in to manage logistics pricing.
      </div>
    );
  }

  if (loading) {
    return (
      <div className="flex min-h-64 items-center justify-center gap-3 text-sm text-slate-500">
        <LoaderCircle className="size-5 animate-spin" />
        Loading pricing rules…
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <p className="text-sm font-semibold uppercase tracking-wider text-shop-light-green">
            Logistics configuration
          </p>
          <h1 className="mt-2 text-2xl font-bold text-slate-900 sm:text-3xl">
            Pricing Rules
          </h1>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-500">
            Configure delivery rates by route, delivery type and vehicle. Every
            pricing change follows an approval workflow before activation.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            onClick={() => setRefreshKey((value) => value + 1)}
          >
            <RefreshCw className="size-4" />
            Refresh
          </Button>

          <Button
            onClick={openCreateDialog}
            disabled={
              zones.filter((zone) => zone.status === "active").length < 2
            }
          >
            <Plus className="size-4" />
            Add pricing rule
          </Button>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800"
        >
          <AlertCircle className="mt-0.5 size-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {notice && (
        <div
          role="status"
          className="flex items-start gap-2 rounded-xl border border-green-200 bg-green-50 p-4 text-sm text-green-800"
        >
          <CheckCircle2 className="mt-0.5 size-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {zones.filter((zone) => zone.status === "active").length < 2 && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          At least two active delivery zones are required before a route pricing
          rule can be created. Configure your zones first.
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-sm text-slate-500">Total rules</p>
          <p className="mt-2 text-3xl font-bold text-slate-900">
            {rules.length}
          </p>
        </div>

        <div className="rounded-xl border border-green-200 bg-green-50 p-5">
          <p className="text-sm text-green-800">Active rules</p>
          <p className="mt-2 text-3xl font-bold text-green-900">
            {activeCount}
          </p>
        </div>

        <div className="rounded-xl border border-blue-200 bg-blue-50 p-5">
          <p className="text-sm text-blue-800">Pending approval</p>
          <p className="mt-2 text-3xl font-bold text-blue-900">
            {pendingCount}
          </p>
        </div>

        <div className="rounded-xl border border-amber-200 bg-amber-50 p-5">
          <p className="text-sm text-amber-800">Draft rules</p>
          <p className="mt-2 text-3xl font-bold text-amber-900">{draftCount}</p>
        </div>
      </div>

      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <div className="flex items-center gap-3 border-b border-slate-200 px-5 py-4">
          <Tags className="size-5 text-shop-light-green" />
          <div>
            <h2 className="font-semibold text-slate-900">Configured pricing</h2>
            <p className="text-xs text-slate-500">
              Pricing changes and approval decisions are recorded in the
              immutable logistics audit log.
            </p>
          </div>
        </div>

        {rules.length === 0 ? (
          <div className="px-5 py-14 text-center">
            <Tags className="mx-auto size-9 text-slate-300" />

            <h3 className="mt-3 font-semibold text-slate-900">
              No pricing rules configured
            </h3>

            <p className="mt-1 text-sm text-slate-500">
              Create a draft pricing rule when your delivery rates are ready. No
              customer quotes will be available until an approved rule is
              activated.
            </p>

            <Button
              className="mt-4"
              onClick={openCreateDialog}
              disabled={
                zones.filter((zone) => zone.status === "active").length < 2
              }
            >
              <Plus className="size-4" />
              Add pricing rule
            </Button>
          </div>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Route and service</TableHead>
                <TableHead>Pricing</TableHead>
                <TableHead>Approval</TableHead>
                <TableHead>Validity</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>

            <TableBody>
              {rules.map((rule) => {
                const busy = workingId === rule.id;

                const editable =
                  rule.approval_status === "draft" ||
                  rule.approval_status === "rejected";

                return (
                  <TableRow key={rule.id}>
                    <TableCell className="min-w-56">
                      <div className="font-semibold text-slate-900">
                        {rule.name}
                      </div>

                      <div className="mt-1 text-xs text-slate-600">
                        {zoneName(rule.origin_zone_id)}
                      </div>

                      <div className="text-xs text-slate-400">to</div>

                      <div className="text-xs text-slate-600">
                        {zoneName(rule.destination_zone_id)}
                      </div>

                      <div className="mt-2 text-xs text-slate-500">
                        {rule.delivery_type} ·{" "}
                        {rule.vehicle_type || "Any vehicle"}
                      </div>
                    </TableCell>

                    <TableCell className="min-w-48">
                      <div className="text-sm font-semibold text-slate-900">
                        Base: {formatMoney(rule.base_fee, rule.currency)}
                      </div>

                      <div className="text-xs text-slate-500">
                        Per km: {formatMoney(rule.per_km_fee, rule.currency)}
                      </div>

                      <div className="text-xs text-slate-500">
                        Per kg: {formatMoney(rule.per_kg_fee, rule.currency)}
                      </div>

                      <div className="text-xs text-slate-500">
                        Minimum: {formatMoney(rule.minimum_fee, rule.currency)}
                      </div>
                    </TableCell>

                    <TableCell>
                      <span
                        className={`inline-flex whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold ${statusStyle(rule.approval_status)}`}
                      >
                        {statusLabel(rule.approval_status)}
                      </span>

                      {rule.is_active && (
                        <div className="mt-2 text-xs font-semibold text-green-700">
                          Operational
                        </div>
                      )}

                      {rule.rejection_reason && (
                        <p className="mt-2 max-w-48 text-xs text-red-700">
                          Reason: {rule.rejection_reason}
                        </p>
                      )}
                    </TableCell>

                    <TableCell className="whitespace-nowrap text-xs text-slate-600">
                      <div>From: {formatDate(rule.valid_from)}</div>

                      <div className="mt-1">
                        Until: {formatDate(rule.valid_until)}
                      </div>

                      <div className="mt-1 text-slate-400">
                        Priority: {rule.priority}
                      </div>
                    </TableCell>

                    <TableCell>
                      <div className="flex min-w-36 flex-col items-end gap-2">
                        {editable && (
                          <>
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => openEditDialog(rule)}
                              disabled={busy}
                            >
                              <Pencil className="size-3.5" />
                              Edit
                            </Button>

                            <Button
                              size="sm"
                              onClick={() => void performAction(rule, "submit")}
                              disabled={busy}
                            >
                              {busy ? (
                                <LoaderCircle className="size-3.5 animate-spin" />
                              ) : (
                                <Clock className="size-3.5" />
                              )}
                              Submit
                            </Button>
                          </>
                        )}

                        {rule.approval_status === "pending_approval" && (
                          <>
                            <Button
                              size="sm"
                              onClick={() =>
                                void performAction(rule, "approve")
                              }
                              disabled={busy}
                            >
                              <ShieldCheck className="size-3.5" />
                              Approve
                            </Button>

                            <Button
                              size="sm"
                              variant="destructive"
                              onClick={() => handleReject(rule)}
                              disabled={busy}
                            >
                              Reject
                            </Button>
                          </>
                        )}

                        {rule.approval_status === "approved" && (
                          <Button
                            size="sm"
                            variant={rule.is_active ? "destructive" : "outline"}
                            onClick={() =>
                              void performAction(
                                rule,
                                rule.is_active ? "deactivate" : "activate",
                              )
                            }
                            disabled={busy}
                          >
                            {busy ? (
                              <LoaderCircle className="size-3.5 animate-spin" />
                            ) : (
                              <Power className="size-3.5" />
                            )}

                            {rule.is_active ? "Deactivate" : "Activate"}
                          </Button>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </div>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>
              {editingRule ? "Edit pricing rule" : "Create pricing rule"}
            </DialogTitle>

            <DialogDescription>
              {editingRule
                ? "Changes return this rule to draft status and require a fresh approval."
                : "New pricing rules are created as inactive drafts. They must be submitted and approved before activation."}
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={saveRule} className="space-y-5">
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="space-y-1.5 text-sm font-medium text-slate-700 sm:col-span-2">
                Rule name
                <Input
                  required
                  minLength={3}
                  maxLength={120}
                  value={form.name}
                  onChange={(event) => updateField("name", event.target.value)}
                  placeholder="Akure Central to Akure South - Standard"
                />
              </label>

              <label className="space-y-1.5 text-sm font-medium text-slate-700">
                Origin zone
                <select
                  required
                  value={form.origin_zone_id}
                  onChange={(event) =>
                    updateField("origin_zone_id", event.target.value)
                  }
                  className="h-10 w-full rounded-lg border border-input bg-background px-3 text-sm"
                >
                  <option value="">Select origin</option>

                  {zones
                    .filter((zone) => zone.status === "active")
                    .map((zone) => (
                      <option key={zone.id} value={zone.id}>
                        {zone.name} ({zone.zone_code})
                      </option>
                    ))}
                </select>
              </label>

              <label className="space-y-1.5 text-sm font-medium text-slate-700">
                Destination zone
                <select
                  required
                  value={form.destination_zone_id}
                  onChange={(event) =>
                    updateField("destination_zone_id", event.target.value)
                  }
                  className="h-10 w-full rounded-lg border border-input bg-background px-3 text-sm"
                >
                  <option value="">Select destination</option>

                  {zones
                    .filter((zone) => zone.status === "active")
                    .map((zone) => (
                      <option key={zone.id} value={zone.id}>
                        {zone.name} ({zone.zone_code})
                      </option>
                    ))}
                </select>
              </label>

              <label className="space-y-1.5 text-sm font-medium text-slate-700">
                Delivery type
                <select
                  value={form.delivery_type}
                  onChange={(event) =>
                    updateField(
                      "delivery_type",
                      event.target.value as PricingForm["delivery_type"],
                    )
                  }
                  className="h-10 w-full rounded-lg border border-input bg-background px-3 text-sm"
                >
                  {DELIVERY_TYPES.map((type) => (
                    <option key={type.value} value={type.value}>
                      {type.label}
                    </option>
                  ))}
                </select>
              </label>

              <label className="space-y-1.5 text-sm font-medium text-slate-700">
                Vehicle type
                <select
                  value={form.vehicle_type}
                  onChange={(event) =>
                    updateField("vehicle_type", event.target.value)
                  }
                  className="h-10 w-full rounded-lg border border-input bg-background px-3 text-sm"
                >
                  {VEHICLE_TYPES.map((type) => (
                    <option key={type.value} value={type.value}>
                      {type.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div>
              <h3 className="mb-3 text-sm font-semibold text-slate-900">
                Rate configuration
              </h3>

              <div className="grid gap-4 sm:grid-cols-2">
                <label className="space-y-1.5 text-sm font-medium text-slate-700">
                  Currency
                  <Input
                    required
                    maxLength={3}
                    value={form.currency}
                    onChange={(event) =>
                      updateField("currency", event.target.value.toUpperCase())
                    }
                  />
                </label>

                <label className="space-y-1.5 text-sm font-medium text-slate-700">
                  Base fee
                  <Input
                    required
                    type="number"
                    min="0"
                    step="0.01"
                    value={form.base_fee}
                    onChange={(event) =>
                      updateField("base_fee", event.target.value)
                    }
                  />
                </label>

                <label className="space-y-1.5 text-sm font-medium text-slate-700">
                  Fee per kilometre
                  <Input
                    required
                    type="number"
                    min="0"
                    step="0.01"
                    value={form.per_km_fee}
                    onChange={(event) =>
                      updateField("per_km_fee", event.target.value)
                    }
                  />
                </label>

                <label className="space-y-1.5 text-sm font-medium text-slate-700">
                  Fee per kilogram
                  <Input
                    required
                    type="number"
                    min="0"
                    step="0.01"
                    value={form.per_kg_fee}
                    onChange={(event) =>
                      updateField("per_kg_fee", event.target.value)
                    }
                  />
                </label>

                <label className="space-y-1.5 text-sm font-medium text-slate-700">
                  Minimum delivery fee
                  <Input
                    required
                    type="number"
                    min="0"
                    step="0.01"
                    value={form.minimum_fee}
                    onChange={(event) =>
                      updateField("minimum_fee", event.target.value)
                    }
                  />
                </label>

                <label className="space-y-1.5 text-sm font-medium text-slate-700">
                  Priority (lower runs first)
                  <Input
                    required
                    type="number"
                    min="0"
                    step="1"
                    value={form.priority}
                    onChange={(event) =>
                      updateField("priority", event.target.value)
                    }
                  />
                </label>
              </div>
            </div>

            <div>
              <h3 className="mb-3 text-sm font-semibold text-slate-900">
                Validity period
              </h3>

              <div className="grid gap-4 sm:grid-cols-2">
                <label className="space-y-1.5 text-sm font-medium text-slate-700">
                  Valid from
                  <Input
                    type="date"
                    value={form.valid_from}
                    onChange={(event) =>
                      updateField("valid_from", event.target.value)
                    }
                  />
                </label>

                <label className="space-y-1.5 text-sm font-medium text-slate-700">
                  Valid until (optional)
                  <Input
                    type="date"
                    value={form.valid_until}
                    onChange={(event) =>
                      updateField("valid_until", event.target.value)
                    }
                  />
                </label>
              </div>
            </div>

            <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs leading-5 text-amber-900">
              Saving changes does not activate this rule. It will remain a draft
              until submitted, approved by an authorized approver and explicitly
              activated.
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

                {saving
                  ? "Saving…"
                  : editingRule
                    ? "Save draft changes"
                    : "Create draft rule"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
