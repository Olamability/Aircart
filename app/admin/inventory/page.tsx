import React from "react";
import Link from "next/link";
import Image from "next/image";
import {
  Boxes,
  AlertTriangle,
  XCircle,
  Store,
  Building,
  Pencil,
  Package,
  type LucideIcon,
} from "lucide-react";

import { getAdminInventory } from "@/sanity/queries/adminQueries";
import type { Product } from "@/sanity.types";
import { urlFor } from "@/sanity/lib/image";
import FilterBar from "@/components/dashboard/FilterBar";
import EmptyState from "@/components/dashboard/EmptyState";
import { StockAdjustInput } from "@/components/dashboard/StockAdjustInput";
import { PermissionGuard } from "@/lib/permissionGuard";
import { permissions } from "@/lib/permissions";

/* -------------------------------------------------------------------------- */
/*  Types                                                                     */
/* -------------------------------------------------------------------------- */

interface AdminInventoryPageProps {
  searchParams: Promise<{
    query?: string;
    stockStatus?: string;
    ownership?: string;
  }>;
}

interface InventoryProduct {
  _id: string;
  title: string;
  image?: Product["image"];
  price?: number;
  stock: number;
  isPlatformOwned?: boolean;
  isOutOfStock?: boolean;
  isLowStock?: boolean;
  vendor?: { businessName?: string } | null;
}

type StockState = "out" | "low" | "ok";

/* -------------------------------------------------------------------------- */
/*  Helpers                                                                   */
/* -------------------------------------------------------------------------- */

const LOW_STOCK_THRESHOLD = 5;
/** Units at which a product's stock meter shows as full. */
const METER_CEILING = 20;

const focusRing =
  "outline-none focus-visible:ring-2 focus-visible:ring-[#3B9C3C]/50 focus-visible:ring-offset-2";

const getStockState = (p: InventoryProduct): StockState => {
  if (p.isOutOfStock || p.stock <= 0) return "out";
  if (p.isLowStock || p.stock <= LOW_STOCK_THRESHOLD) return "low";
  return "ok";
};

const stockStyles: Record<
  StockState,
  { label: string; pill: string; dot: string; bar: string; text: string }
> = {
  out: {
    label: "Out of stock",
    pill: "bg-rose-50 text-rose-700 ring-rose-200",
    dot: "bg-rose-500",
    bar: "bg-rose-500",
    text: "text-rose-700",
  },
  low: {
    label: "Low stock",
    pill: "bg-amber-50 text-amber-700 ring-amber-200",
    dot: "bg-amber-500",
    bar: "bg-amber-400",
    text: "text-amber-700",
  },
  ok: {
    label: "In stock",
    pill: "bg-emerald-50 text-emerald-700 ring-emerald-200",
    dot: "bg-emerald-500",
    bar: "bg-emerald-500",
    text: "text-emerald-700",
  },
};

const thumbUrl = (p: InventoryProduct, size: number) =>
  p.image && p.image[0]
    ? urlFor(p.image[0]).width(size).height(size).url()
    : null;

const naira = (n?: number) => `₦${(n ?? 0).toLocaleString("en-NG")}`;

/* -------------------------------------------------------------------------- */
/*  Small components                                                          */
/* -------------------------------------------------------------------------- */

const ProductThumb = ({
  product,
  size = 44,
}: {
  product: InventoryProduct;
  size?: number;
}) => {
  const url = thumbUrl(product, size * 2);
  return (
    <div
      className="relative shrink-0 overflow-hidden rounded-xl border border-slate-200 bg-slate-100"
      style={{ width: size, height: size }}
    >
      {url ? (
        <Image
          src={url}
          alt={product.title}
          fill
          sizes={`${size}px`}
          className="object-cover"
        />
      ) : (
        <div className="flex h-full w-full items-center justify-center text-slate-400">
          <Package className="h-5 w-5" />
        </div>
      )}
    </div>
  );
};

