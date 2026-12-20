-- ============================================================================
-- DERA SHANWARI SUPER APP — SUPABASE MIGRATION 002: RLS & SECURITY POLICIES
-- Target Project: https://ljxazpzltfnowsrhdgwe.supabase.co
-- Authorized Super Admin: derashanwariresturantfastfood@gmail.com
-- Run Order: 2 of 4 (Idempotent — safe to re-run)
-- ============================================================================

-- ============================================================================
-- 1. SECURITY HELPER FUNCTIONS (SECURITY DEFINER, search_path pinned)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.current_user_email()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT lower(coalesce(auth.jwt() ->> 'email', ''));
$$;

CREATE OR REPLACE FUNCTION public.is_super_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT auth.uid() IS NOT NULL
    AND public.current_user_email() = 'derashanwariresturantfastfood@gmail.com';
$$;

CREATE OR REPLACE FUNCTION public.is_active_staff()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.is_super_admin()
    OR EXISTS (
      SELECT 1
      FROM public.staff_access sa
      WHERE sa.active = true
        AND sa.status = 'active'
        AND (
          (auth.uid() IS NOT NULL AND sa.user_id = auth.uid())
          OR (public.current_user_email() <> '' AND lower(sa.email) = public.current_user_email())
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
    OR EXISTS (
      SELECT 1
      FROM public.staff_access sa
      WHERE sa.active = true
        AND sa.status = 'active'
        AND (
          (auth.uid() IS NOT NULL AND sa.user_id = auth.uid())
          OR (public.current_user_email() <> '' AND lower(sa.email) = public.current_user_email())
        )
        AND (
          sa.role = ANY(allowed_roles)
          OR sa.roles && allowed_roles
        )
    );
$$;

CREATE OR REPLACE FUNCTION public.has_staff_permission(perm_key text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.is_super_admin()
    OR EXISTS (
      SELECT 1
      FROM public.staff_access sa
      WHERE sa.active = true
        AND sa.status = 'active'
        AND (
          (auth.uid() IS NOT NULL AND sa.user_id = auth.uid())
          OR (public.current_user_email() <> '' AND lower(sa.email) = public.current_user_email())
        )
        AND (
          sa.role IN ('owner', 'manager')
          OR 'owner' = ANY(sa.roles)
          OR 'manager' = ANY(sa.roles)
          OR coalesce((sa.permissions ->> perm_key)::boolean, false) = true
          OR (perm_key = 'manageOffers' AND sa.can_manage_offers = true)
          OR (perm_key = 'releaseTables' AND sa.can_release_tables = true)
          -- Default counter/cashier/kitchen role permissions unless explicitly revoked (false)
          OR (
            (sa.role IN ('counter', 'cashier', 'kitchen') OR sa.roles && ARRAY['counter', 'cashier', 'kitchen']::text[])
            AND perm_key IN ('readOrders', 'acceptOrders', 'updateOrderStatus', 'updateOrderInfo', 'kitchenAccess', 'printReceipts')
            AND coalesce((sa.permissions ->> perm_key)::boolean, true) = true
          )
          OR (
            (sa.role IN ('counter', 'cashier') OR sa.roles && ARRAY['counter', 'cashier']::text[])
            AND perm_key IN ('managePos', 'manageTables', 'releaseTables', 'assignRiders', 'confirmCod')
            AND coalesce((sa.permissions ->> perm_key)::boolean, true) = true
          )
          OR (
            (sa.role = 'waiter' OR 'waiter' = ANY(sa.roles))
            AND perm_key IN ('readOrders', 'updateOrderInfo', 'printReceipts', 'manageTables')
            AND coalesce((sa.permissions ->> perm_key)::boolean, true) = true
          )
        )
    );
$$;

CREATE OR REPLACE FUNCTION public.is_assigned_rider_for_order(target_order_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT auth.uid() IS NOT NULL
    AND EXISTS (
      SELECT 1
      FROM public.riders r
      JOIN public.rider_assignments ra ON ra.rider_id = r.id
      WHERE ra.order_id = target_order_id
        AND r.status = 'approved'
        AND (
          r.user_id = auth.uid()
          OR (public.current_user_email() <> '' AND lower(coalesce(r.email, '')) = public.current_user_email())
        )
    );
$$;

-- ============================================================================
-- 2. AUTH USER SYNC & ANTI-PRIVILEGE-ESCALATION TRIGGERS
-- ============================================================================

CREATE OR REPLACE FUNCTION public.handle_new_auth_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_email text := lower(coalesce(NEW.email, ''));
  v_name text := coalesce(NEW.raw_user_meta_data ->> 'full_name', NEW.raw_user_meta_data ->> 'name', split_part(v_email, '@', 1));
  v_avatar text := NEW.raw_user_meta_data ->> 'avatar_url';
  v_role text := 'customer';
BEGIN
  IF v_email = 'derashanwariresturantfastfood@gmail.com' THEN
    v_role := 'owner';
  ELSE
    SELECT sa.role INTO v_role
    FROM public.staff_access sa
    WHERE lower(sa.email) = v_email AND sa.active = true AND sa.status = 'active'
    LIMIT 1;
    IF v_role IS NULL THEN
      v_role := 'customer';
    END IF;
  END IF;

  INSERT INTO public.profiles (id, email, full_name, avatar_url, primary_role, is_active, last_login_at)
  VALUES (NEW.id, v_email, v_name, v_avatar, v_role, true, now())
  ON CONFLICT (id) DO UPDATE SET
    email = EXCLUDED.email,
    full_name = CASE WHEN EXCLUDED.full_name <> '' THEN EXCLUDED.full_name ELSE public.profiles.full_name END,
    avatar_url = coalesce(EXCLUDED.avatar_url, public.profiles.avatar_url),
    primary_role = CASE WHEN v_email = 'derashanwariresturantfastfood@gmail.com' THEN 'owner' ELSE public.profiles.primary_role END,
    last_login_at = now(),
    updated_at = now();

  -- Automatically bind auth.users.id onto matching pre-authorized staff_access, waiters, and riders rows
  UPDATE public.staff_access
  SET user_id = NEW.id,
      photo_url = coalesce(v_avatar, photo_url),
      last_login_at = now(),
      updated_at = now()
  WHERE lower(email) = v_email;

  UPDATE public.waiters
  SET user_id = NEW.id,
      photo_url = coalesce(v_avatar, photo_url),
      last_seen_at = now(),
      updated_at = now()
  WHERE lower(coalesce(email, '')) = v_email;

  UPDATE public.riders
  SET user_id = NEW.id,
      photo_url = coalesce(v_avatar, photo_url),
      last_seen_at = now(),
      updated_at = now()
  WHERE lower(coalesce(email, '')) = v_email;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_auth_user();

CREATE OR REPLACE FUNCTION public.prevent_staff_self_escalation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  -- Service-role / postgres migration bypass when auth.uid() is NULL
  IF auth.uid() IS NULL THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  IF NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'Forbidden: only the authorized Super Admin can modify staff_access records.';
  END IF;

  -- Protect the immutable owner record from accidental revocation/deletion
  IF TG_OP = 'DELETE' AND lower(OLD.email) = 'derashanwariresturantfastfood@gmail.com' THEN
    RAISE EXCEPTION 'Forbidden: cannot delete the primary owner access record.';
  END IF;

  IF TG_OP = 'UPDATE' AND lower(OLD.email) = 'derashanwariresturantfastfood@gmail.com' THEN
    IF NEW.active = false OR NEW.status <> 'active' OR NEW.role <> 'owner' THEN
      RAISE EXCEPTION 'Forbidden: cannot revoke or demote the primary owner access record.';
    END IF;
  END IF;

  RETURN COALESCE(NEW, OLD);
END;
$$;

DROP TRIGGER IF EXISTS trg_prevent_staff_self_escalation ON public.staff_access;
CREATE TRIGGER trg_prevent_staff_self_escalation
  BEFORE INSERT OR UPDATE OR DELETE ON public.staff_access
  FOR EACH ROW EXECUTE FUNCTION public.prevent_staff_self_escalation();

CREATE OR REPLACE FUNCTION public.prevent_profile_role_escalation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;

  IF NOT public.is_super_admin() THEN
    IF NEW.primary_role IS DISTINCT FROM OLD.primary_role THEN
      RAISE EXCEPTION 'Forbidden: users cannot change their own primary_role.';
    END IF;
    IF NEW.is_active IS DISTINCT FROM OLD.is_active THEN
      RAISE EXCEPTION 'Forbidden: users cannot change their own is_active flag.';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_prevent_profile_role_escalation ON public.profiles;
CREATE TRIGGER trg_prevent_profile_role_escalation
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.prevent_profile_role_escalation();

-- ============================================================================
-- 3. ENABLE ROW LEVEL SECURITY ON EVERY SINGLE TABLE
-- ============================================================================

DO $$
DECLARE
  tbl text;
  all_tables text[] := ARRAY[
    'profiles', 'staff_access', 'permission_audit_logs', 'staff_members',
    'staff_attendance', 'restaurant_settings', 'printer_settings', 'floors',
    'dining_tables', 'table_sessions', 'menu_categories', 'menu_items',
    'daily_offers', 'menu_image_reviews', 'customers', 'waiters', 'riders',
    'orders', 'order_items', 'order_history', 'public_order_tracking',
    'held_sales', 'payments', 'khata_accounts', 'khata_transactions',
    'cash_sessions', 'expenses', 'rider_assignments', 'rider_sos',
    'rider_devices', 'suppliers', 'inventory_items', 'stock_movements',
    'notifications', 'print_jobs', 'reviews', 'audit_logs', 'security_alerts',
    'device_sync_state', 'offline_sync_queue', 'backup_logs', 'ai_action_logs'
  ];
BEGIN
  FOREACH tbl IN ARRAY all_tables LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY;', tbl);
  END LOOP;
END $$;

-- ============================================================================
-- 4. TABLE-BY-TABLE LEAST-PRIVILEGE RLS POLICIES
-- ============================================================================

-- ---- profiles ----
DROP POLICY IF EXISTS profiles_select_own_or_admin ON public.profiles;
CREATE POLICY profiles_select_own_or_admin ON public.profiles
  FOR SELECT TO authenticated
  USING (id = auth.uid() OR public.is_super_admin() OR public.has_staff_role(ARRAY['manager']));

DROP POLICY IF EXISTS profiles_update_own_safe ON public.profiles;
CREATE POLICY profiles_update_own_safe ON public.profiles
  FOR UPDATE TO authenticated
  USING (id = auth.uid() OR public.is_super_admin())
  WITH CHECK (id = auth.uid() OR public.is_super_admin());

-- ---- staff_access ----
DROP POLICY IF EXISTS staff_access_select_self_or_admin ON public.staff_access;
CREATE POLICY staff_access_select_self_or_admin ON public.staff_access
  FOR SELECT TO authenticated
  USING (
    public.is_super_admin()
    OR user_id = auth.uid()
    OR (public.current_user_email() <> '' AND lower(email) = public.current_user_email())
  );

DROP POLICY IF EXISTS staff_access_admin_manage ON public.staff_access;
CREATE POLICY staff_access_admin_manage ON public.staff_access
  FOR ALL TO authenticated
  USING (public.is_super_admin())
  WITH CHECK (public.is_super_admin());

-- ---- permission_audit_logs ----
DROP POLICY IF EXISTS perm_audit_admin_all ON public.permission_audit_logs;
CREATE POLICY perm_audit_admin_all ON public.permission_audit_logs
  FOR ALL TO authenticated
  USING (public.is_super_admin())
  WITH CHECK (public.is_super_admin());

-- ---- staff_members & staff_attendance ----
DROP POLICY IF EXISTS staff_members_admin_manage ON public.staff_members;
CREATE POLICY staff_members_admin_manage ON public.staff_members
  FOR ALL TO authenticated
  USING (public.is_super_admin() OR public.has_staff_role(ARRAY['manager']))
  WITH CHECK (public.is_super_admin() OR public.has_staff_role(ARRAY['manager']));

DROP POLICY IF EXISTS staff_attendance_admin_manage ON public.staff_attendance;
CREATE POLICY staff_attendance_admin_manage ON public.staff_attendance
  FOR ALL TO authenticated
  USING (public.is_super_admin() OR public.has_staff_role(ARRAY['manager']))
  WITH CHECK (public.is_super_admin() OR public.has_staff_role(ARRAY['manager']));

-- ---- restaurant_settings (Public readable menu/contact fields; Admin write) ----
DROP POLICY IF EXISTS restaurant_settings_public_read ON public.restaurant_settings;
CREATE POLICY restaurant_settings_public_read ON public.restaurant_settings
  FOR SELECT TO anon, authenticated
  USING (true);

DROP POLICY IF EXISTS restaurant_settings_admin_write ON public.restaurant_settings;
CREATE POLICY restaurant_settings_admin_write ON public.restaurant_settings
  FOR ALL TO authenticated
  USING (public.is_super_admin())
  WITH CHECK (public.is_super_admin());

-- ---- printer_settings ----
DROP POLICY IF EXISTS printer_settings_staff_read ON public.printer_settings;
CREATE POLICY printer_settings_staff_read ON public.printer_settings
  FOR SELECT TO authenticated
  USING (public.is_active_staff());

DROP POLICY IF EXISTS printer_settings_admin_counter_write ON public.printer_settings;
CREATE POLICY printer_settings_admin_counter_write ON public.printer_settings
  FOR ALL TO authenticated
  USING (public.is_super_admin() OR public.has_staff_role(ARRAY['manager', 'counter', 'cashier']))
  WITH CHECK (public.is_super_admin() OR public.has_staff_role(ARRAY['manager', 'counter', 'cashier']));

-- ---- floors & dining_tables & table_sessions ----
DROP POLICY IF EXISTS floors_public_read ON public.floors;
CREATE POLICY floors_public_read ON public.floors
  FOR SELECT TO anon, authenticated
  USING (true);

DROP POLICY IF EXISTS floors_admin_write ON public.floors;
CREATE POLICY floors_admin_write ON public.floors
  FOR ALL TO authenticated
  USING (public.is_super_admin() OR public.has_staff_role(ARRAY['manager']))
  WITH CHECK (public.is_super_admin() OR public.has_staff_role(ARRAY['manager']));

DROP POLICY IF EXISTS dining_tables_public_read ON public.dining_tables;
CREATE POLICY dining_tables_public_read ON public.dining_tables
  FOR SELECT TO anon, authenticated
  USING (true);

DROP POLICY IF EXISTS dining_tables_staff_write ON public.dining_tables;
CREATE POLICY dining_tables_staff_write ON public.dining_tables
  FOR UPDATE TO authenticated
  USING (public.has_staff_permission('manageTables'))
  WITH CHECK (public.has_staff_permission('manageTables'));

DROP POLICY IF EXISTS dining_tables_admin_insert_delete ON public.dining_tables;
CREATE POLICY dining_tables_admin_insert_delete ON public.dining_tables
  FOR ALL TO authenticated
  USING (public.is_super_admin() OR public.has_staff_role(ARRAY['manager']))
  WITH CHECK (public.is_super_admin() OR public.has_staff_role(ARRAY['manager']));

DROP POLICY IF EXISTS table_sessions_staff_access ON public.table_sessions;
CREATE POLICY table_sessions_staff_access ON public.table_sessions
  FOR ALL TO authenticated
  USING (public.has_staff_permission('manageTables') OR public.is_active_staff())
  WITH CHECK (public.has_staff_permission('manageTables'));

-- ---- menu_categories, menu_items, daily_offers, menu_image_reviews ----
DROP POLICY IF EXISTS menu_categories_public_read ON public.menu_categories;
CREATE POLICY menu_categories_public_read ON public.menu_categories
  FOR SELECT TO anon, authenticated
  USING (true);

DROP POLICY IF EXISTS menu_categories_admin_write ON public.menu_categories;
CREATE POLICY menu_categories_admin_write ON public.menu_categories
  FOR ALL TO authenticated
  USING (public.is_super_admin() OR public.has_staff_role(ARRAY['manager']))
  WITH CHECK (public.is_super_admin() OR public.has_staff_role(ARRAY['manager']));

DROP POLICY IF EXISTS menu_items_public_read ON public.menu_items;
CREATE POLICY menu_items_public_read ON public.menu_items
  FOR SELECT TO anon, authenticated
  USING (true);

DROP POLICY IF EXISTS menu_items_admin_write ON public.menu_items;
CREATE POLICY menu_items_admin_write ON public.menu_items
  FOR ALL TO authenticated
  USING (public.is_super_admin() OR public.has_staff_role(ARRAY['manager']))
  WITH CHECK (public.is_super_admin() OR public.has_staff_role(ARRAY['manager']));

DROP POLICY IF EXISTS daily_offers_public_read ON public.daily_offers;
CREATE POLICY daily_offers_public_read ON public.daily_offers
  FOR SELECT TO anon, authenticated
  USING (published = true OR public.is_active_staff());

DROP POLICY IF EXISTS daily_offers_manage ON public.daily_offers;
CREATE POLICY daily_offers_manage ON public.daily_offers
  FOR ALL TO authenticated
  USING (public.has_staff_permission('manageOffers'))
  WITH CHECK (public.has_staff_permission('manageOffers'));

DROP POLICY IF EXISTS menu_image_reviews_admin ON public.menu_image_reviews;
CREATE POLICY menu_image_reviews_admin ON public.menu_image_reviews
  FOR ALL TO authenticated
  USING (public.is_super_admin() OR public.has_staff_role(ARRAY['manager']))
  WITH CHECK (public.is_super_admin() OR public.has_staff_role(ARRAY['manager']));

-- ---- customers ----
DROP POLICY IF EXISTS customers_staff_read_write ON public.customers;
CREATE POLICY customers_staff_read_write ON public.customers
  FOR ALL TO authenticated
  USING (
    public.has_staff_role(ARRAY['owner', 'manager', 'counter', 'cashier', 'waiter', 'accountant'])
    OR auth_user_id = auth.uid()
  )
  WITH CHECK (
    public.has_staff_role(ARRAY['owner', 'manager', 'counter', 'cashier', 'waiter'])
    OR auth_user_id = auth.uid()
  );

-- ---- waiters & riders ----
DROP POLICY IF EXISTS waiters_read ON public.waiters;
CREATE POLICY waiters_read ON public.waiters
  FOR SELECT TO authenticated
  USING (
    public.is_active_staff()
    OR user_id = auth.uid()
    OR (public.current_user_email() <> '' AND lower(coalesce(email, '')) = public.current_user_email())
  );

DROP POLICY IF EXISTS waiters_admin_manage ON public.waiters;
CREATE POLICY waiters_admin_manage ON public.waiters
  FOR ALL TO authenticated
  USING (public.is_super_admin() OR public.has_staff_role(ARRAY['manager']))
  WITH CHECK (public.is_super_admin() OR public.has_staff_role(ARRAY['manager']));

DROP POLICY IF EXISTS riders_read ON public.riders;
CREATE POLICY riders_read ON public.riders
  FOR SELECT TO authenticated
  USING (
    public.is_active_staff()
    OR user_id = auth.uid()
    OR (public.current_user_email() <> '' AND lower(coalesce(email, '')) = public.current_user_email())
  );

DROP POLICY IF EXISTS riders_self_presence_update ON public.riders;
CREATE POLICY riders_self_presence_update ON public.riders
  FOR UPDATE TO authenticated
  USING (
    public.is_super_admin()
    OR public.has_staff_role(ARRAY['manager', 'counter', 'cashier'])
    OR user_id = auth.uid()
    OR (public.current_user_email() <> '' AND lower(coalesce(email, '')) = public.current_user_email())
  )
  WITH CHECK (
    public.is_super_admin()
    OR public.has_staff_role(ARRAY['manager', 'counter', 'cashier'])
    OR user_id = auth.uid()
    OR (public.current_user_email() <> '' AND lower(coalesce(email, '')) = public.current_user_email())
  );

DROP POLICY IF EXISTS riders_admin_insert_delete ON public.riders;
CREATE POLICY riders_admin_insert_delete ON public.riders
  FOR INSERT TO authenticated
  WITH CHECK (public.is_super_admin() OR public.has_staff_role(ARRAY['manager']));

DROP POLICY IF EXISTS riders_admin_delete ON public.riders;
CREATE POLICY riders_admin_delete ON public.riders
  FOR DELETE TO authenticated
  USING (public.is_super_admin());

-- ---- orders, order_items, order_history, public_order_tracking, held_sales ----
DROP POLICY IF EXISTS orders_select_policy ON public.orders;
CREATE POLICY orders_select_policy ON public.orders
  FOR SELECT TO authenticated
  USING (
    public.has_staff_permission('readOrders')
    OR public.is_assigned_rider_for_order(id)
    OR customer_uid = auth.uid()
  );

DROP POLICY IF EXISTS orders_insert_staff_or_customer ON public.orders;
CREATE POLICY orders_insert_staff_or_customer ON public.orders
  FOR INSERT TO anon, authenticated
  WITH CHECK (
    public.has_staff_permission('managePos')
    OR public.has_staff_permission('manageTables')
    OR (channel = 'customer_web' AND status = 'pending')
  );

DROP POLICY IF EXISTS orders_update_policy ON public.orders;
CREATE POLICY orders_update_policy ON public.orders
  FOR UPDATE TO authenticated
  USING (
    public.has_staff_permission('acceptOrders')
    OR public.has_staff_permission('updateOrderStatus')
    OR public.has_staff_permission('updateOrderInfo')
    OR public.has_staff_permission('assignRiders')
    OR public.has_staff_permission('confirmCod')
    OR public.is_assigned_rider_for_order(id)
  )
  WITH CHECK (
    public.has_staff_permission('acceptOrders')
    OR public.has_staff_permission('updateOrderStatus')
    OR public.has_staff_permission('updateOrderInfo')
    OR public.has_staff_permission('assignRiders')
    OR public.has_staff_permission('confirmCod')
    OR public.is_assigned_rider_for_order(id)
  );

DROP POLICY IF EXISTS orders_delete_super_admin_only ON public.orders;
CREATE POLICY orders_delete_super_admin_only ON public.orders
  FOR DELETE TO authenticated
  USING (public.is_super_admin());

DROP POLICY IF EXISTS order_items_select ON public.order_items;
CREATE POLICY order_items_select ON public.order_items
  FOR SELECT TO authenticated
  USING (
    public.has_staff_permission('readOrders')
    OR public.is_assigned_rider_for_order(order_id)
    OR EXISTS (SELECT 1 FROM public.orders o WHERE o.id = order_id AND o.customer_uid = auth.uid())
  );

DROP POLICY IF EXISTS order_items_insert ON public.order_items;
CREATE POLICY order_items_insert ON public.order_items
  FOR INSERT TO anon, authenticated
  WITH CHECK (
    public.has_staff_permission('managePos')
    OR public.has_staff_permission('manageTables')
    OR public.has_staff_permission('updateOrderInfo')
    OR EXISTS (SELECT 1 FROM public.orders o WHERE o.id = order_id AND o.channel = 'customer_web')
  );

DROP POLICY IF EXISTS order_items_update_delete ON public.order_items;
CREATE POLICY order_items_update_delete ON public.order_items
  FOR ALL TO authenticated
  USING (public.has_staff_permission('updateOrderInfo') OR public.is_super_admin())
  WITH CHECK (public.has_staff_permission('updateOrderInfo') OR public.is_super_admin());

DROP POLICY IF EXISTS order_history_select ON public.order_history;
CREATE POLICY order_history_select ON public.order_history
  FOR SELECT TO authenticated
  USING (public.is_active_staff() OR public.is_assigned_rider_for_order(order_id));

DROP POLICY IF EXISTS order_history_insert ON public.order_history;
CREATE POLICY order_history_insert ON public.order_history
  FOR INSERT TO authenticated
  WITH CHECK (public.is_active_staff() OR public.is_assigned_rider_for_order(order_id));

DROP POLICY IF EXISTS public_order_tracking_read ON public.public_order_tracking;
CREATE POLICY public_order_tracking_read ON public.public_order_tracking
  FOR SELECT TO anon, authenticated
  USING (true);

DROP POLICY IF EXISTS public_order_tracking_write ON public.public_order_tracking;
CREATE POLICY public_order_tracking_write ON public.public_order_tracking
  FOR ALL TO authenticated
  USING (public.is_active_staff() OR public.is_assigned_rider_for_order(order_id))
  WITH CHECK (public.is_active_staff() OR public.is_assigned_rider_for_order(order_id));

DROP POLICY IF EXISTS held_sales_staff ON public.held_sales;
CREATE POLICY held_sales_staff ON public.held_sales
  FOR ALL TO authenticated
  USING (public.has_staff_permission('managePos'))
  WITH CHECK (public.has_staff_permission('managePos'));

-- ---- payments, khata_accounts, khata_transactions, cash_sessions, expenses ----
DROP POLICY IF EXISTS payments_select ON public.payments;
CREATE POLICY payments_select ON public.payments
  FOR SELECT TO authenticated
  USING (public.has_staff_role(ARRAY['owner', 'manager', 'counter', 'cashier', 'accountant']));

DROP POLICY IF EXISTS payments_insert ON public.payments;
CREATE POLICY payments_insert ON public.payments
  FOR INSERT TO authenticated
  WITH CHECK (
    public.has_staff_permission('managePos')
    OR public.has_staff_permission('confirmCod')
    OR public.is_assigned_rider_for_order(order_id)
  );

DROP POLICY IF EXISTS payments_admin_update_delete ON public.payments;
CREATE POLICY payments_admin_update_delete ON public.payments
  FOR UPDATE TO authenticated
  USING (public.is_super_admin() OR public.has_staff_permission('confirmCod'))
  WITH CHECK (public.is_super_admin() OR public.has_staff_permission('confirmCod'));

DROP POLICY IF EXISTS khata_accounts_staff ON public.khata_accounts;
CREATE POLICY khata_accounts_staff ON public.khata_accounts
  FOR ALL TO authenticated
  USING (public.has_staff_role(ARRAY['owner', 'manager', 'counter', 'cashier', 'accountant']))
  WITH CHECK (public.has_staff_role(ARRAY['owner', 'manager', 'counter', 'cashier']));

DROP POLICY IF EXISTS khata_transactions_staff ON public.khata_transactions;
CREATE POLICY khata_transactions_staff ON public.khata_transactions
  FOR SELECT TO authenticated
  USING (public.has_staff_role(ARRAY['owner', 'manager', 'counter', 'cashier', 'accountant']));

DROP POLICY IF EXISTS khata_transactions_insert ON public.khata_transactions;
CREATE POLICY khata_transactions_insert ON public.khata_transactions
  FOR INSERT TO authenticated
  WITH CHECK (public.has_staff_role(ARRAY['owner', 'manager', 'counter', 'cashier']));

DROP POLICY IF EXISTS cash_sessions_staff ON public.cash_sessions;
CREATE POLICY cash_sessions_staff ON public.cash_sessions
  FOR ALL TO authenticated
  USING (public.has_staff_role(ARRAY['owner', 'manager', 'counter', 'cashier', 'accountant']))
  WITH CHECK (public.has_staff_role(ARRAY['owner', 'manager', 'counter', 'cashier']));

DROP POLICY IF EXISTS expenses_staff ON public.expenses;
CREATE POLICY expenses_staff ON public.expenses
  FOR ALL TO authenticated
  USING (public.has_staff_role(ARRAY['owner', 'manager', 'counter', 'cashier', 'accountant']))
  WITH CHECK (public.has_staff_role(ARRAY['owner', 'manager', 'counter', 'cashier']));

-- ---- rider_assignments, rider_sos, rider_devices ----
DROP POLICY IF EXISTS rider_assignments_select ON public.rider_assignments;
CREATE POLICY rider_assignments_select ON public.rider_assignments
  FOR SELECT TO authenticated
  USING (
    public.has_staff_permission('readOrders')
    OR public.has_staff_permission('assignRiders')
    OR EXISTS (
      SELECT 1 FROM public.riders r
      WHERE r.id = rider_id
        AND (r.user_id = auth.uid() OR lower(coalesce(r.email, '')) = public.current_user_email())
    )
  );

DROP POLICY IF EXISTS rider_assignments_insert ON public.rider_assignments;
CREATE POLICY rider_assignments_insert ON public.rider_assignments
  FOR INSERT TO authenticated
  WITH CHECK (public.has_staff_permission('assignRiders'));

DROP POLICY IF EXISTS rider_assignments_update ON public.rider_assignments;
CREATE POLICY rider_assignments_update ON public.rider_assignments
  FOR UPDATE TO authenticated
  USING (
    public.has_staff_permission('assignRiders')
    OR public.has_staff_permission('confirmCod')
    OR EXISTS (
      SELECT 1 FROM public.riders r
      WHERE r.id = rider_id AND r.status = 'approved'
        AND (r.user_id = auth.uid() OR lower(coalesce(r.email, '')) = public.current_user_email())
    )
  )
  WITH CHECK (
    public.has_staff_permission('assignRiders')
    OR public.has_staff_permission('confirmCod')
    OR EXISTS (
      SELECT 1 FROM public.riders r
      WHERE r.id = rider_id AND r.status = 'approved'
        AND (r.user_id = auth.uid() OR lower(coalesce(r.email, '')) = public.current_user_email())
    )
  );

DROP POLICY IF EXISTS rider_sos_access ON public.rider_sos;
CREATE POLICY rider_sos_access ON public.rider_sos
  FOR ALL TO authenticated
  USING (public.is_active_staff())
  WITH CHECK (public.is_active_staff());

DROP POLICY IF EXISTS rider_devices_access ON public.rider_devices;
CREATE POLICY rider_devices_access ON public.rider_devices
  FOR ALL TO authenticated
  USING (
    public.is_super_admin()
    OR lower(coalesce(rider_email, '')) = public.current_user_email()
  )
  WITH CHECK (
    public.is_super_admin()
    OR lower(coalesce(rider_email, '')) = public.current_user_email()
  );

-- ---- suppliers, inventory_items, stock_movements ----
DROP POLICY IF EXISTS suppliers_staff ON public.suppliers;
CREATE POLICY suppliers_staff ON public.suppliers
  FOR ALL TO authenticated
  USING (public.has_staff_role(ARRAY['owner', 'manager', 'accountant']))
  WITH CHECK (public.has_staff_role(ARRAY['owner', 'manager']));

DROP POLICY IF EXISTS inventory_items_staff ON public.inventory_items;
CREATE POLICY inventory_items_staff ON public.inventory_items
  FOR ALL TO authenticated
  USING (public.has_staff_role(ARRAY['owner', 'manager', 'counter', 'kitchen', 'accountant']))
  WITH CHECK (public.has_staff_role(ARRAY['owner', 'manager', 'counter']));

DROP POLICY IF EXISTS stock_movements_staff ON public.stock_movements;
CREATE POLICY stock_movements_staff ON public.stock_movements
  FOR SELECT TO authenticated
  USING (public.has_staff_role(ARRAY['owner', 'manager', 'counter', 'kitchen', 'accountant']));

DROP POLICY IF EXISTS stock_movements_insert ON public.stock_movements;
CREATE POLICY stock_movements_insert ON public.stock_movements
  FOR INSERT TO authenticated
  WITH CHECK (public.has_staff_role(ARRAY['owner', 'manager', 'counter']));

-- ---- notifications, print_jobs, reviews, logs, device_sync, offline_sync_queue ----
DROP POLICY IF EXISTS notifications_staff ON public.notifications;
CREATE POLICY notifications_staff ON public.notifications
  FOR ALL TO authenticated
  USING (public.is_active_staff())
  WITH CHECK (public.is_active_staff());

DROP POLICY IF EXISTS print_jobs_staff ON public.print_jobs;
CREATE POLICY print_jobs_staff ON public.print_jobs
  FOR ALL TO authenticated
  USING (public.has_staff_permission('printReceipts') OR public.is_active_staff())
  WITH CHECK (public.has_staff_permission('printReceipts'));

DROP POLICY IF EXISTS reviews_public_read ON public.reviews;
CREATE POLICY reviews_public_read ON public.reviews
  FOR SELECT TO anon, authenticated
  USING (true);

DROP POLICY IF EXISTS reviews_insert ON public.reviews;
CREATE POLICY reviews_insert ON public.reviews
  FOR INSERT TO anon, authenticated
  WITH CHECK (item_rating BETWEEN 1 AND 5);

DROP POLICY IF EXISTS reviews_admin_delete ON public.reviews;
CREATE POLICY reviews_admin_delete ON public.reviews
  FOR DELETE TO authenticated
  USING (public.is_super_admin());

DROP POLICY IF EXISTS audit_logs_read ON public.audit_logs;
CREATE POLICY audit_logs_read ON public.audit_logs
  FOR SELECT TO authenticated
  USING (public.is_super_admin() OR public.has_staff_role(ARRAY['manager', 'accountant']));

DROP POLICY IF EXISTS audit_logs_insert ON public.audit_logs;
CREATE POLICY audit_logs_insert ON public.audit_logs
  FOR INSERT TO authenticated
  WITH CHECK (public.is_active_staff());

DROP POLICY IF EXISTS security_alerts_admin ON public.security_alerts;
CREATE POLICY security_alerts_admin ON public.security_alerts
  FOR ALL TO authenticated
  USING (public.is_super_admin())
  WITH CHECK (public.is_super_admin());

DROP POLICY IF EXISTS device_sync_state_staff ON public.device_sync_state;
CREATE POLICY device_sync_state_staff ON public.device_sync_state
  FOR ALL TO authenticated
  USING (public.is_active_staff())
  WITH CHECK (public.is_active_staff());

DROP POLICY IF EXISTS offline_sync_queue_staff ON public.offline_sync_queue;
CREATE POLICY offline_sync_queue_staff ON public.offline_sync_queue
  FOR ALL TO authenticated
  USING (public.is_active_staff())
  WITH CHECK (public.is_active_staff());

DROP POLICY IF EXISTS backup_logs_admin ON public.backup_logs;
CREATE POLICY backup_logs_admin ON public.backup_logs
  FOR ALL TO authenticated
  USING (public.is_super_admin())
  WITH CHECK (public.is_super_admin());

DROP POLICY IF EXISTS ai_action_logs_staff ON public.ai_action_logs;
CREATE POLICY ai_action_logs_staff ON public.ai_action_logs
  FOR ALL TO authenticated
  USING (public.is_super_admin() OR public.has_staff_role(ARRAY['manager']))
  WITH CHECK (public.is_super_admin() OR public.has_staff_role(ARRAY['manager']));
