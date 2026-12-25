-- =============================================================================
-- Dera Shanwari Super App — Migration 0006: Single-Source-of-Truth Order Flow
-- Forward-only, safe & idempotent reinforcement:
--   - Ensures created_at DESC & external_id/idempotency_key lookup indexes
--   - Ensures authenticated Admin/Manager DELETE RLS policy on orders & order_items
--   - Ensures orders, order_items, order_status_history, restaurant_tables,
--     rider_assignments, print_jobs are in supabase_realtime publication
--   - Preserves all existing data & never modifies earlier migrations
-- =============================================================================

CREATE INDEX IF NOT EXISTS idx_orders_created_at_desc
  ON public.orders (created_at DESC)
  WHERE is_archived = false;

CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_idempotency_key_uidx
  ON public.orders (idempotency_key);

CREATE INDEX IF NOT EXISTS idx_orders_source_status_created
  ON public.orders (order_source, status, created_at DESC);

-- Allow Super Admin / Admin / Manager delete under RLS (never Counter, Waiter, Rider, or Customer)
DROP POLICY IF EXISTS orders_delete_admin ON public.orders;
CREATE POLICY orders_delete_admin ON public.orders
  FOR DELETE USING (
    public.is_super_admin()
    OR public.has_staff_role(ARRAY['admin','manager'])
  );

DROP POLICY IF EXISTS order_items_delete_admin ON public.order_items;
CREATE POLICY order_items_delete_admin ON public.order_items
  FOR DELETE USING (
    public.is_super_admin()
    OR public.has_staff_role(ARRAY['admin','manager'])
  );

-- Ensure Realtime publication includes all live order-monitoring tables
DO $$
DECLARE
  tbl text;
  realtime_tables text[] := ARRAY[
    'orders',
    'order_items',
    'order_status_history',
    'restaurant_tables',
    'rider_assignments',
    'delivery_records',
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
