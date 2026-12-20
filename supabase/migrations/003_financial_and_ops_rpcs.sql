-- ============================================================================
-- DERA SHANWARI SUPER APP — SUPABASE MIGRATION 003: ATOMIC FINANCIAL & OPS RPCs
-- Target Project: https://ljxazpzltfnowsrhdgwe.supabase.co
-- Run Order: 3 of 4 (Idempotent — safe to re-run)
-- ============================================================================

-- ============================================================================
-- 1. ATOMIC ORDER CREATION (Idempotent on idempotency_key)
-- Creates order + order_items + order_history + public_order_tracking
-- + occupies dining_table & opens table_session when dine_in
-- ============================================================================
CREATE OR REPLACE FUNCTION public.rpc_create_order_atomic(
  p_order jsonb,
  p_items jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_idempotency_key text := nullif(trim(coalesce(p_order ->> 'idempotency_key', '')), '');
  v_channel text := coalesce(p_order ->> 'channel', 'counter_app');
  v_order_type text := coalesce(p_order ->> 'order_type', 'takeaway');
  v_existing_id uuid;
  v_order_id uuid;
  v_order_number text;
  v_table_id uuid;
  v_customer_id uuid;
  v_subtotal integer := 0;
  v_discount integer := greatest(0, coalesce((p_order ->> 'discount_pkr')::integer, 0));
  v_tax integer := greatest(0, coalesce((p_order ->> 'tax_pkr')::integer, 0));
  v_delivery_fee integer := greatest(0, coalesce((p_order ->> 'delivery_fee_pkr')::integer, 0));
  v_extra integer := greatest(0, coalesce((p_order ->> 'extra_charges_pkr')::integer, 0));
  v_total integer := 0;
  v_paid integer := greatest(0, coalesce((p_order ->> 'paid_pkr')::integer, 0));
  v_remaining integer := 0;
  v_payment_status text := 'unpaid';
  v_item jsonb;
  v_qty integer;
  v_unit_price integer;
  v_line_total integer;
BEGIN
  -- Authorization: customer_web allowed for anon/auth; POS/Waiter/Counter requires staff permission
  IF v_channel <> 'customer_web' THEN
    IF NOT (public.has_staff_permission('managePos') OR public.has_staff_permission('manageTables')) THEN
      RAISE EXCEPTION 'Permission denied: staff authorization required to create % orders.', v_channel;
    END IF;
  END IF;

  -- Idempotency check (prevents duplicate orders on offline retry / double tap)
  IF v_idempotency_key IS NOT NULL THEN
    SELECT id, order_number INTO v_existing_id, v_order_number
    FROM public.orders
    WHERE idempotency_key = v_idempotency_key
    LIMIT 1;
    IF v_existing_id IS NOT NULL THEN
      RETURN jsonb_build_object(
        'order_id', v_existing_id,
        'order_number', v_order_number,
        'duplicate', true
      );
    END IF;
  END IF;

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Validation failed: order must include at least one line item.';
  END IF;

  -- Server-side deterministic subtotal calculation
  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    v_qty := greatest(1, coalesce((v_item ->> 'quantity')::integer, 1));
    v_unit_price := greatest(0, coalesce((v_item ->> 'unit_price_pkr')::integer, 0));
    v_line_total := greatest(0, coalesce((v_item ->> 'line_total_pkr')::integer, v_unit_price * v_qty));
    v_subtotal := v_subtotal + v_line_total;
  END LOOP;

  v_total := greatest(0, v_subtotal - v_discount + v_tax + v_delivery_fee + v_extra);
  v_remaining := greatest(0, v_total - v_paid);
  IF v_paid >= v_total AND v_total > 0 THEN
    v_payment_status := 'paid';
  ELSIF v_paid > 0 THEN
    v_payment_status := 'partial';
  ELSE
    v_payment_status := 'unpaid';
  END IF;

  -- Resolve optional table UUID from table_id or table_external_id
  IF nullif(p_order ->> 'table_id', '') IS NOT NULL THEN
    BEGIN
      v_table_id := (p_order ->> 'table_id')::uuid;
    EXCEPTION WHEN invalid_text_representation THEN
      SELECT id INTO v_table_id FROM public.dining_tables WHERE external_id = (p_order ->> 'table_id') LIMIT 1;
    END;
  ELSIF nullif(p_order ->> 'table_external_id', '') IS NOT NULL THEN
    SELECT id INTO v_table_id FROM public.dining_tables WHERE external_id = (p_order ->> 'table_external_id') LIMIT 1;
  END IF;

  -- Upsert customer by phone when phone is provided
  IF nullif(trim(coalesce(p_order ->> 'customer_phone', '')), '') IS NOT NULL THEN
    INSERT INTO public.customers (phone, name, address, delivery_instructions, source, total_orders, last_order_at)
    VALUES (
      trim(p_order ->> 'customer_phone'),
      coalesce(nullif(trim(p_order ->> 'customer_name'), ''), 'Customer'),
      p_order ->> 'delivery_address',
      p_order ->> 'delivery_instructions',
      CASE WHEN v_channel = 'customer_web' THEN 'customer_web' ELSE 'pos' END,
      1,
      now()
    )
    ON CONFLICT (phone) DO UPDATE SET
      name = CASE WHEN EXCLUDED.name <> 'Customer' THEN EXCLUDED.name ELSE public.customers.name END,
      address = coalesce(EXCLUDED.address, public.customers.address),
      total_orders = public.customers.total_orders + 1,
      last_order_at = now(),
      updated_at = now()
    RETURNING id INTO v_customer_id;
  END IF;

  v_order_number := coalesce(
    nullif(trim(p_order ->> 'order_number'), ''),
    'DS-' || lpad((floor(random() * 9000 + 1000))::text, 4, '0')
  );

  INSERT INTO public.orders (
    external_id,
    order_number,
    idempotency_key,
    channel,
    order_type,
    status,
    operational_state,
    table_id,
    table_external_id,
    table_label,
    guest_count,
    server_name,
    customer_id,
    customer_uid,
    customer_name,
    customer_phone,
    delivery_address,
    delivery_lat,
    delivery_lng,
    delivery_address_label,
    location_map_url,
    delivery_instructions,
    subtotal_pkr,
    discount_pkr,
    tax_pkr,
    delivery_fee_pkr,
    extra_charges_pkr,
    total_pkr,
    paid_pkr,
    remaining_balance_pkr,
    payment_method,
    payment_status,
    payment_verification_status,
    transaction_id,
    payment_proof_url,
    notes,
    qr_verified_table,
    created_device_id,
    created_by,
    created_by_uid,
    created_by_role,
    metadata
  )
  VALUES (
    nullif(p_order ->> 'external_id', ''),
    v_order_number,
    v_idempotency_key,
    v_channel,
    v_order_type,
    CASE WHEN v_channel = 'customer_web' THEN 'pending' ELSE coalesce(p_order ->> 'status', 'pending') END,
    CASE WHEN v_channel = 'customer_web' THEN 'NEW' ELSE coalesce(p_order ->> 'operational_state', 'NEW') END,
    v_table_id,
    p_order ->> 'table_external_id',
    p_order ->> 'table_label',
    (p_order ->> 'guest_count')::integer,
    p_order ->> 'server_name',
    v_customer_id,
    auth.uid(),
    p_order ->> 'customer_name',
    p_order ->> 'customer_phone',
    p_order ->> 'delivery_address',
    (p_order ->> 'delivery_lat')::double precision,
    (p_order ->> 'delivery_lng')::double precision,
    p_order ->> 'delivery_address_label',
    p_order ->> 'location_map_url',
    p_order ->> 'delivery_instructions',
    v_subtotal,
    v_discount,
    v_tax,
    v_delivery_fee,
    v_extra,
    v_total,
    v_paid,
    v_remaining,
    coalesce(p_order ->> 'payment_method', 'Cash'),
    v_payment_status,
    coalesce(p_order ->> 'payment_verification_status', 'not_required'),
    p_order ->> 'transaction_id',
    p_order ->> 'payment_proof_url',
    p_order ->> 'notes',
    coalesce((p_order ->> 'qr_verified_table')::boolean, false),
    p_order ->> 'created_device_id',
    coalesce(nullif(p_order ->> 'created_by', ''), public.current_user_email(), 'customer'),
    auth.uid(),
    coalesce(p_order ->> 'created_by_role', CASE WHEN v_channel = 'customer_web' THEN 'customer' ELSE 'counter' END),
    coalesce(p_order -> 'metadata', '{}'::jsonb)
  )
  RETURNING id INTO v_order_id;

  -- Insert normalized order_items
  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    v_qty := greatest(1, coalesce((v_item ->> 'quantity')::integer, 1));
    v_unit_price := greatest(0, coalesce((v_item ->> 'unit_price_pkr')::integer, 0));
    v_line_total := greatest(0, coalesce((v_item ->> 'line_total_pkr')::integer, v_unit_price * v_qty));

    INSERT INTO public.order_items (
      order_id, line_id, item_external_id, name, unit_price_pkr, quantity, line_total_pkr,
      department, note, modifiers, source, is_add_on, batch_id
    ) VALUES (
      v_order_id,
      coalesce(v_item ->> 'line_id', gen_random_uuid()::text),
      v_item ->> 'item_id',
      coalesce(v_item ->> 'name', 'Menu Item'),
      v_unit_price,
      v_qty,
      v_line_total,
      v_item ->> 'department',
      v_item ->> 'note',
      coalesce(v_item -> 'modifiers', '[]'::jsonb),
      v_item ->> 'source',
      coalesce((v_item ->> 'is_add_on')::boolean, false),
      v_item ->> 'batch_id'
    );
  END LOOP;

  -- Occupy table and open table_session for dine_in orders
  IF v_order_type = 'dine_in' AND v_table_id IS NOT NULL THEN
    UPDATE public.dining_tables
    SET status = 'occupied',
        active_order_id = v_order_id,
        active_order_external_id = coalesce(nullif(p_order ->> 'external_id', ''), v_order_id::text),
        guest_count = coalesce((p_order ->> 'guest_count')::integer, guest_count, 1),
        server_name = coalesce(p_order ->> 'server_name', server_name),
        updated_at = now()
    WHERE id = v_table_id;

    INSERT INTO public.table_sessions (table_id, order_id, waiter_user_id, server_name, guest_count, status)
    VALUES (
      v_table_id,
      v_order_id,
      auth.uid(),
      p_order ->> 'server_name',
      greatest(1, coalesce((p_order ->> 'guest_count')::integer, 1)),
      'open'
    );
  END IF;

  -- Sync public tracking snapshot
  INSERT INTO public.public_order_tracking (
    order_id, external_id, order_number, order_type, status, payment_method,
    payment_status, payment_verification_status, paid_pkr, remaining_balance_pkr,
    table_external_id, table_label, guest_count, total_pkr, delivery_lat, delivery_lng
  ) VALUES (
    v_order_id,
    coalesce(nullif(p_order ->> 'external_id', ''), v_order_id::text),
    v_order_number,
    v_order_type,
    CASE WHEN v_channel = 'customer_web' THEN 'pending' ELSE coalesce(p_order ->> 'status', 'pending') END,
    coalesce(p_order ->> 'payment_method', 'Cash'),
    v_payment_status,
    coalesce(p_order ->> 'payment_verification_status', 'not_required'),
    v_paid,
    v_remaining,
    p_order ->> 'table_external_id',
    p_order ->> 'table_label',
    (p_order ->> 'guest_count')::integer,
    v_total,
    (p_order ->> 'delivery_lat')::double precision,
    (p_order ->> 'delivery_lng')::double precision
  );

  -- Append initial history event
  INSERT INTO public.order_history (order_id, action, to_status, note, actor_email, actor_uid)
  VALUES (
    v_order_id,
    'order_created',
    CASE WHEN v_channel = 'customer_web' THEN 'pending' ELSE coalesce(p_order ->> 'status', 'pending') END,
    'Order placed via ' || v_channel,
    coalesce(nullif(public.current_user_email(), ''), 'customer'),
    auth.uid()
  );

  RETURN jsonb_build_object(
    'order_id', v_order_id,
    'order_number', v_order_number,
    'total_pkr', v_total,
    'duplicate', false
  );
END;
$$;

-- ============================================================================
-- 2. ATOMIC ORDER STATUS TRANSITION
-- ============================================================================
CREATE OR REPLACE FUNCTION public.rpc_transition_order_stage(
  p_order_id uuid,
  p_next_status text,
  p_note text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order public.orders%ROWTYPE;
  v_actor text := coalesce(nullif(public.current_user_email(), ''), 'system');
  v_op_state text;
BEGIN
  IF NOT (
    public.has_staff_permission('acceptOrders')
    OR public.has_staff_permission('updateOrderStatus')
    OR public.is_assigned_rider_for_order(p_order_id)
  ) THEN
    RAISE EXCEPTION 'Permission denied: you are not authorized to update order status.';
  END IF;

  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order % not found.', p_order_id;
  END IF;

  v_op_state := CASE p_next_status
    WHEN 'accepted' THEN 'CONFIRMED'
    WHEN 'preparing' THEN 'PREPARING'
    WHEN 'ready' THEN 'READY'
    WHEN 'dispatched' THEN 'OUT_FOR_DELIVERY'
    WHEN 'delivered' THEN 'DELIVERED_PENDING_HANDOVER'
    WHEN 'completed' THEN 'COMPLETED'
    WHEN 'cancelled' THEN 'CANCELLED'
    ELSE v_order.operational_state
  END;

  UPDATE public.orders
  SET status = p_next_status,
      operational_state = v_op_state,
      accepted_at = CASE WHEN p_next_status IN ('accepted', 'preparing') AND accepted_at IS NULL THEN now() ELSE accepted_at END,
      accepted_by = CASE WHEN p_next_status IN ('accepted', 'preparing') AND accepted_by IS NULL THEN v_actor ELSE accepted_by END,
      preparation_started_at = CASE WHEN p_next_status = 'preparing' AND preparation_started_at IS NULL THEN now() ELSE preparation_started_at END,
      ready_at = CASE WHEN p_next_status = 'ready' AND ready_at IS NULL THEN now() ELSE ready_at END,
      ready_by = CASE WHEN p_next_status = 'ready' THEN v_actor ELSE ready_by END,
      dispatched_at = CASE WHEN p_next_status = 'dispatched' AND dispatched_at IS NULL THEN now() ELSE dispatched_at END,
      delivered_at = CASE WHEN p_next_status = 'delivered' AND delivered_at IS NULL THEN now() ELSE delivered_at END,
      completed_at = CASE WHEN p_next_status = 'completed' AND completed_at IS NULL THEN now() ELSE completed_at END,
      completed_by = CASE WHEN p_next_status = 'completed' THEN v_actor ELSE completed_by END,
      cancel_reason = CASE WHEN p_next_status = 'cancelled' THEN coalesce(p_note, cancel_reason) ELSE cancel_reason END,
      updated_by = v_actor,
      order_revision = order_revision + 1,
      updated_at = now()
  WHERE id = p_order_id;

  -- Release dining table & close open table_session on completion/cancellation
  IF p_next_status IN ('completed', 'cancelled') AND v_order.table_id IS NOT NULL THEN
    UPDATE public.dining_tables
    SET status = 'free',
        active_order_id = NULL,
        active_order_external_id = NULL,
        guest_count = 0,
        updated_at = now()
    WHERE id = v_order.table_id AND active_order_id = p_order_id;

    UPDATE public.table_sessions
    SET status = 'closed',
        closed_at = now(),
        updated_at = now()
    WHERE table_id = v_order.table_id AND order_id = p_order_id AND status = 'open';
  END IF;

  -- Sync public tracking
  UPDATE public.public_order_tracking
  SET status = p_next_status,
      preparation_started_at = CASE WHEN p_next_status = 'preparing' AND preparation_started_at IS NULL THEN now() ELSE preparation_started_at END,
      ready_at = CASE WHEN p_next_status = 'ready' AND ready_at IS NULL THEN now() ELSE ready_at END,
      completed_at = CASE WHEN p_next_status = 'completed' AND completed_at IS NULL THEN now() ELSE completed_at END,
      updated_at = now()
  WHERE order_id = p_order_id;

  INSERT INTO public.order_history (order_id, action, from_status, to_status, note, actor_email, actor_uid)
  VALUES (p_order_id, 'status_transition', v_order.status, p_next_status, p_note, v_actor, auth.uid());

  RETURN jsonb_build_object(
    'order_id', p_order_id,
    'from_status', v_order.status,
    'to_status', p_next_status,
    'order_revision', v_order.order_revision + 1
  );
END;
$$;

-- ============================================================================
-- 3. ATOMIC ORDER PAYMENT (Idempotent — prevents duplicate payments)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.rpc_record_order_payment(
  p_order_id uuid,
  p_amount_pkr integer,
  p_method text,
  p_idempotency_key text,
  p_transaction_id text DEFAULT NULL,
  p_note text DEFAULT NULL,
  p_device_id text DEFAULT 'web'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order public.orders%ROWTYPE;
  v_existing_payment_id uuid;
  v_payment_id uuid;
  v_new_paid integer;
  v_new_remaining integer;
  v_new_payment_status text;
  v_actor text := coalesce(nullif(public.current_user_email(), ''), 'system');
BEGIN
  IF NOT (public.has_staff_permission('managePos') OR public.has_staff_permission('confirmCod')) THEN
    RAISE EXCEPTION 'Permission denied: payment collection requires Counter, Cashier, Manager, or Owner role.';
  END IF;

  IF p_amount_pkr <= 0 THEN
    RAISE EXCEPTION 'Validation failed: payment amount must be greater than zero.';
  END IF;

  IF nullif(trim(coalesce(p_idempotency_key, '')), '') IS NOT NULL THEN
    SELECT id INTO v_existing_payment_id FROM public.payments WHERE idempotency_key = p_idempotency_key LIMIT 1;
    IF v_existing_payment_id IS NOT NULL THEN
      RETURN jsonb_build_object('payment_id', v_existing_payment_id, 'duplicate', true);
    END IF;
  END IF;

  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order % not found.', p_order_id;
  END IF;

  INSERT INTO public.payments (
    idempotency_key, order_id, order_external_id, customer_id, device_id,
    method, amount_pkr, action, status, received_by, received_by_uid, transaction_id, note
  )
  VALUES (
    nullif(trim(coalesce(p_idempotency_key, '')), ''),
    p_order_id,
    v_order.external_id,
    v_order.customer_id,
    p_device_id,
    coalesce(nullif(trim(p_method), ''), 'Cash'),
    p_amount_pkr,
    'payment',
    'received',
    v_actor,
    auth.uid(),
    p_transaction_id,
    p_note
  )
  RETURNING id INTO v_payment_id;

  v_new_paid := v_order.paid_pkr + p_amount_pkr;
  v_new_remaining := greatest(0, v_order.total_pkr - v_new_paid);
  v_new_payment_status := CASE
    WHEN v_new_paid >= v_order.total_pkr AND v_order.total_pkr > 0 THEN 'paid'
    WHEN v_new_paid > 0 THEN 'partial'
    ELSE 'unpaid'
  END;

  UPDATE public.orders
  SET paid_pkr = v_new_paid,
      remaining_balance_pkr = v_new_remaining,
      payment_status = v_new_payment_status,
      payment_state = CASE WHEN v_new_payment_status = 'paid' THEN 'PAID_COMPLETE' ELSE payment_state END,
      payment_method = coalesce(nullif(trim(p_method), ''), payment_method),
      updated_by = v_actor,
      order_revision = order_revision + 1,
      updated_at = now()
  WHERE id = p_order_id;

  UPDATE public.public_order_tracking
  SET paid_pkr = v_new_paid,
      remaining_balance_pkr = v_new_remaining,
      payment_status = v_new_payment_status,
      updated_at = now()
  WHERE order_id = p_order_id;

  INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_email, actor_uid, after_state)
  VALUES (
    'payment_recorded',
    'orders',
    p_order_id::text,
    v_actor,
    auth.uid(),
    jsonb_build_object('payment_id', v_payment_id, 'amount_pkr', p_amount_pkr, 'method', p_method, 'paid_pkr', v_new_paid)
  );

  RETURN jsonb_build_object(
    'payment_id', v_payment_id,
    'paid_pkr', v_new_paid,
    'remaining_balance_pkr', v_new_remaining,
    'payment_status', v_new_payment_status,
    'duplicate', false
  );
END;
$$;

-- ============================================================================
-- 4. ATOMIC RIDER ASSIGNMENT
-- ============================================================================
CREATE OR REPLACE FUNCTION public.rpc_assign_rider_atomic(
  p_order_id uuid,
  p_rider_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order public.orders%ROWTYPE;
  v_rider public.riders%ROWTYPE;
  v_assignment_id uuid;
  v_actor text := coalesce(nullif(public.current_user_email(), ''), 'system');
BEGIN
  IF NOT public.has_staff_permission('assignRiders') THEN
    RAISE EXCEPTION 'Permission denied: assignRiders permission required.';
  END IF;

  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Order % not found.', p_order_id; END IF;

  SELECT * INTO v_rider FROM public.riders WHERE id = p_rider_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Rider % not found.', p_rider_id; END IF;
  IF v_rider.status <> 'approved' THEN
    RAISE EXCEPTION 'Rider % is not approved for deliveries.', v_rider.name;
  END IF;

  INSERT INTO public.rider_assignments (
    order_id, order_external_id, order_number, rider_id, rider_external_id,
    rider_name, rider_phone, customer_name, customer_phone, delivery_address,
    delivery_lat, delivery_lng, delivery_instructions, payment_method, payment_status,
    total_pkr, status, cash_handover_status
  ) VALUES (
    v_order.id, v_order.external_id, v_order.order_number, v_rider.id, v_rider.external_id,
    v_rider.name, v_rider.phone, v_order.customer_name, coalesce(v_order.customer_phone, ''),
    coalesce(v_order.delivery_address, ''), v_order.delivery_lat, v_order.delivery_lng,
    v_order.delivery_instructions, v_order.payment_method, v_order.payment_status,
    v_order.total_pkr, 'assigned',
    CASE WHEN lower(v_order.payment_method) LIKE '%cash%' AND v_order.payment_status <> 'paid'
      THEN 'pending_collection' ELSE 'not_applicable' END
  )
  RETURNING id INTO v_assignment_id;

  UPDATE public.orders
  SET rider_id = v_rider.id,
      rider_external_id = v_rider.external_id,
      rider_name = v_rider.name,
      rider_phone = v_rider.phone,
      operational_state = 'ASSIGNED_TO_RIDER',
      cod_collection_status = CASE WHEN lower(payment_method) LIKE '%cash%' AND payment_status <> 'paid' THEN 'pending' ELSE cod_collection_status END,
      cod_expected_pkr = CASE WHEN lower(payment_method) LIKE '%cash%' AND payment_status <> 'paid' THEN remaining_balance_pkr ELSE 0 END,
      updated_by = v_actor,
      order_revision = order_revision + 1,
      updated_at = now()
  WHERE id = p_order_id;

  UPDATE public.riders
  SET active_order_id = p_order_id,
      active_order_external_id = v_order.external_id,
      updated_at = now()
  WHERE id = p_rider_id;

  UPDATE public.public_order_tracking
  SET rider_id = v_rider.id,
      rider_name = v_rider.name,
      rider_phone = v_rider.phone,
      updated_at = now()
  WHERE order_id = p_order_id;

  INSERT INTO public.notifications (type, title, message, order_id, rider_id, target_audience, status)
  VALUES (
    'rider_assigned',
    'New Delivery Assigned: ' || v_order.order_number,
    coalesce(v_order.delivery_address, 'Delivery order') || ' — Rs ' || v_order.total_pkr,
    v_order.id,
    v_rider.id,
    'rider',
    'sent'
  );

  INSERT INTO public.order_history (order_id, action, note, actor_email, actor_uid)
  VALUES (v_order.id, 'rider_assigned', 'Assigned to ' || v_rider.name, v_actor, auth.uid());

  RETURN jsonb_build_object(
    'assignment_id', v_assignment_id,
    'order_id', v_order.id,
    'rider_id', v_rider.id
  );
END;
$$;

-- ============================================================================
-- 5. ATOMIC COD HANDOVER RECONCILIATION
-- ============================================================================
CREATE OR REPLACE FUNCTION public.rpc_confirm_cod_handover(
  p_order_id uuid,
  p_confirmed_amount_pkr integer,
  p_note text DEFAULT NULL,
  p_idempotency_key text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order public.orders%ROWTYPE;
  v_shortage integer := 0;
  v_actor text := coalesce(nullif(public.current_user_email(), ''), 'system');
  v_cod_status text;
BEGIN
  IF NOT public.has_staff_permission('confirmCod') THEN
    RAISE EXCEPTION 'Permission denied: confirmCod permission required.';
  END IF;

  IF p_confirmed_amount_pkr < 0 THEN
    RAISE EXCEPTION 'Validation failed: confirmed COD amount cannot be negative.';
  END IF;

  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Order % not found.', p_order_id; END IF;

  v_shortage := greatest(0, coalesce(v_order.cod_expected_pkr, v_order.remaining_balance_pkr) - p_confirmed_amount_pkr);
  v_cod_status := CASE WHEN v_shortage > 0 THEN 'disputed' ELSE 'received_at_counter' END;

  IF p_confirmed_amount_pkr > 0 THEN
    INSERT INTO public.payments (
      idempotency_key, order_id, order_external_id, customer_id,
      method, amount_pkr, action, status, received_by, received_by_uid, note
    )
    VALUES (
      coalesce(nullif(trim(p_idempotency_key), ''), 'cod_handover_' || p_order_id::text),
      p_order_id,
      v_order.external_id,
      v_order.customer_id,
      'Cash (COD)',
      p_confirmed_amount_pkr,
      'cod_handover',
      CASE WHEN v_shortage > 0 THEN 'disputed' ELSE 'cod_counter_confirmed' END,
      v_actor,
      auth.uid(),
      p_note
    )
    ON CONFLICT (idempotency_key) DO NOTHING;
  END IF;

  UPDATE public.orders
  SET paid_pkr = least(total_pkr, paid_pkr + p_confirmed_amount_pkr),
      remaining_balance_pkr = greatest(0, total_pkr - least(total_pkr, paid_pkr + p_confirmed_amount_pkr)),
      payment_status = CASE WHEN paid_pkr + p_confirmed_amount_pkr >= total_pkr THEN 'paid' ELSE 'partial' END,
      payment_state = CASE WHEN v_shortage > 0 THEN 'PAYMENT_ISSUE' ELSE 'COD_HANDED_TO_COUNTER' END,
      cod_collection_status = v_cod_status,
      cod_confirmed_amount_pkr = p_confirmed_amount_pkr,
      cod_shortage_pkr = v_shortage,
      cod_reconciliation_note = p_note,
      status = CASE WHEN v_shortage = 0 AND status = 'delivered' THEN 'completed' ELSE status END,
      operational_state = CASE WHEN v_shortage = 0 AND status = 'delivered' THEN 'COMPLETED' ELSE operational_state END,
      completed_at = CASE WHEN v_shortage = 0 AND completed_at IS NULL THEN now() ELSE completed_at END,
      updated_by = v_actor,
      order_revision = order_revision + 1,
      updated_at = now()
  WHERE id = p_order_id;

  UPDATE public.rider_assignments
  SET cash_confirmed_pkr = p_confirmed_amount_pkr,
      cash_shortage_pkr = v_shortage,
      cash_handover_status = v_cod_status,
      cash_handover_note = p_note,
      cash_received_at_counter_at = now(),
      cash_received_by_admin = v_actor,
      updated_at = now()
  WHERE order_id = p_order_id;

  INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_email, actor_uid, after_state)
  VALUES (
    'cod_handover_confirmed',
    'orders',
    p_order_id::text,
    v_actor,
    auth.uid(),
    jsonb_build_object('confirmed_pkr', p_confirmed_amount_pkr, 'shortage_pkr', v_shortage, 'status', v_cod_status)
  );

  RETURN jsonb_build_object(
    'order_id', p_order_id,
    'confirmed_pkr', p_confirmed_amount_pkr,
    'shortage_pkr', v_shortage,
    'cod_status', v_cod_status
  );
END;
$$;

-- ============================================================================
-- 6. ATOMIC KHATA DEBIT / CREDIT ENTRY
-- ============================================================================
CREATE OR REPLACE FUNCTION public.rpc_record_khata_entry(
  p_customer_id uuid,
  p_type text,
  p_amount_pkr integer,
  p_idempotency_key text,
  p_order_id uuid DEFAULT NULL,
  p_order_number text DEFAULT NULL,
  p_payment_method text DEFAULT NULL,
  p_note text DEFAULT NULL,
  p_device_id text DEFAULT 'web'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_customer public.customers%ROWTYPE;
  v_existing_tx uuid;
  v_account_id uuid;
  v_delta integer;
  v_before integer;
  v_after integer;
  v_tx_id uuid;
  v_actor text := coalesce(nullif(public.current_user_email(), ''), 'system');
  v_date_key text := to_char(now() AT TIME ZONE 'Asia/Karachi', 'YYYY-MM-DD');
  v_month_key text := to_char(now() AT TIME ZONE 'Asia/Karachi', 'YYYY-MM');
BEGIN
  IF NOT public.has_staff_role(ARRAY['owner', 'manager', 'counter', 'cashier']) THEN
    RAISE EXCEPTION 'Permission denied: Khata transactions require Counter, Cashier, Manager, or Owner role.';
  END IF;

  IF p_amount_pkr <= 0 THEN
    RAISE EXCEPTION 'Validation failed: Khata amount must be positive.';
  END IF;

  IF nullif(trim(coalesce(p_idempotency_key, '')), '') IS NOT NULL THEN
    SELECT id INTO v_existing_tx FROM public.khata_transactions WHERE idempotency_key = p_idempotency_key LIMIT 1;
    IF v_existing_tx IS NOT NULL THEN
      RETURN jsonb_build_object('transaction_id', v_existing_tx, 'duplicate', true);
    END IF;
  END IF;

  SELECT * INTO v_customer FROM public.customers WHERE id = p_customer_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Customer % not found.', p_customer_id; END IF;

  INSERT INTO public.khata_accounts (customer_id, current_balance_pkr, credit_limit_pkr, total_credit_given_pkr, total_repaid_pkr)
  VALUES (v_customer.id, v_customer.khata_balance_pkr, v_customer.credit_limit_pkr, v_customer.total_credit_given_pkr, v_customer.total_repaid_pkr)
  ON CONFLICT (customer_id) DO NOTHING;

  SELECT id, current_balance_pkr INTO v_account_id, v_before
  FROM public.khata_accounts WHERE customer_id = p_customer_id FOR UPDATE;

  v_delta := CASE
    WHEN p_type = 'credit_charge' THEN p_amount_pkr
    WHEN p_type IN ('repayment', 'reversal') THEN -p_amount_pkr
    ELSE p_amount_pkr
  END;
  v_after := v_before + v_delta;

  INSERT INTO public.khata_transactions (
    idempotency_key, khata_account_id, customer_id, customer_external_id,
    customer_name, customer_phone, type, amount_pkr, signed_delta_pkr,
    balance_before_pkr, balance_after_pkr, order_id, order_number,
    payment_method, reference_note, created_by, device_id, date_key, month_key
  ) VALUES (
    nullif(trim(coalesce(p_idempotency_key, '')), ''),
    v_account_id, v_customer.id, v_customer.external_id,
    v_customer.name, v_customer.phone, p_type, p_amount_pkr, v_delta,
    v_before, v_after, p_order_id, p_order_number,
    p_payment_method, p_note, v_actor, p_device_id, v_date_key, v_month_key
  )
  RETURNING id INTO v_tx_id;

  UPDATE public.khata_accounts
  SET current_balance_pkr = v_after,
      total_credit_given_pkr = total_credit_given_pkr + CASE WHEN v_delta > 0 THEN v_delta ELSE 0 END,
      total_repaid_pkr = total_repaid_pkr + CASE WHEN v_delta < 0 THEN abs(v_delta) ELSE 0 END,
      status = CASE
        WHEN credit_limit_pkr > 0 AND v_after > credit_limit_pkr THEN 'over_limit'
        WHEN credit_limit_pkr > 0 AND v_after >= (credit_limit_pkr * 0.8) THEN 'near_limit'
        ELSE 'good'
      END,
      last_transaction_at = now(),
      updated_at = now()
  WHERE id = v_account_id;

  UPDATE public.customers
  SET khata_balance_pkr = v_after,
      total_credit_given_pkr = total_credit_given_pkr + CASE WHEN v_delta > 0 THEN v_delta ELSE 0 END,
      total_repaid_pkr = total_repaid_pkr + CASE WHEN v_delta < 0 THEN abs(v_delta) ELSE 0 END,
      last_khata_at = now(),
      updated_at = now()
  WHERE id = p_customer_id;

  RETURN jsonb_build_object(
    'transaction_id', v_tx_id,
    'balance_before_pkr', v_before,
    'balance_after_pkr', v_after,
    'duplicate', false
  );
END;
$$;

-- ============================================================================
-- 7. ATOMIC INVENTORY STOCK ADJUSTMENT
-- ============================================================================
CREATE OR REPLACE FUNCTION public.rpc_adjust_inventory_stock(
  p_inventory_item_id uuid,
  p_type text,
  p_quantity_delta numeric,
  p_unit_cost_pkr integer DEFAULT 0,
  p_idempotency_key text DEFAULT NULL,
  p_order_id uuid DEFAULT NULL,
  p_notes text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_item public.inventory_items%ROWTYPE;
  v_existing_id uuid;
  v_new_stock numeric;
  v_movement_id uuid;
  v_actor text := coalesce(nullif(public.current_user_email(), ''), 'system');
BEGIN
  IF NOT public.has_staff_role(ARRAY['owner', 'manager', 'counter']) THEN
    RAISE EXCEPTION 'Permission denied: inventory adjustment requires Owner, Manager, or Counter role.';
  END IF;

  IF nullif(trim(coalesce(p_idempotency_key, '')), '') IS NOT NULL THEN
    SELECT id INTO v_existing_id FROM public.stock_movements WHERE idempotency_key = p_idempotency_key LIMIT 1;
    IF v_existing_id IS NOT NULL THEN
      RETURN jsonb_build_object('movement_id', v_existing_id, 'duplicate', true);
    END IF;
  END IF;

  SELECT * INTO v_item FROM public.inventory_items WHERE id = p_inventory_item_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Inventory item % not found.', p_inventory_item_id; END IF;

  v_new_stock := greatest(0, v_item.current_stock + p_quantity_delta);

  INSERT INTO public.stock_movements (
    idempotency_key, inventory_item_id, item_name, type, quantity_delta,
    unit_cost_pkr, order_id, notes, actor_email
  ) VALUES (
    nullif(trim(coalesce(p_idempotency_key, '')), ''),
    v_item.id, v_item.name, p_type, p_quantity_delta,
    greatest(0, coalesce(p_unit_cost_pkr, v_item.cost_per_unit_pkr)),
    p_order_id, p_notes, v_actor
  )
  RETURNING id INTO v_movement_id;

  UPDATE public.inventory_items
  SET current_stock = v_new_stock,
      cost_per_unit_pkr = CASE WHEN p_type = 'purchase' AND p_unit_cost_pkr > 0 THEN p_unit_cost_pkr ELSE cost_per_unit_pkr END,
      updated_at = now()
  WHERE id = p_inventory_item_id;

  RETURN jsonb_build_object(
    'movement_id', v_movement_id,
    'previous_stock', v_item.current_stock,
    'current_stock', v_new_stock,
    'duplicate', false
  );
END;
$$;

-- ============================================================================
-- 8. ATOMIC TABLE TRANSFER
-- ============================================================================
CREATE OR REPLACE FUNCTION public.rpc_transfer_table_atomic(
  p_order_id uuid,
  p_from_table_id uuid,
  p_to_table_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order public.orders%ROWTYPE;
  v_from public.dining_tables%ROWTYPE;
  v_to public.dining_tables%ROWTYPE;
  v_actor text := coalesce(nullif(public.current_user_email(), ''), 'system');
BEGIN
  IF NOT public.has_staff_permission('manageTables') THEN
    RAISE EXCEPTION 'Permission denied: manageTables permission required.';
  END IF;

  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Order % not found.', p_order_id; END IF;

  SELECT * INTO v_from FROM public.dining_tables WHERE id = p_from_table_id FOR UPDATE;
  SELECT * INTO v_to FROM public.dining_tables WHERE id = p_to_table_id FOR UPDATE;
  IF v_from.id IS NULL OR v_to.id IS NULL THEN
    RAISE EXCEPTION 'Invalid source or destination table.';
  END IF;
  IF v_to.status <> 'free' THEN
    RAISE EXCEPTION 'Destination table % is already %.', v_to.table_number, v_to.status;
  END IF;

  UPDATE public.dining_tables
  SET status = 'free', active_order_id = NULL, active_order_external_id = NULL, guest_count = 0, updated_at = now()
  WHERE id = p_from_table_id;

  UPDATE public.dining_tables
  SET status = 'occupied',
      active_order_id = p_order_id,
      active_order_external_id = v_order.external_id,
      guest_count = coalesce(v_order.guest_count, v_from.guest_count, 1),
      server_name = coalesce(v_order.server_name, v_from.server_name),
      updated_at = now()
  WHERE id = p_to_table_id;

  UPDATE public.table_sessions
  SET status = 'transferred', transferred_to_table_id = p_to_table_id, closed_at = now(), updated_at = now()
  WHERE table_id = p_from_table_id AND order_id = p_order_id AND status = 'open';

  INSERT INTO public.table_sessions (table_id, order_id, waiter_user_id, server_name, guest_count, status)
  VALUES (p_to_table_id, p_order_id, auth.uid(), v_order.server_name, coalesce(v_order.guest_count, 1), 'open');

  UPDATE public.orders
  SET table_id = p_to_table_id,
      table_external_id = v_to.external_id,
      table_label = 'Table ' || v_to.table_number,
      updated_by = v_actor,
      order_revision = order_revision + 1,
      updated_at = now()
  WHERE id = p_order_id;

  INSERT INTO public.order_history (order_id, action, note, actor_email, actor_uid)
  VALUES (p_order_id, 'table_transferred', 'Moved from Table ' || v_from.table_number || ' to Table ' || v_to.table_number, v_actor, auth.uid());

  RETURN jsonb_build_object(
    'order_id', p_order_id,
    'from_table', v_from.table_number,
    'to_table', v_to.table_number
  );
END;
$$;

-- ============================================================================
-- 9. OFFLINE BATCH SYNC RPC (Counter & Waiter IndexedDB auto-sync)
-- Deduplicates via idempotency_key and detects order_revision conflicts
-- ============================================================================
CREATE OR REPLACE FUNCTION public.rpc_sync_offline_batch(
  p_device_id text,
  p_app_role text,
  p_operations jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_op jsonb;
  v_key text;
  v_op_type text;
  v_entity_type text;
  v_expected_rev integer;
  v_current_rev integer;
  v_order_id uuid;
  v_result jsonb;
  v_results jsonb := '[]'::jsonb;
  v_actor text := coalesce(nullif(public.current_user_email(), ''), 'system');
BEGIN
  IF NOT public.is_active_staff() THEN
    RAISE EXCEPTION 'Permission denied: active staff session required for offline sync.';
  END IF;

  FOR v_op IN SELECT * FROM jsonb_array_elements(coalesce(p_operations, '[]'::jsonb)) LOOP
    v_key := coalesce(nullif(trim(v_op ->> 'idempotency_key'), ''), gen_random_uuid()::text);
    v_op_type := coalesce(v_op ->> 'operation_type', '');
    v_entity_type := coalesce(v_op ->> 'entity_type', 'orders');
    v_expected_rev := (v_op ->> 'expected_revision')::integer;

    IF EXISTS (SELECT 1 FROM public.offline_sync_queue WHERE idempotency_key = v_key) THEN
      v_results := v_results || jsonb_build_object('idempotency_key', v_key, 'status', 'duplicate_skipped');
      CONTINUE;
    END IF;

    BEGIN
      IF v_op_type = 'create_order' THEN
        v_result := public.rpc_create_order_atomic(
          (v_op -> 'payload' -> 'order') || jsonb_build_object('idempotency_key', v_key),
          v_op -> 'payload' -> 'items'
        );
      ELSIF v_op_type = 'transition_order' THEN
        v_order_id := (v_op -> 'payload' ->> 'order_id')::uuid;
        SELECT order_revision INTO v_current_rev FROM public.orders WHERE id = v_order_id;
        IF v_expected_rev IS NOT NULL AND v_current_rev IS NOT NULL AND v_current_rev > v_expected_rev THEN
          INSERT INTO public.offline_sync_queue (
            idempotency_key, device_id, app_role, operation_type, entity_type,
            entity_external_id, expected_revision, payload, status, conflict_reason, actor_email, actor_uid
          ) VALUES (
            v_key, p_device_id, p_app_role, v_op_type, v_entity_type,
            v_order_id::text, v_expected_rev, v_op -> 'payload', 'conflict',
            'Server revision ' || v_current_rev || ' is newer than queued revision ' || v_expected_rev,
            v_actor, auth.uid()
          );
          v_results := v_results || jsonb_build_object('idempotency_key', v_key, 'status', 'conflict', 'server_revision', v_current_rev);
          CONTINUE;
        END IF;
        v_result := public.rpc_transition_order_stage(
          v_order_id,
          v_op -> 'payload' ->> 'next_status',
          v_op -> 'payload' ->> 'note'
        );
      ELSIF v_op_type = 'record_payment' THEN
        v_result := public.rpc_record_order_payment(
          (v_op -> 'payload' ->> 'order_id')::uuid,
          (v_op -> 'payload' ->> 'amount_pkr')::integer,
          v_op -> 'payload' ->> 'method',
          v_key,
          v_op -> 'payload' ->> 'transaction_id',
          v_op -> 'payload' ->> 'note',
          p_device_id
        );
      ELSE
        v_result := jsonb_build_object('skipped', true, 'reason', 'unsupported_op_type');
      END IF;

      INSERT INTO public.offline_sync_queue (
        idempotency_key, device_id, app_role, operation_type, entity_type,
        entity_external_id, expected_revision, payload, status, actor_email, actor_uid
      ) VALUES (
        v_key, p_device_id, p_app_role, v_op_type, v_entity_type,
        v_op ->> 'entity_external_id', v_expected_rev, coalesce(v_op -> 'payload', '{}'::jsonb),
        'applied', v_actor, auth.uid()
      );

      v_results := v_results || jsonb_build_object('idempotency_key', v_key, 'status', 'applied', 'result', v_result);
    EXCEPTION WHEN OTHERS THEN
      INSERT INTO public.offline_sync_queue (
        idempotency_key, device_id, app_role, operation_type, entity_type,
        entity_external_id, expected_revision, payload, status, conflict_reason, actor_email, actor_uid
      ) VALUES (
        v_key, p_device_id, p_app_role, v_op_type, v_entity_type,
        v_op ->> 'entity_external_id', v_expected_rev, coalesce(v_op -> 'payload', '{}'::jsonb),
        'failed', SQLERRM, v_actor, auth.uid()
      ) ON CONFLICT (idempotency_key) DO NOTHING;

      v_results := v_results || jsonb_build_object('idempotency_key', v_key, 'status', 'failed', 'error', SQLERRM);
    END;
  END LOOP;

  -- Record device heartbeat
  INSERT INTO public.device_sync_state (device_id, app_role, user_id, user_email, is_online, pending_ops_count, last_synced_at, last_seen_at)
  VALUES (p_device_id, p_app_role, auth.uid(), v_actor, true, 0, now(), now())
  ON CONFLICT (device_id) DO UPDATE SET
    is_online = true,
    pending_ops_count = 0,
    last_synced_at = now(),
    last_seen_at = now(),
    updated_at = now();

  RETURN jsonb_build_object('synced_count', jsonb_array_length(v_results), 'results', v_results);
END;
$$;
