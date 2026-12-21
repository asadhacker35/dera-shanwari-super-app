-- ============================================================================
-- DERA SHANWARI SUPER APP — SUPABASE MIGRATION 006: ADVANCED TABLES & IDENTITY
-- Target Project: https://ljxazpzltfnowsrhdgwe.supabase.co
-- Run Order: 6 of 6 (Idempotent — safe to re-run)
--
-- Implements:
--   1. Dining table schema upgrades: label, occupied_since, reserved_for,
--      updated_by, version (optimistic locking), status 'cleaning'.
--   2. public.authorized_emails compatibility view over public.staff_access
--      and updated has_staff_permission() supporting forceFreeTable,
--      applyDiscount, and manageMenu.
--   3. Atomic table release trigger when an order transitions to completed/cancelled.
--   4. Atomic SECURITY DEFINER table RPCs (role-checked, optimistic-versioned):
--      - table_open_order
--      - table_add_items
--      - table_update_guests
--      - table_transfer
--      - table_merge
--      - table_split_bill
--      - table_move_item
--      - table_free (orphan / force-free w/ reason + unpaid guard / release)
--      - table_reserve
--      - table_settle
--      - table_set_cleaning
--      - table_update_meta
--      - rpc_find_table_orphans
--      - table_repair_orphans
--   5. Non-PII customer tracking RPC: rpc_get_public_order_tracking.
--   6. Explicit least-privilege EXECUTE grants.
-- ============================================================================

-- ============================================================================
-- 1. DINING TABLES SCHEMA UPGRADES
-- ============================================================================

ALTER TABLE public.dining_tables
  ADD COLUMN IF NOT EXISTS label text,
  ADD COLUMN IF NOT EXISTS occupied_since timestamptz,
  ADD COLUMN IF NOT EXISTS reserved_for jsonb,
  ADD COLUMN IF NOT EXISTS updated_by text,
  ADD COLUMN IF NOT EXISTS version integer NOT NULL DEFAULT 1;

-- Expand status CHECK constraint to include 'cleaning'
DO $$
DECLARE
  v_conname text;
BEGIN
  FOR v_conname IN
    SELECT c.conname
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'public'
      AND t.relname = 'dining_tables'
      AND c.contype = 'c'
      AND pg_get_constraintdef(c.oid) ILIKE '%status%'
  LOOP
    EXECUTE format('ALTER TABLE public.dining_tables DROP CONSTRAINT IF EXISTS %I', v_conname);
  END LOOP;

  ALTER TABLE public.dining_tables
    ADD CONSTRAINT dining_tables_status_check
    CHECK (status IN ('free', 'occupied', 'reserved', 'cleaning'));
END $$;

-- Backfill label for existing rows
UPDATE public.dining_tables
SET label = coalesce(nullif(trim(label), ''), 'Table ' || table_number)
WHERE label IS NULL OR trim(label) = '';

-- Backfill occupied_since for currently occupied tables from active order created_at
UPDATE public.dining_tables dt
SET occupied_since = coalesce(
  dt.occupied_since,
  (SELECT o.created_at FROM public.orders o WHERE o.id = dt.active_order_id LIMIT 1),
  dt.updated_at,
  now()
)
WHERE dt.status = 'occupied' AND dt.occupied_since IS NULL;

CREATE INDEX IF NOT EXISTS idx_dining_tables_active_order ON public.dining_tables (active_order_id);
CREATE INDEX IF NOT EXISTS idx_dining_tables_version ON public.dining_tables (id, version);

-- ============================================================================
-- 2. IDENTITY BRIDGE & PERMISSIONS (authorized_emails view + forceFreeTable)
-- ============================================================================

CREATE OR REPLACE VIEW public.authorized_emails
WITH (security_invoker = true) AS
SELECT
  sa.id,
  sa.external_id,
  sa.email,
  sa.user_id,
  sa.name,
  sa.role,
  sa.roles,
  sa.status,
  sa.active,
  sa.can_manage_offers,
  sa.can_release_tables,
  sa.permissions,
  sa.photo_url,
  sa.notes,
  sa.created_by,
  sa.last_login_at,
  sa.last_activity_at,
  sa.created_at,
  sa.updated_at
FROM public.staff_access sa;

GRANT SELECT ON public.authorized_emails TO authenticated;

