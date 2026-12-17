import React from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import {
  Users,
  Store,
  ShoppingBag,
  Package,
  TrendingUp,
  Percent,
  Wallet,
  AlertTriangle,
  ShieldCheck,
  ShieldAlert,
  CheckCircle2,
  Ban,
  RefreshCcw,
  ArrowRight,
  ArrowUpRight,
  ChevronRight,
  Activity,
  CreditCard,
  Webhook,
  Sliders,
  UserCheck,
  Radio,
  Banknote,
  Landmark,
  PiggyBank,
  HelpCircle,
  type LucideIcon,
} from "lucide-react";

import { getUserRole, getClerkUserMetrics } from "@/lib/roles";
import { requirePermission } from "@/lib/guards";
import { permissions } from "@/lib/permissions";
import { getSuperAdminDashboardMetrics } from "@/sanity/queries/adminQueries";

export const dynamic = "force-dynamic";

/* -------------------------------------------------------------------------- */
/*  Constants & helpers                                                       */
/* -------------------------------------------------------------------------- */

const TAKE_RATE = 5; // standard platform take rate (%)

const focusRing =
  "outline-none focus-visible:ring-2 focus-visible:ring-[#3B9C3C]/50 focus-visible:ring-offset-2";

const naira = (n?: number | null) => `₦${(n ?? 0).toLocaleString("en-NG")}`;

const pct = (part: number, total: number) =>
  total > 0 ? (part / total) * 100 : 0;

type Tone =
  "neutral" | "green" | "amber" | "rose" | "sky" | "indigo" | "orange";

const tones: Record<
  Tone,
  { box: string; label: string; value: string; hint: string }
> = {
  neutral: {
    box: "border-slate-200 bg-slate-50/70 hover:border-slate-300",
    label: "text-slate-500",
    value: "text-slate-900",
    hint: "text-slate-500",
  },
  green: {
    box: "border-emerald-100 bg-emerald-50/50 hover:border-emerald-300",
    label: "text-emerald-800",
    value: "text-emerald-950",
    hint: "text-emerald-700",
  },
  amber: {
    box: "border-amber-100 bg-amber-50/50 hover:border-amber-300",
    label: "text-amber-800",
    value: "text-amber-950",
    hint: "text-amber-700",
  },
  rose: {
    box: "border-rose-100 bg-rose-50/50 hover:border-rose-300",
    label: "text-rose-800",
    value: "text-rose-950",
    hint: "text-rose-700",
  },
  sky: {
    box: "border-sky-100 bg-sky-50/50 hover:border-sky-300",
    label: "text-sky-800",
    value: "text-sky-950",
    hint: "text-sky-700",
  },
  indigo: {
    box: "border-indigo-100 bg-indigo-50/50 hover:border-indigo-300",
    label: "text-indigo-800",
    value: "text-indigo-950",
    hint: "text-indigo-700",
  },
  orange: {
    box: "border-orange-100 bg-orange-50/50 hover:border-orange-300",
    label: "text-orange-800",
    value: "text-orange-950",
    hint: "text-orange-700",
  },
};

/* -------------------------------------------------------------------------- */
/*  Building blocks                                                           */
/* -------------------------------------------------------------------------- */

