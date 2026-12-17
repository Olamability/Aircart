"use client";

import { UserButton } from "@clerk/nextjs";
import { User, Package, MapPin, LayoutDashboard, Store, FileCheck2 } from "lucide-react";

interface CustomUserButtonProps {
  dashboardHref?: string | null;
  dashboardLabel?: string | null;
  vendorDashboardHref?: string | null;
}

const CustomUserButton: React.FC<CustomUserButtonProps> = ({
  dashboardHref,
  dashboardLabel,
  vendorDashboardHref,
}) => {
  return (
    <UserButton>
      <UserButton.MenuItems>
        {dashboardHref && (
          <UserButton.Link
            label={dashboardLabel || "Dashboard"}
            labelIcon={<LayoutDashboard size={15} />}
            href={dashboardHref}
          />
        )}
        {vendorDashboardHref && vendorDashboardHref !== dashboardHref && (
          <UserButton.Link
            label="Vendor Portal"
            labelIcon={<Store size={15} />}
            href={vendorDashboardHref}
          />
        )}
        <UserButton.Link
          label="My Account"
          labelIcon={<User size={15} />}
          href="/account"
        />
        <UserButton.Link
          label="My Applications"
          labelIcon={<FileCheck2 size={15} />}
          href="/account/applications/vendor"
        />
        <UserButton.Link
          label="My Orders"
          labelIcon={<Package size={15} />}
          href="/orders"
        />
        <UserButton.Link
          label="Delivery Addresses"
          labelIcon={<MapPin size={15} />}
          href="/account"
        />
        <UserButton.Action label="manageAccount" />
      </UserButton.MenuItems>
    </UserButton>
  );
};

export default CustomUserButton;