const StockPill = ({ state }: { state: StockState }) => {
  const s = stockStyles[state];
  return (
    <span
      className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ring-inset ${s.pill}`}
    >
      <span
        aria-hidden="true"
        className={`h-1.5 w-1.5 rounded-full ${s.dot}`}
      />
      {s.label}
    </span>
  );
};

const StockMeter = ({ stock, state }: { stock: number; state: StockState }) => {
  const width = Math.min(Math.max(stock, 0) / METER_CEILING, 1) * 100;
  return (
    <div
      role="meter"
      aria-label="Units in stock"
      aria-valuenow={stock}
      aria-valuemin={0}
      aria-valuemax={METER_CEILING}
      className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100"
    >
      <div
        className={`h-full rounded-full ${stockStyles[state].bar}`}
        style={{ width: `${width}%` }}
      />
    </div>
  );
};

const OwnershipTag = ({ product }: { product: InventoryProduct }) =>
  product.isPlatformOwned ? (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md bg-emerald-50 px-2 py-1 text-xs font-semibold text-[#063C28] ring-1 ring-inset ring-emerald-200/70">
      <Building className="h-3 w-3" />
      Platform
    </span>
  ) : (
    <span className="inline-flex max-w-full items-center gap-1.5 rounded-md bg-slate-100 px-2 py-1 text-xs font-medium text-slate-700">
      <Store className="h-3 w-3 shrink-0 text-slate-400" />
      <span className="truncate">
        {product.vendor?.businessName || "Merchant"}
      </span>
    </span>
  );

const EditLink = ({
  id,
  compact = false,
}: {
  id: string;
  compact?: boolean;
}) => (
  <Link
    href={`/admin/products/${id}/edit`}
    className={`inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700 transition-colors hover:border-slate-300 hover:bg-slate-50 ${focusRing} ${
      compact ? "h-9 w-9" : "h-9 px-3"
    }`}
    aria-label={compact ? "Edit product" : undefined}
  >
    <Pencil className="h-3.5 w-3.5" />
    {!compact && "Edit"}
  </Link>
);

type KpiProps = {
  title: string;
  value: number;
  hint: string;
  icon: LucideIcon;
  iconClass: string;
  href: string;
  active?: boolean;
};

const Kpi = ({
  title,
  value,
  hint,
  icon: Icon,
  iconClass,
  href,
  active = false,
}: KpiProps) => (
  <Link
    href={href}
    aria-current={active ? "true" : undefined}
    className={`group relative block bg-white p-4 transition-colors hover:bg-slate-50 sm:p-5 ${focusRing} ${
      active ? "bg-slate-50" : ""
    }`}
  >
    {active && (
      <span
        aria-hidden="true"
        className="absolute inset-x-0 top-0 h-0.5 bg-[#063C28]"
      />
    )}
    <div
      className={`flex h-9 w-9 items-center justify-center rounded-lg ${iconClass}`}
    >
      <Icon className="h-[18px] w-[18px]" />
    </div>
    <p className="mt-4 text-3xl font-semibold tabular-nums tracking-tight text-slate-900">
      {value.toLocaleString()}
    </p>
    <p className="mt-1 text-sm font-medium text-slate-700">{title}</p>
    <p className="mt-0.5 text-xs text-slate-400">{hint}</p>
  </Link>
);

/* -------------------------------------------------------------------------- */
/*  Page                                                                      */
/* -------------------------------------------------------------------------- */

const AdminInventoryPage = async ({
  searchParams,
}: AdminInventoryPageProps) => {
  const sp = await searchParams;
  const {
    products: rawProducts,
    totalCount,
    lowStockCount,
    outOfStockCount,
  } = await getAdminInventory({
    query: sp.query,
    stockStatus: sp.stockStatus,
    ownership: sp.ownership,
  });

  const products = rawProducts as InventoryProduct[];
  const platformOwnedCount = products.filter((p) => p.isPlatformOwned).length;

  const healthyCount = Math.max(
    totalCount - lowStockCount - outOfStockCount,
    0,
  );
  const healthTotal = healthyCount + lowStockCount + outOfStockCount;
  const share = (n: number) => (healthTotal > 0 ? (n / healthTotal) * 100 : 0);

  const filters = [
    {
      key: "stockStatus",
      label: "Stock Level",
      options: [
        { label: "All Levels", value: "all" },
        { label: "Low Stock (≤ 5)", value: "low" },
        { label: "Out of Stock (0)", value: "out" },
        { label: "Healthy (> 5)", value: "in_stock" },
      ],
    },
    {
      key: "ownership",
      label: "Ownership",
      options: [
        { label: "All Listings", value: "all" },
        { label: "Platform Direct", value: "platform" },
        { label: "Vendor Listings", value: "vendor" },
      ],
    },
  ];

  const hasFilters =
    Boolean(sp.query) ||
    (sp.stockStatus && sp.stockStatus !== "all") ||
    (sp.ownership && sp.ownership !== "all");

  return (
    <PermissionGuard permission={permissions.inventory_view}>
      <div className="space-y-5 pb-12 sm:space-y-6">
        {/* Header */}
        <header className="flex flex-col gap-1">
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 sm:text-3xl">
            Inventory
          </h1>
          <p className="max-w-2xl text-sm leading-6 text-slate-500">
            Track stock across in-house products and merchant listings, and
            adjust quantities as they change.
          </p>
        </header>

        {/* KPI strip: each cell doubles as a quick filter */}
        <section
          aria-label="Inventory overview"
          className="grid grid-cols-2 gap-px overflow-hidden rounded-2xl border border-slate-200 bg-slate-200 lg:grid-cols-4"
        >
          <Kpi
            title="Total SKUs"
            value={totalCount}
            hint="Active listings"
            icon={Boxes}
            iconClass="bg-emerald-50 text-emerald-700"
            href="?stockStatus=all"
            active={!sp.stockStatus || sp.stockStatus === "all"}
          />
          <Kpi
            title="Low stock"
            value={lowStockCount}
            hint="5 or fewer units left"
            icon={AlertTriangle}
            iconClass="bg-amber-50 text-amber-700"
            href="?stockStatus=low"
            active={sp.stockStatus === "low"}
          />
          <Kpi
            title="Out of stock"
            value={outOfStockCount}
            hint="Restock now"
            icon={XCircle}
            iconClass="bg-rose-50 text-rose-700"
            href="?stockStatus=out"
            active={sp.stockStatus === "out"}
          />
          <Kpi
            title="Platform products"
            value={platformOwnedCount}
            hint="Direct inventory in view"
            icon={Building}
            iconClass="bg-sky-50 text-sky-700"
            href="?ownership=platform"
            active={sp.ownership === "platform"}
          />
        </section>

        {/* Stock health */}
        {healthTotal > 0 && (
          <section
            aria-label="Stock health"
            className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5"
          >
            <div className="flex flex-col gap-1 sm:flex-row sm:items-baseline sm:justify-between">
              <h2 className="text-sm font-semibold text-slate-900">
                Stock health
              </h2>
              <p className="text-xs text-slate-500">
                {Math.round(share(healthyCount))}% of listings are healthy
              </p>
            </div>

            <div
              role="img"
              aria-label={`${healthyCount} healthy, ${lowStockCount} low stock, ${outOfStockCount} out of stock`}
              className="mt-3 flex h-2.5 w-full gap-0.5 overflow-hidden rounded-full bg-slate-100"
            >
              {healthyCount > 0 && (
                <div
                  className="h-full min-w-1 rounded-l-full bg-emerald-500"
                  style={{ width: `${share(healthyCount)}%` }}
                />
              )}
              {lowStockCount > 0 && (
                <div
                  className="h-full min-w-1 bg-amber-400"
                  style={{ width: `${share(lowStockCount)}%` }}
                />
              )}
              {outOfStockCount > 0 && (
                <div
                  className="h-full min-w-1 rounded-r-full bg-rose-500"
                  style={{ width: `${share(outOfStockCount)}%` }}
                />
              )}
            </div>

            <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-1.5 text-xs text-slate-600">
              {[
                { label: "Healthy", n: healthyCount, dot: "bg-emerald-500" },
                { label: "Low stock", n: lowStockCount, dot: "bg-amber-400" },
                {
                  label: "Out of stock",
                  n: outOfStockCount,
                  dot: "bg-rose-500",
                },
              ].map((item) => (
                <li key={item.label} className="flex items-center gap-1.5">
                  <span
                    aria-hidden="true"
                    className={`h-2 w-2 rounded-full ${item.dot}`}
                  />
                  {item.label}
                  <span className="font-semibold tabular-nums text-slate-900">
                    {item.n.toLocaleString()}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}

        <FilterBar
          searchPlaceholder="Search products by title..."
          filters={filters}
        />

        {products.length === 0 ? (
          <EmptyState
            icon={Boxes}
            title="No inventory records found"
            description="No catalog products match the specified stock level or ownership filters."
          />
        ) : (
          <section aria-label="Inventory list" className="space-y-3">
            <p className="text-xs text-slate-500" aria-live="polite">
              Showing{" "}
              <span className="font-semibold text-slate-700">
                {products.length.toLocaleString()}
              </span>{" "}
              product{products.length === 1 ? "" : "s"}
              {hasFilters ? " matching your filters" : ""}
            </p>

            {/* Table (xl and up) */}
            <div className="hidden overflow-hidden rounded-2xl border border-slate-200 bg-white xl:block">
              <table className="w-full text-left text-sm text-slate-600">
                <thead className="border-b border-slate-200 bg-slate-50/80 text-xs font-medium text-slate-500">
                  <tr>
                    <th scope="col" className="px-5 py-3">
                      Product
                    </th>
                    <th scope="col" className="px-4 py-3">
                      Ownership
                    </th>
                    <th scope="col" className="px-4 py-3">
                      Price
                    </th>
                    <th scope="col" className="w-56 px-4 py-3">
                      Stock
                    </th>
                    <th scope="col" className="px-4 py-3">
                      Adjust stock
                    </th>
                    <th scope="col" className="px-5 py-3 text-right">
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {products.map((prod) => {
                    const state = getStockState(prod);
                    return (
                      <tr
                        key={prod._id}
                        className="transition-colors hover:bg-slate-50/70"
                      >
                        <td className="px-5 py-3.5">
                          <div className="flex min-w-0 items-center gap-3">
                            <ProductThumb product={prod} />
                            <div className="min-w-0">
                              <Link
                                href={`/admin/products/${prod._id}/edit`}
                                className={`block max-w-[260px] truncate rounded font-semibold text-slate-900 hover:text-[#063C28] ${focusRing}`}
                              >
                                {prod.title}
                              </Link>
                              <span className="text-xs tabular-nums text-slate-400">
                                ID {prod._id.slice(0, 8)}
                              </span>
                            </div>
                          </div>
                        </td>

                        <td className="max-w-[180px] px-4 py-3.5">
                          <OwnershipTag product={prod} />
                        </td>

                        <td className="whitespace-nowrap px-4 py-3.5 font-semibold tabular-nums text-slate-900">
                          {naira(prod.price)}
                        </td>

                        <td className="px-4 py-3.5">
                          <div className="space-y-2">
                            <div className="flex items-center justify-between gap-3">
                              <StockPill state={state} />
                              <span className="text-sm font-semibold tabular-nums text-slate-900">
                                {prod.stock}
                                <span className="ml-1 text-xs font-medium text-slate-400">
                                  units
                                </span>
                              </span>
                            </div>
                            <StockMeter stock={prod.stock} state={state} />
                          </div>
                        </td>

                        <td className="px-4 py-3.5">
                          <StockAdjustInput
                            productId={prod._id}
                            currentStock={prod.stock}
                            productTitle={prod.title}
                          />
                        </td>

                        <td className="px-5 py-3.5 text-right">
                          <EditLink id={prod._id} />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Cards (below xl): 1 column on phones, 2 on tablets */}
            <ul className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:hidden">
              {products.map((prod) => {
                const state = getStockState(prod);
                return (
                  <li
                    key={prod._id}
                    className="flex min-w-0 flex-col gap-4 rounded-2xl border border-slate-200 bg-white p-4"
                  >
                    <div className="flex items-start gap-3">
                      <ProductThumb product={prod} size={56} />

                      <div className="min-w-0 flex-1">
                        <Link
                          href={`/admin/products/${prod._id}/edit`}
                          className={`line-clamp-2 rounded text-sm font-semibold leading-5 text-slate-900 hover:text-[#063C28] ${focusRing}`}
                        >
                          {prod.title}
                        </Link>
                        <p className="mt-1 text-sm font-semibold tabular-nums text-slate-700">
                          {naira(prod.price)}
                        </p>
                      </div>

                      <EditLink id={prod._id} compact />
                    </div>

                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-3">
                        <StockPill state={state} />
                        <span className="text-sm font-semibold tabular-nums text-slate-900">
                          {prod.stock}
                          <span className="ml-1 text-xs font-medium text-slate-400">
                            units
                          </span>
                        </span>
                      </div>
                      <StockMeter stock={prod.stock} state={state} />
                    </div>

                    <div className="mt-auto flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3">
                      <div className="min-w-0 max-w-full">
                        <OwnershipTag product={prod} />
                      </div>
                      <StockAdjustInput
                        productId={prod._id}
                        currentStock={prod.stock}
                        productTitle={prod.title}
                      />
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        )}
      </div>
    </PermissionGuard>
  );
};

export default AdminInventoryPage;
