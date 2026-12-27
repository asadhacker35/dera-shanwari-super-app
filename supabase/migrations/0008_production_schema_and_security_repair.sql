-- =============================================================================
-- Dera Shanwari Super App — 0008: Production Schema, RPC & Security Repair
-- =============================================================================
-- Safe, additive, idempotent corrective migration for the live production
-- Supabase database (ljxazpzltfnowsrhdgwe).
--
-- Execution order: 0001 -> 0002 -> 0003 -> 0005 -> 0006 -> 0007 -> 0008
-- Verification:    0004 (read-only checks)
--
-- What this migration repairs WITHOUT dropping tables or modifying live rows:
--   1. Adds safe column defaults & relaxes legacy NOT NULL blockers discovered
--      on live production tables (profiles, orders, order_items,
--      rider_assignments, delivery_records, print_jobs, notifications,
--      automation_jobs, automation_logs, activity_logs).
--   2. Standardizes orders.status CHECK constraint to canonical lowercase
--      statuses (pending, accepted, preparing, ready, dispatched, delivered,
--      completed, cancelled) using NOT VALID fallback if legacy rows exist.
--   3. Upgrades 0003 RPCs (is_valid_order_transition, transition_order_status,
--      settle_table_bill_atomic, record_delivery_milestone,
--      record_print_job_idempotent) to canonical lowercase statuses, pinned
--      SET search_path = public, verified caller auth, and service_role-only
--      EXECUTE grants.
--   4. Closes BOTH live anon data exposure leaks discovered during audit:
--      - Revokes anon access from public.restaurant_settings (which exposed
--        delete_pin_hash & opening_cash_pkr) and creates safe projection view
--        public.public_storefront_settings.
--      - Revokes anon enumeration access from public.public_order_tracking.
--   5. Scopes 0006 DELETE policies TO authenticated and guarantees idempotent
--      supabase_realtime publication membership across operational tables.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Safe Defaults & Non-Destructive Legacy NOT NULL Compatibility Repairs
-- -----------------------------------------------------------------------------
ALTER TABLE public.profiles
  ALTER COLUMN id SET DEFAULT gen_random_uuid(),
  ALTER COLUMN email SET DEFAULT '',
  ALTER COLUMN metadata SET DEFAULT '{}'::jsonb;

ALTER TABLE public.orders
  ALTER COLUMN status SET DEFAULT 'pending',
  ALTER COLUMN metadata SET DEFAULT '{}'::jsonb;

ALTER TABLE public.order_items
  ADD COLUMN IF NOT EXISTS item_external_id text,
  ALTER COLUMN line_id SET DEFAULT gen_random_uuid()::text,
  ALTER COLUMN modifiers SET DEFAULT '[]'::jsonb;

ALTER TABLE public.order_status_history
  ALTER COLUMN metadata SET DEFAULT '{}'::jsonb;

ALTER TABLE public.restaurant_tables
  ALTER COLUMN metadata SET DEFAULT '{}'::jsonb;

-- Legacy rider_assignments.rider_id was NOT NULL FK->riders while hybrid flows
-- identify riders by rider_firebase_uid. Relax NOT NULL safely without dropping.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'rider_assignments'
      AND column_name = 'rider_id' AND is_nullable = 'NO'
  ) THEN
    ALTER TABLE public.rider_assignments ALTER COLUMN rider_id DROP NOT NULL;
  END IF;
END $$;

ALTER TABLE public.rider_assignments
  ALTER COLUMN delivery_address SET DEFAULT '',
  ALTER COLUMN rider_phone SET DEFAULT '',
  ALTER COLUMN total_pkr SET DEFAULT 0;

CREATE UNIQUE INDEX IF NOT EXISTS idx_rider_assignments_order_rider_uid
  ON public.rider_assignments (order_id, rider_firebase_uid)
  WHERE rider_firebase_uid IS NOT NULL;

ALTER TABLE public.delivery_records
  ALTER COLUMN metadata SET DEFAULT '{}'::jsonb;

ALTER TABLE public.print_jobs
  ALTER COLUMN payload_text SET DEFAULT '',
  ALTER COLUMN paper_width SET DEFAULT '80mm',
  ALTER COLUMN printer_target SET DEFAULT 'kitchen',
  ALTER COLUMN payload SET DEFAULT '{}'::jsonb;

