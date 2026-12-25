-- =============================================================================
-- DERA SHANWARI SUPER APP — MASTER PRODUCTION DATABASE SETUP & REPAIR SCRIPT
-- =============================================================================
-- Target Supabase Project : Derashanwariseeray (Branch: main)
-- Authentication Provider : Firebase Auth ONLY (gen-lang-client-0720723059)
-- Super Admin Email       : derashanwariresturantfastfood@gmail.com
--
-- HOW TO RUN:
--   1. Open Supabase Dashboard -> SQL Editor -> New Query
--   2. Paste this entire script and click "Run"
--   3. Safe to re-run (100% idempotent, non-destructive — NO DROP TABLE / TRUNCATE)
--
-- WHAT THIS SCRIPT FIXES & CONFIGURES IN EXACT DEPENDENCY ORDER:
--   PART 1 (0001): Extensions, updated_at trigger, repairs pre-existing
--                  public.profiles(firebase_uid TEXT NOT NULL UNIQUE) BEFORE
--                  attaching staff_roles & staff_permissions FKs (fixes 42703),
--                  creates/upgrades all 16 operational tables, indexes & triggers.
--   PART 2 (0002): NULL-safe Firebase JWT claim helpers, SECURITY INVOKER rider
--                  privacy view, RLS enabled on all 16 tables, least-privilege
--                  role policies (zero unrestricted USING (true) policies).
--   PART 3 (0003): Atomic transactional RPCs (daily sequence, status transitions,
--                  table bill settlement, rider assignment, delivery milestones,
--                  idempotent print jobs), REVOKE from PUBLIC/anon/authenticated
--                  + GRANT to service_role only, and Realtime publication setup.
-- =============================================================================

-- >>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>
-- PART 1 / 3: CORE OPERATIONAL SCHEMA & 42703 FOREIGN KEY REPAIR
-- >>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>

-- =============================================================================
-- Dera Shanwari Super App — Migration 0001: Core Operational Schema (Repaired)
-- Target Supabase Project: Derashanwariseeray (Branch: main)
-- Auth Provider: Firebase Auth ONLY (Project: gen-lang-client-0720723059)
-- Safe & Idempotent: Preserves all existing production tables and rows.
-- Repairs ERROR 42703 by guaranteeing public.profiles(firebase_uid TEXT UNIQUE)
-- exists and is backfilled BEFORE any referencing foreign key is attached.
-- NEVER drops or truncates tables. NEVER references auth.users.
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Shared updated_at trigger helper
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

-- -----------------------------------------------------------------------------
-- 1. profiles (Firebase Auth UID is the stable identity reference)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.profiles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  firebase_uid text NOT NULL UNIQUE,
  email text,
  display_name text,
  phone text,
  avatar_url text,
  is_active boolean NOT NULL DEFAULT true,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Repair pre-existing public.profiles tables that were created without firebase_uid
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS id uuid DEFAULT gen_random_uuid();
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS firebase_uid text;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS email text;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS display_name text;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS phone text;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS avatar_url text;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS is_active boolean NOT NULL DEFAULT true;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS metadata jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

-- Guarantee profiles.firebase_uid is TEXT, populated, deduplicated, NOT NULL, and UNIQUE
-- before ANY child table (staff_roles, staff_permissions) adds a foreign key to it.
DO $$
DECLARE
  v_data_type text;
  v_has_unique boolean;
BEGIN
  SELECT c.data_type
  INTO v_data_type
  FROM information_schema.columns c
  WHERE c.table_schema = 'public'
    AND c.table_name = 'profiles'
    AND c.column_name = 'firebase_uid';

  IF v_data_type IS NOT NULL AND v_data_type <> 'text' THEN
    ALTER TABLE public.profiles
      ALTER COLUMN firebase_uid TYPE text USING firebase_uid::text;
  END IF;

  -- Backfill legacy rows missing firebase_uid without deleting any existing records
  UPDATE public.profiles
  SET firebase_uid = COALESCE(
    NULLIF(btrim(metadata ->> 'firebase_uid'), ''),
    'legacy_' || id::text
  )
  WHERE firebase_uid IS NULL OR btrim(firebase_uid) = '';

  -- Deduplicate any pre-existing duplicate firebase_uid values safely (preserving oldest row)
  WITH ranked AS (
    SELECT
      ctid,
      id,
      firebase_uid,
      ROW_NUMBER() OVER (
        PARTITION BY firebase_uid
        ORDER BY created_at ASC NULLS LAST, id ASC
      ) AS rn
    FROM public.profiles
  )
  UPDATE public.profiles p
  SET firebase_uid = p.firebase_uid || '__dup_' || p.id::text
  FROM ranked r
  WHERE p.ctid = r.ctid
    AND r.rn > 1;

  -- Enforce NOT NULL safely after backfill
  ALTER TABLE public.profiles
    ALTER COLUMN firebase_uid SET NOT NULL;

  -- Ensure a real UNIQUE constraint exists on public.profiles(firebase_uid) for FK referencing
  SELECT EXISTS (
    SELECT 1
    FROM pg_constraint con
    JOIN pg_class rel ON rel.oid = con.conrelid
    JOIN pg_namespace nsp ON nsp.oid = rel.relnamespace
    JOIN pg_attribute att ON att.attrelid = rel.oid AND att.attnum = ANY(con.conkey)
    WHERE nsp.nspname = 'public'
      AND rel.relname = 'profiles'
      AND con.contype IN ('u', 'p')
      AND array_length(con.conkey, 1) = 1
      AND att.attname = 'firebase_uid'
  ) INTO v_has_unique;

  IF NOT v_has_unique THEN
    ALTER TABLE public.profiles
      ADD CONSTRAINT profiles_firebase_uid_unique UNIQUE (firebase_uid);
  END IF;
END;
$$;

-- -----------------------------------------------------------------------------
-- 2. staff_roles (Super Admin managed only)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.staff_roles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  firebase_uid text NOT NULL,
  role text NOT NULL CHECK (role IN ('super_admin','admin','manager','counter','cashier','waiter','kitchen','rider','accountant')),
  status text NOT NULL DEFAULT 'approved' CHECK (status IN ('pending','approved','suspended','revoked')),
  assigned_by_uid text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (firebase_uid, role)
);

ALTER TABLE public.staff_roles ADD COLUMN IF NOT EXISTS firebase_uid text;
ALTER TABLE public.staff_roles ADD COLUMN IF NOT EXISTS role text;
ALTER TABLE public.staff_roles ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'approved';
ALTER TABLE public.staff_roles ADD COLUMN IF NOT EXISTS assigned_by_uid text;
ALTER TABLE public.staff_roles ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE public.staff_roles ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

-- Backfill parent profiles for any pre-existing staff_roles rows, then attach FK safely
DO $$
DECLARE
  v_col_type text;
  v_has_fk boolean;
BEGIN
  SELECT data_type INTO v_col_type
  FROM information_schema.columns
  WHERE table_schema = 'public' AND table_name = 'staff_roles' AND column_name = 'firebase_uid';

  IF v_col_type IS NOT NULL AND v_col_type <> 'text' THEN
    ALTER TABLE public.staff_roles
      ALTER COLUMN firebase_uid TYPE text USING firebase_uid::text;
  END IF;

  INSERT INTO public.profiles (firebase_uid)
  SELECT DISTINCT btrim(sr.firebase_uid)
  FROM public.staff_roles sr
  WHERE sr.firebase_uid IS NOT NULL
    AND btrim(sr.firebase_uid) <> ''
  ON CONFLICT (firebase_uid) DO NOTHING;

  SELECT EXISTS (
    SELECT 1
    FROM pg_constraint con
    JOIN pg_class rel ON rel.oid = con.conrelid
    JOIN pg_namespace nsp ON nsp.oid = rel.relnamespace
    WHERE nsp.nspname = 'public'
      AND rel.relname = 'staff_roles'
      AND con.contype = 'f'
      AND con.confrelid = 'public.profiles'::regclass
  ) INTO v_has_fk;

  IF NOT v_has_fk THEN
    ALTER TABLE public.staff_roles
      ADD CONSTRAINT staff_roles_firebase_uid_fkey
      FOREIGN KEY (firebase_uid) REFERENCES public.profiles(firebase_uid) ON DELETE CASCADE;
  END IF;
END;
$$;

-- -----------------------------------------------------------------------------
-- 3. staff_permissions (Fine-grained least-privilege toggles; Super Admin only)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.staff_permissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  firebase_uid text NOT NULL UNIQUE,
  can_view_financial_reports boolean NOT NULL DEFAULT false,
  can_manage_orders boolean NOT NULL DEFAULT false,
  can_update_order_status boolean NOT NULL DEFAULT false,
  can_cancel_orders boolean NOT NULL DEFAULT false,
  can_free_tables boolean NOT NULL DEFAULT false,
  can_settle_bills boolean NOT NULL DEFAULT false,
  can_assign_riders boolean NOT NULL DEFAULT false,
  can_manage_menu boolean NOT NULL DEFAULT false,
  can_manage_staff boolean NOT NULL DEFAULT false,
  updated_by_uid text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.staff_permissions ADD COLUMN IF NOT EXISTS firebase_uid text;
ALTER TABLE public.staff_permissions ADD COLUMN IF NOT EXISTS can_view_financial_reports boolean NOT NULL DEFAULT false;
ALTER TABLE public.staff_permissions ADD COLUMN IF NOT EXISTS can_manage_orders boolean NOT NULL DEFAULT false;
ALTER TABLE public.staff_permissions ADD COLUMN IF NOT EXISTS can_update_order_status boolean NOT NULL DEFAULT false;
ALTER TABLE public.staff_permissions ADD COLUMN IF NOT EXISTS can_cancel_orders boolean NOT NULL DEFAULT false;
ALTER TABLE public.staff_permissions ADD COLUMN IF NOT EXISTS can_free_tables boolean NOT NULL DEFAULT false;
ALTER TABLE public.staff_permissions ADD COLUMN IF NOT EXISTS can_settle_bills boolean NOT NULL DEFAULT false;
ALTER TABLE public.staff_permissions ADD COLUMN IF NOT EXISTS can_assign_riders boolean NOT NULL DEFAULT false;
ALTER TABLE public.staff_permissions ADD COLUMN IF NOT EXISTS can_manage_menu boolean NOT NULL DEFAULT false;
ALTER TABLE public.staff_permissions ADD COLUMN IF NOT EXISTS can_manage_staff boolean NOT NULL DEFAULT false;
ALTER TABLE public.staff_permissions ADD COLUMN IF NOT EXISTS updated_by_uid text;
ALTER TABLE public.staff_permissions ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE public.staff_permissions ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

DO $$
DECLARE
  v_col_type text;
  v_has_unique boolean;
  v_has_fk boolean;
