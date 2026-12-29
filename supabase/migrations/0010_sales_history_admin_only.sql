-- =============================================================================
-- Dera Shanwari Super App — Migration 0010: Sales History Admin-Only
-- Zahid sakht hukum (27 Dec 2026):
--   Counter app mein total sale function bilkul nahi. Complete ya table
--   clear order ka record sirf Admin. Counter, Waiter, Kitchen, Rider,
--   Manager, Cashier, Accountant se payment record, total sale aur purana
--   order hisaab backend permission (RLS) se band.
--   Counter sirf chal raha order, Waiter sirf apni table ka chal raha order,
--   Kitchen sirf chal raha ticket, Rider sirf apni delivery ka baqi COD.
--   Admin sab dekh aur audit kar sakay.
--
-- Backward-compatible: koi table, column ya data delete nahi hota. Sirf
-- SELECT policies sakht hoti hain. INSERT/UPDATE (settle, status, add item)
-- waisay hi rehtay hain taake chal raha kaam na rukay. History mehfooz hai,
-- sirf parhne ka haq Admin tak mehdood hai.
--
-- LIVE CHALANA: ye file sirf tayyar hai. Production par chalana Zahid ki
-- saaf haan ke baghair nahi. Pehle staging par har role se test karo:
-- counter/waiter/kitchen se completed order aur payments SELECT khali aaye,
-- admin se poora record aaye.
-- =============================================================================

-- Admin pehchan: super_admin hamesha, warna sirf 'admin' role.
-- Manager, cashier, accountant Admin nahi hain.
CREATE OR REPLACE FUNCTION public.is_admin_history()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.has_staff_role(ARRAY['admin']);
$$;

-- Chal raha order: completed, cancelled, delivered, rejected is mein nahi.
-- Purane uppercase aur naye lowercase status dono qabool hain.
CREATE OR REPLACE FUNCTION public.is_running_order_status(order_status text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT lower(COALESCE(order_status, '')) IN (
    'new', 'pending', 'accepted', 'preparing', 'ready', 'dispatched', 'on_the_way'
  );
$$;

CREATE OR REPLACE FUNCTION public.is_kitchen_ticket_status(order_status text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT lower(COALESCE(order_status, '')) IN (
    'new', 'pending', 'accepted', 'preparing', 'ready'
  );
$$;

-- Waiter ki apni table: order metadata serverName waiter ke profile naam se
-- mile. Order par waiterId column nahi hai, ye maujooda pehchan hai.
CREATE OR REPLACE FUNCTION public.waiter_owns_order(order_metadata jsonb)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.firebase_uid() IS NOT NULL
    AND NULLIF(btrim(COALESCE(order_metadata ->> 'serverName', '')), '') IS NOT NULL
    AND EXISTS (
      SELECT 1 FROM public.profiles pr
      WHERE pr.firebase_uid = public.firebase_uid()
        AND NULLIF(btrim(COALESCE(pr.display_name, '')), '') IS NOT NULL
        AND btrim(pr.display_name) = btrim(order_metadata ->> 'serverName')
    );
$$;

-- -----------------------------------------------------------------------------
-- orders: customer apna, Admin sab, baqi staff sirf chal raha
-- -----------------------------------------------------------------------------
DROP POLICY IF EXISTS orders_select_scoped ON public.orders;
CREATE POLICY orders_select_scoped ON public.orders
  FOR SELECT USING (
    (public.firebase_uid() IS NOT NULL AND customer_firebase_uid = public.firebase_uid())
    OR public.is_admin_history()
    OR (
      public.has_staff_role(ARRAY['manager', 'counter', 'cashier'])
      AND public.is_running_order_status(status)
    )
    OR (
      public.has_staff_role(ARRAY['kitchen'])
      AND public.is_kitchen_ticket_status(status)
    )
    OR (
      public.has_staff_role(ARRAY['waiter'])
      AND order_type = 'dine_in'
      AND public.is_running_order_status(status)
      AND public.waiter_owns_order(metadata)
    )
  );

-- -----------------------------------------------------------------------------
-- order_items: wahi bandish, completed order ke item bhi history hain
-- -----------------------------------------------------------------------------
DROP POLICY IF EXISTS order_items_select_scoped ON public.order_items;
CREATE POLICY order_items_select_scoped ON public.order_items
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM public.orders o
      WHERE o.id = order_items.order_id
        AND (
          (public.firebase_uid() IS NOT NULL AND o.customer_firebase_uid = public.firebase_uid())
          OR public.is_admin_history()
          OR (
            public.has_staff_role(ARRAY['manager', 'counter', 'cashier'])
            AND public.is_running_order_status(o.status)
          )
          OR (
            public.has_staff_role(ARRAY['kitchen'])
            AND public.is_kitchen_ticket_status(o.status)
          )
          OR (
            public.has_staff_role(ARRAY['waiter'])
            AND o.order_type = 'dine_in'
            AND public.is_running_order_status(o.status)
            AND public.waiter_owns_order(o.metadata)
          )
        )
    )
  );

