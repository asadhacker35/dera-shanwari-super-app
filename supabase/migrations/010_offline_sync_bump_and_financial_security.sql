-- ============================================================================
-- DERA SHANWARI SUPER APP — MIGRATION 010
-- Offline Sync, Bump Schema Cache Repair, Push Notification Registry,
-- Soft-Delete RPC & Financial Table Isolation
-- Target Project: ljxazpzltfnowsrhdgwe
--
-- DEPENDENCY: Run AFTER 009_master_grants_and_central_schema.sql.
--
-- SAFE, NON-DESTRUCTIVE, ZERO-DUPLICATION & IDEMPOTENT:
--   - NEVER drops, truncates, resets, or overwrites production records.
--   - Does NOT duplicate deleted_at/deleted_by/delete_reason or service_role
--     table grants already applied by Migration 009.
--   - Uses canonical `order_revision` column (no duplicate `revision` column).
--   - Preserves exact signature of `public.rpc_soft_delete_order(text, text)`.
--   - Adds `public.device_push_tokens` and `public.push_delivery_logs` for FCM.
--   - Revokes direct anon/authenticated access from financial & push tables.
--   - Reloads PostgREST schema cache cleanly.
-- ============================================================================

-- 1. Repair bump & revision columns that may be absent on the live orders table
--    (deleted_at / deleted_by / delete_reason are already handled by Migration 009)
ALTER TABLE IF EXISTS public.orders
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

-- 2. Index soft-deleted orders cleanly for Active / Archived filtering
DO $$
BEGIN
  IF to_regclass('public.orders') IS NOT NULL
     AND EXISTS (
       SELECT 1 FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'orders' AND column_name = 'deleted_at'
     ) THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_orders_deleted_at ON public.orders (deleted_at)';
  END IF;
END $$;

-- 3. Preserve exact signature of rpc_soft_delete_order(text, text)
--    Compatible with server-side service_role proxy calls (after Firebase Owner
--    verification) and verified authenticated Owner JWTs.
--    Protects paid/completed financial records and writes an audit_logs entry.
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
  v_actor text := COALESCE(NULLIF(auth.jwt() ->> 'email', ''), 'server_admin_proxy');
  v_order record;
  v_now timestamptz := now();
  v_reason text := left(COALESCE(NULLIF(trim(p_reason), ''), 'Admin archive/delete'), 400);
BEGIN
  IF v_role <> 'service_role' AND NOT public.is_active_staff_email() THEN
    RAISE EXCEPTION 'Forbidden: verified owner/admin authorization required';
  END IF;

  SELECT * INTO v_order
  FROM public.orders
  WHERE id::text = p_order_id
     OR external_id = p_order_id
     OR order_number = p_order_id
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order not found';
  END IF;

  IF lower(COALESCE(v_order.payment_status, '')) = 'paid'
     OR lower(COALESCE(v_order.status, '')) = 'completed'
     OR COALESCE(v_order.paid_pkr, 0) > 0 THEN
    RAISE EXCEPTION 'Financial record protection: paid or completed orders cannot be deleted; use audited cancel/refund override instead.';
  END IF;

  UPDATE public.orders
  SET deleted_at = v_now,
      deleted_by = v_actor,
      delete_reason = v_reason,
      updated_by = v_actor,
      updated_at = v_now,
      order_revision = COALESCE(order_revision, 1) + 1
  WHERE id = v_order.id;

  IF to_regclass('public.audit_logs') IS NOT NULL THEN
    INSERT INTO public.audit_logs (actor_email, action, entity_type, entity_id, details, created_at)
    VALUES (
      v_actor,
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
    'deleted_by', v_actor
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_soft_delete_order(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_soft_delete_order(text, text) TO service_role;

-- 4. FCM Device Push Tokens & Delivery Audit Logs (server service_role ONLY)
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

ALTER TABLE public.device_push_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.push_delivery_logs ENABLE ROW LEVEL SECURITY;
REVOKE ALL PRIVILEGES ON TABLE public.device_push_tokens FROM anon, authenticated;
REVOKE ALL PRIVILEGES ON TABLE public.push_delivery_logs FROM anon, authenticated;
GRANT ALL PRIVILEGES ON TABLE public.device_push_tokens TO service_role;
GRANT ALL PRIVILEGES ON TABLE public.push_delivery_logs TO service_role;

-- 5. Strict DB-level financial table isolation:
--    Revoke direct anon/authenticated privileges on sensitive financial tables.
--    (service_role privileges were already granted by Migration 009 — no duplicate grants.)
DO $$
DECLARE
  fin_tbl text;
  financial_tables text[] := ARRAY[
    'payments',
    'expenses',
    'cash_sessions',
    'khata_accounts',
    'khata_transactions',
    'audit_logs'
  ];
BEGIN
  FOREACH fin_tbl IN ARRAY financial_tables LOOP
    IF to_regclass('public.' || fin_tbl) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', fin_tbl);
      EXECUTE format('REVOKE ALL PRIVILEGES ON TABLE public.%I FROM anon, authenticated', fin_tbl);
    END IF;
  END LOOP;
END $$;

-- 6. Refresh PostgREST schema cache so new/repaired columns & tables are immediately visible
NOTIFY pgrst, 'reload schema';
