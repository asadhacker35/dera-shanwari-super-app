-- =============================================================================
-- Dera Shanwari Super App — Migration 0003: Transactional Functions & Realtime
-- Atomic idempotent ordering, status workflow, table settlement, rider dispatch
-- =============================================================================

-- 1. Atomic daily sequential order number
CREATE OR REPLACE FUNCTION public.next_daily_order_sequence(p_date_key text)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_seq integer;
BEGIN
  INSERT INTO public.daily_order_counters (date_key, seq, updated_at)
  VALUES (p_date_key, 1, now())
  ON CONFLICT (date_key)
  DO UPDATE SET seq = public.daily_order_counters.seq + 1, updated_at = now()
  RETURNING seq INTO v_seq;
  RETURN v_seq;
END;
$$;

-- 2. Valid order status transitions (NEW -> ACCEPTED -> PREPARING -> READY -> ON_THE_WAY -> COMPLETED)
CREATE OR REPLACE FUNCTION public.is_valid_order_transition(p_from text, p_to text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE
    WHEN p_from = p_to THEN true
    WHEN p_from = 'NEW' AND p_to IN ('ACCEPTED','PREPARING','READY','CANCELLED','REJECTED') THEN true
    WHEN p_from = 'ACCEPTED' AND p_to IN ('PREPARING','READY','CANCELLED') THEN true
    WHEN p_from = 'PREPARING' AND p_to IN ('READY','COMPLETED','CANCELLED') THEN true
    WHEN p_from = 'READY' AND p_to IN ('ON_THE_WAY','COMPLETED','CANCELLED') THEN true
    WHEN p_from = 'ON_THE_WAY' AND p_to IN ('COMPLETED','CANCELLED') THEN true
    ELSE false
  END;
$$;

-- 3. Atomic status transition + audit trail
CREATE OR REPLACE FUNCTION public.transition_order_status(
  p_order_id uuid,
  p_new_status text,
  p_actor_uid text,
  p_actor_role text,
  p_actor_name text DEFAULT NULL,
  p_reason text DEFAULT NULL
)
RETURNS public.orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order public.orders;
  v_prev_status text;
BEGIN
  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ORDER_NOT_FOUND';
  END IF;

  v_prev_status := v_order.status;

  IF NOT public.is_valid_order_transition(v_prev_status, p_new_status) THEN
    RAISE EXCEPTION 'INVALID_ORDER_TRANSITION: % -> %', v_prev_status, p_new_status;
  END IF;

  UPDATE public.orders
  SET
    status = p_new_status,
    updated_by_uid = p_actor_uid,
    accepted_at = CASE WHEN p_new_status = 'ACCEPTED' THEN COALESCE(accepted_at, now()) ELSE accepted_at END,
    preparing_at = CASE WHEN p_new_status = 'PREPARING' THEN COALESCE(preparing_at, now()) ELSE preparing_at END,
    ready_at = CASE WHEN p_new_status = 'READY' THEN COALESCE(ready_at, now()) ELSE ready_at END,
    dispatched_at = CASE WHEN p_new_status = 'ON_THE_WAY' THEN COALESCE(dispatched_at, now()) ELSE dispatched_at END,
    completed_at = CASE WHEN p_new_status = 'COMPLETED' THEN COALESCE(completed_at, now()) ELSE completed_at END,
    cancelled_at = CASE WHEN p_new_status IN ('CANCELLED','REJECTED') THEN COALESCE(cancelled_at, now()) ELSE cancelled_at END,
    cancel_reason = CASE WHEN p_new_status IN ('CANCELLED','REJECTED') THEN COALESCE(p_reason, cancel_reason) ELSE cancel_reason END
  WHERE id = p_order_id
  RETURNING * INTO v_order;

  INSERT INTO public.order_status_history (
    order_id, previous_status, new_status, actor_firebase_uid, actor_role, actor_name, reason
  ) VALUES (
    p_order_id, v_prev_status, p_new_status, p_actor_uid, p_actor_role, p_actor_name, p_reason
  );

  RETURN v_order;
END;
$$;

-- 4. Atomic table bill settlement + automatic table release (Counter / Admin ONLY — Waiter rejected!)
CREATE OR REPLACE FUNCTION public.settle_table_bill_atomic(
  p_order_id uuid,
  p_table_id uuid,
  p_amount_pkr numeric,
  p_payment_method text,
  p_idempotency_key text,
  p_actor_uid text,
  p_actor_role text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order public.orders;
BEGIN
  IF p_actor_role NOT IN ('super_admin','admin','manager','counter','cashier') THEN
    RAISE EXCEPTION 'FORBIDDEN_TABLE_SETTLEMENT';
  END IF;

  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ORDER_NOT_FOUND';
  END IF;

  -- Idempotent payment insert
  INSERT INTO public.payments (
    order_id, idempotency_key, amount_pkr, payment_method, status, collected_by_uid, verified_at
  )
  VALUES (
    p_order_id, p_idempotency_key, GREATEST(0, p_amount_pkr), COALESCE(p_payment_method, 'Cash'), 'captured', p_actor_uid, now()
  )
  ON CONFLICT (idempotency_key) DO NOTHING;

  UPDATE public.orders
  SET
    paid_pkr = GREATEST(paid_pkr, LEAST(total_pkr, p_amount_pkr)),
    payment_method = COALESCE(p_payment_method, payment_method),
    payment_status = 'paid',
    status = 'COMPLETED',
    completed_at = COALESCE(completed_at, now()),
    updated_by_uid = p_actor_uid
  WHERE id = p_order_id
  RETURNING * INTO v_order;

  IF p_table_id IS NOT NULL THEN
    UPDATE public.restaurant_tables
    SET
      status = 'available',
      active_order_id = NULL,
      guest_count = 0,
      occupied_since = NULL
    WHERE id = p_table_id;
  END IF;

  INSERT INTO public.order_status_history (
    order_id, previous_status, new_status, actor_firebase_uid, actor_role, reason
  ) VALUES (
    p_order_id, v_order.status, 'COMPLETED', p_actor_uid, p_actor_role, 'Bill settled & table cleared'
  );

  INSERT INTO public.activity_logs (actor_firebase_uid, actor_role, action, entity_type, entity_id, details)
  VALUES (
    p_actor_uid,
    p_actor_role,
    'TABLE_BILL_SETTLED',
    'orders',
    p_order_id::text,
    jsonb_build_object('table_id', p_table_id, 'amount_pkr', p_amount_pkr, 'method', p_payment_method)
  );

  RETURN jsonb_build_object('ok', true, 'order_id', p_order_id, 'table_cleared', p_table_id IS NOT NULL);
END;
$$;

-- 5. Atomic rider assignment (strictly omits payment totals from rider_assignments)
CREATE OR REPLACE FUNCTION public.assign_rider_atomic(
  p_order_id uuid,
  p_rider_uid text,
  p_rider_name text,
  p_rider_phone text,
  p_actor_uid text,
  p_actor_role text
)
RETURNS public.rider_assignments
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order public.orders;
  v_assignment public.rider_assignments;
BEGIN
  IF p_actor_role NOT IN ('super_admin','admin','manager','counter','cashier') THEN
    RAISE EXCEPTION 'FORBIDDEN_RIDER_ASSIGNMENT';
  END IF;

  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ORDER_NOT_FOUND';
  END IF;

  UPDATE public.orders
  SET
    assigned_rider_uid = p_rider_uid,
    assigned_rider_name = p_rider_name,
    assigned_rider_phone = p_rider_phone,
    updated_by_uid = p_actor_uid
  WHERE id = p_order_id;

  INSERT INTO public.rider_assignments (
    order_id, order_number, rider_firebase_uid, rider_name, rider_phone,
    customer_name, customer_phone, delivery_address, delivery_instructions,
    delivery_lat, delivery_lng, location_map_url, status, assigned_by_uid
  )
  VALUES (
    v_order.id, v_order.order_number, p_rider_uid, p_rider_name, p_rider_phone,
    v_order.customer_name, v_order.customer_phone, v_order.delivery_address, v_order.delivery_instructions,
    v_order.delivery_lat, v_order.delivery_lng, v_order.location_map_url, 'assigned', p_actor_uid
  )
  ON CONFLICT (order_id, rider_firebase_uid)
  DO UPDATE SET
    status = 'assigned',
    rider_name = EXCLUDED.rider_name,
    rider_phone = EXCLUDED.rider_phone,
    updated_at = now()
  RETURNING * INTO v_assignment;

  RETURN v_assignment;
END;
$$;

-- 6. Duplicate-safe print job logger
CREATE OR REPLACE FUNCTION public.record_print_job_idempotent(
  p_idempotency_key text,
  p_order_id uuid,
  p_order_number text,
  p_job_type text,
  p_printer_channel text,
  p_order_revision integer,
  p_add_on_batch_id text,
  p_actor_uid text,
  p_actor_name text,
  p_payload jsonb DEFAULT '{}'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_existing public.print_jobs;
  v_inserted public.print_jobs;
BEGIN
  SELECT * INTO v_existing FROM public.print_jobs WHERE idempotency_key = p_idempotency_key LIMIT 1;
  IF FOUND THEN
    RETURN jsonb_build_object('ok', true, 'duplicate', true, 'id', v_existing.id, 'status', v_existing.status);
  END IF;

  INSERT INTO public.print_jobs (
    idempotency_key, order_id, order_number, job_type, printer_channel,
    order_revision, add_on_batch_id, status, requested_by_uid, requested_by_name, payload
  )
  VALUES (
    p_idempotency_key, p_order_id, p_order_number, p_job_type, p_printer_channel,
    GREATEST(1, COALESCE(p_order_revision, 1)), p_add_on_batch_id, 'queued', p_actor_uid, p_actor_name, COALESCE(p_payload, '{}'::jsonb)
  )
  RETURNING * INTO v_inserted;

  RETURN jsonb_build_object('ok', true, 'duplicate', false, 'id', v_inserted.id, 'status', v_inserted.status);
END;
$$;

-- Enable Supabase Realtime publication safely (idempotent)
DO $$
DECLARE
  tbl text;
  realtime_tables text[] := ARRAY['orders','restaurant_tables','rider_assignments','order_status_history','print_jobs','notifications'];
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
