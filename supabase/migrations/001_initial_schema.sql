-- ============================================================================
-- DERA SHANWARI SUPER APP — SUPABASE MIGRATION 001: INITIAL SCHEMA
-- Target Project: https://ljxazpzltfnowsrhdgwe.supabase.co
-- Run Order: 1 of 4 (Idempotent — safe to re-run in Supabase SQL Editor)
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ----------------------------------------------------------------------------
-- Utility trigger function: automatically keep updated_at current
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

-- ============================================================================
-- 1. AUTH PROFILES, DYNAMIC RBAC & STAFF ACCESS
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.profiles (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email text NOT NULL UNIQUE,
  full_name text NOT NULL DEFAULT '',
  phone text,
  avatar_url text,
  primary_role text NOT NULL DEFAULT 'customer'
    CHECK (primary_role IN ('owner', 'manager', 'cashier', 'counter', 'waiter', 'kitchen', 'accountant', 'rider', 'customer')),
  is_active boolean NOT NULL DEFAULT true,
  last_login_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_profiles_email_lower ON public.profiles (lower(email));
CREATE INDEX IF NOT EXISTS idx_profiles_role ON public.profiles (primary_role);

CREATE TABLE IF NOT EXISTS public.staff_access (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  external_id text UNIQUE, -- normalized lowercase email (matches legacy Firestore doc ID)
  user_id uuid UNIQUE REFERENCES auth.users(id) ON DELETE SET NULL,
  email text NOT NULL UNIQUE,
  name text NOT NULL DEFAULT '',
  role text NOT NULL DEFAULT 'counter'
    CHECK (role IN ('owner', 'manager', 'cashier', 'counter', 'waiter', 'kitchen', 'accountant', 'rider')),
  roles text[] NOT NULL DEFAULT ARRAY['counter']::text[],
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'active', 'suspended', 'revoked')),
  active boolean NOT NULL DEFAULT false,
  can_manage_offers boolean NOT NULL DEFAULT false,
  can_release_tables boolean NOT NULL DEFAULT false,
  permissions jsonb NOT NULL DEFAULT '{}'::jsonb,
  photo_url text,
  notes text,
  created_by text NOT NULL DEFAULT 'derashanwariresturantfastfood@gmail.com',
  last_login_at timestamptz,
  last_activity_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_staff_access_email_lower ON public.staff_access (lower(email));
CREATE INDEX IF NOT EXISTS idx_staff_access_user_id ON public.staff_access (user_id);
CREATE INDEX IF NOT EXISTS idx_staff_access_active_status ON public.staff_access (active, status);

CREATE TABLE IF NOT EXISTS public.permission_audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  external_id text UNIQUE,
  action text NOT NULL
    CHECK (action IN ('grant', 'approve', 'reject', 'activate', 'deactivate', 'suspend', 'revoke', 'role_change', 'delete')),
  target_email text NOT NULL,
  target_name text,
  previous_role text,
  new_role text,
  previous_status text,
  new_status text,
  reason text,
  actor_email text NOT NULL,
  actor_uid uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_perm_audit_created ON public.permission_audit_logs (created_at DESC);

