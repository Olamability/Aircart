"use client";

import React, {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { UserButton } from "@clerk/nextjs";
import {
  Menu,
  X,
  Store,
  ExternalLink,
  LayoutDashboard,
  Package,
  ShoppingBag,
  Users,
  FolderTree,
  Tag,
  Sparkles,
  ShieldCheck,
  CreditCard,
  ShieldAlert,
  MessageSquareWarning,
  MessageSquare,
  Warehouse,
  Truck,
  TrendingUp,
  Wallet,
  UserCheck,
  Percent,
  UserPlus,
  Key,
  Webhook,
  Sliders,
  PanelLeftClose,
  PanelLeftOpen,
  type LucideIcon,
} from "lucide-react";

import Breadcrumbs from "@/components/navigation/Breadcrumbs";
import Logo from "../Logo";

/* -------------------------------------------------------------------------- */
/*  Types                                                                     */
/* -------------------------------------------------------------------------- */

interface NavigationItem {
  title: string;
  href: string;
}

interface DashboardLayoutShellProps {
  navigation: NavigationItem[];
  roleTitle: string;
  dashboardRoot: string;
  badgeLabel: string;
  badgeColor?: string;
  vendorStoreUrl?: string | null;
  children: ReactNode;
}

interface SidebarContentProps {
  navigation: NavigationItem[];
  roleTitle: string;
  dashboardRoot: string;
  badgeLabel: string;
  badgeColor: string;
  pathname: string;
  collapsed?: boolean;
  onNavigate?: () => void;
  closeButtonRef?: React.Ref<HTMLButtonElement>;
}

/* -------------------------------------------------------------------------- */
/*  Constants                                                                 */
/* -------------------------------------------------------------------------- */

const iconMap: Record<string, LucideIcon> = {
  Dashboard: LayoutDashboard,
  Products: Package,
  "My Products": Package,
  Vendors: Store,
  Orders: ShoppingBag,
  "My Orders": ShoppingBag,
  Customers: Users,
  Categories: FolderTree,
  Brands: Tag,
  Services: Sparkles,
  Approvals: ShieldCheck,
  Reviews: MessageSquare,
  Transactions: CreditCard,
  Compliance: ShieldAlert,
  Disputes: MessageSquareWarning,
  Inventory: Warehouse,
  Shipping: Truck,
  Telemetry: TrendingUp,
  Ledger: Wallet,
  "Store Profile": UserCheck,
  "My Profile": UserCheck,
  "Platform Metrics": TrendingUp,
  "Transaction Fees": Percent,
  Admins: UserPlus,
  "Role Delegation": Key,
  "Global Webhooks": Webhook,
  "System Settings": Sliders,
};

const COLLAPSE_KEY = "dashboard:sidebar-collapsed";

const focusRing =
  "outline-none focus-visible:ring-2 focus-visible:ring-[#3B9C3C]/50 focus-visible:ring-offset-1";

/* -------------------------------------------------------------------------- */
/*  Sidebar                                                                   */
/* -------------------------------------------------------------------------- */

const SidebarContent: React.FC<SidebarContentProps> = ({
  navigation,
  roleTitle,
  dashboardRoot,
  badgeLabel,
  badgeColor,
  pathname,
  collapsed = false,
  onNavigate,
  closeButtonRef,
}) => {
  // Only the most specific matching item is active, so nested routes such as
  // /admin/products and /admin/products/new never light up two items at once.
  const activeHref = navigation
    .filter(
      (item) =>
        pathname === item.href ||
        (item.href !== dashboardRoot && pathname.startsWith(`${item.href}/`)),
    )
    .sort((a, b) => b.href.length - a.href.length)[0]?.href;

  return (
    <div className="flex h-full flex-col bg-white">
      {/* Brand row: height matches the top header so the two rules line up */}
      <div
        className={`flex h-16 shrink-0 items-center border-b border-slate-100 lg:h-[72px] ${
          collapsed ? "justify-center px-2" : "justify-between px-5"
        }`}
      >
        {collapsed ? (
          <Link
            href={dashboardRoot}
            aria-label="Dashboard home"
            className={`flex h-10 w-10 items-center justify-center rounded-xl bg-[#063C28] text-white ${focusRing}`}
          >
            <LayoutDashboard className="h-5 w-5" />
          </Link>
        ) : (
          <Logo href="/" onClick={onNavigate} />
        )}

        {onNavigate && (
          <button
            ref={closeButtonRef}
            type="button"
            onClick={onNavigate}
            aria-label="Close navigation menu"
            className={`-mr-2 flex h-10 w-10 items-center justify-center rounded-xl text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-800 lg:hidden ${focusRing}`}
          >
            <X className="h-5 w-5" />
          </button>
        )}
      </div>

      {/* Role card */}
      {!collapsed && (
        <div className="px-4 pt-4">
          <div className="flex items-center gap-3 rounded-2xl bg-slate-50 p-3 ring-1 ring-inset ring-slate-100">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#063C28] text-white shadow-sm">
              <LayoutDashboard className="h-[18px] w-[18px]" />
            </div>

            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold text-slate-900">
                {roleTitle}
              </p>
              <span
                className={`mt-1 inline-flex max-w-full items-center truncate rounded-full border px-2 py-0.5 text-[11px] font-semibold ${badgeColor}`}
              >
                {badgeLabel}
              </span>
            </div>
          </div>
        </div>
      )}

      {/* Navigation */}
      <nav
        aria-label={`${roleTitle} navigation`}
        className={`flex-1 overflow-y-auto overscroll-contain py-4 [scrollbar-width:thin] ${
          collapsed ? "px-2" : "px-4"
        }`}
      >
        {!collapsed && (
          <p className="mb-2 px-3 text-xs font-medium text-slate-400">Menu</p>
        )}

        <ul className="space-y-0.5">
          {navigation.map((item) => {
            const Icon = iconMap[item.title] || LayoutDashboard;
            const active = item.href === activeHref;

            return (
              <li key={item.href}>
                <Link
                  href={item.href}
                  onClick={onNavigate}
                  aria-current={active ? "page" : undefined}
                  title={collapsed ? item.title : undefined}
                  className={`group relative flex min-h-11 items-center rounded-xl text-sm transition-colors duration-150 ${focusRing} ${
                    collapsed ? "justify-center px-0" : "gap-3 px-3"
                  } ${
                    active
                      ? "bg-[#063C28] font-semibold text-white shadow-sm"
                      : "font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                  }`}
                >
                  {/* Active indicator */}
                  {active && !collapsed && (
                    <span
                      aria-hidden="true"
                      className="absolute -left-4 top-1/2 h-5 w-1 -translate-y-1/2 rounded-r-full bg-[#F28C28]"
                    />
                  )}

                  <Icon
                    className={`h-[18px] w-[18px] shrink-0 transition-colors ${
                      active
                        ? "text-[#F28C28]"
                        : "text-slate-400 group-hover:text-slate-700"
                    }`}
                  />

                  {collapsed ? (
                    <span className="sr-only">{item.title}</span>
                  ) : (
                    <span className="truncate">{item.title}</span>
                  )}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>

      {/* Footer: one clear route to the storefront */}
      <div
        className={`shrink-0 border-t border-slate-100 pt-3 ${
          collapsed ? "px-2" : "px-4"
        } pb-[max(1rem,env(safe-area-inset-bottom))]`}
      >
        <Link
          href="/shop"
          onClick={onNavigate}
          title={collapsed ? "Visit storefront" : undefined}
          className={`group flex min-h-11 items-center rounded-xl text-sm font-medium text-slate-600 transition-colors hover:bg-emerald-50 hover:text-[#063C28] ${focusRing} ${
            collapsed ? "justify-center" : "gap-3 px-3"
          }`}
        >
          <Store className="h-[18px] w-[18px] shrink-0 text-[#3B9C3C]" />
          {collapsed ? (
            <span className="sr-only">Visit storefront</span>
          ) : (
            <>
              <span className="flex-1 truncate">Visit storefront</span>
              <ExternalLink className="h-3.5 w-3.5 text-slate-300 transition-colors group-hover:text-[#063C28]" />
            </>
          )}
        </Link>
      </div>
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/*  Shell                                                                     */
/* -------------------------------------------------------------------------- */

const DashboardLayoutShell: React.FC<DashboardLayoutShellProps> = ({
  navigation,
  roleTitle,
  dashboardRoot,
  badgeLabel,
  badgeColor = "bg-emerald-50 text-[#063C28] border-emerald-200",
  vendorStoreUrl = null,
  children,
}) => {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const pathname = usePathname() ?? "";

  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);

  const closeMobile = useCallback(() => setMobileOpen(false), []);

  // Restore the desktop collapsed preference (after mount, to avoid a
  // hydration mismatch).
  useEffect(() => {
    try {
      setCollapsed(window.localStorage.getItem(COLLAPSE_KEY) === "1");
    } catch {
      /* storage unavailable: keep default */
    }
  }, []);

  const toggleCollapsed = () => {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(COLLAPSE_KEY, next ? "1" : "0");
      } catch {
        /* ignore */
      }
      return next;
    });
  };

  // Close the drawer whenever the route changes.
  useEffect(() => {
    setMobileOpen(false);
  }, [pathname]);

  // Drawer behaviour: lock page scroll, close on Escape, move focus in and
  // return it to the menu button when closed.
  useEffect(() => {
    if (!mobileOpen) return;

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeButtonRef.current?.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMobileOpen(false);
    };
    document.addEventListener("keydown", onKeyDown);

    const menuButton = menuButtonRef.current;

    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", onKeyDown);
      menuButton?.focus();
    };
  }, [mobileOpen]);

  // If the viewport grows past the drawer breakpoint, close the drawer.
  useEffect(() => {
    const media = window.matchMedia("(min-width: 1024px)");
    const onChange = (event: MediaQueryListEvent) => {
      if (event.matches) setMobileOpen(false);
    };
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, []);

  const sidebarProps = {
    navigation,
    roleTitle,
    dashboardRoot,
    badgeLabel,
    badgeColor,
    pathname,
  };

  return (
    <div className="flex min-h-dvh bg-[#F4F6F4]">
      {/* Skip link for keyboard users */}
      <a
        href="#main-content"
        className="sr-only z-[60] rounded-lg bg-white px-4 py-2 text-sm font-semibold text-[#063C28] shadow-lg focus:not-sr-only focus:fixed focus:left-4 focus:top-4"
      >
        Skip to content
      </a>

      {/* Desktop sidebar (lg and up) */}
      <aside
        className={`sticky top-0 z-30 hidden h-dvh shrink-0 border-r border-slate-200/80 bg-white transition-[width] duration-200 motion-reduce:transition-none lg:block ${
          collapsed ? "w-[76px]" : "w-[272px]"
        }`}
      >
        <SidebarContent {...sidebarProps} collapsed={collapsed} />
      </aside>

      {/* Mobile and tablet drawer (below lg) */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-50 lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Navigation menu"
        >
          <button
            type="button"
            tabIndex={-1}
            aria-label="Close navigation menu"
            className="fixed inset-0 bg-slate-950/50 backdrop-blur-[2px] motion-safe:animate-in motion-safe:fade-in motion-safe:duration-200"
            onClick={closeMobile}
          />

          <aside className="fixed inset-y-0 left-0 z-50 h-dvh w-[300px] max-w-[88vw] overflow-hidden rounded-r-3xl shadow-2xl motion-safe:animate-in motion-safe:slide-in-from-left motion-safe:duration-200">
            <SidebarContent
              {...sidebarProps}
              onNavigate={closeMobile}
              closeButtonRef={closeButtonRef}
            />
          </aside>
        </div>
      )}

      {/* Main column */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top header */}
        <header className="sticky top-0 z-20 flex h-16 w-full items-center justify-between gap-3 border-b border-slate-200/80 bg-white/80 px-3 pt-[env(safe-area-inset-top)] backdrop-blur-xl supports-[backdrop-filter]:bg-white/70 sm:px-6 lg:h-[72px] lg:px-8">
          <div className="flex min-w-0 flex-1 items-center gap-1.5 sm:gap-3">
            {/* Mobile menu button */}
            <button
              ref={menuButtonRef}
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Open navigation menu"
              aria-expanded={mobileOpen}
              className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-slate-600 transition-colors hover:bg-slate-100 hover:text-[#063C28] lg:hidden ${focusRing}`}
            >
              <Menu className="h-5 w-5" />
            </button>

            {/* Desktop collapse toggle */}
            <button
              type="button"
              onClick={toggleCollapsed}
              aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
              aria-pressed={collapsed}
              className={`hidden h-10 w-10 shrink-0 items-center justify-center rounded-xl text-slate-500 transition-colors hover:bg-slate-100 hover:text-[#063C28] lg:flex ${focusRing}`}
            >
              {collapsed ? (
                <PanelLeftOpen className="h-5 w-5" />
              ) : (
                <PanelLeftClose className="h-5 w-5" />
              )}
            </button>

            <div className="min-w-0 flex-1 overflow-hidden">
              <Breadcrumbs />
            </div>
          </div>

          {/* Header utilities */}
          <div className="flex shrink-0 items-center gap-2 sm:gap-3">
            {vendorStoreUrl && (
              <Link
                href={vendorStoreUrl}
                target="_blank"
                rel="noopener noreferrer"
                aria-label="Open public storefront in a new tab"
                className={`inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-600 shadow-sm transition-colors hover:border-[#B8D1BE] hover:bg-[#F6F9F6] hover:text-[#063C28] max-lg:w-10 lg:px-3.5 ${focusRing}`}
              >
                <Store className="h-4 w-4 text-[#3B9C3C]" />
                <span className="hidden lg:inline">Public storefront</span>
                <ExternalLink className="hidden h-3 w-3 text-slate-400 lg:block" />
              </Link>
            )}

            <span
              className={`hidden items-center rounded-full border px-3 py-1.5 text-xs font-semibold xl:inline-flex ${badgeColor}`}
            >
              {badgeLabel}
            </span>

            <div className="flex h-10 items-center border-l border-slate-200 pl-2 sm:pl-3">
              <UserButton />
            </div>
          </div>
        </header>

        {/* Page content */}
        <main
          id="main-content"
          tabIndex={-1}
          className="w-full min-w-0 flex-1 px-3 py-5 pb-[max(2rem,env(safe-area-inset-bottom))] outline-none sm:px-6 sm:py-6 lg:px-8 lg:py-8 2xl:px-10"
        >
          <div className="mx-auto w-full max-w-[1600px]">{children}</div>
        </main>
      </div>
    </div>
  );
};

export default DashboardLayoutShell;
