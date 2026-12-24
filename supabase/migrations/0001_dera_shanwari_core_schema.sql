-- =============================================================================
-- Dera Shanwari Super App — Migration 0001: Core Operational Schema
-- Target Supabase Project: Derashanwariseeray (Branch: main)
-- Auth Provider: Firebase Auth ONLY (Project: gen-lang-client-0720723059)
-- Safe & Idempotent: Uses IF NOT EXISTS / guarded DO blocks. No DROP TABLE.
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

-- -----------------------------------------------------------------------------
-- 2. staff_roles (Super Admin managed only)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.staff_roles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  firebase_uid text NOT NULL REFERENCES public.profiles(firebase_uid) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('super_admin','admin','manager','counter','cashier','waiter','kitchen','rider','accountant')),
  status text NOT NULL DEFAULT 'approved' CHECK (status IN ('pending','approved','suspended','revoked')),
  assigned_by_uid text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (firebase_uid, role)
);

-- -----------------------------------------------------------------------------
-- 3. staff_permissions (Fine-grained least-privilege toggles; Super Admin only)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.staff_permissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  firebase_uid text NOT NULL UNIQUE REFERENCES public.profiles(firebase_uid) ON DELETE CASCADE,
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

-- -----------------------------------------------------------------------------
-- 4. restaurant_settings (Operational config only; menu stays in Firebase or syncs here)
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

-- -----------------------------------------------------------------------------
-- 6. daily_order_counters (Atomic sequential order numbering per Karachi day)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.daily_order_counters (
  date_key text PRIMARY KEY,
  seq integer NOT NULL DEFAULT 0 CHECK (seq >= 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- -----------------------------------------------------------------------------
-- 7. orders (Single source of truth for Dine-in, Takeaway, Delivery, WhatsApp)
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
  table_id uuid REFERENCES public.restaurant_tables(id) ON DELETE SET NULL,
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

-- Link restaurant_tables.active_order_id FK safely if not already present
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'restaurant_tables_active_order_fk'
  ) THEN
    ALTER TABLE public.restaurant_tables
      ADD CONSTRAINT restaurant_tables_active_order_fk
      FOREIGN KEY (active_order_id) REFERENCES public.orders(id) ON DELETE SET NULL;
  END IF;
END;
$$;

-- -----------------------------------------------------------------------------
-- 8. order_items (Normalized line items + variants + modifiers)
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
  created_at timestamptz NOT NULL DEFAULT now()
);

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

-- -----------------------------------------------------------------------------
-- 10. rider_assignments (Strictly separated delivery records; NO payment totals for riders)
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

-- -----------------------------------------------------------------------------
-- 11. payments (Strictly protected: Admin/Manager/Accountant/authorized Counter settle only)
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

-- -----------------------------------------------------------------------------
-- 12. print_jobs (Duplicate-protected thermal/RawBT print log)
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

-- -----------------------------------------------------------------------------
-- 13. device_tokens (FCM Web Push tokens keyed by Firebase UID)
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

-- -----------------------------------------------------------------------------
-- 14. notifications (Non-financial status alerts)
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

-- -----------------------------------------------------------------------------
-- 15. activity_logs (Immutable operational audit trail)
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

-- -----------------------------------------------------------------------------
-- Indexes for fast pagination, status boards & idempotent lookups
-- -----------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_profiles_uid ON public.profiles(firebase_uid);
CREATE INDEX IF NOT EXISTS idx_staff_roles_uid ON public.staff_roles(firebase_uid);
CREATE INDEX IF NOT EXISTS idx_orders_status_created ON public.orders(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_type_created ON public.orders(order_type, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_customer_uid ON public.orders(customer_firebase_uid, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_table_id ON public.orders(table_id) WHERE table_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_orders_rider_uid ON public.orders(assigned_rider_uid) WHERE assigned_rider_uid IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_orders_date_key ON public.orders(daily_date_key);
CREATE INDEX IF NOT EXISTS idx_order_items_order_id ON public.order_items(order_id);
CREATE INDEX IF NOT EXISTS idx_order_history_order_id ON public.order_status_history(order_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_rider_assign_rider_status ON public.rider_assignments(rider_firebase_uid, status, assigned_at DESC);
CREATE INDEX IF NOT EXISTS idx_rider_assign_order_id ON public.rider_assignments(order_id);
CREATE INDEX IF NOT EXISTS idx_payments_order_id ON public.payments(order_id);
CREATE INDEX IF NOT EXISTS idx_print_jobs_order_id ON public.print_jobs(order_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_device_tokens_uid_portal ON public.device_tokens(firebase_uid, portal) WHERE is_active = true;
CREATE INDEX IF NOT EXISTS idx_notifications_target ON public.notifications(target_portal, target_firebase_uid, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_activity_logs_created ON public.activity_logs(created_at DESC);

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

DROP TRIGGER IF EXISTS trg_rider_assignments_updated_at ON public.rider_assignments;
CREATE TRIGGER trg_rider_assignments_updated_at BEFORE UPDATE ON public.rider_assignments FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_device_tokens_updated_at ON public.device_tokens;
CREATE TRIGGER trg_device_tokens_updated_at BEFORE UPDATE ON public.device_tokens FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Seed default settings row safely
INSERT INTO public.restaurant_settings (id, restaurant_name)
VALUES ('default', 'Dera Shanwari')
ON CONFLICT (id) DO NOTHING;
