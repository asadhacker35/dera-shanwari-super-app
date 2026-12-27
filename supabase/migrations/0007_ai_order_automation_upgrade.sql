-- =============================================================================
-- Dera Shanwari Super App — 0007: AI Order Automation Upgrade (Repaired)
-- =============================================================================
-- Safe, additive, idempotent migration. Preserves ALL existing production data.
-- Execution order: 0001 -> 0002 -> 0003 -> 0005 -> 0006 -> 0007 -> 0008
-- Verification:    0004 (read-only checks)
--
-- Canonical Order Statuses (strictly lowercase, matching live production rows):
--   pending, accepted, preparing, ready, dispatched, delivered, completed, cancelled
--
-- Security invariants:
--   - RLS remains strictly ENABLED on every operational table.
--   - Zero unrestricted USING (true) or WITH CHECK (true) policies.
--   - All SECURITY DEFINER RPCs pin SET search_path = public, verify caller
--     authorization (service_role or DB-backed staff roles), and restrict
--     EXECUTE to service_role only.
--   - rider_delivery_assignments view uses security_invoker = true, revokes
--     anon, and NEVER exposes payment amounts, prices, totals, or revenue.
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

CREATE INDEX IF NOT EXISTS idx_menu_item_prep_times_station
  ON public.menu_item_prep_times (kitchen_station);

CREATE OR REPLACE FUNCTION public.touch_menu_item_prep_times_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_menu_item_prep_times_updated_at ON public.menu_item_prep_times;
CREATE TRIGGER trg_menu_item_prep_times_updated_at
  BEFORE UPDATE ON public.menu_item_prep_times
  FOR EACH ROW
  EXECUTE FUNCTION public.touch_menu_item_prep_times_updated_at();

ALTER TABLE public.menu_item_prep_times ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.menu_item_prep_times FROM anon;

DROP POLICY IF EXISTS menu_prep_times_select_staff ON public.menu_item_prep_times;
CREATE POLICY menu_prep_times_select_staff
  ON public.menu_item_prep_times FOR SELECT
  TO authenticated
  USING (
    public.has_staff_role(ARRAY['super_admin','admin','manager','counter','cashier','kitchen','waiter'])
  );

DROP POLICY IF EXISTS menu_prep_times_write_admin ON public.menu_item_prep_times;
CREATE POLICY menu_prep_times_write_admin
  ON public.menu_item_prep_times FOR ALL
  TO authenticated
  USING (public.has_staff_role(ARRAY['super_admin','admin','manager']))
  WITH CHECK (public.has_staff_role(ARRAY['super_admin','admin','manager']));

-- -----------------------------------------------------------------------------
-- 4. Reconcile notifications & print_jobs columns and CHECK constraints
--    safely (NOT VALID fallback protects any pre-existing historical rows).
-- -----------------------------------------------------------------------------
ALTER TABLE public.notifications
  ADD COLUMN IF NOT EXISTS event_type text NOT NULL DEFAULT 'system',
  ADD COLUMN IF NOT EXISTS body text NOT NULL DEFAULT '';

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.table_constraints
    WHERE table_schema = 'public' AND table_name = 'notifications'
      AND constraint_name = 'notifications_target_portal_check'
  ) THEN
    ALTER TABLE public.notifications DROP CONSTRAINT notifications_target_portal_check;
  END IF;
  BEGIN
    ALTER TABLE public.notifications
      ADD CONSTRAINT notifications_target_portal_check
      CHECK (target_portal IN ('customer', 'counter', 'waiter', 'rider', 'admin', 'kitchen'));
  EXCEPTION WHEN check_violation THEN
    ALTER TABLE public.notifications
      ADD CONSTRAINT notifications_target_portal_check
      CHECK (target_portal IN ('customer', 'counter', 'waiter', 'rider', 'admin', 'kitchen')) NOT VALID;
  END;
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
  BEGIN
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
  EXCEPTION WHEN check_violation THEN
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
      )) NOT VALID;
  END;
