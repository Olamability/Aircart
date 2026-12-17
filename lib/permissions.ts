export const roles = {
  customer: "customer",
  vendor: "vendor",
  admin: "admin",
  super_admin: "super_admin",
  product_manager: "product_manager",
} as const;

export const logisticsRoles = {
  logistics_support: "logistics_support",
  logistics_dispatcher: "logistics_dispatcher",
  logistics_manager: "logistics_manager",
} as const;

// Independent operational capabilities decoupled from platform administrative roles.
export const operationalCapabilities = {
  vendor: "vendor",
  driver: "driver",
  rider: "rider",
} as const;

export const permissions = {
  // Marketplace products
  products_view: "products.view",
  products_create: "products.create",
  products_update: "products.update",
  products_delete: "products.delete",
  products_publish: "products.publish",

  // Vendors
  vendors_view: "vendors.view",
  vendors_create: "vendors.create",
  vendors_update: "vendors.update",
  vendors_delete: "vendors.delete",
  vendors_approve: "vendors.approve",
  vendors_suspend: "vendors.suspend",

  // Categories
  categories_view: "categories.view",
  categories_create: "categories.create",
  categories_update: "categories.update",
  categories_delete: "categories.delete",

  // Brands
  brands_view: "brands.view",
  brands_create: "brands.create",
  brands_update: "brands.update",
  brands_delete: "brands.delete",

  // Orders
  orders_view: "orders.view",
  orders_update: "orders.update",

  // Customers
  customers_view: "customers.view",
  customers_update: "customers.update",
  customers_suspend: "customers.suspend",

  // Services
  services_view: "services.view",
  services_create: "services.create",
  services_update: "services.update",
  services_delete: "services.delete",

  // Inventory
  inventory_view: "inventory.view",
  inventory_update: "inventory.update",

  // Platform settings
  settings_manage: "settings.manage",

  // Vendor profile
  vendor_profile_view: "vendor_profile.view",
  vendor_profile_update: "vendor_profile.update",

  // Approvals
  approvals_view: "approvals.view",
  approvals_manage: "approvals.manage",

  // Reviews
  reviews_view: "reviews.view",
  reviews_moderate: "reviews.moderate",

  // Transactions
  transactions_view: "transactions.view",

  // Compliance
  compliance_view: "compliance.view",
  compliance_manage: "compliance.manage",

  // Disputes
  disputes_view: "disputes.view",
  disputes_manage: "disputes.manage",

  // Existing marketplace/vendor shipping permissions.
  // These are intentionally separate from Spaazr Logistics.
  shipping_view: "shipping.view",
  shipping_manage: "shipping.manage",

  // Platform telemetry and financial oversight
  telemetry_view: "telemetry.view",
  ledger_view: "ledger.view",

  platform_metrics: "platform.metrics",
  platform_fees: "platform.fees",

  // Platform administration
  admin_manage: "admin.manage",
  role_delegation: "role.delegation",
  webhooks_manage: "webhooks.manage",
  platform_settings: "platform.settings",

  // =========================================================
  // SPAAZR LOGISTICS PERMISSIONS
  // =========================================================

  // Shipment operations
  logistics_shipments_view: "logistics.shipments.view",
  logistics_dashboard_view: "logistics.dashboard.view",
  logistics_shipments_manage: "logistics.shipments.manage",

  // Dispatch and assignments
  logistics_dispatch_view: "logistics.dispatch.view",
  logistics_dispatch_manage: "logistics.dispatch.manage",
  logistics_assignments_view: "logistics.assignments.view",
  logistics_assignments_manage: "logistics.assignments.manage",

  // Driver operations
  logistics_drivers_view: "logistics.drivers.view",
  logistics_drivers_manage: "logistics.drivers.manage",
  logistics_driver_verification: "logistics.drivers.verify",

  // Vehicles
  logistics_vehicles_view: "logistics.vehicles.view",
  logistics_vehicles_manage: "logistics.vehicles.manage",

  // Tracking and delivery execution
  logistics_tracking_view: "logistics.tracking.view",
  logistics_location_update: "logistics.location.update",
  logistics_delivery_update: "logistics.delivery.update",
  logistics_pod_submit: "logistics.pod.submit",

  // Exceptions and returns
  logistics_exceptions_view: "logistics.exceptions.view",
  logistics_exceptions_manage: "logistics.exceptions.manage",
  logistics_returns_view: "logistics.returns.view",
  logistics_returns_manage: "logistics.returns.manage",

  // Pricing and delivery zones
  logistics_pricing_view: "logistics.pricing.view",
  logistics_pricing_manage: "logistics.pricing.manage",
  logistics_pricing_approve: "logistics.pricing.approve",
  logistics_zones_manage: "logistics.zones.manage",

  // Reporting and configuration
  logistics_reports_view: "logistics.reports.view",
  logistics_settings_manage: "logistics.settings.manage",
} as const;

export type Permission = (typeof permissions)[keyof typeof permissions];

export type Role = keyof typeof roles;

export type LogisticsRole = keyof typeof logisticsRoles;

export type OperationalCapability = keyof typeof operationalCapabilities;

export const isOperationalCapability = (
  value: unknown,
): value is OperationalCapability => {
  return (
    typeof value === "string" &&
    Object.prototype.hasOwnProperty.call(operationalCapabilities, value)
  );
};

