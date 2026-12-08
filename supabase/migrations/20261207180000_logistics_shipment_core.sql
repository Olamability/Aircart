
-- ============================================================
-- Spaazr Logistics: Shipment Core
-- Stage 1: Zones, pricing, quotes and shipment records
-- Identity: Clerk
-- Operational database: Supabase PostgreSQL
-- ============================================================

BEGIN;

-- ------------------------------------------------------------
-- 1. DELIVERY ZONES
-- ------------------------------------------------------------

CREATE TABLE public.logistics_delivery_zones (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  zone_code text NOT NULL UNIQUE,
  name text NOT NULL,
  country text NOT NULL DEFAULT 'Nigeria',
  state text NOT NULL,
  city text,
  status text NOT NULL DEFAULT 'active',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT logistics_delivery_zones_code_check
    CHECK (char_length(btrim(zone_code)) BETWEEN 2 AND 40),

  CONSTRAINT logistics_delivery_zones_name_check
    CHECK (char_length(btrim(name)) BETWEEN 2 AND 120),

  CONSTRAINT logistics_delivery_zones_state_check
    CHECK (char_length(btrim(state)) BETWEEN 2 AND 100),

  CONSTRAINT logistics_delivery_zones_country_check
    CHECK (char_length(btrim(country)) BETWEEN 2 AND 100),

  CONSTRAINT logistics_delivery_zones_city_check
    CHECK (city IS NULL OR char_length(btrim(city)) BETWEEN 2 AND 120),

  CONSTRAINT logistics_delivery_zones_status_check
    CHECK (status IN ('active', 'inactive'))
  );

CREATE INDEX logistics_delivery_zones_location_idx
  ON public.logistics_delivery_zones (country, state, city);

CREATE INDEX logistics_delivery_zones_status_idx
  ON public.logistics_delivery_zones (status);


-- ------------------------------------------------------------
-- 2. PRICING RULES
-- ------------------------------------------------------------

CREATE TABLE public.logistics_pricing_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  origin_zone_id uuid NOT NULL
    REFERENCES public.logistics_delivery_zones(id) ON DELETE RESTRICT,
  destination_zone_id uuid NOT NULL
    REFERENCES public.logistics_delivery_zones(id) ON DELETE RESTRICT,
  delivery_type text NOT NULL,
  vehicle_type text,
  currency text NOT NULL DEFAULT 'NGN',
  base_fee numeric(12,2) NOT NULL DEFAULT 0,
  per_km_fee numeric(12,2) NOT NULL DEFAULT 0,
  per_kg_fee numeric(12,2) NOT NULL DEFAULT 0,
  minimum_fee numeric(12,2) NOT NULL DEFAULT 0,
  priority integer NOT NULL DEFAULT 100,
  is_active boolean NOT NULL DEFAULT true,
  valid_from timestamptz NOT NULL DEFAULT now(),
  valid_until timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT logistics_pricing_rules_name_check
    CHECK (char_length(btrim(name)) BETWEEN 2 AND 160),

  CONSTRAINT logistics_pricing_rules_delivery_type_check
    CHECK (delivery_type IN ('standard', 'express', 'scheduled', 'intercity')),

  CONSTRAINT logistics_pricing_rules_vehicle_type_check
    CHECK (
      vehicle_type IS NULL OR
      vehicle_type IN ('motorcycle', 'car', 'van', 'truck', 'other')
    ),

  CONSTRAINT logistics_pricing_rules_currency_check
    CHECK (currency ~ '^[A-Z]{3}$'),

  CONSTRAINT logistics_pricing_rules_amounts_check
    CHECK (
      base_fee >= 0 AND
      per_km_fee >= 0 AND
      per_kg_fee >= 0 AND
      minimum_fee >= 0
    ),
  CONSTRAINT logistics_pricing_rules_priority_check
    CHECK (priority >= 0),

  CONSTRAINT logistics_pricing_rules_validity_check
    CHECK (valid_until IS NULL OR valid_until > valid_from)
);

CREATE INDEX logistics_pricing_rules_lookup_idx
  ON public.logistics_pricing_rules (
    origin_zone_id,
    destination_zone_id,
    delivery_type,
    is_active,
    priority
  );