BEGIN
  SELECT data_type INTO v_col_type
  FROM information_schema.columns
  WHERE table_schema = 'public' AND table_name = 'staff_permissions' AND column_name = 'firebase_uid';

  IF v_col_type IS NOT NULL AND v_col_type <> 'text' THEN
    ALTER TABLE public.staff_permissions
      ALTER COLUMN firebase_uid TYPE text USING firebase_uid::text;
  END IF;

  INSERT INTO public.profiles (firebase_uid)
  SELECT DISTINCT btrim(sp.firebase_uid)
  FROM public.staff_permissions sp
  WHERE sp.firebase_uid IS NOT NULL
    AND btrim(sp.firebase_uid) <> ''
  ON CONFLICT (firebase_uid) DO NOTHING;

  SELECT EXISTS (
    SELECT 1
    FROM pg_constraint con
    JOIN pg_class rel ON rel.oid = con.conrelid
    JOIN pg_namespace nsp ON nsp.oid = rel.relnamespace
    JOIN pg_attribute att ON att.attrelid = rel.oid AND att.attnum = ANY(con.conkey)
    WHERE nsp.nspname = 'public'
      AND rel.relname = 'staff_permissions'
      AND con.contype IN ('u', 'p')
      AND array_length(con.conkey, 1) = 1
      AND att.attname = 'firebase_uid'
  ) INTO v_has_unique;

  IF NOT v_has_unique THEN
    ALTER TABLE public.staff_permissions
      ADD CONSTRAINT staff_permissions_firebase_uid_unique UNIQUE (firebase_uid);
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM pg_constraint con
    JOIN pg_class rel ON rel.oid = con.conrelid
    JOIN pg_namespace nsp ON nsp.oid = rel.relnamespace
    WHERE nsp.nspname = 'public'
      AND rel.relname = 'staff_permissions'
      AND con.contype = 'f'
      AND con.confrelid = 'public.profiles'::regclass
  ) INTO v_has_fk;

  IF NOT v_has_fk THEN
    ALTER TABLE public.staff_permissions
      ADD CONSTRAINT staff_permissions_firebase_uid_fkey
      FOREIGN KEY (firebase_uid) REFERENCES public.profiles(firebase_uid) ON DELETE CASCADE;
  END IF;
END;
$$;

-- -----------------------------------------------------------------------------
-- 4. restaurant_settings (Operational config only; menu/offers remain in Firebase)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.restaurant_settings (
  id text PRIMARY KEY DEFAULT 'default',
  restaurant_name text NOT NULL DEFAULT 'Dera Shanwari',
  currency_code text NOT NULL DEFAULT 'PKR',
  default_delivery_fee_pkr numeric(12,2) NOT NULL DEFAULT 150.00 CHECK (default_delivery_fee_pkr >= 0),
  tax_percent numeric(6,2) NOT NULL DEFAULT 0.00 CHECK (tax_percent >= 0 AND tax_percent <= 100),
  min_delivery_order_pkr numeric(12,2) NOT NULL DEFAULT 0.00 CHECK (min_delivery_order_pkr >= 0),
  pause_online_orders boolean NOT NULL DEFAULT false,
  pause_online_orders_message text NOT NULL DEFAULT '',
  prep_target_minutes integer NOT NULL DEFAULT 20 CHECK (prep_target_minutes > 0),
  settings_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_by_uid text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.restaurant_settings ADD COLUMN IF NOT EXISTS restaurant_name text NOT NULL DEFAULT 'Dera Shanwari';
ALTER TABLE public.restaurant_settings ADD COLUMN IF NOT EXISTS currency_code text NOT NULL DEFAULT 'PKR';
ALTER TABLE public.restaurant_settings ADD COLUMN IF NOT EXISTS default_delivery_fee_pkr numeric(12,2) NOT NULL DEFAULT 150.00;
ALTER TABLE public.restaurant_settings ADD COLUMN IF NOT EXISTS tax_percent numeric(6,2) NOT NULL DEFAULT 0.00;
ALTER TABLE public.restaurant_settings ADD COLUMN IF NOT EXISTS min_delivery_order_pkr numeric(12,2) NOT NULL DEFAULT 0.00;
ALTER TABLE public.restaurant_settings ADD COLUMN IF NOT EXISTS pause_online_orders boolean NOT NULL DEFAULT false;
ALTER TABLE public.restaurant_settings ADD COLUMN IF NOT EXISTS pause_online_orders_message text NOT NULL DEFAULT '';
ALTER TABLE public.restaurant_settings ADD COLUMN IF NOT EXISTS prep_target_minutes integer NOT NULL DEFAULT 20;
ALTER TABLE public.restaurant_settings ADD COLUMN IF NOT EXISTS settings_json jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE public.restaurant_settings ADD COLUMN IF NOT EXISTS updated_by_uid text;
ALTER TABLE public.restaurant_settings ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE public.restaurant_settings ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

-- -----------------------------------------------------------------------------
-- 5. restaurant_tables (Dine-in tables & occupancy)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.restaurant_tables (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  table_code text NOT NULL UNIQUE,
  label text NOT NULL,
  floor_name text NOT NULL DEFAULT 'Main Hall',
  seat_count integer NOT NULL DEFAULT 4 CHECK (seat_count >= 1 AND seat_count <= 40),
  shape text NOT NULL DEFAULT 'square' CHECK (shape IN ('square','round','rectangle')),
  status text NOT NULL DEFAULT 'available' CHECK (status IN ('available','occupied','preparing','bill_requested','reserved','cleaning')),
  active_order_id uuid,
  guest_count integer NOT NULL DEFAULT 0 CHECK (guest_count >= 0),
  occupied_since timestamptz,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.restaurant_tables ADD COLUMN IF NOT EXISTS table_code text;
ALTER TABLE public.restaurant_tables ADD COLUMN IF NOT EXISTS label text;
ALTER TABLE public.restaurant_tables ADD COLUMN IF NOT EXISTS floor_name text NOT NULL DEFAULT 'Main Hall';
ALTER TABLE public.restaurant_tables ADD COLUMN IF NOT EXISTS seat_count integer NOT NULL DEFAULT 4;
ALTER TABLE public.restaurant_tables ADD COLUMN IF NOT EXISTS shape text NOT NULL DEFAULT 'square';
ALTER TABLE public.restaurant_tables ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'available';
ALTER TABLE public.restaurant_tables ADD COLUMN IF NOT EXISTS active_order_id uuid;
ALTER TABLE public.restaurant_tables ADD COLUMN IF NOT EXISTS guest_count integer NOT NULL DEFAULT 0;
ALTER TABLE public.restaurant_tables ADD COLUMN IF NOT EXISTS occupied_since timestamptz;
ALTER TABLE public.restaurant_tables ADD COLUMN IF NOT EXISTS metadata jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE public.restaurant_tables ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE public.restaurant_tables ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

-- -----------------------------------------------------------------------------
-- 6. daily_order_counters (Atomic sequential order numbering per Karachi day)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.daily_order_counters (
  date_key text PRIMARY KEY,
  seq integer NOT NULL DEFAULT 0 CHECK (seq >= 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- -----------------------------------------------------------------------------
-- 7. orders (Single operational source of truth: Dine-in, Takeaway, Delivery)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  external_id text UNIQUE,
  idempotency_key text NOT NULL UNIQUE,
  order_number text NOT NULL,
  daily_sequence integer,
  daily_date_key text,
  customer_firebase_uid text,
  customer_name text,
  customer_phone text,
  delivery_address text,
  delivery_address_label text,
  delivery_instructions text,
  delivery_lat numeric(10,7),
  delivery_lng numeric(10,7),
  location_map_url text,
  order_source text NOT NULL DEFAULT 'customer_web' CHECK (order_source IN ('customer_web','counter_pos','waiter_app','whatsapp','admin','qr_dine_in')),
  order_type text NOT NULL CHECK (order_type IN ('dine_in','takeaway','delivery')),
  status text NOT NULL DEFAULT 'NEW' CHECK (status IN ('NEW','ACCEPTED','PREPARING','READY','ON_THE_WAY','COMPLETED','CANCELLED','REJECTED')),
  table_id uuid,
  table_code text,
  table_label text,
  guest_count integer,
  assigned_rider_uid text,
  assigned_rider_name text,
  assigned_rider_phone text,
  subtotal_pkr numeric(12,2) NOT NULL DEFAULT 0.00 CHECK (subtotal_pkr >= 0),
  discount_pkr numeric(12,2) NOT NULL DEFAULT 0.00 CHECK (discount_pkr >= 0),
  tax_pkr numeric(12,2) NOT NULL DEFAULT 0.00 CHECK (tax_pkr >= 0),
  delivery_fee_pkr numeric(12,2) NOT NULL DEFAULT 0.00 CHECK (delivery_fee_pkr >= 0),
  extra_charges_pkr numeric(12,2) NOT NULL DEFAULT 0.00 CHECK (extra_charges_pkr >= 0),
  total_pkr numeric(12,2) NOT NULL DEFAULT 0.00 CHECK (total_pkr >= 0),
  paid_pkr numeric(12,2) NOT NULL DEFAULT 0.00 CHECK (paid_pkr >= 0),
  payment_method text NOT NULL DEFAULT 'Cash',
  payment_status text NOT NULL DEFAULT 'unpaid' CHECK (payment_status IN ('unpaid','partial','paid','refunded','verification_pending')),
  order_revision integer NOT NULL DEFAULT 1 CHECK (order_revision >= 1),
  notes text,
  cancel_reason text,
  is_archived boolean NOT NULL DEFAULT false,
  created_by_uid text,
  updated_by_uid text,
  accepted_at timestamptz,
  preparing_at timestamptz,
  ready_at timestamptz,
  dispatched_at timestamptz,
  completed_at timestamptz,
  cancelled_at timestamptz,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS external_id text;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS idempotency_key text;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS order_number text;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS daily_sequence integer;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS daily_date_key text;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS customer_firebase_uid text;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS customer_name text;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS customer_phone text;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS delivery_address text;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS delivery_address_label text;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS delivery_instructions text;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS delivery_lat numeric(10,7);
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS delivery_lng numeric(10,7);
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS location_map_url text;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS order_source text NOT NULL DEFAULT 'customer_web';
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS order_type text NOT NULL DEFAULT 'delivery';
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'NEW';
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS table_id uuid;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS table_code text;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS table_label text;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS guest_count integer;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS assigned_rider_uid text;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS assigned_rider_name text;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS assigned_rider_phone text;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS subtotal_pkr numeric(12,2) NOT NULL DEFAULT 0.00;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS discount_pkr numeric(12,2) NOT NULL DEFAULT 0.00;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS tax_pkr numeric(12,2) NOT NULL DEFAULT 0.00;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS delivery_fee_pkr numeric(12,2) NOT NULL DEFAULT 0.00;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS extra_charges_pkr numeric(12,2) NOT NULL DEFAULT 0.00;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS total_pkr numeric(12,2) NOT NULL DEFAULT 0.00;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS paid_pkr numeric(12,2) NOT NULL DEFAULT 0.00;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS payment_method text NOT NULL DEFAULT 'Cash';
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS payment_status text NOT NULL DEFAULT 'unpaid';
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS order_revision integer NOT NULL DEFAULT 1;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS notes text;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS cancel_reason text;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS is_archived boolean NOT NULL DEFAULT false;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS created_by_uid text;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS updated_by_uid text;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS accepted_at timestamptz;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS preparing_at timestamptz;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS ready_at timestamptz;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS dispatched_at timestamptz;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS completed_at timestamptz;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS cancelled_at timestamptz;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS metadata jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

-- Link orders <-> restaurant_tables FKs safely (only when column types match)
DO $$
DECLARE
  v_orders_id_type text;
  v_tables_id_type text;
  v_orders_tid_type text;
  v_tables_aoid_type text;
BEGIN
  SELECT data_type INTO v_orders_id_type FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'orders' AND column_name = 'id';
  SELECT data_type INTO v_tables_id_type FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'restaurant_tables' AND column_name = 'id';
  SELECT data_type INTO v_orders_tid_type FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'orders' AND column_name = 'table_id';
  SELECT data_type INTO v_tables_aoid_type FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'restaurant_tables' AND column_name = 'active_order_id';

  IF v_orders_tid_type = v_tables_id_type AND NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'orders_table_id_fkey'
  ) THEN
    ALTER TABLE public.orders
      ADD CONSTRAINT orders_table_id_fkey
      FOREIGN KEY (table_id) REFERENCES public.restaurant_tables(id) ON DELETE SET NULL;
  END IF;

  IF v_tables_aoid_type = v_orders_id_type AND NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'restaurant_tables_active_order_fk'
  ) THEN
    ALTER TABLE public.restaurant_tables
      ADD CONSTRAINT restaurant_tables_active_order_fk
      FOREIGN KEY (active_order_id) REFERENCES public.orders(id) ON DELETE SET NULL;
  END IF;

  -- Ensure unique idempotency key on orders for duplicate-submission protection
  UPDATE public.orders
  SET idempotency_key = COALESCE(NULLIF(btrim(external_id), ''), 'ord_' || id::text)
  WHERE idempotency_key IS NULL OR btrim(idempotency_key) = '';

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint con
    JOIN pg_class rel ON rel.oid = con.conrelid
    JOIN pg_namespace nsp ON nsp.oid = rel.relnamespace
    JOIN pg_attribute att ON att.attrelid = rel.oid AND att.attnum = ANY(con.conkey)
    WHERE nsp.nspname = 'public'
      AND rel.relname = 'orders'
      AND con.contype = 'u'
      AND array_length(con.conkey, 1) = 1
      AND att.attname = 'idempotency_key'
  ) THEN
    ALTER TABLE public.orders
      ADD CONSTRAINT orders_idempotency_key_unique UNIQUE (idempotency_key);
  END IF;
END;
$$;

-- -----------------------------------------------------------------------------
-- 8. order_items (Normalized line items + variants + modifiers + waiter add-ons)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.order_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  menu_item_id text,
  name text NOT NULL,
  variant_label text,
  modifiers jsonb NOT NULL DEFAULT '[]'::jsonb,
  unit_price_pkr numeric(12,2) NOT NULL DEFAULT 0.00 CHECK (unit_price_pkr >= 0),
  quantity integer NOT NULL DEFAULT 1 CHECK (quantity > 0),
  line_total_pkr numeric(12,2) NOT NULL DEFAULT 0.00 CHECK (line_total_pkr >= 0),
  add_on_batch_id text,
  added_by_uid text,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.order_items ADD COLUMN IF NOT EXISTS menu_item_id text;
ALTER TABLE public.order_items ADD COLUMN IF NOT EXISTS variant_label text;
ALTER TABLE public.order_items ADD COLUMN IF NOT EXISTS modifiers jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE public.order_items ADD COLUMN IF NOT EXISTS unit_price_pkr numeric(12,2) NOT NULL DEFAULT 0.00;
ALTER TABLE public.order_items ADD COLUMN IF NOT EXISTS quantity integer NOT NULL DEFAULT 1;
ALTER TABLE public.order_items ADD COLUMN IF NOT EXISTS line_total_pkr numeric(12,2) NOT NULL DEFAULT 0.00;
ALTER TABLE public.order_items ADD COLUMN IF NOT EXISTS add_on_batch_id text;
ALTER TABLE public.order_items ADD COLUMN IF NOT EXISTS added_by_uid text;
ALTER TABLE public.order_items ADD COLUMN IF NOT EXISTS notes text;
ALTER TABLE public.order_items ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE public.order_items ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

-- -----------------------------------------------------------------------------
-- 9. order_status_history (Immutable status transition audit trail)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.order_status_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  previous_status text,
  new_status text NOT NULL,
  actor_firebase_uid text,
  actor_role text,
  actor_name text,
  reason text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.order_status_history ADD COLUMN IF NOT EXISTS previous_status text;
ALTER TABLE public.order_status_history ADD COLUMN IF NOT EXISTS new_status text;
ALTER TABLE public.order_status_history ADD COLUMN IF NOT EXISTS actor_firebase_uid text;
ALTER TABLE public.order_status_history ADD COLUMN IF NOT EXISTS actor_role text;
ALTER TABLE public.order_status_history ADD COLUMN IF NOT EXISTS actor_name text;
ALTER TABLE public.order_status_history ADD COLUMN IF NOT EXISTS reason text;
ALTER TABLE public.order_status_history ADD COLUMN IF NOT EXISTS metadata jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE public.order_status_history ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();

-- -----------------------------------------------------------------------------
-- 10. rider_assignments (Strictly separated delivery dispatch; NO payment totals)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.rider_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  order_number text NOT NULL,
  rider_firebase_uid text NOT NULL,
  rider_name text,
  rider_phone text,
  customer_name text,
  customer_phone text,
  delivery_address text,
  delivery_instructions text,
  delivery_lat numeric(10,7),
  delivery_lng numeric(10,7),
  location_map_url text,
  status text NOT NULL DEFAULT 'assigned' CHECK (status IN ('assigned','accepted','picked_up','delivered','failed','declined','cancelled')),
  decline_reason text,
  failure_reason text,
  assigned_by_uid text,
  assigned_at timestamptz NOT NULL DEFAULT now(),
  accepted_at timestamptz,
  picked_up_at timestamptz,
  delivered_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (order_id, rider_firebase_uid)
);