CREATE TABLE IF NOT EXISTS public.staff_members (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  external_id text UNIQUE,
  user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  name text NOT NULL,
  role text NOT NULL,
  phone text,
  email text,
  joining_date text,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  salary_base_pkr integer NOT NULL DEFAULT 0 CHECK (salary_base_pkr >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.staff_attendance (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  external_id text UNIQUE,
  staff_member_id uuid REFERENCES public.staff_members(id) ON DELETE CASCADE,
  staff_external_id text,
  staff_name text NOT NULL,
  date_key text NOT NULL,
  status text NOT NULL CHECK (status IN ('present', 'absent', 'late', 'half_day', 'leave', 'off_day')),
  clock_in text,
  clock_out text,
  notes text,
  updated_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_staff_attendance_date ON public.staff_attendance (date_key DESC);

-- ============================================================================
-- 2. RESTAURANT SETTINGS & PRINTER SETTINGS
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.restaurant_settings (
  id text PRIMARY KEY DEFAULT 'main',
  name text NOT NULL DEFAULT 'Dera Shanwari Restaurant & Fast Food',
  urdu_name text NOT NULL DEFAULT 'ڈیرہ شنواری ریسٹورنٹ اینڈ فاسٹ فوڈ',
  descriptor text NOT NULL DEFAULT 'Authentic Shinwari Karahi, Charcoal BBQ & Fast Food',
  logo_url text NOT NULL DEFAULT '',
  official_whatsapp text NOT NULL DEFAULT '',
  phone text NOT NULL DEFAULT '',
  address text NOT NULL DEFAULT '',
  opening_hours text NOT NULL DEFAULT '12:00 PM - 2:00 AM',
  delivery_areas text NOT NULL DEFAULT '',
  tax_percent numeric(5,2) NOT NULL DEFAULT 0 CHECK (tax_percent >= 0 AND tax_percent <= 100),
  default_delivery_fee_pkr integer NOT NULL DEFAULT 0 CHECK (default_delivery_fee_pkr >= 0),
  delivery_fee_presets integer[] NOT NULL DEFAULT ARRAY[0, 100, 150, 200]::integer[],
  allow_custom_delivery_fee boolean NOT NULL DEFAULT true,
  payment_methods text[] NOT NULL DEFAULT ARRAY['Cash', 'EasyPaisa', 'JazzCash', 'Bank Transfer', 'Khata']::text[],
  receipt_footer text NOT NULL DEFAULT 'Thank you for dining with Dera Shanwari!',
  prep_target_minutes integer NOT NULL DEFAULT 25 CHECK (prep_target_minutes >= 1),
  language text NOT NULL DEFAULT 'en' CHECK (language IN ('en', 'ur')),
  printer_paper_width text NOT NULL DEFAULT '80mm' CHECK (printer_paper_width IN ('58mm', '80mm')),
  auto_print_on_accept boolean NOT NULL DEFAULT false,
  auto_print_web_orders boolean NOT NULL DEFAULT false,
  local_bridge_url text NOT NULL DEFAULT 'http://127.0.0.1:9100',
  receipt_template jsonb NOT NULL DEFAULT '{}'::jsonb,
  easypaisa_number text,
  easypaisa_title text,
  jazzcash_number text,
  jazzcash_title text,
  daily_closing_time text NOT NULL DEFAULT '12:00',
  delete_pin_hash text, -- never expose raw PIN in public queries
  auto_generate_daily_pdf boolean NOT NULL DEFAULT false,
  last_day_closed_at timestamptz,
  opening_cash_pkr integer NOT NULL DEFAULT 0 CHECK (opening_cash_pkr >= 0),
  customer_web_url text,
  rider_can_accept_decline boolean NOT NULL DEFAULT true,
  rider_commission_text text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.printer_settings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  external_id text UNIQUE,
  name text NOT NULL,
  station text NOT NULL DEFAULT 'counter'
    CHECK (station IN ('counter', 'kitchen', 'tandoor', 'bbq', 'fast_food', 'bar', 'waiter')),
  channel text NOT NULL DEFAULT 'rawbt'
    CHECK (channel IN ('rawbt', 'usb_serial', 'bluetooth_ble', 'wifi_lan_tcp', 'local_bridge', 'browser')),
  paper_width text NOT NULL DEFAULT '80mm' CHECK (paper_width IN ('56mm', '58mm', '80mm', 'custom')),
  custom_cols integer,
  target_address text,
  auto_print boolean NOT NULL DEFAULT false,
  is_default boolean NOT NULL DEFAULT false,
  active boolean NOT NULL DEFAULT true,
  config jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- ============================================================================
-- 3. FLOORS, DINING TABLES & TABLE SESSIONS
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.floors (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  external_id text UNIQUE,
  name text NOT NULL,
  sort_order integer NOT NULL DEFAULT 0,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.dining_tables (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  external_id text UNIQUE,
  floor_id uuid REFERENCES public.floors(id) ON DELETE SET NULL,
  floor_external_id text,
  floor_name text,
  table_number text NOT NULL,
  shape text NOT NULL DEFAULT 'square' CHECK (shape IN ('round', 'square')),
  seats integer NOT NULL DEFAULT 4 CHECK (seats >= 1),
  status text NOT NULL DEFAULT 'free' CHECK (status IN ('free', 'occupied', 'reserved')),
  active_order_id uuid,
  active_order_external_id text,
  guest_count integer DEFAULT 0 CHECK (guest_count IS NULL OR guest_count >= 0),
  server_name text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_dining_tables_status ON public.dining_tables (status);
CREATE INDEX IF NOT EXISTS idx_dining_tables_floor ON public.dining_tables (floor_id);

CREATE TABLE IF NOT EXISTS public.table_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  table_id uuid NOT NULL REFERENCES public.dining_tables(id) ON DELETE CASCADE,
  order_id uuid,
  waiter_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  server_name text,
  guest_count integer NOT NULL DEFAULT 1 CHECK (guest_count >= 0),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'transferred', 'closed')),
  transferred_to_table_id uuid REFERENCES public.dining_tables(id) ON DELETE SET NULL,
  opened_at timestamptz NOT NULL DEFAULT now(),
  closed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_table_sessions_table_status ON public.table_sessions (table_id, status);

-- ============================================================================
-- 4. MENU CATEGORIES, MENU ITEMS, DAILY OFFERS & IMAGE REVIEWS
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.menu_categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  external_id text UNIQUE,
  name text NOT NULL,
  urdu_name text,
  primary_category text CHECK (primary_category IS NULL OR primary_category IN ('Fast Food', 'Tandoor', 'Bar Food', 'BBQ', 'Pakistani Food')),
  subcategory text,
  image_url text,
  storage_path text,
  sort_order integer NOT NULL DEFAULT 0,
  active boolean NOT NULL DEFAULT true,
  source_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_menu_categories_sort ON public.menu_categories (sort_order, name);

CREATE TABLE IF NOT EXISTS public.menu_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  external_id text UNIQUE,
  slug text,
  category_id uuid REFERENCES public.menu_categories(id) ON DELETE SET NULL,
  category_external_id text,
  category_name text NOT NULL DEFAULT 'Pakistani Food',
  name text NOT NULL,
  urdu_name text,
  description text,
  price_pkr integer NOT NULL DEFAULT 0 CHECK (price_pkr >= 0),
  cost_price_pkr integer CHECK (cost_price_pkr IS NULL OR cost_price_pkr >= 0),
  image_url text,
  storage_path text,
  available boolean NOT NULL DEFAULT true,
  department text CHECK (department IS NULL OR department IN ('Pakistani Food', 'Tandoor', 'Bar Food', 'Fast Food')),
  primary_category text CHECK (primary_category IS NULL OR primary_category IN ('Fast Food', 'Tandoor', 'Bar Food', 'BBQ', 'Pakistani Food')),
  subcategory text,
  category_needs_review boolean NOT NULL DEFAULT false,
  classification_confidence numeric(4,3),
  prep_station text,
  variants jsonb NOT NULL DEFAULT '[]'::jsonb,
  modifiers jsonb NOT NULL DEFAULT '[]'::jsonb,
  tags text[] NOT NULL DEFAULT ARRAY[]::text[],
  sort_order integer NOT NULL DEFAULT 0,
  source_id text,
  order_count integer NOT NULL DEFAULT 0 CHECK (order_count >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_menu_items_category ON public.menu_items (category_id, available);
CREATE INDEX IF NOT EXISTS idx_menu_items_available ON public.menu_items (available, sort_order);

CREATE TABLE IF NOT EXISTS public.daily_offers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  external_id text UNIQUE,
  title text NOT NULL,
  description text NOT NULL DEFAULT '',
  image_url text,
  storage_path text,
  regular_price_pkr integer NOT NULL DEFAULT 0 CHECK (regular_price_pkr >= 0),
  discounted_price_pkr integer NOT NULL DEFAULT 0 CHECK (discounted_price_pkr >= 0),
  discount_percent integer NOT NULL DEFAULT 0 CHECK (discount_percent >= 0 AND discount_percent <= 100),
  start_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  available boolean NOT NULL DEFAULT true,
  published boolean NOT NULL DEFAULT true,
  terms text,
  linked_menu_item_ids text[] NOT NULL DEFAULT ARRAY[]::text[],
  category_label text,
  created_by text NOT NULL DEFAULT 'admin',
  updated_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_daily_offers_live ON public.daily_offers (published, available, expires_at DESC);

CREATE TABLE IF NOT EXISTS public.menu_image_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  external_id text UNIQUE,
  menu_item_id uuid REFERENCES public.menu_items(id) ON DELETE CASCADE,
  menu_item_external_id text,
  candidate_url text NOT NULL,
  storage_path text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  reviewed_by text,
  reviewed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- ============================================================================
-- 5. CUSTOMERS, WAITERS & RIDERS
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.customers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  external_id text UNIQUE,
  auth_user_id uuid UNIQUE REFERENCES auth.users(id) ON DELETE SET NULL,
  phone text NOT NULL UNIQUE,
  name text NOT NULL DEFAULT 'Walk-in Customer',
  address text,
  delivery_instructions text,
  address_label text CHECK (address_label IS NULL OR address_label IN ('Home', 'Office', 'Other')),
  last_lat double precision,
  last_lng double precision,
  location_map_url text,
  location_updated_at timestamptz,
  website_logged_in boolean NOT NULL DEFAULT false,
  logged_in_at timestamptz,
  source text DEFAULT 'customer_web' CHECK (source IS NULL OR source IN ('customer_web', 'pos', 'admin')),
  total_orders integer NOT NULL DEFAULT 0 CHECK (total_orders >= 0),
  khata_balance_pkr integer NOT NULL DEFAULT 0,
  credit_limit_pkr integer NOT NULL DEFAULT 0 CHECK (credit_limit_pkr >= 0),
  total_credit_given_pkr integer NOT NULL DEFAULT 0 CHECK (total_credit_given_pkr >= 0),
  total_repaid_pkr integer NOT NULL DEFAULT 0 CHECK (total_repaid_pkr >= 0),
  last_khata_at timestamptz,
  credit_status text NOT NULL DEFAULT 'good' CHECK (credit_status IN ('good', 'near_limit', 'over_limit', 'suspended')),
  last_order_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_customers_phone ON public.customers (phone);
CREATE INDEX IF NOT EXISTS idx_customers_khata ON public.customers (khata_balance_pkr DESC);

CREATE TABLE IF NOT EXISTS public.waiters (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  external_id text UNIQUE,
  user_id uuid UNIQUE REFERENCES auth.users(id) ON DELETE SET NULL,
  email text UNIQUE,
  photo_url text,
  name text NOT NULL,
  phone text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'suspended')),
  approved_by text,
  approved_at timestamptz,
  last_seen_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.riders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  external_id text UNIQUE,
  user_id uuid UNIQUE REFERENCES auth.users(id) ON DELETE SET NULL,
  email text UNIQUE,
  photo_url text,
  name text NOT NULL,
  phone text NOT NULL DEFAULT '',
  vehicle_type text DEFAULT 'Motorcycle',
  plate_number text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'suspended')),
  is_online boolean NOT NULL DEFAULT false,
  active_order_id uuid,
  active_order_external_id text,
  last_lat double precision,
  last_lng double precision,
  location_accuracy_meters double precision,
  last_seen_at timestamptz,
  fcm_token text,
  total_deliveries integer NOT NULL DEFAULT 0 CHECK (total_deliveries >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_riders_status_online ON public.riders (status, is_online);

-- ============================================================================
-- 6. ORDERS, ORDER ITEMS, ORDER HISTORY, PUBLIC TRACKING & HELD SALES
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  external_id text UNIQUE, -- matches legacy Firestore doc ID (e.g. web_..., pos_...)
  order_number text NOT NULL,
  idempotency_key text UNIQUE,
  channel text NOT NULL DEFAULT 'counter_app'
    CHECK (channel IN ('pos_walkin', 'counter_app', 'whatsapp', 'customer_web', 'phone_call', 'waiter_app')),
  order_type text NOT NULL DEFAULT 'takeaway'
    CHECK (order_type IN ('dine_in', 'takeaway', 'delivery')),
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'accepted', 'preparing', 'ready', 'dispatched', 'delivered', 'completed', 'cancelled')),
  operational_state text NOT NULL DEFAULT 'NEW'
    CHECK (operational_state IN ('NEW', 'CONFIRMED', 'PREPARING', 'READY', 'ASSIGNED_TO_RIDER', 'PICKED_UP', 'OUT_FOR_DELIVERY', 'DELIVERED_PENDING_HANDOVER', 'COMPLETED', 'BUMPED_INCOMPLETE', 'CANCELLED', 'ABANDONED')),
  table_id uuid REFERENCES public.dining_tables(id) ON DELETE SET NULL,
  table_external_id text,
  table_label text,
  guest_count integer CHECK (guest_count IS NULL OR guest_count >= 0),
  server_name text,
  customer_id uuid REFERENCES public.customers(id) ON DELETE SET NULL,
  customer_external_id text,
  customer_uid uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  customer_name text,
  customer_phone text,
  delivery_address text,
  delivery_lat double precision,
  delivery_lng double precision,
  delivery_address_label text,
  location_map_url text,
  delivery_instructions text,
  subtotal_pkr integer NOT NULL DEFAULT 0 CHECK (subtotal_pkr >= 0),
  discount_pkr integer NOT NULL DEFAULT 0 CHECK (discount_pkr >= 0),
  tax_pkr integer NOT NULL DEFAULT 0 CHECK (tax_pkr >= 0),
  delivery_fee_pkr integer NOT NULL DEFAULT 0 CHECK (delivery_fee_pkr >= 0),
  extra_charges_pkr integer NOT NULL DEFAULT 0 CHECK (extra_charges_pkr >= 0),
  total_pkr integer NOT NULL DEFAULT 0 CHECK (total_pkr >= 0),
  paid_pkr integer NOT NULL DEFAULT 0 CHECK (paid_pkr >= 0),
  remaining_balance_pkr integer NOT NULL DEFAULT 0 CHECK (remaining_balance_pkr >= 0),
  refunded_pkr integer NOT NULL DEFAULT 0 CHECK (refunded_pkr >= 0),
  credit_transferred_pkr integer NOT NULL DEFAULT 0 CHECK (credit_transferred_pkr >= 0),
  payment_method text NOT NULL DEFAULT 'Cash',
  payment_status text NOT NULL DEFAULT 'unpaid'
    CHECK (payment_status IN ('unpaid', 'partial', 'paid', 'refunded')),
  payment_state text NOT NULL DEFAULT 'UNPAID'
    CHECK (payment_state IN ('UNPAID', 'ONLINE_PAID_PENDING_VERIFY', 'ONLINE_PAID_VERIFIED', 'COD_PENDING_COLLECTION', 'COD_COLLECTED_BY_RIDER', 'COD_HANDED_TO_COUNTER', 'PAID_COMPLETE', 'PAYMENT_ISSUE', 'REFUNDED')),
  payment_verification_status text NOT NULL DEFAULT 'not_required'
    CHECK (payment_verification_status IN ('not_required', 'pending_verification', 'verified', 'rejected')),
  payment_verified_by text,
  payment_verified_at timestamptz,
  payment_rejected_reason text,
  cod_collection_status text NOT NULL DEFAULT 'not_applicable'
    CHECK (cod_collection_status IN ('not_applicable', 'pending', 'collected_by_rider', 'submitted_to_counter', 'received_at_counter', 'disputed')),
  cod_expected_pkr integer DEFAULT 0 CHECK (cod_expected_pkr IS NULL OR cod_expected_pkr >= 0),
  cod_collected_by_rider_pkr integer DEFAULT 0 CHECK (cod_collected_by_rider_pkr IS NULL OR cod_collected_by_rider_pkr >= 0),
  cod_confirmed_amount_pkr integer DEFAULT 0 CHECK (cod_confirmed_amount_pkr IS NULL OR cod_confirmed_amount_pkr >= 0),
  cod_shortage_pkr integer DEFAULT 0,
  cod_reconciliation_note text,
  transaction_id text,
  payment_proof_url text,
  rider_id uuid REFERENCES public.riders(id) ON DELETE SET NULL,
  rider_external_id text,
  rider_name text,
  rider_phone text,
  notes text,
  cancel_reason text,
  qr_verified_table boolean NOT NULL DEFAULT false,
  preparation_started_at timestamptz,
  preparation_target_minutes integer DEFAULT 25,
  accepted_at timestamptz,
  accepted_by text,
  kitchen_sent_at timestamptz,
  ready_at timestamptz,
  ready_by text,
  dispatched_at timestamptz,
  delivered_at timestamptz,
  completed_at timestamptz,
  completed_by text,
  is_served boolean NOT NULL DEFAULT false,
  served_at timestamptz,
  served_by text,
  bumped_incomplete boolean NOT NULL DEFAULT false,
  incomplete_reason text,
  incomplete_note text,
  bumped_at timestamptz,
  bumped_by text,
  bump_resolved_at timestamptz,
  bump_resolved_by text,
  bump_resolution_action text,
  print_count integer NOT NULL DEFAULT 0,
  kitchen_print_count integer NOT NULL DEFAULT 0,
  customer_print_count integer NOT NULL DEFAULT 0,
  last_print_job_id text,
  last_print_status text,
  last_printed_at timestamptz,
  order_revision integer NOT NULL DEFAULT 1,
  offline_price_snapshot boolean NOT NULL DEFAULT false,
  created_device_id text,
  created_by text,
  created_by_uid uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_by_role text,
  updated_by text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb, -- preserves legacy add-on/transfer/edit fields cleanly
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_orders_status_created ON public.orders (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_created_desc ON public.orders (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_order_number ON public.orders (order_number);
CREATE INDEX IF NOT EXISTS idx_orders_table_id ON public.orders (table_id);
CREATE INDEX IF NOT EXISTS idx_orders_rider_id ON public.orders (rider_id);
CREATE INDEX IF NOT EXISTS idx_orders_customer_phone ON public.orders (customer_phone);
CREATE INDEX IF NOT EXISTS idx_orders_channel ON public.orders (channel, created_at DESC);

CREATE TABLE IF NOT EXISTS public.order_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  line_id text NOT NULL,
  menu_item_id uuid REFERENCES public.menu_items(id) ON DELETE SET NULL,
  item_external_id text,
  name text NOT NULL,
  unit_price_pkr integer NOT NULL DEFAULT 0 CHECK (unit_price_pkr >= 0),
  quantity integer NOT NULL DEFAULT 1 CHECK (quantity >= 1),
  line_total_pkr integer NOT NULL DEFAULT 0 CHECK (line_total_pkr >= 0),
  department text,
  note text,
  modifiers jsonb NOT NULL DEFAULT '[]'::jsonb,
  source text,
  is_add_on boolean NOT NULL DEFAULT false,
  batch_id text,
  added_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_order_items_order_id ON public.order_items (order_id);

CREATE TABLE IF NOT EXISTS public.order_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  action text NOT NULL,
  from_status text,
  to_status text,
  note text,
  actor_email text NOT NULL DEFAULT 'system',
  actor_uid uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_order_history_order ON public.order_history (order_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.public_order_tracking (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid UNIQUE REFERENCES public.orders(id) ON DELETE CASCADE,
  external_id text UNIQUE,
  order_number text NOT NULL,
  order_type text NOT NULL,
  status text NOT NULL,
  payment_method text NOT NULL DEFAULT 'Cash',
  payment_status text NOT NULL DEFAULT 'unpaid',
  payment_verification_status text NOT NULL DEFAULT 'not_required',
  payment_rejected_reason text,
  paid_pkr integer NOT NULL DEFAULT 0,
  remaining_balance_pkr integer NOT NULL DEFAULT 0,
  table_external_id text,
  table_label text,
  guest_count integer,
  total_pkr integer NOT NULL DEFAULT 0,
  preparation_started_at timestamptz,
  preparation_target_minutes integer,
  ready_at timestamptz,
  completed_at timestamptz,
  rider_id uuid REFERENCES public.riders(id) ON DELETE SET NULL,
  rider_name text,
  rider_phone text,
  rider_lat double precision,
  rider_lng double precision,
  rider_location_updated_at timestamptz,
  delivery_lat double precision,
  delivery_lng double precision,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_public_tracking_order_number ON public.public_order_tracking (order_number);

CREATE TABLE IF NOT EXISTS public.held_sales (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  external_id text UNIQUE,
  label text NOT NULL,
  order_type text NOT NULL CHECK (order_type IN ('dine_in', 'takeaway', 'delivery')),
  table_id uuid REFERENCES public.dining_tables(id) ON DELETE SET NULL,
  table_label text,
  customer_phone text,
  customer_name text,
  items jsonb NOT NULL DEFAULT '[]'::jsonb,
  subtotal_pkr integer NOT NULL DEFAULT 0 CHECK (subtotal_pkr >= 0),
  delivery_fee_pkr integer NOT NULL DEFAULT 0 CHECK (delivery_fee_pkr >= 0),
  discount_pkr integer NOT NULL DEFAULT 0 CHECK (discount_pkr >= 0),
  notes text,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- ============================================================================
-- 7. PAYMENTS, KHATA ACCOUNTS, KHATA TRANSACTIONS, CASH SESSIONS & EXPENSES
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  external_id text UNIQUE,
  idempotency_key text UNIQUE,
  order_id uuid REFERENCES public.orders(id) ON DELETE CASCADE,
  order_external_id text,
  customer_id uuid REFERENCES public.customers(id) ON DELETE SET NULL,
  device_id text,
  reversal_of_id uuid REFERENCES public.payments(id) ON DELETE SET NULL,
  method text NOT NULL DEFAULT 'Cash',
  amount_pkr integer NOT NULL,
  action text NOT NULL DEFAULT 'payment',
  status text NOT NULL DEFAULT 'received'
    CHECK (status IN ('received', 'verified', 'rejected', 'cod_collected', 'cod_submitted', 'cod_counter_confirmed', 'disputed', 'reversed', 'refunded')),
  received_by text,
  received_by_uid uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  transaction_id text,
  proof_storage_path text,
  note text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_payments_order ON public.payments (order_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_payments_created ON public.payments (created_at DESC);

CREATE TABLE IF NOT EXISTS public.khata_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL UNIQUE REFERENCES public.customers(id) ON DELETE CASCADE,
  current_balance_pkr integer NOT NULL DEFAULT 0,
  credit_limit_pkr integer NOT NULL DEFAULT 0 CHECK (credit_limit_pkr >= 0),
  total_credit_given_pkr integer NOT NULL DEFAULT 0 CHECK (total_credit_given_pkr >= 0),
  total_repaid_pkr integer NOT NULL DEFAULT 0 CHECK (total_repaid_pkr >= 0),
  status text NOT NULL DEFAULT 'good' CHECK (status IN ('good', 'near_limit', 'over_limit', 'suspended')),
  last_transaction_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.khata_transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  external_id text UNIQUE,
  idempotency_key text UNIQUE,
  khata_account_id uuid REFERENCES public.khata_accounts(id) ON DELETE SET NULL,
  customer_id uuid REFERENCES public.customers(id) ON DELETE CASCADE,
  customer_external_id text,
  customer_name text NOT NULL,
  customer_phone text NOT NULL,
  type text NOT NULL CHECK (type IN ('credit_charge', 'repayment', 'adjustment', 'reversal')),
  amount_pkr integer NOT NULL CHECK (amount_pkr >= 0),
  signed_delta_pkr integer NOT NULL,
  balance_before_pkr integer NOT NULL DEFAULT 0,
  balance_after_pkr integer NOT NULL DEFAULT 0,
  order_id uuid REFERENCES public.orders(id) ON DELETE SET NULL,
  order_number text,
  payment_method text,
  reference_note text,
  approved_by_admin text,
  admin_override_used boolean NOT NULL DEFAULT false,
  created_by text NOT NULL,
  created_by_role text NOT NULL DEFAULT 'counter',
  device_id text NOT NULL DEFAULT 'web',
  date_key text NOT NULL,
  month_key text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_khata_tx_customer ON public.khata_transactions (customer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_khata_tx_date ON public.khata_transactions (date_key DESC);

CREATE TABLE IF NOT EXISTS public.cash_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  external_id text UNIQUE,
  opened_by text NOT NULL,
  opened_by_uid uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  opening_balance_pkr integer NOT NULL DEFAULT 0 CHECK (opening_balance_pkr >= 0),
  cash_in_pkr integer NOT NULL DEFAULT 0 CHECK (cash_in_pkr >= 0),
  cash_out_pkr integer NOT NULL DEFAULT 0 CHECK (cash_out_pkr >= 0),
  actual_closing_pkr integer,
  difference_pkr integer,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  notes text,
  opened_at timestamptz NOT NULL DEFAULT now(),
  closed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.expenses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  external_id text UNIQUE,
  category text NOT NULL,
  title text NOT NULL,
  amount_pkr integer NOT NULL CHECK (amount_pkr >= 0),
  payment_source text NOT NULL DEFAULT 'Cash Drawer',
  date_key text NOT NULL,
  notes text,
  actor_email text,
  actor_uid uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_expenses_date ON public.expenses (date_key DESC);

-- ============================================================================
-- 8. RIDER ASSIGNMENTS, SOS & DEVICE TOKENS
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.rider_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  external_id text UNIQUE,
  order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  order_external_id text,
  order_number text NOT NULL,
  rider_id uuid NOT NULL REFERENCES public.riders(id) ON DELETE CASCADE,
  rider_external_id text,
  rider_name text NOT NULL,
  rider_phone text NOT NULL DEFAULT '',
  customer_name text,
  customer_phone text NOT NULL DEFAULT '',
  delivery_address text NOT NULL DEFAULT '',
  delivery_lat double precision,
  delivery_lng double precision,
  delivery_instructions text,
  items_summary text,
  rider_lat double precision,
  rider_lng double precision,
  rider_location_updated_at timestamptz,
  payment_method text,
  payment_status text,
  total_pkr integer NOT NULL DEFAULT 0 CHECK (total_pkr >= 0),
  status text NOT NULL DEFAULT 'assigned'
    CHECK (status IN ('assigned', 'accepted', 'arrived_restaurant', 'picked_up', 'arrived_customer', 'delivered', 'failed', 'declined', 'cancelled')),
  assigned_at timestamptz NOT NULL DEFAULT now(),
  accepted_at timestamptz,
  arrived_restaurant_at timestamptz,
  picked_up_at timestamptz,
  arrived_customer_at timestamptz,
  delivered_at timestamptz,
  failed_at timestamptz,
  declined_at timestamptz,
  failure_reason text,
  decline_reason text,
  collected_cash_pkr integer DEFAULT 0,
  cash_confirmed_pkr integer DEFAULT 0,
  cash_shortage_pkr integer DEFAULT 0,
  cash_mismatch_note text,
  cash_handover_note text,
  cash_handover_status text DEFAULT 'not_applicable'
    CHECK (cash_handover_status IN ('not_applicable', 'pending_collection', 'with_rider', 'submitted_by_rider', 'received_at_counter', 'disputed')),
  cash_collected_at timestamptz,
  cash_submitted_at timestamptz,
  cash_received_at_counter_at timestamptz,
  cash_received_by_admin text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_rider_assignments_rider_status ON public.rider_assignments (rider_id, status);
CREATE INDEX IF NOT EXISTS idx_rider_assignments_order ON public.rider_assignments (order_id);

CREATE TABLE IF NOT EXISTS public.rider_sos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  external_id text UNIQUE,
  rider_id uuid REFERENCES public.riders(id) ON DELETE SET NULL,
  rider_external_id text,
  rider_name text NOT NULL,
  rider_phone text,
  order_id uuid REFERENCES public.orders(id) ON DELETE SET NULL,
  reason text NOT NULL,
  message text,
  lat double precision,
  lng double precision,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'acknowledged', 'resolved')),
  resolved_by text,
  resolved_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.rider_devices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  external_id text UNIQUE,
  device_id text NOT NULL,
  rider_id uuid REFERENCES public.riders(id) ON DELETE CASCADE,
  rider_email text,
  fcm_token text NOT NULL,
  platform text NOT NULL DEFAULT 'web_pwa' CHECK (platform IN ('android', 'web_pwa')),
  active boolean NOT NULL DEFAULT true,
  permission_status text,
  last_refreshed_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- ============================================================================
-- 9. INVENTORY, STOCK MOVEMENTS & SUPPLIERS
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.suppliers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  external_id text UNIQUE,
  name text NOT NULL,
  phone text,
  category text,
  address text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.inventory_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  external_id text UNIQUE,
  name text NOT NULL,
  category text NOT NULL DEFAULT 'General',
  unit text NOT NULL DEFAULT 'kg',
  current_stock numeric(12,3) NOT NULL DEFAULT 0 CHECK (current_stock >= 0),
  min_threshold numeric(12,3) NOT NULL DEFAULT 0 CHECK (min_threshold >= 0),
  cost_per_unit_pkr integer NOT NULL DEFAULT 0 CHECK (cost_per_unit_pkr >= 0),
  supplier_id uuid REFERENCES public.suppliers(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.stock_movements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  external_id text UNIQUE,
  idempotency_key text UNIQUE,
  inventory_item_id uuid NOT NULL REFERENCES public.inventory_items(id) ON DELETE CASCADE,
  item_name text NOT NULL,
  type text NOT NULL CHECK (type IN ('opening', 'purchase', 'consumption', 'wastage', 'adjustment', 'return')),
  quantity_delta numeric(12,3) NOT NULL,
  unit_cost_pkr integer NOT NULL DEFAULT 0 CHECK (unit_cost_pkr >= 0),
  order_id uuid REFERENCES public.orders(id) ON DELETE SET NULL,
  notes text,
  actor_email text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_stock_movements_item ON public.stock_movements (inventory_item_id, created_at DESC);

-- ============================================================================
-- 10. NOTIFICATIONS, PRINT JOBS, REVIEWS, LOGS & OFFLINE SYNC QUEUE
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  external_id text UNIQUE,
  idempotency_key text UNIQUE,
  type text NOT NULL,
  title text NOT NULL,
  message text NOT NULL,
  channel text,
  order_id uuid REFERENCES public.orders(id) ON DELETE CASCADE,
  rider_id uuid REFERENCES public.riders(id) ON DELETE SET NULL,
  recipient_phone text,
  target_audience text,
  delivery_mode text DEFAULT 'in_app',
  delivery_error text,
  attempts integer NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'logged' CHECK (status IN ('logged', 'sent', 'pending_manual', 'failed')),
  read boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_notifications_created ON public.notifications (created_at DESC);

CREATE TABLE IF NOT EXISTS public.print_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  external_id text UNIQUE,
  idempotency_key text UNIQUE,
  order_id uuid REFERENCES public.orders(id) ON DELETE CASCADE,
  order_external_id text,
  order_number text NOT NULL,
  order_revision integer DEFAULT 1,
  job_type text NOT NULL,
  paper_width text NOT NULL DEFAULT '80mm',
  custom_cols integer,
  printer_target text NOT NULL DEFAULT 'default',
  channel text DEFAULT 'rawbt',
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sent', 'sent_to_rawbt', 'printed', 'failed')),
  is_duplicate boolean NOT NULL DEFAULT false,
  is_reprint boolean NOT NULL DEFAULT false,
  requested_by_role text,
  requested_by_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  requested_by_email text,
  requested_by_name text,
  device_id text,
  payload_text text NOT NULL,
  attempts integer NOT NULL DEFAULT 0,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  external_id text UNIQUE,
  order_id uuid REFERENCES public.orders(id) ON DELETE SET NULL,
  order_number text NOT NULL,
  customer_name text NOT NULL DEFAULT 'Guest',
  item_rating integer NOT NULL CHECK (item_rating BETWEEN 1 AND 5),
  item_comment text,
  item_ids text[] NOT NULL DEFAULT ARRAY[]::text[],
  item_names text[] NOT NULL DEFAULT ARRAY[]::text[],
  rider_id uuid REFERENCES public.riders(id) ON DELETE SET NULL,
  rider_name text,
  rider_rating integer CHECK (rider_rating IS NULL OR rider_rating BETWEEN 1 AND 5),
  rider_tags text[] NOT NULL DEFAULT ARRAY[]::text[],
  rider_comment text,
  via_whatsapp boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  external_id text UNIQUE,
  action text NOT NULL,
  entity_type text NOT NULL,
  entity_id text,
  actor_email text,
  actor_uid uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  actor_role text,
  before_state jsonb,
  after_state jsonb,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON public.audit_logs (created_at DESC);

CREATE TABLE IF NOT EXISTS public.security_alerts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  external_id text UNIQUE,
  uid text NOT NULL,
  email text NOT NULL,
  display_name text,
  portal text NOT NULL CHECK (portal IN ('admin', 'counter', 'waiter', 'rider')),
  attempt_count integer NOT NULL DEFAULT 1,
  severity text NOT NULL DEFAULT 'warning' CHECK (severity IN ('warning', 'critical')),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'reviewed', 'dismissed')),
  reason text NOT NULL,
  source text,
  first_attempt_at timestamptz NOT NULL DEFAULT now(),
  last_attempt_at timestamptz NOT NULL DEFAULT now(),
  reviewed_by text,
  reviewed_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.device_sync_state (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  external_id text UNIQUE,
  device_id text NOT NULL UNIQUE,
  app_role text NOT NULL CHECK (app_role IN ('counter', 'waiter', 'rider', 'admin')),
  user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  user_email text,
  user_name text,
  is_online boolean NOT NULL DEFAULT true,
  pending_ops_count integer NOT NULL DEFAULT 0,
  last_synced_at timestamptz,
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  last_error text,
  app_version text,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.offline_sync_queue (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  idempotency_key text NOT NULL UNIQUE,
  device_id text NOT NULL,
  app_role text NOT NULL CHECK (app_role IN ('counter', 'waiter', 'rider', 'admin')),
  operation_type text NOT NULL,
  entity_type text NOT NULL,
  entity_external_id text,
  expected_revision integer,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'applied' CHECK (status IN ('pending', 'applied', 'duplicate_skipped', 'conflict', 'failed')),
  conflict_reason text,
  actor_email text,
  actor_uid uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.backup_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  external_id text UNIQUE,
  type text NOT NULL,
  summary text NOT NULL,
  affected_count integer NOT NULL DEFAULT 0,
  backup_data_json jsonb,
  actor_email text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.ai_action_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  external_id text UNIQUE,
  prompt text NOT NULL,
  intent text,
  action_type text,
  response_summary text NOT NULL,
  before_state text,
  after_state text,
  result_status text,
  idempotency_key text,
  target_table text,
  order_id uuid REFERENCES public.orders(id) ON DELETE SET NULL,
  order_number text,
  actor_email text NOT NULL,
  actor_role text,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ----------------------------------------------------------------------------
-- Deferred circular FKs (dining_tables.active_order_id & riders.active_order_id)
-- ----------------------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'fk_dining_tables_active_order'
  ) THEN
    ALTER TABLE public.dining_tables
      ADD CONSTRAINT fk_dining_tables_active_order
      FOREIGN KEY (active_order_id) REFERENCES public.orders(id) ON DELETE SET NULL;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'fk_table_sessions_order'
  ) THEN
    ALTER TABLE public.table_sessions
      ADD CONSTRAINT fk_table_sessions_order
      FOREIGN KEY (order_id) REFERENCES public.orders(id) ON DELETE SET NULL;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'fk_riders_active_order'
  ) THEN
    ALTER TABLE public.riders
      ADD CONSTRAINT fk_riders_active_order
      FOREIGN KEY (active_order_id) REFERENCES public.orders(id) ON DELETE SET NULL;
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- Attach updated_at triggers to all mutable tables
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  tbl text;
  tables text[] := ARRAY[
    'profiles', 'staff_access', 'staff_members', 'staff_attendance',
    'restaurant_settings', 'printer_settings', 'floors', 'dining_tables',
    'table_sessions', 'menu_categories', 'menu_items', 'daily_offers',
    'menu_image_reviews', 'customers', 'waiters', 'riders', 'orders',
    'public_order_tracking', 'held_sales', 'khata_accounts', 'cash_sessions',
    'rider_assignments', 'rider_sos', 'rider_devices', 'suppliers',
    'inventory_items', 'notifications', 'print_jobs', 'reviews',
    'security_alerts', 'device_sync_state'
  ];
BEGIN
  FOREACH tbl IN ARRAY tables LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_%s_updated_at ON public.%I;', tbl, tbl);
    EXECUTE format(
      'CREATE TRIGGER trg_%s_updated_at BEFORE UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();',
      tbl, tbl
    );
  END LOOP;
END $$;

-- Seed singleton default restaurant_settings row if empty
INSERT INTO public.restaurant_settings (id)
VALUES ('main')
ON CONFLICT (id) DO NOTHING;

-- Seed immutable owner row in staff_access so owner always has active permissions
INSERT INTO public.staff_access (
  external_id,
  email,
  name,
  role,
  roles,
  status,
  active,
  can_manage_offers,
  can_release_tables,
  permissions,
  created_by
)
VALUES (
  'derashanwariresturantfastfood@gmail.com',
  'derashanwariresturantfastfood@gmail.com',
  'Restaurant Owner',
  'owner',
  ARRAY['owner']::text[],
  'active',
  true,
  true,
  true,
  '{
    "readOrders": true,
    "acceptOrders": true,
    "updateOrderStatus": true,
    "updateOrderInfo": true,
    "kitchenAccess": true,
    "printReceipts": true,
    "managePos": true,
    "manageTables": true,
    "releaseTables": true,
    "manageOffers": true,
    "assignRiders": true,
    "confirmCod": true,
    "viewReports": true
  }'::jsonb,
  'system_bootstrap'
)
ON CONFLICT (email) DO UPDATE SET
  role = 'owner',
  roles = ARRAY['owner']::text[],
  status = 'active',
  active = true,
  can_manage_offers = true,
  can_release_tables = true;
