import React from "react";
import Link from "next/link";
import {
  Package,
  Store,
  Clock,
  ShoppingBag,
  Users,
  AlertTriangle,
  PlusCircle,
  FolderTree,
  ShieldCheck,
  ArrowRight,
  ChevronRight,
  Sparkles,
  CheckCircle2,
  type LucideIcon,
} from "lucide-react";
import { redirect } from "next/navigation";

import { getAdminDashboardStats } from "@/sanity/queries/adminQueries";
import { getUserRole } from "@/lib/roles";

import StatusBadge from "@/components/dashboard/StatusBadge";

/* -------------------------------------------------------------------------- */
/*  Small presentational helpers (server-safe, no client hooks)               */
/* -------------------------------------------------------------------------- */

const focusRing =
  "outline-none focus-visible:ring-2 focus-visible:ring-shop-dark-green/40 focus-visible:ring-offset-2";

type Tone = "green" | "blue" | "amber" | "purple" | "rose";

const toneStyles: Record<Tone, { icon: string; dot: string }> = {
  green: { icon: "bg-emerald-50 text-emerald-700", dot: "bg-emerald-500" },
  blue: { icon: "bg-sky-50 text-sky-700", dot: "bg-sky-500" },
  amber: { icon: "bg-amber-50 text-amber-700", dot: "bg-amber-500" },
  purple: { icon: "bg-violet-50 text-violet-700", dot: "bg-violet-500" },
  rose: { icon: "bg-rose-50 text-rose-700", dot: "bg-rose-500" },
};

type MetricProps = {
  title: string;
  value: number | string;
  description: string;
  icon: LucideIcon;
  tone: Tone;
  needsAttention?: boolean;
};

const Metric = ({
  title,
  value,
  description,
  icon: Icon,
  tone,
  needsAttention = false,
}: MetricProps) => (
  <div className="relative bg-white p-4 sm:p-5">
    <div className="flex items-center justify-between">
      <div
        className={`flex h-9 w-9 items-center justify-center rounded-lg ${toneStyles[tone].icon}`}
      >
        <Icon className="h-[18px] w-[18px]" strokeWidth={2} />
      </div>
      {needsAttention && (
        <span className="relative flex h-2 w-2" aria-label="Needs attention">
          <span
            className={`absolute inline-flex h-full w-full rounded-full opacity-60 motion-safe:animate-ping ${toneStyles[tone].dot}`}
          />
          <span
            className={`relative inline-flex h-2 w-2 rounded-full ${toneStyles[tone].dot}`}
          />
        </span>
      )}
    </div>

    <p className="mt-5 text-3xl font-semibold tabular-nums tracking-tight text-slate-900">
      {typeof value === "number" ? value.toLocaleString() : value}
    </p>
    <p className="mt-1 text-sm font-medium text-slate-700">{title}</p>
    <p className="mt-0.5 text-xs text-slate-400">{description}</p>
  </div>
);

type PanelProps = {
  title: string;
  subtitle?: string;
  href?: string;
  linkLabel?: string;
  icon?: LucideIcon;
  iconClass?: string;
  children: React.ReactNode;
};

