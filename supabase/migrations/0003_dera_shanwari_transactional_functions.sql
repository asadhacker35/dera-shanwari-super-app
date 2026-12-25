-- =============================================================================
-- Dera Shanwari Super App — Migration 0003: Transactional Functions & Realtime
-- Atomic idempotent ordering, status workflow, table settlement, rider dispatch,
-- delivery milestone logging, print job deduplication, and Realtime publication.
-- Security: All privileged SECURITY DEFINER RPCs are REVOKEd from PUBLIC/anon/
-- authenticated and GRANTed strictly to service_role (Express server only).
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

-- 3. Atomic status transition + immutable audit trail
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
    order_revision = order_revision + 1,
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

-- 4. Atomic table bill settlement + automatic table release (Counter / Admin ONLY — Waiter rejected)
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
  v_prev_status text;
BEGIN
  IF p_actor_role NOT IN ('super_admin','admin','manager','counter','cashier') THEN
    RAISE EXCEPTION 'FORBIDDEN_TABLE_SETTLEMENT';
  END IF;

  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ORDER_NOT_FOUND';
  END IF;

  -- Capture previous status BEFORE updating the order row
  v_prev_status := v_order.status;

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
    order_revision = order_revision + 1,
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
    p_order_id, v_prev_status, 'COMPLETED', p_actor_uid, p_actor_role, 'Bill settled & table cleared'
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

  RETURN jsonb_build_object('ok', true, 'order_id', p_order_id, 'previous_status', v_prev_status, 'table_cleared', p_table_id IS NOT NULL);
END;
$$;

-- 5. Atomic rider assignment (strictly omits payment totals from rider_assignments & delivery_records)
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

  INSERT INTO public.delivery_records (
    order_id, rider_assignment_id, order_number, rider_firebase_uid, rider_name,
    delivery_status, latitude, longitude
  )
  VALUES (
    v_order.id, v_assignment.id, v_order.order_number, p_rider_uid, p_rider_name,
    'assigned', v_order.delivery_lat, v_order.delivery_lng
  );

  INSERT INTO public.activity_logs (actor_firebase_uid, actor_role, action, entity_type, entity_id, details)
  VALUES (
    p_actor_uid,
    p_actor_role,
    'RIDER_ASSIGNED',
    'rider_assignments',
    v_assignment.id::text,
    jsonb_build_object('order_id', v_order.id, 'order_number', v_order.order_number, 'rider_uid', p_rider_uid)
  );

  RETURN v_assignment;
END;
$$;

-- 6. Atomic delivery milestone logger (updates rider_assignments + delivery_records + order status)
CREATE OR REPLACE FUNCTION public.record_delivery_milestone(
  p_assignment_id uuid,
  p_rider_uid text,
  p_new_status text,
  p_latitude numeric DEFAULT NULL,
  p_longitude numeric DEFAULT NULL,
  p_note text DEFAULT NULL,
  p_proof_photo_url text DEFAULT NULL,
  p_reason text DEFAULT NULL
)
RETURNS public.rider_assignments
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_assignment public.rider_assignments;
  v_order public.orders;
  v_prev_order_status text;
  v_target_order_status text;
