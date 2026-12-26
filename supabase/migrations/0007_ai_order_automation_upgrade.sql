-- =============================================================================
-- Dera Shanwari Super App — 0007: AI Order Automation Upgrade
-- =============================================================================
-- Safe, additive, idempotent migration. Preserves ALL existing production data.
-- Execution order: 0001 -> 0002 -> 0003 -> 0005 -> 0006 -> 0007
-- Verification:    0004 (read-only checks)
--
-- Security invariants:
--   - RLS remains strictly ENABLED on every operational table.
--   - Zero unrestricted USING (true) or WITH CHECK (true) policies.
--   - rider_delivery_assignments view uses security_invoker = true and
--     NEVER exposes payment amounts, prices, totals, or revenue.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Expand automation_settings for seconds-based acceptance, silent print flag,
--    item/variant prep times, scheduling strategy, and pause control.
-- -----------------------------------------------------------------------------
ALTER TABLE public.automation_settings
  ADD COLUMN IF NOT EXISTS auto_accept_seconds integer NOT NULL DEFAULT 60
    CHECK (auto_accept_seconds BETWEEN 0 AND 600),
  ADD COLUMN IF NOT EXISTS auto_accept_mode text NOT NULL DEFAULT 'auto'
    CHECK (auto_accept_mode IN ('auto', 'manual')),
  ADD COLUMN IF NOT EXISTS silent_print_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS prep_schedule_strategy text NOT NULL DEFAULT 'parallel_max'
    CHECK (prep_schedule_strategy IN ('parallel_max', 'station_batch', 'sequential_buffer')),
  ADD COLUMN IF NOT EXISTS kitchen_stations_config jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS menu_item_prep_times jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS rider_distance_weight numeric(5,2) NOT NULL DEFAULT 1.00,
  ADD COLUMN IF NOT EXISTS automation_paused boolean NOT NULL DEFAULT false;

-- -----------------------------------------------------------------------------
-- 2. Expand orders with durable acceptance countdown, prep countdown, print
--    status honesty, kitchen hold flags, and item prep breakdown.
-- -----------------------------------------------------------------------------
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS acceptance_mode text
    CHECK (acceptance_mode IS NULL OR acceptance_mode IN ('auto', 'manual')),
  ADD COLUMN IF NOT EXISTS acceptance_due_at timestamptz,
  ADD COLUMN IF NOT EXISTS prep_due_at timestamptz,
  ADD COLUMN IF NOT EXISTS print_status text NOT NULL DEFAULT 'pending'
    CHECK (print_status IN ('pending', 'queued', 'sent_to_rawbt', 'printed', 'failed', 'skipped')),
  ADD COLUMN IF NOT EXISTS kitchen_hold boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS kitchen_hold_reason text,
  ADD COLUMN IF NOT EXISTS menu_prep_breakdown jsonb;

