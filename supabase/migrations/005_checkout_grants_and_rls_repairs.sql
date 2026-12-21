-- ============================================================================
-- DERA SHANWARI SUPER APP — SUPABASE MIGRATION 005: GRANTS, RLS & CHECKOUT REPAIRS
-- Target Project: https://ljxazpzltfnowsrhdgwe.supabase.co
-- Run Order: 5 of 5 (Idempotent — safe to re-run)
--
-- Fixes:
--   1. Explicit schema, table, sequence, and function EXECUTE GRANTs for anon/authenticated
--      (eliminates PostgreSQL 42501 "permission denied for table/function" errors).
--   2. Tightens direct anon INSERT on orders/order_items so customer_web checkouts
--      flow exclusively through SECURITY DEFINER atomic RPCs.
--   3. Hardens rpc_create_order_atomic (returns total_pkr on duplicate hit, validates
--      catalog/offer/settings pricing for customer_web, prevents status/paid spoofing).
--   4. Adds customer self-service RPCs:
--      - rpc_customer_cancel_order (5-minute pre-ready cancellation + table release)
--      - rpc_customer_add_order_items (QR dine-in add-on bill merge)
--      - rpc_resubmit_payment_proof (re-submit rejected digital payment proof)
--      - rpc_submit_review (resolves external_id -> order UUID cleanly)
--      - rpc_upsert_customer_profile (safe non-financial delivery profile upsert)
-- ============================================================================

-- ============================================================================
-- 1. EXPLICIT SCHEMA, TABLE & SEQUENCE GRANTS (Least-Privilege + RLS-Backed)
-- ============================================================================

GRANT USAGE ON SCHEMA public TO anon, authenticated;

-- Public catalog, tracking & reviews readable by anon & authenticated
GRANT SELECT ON TABLE
  public.restaurant_settings,
  public.floors,
  public.dining_tables,
  public.menu_categories,
  public.menu_items,
  public.daily_offers,
  public.public_order_tracking,
  public.reviews
TO anon, authenticated;

-- Direct review INSERT still allowed for anon/authenticated (prefer rpc_submit_review)
GRANT INSERT ON TABLE public.reviews TO anon, authenticated;

-- Operational & staff tables for authenticated role (strictly filtered by RLS policies)
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  public.profiles,
  public.staff_access,
  public.permission_audit_logs,
  public.staff_members,
  public.staff_attendance,
  public.restaurant_settings,
  public.printer_settings,
  public.floors,
  public.dining_tables,
  public.table_sessions,
  public.menu_categories,
  public.menu_items,
  public.daily_offers,
  public.menu_image_reviews,
  public.customers,
  public.waiters,
  public.riders,
  public.orders,
  public.order_items,
  public.order_history,
  public.public_order_tracking,
  public.held_sales,
  public.payments,
  public.khata_accounts,
  public.khata_transactions,
  public.cash_sessions,
  public.expenses,
  public.rider_assignments,
  public.rider_sos,
  public.rider_devices,
  public.suppliers,
  public.inventory_items,
  public.stock_movements,
  public.notifications,
  public.print_jobs,
  public.reviews,
  public.audit_logs,
  public.security_alerts,
  public.device_sync_state,
  public.offline_sync_queue,
  public.backup_logs,
  public.ai_action_logs
TO authenticated;

GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO authenticated;

-- ============================================================================
-- 2. TIGHTEN DIRECT ANON INSERTS (Route Customer Checkout Through Atomic RPCs)
-- ============================================================================

DROP POLICY IF EXISTS orders_insert_staff_or_customer ON public.orders;
CREATE POLICY orders_insert_staff_or_customer ON public.orders
  FOR INSERT TO authenticated
  WITH CHECK (
    public.has_staff_permission('managePos')
    OR public.has_staff_permission('manageTables')
  );

DROP POLICY IF EXISTS order_items_insert ON public.order_items;
CREATE POLICY order_items_insert ON public.order_items
  FOR INSERT TO authenticated
  WITH CHECK (
    public.has_staff_permission('managePos')
    OR public.has_staff_permission('manageTables')
    OR public.has_staff_permission('updateOrderInfo')
  );

