-- =============================================================================
-- Dera Shanwari Super App — 0005: Master AI Online Automation Ecosystem
-- Preserves all 0001-0004 tables, migrations, RLS policies, and production data.
-- Idempotent & additive-only: safe to re-run on live Supabase SQL Editor.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Expand orders.order_source CHECK constraint & add dual-mode automation columns
-- -----------------------------------------------------------------------------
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
      AND pg_get_constraintdef(con.oid) ILIKE '%operational_mode%'
  LOOP
    EXECUTE format('ALTER TABLE public.orders DROP CONSTRAINT IF EXISTS %I', v_con.conname);
  END LOOP;
END;
$$;

ALTER TABLE public.orders
  ADD CONSTRAINT orders_operational_mode_check
  CHECK (operational_mode IN ('ONLINE_AUTOMATED', 'LOCAL_HUMAN'));

-- Backfill operational_mode accurately for existing rows without altering customer data
UPDATE public.orders
SET operational_mode = CASE
  WHEN order_type = 'dine_in'
    OR table_id IS NOT NULL
    OR table_code IS NOT NULL
    OR order_source IN ('counter_pos', 'waiter_app', 'qr_dine_in', 'WALK_IN', 'DINE_IN', 'WAITER_ORDER')
  THEN 'LOCAL_HUMAN'
  ELSE 'ONLINE_AUTOMATED'
END;

CREATE INDEX IF NOT EXISTS idx_orders_mode_status_created
  ON public.orders(operational_mode, status, created_at DESC);

-- -----------------------------------------------------------------------------
-- 2. rider_availability (Live rider online status, GPS & fairness scoring sync)
-- -----------------------------------------------------------------------------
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

CREATE INDEX IF NOT EXISTS idx_rider_availability_online
  ON public.rider_availability(is_online, status, last_assigned_at ASC NULLS FIRST);

