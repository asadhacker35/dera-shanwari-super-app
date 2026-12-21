-- ============================================================================
-- DERA SHANWARI SUPER APP — FINAL CONSOLIDATED PRODUCTION MIGRATION (011)
-- Target Supabase Project: ljxazpzltfnowsrhdgwe
-- URL: https://ljxazpzltfnowsrhdgwe.supabase.co
--
-- CONSOLIDATION SUMMARY:
--   * Consolidates ALL required production changes from:
--       - Migration 009 (009_master_grants_and_central_schema.sql)
--       - Migration 010 (010_offline_sync_bump_and_financial_security.sql)
--       - Live Schema & RPC Compatibility Repairs:
--           1. Missing live columns: orders.metadata,
--              orders.cod_collection_status, print_jobs.attempts (+ last_error),
--              and restaurant_tables operational columns.
--           2. Accept Order RPC fix: public.rpc_transition_order_stage(uuid, text, text)
--           3. Admin Archive/Delete RPC fix: public.rpc_soft_delete_order(text, text)
--           4. Counter Payment & Table Settlement/Free RPC fixes:
--                - public.rpc_record_order_payment(...)
--                - public.table_settle(...)
--                - public.table_free(...)
--              (Dual-table safe: works cleanly with public.restaurant_tables
--               and/or public.dining_tables, plus service_role & staff auth.)
--
-- MIGRATION LINEAGE (DO NOT RE-RUN SUPERSEDED FILES):
--   * 001..006: Base schema, RLS helpers, core RPCs, realtime/storage,
--               checkout hardening, advanced table RPCs.
--   * 007:      Optional Firebase Third-Party Auth RLS draft (reference only).
--   * 008:      Deprecated temporary anon SELECT grant (superseded by
--               server-side /api/ops/* proxies using service_role).
--   * 009+010:  Superseded & fully consolidated into THIS single file (011).
--
-- SAFETY GUARANTEES:
--   * 100% non-destructive & idempotent (safe to re-run multiple times).
--   * NEVER drops or truncates tables, NEVER deletes or reseeds rows.
--   * Preserves existing production records, RLS, and unrelated policies.
--   * Zero duplicate columns, indexes, constraints, functions, or policies.
-- ============================================================================

-- ============================================================================
-- SECTION 1: SCHEMA USAGE & LEAST-PRIVILEGE service_role GRANTS (from 009)
-- ============================================================================
GRANT USAGE ON SCHEMA public TO service_role;

DO $$
DECLARE
  tbl text;
  ops_tables text[] := ARRAY[
    'profiles',
    'customers',
    'orders',
    'order_items',
    'order_history',
    'restaurant_tables',
    'dining_tables',
    'table_sessions',
    'payments',
    'rider_assignments',
    'riders',
    'rider_devices',
    'rider_sos',
    'waiters',
    'staff_access',
    'staff_members',
    'staff_attendance',
    'print_jobs',
    'notifications',
    'audit_logs',
    'device_push_tokens',
    'push_delivery_logs',
    'expenses',
    'cash_sessions',
    'inventory_items',
    'stock_movements',
    'suppliers',
    'khata_accounts',
    'khata_transactions',
    'held_sales',
    'public_order_tracking',
    'restaurant_settings',
    'printer_settings',
    'floors',
    'menu_categories',
    'menu_items',
    'daily_offers',
    'reviews'
  ];
BEGIN
  FOREACH tbl IN ARRAY ops_tables LOOP
    IF to_regclass('public.' || tbl) IS NOT NULL THEN
      EXECUTE format('GRANT ALL PRIVILEGES ON TABLE public.%I TO service_role', tbl);
    END IF;
  END LOOP;
END $$;

GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO service_role;

-- ============================================================================
-- SECTION 2: PRESERVE RLS & REMOVE ONLY THE THREE UNRESTRICTED POLICIES (009)
-- ============================================================================
DO $$
BEGIN
  IF to_regclass('public.orders') IS NOT NULL THEN
    EXECUTE 'ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY';
    EXECUTE 'DROP POLICY IF EXISTS "Allow all live operations on orders" ON public.orders';
  END IF;

  IF to_regclass('public.print_jobs') IS NOT NULL THEN
    EXECUTE 'ALTER TABLE public.print_jobs ENABLE ROW LEVEL SECURITY';
    EXECUTE 'DROP POLICY IF EXISTS "Allow all live operations on print_jobs" ON public.print_jobs';
  END IF;

  IF to_regclass('public.restaurant_tables') IS NOT NULL THEN
    EXECUTE 'ALTER TABLE public.restaurant_tables ENABLE ROW LEVEL SECURITY';
    EXECUTE 'DROP POLICY IF EXISTS "Allow all live operations on restaurant_tables" ON public.restaurant_tables';
  END IF;

  IF to_regclass('public.dining_tables') IS NOT NULL THEN
    EXECUTE 'ALTER TABLE public.dining_tables ENABLE ROW LEVEL SECURITY';
  END IF;
END $$;

-- ============================================================================
-- SECTION 3: NON-DESTRUCTIVE MISSING COLUMN REPAIRS (009 + 010 + LIVE SCHEMA)
-- ============================================================================

-- 3A. public.orders — add any genuinely missing columns without duplicating
--     existing definitions or altering existing column types/data.
ALTER TABLE IF EXISTS public.orders
  ADD COLUMN IF NOT EXISTS external_id text,
  ADD COLUMN IF NOT EXISTS customer_uid text,
  ADD COLUMN IF NOT EXISTS table_id text,
  ADD COLUMN IF NOT EXISTS rider_id text,
  ADD COLUMN IF NOT EXISTS rider_name text,
  ADD COLUMN IF NOT EXISTS operational_state text,
  ADD COLUMN IF NOT EXISTS payment_status text NOT NULL DEFAULT 'unpaid',
  ADD COLUMN IF NOT EXISTS payment_state text,
  ADD COLUMN IF NOT EXISTS payment_method text NOT NULL DEFAULT 'Cash',
  ADD COLUMN IF NOT EXISTS subtotal_pkr integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS discount_pkr integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS total_pkr integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS paid_pkr integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS remaining_balance_pkr integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS cod_collection_status text NOT NULL DEFAULT 'not_applicable',
  ADD COLUMN IF NOT EXISTS metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS accepted_at timestamptz NULL,
  ADD COLUMN IF NOT EXISTS accepted_by text NULL,
  ADD COLUMN IF NOT EXISTS preparation_started_at timestamptz NULL,
  ADD COLUMN IF NOT EXISTS ready_at timestamptz NULL,
  ADD COLUMN IF NOT EXISTS ready_by text NULL,
  ADD COLUMN IF NOT EXISTS dispatched_at timestamptz NULL,
  ADD COLUMN IF NOT EXISTS delivered_at timestamptz NULL,
  ADD COLUMN IF NOT EXISTS completed_at timestamptz NULL,
  ADD COLUMN IF NOT EXISTS completed_by text NULL,
  ADD COLUMN IF NOT EXISTS cancel_reason text NULL,
  ADD COLUMN IF NOT EXISTS updated_by text NULL,
  ADD COLUMN IF NOT EXISTS deleted_at timestamptz NULL,
  ADD COLUMN IF NOT EXISTS deleted_by text NULL,
  ADD COLUMN IF NOT EXISTS delete_reason text NULL,
  ADD COLUMN IF NOT EXISTS bumped_incomplete boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS incomplete_reason text NULL,
  ADD COLUMN IF NOT EXISTS incomplete_note text NULL,
  ADD COLUMN IF NOT EXISTS bumped_at timestamptz NULL,
  ADD COLUMN IF NOT EXISTS bumped_by text NULL,
  ADD COLUMN IF NOT EXISTS bump_resolved_at timestamptz NULL,
  ADD COLUMN IF NOT EXISTS bump_resolved_by text NULL,
  ADD COLUMN IF NOT EXISTS bump_resolution_action text NULL,
  ADD COLUMN IF NOT EXISTS bump_resolution_note text NULL,
  ADD COLUMN IF NOT EXISTS order_revision integer NOT NULL DEFAULT 1;

-- Guarded CHECK constraint on orders.cod_collection_status (never duplicated)
DO $$
BEGIN
  IF to_regclass('public.orders') IS NOT NULL
     AND NOT EXISTS (
       SELECT 1
       FROM pg_constraint c
       JOIN pg_class t ON t.oid = c.conrelid
       JOIN pg_namespace n ON n.oid = t.relnamespace
       WHERE n.nspname = 'public'
         AND t.relname = 'orders'
         AND c.contype = 'c'
         AND pg_get_constraintdef(c.oid) ILIKE '%cod_collection_status%'
     ) THEN
    -- Normalize any legacy NULL/invalid values before applying CHECK constraint
    UPDATE public.orders
    SET cod_collection_status = 'not_applicable'
    WHERE cod_collection_status IS NULL
       OR cod_collection_status NOT IN (
         'not_applicable',
         'pending',
         'collected_by_rider',
         'submitted_to_counter',
         'received_at_counter',
         'disputed'
       );

    ALTER TABLE public.orders
      ADD CONSTRAINT orders_cod_collection_status_check
      CHECK (cod_collection_status IN (
        'not_applicable',
        'pending',
        'collected_by_rider',
        'submitted_to_counter',
        'received_at_counter',
        'disputed'
      ));
  END IF;
END $$;

-- 3B. public.print_jobs — ensure retry tracking columns exist
ALTER TABLE IF EXISTS public.print_jobs
  ADD COLUMN IF NOT EXISTS attempts integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS last_error text NULL;

-- 3C. public.restaurant_tables — ensure Counter table settle/free metadata columns exist
ALTER TABLE IF EXISTS public.restaurant_tables
  ADD COLUMN IF NOT EXISTS table_number text NULL,
  ADD COLUMN IF NOT EXISTS label text NULL,
  ADD COLUMN IF NOT EXISTS guest_count integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS current_guests integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS occupied_since timestamptz NULL,
  ADD COLUMN IF NOT EXISTS reserved_for jsonb NULL,
  ADD COLUMN IF NOT EXISTS server_name text NULL,
  ADD COLUMN IF NOT EXISTS updated_by text NULL,
  ADD COLUMN IF NOT EXISTS version integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

-- ============================================================================
-- SECTION 4: AUDIT LOGS & FCM PUSH REGISTRY TABLES (009 + 010)
-- ============================================================================

-- 4A. public.audit_logs (compatible with both server proxy and SQL RPC schemas)
CREATE TABLE IF NOT EXISTS public.audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id text NULL,
  actor_uid uuid NULL,
  actor_email text NULL,
  action text NOT NULL,
  entity_type text NOT NULL,
  entity_id text NOT NULL,
  after_state jsonb NULL,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.audit_logs
  ADD COLUMN IF NOT EXISTS actor_id text NULL,
  ADD COLUMN IF NOT EXISTS actor_uid uuid NULL,
  ADD COLUMN IF NOT EXISTS actor_email text NULL,
  ADD COLUMN IF NOT EXISTS after_state jsonb NULL,
  ADD COLUMN IF NOT EXISTS details jsonb NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;
REVOKE ALL PRIVILEGES ON TABLE public.audit_logs FROM anon, authenticated;
GRANT ALL PRIVILEGES ON TABLE public.audit_logs TO service_role;

-- 4B. public.device_push_tokens (FCM multi-portal device registry — service_role ONLY)
CREATE TABLE IF NOT EXISTS public.device_push_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_uid text NOT NULL,
  user_email text NOT NULL,
  role text NOT NULL CHECK (role IN ('owner', 'admin', 'manager', 'counter', 'cashier', 'waiter', 'rider')),
  portal text NOT NULL CHECK (portal IN ('admin', 'counter', 'waiter', 'rider')),
  rider_id text NULL,
  device_id text NOT NULL,
  fcm_token text NOT NULL UNIQUE,
  platform text NOT NULL DEFAULT 'web_pwa',
  permission_state text NOT NULL DEFAULT 'granted',
  enabled boolean NOT NULL DEFAULT true,
  active boolean NOT NULL DEFAULT true,
  revoked_at timestamptz NULL,
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  last_delivery_status text NULL CHECK (last_delivery_status IS NULL OR last_delivery_status IN ('succeeded', 'failed')),
  last_delivery_at timestamptz NULL,
  last_delivery_error text NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_device_push_tokens_portal_active
  ON public.device_push_tokens (portal, active, enabled);
CREATE INDEX IF NOT EXISTS idx_device_push_tokens_rider_active
  ON public.device_push_tokens (rider_id, active, enabled)
  WHERE rider_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_device_push_tokens_email
  ON public.device_push_tokens (lower(user_email));

ALTER TABLE public.device_push_tokens ENABLE ROW LEVEL SECURITY;
REVOKE ALL PRIVILEGES ON TABLE public.device_push_tokens FROM anon, authenticated;
GRANT ALL PRIVILEGES ON TABLE public.device_push_tokens TO service_role;

-- 4C. public.push_delivery_logs (FCM delivery audit log — service_role ONLY)
CREATE TABLE IF NOT EXISTS public.push_delivery_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id text NOT NULL UNIQUE,
  target_portal text NOT NULL CHECK (target_portal IN ('admin', 'counter', 'waiter', 'rider')),
  target_rider_id text NULL,
  order_id text NULL,
  order_number text NULL,
  order_source text NULL,
  delivery_mode text NOT NULL CHECK (delivery_mode IN ('fcm_push', 'failed', 'unconfigured', 'no_tokens')),
  status text NOT NULL CHECK (status IN ('succeeded', 'failed')),
  token_count integer NOT NULL DEFAULT 0,
  sent_count integer NOT NULL DEFAULT 0,
  error_message text NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_push_delivery_logs_portal_created
  ON public.push_delivery_logs (target_portal, created_at DESC);

ALTER TABLE public.push_delivery_logs ENABLE ROW LEVEL SECURITY;
REVOKE ALL PRIVILEGES ON TABLE public.push_delivery_logs FROM anon, authenticated;
GRANT ALL PRIVILEGES ON TABLE public.push_delivery_logs TO service_role;

-- ============================================================================
-- SECTION 5: SAFE NON-DUPLICATED PERFORMANCE INDEXES (009 + 010)
-- ============================================================================
DO $$
BEGIN
  IF to_regclass('public.orders') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='orders' AND column_name='created_at') THEN
      EXECUTE 'CREATE INDEX IF NOT EXISTS idx_orders_created_at_desc ON public.orders (created_at DESC)';
    END IF;
    IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='orders' AND column_name='status') THEN
      EXECUTE 'CREATE INDEX IF NOT EXISTS idx_orders_status ON public.orders (status)';
    END IF;
    IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='orders' AND column_name='order_number') THEN
      EXECUTE 'CREATE INDEX IF NOT EXISTS idx_orders_order_number ON public.orders (order_number)';
    END IF;
    IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='orders' AND column_name='created_by_email') THEN
      EXECUTE 'CREATE INDEX IF NOT EXISTS idx_orders_created_by_email ON public.orders (lower(created_by_email))';
    END IF;
    IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='orders' AND column_name='customer_uid') THEN
      EXECUTE 'CREATE INDEX IF NOT EXISTS idx_orders_customer_uid ON public.orders (customer_uid)';
    END IF;
    IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='orders' AND column_name='deleted_at') THEN
      EXECUTE 'CREATE INDEX IF NOT EXISTS idx_orders_deleted_at ON public.orders (deleted_at)';
    END IF;
  END IF;

  IF to_regclass('public.rider_assignments') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='rider_assignments' AND column_name='rider_id') THEN
      EXECUTE 'CREATE INDEX IF NOT EXISTS idx_rider_assignments_rider_id ON public.rider_assignments (rider_id)';
    END IF;
    IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='rider_assignments' AND column_name='order_id') THEN
      EXECUTE 'CREATE INDEX IF NOT EXISTS idx_rider_assignments_order_id ON public.rider_assignments (order_id)';
    END IF;
  END IF;

  IF to_regclass('public.print_jobs') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='print_jobs' AND column_name='created_at') THEN
      EXECUTE 'CREATE INDEX IF NOT EXISTS idx_print_jobs_created_at_desc ON public.print_jobs (created_at DESC)';
    END IF;
  END IF;
END $$;

-- ============================================================================
-- SECTION 6: HARDENED & LIVE-COMPATIBLE OPERATIONAL RPC FIXES
--   * Preserves exact function names and parameter signatures.
--   * Compatible with server-side service_role proxies AND verified staff JWTs.
--   * Safely supports BOTH public.restaurant_tables and public.dining_tables.
-- ============================================================================

-- 6A. Safe staff-email & staff-permission helper functions
CREATE OR REPLACE FUNCTION public.is_active_staff_email()
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_email text := lower(COALESCE(auth.jwt() ->> 'email', ''));
  v_verified boolean := COALESCE((auth.jwt() ->> 'email_verified')::boolean, false);
  v_exists boolean := false;
BEGIN
  IF v_email = '' OR NOT v_verified THEN
    RETURN false;
  END IF;

  IF v_email = 'derashanwariresturantfastfood@gmail.com' THEN
    RETURN true;
  END IF;

  IF to_regclass('public.staff_access') IS NOT NULL THEN
    EXECUTE 'SELECT EXISTS (
      SELECT 1
      FROM public.staff_access sa
      WHERE lower(sa.email) = $1
        AND COALESCE(sa.active, true) = true
        AND COALESCE(sa.status, ''active'') = ''active''
    )'
    INTO v_exists
    USING v_email;
    RETURN COALESCE(v_exists, false);
  END IF;

  RETURN false;
END;
$$;

CREATE OR REPLACE FUNCTION public._dera_is_authorized_rpc_caller(
  p_permissions text[],
  p_order_id uuid DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role text := COALESCE(current_setting('request.jwt.claim.role', true), current_user);
  v_perm text;
  v_ok boolean := false;
BEGIN
  -- Server-side verified proxy calls run as service_role after Firebase ID token + RBAC verification
  IF v_role = 'service_role' THEN
    RETURN true;
  END IF;

  -- Verified Super Admin / Owner session
  IF lower(COALESCE(auth.jwt() ->> 'email', '')) = 'derashanwariresturantfastfood@gmail.com'
     AND COALESCE((auth.jwt() ->> 'email_verified')::boolean, false) = true THEN
    RETURN true;
  END IF;

  -- Check granular staff permissions when has_staff_permission(text) exists
  IF to_regprocedure('public.has_staff_permission(text)') IS NOT NULL AND p_permissions IS NOT NULL THEN
    FOREACH v_perm IN ARRAY p_permissions LOOP
      EXECUTE 'SELECT public.has_staff_permission($1)' INTO v_ok USING v_perm;
      IF COALESCE(v_ok, false) THEN
        RETURN true;
      END IF;
    END LOOP;
  END IF;

  -- Allow assigned rider for order status transitions when applicable
  IF p_order_id IS NOT NULL
     AND to_regprocedure('public.is_assigned_rider_for_order(uuid)') IS NOT NULL THEN
    EXECUTE 'SELECT public.is_assigned_rider_for_order($1)' INTO v_ok USING p_order_id;
    IF COALESCE(v_ok, false) THEN
      RETURN true;
    END IF;
  END IF;

  RETURN false;
END;
$$;

-- 6B. RPC FIX 1: ACCEPT ORDER / ATOMIC ORDER STAGE TRANSITION
--     Preserves exact signature: public.rpc_transition_order_stage(uuid, text, text)
--     Hardened: service_role ONLY (server verifies Firebase ID token + Counter/Kitchen/Manager/Owner/Rider RBAC)
--     Enforces FOR UPDATE row locking, duplicate-acceptance rejection, and dual-table release.
CREATE OR REPLACE FUNCTION public.rpc_transition_order_stage(
  p_order_id uuid,
  p_next_status text,
  p_note text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role text := COALESCE(current_setting('request.jwt.claim.role', true), current_user);
  v_order public.orders%ROWTYPE;
  v_actor text := COALESCE(NULLIF(auth.jwt() ->> 'email', ''), 'server_ops_proxy');
  v_from text;
  v_next text := lower(trim(COALESCE(p_next_status, '')));
  v_op_state text;
  v_now timestamptz := now();
  v_next_rev integer;
BEGIN
  IF v_role <> 'service_role'
     AND NOT public._dera_is_authorized_rpc_caller(ARRAY['acceptOrders', 'updateOrderStatus'], p_order_id) THEN
    RAISE EXCEPTION 'Unauthorized to transition order stage: verified server/staff authorization required.';
  END IF;

  IF v_next NOT IN ('accepted', 'preparing', 'ready', 'dispatched', 'delivered', 'completed', 'cancelled') THEN
    RAISE EXCEPTION 'Validation failed: unsupported target order status "%".', p_next_status;
  END IF;

  SELECT * INTO v_order
  FROM public.orders
  WHERE id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order % not found.', p_order_id;
  END IF;

  IF v_order.deleted_at IS NOT NULL AND v_next <> 'cancelled' THEN
    RAISE EXCEPTION 'Archived order % cannot transition to "%".', p_order_id, v_next;
  END IF;

  v_from := lower(trim(COALESCE(v_order.status, 'pending')));
  IF v_from = 'new' THEN
    v_from := 'pending';
  END IF;

  IF v_from IN ('completed', 'cancelled') THEN
    RAISE EXCEPTION 'Conflict: Order #% is already % and cannot be updated.', COALESCE(v_order.order_number, p_order_id::text), v_from;
  END IF;

  -- Prevent duplicate acceptance & concurrent stage regressions
  IF v_next = 'accepted' AND v_from IN ('accepted', 'preparing', 'ready', 'dispatched', 'delivered', 'completed') THEN
    RAISE EXCEPTION 'Conflict: Order #% has already been accepted (current status: %).', COALESCE(v_order.order_number, p_order_id::text), v_from;
  END IF;
  IF v_next = 'preparing' AND v_from IN ('preparing', 'ready', 'dispatched', 'delivered', 'completed') THEN
    RAISE EXCEPTION 'Conflict: Order #% has already been accepted (current status: %).', COALESCE(v_order.order_number, p_order_id::text), v_from;
  END IF;
  IF v_next = 'ready' AND v_from IN ('ready', 'dispatched', 'delivered', 'completed') THEN
    RAISE EXCEPTION 'Conflict: Order #% is already %.', COALESCE(v_order.order_number, p_order_id::text), v_from;
  END IF;
  IF v_next = 'dispatched' AND v_from IN ('dispatched', 'delivered', 'completed') THEN
    RAISE EXCEPTION 'Conflict: Order #% is already %.', COALESCE(v_order.order_number, p_order_id::text), v_from;
  END IF;
  IF v_next = 'delivered' AND v_from IN ('delivered', 'completed') THEN
    RAISE EXCEPTION 'Conflict: Order #% is already %.', COALESCE(v_order.order_number, p_order_id::text), v_from;
  END IF;

  v_op_state := CASE v_next
    WHEN 'accepted' THEN 'CONFIRMED'
    WHEN 'preparing' THEN 'PREPARING'
    WHEN 'ready' THEN 'READY'
    WHEN 'dispatched' THEN 'OUT_FOR_DELIVERY'
    WHEN 'delivered' THEN 'DELIVERED_PENDING_HANDOVER'
    WHEN 'completed' THEN 'COMPLETED'
    WHEN 'cancelled' THEN 'CANCELLED'
    ELSE v_order.operational_state
  END;

  v_next_rev := COALESCE(v_order.order_revision, 1) + 1;

  UPDATE public.orders
  SET status = v_next,
      operational_state = v_op_state,
      accepted_at = CASE WHEN v_next IN ('accepted', 'preparing') AND accepted_at IS NULL THEN v_now ELSE accepted_at END,
      accepted_by = CASE WHEN v_next IN ('accepted', 'preparing') AND accepted_by IS NULL THEN v_actor ELSE accepted_by END,
      preparation_started_at = CASE WHEN v_next = 'preparing' AND preparation_started_at IS NULL THEN v_now ELSE preparation_started_at END,
      ready_at = CASE WHEN v_next = 'ready' AND ready_at IS NULL THEN v_now ELSE ready_at END,
      ready_by = CASE WHEN v_next = 'ready' THEN v_actor ELSE ready_by END,
      dispatched_at = CASE WHEN v_next = 'dispatched' AND dispatched_at IS NULL THEN v_now ELSE dispatched_at END,
      delivered_at = CASE WHEN v_next = 'delivered' AND delivered_at IS NULL THEN v_now ELSE delivered_at END,
      completed_at = CASE WHEN v_next = 'completed' AND completed_at IS NULL THEN v_now ELSE completed_at END,
      completed_by = CASE WHEN v_next = 'completed' THEN v_actor ELSE completed_by END,
      cancel_reason = CASE WHEN v_next = 'cancelled' THEN COALESCE(NULLIF(trim(p_note), ''), cancel_reason) ELSE cancel_reason END,
      updated_by = v_actor,
      order_revision = v_next_rev,
      updated_at = v_now
  WHERE id = p_order_id;

  -- Release linked table (supports both dining_tables and restaurant_tables safely)
  IF v_next IN ('completed', 'cancelled') THEN
    IF to_regclass('public.dining_tables') IS NOT NULL THEN
      EXECUTE 'UPDATE public.dining_tables
        SET status = ''free'',
            active_order_id = NULL,
            active_order_external_id = NULL,
            guest_count = 0,
            occupied_since = NULL,
            server_name = NULL,
            updated_by = $1,
            version = COALESCE(version, 1) + 1,
            updated_at = $2
        WHERE active_order_id = $3
           OR ($4 IS NOT NULL AND id::text = $4 AND active_order_id = $3)'
      USING v_actor, v_now, p_order_id, v_order.table_id::text;
    END IF;

    IF to_regclass('public.restaurant_tables') IS NOT NULL THEN
      EXECUTE 'UPDATE public.restaurant_tables rt
        SET status = ''free'',
            active_order_id = NULL,
            guest_count = 0,
            current_guests = 0,
            occupied_since = NULL,
            server_name = NULL,
            updated_by = $1,
            version = COALESCE(version, 1) + 1,
            updated_at = $2
        WHERE (to_jsonb(rt) ->> ''active_order_id'') = $3
           OR ($4 IS NOT NULL AND (to_jsonb(rt) ->> ''active_order_id'') = $4)'
      USING v_actor, v_now, p_order_id::text, v_order.external_id;
    END IF;

    IF to_regclass('public.table_sessions') IS NOT NULL THEN
      EXECUTE 'UPDATE public.table_sessions
        SET status = ''closed'',
            closed_at = $1,
            updated_at = $1
        WHERE order_id = $2 AND status = ''open'''
      USING v_now, p_order_id;
    END IF;
  END IF;

  -- Sync public tracking snapshot if table exists
  IF to_regclass('public.public_order_tracking') IS NOT NULL THEN
    EXECUTE 'UPDATE public.public_order_tracking
      SET status = $1,
          preparation_started_at = CASE WHEN $1 = ''preparing'' AND preparation_started_at IS NULL THEN $2 ELSE preparation_started_at END,
          ready_at = CASE WHEN $1 = ''ready'' AND ready_at IS NULL THEN $2 ELSE ready_at END,
          completed_at = CASE WHEN $1 = ''completed'' AND completed_at IS NULL THEN $2 ELSE completed_at END,
          updated_at = $2
      WHERE order_id = $3'
    USING v_next, v_now, p_order_id;
  END IF;

  -- Append order_history if table exists
  IF to_regclass('public.order_history') IS NOT NULL THEN
    EXECUTE 'INSERT INTO public.order_history (order_id, action, from_status, to_status, note, actor_email, actor_uid)
      VALUES ($1, ''status_transition'', $2, $3, $4, $5, auth.uid())'
    USING p_order_id, v_from, v_next, p_note, v_actor;
  END IF;

  RETURN jsonb_build_object(
    'order_id', p_order_id,
    'from_status', v_from,
    'to_status', v_next,
    'operational_state', v_op_state,
    'order_revision', v_next_rev
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_transition_order_stage(uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_transition_order_stage(uuid, text, text) TO service_role;

-- 6C. RPC FIX 2: ADMIN ARCHIVE / SOFT DELETE ORDER
--     Preserves exact signature: public.rpc_soft_delete_order(text, text)
CREATE OR REPLACE FUNCTION public.rpc_soft_delete_order(
  p_order_id text,
  p_reason text DEFAULT 'Admin soft delete'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role text := COALESCE(current_setting('request.jwt.claim.role', true), current_user);
  v_email text := lower(COALESCE(auth.jwt() ->> 'email', ''));
  v_verified boolean := COALESCE((auth.jwt() ->> 'email_verified')::boolean, false);
  v_actor text := COALESCE(NULLIF(v_email, ''), 'server_admin_proxy');
  v_order public.orders%ROWTYPE;
  v_now timestamptz := now();
  v_reason text := left(COALESCE(NULLIF(trim(p_reason), ''), 'Admin archive/delete'), 400);
  v_next_rev integer;
BEGIN
  IF v_role <> 'service_role'
     AND NOT (v_email = 'derashanwariresturantfastfood@gmail.com' AND v_verified) THEN
    RAISE EXCEPTION 'Forbidden: verified owner/admin authorization required.';
  END IF;

  SELECT * INTO v_order
  FROM public.orders
  WHERE id::text = p_order_id
     OR external_id = p_order_id
     OR order_number = p_order_id
  LIMIT 1
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order not found.';
  END IF;

  -- Financial record protection: never archive/delete paid or completed orders
  IF lower(COALESCE(v_order.payment_status, '')) = 'paid'
     OR lower(COALESCE(v_order.status, '')) = 'completed'
     OR COALESCE(v_order.paid_pkr, 0) > 0 THEN
    RAISE EXCEPTION 'Financial record protection: paid or completed orders cannot be deleted; use audited cancel/refund override instead.';
  END IF;

  v_next_rev := COALESCE(v_order.order_revision, 1) + 1;

  UPDATE public.orders
  SET deleted_at = v_now,
      deleted_by = v_actor,
      delete_reason = v_reason,
      updated_by = v_actor,
      updated_at = v_now,
      order_revision = v_next_rev,
      metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object(
        'deletedAt', v_now,
        'deletedBy', v_actor,
        'deleteReason', v_reason
      )
  WHERE id = v_order.id;

  -- Release any linked table row cleanly (supports both restaurant_tables and dining_tables)
  IF to_regclass('public.restaurant_tables') IS NOT NULL THEN
    EXECUTE 'UPDATE public.restaurant_tables rt
      SET status = ''free'',
          active_order_id = NULL,
          guest_count = 0,
          current_guests = 0,
          occupied_since = NULL,
          server_name = NULL,
          updated_by = $1,
          version = COALESCE(version, 1) + 1,
          updated_at = $2
      WHERE (to_jsonb(rt) ->> ''active_order_id'') = $3
         OR ($4 IS NOT NULL AND (to_jsonb(rt) ->> ''active_order_id'') = $4)'
    USING v_actor, v_now, v_order.id::text, v_order.external_id;
  END IF;

  IF to_regclass('public.dining_tables') IS NOT NULL THEN
    EXECUTE 'UPDATE public.dining_tables
      SET status = ''free'',
          active_order_id = NULL,
          active_order_external_id = NULL,
          guest_count = 0,
          occupied_since = NULL,
          server_name = NULL,
          updated_by = $1,
          version = COALESCE(version, 1) + 1,
          updated_at = $2
      WHERE active_order_id = $3'
    USING v_actor, v_now, v_order.id;
  END IF;

  IF to_regclass('public.table_sessions') IS NOT NULL THEN
    EXECUTE 'UPDATE public.table_sessions
      SET status = ''closed'', closed_at = $1, updated_at = $1
      WHERE order_id = $2 AND status = ''open'''
    USING v_now, v_order.id;
  END IF;

  IF to_regclass('public.audit_logs') IS NOT NULL THEN
    INSERT INTO public.audit_logs (actor_email, actor_uid, action, entity_type, entity_id, details, created_at)
    VALUES (
      v_actor,
      auth.uid(),
      'order_soft_deleted',
      'order',
      v_order.id::text,
      jsonb_build_object(
        'order_number', v_order.order_number,
        'previous_status', v_order.status,
        'delete_reason', v_reason
      ),
      v_now
    );
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'order_id', v_order.id,
    'deleted_at', v_now,
    'deleted_by', v_actor,
    'order_revision', v_next_rev
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_soft_delete_order(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_soft_delete_order(text, text) TO service_role;

-- 6D. RPC FIX 3: ATOMIC ORDER PAYMENT (used by Counter Table Settle & POS)
--     Preserves exact signature: public.rpc_record_order_payment(...)
CREATE OR REPLACE FUNCTION public.rpc_record_order_payment(
  p_order_id uuid,
  p_amount_pkr integer,
  p_method text,
  p_idempotency_key text,
  p_transaction_id text DEFAULT NULL,
  p_note text DEFAULT NULL,
  p_device_id text DEFAULT 'web'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order public.orders%ROWTYPE;
  v_customer_id uuid := NULL;
  v_existing_payment_id uuid;
  v_payment_id uuid := NULL;
  v_new_paid integer;
  v_new_remaining integer;
  v_new_payment_status text;
  v_method text := COALESCE(NULLIF(trim(p_method), ''), 'Cash');
  v_idem text := NULLIF(trim(COALESCE(p_idempotency_key, '')), '');
  v_actor text := COALESCE(NULLIF(auth.jwt() ->> 'email', ''), 'server_ops_proxy');
  v_now timestamptz := now();
BEGIN
  IF NOT public._dera_is_authorized_rpc_caller(ARRAY['managePos', 'confirmCod'], p_order_id) THEN
    RAISE EXCEPTION 'Permission denied: payment collection requires Counter, Cashier, Manager, or Owner role.';
  END IF;

  IF COALESCE(p_amount_pkr, 0) <= 0 THEN
    RAISE EXCEPTION 'Validation failed: payment amount must be greater than zero.';
  END IF;

  IF to_regclass('public.payments') IS NOT NULL AND v_idem IS NOT NULL THEN
    EXECUTE 'SELECT id FROM public.payments WHERE idempotency_key = $1 LIMIT 1'
    INTO v_existing_payment_id
    USING v_idem;
    IF v_existing_payment_id IS NOT NULL THEN
      RETURN jsonb_build_object('payment_id', v_existing_payment_id, 'duplicate', true);
    END IF;
  END IF;

  SELECT * INTO v_order
  FROM public.orders
  WHERE id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order % not found.', p_order_id;
  END IF;

  BEGIN
    v_customer_id := NULLIF(to_jsonb(v_order) ->> 'customer_id', '')::uuid;
  EXCEPTION WHEN invalid_text_representation THEN
    v_customer_id := NULL;
  END;

  IF to_regclass('public.payments') IS NOT NULL THEN
    EXECUTE 'INSERT INTO public.payments (
        idempotency_key, order_id, order_external_id, customer_id, device_id,
        method, amount_pkr, action, status, received_by, received_by_uid, transaction_id, note
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, ''payment'', ''received'', $8, auth.uid(), $9, $10)
      RETURNING id'
    INTO v_payment_id
    USING v_idem, p_order_id, v_order.external_id, v_customer_id, p_device_id,
          v_method, p_amount_pkr, v_actor, p_transaction_id, p_note;
  END IF;

  v_new_paid := COALESCE(v_order.paid_pkr, 0) + p_amount_pkr;
  v_new_remaining := greatest(0, COALESCE(v_order.total_pkr, 0) - v_new_paid);
  v_new_payment_status := CASE
    WHEN v_new_paid >= COALESCE(v_order.total_pkr, 0) AND COALESCE(v_order.total_pkr, 0) > 0 THEN 'paid'
    WHEN v_new_paid > 0 THEN 'partial'
    ELSE 'unpaid'
  END;

  UPDATE public.orders
  SET paid_pkr = v_new_paid,
      remaining_balance_pkr = v_new_remaining,
      payment_status = v_new_payment_status,
      payment_state = CASE WHEN v_new_payment_status = 'paid' THEN 'PAID_COMPLETE' ELSE payment_state END,
      payment_method = v_method,
      updated_by = v_actor,
      order_revision = COALESCE(order_revision, 1) + 1,
      updated_at = v_now
  WHERE id = p_order_id;

  IF to_regclass('public.public_order_tracking') IS NOT NULL THEN
    EXECUTE 'UPDATE public.public_order_tracking
      SET paid_pkr = $1,
          remaining_balance_pkr = $2,
          payment_status = $3,
          updated_at = $4
      WHERE order_id = $5'
    USING v_new_paid, v_new_remaining, v_new_payment_status, v_now, p_order_id;
  END IF;

  IF to_regclass('public.audit_logs') IS NOT NULL THEN
    INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_email, actor_uid, after_state, details, created_at)
    VALUES (
      'payment_recorded',
      'orders',
      p_order_id::text,
      v_actor,
      auth.uid(),
      jsonb_build_object('payment_id', v_payment_id, 'amount_pkr', p_amount_pkr, 'method', v_method, 'paid_pkr', v_new_paid),
      jsonb_build_object('payment_id', v_payment_id, 'amount_pkr', p_amount_pkr, 'method', v_method, 'paid_pkr', v_new_paid),
      v_now
    );
  END IF;

  RETURN jsonb_build_object(
    'payment_id', v_payment_id,
    'paid_pkr', v_new_paid,
    'remaining_balance_pkr', v_new_remaining,
    'payment_status', v_new_payment_status,
    'duplicate', false
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_record_order_payment(uuid, integer, text, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_record_order_payment(uuid, integer, text, text, text, text, text) TO service_role, authenticated;

-- 6E. RPC FIX 4: COUNTER TABLE SETTLEMENT (Dual-Table: dining_tables + restaurant_tables)
--     Preserves exact signature: public.table_settle(text, text, integer, text, integer, boolean, text)
CREATE OR REPLACE FUNCTION public.table_settle(
  p_table_ref text,
  p_payment_method text,
  p_amount_pkr integer,
  p_idempotency_key text,
  p_discount_pkr integer DEFAULT NULL,
  p_complete_and_free boolean DEFAULT true,
  p_note text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_clean_ref text := NULLIF(trim(COALESCE(p_table_ref, '')), '');
  v_source_table text := NULL;
  v_table_id_text text := NULL;
  v_table_number text := NULL;
  v_active_order_ref text := NULL;
  v_order public.orders%ROWTYPE;
  v_pay_res jsonb := NULL;
  v_actor text := COALESCE(NULLIF(auth.jwt() ->> 'email', ''), 'server_ops_proxy');
  v_now timestamptz := now();
  v_new_discount integer;
  v_new_total integer;
  v_new_remaining integer;
  v_new_pay_status text;
  v_rec record;
BEGIN
  IF NOT public._dera_is_authorized_rpc_caller(ARRAY['managePos', 'confirmCod']) THEN
    RAISE EXCEPTION 'Permission denied: POS settlement permission required.';
  END IF;

  IF v_clean_ref IS NULL THEN
    RAISE EXCEPTION 'Validation failed: table reference is required.';
  END IF;

  -- Resolve table from dining_tables first, then restaurant_tables
  IF to_regclass('public.dining_tables') IS NOT NULL THEN
    EXECUTE 'SELECT id::text AS tid, table_number::text AS tnum,
                    COALESCE(active_order_id::text, active_order_external_id) AS aoid
             FROM public.dining_tables
             WHERE id::text = $1 OR external_id = $1 OR table_number::text = $1
             LIMIT 1
             FOR UPDATE'
    INTO v_rec
    USING v_clean_ref;

    IF v_rec.tid IS NOT NULL THEN
      v_source_table := 'dining_tables';
      v_table_id_text := v_rec.tid;
      v_table_number := v_rec.tnum;
      v_active_order_ref := v_rec.aoid;
    END IF;
  END IF;

  IF v_source_table IS NULL AND to_regclass('public.restaurant_tables') IS NOT NULL THEN
    EXECUTE 'SELECT COALESCE(to_jsonb(rt) ->> ''id'', to_jsonb(rt) ->> ''table_id'') AS tid,
                    COALESCE(to_jsonb(rt) ->> ''table_number'', to_jsonb(rt) ->> ''table_id'', to_jsonb(rt) ->> ''id'') AS tnum,
                    to_jsonb(rt) ->> ''active_order_id'' AS aoid
             FROM public.restaurant_tables rt
             WHERE (to_jsonb(rt) ->> ''id'') = $1
                OR (to_jsonb(rt) ->> ''table_id'') = $1
                OR (to_jsonb(rt) ->> ''table_number'') = $1
             LIMIT 1
             FOR UPDATE'
    INTO v_rec
    USING v_clean_ref;

    IF v_rec.tid IS NOT NULL THEN
      v_source_table := 'restaurant_tables';
      v_table_id_text := v_rec.tid;
      v_table_number := v_rec.tnum;
      v_active_order_ref := v_rec.aoid;
    END IF;
  END IF;

  IF v_source_table IS NULL THEN
    RAISE EXCEPTION 'Table "%" not found.', p_table_ref;
  END IF;

  IF NULLIF(trim(COALESCE(v_active_order_ref, '')), '') IS NULL THEN
    RAISE EXCEPTION 'Table % has no active order to settle.', COALESCE(v_table_number, p_table_ref);
  END IF;

  SELECT * INTO v_order
  FROM public.orders
  WHERE id::text = v_active_order_ref
     OR external_id = v_active_order_ref
     OR order_number = v_active_order_ref
  LIMIT 1
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Active order "%" for table % was not found.', v_active_order_ref, COALESCE(v_table_number, p_table_ref);
  END IF;

  -- Optional discount update (with permission check & safe total recalculation)
  IF p_discount_pkr IS NOT NULL AND p_discount_pkr <> COALESCE(v_order.discount_pkr, 0) THEN
    IF NOT public._dera_is_authorized_rpc_caller(ARRAY['applyDiscount']) THEN
      RAISE EXCEPTION 'Permission denied: applyDiscount required to apply discounts.';
    END IF;

    v_new_discount := greatest(0, least(greatest(COALESCE(v_order.subtotal_pkr, 0), COALESCE(v_order.total_pkr, 0)), p_discount_pkr));

    IF to_regprocedure('public._recalc_order_totals(uuid)') IS NOT NULL
       AND to_regclass('public.order_items') IS NOT NULL
       AND EXISTS (SELECT 1 FROM public.order_items WHERE order_id = v_order.id) THEN
      UPDATE public.orders
      SET discount_pkr = v_new_discount, updated_by = v_actor, updated_at = v_now
      WHERE id = v_order.id;
      PERFORM public._recalc_order_totals(v_order.id);
    ELSE
      v_new_total := greatest(0, COALESCE(v_order.total_pkr, 0) + COALESCE(v_order.discount_pkr, 0) - v_new_discount);
      v_new_remaining := greatest(0, v_new_total - COALESCE(v_order.paid_pkr, 0));
      v_new_pay_status := CASE
        WHEN COALESCE(v_order.paid_pkr, 0) >= v_new_total AND v_new_total > 0 THEN 'paid'
        WHEN COALESCE(v_order.paid_pkr, 0) > 0 THEN 'partial'
        ELSE 'unpaid'
      END;
      UPDATE public.orders
      SET discount_pkr = v_new_discount,
          total_pkr = v_new_total,
          remaining_balance_pkr = v_new_remaining,
          payment_status = v_new_pay_status,
          updated_by = v_actor,
          order_revision = COALESCE(order_revision, 1) + 1,
          updated_at = v_now
      WHERE id = v_order.id;
    END IF;

    SELECT * INTO v_order FROM public.orders WHERE id = v_order.id;
  END IF;

  -- Record payment atomically if amount > 0
  IF COALESCE(p_amount_pkr, 0) > 0 THEN
    v_pay_res := public.rpc_record_order_payment(
      v_order.id,
      p_amount_pkr,
      COALESCE(NULLIF(trim(p_payment_method), ''), 'Cash'),
      COALESCE(NULLIF(trim(p_idempotency_key), ''), 'settle_' || v_order.id::text || '_' || gen_random_uuid()::text),
      NULL,
      p_note,
      'counter'
    );
  END IF;

  -- Complete order and release table atomically
  IF COALESCE(p_complete_and_free, true) THEN
    UPDATE public.orders
    SET status = 'completed',
        operational_state = 'COMPLETED',
        completed_at = COALESCE(completed_at, v_now),
        completed_by = v_actor,
        updated_by = v_actor,
        order_revision = COALESCE(order_revision, 1) + 1,
        updated_at = v_now
    WHERE id = v_order.id;

    IF to_regclass('public.public_order_tracking') IS NOT NULL THEN
      EXECUTE 'UPDATE public.public_order_tracking
        SET status = ''completed'', completed_at = $1, updated_at = $1
        WHERE order_id = $2'
      USING v_now, v_order.id;
    END IF;

    IF to_regclass('public.dining_tables') IS NOT NULL THEN
      EXECUTE 'UPDATE public.dining_tables
        SET status = ''free'',
            active_order_id = NULL,
            active_order_external_id = NULL,
            guest_count = 0,
            occupied_since = NULL,
            server_name = NULL,
            updated_by = $1,
            version = COALESCE(version, 1) + 1,
            updated_at = $2
        WHERE id::text = $3 OR active_order_id = $4'
      USING v_actor, v_now, v_table_id_text, v_order.id;
    END IF;

    IF to_regclass('public.restaurant_tables') IS NOT NULL THEN
      EXECUTE 'UPDATE public.restaurant_tables rt
        SET status = ''free'',
            active_order_id = NULL,
            guest_count = 0,
            current_guests = 0,
            occupied_since = NULL,
            server_name = NULL,
            updated_by = $1,
            version = COALESCE(version, 1) + 1,
            updated_at = $2
        WHERE (to_jsonb(rt) ->> ''id'') = $3
           OR (to_jsonb(rt) ->> ''table_id'') = $4
           OR (to_jsonb(rt) ->> ''table_number'') = $4
           OR (to_jsonb(rt) ->> ''active_order_id'') = $5
           OR ($6 IS NOT NULL AND (to_jsonb(rt) ->> ''active_order_id'') = $6)'
      USING v_actor, v_now, v_table_id_text, v_clean_ref, v_order.id::text, v_order.external_id;
    END IF;

    IF to_regclass('public.table_sessions') IS NOT NULL THEN
      EXECUTE 'UPDATE public.table_sessions
        SET status = ''closed'', closed_at = $1, updated_at = $1
        WHERE order_id = $2 AND status = ''open'''
      USING v_now, v_order.id;
    END IF;

    IF to_regclass('public.audit_logs') IS NOT NULL THEN
      INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_email, actor_uid, details, created_at)
      VALUES (
        'table_settled',
        v_source_table,
        v_table_id_text,
        v_actor,
        auth.uid(),
        jsonb_build_object(
          'table_number', v_table_number,
          'order_id', v_order.id,
          'payment_method', p_payment_method,
          'amount_pkr', p_amount_pkr,
          'discount_pkr', p_discount_pkr
        ),
        v_now
      );
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'table_id', v_table_id_text,
    'table_source', v_source_table,
    'order_id', v_order.id,
    'completed', COALESCE(p_complete_and_free, true),
    'payment', v_pay_res
  );
END;
$$;

REVOKE ALL ON FUNCTION public.table_settle(text, text, integer, text, integer, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.table_settle(text, text, integer, text, integer, boolean, text) TO service_role, authenticated;

-- 6F. RPC FIX 5: COUNTER TABLE FREE (orphan / release / force-free w/ audit)
--     Preserves exact signature: public.table_free(text, text, text, boolean, integer)
CREATE OR REPLACE FUNCTION public.table_free(
  p_table_ref text,
  p_mode text DEFAULT 'orphan',
  p_reason text DEFAULT NULL,
  p_acknowledge_unpaid boolean DEFAULT false,
  p_expected_version integer DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_clean_ref text := NULLIF(trim(COALESCE(p_table_ref, '')), '');
  v_source_table text := NULL;
  v_table_id_text text := NULL;
  v_table_number text := NULL;
  v_table_status text := NULL;
  v_table_version integer := 1;
  v_active_order_ref text := NULL;
  v_order public.orders%ROWTYPE;
  v_order_found boolean := false;
  v_has_live_order boolean := false;
  v_actor text := COALESCE(NULLIF(auth.jwt() ->> 'email', ''), 'server_ops_proxy');
  v_reason text := NULLIF(trim(COALESCE(p_reason, '')), '');
  v_mode text := lower(COALESCE(NULLIF(trim(p_mode), ''), 'orphan'));
  v_now timestamptz := now();
  v_rec record;
BEGIN
  IF v_clean_ref IS NULL THEN
    RAISE EXCEPTION 'Validation failed: table reference is required.';
  END IF;

  -- Resolve table from dining_tables first, then restaurant_tables
  IF to_regclass('public.dining_tables') IS NOT NULL THEN
    EXECUTE 'SELECT id::text AS tid,
                    table_number::text AS tnum,
                    status::text AS tstatus,
                    COALESCE(version, 1) AS tver,
                    COALESCE(active_order_id::text, active_order_external_id) AS aoid
             FROM public.dining_tables
             WHERE id::text = $1 OR external_id = $1 OR table_number::text = $1
             LIMIT 1
             FOR UPDATE'
    INTO v_rec
    USING v_clean_ref;

    IF v_rec.tid IS NOT NULL THEN
      v_source_table := 'dining_tables';
      v_table_id_text := v_rec.tid;
      v_table_number := v_rec.tnum;
      v_table_status := v_rec.tstatus;
      v_table_version := COALESCE(v_rec.tver, 1);
      v_active_order_ref := v_rec.aoid;
    END IF;
  END IF;

  IF v_source_table IS NULL AND to_regclass('public.restaurant_tables') IS NOT NULL THEN
    EXECUTE 'SELECT COALESCE(to_jsonb(rt) ->> ''id'', to_jsonb(rt) ->> ''table_id'') AS tid,
                    COALESCE(to_jsonb(rt) ->> ''table_number'', to_jsonb(rt) ->> ''table_id'', to_jsonb(rt) ->> ''id'') AS tnum,
                    COALESCE(to_jsonb(rt) ->> ''status'', ''free'') AS tstatus,
                    COALESCE((to_jsonb(rt) ->> ''version'')::integer, 1) AS tver,
                    to_jsonb(rt) ->> ''active_order_id'' AS aoid
             FROM public.restaurant_tables rt
             WHERE (to_jsonb(rt) ->> ''id'') = $1
                OR (to_jsonb(rt) ->> ''table_id'') = $1
                OR (to_jsonb(rt) ->> ''table_number'') = $1
             LIMIT 1
             FOR UPDATE'
    INTO v_rec
    USING v_clean_ref;

    IF v_rec.tid IS NOT NULL THEN
      v_source_table := 'restaurant_tables';
      v_table_id_text := v_rec.tid;
      v_table_number := v_rec.tnum;
      v_table_status := v_rec.tstatus;
      v_table_version := COALESCE(v_rec.tver, 1);
      v_active_order_ref := v_rec.aoid;
    END IF;
  END IF;

  IF v_source_table IS NULL THEN
    RAISE EXCEPTION 'Table "%" not found.', p_table_ref;
  END IF;

  IF p_expected_version IS NOT NULL AND v_table_version <> p_expected_version THEN
    RAISE EXCEPTION 'Conflict: table % was modified elsewhere. Refresh and retry.', COALESCE(v_table_number, p_table_ref);
  END IF;

  IF NULLIF(trim(COALESCE(v_active_order_ref, '')), '') IS NOT NULL THEN
    SELECT * INTO v_order
    FROM public.orders
    WHERE id::text = v_active_order_ref
       OR external_id = v_active_order_ref
       OR order_number = v_active_order_ref
    LIMIT 1
    FOR UPDATE;

    v_order_found := FOUND;
    v_has_live_order := v_order_found
      AND v_order.deleted_at IS NULL
      AND lower(COALESCE(v_order.status, '')) NOT IN ('completed', 'cancelled')
      AND COALESCE(v_order.operational_state, '') NOT IN ('COMPLETED', 'CANCELLED', 'BUMPED_INCOMPLETE', 'ABANDONED');
  END IF;

  -- Authorization & unpaid-order safeguards
  IF v_mode = 'force' THEN
    IF NOT public._dera_is_authorized_rpc_caller(ARRAY['forceFreeTable']) THEN
      RAISE EXCEPTION 'Permission denied: forceFreeTable permission is required to force-free a table.';
    END IF;
    IF v_reason IS NULL THEN
      RAISE EXCEPTION 'Validation failed: a reason is required to force-free a table.';
    END IF;
    IF v_has_live_order
       AND lower(COALESCE(v_order.payment_status, 'unpaid')) <> 'paid'
       AND NOT COALESCE(p_acknowledge_unpaid, false) THEN
      RAISE EXCEPTION 'Unpaid balance of Rs % remains on order #%. Confirm unpaid override or settle the bill first.',
        COALESCE(v_order.remaining_balance_pkr, v_order.total_pkr, 0),
        COALESCE(v_order.order_number, v_order.id::text);
    END IF;
  ELSE
    IF NOT public._dera_is_authorized_rpc_caller(ARRAY['releaseTables', 'manageTables']) THEN
      RAISE EXCEPTION 'Permission denied: releaseTables required.';
    END IF;
    IF v_has_live_order THEN
      RAISE EXCEPTION 'Table % has active order #%. Settle it first or use Force Free with a reason.',
        COALESCE(v_table_number, p_table_ref),
        COALESCE(v_order.order_number, v_order.id::text);
    END IF;
  END IF;

  -- Mark live order bumped/cancelled on force-free
  IF v_has_live_order AND v_mode = 'force' THEN
    UPDATE public.orders
    SET status = 'cancelled',
        operational_state = 'BUMPED_INCOMPLETE',
        bumped_incomplete = true,
        incomplete_reason = 'other',
        incomplete_note = v_reason,
        bumped_at = v_now,
        bumped_by = v_actor,
        cancel_reason = 'Force-freed table: ' || v_reason,
        updated_by = v_actor,
        order_revision = COALESCE(order_revision, 1) + 1,
        updated_at = v_now
    WHERE id = v_order.id;

    IF to_regclass('public.public_order_tracking') IS NOT NULL THEN
      EXECUTE 'UPDATE public.public_order_tracking
        SET status = ''cancelled'', updated_at = $1
        WHERE order_id = $2'
      USING v_now, v_order.id;
    END IF;

    IF to_regclass('public.order_history') IS NOT NULL THEN
      EXECUTE 'INSERT INTO public.order_history (order_id, action, from_status, to_status, note, actor_email, actor_uid)
        VALUES ($1, ''table_force_freed'', $2, ''cancelled'', $3, $4, auth.uid())'
      USING v_order.id, v_order.status, v_reason, v_actor;
    END IF;
  END IF;

  -- Free table atomically on whichever table schema(s) exist
  IF to_regclass('public.dining_tables') IS NOT NULL THEN
    EXECUTE 'UPDATE public.dining_tables
      SET status = ''free'',
          active_order_id = NULL,
          active_order_external_id = NULL,
          guest_count = 0,
          occupied_since = NULL,
          reserved_for = NULL,
          server_name = NULL,
          updated_by = $1,
          version = COALESCE(version, 1) + 1,
          updated_at = $2
      WHERE id::text = $3 OR external_id = $4 OR table_number::text = $4'
    USING v_actor, v_now, v_table_id_text, v_clean_ref;
  END IF;

  IF to_regclass('public.restaurant_tables') IS NOT NULL THEN
    EXECUTE 'UPDATE public.restaurant_tables rt
      SET status = ''free'',
          active_order_id = NULL,
          guest_count = 0,
          current_guests = 0,
          occupied_since = NULL,
          reserved_for = NULL,
          server_name = NULL,
          updated_by = $1,
          version = COALESCE(version, 1) + 1,
          updated_at = $2
      WHERE (to_jsonb(rt) ->> ''id'') = $3
         OR (to_jsonb(rt) ->> ''table_id'') = $4
         OR (to_jsonb(rt) ->> ''table_number'') = $4'
    USING v_actor, v_now, v_table_id_text, v_clean_ref;
  END IF;

  IF to_regclass('public.table_sessions') IS NOT NULL THEN
    EXECUTE 'UPDATE public.table_sessions
      SET status = ''closed'', closed_at = $1, updated_at = $1
      WHERE (table_id::text = $2 OR ($3 IS NOT NULL AND order_id::text = $3))
        AND status = ''open'''
    USING v_now, v_table_id_text, v_active_order_ref;
  END IF;

  IF to_regclass('public.audit_logs') IS NOT NULL THEN
    INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_email, actor_uid, details, created_at)
    VALUES (
      CASE WHEN v_mode = 'force' THEN 'table_force_free' ELSE 'table_free' END,
      v_source_table,
      v_table_id_text,
      v_actor,
      auth.uid(),
      jsonb_build_object(
        'table_number', v_table_number,
        'previous_status', v_table_status,
        'previous_order_id', v_active_order_ref,
        'mode', v_mode,
        'reason', v_reason
      ),
      v_now
    );
  END IF;

  RETURN jsonb_build_object(
    'table_id', v_table_id_text,
    'table_source', v_source_table,
    'status', 'free',
    'previous_order_id', v_active_order_ref,
    'table_version', v_table_version + 1
  );
END;
$$;

REVOKE ALL ON FUNCTION public.table_free(text, text, text, boolean, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.table_free(text, text, text, boolean, integer) TO service_role, authenticated;

-- ============================================================================
-- SECTION 7: STRICT FINANCIAL & SENSITIVE TABLE ISOLATION (from 010)
-- ============================================================================
DO $$
DECLARE
  fin_tbl text;
  restricted_tables text[] := ARRAY[
    'payments',
    'expenses',
    'cash_sessions',
    'khata_accounts',
    'khata_transactions',
    'audit_logs',
    'device_push_tokens',
    'push_delivery_logs'
  ];
BEGIN
  FOREACH fin_tbl IN ARRAY restricted_tables LOOP
    IF to_regclass('public.' || fin_tbl) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', fin_tbl);
      EXECUTE format('REVOKE ALL PRIVILEGES ON TABLE public.%I FROM anon, authenticated', fin_tbl);
    END IF;
  END LOOP;
END $$;

-- ============================================================================
-- SECTION 8: REALTIME, PRIVATE STORAGE, PRESERVED RPC GRANTS & SCHEMA RELOAD
-- ============================================================================

-- 8A. Idempotent Supabase Realtime publication membership
DO $$
DECLARE
  rt_tbl text;
  rt_tables text[] := ARRAY[
    'orders',
    'restaurant_tables',
    'dining_tables',
    'rider_assignments',
    'riders',
    'print_jobs',
    'payments',
    'public_order_tracking'
  ];
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    FOREACH rt_tbl IN ARRAY rt_tables LOOP
      IF to_regclass('public.' || rt_tbl) IS NOT NULL
         AND NOT EXISTS (
           SELECT 1
           FROM pg_publication_tables
           WHERE pubname = 'supabase_realtime'
             AND schemaname = 'public'
             AND tablename = rt_tbl
         ) THEN
        EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', rt_tbl);
      END IF;
    END LOOP;
  END IF;
END $$;

-- 8B. Private Storage buckets for attachments only (never public)
DO $$
BEGIN
  IF to_regclass('storage.buckets') IS NOT NULL THEN
    INSERT INTO storage.buckets (id, name, public)
    VALUES
      ('payment-proofs', 'payment-proofs', false),
      ('receipt-attachments', 'receipt-attachments', false),
      ('operational-attachments', 'operational-attachments', false)
    ON CONFLICT (id) DO NOTHING;
  END IF;
END $$;

-- 8C. Ensure service_role has EXECUTE on all preserved operational RPCs
DO $$
DECLARE
  rec record;
  target_fns text[] := ARRAY[
    'rpc_create_order_atomic',
    'rpc_transition_order_stage',
    'rpc_record_order_payment',
    'table_open_order',
    'table_add_items',
    'table_settle',
    'table_free',
    'table_repair_orphans',
    'rpc_assign_rider_atomic',
    'rpc_confirm_cod_handover',
    'rpc_soft_delete_order'
  ];
BEGIN
  FOR rec IN
    SELECT p.oid::regprocedure AS sig
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname = ANY(target_fns)
  LOOP
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', rec.sig);
  END LOOP;
END $$;

-- 8D. Reload PostgREST schema cache so all new columns, tables, and RPCs take effect immediately
NOTIFY pgrst, 'reload schema';
