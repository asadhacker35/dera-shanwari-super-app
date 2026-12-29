-- =============================================================================
-- Dera Shanwari Super App — Migration 0014: Security High 29 Dec 2026
-- Zahid hukum: security high kar do taake log access na kar saken.
--
-- YE FILE SIRF TAYYAR HAI. LIVE CHALANA NAHI.
-- Production par chalana Zahid ki saaf haan ke baghair nahi. Pehle staging
-- par har role se trick test karo: customer direct order, waiter paisa
-- badalna, counter completed order badalna, bill print job jali, admin role
-- wala total sale, unverified owner email.
-- Rollback: is file ke function/policy purani migration 0002/0010 wali
-- haalat par wapas lane ke liye wohi CREATE OR REPLACE dobara chalana hoga,
-- trigger DROP TRIGGER IF EXISTS orders_security_guard ON public.orders.
-- Koi table, column ya data delete nahi hota.
-- =============================================================================

-- Owner pehchan: verified email lazmi. Sirf email likh lene se Admin nahi.
-- staff_roles mein super_admin likha ho tab bhi owner email ke baghair nahi,
-- warna aik ghalat role entry poora Admin de deti hai.
CREATE OR REPLACE FUNCTION public.is_super_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(
    public.firebase_email() = 'derashanwariresturantfastfood@gmail.com'
    AND COALESCE(
      NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'email_verified',
      'false'
    ) = 'true',
    false
  );
$$;

-- Total sale / payment history sirf owner. 'admin' role wala doosra banda nahi.
CREATE OR REPLACE FUNCTION public.is_admin_history()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.is_super_admin();
$$;

-- Customer seedha Supabase order nahi banayega. Order sirf server catalog
-- price se banega. Staff POS order bhi total Rs 0 nahi hoga aur status
-- chal raha hoga, completed sale jali nahi banegi.
DROP POLICY IF EXISTS orders_insert_scoped ON public.orders;
CREATE POLICY orders_insert_scoped ON public.orders
  FOR INSERT WITH CHECK (
    public.is_super_admin()
    OR (
      public.has_staff_role(ARRAY['manager', 'counter', 'cashier'])
      AND public.is_running_order_status(status)
      AND COALESCE(total_pkr, 0) > 0
      AND COALESCE(discount_pkr, 0) <= COALESCE(subtotal_pkr, 0)
    )
  );

