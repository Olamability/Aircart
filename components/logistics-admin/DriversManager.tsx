"use client";

import { useAuth } from "@clerk/nextjs";
import {
  AlertCircle,
  CheckCircle2,
  LoaderCircle,
  RefreshCw,
  Search,
  ShieldCheck,
  Truck,
  UserPlus,
  Users,
} from "lucide-react";
import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

interface Driver {
  id: string;
  clerk_user_id: string;
  first_name: string;
  last_name: string;
  phone: string | null;
  driver_type: "driver" | "rider";
  verification_status: string;
  verification_notes?: string | null;
  verification_expires_at?: string | null;
  employment_status: string;
  employment_notes?: string | null;
  availability_status: string;
  capability_status?: string;
  capability_reason?: string | null;
  has_active_assignment?: boolean;
  account_restricted?: boolean;
  account_restriction_status?: "restricted" | "unrestricted" | "unknown";
  created_at: string;
  updated_at: string;
}

interface Candidate {
  id: string;
  first_name: string;
  last_name: string;
  email: string | null;
  phone: string | null;
  platform_role: string;
}

interface DriversResponse {
  drivers?: Driver[];
  capability_schema_available?: boolean;
  eligible_users?: Candidate[];
  error?: string;
}

interface WorkflowPermissions {
  can_manage?: boolean;
  can_verify?: boolean;
  error?: string;
}

interface Notice {
  type: "success" | "error";
  message: string;
}

type DriverAction =
  | "start_review"
  | "start_reverification"
  | "approve_verification"
  | "reject_verification"
  | "suspend_verification"
  | "revoke_verification"
  | "expire_verification"
  | "activate_employment"
  | "deactivate_employment"
  | "reactivate_employment"
  | "suspend_employment"
  | "reinstate_employment"
  | "terminate_employment"
  | "set_available"
  | "set_unavailable";

interface ActionDefinition {
  action: DriverAction;
  title: string;
  description: string;
  requiresReason: boolean;
  reasonLabel?: string;
}