END $$;

-- -----------------------------------------------------------------------------
-- 5. Hardened Atomic Order Acceptance RPC
--    - Canonical lowercase statuses ('pending' -> 'accepted')
--    - Verified caller authorization (service_role or DB-backed staff roles)
--    - FOR UPDATE row lock prevents duplicate acceptance
--    - Restricts EXECUTE to service_role only
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.accept_order_atomic(
  p_order_id uuid,
  p_actor_uid text,
  p_actor_role text DEFAULT 'counter',
  p_acceptance_mode text DEFAULT 'manual',
  p_prep_minutes integer DEFAULT 18,
  p_prep_breakdown jsonb DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order public.orders%ROWTYPE;
  v_now timestamptz := now();
  v_prep_min integer := GREATEST(3, LEAST(180, COALESCE(p_prep_minutes, 18)));
  v_mode text := CASE WHEN lower(COALESCE(p_acceptance_mode, 'manual')) = 'auto' THEN 'auto' ELSE 'manual' END;
  v_role text := lower(COALESCE(NULLIF(btrim(p_actor_role), ''), 'counter'));
  v_jwt_role text := lower(COALESCE(NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', ''));
  v_caller_uid text := public.firebase_uid();
  v_current_status text;
  v_is_service boolean := (current_user IN ('service_role', 'postgres', 'supabase_admin') OR v_jwt_role = 'service_role');
BEGIN
  IF NOT v_is_service THEN
    IF v_caller_uid IS NULL OR NOT public.has_staff_role(ARRAY['super_admin','admin','manager','counter','cashier','kitchen']) THEN
      RAISE EXCEPTION 'FORBIDDEN_ACCEPT_ORDER: caller is not authorized to accept orders';
    END IF;
    p_actor_uid := v_caller_uid;
  END IF;

  IF v_role NOT IN ('system', 'super_admin', 'admin', 'manager', 'counter', 'cashier', 'kitchen') THEN
    RAISE EXCEPTION 'FORBIDDEN_ACCEPT_ORDER: role % cannot accept orders', v_role;
  END IF;

  SELECT * INTO v_order
  FROM public.orders
  WHERE id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'ORDER_NOT_FOUND');
  END IF;

  v_current_status := lower(COALESCE(v_order.status, 'pending'));

  IF v_current_status IN ('cancelled', 'rejected', 'completed', 'delivered') THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'ORDER_ALREADY_TERMINAL', 'status', v_current_status);
  END IF;

  IF v_order.kitchen_hold = true AND v_mode = 'auto' THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'ORDER_ON_HOLD', 'status', v_current_status);
  END IF;

  -- Idempotent guard: already accepted or further along (only 'pending' / legacy 'new' transitions to 'accepted')
  IF v_current_status NOT IN ('pending', 'new') THEN
    RETURN jsonb_build_object(
      'ok', true,
      'already_accepted', true,
      'status', v_current_status,
      'order_id', v_order.id
    );
  END IF;

  UPDATE public.orders
  SET
    status = 'accepted',
    acceptance_mode = v_mode,
    accepted_at = COALESCE(accepted_at, v_now),
    auto_accepted_at = CASE WHEN v_mode = 'auto' THEN COALESCE(auto_accepted_at, v_now) ELSE auto_accepted_at END,
    automation_state = CASE
      WHEN COALESCE(operational_mode, 'LOCAL_HUMAN') = 'ONLINE_AUTOMATED' THEN 'AUTO_ACCEPTED'
      ELSE automation_state
    END,
    prep_target_minutes = v_prep_min,
    menu_prep_breakdown = COALESCE(p_prep_breakdown, menu_prep_breakdown),
    updated_by_uid = p_actor_uid,
    updated_at = v_now
  WHERE id = p_order_id;

  INSERT INTO public.order_status_history (
    order_id,
    from_status,
    to_status,
    actor_firebase_uid,
    actor_role,
    reason,
    metadata
  ) VALUES (
    p_order_id,
    v_current_status,
    'accepted',
    p_actor_uid,
    v_role,
    CASE WHEN v_mode = 'auto' THEN 'Countdown expired — auto accepted' ELSE 'Manually accepted' END,
    jsonb_build_object('acceptance_mode', v_mode, 'prep_minutes', v_prep_min)
  );

  RETURN jsonb_build_object(
    'ok', true,
    'already_accepted', false,
    'status', 'accepted',
    'order_id', p_order_id,
    'accepted_at', v_now,
    'prep_target_minutes', v_prep_min
  );