CREATE OR REPLACE FUNCTION public.has_staff_permission(perm_key text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.is_super_admin()
    OR EXISTS (
      SELECT 1
      FROM public.staff_access sa
      WHERE sa.active = true
        AND sa.status = 'active'
        AND (
          (auth.uid() IS NOT NULL AND sa.user_id = auth.uid())
          OR (public.current_user_email() <> '' AND lower(sa.email) = public.current_user_email())
        )
        AND (
          sa.role IN ('owner', 'manager')
          OR 'owner' = ANY(sa.roles)
          OR 'manager' = ANY(sa.roles)
          OR coalesce((sa.permissions ->> perm_key)::boolean, false) = true
          OR (perm_key = 'manageOffers' AND sa.can_manage_offers = true)
          OR (perm_key = 'releaseTables' AND sa.can_release_tables = true)
          -- Counter / Cashier / Kitchen defaults unless explicitly revoked (false)
          OR (
            (sa.role IN ('counter', 'cashier', 'kitchen') OR sa.roles && ARRAY['counter', 'cashier', 'kitchen']::text[])
            AND perm_key IN ('readOrders', 'acceptOrders', 'updateOrderStatus', 'updateOrderInfo', 'kitchenAccess', 'printReceipts')
            AND coalesce((sa.permissions ->> perm_key)::boolean, true) = true
          )
          -- Counter / Cashier extended POS & Table defaults (including forceFreeTable & applyDiscount)
          OR (
            (sa.role IN ('counter', 'cashier') OR sa.roles && ARRAY['counter', 'cashier']::text[])
            AND perm_key IN ('managePos', 'manageTables', 'releaseTables', 'forceFreeTable', 'applyDiscount', 'assignRiders', 'confirmCod')
            AND coalesce((sa.permissions ->> perm_key)::boolean, true) = true
          )
          -- Waiter defaults: open/add/serve/transfer/print, NEVER forceFreeTable or applyDiscount unless explicitly granted
          OR (
            (sa.role = 'waiter' OR 'waiter' = ANY(sa.roles))
            AND perm_key IN ('readOrders', 'updateOrderInfo', 'printReceipts', 'manageTables')
            AND coalesce((sa.permissions ->> perm_key)::boolean, true) = true
          )
        )
    );
$$;

-- Helper: resolve a dining table row by UUID or external_id
CREATE OR REPLACE FUNCTION public._resolve_table_uuid(p_ref text)
RETURNS uuid
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uuid uuid;
  v_clean text := nullif(trim(coalesce(p_ref, '')), '');
BEGIN
  IF v_clean IS NULL THEN
    RETURN NULL;
  END IF;
  BEGIN
    v_uuid := v_clean::uuid;
    IF EXISTS (SELECT 1 FROM public.dining_tables WHERE id = v_uuid) THEN
      RETURN v_uuid;
    END IF;
  EXCEPTION WHEN invalid_text_representation THEN
    -- fall through to external_id lookup
  END;
  SELECT id INTO v_uuid
  FROM public.dining_tables
  WHERE external_id = v_clean OR table_number = v_clean
  LIMIT 1;
  RETURN v_uuid;
END;
$$;

-- Helper: resolve an order row by UUID or external_id
CREATE OR REPLACE FUNCTION public._resolve_order_uuid(p_ref text)
RETURNS uuid
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uuid uuid;
  v_clean text := nullif(trim(coalesce(p_ref, '')), '');
BEGIN
  IF v_clean IS NULL THEN
    RETURN NULL;
  END IF;
  BEGIN
    v_uuid := v_clean::uuid;
    IF EXISTS (SELECT 1 FROM public.orders WHERE id = v_uuid) THEN
      RETURN v_uuid;
    END IF;
  EXCEPTION WHEN invalid_text_representation THEN
    -- fall through
  END;
  SELECT id INTO v_uuid
  FROM public.orders
  WHERE external_id = v_clean OR order_number = v_clean
  LIMIT 1;
  RETURN v_uuid;
END;
$$;

-- Helper: recalculate an order's subtotal, tax, total, remaining from order_items
CREATE OR REPLACE FUNCTION public._recalc_order_totals(p_order_id uuid)
RETURNS TABLE(subtotal_pkr integer, tax_pkr integer, total_pkr integer, remaining_pkr integer)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order public.orders%ROWTYPE;
  v_sub integer := 0;
  v_tax_pct numeric := 0;
  v_tax integer := 0;
  v_total integer := 0;
  v_rem integer := 0;
  v_pay_status text;
BEGIN
  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  SELECT coalesce(sum(line_total_pkr), 0)::integer INTO v_sub
  FROM public.order_items
  WHERE order_id = p_order_id;

  SELECT coalesce(tax_percent, 0) INTO v_tax_pct
  FROM public.restaurant_settings
  WHERE id = 'main'
  LIMIT 1;

  v_tax := CASE
    WHEN v_tax_pct > 0 THEN round(greatest(0, v_sub - v_order.discount_pkr) * (v_tax_pct / 100.0))::integer
    ELSE 0
  END;
  v_total := greatest(0, v_sub - v_order.discount_pkr + v_tax + v_order.delivery_fee_pkr + v_order.extra_charges_pkr);
  v_rem := greatest(0, v_total - v_order.paid_pkr);
  v_pay_status := CASE
    WHEN v_order.payment_status = 'refunded' THEN 'refunded'
    WHEN v_order.paid_pkr >= v_total AND v_total > 0 THEN 'paid'
    WHEN v_order.paid_pkr > 0 THEN 'partial'
    ELSE 'unpaid'
  END;

  UPDATE public.orders
  SET subtotal_pkr = v_sub,
      tax_pkr = v_tax,
      total_pkr = v_total,
      remaining_balance_pkr = v_rem,
      payment_status = v_pay_status,
      order_revision = order_revision + 1,
      updated_at = now()
  WHERE id = p_order_id;

  UPDATE public.public_order_tracking
  SET total_pkr = v_total,
      remaining_balance_pkr = v_rem,
      payment_status = v_pay_status,
      updated_at = now()
  WHERE order_id = p_order_id;

  RETURN QUERY SELECT v_sub, v_tax, v_total, v_rem;
END;
$$;

-- ============================================================================
-- 3. ATOMIC TRIGGER: RELEASE TABLE ON TERMINAL ORDER STATE
-- ============================================================================

CREATE OR REPLACE FUNCTION public.fn_release_table_on_order_terminal()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.order_type = 'dine_in'
     AND NEW.table_id IS NOT NULL
     AND (NEW.status IN ('completed', 'cancelled') OR NEW.operational_state IN ('COMPLETED', 'CANCELLED', 'BUMPED_INCOMPLETE', 'ABANDONED'))
     AND (
       OLD.status NOT IN ('completed', 'cancelled')
       OR OLD.operational_state NOT IN ('COMPLETED', 'CANCELLED', 'BUMPED_INCOMPLETE', 'ABANDONED')
     )
  THEN
    UPDATE public.dining_tables
    SET status = 'free',
        active_order_id = NULL,
        active_order_external_id = NULL,
        guest_count = 0,
        occupied_since = NULL,
        server_name = NULL,
        updated_by = coalesce(NEW.updated_by, 'system'),
        version = version + 1,
        updated_at = now()
    WHERE id = NEW.table_id
      AND (active_order_id = NEW.id OR active_order_external_id = NEW.external_id);

    UPDATE public.table_sessions
    SET status = 'closed',
        closed_at = now(),
        updated_at = now()
    WHERE table_id = NEW.table_id
      AND order_id = NEW.id
      AND status = 'open';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_release_table_on_order_terminal ON public.orders;
CREATE TRIGGER trg_release_table_on_order_terminal
  AFTER UPDATE OF status, operational_state ON public.orders
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_release_table_on_order_terminal();

-- ============================================================================
-- 4. CUSTOMER-SAFE NON-PII ORDER TRACKING RPC
-- ============================================================================

CREATE OR REPLACE FUNCTION public.rpc_get_public_order_tracking(p_ref text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_clean text := nullif(trim(coalesce(p_ref, '')), '');
  v_row public.public_order_tracking%ROWTYPE;
BEGIN
  IF v_clean IS NULL THEN
    RETURN NULL;
  END IF;
  SELECT * INTO v_row
  FROM public.public_order_tracking pot
  WHERE pot.order_number = v_clean
     OR pot.external_id = v_clean
     OR pot.order_id::text = v_clean
  LIMIT 1;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  RETURN jsonb_build_object(
    'id', coalesce(v_row.external_id, v_row.order_id::text),
    'order_number', v_row.order_number,
    'order_type', v_row.order_type,
    'status', v_row.status,
    'payment_method', v_row.payment_method,
    'payment_status', v_row.payment_status,
    'payment_verification_status', v_row.payment_verification_status,
    'payment_rejected_reason', v_row.payment_rejected_reason,
    'paid_pkr', v_row.paid_pkr,
    'remaining_balance_pkr', v_row.remaining_balance_pkr,
    'table_external_id', v_row.table_external_id,
    'table_label', v_row.table_label,
    'guest_count', v_row.guest_count,
    'total_pkr', v_row.total_pkr,
    'preparation_started_at', v_row.preparation_started_at,
    'preparation_target_minutes', v_row.preparation_target_minutes,
    'ready_at', v_row.ready_at,
    'completed_at', v_row.completed_at,
    'rider_name', v_row.rider_name,
    'rider_lat', v_row.rider_lat,
    'rider_lng', v_row.rider_lng,
    'rider_location_updated_at', v_row.rider_location_updated_at,
    'delivery_lat', v_row.delivery_lat,
    'delivery_lng', v_row.delivery_lng,
    'updated_at', v_row.updated_at
  );
END;
$$;

-- ============================================================================
-- 5. ATOMIC TABLE MANAGEMENT RPCs
-- ============================================================================

-- 5A. table_open_order
CREATE OR REPLACE FUNCTION public.table_open_order(
  p_table_ref text,
  p_items jsonb,
  p_guest_count integer DEFAULT 1,
  p_server_name text DEFAULT NULL,
  p_notes text DEFAULT NULL,
  p_channel text DEFAULT 'counter_app',
  p_idempotency_key text DEFAULT NULL,
  p_expected_version integer DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_table_id uuid;
  v_table public.dining_tables%ROWTYPE;
  v_actor text := coalesce(nullif(public.current_user_email(), ''), 'staff');
  v_res jsonb;
  v_order_id uuid;
BEGIN
  IF NOT (public.has_staff_permission('manageTables') OR public.has_staff_permission('managePos')) THEN
    RAISE EXCEPTION 'Permission denied: manageTables or managePos required to open a table order.';
  END IF;

  v_table_id := public._resolve_table_uuid(p_table_ref);
  IF v_table_id IS NULL THEN
    RAISE EXCEPTION 'Table "%" not found.', p_table_ref;
  END IF;

  SELECT * INTO v_table FROM public.dining_tables WHERE id = v_table_id FOR UPDATE;
  IF p_expected_version IS NOT NULL AND v_table.version <> p_expected_version THEN
    RAISE EXCEPTION 'Conflict: table % was modified by another device (expected v%, current v%). Refresh and retry.',
      v_table.table_number, p_expected_version, v_table.version;
  END IF;

  IF v_table.status = 'occupied' AND v_table.active_order_id IS NOT NULL THEN
    IF EXISTS (
      SELECT 1 FROM public.orders
      WHERE id = v_table.active_order_id
        AND status NOT IN ('completed', 'cancelled')
        AND operational_state NOT IN ('COMPLETED', 'CANCELLED', 'BUMPED_INCOMPLETE', 'ABANDONED')
    ) THEN
      RAISE EXCEPTION 'Table % already has an active order. Use table_add_items instead.', v_table.table_number;
    END IF;
  END IF;

  v_res := public.rpc_create_order_atomic(
    jsonb_build_object(
      'idempotency_key', coalesce(nullif(trim(p_idempotency_key), ''), 'tbl_open_' || v_table.table_number || '_' || gen_random_uuid()::text),
      'channel', CASE WHEN p_channel IN ('counter_app', 'waiter_app', 'pos_walkin') THEN p_channel ELSE 'counter_app' END,
      'order_type', 'dine_in',
      'status', 'accepted',
      'operational_state', 'CONFIRMED',
      'table_id', v_table.id::text,
      'table_external_id', coalesce(v_table.external_id, v_table.id::text),
      'table_label', coalesce(nullif(v_table.label, ''), 'Table ' || v_table.table_number),
      'guest_count', greatest(1, least(60, coalesce(p_guest_count, 1))),
      'server_name', coalesce(nullif(trim(p_server_name), ''), v_actor),
      'notes', p_notes,
      'created_by', v_actor
    ),
    p_items
  );

  v_order_id := (v_res ->> 'order_id')::uuid;

  UPDATE public.dining_tables
  SET status = 'occupied',
      active_order_id = v_order_id,
      active_order_external_id = v_order_id::text,
      guest_count = greatest(1, least(60, coalesce(p_guest_count, 1))),
      occupied_since = now(),
      reserved_for = NULL,
      server_name = coalesce(nullif(trim(p_server_name), ''), v_actor),
      updated_by = v_actor,
      version = version + 1,
      updated_at = now()
  WHERE id = v_table.id;

  RETURN v_res || jsonb_build_object('table_id', v_table.id, 'table_version', v_table.version + 1);
END;
$$;

-- 5B. table_add_items (also queues a kitchen_addon_ticket print_job)
CREATE OR REPLACE FUNCTION public.table_add_items(
  p_table_ref text,
  p_items jsonb,
  p_note text DEFAULT NULL,
  p_actor_source text DEFAULT 'counter_app',
  p_expected_version integer DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_table_id uuid;
  v_table public.dining_tables%ROWTYPE;
  v_order public.orders%ROWTYPE;
  v_actor text := coalesce(nullif(public.current_user_email(), ''), 'staff');
  v_batch_id text := 'addon_' || extract(epoch from now())::bigint::text;
  v_item jsonb;
  v_qty integer;
  v_unit integer;
  v_line integer;
  v_totals record;
  v_payload_lines text := '';
BEGIN
  IF NOT (public.has_staff_permission('manageTables') OR public.has_staff_permission('updateOrderInfo') OR public.has_staff_permission('managePos')) THEN
    RAISE EXCEPTION 'Permission denied: cannot add items to table order.';
  END IF;
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Validation failed: at least one item is required.';
  END IF;

  v_table_id := public._resolve_table_uuid(p_table_ref);
  IF v_table_id IS NULL THEN
    RAISE EXCEPTION 'Table "%" not found.', p_table_ref;
  END IF;
  SELECT * INTO v_table FROM public.dining_tables WHERE id = v_table_id FOR UPDATE;
  IF p_expected_version IS NOT NULL AND v_table.version <> p_expected_version THEN
    RAISE EXCEPTION 'Conflict: table % was updated elsewhere. Refresh and retry.', v_table.table_number;
  END IF;
  IF v_table.active_order_id IS NULL THEN
    RAISE EXCEPTION 'Table % has no active order. Use table_open_order first.', v_table.table_number;
  END IF;

  SELECT * INTO v_order FROM public.orders WHERE id = v_table.active_order_id FOR UPDATE;
  IF NOT FOUND OR v_order.status IN ('completed', 'cancelled') THEN
    RAISE EXCEPTION 'Table % order is already closed.', v_table.table_number;
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    v_qty := greatest(1, least(200, coalesce((v_item ->> 'quantity')::integer, 1)));
    v_unit := greatest(0, coalesce((v_item ->> 'unit_price_pkr')::integer, 0));
    v_line := greatest(0, coalesce((v_item ->> 'line_total_pkr')::integer, v_unit * v_qty));
    v_payload_lines := v_payload_lines || format(E'%sx %s%s\n', v_qty, coalesce(v_item ->> 'name', 'Item'),
      CASE WHEN nullif(trim(coalesce(v_item ->> 'note', '')), '') IS NOT NULL THEN ' (' || trim(v_item ->> 'note') || ')' ELSE '' END);

    INSERT INTO public.order_items (
      order_id, line_id, item_external_id, name, unit_price_pkr, quantity, line_total_pkr,
      department, note, modifiers, source, is_add_on, batch_id
    ) VALUES (
      v_order.id,
      coalesce(nullif(v_item ->> 'line_id', ''), gen_random_uuid()::text),
      v_item ->> 'item_id',
      coalesce(v_item ->> 'name', 'Item'),
      v_unit,
      v_qty,
      v_line,
      v_item ->> 'department',
      v_item ->> 'note',
      coalesce(v_item -> 'modifiers', '[]'::jsonb),
      coalesce(nullif(p_actor_source, ''), 'counter_app'),
      true,
      v_batch_id
    );
  END LOOP;

  SELECT * INTO v_totals FROM public._recalc_order_totals(v_order.id);

  UPDATE public.orders
  SET updated_by = v_actor,
      metadata = coalesce(metadata, '{}'::jsonb) || jsonb_build_object(
        'lastAddOnId', v_batch_id,
        'lastAddOnAt', now(),
        'lastAddOnItems', p_items
      )
  WHERE id = v_order.id;

  UPDATE public.dining_tables
  SET updated_by = v_actor,
      version = version + 1,
      updated_at = now()
  WHERE id = v_table.id;

  -- Queue kitchen add-on KOT print job
  INSERT INTO public.print_jobs (
    idempotency_key, order_id, order_number, job_type, paper_width, printer_target,
    status, is_duplicate, requested_by_email, payload_text
  ) VALUES (
    'kot_addon_' || v_order.id::text || '_' || v_batch_id,
    v_order.id,
    v_order.order_number,
    'kitchen_addon_ticket',
    '80mm',
    'kitchen',
    'queued',
    false,
    v_actor,
    format(E'*** KITCHEN ADD-ON ***\nTable: %s  Order: %s\n%s%s',
      coalesce(v_table.label, 'Table ' || v_table.table_number),
      v_order.order_number,
      v_payload_lines,
      CASE WHEN nullif(trim(coalesce(p_note, '')), '') IS NOT NULL THEN 'Note: ' || trim(p_note) ELSE '' END)
  )
  ON CONFLICT (idempotency_key) DO NOTHING;

  INSERT INTO public.order_history (order_id, action, note, actor_email, actor_uid)
  VALUES (v_order.id, 'table_addon_items', coalesce(nullif(trim(p_note), ''), 'Added items to table (' || v_batch_id || ')'), v_actor, auth.uid());

  RETURN jsonb_build_object(
    'order_id', v_order.id,
    'order_number', v_order.order_number,
    'total_pkr', v_totals.total_pkr,
    'batch_id', v_batch_id,
    'table_version', v_table.version + 1
  );
END;
$$;

-- 5C. table_update_guests
CREATE OR REPLACE FUNCTION public.table_update_guests(
  p_table_ref text,
  p_guest_count integer,
  p_expected_version integer DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_table_id uuid := public._resolve_table_uuid(p_table_ref);
  v_table public.dining_tables%ROWTYPE;
  v_guests integer := greatest(0, least(60, coalesce(p_guest_count, 0)));
  v_actor text := coalesce(nullif(public.current_user_email(), ''), 'staff');
BEGIN
  IF NOT (public.has_staff_permission('manageTables') OR public.has_staff_permission('updateOrderInfo')) THEN
    RAISE EXCEPTION 'Permission denied: cannot update guest count.';
  END IF;
  IF v_table_id IS NULL THEN RAISE EXCEPTION 'Table not found.'; END IF;
  SELECT * INTO v_table FROM public.dining_tables WHERE id = v_table_id FOR UPDATE;
  IF p_expected_version IS NOT NULL AND v_table.version <> p_expected_version THEN
    RAISE EXCEPTION 'Conflict: table % changed on another device.', v_table.table_number;
  END IF;

  UPDATE public.dining_tables
  SET guest_count = v_guests, updated_by = v_actor, version = version + 1, updated_at = now()
  WHERE id = v_table.id;

  IF v_table.active_order_id IS NOT NULL THEN
    UPDATE public.orders
    SET guest_count = v_guests, updated_by = v_actor, updated_at = now()
    WHERE id = v_table.active_order_id;
    UPDATE public.public_order_tracking
    SET guest_count = v_guests, updated_at = now()
    WHERE order_id = v_table.active_order_id;
    UPDATE public.table_sessions
    SET guest_count = v_guests, updated_at = now()
    WHERE table_id = v_table.id AND order_id = v_table.active_order_id AND status = 'open';
  END IF;

  RETURN jsonb_build_object('table_id', v_table.id, 'guest_count', v_guests, 'table_version', v_table.version + 1);
END;
$$;

-- 5D. table_transfer
CREATE OR REPLACE FUNCTION public.table_transfer(
  p_from_table_ref text,
  p_to_table_ref text,
  p_note text DEFAULT NULL,
  p_expected_version integer DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_from_id uuid := public._resolve_table_uuid(p_from_table_ref);
  v_to_id uuid := public._resolve_table_uuid(p_to_table_ref);
  v_from public.dining_tables%ROWTYPE;
  v_to public.dining_tables%ROWTYPE;
  v_order public.orders%ROWTYPE;
  v_actor text := coalesce(nullif(public.current_user_email(), ''), 'staff');
BEGIN
  IF NOT public.has_staff_permission('manageTables') THEN
    RAISE EXCEPTION 'Permission denied: manageTables required.';
  END IF;
  IF v_from_id IS NULL OR v_to_id IS NULL OR v_from_id = v_to_id THEN
    RAISE EXCEPTION 'Validation failed: choose two distinct valid tables.';
  END IF;

  -- Lock tables in deterministic UUID order to prevent deadlocks
  IF v_from_id < v_to_id THEN
    SELECT * INTO v_from FROM public.dining_tables WHERE id = v_from_id FOR UPDATE;
    SELECT * INTO v_to FROM public.dining_tables WHERE id = v_to_id FOR UPDATE;
  ELSE
    SELECT * INTO v_to FROM public.dining_tables WHERE id = v_to_id FOR UPDATE;
    SELECT * INTO v_from FROM public.dining_tables WHERE id = v_from_id FOR UPDATE;
  END IF;

  IF p_expected_version IS NOT NULL AND v_from.version <> p_expected_version THEN
    RAISE EXCEPTION 'Conflict: source table % was modified elsewhere.', v_from.table_number;
  END IF;
  IF v_to.status = 'occupied' AND v_to.active_order_id IS NOT NULL THEN
    RAISE EXCEPTION 'Destination Table % is already occupied. Use table_merge to combine bills.', v_to.table_number;
  END IF;
  IF v_from.active_order_id IS NULL THEN
    RAISE EXCEPTION 'Source Table % has no active order to transfer.', v_from.table_number;
  END IF;

  SELECT * INTO v_order FROM public.orders WHERE id = v_from.active_order_id FOR UPDATE;
  IF NOT FOUND OR v_order.status IN ('completed', 'cancelled') THEN
    RAISE EXCEPTION 'Source table order is already closed.';
  END IF;

  UPDATE public.orders
  SET table_id = v_to.id,
      table_external_id = coalesce(v_to.external_id, v_to.id::text),
      table_label = coalesce(v_to.label, 'Table ' || v_to.table_number),
      order_revision = order_revision + 1,
      updated_by = v_actor,
      metadata = coalesce(metadata, '{}'::jsonb) || jsonb_build_object(
        'lastTableTransferFrom', coalesce(v_from.label, 'Table ' || v_from.table_number),
        'lastTableTransferTo', coalesce(v_to.label, 'Table ' || v_to.table_number),
        'lastTableTransferAt', now(),
        'lastTableTransferBy', v_actor
      ),
      updated_at = now()
  WHERE id = v_order.id;

  UPDATE public.public_order_tracking
  SET table_external_id = coalesce(v_to.external_id, v_to.id::text),
      table_label = coalesce(v_to.label, 'Table ' || v_to.table_number),
      updated_at = now()
  WHERE order_id = v_order.id;

  UPDATE public.dining_tables
  SET status = 'occupied',
      active_order_id = v_order.id,
      active_order_external_id = coalesce(v_order.external_id, v_order.id::text),
      guest_count = coalesce(v_from.guest_count, v_order.guest_count, 1),
      occupied_since = coalesce(v_from.occupied_since, v_order.created_at, now()),
      reserved_for = NULL,
      server_name = coalesce(v_from.server_name, v_order.server_name),
      updated_by = v_actor,
      version = version + 1,
      updated_at = now()
  WHERE id = v_to.id;

  UPDATE public.dining_tables
  SET status = 'free',
      active_order_id = NULL,
      active_order_external_id = NULL,
      guest_count = 0,
      occupied_since = NULL,
      server_name = NULL,
      updated_by = v_actor,
      version = version + 1,
      updated_at = now()
  WHERE id = v_from.id;

  UPDATE public.table_sessions
  SET status = 'transferred', transferred_to_table_id = v_to.id, closed_at = now(), updated_at = now()
  WHERE table_id = v_from.id AND order_id = v_order.id AND status = 'open';

  INSERT INTO public.table_sessions (table_id, order_id, waiter_user_id, server_name, guest_count, status)
  VALUES (v_to.id, v_order.id, auth.uid(), v_order.server_name, greatest(1, coalesce(v_from.guest_count, 1)), 'open');

  INSERT INTO public.order_history (order_id, action, note, actor_email, actor_uid)
  VALUES (v_order.id, 'table_transferred',
    format('Transferred from %s to %s%s',
      coalesce(v_from.label, 'Table ' || v_from.table_number),
      coalesce(v_to.label, 'Table ' || v_to.table_number),
      CASE WHEN nullif(trim(coalesce(p_note, '')), '') IS NOT NULL THEN ' — ' || trim(p_note) ELSE '' END),
    v_actor, auth.uid());

  RETURN jsonb_build_object('order_id', v_order.id, 'from_table_id', v_from.id, 'to_table_id', v_to.id);
END;
$$;

-- 5E. table_merge (merges source table order items & payments into destination table order)
CREATE OR REPLACE FUNCTION public.table_merge(
  p_source_table_ref text,
  p_dest_table_ref text,
  p_note text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_src_id uuid := public._resolve_table_uuid(p_source_table_ref);
  v_dst_id uuid := public._resolve_table_uuid(p_dest_table_ref);
  v_src public.dining_tables%ROWTYPE;
  v_dst public.dining_tables%ROWTYPE;
  v_src_ord public.orders%ROWTYPE;
  v_dst_ord public.orders%ROWTYPE;
  v_totals record;
  v_actor text := coalesce(nullif(public.current_user_email(), ''), 'staff');
BEGIN
  IF NOT (public.has_staff_permission('manageTables') AND public.has_staff_permission('managePos')) THEN
    RAISE EXCEPTION 'Permission denied: manageTables and managePos required to merge tables.';
  END IF;
  IF v_src_id IS NULL OR v_dst_id IS NULL OR v_src_id = v_dst_id THEN
    RAISE EXCEPTION 'Choose two distinct occupied tables to merge.';
  END IF;

  IF v_src_id < v_dst_id THEN
    SELECT * INTO v_src FROM public.dining_tables WHERE id = v_src_id FOR UPDATE;
    SELECT * INTO v_dst FROM public.dining_tables WHERE id = v_dst_id FOR UPDATE;
  ELSE
    SELECT * INTO v_dst FROM public.dining_tables WHERE id = v_dst_id FOR UPDATE;
    SELECT * INTO v_src FROM public.dining_tables WHERE id = v_src_id FOR UPDATE;
  END IF;

  IF v_src.active_order_id IS NULL OR v_dst.active_order_id IS NULL THEN
    RAISE EXCEPTION 'Both tables must have active orders to merge.';
  END IF;

  SELECT * INTO v_src_ord FROM public.orders WHERE id = v_src.active_order_id FOR UPDATE;
  SELECT * INTO v_dst_ord FROM public.orders WHERE id = v_dst.active_order_id FOR UPDATE;

  -- Move all order items & payments from source order to destination order
  UPDATE public.order_items SET order_id = v_dst_ord.id WHERE order_id = v_src_ord.id;
  UPDATE public.payments SET order_id = v_dst_ord.id, order_external_id = coalesce(v_dst_ord.external_id, v_dst_ord.id::text) WHERE order_id = v_src_ord.id;

  -- Merge discounts, delivery fees, paid amounts & guests
  UPDATE public.orders
  SET discount_pkr = discount_pkr + v_src_ord.discount_pkr,
      extra_charges_pkr = extra_charges_pkr + v_src_ord.extra_charges_pkr,
      paid_pkr = paid_pkr + v_src_ord.paid_pkr,
      guest_count = coalesce(guest_count, 0) + coalesce(v_src_ord.guest_count, 0),
      notes = left(coalesce(nullif(notes, '') || ' | ', '') || 'Merged with ' || coalesce(v_src.label, 'Table ' || v_src.table_number), 300),
      updated_by = v_actor
  WHERE id = v_dst_ord.id;

  -- Cancel empty merged source order
  UPDATE public.orders
  SET status = 'cancelled',
      operational_state = 'CANCELLED',
      subtotal_pkr = 0,
      total_pkr = 0,
      paid_pkr = 0,
      remaining_balance_pkr = 0,
      cancel_reason = 'Merged into ' || v_dst_ord.order_number,
      updated_by = v_actor,
      order_revision = order_revision + 1,
      updated_at = now()
  WHERE id = v_src_ord.id;

  SELECT * INTO v_totals FROM public._recalc_order_totals(v_dst_ord.id);

  UPDATE public.dining_tables
  SET guest_count = coalesce(guest_count, 0) + coalesce(v_src.guest_count, 0),
      updated_by = v_actor,
      version = version + 1,
      updated_at = now()
  WHERE id = v_dst.id;

  UPDATE public.dining_tables
  SET status = 'free',
      active_order_id = NULL,
      active_order_external_id = NULL,
      guest_count = 0,
      occupied_since = NULL,
      server_name = NULL,
      updated_by = v_actor,
      version = version + 1,
      updated_at = now()
  WHERE id = v_src.id;

  INSERT INTO public.order_history (order_id, action, note, actor_email, actor_uid)
  VALUES (v_dst_ord.id, 'table_merged',
    format('Merged %s (#%s) into %s (#%s)%s',
      coalesce(v_src.label, 'Table ' || v_src.table_number), v_src_ord.order_number,
      coalesce(v_dst.label, 'Table ' || v_dst.table_number), v_dst_ord.order_number,
      CASE WHEN nullif(trim(coalesce(p_note, '')), '') IS NOT NULL THEN ' — ' || trim(p_note) ELSE '' END),
    v_actor, auth.uid());

  RETURN jsonb_build_object(
    'dest_order_id', v_dst_ord.id,
    'dest_order_number', v_dst_ord.order_number,
    'merged_total_pkr', v_totals.total_pkr,
    'freed_table_id', v_src.id
  );
END;
$$;

-- 5F. table_split_bill (creates a takeaway split bill containing chosen line_ids; total sum preserved)
CREATE OR REPLACE FUNCTION public.table_split_bill(
  p_table_ref text,
  p_line_ids text[],
  p_note text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_table_id uuid := public._resolve_table_uuid(p_table_ref);
  v_table public.dining_tables%ROWTYPE;
  v_orig public.orders%ROWTYPE;
  v_new_order_id uuid;
  v_new_order_num text;
  v_moved_count integer := 0;
  v_orig_totals record;
  v_new_totals record;
  v_actor text := coalesce(nullif(public.current_user_email(), ''), 'staff');
BEGIN
  IF NOT (public.has_staff_permission('manageTables') AND public.has_staff_permission('managePos')) THEN
    RAISE EXCEPTION 'Permission denied: manageTables and managePos required to split a bill.';
  END IF;
  IF p_line_ids IS NULL OR array_length(p_line_ids, 1) IS NULL THEN
    RAISE EXCEPTION 'Select at least one line item to split onto a new bill.';
  END IF;

  SELECT * INTO v_table FROM public.dining_tables WHERE id = v_table_id FOR UPDATE;
  IF NOT FOUND OR v_table.active_order_id IS NULL THEN
    RAISE EXCEPTION 'Table has no active order to split.';
  END IF;

  SELECT * INTO v_orig FROM public.orders WHERE id = v_table.active_order_id FOR UPDATE;

  -- Ensure at least 1 item stays behind on the original bill
  IF (SELECT count(*) FROM public.order_items WHERE order_id = v_orig.id AND NOT (line_id = ANY(p_line_ids))) = 0 THEN
    RAISE EXCEPTION 'Cannot move every line item off the original bill. Leave at least one item or settle the full bill.';
  END IF;

  v_new_order_num := v_orig.order_number || '-S' || lpad((floor(random() * 90 + 10))::text, 2, '0');

  INSERT INTO public.orders (
    order_number, idempotency_key, channel, order_type, status, operational_state,
    table_label, guest_count, server_name, subtotal_pkr, discount_pkr, tax_pkr,
    delivery_fee_pkr, extra_charges_pkr, total_pkr, paid_pkr, remaining_balance_pkr,
    payment_method, payment_status, notes, created_by, updated_by
  ) VALUES (
    v_new_order_num, 'split_' || v_orig.id::text || '_' || gen_random_uuid()::text,
    v_orig.channel, 'takeaway', v_orig.status, v_orig.operational_state,
    coalesce(v_table.label, 'Table ' || v_table.table_number) || ' (Split)',
    1, v_orig.server_name, 0, 0, 0, 0, 0, 0, 0, 0,
    v_orig.payment_method, 'unpaid',
    coalesce(nullif(trim(p_note), ''), 'Split from ' || v_orig.order_number),
    v_actor, v_actor
  )
  RETURNING id INTO v_new_order_id;

  UPDATE public.order_items
  SET order_id = v_new_order_id
  WHERE order_id = v_orig.id AND line_id = ANY(p_line_ids);
  GET DIAGNOSTICS v_moved_count = ROW_COUNT;

  IF v_moved_count = 0 THEN
    DELETE FROM public.orders WHERE id = v_new_order_id;
    RAISE EXCEPTION 'No matching items found to split.';
  END IF;

  SELECT * INTO v_orig_totals FROM public._recalc_order_totals(v_orig.id);
  SELECT * INTO v_new_totals FROM public._recalc_order_totals(v_new_order_id);

  INSERT INTO public.public_order_tracking (
    order_id, external_id, order_number, order_type, status, payment_method,
    payment_status, paid_pkr, remaining_balance_pkr, table_label, total_pkr
  ) VALUES (
    v_new_order_id, v_new_order_id::text, v_new_order_num, 'takeaway', v_orig.status,
    v_orig.payment_method, 'unpaid', 0, v_new_totals.total_pkr,
    coalesce(v_table.label, 'Table ' || v_table.table_number) || ' (Split)', v_new_totals.total_pkr
  );

  INSERT INTO public.order_history (order_id, action, note, actor_email, actor_uid)
  VALUES
    (v_orig.id, 'bill_split_source', format('Split %s item(s) to #%s', v_moved_count, v_new_order_num), v_actor, auth.uid()),
    (v_new_order_id, 'bill_split_created', format('Created from #%s (%s item(s))', v_orig.order_number, v_moved_count), v_actor, auth.uid());

  RETURN jsonb_build_object(
    'original_order_id', v_orig.id,
    'original_total_pkr', v_orig_totals.total_pkr,
    'split_order_id', v_new_order_id,
    'split_order_number', v_new_order_num,
    'split_total_pkr', v_new_totals.total_pkr
  );
END;
$$;

-- 5G. table_move_item (moves a single line item from one occupied table order to another)
CREATE OR REPLACE FUNCTION public.table_move_item(
  p_source_table_ref text,
  p_dest_table_ref text,
  p_line_id text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_src_id uuid := public._resolve_table_uuid(p_source_table_ref);
  v_dst_id uuid := public._resolve_table_uuid(p_dest_table_ref);
  v_src public.dining_tables%ROWTYPE;
  v_dst public.dining_tables%ROWTYPE;
  v_moved integer := 0;
  v_src_totals record;
  v_dst_totals record;
  v_actor text := coalesce(nullif(public.current_user_email(), ''), 'staff');
BEGIN
  IF NOT public.has_staff_permission('manageTables') THEN
    RAISE EXCEPTION 'Permission denied: manageTables required.';
  END IF;
  IF v_src_id IS NULL OR v_dst_id IS NULL OR v_src_id = v_dst_id THEN
    RAISE EXCEPTION 'Choose two distinct occupied tables.';
  END IF;

  SELECT * INTO v_src FROM public.dining_tables WHERE id = v_src_id FOR UPDATE;
  SELECT * INTO v_dst FROM public.dining_tables WHERE id = v_dst_id FOR UPDATE;
  IF v_src.active_order_id IS NULL OR v_dst.active_order_id IS NULL THEN
    RAISE EXCEPTION 'Both tables must have active orders to move an item.';
  END IF;

  UPDATE public.order_items
  SET order_id = v_dst.active_order_id
  WHERE order_id = v_src.active_order_id AND line_id = p_line_id;
  GET DIAGNOSTICS v_moved = ROW_COUNT;

  IF v_moved = 0 THEN
    RAISE EXCEPTION 'Line item "%" not found on source table.', p_line_id;
  END IF;

  SELECT * INTO v_src_totals FROM public._recalc_order_totals(v_src.active_order_id);
  SELECT * INTO v_dst_totals FROM public._recalc_order_totals(v_dst.active_order_id);

  INSERT INTO public.order_history (order_id, action, note, actor_email, actor_uid)
  VALUES
    (v_src.active_order_id, 'item_moved_out', format('Moved line %s to %s', p_line_id, coalesce(v_dst.label, 'Table ' || v_dst.table_number)), v_actor, auth.uid()),
    (v_dst.active_order_id, 'item_moved_in', format('Received line %s from %s', p_line_id, coalesce(v_src.label, 'Table ' || v_src.table_number)), v_actor, auth.uid());

  RETURN jsonb_build_object(
    'source_total_pkr', v_src_totals.total_pkr,
    'dest_total_pkr', v_dst_totals.total_pkr
  );
END;
$$;

-- 5H. table_free (orphan release, force-free w/ reason + permission + unpaid check, or normal release)
CREATE OR REPLACE FUNCTION public.table_free(
  p_table_ref text,
  p_mode text DEFAULT 'orphan', -- 'orphan' | 'force' | 'release'
  p_reason text DEFAULT NULL,
  p_acknowledge_unpaid boolean DEFAULT false,
  p_expected_version integer DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_table_id uuid := public._resolve_table_uuid(p_table_ref);
  v_table public.dining_tables%ROWTYPE;
  v_order public.orders%ROWTYPE;
  v_has_live_order boolean := false;
  v_actor text := coalesce(nullif(public.current_user_email(), ''), 'staff');
  v_reason text := nullif(trim(coalesce(p_reason, '')), '');
BEGIN
  IF v_table_id IS NULL THEN
    RAISE EXCEPTION 'Table "%" not found.', p_table_ref;
  END IF;
  SELECT * INTO v_table FROM public.dining_tables WHERE id = v_table_id FOR UPDATE;
  IF p_expected_version IS NOT NULL AND v_table.version <> p_expected_version THEN
    RAISE EXCEPTION 'Conflict: table % was modified elsewhere. Refresh and retry.', v_table.table_number;
  END IF;

  IF v_table.active_order_id IS NOT NULL THEN
    SELECT * INTO v_order FROM public.orders WHERE id = v_table.active_order_id FOR UPDATE;
    v_has_live_order := FOUND
      AND v_order.status NOT IN ('completed', 'cancelled')
      AND v_order.operational_state NOT IN ('COMPLETED', 'CANCELLED', 'BUMPED_INCOMPLETE', 'ABANDONED');
  END IF;

  IF p_mode = 'force' THEN
    IF NOT public.has_staff_permission('forceFreeTable') THEN
      RAISE EXCEPTION 'Permission denied: forceFreeTable permission is required to force-free a table.';
    END IF;
    IF v_reason IS NULL THEN
      RAISE EXCEPTION 'Validation failed: a reason is required to force-free a table.';
    END IF;
    IF v_has_live_order AND v_order.payment_status <> 'paid' AND NOT coalesce(p_acknowledge_unpaid, false) THEN
      RAISE EXCEPTION 'Unpaid balance of Rs % remains on order #%. Confirm unpaid override or settle the bill first.',
        v_order.remaining_balance_pkr, v_order.order_number;
    END IF;
  ELSE
    IF NOT (public.has_staff_permission('releaseTables') OR public.has_staff_permission('manageTables')) THEN
      RAISE EXCEPTION 'Permission denied: releaseTables required.';
    END IF;
    IF v_has_live_order THEN
      RAISE EXCEPTION 'Table % has active order #%. Settle it first or use Force Free with a reason.',
        v_table.table_number, v_order.order_number;
    END IF;
  END IF;

  IF v_has_live_order AND p_mode = 'force' THEN
    UPDATE public.orders
    SET status = 'cancelled',
        operational_state = 'BUMPED_INCOMPLETE',
        bumped_incomplete = true,
        incomplete_reason = 'other',
        incomplete_note = v_reason,
        bumped_at = now(),
        bumped_by = v_actor,
        cancel_reason = 'Force-freed table: ' || v_reason,
        updated_by = v_actor,
        order_revision = order_revision + 1,
        updated_at = now()
    WHERE id = v_order.id;

    UPDATE public.public_order_tracking
    SET status = 'cancelled', updated_at = now()
    WHERE order_id = v_order.id;

    INSERT INTO public.order_history (order_id, action, from_status, to_status, note, actor_email, actor_uid)
    VALUES (v_order.id, 'table_force_freed', v_order.status, 'cancelled', v_reason, v_actor, auth.uid());
  END IF;

  UPDATE public.dining_tables
  SET status = 'free',
      active_order_id = NULL,
      active_order_external_id = NULL,
      guest_count = 0,
      occupied_since = NULL,
      reserved_for = NULL,
      server_name = NULL,
      updated_by = v_actor,
      version = version + 1,
      updated_at = now()
  WHERE id = v_table.id;

  UPDATE public.table_sessions
  SET status = 'closed', closed_at = now(), updated_at = now()
  WHERE table_id = v_table.id AND status = 'open';

  INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_email, actor_uid, details)
  VALUES (
    CASE WHEN p_mode = 'force' THEN 'table_force_free' ELSE 'table_free' END,
    'dining_tables',
    v_table.id::text,
    v_actor,
    auth.uid(),
    jsonb_build_object(
      'table_number', v_table.table_number,
      'previous_status', v_table.status,
      'previous_order_id', v_table.active_order_id,
      'mode', p_mode,
      'reason', v_reason
    )
  );

  RETURN jsonb_build_object(
    'table_id', v_table.id,
    'status', 'free',
    'previous_order_id', v_table.active_order_id,
    'table_version', v_table.version + 1
  );
END;
$$;

-- 5I. table_reserve
CREATE OR REPLACE FUNCTION public.table_reserve(
  p_table_ref text,
  p_reserved_for jsonb DEFAULT NULL, -- NULL cancels reservation back to free
  p_expected_version integer DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_table_id uuid := public._resolve_table_uuid(p_table_ref);
  v_table public.dining_tables%ROWTYPE;
  v_actor text := coalesce(nullif(public.current_user_email(), ''), 'staff');
  v_next_status text;
BEGIN
  IF NOT public.has_staff_permission('manageTables') THEN
    RAISE EXCEPTION 'Permission denied: manageTables required.';
  END IF;
  IF v_table_id IS NULL THEN RAISE EXCEPTION 'Table not found.'; END IF;
  SELECT * INTO v_table FROM public.dining_tables WHERE id = v_table_id FOR UPDATE;
  IF p_expected_version IS NOT NULL AND v_table.version <> p_expected_version THEN
    RAISE EXCEPTION 'Conflict: table % changed elsewhere.', v_table.table_number;
  END IF;
  IF v_table.status = 'occupied' THEN
    RAISE EXCEPTION 'Cannot reserve an occupied table.';
  END IF;

  v_next_status := CASE WHEN p_reserved_for IS NULL THEN 'free' ELSE 'reserved' END;
  UPDATE public.dining_tables
  SET status = v_next_status,
      reserved_for = p_reserved_for,
      updated_by = v_actor,
      version = version + 1,
      updated_at = now()
  WHERE id = v_table.id;

  RETURN jsonb_build_object('table_id', v_table.id, 'status', v_next_status, 'table_version', v_table.version + 1);
END;
$$;

-- 5J. table_settle (records payment & atomically completes order + releases table)
CREATE OR REPLACE FUNCTION public.table_settle(
  p_table_ref text,
  p_payment_method text,
  p_amount_pkr integer,
  p_idempotency_key text,
  p_discount_pkr integer DEFAULT NULL,
  p_complete_and_free boolean DEFAULT true,
  p_note text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_table_id uuid := public._resolve_table_uuid(p_table_ref);
  v_table public.dining_tables%ROWTYPE;
  v_order public.orders%ROWTYPE;
  v_pay_res jsonb;
  v_actor text := coalesce(nullif(public.current_user_email(), ''), 'staff');
BEGIN
  IF NOT (public.has_staff_permission('managePos') OR public.has_staff_permission('confirmCod')) THEN
    RAISE EXCEPTION 'Permission denied: POS settlement permission required.';
  END IF;
  IF v_table_id IS NULL THEN RAISE EXCEPTION 'Table not found.'; END IF;
  SELECT * INTO v_table FROM public.dining_tables WHERE id = v_table_id FOR UPDATE;
  IF v_table.active_order_id IS NULL THEN
    RAISE EXCEPTION 'Table % has no active order to settle.', v_table.table_number;
  END IF;

  SELECT * INTO v_order FROM public.orders WHERE id = v_table.active_order_id FOR UPDATE;

  IF p_discount_pkr IS NOT NULL AND p_discount_pkr <> v_order.discount_pkr THEN
    IF NOT public.has_staff_permission('applyDiscount') THEN
      RAISE EXCEPTION 'Permission denied: applyDiscount required to apply discounts.';
    END IF;
    UPDATE public.orders
    SET discount_pkr = greatest(0, least(subtotal_pkr, p_discount_pkr))
    WHERE id = v_order.id;
    PERFORM public._recalc_order_totals(v_order.id);
    SELECT * INTO v_order FROM public.orders WHERE id = v_order.id;
  END IF;

  IF coalesce(p_amount_pkr, 0) > 0 THEN
    v_pay_res := public.rpc_record_order_payment(
      v_order.id,
      p_amount_pkr,
      coalesce(nullif(trim(p_payment_method), ''), 'Cash'),
      coalesce(nullif(trim(p_idempotency_key), ''), 'settle_' || v_order.id::text || '_' || gen_random_uuid()::text),
      NULL,
      p_note,
      'counter'
    );
  END IF;

  IF p_complete_and_free THEN
    UPDATE public.orders
    SET status = 'completed',
        operational_state = 'COMPLETED',
        completed_at = now(),
        completed_by = v_actor,
        updated_by = v_actor,
        order_revision = order_revision + 1,
        updated_at = now()
    WHERE id = v_order.id;

    UPDATE public.public_order_tracking
    SET status = 'completed', completed_at = now(), updated_at = now()
    WHERE order_id = v_order.id;

    -- Trigger trg_release_table_on_order_terminal also runs; do explicit update for guaranteed return state
    UPDATE public.dining_tables
    SET status = 'free',
        active_order_id = NULL,
        active_order_external_id = NULL,
        guest_count = 0,
        occupied_since = NULL,
        server_name = NULL,
        updated_by = v_actor,
        version = version + 1,
        updated_at = now()
    WHERE id = v_table.id;
  END IF;

  RETURN jsonb_build_object(
    'table_id', v_table.id,
    'order_id', v_order.id,
    'completed', p_complete_and_free,
    'payment', v_pay_res
  );
END;
$$;

-- 5K. table_set_cleaning
CREATE OR REPLACE FUNCTION public.table_set_cleaning(
  p_table_ref text,
  p_needs_cleaning boolean
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_table_id uuid := public._resolve_table_uuid(p_table_ref);
  v_table public.dining_tables%ROWTYPE;
  v_actor text := coalesce(nullif(public.current_user_email(), ''), 'staff');
  v_next_status text;
BEGIN
  IF NOT (public.has_staff_permission('manageTables') OR public.has_staff_permission('releaseTables')) THEN
    RAISE EXCEPTION 'Permission denied: manageTables required.';
  END IF;
  SELECT * INTO v_table FROM public.dining_tables WHERE id = v_table_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Table not found.'; END IF;
  IF v_table.status = 'occupied' THEN
    RAISE EXCEPTION 'Free or settle Table % before marking it for cleaning.', v_table.table_number;
  END IF;
  v_next_status := CASE WHEN p_needs_cleaning THEN 'cleaning' ELSE 'free' END;
  UPDATE public.dining_tables
  SET status = v_next_status, updated_by = v_actor, version = version + 1, updated_at = now()
  WHERE id = v_table.id;
  RETURN jsonb_build_object('table_id', v_table.id, 'status', v_next_status, 'table_version', v_table.version + 1);
END;
$$;

-- 5L. table_update_meta (rename label / seats / shape / floor)
CREATE OR REPLACE FUNCTION public.table_update_meta(
  p_table_ref text,
  p_label text DEFAULT NULL,
  p_seats integer DEFAULT NULL,
  p_shape text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_table_id uuid := public._resolve_table_uuid(p_table_ref);
  v_table public.dining_tables%ROWTYPE;
  v_actor text := coalesce(nullif(public.current_user_email(), ''), 'staff');
BEGIN
  IF NOT (public.is_super_admin() OR public.has_staff_role(ARRAY['owner', 'manager']) OR public.has_staff_permission('managePos')) THEN
    RAISE EXCEPTION 'Permission denied: admin/counter privilege required to edit table metadata.';
  END IF;
  SELECT * INTO v_table FROM public.dining_tables WHERE id = v_table_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Table not found.'; END IF;
  UPDATE public.dining_tables
  SET label = coalesce(nullif(left(trim(p_label), 40), ''), label),
      seats = coalesce(greatest(1, least(60, p_seats)), seats),
      shape = CASE WHEN p_shape IN ('round', 'square') THEN p_shape ELSE shape END,
      updated_by = v_actor,
      version = version + 1,
      updated_at = now()
  WHERE id = v_table.id;
  RETURN jsonb_build_object('table_id', v_table.id, 'table_version', v_table.version + 1);
END;
$$;

-- 5M. rpc_find_table_orphans & table_repair_orphans
CREATE OR REPLACE FUNCTION public.rpc_find_table_orphans()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH active_dine_in AS (
    SELECT o.id, o.external_id, o.order_number, o.table_id, o.table_label, o.guest_count, o.created_at
    FROM public.orders o
    WHERE o.order_type = 'dine_in'
      AND o.status NOT IN ('completed', 'cancelled')
      AND o.operational_state NOT IN ('COMPLETED', 'CANCELLED', 'BUMPED_INCOMPLETE', 'ABANDONED')
  ),
  issues AS (
    -- Occupied without any active order
    SELECT jsonb_build_object(
      'kind', 'occupied_without_order',
      'table_id', dt.id,
      'table_number', dt.table_number,
      'table_label', coalesce(dt.label, 'Table ' || dt.table_number),
      'current_active_order_id', dt.active_order_id
    ) AS issue
    FROM public.dining_tables dt
    WHERE dt.status = 'occupied'
      AND NOT EXISTS (
        SELECT 1 FROM active_dine_in o
        WHERE o.id = dt.active_order_id OR o.table_id = dt.id
      )
    UNION ALL
    -- Active dine-in order pointing to a table that is not occupied
    SELECT jsonb_build_object(
      'kind', 'order_without_occupied_table',
      'table_id', dt.id,
      'table_number', dt.table_number,
      'table_label', coalesce(dt.label, 'Table ' || dt.table_number),
      'order_id', o.id,
      'order_number', o.order_number
    ) AS issue
    FROM active_dine_in o
    JOIN public.dining_tables dt ON dt.id = o.table_id
    WHERE dt.status <> 'occupied'
    UNION ALL
    -- Active order mismatch with table.active_order_id
    SELECT jsonb_build_object(
      'kind', 'wrong_active_order_id',
      'table_id', dt.id,
      'table_number', dt.table_number,
      'table_label', coalesce(dt.label, 'Table ' || dt.table_number),
      'current_active_order_id', dt.active_order_id,
      'expected_order_id', o.id,
      'order_number', o.order_number
    ) AS issue
    FROM active_dine_in o
    JOIN public.dining_tables dt ON dt.id = o.table_id
    WHERE dt.status = 'occupied' AND dt.active_order_id IS DISTINCT FROM o.id
  )
  SELECT coalesce(jsonb_agg(issue), '[]'::jsonb) FROM issues;
$$;

CREATE OR REPLACE FUNCTION public.table_repair_orphans(p_dry_run boolean DEFAULT false)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_issues jsonb;
  v_freed integer := 0;
  v_relinked integer := 0;
  v_actor text := coalesce(nullif(public.current_user_email(), ''), 'staff');
BEGIN
  IF NOT (public.has_staff_permission('releaseTables') OR public.has_staff_permission('manageTables') OR public.is_super_admin()) THEN
    RAISE EXCEPTION 'Permission denied: table repair requires staff authorization.';
  END IF;

  v_issues := public.rpc_find_table_orphans();
  IF coalesce(p_dry_run, false) THEN
    RETURN jsonb_build_object('dry_run', true, 'issues', v_issues, 'freed_count', 0, 'relinked_count', 0);
  END IF;

  -- Relink tables that have a live dine-in order
  WITH latest_live AS (
    SELECT DISTINCT ON (o.table_id)
      o.table_id, o.id, o.external_id, o.guest_count, o.created_at, o.server_name
    FROM public.orders o
    WHERE o.order_type = 'dine_in'
      AND o.table_id IS NOT NULL
      AND o.status NOT IN ('completed', 'cancelled')
      AND o.operational_state NOT IN ('COMPLETED', 'CANCELLED', 'BUMPED_INCOMPLETE', 'ABANDONED')
    ORDER BY o.table_id, o.created_at DESC
  )
  UPDATE public.dining_tables dt
  SET status = 'occupied',
      active_order_id = ll.id,
      active_order_external_id = coalesce(ll.external_id, ll.id::text),
      guest_count = coalesce(nullif(ll.guest_count, 0), dt.guest_count, 1),
      occupied_since = coalesce(dt.occupied_since, ll.created_at, now()),
      server_name = coalesce(ll.server_name, dt.server_name),
      updated_by = v_actor,
      version = dt.version + 1,
      updated_at = now()
  FROM latest_live ll
  WHERE dt.id = ll.table_id
    AND (dt.status <> 'occupied' OR dt.active_order_id IS DISTINCT FROM ll.id);
  GET DIAGNOSTICS v_relinked = ROW_COUNT;

  -- Free occupied tables with zero live orders
  UPDATE public.dining_tables dt
  SET status = 'free',
      active_order_id = NULL,
      active_order_external_id = NULL,
      guest_count = 0,
      occupied_since = NULL,
      server_name = NULL,
      updated_by = v_actor,
      version = dt.version + 1,
      updated_at = now()
  WHERE dt.status = 'occupied'
    AND NOT EXISTS (
      SELECT 1 FROM public.orders o
      WHERE o.order_type = 'dine_in'
        AND (o.table_id = dt.id OR o.id = dt.active_order_id)
        AND o.status NOT IN ('completed', 'cancelled')
        AND o.operational_state NOT IN ('COMPLETED', 'CANCELLED', 'BUMPED_INCOMPLETE', 'ABANDONED')
    );
  GET DIAGNOSTICS v_freed = ROW_COUNT;

  INSERT INTO public.audit_logs (action, entity_type, entity_id, actor_email, actor_uid, details)
  VALUES (
    'table_repair_orphans',
    'dining_tables',
    'bulk',
    v_actor,
    auth.uid(),
    jsonb_build_object('freed_count', v_freed, 'relinked_count', v_relinked, 'issues_before', v_issues)
  );

  RETURN jsonb_build_object(
    'dry_run', false,
    'issues', v_issues,
    'freed_count', v_freed,
    'relinked_count', v_relinked
  );
END;
$$;

-- ============================================================================
-- 6. EXPLICIT LEAST-PRIVILEGE GRANTS
-- ============================================================================

REVOKE ALL ON FUNCTION public.rpc_get_public_order_tracking(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_get_public_order_tracking(text) TO anon, authenticated;

REVOKE ALL ON FUNCTION
  public.table_open_order(text, jsonb, integer, text, text, text, text, integer),
  public.table_add_items(text, jsonb, text, text, integer),
  public.table_update_guests(text, integer, integer),
  public.table_transfer(text, text, text, integer),
  public.table_merge(text, text, text),
  public.table_split_bill(text, text[], text),
  public.table_move_item(text, text, text),
  public.table_free(text, text, text, boolean, integer),
  public.table_reserve(text, jsonb, integer),
  public.table_settle(text, text, integer, text, integer, boolean, text),
  public.table_set_cleaning(text, boolean),
  public.table_update_meta(text, text, integer, text),
  public.rpc_find_table_orphans(),
  public.table_repair_orphans(boolean)
FROM PUBLIC;

GRANT EXECUTE ON FUNCTION
  public.table_open_order(text, jsonb, integer, text, text, text, text, integer),
  public.table_add_items(text, jsonb, text, text, integer),
  public.table_update_guests(text, integer, integer),
  public.table_transfer(text, text, text, integer),
  public.table_merge(text, text, text),
  public.table_split_bill(text, text[], text),
  public.table_move_item(text, text, text),
  public.table_free(text, text, text, boolean, integer),
  public.table_reserve(text, jsonb, integer),
  public.table_settle(text, text, integer, text, integer, boolean, text),
  public.table_set_cleaning(text, boolean),
  public.table_update_meta(text, text, integer, text),
  public.rpc_find_table_orphans(),
  public.table_repair_orphans(boolean)
TO authenticated;