// Permissions granted strictly by the vendor operational capability.
// Never includes platform administration, role delegation, or Logistics dispatch/driver permissions.
export const vendorCapabilityPermissions = [
  permissions.products_view,
  permissions.products_create,
  permissions.products_update,
  permissions.orders_view,
  permissions.brands_view,
  permissions.brands_create,
  permissions.inventory_view,
  permissions.inventory_update,
  permissions.vendor_profile_view,
  permissions.vendor_profile_update,
  permissions.shipping_view,
  permissions.shipping_manage,
  permissions.telemetry_view,
  permissions.ledger_view,
] as const;

export const capabilityPermissions: Record<
  OperationalCapability,
  readonly Permission[]
> = {
  vendor: vendorCapabilityPermissions,
  driver: [],
  rider: [],
};

// =============================================================
// EXISTING PLATFORM ROLE PERMISSIONS
// =============================================================

export const rolePermissions = {
  customer: [],

  vendor: [
    permissions.products_view,
    permissions.products_create,
    permissions.products_update,
    permissions.orders_view,
    permissions.brands_view,
    permissions.brands_create,
    permissions.inventory_view,
    permissions.inventory_update,
    permissions.vendor_profile_view,
    permissions.vendor_profile_update,
    permissions.shipping_view,
    permissions.shipping_manage,
    permissions.telemetry_view,
    permissions.ledger_view,
  ],

  product_manager: [
    permissions.products_view,
    permissions.products_create,
    permissions.products_update,
    permissions.products_publish,
    permissions.categories_view,
    permissions.categories_create,
    permissions.categories_update,
    permissions.categories_delete,
    permissions.brands_view,
    permissions.brands_create,
    permissions.inventory_view,
    permissions.inventory_update,
  ],

  admin: [
    permissions.products_view,
    permissions.products_create,
    permissions.products_update,
    permissions.products_delete,
    permissions.products_publish,

    permissions.vendors_view,
    permissions.vendors_create,
    permissions.vendors_update,
    permissions.vendors_delete,
    permissions.vendors_approve,
    permissions.vendors_suspend,

    permissions.categories_view,
    permissions.categories_create,
    permissions.categories_update,
    permissions.categories_delete,

    permissions.brands_view,
    permissions.brands_create,
    permissions.brands_update,

    permissions.orders_view,
    permissions.orders_update,

    permissions.customers_view,
    permissions.customers_update,
    permissions.customers_suspend,

    permissions.services_view,
    permissions.services_create,
    permissions.services_update,
    permissions.services_delete,

    permissions.inventory_view,
    permissions.inventory_update,

    permissions.approvals_view,
    permissions.approvals_manage,

    permissions.reviews_view,
    permissions.reviews_moderate,

    permissions.transactions_view,

    permissions.compliance_view,
    permissions.compliance_manage,

    permissions.disputes_view,
    permissions.disputes_manage,

    permissions.shipping_view,
    permissions.settings_manage,
  ],

  // Super Admin receives every registered permission.
  super_admin: Object.values(permissions),
} as const;

// =============================================================
// SPAAZR LOGISTICS OPERATIONAL ROLE PERMISSIONS
// =============================================================

export const logisticsRolePermissions = {
  // Support personnel can assist with customer delivery issues.
  // They cannot dispatch drivers or change pricing.
  logistics_support: [
    permissions.logistics_dashboard_view,
    permissions.logistics_shipments_view,
    permissions.logistics_tracking_view,
    permissions.logistics_exceptions_view,
    permissions.logistics_exceptions_manage,
    permissions.logistics_returns_view,
  ],

  // Dispatchers coordinate operational execution.
  logistics_dispatcher: [
    permissions.logistics_dashboard_view,
    permissions.logistics_shipments_view,
    permissions.logistics_dispatch_view,
    permissions.logistics_dispatch_manage,
    permissions.logistics_assignments_view,
    permissions.logistics_assignments_manage,
    permissions.logistics_drivers_view,
    permissions.logistics_vehicles_view,
    permissions.logistics_tracking_view,
    permissions.logistics_exceptions_view,
    permissions.logistics_returns_view,
    permissions.logistics_reports_view,
  ],

  // Logistics managers oversee the complete Logistics operation.
  // They do not automatically receive platform-wide authority.
  logistics_manager: [
    permissions.logistics_dashboard_view,
    permissions.logistics_shipments_view,
    permissions.logistics_shipments_manage,

    permissions.logistics_dispatch_view,
    permissions.logistics_dispatch_manage,

    permissions.logistics_assignments_view,
    permissions.logistics_assignments_manage,

    permissions.logistics_drivers_view,
    permissions.logistics_drivers_manage,
    permissions.logistics_driver_verification,

    permissions.logistics_vehicles_view,
    permissions.logistics_vehicles_manage,

    permissions.logistics_tracking_view,

    permissions.logistics_exceptions_view,
    permissions.logistics_exceptions_manage,

    permissions.logistics_returns_view,
    permissions.logistics_returns_manage,

    permissions.logistics_pricing_view,
    permissions.logistics_pricing_manage,
    permissions.logistics_pricing_approve,
    permissions.logistics_zones_manage,

    permissions.logistics_reports_view,
    permissions.logistics_settings_manage,
  ],
} as const;
