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
