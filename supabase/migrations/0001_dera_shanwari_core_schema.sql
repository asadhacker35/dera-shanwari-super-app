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
