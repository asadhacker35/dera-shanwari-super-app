-- ============================================================================
-- DERA SHANWARI SUPER APP — MIGRATION 012
-- Counter Accept Order & Order Stage Transition RPC Authorization Fix
-- Target Supabase Project: ljxazpzltfnowsrhdgwe
--
-- ROOT CAUSE FIXED:
--   Counter browser clients sign in with Firebase Auth (no Supabase JWT), so
--   direct browser RPC calls ran as `anon` and failed with:
--     "Unauthorized to transition order stage"
--   Order stage transitions now route through the authenticated Express server
--   endpoint POST /api/ops/orders/transition-stage, which verifies the Firebase
--   ID token + authoritative DB staff role/permissions and calls this RPC using
--   the server-only SUPABASE_SECRET_KEY (service_role).
--
-- SECURITY & DATA SAFETY:
--   * Preserves exact function signature: rpc_transition_order_stage(uuid, text, text).
--   * SECURITY DEFINER with search_path = public.
--   * Revokes EXECUTE from PUBLIC, anon, and authenticated.
--   * Grants EXECUTE ONLY to service_role.
--   * Enforces FOR UPDATE locking, duplicate-acceptance protection, and
--     dual-table (restaurant_tables + dining_tables) safe release.
--   * Non-destructive & idempotent (safe to re-run; never alters RLS or rows).
-- ============================================================================

-- Ensure required tracking/revision columns exist on public.orders without duplication
ALTER TABLE IF EXISTS public.orders
  ADD COLUMN IF NOT EXISTS external_id text,
  ADD COLUMN IF NOT EXISTS table_id text,
  ADD COLUMN IF NOT EXISTS operational_state text,
  ADD COLUMN IF NOT EXISTS accepted_at timestamptz NULL,
  ADD COLUMN IF NOT EXISTS accepted_by text NULL,
  ADD COLUMN IF NOT EXISTS preparation_started_at timestamptz NULL,
  ADD COLUMN IF NOT EXISTS ready_at timestamptz NULL,
  ADD COLUMN IF NOT EXISTS ready_by text NULL,
  ADD COLUMN IF NOT EXISTS dispatched_at timestamptz NULL,
  ADD COLUMN IF NOT EXISTS delivered_at timestamptz NULL,
  ADD COLUMN IF NOT EXISTS completed_at timestamptz NULL,
  ADD COLUMN IF NOT EXISTS completed_by text NULL,
  ADD COLUMN IF NOT EXISTS cancel_reason text NULL,
  ADD COLUMN IF NOT EXISTS deleted_at timestamptz NULL,
  ADD COLUMN IF NOT EXISTS updated_by text NULL,
  ADD COLUMN IF NOT EXISTS order_revision integer NOT NULL DEFAULT 1;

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
  v_role text := COALESCE(current_setting('request.jwt.claim.role', true), current_user);
  v_order public.orders%ROWTYPE;
  v_actor text := COALESCE(NULLIF(auth.jwt() ->> 'email', ''), 'server_ops_proxy');
  v_from text;
  v_next text := lower(trim(COALESCE(p_next_status, '')));
  v_op_state text;
  v_now timestamptz := now();
  v_next_rev integer;