-- ============================================================================
-- 3. HARDENED ATOMIC ORDER CREATION (Idempotent + Catalog Price Verification)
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
  v_existing_total integer;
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
  v_payment_method text := coalesce(nullif(trim(p_order ->> 'payment_method'), ''), 'Cash');
  v_payment_status text := 'unpaid';
  v_payment_verification text := coalesce(nullif(trim(p_order ->> 'payment_verification_status'), ''), 'not_required');
  v_settings_tax_pct numeric := 0;
  v_settings_delivery_fee integer := 0;
  v_item jsonb;
  v_qty integer;
  v_unit_price integer;
  v_line_total integer;
  v_item_id text;
  v_line_id text;
  v_db_item public.menu_items%ROWTYPE;
  v_db_offer public.daily_offers%ROWTYPE;
  v_mod_sum integer := 0;
  v_mod jsonb;
  v_variant_matched boolean := false;
  v_var jsonb;
BEGIN
  -- Authorization: customer_web allowed for anon/auth; POS/Waiter/Counter requires staff permission
  IF v_channel <> 'customer_web' THEN
    IF NOT (public.has_staff_permission('managePos') OR public.has_staff_permission('manageTables')) THEN
      RAISE EXCEPTION 'Permission denied: staff authorization required to create % orders.', v_channel;
    END IF;
  END IF;

  -- Idempotency check (prevents duplicate orders on offline retry / double tap)
  IF v_idempotency_key IS NOT NULL THEN
    SELECT id, order_number, total_pkr
    INTO v_existing_id, v_order_number, v_existing_total
    FROM public.orders
    WHERE idempotency_key = v_idempotency_key
    LIMIT 1;
    IF v_existing_id IS NOT NULL THEN
      RETURN jsonb_build_object(
        'order_id', v_existing_id,
        'order_number', v_order_number,
        'total_pkr', coalesce(v_existing_total, 0),
        'duplicate', true
      );
    END IF;
  END IF;

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Validation failed: order must include at least one line item.';
  END IF;

  -- Fetch authoritative restaurant tax & delivery fee settings when present
  SELECT coalesce(tax_percent, 0), coalesce(default_delivery_fee_pkr, 0)
  INTO v_settings_tax_pct, v_settings_delivery_fee
  FROM public.restaurant_settings
  WHERE id = 'main'
  LIMIT 1;

  -- Server-side deterministic subtotal calculation (+ catalog lookup for customer_web)
  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    v_qty := greatest(1, least(200, coalesce((v_item ->> 'quantity')::integer, 1)));
    v_unit_price := greatest(0, coalesce((v_item ->> 'unit_price_pkr')::integer, 0));
    v_item_id := nullif(trim(coalesce(v_item ->> 'item_id', '')), '');
    v_line_id := coalesce(v_item ->> 'line_id', '');

    IF v_channel = 'customer_web' THEN
      v_mod_sum := 0;
      IF jsonb_typeof(v_item -> 'modifiers') = 'array' THEN
        FOR v_mod IN SELECT * FROM jsonb_array_elements(v_item -> 'modifiers') LOOP
          v_mod_sum := v_mod_sum + greatest(0, coalesce((v_mod ->> 'priceDeltaPkr')::integer, (v_mod ->> 'price_delta_pkr')::integer, 0));
        END LOOP;
      END IF;

      IF v_line_id LIKE 'offer::%' OR v_item_id LIKE 'offer::%' THEN
        SELECT * INTO v_db_offer
        FROM public.daily_offers
        WHERE external_id = replace(coalesce(nullif(v_line_id, ''), v_item_id), 'offer::', '')
           OR id::text = replace(coalesce(nullif(v_line_id, ''), v_item_id), 'offer::', '')
        LIMIT 1;
        IF FOUND THEN
          IF NOT (v_db_offer.published AND v_db_offer.available AND v_db_offer.expires_at > now()) THEN
            RAISE EXCEPTION 'Offer "%" is no longer available or has expired.', v_db_offer.title;
          END IF;
          v_unit_price := greatest(0, v_db_offer.discounted_price_pkr);
        END IF;
      ELSIF v_item_id IS NOT NULL THEN
        SELECT * INTO v_db_item
        FROM public.menu_items
        WHERE external_id = v_item_id OR id::text = v_item_id
        LIMIT 1;
        IF FOUND THEN
          IF NOT v_db_item.available THEN
            RAISE EXCEPTION 'Item "%" is currently unavailable.', v_db_item.name;
          END IF;
          IF jsonb_typeof(v_db_item.variants) = 'array' AND jsonb_array_length(v_db_item.variants) > 0 THEN
            v_variant_matched := (v_unit_price = (v_db_item.price_pkr + v_mod_sum));
            IF NOT v_variant_matched THEN
              FOR v_var IN SELECT * FROM jsonb_array_elements(v_db_item.variants) LOOP
                IF v_unit_price = (greatest(0, coalesce((v_var ->> 'pricePkr')::integer, (v_var ->> 'price_pkr')::integer, v_db_item.price_pkr)) + v_mod_sum) THEN
                  v_variant_matched := true;
                  EXIT;
                END IF;
              END LOOP;
            END IF;
            IF NOT v_variant_matched THEN
              v_unit_price := greatest(0, v_db_item.price_pkr + v_mod_sum);
            END IF;
          ELSE
            v_unit_price := greatest(0, v_db_item.price_pkr + v_mod_sum);
          END IF;
        END IF;
      END IF;
      v_line_total := v_unit_price * v_qty;
    ELSE
      v_line_total := greatest(0, coalesce((v_item ->> 'line_total_pkr')::integer, v_unit_price * v_qty));
    END IF;

    v_subtotal := v_subtotal + v_line_total;
  END LOOP;

  IF v_channel = 'customer_web' THEN
    -- Prevent negative/spoofed customer_web financial fields
    v_paid := 0;
    v_extra := 0;
    v_discount := least(v_subtotal, greatest(0, v_discount));
    IF v_order_type = 'delivery' THEN
      v_delivery_fee := CASE WHEN v_settings_delivery_fee > 0 THEN v_settings_delivery_fee ELSE v_delivery_fee END;
    ELSE
      v_delivery_fee := 0;
    END IF;
    v_tax := CASE
      WHEN v_settings_tax_pct > 0 THEN round(greatest(0, v_subtotal - v_discount) * (v_settings_tax_pct / 100.0))::integer
      ELSE 0
    END;
    IF v_payment_method IN ('EasyPaisa', 'JazzCash', 'Bank Transfer') THEN
      v_payment_verification := 'pending_verification';
      IF nullif(trim(coalesce(p_order ->> 'transaction_id', '')), '') IS NOT NULL
         OR nullif(trim(coalesce(p_order ->> 'payment_proof_url', '')), '') IS NOT NULL THEN
        v_payment_status := 'partial';
      ELSE
        v_payment_status := 'unpaid';
      END IF;
    ELSE
      v_payment_verification := 'not_required';
      v_payment_status := 'unpaid';
    END IF;
  END IF;

  v_total := greatest(0, v_subtotal - v_discount + v_tax + v_delivery_fee + v_extra);
  v_remaining := greatest(0, v_total - v_paid);

  IF v_channel <> 'customer_web' THEN
    IF v_paid >= v_total AND v_total > 0 THEN
      v_payment_status := 'paid';
    ELSIF v_paid > 0 THEN
      v_payment_status := 'partial';
    ELSE
      v_payment_status := 'unpaid';
    END IF;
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
    INSERT INTO public.customers (phone, auth_user_id, name, address, delivery_instructions, source, total_orders, last_order_at)
    VALUES (
      trim(p_order ->> 'customer_phone'),
      auth.uid(),
      coalesce(nullif(trim(p_order ->> 'customer_name'), ''), 'Customer'),
      p_order ->> 'delivery_address',
      p_order ->> 'delivery_instructions',
      CASE WHEN v_channel = 'customer_web' THEN 'customer_web' ELSE 'pos' END,
      1,
      now()
    )
    ON CONFLICT (phone) DO UPDATE SET
      auth_user_id = coalesce(public.customers.auth_user_id, EXCLUDED.auth_user_id),
      name = CASE WHEN EXCLUDED.name <> 'Customer' THEN EXCLUDED.name ELSE public.customers.name END,
      address = coalesce(EXCLUDED.address, public.customers.address),
      delivery_instructions = coalesce(EXCLUDED.delivery_instructions, public.customers.delivery_instructions),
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
    v_payment_method,
    v_payment_status,
    v_payment_verification,
    p_order ->> 'transaction_id',
    p_order ->> 'payment_proof_url',
    p_order ->> 'notes',
    coalesce((p_order ->> 'qr_verified_table')::boolean, false),
    p_order ->> 'created_device_id',
    coalesce(nullif(p_order ->> 'created_by', ''), nullif(public.current_user_email(), ''), 'customer'),
    auth.uid(),
    coalesce(p_order ->> 'created_by_role', CASE WHEN v_channel = 'customer_web' THEN 'customer' ELSE 'counter' END),
    coalesce(p_order -> 'metadata', '{}'::jsonb)
  )
  RETURNING id INTO v_order_id;

  -- Insert normalized order_items (recomputing customer_web prices consistently)
  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    v_qty := greatest(1, least(200, coalesce((v_item ->> 'quantity')::integer, 1)));
    v_unit_price := greatest(0, coalesce((v_item ->> 'unit_price_pkr')::integer, 0));
    v_item_id := nullif(trim(coalesce(v_item ->> 'item_id', '')), '');
    v_line_id := coalesce(v_item ->> 'line_id', '');

    IF v_channel = 'customer_web' THEN
      v_mod_sum := 0;
      IF jsonb_typeof(v_item -> 'modifiers') = 'array' THEN
        FOR v_mod IN SELECT * FROM jsonb_array_elements(v_item -> 'modifiers') LOOP
          v_mod_sum := v_mod_sum + greatest(0, coalesce((v_mod ->> 'priceDeltaPkr')::integer, (v_mod ->> 'price_delta_pkr')::integer, 0));
        END LOOP;
      END IF;
      IF v_line_id LIKE 'offer::%' OR v_item_id LIKE 'offer::%' THEN
        SELECT * INTO v_db_offer
        FROM public.daily_offers
        WHERE external_id = replace(coalesce(nullif(v_line_id, ''), v_item_id), 'offer::', '')
           OR id::text = replace(coalesce(nullif(v_line_id, ''), v_item_id), 'offer::', '')
        LIMIT 1;
        IF FOUND THEN
          v_unit_price := greatest(0, v_db_offer.discounted_price_pkr);
        END IF;
      ELSIF v_item_id IS NOT NULL THEN
        SELECT * INTO v_db_item
        FROM public.menu_items
        WHERE external_id = v_item_id OR id::text = v_item_id
        LIMIT 1;
        IF FOUND THEN
          IF jsonb_typeof(v_db_item.variants) = 'array' AND jsonb_array_length(v_db_item.variants) > 0 THEN
            v_variant_matched := (v_unit_price = (v_db_item.price_pkr + v_mod_sum));
            IF NOT v_variant_matched THEN
              FOR v_var IN SELECT * FROM jsonb_array_elements(v_db_item.variants) LOOP
                IF v_unit_price = (greatest(0, coalesce((v_var ->> 'pricePkr')::integer, (v_var ->> 'price_pkr')::integer, v_db_item.price_pkr)) + v_mod_sum) THEN
                  v_variant_matched := true;
                  EXIT;
                END IF;
              END LOOP;
            END IF;
            IF NOT v_variant_matched THEN
              v_unit_price := greatest(0, v_db_item.price_pkr + v_mod_sum);
            END IF;
          ELSE
            v_unit_price := greatest(0, v_db_item.price_pkr + v_mod_sum);
          END IF;
        END IF;
      END IF;
      v_line_total := v_unit_price * v_qty;
    ELSE
      v_line_total := greatest(0, coalesce((v_item ->> 'line_total_pkr')::integer, v_unit_price * v_qty));
    END IF;

    INSERT INTO public.order_items (
      order_id, line_id, item_external_id, name, unit_price_pkr, quantity, line_total_pkr,
      department, note, modifiers, source, is_add_on, batch_id
    ) VALUES (
      v_order_id,
      coalesce(nullif(v_line_id, ''), gen_random_uuid()::text),
      v_item_id,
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
    v_payment_method,
    v_payment_status,
    v_payment_verification,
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
-- 4. CUSTOMER SELF-SERVICE RPCs (5-Min Cancel, QR Add-Ons, Payment Proof, Reviews, Profile)
-- ============================================================================

-- 4A. 5-Minute Customer Order Cancellation (only pending/accepted orders within 5 minutes)
CREATE OR REPLACE FUNCTION public.rpc_customer_cancel_order(
  p_order_id uuid,
  p_reason text DEFAULT NULL,
  p_external_id text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order public.orders%ROWTYPE;
  v_actor text := coalesce(nullif(public.current_user_email(), ''), 'customer');
  v_reason text := coalesce(nullif(trim(p_reason), ''), 'Cancelled by customer within 5-minute window');
BEGIN
  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order not found.';
  END IF;

  IF NOT public.has_staff_permission('updateOrderStatus') THEN
    IF v_order.channel <> 'customer_web' THEN
      RAISE EXCEPTION 'Permission denied: only web customer orders can be self-cancelled.';
    END IF;
    IF v_order.customer_uid IS NOT NULL AND auth.uid() IS DISTINCT FROM v_order.customer_uid THEN
      RAISE EXCEPTION 'Permission denied: this order belongs to another customer session.';
    END IF;
    IF v_order.customer_uid IS NULL AND nullif(trim(coalesce(p_external_id, '')), '') IS NOT NULL
       AND coalesce(v_order.external_id, '') <> trim(p_external_id) THEN
      RAISE EXCEPTION 'Permission denied: order reference mismatch.';
    END IF;
  END IF;

  IF v_order.status NOT IN ('pending', 'accepted') THEN
    RAISE EXCEPTION 'Order cannot be cancelled because kitchen preparation has already started (status: %).', v_order.status;
  END IF;

  IF now() - v_order.created_at > interval '5 minutes' THEN
    RAISE EXCEPTION 'The 5-minute self-cancellation window has expired. Please call the restaurant.';
  END IF;

  UPDATE public.orders
  SET status = 'cancelled',
      operational_state = 'CANCELLED',
      cancel_reason = v_reason,
      updated_by = v_actor,
      order_revision = order_revision + 1,
      updated_at = now()
  WHERE id = p_order_id;

  IF v_order.table_id IS NOT NULL THEN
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

  UPDATE public.public_order_tracking
  SET status = 'cancelled',
      updated_at = now()
  WHERE order_id = p_order_id;

  INSERT INTO public.order_history (order_id, action, from_status, to_status, note, actor_email, actor_uid)
  VALUES (p_order_id, 'customer_cancelled', v_order.status, 'cancelled', v_reason, v_actor, auth.uid());

  RETURN jsonb_build_object(
    'order_id', p_order_id,
    'order_number', v_order.order_number,
    'status', 'cancelled'
  );
END;
$$;

-- 4B. Customer QR Dine-In Add-On Items
CREATE OR REPLACE FUNCTION public.rpc_customer_add_order_items(
  p_order_id uuid,
  p_items jsonb,
  p_guest_count integer DEFAULT NULL,
  p_note text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order public.orders%ROWTYPE;
  v_item jsonb;
  v_qty integer;
  v_unit_price integer;
  v_line_total integer;
  v_added_subtotal integer := 0;
  v_next_subtotal integer;
  v_next_tax integer;
  v_next_total integer;
  v_next_remaining integer;
  v_settings_tax_pct numeric := 0;
  v_batch_id text := 'addon_' || extract(epoch from now())::bigint::text;
  v_actor text := coalesce(nullif(public.current_user_email(), ''), 'customer_qr');
BEGIN
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Validation failed: at least one add-on item is required.';
  END IF;

  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order not found.';
  END IF;
  IF v_order.order_type <> 'dine_in' OR v_order.status IN ('completed', 'cancelled') OR v_order.payment_status = 'paid' THEN
    RAISE EXCEPTION 'Add-on items can only be added to an active unpaid dine-in order.';
  END IF;

  SELECT coalesce(tax_percent, 0) INTO v_settings_tax_pct FROM public.restaurant_settings WHERE id = 'main' LIMIT 1;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    v_qty := greatest(1, least(200, coalesce((v_item ->> 'quantity')::integer, 1)));
    v_unit_price := greatest(0, coalesce((v_item ->> 'unit_price_pkr')::integer, 0));
    v_line_total := v_unit_price * v_qty;
    v_added_subtotal := v_added_subtotal + v_line_total;

    INSERT INTO public.order_items (
      order_id, line_id, item_external_id, name, unit_price_pkr, quantity, line_total_pkr,
      department, note, modifiers, source, is_add_on, batch_id
    ) VALUES (
      p_order_id,
      coalesce(nullif(v_item ->> 'line_id', ''), gen_random_uuid()::text),
      v_item ->> 'item_id',
      coalesce(v_item ->> 'name', 'Add-On Item'),
      v_unit_price,
      v_qty,
      v_line_total,
      v_item ->> 'department',
      v_item ->> 'note',
      coalesce(v_item -> 'modifiers', '[]'::jsonb),
      coalesce(v_item ->> 'source', 'customer_qr'),
      true,
      coalesce(nullif(v_item ->> 'batch_id', ''), v_batch_id)
    );
  END LOOP;

  v_next_subtotal := v_order.subtotal_pkr + v_added_subtotal;
  v_next_tax := CASE
    WHEN v_settings_tax_pct > 0 THEN round(greatest(0, v_next_subtotal - v_order.discount_pkr) * (v_settings_tax_pct / 100.0))::integer
    ELSE v_order.tax_pkr
  END;
  v_next_total := greatest(0, v_next_subtotal - v_order.discount_pkr + v_next_tax + v_order.delivery_fee_pkr + v_order.extra_charges_pkr);
  v_next_remaining := greatest(0, v_next_total - v_order.paid_pkr);

  UPDATE public.orders
  SET subtotal_pkr = v_next_subtotal,
      tax_pkr = v_next_tax,
      total_pkr = v_next_total,
      remaining_balance_pkr = v_next_remaining,
      guest_count = coalesce(p_guest_count, guest_count),
      notes = left(coalesce(nullif(notes, '') || CASE WHEN nullif(trim(p_note), '') IS NOT NULL THEN ' | ' || trim(p_note) ELSE '' END, trim(p_note)), 300),
      order_revision = order_revision + 1,
      updated_by = v_actor,
      updated_at = now()
  WHERE id = p_order_id;

  UPDATE public.public_order_tracking
  SET total_pkr = v_next_total,
      remaining_balance_pkr = v_next_remaining,
      guest_count = coalesce(p_guest_count, guest_count),
      updated_at = now()
  WHERE order_id = p_order_id;

  INSERT INTO public.order_history (order_id, action, note, actor_email, actor_uid)
  VALUES (p_order_id, 'customer_qr_addon_added', coalesce(nullif(trim(p_note), ''), 'QR dine-in add-on items added'), v_actor, auth.uid());

  RETURN jsonb_build_object(
    'order_id', p_order_id,
    'order_number', v_order.order_number,
    'total_pkr', v_next_total,
    'order_revision', v_order.order_revision + 1
  );
END;
$$;

-- 4C. Customer Resubmit Digital Payment Proof
CREATE OR REPLACE FUNCTION public.rpc_resubmit_payment_proof(
  p_order_id uuid,
  p_transaction_id text DEFAULT NULL,
  p_payment_proof_url text DEFAULT NULL,
  p_external_id text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order public.orders%ROWTYPE;
  v_tid text := nullif(left(trim(coalesce(p_transaction_id, '')), 80), '');
  v_proof text := nullif(left(trim(coalesce(p_payment_proof_url, '')), 440000), '');
  v_actor text := coalesce(nullif(public.current_user_email(), ''), 'customer');
BEGIN
  IF v_tid IS NULL AND v_proof IS NULL THEN
    RAISE EXCEPTION 'Please provide a Transaction ID (TID) or payment screenshot.';
  END IF;

  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order not found.';
  END IF;
  IF v_order.payment_status = 'paid' THEN
    RAISE EXCEPTION 'Order payment has already been settled.';
  END IF;
  IF v_order.customer_uid IS NOT NULL AND auth.uid() IS DISTINCT FROM v_order.customer_uid AND NOT public.has_staff_permission('confirmCod') THEN
    RAISE EXCEPTION 'Permission denied: cannot update another customer order.';
  END IF;
  IF v_order.customer_uid IS NULL AND nullif(trim(coalesce(p_external_id, '')), '') IS NOT NULL
     AND coalesce(v_order.external_id, '') <> trim(p_external_id) THEN
    RAISE EXCEPTION 'Permission denied: order reference mismatch.';
  END IF;

  UPDATE public.orders
  SET payment_verification_status = 'pending_verification',
      payment_rejected_reason = NULL,
      payment_status = 'partial',
      transaction_id = coalesce(v_tid, transaction_id),
      payment_proof_url = coalesce(v_proof, payment_proof_url),
      order_revision = order_revision + 1,
      updated_by = v_actor,
      updated_at = now()
  WHERE id = p_order_id;

  UPDATE public.public_order_tracking
  SET payment_verification_status = 'pending_verification',
      payment_rejected_reason = NULL,
      payment_status = 'partial',
      updated_at = now()
  WHERE order_id = p_order_id;

  INSERT INTO public.order_history (order_id, action, note, actor_email, actor_uid)
  VALUES (
    p_order_id,
    'customer_payment_proof_resubmitted',
    'Customer resubmitted payment proof' || CASE WHEN v_tid IS NOT NULL THEN ' (TID: ' || v_tid || ')' ELSE '' END,
    v_actor,
    auth.uid()
  );

  RETURN jsonb_build_object('order_id', p_order_id, 'payment_verification_status', 'pending_verification');
END;
$$;

-- 4D. Customer Order Review Submission (resolves order UUID from external_id safely)
CREATE OR REPLACE FUNCTION public.rpc_submit_review(p_review jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_external_id text := coalesce(nullif(trim(p_review ->> 'id'), ''), 'rev_' || gen_random_uuid()::text);
  v_raw_order text := nullif(trim(coalesce(p_review ->> 'order_id', p_review ->> 'orderId', '')), '');
  v_order_uuid uuid;
  v_raw_rider text := nullif(trim(coalesce(p_review ->> 'rider_id', p_review ->> 'riderId', '')), '');
  v_rider_uuid uuid;
  v_item_rating integer := least(5, greatest(1, coalesce((p_review ->> 'item_rating')::integer, (p_review ->> 'itemRating')::integer, 5)));
  v_rider_rating integer := COALESCE((p_review ->> 'rider_rating')::integer, (p_review ->> 'riderRating')::integer);
  v_review_id uuid;
BEGIN
  IF v_raw_order IS NOT NULL THEN
    BEGIN
      v_order_uuid := v_raw_order::uuid;
    EXCEPTION WHEN invalid_text_representation THEN
      SELECT id INTO v_order_uuid FROM public.orders WHERE external_id = v_raw_order LIMIT 1;
    END;
  END IF;

  IF v_raw_rider IS NOT NULL THEN
    BEGIN
      v_rider_uuid := v_raw_rider::uuid;
    EXCEPTION WHEN invalid_text_representation THEN
      SELECT id INTO v_rider_uuid FROM public.riders WHERE external_id = v_raw_rider LIMIT 1;
    END;
  END IF;

  IF v_rider_rating IS NOT NULL THEN
    v_rider_rating := least(5, greatest(1, v_rider_rating));
  END IF;

  INSERT INTO public.reviews (
    external_id, order_id, order_number, customer_name, item_rating, item_comment,
    item_ids, item_names, rider_id, rider_name, rider_rating, rider_tags, rider_comment, via_whatsapp
  )
  VALUES (
    v_external_id,
    v_order_uuid,
    coalesce(nullif(trim(coalesce(p_review ->> 'order_number', p_review ->> 'orderNumber')), ''), 'DS-ORDER'),
    coalesce(nullif(trim(coalesce(p_review ->> 'customer_name', p_review ->> 'customerName')), ''), 'Customer'),
    v_item_rating,
    nullif(left(trim(coalesce(p_review ->> 'item_comment', p_review ->> 'itemComment', '')), 500), ''),
    COALESCE((SELECT array_agg(x) FROM jsonb_array_elements_text(coalesce(p_review -> 'item_ids', p_review -> 'itemIds', '[]'::jsonb)) x), ARRAY[]::text[]),
    COALESCE((SELECT array_agg(x) FROM jsonb_array_elements_text(coalesce(p_review -> 'item_names', p_review -> 'itemNames', '[]'::jsonb)) x), ARRAY[]::text[]),
    v_rider_uuid,
    nullif(left(trim(coalesce(p_review ->> 'rider_name', p_review ->> 'riderName', '')), 120), ''),
    v_rider_rating,
    COALESCE((SELECT array_agg(x) FROM jsonb_array_elements_text(coalesce(p_review -> 'rider_tags', p_review -> 'riderTags', '[]'::jsonb)) x), ARRAY[]::text[]),
    nullif(left(trim(coalesce(p_review ->> 'rider_comment', p_review ->> 'riderComment', '')), 500), ''),
    coalesce((p_review ->> 'via_whatsapp')::boolean, (p_review ->> 'viaWhatsApp')::boolean, false)
  )
  ON CONFLICT (external_id) DO UPDATE SET
    item_rating = EXCLUDED.item_rating,
    item_comment = EXCLUDED.item_comment,
    rider_rating = EXCLUDED.rider_rating,
    rider_tags = EXCLUDED.rider_tags,
    rider_comment = EXCLUDED.rider_comment,
    via_whatsapp = EXCLUDED.via_whatsapp,
    updated_at = now()
  RETURNING id INTO v_review_id;

  RETURN jsonb_build_object('review_id', v_review_id, 'external_id', v_external_id);
END;
$$;

-- 4E. Safe Non-Financial Customer Web Profile Upsert (never touches khata/credit columns)
CREATE OR REPLACE FUNCTION public.rpc_upsert_customer_profile(p_profile jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_phone text := left(trim(coalesce(p_profile ->> 'phone', '')), 32);
  v_name text := left(trim(coalesce(p_profile ->> 'name', '')), 120);
  v_clear_gps boolean := coalesce((p_profile ->> 'clear_gps')::boolean, false);
  v_cust_id uuid;
BEGIN
  IF length(v_phone) < 7 OR v_name = '' THEN
    RAISE EXCEPTION 'Valid name and phone number are required.';
  END IF;

  INSERT INTO public.customers (
    external_id, auth_user_id, phone, name, address, delivery_instructions, address_label,
    last_lat, last_lng, location_map_url, location_updated_at,
    website_logged_in, logged_in_at, source, last_order_at
  )
  VALUES (
    nullif(trim(coalesce(p_profile ->> 'external_id', '')), ''),
    auth.uid(),
    v_phone,
    v_name,
    nullif(left(trim(coalesce(p_profile ->> 'address', '')), 400), ''),
    nullif(left(trim(coalesce(p_profile ->> 'delivery_instructions', '')), 300), ''),
    CASE WHEN (p_profile ->> 'address_label') IN ('Home', 'Office', 'Other') THEN (p_profile ->> 'address_label') ELSE NULL END,
    CASE WHEN v_clear_gps THEN NULL ELSE (p_profile ->> 'last_lat')::double precision END,
    CASE WHEN v_clear_gps THEN NULL ELSE (p_profile ->> 'last_lng')::double precision END,
    CASE WHEN v_clear_gps THEN NULL ELSE nullif(left(trim(coalesce(p_profile ->> 'location_map_url', '')), 500), '') END,
    CASE WHEN v_clear_gps THEN NULL ELSE (p_profile ->> 'location_updated_at')::timestamptz END,
    coalesce((p_profile ->> 'website_logged_in')::boolean, false),
    (p_profile ->> 'logged_in_at')::timestamptz,
    'customer_web',
    (p_profile ->> 'last_order_at')::timestamptz
  )
  ON CONFLICT (phone) DO UPDATE SET
    auth_user_id = coalesce(public.customers.auth_user_id, EXCLUDED.auth_user_id),
    name = EXCLUDED.name,
    address = coalesce(EXCLUDED.address, public.customers.address),
    delivery_instructions = coalesce(EXCLUDED.delivery_instructions, public.customers.delivery_instructions),
    address_label = coalesce(EXCLUDED.address_label, public.customers.address_label),
    last_lat = CASE WHEN v_clear_gps THEN NULL ELSE coalesce(EXCLUDED.last_lat, public.customers.last_lat) END,
    last_lng = CASE WHEN v_clear_gps THEN NULL ELSE coalesce(EXCLUDED.last_lng, public.customers.last_lng) END,
    location_map_url = CASE WHEN v_clear_gps THEN NULL ELSE coalesce(EXCLUDED.location_map_url, public.customers.location_map_url) END,
    location_updated_at = CASE WHEN v_clear_gps THEN NULL ELSE coalesce(EXCLUDED.location_updated_at, public.customers.location_updated_at) END,
    website_logged_in = public.customers.website_logged_in OR EXCLUDED.website_logged_in,
    logged_in_at = coalesce(EXCLUDED.logged_in_at, public.customers.logged_in_at),
    last_order_at = coalesce(EXCLUDED.last_order_at, public.customers.last_order_at),
    updated_at = now()
  RETURNING id INTO v_cust_id;

  RETURN jsonb_build_object('customer_id', v_cust_id);
END;
$$;

-- ============================================================================
-- 5. EXPLICIT FUNCTION EXECUTE GRANTS (Least-Privilege: Anon Only Gets Customer RPCs)
-- ============================================================================

REVOKE ALL ON FUNCTION public.rpc_create_order_atomic(jsonb, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_create_order_atomic(jsonb, jsonb) TO anon, authenticated;

REVOKE ALL ON FUNCTION public.rpc_customer_cancel_order(uuid, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_customer_cancel_order(uuid, text, text) TO anon, authenticated;

REVOKE ALL ON FUNCTION public.rpc_customer_add_order_items(uuid, jsonb, integer, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_customer_add_order_items(uuid, jsonb, integer, text) TO anon, authenticated;

REVOKE ALL ON FUNCTION public.rpc_resubmit_payment_proof(uuid, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_resubmit_payment_proof(uuid, text, text, text) TO anon, authenticated;

REVOKE ALL ON FUNCTION public.rpc_submit_review(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_submit_review(jsonb) TO anon, authenticated;

REVOKE ALL ON FUNCTION public.rpc_upsert_customer_profile(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_upsert_customer_profile(jsonb) TO anon, authenticated;

-- Staff/Admin RPCs: authenticated only (enforced internally by has_staff_permission / is_active_staff)
GRANT EXECUTE ON FUNCTION
  public.current_user_email(),
  public.is_super_admin(),
  public.is_active_staff(),
  public.has_staff_role(text[]),
  public.has_staff_permission(text),
  public.is_assigned_rider_for_order(uuid),
  public.rpc_transition_order_stage(uuid, text, text),
  public.rpc_record_order_payment(uuid, integer, text, text, text, text, text),
  public.rpc_assign_rider_atomic(uuid, uuid),
  public.rpc_confirm_cod_handover(uuid, integer, text, text),
  public.rpc_record_khata_entry(uuid, text, integer, text, uuid, text, text, text, text),
  public.rpc_adjust_inventory_stock(uuid, text, numeric, integer, text, uuid, text),
  public.rpc_transfer_table_atomic(uuid, uuid, uuid),
  public.rpc_sync_offline_batch(text, text, jsonb)
TO authenticated;
