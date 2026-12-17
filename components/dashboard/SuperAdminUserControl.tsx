"use client";

import React, { useState, useTransition } from "react";
import {
  Shield,
  Ban,
  Lock,
  Unlock,
  CheckCircle2,
  AlertTriangle,
  LogOut,
  Save,
  Clock,
  UserCheck,
  Flag,
  Truck,
  Store,
} from "lucide-react";

import type { ClerkUserData, Role, LogisticsRole } from "@/lib/roles";

import {
  updateUserRoleAction,
  updateUserLogisticsRolesAction,
  updateUserVendorCapabilityAction,
  updateUserDriverCapabilityAction,
  toggleUserSuspensionAction,
  toggleUserLockAction,
  updateUserProfileInfoAction,
  updateUserVerificationAction,
  toggleUserFlagAction,
  revokeUserSessionsAction,
} from "@/actions/superAdminUserActions";

import StatusBadge from "./StatusBadge";

interface SuperAdminUserControlProps {
  user: ClerkUserData;
  activeSessionsCount: number;
  vendorCapabilityStatus?: "active" | "suspended" | "revoked" | "none";
}

const logisticsRoleOptions: {
  value: LogisticsRole;
  label: string;
  description: string;
}[] = [
  {
    value: "logistics_support",
    label: "Logistics Support",
    description: "Handles delivery enquiries and operational support.",
  },
  {
    value: "logistics_dispatcher",
    label: "Logistics Dispatcher",
    description: "Coordinates dispatch operations and driver assignments.",
  },
  {
    value: "logistics_manager",
    label: "Logistics Manager",
    description:
      "Oversees Logistics operations, drivers, vehicles and configuration.",
  },
];