CREATE INDEX logistics_pricing_rules_validity_idx
  ON public.logistics_pricing_rules (valid_from, valid_until);


-- ------------------------------------------------------------
-- 3. DELIVERY QUOTES
-- A quote can exist before a shipment is created.
-- ------------------------------------------------------------

CREATE TABLE public.logistics_quotes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  quote_number text NOT NULL UNIQUE,

  owner_type text NOT NULL,
  customer_clerk_user_id text,
  business_id uuid
    REFERENCES public.logistics_businesses(id) ON DELETE RESTRICT,
  submitted_by_clerk_user_id text NOT NULL,

  origin_zone_id uuid
    REFERENCES public.logistics_delivery_zones(id) ON DELETE RESTRICT,
  destination_zone_id uuid
    REFERENCES public.logistics_delivery_zones(id) ON DELETE RESTRICT,

  delivery_type text NOT NULL,
  currency text NOT NULL DEFAULT 'NGN',

  estimated_distance_km numeric(10,2),
  estimated_weight_kg numeric(10,2),

  base_fee numeric(12,2) NOT NULL DEFAULT 0,
  distance_fee numeric(12,2) NOT NULL DEFAULT 0,
  weight_fee numeric(12,2) NOT NULL DEFAULT 0,
  surcharge numeric(12,2) NOT NULL DEFAULT 0,
  discount numeric(12,2) NOT NULL DEFAULT 0,
  tax_amount numeric(12,2) NOT NULL DEFAULT 0,
  total_amount numeric(12,2) NOT NULL,

  status text NOT NULL DEFAULT 'issued',
  valid_until timestamptz NOT NULL,

  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT logistics_quotes_owner_check
    CHECK (
      (
        owner_type = 'customer'
        AND customer_clerk_user_id IS NOT NULL
        AND business_id IS NULL
        AND submitted_by_clerk_user_id = customer_clerk_user_id
      )
      OR
      (
        owner_type = 'business'
        AND customer_clerk_user_id IS NULL
        AND business_id IS NOT NULL
      )
    ),

  CONSTRAINT logistics_quotes_submitter_check
    CHECK (char_length(btrim(submitted_by_clerk_user_id)) > 0),

  CONSTRAINT logistics_quotes_customer_id_check
    CHECK (
      customer_clerk_user_id IS NULL OR
      char_length(btrim(customer_clerk_user_id)) > 0
    ),

  CONSTRAINT logistics_quotes_delivery_type_check
    CHECK (delivery_type IN ('standard', 'express', 'scheduled', 'intercity')),

  CONSTRAINT logistics_quotes_currency_check
    CHECK (currency ~ '^[A-Z]{3}$'),

  CONSTRAINT logistics_quotes_distance_check
    CHECK (estimated_distance_km IS NULL OR estimated_distance_km >= 0),

  CONSTRAINT logistics_quotes_weight_check
    CHECK (estimated_weight_kg IS NULL OR estimated_weight_kg >= 0),

  CONSTRAINT logistics_quotes_amounts_check
    CHECK (
      base_fee >= 0 AND
      distance_fee >= 0 AND
      weight_fee >= 0 AND
      surcharge >= 0 AND
      discount >= 0 AND
      tax_amount >= 0 AND
      total_amount >= 0
    ),

  CONSTRAINT logistics_quotes_status_check
    CHECK (status IN ('issued', 'accepted', 'expired', 'rejected')),

  CONSTRAINT logistics_quotes_expiry_check
    CHECK (valid_until > created_at)
);

CREATE INDEX logistics_quotes_customer_idx
  ON public.logistics_quotes (customer_clerk_user_id, created_at DESC)
  WHERE customer_clerk_user_id IS NOT NULL;

CREATE INDEX logistics_quotes_business_idx
  ON public.logistics_quotes (business_id, created_at DESC)
  WHERE business_id IS NOT NULL;

CREATE INDEX logistics_quotes_status_expiry_idx
  ON public.logistics_quotes (status, valid_until);


-- ------------------------------------------------------------
-- 4. SHIPMENTS
-- The business owns business shipments.
-- The Clerk user who submits remains separately identifiable.
-- ------------------------------------------------------------