BEGIN
  IF v_role <> 'service_role' THEN
    RAISE EXCEPTION 'Unauthorized to transition order stage: server-verified service_role execution required.';
  END IF;

  IF v_next NOT IN ('accepted', 'preparing', 'ready', 'dispatched', 'delivered', 'completed', 'cancelled') THEN
    RAISE EXCEPTION 'Validation failed: unsupported target order status "%".', p_next_status;
  END IF;

  SELECT * INTO v_order
  FROM public.orders
  WHERE id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order % not found.', p_order_id;
  END IF;

  IF v_order.deleted_at IS NOT NULL AND v_next <> 'cancelled' THEN
    RAISE EXCEPTION 'Archived order % cannot transition to "%".', p_order_id, v_next;
  END IF;

  v_from := lower(trim(COALESCE(v_order.status, 'pending')));
  IF v_from = 'new' THEN
    v_from := 'pending';
  END IF;

  IF v_from IN ('completed', 'cancelled') THEN
    RAISE EXCEPTION 'Conflict: Order #% is already % and cannot be updated.', COALESCE(v_order.order_number, p_order_id::text), v_from;
  END IF;

  -- Prevent duplicate acceptance & concurrent stage regressions
  IF v_next = 'accepted' AND v_from IN ('accepted', 'preparing', 'ready', 'dispatched', 'delivered', 'completed') THEN
    RAISE EXCEPTION 'Conflict: Order #% has already been accepted (current status: %).', COALESCE(v_order.order_number, p_order_id::text), v_from;
  END IF;
  IF v_next = 'preparing' AND v_from IN ('preparing', 'ready', 'dispatched', 'delivered', 'completed') THEN
    RAISE EXCEPTION 'Conflict: Order #% has already been accepted (current status: %).', COALESCE(v_order.order_number, p_order_id::text), v_from;
  END IF;
  IF v_next = 'ready' AND v_from IN ('ready', 'dispatched', 'delivered', 'completed') THEN
    RAISE EXCEPTION 'Conflict: Order #% is already %.', COALESCE(v_order.order_number, p_order_id::text), v_from;
  END IF;
  IF v_next = 'dispatched' AND v_from IN ('dispatched', 'delivered', 'completed') THEN
    RAISE EXCEPTION 'Conflict: Order #% is already %.', COALESCE(v_order.order_number, p_order_id::text), v_from;
  END IF;
  IF v_next = 'delivered' AND v_from IN ('delivered', 'completed') THEN
    RAISE EXCEPTION 'Conflict: Order #% is already %.', COALESCE(v_order.order_number, p_order_id::text), v_from;
  END IF;

  v_op_state := CASE v_next
    WHEN 'accepted' THEN 'CONFIRMED'
    WHEN 'preparing' THEN 'PREPARING'
    WHEN 'ready' THEN 'READY'
    WHEN 'dispatched' THEN 'OUT_FOR_DELIVERY'
    WHEN 'delivered' THEN 'DELIVERED_PENDING_HANDOVER'
    WHEN 'completed' THEN 'COMPLETED'
    WHEN 'cancelled' THEN 'CANCELLED'
    ELSE v_order.operational_state
  END;

  v_next_rev := COALESCE(v_order.order_revision, 1) + 1;

  UPDATE public.orders
  SET status = v_next,
      operational_state = v_op_state,
      accepted_at = CASE WHEN v_next IN ('accepted', 'preparing') AND accepted_at IS NULL THEN v_now ELSE accepted_at END,
      accepted_by = CASE WHEN v_next IN ('accepted', 'preparing') AND accepted_by IS NULL THEN v_actor ELSE accepted_by END,
      preparation_started_at = CASE WHEN v_next = 'preparing' AND preparation_started_at IS NULL THEN v_now ELSE preparation_started_at END,
      ready_at = CASE WHEN v_next = 'ready' AND ready_at IS NULL THEN v_now ELSE ready_at END,
      ready_by = CASE WHEN v_next = 'ready' THEN v_actor ELSE ready_by END,
      dispatched_at = CASE WHEN v_next = 'dispatched' AND dispatched_at IS NULL THEN v_now ELSE dispatched_at END,
      delivered_at = CASE WHEN v_next = 'delivered' AND delivered_at IS NULL THEN v_now ELSE delivered_at END,
      completed_at = CASE WHEN v_next = 'completed' AND completed_at IS NULL THEN v_now ELSE completed_at END,
      completed_by = CASE WHEN v_next = 'completed' THEN v_actor ELSE completed_by END,
      cancel_reason = CASE WHEN v_next = 'cancelled' THEN COALESCE(NULLIF(trim(p_note), ''), cancel_reason) ELSE cancel_reason END,
      updated_by = v_actor,
      order_revision = v_next_rev,
      updated_at = v_now
  WHERE id = p_order_id;

  -- Release linked table (supports both dining_tables and restaurant_tables safely)
  IF v_next IN ('completed', 'cancelled') THEN
    IF to_regclass('public.dining_tables') IS NOT NULL THEN
      EXECUTE 'UPDATE public.dining_tables
        SET status = ''free'',
            active_order_id = NULL,
            active_order_external_id = NULL,
            guest_count = 0,
            occupied_since = NULL,
            server_name = NULL,
            updated_by = $1,
            version = COALESCE(version, 1) + 1,
            updated_at = $2
        WHERE active_order_id = $3
           OR ($4 IS NOT NULL AND id::text = $4 AND active_order_id = $3)'
      USING v_actor, v_now, p_order_id, v_order.table_id::text;
    END IF;

    IF to_regclass('public.restaurant_tables') IS NOT NULL THEN
      EXECUTE 'UPDATE public.restaurant_tables rt
        SET status = ''free'',
            active_order_id = NULL,
            guest_count = 0,
            current_guests = 0,
            occupied_since = NULL,
            server_name = NULL,
            updated_by = $1,
            version = COALESCE(version, 1) + 1,
            updated_at = $2
        WHERE (to_jsonb(rt) ->> ''active_order_id'') = $3
           OR ($4 IS NOT NULL AND (to_jsonb(rt) ->> ''active_order_id'') = $4)'
      USING v_actor, v_now, p_order_id::text, v_order.external_id;
    END IF;

    IF to_regclass('public.table_sessions') IS NOT NULL THEN
      EXECUTE 'UPDATE public.table_sessions
        SET status = ''closed'',
            closed_at = $1,
            updated_at = $1
        WHERE order_id = $2 AND status = ''open'''
      USING v_now, p_order_id;
    END IF;
  END IF;

  -- Sync public tracking snapshot if table exists
  IF to_regclass('public.public_order_tracking') IS NOT NULL THEN
    EXECUTE 'UPDATE public.public_order_tracking
      SET status = $1,
          preparation_started_at = CASE WHEN $1 = ''preparing'' AND preparation_started_at IS NULL THEN $2 ELSE preparation_started_at END,
          ready_at = CASE WHEN $1 = ''ready'' AND ready_at IS NULL THEN $2 ELSE ready_at END,
          completed_at = CASE WHEN $1 = ''completed'' AND completed_at IS NULL THEN $2 ELSE completed_at END,
          updated_at = $2
      WHERE order_id = $3'
    USING v_next, v_now, p_order_id;
  END IF;

  -- Append order_history if table exists
  IF to_regclass('public.order_history') IS NOT NULL THEN
    EXECUTE 'INSERT INTO public.order_history (order_id, action, from_status, to_status, note, actor_email, actor_uid)
      VALUES ($1, ''status_transition'', $2, $3, $4, $5, auth.uid())'
    USING p_order_id, v_from, v_next, p_note, v_actor;
  END IF;

  RETURN jsonb_build_object(
    'order_id', p_order_id,
    'from_status', v_from,
    'to_status', v_next,
    'operational_state', v_op_state,
    'order_revision', v_next_rev
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_transition_order_stage(uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_transition_order_stage(uuid, text, text) TO service_role;

NOTIFY pgrst, 'reload schema';