const Panel = ({
  title,
  subtitle,
  icon: Icon,
  iconClass,
  href,
  linkLabel = "View all",
  children,
  className = "",
}: {
  title: string;
  subtitle?: string;
  icon?: LucideIcon;
  iconClass?: string;
  href?: string;
  linkLabel?: string;
  children: React.ReactNode;
  className?: string;
}) => (
  <section
    className={`flex min-w-0 flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white ${className}`}
  >
    <header className="flex items-center justify-between gap-3 border-b border-slate-100 px-4 py-3.5 sm:px-5">
      <div className="flex min-w-0 items-center gap-3">
        {Icon && (
          <div
            className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${
              iconClass ?? "bg-slate-100 text-slate-600"
            }`}
          >
            <Icon className="h-4 w-4" />
          </div>
        )}
        <div className="min-w-0">
          <h3 className="truncate text-sm font-semibold text-slate-900">
            {title}
          </h3>
          {subtitle && (
            <p className="truncate text-xs text-slate-500">{subtitle}</p>
          )}
        </div>
      </div>

      {href && (
        <Link
          href={href}
          className={`group inline-flex shrink-0 items-center gap-1 rounded-md px-1 text-xs font-semibold text-[#063C28] transition-colors hover:text-[#3B9C3C] ${focusRing}`}
        >
          {linkLabel}
          <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none" />
        </Link>
      )}
    </header>

    <div className="flex-1 space-y-4 p-4 sm:p-5">{children}</div>
  </section>
);

const StatTile = ({
  label,
  value,
  hint,
  href,
  tone = "neutral",
}: {
  label: string;
  value: React.ReactNode;
  hint?: string;
  href: string;
  tone?: Tone;
}) => {
  const t = tones[tone];
  return (
    <Link
      href={href}
      className={`group flex min-w-0 flex-col rounded-xl border p-3 transition-colors ${t.box} ${focusRing}`}
    >
      <p className={`truncate text-xs font-medium ${t.label}`}>{label}</p>
      <p
        className={`mt-1.5 text-xl font-semibold tabular-nums tracking-tight sm:text-2xl ${t.value}`}
      >
        {value}
      </p>
      {hint && <p className={`mt-0.5 truncate text-xs ${t.hint}`}>{hint}</p>}
    </Link>
  );
};

type Segment = { label: string; value: number; bar: string };

/** Stacked proportional bar with a legend. Pure CSS, server-rendered. */
const StackedBar = ({
  segments,
  emptyLabel = "No data yet",
}: {
  segments: Segment[];
  emptyLabel?: string;
}) => {
  const total = segments.reduce((sum, s) => sum + s.value, 0);
  const summary = segments.map((s) => `${s.label} ${s.value}`).join(", ");

  return (
    <div>
      <div
        role="img"
        aria-label={total > 0 ? summary : emptyLabel}
        className="flex h-2.5 w-full gap-0.5 overflow-hidden rounded-full bg-slate-100"
      >
        {total > 0 &&
          segments
            .filter((s) => s.value > 0)
            .map((s) => (
              <div
                key={s.label}
                className={`h-full min-w-1 first:rounded-l-full last:rounded-r-full ${s.bar}`}
                style={{ width: `${pct(s.value, total)}%` }}
              />
            ))}
      </div>

      {total === 0 ? (
        <p className="mt-2 text-xs text-slate-400">{emptyLabel}</p>
      ) : (
        <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5">
          {segments.map((s) => (
            <li
              key={s.label}
              className="flex items-center gap-1.5 text-xs text-slate-600"
            >
              <span
                aria-hidden="true"
                className={`h-2 w-2 shrink-0 rounded-full ${s.bar}`}
              />
              {s.label}
              <span className="font-semibold tabular-nums text-slate-900">
                {s.value.toLocaleString()}
              </span>
              <span className="tabular-nums text-slate-400">
                {pct(s.value, total).toFixed(0)}%
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};

/** Horizontal bar rows (used for the order pipeline). */
const BarRows = ({
  rows,
  total,
}: {
  rows: { label: string; value: number; bar: string; href: string }[];
  total: number;
}) => (
  <ul className="space-y-1">
    {rows.map((row) => (
      <li key={row.label}>
        <Link
          href={row.href}
          className={`group block rounded-lg px-2 py-2 transition-colors hover:bg-slate-50 ${focusRing}`}
        >
          <div className="flex items-center justify-between gap-3 text-sm">
            <span className="font-medium text-slate-700">{row.label}</span>
            <span className="flex items-baseline gap-2 tabular-nums">
              <span className="font-semibold text-slate-900">
                {row.value.toLocaleString()}
              </span>
              <span className="w-9 text-right text-xs text-slate-400">
                {pct(row.value, total).toFixed(0)}%
              </span>
            </span>
          </div>
          <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
            <div
              className={`h-full rounded-full ${row.bar}`}
              style={{ width: `${pct(row.value, total)}%` }}
            />
          </div>
        </Link>
      </li>
    ))}
  </ul>
);

const MoneyCard = ({
  title,
  value,
  caption,
  href,
  icon: Icon,
  large = false,
  brand = false,
  className = "",
}: {
  title: string;
  value: string;
  caption: string;
  href: string;
  icon: LucideIcon;
  large?: boolean;
  brand?: boolean;
  className?: string;
}) => (
  <Link
    href={href}
    className={`group relative flex min-w-0 flex-col justify-between overflow-hidden rounded-2xl border p-4 transition-colors sm:p-5 ${focusRing} ${
      brand
        ? "border-transparent bg-[#063C28] text-white hover:bg-[#0A4A33]"
        : "border-slate-200 bg-white hover:border-emerald-300"
    } ${className}`}
  >
    {brand && (
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -right-10 -top-16 h-40 w-40 rounded-full bg-emerald-300/10 blur-2xl"
      />
    )}
    <div className="relative flex items-start justify-between gap-3">
      <div
        className={`flex h-9 w-9 items-center justify-center rounded-lg ${
          brand ? "bg-white/10 text-emerald-200" : "bg-slate-100 text-slate-600"
        }`}
      >
        <Icon className="h-[18px] w-[18px]" />
      </div>
      <ArrowUpRight
        aria-hidden="true"
        className={`h-4 w-4 transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5 motion-reduce:transition-none ${
          brand ? "text-white/40" : "text-slate-300"
        }`}
      />
    </div>
    <div className="relative mt-5 min-w-0">
      <p
        className={`text-sm font-medium ${
          brand ? "text-emerald-100" : "text-slate-600"
        }`}
      >
        {title}
      </p>
      <p
        className={`mt-1 whitespace-nowrap font-semibold tabular-nums tracking-tight ${
          large ? "text-3xl xl:text-4xl" : "text-2xl"
        } ${brand ? "text-white" : "text-slate-900"}`}
      >
        {value}
      </p>
      <p
        className={`mt-1.5 text-xs ${
          brand ? "text-emerald-100/70" : "text-slate-500"
        }`}
      >
        {caption}
      </p>
    </div>
  </Link>
);

const AlertCard = ({
  icon: Icon,
  iconClass,
  title,
  body,
  href,
  linkLabel,
  linkClass,
  ok = false,
}: {
  icon: LucideIcon;
  iconClass: string;
  title: string;
  body: string;
  href: string;
  linkLabel: string;
  linkClass: string;
  ok?: boolean;
}) => (
  <Link
    href={href}
    className={`group flex items-start gap-3 rounded-2xl border bg-white p-4 transition-colors sm:p-5 ${focusRing} ${
      ok
        ? "border-emerald-200 hover:border-emerald-300"
        : "border-slate-200 hover:border-slate-300"
    }`}
  >
    <div
      className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${iconClass}`}
    >
      <Icon className="h-5 w-5" />
    </div>
    <div className="min-w-0 flex-1">
      <h4 className="text-sm font-semibold text-slate-900">{title}</h4>
      <p className="mt-1 text-xs leading-5 text-slate-500">{body}</p>
      <span
        className={`mt-2.5 inline-flex items-center gap-1 text-xs font-semibold ${linkClass}`}
      >
        {linkLabel}
        <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none" />
      </span>
    </div>
  </Link>
);

/* -------------------------------------------------------------------------- */
/*  Page                                                                      */
/* -------------------------------------------------------------------------- */

const SuperAdminDashboardPage = async () => {
  // Authorisation: server-side verification of Super Admin role and platform metrics permission.
  const role = await getUserRole();
  if (role !== "super_admin") {
    redirect("/");
  }

  await requirePermission(permissions.platform_metrics);

  // Fetch live backend metrics concurrently from Clerk and Sanity
  const [sanityMetrics, userMetrics] = await Promise.all([
    getSuperAdminDashboardMetrics(),
    getClerkUserMetrics(),
  ]);

  const {
    vendorStats,
    productStats,
    orderStats,
    financials,
    paymentStats,
    disputeStats,
    recentOrders,
    recentVendors,
    recentProducts,
    recentTransactions,
    alerts,
    isAvailable: sanityAvailable,
    error: sanityError,
  } = sanityMetrics;

  const {
    totalUsers,
    activeUsers,
    restrictedUsers,
    customers,
    vendors: clerkVendors,
    administrators,
    productManagers,
    superAdmins,
    recentUsers,
    isAvailable: clerkAvailable,
    error: clerkError,
  } = userMetrics;

  // Build unified recent platform activities stream from persisted records
  type ActivityItem = {
    id: string;
    category: "order" | "vendor" | "product" | "payment" | "user";
    title: string;
    actor: string;
    detail: string;
    status?: string;
    timestamp: number;
    href: string;
  };

  const activities: ActivityItem[] = [];

  for (const o of recentOrders) {
    activities.push({
      id: `order-${o._id}`,
      category: "order",
      title: `Order #${o.orderNumber ? o.orderNumber.slice(-8) : o._id.slice(0, 8)}`,
      actor: o.customerName || "Customer",
      detail: `₦${o.totalPrice?.toLocaleString() ?? "0"} • ${o.status}`,
      status: o.status,
      timestamp: new Date(o.createdAt).getTime(),
      href: `/admin/orders/${o._id}`,
    });
  }

  for (const v of recentVendors) {
    activities.push({
      id: `vendor-${v._id}`,
      category: "vendor",
      title: v.businessName,
      actor: v.email,
      detail: `Merchant account • ${v.status}`,
      status: v.status,
      timestamp: new Date(v.createdAt).getTime(),
      href: `/admin/vendors/${v._id}`,
    });
  }

  for (const p of recentProducts) {
    activities.push({
      id: `prod-${p._id}`,
      category: "product",
      title: p.title,
      actor: p.vendorName || "Direct / Spaazr",
      detail: `₦${p.price?.toLocaleString() ?? "0"} • Stock: ${p.stock}`,
      status: p.stock > 0 ? "available" : "out_of_stock",
      timestamp: new Date(p.createdAt).getTime(),
      href: `/admin/products/${p._id}/edit`,
    });
  }

  for (const t of recentTransactions) {
    const ref = t.paymentReference || t.stripeCheckoutSessionId || t._id;
    activities.push({
      id: `tx-${t._id}`,
      category: "payment",
      title: `Tx ${ref.slice(0, 14)}...`,
      actor: t.customerName,
      detail: `₦${t.totalPrice?.toLocaleString() ?? "0"} • ${t.paymentStatus}`,
      status: t.paymentStatus,
      timestamp: new Date(t.createdAt).getTime(),
      href: `/admin/transactions?status=${encodeURIComponent(t.paymentStatus)}`,
    });
  }

  for (const u of recentUsers) {
    activities.push({
      id: `user-${u.id}`,
      category: "user",
      title: u.name,
      actor: u.email,
      detail: `Role: ${u.role}${u.banned ? " (Restricted)" : ""}`,
      status: u.role,
      timestamp: u.createdAt,
      href:
        u.role === "super_admin" || u.role === "admin"
          ? "/super-admin/admins"
          : "/admin/customers",
    });
  }

  activities.sort((a, b) => b.timestamp - a.timestamp);

  // Total count of operational alerts requiring attention
  const totalAlertsCount =
    (alerts.suspendedVendors.length > 0 ? 1 : 0) +
    (productStats.lowStock > 0 ? 1 : 0) +
    (alerts.failedOrders.length > 0 ? 1 : 0);

  const attentionItems =
    productStats.lowStock +
    alerts.suspendedVendors.length +
    alerts.failedOrders.length;

  const allSourcesLive = sanityAvailable && clerkAvailable;

  // Revenue split between merchants and platform
  const splitBase = financials.platformCommission + financials.vendorEarnings;

  const categoryMeta: Record<
    ActivityItem["category"],
    { icon: LucideIcon; cls: string; label: string }
  > = {
    order: {
      icon: ShoppingBag,
      cls: "bg-violet-50 text-violet-700",
      label: "Order",
    },
    vendor: { icon: Store, cls: "bg-amber-50 text-amber-700", label: "Vendor" },
    product: {
      icon: Package,
      cls: "bg-emerald-50 text-emerald-700",
      label: "Product",
    },
    payment: {
      icon: CreditCard,
      cls: "bg-sky-50 text-sky-700",
      label: "Payment",
    },
    user: { icon: Users, cls: "bg-indigo-50 text-indigo-700", label: "User" },
  };

  const governance: {
    title: string;
    description: string;
    href: string;
    icon: LucideIcon;
    iconClass: string;
  }[] = [
    {
      title: "Platform metrics",
      description: "Marketplace trends, category scale and GMV growth.",
      href: "/super-admin/metrics",
      icon: TrendingUp,
      iconClass: "bg-emerald-50 text-emerald-700",
    },
    {
      title: "Transaction fees",
      description:
        "Merchant fee schedules, the 5% take rate and payout thresholds.",
      href: "/super-admin/fees",
      icon: Percent,
      iconClass: "bg-amber-50 text-amber-700",
    },
    {
      title: "Admin management",
      description: "Platform staff accounts and authorisation audit trails.",
      href: "/super-admin/admins",
      icon: UserCheck,
      iconClass: "bg-violet-50 text-violet-700",
    },
    {
      title: "Role delegation",
      description:
        "Customer, Vendor, Product Manager, Admin and Super Admin tiers.",
      href: "/super-admin/roles",
      icon: ShieldAlert,
      iconClass: "bg-sky-50 text-sky-700",
    },
    {
      title: "Global webhooks",
      description: "Stripe, Paystack and Sanity listeners with event logs.",
      href: "/super-admin/webhooks",
      icon: Webhook,
      iconClass: "bg-teal-50 text-teal-700",
    },
    {
      title: "System settings",
      description:
        "Maintenance flags, registration toggles and security policies.",
      href: "/super-admin/settings",
      icon: Sliders,
      iconClass: "bg-rose-50 text-rose-700",
    },
  ];

  return (
    <div className="space-y-6 pb-16 sm:space-y-8">
      {/* ------------------------------------------------------------------ */}
      {/* 1. Hero                                                             */}
      {/* ------------------------------------------------------------------ */}
      <section className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-[#1E1B4B] via-[#2E1065] to-[#1E1B4B] px-5 py-7 text-white sm:px-8 sm:py-9">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 opacity-60"
          style={{
            backgroundImage:
              "radial-gradient(rgba(255,255,255,0.13) 1px, transparent 1px)",
            backgroundSize: "22px 22px",
            maskImage: "linear-gradient(to left, black 0%, transparent 70%)",
            WebkitMaskImage:
              "linear-gradient(to left, black 0%, transparent 70%)",
          }}
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-24 -top-32 h-80 w-80 rounded-full bg-violet-400/20 blur-3xl"
        />

        <div className="relative flex flex-col gap-7 xl:flex-row xl:items-end xl:justify-between">
          <div className="max-w-2xl">
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-sm font-medium text-violet-200">
                Spaazr central oversight
              </p>
              <span className="rounded-full bg-white/10 px-2.5 py-0.5 text-xs font-semibold text-violet-100 ring-1 ring-inset ring-white/20">
                Root authority
              </span>
            </div>

            <h1 className="mt-2 text-3xl font-semibold tracking-tight sm:text-4xl">
              Super Admin console
            </h1>
            <p className="mt-3 text-sm leading-6 text-violet-100/80 sm:text-base">
              Marketplace operations, financial settlements, catalog inventory
              and governance across Clerk, Sanity and your payment gateways.
            </p>

            <div className="mt-5 flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-2 rounded-full bg-white/10 py-1.5 pl-2.5 pr-3.5 text-xs font-medium ring-1 ring-inset ring-white/15">
                <span className="relative flex h-2 w-2">
                  <span
                    className={`absolute inline-flex h-full w-full rounded-full opacity-60 motion-safe:animate-ping ${
                      allSourcesLive ? "bg-emerald-400" : "bg-amber-300"
                    }`}
                  />
                  <span
                    className={`relative inline-flex h-2 w-2 rounded-full ${
                      allSourcesLive ? "bg-emerald-400" : "bg-amber-300"
                    }`}
                  />
                </span>
                {allSourcesLive ? "All data sources live" : "Partial data"}
              </span>

              <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3.5 py-1.5 text-xs font-medium text-violet-100 ring-1 ring-inset ring-white/15">
                Take rate
                <span className="font-semibold text-white">
                  {TAKE_RATE.toFixed(1)}%
                </span>
              </span>

              {attentionItems > 0 && (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-300/15 px-3.5 py-1.5 text-xs font-medium text-amber-100 ring-1 ring-inset ring-amber-200/30">
                  <AlertTriangle className="h-3.5 w-3.5" />
                  {attentionItems} item{attentionItems === 1 ? "" : "s"} need
                  attention
                </span>
              )}
            </div>
          </div>

          <div className="flex w-full flex-col gap-2.5 sm:w-auto sm:flex-row sm:flex-wrap xl:justify-end">
            <Link
              href="/super-admin"
              className={`inline-flex items-center justify-center gap-2 rounded-xl bg-white px-5 py-3 text-sm font-semibold text-[#2E1065] shadow-sm transition-colors hover:bg-violet-50 focus-visible:ring-white/70 focus-visible:ring-offset-[#2E1065] ${focusRing}`}
            >
              <RefreshCcw className="h-4 w-4" />
              Refresh data
            </Link>
            <Link
              href="/super-admin/fees"
              className={`inline-flex items-center justify-center gap-2 rounded-xl bg-white/10 px-5 py-3 text-sm font-semibold text-white ring-1 ring-inset ring-white/20 transition-colors hover:bg-white/15 focus-visible:ring-white/70 focus-visible:ring-offset-[#2E1065] ${focusRing}`}
            >
              <Percent className="h-4 w-4 text-amber-300" />
              Take rate
            </Link>
            <Link
              href="/super-admin/webhooks"
              className={`inline-flex items-center justify-center gap-2 rounded-xl bg-white/10 px-5 py-3 text-sm font-semibold text-white ring-1 ring-inset ring-white/20 transition-colors hover:bg-white/15 focus-visible:ring-white/70 focus-visible:ring-offset-[#2E1065] ${focusRing}`}
            >
              <Webhook className="h-4 w-4 text-teal-300" />
              Webhooks
            </Link>
          </div>
        </div>
      </section>

      {/* Backend integration warnings */}
      {!allSourcesLive && (
        <div className="space-y-2" role="status">
          {!sanityAvailable && (
            <div className="flex items-start gap-3 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-rose-600" />
              <div className="min-w-0">
                <p className="font-semibold text-rose-900">
                  Sanity data is unavailable
                </p>
                <p className="mt-0.5 break-words text-xs leading-5 text-rose-700">
                  {sanityError ||
                    "Live catalog and order data is temporarily unavailable."}
                </p>
              </div>
            </div>
          )}
          {!clerkAvailable && (
            <div className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
              <div className="min-w-0">
                <p className="font-semibold text-amber-900">
                  Clerk user data is unavailable
                </p>
                <p className="mt-0.5 break-words text-xs leading-5 text-amber-700">
                  {clerkError ||
                    "User identity records are temporarily unavailable."}
                </p>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ------------------------------------------------------------------ */}
      {/* 2. Financial position                                               */}
      {/* ------------------------------------------------------------------ */}
      <section aria-labelledby="financial-heading" className="space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Wallet className="h-4 w-4 text-emerald-600" />
              <h2
                id="financial-heading"
                className="text-lg font-semibold tracking-tight text-slate-900 sm:text-xl"
              >
                Financial position and sales volume
              </h2>
            </div>
            <p className="mt-1 max-w-2xl text-sm leading-6 text-slate-500">
              Transaction totals and platform fees from paid and fulfilled
              orders.
            </p>
          </div>
          <span className="inline-flex w-fit items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-600">
            <span
              aria-hidden="true"
              className="h-1.5 w-1.5 rounded-full bg-emerald-500"
            />
            Currency: NGN (₦)
          </span>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-6 sm:gap-4">
          <MoneyCard
            title="Gross merchandise value"
            value={naira(financials.gmv)}
            caption="Completed and paid orders"
            href="/admin/orders"
            icon={Landmark}
            large
            className="sm:col-span-3"
          />
          <MoneyCard
            title="Collected revenue"
            value={naira(financials.collectedRevenue)}
            caption="Confirmed gateway capture"
            href="/admin/transactions?status=paid"
            icon={Banknote}
            large
            className="sm:col-span-3"
          />
          <MoneyCard
            title="Platform commission"
            value={naira(financials.platformCommission)}
            caption={`${TAKE_RATE.toFixed(1)}% standard take rate`}
            href="/super-admin/fees"
            icon={Percent}
            className="sm:col-span-2"
          />
          <MoneyCard
            title="Net platform revenue"
            value={naira(financials.netPlatformRevenue)}
            caption="Retained platform fees"
            href="/super-admin/fees"
            icon={PiggyBank}
            brand
            className="sm:col-span-2"
          />
          <MoneyCard
            title="Vendor net earnings"
            value={naira(financials.vendorEarnings)}
            caption="Payable merchant settlements"
            href="/admin/vendors"
            icon={Store}
            className="sm:col-span-2"
          />
        </div>

        {splitBase > 0 && (
          <div className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
            <div className="flex flex-col gap-1 sm:flex-row sm:items-baseline sm:justify-between">
              <h3 className="text-sm font-semibold text-slate-900">
                Where sales revenue goes
              </h3>
              <p className="text-xs text-slate-500">
                Share of {naira(splitBase)} in sales
              </p>
            </div>
            <div className="mt-4">
              <StackedBar
                segments={[
                  {
                    label: `Merchants ${naira(financials.vendorEarnings)}`,
                    value: financials.vendorEarnings,
                    bar: "bg-[#063C28]",
                  },
                  {
                    label: `Platform ${naira(financials.platformCommission)}`,
                    value: financials.platformCommission,
                    bar: "bg-[#F28C28]",
                  },
                ]}
              />
            </div>
          </div>
        )}
      </section>

      {/* ------------------------------------------------------------------ */}
      {/* 3. Operational attention                                            */}
      {/* ------------------------------------------------------------------ */}
      {(totalAlertsCount > 0 || alerts.criticalLowStock.length > 0) && (
        <section aria-labelledby="attention-heading" className="space-y-3">
          <div className="flex items-center gap-2">
            <Activity className="h-4 w-4 text-rose-600" />
            <h2
              id="attention-heading"
              className="text-base font-semibold text-slate-900"
            >
              Needs attention
            </h2>
            <span className="rounded-full bg-rose-50 px-2 py-0.5 text-xs font-semibold text-rose-700 ring-1 ring-inset ring-rose-200">
              {attentionItems} item{attentionItems === 1 ? "" : "s"}
            </span>
          </div>

          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3 sm:gap-4">
            <AlertCard
              icon={AlertTriangle}
              iconClass="bg-rose-100 text-rose-700"
              title={`${productStats.lowStock} low stock product${
                productStats.lowStock === 1 ? "" : "s"
              }`}
              body="Inventory is at 5 units or below. Ask merchants to restock."
              href="/admin/products"
              linkLabel="View low stock items"
              linkClass="text-rose-800"
            />

            <AlertCard
              icon={alerts.suspendedVendors.length > 0 ? Ban : CheckCircle2}
              iconClass={
                alerts.suspendedVendors.length > 0
                  ? "bg-amber-100 text-amber-700"
                  : "bg-emerald-100 text-emerald-700"
              }
              ok={alerts.suspendedVendors.length === 0}
              title={`${vendorStats.suspended} suspended account${
                vendorStats.suspended === 1 ? "" : "s"
              }`}
              body={
                alerts.suspendedVendors.length > 0
                  ? "These storefronts are restricted pending a policy or verification review."
                  : "No vendor accounts are suspended. All merchants are in good standing."
              }
              href="/admin/compliance"
              linkLabel="Open compliance centre"
              linkClass="text-slate-800"
            />

            <AlertCard
              icon={Radio}
              iconClass="bg-teal-50 text-teal-700"
              title="Gateway and infrastructure"
              body="Stripe webhooks are operational. The Paystack gateway is waiting for its production secret."
              href="/super-admin/webhooks"
              linkLabel="Inspect webhooks"
              linkClass="text-teal-800"
            />
          </div>
        </section>
      )}

      {/* ------------------------------------------------------------------ */}
      {/* 4. Domain panels with charts                                        */}
      {/* ------------------------------------------------------------------ */}
      <div className="grid grid-cols-1 gap-4 sm:gap-6 xl:grid-cols-2">
        {/* Users */}
        <Panel
          title="User identity and roles"
          subtitle={`${activeUsers.toLocaleString()} of ${totalUsers.toLocaleString()} users active`}
          icon={Users}
          iconClass="bg-violet-50 text-violet-700"
          href="/super-admin/users"
          linkLabel="Manage users"
        >
          <StackedBar
            segments={[
              { label: "Customers", value: customers, bar: "bg-sky-500" },
              { label: "Vendors", value: clerkVendors, bar: "bg-amber-400" },
              { label: "Admins", value: administrators, bar: "bg-indigo-500" },
              {
                label: "Product managers",
                value: productManagers,
                bar: "bg-emerald-500",
              },
              {
                label: "Super admins",
                value: superAdmins,
                bar: "bg-violet-600",
              },
            ]}
          />

          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
            <StatTile
              label="Registered users"
              value={totalUsers.toLocaleString()}
              hint={`${activeUsers.toLocaleString()} active`}
              href="/super-admin/users"
            />
            <StatTile
              label="Customers"
              value={customers.toLocaleString()}
              hint="Buyers"
              href="/admin/customers"
              tone="sky"
            />
            <StatTile
              label="Vendors (Clerk)"
              value={clerkVendors.toLocaleString()}
              hint={`${vendorStats.approved} in Sanity`}
              href="/admin/vendors"
              tone="amber"
            />
            <StatTile
              label="Administrators"
              value={administrators.toLocaleString()}
              hint="Staff roles"
              href="/super-admin/admins"
              tone="indigo"
            />
            <StatTile
              label="Product managers"
              value={productManagers.toLocaleString()}
              hint="Catalog staff"
              href="/super-admin/roles"
              tone="green"
            />
            <StatTile
              label="Super admins"
              value={superAdmins.toLocaleString()}
              hint="Root tier"
              href="/super-admin/roles"
              tone="indigo"
            />
          </div>

          {restrictedUsers > 0 && (
            <p className="flex items-center gap-2 rounded-lg bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700">
              <Ban className="h-3.5 w-3.5 shrink-0" />
              {restrictedUsers} user account
              {restrictedUsers === 1 ? " is" : "s are"} locked or banned in
              Clerk.
            </p>
          )}
        </Panel>

        {/* Vendors */}
        <Panel
          title="Vendor onboarding and status"
          subtitle={`${vendorStats.total.toLocaleString()} merchant records`}
          icon={Store}
          iconClass="bg-amber-50 text-amber-700"
          href="/admin/vendors"
          linkLabel="All vendors"
        >
          <StackedBar
            segments={[
              {
                label: "Approved",
                value: vendorStats.approved,
                bar: "bg-emerald-500",
              },
              {
                label: "Pending",
                value: vendorStats.pending,
                bar: "bg-amber-400",
              },
              {
                label: "Suspended",
                value: vendorStats.suspended,
                bar: "bg-rose-500",
              },
              {
                label: "Rejected",
                value: vendorStats.rejected,
                bar: "bg-slate-300",
              },
            ]}
          />

          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            <StatTile
              label="Approved"
              value={vendorStats.approved}
              hint="Live merchants"
              href="/admin/vendors?status=approved"
              tone="green"
            />
            <StatTile
              label="Pending review"
              value={vendorStats.pending}
              hint="Awaiting audit"
              href="/admin/approvals"
              tone="amber"
            />
            <StatTile
              label="Suspended"
              value={vendorStats.suspended}
              hint="Restricted"
              href="/admin/compliance"
              tone="rose"
            />
            <StatTile
              label="Rejected"
              value={vendorStats.rejected}
              hint="Declined apps"
              href="/admin/vendors"
            />
          </div>

          <Link
            href="/admin/approvals"
            className={`flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2.5 text-xs font-semibold text-amber-800 transition-colors hover:bg-amber-50 ${focusRing}`}
          >
            Open approvals queue
            <ChevronRight className="h-4 w-4" />
          </Link>
        </Panel>

        {/* Catalog */}
        <Panel
          title="Catalog and inventory health"
          subtitle={`${productStats.total.toLocaleString()} products`}
          icon={Package}
          iconClass="bg-emerald-50 text-emerald-700"
          href="/admin/products"
          linkLabel="Catalog"
        >
          <div className="space-y-4">
            <div>
              <p className="mb-2 text-xs font-medium text-slate-500">
                Stock status
              </p>
              <StackedBar
                segments={[
                  {
                    label: "Active",
                    value: productStats.active,
                    bar: "bg-emerald-500",
                  },
                  {
                    label: "Low stock",
                    value: productStats.lowStock,
                    bar: "bg-amber-400",
                  },
                  {
                    label: "Out of stock",
                    value: productStats.outOfStock,
                    bar: "bg-rose-500",
                  },
                ]}
              />
            </div>
            <div>
              <p className="mb-2 text-xs font-medium text-slate-500">
                Ownership
              </p>
              <StackedBar
                segments={[
                  {
                    label: "Vendor owned",
                    value: productStats.vendorOwned,
                    bar: "bg-indigo-500",
                  },
                  {
                    label: "Platform direct",
                    value: productStats.platformOwned,
                    bar: "bg-[#063C28]",
                  },
                ]}
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
            <StatTile
              label="Total products"
              value={productStats.total}
              hint="Catalog scale"
              href="/admin/products"
            />
            <StatTile
              label="Active listings"
              value={productStats.active}
              hint="In stock and live"
              href="/admin/products?status=available"
              tone="green"
            />
            <StatTile
              label="Low stock (≤5)"
              value={productStats.lowStock}
              hint="Near depletion"
              href="/admin/products"
              tone="rose"
            />
          </div>
        </Panel>

        {/* Orders */}
        <Panel
          title="Order fulfilment pipeline"
          subtitle={`${orderStats.total.toLocaleString()} orders all-time`}
          icon={ShoppingBag}
          iconClass="bg-violet-50 text-violet-700"
          href="/admin/orders"
          linkLabel="All orders"
        >
          <BarRows
            total={orderStats.total}
            rows={[
              {
                label: "Pending",
                value: orderStats.pending,
                bar: "bg-amber-400",
                href: "/admin/orders?status=pending",
              },
              {
                label: "Processing",
                value: orderStats.processing,
                bar: "bg-sky-500",
                href: "/admin/orders?status=processing",
              },
              {
                label: "Shipped",
                value: orderStats.shipped,
                bar: "bg-indigo-500",
                href: "/admin/orders?status=shipped",
              },
              {
                label: "Delivered",
                value: orderStats.delivered,
                bar: "bg-emerald-500",
                href: "/admin/orders?status=delivered",
              },
              {
                label: "Cancelled",
                value: orderStats.cancelled,
                bar: "bg-rose-500",
                href: "/admin/orders?status=cancelled",
              },
            ]}
          />
        </Panel>

        {/* Payments */}
        <Panel
          title="Payments and settlements"
          subtitle="Primary gateway: Stripe Checkout"
          icon={CreditCard}
          iconClass="bg-emerald-50 text-emerald-700"
          href="/admin/transactions"
          linkLabel="Transactions"
        >
          <StackedBar
            segments={[
              {
                label: "Paid",
                value: paymentStats.paid,
                bar: "bg-emerald-500",
              },
              {
                label: "Pending",
                value: paymentStats.pending,
                bar: "bg-amber-400",
              },
              {
                label: "Failed",
                value: paymentStats.failed,
                bar: "bg-rose-500",
              },
              {
                label: "Refunded",
                value: paymentStats.refunded,
                bar: "bg-orange-400",
              },
            ]}
          />

          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            <StatTile
              label="Paid"
              value={paymentStats.paid}
              hint="Settled"
              href="/admin/transactions?status=paid"
              tone="green"
            />
            <StatTile
              label="Pending"
              value={paymentStats.pending}
              hint="Awaiting auth"
              href="/admin/transactions?status=pending"
              tone="amber"
            />
            <StatTile
              label="Failed"
              value={paymentStats.failed}
              hint="Declined"
              href="/admin/transactions?status=failed"
              tone="rose"
            />
            <StatTile
              label="Refunded"
              value={paymentStats.refunded}
              hint={naira(paymentStats.refundedAmount)}
              href="/admin/transactions?status=refunded"
              tone="orange"
            />
          </div>

          <p className="text-xs text-slate-400">
            Paystack is waiting for a production connection.
          </p>
        </Panel>

        {/* Disputes */}
        <Panel
          title="Disputes and complaints"
          subtitle="Arbitration and buyer claims"
          icon={ShieldAlert}
          iconClass="bg-violet-50 text-violet-700"
          href="/admin/disputes"
          linkLabel="Arbitration hub"
        >
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <Link
              href="/admin/disputes"
              className={`rounded-xl border p-4 transition-colors ${focusRing} ${
                disputeStats.openDisputes > 0
                  ? "border-amber-100 bg-amber-50/50 hover:border-amber-300"
                  : "border-slate-200 bg-slate-50/70 hover:border-slate-300"
              }`}
            >
              <p className="text-xs font-medium text-slate-500">
                Open arbitration claims
              </p>
              <p className="mt-1.5 text-3xl font-semibold tabular-nums text-slate-900">
                {disputeStats.openDisputes}
              </p>
              <p
                className={`mt-1 inline-flex items-center gap-1 text-xs font-medium ${
                  disputeStats.openDisputes > 0
                    ? "text-amber-700"
                    : "text-emerald-600"
                }`}
              >
                {disputeStats.openDisputes > 0 ? (
                  "Awaiting resolution"
                ) : (
                  <>
                    <CheckCircle2 className="h-3.5 w-3.5" /> No active disputes
                  </>
                )}
              </p>
            </Link>

            <Link
              href="/admin/disputes"
              className={`rounded-xl border p-4 transition-colors ${focusRing} ${
                disputeStats.unresolvedComplaints > 0
                  ? "border-amber-100 bg-amber-50/50 hover:border-amber-300"
                  : "border-slate-200 bg-slate-50/70 hover:border-slate-300"
              }`}
            >
              <p className="text-xs font-medium text-slate-500">
                Unresolved buyer complaints
              </p>
              <p className="mt-1.5 text-3xl font-semibold tabular-nums text-slate-900">
                {disputeStats.unresolvedComplaints}
              </p>
              <p
                className={`mt-1 text-xs font-medium ${
                  disputeStats.unresolvedComplaints > 0
                    ? "text-amber-700"
                    : "text-slate-400"
                }`}
              >
                {disputeStats.unresolvedComplaints > 0
                  ? "Needs a response"
                  : "Customer queue is clear"}
              </p>
            </Link>
          </div>

          <div className="flex items-start gap-2.5 rounded-lg bg-slate-50 p-3 text-xs leading-5 text-slate-500">
            <HelpCircle className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />A
            dedicated dispute document schema is still planned for a later
            phase.
          </div>
        </Panel>
      </div>

      {/* ------------------------------------------------------------------ */}
      {/* 5. Activity feed                                                    */}
      {/* ------------------------------------------------------------------ */}
      <Panel
        title="Live platform activity"
        subtitle={`${activities.length} recent events across orders, vendors, catalog, payments and signups`}
        icon={Activity}
        iconClass="bg-emerald-50 text-emerald-700"
      >
        <div className="-mx-4 -mb-4 sm:-mx-5 sm:-mb-5">
          {activities.length === 0 ? (
            <div className="px-6 py-12 text-center">
              <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-slate-100 text-slate-400">
                <Activity className="h-5 w-5" />
              </div>
              <p className="mt-3 text-sm font-semibold text-slate-800">
                No activity yet
              </p>
              <p className="mt-1 text-xs text-slate-500">
                New orders, vendors, products and signups will appear here.
              </p>
            </div>
          ) : (
            <ul className="divide-y divide-slate-100 border-t border-slate-100">
              {activities.slice(0, 8).map((act) => {
                const meta = categoryMeta[act.category];
                const Icon = meta.icon;
                const dateStr = new Date(act.timestamp).toLocaleDateString(
                  "en-US",
                  {
                    month: "short",
                    day: "numeric",
                    hour: "2-digit",
                    minute: "2-digit",
                  },
                );

                return (
                  <li key={act.id}>
                    <Link
                      href={act.href}
                      className={`group flex items-center gap-3 px-4 py-3.5 transition-colors hover:bg-slate-50 sm:px-5 ${focusRing}`}
                    >
                      <div
                        className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${meta.cls}`}
                      >
                        <Icon className="h-[18px] w-[18px]" />
                      </div>

                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-semibold text-slate-900">
                          {act.title}
                        </p>
                        <p className="mt-0.5 truncate text-xs text-slate-500">
                          {meta.label} from {act.actor}
                        </p>
                        <p className="mt-0.5 truncate text-xs font-medium text-slate-600 sm:hidden">
                          {act.detail}
                        </p>
                      </div>

                      <div className="hidden min-w-0 max-w-[40%] shrink truncate text-xs font-medium text-slate-600 sm:block">
                        {act.detail}
                      </div>

                      <time
                        dateTime={new Date(act.timestamp).toISOString()}
                        className="hidden w-28 shrink-0 text-right text-xs tabular-nums text-slate-400 md:block"
                      >
                        {dateStr}
                      </time>

                      <ChevronRight className="h-4 w-4 shrink-0 text-slate-300 transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none" />
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </Panel>

      {/* ------------------------------------------------------------------ */}
      {/* 6. Governance modules                                               */}
      {/* ------------------------------------------------------------------ */}
      <section aria-labelledby="governance-heading" className="space-y-4">
        <div>
          <h2
            id="governance-heading"
            className="text-base font-semibold text-slate-900"
          >
            Platform governance
          </h2>
          <p className="mt-1 text-sm text-slate-500">
            Fees, staff, roles, webhooks and policies.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4 xl:grid-cols-3">
          {governance.map((module) => {
            const Icon = module.icon;
            return (
              <Link
                key={module.href}
                href={module.href}
                className={`group flex items-start gap-4 rounded-2xl border border-slate-200 bg-white p-4 transition-colors hover:border-emerald-300 sm:p-5 ${focusRing}`}
              >
                <div
                  className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${module.iconClass}`}
                >
                  <Icon className="h-5 w-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-slate-900">
                      {module.title}
                    </h3>
                    <ArrowUpRight className="h-4 w-4 shrink-0 text-slate-300 transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5 group-hover:text-[#063C28] motion-reduce:transition-none" />
                  </div>
                  <p className="mt-1 text-xs leading-5 text-slate-500">
                    {module.description}
                  </p>
                </div>
              </Link>
            );
          })}
        </div>
      </section>
    </div>
  );
};

export default SuperAdminDashboardPage;
