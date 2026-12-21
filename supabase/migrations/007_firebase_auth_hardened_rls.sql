-- ============================================================================
-- Migration 007: Firebase-Auth-Compatible Hardened RLS & Soft-Delete Audit
-- ----------------------------------------------------------------------------
-- PURPOSE:
--   Replaces temporary unrestricted `FOR ALL TO anon` policies on
--   public.orders, public.restaurant_tables, and public.print_jobs once
--   Supabase Third-Party Auth for Firebase is enabled in the Supabase Dashboard.
--
-- PREREQUISITE BEFORE APPLYING:
--   1. In Supabase Dashboard -> Authentication -> Sign In / Providers ->
--      Third-Party Auth -> Add Provider -> Firebase.
--      Set Firebase Project ID: gen-lang-client-0720723059
--   2. Update src/lib/supabaseClient.ts to pass `accessToken: () => auth.currentUser?.getIdToken() ?? null`
--      so signed-in staff requests run with Postgres role `authenticated`
--      instead of `anon`.
--   3. Keep Customer checkout (rpc_create_order_atomic) and QR tracking
--      (rpc_get_public_order_tracking) as SECURITY DEFINER RPCs so anonymous
--      customers never need direct SELECT on public.orders PII.
--
-- SAFETY:
--   - Does NOT drop or mutate any production rows.
--   - Preserves paid/completed financial records via soft-delete + audit trail.
-- ============================================================================

-- 1. Soft-delete audit columns on public.orders (non-destructive)
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS deleted_at timestamptz NULL,
  ADD COLUMN IF NOT EXISTS deleted_by text NULL,
  ADD COLUMN IF NOT EXISTS delete_reason text NULL;

-- 2. Helper: check verified Firebase email against active staff_access table
CREATE OR REPLACE FUNCTION public.is_active_staff_email()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(
    (
      SELECT (
        lower(auth.jwt() ->> 'email') = 'derashanwariresturantfastfood@gmail.com'
        OR EXISTS (
          SELECT 1
          FROM public.staff_access sa
          WHERE lower(sa.email) = lower(auth.jwt() ->> 'email')
            AND COALESCE(sa.active, true) = true
        )
      )
      AND COALESCE((auth.jwt() ->> 'email_verified')::boolean, false) = true
    ),
    false
  );
$$;

-- 3. Soft-delete RPC protecting paid/completed financial records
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
  v_actor text := COALESCE(auth.jwt() ->> 'email', 'unknown');
  v_order record;
BEGIN
  IF NOT public.is_active_staff_email() THEN
    RAISE EXCEPTION 'Forbidden: active verified staff session required';
  END IF;

  SELECT * INTO v_order
  FROM public.orders
  WHERE id::text = p_order_id
     OR order_number = p_order_id
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order not found';
  END IF;

  IF lower(COALESCE(v_order.payment_status, '')) = 'paid'
     OR lower(COALESCE(v_order.status, '')) = 'completed' THEN
    RAISE EXCEPTION 'Financial record protection: paid or completed orders cannot be deleted; use refund/override audit instead.';
  END IF;

  UPDATE public.orders
  SET status = 'cancelled',
      deleted_at = now(),
      deleted_by = v_actor,
      delete_reason = left(COALESCE(p_reason, 'Admin soft delete'), 400),
      updated_by = v_actor,
      updated_at = now()
  WHERE id = v_order.id;

  RETURN jsonb_build_object(
    'ok', true,
    'order_id', v_order.id,
    'deleted_at', now(),
    'deleted_by', v_actor
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_soft_delete_order(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_soft_delete_order(text, text) TO authenticated;

-- 4. Replace unrestricted anon policies with staff-scoped authenticated policies
--    (Apply ONLY after Firebase Third-Party Auth is enabled in Supabase!)
/*
DROP POLICY IF EXISTS orders_open_anon_all ON public.orders;
DROP POLICY IF EXISTS restaurant_tables_open_anon_all ON public.restaurant_tables;
DROP POLICY IF EXISTS print_jobs_open_anon_all ON public.print_jobs;

CREATE POLICY orders_staff_all ON public.orders
  FOR ALL TO authenticated
  USING (public.is_active_staff_email())
  WITH CHECK (public.is_active_staff_email());

CREATE POLICY restaurant_tables_public_read ON public.restaurant_tables
  FOR SELECT TO anon, authenticated
  USING (true);

CREATE POLICY restaurant_tables_staff_write ON public.restaurant_tables
  FOR ALL TO authenticated
  USING (public.is_active_staff_email())
  WITH CHECK (public.is_active_staff_email());

CREATE POLICY print_jobs_staff_all ON public.print_jobs
  FOR ALL TO authenticated
  USING (public.is_active_staff_email())
  WITH CHECK (public.is_active_staff_email());
*/