-- -----------------------------------------------------------------------------
-- order_status_history: purani timeline sirf Admin, chal rahe order ki staff ko
-- -----------------------------------------------------------------------------
DROP POLICY IF EXISTS order_status_history_read ON public.order_status_history;
CREATE POLICY order_status_history_read ON public.order_status_history
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM public.orders o
      WHERE o.id = order_status_history.order_id
        AND (
          (public.firebase_uid() IS NOT NULL AND o.customer_firebase_uid = public.firebase_uid())
          OR public.is_admin_history()
          OR (
            public.has_staff_role(ARRAY['manager', 'counter', 'cashier', 'kitchen'])
            AND public.is_running_order_status(o.status)
          )
          OR (
            public.has_staff_role(ARRAY['waiter'])
            AND o.order_type = 'dine_in'
            AND public.is_running_order_status(o.status)
            AND public.waiter_owns_order(o.metadata)
          )
        )
    )
  );

-- -----------------------------------------------------------------------------
-- payments: payment record sirf Admin. Accountant aur financial_reports
-- permission bhi ab nahi, Zahid hukum sirf Admin hai.
-- Settle INSERT (counter paisa le kar likhe) waisa hi rehta hai, parhna band hai.
-- -----------------------------------------------------------------------------
DROP POLICY IF EXISTS payments_financial_select ON public.payments;
CREATE POLICY payments_financial_select ON public.payments
  FOR SELECT USING (public.is_admin_history());

-- -----------------------------------------------------------------------------
-- activity_logs: audit sirf Admin, manager bhi nahi
-- -----------------------------------------------------------------------------
DROP POLICY IF EXISTS activity_logs_admin_read ON public.activity_logs;
CREATE POLICY activity_logs_admin_read ON public.activity_logs
  FOR SELECT USING (public.is_admin_history());

-- -----------------------------------------------------------------------------
-- rider_assignments: Rider sirf apni baqi delivery (COD baqi wali),
-- Counter sirf chal rahi assignment, Waiter bilkul nahi, Admin sab.
-- Delivered assignment purana COD hisaab hai, sirf Admin.
-- -----------------------------------------------------------------------------
DROP POLICY IF EXISTS rider_assignments_select_scoped ON public.rider_assignments;
CREATE POLICY rider_assignments_select_scoped ON public.rider_assignments
  FOR SELECT USING (
    public.is_admin_history()
    OR (
      public.firebase_uid() IS NOT NULL
      AND rider_firebase_uid = public.firebase_uid()
      AND lower(COALESCE(status, '')) IN (
        'assigned', 'accepted', 'arrived_restaurant', 'picked_up', 'arrived_customer'
      )
    )
    OR (
      public.has_staff_role(ARRAY['manager', 'counter', 'cashier'])
      AND lower(COALESCE(status, '')) IN (
        'assigned', 'accepted', 'arrived_restaurant', 'picked_up', 'arrived_customer'
      )
    )
  );

-- -----------------------------------------------------------------------------
-- delivery_records: wahi bandish, delivered record sirf Admin
-- -----------------------------------------------------------------------------
DROP POLICY IF EXISTS delivery_records_select_scoped ON public.delivery_records;
CREATE POLICY delivery_records_select_scoped ON public.delivery_records
  FOR SELECT USING (
    public.is_admin_history()
    OR (
      public.firebase_uid() IS NOT NULL
      AND rider_firebase_uid = public.firebase_uid()
      AND lower(COALESCE(delivery_status, '')) IN (
        'assigned', 'accepted', 'picked_up', 'en_route', 'arrived'
      )
    )
    OR (
      public.has_staff_role(ARRAY['manager', 'counter', 'cashier'])
      AND lower(COALESCE(delivery_status, '')) IN (
        'assigned', 'accepted', 'picked_up', 'en_route', 'arrived'
      )
    )
  );

-- -----------------------------------------------------------------------------
-- print_jobs: printed bill payload purana hisaab hai, sirf Admin.
-- Chal raha job (queued/printing/failed) staff ko, likhna waisa hi.
-- -----------------------------------------------------------------------------
DROP POLICY IF EXISTS print_jobs_staff_rw ON public.print_jobs;
DROP POLICY IF EXISTS print_jobs_select_scoped ON public.print_jobs;
CREATE POLICY print_jobs_select_scoped ON public.print_jobs
  FOR SELECT USING (
    public.is_admin_history()
    OR (
      public.has_staff_role(ARRAY['manager', 'counter', 'cashier', 'waiter', 'kitchen'])
      AND lower(COALESCE(status, '')) IN ('queued', 'printing', 'failed')
    )
  );

DROP POLICY IF EXISTS print_jobs_insert_staff ON public.print_jobs;
CREATE POLICY print_jobs_insert_staff ON public.print_jobs
  FOR INSERT WITH CHECK (
    public.has_staff_role(ARRAY['admin', 'manager', 'counter', 'cashier', 'waiter', 'kitchen'])
  );

DROP POLICY IF EXISTS print_jobs_update_staff ON public.print_jobs;
CREATE POLICY print_jobs_update_staff ON public.print_jobs
  FOR UPDATE USING (
    public.has_staff_role(ARRAY['admin', 'manager', 'counter', 'cashier', 'waiter', 'kitchen'])
  )
  WITH CHECK (
    public.has_staff_role(ARRAY['admin', 'manager', 'counter', 'cashier', 'waiter', 'kitchen'])
  );

-- Helper functions par anon ka haq nahi
REVOKE ALL ON FUNCTION public.is_admin_history() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.waiter_owns_order(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_admin_history() TO authenticated;
GRANT EXECUTE ON FUNCTION public.waiter_owns_order(jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_running_order_status(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_kitchen_ticket_status(text) TO authenticated;