DROP TRIGGER IF EXISTS trg_rider_availability_updated_at ON public.rider_availability;
CREATE TRIGGER trg_rider_availability_updated_at
  BEFORE UPDATE ON public.rider_availability
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- -----------------------------------------------------------------------------
-- 3. automation_settings (Super Admin controlled AI automation switches/timers)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.automation_settings (
  id text PRIMARY KEY DEFAULT 'default',
  customer_ai_enabled boolean NOT NULL DEFAULT true,
  counter_ai_enabled boolean NOT NULL DEFAULT true,
  auto_accept_enabled boolean NOT NULL DEFAULT true,
  max_accept_minutes integer NOT NULL DEFAULT 5 CHECK (max_accept_minutes >= 0 AND max_accept_minutes <= 30),
  auto_kitchen_print_enabled boolean NOT NULL DEFAULT true,
  require_cod_verification boolean NOT NULL DEFAULT false,
  prep_min_minutes integer NOT NULL DEFAULT 15 CHECK (prep_min_minutes >= 5 AND prep_min_minutes <= 90),
  prep_default_minutes integer NOT NULL DEFAULT 20 CHECK (prep_default_minutes >= 5 AND prep_default_minutes <= 120),
  prep_max_minutes integer NOT NULL DEFAULT 45 CHECK (prep_max_minutes >= 10 AND prep_max_minutes <= 180),
  auto_ready_enabled boolean NOT NULL DEFAULT true,
  rider_ai_enabled boolean NOT NULL DEFAULT true,
  auto_rider_assign_enabled boolean NOT NULL DEFAULT true,
  rider_retry_interval_seconds integer NOT NULL DEFAULT 45 CHECK (rider_retry_interval_seconds >= 10 AND rider_retry_interval_seconds <= 600),
  rider_max_active_orders integer NOT NULL DEFAULT 1 CHECK (rider_max_active_orders >= 1 AND rider_max_active_orders <= 5),
  emergency_stop_automation boolean NOT NULL DEFAULT false,
  restaurant_lat numeric(10,7) DEFAULT 31.5204000,
  restaurant_lng numeric(10,7) DEFAULT 74.3587000,
  updated_by_uid text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS trg_automation_settings_updated_at ON public.automation_settings;
CREATE TRIGGER trg_automation_settings_updated_at
  BEFORE UPDATE ON public.automation_settings
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

INSERT INTO public.automation_settings (id)
VALUES ('default')
ON CONFLICT (id) DO NOTHING;

-- -----------------------------------------------------------------------------
-- 4. automation_jobs (Idempotent backend job queue for event + scheduled engine)
-- -----------------------------------------------------------------------------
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
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  max_attempts integer NOT NULL DEFAULT 5 CHECK (max_attempts >= 1),
  next_run_at timestamptz NOT NULL DEFAULT now(),
  locked_at timestamptz,
  last_error text,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_automation_jobs_due
  ON public.automation_jobs(status, next_run_at ASC);

DROP TRIGGER IF EXISTS trg_automation_jobs_updated_at ON public.automation_jobs;
CREATE TRIGGER trg_automation_jobs_updated_at
  BEFORE UPDATE ON public.automation_jobs
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- -----------------------------------------------------------------------------
-- 5. automation_logs (Immutable audit stream of online AI decisions & exceptions)
-- -----------------------------------------------------------------------------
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

CREATE INDEX IF NOT EXISTS idx_automation_logs_created
  ON public.automation_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_automation_logs_order
  ON public.automation_logs(order_id, created_at DESC) WHERE order_id IS NOT NULL;

-- -----------------------------------------------------------------------------
-- 6. Row Level Security (Strict Staff Read / Super Admin Settings Control)
-- -----------------------------------------------------------------------------
ALTER TABLE public.rider_availability ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.automation_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.automation_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.automation_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS rider_availability_read_policy ON public.rider_availability;
CREATE POLICY rider_availability_read_policy ON public.rider_availability
  FOR SELECT TO authenticated
  USING (
    public.is_super_admin()
    OR firebase_uid = public.firebase_uid()
    OR public.has_staff_role(ARRAY['admin', 'manager', 'counter', 'cashier'])
  );

DROP POLICY IF EXISTS rider_availability_write_policy ON public.rider_availability;
CREATE POLICY rider_availability_write_policy ON public.rider_availability
  FOR ALL TO authenticated
  USING (
    public.is_super_admin()
    OR firebase_uid = public.firebase_uid()
    OR public.has_staff_role(ARRAY['admin', 'manager', 'counter'])
  )
  WITH CHECK (
    public.is_super_admin()
    OR firebase_uid = public.firebase_uid()
    OR public.has_staff_role(ARRAY['admin', 'manager', 'counter'])
  );

DROP POLICY IF EXISTS automation_settings_read_policy ON public.automation_settings;
CREATE POLICY automation_settings_read_policy ON public.automation_settings
  FOR SELECT TO authenticated
  USING (
    public.is_super_admin()
    OR public.has_staff_role(ARRAY['admin', 'manager', 'counter', 'cashier', 'kitchen', 'waiter', 'rider'])
  );

DROP POLICY IF EXISTS automation_settings_super_admin_write_policy ON public.automation_settings;
CREATE POLICY automation_settings_super_admin_write_policy ON public.automation_settings
  FOR ALL TO authenticated
  USING (public.is_super_admin())
  WITH CHECK (public.is_super_admin());

DROP POLICY IF EXISTS automation_jobs_staff_read_policy ON public.automation_jobs;
CREATE POLICY automation_jobs_staff_read_policy ON public.automation_jobs
  FOR SELECT TO authenticated
  USING (
    public.is_super_admin()
    OR public.has_staff_role(ARRAY['admin', 'manager', 'counter', 'cashier'])
  );

DROP POLICY IF EXISTS automation_jobs_admin_write_policy ON public.automation_jobs;
CREATE POLICY automation_jobs_admin_write_policy ON public.automation_jobs
  FOR ALL TO authenticated
  USING (public.is_super_admin())
  WITH CHECK (public.is_super_admin());

DROP POLICY IF EXISTS automation_logs_staff_read_policy ON public.automation_logs;
CREATE POLICY automation_logs_staff_read_policy ON public.automation_logs
  FOR SELECT TO authenticated
  USING (
    public.is_super_admin()
    OR public.has_staff_role(ARRAY['admin', 'manager', 'counter', 'cashier'])
  );

DROP POLICY IF EXISTS automation_logs_staff_insert_policy ON public.automation_logs;
CREATE POLICY automation_logs_staff_insert_policy ON public.automation_logs
  FOR INSERT TO authenticated
  WITH CHECK (
    public.is_super_admin()
    OR public.has_staff_role(ARRAY['admin', 'manager', 'counter'])
  );

-- -----------------------------------------------------------------------------
-- 7. Realtime publication registration for new automation tables
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  tbl text;
  realtime_tables text[] := ARRAY[
    'rider_availability',
    'automation_settings',
    'automation_jobs',
    'automation_logs'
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