-- -----------------------------------------------------------------------------
-- 3. Relational table for menu item & variant preparation times (optional mirror
--    of Admin menu configuration; does NOT migrate menu away from Firebase).
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.menu_item_prep_times (
  menu_item_id text PRIMARY KEY,
  item_name text NOT NULL,
  prep_minutes integer NOT NULL DEFAULT 15 CHECK (prep_minutes BETWEEN 1 AND 180),
  kitchen_station text NOT NULL DEFAULT 'main',
  variant_prep_minutes jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_by_uid text,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.menu_item_prep_times ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS menu_prep_times_select_staff ON public.menu_item_prep_times;
CREATE POLICY menu_prep_times_select_staff
  ON public.menu_item_prep_times FOR SELECT
  USING (
    public.has_staff_role(ARRAY['super_admin','admin','manager','counter','cashier','kitchen','waiter'])
  );

DROP POLICY IF EXISTS menu_prep_times_write_admin ON public.menu_item_prep_times;
CREATE POLICY menu_prep_times_write_admin
  ON public.menu_item_prep_times FOR ALL
  USING (public.has_staff_role(ARRAY['super_admin','admin','manager']))
  WITH CHECK (public.has_staff_role(ARRAY['super_admin','admin','manager']));

-- -----------------------------------------------------------------------------
-- 4. Allow 'kitchen' portal in notifications and full RawBT job types in
--    print_jobs without breaking existing rows.
-- -----------------------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.table_constraints
    WHERE table_schema = 'public' AND table_name = 'notifications'
      AND constraint_name = 'notifications_target_portal_check'
  ) THEN
    ALTER TABLE public.notifications DROP CONSTRAINT notifications_target_portal_check;
  END IF;
  ALTER TABLE public.notifications
    ADD CONSTRAINT notifications_target_portal_check
    CHECK (target_portal IN ('customer', 'counter', 'waiter', 'rider', 'admin', 'kitchen'));
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'Skipped notifications_target_portal_check update: %', SQLERRM;
END $$;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.table_constraints
    WHERE table_schema = 'public' AND table_name = 'print_jobs'
      AND constraint_name = 'print_jobs_job_type_check'
  ) THEN
    ALTER TABLE public.print_jobs DROP CONSTRAINT print_jobs_job_type_check;
  END IF;
  ALTER TABLE public.print_jobs
    ADD CONSTRAINT print_jobs_job_type_check
    CHECK (job_type IN (
      'kitchen_ticket',
      'kitchen_addon',
      'kitchen_addon_ticket',
      'customer_bill',
      'customer_receipt',
      'duplicate_receipt',
      'table_bill',
      'takeaway_receipt',
      'delivery_receipt',
      'counter_pos_receipt',
      'waiter_table_order',
      'rider_delivery_slip'
    ));
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'Skipped print_jobs_job_type_check update: %', SQLERRM;
END $$;

-- -----------------------------------------------------------------------------
-- 5. Atomic Acceptance RPC — prevents manual + auto race condition and blocks
--    accepting cancelled, rejected, or held orders.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.accept_order_atomic(
  p_order_id uuid,
  p_acceptance_mode text DEFAULT 'auto',
  p_actor_uid text DEFAULT 'online-automation-ai',
  p_actor_role text DEFAULT 'counter',
  p_prep_target_minutes integer DEFAULT 20,
  p_prep_breakdown jsonb DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order public.orders%ROWTYPE;
  v_mode text;
  v_role text;
  v_now timestamptz := now();
  v_prep_mins integer := GREATEST(1, LEAST(180, COALESCE(p_prep_target_minutes, 20)));
BEGIN
  v_mode := CASE WHEN lower(COALESCE(p_acceptance_mode, 'auto')) = 'manual' THEN 'manual' ELSE 'auto' END;
  v_role := lower(COALESCE(p_actor_role, 'counter'));

  IF v_role NOT IN ('super_admin','admin','manager','counter','cashier','system','automation') THEN
    RAISE EXCEPTION 'FORBIDDEN_ACCEPT_ORDER: role % cannot accept orders', v_role;
  END IF;

  SELECT * INTO v_order
  FROM public.orders
  WHERE id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'ORDER_NOT_FOUND');
  END IF;

  IF v_order.status IN ('CANCELLED', 'REJECTED') THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'ORDER_CANCELLED_OR_REJECTED', 'status', v_order.status);
  END IF;

  IF v_order.kitchen_hold = true THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'ORDER_ON_HOLD', 'status', v_order.status);
  END IF;

  -- Idempotent guard: already accepted or further along
  IF v_order.status <> 'NEW' THEN
    RETURN jsonb_build_object(
      'ok', true,
      'already_accepted', true,
      'status', v_order.status,
      'acceptance_mode', v_order.acceptance_mode
    );
  END IF;

  UPDATE public.orders
  SET
    status = 'ACCEPTED',
    acceptance_mode = v_mode,
    accepted_at = v_now,
    auto_accepted_at = CASE WHEN v_mode = 'auto' THEN v_now ELSE auto_accepted_at END,
    automation_state = CASE
      WHEN operational_mode = 'ONLINE_AUTOMATED' THEN 'AUTO_ACCEPTED'
      ELSE automation_state
    END,
    prep_target_minutes = v_prep_mins,
    menu_prep_breakdown = COALESCE(p_prep_breakdown, menu_prep_breakdown),
    automation_exception = CASE
      WHEN automation_exception IN ('PAYMENT_VERIFICATION_FAILED', 'MANUAL_HOLD') THEN automation_exception
      ELSE NULL
    END,
    updated_by_uid = p_actor_uid,
    updated_at = v_now
  WHERE id = p_order_id;

  INSERT INTO public.order_status_history (
    order_id, previous_status, new_status, actor_firebase_uid, actor_role, actor_name, reason, metadata
  ) VALUES (
    p_order_id,
    v_order.status,
    'ACCEPTED',
    p_actor_uid,
    v_role,
    CASE WHEN v_mode = 'auto' THEN 'Auto-Acceptance Engine' ELSE v_role END,
    CASE WHEN v_mode = 'auto' THEN 'Countdown expired — auto accepted' ELSE 'Manually accepted' END,
    jsonb_build_object('acceptance_mode', v_mode, 'prep_target_minutes', v_prep_mins)
  );

  RETURN jsonb_build_object(
    'ok', true,
    'already_accepted', false,
    'status', 'ACCEPTED',
    'acceptance_mode', v_mode,
    'accepted_at', v_now,
    'prep_target_minutes', v_prep_mins
  );