CREATE TABLE public.logistics_shipments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shipment_number text NOT NULL UNIQUE,

  owner_type text NOT NULL,
  customer_clerk_user_id text,
  business_id uuid
    REFERENCES public.logistics_businesses(id) ON DELETE RESTRICT,
  submitted_by_clerk_user_id text NOT NULL,

  marketplace_order_ref text,
  quote_id uuid
    REFERENCES public.logistics_quotes(id) ON DELETE RESTRICT,

  delivery_type text NOT NULL,
  status text NOT NULL DEFAULT 'requested',
  payment_status text NOT NULL DEFAULT 'unpaid',

  scheduled_pickup_at timestamptz,
  customer_notes text,

  requested_at timestamptz NOT NULL DEFAULT now(),
  confirmed_at timestamptz,
  delivered_at timestamptz,
  completed_at timestamptz,
  cancelled_at timestamptz,

  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT logistics_shipments_owner_check
    CHECK (
      (
        owner_type = 'customer'
        AND customer_clerk_user_id IS NOT NULL
        AND business_id IS NULL
        AND submitted_by_clerk_user_id = customer_clerk_user_id
      )
      OR
      (
        owner_type = 'business'
        AND customer_clerk_user_id IS NULL
        AND business_id IS NOT NULL
      )
    ),

  CONSTRAINT logistics_shipments_customer_id_check
    CHECK (
      customer_clerk_user_id IS NULL OR
      char_length(btrim(customer_clerk_user_id)) > 0
    ),

  CONSTRAINT logistics_shipments_submitter_check
    CHECK (char_length(btrim(submitted_by_clerk_user_id)) > 0),

  CONSTRAINT logistics_shipments_order_ref_check
    CHECK (
      marketplace_order_ref IS NULL OR
      char_length(btrim(marketplace_order_ref)) > 0
    ),

  CONSTRAINT logistics_shipments_quote_unique
    UNIQUE (quote_id),

  CONSTRAINT logistics_shipments_delivery_type_check
    CHECK (delivery_type IN ('standard', 'express', 'scheduled', 'intercity')),

  CONSTRAINT logistics_shipments_status_check
    CHECK (
  status IN (
    'requested',
    'confirmed',
    'awaiting_assignment',
    'assigned',
    'accepted',
    'picked_up',
    'in_transit',
    'arrived_at_destination',
    'delivery_attempted',
    'delivered',
    'completed',
    'exception',
    'cancellation_requested',
    'cancelled',
    'return_initiated',
    'returned'
  )
),

  CONSTRAINT logistics_shipments_payment_status_check
    CHECK (
      payment_status IN (
        'unpaid',
        'pending',
        'paid',
        'failed',
        'partially_refunded',
        'refunded'
      )
    ),

  CONSTRAINT logistics_shipments_scheduled_check
    CHECK (
      delivery_type <> 'scheduled' OR
      scheduled_pickup_at IS NOT NULL
    )
);

CREATE INDEX logistics_shipments_customer_idx
  ON public.logistics_shipments (customer_clerk_user_id, created_at DESC)
  WHERE customer_clerk_user_id IS NOT NULL;

CREATE INDEX logistics_shipments_business_idx
  ON public.logistics_shipments (business_id, created_at DESC)
  WHERE business_id IS NOT NULL;

CREATE INDEX logistics_shipments_submitter_idx
  ON public.logistics_shipments (submitted_by_clerk_user_id, created_at DESC);

CREATE INDEX logistics_shipments_status_idx
  ON public.logistics_shipments (status, created_at DESC);

CREATE INDEX logistics_shipments_payment_status_idx
  ON public.logistics_shipments (payment_status, created_at DESC);

CREATE INDEX logistics_shipments_scheduled_idx
  ON public.logistics_shipments (scheduled_pickup_at)
  WHERE scheduled_pickup_at IS NOT NULL;

CREATE INDEX logistics_shipments_order_ref_idx
  ON public.logistics_shipments (marketplace_order_ref)
  WHERE marketplace_order_ref IS NOT NULL;


-- ------------------------------------------------------------
-- 5. SHIPMENT PARTIES
-- Sender and recipient details are historical snapshots.
-- ------------------------------------------------------------