ALTER TABLE public.rider_assignments ADD COLUMN IF NOT EXISTS order_number text;
ALTER TABLE public.rider_assignments ADD COLUMN IF NOT EXISTS rider_firebase_uid text;
ALTER TABLE public.rider_assignments ADD COLUMN IF NOT EXISTS rider_name text;
ALTER TABLE public.rider_assignments ADD COLUMN IF NOT EXISTS rider_phone text;
ALTER TABLE public.rider_assignments ADD COLUMN IF NOT EXISTS customer_name text;
ALTER TABLE public.rider_assignments ADD COLUMN IF NOT EXISTS customer_phone text;
ALTER TABLE public.rider_assignments ADD COLUMN IF NOT EXISTS delivery_address text;
ALTER TABLE public.rider_assignments ADD COLUMN IF NOT EXISTS delivery_instructions text;
ALTER TABLE public.rider_assignments ADD COLUMN IF NOT EXISTS delivery_lat numeric(10,7);
ALTER TABLE public.rider_assignments ADD COLUMN IF NOT EXISTS delivery_lng numeric(10,7);
ALTER TABLE public.rider_assignments ADD COLUMN IF NOT EXISTS location_map_url text;
ALTER TABLE public.rider_assignments ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'assigned';
ALTER TABLE public.rider_assignments ADD COLUMN IF NOT EXISTS decline_reason text;
ALTER TABLE public.rider_assignments ADD COLUMN IF NOT EXISTS failure_reason text;
ALTER TABLE public.rider_assignments ADD COLUMN IF NOT EXISTS assigned_by_uid text;
ALTER TABLE public.rider_assignments ADD COLUMN IF NOT EXISTS assigned_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE public.rider_assignments ADD COLUMN IF NOT EXISTS accepted_at timestamptz;
ALTER TABLE public.rider_assignments ADD COLUMN IF NOT EXISTS picked_up_at timestamptz;
ALTER TABLE public.rider_assignments ADD COLUMN IF NOT EXISTS delivered_at timestamptz;
ALTER TABLE public.rider_assignments ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

-- -----------------------------------------------------------------------------
-- 11. delivery_records (Delivery milestones, GPS checkpoints, proof of delivery; NO money fields)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.delivery_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  rider_assignment_id uuid REFERENCES public.rider_assignments(id) ON DELETE SET NULL,
  order_number text NOT NULL,
  rider_firebase_uid text NOT NULL,
  rider_name text,
  delivery_status text NOT NULL DEFAULT 'assigned' CHECK (delivery_status IN ('assigned','accepted','picked_up','en_route','arrived','delivered','failed','declined','cancelled')),
  latitude numeric(10,7),
  longitude numeric(10,7),
  recipient_name text,
  proof_note text,
  proof_photo_url text,
  failure_reason text,
  dispatched_at timestamptz,
  arrived_at timestamptz,
  delivered_at timestamptz,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.delivery_records ADD COLUMN IF NOT EXISTS rider_assignment_id uuid;
ALTER TABLE public.delivery_records ADD COLUMN IF NOT EXISTS order_number text;
ALTER TABLE public.delivery_records ADD COLUMN IF NOT EXISTS rider_firebase_uid text;
ALTER TABLE public.delivery_records ADD COLUMN IF NOT EXISTS rider_name text;
ALTER TABLE public.delivery_records ADD COLUMN IF NOT EXISTS delivery_status text NOT NULL DEFAULT 'assigned';
ALTER TABLE public.delivery_records ADD COLUMN IF NOT EXISTS latitude numeric(10,7);
ALTER TABLE public.delivery_records ADD COLUMN IF NOT EXISTS longitude numeric(10,7);
ALTER TABLE public.delivery_records ADD COLUMN IF NOT EXISTS recipient_name text;
ALTER TABLE public.delivery_records ADD COLUMN IF NOT EXISTS proof_note text;
ALTER TABLE public.delivery_records ADD COLUMN IF NOT EXISTS proof_photo_url text;
ALTER TABLE public.delivery_records ADD COLUMN IF NOT EXISTS failure_reason text;
ALTER TABLE public.delivery_records ADD COLUMN IF NOT EXISTS dispatched_at timestamptz;
ALTER TABLE public.delivery_records ADD COLUMN IF NOT EXISTS arrived_at timestamptz;
ALTER TABLE public.delivery_records ADD COLUMN IF NOT EXISTS delivered_at timestamptz;
ALTER TABLE public.delivery_records ADD COLUMN IF NOT EXISTS metadata jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE public.delivery_records ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE public.delivery_records ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