END;
$$;

-- -----------------------------------------------------------------------------
-- 6. Hardened atomic rider assignment RPC — keeps exact parameter signature
--    (p_order_id, p_rider_uid, p_rider_name, p_rider_phone, p_actor_uid, p_actor_role),
--    blocks double-assignment to multiple riders via row lock, updates orders +
--    rider_assignments + delivery_records + order_status_history atomically.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.assign_rider_atomic(
  p_order_id uuid,
  p_rider_uid text,
  p_rider_name text,
  p_rider_phone text DEFAULT NULL,
  p_actor_uid text DEFAULT NULL,
  p_actor_role text DEFAULT 'counter'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order public.orders%ROWTYPE;
  v_role text := lower(COALESCE(p_actor_role, 'counter'));
  v_now timestamptz := now();
  v_existing_assign_id uuid;
BEGIN
  IF v_role NOT IN ('super_admin','admin','manager','counter','cashier') THEN
    RAISE EXCEPTION 'FORBIDDEN_RIDER_ASSIGNMENT: role % cannot assign riders', v_role;
  END IF;

  IF p_rider_uid IS NULL OR btrim(p_rider_uid) = '' THEN
    RAISE EXCEPTION 'INVALID_RIDER_UID';
  END IF;

  -- Lock order row to serialize concurrent auto/manual assignments
  SELECT * INTO v_order
  FROM public.orders
  WHERE id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'ORDER_NOT_FOUND');
  END IF;

  IF v_order.status IN ('CANCELLED', 'REJECTED', 'COMPLETED') THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'ORDER_NOT_ASSIGNABLE', 'status', v_order.status);
  END IF;

  -- Cancel any active assignment held by a DIFFERENT rider for this order
  UPDATE public.rider_assignments
  SET status = 'cancelled', updated_at = v_now
  WHERE order_id = p_order_id
    AND rider_firebase_uid <> p_rider_uid
    AND status IN ('assigned', 'accepted');

  -- Upsert assignment for selected rider
  INSERT INTO public.rider_assignments (
    order_id,
    order_number,
    rider_firebase_uid,
    rider_name,
    rider_phone,
    customer_name,
    customer_phone,
    delivery_address,
    delivery_instructions,
    delivery_lat,
    delivery_lng,
    location_map_url,
    status,
    assigned_at,
    updated_at
  ) VALUES (
    p_order_id,
    v_order.order_number,
    p_rider_uid,
    NULLIF(btrim(COALESCE(p_rider_name, '')), ''),
    NULLIF(btrim(COALESCE(p_rider_phone, '')), ''),
    v_order.customer_name,
    v_order.customer_phone,
    v_order.delivery_address,
    v_order.delivery_instructions,
    v_order.delivery_lat,
    v_order.delivery_lng,
    v_order.location_map_url,
    'assigned',
    v_now,
    v_now
  )
  ON CONFLICT (order_id, rider_firebase_uid) DO UPDATE SET
    rider_name = EXCLUDED.rider_name,
    rider_phone = EXCLUDED.rider_phone,
    customer_name = EXCLUDED.customer_name,
    customer_phone = EXCLUDED.customer_phone,
    delivery_address = EXCLUDED.delivery_address,
    delivery_instructions = EXCLUDED.delivery_instructions,
    delivery_lat = EXCLUDED.delivery_lat,
    delivery_lng = EXCLUDED.delivery_lng,
    location_map_url = EXCLUDED.location_map_url,
    status = CASE
      WHEN public.rider_assignments.status IN ('picked_up', 'delivered') THEN public.rider_assignments.status
      ELSE 'assigned'
    END,
    assigned_at = v_now,
    updated_at = v_now
  RETURNING id INTO v_existing_assign_id;

  -- Keep authoritative orders row in sync
  UPDATE public.orders
  SET
    assigned_rider_uid = p_rider_uid,
    assigned_rider_name = NULLIF(btrim(COALESCE(p_rider_name, '')), ''),
    assigned_rider_phone = NULLIF(btrim(COALESCE(p_rider_phone, '')), ''),
    automation_state = CASE
      WHEN operational_mode = 'ONLINE_AUTOMATED' THEN 'RIDER_ASSIGNED'
      ELSE automation_state
    END,
    automation_exception = CASE
      WHEN automation_exception = 'NO_AVAILABLE_RIDER' THEN NULL
      ELSE automation_exception
    END,
    last_rider_dispatch_at = v_now,
    updated_by_uid = COALESCE(p_actor_uid, updated_by_uid),
    updated_at = v_now
  WHERE id = p_order_id;

  INSERT INTO public.order_status_history (
    order_id, previous_status, new_status, actor_firebase_uid, actor_role, actor_name, reason, metadata
  ) VALUES (
    p_order_id,
    v_order.status,
    v_order.status,
    p_actor_uid,
    v_role,
    COALESCE(p_actor_uid, v_role),
    'Rider assigned: ' || COALESCE(p_rider_name, p_rider_uid),
    jsonb_build_object('rider_firebase_uid', p_rider_uid, 'assignment_id', v_existing_assign_id)
  );

  RETURN jsonb_build_object(
    'ok', true,
    'order_id', p_order_id,
    'assignment_id', v_existing_assign_id,
    'rider_firebase_uid', p_rider_uid,
    'assigned_at', v_now
  );