export default function SuperAdminUserControl({
  user,
  activeSessionsCount,
  vendorCapabilityStatus = "none",
}: SuperAdminUserControlProps) {
  const [isPending, startTransition] = useTransition();
  const [vendorCapStatus, setVendorCapStatus] = useState(
    vendorCapabilityStatus,
  );
  const [vendorCapReason, setVendorCapReason] = useState("");
  const capabilityRecords = user.operationalCapabilityRecords || [];
  const [capabilityReasons, setCapabilityReasons] = useState({
    driver:
      capabilityRecords.find((record) => record.capability === "driver")
        ?.statusReason || null,
    rider:
      capabilityRecords.find((record) => record.capability === "rider")
        ?.statusReason || null,
  });
  const getCapabilityStatus = (capability: "driver" | "rider") =>
    capabilityRecords.find((record) => record.capability === capability)
      ?.status || "none";
  const [driverCapStatus, setDriverCapStatus] = useState<
    "active" | "suspended" | "revoked" | "none"
  >(getCapabilityStatus("driver"));
  const [riderCapStatus, setRiderCapStatus] = useState<
    "active" | "suspended" | "revoked" | "none"
  >(getCapabilityStatus("rider"));
  const [driverCapReason, setDriverCapReason] = useState("");
  const [riderCapReason, setRiderCapReason] = useState("");

  const [feedback, setFeedback] = useState<{
    type: "success" | "error";
    message: string;
  } | null>(null);

  // Platform role state
  const [selectedRole, setSelectedRole] = useState<Role>(user.role);

  // Logistics operational role state
  const initialLogisticsRoles = Array.from(new Set(user.logisticsRoles || []));

  const [selectedLogisticsRoles, setSelectedLogisticsRoles] = useState<
    LogisticsRole[]
  >(initialLogisticsRoles);

  const [savedLogisticsRoles, setSavedLogisticsRoles] = useState<
    LogisticsRole[]
  >(initialLogisticsRoles);

  // Account profile state
  const [firstName, setFirstName] = useState(user.firstName || "");
  const [lastName, setLastName] = useState(user.lastName || "");
  const [username, setUsername] = useState(user.username || "");

  // Verification and compliance state
  const [verificationStatus, setVerificationStatus] = useState<
    "verified" | "pending" | "unverified"
  >(user.verificationStatus);

  const [flagReason, setFlagReason] = useState(user.flagReason || "");

  const [suspendReason, setSuspendReason] = useState("");

  const clearFeedbackAfterDelay = () => {
    setTimeout(() => setFeedback(null), 4000);
  };

  // Platform role assignment
  const handleRoleChange = () => {
    startTransition(async () => {
      try {
        const res = await updateUserRoleAction(user.id, selectedRole);

        setFeedback({
          type: "success",
          message: res.message,
        });

        clearFeedbackAfterDelay();
      } catch (err) {
        setFeedback({
          type: "error",
          message: err instanceof Error ? err.message : "Failed to update role",
        });
      }
    });
  };

  // Logistics operational role selection
  const handleLogisticsRoleToggle = (role: LogisticsRole) => {
    setSelectedLogisticsRoles((current) =>
      current.includes(role)
        ? current.filter((item) => item !== role)
        : [...current, role],
    );
  };

  // Save Logistics operational roles
  const handleLogisticsRolesSave = () => {
    startTransition(async () => {
      try {
        const rolesToSave = [...selectedLogisticsRoles];

        const res = await updateUserLogisticsRolesAction(user.id, rolesToSave);

        setSavedLogisticsRoles(rolesToSave);

        setFeedback({
          type: "success",
          message: res.message,
        });

        clearFeedbackAfterDelay();
      } catch (err) {
        setFeedback({
          type: "error",
          message:
            err instanceof Error
              ? err.message
              : "Failed to update Logistics roles",
        });
      }
    });
  };

  // Independent vendor operational capability update
  const handleVendorCapabilityChange = (
    nextStatus: "active" | "suspended" | "revoked",
  ) => {
    startTransition(async () => {
      try {
        const res = await updateUserVendorCapabilityAction(
          user.id,
          nextStatus,
          vendorCapReason,
        );
        setVendorCapStatus(nextStatus);
        setVendorCapReason("");
        setFeedback({ type: "success", message: res.message });
        clearFeedbackAfterDelay();
      } catch (err) {
        setFeedback({
          type: "error",
          message:
            err instanceof Error
              ? err.message
              : "Failed to update vendor capability",
        });
      }
    });
  };

  // Independent driver/rider operational capability updates
  const handleDriverCapabilityChange = (
    capability: "driver" | "rider",
    nextStatus: "active" | "suspended" | "revoked",
  ) => {
    const reason = capability === "driver" ? driverCapReason : riderCapReason;

    startTransition(async () => {
      try {
        const res = await updateUserDriverCapabilityAction(
          user.id,
          capability,
          nextStatus,
          reason,
        );

        const savedReason =
          reason.trim() ||
          `Explicit ${capability} capability update by Super Admin`;
        setCapabilityReasons((current) => ({
          ...current,
          [capability]: savedReason,
        }));

        if (capability === "driver") {
          setDriverCapStatus(nextStatus);
          setDriverCapReason("");
        } else {
          setRiderCapStatus(nextStatus);
          setRiderCapReason("");
        }

        setFeedback({ type: "success", message: res.message });
        clearFeedbackAfterDelay();
      } catch (err) {
        setFeedback({
          type: "error",
          message:
            err instanceof Error
              ? err.message
              : `Failed to update ${capability} capability`,
        });
      }
    });
  };

  // Account suspension
  const handleToggleSuspension = (suspend: boolean) => {
    startTransition(async () => {
      try {
        const res = await toggleUserSuspensionAction(
          user.id,
          suspend,
          suspendReason,
        );

        setFeedback({
          type: "success",
          message: res.message,
        });

        setSuspendReason("");
        clearFeedbackAfterDelay();
      } catch (err) {
        setFeedback({
          type: "error",
          message:
            err instanceof Error ? err.message : "Suspension toggle failed",
        });
      }
    });
  };

  // Account lock
  const handleToggleLock = (lock: boolean) => {
    startTransition(async () => {
      try {
        const res = await toggleUserLockAction(user.id, lock);

        setFeedback({
          type: "success",
          message: res.message,
        });

        clearFeedbackAfterDelay();
      } catch (err) {
        setFeedback({
          type: "error",
          message: err instanceof Error ? err.message : "Lock toggle failed",
        });
      }
    });
  };

  // Profile information
  const handleUpdateProfile = (e: React.FormEvent) => {
    e.preventDefault();

    startTransition(async () => {
      try {
        const res = await updateUserProfileInfoAction(user.id, {
          firstName,
          lastName,
          username,
        });

        setFeedback({
          type: "success",
          message: res.message,
        });

        clearFeedbackAfterDelay();
      } catch (err) {
        setFeedback({
          type: "error",
          message: err instanceof Error ? err.message : "Profile update failed",
        });
      }
    });
  };

  // Verification status
  const handleVerificationChange = (
    newStatus: "verified" | "pending" | "unverified",
  ) => {
    setVerificationStatus(newStatus);

    startTransition(async () => {
      try {
        const res = await updateUserVerificationAction(user.id, newStatus);

        setFeedback({
          type: "success",
          message: res.message,
        });

        clearFeedbackAfterDelay();
      } catch (err) {
        setVerificationStatus(user.verificationStatus);

        setFeedback({
          type: "error",
          message:
            err instanceof Error ? err.message : "Verification update failed",
        });
      }
    });
  };

  // Account compliance flag
  const handleToggleFlag = (flagged: boolean) => {
    startTransition(async () => {
      try {
        const res = await toggleUserFlagAction(user.id, flagged, flagReason);

        setFeedback({
          type: "success",
          message: res.message,
        });

        if (!flagged) {
          setFlagReason("");
        }

        clearFeedbackAfterDelay();
      } catch (err) {
        setFeedback({
          type: "error",
          message:
            err instanceof Error ? err.message : "Account flag update failed",
        });
      }
    });
  };

  // Revoke active sessions
  const handleRevokeSessions = () => {
    startTransition(async () => {
      try {
        const res = await revokeUserSessionsAction(user.id);

        setFeedback({
          type: "success",
          message: res.message,
        });

        clearFeedbackAfterDelay();
      } catch (err) {
        setFeedback({
          type: "error",
          message:
            err instanceof Error ? err.message : "Session revocation failed",
        });
      }
    });
  };

  const logisticsRolesChanged =
    selectedLogisticsRoles.length !== savedLogisticsRoles.length ||
    !selectedLogisticsRoles.every((role) => savedLogisticsRoles.includes(role));

  return (
    <div className="space-y-6">
      {/* Action Notification Alert */}
      {feedback && (
        <div
          className={`flex items-center justify-between rounded-xl border p-4 text-xs font-semibold ${
            feedback.type === "success"
              ? "border-emerald-200 bg-emerald-50 text-emerald-800"
              : "border-rose-200 bg-rose-50 text-rose-800"
          }`}
          role="alert"
        >
          <span>{feedback.message}</span>

          <button
            type="button"
            onClick={() => setFeedback(null)}
            aria-label="Dismiss notification"
            className="text-slate-400 hover:text-slate-700"
          >
            ✕
          </button>
        </div>
      )}

      {/* Control Panels */}
      <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
        {/* Panel 1: Platform Authority Role */}
        <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
          <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
            <Shield className="h-4 w-4 text-purple-600" />

            <h4 className="text-sm font-bold text-slate-900">
              Authority Role Delegation
            </h4>
          </div>

          <p className="text-xs text-slate-500">
            Assign the platform authority tier for this account. Backend guards
            enforce these permissions on every request.
          </p>

          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-slate-600">
                Current Role:
              </span>

              <StatusBadge status={user.role} />
            </div>

            <div className="flex gap-2">
              <select
                value={selectedRole}
                onChange={(e) => setSelectedRole(e.target.value as Role)}
                disabled={isPending}
                className="flex-1 rounded-xl border border-slate-300 px-3 py-2 text-xs font-medium focus:border-purple-500 focus:outline-hidden disabled:opacity-50"
              >
                <option value="customer">Customer (Level 1 - Buyer)</option>

                <option value="vendor">Vendor (Level 2 - Merchant)</option>

                <option value="product_manager">
                  Product Manager (Level 3 - Catalog)
                </option>

                <option value="admin">Admin (Level 4 - Operations)</option>

                <option value="super_admin">
                  Super Admin (Level 5 - Platform Owner)
                </option>
              </select>

              <button
                type="button"
                onClick={handleRoleChange}
                disabled={isPending || selectedRole === user.role}
                className="inline-flex items-center gap-1.5 rounded-xl bg-purple-700 px-4 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-purple-800 disabled:opacity-50"
              >
                <UserCheck className="h-3.5 w-3.5" />

                {isPending ? "Applying..." : "Assign Role"}
              </button>
            </div>
          </div>
        </div>

        {/* Panel 2: Logistics Operational Roles */}
        <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
          <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
            <Truck className="h-4 w-4 text-orange-600" />

            <h4 className="text-sm font-bold text-slate-900">
              Logistics Operational Roles
            </h4>
          </div>

          <p className="text-xs text-slate-500">
            Assign operational responsibilities independently of the user&apos;s
            primary Spaazr platform role. A user can hold multiple Logistics
            roles.
          </p>

          <div className="space-y-3">
            {logisticsRoleOptions.map((item) => {
              const checked = selectedLogisticsRoles.includes(item.value);

              return (
                <label
                  key={item.value}
                  className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3 transition ${
                    checked
                      ? "border-orange-300 bg-orange-50/60"
                      : "border-slate-200 hover:bg-slate-50"
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => handleLogisticsRoleToggle(item.value)}
                    disabled={isPending}
                    className="mt-0.5 h-4 w-4 accent-orange-600"
                  />

                  <span className="min-w-0 flex-1">
                    <span className="block text-xs font-bold text-slate-800">
                      {item.label}
                    </span>

                    <span className="mt-1 block text-[11px] leading-relaxed text-slate-500">
                      {item.description}
                    </span>
                  </span>
                </label>
              );
            })}
          </div>

          <div className="flex items-center justify-between border-t border-slate-100 pt-3">
            <span className="text-xs text-slate-500">
              {selectedLogisticsRoles.length} role
              {selectedLogisticsRoles.length === 1 ? "" : "s"} selected
            </span>

            <button
              type="button"
              onClick={handleLogisticsRolesSave}
              disabled={isPending || !logisticsRolesChanged}
              className="inline-flex items-center gap-1.5 rounded-xl bg-orange-600 px-4 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-orange-700 disabled:opacity-50"
            >
              <Save className="h-3.5 w-3.5" />

              {isPending ? "Saving..." : "Save Logistics Roles"}
            </button>
          </div>

          <div className="rounded-lg border border-amber-200 bg-amber-50 p-3">
            <div className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-700" />

              <p className="text-[11px] leading-relaxed text-amber-800">
                Saving changes revokes the user&apos active sessions. They must
                sign in again. Assigning a driver role does not automatically
                verify a driver or authorize access to shipments.
              </p>
            </div>
          </div>
        </div>

        {/* Panel 3: Account Status & Access Enforcement */}
        <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
          <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
            <Ban className="h-4 w-4 text-rose-600" />

            <h4 className="text-sm font-bold text-slate-900">
              Access Restriction & Suspension
            </h4>
          </div>

          <p className="text-xs text-slate-500">
            Enforce account suspensions and lockouts directly at the identity
            level.
          </p>

          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-slate-600">
                Access State:
              </span>

              <div className="flex gap-1.5">
                {user.banned ? (
                  <span className="rounded-full border border-rose-200 bg-rose-50 px-2.5 py-0.5 text-[10px] font-bold text-rose-700">
                    Suspended (Banned)
                  </span>
                ) : user.locked ? (
                  <span className="rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-[10px] font-bold text-amber-700">
                    Locked
                  </span>
                ) : (
                  <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[10px] font-bold text-emerald-700">
                    Active & Permitted
                  </span>
                )}
              </div>
            </div>

            <div className="flex flex-wrap gap-2 pt-1">
              {user.banned ? (
                <button
                  type="button"
                  onClick={() => handleToggleSuspension(false)}
                  disabled={isPending}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-emerald-700 disabled:opacity-50"
                >
                  <Unlock className="h-3.5 w-3.5" />
                  Reactivate Account
                </button>
              ) : (
                <div className="flex flex-1 gap-2">
                  <input
                    type="text"
                    placeholder="Suspension reason (optional)"
                    value={suspendReason}
                    onChange={(e) => setSuspendReason(e.target.value)}
                    className="flex-1 rounded-xl border border-slate-300 px-3 py-1.5 text-xs focus:border-rose-500 focus:outline-hidden"
                  />

                  <button
                    type="button"
                    onClick={() => handleToggleSuspension(true)}
                    disabled={isPending}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-rose-600 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-rose-700 disabled:opacity-50"
                  >
                    <Ban className="h-3.5 w-3.5" />
                    Suspend
                  </button>
                </div>
              )}

              {user.locked ? (
                <button
                  type="button"
                  onClick={() => handleToggleLock(false)}
                  disabled={isPending}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
                >
                  <Unlock className="h-3.5 w-3.5" />
                  Unlock
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => handleToggleLock(true)}
                  disabled={isPending}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
                >
                  <Lock className="h-3.5 w-3.5" />
                  Lock
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Panel 4: Verification & Compliance Flags */}
        <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
          <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
            <CheckCircle2 className="h-4 w-4 text-emerald-600" />

            <h4 className="text-sm font-bold text-slate-900">
              Verification & Compliance Flags
            </h4>
          </div>

          <div className="space-y-4">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-600">
                Verification Status:
              </label>

              <div className="flex gap-2">
                {(["verified", "pending", "unverified"] as const).map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => handleVerificationChange(st)}
                    disabled={isPending}
                    className={`flex-1 rounded-xl border py-1.5 text-xs font-semibold capitalize transition ${
                      verificationStatus === st
                        ? "border-slate-900 bg-slate-900 text-white shadow-xs"
                        : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                    }`}
                  >
                    {st}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2 border-t border-slate-100 pt-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-600">
                  Security / Policy Flag:
                </span>

                {user.flagged ? (
                  <span className="rounded-full bg-rose-100 px-2 py-0.5 text-[10px] font-bold text-rose-800">
                    Flagged for Review
                  </span>
                ) : (
                  <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-600">
                    Clean Status
                  </span>
                )}
              </div>

              {user.flagged ? (
                <div className="space-y-2">
                  {user.flagReason && (
                    <p className="rounded-lg border border-rose-100 bg-rose-50 p-2.5 text-xs text-rose-700">
                      Reason: {user.flagReason}
                    </p>
                  )}

                  <button
                    type="button"
                    onClick={() => handleToggleFlag(false)}
                    disabled={isPending}
                    className="inline-flex items-center gap-1 text-xs font-bold text-emerald-700 hover:underline disabled:opacity-50"
                  >
                    Clear Account Flag
                  </button>
                </div>
              ) : (
                <div className="flex gap-2 pt-1">
                  <input
                    type="text"
                    placeholder="Report reason (e.g. fraudulent activity)"
                    value={flagReason}
                    onChange={(e) => setFlagReason(e.target.value)}
                    className="flex-1 rounded-xl border border-slate-300 px-3 py-1.5 text-xs focus:border-rose-500 focus:outline-hidden"
                  />

                  <button
                    type="button"
                    onClick={() => handleToggleFlag(true)}
                    disabled={isPending}
                    className="inline-flex items-center gap-1 rounded-xl bg-slate-800 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-slate-900 disabled:opacity-50"
                  >
                    <Flag className="h-3 w-3" />
                    Flag
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Panel 5: Active Sessions & Immediate Revocation */}
        <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
          <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
            <LogOut className="h-4 w-4 text-teal-600" />

            <h4 className="text-sm font-bold text-slate-900">
              Session Security & Access Revocation
            </h4>
          </div>

          <p className="text-xs text-slate-500">
            View active browser and device sessions. When an account is
            suspected of compromise, revoke all sessions to force sign-out.
          </p>

          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-slate-600">
                Active Live Sessions:
              </span>

              <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-bold text-slate-800">
                <Clock className="h-3 w-3 text-slate-500" />
                {activeSessionsCount} active
              </span>
            </div>

            <button
              type="button"
              onClick={handleRevokeSessions}
              disabled={isPending || activeSessionsCount === 0}
              className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-rose-300 bg-rose-50/70 px-4 py-2.5 text-xs font-bold text-rose-700 transition hover:bg-rose-100 disabled:opacity-50"
            >
              <LogOut className="h-3.5 w-3.5" />

              {isPending ? "Revoking..." : "Revoke All Active Sessions"}
            </button>
          </div>
        </div>

        {/* Panel 6: Independent Vendor Operational Capability */}
        <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
          <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
            <Store className="h-4 w-4 text-emerald-600" />
            <h4 className="text-sm font-bold text-slate-900">
              Vendor Operational Capability
            </h4>
          </div>

          <p className="text-xs text-slate-500">
            Explicitly grant, suspend, or revoke merchant marketplace capability
            independently of the user&apos;s platform role. Never changes or
            removes administrative roles.
          </p>

          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-600">
              Vendor Capability State:
            </span>
            <StatusBadge
              status={vendorCapStatus === "none" ? "inactive" : vendorCapStatus}
            />
          </div>

          <div className="space-y-3">
            <input
              type="text"
              value={vendorCapReason}
              onChange={(e) => setVendorCapReason(e.target.value)}
              placeholder="Audit reason (required to suspend or revoke)"
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs focus:border-emerald-500 focus:outline-hidden"
            />

            <div className="flex flex-wrap gap-2">
              {vendorCapStatus !== "active" && (
                <button
                  type="button"
                  onClick={() => handleVendorCapabilityChange("active")}
                  disabled={isPending}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-emerald-700 disabled:opacity-50"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Grant / Activate Vendor
                </button>
              )}

              {vendorCapStatus === "active" && (
                <button
                  type="button"
                  onClick={() => handleVendorCapabilityChange("suspended")}
                  disabled={isPending}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2 text-xs font-semibold text-amber-800 transition hover:bg-amber-100 disabled:opacity-50"
                >
                  <AlertTriangle className="h-3.5 w-3.5" />
                  Suspend Vendor Capability
                </button>
              )}

              {vendorCapStatus !== "none" && vendorCapStatus !== "revoked" && (
                <button
                  type="button"
                  onClick={() => handleVendorCapabilityChange("revoked")}
                  disabled={isPending}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-rose-300 bg-rose-50 px-3.5 py-2 text-xs font-semibold text-rose-700 transition hover:bg-rose-100 disabled:opacity-50"
                >
                  <Ban className="h-3.5 w-3.5" />
                  Revoke Vendor Capability
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Independent Driver and Dispatch Rider Capabilities */}
        <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
          <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
            <Truck className="h-4 w-4 text-sky-700" />
            <h4 className="text-sm font-bold text-slate-900">
              Driver & Dispatch Rider Capabilities
            </h4>
          </div>

          <p className="text-xs text-slate-500">
            These capabilities are independent of platform and Logistics staff
            roles. Activation requires an existing matching, verified driver
            profile with active employment. Capability changes never approve an
            application, verify identity, or change availability.
          </p>

          {!user.operationalCapabilitiesAvailable && (
            <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
              Capability records are currently unavailable. Changes are disabled
              until the authoritative database records can be loaded.
            </p>
          )}

          {[
            {
              capability: "driver" as const,
              label: "Driver",
              status: driverCapStatus,
              setReason: setDriverCapReason,
              reason: driverCapReason,
            },
            {
              capability: "rider" as const,
              label: "Dispatch Rider",
              status: riderCapStatus,
              setReason: setRiderCapReason,
              reason: riderCapReason,
            },
          ].map((item) => {
            const recordedReason = capabilityReasons[item.capability];

            return (
              <div
                key={item.capability}
                className="space-y-3 rounded-xl border border-slate-200 p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-slate-800">
                    {item.label}
                  </span>
                  <StatusBadge
                    status={item.status === "none" ? "inactive" : item.status}
                  />
                </div>

                {recordedReason && (
                  <p className="text-xs text-slate-500">
                    Recorded reason: {recordedReason}
                  </p>
                )}

                <input
                  type="text"
                  value={item.reason}
                  onChange={(event) => item.setReason(event.target.value)}
                  placeholder="Audit reason (required to suspend or revoke)"
                  disabled={isPending || !user.operationalCapabilitiesAvailable}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs focus:border-sky-500 focus:outline-hidden disabled:opacity-50"
                />

                <div className="flex flex-wrap gap-2">
                  {item.status !== "active" && (
                    <button
                      type="button"
                      onClick={() =>
                        handleDriverCapabilityChange(item.capability, "active")
                      }
                      disabled={
                        isPending || !user.operationalCapabilitiesAvailable
                      }
                      className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-2 text-xs font-semibold text-white transition hover:bg-emerald-700 disabled:opacity-50"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Activate {item.label}
                    </button>
                  )}

                  {item.status === "active" && (
                    <button
                      type="button"
                      onClick={() =>
                        handleDriverCapabilityChange(
                          item.capability,
                          "suspended",
                        )
                      }
                      disabled={
                        isPending ||
                        !user.operationalCapabilitiesAvailable ||
                        item.reason.trim().length < 5
                      }
                      className="inline-flex items-center gap-1.5 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800 transition hover:bg-amber-100 disabled:opacity-50"
                    >
                      <AlertTriangle className="h-3.5 w-3.5" />
                      Suspend
                    </button>
                  )}

                  {item.status !== "none" && item.status !== "revoked" && (
                    <button
                      type="button"
                      onClick={() =>
                        handleDriverCapabilityChange(item.capability, "revoked")
                      }
                      disabled={
                        isPending ||
                        !user.operationalCapabilitiesAvailable ||
                        item.reason.trim().length < 5
                      }
                      className="inline-flex items-center gap-1.5 rounded-xl border border-rose-300 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700 transition hover:bg-rose-100 disabled:opacity-50"
                    >
                      <Ban className="h-3.5 w-3.5" />
                      Revoke
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Edit Permitted Profile Information */}
      <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
        <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
          <Save className="h-4 w-4 text-shop-dark-green" />

          <h4 className="text-sm font-bold text-slate-900">
            Edit Permitted Account Details
          </h4>
        </div>

        <form onSubmit={handleUpdateProfile} className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">
                First Name
              </label>

              <input
                type="text"
                value={firstName}
                onChange={(e) => setFirstName(e.target.value)}
                placeholder="First name"
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs focus:border-shop-dark-green focus:outline-hidden"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">
                Last Name
              </label>

              <input
                type="text"
                value={lastName}
                onChange={(e) => setLastName(e.target.value)}
                placeholder="Last name"
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs focus:border-shop-dark-green focus:outline-hidden"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">
                Username
              </label>

              <input
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="Username"
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs focus:border-shop-dark-green focus:outline-hidden"
              />
            </div>
          </div>

          <div className="flex justify-end pt-2">
            <button
              type="submit"
              disabled={isPending}
              className="inline-flex items-center gap-2 rounded-xl bg-shop-dark-green px-5 py-2 text-xs font-bold text-white shadow-xs transition hover:bg-shop-light-green disabled:opacity-50"
            >
              <Save className="h-3.5 w-3.5" />

              {isPending ? "Saving..." : "Save Profile Details"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