END;
$$;

REVOKE ALL ON FUNCTION public.accept_order_atomic(uuid, text, text, text, integer, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.accept_order_atomic(uuid, text, text, text, integer, jsonb) TO service_role;

-- -----------------------------------------------------------------------------
-- 6. Hardened Atomic Rider Assignment RPC
--    - FOR UPDATE + pg_advisory_xact_lock prevents concurrent race assignments
--    - Verifies caller auth, approved rider status, and blocks reassigning
--      orders already picked_up or delivered
--    - Synchronizes rider_assignments + delivery_records + orders
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.assign_rider_atomic(
  p_order_id uuid,
  p_rider_firebase_uid text,
  p_rider_name text DEFAULT NULL,
  p_actor_firebase_uid text DEFAULT 'system',
  p_actor_role text DEFAULT 'counter',
  p_notes text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order public.orders%ROWTYPE;
  v_existing public.rider_assignments%ROWTYPE;
  v_now timestamptz := now();
  v_role text := lower(COALESCE(NULLIF(btrim(p_actor_role), ''), 'counter'));
  v_jwt_role text := lower(COALESCE(NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', ''));
  v_caller_uid text := public.firebase_uid();
  v_is_service boolean := (current_user IN ('service_role', 'postgres', 'supabase_admin') OR v_jwt_role = 'service_role');
  v_rider_status text;
  v_assignment_id uuid;
  v_current_status text;
BEGIN
  IF NOT v_is_service THEN
    IF v_caller_uid IS NULL OR NOT public.has_staff_role(ARRAY['super_admin','admin','manager','counter','cashier']) THEN
      RAISE EXCEPTION 'FORBIDDEN_RIDER_ASSIGNMENT: caller is not authorized to assign riders';
    END IF;
    p_actor_firebase_uid := v_caller_uid;
  END IF;

  IF v_role NOT IN ('system', 'super_admin', 'admin', 'manager', 'counter', 'cashier') THEN
    RAISE EXCEPTION 'FORBIDDEN_RIDER_ASSIGNMENT: role % cannot assign riders', v_role;
  END IF;

  IF NULLIF(btrim(COALESCE(p_rider_firebase_uid, '')), '') IS NULL THEN
    RAISE EXCEPTION 'INVALID_RIDER_UID';
  END IF;

  -- Check rider_availability eligibility if a record exists for this rider
  SELECT lower(COALESCE(status, 'approved')) INTO v_rider_status
  FROM public.rider_availability
  WHERE rider_firebase_uid = p_rider_firebase_uid
  LIMIT 1;

  IF v_rider_status IS NOT NULL AND v_rider_status IN ('suspended', 'blocked', 'rejected', 'inactive') THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'RIDER_NOT_ELIGIBLE', 'rider_status', v_rider_status);
  END IF;

  -- Transaction-scoped advisory lock per order_id to prevent concurrent double-assignment
  PERFORM pg_advisory_xact_lock(hashtext('assign_rider:' || p_order_id::text));

  SELECT * INTO v_order
  FROM public.orders
  WHERE id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'ORDER_NOT_FOUND');
  END IF;

  v_current_status := lower(COALESCE(v_order.status, 'pending'));

  IF v_current_status IN ('cancelled', 'rejected', 'completed', 'delivered') THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'ORDER_ALREADY_TERMINAL', 'status', v_current_status);
  END IF;

  -- Block reassigning an order that is already picked_up or delivered
  SELECT * INTO v_existing
  FROM public.rider_assignments
  WHERE order_id = p_order_id
    AND status IN ('picked_up', 'on_the_way', 'delivered')
  ORDER BY assigned_at DESC
  LIMIT 1;

  IF FOUND THEN
    RETURN jsonb_build_object(
      'ok', false,
      'reason', 'ORDER_ALREADY_PICKED_UP_OR_DELIVERED',
      'assignment_id', v_existing.id,
      'rider_firebase_uid', v_existing.rider_firebase_uid
    );
  END IF;

  -- Cancel any prior unpicked assignment for a different rider
  UPDATE public.rider_assignments
  SET status = 'reassigned', updated_at = v_now
  WHERE order_id = p_order_id
    AND rider_firebase_uid IS DISTINCT FROM p_rider_firebase_uid
    AND status IN ('assigned', 'accepted');

  -- Upsert active assignment for target rider
  SELECT id INTO v_assignment_id
  FROM public.rider_assignments
  WHERE order_id = p_order_id
    AND rider_firebase_uid = p_rider_firebase_uid
  ORDER BY assigned_at DESC
  LIMIT 1;

  IF v_assignment_id IS NOT NULL THEN
    UPDATE public.rider_assignments
    SET
      rider_name = COALESCE(NULLIF(btrim(p_rider_name), ''), rider_name, 'Rider'),
      status = 'assigned',
      assigned_by_uid = p_actor_firebase_uid,
      notes = COALESCE(p_notes, notes),
      assigned_at = v_now,
      updated_at = v_now
    WHERE id = v_assignment_id;
  ELSE
    INSERT INTO public.rider_assignments (
      order_id,
      rider_firebase_uid,
      rider_name,
      delivery_address,
      status,
      assigned_by_uid,
      notes,
      assigned_at,
      updated_at
    ) VALUES (
      p_order_id,
      p_rider_firebase_uid,
      COALESCE(NULLIF(btrim(p_rider_name), ''), 'Rider'),
      COALESCE(v_order.delivery_address, ''),
      'assigned',
      p_actor_firebase_uid,
      p_notes,
      v_now,
      v_now
    )
    RETURNING id INTO v_assignment_id;
  END IF;

  -- Sync delivery_records
  IF EXISTS (SELECT 1 FROM public.delivery_records WHERE order_id = p_order_id) THEN
    UPDATE public.delivery_records
    SET
      rider_firebase_uid = p_rider_firebase_uid,
      status = 'assigned',
      updated_at = v_now
    WHERE order_id = p_order_id;
  ELSE
    INSERT INTO public.delivery_records (
      order_id,
      rider_firebase_uid,
      status,
      metadata
    ) VALUES (
      p_order_id,
      p_rider_firebase_uid,
      'assigned',
      jsonb_build_object('assigned_by', p_actor_firebase_uid, 'assignment_id', v_assignment_id)
    );
  END IF;

  -- Update parent order rider linkage
  UPDATE public.orders
  SET
    rider_firebase_uid = p_rider_firebase_uid,
    rider_assigned_at = v_now,
    automation_state = CASE
      WHEN COALESCE(operational_mode, 'LOCAL_HUMAN') = 'ONLINE_AUTOMATED' THEN 'RIDER_ASSIGNED'
      ELSE automation_state
    END,
    updated_by_uid = p_actor_firebase_uid,
    updated_at = v_now
  WHERE id = p_order_id;

  INSERT INTO public.order_status_history (
    order_id,
    from_status,
    to_status,
    actor_firebase_uid,
    actor_role,
    reason,
    metadata
  ) VALUES (
    p_order_id,
    v_current_status,
    v_current_status,
    p_actor_firebase_uid,
    v_role,
    'Rider assigned: ' || COALESCE(NULLIF(btrim(p_rider_name), ''), p_rider_firebase_uid),
    jsonb_build_object('rider_firebase_uid', p_rider_firebase_uid, 'assignment_id', v_assignment_id)
  );

  RETURN jsonb_build_object(
    'ok', true,
    'assignment_id', v_assignment_id,
    'order_id', p_order_id,
    'rider_firebase_uid', p_rider_firebase_uid,
    'assigned_at', v_now
  );
END;
$$;

REVOKE ALL ON FUNCTION public.assign_rider_atomic(uuid, text, text, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.assign_rider_atomic(uuid, text, text, text, text, text) TO service_role;

-- -----------------------------------------------------------------------------
-- 7. Hardened Atomic Order + Order Items Creation RPC
--    - Concurrency-safe with pg_advisory_xact_lock on idempotency_key
--    - Canonical lowercase statuses
--    - Live schema compatible order_items (line_id, item_external_id, UUID-safe menu_item_id)
--    - Restricts EXECUTE to service_role only
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.create_order_atomic(
  p_order jsonb,
  p_items jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_jwt_role text := lower(COALESCE(NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', ''));
  v_is_service boolean := (current_user IN ('service_role', 'postgres', 'supabase_admin') OR v_jwt_role = 'service_role');
  v_idempotency_key text;
  v_external_id text;
  v_existing_id uuid;
  v_order_id uuid;
  v_order_type text;
  v_status text;
  v_item jsonb;
  v_item_idx integer := 0;
  v_item_qty integer;
  v_item_unit numeric;
  v_item_raw_id text;
  v_item_uuid uuid;
  v_line_id text;
  v_now timestamptz := now();
BEGIN
  IF NOT v_is_service THEN
    RAISE EXCEPTION 'FORBIDDEN_CREATE_ORDER_ATOMIC: must be called via server-verified backend';
  END IF;

  IF p_order IS NULL OR jsonb_typeof(p_order) <> 'object' THEN
    RAISE EXCEPTION 'INVALID_ORDER_PAYLOAD';
  END IF;

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'ORDER_REQUIRES_AT_LEAST_ONE_ITEM';
  END IF;

  v_external_id := COALESCE(NULLIF(btrim(p_order ->> 'external_id'), ''), 'ord_' || replace(gen_random_uuid()::text, '-', ''));
  v_idempotency_key := COALESCE(NULLIF(btrim(p_order ->> 'idempotency_key'), ''), v_external_id);

  -- Prevent duplicate concurrent order creation for same idempotency key
  PERFORM pg_advisory_xact_lock(hashtext('create_order:' || v_idempotency_key));

  SELECT id INTO v_existing_id
  FROM public.orders
  WHERE idempotency_key = v_idempotency_key
     OR external_id = v_external_id
  LIMIT 1;

  IF v_existing_id IS NOT NULL THEN
    RETURN jsonb_build_object(
      'ok', true,
      'duplicate', true,
      'order_id', v_existing_id,
      'external_id', v_external_id,
      'idempotency_key', v_idempotency_key
    );
  END IF;

  -- Validate every line item before inserting parent order
  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    v_item_qty := COALESCE((v_item ->> 'quantity')::integer, 0);
    v_item_unit := COALESCE((v_item ->> 'unit_price_pkr')::numeric, -1);
    IF v_item_qty <= 0 THEN
      RAISE EXCEPTION 'INVALID_ITEM_QUANTITY: %', v_item_qty;
    END IF;
    IF v_item_unit < 0 THEN
      RAISE EXCEPTION 'INVALID_ITEM_UNIT_PRICE: %', v_item_unit;
    END IF;
  END LOOP;

  v_order_type := lower(COALESCE(NULLIF(btrim(p_order ->> 'order_type'), ''), 'delivery'));
  IF v_order_type NOT IN ('delivery', 'takeaway', 'dine_in') THEN
    RAISE EXCEPTION 'INVALID_ORDER_TYPE: %', v_order_type;
  END IF;

  v_status := lower(COALESCE(NULLIF(btrim(p_order ->> 'status'), ''), 'pending'));
  IF v_status = 'new' THEN
    v_status := 'pending';
  ELSIF v_status = 'on_the_way' THEN
    v_status := 'dispatched';
  ELSIF v_status = 'rejected' THEN
    v_status := 'cancelled';
  ELSIF v_status NOT IN ('pending', 'accepted', 'preparing', 'ready', 'dispatched', 'delivered', 'completed', 'cancelled') THEN
    v_status := 'pending';
  END IF;

  INSERT INTO public.orders (
    external_id,
    idempotency_key,
    order_number,
    order_type,
    order_source,
    operational_mode,
    automation_state,
    status,
    customer_firebase_uid,
    customer_name,
    customer_phone,
    delivery_address,
    payment_method,
    payment_status,
    subtotal_pkr,
    tax_pkr,
    delivery_fee_pkr,
    discount_pkr,
    total_pkr,
    paid_pkr,
    notes,
    metadata,
    updated_by_uid,
    created_at,
    updated_at
  ) VALUES (
    v_external_id,
    v_idempotency_key,
    COALESCE(NULLIF(btrim(p_order ->> 'order_number'), ''), 'DS-' || to_char(v_now, 'HH24MI') || '-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 4)),
    v_order_type,
    COALESCE(NULLIF(btrim(p_order ->> 'order_source'), ''), 'customer_web'),
    COALESCE(NULLIF(btrim(p_order ->> 'operational_mode'), ''), 'ONLINE_AUTOMATED'),
    COALESCE(NULLIF(btrim(p_order ->> 'automation_state'), ''), 'NEW_ONLINE'),
    v_status,
    NULLIF(btrim(p_order ->> 'customer_firebase_uid'), ''),
    COALESCE(NULLIF(btrim(p_order ->> 'customer_name'), ''), 'Guest'),
    COALESCE(NULLIF(btrim(p_order ->> 'customer_phone'), ''), ''),
    COALESCE(p_order ->> 'delivery_address', ''),
    COALESCE(NULLIF(btrim(p_order ->> 'payment_method'), ''), 'Cash on Delivery'),
    lower(COALESCE(NULLIF(btrim(p_order ->> 'payment_status'), ''), 'unpaid')),
    GREATEST(0, ROUND(COALESCE((p_order ->> 'subtotal_pkr')::numeric, 0))::integer),
    GREATEST(0, ROUND(COALESCE((p_order ->> 'tax_pkr')::numeric, 0))::integer),
    GREATEST(0, ROUND(COALESCE((p_order ->> 'delivery_fee_pkr')::numeric, 0))::integer),
    GREATEST(0, ROUND(COALESCE((p_order ->> 'discount_pkr')::numeric, 0))::integer),
    GREATEST(0, ROUND(COALESCE((p_order ->> 'total_pkr')::numeric, 0))::integer),
    GREATEST(0, ROUND(COALESCE((p_order ->> 'paid_pkr')::numeric, 0))::integer),
    p_order ->> 'notes',
    COALESCE(p_order -> 'metadata', '{}'::jsonb),
    NULLIF(btrim(p_order ->> 'updated_by_uid'), ''),
    v_now,
    v_now
  )
  RETURNING id INTO v_order_id;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    v_item_idx := v_item_idx + 1;
    v_item_raw_id := NULLIF(btrim(COALESCE(v_item ->> 'item_external_id', v_item ->> 'menu_item_id', '')), '');
    v_line_id := COALESCE(NULLIF(btrim(v_item ->> 'line_id'), ''), v_external_id || '_line_' || v_item_idx::text);
    IF v_item_raw_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' THEN
      v_item_uuid := v_item_raw_id::uuid;
    ELSE
      v_item_uuid := NULL;
    END IF;

    INSERT INTO public.order_items (
      order_id,
      line_id,
      item_external_id,
      menu_item_id,
      name,
      variant_label,
      quantity,
      unit_price_pkr,
      line_total_pkr,
      modifiers
    ) VALUES (
      v_order_id,
      v_line_id,
      COALESCE(v_item_raw_id, v_line_id),
      v_item_uuid,
      COALESCE(NULLIF(btrim(v_item ->> 'name'), ''), 'Menu Item'),
      NULLIF(btrim(v_item ->> 'variant_label'), ''),
      COALESCE((v_item ->> 'quantity')::integer, 1),
      GREATEST(0, ROUND(COALESCE((v_item ->> 'unit_price_pkr')::numeric, 0))::integer),
      GREATEST(0, ROUND(COALESCE((v_item ->> 'line_total_pkr')::numeric, 0))::integer),
      COALESCE(v_item -> 'modifiers', '[]'::jsonb)
    );
  END LOOP;

  INSERT INTO public.order_status_history (
    order_id,
    from_status,
    to_status,
    actor_firebase_uid,
    actor_role,
    reason,
    metadata
  ) VALUES (
    v_order_id,
    NULL,
    v_status,
    COALESCE(NULLIF(btrim(p_order ->> 'customer_firebase_uid'), ''), NULLIF(btrim(p_order ->> 'updated_by_uid'), ''), 'system'),
    COALESCE(NULLIF(btrim(p_order ->> 'actor_role'), ''), 'customer'),
    'Order created atomically',
    jsonb_build_object('idempotency_key', v_idempotency_key, 'item_count', v_item_idx)
  );

  RETURN jsonb_build_object(
    'ok', true,
    'duplicate', false,
    'order_id', v_order_id,
    'external_id', v_external_id,
    'idempotency_key', v_idempotency_key,
    'status', v_status
  );
END;
$$;

REVOKE ALL ON FUNCTION public.create_order_atomic(jsonb, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_order_atomic(jsonb, jsonb) TO service_role;

-- -----------------------------------------------------------------------------
-- 8. Privacy-Safe Rider Delivery View (ZERO financial columns, security_invoker)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE VIEW public.rider_delivery_assignments
WITH (security_invoker = true) AS
SELECT
  ra.id AS assignment_id,
  ra.order_id,
  o.external_id AS order_external_id,
  o.order_number,
  o.order_type,
  o.status AS order_status,
  ra.rider_firebase_uid,
  ra.rider_name,
  ra.status AS assignment_status,
  o.customer_name,
  o.customer_phone,
  COALESCE(NULLIF(ra.delivery_address, ''), o.delivery_address, '') AS delivery_address,
  o.notes AS delivery_notes,
  ra.assigned_at,
  ra.accepted_at,
  ra.picked_up_at,
  ra.delivered_at,
  ra.updated_at
FROM public.rider_assignments ra
JOIN public.orders o ON o.id = ra.order_id;

REVOKE ALL ON public.rider_delivery_assignments FROM anon;
GRANT SELECT ON public.rider_delivery_assignments TO authenticated;

-- -----------------------------------------------------------------------------
-- 9. Scoped Rider Assignments RLS Policy & Lowercase Partial Performance Indexes
-- -----------------------------------------------------------------------------
DROP POLICY IF EXISTS rider_assignments_select_scoped ON public.rider_assignments;
CREATE POLICY rider_assignments_select_scoped
  ON public.rider_assignments FOR SELECT
  TO authenticated
  USING (
    rider_firebase_uid = public.firebase_uid()
    OR public.has_staff_role(ARRAY['super_admin','admin','manager','counter','cashier','waiter'])
  );

CREATE INDEX IF NOT EXISTS idx_orders_pending_acceptance
  ON public.orders (created_at ASC)
  WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS idx_orders_preparing_due
  ON public.orders (prep_due_at ASC)
  WHERE status = 'preparing';

-- -----------------------------------------------------------------------------
-- 10. Idempotent Realtime Publication Registration
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  v_tbl text;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    FOREACH v_tbl IN ARRAY ARRAY[
      'orders', 'order_items', 'restaurant_tables', 'rider_assignments',
      'delivery_records', 'print_jobs', 'notifications', 'automation_settings',
      'automation_logs', 'menu_item_prep_times'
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