const initialForm = {
  first_name: "",
  last_name: "",
  phone: "",
  driver_type: "" as "" | "driver" | "rider",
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
          normalized === "terminated" ||
          normalized === "revoked" ||
          normalized === "expired"
        ? "bg-red-50 text-red-700 ring-red-200"
        : normalized === "busy"
          ? "bg-blue-50 text-blue-700 ring-blue-200"
          : normalized === "inactive" || normalized === "none"
            ? "bg-slate-100 text-slate-700 ring-slate-300"
            : "bg-amber-50 text-amber-700 ring-amber-200";

  return (
    <span
      className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ring-1 ring-inset ${styles}`}
    >
      {formatStatus(value)}
    </span>
  );
}

export default function DriversManager() {
  const { getToken, isLoaded, isSignedIn } = useAuth();

  const [drivers, setDrivers] = useState<Driver[]>([]);
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [canManage, setCanManage] = useState(false);
  const [canVerify, setCanVerify] = useState(false);
  const [capabilitySchemaAvailable, setCapabilitySchemaAvailable] =
    useState<boolean | null>(null);

  const [search, setSearch] = useState("");
  const [selectedCandidate, setSelectedCandidate] = useState<Candidate | null>(
    null,
  );
  const [form, setForm] = useState(initialForm);

  const [loading, setLoading] = useState(true);
  const [searching, setSearching] = useState(false);
  const [saving, setSaving] = useState(false);
  const [actionSaving, setActionSaving] = useState(false);

  const [showForm, setShowForm] = useState(false);
  const [pendingAction, setPendingAction] = useState<{
    driver: Driver;
    definition: ActionDefinition;
  } | null>(null);
  const [actionReason, setActionReason] = useState("");

  const [notice, setNotice] = useState<Notice | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [currentTime, setCurrentTime] = useState<number | null>(null);

  useEffect(() => {
    const initialTimeout = window.setTimeout(() => {
      setCurrentTime(Date.now());
    }, 0);

    const interval = window.setInterval(() => {
      setCurrentTime(Date.now());
    }, 60_000);

    return () => {
      window.clearTimeout(initialTimeout);
      window.clearInterval(interval);
    };
  }, []);

  const loadDrivers = useCallback(async () => {
    if (!isLoaded || !isSignedIn) {
      setLoading(false);
      return;
    }

    setLoading(true);
    setCapabilitySchemaAvailable(null);

    try {
      const token = await getToken();

      if (!token) {
        throw new Error("Your session has expired. Please sign in again.");
      }

      const headers = {
        Authorization: `Bearer ${token}`,
      };

      const [driversResponse, permissionsResponse] = await Promise.all([
        fetch("/api/logistics/drivers", {
          method: "GET",
          headers,
          cache: "no-store",
        }),
        fetch("/api/logistics/drivers/status", {
          method: "GET",
          headers,
          cache: "no-store",
        }),
      ]);

      const [driversResult, permissionsResult] = await Promise.all([
        driversResponse.json() as Promise<DriversResponse>,
        permissionsResponse.json() as Promise<WorkflowPermissions>,
      ]);

      if (!driversResponse.ok) {
        throw new Error(
          driversResult.error || "Unable to load driver profiles.",
        );
      }

      if (!permissionsResponse.ok) {
        throw new Error(
          permissionsResult.error ||
            "Unable to retrieve driver workflow permissions.",
        );
      }

      setDrivers(driversResult.drivers ?? []);
      setCapabilitySchemaAvailable(
        driversResult.capability_schema_available === true,
      );
      setCanManage(permissionsResult.can_manage === true);
      setCanVerify(permissionsResult.can_verify === true);
    } catch (error) {
      setCapabilitySchemaAvailable(null);
      setNotice({
        type: "error",
        message:
          error instanceof Error
            ? error.message
            : "Unable to load driver profiles.",
      });
    } finally {
      setLoading(false);
    }
  }, [getToken, isLoaded, isSignedIn]);

  useEffect(() => {
    const timeout = window.setTimeout(() => {
      void loadDrivers();
    }, 0);

    return () => window.clearTimeout(timeout);
  }, [loadDrivers, refreshKey]);

  useEffect(() => {
    const query = search.trim();

    if (!canManage || query.length < 2) {
      return;
    }

    let cancelled = false;

    const timeout = window.setTimeout(async () => {
      setSearching(true);

      try {
        const token = await getToken();

        if (!token) {
          throw new Error("Your session has expired. Please sign in again.");
        }

        const response = await fetch(
          `/api/logistics/drivers?q=${encodeURIComponent(query)}`,
          {
            method: "GET",
            headers: {
              Authorization: `Bearer ${token}`,
            },
            cache: "no-store",
          },
        );

        const result = (await response.json()) as DriversResponse;

        if (!response.ok) {
          throw new Error(result.error || "Unable to search Spaazr accounts.");
        }

        if (!cancelled) {
          setCandidates(result.eligible_users ?? []);
        }
      } catch (error) {
        if (!cancelled) {
          setCandidates([]);
          setNotice({
            type: "error",
            message:
              error instanceof Error
                ? error.message
                : "Unable to search Spaazr accounts.",
          });
        }
      } finally {
        if (!cancelled) {
          setSearching(false);
        }
      }
    }, 350);

    return () => {
      cancelled = true;
      window.clearTimeout(timeout);
    };
  }, [canManage, getToken, search]);

  const statistics = useMemo(
    () => ({
      total: drivers.length,
      pending: drivers.filter(
        (driver) => driver.verification_status === "pending",
      ).length,
      verified: drivers.filter(
        (driver) => driver.verification_status === "verified",
      ).length,
      active: drivers.filter((driver) => driver.employment_status === "active")
        .length,
    }),
    [drivers],
  );

  function selectCandidate(candidate: Candidate) {
    setSelectedCandidate(candidate);
    setForm({
      first_name: candidate.first_name,
      last_name: candidate.last_name,
      phone: candidate.phone ?? "",
      driver_type: "",
    });
    setShowForm(true);
    setNotice(null);
  }

  function closeForm() {
    if (saving) return;

    setShowForm(false);
    setSelectedCandidate(null);
    setForm(initialForm);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!selectedCandidate || !canManage) return;

    setSaving(true);
    setNotice(null);

    try {
      const token = await getToken();

      if (!token) {
        throw new Error("Your session has expired. Please sign in again.");
      }

      const response = await fetch("/api/logistics/drivers", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          clerk_user_id: selectedCandidate.id,
          first_name: form.first_name.trim(),
          last_name: form.last_name.trim(),
          phone: form.phone.trim(),
          driver_type: form.driver_type,
        }),
      });

      const result = (await response.json()) as {
        success?: boolean;
        message?: string;
        error?: string;
      };

      if (!response.ok) {
        throw new Error(result.error || "Driver onboarding failed.");
      }

      setShowForm(false);
      setSelectedCandidate(null);
      setForm(initialForm);
      setSearch("");
      setCandidates([]);

      setNotice({
        type: "success",
        message: result.message || "Driver profile created successfully.",
      });

      setRefreshKey((current) => current + 1);
    } catch (error) {
      setNotice({
        type: "error",
        message:
          error instanceof Error
            ? error.message
            : "Unable to complete driver onboarding.",
      });
    } finally {
      setSaving(false);
    }
  }

  function openAction(driver: Driver, definition: ActionDefinition) {
    setPendingAction({ driver, definition });
    setActionReason("");
    setNotice(null);
  }

  function closeAction() {
    if (actionSaving) return;

    setPendingAction(null);
    setActionReason("");
  }

  async function submitAction(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!pendingAction) return;

    const { driver, definition } = pendingAction;
    const reason = actionReason.trim();

    if (definition.requiresReason && reason.length < 10) {
      setNotice({
        type: "error",
        message: "Please provide a reason of at least 10 characters.",
      });
      return;
    }

    setActionSaving(true);
    setNotice(null);

    try {
      const token = await getToken();

      if (!token) {
        throw new Error("Your session has expired. Please sign in again.");
      }

      const response = await fetch("/api/logistics/drivers/status", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          driver_id: driver.id,
          action: definition.action,
          reason: reason || null,
        }),
      });

      const result = (await response.json()) as {
        success?: boolean;
        message?: string;
        error?: string;
      };

      if (!response.ok) {
        throw new Error(result.error || "Unable to update driver status.");
      }

      setPendingAction(null);
      setActionReason("");

      setNotice({
        type: "success",
        message: result.message || "Driver status updated successfully.",
      });

      setRefreshKey((current) => current + 1);
    } catch (error) {
      setNotice({
        type: "error",
        message:
          error instanceof Error
            ? error.message
            : "Unable to update driver status.",
      });
    } finally {
      setActionSaving(false);
    }
  }

  function getDriverActions(driver: Driver): ActionDefinition[] {
    const actions: ActionDefinition[] = [];

    if (capabilitySchemaAvailable !== true) {
      return actions;
    }

    const isTerminated = driver.employment_status === "terminated";

    if (canVerify && !isTerminated) {
      if (
        ["pending", "rejected", "suspended", "expired"].includes(
          driver.verification_status,
        )
      ) {
        actions.push({
          action: "start_review",
          title:
            driver.verification_status === "pending"
              ? "Start verification review"
              : "Start re-verification review",
          description:
            "Move this driver into verification review. Availability remains off until all checks are approved.",
          requiresReason: false,
        });
      }

      if (driver.verification_status === "in_review") {
        actions.push(
          {
            action: "approve_verification",
            title: "Approve verification",
            description:
              "Confirm that the driver's verification checks have been completed successfully.",
            requiresReason: false,
          },
          {
            action: "reject_verification",
            title: "Reject verification",
            description:
              "Reject this driver's verification. Operational capability and availability will be restricted.",
            requiresReason: true,
            reasonLabel: "Rejection reason",
          },
        );
      }

      if (driver.verification_status === "verified") {
        actions.push(
          {
            action: "start_reverification",
            title: "Require re-verification",
            description:
              "Return this driver to verification review and suspend active operational capability until re-approved.",
            requiresReason: true,
            reasonLabel: "Re-verification reason",
          },
          {
            action: "suspend_verification",
            title: "Suspend verification",
            description:
              "Temporarily suspend this driver's verification and operational eligibility.",
            requiresReason: true,
            reasonLabel: "Suspension reason",
          },
          {
            action: "expire_verification",
            title: "Mark verification expired",
            description:
              "Mark the driver's verification documents as expired and remove dispatch eligibility.",
            requiresReason: true,
            reasonLabel: "Expiration reason",
          },
          {
            action: "revoke_verification",
            title: "Revoke verification",
            description:
              "Revoke this driver's verified status and restrict operational access.",
            requiresReason: true,
            reasonLabel: "Revocation reason",
          },
        );
      }
    }

    if (canManage) {
      const verificationExpired =
        currentTime === null ||
        (Boolean(driver.verification_expires_at) &&
          new Date(driver.verification_expires_at as string).getTime() <=
            currentTime);
      const verificationValid =
        driver.verification_status === "verified" && !verificationExpired;
      const capabilityNotRevoked = driver.capability_status !== "revoked";

      if (
        verificationValid &&
        capabilityNotRevoked &&
        driver.employment_status === "pending"
      ) {
        actions.push({
          action: "activate_employment",
          title: "Activate employment",
          description:
            "Approve this driver's employment and ensure operational capability. Availability remains off until enabled.",
          requiresReason: false,
        });
      }

      if (
        verificationValid &&
        capabilityNotRevoked &&
        driver.employment_status === "inactive"
      ) {
        actions.push({
          action: "reactivate_employment",
          title: "Reactivate employment",
          description:
            "Restore this deactivated driver to active employment after review.",
          requiresReason: true,
          reasonLabel: "Reactivation reason",
        });
      }

      if (
        verificationValid &&
        capabilityNotRevoked &&
        driver.employment_status === "suspended"
      ) {
        actions.push({
          action: "reinstate_employment",
          title: "Reinstate employment",
          description:
            "Reinstate this suspended driver to active employment after authorized review.",
          requiresReason: true,
          reasonLabel: "Reinstatement reason",
        });
      }

      if (driver.employment_status === "active") {
        actions.push(
          {
            action: "deactivate_employment",
            title: "Deactivate employment",
            description:
              "Set this driver's employment to inactive and suspend operational eligibility until reactivated.",
            requiresReason: true,
            reasonLabel: "Deactivation reason",
          },
          {
            action: "suspend_employment",
            title: "Suspend employment",
            description:
              "Suspend this driver's employment and restrict operational capability and availability.",
            requiresReason: true,
            reasonLabel: "Suspension reason",
          },
          {
            action: "terminate_employment",
            title: "Terminate employment",
            description:
              "Terminate this driver's employment and permanently revoke their driver/rider capability.",
            requiresReason: true,
            reasonLabel: "Termination reason",
          },
        );
      }

      if (["inactive", "suspended", "pending"].includes(driver.employment_status)) {
        actions.push({
          action: "terminate_employment",
          title: "Terminate employment",
          description:
            "Terminate this driver's employment permanently and revoke their driver/rider capability.",
          requiresReason: true,
          reasonLabel: "Termination reason",
        });
      }

      const capabilityActive = driver.capability_status === "active";
      const eligible =
        verificationValid &&
        driver.employment_status === "active" &&
        capabilityActive &&
        driver.account_restriction_status === "unrestricted";

      if (
        driver.availability_status === "available" &&
        !driver.has_active_assignment
      ) {
        actions.push({
          action: "set_unavailable",
          title: "Make unavailable",
          description:
            "Prevent this driver from receiving new dispatch assignments.",
          requiresReason: false,
        });
      } else if (
        eligible &&
        ["unavailable", "offline"].includes(driver.availability_status) &&
        !driver.has_active_assignment
      ) {
        actions.push({
          action: "set_available",
          title: "Make available",
          description:
            "Allow this verified, actively employed driver to be considered for dispatch assignments.",
          requiresReason: false,
        });
      }
    }

    return actions;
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
        Please sign in to access driver management.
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
            Driver Management
          </h1>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-500">
            Review driver verification, approve employment and manage
            operational availability.
          </p>
        </div>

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

      {!loading && capabilitySchemaAvailable !== true && (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900"
        >
          <AlertCircle className="mt-0.5 h-5 w-5 shrink-0" />
          <div>
            <p className="font-semibold">
              Driver lifecycle controls are temporarily unavailable
            </p>
            <p className="mt-1 leading-6">
              {capabilitySchemaAvailable === false
                ? "The Stage 4 logistics capability database migration has not been applied. Driver profiles can be viewed, but verification, employment and availability changes are disabled."
                : "The system could not confirm that the required logistics capability infrastructure is ready. Controls remain disabled until readiness can be verified."}
            </p>
          </div>
        </div>
      )}

      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-2xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between">
            <p className="text-sm font-medium text-slate-500">Total drivers</p>
            <Users className="h-5 w-5 text-slate-400" />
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
              Verified drivers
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
              Active employment
            </p>
            <Truck className="h-5 w-5 text-shop-light-green" />
          </div>
          <p className="mt-3 text-3xl font-bold text-slate-900">
            {statistics.active}
          </p>
        </div>
      </section>

      {canManage && (
        <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6">
          <div className="flex items-start gap-3">
            <div className="rounded-xl bg-orange-50 p-2.5 text-shop-orange">
              <UserPlus className="h-5 w-5" />
            </div>
            <div>
              <h2 className="font-semibold text-slate-900">
                Onboard an existing Spaazr account
              </h2>
              <p className="mt-1 text-sm leading-6 text-slate-500">
                Search by name, email address, or phone number. Only existing
                Spaazr accounts can be onboarded as drivers.
              </p>
            </div>
          </div>

          <div className="relative mt-5">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <Input
              value={search}
              onChange={(event) => {
                const value = event.target.value;
                setSearch(value);

                if (value.trim().length < 2) {
                  setCandidates([]);
                  setSearching(false);
                }
              }}
              placeholder="Search Spaazr accounts..."
              className="pl-10"
              maxLength={100}
            />
            {searching && (
              <LoaderCircle className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-slate-400" />
            )}
          </div>

          {search.trim().length < 2 ? (
            <p className="mt-3 text-xs text-slate-400">
              Enter at least two characters to search.
            </p>
          ) : (
            <div className="mt-4 space-y-2">
              {searching ? (
                <p className="py-4 text-center text-sm text-slate-500">
                  Searching Spaazr accounts...
                </p>
              ) : candidates.length > 0 ? (
                candidates.map((candidate) => (
                  <div
                    key={candidate.id}
                    className="flex flex-col justify-between gap-3 rounded-xl border border-slate-200 p-4 sm:flex-row sm:items-center"
                  >
                    <div className="min-w-0">
                      <p className="font-semibold text-slate-900">
                        {[candidate.first_name, candidate.last_name]
                          .filter(Boolean)
                          .join(" ") || "Spaazr user"}
                      </p>
                      <p className="mt-1 break-all text-sm text-slate-500">
                        {candidate.email ||
                          candidate.phone ||
                          "No contact details"}
                      </p>
                      <p className="mt-1 text-xs text-slate-400">
                        Account role: {formatStatus(candidate.platform_role)}
                      </p>
                    </div>

                    <Button
                      type="button"
                      size="sm"
                      onClick={() => selectCandidate(candidate)}
                      className="shrink-0 gap-2 bg-shop-dark-green hover:bg-shop-light-green"
                    >
                      <UserPlus className="h-4 w-4" />
                      Onboard
                    </Button>
                  </div>
                ))
              ) : (
                <p className="rounded-xl border border-dashed border-slate-200 px-4 py-6 text-center text-sm text-slate-500">
                  No eligible accounts found for this search.
                </p>
              )}
            </div>
          )}
        </section>
      )}

      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
        <div className="border-b border-slate-200 px-5 py-4 sm:px-6">
          <h2 className="font-semibold text-slate-900">Registered drivers</h2>
          <p className="mt-1 text-sm text-slate-500">
            Verification, employment and dispatch availability are managed
            independently.
          </p>
        </div>

        {loading ? (
          <div className="flex items-center justify-center gap-2 py-12 text-sm text-slate-500">
            <LoaderCircle className="h-5 w-5 animate-spin" />
            Loading driver profiles...
          </div>
        ) : drivers.length === 0 ? (
          <div className="px-5 py-12 text-center">
            <Truck className="mx-auto h-9 w-9 text-slate-300" />
            <p className="mt-3 font-medium text-slate-700">
              No drivers onboarded yet
            </p>
            <p className="mt-1 text-sm text-slate-500">
              {canManage
                ? "Search for an existing Spaazr account above to create the first driver profile."
                : "There are no driver profiles to review yet."}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-262.5 text-left text-sm">
              <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-5 py-3 font-semibold">Driver</th>
                  <th className="px-5 py-3 font-semibold">Phone</th>
                  <th className="px-5 py-3 font-semibold">Classification</th>
                  <th className="px-5 py-3 font-semibold">Verification</th>
                  <th className="px-5 py-3 font-semibold">Employment</th>
                  <th className="px-5 py-3 font-semibold">Capability</th>
                  <th className="px-5 py-3 font-semibold">Availability</th>
                  <th className="px-5 py-3 font-semibold">Date onboarded</th>
                  <th className="px-5 py-3 font-semibold">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {drivers.map((driver) => {
                  const actions = getDriverActions(driver);

                  return (
                    <tr key={driver.id} className="hover:bg-slate-50/70">
                      <td className="px-5 py-4">
                        <p className="font-semibold text-slate-900">
                          {driver.first_name} {driver.last_name}
                        </p>
                        <p className="mt-1 text-xs text-slate-400">
                          {driver.clerk_user_id}
                        </p>
                        {driver.account_restriction_status === "restricted" && (
                          <p className="mt-1 text-xs font-medium text-red-600">
                            Platform account banned/locked
                          </p>
                        )}
                        {driver.account_restriction_status === "unknown" && (
                          <p className="mt-1 text-xs font-medium text-amber-700">
                            Platform account status could not be verified
                          </p>
                        )}
                      </td>
                      <td className="px-5 py-4 text-slate-600">
                        {driver.phone || "—"}
                      </td>
                      <td className="px-5 py-4 text-slate-600">
                        {driver.driver_type === "driver"
                          ? "Driver"
                          : "Dispatch rider"}
                      </td>
                      <td className="px-5 py-4">
                        <StatusBadge value={driver.verification_status} />
                      </td>
                      <td className="px-5 py-4">
                        <StatusBadge value={driver.employment_status} />
                      </td>
                      <td className="px-5 py-4">
                        <StatusBadge value={driver.capability_status ?? "none"} />
                      </td>
                      <td className="px-5 py-4">
                        <div className="flex flex-col items-start gap-1">
                          <StatusBadge value={driver.availability_status} />
                          {driver.has_active_assignment && (
                            <span className="text-xs font-medium text-blue-700">
                              Active assignment
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-5 py-4 text-slate-500">
                        {new Date(driver.created_at).toLocaleDateString()}
                      </td>
                      <td className="px-5 py-4">
                        {actions.length > 0 ? (
                          <div className="flex min-w-48 flex-col items-start gap-2">
                            {actions.map((definition) => (
                              <Button
                                key={definition.action}
                                type="button"
                                size="sm"
                                variant="outline"
                                onClick={() => openAction(driver, definition)}
                                className="h-auto min-h-8 whitespace-normal text-left"
                              >
                                {definition.title}
                              </Button>
                            ))}
                          </div>
                        ) : (
                          <span className="text-xs text-slate-400">
                            No available actions
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {showForm && selectedCandidate && (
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
            aria-labelledby="driver-onboarding-title"
            className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-xl"
          >
            <h2
              id="driver-onboarding-title"
              className="text-lg font-bold text-slate-900"
            >
              Create driver profile
            </h2>
            <p className="mt-1 text-sm leading-6 text-slate-500">
              This links the selected existing Spaazr account to Logistics.
              Verification and employment approval remain pending.
            </p>

            <div className="mt-4 rounded-xl bg-slate-50 p-3">
              <p className="text-sm font-semibold text-slate-800">
                {selectedCandidate.email || selectedCandidate.id}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Existing account ·{" "}
                {formatStatus(selectedCandidate.platform_role)}
              </p>
            </div>

            <form onSubmit={handleSubmit} className="mt-5 space-y-4">
              <div>
                <label
                  htmlFor="driver-type"
                  className="mb-1.5 block text-sm font-medium text-slate-700"
                >
                  Logistics classification
                </label>
                <select
                  id="driver-type"
                  value={form.driver_type}
                  onChange={(event) =>
                    setForm((current) => ({
                      ...current,
                      driver_type: event.target.value as
                        "" | "driver" | "rider",
                    }))
                  }
                  required
                  className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm shadow-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <option value="">Select classification</option>
                  <option value="driver">
                    Driver — car, van, truck or other approved non-motorcycle
                    vehicle
                  </option>
                  <option value="rider">Dispatch rider — motorcycle</option>
                </select>
                <p className="mt-1 text-xs text-slate-500">
                  Choose the operational vehicle category. This cannot be
                  inferred from the account.
                </p>
              </div>
              <div>
                <label
                  htmlFor="driver-first-name"
                  className="mb-1.5 block text-sm font-medium text-slate-700"
                >
                  First name
                </label>
                <Input
                  id="driver-first-name"
                  value={form.first_name}
                  onChange={(event) =>
                    setForm((current) => ({
                      ...current,
                      first_name: event.target.value,
                    }))
                  }
                  required
                  minLength={1}
                  maxLength={100}
                />
              </div>

              <div>
                <label
                  htmlFor="driver-last-name"
                  className="mb-1.5 block text-sm font-medium text-slate-700"
                >
                  Last name
                </label>
                <Input
                  id="driver-last-name"
                  value={form.last_name}
                  onChange={(event) =>
                    setForm((current) => ({
                      ...current,
                      last_name: event.target.value,
                    }))
                  }
                  required
                  minLength={1}
                  maxLength={100}
                />
              </div>

              <div>
                <label
                  htmlFor="driver-phone"
                  className="mb-1.5 block text-sm font-medium text-slate-700"
                >
                  Phone number
                </label>
                <Input
                  id="driver-phone"
                  type="tel"
                  value={form.phone}
                  onChange={(event) =>
                    setForm((current) => ({
                      ...current,
                      phone: event.target.value,
                    }))
                  }
                  maxLength={25}
                  placeholder="+234..."
                />
              </div>

              <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs leading-5 text-amber-800">
                Creating this profile does not approve the driver, activate
                employment, or make the driver available for dispatch.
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
                    saving ||
                    !form.first_name.trim() ||
                    !form.last_name.trim() ||
                    !form.driver_type
                  }
                  className="gap-2 bg-shop-dark-green hover:bg-shop-light-green"
                >
                  {saving && <LoaderCircle className="h-4 w-4 animate-spin" />}
                  Create driver profile
                </Button>
              </div>
            </form>
          </section>
        </div>
      )}

      {pendingAction && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-slate-950/50 p-4"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) closeAction();
          }}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="driver-action-title"
            className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-xl"
          >
            <h2
              id="driver-action-title"
              className="text-lg font-bold text-slate-900"
            >
              {pendingAction.definition.title}
            </h2>

            <p className="mt-2 text-sm leading-6 text-slate-600">
              {pendingAction.definition.description}
            </p>

            <div className="mt-4 rounded-xl bg-slate-50 p-3">
              <p className="text-sm font-semibold text-slate-900">
                {pendingAction.driver.first_name}{" "}
                {pendingAction.driver.last_name}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Verification:{" "}
                {formatStatus(pendingAction.driver.verification_status)}
                {" · "}
                Employment:{" "}
                {formatStatus(pendingAction.driver.employment_status)}
                {" · "}
                Availability:{" "}
                {formatStatus(pendingAction.driver.availability_status)}
              </p>
            </div>

            <form onSubmit={submitAction} className="mt-5 space-y-4">
              <div>
                <label
                  htmlFor="driver-action-reason"
                  className="mb-1.5 block text-sm font-medium text-slate-700"
                >
                  {pendingAction.definition.reasonLabel || "Notes (optional)"}
                  {pendingAction.definition.requiresReason ? (
                    <span className="ml-1 text-red-600">*</span>
                  ) : null}
                </label>

                <textarea
                  id="driver-action-reason"
                  value={actionReason}
                  onChange={(event) => setActionReason(event.target.value)}
                  rows={4}
                  maxLength={1000}
                  required={pendingAction.definition.requiresReason}
                  placeholder={
                    pendingAction.definition.requiresReason
                      ? "Provide a reason of at least 10 characters..."
                      : "Add an optional note..."
                  }
                  className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm outline-none transition focus:border-shop-light-green focus:ring-2 focus:ring-shop-light-green/20"
                />

                <p className="mt-1 text-xs text-slate-400">
                  {actionReason.length}/1000 characters
                  {pendingAction.definition.requiresReason
                    ? " · Minimum 10 characters"
                    : ""}
                </p>
              </div>

              <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
                <Button
                  type="button"
                  variant="outline"
                  onClick={closeAction}
                  disabled={actionSaving}
                >
                  Cancel
                </Button>

                <Button
                  type="submit"
                  disabled={
                    actionSaving ||
                    (pendingAction.definition.requiresReason &&
                      actionReason.trim().length < 10)
                  }
                  className="gap-2 bg-shop-dark-green hover:bg-shop-light-green"
                >
                  {actionSaving && (
                    <LoaderCircle className="h-4 w-4 animate-spin" />
                  )}
                  Confirm action
                </Button>
              </div>
            </form>
          </section>
        </div>
      )}
    </div>
  );
}
