-- ============================================================
-- Spaazr Logistics: Foundation
-- Identity provider: Clerk
-- Operational database: Supabase PostgreSQL
--
-- logistics_businesses = business customers using Spaazr Logistics.
-- Drivers and vehicles belong to Spaazr's first-party operation.
-- ============================================================

-- ------------------------------------------------------------
-- Updated-at helper
-- ------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.set_updated_at()
FROM PUBLIC, anon, authenticated;

-- ------------------------------------------------------------
-- Business customer accounts
-- ------------------------------------------------------------

CREATE TABLE public.logistics_businesses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),

  name text NOT NULL
    CHECK (char_length(btrim(name)) BETWEEN 2 AND 160),

  business_type text NOT NULL
    CHECK (
      business_type IN (
        'company',
        'sole_proprietorship',
        'partnership',
        'nonprofit',
        'other'
      )
    ),

  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'active', 'suspended', 'closed')),

  contact_name text,
  contact_email text,
  contact_phone text,

  registration_number text,

  created_by_clerk_user_id text NOT NULL
    CHECK (char_length(btrim(created_by_clerk_user_id)) > 0),

  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX logistics_businesses_status_idx
  ON public.logistics_businesses (status);

CREATE INDEX logistics_businesses_created_by_idx
  ON public.logistics_businesses (created_by_clerk_user_id);

CREATE TRIGGER set_logistics_businesses_updated_at
BEFORE UPDATE ON public.logistics_businesses
FOR EACH ROW
EXECUTE FUNCTION public.set_updated_at();

-- ------------------------------------------------------------
-- Business membership
-- Clerk user IDs are external identifiers; no Clerk FK exists.
-- ------------------------------------------------------------

CREATE TABLE public.logistics_business_members (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),

  business_id uuid NOT NULL
    REFERENCES public.logistics_businesses (id)
    ON DELETE RESTRICT,

  clerk_user_id text NOT NULL
    CHECK (char_length(btrim(clerk_user_id)) > 0),

  membership_role text NOT NULL DEFAULT 'member'
    CHECK (membership_role IN ('owner', 'admin', 'member')),

  status text NOT NULL DEFAULT 'invited'
    CHECK (status IN ('invited', 'active', 'suspended', 'removed')),

  invited_by_clerk_user_id text
    CHECK (
      invited_by_clerk_user_id IS NULL
      OR char_length(btrim(invited_by_clerk_user_id)) > 0
    ),

  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT logistics_business_members_business_user_unique
    UNIQUE (business_id, clerk_user_id)
);

CREATE INDEX logistics_business_members_user_idx
  ON public.logistics_business_members (clerk_user_id);

CREATE INDEX logistics_business_members_business_status_idx
  ON public.logistics_business_members (business_id, status);

CREATE TRIGGER set_logistics_business_members_updated_at
BEFORE UPDATE ON public.logistics_business_members
FOR EACH ROW
EXECUTE FUNCTION public.set_updated_at();

-- ------------------------------------------------------------
-- Spaazr first-party driver profiles
-- Verification records and sensitive documents will be stored
-- separately with restricted access, not in Clerk metadata.
-- ------------------------------------------------------------

CREATE TABLE public.logistics_drivers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),

  clerk_user_id text NOT NULL UNIQUE
    CHECK (char_length(btrim(clerk_user_id)) > 0),

  first_name text NOT NULL
    CHECK (char_length(btrim(first_name)) BETWEEN 1 AND 100),

  last_name text NOT NULL
    CHECK (char_length(btrim(last_name)) BETWEEN 1 AND 100),

  phone text,

  verification_status text NOT NULL DEFAULT 'pending'
    CHECK (
      verification_status IN (
        'pending',
        'in_review',
        'verified',
        'rejected',
        'suspended'
      )
    ),

  employment_status text NOT NULL DEFAULT 'pending'
    CHECK (
      employment_status IN (
        'pending',
        'active',
        'suspended',
        'terminated'
      )
    ),

  availability_status text NOT NULL DEFAULT 'unavailable'
    CHECK (
      availability_status IN (
        'available',
        'unavailable',
        'busy',
        'offline'
      )
    ),

  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX logistics_drivers_operational_status_idx
  ON public.logistics_drivers (
    employment_status,
    verification_status,
    availability_status
  );

CREATE TRIGGER set_logistics_drivers_updated_at
BEFORE UPDATE ON public.logistics_drivers
FOR EACH ROW
EXECUTE FUNCTION public.set_updated_at();

