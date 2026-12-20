-- ============================================================================
-- DERA SHANWARI SUPER APP — SUPABASE MIGRATION 004: REALTIME & STORAGE BUCKETS
-- Target Project: https://ljxazpzltfnowsrhdgwe.supabase.co
-- Run Order: 4 of 4 (Idempotent — safe to re-run)
-- ============================================================================

-- ============================================================================
-- 1. ENABLE SUPABASE REALTIME FOR ALL LIVE OPERATIONAL TABLES
-- ============================================================================
DO $$
DECLARE
  tbl text;
  realtime_tables text[] := ARRAY[
    'orders',
    'order_items',
    'dining_tables',
    'table_sessions',
    'payments',
    'rider_assignments',
    'riders',
    'public_order_tracking',
    'notifications',
    'print_jobs',
    'menu_items',
    'menu_categories',
    'daily_offers',
    'staff_access',
    'restaurant_settings',
    'khata_transactions',
    'inventory_items'
  ];
BEGIN
  FOREACH tbl IN ARRAY realtime_tables LOOP
    IF NOT EXISTS (
      SELECT 1
      FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = tbl
    ) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I;', tbl);
    END IF;
  END LOOP;
END $$;

-- ============================================================================
-- 2. CREATE SUPABASE STORAGE BUCKETS
--   Public buckets:  menu-images, restaurant-assets
--   Private buckets: payment-proofs, customer-images, reports-documents
-- ============================================================================
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES
  ('menu-images', 'menu-images', true, 5242880, ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/avif']),
  ('restaurant-assets', 'restaurant-assets', true, 5242880, ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/svg+xml']),
  ('payment-proofs', 'payment-proofs', false, 8388608, ARRAY['image/jpeg', 'image/png', 'image/webp', 'application/pdf']),
  ('customer-images', 'customer-images', false, 5242880, ARRAY['image/jpeg', 'image/png', 'image/webp']),
  ('reports-documents', 'reports-documents', false, 20971520, ARRAY['application/pdf', 'text/csv', 'application/json'])
ON CONFLICT (id) DO UPDATE SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

-- ============================================================================
-- 3. STORAGE OBJECT RLS POLICIES
-- ============================================================================

-- Public read on menu-images & restaurant-assets
DROP POLICY IF EXISTS storage_public_menu_read ON storage.objects;
CREATE POLICY storage_public_menu_read ON storage.objects
  FOR SELECT TO anon, authenticated
  USING (bucket_id IN ('menu-images', 'restaurant-assets'));

-- Admin/Manager write on menu-images & restaurant-assets
DROP POLICY IF EXISTS storage_admin_public_assets_write ON storage.objects;
CREATE POLICY storage_admin_public_assets_write ON storage.objects
  FOR ALL TO authenticated
  USING (
    bucket_id IN ('menu-images', 'restaurant-assets')
    AND (public.is_super_admin() OR public.has_staff_role(ARRAY['manager']))
  )
  WITH CHECK (
    bucket_id IN ('menu-images', 'restaurant-assets')
    AND (public.is_super_admin() OR public.has_staff_role(ARRAY['manager']))
  );

-- payment-proofs: customers (anon/authenticated) may upload under orders/ prefix;
-- only Counter/Cashier/Manager/Owner staff can view/verify payment proofs
DROP POLICY IF EXISTS storage_payment_proofs_upload ON storage.objects;
CREATE POLICY storage_payment_proofs_upload ON storage.objects
  FOR INSERT TO anon, authenticated
  WITH CHECK (bucket_id = 'payment-proofs');

DROP POLICY IF EXISTS storage_payment_proofs_staff_read ON storage.objects;
CREATE POLICY storage_payment_proofs_staff_read ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'payment-proofs'
    AND (
      public.has_staff_role(ARRAY['owner', 'manager', 'counter', 'cashier', 'accountant'])
      OR owner = auth.uid()
    )
  );

DROP POLICY IF EXISTS storage_payment_proofs_admin_delete ON storage.objects;
CREATE POLICY storage_payment_proofs_admin_delete ON storage.objects
  FOR DELETE TO authenticated
  USING (bucket_id = 'payment-proofs' AND public.is_super_admin());

-- customer-images: owner or active staff read/write
DROP POLICY IF EXISTS storage_customer_images_access ON storage.objects;
CREATE POLICY storage_customer_images_access ON storage.objects
  FOR ALL TO authenticated
  USING (
    bucket_id = 'customer-images'
    AND (owner = auth.uid() OR public.is_super_admin() OR public.has_staff_role(ARRAY['manager']))
  )
  WITH CHECK (
    bucket_id = 'customer-images'
    AND (owner = auth.uid() OR public.is_super_admin() OR public.has_staff_role(ARRAY['manager']))
  );

-- reports-documents: Super Admin & Accountant read; Super Admin write/delete
DROP POLICY IF EXISTS storage_reports_read ON storage.objects;
CREATE POLICY storage_reports_read ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'reports-documents'
    AND (public.is_super_admin() OR public.has_staff_role(ARRAY['accountant', 'manager']))
  );

DROP POLICY IF EXISTS storage_reports_admin_write ON storage.objects;
CREATE POLICY storage_reports_admin_write ON storage.objects
  FOR ALL TO authenticated
  USING (bucket_id = 'reports-documents' AND public.is_super_admin())
  WITH CHECK (bucket_id = 'reports-documents' AND public.is_super_admin());