-- -----------------------------------------------------------------------------
-- 12. payments (Strictly protected: Admin/Accountant/authorized Counter settle only)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  idempotency_key text NOT NULL UNIQUE,
  amount_pkr numeric(12,2) NOT NULL CHECK (amount_pkr >= 0),
  payment_method text NOT NULL DEFAULT 'Cash',
  status text NOT NULL DEFAULT 'captured' CHECK (status IN ('pending','captured','refunded','failed','verification_pending')),
  transaction_ref text,
  collected_by_uid text,
  verified_by_uid text,
  verified_at timestamptz,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.payments ADD COLUMN IF NOT EXISTS idempotency_key text;
ALTER TABLE public.payments ADD COLUMN IF NOT EXISTS amount_pkr numeric(12,2) NOT NULL DEFAULT 0.00;
ALTER TABLE public.payments ADD COLUMN IF NOT EXISTS payment_method text NOT NULL DEFAULT 'Cash';
ALTER TABLE public.payments ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'captured';
ALTER TABLE public.payments ADD COLUMN IF NOT EXISTS transaction_ref text;
ALTER TABLE public.payments ADD COLUMN IF NOT EXISTS collected_by_uid text;
ALTER TABLE public.payments ADD COLUMN IF NOT EXISTS verified_by_uid text;
ALTER TABLE public.payments ADD COLUMN IF NOT EXISTS verified_at timestamptz;
ALTER TABLE public.payments ADD COLUMN IF NOT EXISTS notes text;
ALTER TABLE public.payments ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();

-- -----------------------------------------------------------------------------
-- 13. print_jobs (Duplicate-protected thermal/RawBT print log)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.print_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  idempotency_key text NOT NULL UNIQUE,
  order_id uuid REFERENCES public.orders(id) ON DELETE SET NULL,
  order_number text,
  job_type text NOT NULL CHECK (job_type IN ('kitchen_ticket','kitchen_addon','customer_bill','table_bill','takeaway_receipt','delivery_receipt')),
  printer_channel text NOT NULL DEFAULT 'rawbt' CHECK (printer_channel IN ('rawbt','bluetooth','wifi_tcp','browser_print','usb_serial')),
  order_revision integer NOT NULL DEFAULT 1,
  add_on_batch_id text,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','printing','printed','failed')),
  error_message text,
  requested_by_uid text,
  requested_by_name text,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  printed_at timestamptz
);

ALTER TABLE public.print_jobs ADD COLUMN IF NOT EXISTS idempotency_key text;
ALTER TABLE public.print_jobs ADD COLUMN IF NOT EXISTS order_number text;
ALTER TABLE public.print_jobs ADD COLUMN IF NOT EXISTS job_type text NOT NULL DEFAULT 'kitchen_ticket';
ALTER TABLE public.print_jobs ADD COLUMN IF NOT EXISTS printer_channel text NOT NULL DEFAULT 'rawbt';
ALTER TABLE public.print_jobs ADD COLUMN IF NOT EXISTS order_revision integer NOT NULL DEFAULT 1;
ALTER TABLE public.print_jobs ADD COLUMN IF NOT EXISTS add_on_batch_id text;
ALTER TABLE public.print_jobs ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'queued';
ALTER TABLE public.print_jobs ADD COLUMN IF NOT EXISTS error_message text;
ALTER TABLE public.print_jobs ADD COLUMN IF NOT EXISTS requested_by_uid text;
ALTER TABLE public.print_jobs ADD COLUMN IF NOT EXISTS requested_by_name text;
ALTER TABLE public.print_jobs ADD COLUMN IF NOT EXISTS payload jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE public.print_jobs ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE public.print_jobs ADD COLUMN IF NOT EXISTS printed_at timestamptz;

-- -----------------------------------------------------------------------------
-- 14. device_tokens (FCM Web Push tokens keyed by Firebase UID)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.device_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  firebase_uid text NOT NULL,
  portal text NOT NULL CHECK (portal IN ('customer','counter','waiter','rider','admin')),
  fcm_token text NOT NULL UNIQUE,
  platform text NOT NULL DEFAULT 'web',
  is_active boolean NOT NULL DEFAULT true,
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.device_tokens ADD COLUMN IF NOT EXISTS firebase_uid text;
ALTER TABLE public.device_tokens ADD COLUMN IF NOT EXISTS portal text NOT NULL DEFAULT 'customer';
ALTER TABLE public.device_tokens ADD COLUMN IF NOT EXISTS fcm_token text;
ALTER TABLE public.device_tokens ADD COLUMN IF NOT EXISTS platform text NOT NULL DEFAULT 'web';
ALTER TABLE public.device_tokens ADD COLUMN IF NOT EXISTS is_active boolean NOT NULL DEFAULT true;
ALTER TABLE public.device_tokens ADD COLUMN IF NOT EXISTS last_seen_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE public.device_tokens ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE public.device_tokens ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

-- -----------------------------------------------------------------------------
-- 15. notifications (Non-financial status alerts)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  target_firebase_uid text,
  target_portal text CHECK (target_portal IN ('customer','counter','waiter','rider','admin')),
  order_id uuid REFERENCES public.orders(id) ON DELETE CASCADE,
  event_type text NOT NULL,
  title text NOT NULL,
  body text NOT NULL,
  is_read boolean NOT NULL DEFAULT false,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.notifications ADD COLUMN IF NOT EXISTS target_firebase_uid text;
ALTER TABLE public.notifications ADD COLUMN IF NOT EXISTS target_portal text;
ALTER TABLE public.notifications ADD COLUMN IF NOT EXISTS is_read boolean NOT NULL DEFAULT false;
ALTER TABLE public.notifications ADD COLUMN IF NOT EXISTS metadata jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE public.notifications ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();

-- -----------------------------------------------------------------------------
-- 16. activity_logs (Immutable operational audit trail)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.activity_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_firebase_uid text,
  actor_role text,
  action text NOT NULL,
  entity_type text NOT NULL,
  entity_id text,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.activity_logs ADD COLUMN IF NOT EXISTS actor_firebase_uid text;
ALTER TABLE public.activity_logs ADD COLUMN IF NOT EXISTS actor_role text;
ALTER TABLE public.activity_logs ADD COLUMN IF NOT EXISTS entity_id text;
ALTER TABLE public.activity_logs ADD COLUMN IF NOT EXISTS details jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE public.activity_logs ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();

