
BEGIN;

-- ============================================================
-- Spaazr Logistics: Dispatch and Assignment Foundation
-- ============================================================

-- 1. DRIVER OPERATIONAL AVAILABILITY AND OPERATING ZONES

ALTER TABLE public.logistics_drivers
  ADD COLUMN IF NOT EXISTS photo_url text,
  ADD COLUMN IF NOT EXISTS driver_type text NOT NULL DEFAULT 'rider',
  ADD COLUMN IF NOT EXISTS emergency_contact_name text,
  ADD COLUMN IF NOT EXISTS emergency_contact_phone text,
  ADD COLUMN IF NOT EXISTS date_joined date;

ALTER TABLE public.logistics_drivers
  ADD CONSTRAINT logistics_drivers_type_check
  CHECK (driver_type IN ('driver', 'rider'));

CREATE TABLE public.logistics_driver_zones (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  driver_id uuid NOT NULL
    REFERENCES public.logistics_drivers(id) ON DELETE RESTRICT,
  zone_id uuid NOT NULL
    REFERENCES public.logistics_delivery_zones(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (driver_id, zone_id)
);

CREATE INDEX logistics_driver_zones_zone_idx
  ON public.logistics_driver_zones(zone_id, driver_id);

-- 2. VEHICLE CAPACITY, VERIFICATION AND AVAILABILITY

ALTER TABLE public.logistics_vehicles
  ADD COLUMN IF NOT EXISTS manufacture_year integer,
  ADD COLUMN IF NOT EXISTS capacity_kg numeric(10,2),
  ADD COLUMN IF NOT EXISTS capacity_volume_cm3 numeric(14,2),
  ADD COLUMN IF NOT EXISTS verification_status text
    NOT NULL DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS availability_status text
    NOT NULL DEFAULT 'unavailable';

ALTER TABLE public.logistics_vehicles
  ADD CONSTRAINT logistics_vehicles_year_check
  CHECK (
    manufacture_year IS NULL
    OR manufacture_year BETWEEN 1900 AND 2100
  );

ALTER TABLE public.logistics_vehicles
  ADD CONSTRAINT logistics_vehicles_capacity_check
  CHECK (
    (capacity_kg IS NULL OR capacity_kg > 0)
    AND
    (capacity_volume_cm3 IS NULL OR capacity_volume_cm3 > 0)
  );

ALTER TABLE public.logistics_vehicles
  ADD CONSTRAINT logistics_vehicles_verification_check
  CHECK (
    verification_status IN (
      'pending', 'in_review', 'verified', 'rejected', 'suspended'
    )
  );

ALTER TABLE public.logistics_vehicles
  ADD CONSTRAINT logistics_vehicles_availability_check
  CHECK (
    availability_status IN (
      'available', 'assigned', 'in_use', 'unavailable'
    )
  );

-- Existing vehicles must be reviewed before becoming dispatch eligible.
UPDATE public.logistics_vehicles
SET availability_status = 'unavailable',
    verification_status = 'pending'
WHERE availability_status IS NULL;

-- 3. DISPATCH OPERATIONS

CREATE TABLE public.logistics_dispatches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),

  shipment_id uuid NOT NULL
    REFERENCES public.logistics_shipments(id) ON DELETE RESTRICT,

  dispatch_number bigint GENERATED ALWAYS AS IDENTITY UNIQUE,

  status text NOT NULL DEFAULT 'open'
    CHECK (
      status IN (
        'open', 'assigned', 'reassignment_required',
        'completed', 'cancelled'
      )
    ),

  priority text NOT NULL DEFAULT 'normal'
    CHECK (priority IN ('low', 'normal', 'high', 'urgent')),

  created_by_clerk_user_id text NOT NULL
    CHECK (char_length(btrim(created_by_clerk_user_id)) > 0),

  updated_by_clerk_user_id text,

  notes text,

  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  cancelled_at timestamptz
);

CREATE INDEX logistics_dispatches_status_idx
  ON public.logistics_dispatches(status, created_at DESC);

CREATE INDEX logistics_dispatches_shipment_idx
  ON public.logistics_dispatches(shipment_id, created_at DESC);

CREATE TRIGGER set_logistics_dispatches_updated_at
BEFORE UPDATE ON public.logistics_dispatches
FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- One open dispatch operation per shipment.
CREATE UNIQUE INDEX logistics_dispatches_one_open_per_shipment
  ON public.logistics_dispatches(shipment_id)
  WHERE status IN ('open', 'assigned', 'reassignment_required');

-- 4. ASSIGNMENT HISTORY

CREATE TABLE public.logistics_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),

  dispatch_id uuid NOT NULL
    REFERENCES public.logistics_dispatches(id) ON DELETE RESTRICT,

  shipment_id uuid NOT NULL
    REFERENCES public.logistics_shipments(id) ON DELETE RESTRICT,

  driver_id uuid NOT NULL
    REFERENCES public.logistics_drivers(id) ON DELETE RESTRICT,

  vehicle_id uuid NOT NULL
    REFERENCES public.logistics_vehicles(id) ON DELETE RESTRICT,

  status text NOT NULL DEFAULT 'offered'
    CHECK (
      status IN (
        'offered', 'acknowledged', 'declined',
        'reassignment_required', 'cancelled', 'completed'
      )
    ),

  assigned_by_clerk_user_id text NOT NULL
    CHECK (char_length(btrim(assigned_by_clerk_user_id)) > 0),

  responded_at timestamptz,
  decline_reason text,
  cancellation_reason text,

  -- Historical snapshots protect assignment records from later edits.
  driver_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  vehicle_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,

  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz
);

CREATE INDEX logistics_assignments_dispatch_idx
  ON public.logistics_assignments(dispatch_id, created_at DESC);

CREATE INDEX logistics_assignments_shipment_idx
  ON public.logistics_assignments(shipment_id, created_at DESC);

CREATE INDEX logistics_assignments_driver_idx
  ON public.logistics_assignments(driver_id, status, created_at DESC);

CREATE INDEX logistics_assignments_vehicle_idx
  ON public.logistics_assignments(vehicle_id, status, created_at DESC);

CREATE TRIGGER set_logistics_assignments_updated_at
BEFORE UPDATE ON public.logistics_assignments
FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- An offered or acknowledged assignment reserves its resources.
CREATE UNIQUE INDEX logistics_assignments_one_active_per_shipment
  ON public.logistics_assignments(shipment_id)
  WHERE status IN ('offered', 'acknowledged');

CREATE UNIQUE INDEX logistics_assignments_one_active_per_driver
  ON public.logistics_assignments(driver_id)
  WHERE status IN ('offered', 'acknowledged');

CREATE UNIQUE INDEX logistics_assignments_one_active_per_vehicle
  ON public.logistics_assignments(vehicle_id)
  WHERE status IN ('offered', 'acknowledged');

-- 5. ENABLE ROW LEVEL SECURITY

ALTER TABLE public.logistics_driver_zones ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.logistics_dispatches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.logistics_assignments ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE
  public.logistics_driver_zones,
  public.logistics_dispatches,
  public.logistics_assignments
FROM PUBLIC, anon, authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  public.logistics_driver_zones,
  public.logistics_dispatches,
  public.logistics_assignments
TO service_role;

GRANT USAGE, SELECT ON SEQUENCE
  public.logistics_dispatches_dispatch_number_seq
TO service_role;

COMMIT;