CREATE TABLE public.logistics_shipment_parties (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shipment_id uuid NOT NULL
    REFERENCES public.logistics_shipments(id) ON DELETE RESTRICT,

  party_role text NOT NULL,
  party_type text NOT NULL DEFAULT 'individual',
  clerk_user_id text,

  name text NOT NULL,
  phone text NOT NULL,
  email text,
  organization_name text,

  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT logistics_shipment_parties_role_check
    CHECK (party_role IN ('sender', 'recipient')),

  CONSTRAINT logistics_shipment_parties_type_check
    CHECK (party_type IN ('individual', 'business')),

  CONSTRAINT logistics_shipment_parties_name_check
    CHECK (char_length(btrim(name)) BETWEEN 1 AND 160),

  CONSTRAINT logistics_shipment_parties_phone_check
    CHECK (char_length(btrim(phone)) BETWEEN 5 AND 30),

  CONSTRAINT logistics_shipment_parties_email_check
    CHECK (
      email IS NULL OR
      char_length(btrim(email)) BETWEEN 3 AND 254
    ),

  CONSTRAINT logistics_shipment_parties_clerk_id_check
    CHECK (
      clerk_user_id IS NULL OR
      char_length(btrim(clerk_user_id)) > 0
    ),

  CONSTRAINT logistics_shipment_parties_organization_check
    CHECK (
      organization_name IS NULL OR
      char_length(btrim(organization_name)) BETWEEN 2 AND 160
    ),

  CONSTRAINT logistics_shipment_parties_unique_role
    UNIQUE (shipment_id, party_role)
);

CREATE INDEX logistics_shipment_parties_clerk_idx
  ON public.logistics_shipment_parties (clerk_user_id)
  WHERE clerk_user_id IS NOT NULL;


-- ------------------------------------------------------------
-- 6. SHIPMENT LOCATIONS
-- Pickup and destination address snapshots.
-- ------------------------------------------------------------


CREATE TABLE public.logistics_shipment_locations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shipment_id uuid NOT NULL
    REFERENCES public.logistics_shipments(id) ON DELETE RESTRICT,

  location_type text NOT NULL,
  zone_id uuid
    REFERENCES public.logistics_delivery_zones(id) ON DELETE RESTRICT,

  address_line_1 text NOT NULL,
  address_line_2 text,
  landmark text,
  city text NOT NULL,
  state text NOT NULL,
  postal_code text,
  country text NOT NULL DEFAULT 'Nigeria',

  latitude numeric(10,7),
  longitude numeric(10,7),

  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT logistics_shipment_locations_type_check
    CHECK (location_type IN ('pickup', 'destination')),

  CONSTRAINT logistics_shipment_locations_address_check
    CHECK (char_length(btrim(address_line_1)) BETWEEN 3 AND 240),

  CONSTRAINT logistics_shipment_locations_city_check
    CHECK (char_length(btrim(city)) BETWEEN 2 AND 120),

  CONSTRAINT logistics_shipment_locations_state_check
    CHECK (char_length(btrim(state)) BETWEEN 2 AND 100),

  CONSTRAINT logistics_shipment_locations_latitude_check
    CHECK (latitude IS NULL OR latitude BETWEEN -90 AND 90),

  CONSTRAINT logistics_shipment_locations_longitude_check
    CHECK (longitude IS NULL OR longitude BETWEEN -180 AND 180),

  CONSTRAINT logistics_shipment_locations_coordinates_pair_check
    CHECK (
      (latitude IS NULL AND longitude IS NULL)
      OR
      (latitude IS NOT NULL AND longitude IS NOT NULL)
    ),

  CONSTRAINT logistics_shipment_locations_unique_type
    UNIQUE (shipment_id, location_type)
);


-- ------------------------------------------------------------
-- 7. SHIPMENT PACKAGES
-- A shipment can contain multiple packages.
-- ------------------------------------------------------------