-- ------------------------------------------------------------
-- Spaazr fleet vehicles
-- Vehicles are not attached to customer business accounts.
-- Driver/vehicle assignment history will be modeled separately.
-- ------------------------------------------------------------

CREATE TABLE public.logistics_vehicles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),

  registration_number text NOT NULL
    CHECK (char_length(btrim(registration_number)) BETWEEN 2 AND 40),

  vehicle_type text NOT NULL
    CHECK (
      vehicle_type IN (
        'motorcycle',
        'car',
        'van',
        'truck',
        'other'
      )
    ),

  make text,
  model text,
  color text,

  status text NOT NULL DEFAULT 'inactive'
    CHECK (status IN ('active', 'maintenance', 'inactive', 'retired')),

  created_by_clerk_user_id text
    CHECK (
      created_by_clerk_user_id IS NULL
      OR char_length(btrim(created_by_clerk_user_id)) > 0
    ),

  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX logistics_vehicles_registration_unique
  ON public.logistics_vehicles (lower(btrim(registration_number)));

CREATE INDEX logistics_vehicles_status_type_idx
  ON public.logistics_vehicles (status, vehicle_type);

CREATE TRIGGER set_logistics_vehicles_updated_at
BEFORE UPDATE ON public.logistics_vehicles
FOR EACH ROW
EXECUTE FUNCTION public.set_updated_at();

-- ------------------------------------------------------------
-- Append-only operational audit log
-- Every actor is identified by Clerk ID where applicable.
-- System-generated events may have a null actor ID.
-- ------------------------------------------------------------

CREATE TABLE public.logistics_audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),

  actor_type text NOT NULL
    CHECK (
      actor_type IN (
        'customer',
        'business_member',
        'driver',
        'staff',
        'system'
      )
    ),

  actor_clerk_user_id text
    CHECK (
      actor_clerk_user_id IS NULL
      OR char_length(btrim(actor_clerk_user_id)) > 0
    ),

  action text NOT NULL
    CHECK (char_length(btrim(action)) BETWEEN 1 AND 120),

  entity_type text NOT NULL
    CHECK (char_length(btrim(entity_type)) BETWEEN 1 AND 100),

  entity_id uuid NOT NULL,

  previous_data jsonb,
  new_data jsonb,

  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,

  request_id text,

created_at timestamptz NOT NULL DEFAULT now(),

CONSTRAINT logistics_audit_actor_identity_check
  CHECK (
    actor_type = 'system'
    OR actor_clerk_user_id IS NOT NULL
  )
);

CREATE INDEX logistics_audit_logs_entity_idx
  ON public.logistics_audit_logs (entity_type, entity_id, created_at DESC);

CREATE INDEX logistics_audit_logs_actor_idx
  ON public.logistics_audit_logs (actor_clerk_user_id, created_at DESC)
  WHERE actor_clerk_user_id IS NOT NULL;

CREATE INDEX logistics_audit_logs_created_at_idx
  ON public.logistics_audit_logs (created_at DESC);

-- Reject attempts to modify or delete audit records.
CREATE OR REPLACE FUNCTION public.prevent_logistics_audit_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'Logistics audit records are append-only.'
    USING ERRCODE = '55000';
END;
$$;
REVOKE ALL ON FUNCTION public.prevent_logistics_audit_mutation()
FROM PUBLIC, anon, authenticated;

CREATE TRIGGER prevent_logistics_audit_update
BEFORE UPDATE OR DELETE ON public.logistics_audit_logs
FOR EACH ROW
EXECUTE FUNCTION public.prevent_logistics_audit_mutation();

-- ------------------------------------------------------------
-- Row Level Security and API grants
--
-- The application accesses these tables through trusted,
-- server-side code using the Supabase service-role client.
-- No direct anon/authenticated table access is granted.
-- ------------------------------------------------------------

ALTER TABLE public.logistics_businesses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.logistics_business_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.logistics_drivers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.logistics_vehicles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.logistics_audit_logs ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE
  public.logistics_businesses,
  public.logistics_business_members,
  public.logistics_drivers,
  public.logistics_vehicles,
  public.logistics_audit_logs
FROM PUBLIC, anon, authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  public.logistics_businesses,
  public.logistics_business_members,
  public.logistics_drivers,
  public.logistics_vehicles
TO service_role;

-- Audit records can be read and appended, but not updated or deleted.
GRANT SELECT, INSERT ON TABLE public.logistics_audit_logs
TO service_role;

