"use client";

import { useCallback, useEffect, useState } from "react";
import { useAuth } from "@clerk/nextjs";
import {
  AlertCircle,
  ArrowLeft,
  Ban,
  ChevronLeft,
  ChevronRight,
  Clock,
  Eye,
  MapPin,
  RefreshCw,
  Truck,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

type DispatchStatus =
  "open" | "assigned" | "reassignment_required" | "completed" | "cancelled";

type DispatchPriority = "low" | "normal" | "high" | "urgent";

interface ShipmentSummary {
  id: string;
  shipment_number: string;
  owner_type: string;
  delivery_type: string;
  status: string;
  payment_status: string;
  scheduled_pickup_at: string | null;
  created_at: string;
}

interface AssignmentSummary {
  id: string;
  dispatch_id: string;
  driver_id: string;
  vehicle_id: string;
  status: string;
  responded_at: string | null;
  created_at: string;
  completed_at: string | null;
}

interface DispatchRecord {
  id: string;
  shipment_id: string;
  dispatch_number: number;
  status: DispatchStatus;
  priority: DispatchPriority;
  created_by_clerk_user_id: string;
  updated_by_clerk_user_id: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
  cancelled_at: string | null;
  shipment: ShipmentSummary | null;
  assignments: AssignmentSummary[];
}

interface DispatchDetail extends DispatchRecord {
  shipment:
    | (ShipmentSummary & {
        pickup_contact_name?: string | null;
        pickup_contact_phone?: string | null;
        pickup_address?: string | null;
        pickup_city?: string | null;
        pickup_state?: string | null;
        pickup_country?: string | null;
        destination_contact_name?: string | null;
        destination_contact_phone?: string | null;
        destination_address?: string | null;
        destination_city?: string | null;
        destination_state?: string | null;
        destination_country?: string | null;
        updated_at?: string;
      })
    | null;
  assignments: Array<
    AssignmentSummary & {
      assigned_by_clerk_user_id?: string;
      decline_reason?: string | null;
      cancellation_reason?: string | null;
      driver_snapshot?: Record<string, unknown> | null;
      vehicle_snapshot?: Record<string, unknown> | null;
      updated_at?: string;
    }
  >;
}

interface Pagination {
  total: number;
  limit: number;
  offset: number;
  hasMore: boolean;
}

const PAGE_SIZE = 20;

const EMPTY_PAGINATION: Pagination = {
  total: 0,
  limit: PAGE_SIZE,
  offset: 0,
  hasMore: false,
};

function formatDate(value: string | null | undefined) {
  if (!value) return "—";

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) return "—";

  return date.toLocaleString("en-NG", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatLabel(value: string | null | undefined) {
  if (!value) return "—";

  return value
    .replaceAll("_", " ")
    .replace(/\b\w/g, (character) => character.toUpperCase());
}

function statusClass(status: string) {
  switch (status) {
    case "assigned":
    case "acknowledged":
    case "completed":
      return "bg-green-100 text-green-800";
    case "open":
    case "offered":
      return "bg-blue-100 text-blue-800";
    case "reassignment_required":
    case "declined":
      return "bg-amber-100 text-amber-800";
    case "cancelled":
      return "bg-red-100 text-red-800";
    default:
      return "bg-slate-100 text-slate-700";
  }
}

function priorityClass(priority: DispatchPriority) {
  switch (priority) {
    case "urgent":
      return "bg-red-100 text-red-800";
    case "high":
      return "bg-orange-100 text-orange-800";
    case "normal":
      return "bg-blue-100 text-blue-800";
    default:
      return "bg-slate-100 text-slate-700";
  }
}

function Badge({
  children,
  className,
}: {
  children: React.ReactNode;
  className: string;
}) {
  return (
    <span
      className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ${className}`}
    >
      {children}
    </span>
  );
}

export default function DispatchManager() {
  const { getToken, isLoaded, isSignedIn } = useAuth();

  const [dispatches, setDispatches] = useState<DispatchRecord[]>([]);
  const [pagination, setPagination] = useState<Pagination>(EMPTY_PAGINATION);

  const [status, setStatus] = useState("");
  const [priority, setPriority] = useState("");
  const [shipmentSearch, setShipmentSearch] = useState("");
  const [appliedShipmentSearch, setAppliedShipmentSearch] = useState("");

  const [selectedDispatch, setSelectedDispatch] =
    useState<DispatchDetail | null>(null);

  const [loading, setLoading] = useState(true);
  const [detailLoading, setDetailLoading] = useState(false);
  const [error, setError] = useState("");
  const [refreshKey, setRefreshKey] = useState(0);
  const [cancellingAssignmentId, setCancellingAssignmentId] = useState<string | null>(null);

  // Fetch the dispatch queue.
  // State updates happen only after asynchronous work has started.
  useEffect(() => {
    if (!isLoaded || !isSignedIn) return;

    let active = true;

    async function loadDispatches() {
      try {
        const token = await getToken();

        if (!active) return;

        if (!token) {
          throw new Error("Your session could not be verified. Sign in again.");
        }

        const params = new URLSearchParams({
          limit: String(PAGE_SIZE),
          offset: String(pagination.offset),
        });

        if (status) params.set("status", status);
        if (priority) params.set("priority", priority);

        if (appliedShipmentSearch) {
          params.set("shipment_id", appliedShipmentSearch);
        }

        const response = await fetch(
          `/api/logistics/dispatches?${params.toString()}`,
          {
            method: "GET",
            headers: {
              Authorization: `Bearer ${token}`,
              Accept: "application/json",
            },
            cache: "no-store",
          },
        );

        const result = await response.json();

        if (!active) return;

        if (!response.ok) {
          throw new Error(result.error || "Unable to load dispatches.");
        }

        setDispatches(
          Array.isArray(result.dispatches) ? result.dispatches : [],
        );

        setPagination(
          result.pagination ?? {
            ...EMPTY_PAGINATION,
            offset: pagination.offset,
          },
        );

        setError("");
      } catch (err) {
        if (!active) return;

        setError(
          err instanceof Error ? err.message : "Unable to load dispatches.",
        );

        setDispatches([]);
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    }

    void loadDispatches();

    return () => {
      active = false;
    };
  }, [
    getToken,
    isLoaded,
    isSignedIn,
    status,
    priority,
    appliedShipmentSearch,
    pagination.offset,
    refreshKey,
  ]);

  // Load a single dispatch and its assignment history.
  const openDispatch = useCallback(
    async (dispatchId: string) => {
      setDetailLoading(true);
      setError("");

      try {
        const token = await getToken();

        if (!token) {
          throw new Error("Your session could not be verified. Sign in again.");
        }

        const response = await fetch(
          `/api/logistics/dispatches/${encodeURIComponent(dispatchId)}`,
          {
            method: "GET",
            headers: {
              Authorization: `Bearer ${token}`,
              Accept: "application/json",
            },
            cache: "no-store",
          },
        );

        const result = await response.json();

        if (!response.ok) {
          throw new Error(result.error || "Unable to load dispatch details.");
        }

        const detail = result.data ?? result.dispatch;

        if (!detail || typeof detail !== "object") {
          throw new Error("The dispatch details response was invalid.");
        }

        setSelectedDispatch({
          ...detail,
          assignments: Array.isArray(detail.assignments)
            ? detail.assignments
            : [],
        } as DispatchDetail);
      } catch (err) {
        setError(
          err instanceof Error
            ? err.message
            : "Unable to load dispatch details.",
        );
      } finally {
        setDetailLoading(false);
      }
    },
    [getToken],
  );

  async function cancelAssignment(assignment: AssignmentSummary) {
    const dispatchId = selectedDispatch?.id;

    if (!dispatchId || !["offered", "acknowledged"].includes(assignment.status)) {
      return;
    }

    const reason = window.prompt(
      "Enter the reason for cancelling this assignment:",
      "Test-only assignment cleanup.",
    );

    if (reason === null) return;

    const trimmedReason = reason.trim();

    if (!trimmedReason) {
      setError("A cancellation reason is required.");
      return;
    }

    if (trimmedReason.length > 1000) {
      setError("The cancellation reason cannot exceed 1,000 characters.");
      return;
    }

    const confirmed = window.confirm(
      "Cancel this assignment? The shipment will return to awaiting assignment. Its payment will not be cancelled or refunded.",
    );

    if (!confirmed) return;

    setCancellingAssignmentId(assignment.id);
    setError("");

    try {
      const token = await getToken();

      if (!token) {
        throw new Error("Your session could not be verified. Sign in again.");
      }

      const response = await fetch(
        `/api/logistics/assignments/${encodeURIComponent(assignment.id)}/cancel`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body: JSON.stringify({ reason: trimmedReason }),
        },
      );

      const result = await response.json();

      if (!response.ok) {
        throw new Error(result.error || "Unable to cancel this assignment.");
      }

      setRefreshKey((current) => current + 1);
      await openDispatch(dispatchId);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Unable to cancel this assignment.",
      );
    } finally {
      setCancellingAssignmentId(null);
    }
  }

  function applyFilters() {
    setLoading(true);
    setError("");

    setPagination((current) => ({
      ...current,
      offset: 0,
    }));

    setAppliedShipmentSearch(shipmentSearch.trim());
    setRefreshKey((current) => current + 1);
  }

  function clearFilters() {
    setLoading(true);
    setError("");

    setStatus("");
    setPriority("");
    setShipmentSearch("");
    setAppliedShipmentSearch("");
    setPagination(EMPTY_PAGINATION);
    setRefreshKey((current) => current + 1);
  }

  function refreshDispatches() {
    setLoading(true);
    setError("");
    setRefreshKey((current) => current + 1);
  }

  function changePage(direction: "previous" | "next") {
    setLoading(true);

    setPagination((current) => ({
      ...current,
      offset:
        direction === "next"
          ? current.offset + PAGE_SIZE
          : Math.max(0, current.offset - PAGE_SIZE),
    }));
  }

  const firstItem = pagination.total === 0 ? 0 : pagination.offset + 1;

  const lastItem = Math.min(
    pagination.offset + dispatches.length,
    pagination.total,
  );

  if (!isLoaded) {
    return (
      <div className="flex min-h-64 items-center justify-center">
        <RefreshCw className="h-6 w-6 animate-spin text-shop-light-green" />
      </div>
    );
  }

  if (!isSignedIn) {
    return (
      <div className="rounded-xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-800">
        Your session has expired. Sign in again to access dispatch operations.
      </div>
    );
  }

  if (selectedDispatch) {
    const shipment = selectedDispatch.shipment;

    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <button
              type="button"
              onClick={() => {
                setSelectedDispatch(null);
                setError("");
              }}
              className="mb-3 inline-flex items-center gap-2 text-sm font-semibold text-shop-light-green hover:underline"
            >
              <ArrowLeft className="h-4 w-4" />
              Back to dispatches
            </button>

            <h1 className="text-2xl font-bold text-slate-900">
              Dispatch #{selectedDispatch.dispatch_number}
            </h1>

            <p className="mt-1 text-sm text-slate-500">
              Created {formatDate(selectedDispatch.created_at)}
            </p>
          </div>

          <Button
            variant="outline"
            onClick={() => openDispatch(selectedDispatch.id)}
            disabled={detailLoading}
          >
            <RefreshCw
              className={`mr-2 h-4 w-4 ${detailLoading ? "animate-spin" : ""}`}
            />
            Refresh details
          </Button>
        </div>

        {error && (
          <div
            role="alert"
            className="flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800"
          >
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0" />
            <p>{error}</p>
          </div>
        )}

        <div className="grid gap-4 sm:grid-cols-2">
          <section className="rounded-2xl border border-slate-200 bg-white p-5">
            <h2 className="font-semibold text-slate-900">Dispatch status</h2>

            <div className="mt-4 flex flex-wrap gap-2">
              <Badge className={statusClass(selectedDispatch.status)}>
                {formatLabel(selectedDispatch.status)}
              </Badge>

              <Badge className={priorityClass(selectedDispatch.priority)}>
                {formatLabel(selectedDispatch.priority)} priority
              </Badge>
            </div>

            <dl className="mt-5 space-y-3 text-sm">
              <div>
                <dt className="text-slate-500">Dispatch ID</dt>
                <dd className="mt-1 break-all font-mono text-xs text-slate-800">
                  {selectedDispatch.id}
                </dd>
              </div>

              <div>
                <dt className="text-slate-500">Last updated</dt>
                <dd className="mt-1 text-slate-800">
                  {formatDate(selectedDispatch.updated_at)}
                </dd>
              </div>

              <div>
                <dt className="text-slate-500">Notes</dt>
                <dd className="mt-1 whitespace-pre-wrap text-slate-800">
                  {selectedDispatch.notes || "No dispatch notes."}
                </dd>
              </div>
            </dl>
          </section>

          <section className="rounded-2xl border border-slate-200 bg-white p-5">
            <div className="flex items-center gap-2">
              <Truck className="h-5 w-5 text-shop-light-green" />
              <h2 className="font-semibold text-slate-900">
                Shipment information
              </h2>
            </div>

            {shipment ? (
              <dl className="mt-4 space-y-3 text-sm">
                <div>
                  <dt className="text-slate-500">Shipment number</dt>
                  <dd className="mt-1 font-semibold text-slate-900">
                    {shipment.shipment_number}
                  </dd>
                </div>

                <div>
                  <dt className="text-slate-500">Shipment status</dt>
                  <dd className="mt-1">
                    <Badge className={statusClass(shipment.status)}>
                      {formatLabel(shipment.status)}
                    </Badge>
                  </dd>
                </div>

                <div>
                  <dt className="text-slate-500">Payment</dt>
                  <dd className="mt-1 text-slate-800">
                    {formatLabel(shipment.payment_status)}
                  </dd>
                </div>

                <div>
                  <dt className="text-slate-500">Delivery type</dt>
                  <dd className="mt-1 text-slate-800">
                    {formatLabel(shipment.delivery_type)}
                  </dd>
                </div>

                <div>
                  <dt className="text-slate-500">Pickup</dt>
                  <dd className="mt-1 text-slate-800">
                    {shipment.pickup_address || "—"}
                    {shipment.pickup_city ? `, ${shipment.pickup_city}` : ""}
                    {shipment.pickup_state ? `, ${shipment.pickup_state}` : ""}
                  </dd>
                </div>

                <div>
                  <dt className="text-slate-500">Destination</dt>
                  <dd className="mt-1 text-slate-800">
                    {shipment.destination_address || "—"}
                    {shipment.destination_city
                      ? `, ${shipment.destination_city}`
                      : ""}
                    {shipment.destination_state
                      ? `, ${shipment.destination_state}`
                      : ""}
                  </dd>
                </div>

                <div>
                  <dt className="text-slate-500">Scheduled pickup</dt>
                  <dd className="mt-1 text-slate-800">
                    {formatDate(shipment.scheduled_pickup_at)}
                  </dd>
                </div>
              </dl>
            ) : (
              <p className="mt-4 text-sm text-slate-500">
                Shipment information is unavailable.
              </p>
            )}
          </section>
        </div>

        <section className="rounded-2xl border border-slate-200 bg-white">
          <div className="border-b border-slate-100 p-5">
            <h2 className="font-semibold text-slate-900">Assignment history</h2>

            <p className="mt-1 text-sm text-slate-500">
              {selectedDispatch.assignments.length} assignment record(s)
            </p>
          </div>

          {selectedDispatch.assignments.length > 0 ? (
            <div className="divide-y divide-slate-100">
              {selectedDispatch.assignments.map((assignment) => (
                <div key={assignment.id} className="p-5">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <p className="font-semibold text-slate-900">Assignment</p>

                      <p className="mt-1 break-all font-mono text-xs text-slate-500">
                        {assignment.id}
                      </p>
                    </div>

                    <Badge className={statusClass(assignment.status)}>
                      {formatLabel(assignment.status)}
                    </Badge>
                  </div>

                  <div className="mt-4 grid gap-3 text-sm sm:grid-cols-2">
                    <div>
                      <p className="text-slate-500">Driver ID</p>
                      <p className="mt-1 break-all text-slate-800">
                        {assignment.driver_id}
                      </p>
                    </div>

                    <div>
                      <p className="text-slate-500">Vehicle ID</p>
                      <p className="mt-1 break-all text-slate-800">
                        {assignment.vehicle_id}
                      </p>
                    </div>

                    <div>
                      <p className="text-slate-500">Assigned</p>
                      <p className="mt-1 text-slate-800">
                        {formatDate(assignment.created_at)}
                      </p>
                    </div>

                    <div>
                      <p className="text-slate-500">Driver response</p>
                      <p className="mt-1 text-slate-800">
                        {formatDate(assignment.responded_at)}
                      </p>
                    </div>

                    {assignment.decline_reason && (
                      <div className="sm:col-span-2">
                        <p className="text-slate-500">Decline reason</p>
                        <p className="mt-1 text-red-700">
                          {assignment.decline_reason}
                        </p>
                      </div>
                    )}

                    {assignment.cancellation_reason && (
                      <div className="sm:col-span-2">
                        <p className="text-slate-500">Cancellation reason</p>
                        <p className="mt-1 text-amber-700">
                          {assignment.cancellation_reason}
                        </p>
                      </div>
                    )}
                  </div>

                  {["offered", "acknowledged"].includes(assignment.status) && (
                    <div className="mt-4 flex justify-end border-t border-slate-100 pt-4">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => cancelAssignment(assignment)}
                        disabled={
                          detailLoading || cancellingAssignmentId !== null
                        }
                      >
                        <Ban className="mr-2 h-4 w-4" />
                        {cancellingAssignmentId === assignment.id
                          ? "Cancelling..."
                          : "Cancel assignment"}
                      </Button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          ) : (
            <p className="p-5 text-sm text-slate-500">
              No assignment history is available for this dispatch.
            </p>
          )}
        </section>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-sm font-semibold uppercase tracking-wider text-shop-light-green">
            Logistics operations
          </p>

          <h1 className="mt-2 text-2xl font-bold text-slate-900 sm:text-3xl">
            Dispatch & Assignments
          </h1>

          <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-500">
            Monitor shipment dispatches, allocation status, and driver
            assignment history.
          </p>
        </div>

        <Button
          variant="outline"
          onClick={refreshDispatches}
          disabled={loading}
        >
          <RefreshCw
            className={`mr-2 h-4 w-4 ${loading ? "animate-spin" : ""}`}
          />
          Refresh
        </Button>
      </div>

      <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <div>
            <label
              htmlFor="dispatch-status"
              className="mb-2 block text-sm font-medium text-slate-700"
            >
              Dispatch status
            </label>

            <select
              id="dispatch-status"
              value={status}
              onChange={(event) => {
                setStatus(event.target.value);
                setLoading(true);
                setPagination((current) => ({
                  ...current,
                  offset: 0,
                }));
              }}
              className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
            >
              <option value="">All statuses</option>
              <option value="open">Open</option>
              <option value="assigned">Assigned</option>
              <option value="reassignment_required">
                Reassignment required
              </option>
              <option value="completed">Completed</option>
              <option value="cancelled">Cancelled</option>
            </select>
          </div>

          <div>
            <label
              htmlFor="dispatch-priority"
              className="mb-2 block text-sm font-medium text-slate-700"
            >
              Priority
            </label>

            <select
              id="dispatch-priority"
              value={priority}
              onChange={(event) => {
                setPriority(event.target.value);
                setLoading(true);
                setPagination((current) => ({
                  ...current,
                  offset: 0,
                }));
              }}
              className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
            >
              <option value="">All priorities</option>
              <option value="low">Low</option>
              <option value="normal">Normal</option>
              <option value="high">High</option>
              <option value="urgent">Urgent</option>
            </select>
          </div>

          <div>
            <label
              htmlFor="shipment-search"
              className="mb-2 block text-sm font-medium text-slate-700"
            >
              Shipment ID
            </label>

            <Input
              id="shipment-search"
              value={shipmentSearch}
              onChange={(event) => setShipmentSearch(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") applyFilters();
              }}
              placeholder="Enter shipment UUID"
            />
          </div>

          <div className="flex items-end gap-2">
            <Button className="flex-1" onClick={applyFilters}>
              Apply filters
            </Button>

            <Button variant="outline" onClick={clearFilters}>
              Clear
            </Button>
          </div>
        </div>
      </section>

      {error && (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800"
        >
          <AlertCircle className="mt-0.5 h-5 w-5 shrink-0" />
          <p>{error}</p>
        </div>
      )}

      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 p-5">
          <div>
            <h2 className="font-semibold text-slate-900">Dispatch queue</h2>

            <p className="mt-1 text-sm text-slate-500">
              {pagination.total} dispatch record(s)
            </p>
          </div>

          <div className="flex items-center gap-2 text-xs text-slate-500">
            <Clock className="h-4 w-4" />
            Newest first
          </div>
        </div>

        {loading ? (
          <div className="flex min-h-56 items-center justify-center gap-3 text-sm text-slate-500">
            <RefreshCw className="h-5 w-5 animate-spin" />
            Loading dispatches...
          </div>
        ) : dispatches.length === 0 ? (
          <div className="flex min-h-56 flex-col items-center justify-center px-5 text-center">
            <Truck className="h-10 w-10 text-slate-300" />

            <h3 className="mt-3 font-semibold text-slate-800">
              No dispatches found
            </h3>

            <p className="mt-1 max-w-md text-sm text-slate-500">
              Dispatch records will appear here when eligible shipments are
              assigned for delivery.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-212.5 text-left text-sm">
              <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-5 py-3 font-semibold">Dispatch</th>
                  <th className="px-5 py-3 font-semibold">Shipment</th>
                  <th className="px-5 py-3 font-semibold">Status</th>
                  <th className="px-5 py-3 font-semibold">Priority</th>
                  <th className="px-5 py-3 font-semibold">Assignments</th>
                  <th className="px-5 py-3 font-semibold">Created</th>
                  <th className="px-5 py-3 text-right font-semibold">Action</th>
                </tr>
              </thead>

              <tbody className="divide-y divide-slate-100">
                {dispatches.map((dispatch) => (
                  <tr key={dispatch.id} className="hover:bg-slate-50">
                    <td className="px-5 py-4">
                      <p className="font-semibold text-slate-900">
                        #{dispatch.dispatch_number}
                      </p>

                      <p className="mt-1 font-mono text-xs text-slate-400">
                        {dispatch.id.slice(0, 8)}...
                      </p>
                    </td>

                    <td className="px-5 py-4">
                      <p className="font-medium text-slate-800">
                        {dispatch.shipment?.shipment_number ||
                          dispatch.shipment_id.slice(0, 8)}
                      </p>

                      <p className="mt-1 text-xs text-slate-500">
                        {formatLabel(dispatch.shipment?.delivery_type)}
                      </p>
                    </td>

                    <td className="px-5 py-4">
                      <Badge className={statusClass(dispatch.status)}>
                        {formatLabel(dispatch.status)}
                      </Badge>
                    </td>

                    <td className="px-5 py-4">
                      <Badge className={priorityClass(dispatch.priority)}>
                        {formatLabel(dispatch.priority)}
                      </Badge>
                    </td>

                    <td className="px-5 py-4 text-slate-700">
                      {dispatch.assignments.length}
                    </td>

                    <td className="px-5 py-4 text-slate-600">
                      {formatDate(dispatch.created_at)}
                    </td>

                    <td className="px-5 py-4 text-right">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => openDispatch(dispatch.id)}
                        disabled={detailLoading}
                      >
                        <Eye className="mr-2 h-4 w-4" />
                        View
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 p-4">
          <p className="text-sm text-slate-500">
            Showing {firstItem}–{lastItem} of {pagination.total}
          </p>

          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={loading || pagination.offset === 0}
              onClick={() => changePage("previous")}
            >
              <ChevronLeft className="mr-1 h-4 w-4" />
              Previous
            </Button>

            <Button
              variant="outline"
              size="sm"
              disabled={loading || !pagination.hasMore}
              onClick={() => changePage("next")}
            >
              Next
              <ChevronRight className="ml-1 h-4 w-4" />
            </Button>
          </div>
        </div>
      </section>

      <p className="flex items-start gap-2 text-xs leading-5 text-slate-400">
        <MapPin className="mt-0.5 h-4 w-4 shrink-0" />
        Dispatch information is retrieved from Spaazr&apos;s logistics database.
        Assignment changes remain controlled by the secured logistics APIs.
      </p>
    </div>
  );
}