CREATE TABLE public.logistics_shipment_packages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shipment_id uuid NOT NULL
    REFERENCES public.logistics_shipments(id) ON DELETE RESTRICT,

  description text NOT NULL,
  category text,
  quantity integer NOT NULL DEFAULT 1,

  weight_kg numeric(10,2),
  length_cm numeric(10,2),
  width_cm numeric(10,2),
  height_cm numeric(10,2),

  is_fragile boolean NOT NULL DEFAULT false,
  special_handling_instructions text,

  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT logistics_shipment_packages_description_check
    CHECK (char_length(btrim(description)) BETWEEN 2 AND 500),

  CONSTRAINT logistics_shipment_packages_category_check
    CHECK (
      category IS NULL OR
      char_length(btrim(category)) BETWEEN 2 AND 100
    ),

  CONSTRAINT logistics_shipment_packages_quantity_check
    CHECK (quantity > 0),

  CONSTRAINT logistics_shipment_packages_weight_check
    CHECK (weight_kg IS NULL OR weight_kg > 0),

  CONSTRAINT logistics_shipment_packages_dimensions_check
    CHECK (
      (length_cm IS NULL OR length_cm > 0) AND
      (width_cm IS NULL OR width_cm > 0) AND
      (height_cm IS NULL OR height_cm > 0)
    ),

  CONSTRAINT logistics_shipment_packages_instructions_check
    CHECK (
      special_handling_instructions IS NULL OR
      char_length(btrim(special_handling_instructions)) <= 1000
    )
);

CREATE INDEX logistics_shipment_packages_shipment_idx
  ON public.logistics_shipment_packages (shipment_id);


-- ------------------------------------------------------------
-- 8. IMMUTABLE PRICING SNAPSHOTS
-- Each revision preserves the price applied to a shipment.
-- ------------------------------------------------------------

CREATE TABLE public.logistics_pricing_snapshots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shipment_id uuid NOT NULL
    REFERENCES public.logistics_shipments(id) ON DELETE RESTRICT,

  quote_id uuid
    REFERENCES public.logistics_quotes(id) ON DELETE RESTRICT,

  revision integer NOT NULL DEFAULT 1,
  currency text NOT NULL DEFAULT 'NGN',

  base_fee numeric(12,2) NOT NULL DEFAULT 0,
  distance_fee numeric(12,2) NOT NULL DEFAULT 0,
  weight_fee numeric(12,2) NOT NULL DEFAULT 0,
  surcharge numeric(12,2) NOT NULL DEFAULT 0,
  discount numeric(12,2) NOT NULL DEFAULT 0,
  tax_amount numeric(12,2) NOT NULL DEFAULT 0,
  total_amount numeric(12,2) NOT NULL,

  pricing_details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_by_clerk_user_id text,
  created_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT logistics_pricing_snapshots_revision_check
    CHECK (revision > 0),

  CONSTRAINT logistics_pricing_snapshots_currency_check
    CHECK (currency ~ '^[A-Z]{3}$'),

  CONSTRAINT logistics_pricing_snapshots_amounts_check
    CHECK (
      base_fee >= 0 AND
      distance_fee >= 0 AND
      weight_fee >= 0 AND
      surcharge >= 0 AND
      discount >= 0 AND
      tax_amount >= 0 AND
      total_amount >= 0
    ),

  CONSTRAINT logistics_pricing_snapshots_revision_unique
    UNIQUE (shipment_id, revision)
);

CREATE INDEX logistics_pricing_snapshots_shipment_idx
  ON public.logistics_pricing_snapshots (shipment_id, revision DESC);


  -- ------------------------------------------------------------
-- ENFORCE QUOTE OWNERSHIP AND PRICING SNAPSHOT CONSISTENCY
-- ------------------------------------------------------------


CREATE OR REPLACE FUNCTION public.validate_logistics_shipment_quote()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  quote_record record;
BEGIN
  IF NEW.quote_id IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT
    owner_type,
    customer_clerk_user_id,
    business_id,
    status,
    valid_until
  INTO quote_record
  FROM public.logistics_quotes
  WHERE id = NEW.quote_id
  FOR SHARE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Logistics quote not found';
  END IF;

  IF quote_record.owner_type IS DISTINCT FROM NEW.owner_type
     OR quote_record.customer_clerk_user_id
        IS DISTINCT FROM NEW.customer_clerk_user_id
     OR quote_record.business_id
        IS DISTINCT FROM NEW.business_id THEN
    RAISE EXCEPTION 'Quote ownership does not match shipment ownership';
  END IF;

  IF quote_record.status <> 'accepted'
     OR quote_record.valid_until <= now() THEN
    RAISE EXCEPTION 'Quote must be accepted and unexpired';
  END IF;

  RETURN NEW;
