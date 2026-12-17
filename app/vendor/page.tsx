import Link from "next/link";
import Image from "next/image";
import {
  Store,
  Package,
  ShoppingBag,
  AlertTriangle,
  PlusCircle,
  ArrowRight,
  TrendingUp,
  Warehouse,
  UserCheck,
  Clock,
  XCircle,
} from "lucide-react";
import { getCurrentVendor } from "@/lib/vendor";
import { getCurrentVendorCapability } from "@/lib/capabilities";
import {
  getVendorDashboardStats,
  getVendorTelemetry,
} from "@/sanity/queries/vendorQueries";
import { urlFor } from "@/sanity/lib/image";
import DashboardHeader from "@/components/dashboard/DashboardHeader";
import StatsCard from "@/components/dashboard/StatsCard";
import StatusBadge from "@/components/dashboard/StatusBadge";
const VendorDashboardPage = async () => {
  const [vendor, capabilityAuth] = await Promise.all([
    getCurrentVendor(),
    getCurrentVendorCapability(),
  ]);

  if (capabilityAuth?.capabilityStatus === "suspended") {
    return (
      <div className="space-y-8 pb-12">
        <DashboardHeader
          title={`${vendor?.businessName || "Merchant"} Store Overview`}
          description="Your vendor operational capability is currently suspended."
          badge={<StatusBadge status="suspended" />}
        />

        <div className="rounded-xl border border-rose-200 bg-rose-50/70 p-6 space-y-4">
          <div className="flex items-start gap-4">
            <div className="rounded-full bg-rose-100 p-3 text-rose-700 shrink-0">
              <AlertTriangle className="h-6 w-6" />
            </div>
            <div className="space-y-1">
              <h3 className="text-base font-semibold text-rose-950">
                Vendor Capability Suspended
              </h3>
              <p className="text-sm text-rose-800 leading-relaxed max-w-2xl">
                {capabilityAuth.statusReason ||
                  "Your vendor operational access is currently suspended by a platform administrator. Product creation, inventory management, and fulfillment operations are paused."}
              </p>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (!vendor) {
    return (
      <div className="py-12 max-w-xl mx-auto text-center space-y-4">
        {" "}
        <div className="h-16 w-16 bg-emerald-50 text-shop-dark-green rounded-full flex items-center justify-center mx-auto">
          {" "}
          <Store className="h-8 w-8" />{" "}
        </div>{" "}
        <h2 className="text-2xl font-bold text-slate-900">
          {" "}
          Welcome to Merchant Portal{" "}
        </h2>{" "}
        <p className="text-sm text-slate-500">
          {" "}
          Your merchant profile has not been fully configured yet. Set up your
          business profile to begin listing products.{" "}
        </p>{" "}
        <Link
          href="/vendor/profile"
          className="inline-flex items-center gap-2 rounded-lg bg-shop-dark-green px-5 py-2.5 text-sm font-semibold text-white hover:bg-shop-light-green transition"
        >
          {" "}
          <UserCheck className="h-4 w-4" /> Complete Store Profile{" "}
        </Link>{" "}
      </div>
    );
  }

  if (vendor.status === "pending") {
    return (
      <div className="space-y-8 pb-12">
        <DashboardHeader
          title={`${vendor.businessName} Store Overview`}
          description="Your merchant store application is currently under review by our administrative team."
          badge={<StatusBadge status="pending" />}
        />

        <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-6 space-y-4">
          <div className="flex items-start gap-4">
            <div className="rounded-full bg-amber-100 p-3 text-amber-700 shrink-0">
              <Clock className="h-6 w-6" />
            </div>
            <div className="space-y-1">
              <h3 className="text-base font-semibold text-amber-950">
                Application Status: Pending Administrative Approval
              </h3>
              <p className="text-sm text-amber-800 leading-relaxed max-w-2xl">
                Thank you for submitting your merchant store profile. Your application has been received and is awaiting administrative verification. While your account is pending, catalog product creation, stock updates, and order fulfillment are restricted.
              </p>
            </div>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs space-y-3">
          <h3 className="text-base font-semibold text-slate-900">
            What you can do right now
          </h3>
          <p className="text-sm text-slate-600 max-w-2xl leading-relaxed">
            Ensure your store profile, business description, and brand logo are accurate and up to date to expedite the verification process.
          </p>
          <div className="pt-2">
            <Link
              href="/vendor/profile"
              className="inline-flex items-center gap-2 rounded-lg bg-shop-dark-green px-5 py-2.5 text-sm font-semibold text-white hover:bg-shop-light-green transition"
            >
              <UserCheck className="h-4 w-4" />
              Manage Store Profile
            </Link>
          </div>
        </div>
      </div>
    );
  }

  if (vendor.status === "rejected") {
    return (
      <div className="space-y-8 pb-12">
        <DashboardHeader
          title={`${vendor.businessName} Store Overview`}
          description="Your merchant store application has been reviewed."
          badge={<StatusBadge status="rejected" />}
        />

        <div className="rounded-xl border border-rose-200 bg-rose-50/70 p-6 space-y-4">
          <div className="flex items-start gap-4">
            <div className="rounded-full bg-rose-100 p-3 text-rose-700 shrink-0">
              <XCircle className="h-6 w-6" />
            </div>
            <div className="space-y-1">
              <h3 className="text-base font-semibold text-rose-950">
                Application Not Approved
              </h3>
              <p className="text-sm text-rose-800 leading-relaxed max-w-2xl">
                Your merchant store application was reviewed and could not be approved at this time.
                Please review the reason below and contact platform support if you believe this is an error.
              </p>
            </div>
          </div>
        </div>

        {vendor.rejectionReason && (
          <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs space-y-2">
            <h3 className="text-sm font-semibold text-slate-700">Reason provided by reviewer</h3>
            <p className="text-sm text-slate-600 leading-relaxed">{vendor.rejectionReason}</p>
          </div>
        )}

        <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs space-y-3">
          <h3 className="text-base font-semibold text-slate-900">What you can do</h3>
          <p className="text-sm text-slate-600 max-w-2xl leading-relaxed">
            Update your store profile with accurate business information and ensure all required
            details are complete. Contact platform support to request reconsideration.
          </p>
          <div className="pt-2">
            <Link
              href="/vendor/profile"
              className="inline-flex items-center gap-2 rounded-lg bg-shop-dark-green px-5 py-2.5 text-sm font-semibold text-white hover:bg-shop-light-green transition"
            >
              <UserCheck className="h-4 w-4" />
              Review Store Profile
            </Link>
          </div>
        </div>
      </div>
    );
  }

  if (vendor.status === "suspended") {
    return (
      <div className="space-y-8 pb-12">
        <DashboardHeader
          title={`${vendor.businessName} Store Overview`}
          description="Your merchant store has been temporarily suspended."
          badge={<StatusBadge status="suspended" />}
        />

        <div className="rounded-xl border border-rose-200 bg-rose-50/70 p-6 space-y-4">
          <div className="flex items-start gap-4">
            <div className="rounded-full bg-rose-100 p-3 text-rose-700 shrink-0">
              <AlertTriangle className="h-6 w-6" />
            </div>
            <div className="space-y-1">
              <h3 className="text-base font-semibold text-rose-950">
                Store Account Suspended
              </h3>
              <p className="text-sm text-rose-800 leading-relaxed max-w-2xl">
                Your merchant store account is currently suspended by a platform administrator. Your catalog products are hidden from the marketplace, and product creation, inventory management, and fulfillment operations are paused.
              </p>
            </div>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs space-y-3">
          <h3 className="text-base font-semibold text-slate-900">
            Next steps
          </h3>
          <p className="text-sm text-slate-600 max-w-2xl leading-relaxed">
            Please reach out to the platform administration or support team to address compliance or verification questions regarding your merchant account.
          </p>
          <div className="pt-2">
            <Link
              href="/vendor/profile"
              className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 transition"
            >
              <UserCheck className="h-4 w-4" />
              View Store Profile
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const [stats, telemetry] = await Promise.all([
    getVendorDashboardStats(vendor._id),
    getVendorTelemetry(vendor._id),
  ]);
  return (
    <div className="space-y-8 pb-12">
      {" "}
      {/* Header */}{" "}
      <DashboardHeader
        title={`${vendor.businessName} Store Overview`}
        description="Monitor your inventory levels, fulfillment orders, and store sales performance."
        badge={<StatusBadge status={vendor.status || "approved"} />}
      >
        {" "}
        <Link
          href="/vendor/products/new"
          className="inline-flex items-center gap-2 rounded-lg bg-shop-dark-green px-4 py-2 text-sm font-semibold text-white shadow-xs hover:bg-shop-light-green transition"
        >
          {" "}
          <PlusCircle className="h-4 w-4" /> Add Product{" "}
        </Link>{" "}
      </DashboardHeader>{" "}
      {/* Low Stock Alert Banner */}{" "}
      {stats.lowStockCount > 0 && (
        <div className="flex items-center justify-between rounded-xl border border-amber-200 bg-amber-50/70 p-4">
          {" "}
          <div className="flex items-center gap-3">
            {" "}
            <AlertTriangle className="h-5 w-5 text-amber-600 shrink-0" />{" "}
            <div>
              {" "}
              <h4 className="text-sm font-semibold text-amber-900">
                {" "}
                {stats.lowStockCount} Product{" "}
                {stats.lowStockCount > 1 ? "s" : ""} Below 5 Units{" "}
              </h4>{" "}
              <p className="text-xs text-amber-700 mt-0.5">
                {" "}
                Replenish inventory to avoid fulfillment delays and out-of-stock
                delisting.{" "}
              </p>{" "}
            </div>{" "}
          </div>{" "}
          <Link
            href="/vendor/inventory"
            className="text-xs font-bold text-amber-900 underline hover:text-amber-700"
          >
            {" "}
            Update Stock{" "}
          </Link>{" "}
        </div>
      )}{" "}
      {/* KPI Cards */}{" "}
      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-4">
        {" "}
        <StatsCard
          title="Listed Products"
          value={stats.totalProducts}
          icon={Package}
          color="green"
          description="Total store inventory"
        />{" "}
        <StatsCard
          title="Active & Ready"
          value={stats.activeProducts}
          icon={TrendingUp}
          color="blue"
          description="Available on storefront"
        />{" "}
        <StatsCard
          title="Store Orders"
          value={stats.totalOrders}
          icon={ShoppingBag}
          color="purple"
          description="Orders containing your items"
        />{" "}
        <StatsCard
          title="Gross Revenue"
          value={`₦${telemetry.grossRevenue.toLocaleString()}`}
          icon={TrendingUp}
          color="amber"
          description="Completed sales"
        />{" "}
      </div>{" "}
      {/* Quick Action Navigation */}{" "}
      <div>
        {" "}
        <h3 className="text-base font-semibold text-slate-900 mb-3">
          {" "}
          Merchant Quick Actions{" "}
        </h3>{" "}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
          {" "}
          {/* Add Product */}{" "}
          <Link
            href="/vendor/products/new"
            className="flex flex-col items-center justify-center p-4 rounded-xl border border-slate-200 bg-white hover:border-emerald-300 hover:shadow-xs transition text-center group"
          >
            {" "}
            <div className="p-2.5 rounded-lg bg-emerald-50 text-shop-dark-green group-hover:scale-105 transition">
              {" "}
              <PlusCircle className="h-5 w-5" />{" "}
            </div>{" "}
            <span className="mt-2 text-xs font-semibold text-slate-800">
              {" "}
              Add Product{" "}
            </span>{" "}
          </Link>{" "}
          {/* Manage Products */}{" "}
          <Link
            href="/vendor/products"
            className="flex flex-col items-center justify-center p-4 rounded-xl border border-slate-200 bg-white hover:border-emerald-300 hover:shadow-xs transition text-center group"
          >
            {" "}
            <div className="p-2.5 rounded-lg bg-sky-50 text-sky-700 group-hover:scale-105 transition">
              {" "}
              <Package className="h-5 w-5" />{" "}
            </div>{" "}
            <span className="mt-2 text-xs font-semibold text-slate-800">
              {" "}
              Manage Products{" "}
            </span>{" "}
          </Link>{" "}
          {/* Inventory */}{" "}
          <Link
            href="/vendor/inventory"
            className="flex flex-col items-center justify-center p-4 rounded-xl border border-slate-200 bg-white hover:border-emerald-300 hover:shadow-xs transition text-center group"
          >
            {" "}
            <div className="p-2.5 rounded-lg bg-amber-50 text-amber-700 group-hover:scale-105 transition">
              {" "}
              <Warehouse className="h-5 w-5" />{" "}
            </div>{" "}
            <span className="mt-2 text-xs font-semibold text-slate-800">
              {" "}
              Inventory{" "}
            </span>{" "}
          </Link>{" "}
          {/* Orders */}{" "}
          <Link
            href="/vendor/orders"
            className="flex flex-col items-center justify-center p-4 rounded-xl border border-slate-200 bg-white hover:border-emerald-300 hover:shadow-xs transition text-center group"
          >
            {" "}
            <div className="p-2.5 rounded-lg bg-purple-50 text-purple-700 group-hover:scale-105 transition">
              {" "}
              <ShoppingBag className="h-5 w-5" />{" "}
            </div>{" "}
            <span className="mt-2 text-xs font-semibold text-slate-800">
              {" "}
              View Orders{" "}
            </span>{" "}
          </Link>{" "}
          {/* Store Profile */}{" "}
          <Link
            href="/vendor/profile"
            className="flex flex-col items-center justify-center p-4 rounded-xl border border-slate-200 bg-white hover:border-emerald-300 hover:shadow-xs transition text-center group"
          >
            {" "}
            <div className="p-2.5 rounded-lg bg-teal-50 text-teal-700 group-hover:scale-105 transition">
              {" "}
              <Store className="h-5 w-5" />{" "}
            </div>{" "}
            <span className="mt-2 text-xs font-semibold text-slate-800">
              {" "}
              Store Profile{" "}
            </span>{" "}
          </Link>{" "}
        </div>{" "}
      </div>{" "}
      {/* Recent Store Orders & Low Stock Feed */}{" "}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {" "}
        {/* Recent Store Orders */}{" "}
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
          {" "}
          <div className="flex items-center justify-between mb-4">
            {" "}
            <div>
              {" "}
              <h3 className="text-base font-semibold text-slate-900">
                {" "}
                Recent Customer Orders{" "}
              </h3>{" "}
              <p className="text-xs text-slate-500">
                {" "}
                Orders placed for your store products{" "}
              </p>{" "}
            </div>{" "}
            <Link
              href="/vendor/orders"
              className="inline-flex items-center gap-1 text-xs font-semibold text-shop-dark-green hover:underline"
            >
              {" "}
              View All <ArrowRight className="h-3 w-3" />{" "}
            </Link>{" "}
          </div>{" "}
          {stats.recentOrders.length === 0 ? (
            <p className="py-8 text-center text-sm text-slate-400">
              {" "}
              No orders received for your store yet.{" "}
            </p>
          ) : (
            <div className="divide-y divide-slate-100">
              {" "}
              {stats.recentOrders.map((ord) => (
                <div
                  key={ord._id}
                  className="py-3 flex items-center justify-between text-sm"
                >
                  {" "}
                  <div>
                    {" "}
                    <span className="font-semibold text-slate-900">
                      {" "}
                      {ord.orderNumber
                        ? `#${ord.orderNumber.slice(-8)}`
                        : "Order"}{" "}
                    </span>{" "}
                    <p className="text-xs text-slate-500">
                      {" "}
                      {ord.customerName || "Customer"}{" "}
                    </p>{" "}
                  </div>{" "}
                  <div className="flex items-center gap-3">
                    {" "}
                    <span className="font-medium text-slate-900">
                      {" "}
                      ₦{" "}
                      {ord.vendorTotal
                        ? ord.vendorTotal.toLocaleString()
                        : "0"}{" "}
                    </span>{" "}
                    <StatusBadge status={ord.status || "pending"} />{" "}
                  </div>{" "}
                </div>
              ))}{" "}
            </div>
          )}{" "}
        </div>{" "}
        {/* Low Stock Items */}{" "}
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
          {" "}
          <div className="flex items-center justify-between mb-4">
            {" "}
            <div>
              {" "}
              <h3 className="text-base font-semibold text-slate-900">
                {" "}
                Low Stock Monitor{" "}
              </h3>{" "}
              <p className="text-xs text-slate-500">
                {" "}
                Items requiring restocking soon{" "}
              </p>{" "}
            </div>{" "}
            <Link
              href="/vendor/inventory"
              className="inline-flex items-center gap-1 text-xs font-semibold text-shop-dark-green hover:underline"
            >
              {" "}
              Inventory <ArrowRight className="h-3 w-3" />{" "}
            </Link>{" "}
          </div>{" "}
          {stats.lowStockItems.length === 0 ? (
            <p className="py-8 text-center text-sm text-slate-400">
              {" "}
              All inventory levels are healthy (greater than 5 units).{" "}
            </p>
          ) : (
            <div className="divide-y divide-slate-100">
              {" "}
              {stats.lowStockItems.map((item) => {
                const img =
                  item.image && item.image[0]
                    ? urlFor(item.image[0]).width(48).height(48).url()
                    : null;
                return (
                  <div
                    key={item._id}
                    className="py-3 flex items-center justify-between gap-3"
                  >
                    {" "}
                    <div className="flex items-center gap-3 min-w-0">
                      {" "}
                      <div className="relative h-9 w-9 rounded-lg border border-slate-200 bg-slate-50 overflow-hidden shrink-0">
                        {" "}
                        {img ? (
                          <Image
                            src={img}
                            alt={item.title}
                            fill
                            className="object-cover"
                          />
                        ) : (
                          <Package className="h-4 w-4 m-auto text-slate-400" />
                        )}{" "}
                      </div>{" "}
                      <span className="font-medium text-slate-900 text-sm truncate max-w-[200px]">
                        {" "}
                        {item.title}{" "}
                      </span>{" "}
                    </div>{" "}
                    <div className="flex items-center gap-3">
                      {" "}
                      <span
                        className={`text-xs font-bold px-2 py-0.5 rounded ${item.stock === 0 ? "bg-rose-100 text-rose-800" : "bg-amber-100 text-amber-800"}`}
                      >
                        {" "}
                        {item.stock === 0
                          ? "Out of Stock"
                          : `${item.stock} left`}{" "}
                      </span>{" "}
                      <Link
                        href={`/vendor/products/${item._id}/edit`}
                        className="text-xs font-semibold text-shop-dark-green hover:underline"
                      >
                        {" "}
                        Edit{" "}
                      </Link>{" "}
                    </div>{" "}
                  </div>
                );
              })}{" "}
            </div>
          )}{" "}
        </div>{" "}
      </div>{" "}
    </div>
  );
};
export default VendorDashboardPage;