BEGIN
  IF p_new_status NOT IN ('accepted','picked_up','delivered','failed','declined') THEN
    RAISE EXCEPTION 'INVALID_DELIVERY_STATUS: %', p_new_status;
  END IF;

  SELECT * INTO v_assignment
  FROM public.rider_assignments
  WHERE id = p_assignment_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ASSIGNMENT_NOT_FOUND';
  END IF;

  IF v_assignment.rider_firebase_uid <> p_rider_uid THEN
    RAISE EXCEPTION 'FORBIDDEN_RIDER_OWNERSHIP';
  END IF;

  UPDATE public.rider_assignments
  SET
    status = p_new_status,
    accepted_at = CASE WHEN p_new_status = 'accepted' THEN COALESCE(accepted_at, now()) ELSE accepted_at END,
    picked_up_at = CASE WHEN p_new_status = 'picked_up' THEN COALESCE(picked_up_at, now()) ELSE picked_up_at END,
    delivered_at = CASE WHEN p_new_status = 'delivered' THEN COALESCE(delivered_at, now()) ELSE delivered_at END,
    decline_reason = CASE WHEN p_new_status = 'declined' THEN COALESCE(p_reason, decline_reason) ELSE decline_reason END,
    failure_reason = CASE WHEN p_new_status = 'failed' THEN COALESCE(p_reason, failure_reason) ELSE failure_reason END
  WHERE id = p_assignment_id
  RETURNING * INTO v_assignment;

  INSERT INTO public.delivery_records (
    order_id, rider_assignment_id, order_number, rider_firebase_uid, rider_name,
    delivery_status, latitude, longitude, proof_note, proof_photo_url, failure_reason,
    dispatched_at, delivered_at
  )
  VALUES (
    v_assignment.order_id, v_assignment.id, v_assignment.order_number,
    v_assignment.rider_firebase_uid, v_assignment.rider_name,
    p_new_status, p_latitude, p_longitude, p_note, p_proof_photo_url,
    CASE WHEN p_new_status IN ('failed','declined') THEN p_reason ELSE NULL END,
    CASE WHEN p_new_status = 'picked_up' THEN now() ELSE NULL END,
    CASE WHEN p_new_status = 'delivered' THEN now() ELSE NULL END
  );

  -- Mirror delivery progression onto parent order safely
  IF p_new_status IN ('picked_up', 'delivered') THEN
    SELECT * INTO v_order FROM public.orders WHERE id = v_assignment.order_id FOR UPDATE;
    IF FOUND THEN
      v_prev_order_status := v_order.status;
      v_target_order_status := CASE WHEN p_new_status = 'picked_up' THEN 'ON_THE_WAY' ELSE 'COMPLETED' END;
      IF public.is_valid_order_transition(v_prev_order_status, v_target_order_status) THEN
        UPDATE public.orders
        SET
          status = v_target_order_status,
          updated_by_uid = p_rider_uid,
          order_revision = order_revision + 1,
          dispatched_at = CASE WHEN v_target_order_status = 'ON_THE_WAY' THEN COALESCE(dispatched_at, now()) ELSE dispatched_at END,
          completed_at = CASE WHEN v_target_order_status = 'COMPLETED' THEN COALESCE(completed_at, now()) ELSE completed_at END
        WHERE id = v_order.id;

        INSERT INTO public.order_status_history (
          order_id, previous_status, new_status, actor_firebase_uid, actor_role, actor_name, reason
        ) VALUES (
          v_order.id, v_prev_order_status, v_target_order_status, p_rider_uid, 'rider', v_assignment.rider_name,
          COALESCE(p_note, 'Rider marked ' || p_new_status)
        );
      END IF;
    END IF;
  END IF;

  RETURN v_assignment;
END;
$$;

-- 7. Duplicate-safe print job logger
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

-- -----------------------------------------------------------------------------
-- Lock down EXECUTE on all privileged SECURITY DEFINER RPCs to service_role ONLY
-- (Prevents direct browser/anon invocation bypassing Express Firebase Auth + RBAC)
-- -----------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.next_daily_order_sequence(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.next_daily_order_sequence(text) TO service_role;

REVOKE ALL ON FUNCTION public.transition_order_status(uuid, text, text, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.transition_order_status(uuid, text, text, text, text, text) TO service_role;

REVOKE ALL ON FUNCTION public.settle_table_bill_atomic(uuid, uuid, numeric, text, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.settle_table_bill_atomic(uuid, uuid, numeric, text, text, text, text) TO service_role;

REVOKE ALL ON FUNCTION public.assign_rider_atomic(uuid, text, text, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.assign_rider_atomic(uuid, text, text, text, text, text) TO service_role;

REVOKE ALL ON FUNCTION public.record_delivery_milestone(uuid, text, text, numeric, numeric, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_delivery_milestone(uuid, text, text, numeric, numeric, text, text, text) TO service_role;

REVOKE ALL ON FUNCTION public.record_print_job_idempotent(text, uuid, text, text, text, integer, text, text, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_print_job_idempotent(text, uuid, text, text, text, integer, text, text, text, jsonb) TO service_role;

-- -----------------------------------------------------------------------------
-- Enable Supabase Realtime publication safely (idempotent)
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  tbl text;
  realtime_tables text[] := ARRAY[
    'orders',
    'order_items',
    'restaurant_tables',
    'rider_assignments',
    'delivery_records',
    'order_status_history',
    'print_jobs',
    'notifications'
  ];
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