END;
$$;


CREATE TRIGGER logistics_shipments_validate_quote
  BEFORE INSERT OR UPDATE OF quote_id, owner_type,
    customer_clerk_user_id, business_id
  ON public.logistics_shipments
  FOR EACH ROW
  EXECUTE FUNCTION public.validate_logistics_shipment_quote();


CREATE OR REPLACE FUNCTION public.validate_logistics_pricing_snapshot_quote()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  shipment_quote_id uuid;
BEGIN
  SELECT quote_id
  INTO shipment_quote_id
  FROM public.logistics_shipments
  WHERE id = NEW.shipment_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Shipment not found';
  END IF;

  IF NEW.quote_id IS DISTINCT FROM shipment_quote_id THEN
    RAISE EXCEPTION 'Pricing snapshot quote must match shipment quote';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.validate_logistics_shipment_quote()
FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.validate_logistics_pricing_snapshot_quote()
FROM PUBLIC, anon, authenticated;

CREATE TRIGGER logistics_pricing_snapshots_validate_quote
  BEFORE INSERT
  ON public.logistics_pricing_snapshots
  FOR EACH ROW
  EXECUTE FUNCTION public.validate_logistics_pricing_snapshot_quote();


-- ------------------------------------------------------------
-- 9. UPDATED_AT TRIGGERS
-- Reuse the foundation migration's shared function.
-- ------------------------------------------------------------

CREATE TRIGGER logistics_delivery_zones_updated_at
  BEFORE UPDATE ON public.logistics_delivery_zones
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER logistics_pricing_rules_updated_at
  BEFORE UPDATE ON public.logistics_pricing_rules
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER logistics_quotes_updated_at
  BEFORE UPDATE ON public.logistics_quotes
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER logistics_shipments_updated_at
  BEFORE UPDATE ON public.logistics_shipments
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER logistics_shipment_parties_updated_at
  BEFORE UPDATE ON public.logistics_shipment_parties
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER logistics_shipment_locations_updated_at
  BEFORE UPDATE ON public.logistics_shipment_locations
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER logistics_shipment_packages_updated_at
  BEFORE UPDATE ON public.logistics_shipment_packages
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


-- ------------------------------------------------------------
-- 10. PREVENT PRICING SNAPSHOT MUTATION
-- Historical accepted prices must never be rewritten.
-- ------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.prevent_logistics_pricing_snapshot_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'Logistics pricing snapshots are immutable';
END;
$$;

CREATE TRIGGER logistics_pricing_snapshots_immutable
  BEFORE UPDATE OR DELETE
  ON public.logistics_pricing_snapshots
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_logistics_pricing_snapshot_mutation();


-- ------------------------------------------------------------
-- 11. ROW LEVEL SECURITY
-- Access is through trusted server-side operations.
-- ------------------------------------------------------------

ALTER TABLE public.logistics_delivery_zones ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.logistics_pricing_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.logistics_quotes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.logistics_shipments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.logistics_shipment_parties ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.logistics_shipment_locations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.logistics_shipment_packages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.logistics_pricing_snapshots ENABLE ROW LEVEL SECURITY;


-- ------------------------------------------------------------
-- 12. PRIVILEGES
-- No direct client access through anon/authenticated roles.
-- ------------------------------------------------------------

REVOKE ALL ON TABLE
  public.logistics_delivery_zones,
  public.logistics_pricing_rules,
  public.logistics_quotes,
  public.logistics_shipments,
  public.logistics_shipment_parties,
  public.logistics_shipment_locations,
  public.logistics_shipment_packages,
  public.logistics_pricing_snapshots
FROM PUBLIC, anon, authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  public.logistics_delivery_zones,
  public.logistics_pricing_rules,
  public.logistics_quotes,
  public.logistics_shipments,
  public.logistics_shipment_parties,
  public.logistics_shipment_locations,
  public.logistics_shipment_packages
TO service_role;

GRANT SELECT, INSERT ON TABLE
  public.logistics_pricing_snapshots
TO service_role;

REVOKE ALL ON FUNCTION public.prevent_logistics_pricing_snapshot_mutation()
FROM PUBLIC, anon, authenticated;

COMMIT;
