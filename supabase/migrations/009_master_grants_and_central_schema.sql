-- ============================================================================
-- DERA SHANWARI SUPER APP — SUPABASE MIGRATION 009 (CORRECTED LEAST-PRIVILEGE)
-- Target Project: ljxazpzltfnowsrhdgwe (https://ljxazpzltfnowsrhdgwe.supabase.co)
--
-- SAFE, NON-DESTRUCTIVE & IDEMPOTENT:
--   - NEVER drops or truncates any table.
--   - NEVER deletes, resets, reseeds, or overwrites production data.
--   - Preserves all existing RPC functions and signatures.
--   - Safe to re-run multiple times.
--
-- SECURITY MODEL:
--   - Grants required operational privileges ONLY to `service_role` (used by
--     verified server-side API proxies with SUPABASE_SECRET_KEY).
--   - Does NOT grant blanket CRUD privileges to `authenticated` or `anon`.
--   - Preserves Row Level Security (RLS) on operational tables.
--   - Removes ONLY the three identified unrestricted policies:
--       * "Allow all live operations on orders"
--       * "Allow all live operations on print_jobs"
--       * "Allow all live operations on restaurant_tables"
--   - Does NOT drop any unrelated policies.
-- ============================================================================

-- 1. SCHEMA USAGE FOR SERVER-SIDE ROLE
GRANT USAGE ON SCHEMA public TO service_role;

-- 2. GRANT OPERATIONAL TABLE PRIVILEGES TO service_role ONLY
--    (Guarded by to_regclass so missing optional tables never abort migration.)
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

-- 3. SEQUENCE & DEFAULT PRIVILEGES FOR service_role
GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO service_role;

-- 4. PRESERVE RLS & REMOVE ONLY THE THREE IDENTIFIED UNRESTRICTED POLICIES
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
END $$;

-- 5. SAFE NON-DESTRUCTIVE COLUMNS ON public.orders
ALTER TABLE IF EXISTS public.orders
  ADD COLUMN IF NOT EXISTS customer_uid text,
  ADD COLUMN IF NOT EXISTS rider_id text,
  ADD COLUMN IF NOT EXISTS rider_name text,
  ADD COLUMN IF NOT EXISTS deleted_at timestamptz,
  ADD COLUMN IF NOT EXISTS deleted_by text,
  ADD COLUMN IF NOT EXISTS delete_reason text;

-- 6. AUDIT LOGS TABLE (IF NOT EXISTS — preserves any existing records)
CREATE TABLE IF NOT EXISTS public.audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id text,
  actor_email text,
  action text NOT NULL,
  entity_type text NOT NULL,
  entity_id text NOT NULL,
  details jsonb DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;
GRANT ALL PRIVILEGES ON TABLE public.audit_logs TO service_role;

-- 7. SAFE PERFORMANCE INDEXES
DO $$
BEGIN
  IF to_regclass('public.orders') IS NOT NULL THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_orders_created_at_desc ON public.orders (created_at DESC)';
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_orders_status ON public.orders (status)';
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_orders_order_number ON public.orders (order_number)';
    IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='orders' AND column_name='created_by_email') THEN
      EXECUTE 'CREATE INDEX IF NOT EXISTS idx_orders_created_by_email ON public.orders (lower(created_by_email))';
    END IF;
    IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='orders' AND column_name='customer_uid') THEN
      EXECUTE 'CREATE INDEX IF NOT EXISTS idx_orders_customer_uid ON public.orders (customer_uid)';
    END IF;
  END IF;

  IF to_regclass('public.rider_assignments') IS NOT NULL THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_rider_assignments_rider_id ON public.rider_assignments (rider_id)';
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_rider_assignments_order_id ON public.rider_assignments (order_id)';
  END IF;

  IF to_regclass('public.print_jobs') IS NOT NULL THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_print_jobs_created_at_desc ON public.print_jobs (created_at DESC)';
  END IF;
END $$;

-- 8. REALTIME PUBLICATION MEMBERSHIP (IDEMPOTENT)
DO $$
DECLARE
  rt_tbl text;
  rt_tables text[] := ARRAY[
    'orders',
    'restaurant_tables',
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
           SELECT 1 FROM pg_publication_tables
           WHERE pubname = 'supabase_realtime'
             AND schemaname = 'public'
             AND tablename = rt_tbl
         )
      THEN
        EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', rt_tbl);
      END IF;
    END LOOP;
  END IF;
END $$;

-- 9. PRIVATE STORAGE BUCKETS FOR ATTACHMENTS ONLY (NOT FOR ORDERS)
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

-- 10. GRANT EXECUTE ON EXISTING PRESERVED RPCs TO service_role ONLY
--     (Preserves exact signatures; never alters or recreates functions.)
DO $$
DECLARE
  rec record;
  target_fns text[] := ARRAY[
    'rpc_create_order_atomic',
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