ALTER TABLE public.notifications
  ADD COLUMN IF NOT EXISTS event_type text NOT NULL DEFAULT 'system',
  ADD COLUMN IF NOT EXISTS body text NOT NULL DEFAULT '',
  ALTER COLUMN type SET DEFAULT 'system',
  ALTER COLUMN message SET DEFAULT '',
  ALTER COLUMN metadata SET DEFAULT '{}'::jsonb;

ALTER TABLE public.automation_jobs
  ALTER COLUMN payload SET DEFAULT '{}'::jsonb;

ALTER TABLE public.automation_logs
  ALTER COLUMN details SET DEFAULT '{}'::jsonb;

ALTER TABLE public.activity_logs
  ALTER COLUMN details SET DEFAULT '{}'::jsonb;

-- -----------------------------------------------------------------------------
-- 2. Standardize orders.status CHECK Constraint to Canonical Lowercase
--    (Preserves all existing rows; falls back to NOT VALID if any historical
--     row contains an older value.)
-- -----------------------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.table_constraints
    WHERE table_schema = 'public' AND table_name = 'orders'
      AND constraint_name = 'orders_status_canonical_check'
  ) THEN
    ALTER TABLE public.orders DROP CONSTRAINT orders_status_canonical_check;
  END IF;

  BEGIN
    ALTER TABLE public.orders
      ADD CONSTRAINT orders_status_canonical_check
      CHECK (status IN (
        'pending', 'accepted', 'preparing', 'ready',
        'dispatched', 'delivered', 'completed', 'cancelled'
      ));
  EXCEPTION WHEN check_violation THEN
    ALTER TABLE public.orders
      ADD CONSTRAINT orders_status_canonical_check
      CHECK (status IN (
        'pending', 'accepted', 'preparing', 'ready',
        'dispatched', 'delivered', 'completed', 'cancelled'
      )) NOT VALID;
  END;
END $$;

-- -----------------------------------------------------------------------------
-- 3. Upgrade 0003 Transactional RPCs to Lowercase Canonical Statuses +
--    Verified Caller Auth + SET search_path = public + service_role-only Grants
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_valid_order_transition(
  p_from text,
  p_to text
)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public
AS $$
DECLARE
  v_from text := CASE lower(COALESCE(btrim(p_from), 'pending'))
    WHEN 'new' THEN 'pending'
    WHEN 'confirmed' THEN 'accepted'
    WHEN 'on_the_way' THEN 'dispatched'
    WHEN 'out_for_delivery' THEN 'dispatched'
    WHEN 'rejected' THEN 'cancelled'
    ELSE lower(COALESCE(btrim(p_from), 'pending'))
  END;
  v_to text := CASE lower(COALESCE(btrim(p_to), 'pending'))
    WHEN 'new' THEN 'pending'
    WHEN 'confirmed' THEN 'accepted'
    WHEN 'on_the_way' THEN 'dispatched'
    WHEN 'out_for_delivery' THEN 'dispatched'
    WHEN 'rejected' THEN 'cancelled'
    ELSE lower(COALESCE(btrim(p_to), 'pending'))
  END;
BEGIN
  IF v_from = v_to THEN
    RETURN true;
  END IF;

  IF v_from IN ('completed', 'cancelled') THEN
    RETURN false;
  END IF;

  IF v_from = 'pending' AND v_to IN ('accepted', 'preparing', 'ready', 'cancelled') THEN
    RETURN true;
  ELSIF v_from = 'accepted' AND v_to IN ('preparing', 'ready', 'cancelled') THEN
    RETURN true;
  ELSIF v_from = 'preparing' AND v_to IN ('ready', 'dispatched', 'completed', 'cancelled') THEN
    RETURN true;
  ELSIF v_from = 'ready' AND v_to IN ('dispatched', 'delivered', 'completed', 'cancelled') THEN
    RETURN true;
  ELSIF v_from = 'dispatched' AND v_to IN ('delivered', 'completed', 'cancelled') THEN
    RETURN true;
  ELSIF v_from = 'delivered' AND v_to IN ('completed') THEN
    RETURN true;
  END IF;

  RETURN false;
END;
$$;