-- Waiter sirf apni table ka chal raha dine-in order, kitchen sirf ticket
-- status wala chal raha order. Completed/cancelled/delivered par staff
-- update band, woh sirf owner ka record hai.
DROP POLICY IF EXISTS orders_update_staff ON public.orders;
CREATE POLICY orders_update_staff ON public.orders
  FOR UPDATE USING (
    public.is_super_admin()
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
  )
  WITH CHECK (
    public.is_super_admin()
    OR (
      public.has_staff_role(ARRAY['manager', 'counter', 'cashier'])
      AND COALESCE(total_pkr, 0) > 0
      AND COALESCE(discount_pkr, 0) <= COALESCE(subtotal_pkr, 0)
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

-- RLS column nahi rok sakti, is liye trigger: service role aur owner ke
-- ilawa koi terminal order, paisa hisaab aur pehchan field nahi badlega.
CREATE OR REPLACE FUNCTION public.guard_order_update_security()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  jwt_role text := COALESCE(
    NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role',
    ''
  );
BEGIN
  IF current_user IN ('service_role', 'postgres', 'supabase_admin')
     OR jwt_role = 'service_role'
     OR public.is_super_admin() THEN
    RETURN NEW;
  END IF;
  IF lower(COALESCE(OLD.status, '')) IN ('completed', 'cancelled', 'canceled', 'delivered', 'rejected') THEN
    RAISE EXCEPTION 'SECURITY_HIGH: band order sirf Admin badal sakta hai';
  END IF;
  IF COALESCE(NEW.discount_pkr, 0) > COALESCE(NEW.subtotal_pkr, 0)
     OR COALESCE(NEW.total_pkr, 0) <= 0 THEN
    RAISE EXCEPTION 'SECURITY_HIGH: discount ya total Rs 0 band hai';
  END IF;
  IF public.has_staff_role(ARRAY['waiter'])
     AND NOT public.has_staff_role(ARRAY['manager', 'counter', 'cashier']) THEN
    IF NEW.discount_pkr IS DISTINCT FROM OLD.discount_pkr
       OR NEW.tax_pkr IS DISTINCT FROM OLD.tax_pkr
       OR NEW.delivery_fee_pkr IS DISTINCT FROM OLD.delivery_fee_pkr
       OR NEW.extra_charges_pkr IS DISTINCT FROM OLD.extra_charges_pkr THEN
      RAISE EXCEPTION 'SECURITY_HIGH: Waiter discount, tax ya extra charge nahi badal sakta';
    END IF;
  END IF;
  IF public.has_staff_role(ARRAY['kitchen'])
     AND NOT public.has_staff_role(ARRAY['manager', 'counter', 'cashier', 'waiter']) THEN
    IF NEW.total_pkr IS DISTINCT FROM OLD.total_pkr
       OR NEW.subtotal_pkr IS DISTINCT FROM OLD.subtotal_pkr
       OR NEW.discount_pkr IS DISTINCT FROM OLD.discount_pkr THEN
      RAISE EXCEPTION 'SECURITY_HIGH: Kitchen paisa nahi badal sakta';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS orders_security_guard ON public.orders;
CREATE TRIGGER orders_security_guard
  BEFORE UPDATE ON public.orders
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_order_update_security();

-- Bill print job client seedha nahi banayega, woh server claim se aayega.
-- Waiter/kitchen sirf kitchen ticket queue kar sakte hain.
DROP POLICY IF EXISTS print_jobs_insert_staff ON public.print_jobs;
CREATE POLICY print_jobs_insert_staff ON public.print_jobs
  FOR INSERT WITH CHECK (
    public.is_super_admin()
    OR (
      public.has_staff_role(ARRAY['manager', 'counter', 'cashier', 'waiter', 'kitchen'])
      AND job_type IN ('kitchen_ticket', 'kitchen_addon')
    )
  );

DROP POLICY IF EXISTS print_jobs_update_staff ON public.print_jobs;
CREATE POLICY print_jobs_update_staff ON public.print_jobs
  FOR UPDATE USING (
    public.is_super_admin()
    OR (
      public.has_staff_role(ARRAY['manager', 'counter', 'cashier', 'waiter', 'kitchen'])
      AND job_type IN ('kitchen_ticket', 'kitchen_addon')
      AND lower(COALESCE(status, '')) IN ('queued', 'printing', 'failed')
    )
  )
  WITH CHECK (
    public.is_super_admin()
    OR (
      public.has_staff_role(ARRAY['manager', 'counter', 'cashier', 'waiter', 'kitchen'])
      AND job_type IN ('kitchen_ticket', 'kitchen_addon')
    )
  );

-- Payment record parhna sirf owner, likhna counter settle tak, rakam Rs 0 nahi.
DROP POLICY IF EXISTS payments_financial_select ON public.payments;
CREATE POLICY payments_financial_select ON public.payments
  FOR SELECT USING (public.is_super_admin());

DROP POLICY IF EXISTS payments_settle_insert ON public.payments;
CREATE POLICY payments_settle_insert ON public.payments
  FOR INSERT WITH CHECK (
    (
      public.is_super_admin()
      OR public.has_staff_role(ARRAY['manager', 'counter', 'cashier'])
    )
    AND COALESCE(amount_pkr, 0) > 0
  );

-- Audit sirf owner parhega.
DROP POLICY IF EXISTS activity_logs_admin_read ON public.activity_logs;
CREATE POLICY activity_logs_admin_read ON public.activity_logs
  FOR SELECT USING (public.is_super_admin());

REVOKE ALL ON FUNCTION public.is_super_admin() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.is_admin_history() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_super_admin() TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_admin_history() TO authenticated;