-- -----------------------------------------------------------------------------
-- Indexes for fast pagination, status boards, FKs & idempotent ON CONFLICT lookups
-- -----------------------------------------------------------------------------
CREATE UNIQUE INDEX IF NOT EXISTS idx_staff_roles_uid_role_uidx ON public.staff_roles(firebase_uid, role);
CREATE UNIQUE INDEX IF NOT EXISTS idx_restaurant_tables_code_uidx ON public.restaurant_tables(table_code);
CREATE UNIQUE INDEX IF NOT EXISTS idx_rider_assignments_order_rider_uidx ON public.rider_assignments(order_id, rider_firebase_uid);
CREATE UNIQUE INDEX IF NOT EXISTS idx_payments_idempotency_key_uidx ON public.payments(idempotency_key);
CREATE UNIQUE INDEX IF NOT EXISTS idx_print_jobs_idempotency_key_uidx ON public.print_jobs(idempotency_key);
CREATE UNIQUE INDEX IF NOT EXISTS idx_device_tokens_fcm_token_uidx ON public.device_tokens(fcm_token);
CREATE INDEX IF NOT EXISTS idx_profiles_uid ON public.profiles(firebase_uid);
CREATE INDEX IF NOT EXISTS idx_profiles_email ON public.profiles(LOWER(email)) WHERE email IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_staff_roles_uid ON public.staff_roles(firebase_uid);
CREATE INDEX IF NOT EXISTS idx_staff_roles_status ON public.staff_roles(status, role);
CREATE INDEX IF NOT EXISTS idx_staff_permissions_uid ON public.staff_permissions(firebase_uid);
CREATE INDEX IF NOT EXISTS idx_restaurant_tables_status ON public.restaurant_tables(status, floor_name);
CREATE INDEX IF NOT EXISTS idx_orders_status_created ON public.orders(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_type_created ON public.orders(order_type, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_customer_uid ON public.orders(customer_firebase_uid, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_table_id ON public.orders(table_id) WHERE table_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_orders_rider_uid ON public.orders(assigned_rider_uid) WHERE assigned_rider_uid IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_orders_date_key ON public.orders(daily_date_key);
CREATE INDEX IF NOT EXISTS idx_orders_external_id ON public.orders(external_id) WHERE external_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_order_items_order_id ON public.order_items(order_id);
CREATE INDEX IF NOT EXISTS idx_order_history_order_id ON public.order_status_history(order_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_rider_assign_rider_status ON public.rider_assignments(rider_firebase_uid, status, assigned_at DESC);
CREATE INDEX IF NOT EXISTS idx_rider_assign_order_id ON public.rider_assignments(order_id);
CREATE INDEX IF NOT EXISTS idx_delivery_records_order_id ON public.delivery_records(order_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_delivery_records_rider_uid ON public.delivery_records(rider_firebase_uid, delivery_status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_payments_order_id ON public.payments(order_id);
CREATE INDEX IF NOT EXISTS idx_payments_status_created ON public.payments(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_print_jobs_order_id ON public.print_jobs(order_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_device_tokens_uid_portal ON public.device_tokens(firebase_uid, portal) WHERE is_active = true;
CREATE INDEX IF NOT EXISTS idx_notifications_target ON public.notifications(target_portal, target_firebase_uid, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_activity_logs_created ON public.activity_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_activity_logs_actor ON public.activity_logs(actor_firebase_uid, created_at DESC);

-- Triggers (idempotent recreate)
DROP TRIGGER IF EXISTS trg_profiles_updated_at ON public.profiles;
CREATE TRIGGER trg_profiles_updated_at BEFORE UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_staff_roles_updated_at ON public.staff_roles;
CREATE TRIGGER trg_staff_roles_updated_at BEFORE UPDATE ON public.staff_roles FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_staff_permissions_updated_at ON public.staff_permissions;
CREATE TRIGGER trg_staff_permissions_updated_at BEFORE UPDATE ON public.staff_permissions FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_restaurant_settings_updated_at ON public.restaurant_settings;
CREATE TRIGGER trg_restaurant_settings_updated_at BEFORE UPDATE ON public.restaurant_settings FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_restaurant_tables_updated_at ON public.restaurant_tables;
CREATE TRIGGER trg_restaurant_tables_updated_at BEFORE UPDATE ON public.restaurant_tables FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_orders_updated_at ON public.orders;
CREATE TRIGGER trg_orders_updated_at BEFORE UPDATE ON public.orders FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_order_items_updated_at ON public.order_items;
CREATE TRIGGER trg_order_items_updated_at BEFORE UPDATE ON public.order_items FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_rider_assignments_updated_at ON public.rider_assignments;
CREATE TRIGGER trg_rider_assignments_updated_at BEFORE UPDATE ON public.rider_assignments FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_delivery_records_updated_at ON public.delivery_records;
CREATE TRIGGER trg_delivery_records_updated_at BEFORE UPDATE ON public.delivery_records FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_device_tokens_updated_at ON public.device_tokens;
CREATE TRIGGER trg_device_tokens_updated_at BEFORE UPDATE ON public.device_tokens FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Seed default settings row safely
INSERT INTO public.restaurant_settings (id, restaurant_name)
VALUES ('default', 'Dera Shanwari')
ON CONFLICT (id) DO NOTHING;

-- >>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>
-- PART 2 / 3: ROW LEVEL SECURITY, JWT HELPERS & PRIVACY-SAFE RIDER VIEW
-- >>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>

-- =============================================================================
-- Dera Shanwari Super App — Migration 0002: RLS & Least-Privilege Security
-- Firebase Auth Third-Party JWT Helpers + Strict Role Isolation
-- Super Admin: derashanwariresturantfastfood@gmail.com
-- Security Guarantees:
--   - RLS enabled on EVERY operational table
--   - ZERO unrestricted USING (true) or WITH CHECK (true) policies
--   - NULL-safe firebase_uid() (never matches empty string when unauthenticated)
--   - SECURITY INVOKER on rider_delivery_assignments view (RLS never bypassed)
--   - Riders strictly isolated from orders, order_items, and payments
--   - Only Owner / Super Admin can write staff_roles or staff_permissions
-- =============================================================================

-- Firebase JWT claim helpers (returns NULL when unauthenticated so NULL = x is always false)
CREATE OR REPLACE FUNCTION public.firebase_uid()
RETURNS text
LANGUAGE sql
STABLE
AS $$
  SELECT NULLIF(
    btrim(COALESCE(NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub', '')),
    ''
  );
$$;

CREATE OR REPLACE FUNCTION public.firebase_email()
RETURNS text
LANGUAGE sql
STABLE
AS $$
  SELECT NULLIF(
    LOWER(btrim(COALESCE(NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'email', ''))),
    ''
  );
$$;

CREATE OR REPLACE FUNCTION public.is_super_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(public.firebase_email() = 'derashanwariresturantfastfood@gmail.com', false)
    OR (
      public.firebase_uid() IS NOT NULL
      AND EXISTS (
        SELECT 1 FROM public.staff_roles sr
        WHERE sr.firebase_uid = public.firebase_uid()
          AND sr.role = 'super_admin'
          AND sr.status = 'approved'
      )
    );
$$;

CREATE OR REPLACE FUNCTION public.has_staff_role(allowed_roles text[])
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.is_super_admin()
    OR (
      public.firebase_uid() IS NOT NULL
      AND EXISTS (
        SELECT 1 FROM public.staff_roles sr
        WHERE sr.firebase_uid = public.firebase_uid()
          AND sr.status = 'approved'
          AND sr.role = ANY(allowed_roles)
      )
    );
$$;

CREATE OR REPLACE FUNCTION public.has_permission(perm_name text)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  allowed boolean := false;
BEGIN
  IF public.is_super_admin() THEN
    RETURN true;
  END IF;
  IF public.firebase_uid() IS NULL THEN
    RETURN false;
  END IF;
  SELECT CASE perm_name
    WHEN 'financial_reports' THEN sp.can_view_financial_reports
    WHEN 'manage_orders' THEN sp.can_manage_orders
    WHEN 'update_order_status' THEN sp.can_update_order_status
    WHEN 'cancel_orders' THEN sp.can_cancel_orders
    WHEN 'free_tables' THEN sp.can_free_tables
    WHEN 'settle_bills' THEN sp.can_settle_bills
    WHEN 'assign_riders' THEN sp.can_assign_riders
    WHEN 'manage_menu' THEN sp.can_manage_menu
    WHEN 'manage_staff' THEN sp.can_manage_staff
    ELSE false
  END
  INTO allowed
  FROM public.staff_permissions sp
  WHERE sp.firebase_uid = public.firebase_uid()
  LIMIT 1;
  RETURN COALESCE(allowed, false);
END;
$$;

-- Privacy-safe rider delivery view WITH security_invoker = true (strictly enforces RLS,
-- and explicitly excludes ALL money, subtotal, tax, COD, and payment fields)
CREATE OR REPLACE VIEW public.rider_delivery_assignments
WITH (security_invoker = true) AS
SELECT
  id,
  order_id,
  order_number,
  rider_firebase_uid,
  rider_name,
  customer_name,
  customer_phone,
  delivery_address,
  delivery_instructions,
  delivery_lat,
  delivery_lng,
  location_map_url,
  status,
  decline_reason,
  failure_reason,
  assigned_at,
  accepted_at,
  picked_up_at,
  delivered_at,
  updated_at
FROM public.rider_assignments;

-- Enable RLS on ALL 16 operational tables
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.staff_roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.staff_permissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.restaurant_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.restaurant_tables ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.daily_order_counters ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_status_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rider_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.delivery_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.print_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.device_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.activity_logs ENABLE ROW LEVEL SECURITY;

-- -----------------------------------------------------------------------------
-- profiles
-- -----------------------------------------------------------------------------
DROP POLICY IF EXISTS profiles_select_own_or_admin ON public.profiles;
CREATE POLICY profiles_select_own_or_admin ON public.profiles
  FOR SELECT USING (
    (public.firebase_uid() IS NOT NULL AND firebase_uid = public.firebase_uid())
    OR public.has_staff_role(ARRAY['admin','manager','counter','cashier'])
  );

DROP POLICY IF EXISTS profiles_upsert_own ON public.profiles;
CREATE POLICY profiles_upsert_own ON public.profiles
  FOR INSERT WITH CHECK (
    public.firebase_uid() IS NOT NULL AND firebase_uid = public.firebase_uid()
  );

DROP POLICY IF EXISTS profiles_update_own_or_super ON public.profiles;
CREATE POLICY profiles_update_own_or_super ON public.profiles
  FOR UPDATE USING (
    (public.firebase_uid() IS NOT NULL AND firebase_uid = public.firebase_uid())
    OR public.is_super_admin()
  )
  WITH CHECK (
    (public.firebase_uid() IS NOT NULL AND firebase_uid = public.firebase_uid())
    OR public.is_super_admin()
  );

-- -----------------------------------------------------------------------------
-- staff_roles (Super Admin ONLY writes; staff can read own role)
-- -----------------------------------------------------------------------------
DROP POLICY IF EXISTS staff_roles_select ON public.staff_roles;
CREATE POLICY staff_roles_select ON public.staff_roles
  FOR SELECT USING (
    (public.firebase_uid() IS NOT NULL AND firebase_uid = public.firebase_uid())
    OR public.has_staff_role(ARRAY['admin','manager'])
  );

DROP POLICY IF EXISTS staff_roles_super_admin_write ON public.staff_roles;
CREATE POLICY staff_roles_super_admin_write ON public.staff_roles
  FOR ALL USING (public.is_super_admin())
  WITH CHECK (public.is_super_admin());

-- -----------------------------------------------------------------------------
-- staff_permissions (Super Admin ONLY writes; users can read own permissions)
-- -----------------------------------------------------------------------------
DROP POLICY IF EXISTS staff_permissions_select ON public.staff_permissions;
CREATE POLICY staff_permissions_select ON public.staff_permissions
  FOR SELECT USING (
    (public.firebase_uid() IS NOT NULL AND firebase_uid = public.firebase_uid())
    OR public.has_staff_role(ARRAY['admin'])
  );

DROP POLICY IF EXISTS staff_permissions_super_admin_write ON public.staff_permissions;
CREATE POLICY staff_permissions_super_admin_write ON public.staff_permissions
  FOR ALL USING (public.is_super_admin())
  WITH CHECK (public.is_super_admin());

-- -----------------------------------------------------------------------------
-- restaurant_settings (Authenticated Firebase users read; Admin/Super Admin write)
-- -----------------------------------------------------------------------------
DROP POLICY IF EXISTS restaurant_settings_read ON public.restaurant_settings;
CREATE POLICY restaurant_settings_read ON public.restaurant_settings
  FOR SELECT USING (
    public.firebase_uid() IS NOT NULL
    OR public.has_staff_role(ARRAY['admin','manager','counter','cashier','waiter','kitchen','rider','accountant'])
  );

DROP POLICY IF EXISTS restaurant_settings_write ON public.restaurant_settings;
CREATE POLICY restaurant_settings_write ON public.restaurant_settings
  FOR ALL USING (public.has_staff_role(ARRAY['admin']))
  WITH CHECK (public.has_staff_role(ARRAY['admin']));

-- -----------------------------------------------------------------------------
-- restaurant_tables (Staff read; Waiter CANNOT free tables — Counter/Admin only)
-- -----------------------------------------------------------------------------
DROP POLICY IF EXISTS restaurant_tables_staff_read ON public.restaurant_tables;
CREATE POLICY restaurant_tables_staff_read ON public.restaurant_tables
  FOR SELECT USING (
    public.has_staff_role(ARRAY['admin','manager','counter','cashier','waiter','kitchen'])
  );

DROP POLICY IF EXISTS restaurant_tables_admin_counter_write ON public.restaurant_tables;
CREATE POLICY restaurant_tables_admin_counter_write ON public.restaurant_tables
  FOR UPDATE USING (
    public.has_staff_role(ARRAY['admin','manager','counter','cashier'])
    OR public.has_permission('free_tables')
  )
  WITH CHECK (
    public.has_staff_role(ARRAY['admin','manager','counter','cashier'])
    OR public.has_permission('free_tables')
  );

DROP POLICY IF EXISTS restaurant_tables_admin_insert_delete ON public.restaurant_tables;
CREATE POLICY restaurant_tables_admin_insert_delete ON public.restaurant_tables
  FOR ALL USING (public.has_staff_role(ARRAY['admin','manager']))
  WITH CHECK (public.has_staff_role(ARRAY['admin','manager']));

-- -----------------------------------------------------------------------------
-- daily_order_counters (Backend/service_role only; Admin read-only)
-- -----------------------------------------------------------------------------
DROP POLICY IF EXISTS daily_order_counters_admin_read ON public.daily_order_counters;
CREATE POLICY daily_order_counters_admin_read ON public.daily_order_counters
  FOR SELECT USING (public.has_staff_role(ARRAY['admin']));

-- -----------------------------------------------------------------------------
-- orders (Customers read own ONLY; Riders blocked from financial order rows; Staff scoped)
-- -----------------------------------------------------------------------------
DROP POLICY IF EXISTS orders_select_scoped ON public.orders;
CREATE POLICY orders_select_scoped ON public.orders
  FOR SELECT USING (
    (public.firebase_uid() IS NOT NULL AND customer_firebase_uid = public.firebase_uid())
    OR public.has_staff_role(ARRAY['admin','manager','counter','cashier','kitchen'])
    OR (
      public.has_staff_role(ARRAY['waiter'])
      AND order_type = 'dine_in'
    )
  );

DROP POLICY IF EXISTS orders_insert_scoped ON public.orders;
CREATE POLICY orders_insert_scoped ON public.orders
  FOR INSERT WITH CHECK (
    (public.firebase_uid() IS NOT NULL AND customer_firebase_uid = public.firebase_uid())
    OR public.has_staff_role(ARRAY['admin','manager','counter','cashier','waiter'])
  );

DROP POLICY IF EXISTS orders_update_staff ON public.orders;
CREATE POLICY orders_update_staff ON public.orders
  FOR UPDATE USING (
    public.has_staff_role(ARRAY['admin','manager','counter','cashier','kitchen'])
    OR (public.has_staff_role(ARRAY['waiter']) AND order_type = 'dine_in')
  )
  WITH CHECK (
    public.has_staff_role(ARRAY['admin','manager','counter','cashier','kitchen'])
    OR (public.has_staff_role(ARRAY['waiter']) AND order_type = 'dine_in')
  );

-- -----------------------------------------------------------------------------
-- order_items (Customers own, Waiters dine_in, Counter/Admin/Kitchen all; Riders blocked)
-- -----------------------------------------------------------------------------
DROP POLICY IF EXISTS order_items_select_scoped ON public.order_items;
CREATE POLICY order_items_select_scoped ON public.order_items
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM public.orders o
      WHERE o.id = order_items.order_id
        AND (
          (public.firebase_uid() IS NOT NULL AND o.customer_firebase_uid = public.firebase_uid())
          OR public.has_staff_role(ARRAY['admin','manager','counter','cashier','kitchen'])
          OR (public.has_staff_role(ARRAY['waiter']) AND o.order_type = 'dine_in')
        )
    )
  );

DROP POLICY IF EXISTS order_items_insert_scoped ON public.order_items;
CREATE POLICY order_items_insert_scoped ON public.order_items
  FOR INSERT WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.orders o
      WHERE o.id = order_items.order_id
        AND (
          (public.firebase_uid() IS NOT NULL AND o.customer_firebase_uid = public.firebase_uid())
          OR public.has_staff_role(ARRAY['admin','manager','counter','cashier'])
          OR (public.has_staff_role(ARRAY['waiter']) AND o.order_type = 'dine_in')
        )
    )
  );

DROP POLICY IF EXISTS order_items_update_staff ON public.order_items;
CREATE POLICY order_items_update_staff ON public.order_items
  FOR UPDATE USING (
    EXISTS (
      SELECT 1 FROM public.orders o
      WHERE o.id = order_items.order_id
        AND (
          public.has_staff_role(ARRAY['admin','manager','counter','cashier'])
          OR (public.has_staff_role(ARRAY['waiter']) AND o.order_type = 'dine_in')
        )
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.orders o
      WHERE o.id = order_items.order_id
        AND (
          public.has_staff_role(ARRAY['admin','manager','counter','cashier'])
          OR (public.has_staff_role(ARRAY['waiter']) AND o.order_type = 'dine_in')
        )
    )
  );

-- -----------------------------------------------------------------------------
-- order_status_history
-- -----------------------------------------------------------------------------
DROP POLICY IF EXISTS order_status_history_read ON public.order_status_history;
CREATE POLICY order_status_history_read ON public.order_status_history
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM public.orders o
      WHERE o.id = order_status_history.order_id
        AND (
          (public.firebase_uid() IS NOT NULL AND o.customer_firebase_uid = public.firebase_uid())
          OR public.has_staff_role(ARRAY['admin','manager','counter','cashier','kitchen'])
          OR (public.has_staff_role(ARRAY['waiter']) AND o.order_type = 'dine_in')
        )
    )
  );

-- -----------------------------------------------------------------------------
-- rider_assignments (Rider sees/updates ONLY own assignments; Admin/Counter manage)
-- -----------------------------------------------------------------------------
DROP POLICY IF EXISTS rider_assignments_select_scoped ON public.rider_assignments;
CREATE POLICY rider_assignments_select_scoped ON public.rider_assignments
  FOR SELECT USING (
    (public.firebase_uid() IS NOT NULL AND rider_firebase_uid = public.firebase_uid())
    OR public.has_staff_role(ARRAY['admin','manager','counter','cashier'])
  );

DROP POLICY IF EXISTS rider_assignments_manage ON public.rider_assignments;
CREATE POLICY rider_assignments_manage ON public.rider_assignments
  FOR INSERT WITH CHECK (public.has_staff_role(ARRAY['admin','manager','counter','cashier']));

DROP POLICY IF EXISTS rider_assignments_update ON public.rider_assignments;
CREATE POLICY rider_assignments_update ON public.rider_assignments
  FOR UPDATE USING (
    (public.firebase_uid() IS NOT NULL AND rider_firebase_uid = public.firebase_uid())
    OR public.has_staff_role(ARRAY['admin','manager','counter','cashier'])
  )
  WITH CHECK (
    (public.firebase_uid() IS NOT NULL AND rider_firebase_uid = public.firebase_uid())
    OR public.has_staff_role(ARRAY['admin','manager','counter','cashier'])
  );

-- -----------------------------------------------------------------------------
-- delivery_records (Rider sees/logs ONLY own delivery records; Admin/Counter read all)
-- -----------------------------------------------------------------------------
DROP POLICY IF EXISTS delivery_records_select_scoped ON public.delivery_records;
CREATE POLICY delivery_records_select_scoped ON public.delivery_records
  FOR SELECT USING (
    (public.firebase_uid() IS NOT NULL AND rider_firebase_uid = public.firebase_uid())
    OR public.has_staff_role(ARRAY['admin','manager','counter','cashier'])
  );

DROP POLICY IF EXISTS delivery_records_insert_scoped ON public.delivery_records;
CREATE POLICY delivery_records_insert_scoped ON public.delivery_records
  FOR INSERT WITH CHECK (
    (public.firebase_uid() IS NOT NULL AND rider_firebase_uid = public.firebase_uid() AND public.has_staff_role(ARRAY['rider']))
    OR public.has_staff_role(ARRAY['admin','manager','counter','cashier'])
  );

DROP POLICY IF EXISTS delivery_records_update_scoped ON public.delivery_records;
CREATE POLICY delivery_records_update_scoped ON public.delivery_records
  FOR UPDATE USING (
    (public.firebase_uid() IS NOT NULL AND rider_firebase_uid = public.firebase_uid() AND public.has_staff_role(ARRAY['rider']))
    OR public.has_staff_role(ARRAY['admin','manager','counter','cashier'])
  )
  WITH CHECK (
    (public.firebase_uid() IS NOT NULL AND rider_firebase_uid = public.firebase_uid() AND public.has_staff_role(ARRAY['rider']))
    OR public.has_staff_role(ARRAY['admin','manager','counter','cashier'])
  );

-- -----------------------------------------------------------------------------
-- payments (STRICTLY Admin / Accountant / financial_reports — NO Rider, NO Waiter, NO Counter report leak)
-- -----------------------------------------------------------------------------
DROP POLICY IF EXISTS payments_financial_select ON public.payments;
CREATE POLICY payments_financial_select ON public.payments
  FOR SELECT USING (
    public.has_staff_role(ARRAY['admin','accountant'])
    OR public.has_permission('financial_reports')
  );

DROP POLICY IF EXISTS payments_settle_insert ON public.payments;
CREATE POLICY payments_settle_insert ON public.payments
  FOR INSERT WITH CHECK (
    public.has_staff_role(ARRAY['admin','manager','counter','cashier'])
    OR public.has_permission('settle_bills')
  );

-- -----------------------------------------------------------------------------
-- print_jobs (Operational staff only)
-- -----------------------------------------------------------------------------
DROP POLICY IF EXISTS print_jobs_staff_rw ON public.print_jobs;
CREATE POLICY print_jobs_staff_rw ON public.print_jobs
  FOR ALL USING (public.has_staff_role(ARRAY['admin','manager','counter','cashier','waiter','kitchen']))
  WITH CHECK (public.has_staff_role(ARRAY['admin','manager','counter','cashier','waiter','kitchen']));

-- -----------------------------------------------------------------------------
-- device_tokens (Own tokens only)
-- -----------------------------------------------------------------------------
DROP POLICY IF EXISTS device_tokens_own ON public.device_tokens;
CREATE POLICY device_tokens_own ON public.device_tokens
  FOR ALL USING (
    (public.firebase_uid() IS NOT NULL AND firebase_uid = public.firebase_uid())
    OR public.is_super_admin()
  )
  WITH CHECK (
    (public.firebase_uid() IS NOT NULL AND firebase_uid = public.firebase_uid())
    OR public.is_super_admin()
  );

-- -----------------------------------------------------------------------------
-- notifications (Own notifications or matching authorized portal)
-- -----------------------------------------------------------------------------
DROP POLICY IF EXISTS notifications_scoped_read ON public.notifications;
CREATE POLICY notifications_scoped_read ON public.notifications
  FOR SELECT USING (
    (public.firebase_uid() IS NOT NULL AND target_firebase_uid = public.firebase_uid())
    OR (target_portal = 'admin' AND public.has_staff_role(ARRAY['admin','manager']))
    OR (target_portal = 'counter' AND public.has_staff_role(ARRAY['admin','manager','counter','cashier']))
    OR (target_portal = 'waiter' AND public.has_staff_role(ARRAY['admin','manager','waiter']))
    OR (
      target_portal = 'rider'
      AND public.has_staff_role(ARRAY['rider'])
      AND public.firebase_uid() IS NOT NULL
      AND target_firebase_uid = public.firebase_uid()
    )
  );

-- -----------------------------------------------------------------------------
-- activity_logs (Admin/Manager read only — server/service_role writes only)
-- -----------------------------------------------------------------------------
DROP POLICY IF EXISTS activity_logs_admin_read ON public.activity_logs;
CREATE POLICY activity_logs_admin_read ON public.activity_logs
  FOR SELECT USING (public.has_staff_role(ARRAY['admin','manager']));

-- >>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>
-- PART 3 / 3: ATOMIC TRANSACTIONAL FUNCTIONS, RPC LOCKDOWN & REALTIME
-- >>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>

-- =============================================================================
-- Dera Shanwari Super App — Migration 0003: Transactional Functions & Realtime
-- Atomic idempotent ordering, status workflow, table settlement, rider dispatch,
-- delivery milestone logging, print job deduplication, and Realtime publication.
-- Security: All privileged SECURITY DEFINER RPCs are REVOKEd from PUBLIC/anon/
-- authenticated and GRANTed strictly to service_role (Express server only).
-- =============================================================================

-- 1. Atomic daily sequential order number
CREATE OR REPLACE FUNCTION public.next_daily_order_sequence(p_date_key text)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_seq integer;
BEGIN
  INSERT INTO public.daily_order_counters (date_key, seq, updated_at)
  VALUES (p_date_key, 1, now())
  ON CONFLICT (date_key)
  DO UPDATE SET seq = public.daily_order_counters.seq + 1, updated_at = now()
  RETURNING seq INTO v_seq;
  RETURN v_seq;
END;
$$;

-- 2. Valid order status transitions (NEW -> ACCEPTED -> PREPARING -> READY -> ON_THE_WAY -> COMPLETED)
CREATE OR REPLACE FUNCTION public.is_valid_order_transition(p_from text, p_to text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE
    WHEN p_from = p_to THEN true
    WHEN p_from = 'NEW' AND p_to IN ('ACCEPTED','PREPARING','READY','CANCELLED','REJECTED') THEN true
    WHEN p_from = 'ACCEPTED' AND p_to IN ('PREPARING','READY','CANCELLED') THEN true
    WHEN p_from = 'PREPARING' AND p_to IN ('READY','COMPLETED','CANCELLED') THEN true
    WHEN p_from = 'READY' AND p_to IN ('ON_THE_WAY','COMPLETED','CANCELLED') THEN true
    WHEN p_from = 'ON_THE_WAY' AND p_to IN ('COMPLETED','CANCELLED') THEN true
    ELSE false
  END;
$$;

-- 3. Atomic status transition + immutable audit trail
CREATE OR REPLACE FUNCTION public.transition_order_status(
  p_order_id uuid,
  p_new_status text,
  p_actor_uid text,
  p_actor_role text,
  p_actor_name text DEFAULT NULL,
  p_reason text DEFAULT NULL
)
RETURNS public.orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order public.orders;
  v_prev_status text;
BEGIN
  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ORDER_NOT_FOUND';
  END IF;

  v_prev_status := v_order.status;

  IF NOT public.is_valid_order_transition(v_prev_status, p_new_status) THEN
    RAISE EXCEPTION 'INVALID_ORDER_TRANSITION: % -> %', v_prev_status, p_new_status;
  END IF;

  UPDATE public.orders
  SET
    status = p_new_status,
    updated_by_uid = p_actor_uid,
    order_revision = order_revision + 1,
    accepted_at = CASE WHEN p_new_status = 'ACCEPTED' THEN COALESCE(accepted_at, now()) ELSE accepted_at END,
    preparing_at = CASE WHEN p_new_status = 'PREPARING' THEN COALESCE(preparing_at, now()) ELSE preparing_at END,
    ready_at = CASE WHEN p_new_status = 'READY' THEN COALESCE(ready_at, now()) ELSE ready_at END,
    dispatched_at = CASE WHEN p_new_status = 'ON_THE_WAY' THEN COALESCE(dispatched_at, now()) ELSE dispatched_at END,
    completed_at = CASE WHEN p_new_status = 'COMPLETED' THEN COALESCE(completed_at, now()) ELSE completed_at END,
    cancelled_at = CASE WHEN p_new_status IN ('CANCELLED','REJECTED') THEN COALESCE(cancelled_at, now()) ELSE cancelled_at END,
    cancel_reason = CASE WHEN p_new_status IN ('CANCELLED','REJECTED') THEN COALESCE(p_reason, cancel_reason) ELSE cancel_reason END
  WHERE id = p_order_id
  RETURNING * INTO v_order;

  INSERT INTO public.order_status_history (
    order_id, previous_status, new_status, actor_firebase_uid, actor_role, actor_name, reason
  ) VALUES (
    p_order_id, v_prev_status, p_new_status, p_actor_uid, p_actor_role, p_actor_name, p_reason
  );

  RETURN v_order;
END;
$$;

-- 4. Atomic table bill settlement + automatic table release (Counter / Admin ONLY — Waiter rejected)
CREATE OR REPLACE FUNCTION public.settle_table_bill_atomic(
  p_order_id uuid,
  p_table_id uuid,
  p_amount_pkr numeric,
  p_payment_method text,
  p_idempotency_key text,
  p_actor_uid text,
  p_actor_role text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order public.orders;
  v_prev_status text;
BEGIN
  IF p_actor_role NOT IN ('super_admin','admin','manager','counter','cashier') THEN
    RAISE EXCEPTION 'FORBIDDEN_TABLE_SETTLEMENT';
  END IF;

  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ORDER_NOT_FOUND';
  END IF;

  -- Capture previous status BEFORE updating the order row
  v_prev_status := v_order.status;

  -- Idempotent payment insert
  INSERT INTO public.payments (
    order_id, idempotency_key, amount_pkr, payment_method, status, collected_by_uid, verified_at
  )
  VALUES (
    p_order_id, p_idempotency_key, GREATEST(0, p_amount_pkr), COALESCE(p_payment_method, 'Cash'), 'captured', p_actor_uid, now()
  )
  ON CONFLICT (idempotency_key) DO NOTHING;

  UPDATE public.orders
  SET
    paid_pkr = GREATEST(paid_pkr, LEAST(total_pkr, p_amount_pkr)),
    payment_method = COALESCE(p_payment_method, payment_method),
    payment_status = 'paid',
    status = 'COMPLETED',
    order_revision = order_revision + 1,
    completed_at = COALESCE(completed_at, now()),
    updated_by_uid = p_actor_uid
  WHERE id = p_order_id
  RETURNING * INTO v_order;

  IF p_table_id IS NOT NULL THEN
    UPDATE public.restaurant_tables
    SET
      status = 'available',
      active_order_id = NULL,
      guest_count = 0,
      occupied_since = NULL
    WHERE id = p_table_id;
  END IF;

  INSERT INTO public.order_status_history (
    order_id, previous_status, new_status, actor_firebase_uid, actor_role, reason
  ) VALUES (
    p_order_id, v_prev_status, 'COMPLETED', p_actor_uid, p_actor_role, 'Bill settled & table cleared'
  );

  INSERT INTO public.activity_logs (actor_firebase_uid, actor_role, action, entity_type, entity_id, details)
  VALUES (
    p_actor_uid,
    p_actor_role,
    'TABLE_BILL_SETTLED',
    'orders',
    p_order_id::text,
    jsonb_build_object('table_id', p_table_id, 'amount_pkr', p_amount_pkr, 'method', p_payment_method)
  );

  RETURN jsonb_build_object('ok', true, 'order_id', p_order_id, 'previous_status', v_prev_status, 'table_cleared', p_table_id IS NOT NULL);
END;
$$;

-- 5. Atomic rider assignment (strictly omits payment totals from rider_assignments & delivery_records)
CREATE OR REPLACE FUNCTION public.assign_rider_atomic(
  p_order_id uuid,
  p_rider_uid text,
  p_rider_name text,
  p_rider_phone text,
  p_actor_uid text,
  p_actor_role text
)
RETURNS public.rider_assignments
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order public.orders;
  v_assignment public.rider_assignments;
BEGIN
  IF p_actor_role NOT IN ('super_admin','admin','manager','counter','cashier') THEN
    RAISE EXCEPTION 'FORBIDDEN_RIDER_ASSIGNMENT';
  END IF;

  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ORDER_NOT_FOUND';
  END IF;

  UPDATE public.orders
  SET
    assigned_rider_uid = p_rider_uid,
    assigned_rider_name = p_rider_name,
    assigned_rider_phone = p_rider_phone,
    updated_by_uid = p_actor_uid
  WHERE id = p_order_id;

  INSERT INTO public.rider_assignments (
    order_id, order_number, rider_firebase_uid, rider_name, rider_phone,
    customer_name, customer_phone, delivery_address, delivery_instructions,
    delivery_lat, delivery_lng, location_map_url, status, assigned_by_uid
  )
  VALUES (
    v_order.id, v_order.order_number, p_rider_uid, p_rider_name, p_rider_phone,
    v_order.customer_name, v_order.customer_phone, v_order.delivery_address, v_order.delivery_instructions,
    v_order.delivery_lat, v_order.delivery_lng, v_order.location_map_url, 'assigned', p_actor_uid
  )
  ON CONFLICT (order_id, rider_firebase_uid)
  DO UPDATE SET
    status = 'assigned',
    rider_name = EXCLUDED.rider_name,
    rider_phone = EXCLUDED.rider_phone,
    updated_at = now()
  RETURNING * INTO v_assignment;

  INSERT INTO public.delivery_records (
    order_id, rider_assignment_id, order_number, rider_firebase_uid, rider_name,
    delivery_status, latitude, longitude
  )
  VALUES (
    v_order.id, v_assignment.id, v_order.order_number, p_rider_uid, p_rider_name,
    'assigned', v_order.delivery_lat, v_order.delivery_lng
  );

  INSERT INTO public.activity_logs (actor_firebase_uid, actor_role, action, entity_type, entity_id, details)
  VALUES (
    p_actor_uid,
    p_actor_role,
    'RIDER_ASSIGNED',
    'rider_assignments',
    v_assignment.id::text,
    jsonb_build_object('order_id', v_order.id, 'order_number', v_order.order_number, 'rider_uid', p_rider_uid)
  );

  RETURN v_assignment;
END;
$$;

-- 6. Atomic delivery milestone logger (updates rider_assignments + delivery_records + order status)
CREATE OR REPLACE FUNCTION public.record_delivery_milestone(
  p_assignment_id uuid,
  p_rider_uid text,
  p_new_status text,
  p_latitude numeric DEFAULT NULL,
  p_longitude numeric DEFAULT NULL,
  p_note text DEFAULT NULL,
  p_proof_photo_url text DEFAULT NULL,
  p_reason text DEFAULT NULL
)
RETURNS public.rider_assignments
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_assignment public.rider_assignments;
  v_order public.orders;
  v_prev_order_status text;
  v_target_order_status text;
BEGIN
  IF p_new_status NOT IN ('accepted','picked_up','delivered','failed','declined') THEN
    RAISE EXCEPTION 'INVALID_DELIVERY_STATUS: %', p_new_status;
  END IF;

  SELECT * INTO v_assignment
  FROM public.rider_assignments
  WHERE id = p_assignment_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ASSIGNMENT_NOT_FOUND';
  END IF;

  IF v_assignment.rider_firebase_uid <> p_rider_uid THEN
    RAISE EXCEPTION 'FORBIDDEN_RIDER_OWNERSHIP';
  END IF;

  UPDATE public.rider_assignments
  SET
    status = p_new_status,
    accepted_at = CASE WHEN p_new_status = 'accepted' THEN COALESCE(accepted_at, now()) ELSE accepted_at END,
    picked_up_at = CASE WHEN p_new_status = 'picked_up' THEN COALESCE(picked_up_at, now()) ELSE picked_up_at END,
    delivered_at = CASE WHEN p_new_status = 'delivered' THEN COALESCE(delivered_at, now()) ELSE delivered_at END,
    decline_reason = CASE WHEN p_new_status = 'declined' THEN COALESCE(p_reason, decline_reason) ELSE decline_reason END,
    failure_reason = CASE WHEN p_new_status = 'failed' THEN COALESCE(p_reason, failure_reason) ELSE failure_reason END
  WHERE id = p_assignment_id
  RETURNING * INTO v_assignment;

  INSERT INTO public.delivery_records (
    order_id, rider_assignment_id, order_number, rider_firebase_uid, rider_name,
    delivery_status, latitude, longitude, proof_note, proof_photo_url, failure_reason,
    dispatched_at, delivered_at
  )
  VALUES (
    v_assignment.order_id, v_assignment.id, v_assignment.order_number,
    v_assignment.rider_firebase_uid, v_assignment.rider_name,
    p_new_status, p_latitude, p_longitude, p_note, p_proof_photo_url,
    CASE WHEN p_new_status IN ('failed','declined') THEN p_reason ELSE NULL END,
    CASE WHEN p_new_status = 'picked_up' THEN now() ELSE NULL END,
    CASE WHEN p_new_status = 'delivered' THEN now() ELSE NULL END
  );

  -- Mirror delivery progression onto parent order safely
  IF p_new_status IN ('picked_up', 'delivered') THEN
    SELECT * INTO v_order FROM public.orders WHERE id = v_assignment.order_id FOR UPDATE;
    IF FOUND THEN
      v_prev_order_status := v_order.status;
      v_target_order_status := CASE WHEN p_new_status = 'picked_up' THEN 'ON_THE_WAY' ELSE 'COMPLETED' END;
      IF public.is_valid_order_transition(v_prev_order_status, v_target_order_status) THEN
        UPDATE public.orders
        SET
          status = v_target_order_status,
          updated_by_uid = p_rider_uid,
          order_revision = order_revision + 1,
          dispatched_at = CASE WHEN v_target_order_status = 'ON_THE_WAY' THEN COALESCE(dispatched_at, now()) ELSE dispatched_at END,
          completed_at = CASE WHEN v_target_order_status = 'COMPLETED' THEN COALESCE(completed_at, now()) ELSE completed_at END
        WHERE id = v_order.id;

        INSERT INTO public.order_status_history (
          order_id, previous_status, new_status, actor_firebase_uid, actor_role, actor_name, reason
        ) VALUES (
          v_order.id, v_prev_order_status, v_target_order_status, p_rider_uid, 'rider', v_assignment.rider_name,
          COALESCE(p_note, 'Rider marked ' || p_new_status)
        );
      END IF;
    END IF;
  END IF;

  RETURN v_assignment;
END;
$$;

-- 7. Duplicate-safe print job logger
CREATE OR REPLACE FUNCTION public.record_print_job_idempotent(
  p_idempotency_key text,
  p_order_id uuid,
  p_order_number text,
  p_job_type text,
  p_printer_channel text,
  p_order_revision integer,
  p_add_on_batch_id text,
  p_actor_uid text,
  p_actor_name text,
  p_payload jsonb DEFAULT '{}'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_existing public.print_jobs;
  v_inserted public.print_jobs;
BEGIN
  SELECT * INTO v_existing FROM public.print_jobs WHERE idempotency_key = p_idempotency_key LIMIT 1;
  IF FOUND THEN
    RETURN jsonb_build_object('ok', true, 'duplicate', true, 'id', v_existing.id, 'status', v_existing.status);
  END IF;

  INSERT INTO public.print_jobs (
    idempotency_key, order_id, order_number, job_type, printer_channel,
    order_revision, add_on_batch_id, status, requested_by_uid, requested_by_name, payload
  )
  VALUES (
    p_idempotency_key, p_order_id, p_order_number, p_job_type, p_printer_channel,
    GREATEST(1, COALESCE(p_order_revision, 1)), p_add_on_batch_id, 'queued', p_actor_uid, p_actor_name, COALESCE(p_payload, '{}'::jsonb)
  )
  RETURNING * INTO v_inserted;

  RETURN jsonb_build_object('ok', true, 'duplicate', false, 'id', v_inserted.id, 'status', v_inserted.status);
END;
$$;

-- -----------------------------------------------------------------------------
-- Lock down EXECUTE on all privileged SECURITY DEFINER RPCs to service_role ONLY
-- (Prevents direct browser/anon invocation bypassing Express Firebase Auth + RBAC)
-- -----------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.next_daily_order_sequence(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.next_daily_order_sequence(text) TO service_role;

REVOKE ALL ON FUNCTION public.transition_order_status(uuid, text, text, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.transition_order_status(uuid, text, text, text, text, text) TO service_role;

REVOKE ALL ON FUNCTION public.settle_table_bill_atomic(uuid, uuid, numeric, text, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.settle_table_bill_atomic(uuid, uuid, numeric, text, text, text, text) TO service_role;

REVOKE ALL ON FUNCTION public.assign_rider_atomic(uuid, text, text, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.assign_rider_atomic(uuid, text, text, text, text, text) TO service_role;

REVOKE ALL ON FUNCTION public.record_delivery_milestone(uuid, text, text, numeric, numeric, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_delivery_milestone(uuid, text, text, numeric, numeric, text, text, text) TO service_role;

REVOKE ALL ON FUNCTION public.record_print_job_idempotent(text, uuid, text, text, text, integer, text, text, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_print_job_idempotent(text, uuid, text, text, text, integer, text, text, text, jsonb) TO service_role;

-- -----------------------------------------------------------------------------
-- Enable Supabase Realtime publication safely (idempotent)
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  tbl text;
  realtime_tables text[] := ARRAY[
    'orders',
    'order_items',
    'restaurant_tables',
    'rider_assignments',
    'delivery_records',
    'order_status_history',
    'print_jobs',
    'notifications'
  ];
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    FOREACH tbl IN ARRAY realtime_tables LOOP
      IF NOT EXISTS (
        SELECT 1
        FROM pg_publication_tables
        WHERE pubname = 'supabase_realtime'
          AND schemaname = 'public'
          AND tablename = tbl
      ) THEN
        EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', tbl);
      END IF;
    END LOOP;
  END IF;
END;
$$;

-- =============================================================================
-- 0005: Master AI Online Automation Ecosystem (Additive & Idempotent)
-- =============================================================================
DO $$
DECLARE
  v_con record;
BEGIN
  FOR v_con IN
    SELECT con.conname
    FROM pg_constraint con
    JOIN pg_class rel ON rel.oid = con.conrelid
    JOIN pg_namespace nsp ON nsp.oid = rel.relnamespace
    WHERE nsp.nspname = 'public'
      AND rel.relname = 'orders'
      AND con.contype = 'c'
      AND pg_get_constraintdef(con.oid) ILIKE '%order_source%'
  LOOP
    EXECUTE format('ALTER TABLE public.orders DROP CONSTRAINT IF EXISTS %I', v_con.conname);
  END LOOP;
END;
$$;

ALTER TABLE public.orders
  ADD CONSTRAINT orders_order_source_check
  CHECK (
    order_source IN (
      'customer_web',
      'counter_pos',
      'waiter_app',
      'whatsapp',
      'admin',
      'qr_dine_in',
      'CUSTOMER_WEBSITE',
      'CUSTOMER_AI_CHATBOT',
      'ONLINE_TAKEAWAY',
      'WALK_IN',
      'DINE_IN',
      'WAITER_ORDER',
      'WHATSAPP_ORDER'
    )
  );

ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS operational_mode text NOT NULL DEFAULT 'ONLINE_AUTOMATED';
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS automation_state text NOT NULL DEFAULT 'NEW_ONLINE';
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS auto_accepted_at timestamptz;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS kitchen_printed_at timestamptz;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS prep_target_minutes integer;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS prep_started_at timestamptz;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS prep_ready_at timestamptz;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS prep_extended_minutes integer NOT NULL DEFAULT 0;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS automation_exception text;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS rider_dispatch_attempts integer NOT NULL DEFAULT 0;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS last_rider_dispatch_at timestamptz;

CREATE TABLE IF NOT EXISTS public.rider_availability (
  firebase_uid text PRIMARY KEY REFERENCES public.profiles(firebase_uid) ON DELETE CASCADE,
  rider_name text NOT NULL DEFAULT 'Rider',
  rider_phone text,
  status text NOT NULL DEFAULT 'approved' CHECK (status IN ('pending', 'approved', 'suspended', 'revoked')),
  is_online boolean NOT NULL DEFAULT false,
  last_lat numeric(10,7),
  last_lng numeric(10,7),
  delivery_zones jsonb NOT NULL DEFAULT '[]'::jsonb,
  total_deliveries integer NOT NULL DEFAULT 0 CHECK (total_deliveries >= 0),
  last_assigned_at timestamptz,
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.automation_settings (
  id text PRIMARY KEY DEFAULT 'default',
  customer_ai_enabled boolean NOT NULL DEFAULT true,
  counter_ai_enabled boolean NOT NULL DEFAULT true,
  auto_accept_enabled boolean NOT NULL DEFAULT true,
  max_accept_minutes integer NOT NULL DEFAULT 5,
  auto_kitchen_print_enabled boolean NOT NULL DEFAULT true,
  require_cod_verification boolean NOT NULL DEFAULT false,
  prep_min_minutes integer NOT NULL DEFAULT 15,
  prep_default_minutes integer NOT NULL DEFAULT 20,
  prep_max_minutes integer NOT NULL DEFAULT 45,
  auto_ready_enabled boolean NOT NULL DEFAULT true,
  rider_ai_enabled boolean NOT NULL DEFAULT true,
  auto_rider_assign_enabled boolean NOT NULL DEFAULT true,
  rider_retry_interval_seconds integer NOT NULL DEFAULT 45,
  rider_max_active_orders integer NOT NULL DEFAULT 1,
  emergency_stop_automation boolean NOT NULL DEFAULT false,
  restaurant_lat numeric(10,7) DEFAULT 31.5204000,
  restaurant_lng numeric(10,7) DEFAULT 74.3587000,
  updated_by_uid text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.automation_settings (id) VALUES ('default') ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.automation_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  idempotency_key text NOT NULL UNIQUE,
  order_id uuid REFERENCES public.orders(id) ON DELETE CASCADE,
  job_type text NOT NULL CHECK (
    job_type IN (
      'AUTO_ACCEPT_ONLINE',
      'AUTO_KITCHEN_PRINT',
      'PREP_TIMER_READY',
      'AUTO_ASSIGN_RIDER',
      'RETRY_RIDER_DISPATCH',
      'PAYMENT_VERIFY_CHECK',
      'EXCEPTION_ESCALATION'
    )
  ),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'running', 'completed', 'failed', 'skipped')),
  attempts integer NOT NULL DEFAULT 0,
  max_attempts integer NOT NULL DEFAULT 5,
  next_run_at timestamptz NOT NULL DEFAULT now(),
  locked_at timestamptz,
  last_error text,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.automation_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid REFERENCES public.orders(id) ON DELETE SET NULL,
  order_number text,
  operational_mode text NOT NULL DEFAULT 'ONLINE_AUTOMATED',
  event_type text NOT NULL,
  severity text NOT NULL DEFAULT 'info' CHECK (severity IN ('info', 'success', 'warning', 'error')),
  exception_code text,
  message text NOT NULL,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  actor_uid text,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- =============================================================================
-- END OF MASTER_DERA_SHANWARI_SETUP.sql
-- Run supabase/migrations/0004_verification_and_rollback.sql (SELECT checks)
-- in SQL Editor to verify tables, FKs, RLS policies, view & Realtime setup.
-- =============================================================================