CREATE OR REPLACE FUNCTION public.transition_order_status(
  p_order_id uuid,
  p_to_status text,
  p_actor_firebase_uid text,
  p_actor_role text DEFAULT 'counter',
  p_reason text DEFAULT NULL,
  p_notes text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order public.orders%ROWTYPE;
  v_prev_status text;
  v_target_status text;
  v_role text := lower(COALESCE(NULLIF(btrim(p_actor_role), ''), 'counter'));
  v_jwt_role text := lower(COALESCE(NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', ''));
  v_caller_uid text := public.firebase_uid();
  v_is_service boolean := (current_user IN ('service_role', 'postgres', 'supabase_admin') OR v_jwt_role = 'service_role');
  v_now timestamptz := now();
BEGIN
  IF NOT v_is_service THEN
    IF v_caller_uid IS NULL OR NOT public.has_staff_role(ARRAY['super_admin','admin','manager','counter','cashier','kitchen','rider']) THEN
      RAISE EXCEPTION 'FORBIDDEN_STATUS_TRANSITION: caller is not authorized';
    END IF;
    p_actor_firebase_uid := v_caller_uid;
  END IF;

  v_target_status := CASE lower(COALESCE(btrim(p_to_status), ''))
    WHEN 'new' THEN 'pending'
    WHEN 'confirmed' THEN 'accepted'
    WHEN 'on_the_way' THEN 'dispatched'
    WHEN 'out_for_delivery' THEN 'dispatched'
    WHEN 'rejected' THEN 'cancelled'
    ELSE lower(COALESCE(btrim(p_to_status), ''))
  END;

  IF v_target_status NOT IN ('pending','accepted','preparing','ready','dispatched','delivered','completed','cancelled') THEN
    RAISE EXCEPTION 'INVALID_TARGET_STATUS: %', p_to_status;
  END IF;

  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'ORDER_NOT_FOUND');
  END IF;

  v_prev_status := lower(COALESCE(v_order.status, 'pending'));

  IF NOT public.is_valid_order_transition(v_prev_status, v_target_status) THEN
    RAISE EXCEPTION 'INVALID_ORDER_TRANSITION: % -> %', v_prev_status, v_target_status;
  END IF;

  UPDATE public.orders
  SET
    status = v_target_status,
    accepted_at = CASE WHEN v_target_status = 'accepted' THEN COALESCE(accepted_at, v_now) ELSE accepted_at END,
    prep_started_at = CASE WHEN v_target_status = 'preparing' THEN COALESCE(prep_started_at, v_now) ELSE prep_started_at END,
    updated_by_uid = p_actor_firebase_uid,
    updated_at = v_now
  WHERE id = p_order_id;

  INSERT INTO public.order_status_history (
    order_id, from_status, to_status, actor_firebase_uid, actor_role, reason, metadata
  ) VALUES (
    p_order_id, v_prev_status, v_target_status, p_actor_firebase_uid, v_role,
    COALESCE(p_reason, 'Status updated'),
    jsonb_build_object('notes', p_notes)
  );

  RETURN jsonb_build_object(
    'ok', true,
    'order_id', p_order_id,
    'from_status', v_prev_status,
    'to_status', v_target_status,
    'updated_at', v_now
  );
END;
$$;

REVOKE ALL ON FUNCTION public.transition_order_status(uuid, text, text, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.transition_order_status(uuid, text, text, text, text, text) TO service_role;

CREATE OR REPLACE FUNCTION public.settle_table_bill_atomic(
  p_order_id uuid,
  p_table_id uuid,
  p_amount_pkr numeric,
  p_payment_method text,
  p_actor_firebase_uid text,
  p_actor_role text DEFAULT 'counter',
  p_reference text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order public.orders%ROWTYPE;
  v_role text := lower(COALESCE(NULLIF(btrim(p_actor_role), ''), ''));
  v_jwt_role text := lower(COALESCE(NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', ''));
  v_caller_uid text := public.firebase_uid();
  v_is_service boolean := (current_user IN ('service_role', 'postgres', 'supabase_admin') OR v_jwt_role = 'service_role');
  v_now timestamptz := now();
  v_amount integer := GREATEST(0, ROUND(COALESCE(p_amount_pkr, 0))::integer);
BEGIN
  IF NOT v_is_service THEN
    IF v_caller_uid IS NULL OR NOT public.has_staff_role(ARRAY['super_admin','admin','manager','counter','cashier']) THEN
      RAISE EXCEPTION 'FORBIDDEN_TABLE_SETTLEMENT: caller lacks Counter/Admin role';
    END IF;
    p_actor_firebase_uid := v_caller_uid;
  END IF;

  IF v_role NOT IN ('super_admin', 'admin', 'manager', 'counter', 'cashier') THEN
    RAISE EXCEPTION 'FORBIDDEN_TABLE_SETTLEMENT: role % cannot settle or release tables', v_role;
  END IF;

  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'ORDER_NOT_FOUND');
  END IF;

  INSERT INTO public.payments (
    order_id,
    amount_pkr,
    method,
    status,
    received_by_uid,
    reference,
    created_at
  ) VALUES (
    p_order_id,
    v_amount,
    COALESCE(NULLIF(btrim(p_payment_method), ''), 'Cash'),
    'received',
    p_actor_firebase_uid,
    p_reference,
    v_now
  );

  UPDATE public.orders
  SET
    status = 'completed',
    payment_status = 'paid',
    paid_pkr = GREATEST(COALESCE(paid_pkr, 0), v_amount),
    payment_method = COALESCE(NULLIF(btrim(p_payment_method), ''), payment_method),
    updated_by_uid = p_actor_firebase_uid,
    updated_at = v_now
  WHERE id = p_order_id;

  IF p_table_id IS NOT NULL THEN
    UPDATE public.restaurant_tables
    SET status = 'available', current_order_id = NULL, updated_at = v_now
    WHERE id = p_table_id;
  END IF;

  INSERT INTO public.order_status_history (
    order_id, from_status, to_status, actor_firebase_uid, actor_role, reason, metadata
  ) VALUES (
    p_order_id, lower(COALESCE(v_order.status, 'pending')), 'completed',
    p_actor_firebase_uid, v_role, 'Table bill settled and cleared',
    jsonb_build_object('table_id', p_table_id, 'amount_pkr', v_amount, 'method', p_payment_method)
  );

  RETURN jsonb_build_object(
    'ok', true,
    'order_id', p_order_id,
    'table_id', p_table_id,
    'status', 'completed',
    'paid_pkr', v_amount
  );
END;
$$;

REVOKE ALL ON FUNCTION public.settle_table_bill_atomic(uuid, uuid, numeric, text, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.settle_table_bill_atomic(uuid, uuid, numeric, text, text, text, text) TO service_role;

CREATE OR REPLACE FUNCTION public.record_delivery_milestone(
  p_order_id uuid,
  p_milestone text,
  p_actor_firebase_uid text,
  p_lat numeric DEFAULT NULL,
  p_lng numeric DEFAULT NULL,
  p_actor_role text DEFAULT 'rider',
  p_notes text DEFAULT NULL,
  p_proof_url text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order public.orders%ROWTYPE;
  v_milestone text := lower(COALESCE(btrim(p_milestone), ''));
  v_role text := lower(COALESCE(NULLIF(btrim(p_actor_role), ''), 'rider'));
  v_jwt_role text := lower(COALESCE(NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', ''));
  v_caller_uid text := public.firebase_uid();
  v_is_service boolean := (current_user IN ('service_role', 'postgres', 'supabase_admin') OR v_jwt_role = 'service_role');
  v_now timestamptz := now();
  v_next_order_status text;
  v_prev_status text;
BEGIN
  IF NOT v_is_service THEN
    IF v_caller_uid IS NULL THEN
      RAISE EXCEPTION 'FORBIDDEN_DELIVERY_MILESTONE: unauthenticated';
    END IF;
    p_actor_firebase_uid := v_caller_uid;
  END IF;

  IF v_milestone NOT IN ('accepted', 'picked_up', 'on_the_way', 'delivered', 'failed') THEN
    RAISE EXCEPTION 'INVALID_DELIVERY_MILESTONE: %', p_milestone;
  END IF;

  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'ORDER_NOT_FOUND');
  END IF;

  IF NOT v_is_service AND v_order.rider_firebase_uid IS DISTINCT FROM v_caller_uid
     AND NOT public.has_staff_role(ARRAY['super_admin','admin','manager','counter','cashier']) THEN
    RAISE EXCEPTION 'FORBIDDEN_DELIVERY_MILESTONE: rider not assigned to order';
  END IF;

  v_prev_status := lower(COALESCE(v_order.status, 'pending'));
  v_next_order_status := CASE
    WHEN v_milestone IN ('picked_up', 'on_the_way') THEN 'dispatched'
    WHEN v_milestone = 'delivered' THEN 'delivered'
    ELSE v_prev_status
  END;

  UPDATE public.rider_assignments
  SET
    status = v_milestone,
    accepted_at = CASE WHEN v_milestone = 'accepted' THEN COALESCE(accepted_at, v_now) ELSE accepted_at END,
    picked_up_at = CASE WHEN v_milestone IN ('picked_up', 'on_the_way') THEN COALESCE(picked_up_at, v_now) ELSE picked_up_at END,
    delivered_at = CASE WHEN v_milestone = 'delivered' THEN COALESCE(delivered_at, v_now) ELSE delivered_at END,
    notes = COALESCE(p_notes, notes),
    updated_at = v_now
  WHERE order_id = p_order_id
    AND (rider_firebase_uid = p_actor_firebase_uid OR v_role IN ('super_admin','admin','manager','counter','cashier'));

  UPDATE public.delivery_records
  SET
    status = v_milestone,
    last_lat = COALESCE(p_lat, last_lat),
    last_lng = COALESCE(p_lng, last_lng),
    proof_url = COALESCE(p_proof_url, proof_url),
    updated_at = v_now
  WHERE order_id = p_order_id;

  IF v_next_order_status IS DISTINCT FROM v_prev_status THEN
    UPDATE public.orders
    SET
      status = v_next_order_status,
      updated_by_uid = p_actor_firebase_uid,
      updated_at = v_now
    WHERE id = p_order_id;

    INSERT INTO public.order_status_history (
      order_id, from_status, to_status, actor_firebase_uid, actor_role, reason, metadata
    ) VALUES (
      p_order_id, v_prev_status, v_next_order_status, p_actor_firebase_uid, v_role,
      'Delivery milestone: ' || v_milestone,
      jsonb_build_object('lat', p_lat, 'lng', p_lng, 'notes', p_notes)
    );
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'order_id', p_order_id,
    'milestone', v_milestone,
    'order_status', v_next_order_status,
    'updated_at', v_now
  );
END;
$$;

REVOKE ALL ON FUNCTION public.record_delivery_milestone(uuid, text, text, numeric, numeric, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_delivery_milestone(uuid, text, text, numeric, numeric, text, text, text) TO service_role;

CREATE OR REPLACE FUNCTION public.record_print_job_idempotent(
  p_idempotency_key text,
  p_order_id uuid,
  p_job_type text,
  p_status text DEFAULT 'queued',
  p_printer_target text DEFAULT 'kitchen',
  p_copies integer DEFAULT 1,
  p_actor_firebase_uid text DEFAULT 'system',
  p_payload_text text DEFAULT '',
  p_paper_width text DEFAULT '80mm',
  p_payload jsonb DEFAULT '{}'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_jwt_role text := lower(COALESCE(NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', ''));
  v_is_service boolean := (current_user IN ('service_role', 'postgres', 'supabase_admin') OR v_jwt_role = 'service_role');
  v_existing_id uuid;
  v_job_id uuid;
  v_now timestamptz := now();
BEGIN
  IF NOT v_is_service THEN
    RAISE EXCEPTION 'FORBIDDEN_PRINT_JOB_RPC: must be called via server backend';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('print_job:' || COALESCE(p_idempotency_key, '')));

  SELECT id INTO v_existing_id
  FROM public.print_jobs
  WHERE idempotency_key = p_idempotency_key
  LIMIT 1;

  IF v_existing_id IS NOT NULL THEN
    RETURN jsonb_build_object('ok', true, 'duplicate', true, 'print_job_id', v_existing_id);
  END IF;

  INSERT INTO public.print_jobs (
    idempotency_key,
    order_id,
    job_type,
    status,
    printer_target,
    paper_width,
    payload_text,
    copies,
    requested_by_uid,
    payload,
    created_at,
    updated_at
  ) VALUES (
    p_idempotency_key,
    p_order_id,
    COALESCE(NULLIF(btrim(p_job_type), ''), 'kitchen_ticket'),
    COALESCE(NULLIF(btrim(p_status), ''), 'queued'),
    COALESCE(NULLIF(btrim(p_printer_target), ''), 'kitchen'),
    COALESCE(NULLIF(btrim(p_paper_width), ''), '80mm'),
    COALESCE(p_payload_text, ''),
    GREATEST(1, LEAST(5, COALESCE(p_copies, 1))),
    p_actor_firebase_uid,
    COALESCE(p_payload, '{}'::jsonb),
    v_now,
    v_now
  )
  RETURNING id INTO v_job_id;

  RETURN jsonb_build_object('ok', true, 'duplicate', false, 'print_job_id', v_job_id);
END;
$$;

REVOKE ALL ON FUNCTION public.record_print_job_idempotent(text, uuid, text, text, text, integer, text, text, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_print_job_idempotent(text, uuid, text, text, text, integer, text, text, text, jsonb) TO service_role;

-- -----------------------------------------------------------------------------
-- 4. CLOSE LIVE ANON DATA EXPOSURE LEAKS (restaurant_settings & public_order_tracking)
-- -----------------------------------------------------------------------------
-- Leak 1: public.restaurant_settings exposed delete_pin_hash & opening_cash_pkr to anon.
REVOKE ALL ON public.restaurant_settings FROM anon;

-- Provide a strictly safe public storefront settings projection view with ZERO
-- sensitive columns (no delete_pin_hash, no opening_cash_pkr, no local_bridge_url,
-- no settings_json, no updated_by_uid).
CREATE OR REPLACE VIEW public.public_storefront_settings AS
SELECT
  id,
  restaurant_name,
  tagline,
  phone,
  whatsapp_number,
  address,
  currency,
  default_delivery_fee_pkr,
  min_delivery_order_pkr,
  tax_percent,
  pause_online_orders,
  is_open,
  updated_at
FROM public.restaurant_settings;

GRANT SELECT ON public.public_storefront_settings TO anon, authenticated;

-- Leak 2: public.public_order_tracking allowed anon full table enumeration
-- (exposing customer GPS coordinates, rider_phone, total_pkr, paid_pkr).
REVOKE ALL ON public.public_order_tracking FROM anon;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = 'public_order_tracking'
  ) THEN
    ALTER TABLE public.public_order_tracking ENABLE ROW LEVEL SECURITY;
    DROP POLICY IF EXISTS public_order_tracking_select_scoped ON public.public_order_tracking;
    CREATE POLICY public_order_tracking_select_scoped
      ON public.public_order_tracking FOR SELECT
      TO authenticated
      USING (
        public.has_staff_role(ARRAY['super_admin','admin','manager','counter','cashier','kitchen','waiter','rider'])
      );
  END IF;
END $$;

-- -----------------------------------------------------------------------------
-- 5. Scope 0006 Super-Admin DELETE Policies Explicitly TO authenticated
-- -----------------------------------------------------------------------------
DROP POLICY IF EXISTS orders_delete_super_admin ON public.orders;
CREATE POLICY orders_delete_super_admin
  ON public.orders FOR DELETE
  TO authenticated
  USING (public.is_super_admin());

DROP POLICY IF EXISTS order_items_delete_super_admin ON public.order_items;
CREATE POLICY order_items_delete_super_admin
  ON public.order_items FOR DELETE
  TO authenticated
  USING (public.is_super_admin());

DROP POLICY IF EXISTS order_status_history_delete_super_admin ON public.order_status_history;
CREATE POLICY order_status_history_delete_super_admin
  ON public.order_status_history FOR DELETE
  TO authenticated
  USING (public.is_super_admin());

DROP POLICY IF EXISTS rider_assignments_delete_super_admin ON public.rider_assignments;
CREATE POLICY rider_assignments_delete_super_admin
  ON public.rider_assignments FOR DELETE
  TO authenticated
  USING (public.is_super_admin());

-- -----------------------------------------------------------------------------
-- 6. Guarantee Idempotent Supabase Realtime Publication Across All Live Tables
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  v_tbl text;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    FOREACH v_tbl IN ARRAY ARRAY[
      'orders', 'order_items', 'order_status_history', 'restaurant_tables',
      'rider_assignments', 'rider_availability', 'delivery_records',
      'payments', 'print_jobs', 'notifications',
      'automation_settings', 'automation_logs'
    ] LOOP
      IF EXISTS (
        SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = v_tbl
      ) AND NOT EXISTS (
        SELECT 1 FROM pg_publication_tables
        WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = v_tbl
      ) THEN
        EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', v_tbl);
      END IF;
    END LOOP;
  END IF;
END $$;