const Panel = ({
  title,
  subtitle,
  href,
  linkLabel = "View all",
  icon: Icon,
  iconClass = "bg-slate-100 text-slate-600",
  children,
}: PanelProps) => (
  <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
    <header className="flex items-center justify-between gap-3 border-b border-slate-100 px-4 py-3.5 sm:px-5">
      <div className="flex min-w-0 items-center gap-3">
        {Icon && (
          <div
            className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${iconClass}`}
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
          className={`group inline-flex shrink-0 items-center gap-1 rounded-md px-1 text-xs font-semibold text-shop-dark-green transition-colors hover:text-shop-light-green ${focusRing}`}
        >
          {linkLabel}
          <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none" />
        </Link>
      )}
    </header>
    {children}
  </section>
);

const EmptyState = ({
  icon: Icon,
  title,
  hint,
}: {
  icon: LucideIcon;
  title: string;
  hint: string;
}) => (
  <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
    <div className="flex h-11 w-11 items-center justify-center rounded-full bg-slate-100 text-slate-400">
      <Icon className="h-5 w-5" />
    </div>
    <p className="mt-3 text-sm font-semibold text-slate-800">{title}</p>
    <p className="mt-1 max-w-xs text-xs leading-5 text-slate-500">{hint}</p>
  </div>
);

const initials = (name?: string) =>
  (name ?? "?")
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join("") || "?";

/* -------------------------------------------------------------------------- */
/*  Page                                                                      */
/* -------------------------------------------------------------------------- */

const AdminDashboardPage = async () => {
  // Preserve product manager access restriction.
  const role = await getUserRole();

  if (role === "product_manager") {
    redirect("/admin/products");
  }

  const stats = await getAdminDashboardStats();

  const hasPending = stats.pendingApprovals > 0;
  const hasLowStock = stats.lowStockCount > 0;
  const alertCount = Number(hasPending) + Number(hasLowStock);

  const quickActions = [
    {
      title: "Add product",
      description: "Create a new listing",
      href: "/admin/products/new",
      icon: PlusCircle,
      iconStyle: "bg-emerald-50 text-emerald-700",
    },
    {
      title: "Manage vendors",
      description: "Merchant accounts",
      href: "/admin/vendors",
      icon: Store,
      iconStyle: "bg-orange-50 text-orange-700",
    },
    {
      title: "Review approvals",
      description: "Verify applications",
      href: "/admin/approvals",
      icon: ShieldCheck,
      iconStyle: "bg-amber-50 text-amber-700",
    },
    {
      title: "View orders",
      description: "Track transactions",
      href: "/admin/orders",
      icon: ShoppingBag,
      iconStyle: "bg-violet-50 text-violet-700",
    },
    {
      title: "Categories",
      description: "Organise the catalog",
      href: "/admin/categories",
      icon: FolderTree,
      iconStyle: "bg-teal-50 text-teal-700",
    },
    {
      title: "Services",
      description: "Manage service listings",
      href: "/admin/services",
      icon: Sparkles,
      iconStyle: "bg-indigo-50 text-indigo-700",
    },
  ];

  return (
    <div className="space-y-6 pb-12">
      {/* ------------------------------------------------------------------ */}
      {/* Hero: the one expressive element on the page                       */}
      {/* ------------------------------------------------------------------ */}
      <section className="relative overflow-hidden rounded-3xl bg-shop-dark-green px-5 py-7 text-white sm:px-8 sm:py-9">
        {/* Dot grid texture, fading out toward the left */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 opacity-60"
          style={{
            backgroundImage:
              "radial-gradient(rgba(255,255,255,0.14) 1px, transparent 1px)",
            backgroundSize: "22px 22px",
            maskImage: "linear-gradient(to left, black 0%, transparent 70%)",
            WebkitMaskImage:
              "linear-gradient(to left, black 0%, transparent 70%)",
          }}
        />
        {/* Soft light from the top-right corner */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-24 -top-32 h-80 w-80 rounded-full bg-emerald-300/15 blur-3xl"
        />

        <div className="relative flex flex-col gap-7 lg:flex-row lg:items-end lg:justify-between">
          <div className="max-w-xl">
            <p className="text-sm font-medium text-emerald-200">
              Spaazr administration
            </p>
            <h1 className="mt-2 text-3xl font-semibold tracking-tight sm:text-4xl">
              Admin overview
            </h1>
            <p className="mt-3 text-sm leading-6 text-emerald-50/80 sm:text-base">
              Monitor vendors, orders, and catalog health from one place.
            </p>

            {/* Live status in plain language */}
            <div className="mt-5 inline-flex items-center gap-2 rounded-full bg-white/10 py-1.5 pl-2.5 pr-3.5 text-xs font-medium text-emerald-50 ring-1 ring-inset ring-white/15 backdrop-blur-sm">
              {alertCount > 0 ? (
                <>
                  <span className="relative flex h-2 w-2">
                    <span className="absolute inline-flex h-full w-full rounded-full bg-amber-300 opacity-60 motion-safe:animate-ping" />
                    <span className="relative inline-flex h-2 w-2 rounded-full bg-amber-300" />
                  </span>
                  {alertCount} {alertCount === 1 ? "item needs" : "items need"}{" "}
                  your attention
                </>
              ) : (
                <>
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-300" />
                  Everything is up to date
                </>
              )}
            </div>
          </div>

          <div className="flex w-full flex-col gap-2.5 sm:w-auto sm:flex-row">
            <Link
              href="/admin/products/new"
              className={`inline-flex items-center justify-center gap-2 rounded-xl bg-white px-5 py-3 text-sm font-semibold text-shop-dark-green shadow-sm transition-colors hover:bg-emerald-50 focus-visible:ring-white/70 focus-visible:ring-offset-shop-dark-green ${focusRing}`}
            >
              <PlusCircle className="h-4 w-4" />
              Add product
            </Link>

            <Link
              href="/admin/approvals"
              className={`inline-flex items-center justify-center gap-2 rounded-xl bg-white/10 px-5 py-3 text-sm font-semibold text-white ring-1 ring-inset ring-white/20 transition-colors hover:bg-white/15 focus-visible:ring-white/70 focus-visible:ring-offset-shop-dark-green ${focusRing}`}
            >
              <Clock className="h-4 w-4 text-amber-300" />
              Review approvals
              {hasPending && (
                <span className="inline-flex min-w-5 items-center justify-center rounded-full bg-amber-300 px-1.5 py-0.5 text-[11px] font-bold leading-none text-amber-950">
                  {stats.pendingApprovals}
                </span>
              )}
            </Link>
          </div>
        </div>
      </section>

      {/* ------------------------------------------------------------------ */}
      {/* KPIs: one joined surface instead of six separate cards             */}
      {/* ------------------------------------------------------------------ */}
      <section aria-label="Platform performance">
        <div className="grid grid-cols-2 gap-px overflow-hidden rounded-2xl border border-slate-200 bg-slate-200 lg:grid-cols-3 xl:grid-cols-6">
          <Metric
            title="Products"
            value={stats.totalProducts}
            description="In catalog"
            icon={Package}
            tone="green"
          />
          <Metric
            title="Active vendors"
            value={stats.activeVendors}
            description="Verified merchants"
            icon={Store}
            tone="blue"
          />
          <Metric
            title="Pending queue"
            value={stats.pendingApprovals}
            description="Awaiting review"
            icon={Clock}
            tone="amber"
            needsAttention={hasPending}
          />
          <Metric
            title="Orders"
            value={stats.totalOrders}
            description="Platform volume"
            icon={ShoppingBag}
            tone="purple"
          />
          <Metric
            title="Customers"
            value={stats.totalCustomers}
            description="Unique buyers"
            icon={Users}
            tone="blue"
          />
          <Metric
            title="Low stock"
            value={stats.lowStockCount}
            description="Five units or fewer"
            icon={AlertTriangle}
            tone="rose"
            needsAttention={hasLowStock}
          />
        </div>
      </section>

      {/* ------------------------------------------------------------------ */}
      {/* Main grid: activity (left) + actions (right)                       */}
      {/* ------------------------------------------------------------------ */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        {/* Activity column */}
        <div className="space-y-6 xl:col-span-2">
          <Panel
            title="Recent orders"
            subtitle="Latest activity across vendors"
            href="/admin/orders"
            icon={ShoppingBag}
            iconClass="bg-violet-50 text-violet-700"
          >
            {stats.recentOrders.length === 0 ? (
              <EmptyState
                icon={ShoppingBag}
                title="No orders yet"
                hint="Orders placed on the marketplace will show up here."
              />
            ) : (
              <ul className="divide-y divide-slate-100">
                {stats.recentOrders.map((order) => (
                  <li
                    key={order._id}
                    className="flex items-center gap-3 px-4 py-3.5 transition-colors hover:bg-slate-50 sm:px-5"
                  >
                    <div
                      aria-hidden="true"
                      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-slate-100 text-xs font-semibold text-slate-600"
                    >
                      {initials(order.customerName)}
                    </div>

                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold text-slate-900">
                        {order.customerName || "Customer"}
                      </p>
                      <p className="mt-0.5 text-xs tabular-nums text-slate-500">
                        {order.orderNumber
                          ? `#${order.orderNumber.slice(-8)}`
                          : "Order"}
                      </p>
                    </div>

                    <div className="flex flex-col items-end gap-1.5 sm:flex-row sm:items-center sm:gap-4">
                      <span className="text-sm font-semibold tabular-nums text-slate-900">
                        ₦{order.totalPrice?.toLocaleString() ?? "0"}
                      </span>
                      <StatusBadge status={order.status} />
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Panel>

          <Panel
            title="Recent products"
            subtitle="Latest additions to the marketplace"
            href="/admin/products"
            icon={Package}
            iconClass="bg-emerald-50 text-emerald-700"
          >
            {stats.recentProducts.length === 0 ? (
              <EmptyState
                icon={Package}
                title="No products yet"
                hint="Add your first product to start building the catalog."
              />
            ) : (
              <ul className="divide-y divide-slate-100">
                {stats.recentProducts.map((product) => {
                  const lowStock = product.stock <= 5;

                  return (
                    <li
                      key={product._id}
                      className="flex items-center gap-3 px-4 py-3.5 transition-colors hover:bg-slate-50 sm:px-5"
                    >
                      <div
                        aria-hidden="true"
                        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-emerald-50 text-emerald-700"
                      >
                        <Package className="h-[18px] w-[18px]" />
                      </div>

                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-semibold text-slate-900">
                          {product.title}
                        </p>
                        <p className="mt-0.5 truncate text-xs text-slate-500">
                          Vendor: {product.vendorName || "Direct"}
                        </p>
                      </div>

                      <div className="flex flex-col items-end gap-1.5 sm:flex-row sm:items-center sm:gap-4">
                        <span className="text-sm font-semibold tabular-nums text-slate-900">
                          ₦{product.price?.toLocaleString() ?? "0"}
                        </span>
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold tabular-nums ${
                            lowStock
                              ? "bg-rose-50 text-rose-700"
                              : "bg-slate-100 text-slate-600"
                          }`}
                        >
                          {lowStock ? "Low: " : "Qty: "}
                          {product.stock}
                        </span>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </Panel>
        </div>

        {/* Side column */}
        <aside className="space-y-6">
          {alertCount > 0 && (
            <section
              aria-label="Requires attention"
              className="overflow-hidden rounded-2xl border border-slate-200 bg-white"
            >
              <header className="flex items-center justify-between border-b border-slate-100 px-4 py-3.5 sm:px-5">
                <h3 className="text-sm font-semibold text-slate-900">
                  Needs attention
                </h3>
                <span className="rounded-full bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-700">
                  {alertCount}
                </span>
              </header>

              <ul className="divide-y divide-slate-100">
                {hasPending && (
                  <li>
                    <Link
                      href="/admin/approvals"
                      className={`group flex items-start gap-3 px-4 py-4 transition-colors hover:bg-amber-50/50 sm:px-5 ${focusRing}`}
                    >
                      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-amber-100 text-amber-700">
                        <Clock className="h-[18px] w-[18px]" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-semibold text-slate-900">
                          {stats.pendingApprovals} vendor application
                          {stats.pendingApprovals === 1 ? "" : "s"} waiting
                        </p>
                        <p className="mt-1 text-xs leading-5 text-slate-500">
                          Verify documents so new merchants can start selling.
                        </p>
                        <span className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-amber-800">
                          Review applications
                          <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none" />
                        </span>
                      </div>
                    </Link>
                  </li>
                )}

                {hasLowStock && (
                  <li>
                    <Link
                      href="/admin/products?status=all"
                      className={`group flex items-start gap-3 px-4 py-4 transition-colors hover:bg-rose-50/50 sm:px-5 ${focusRing}`}
                    >
                      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-rose-100 text-rose-700">
                        <AlertTriangle className="h-[18px] w-[18px]" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-semibold text-slate-900">
                          {stats.lowStockCount} product
                          {stats.lowStockCount === 1 ? "" : "s"} low on stock
                        </p>
                        <p className="mt-1 text-xs leading-5 text-slate-500">
                          These have five units or fewer left. Consider
                          restocking.
                        </p>
                        <span className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-rose-800">
                          View products
                          <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none" />
                        </span>
                      </div>
                    </Link>
                  </li>
                )}
              </ul>
            </section>
          )}

          <section
            aria-label="Quick actions"
            className="overflow-hidden rounded-2xl border border-slate-200 bg-white"
          >
            <header className="border-b border-slate-100 px-4 py-3.5 sm:px-5">
              <h3 className="text-sm font-semibold text-slate-900">
                Quick actions
              </h3>
              <p className="text-xs text-slate-500">
                Jump to the areas you use most.
              </p>
            </header>

            <ul className="divide-y divide-slate-100">
              {quickActions.map((action) => {
                const Icon = action.icon;

                return (
                  <li key={action.title}>
                    <Link
                      href={action.href}
                      className={`group flex items-center gap-3 px-4 py-3 transition-colors hover:bg-slate-50 sm:px-5 ${focusRing}`}
                    >
                      <div
                        className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${action.iconStyle}`}
                      >
                        <Icon className="h-[18px] w-[18px]" />
                      </div>

                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-semibold text-slate-900">
                          {action.title}
                        </p>
                        <p className="truncate text-xs text-slate-500">
                          {action.description}
                        </p>
                      </div>

                      <ChevronRight className="h-4 w-4 shrink-0 text-slate-300 transition-all group-hover:translate-x-0.5 group-hover:text-shop-dark-green motion-reduce:transition-none" />
                    </Link>
                  </li>
                );
              })}
            </ul>
          </section>
        </aside>
      </div>
    </div>
  );
};

export default AdminDashboardPage;