END;
$$;

-- -----------------------------------------------------------------------------
-- 7. Single-round-trip atomic order creation RPC (idempotent on idempotency_key)
--    for <1s customer checkout latency.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.create_order_atomic(
  p_order jsonb,
  p_items jsonb DEFAULT '[]'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_idem text := NULLIF(btrim(COALESCE(p_order->>'idempotency_key', '')), '');
  v_existing public.orders%ROWTYPE;
  v_created public.orders%ROWTYPE;
  v_item jsonb;
BEGIN
  IF v_idem IS NOT NULL THEN
    SELECT * INTO v_existing FROM public.orders WHERE idempotency_key = v_idem LIMIT 1;
    IF FOUND THEN
      RETURN jsonb_build_object(
        'ok', true,
        'duplicate', true,
        'id', v_existing.id,
        'order_number', v_existing.order_number
      );
    END IF;
  END IF;

  INSERT INTO public.orders (
    external_id,
    idempotency_key,
    order_number,
    daily_sequence,
    daily_date_key,
    customer_firebase_uid,
    customer_name,
    customer_phone,
    delivery_address,
    delivery_address_label,
    delivery_instructions,
    delivery_lat,
    delivery_lng,
    location_map_url,
    order_source,
    order_type,
    status,
    operational_mode,
    automation_state,
    acceptance_due_at,
    prep_target_minutes,
    menu_prep_breakdown,
    print_status,
    subtotal_pkr,
    discount_pkr,
    tax_pkr,
    delivery_fee_pkr,
    extra_charges_pkr,
    total_pkr,
    paid_pkr,
    payment_method,
    payment_status,
    table_code,
    table_label,
    guest_count,
    notes,
    metadata
  ) VALUES (
    p_order->>'external_id',
    COALESCE(v_idem, gen_random_uuid()::text),
    COALESCE(p_order->>'order_number', 'DS-001'),
    NULLIF(p_order->>'daily_sequence', '')::integer,
    COALESCE(p_order->>'daily_date_key', to_char(now(), 'YYYY-MM-DD')),
    NULLIF(p_order->>'customer_firebase_uid', ''),
    NULLIF(p_order->>'customer_name', ''),
    NULLIF(p_order->>'customer_phone', ''),
    NULLIF(p_order->>'delivery_address', ''),
    NULLIF(p_order->>'delivery_address_label', ''),
    NULLIF(p_order->>'delivery_instructions', ''),
    NULLIF(p_order->>'delivery_lat', '')::numeric,
    NULLIF(p_order->>'delivery_lng', '')::numeric,
    NULLIF(p_order->>'location_map_url', ''),
    COALESCE(p_order->>'order_source', 'CUSTOMER_WEBSITE'),
    COALESCE(p_order->>'order_type', 'delivery'),
    COALESCE(p_order->>'status', 'NEW'),
    COALESCE(p_order->>'operational_mode', 'ONLINE_AUTOMATED'),
    COALESCE(p_order->>'automation_state', 'NEW_ONLINE'),
    NULLIF(p_order->>'acceptance_due_at', '')::timestamptz,
    NULLIF(p_order->>'prep_target_minutes', '')::integer,
    p_order->'menu_prep_breakdown',
    COALESCE(p_order->>'print_status', 'pending'),
    COALESCE(NULLIF(p_order->>'subtotal_pkr', '')::numeric, 0),
    COALESCE(NULLIF(p_order->>'discount_pkr', '')::numeric, 0),
    COALESCE(NULLIF(p_order->>'tax_pkr', '')::numeric, 0),
    COALESCE(NULLIF(p_order->>'delivery_fee_pkr', '')::numeric, 0),
    COALESCE(NULLIF(p_order->>'extra_charges_pkr', '')::numeric, 0),
    COALESCE(NULLIF(p_order->>'total_pkr', '')::numeric, 0),
    COALESCE(NULLIF(p_order->>'paid_pkr', '')::numeric, 0),
    COALESCE(p_order->>'payment_method', 'Cash'),
    COALESCE(p_order->>'payment_status', 'unpaid'),
    NULLIF(p_order->>'table_code', ''),
    NULLIF(p_order->>'table_label', ''),
    NULLIF(p_order->>'guest_count', '')::integer,
    NULLIF(p_order->>'notes', ''),
    COALESCE(p_order->'metadata', '{}'::jsonb)
  )
  ON CONFLICT (idempotency_key) DO UPDATE SET updated_at = public.orders.updated_at
  RETURNING * INTO v_created;

  IF jsonb_typeof(p_items) = 'array' AND jsonb_array_length(p_items) > 0 THEN
    FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
      INSERT INTO public.order_items (
        order_id, menu_item_id, name, variant_label, modifiers,
        unit_price_pkr, quantity, line_total_pkr, notes
      ) VALUES (
        v_created.id,
        NULLIF(v_item->>'menu_item_id', ''),
        COALESCE(v_item->>'name', 'Menu Item'),
        NULLIF(v_item->>'variant_label', ''),
        COALESCE(v_item->'modifiers', '[]'::jsonb),
        COALESCE(NULLIF(v_item->>'unit_price_pkr', '')::numeric, 0),
        GREATEST(1, COALESCE(NULLIF(v_item->>'quantity', '')::integer, 1)),
        COALESCE(NULLIF(v_item->>'line_total_pkr', '')::numeric, 0),
        NULLIF(v_item->>'notes', '')
      );
    END LOOP;
  END IF;

  INSERT INTO public.order_status_history (
    order_id, previous_status, new_status, actor_firebase_uid, actor_role, actor_name, reason
  ) VALUES (
    v_created.id,
    NULL,
    v_created.status,
    v_created.customer_firebase_uid,
    'customer',
    COALESCE(v_created.customer_name, 'Customer'),
    'Order placed'
  );

  RETURN jsonb_build_object(
    'ok', true,
    'duplicate', false,
    'id', v_created.id,
    'order_number', v_created.order_number
  );
END;
$$;

-- -----------------------------------------------------------------------------
-- 8. Refresh privacy-safe rider_delivery_assignments view (ZERO money columns!)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE VIEW public.rider_delivery_assignments
WITH (security_invoker = true) AS
SELECT
  ra.id,
  ra.order_id,
  ra.order_number,
  ra.rider_firebase_uid,
  ra.rider_name,
  ra.customer_name,
  ra.customer_phone,
  ra.delivery_address,
  ra.delivery_instructions,
  ra.delivery_lat,
  ra.delivery_lng,
  ra.location_map_url,
  ra.status,
  ra.decline_reason,
  ra.failure_reason,
  ra.assigned_at,
  ra.accepted_at,
  ra.picked_up_at,
  ra.delivered_at,
  ra.updated_at,
  o.order_type,
  (
    SELECT string_agg(oi.quantity::text || 'x ' || oi.name, ', ')
    FROM public.order_items oi
    WHERE oi.order_id = ra.order_id
  ) AS items_summary
FROM public.rider_assignments ra
LEFT JOIN public.orders o ON o.id = ra.order_id;

-- -----------------------------------------------------------------------------
-- 9. Performance Indexes justified by automation scheduler & rider portal queries
-- -----------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_orders_online_accept_due
  ON public.orders (operational_mode, status, acceptance_due_at)
  WHERE operational_mode = 'ONLINE_AUTOMATED' AND status = 'NEW';

CREATE INDEX IF NOT EXISTS idx_orders_online_prep_due
  ON public.orders (operational_mode, status, prep_due_at)
  WHERE operational_mode = 'ONLINE_AUTOMATED' AND status = 'PREPARING';

CREATE INDEX IF NOT EXISTS idx_orders_assigned_rider_active
  ON public.orders (assigned_rider_uid, status)
  WHERE assigned_rider_uid IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_rider_assignments_order_status
  ON public.rider_assignments (order_id, status);

CREATE INDEX IF NOT EXISTS idx_print_jobs_order_created
  ON public.print_jobs (order_id, status, created_at DESC);

-- -----------------------------------------------------------------------------
-- 10. RLS initPlan optimization for faster per-statement auth UID evaluation
--     (Keeps RLS strictly enabled; zero permissive USING (true) policies).
-- -----------------------------------------------------------------------------
DROP POLICY IF EXISTS rider_assignments_select_scoped ON public.rider_assignments;
CREATE POLICY rider_assignments_select_scoped
  ON public.rider_assignments FOR SELECT
  USING (
    rider_firebase_uid = (SELECT public.firebase_uid())
    OR public.has_staff_role(ARRAY['super_admin','admin','manager','counter','cashier'])
  );

-- Ensure Realtime publication includes key operational tables
DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.rider_assignments;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.orders;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.print_jobs;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.notifications;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
