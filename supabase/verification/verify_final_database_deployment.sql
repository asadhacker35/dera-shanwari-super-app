-- ============================================================================
-- DERA SHANWARI SUPER APP — READ-ONLY PRODUCTION DATABASE VERIFICATION SCRIPT
-- Target Supabase Project: ljxazpzltfnowsrhdgwe
-- URL: https://ljxazpzltfnowsrhdgwe.supabase.co
--
-- PURPOSE:
--   Run this 100% READ-ONLY diagnostic script in the Supabase SQL Editor
--   immediately AFTER applying:
--     supabase/migrations/011_final_consolidated_production_migration.sql
--
--   Every statement below is a pure SELECT query. It makes ZERO schema or
--   data modifications.
-- ============================================================================

-- 1. TABLE EXISTENCE & ROW LEVEL SECURITY (RLS) STATUS
--    Expectation: all present tables show rls_enabled = true.
SELECT
  t.table_name,
  (c.oid IS NOT NULL) AS table_exists,
  COALESCE(c.relrowsecurity, false) AS rls_enabled,
  CASE
    WHEN c.oid IS NULL THEN 'OPTIONAL_OR_MISSING'
    WHEN c.relrowsecurity THEN 'PASS'
    ELSE 'FAIL_RLS_DISABLED'
  END AS check_status
FROM (
  VALUES
    ('orders'),
    ('print_jobs'),
    ('restaurant_tables'),
    ('dining_tables'),
    ('rider_assignments'),
    ('riders'),
    ('audit_logs'),
    ('device_push_tokens'),
    ('push_delivery_logs'),
    ('payments'),
    ('expenses'),
    ('cash_sessions'),
    ('khata_accounts'),
    ('khata_transactions')
) AS t(table_name)
LEFT JOIN pg_class c
  ON c.relname = t.table_name
  AND c.relnamespace = 'public'::regnamespace
ORDER BY t.table_name;

-- 2. REQUIRED COLUMNS ON orders, print_jobs & restaurant_tables
--    Expectation: every listed column shows check_status = 'PASS' (for tables that exist).
SELECT
  req.table_name,
  req.column_name,
  col.data_type,
  col.column_default,
  CASE
    WHEN to_regclass('public.' || req.table_name) IS NULL THEN 'SKIPPED_TABLE_ABSENT'
    WHEN col.column_name IS NOT NULL THEN 'PASS'
    ELSE 'FAIL_COLUMN_MISSING'
  END AS check_status
FROM (
  VALUES
    ('orders', 'metadata'),
    ('orders', 'cod_collection_status'),
    ('orders', 'customer_uid'),
    ('orders', 'rider_id'),
    ('orders', 'rider_name'),
    ('orders', 'deleted_at'),
    ('orders', 'deleted_by'),
    ('orders', 'delete_reason'),
    ('orders', 'bumped_incomplete'),
    ('orders', 'incomplete_reason'),
    ('orders', 'incomplete_note'),
    ('orders', 'bumped_at'),
    ('orders', 'bumped_by'),
    ('orders', 'bump_resolved_at'),
    ('orders', 'bump_resolved_by'),
    ('orders', 'bump_resolution_action'),
    ('orders', 'bump_resolution_note'),
    ('orders', 'order_revision'),
    ('orders', 'accepted_at'),
    ('orders', 'accepted_by'),
    ('orders', 'completed_at'),
    ('orders', 'completed_by'),
    ('orders', 'paid_pkr'),
    ('orders', 'remaining_balance_pkr'),
    ('orders', 'updated_by'),
    ('print_jobs', 'attempts'),
    ('print_jobs', 'last_error'),
    ('restaurant_tables', 'version'),
    ('restaurant_tables', 'guest_count'),
    ('restaurant_tables', 'current_guests'),
    ('restaurant_tables', 'occupied_since'),
    ('restaurant_tables', 'updated_by')
) AS req(table_name, column_name)
LEFT JOIN information_schema.columns col
  ON col.table_schema = 'public'
  AND col.table_name = req.table_name
  AND col.column_name = req.column_name
ORDER BY req.table_name, req.column_name;

-- 3. CHECK CONSTRAINT VERIFICATION (orders.cod_collection_status — exactly 1 constraint, no duplicates)
SELECT
  c.conname AS constraint_name,
  pg_get_constraintdef(c.oid) AS definition
FROM pg_constraint c
JOIN pg_class t ON t.oid = c.conrelid
JOIN pg_namespace n ON n.oid = t.relnamespace
WHERE n.nspname = 'public'
  AND t.relname = 'orders'
  AND c.contype = 'c'
  AND pg_get_constraintdef(c.oid) ILIKE '%cod_collection_status%';

-- 4. REQUIRED RPC FUNCTIONS, EXACT SIGNATURES, SECURITY DEFINER & EXECUTE GRANTS
--    Expectation:
--      * All 7 functions exist with prosecdef = true.
--      * service_role_can_exec = true for all.
--      * anon_can_exec = false for all.
--      * authenticated_can_exec = false for rpc_soft_delete_order (Owner server proxy only).
SELECT
  req.signature,
  (p.oid IS NOT NULL) AS exists_with_signature,
  COALESCE(p.prosecdef, false) AS is_security_definer,
  CASE WHEN p.oid IS NOT NULL THEN has_function_privilege('service_role', p.oid, 'EXECUTE') ELSE false END AS service_role_can_exec,
  CASE WHEN p.oid IS NOT NULL THEN has_function_privilege('authenticated', p.oid, 'EXECUTE') ELSE false END AS authenticated_can_exec,
  CASE WHEN p.oid IS NOT NULL THEN has_function_privilege('anon', p.oid, 'EXECUTE') ELSE false END AS anon_can_exec,
  CASE
    WHEN p.oid IS NULL THEN 'FAIL_FUNCTION_MISSING'
    WHEN NOT p.prosecdef THEN 'FAIL_NOT_SECURITY_DEFINER'
    WHEN NOT has_function_privilege('service_role', p.oid, 'EXECUTE') THEN 'FAIL_SERVICE_ROLE_DENIED'
    WHEN has_function_privilege('anon', p.oid, 'EXECUTE') THEN 'FAIL_ANON_SHOULD_NOT_EXECUTE'
    WHEN req.signature IN ('public.rpc_soft_delete_order(text,text)', 'public.rpc_transition_order_stage(uuid,text,text)')
         AND has_function_privilege('authenticated', p.oid, 'EXECUTE') THEN 'FAIL_PRIVILEGED_RPC_EXPOSED_TO_AUTHENTICATED'
    ELSE 'PASS'
  END AS check_status
FROM (
  VALUES
    ('public.is_active_staff_email()'),
    ('public._dera_is_authorized_rpc_caller(text[],uuid)'),
    ('public.rpc_transition_order_stage(uuid,text,text)'),
    ('public.rpc_soft_delete_order(text,text)'),
    ('public.rpc_record_order_payment(uuid,integer,text,text,text,text,text)'),
    ('public.table_settle(text,text,integer,text,integer,boolean,text)'),
    ('public.table_free(text,text,text,boolean,integer)')
) AS req(signature)
LEFT JOIN pg_proc p
  ON p.oid = to_regprocedure(req.signature)
ORDER BY req.signature;

-- 5. DUPLICATE OVERLOAD CHECK ON CORE RPC NAMES
--    Expectation: overload_count = 1 for each repaired RPC.
SELECT
  p.proname AS function_name,
  count(*) AS overload_count,
  array_agg(p.oid::regprocedure::text ORDER BY p.oid) AS signatures,
  CASE WHEN count(*) = 1 THEN 'PASS' ELSE 'WARN_MULTIPLE_OVERLOADS' END AS check_status
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname IN (
    'rpc_transition_order_stage',
    'rpc_soft_delete_order',
    'rpc_record_order_payment',
    'table_settle',
    'table_free'
  )
GROUP BY p.proname
ORDER BY p.proname;

-- 6. ROLE PRIVILEGE MATRIX (service_role FULL vs anon/authenticated ISOLATED ON SENSITIVE TABLES)
--    Expectation:
--      * service_role_all = true on every existing table.
--      * For financial & push tables: anon_any = false AND authenticated_any = false.
SELECT
  t.table_name,
  t.is_sensitive_isolated,
  has_table_privilege('service_role', 'public.' || t.table_name, 'SELECT,INSERT,UPDATE,DELETE') AS service_role_all,
  (
    has_table_privilege('anon', 'public.' || t.table_name, 'SELECT')
    OR has_table_privilege('anon', 'public.' || t.table_name, 'INSERT')
    OR has_table_privilege('anon', 'public.' || t.table_name, 'UPDATE')
    OR has_table_privilege('anon', 'public.' || t.table_name, 'DELETE')
  ) AS anon_any,
  (
    has_table_privilege('authenticated', 'public.' || t.table_name, 'SELECT')
    OR has_table_privilege('authenticated', 'public.' || t.table_name, 'INSERT')
    OR has_table_privilege('authenticated', 'public.' || t.table_name, 'UPDATE')
    OR has_table_privilege('authenticated', 'public.' || t.table_name, 'DELETE')
  ) AS authenticated_any,
  CASE
    WHEN NOT has_table_privilege('service_role', 'public.' || t.table_name, 'SELECT,INSERT,UPDATE,DELETE')
      THEN 'FAIL_SERVICE_ROLE_MISSING_GRANTS'
    WHEN t.is_sensitive_isolated AND (
      has_table_privilege('anon', 'public.' || t.table_name, 'SELECT')
      OR has_table_privilege('anon', 'public.' || t.table_name, 'INSERT')
      OR has_table_privilege('anon', 'public.' || t.table_name, 'UPDATE')
      OR has_table_privilege('anon', 'public.' || t.table_name, 'DELETE')
      OR has_table_privilege('authenticated', 'public.' || t.table_name, 'SELECT')
      OR has_table_privilege('authenticated', 'public.' || t.table_name, 'INSERT')
      OR has_table_privilege('authenticated', 'public.' || t.table_name, 'UPDATE')
      OR has_table_privilege('authenticated', 'public.' || t.table_name, 'DELETE')
    )
      THEN 'FAIL_SENSITIVE_TABLE_EXPOSED'
    ELSE 'PASS'
  END AS check_status
FROM (
  VALUES
    ('orders', false),
    ('print_jobs', false),
    ('restaurant_tables', false),
    ('dining_tables', false),
    ('rider_assignments', false),
    ('riders', false),
    ('payments', true),
    ('expenses', true),
    ('cash_sessions', true),
    ('khata_accounts', true),
    ('khata_transactions', true),
    ('audit_logs', true),
    ('device_push_tokens', true),
    ('push_delivery_logs', true)
) AS t(table_name, is_sensitive_isolated)
WHERE to_regclass('public.' || t.table_name) IS NOT NULL
ORDER BY t.is_sensitive_isolated DESC, t.table_name;

-- 7. CONFIRM UNRESTRICTED "Allow all live operations on ..." POLICIES ARE REMOVED
--    Expectation: 0 rows returned (or check_status = 'PASS').
SELECT
  count(*) AS remaining_unrestricted_policies,
  CASE WHEN count(*) = 0 THEN 'PASS' ELSE 'FAIL_UNRESTRICTED_POLICY_STILL_EXISTS' END AS check_status
FROM pg_policies
WHERE schemaname = 'public'
  AND policyname IN (
    'Allow all live operations on orders',
    'Allow all live operations on print_jobs',
    'Allow all live operations on restaurant_tables'
  );

-- 8. LIST PRESERVED RLS POLICIES ON CORE OPERATIONAL TABLES
SELECT
  tablename,
  policyname,
  roles,
  cmd
FROM pg_policies
WHERE schemaname = 'public'
  AND tablename IN ('orders', 'print_jobs', 'restaurant_tables', 'dining_tables', 'audit_logs', 'device_push_tokens', 'push_delivery_logs')
ORDER BY tablename, policyname;

-- 9. SUPABASE REALTIME PUBLICATION MEMBERSHIP
SELECT
  t.table_name,
  (pt.tablename IS NOT NULL) AS in_realtime_publication,
  CASE
    WHEN to_regclass('public.' || t.table_name) IS NULL THEN 'SKIPPED_TABLE_ABSENT'
    WHEN pt.tablename IS NOT NULL THEN 'PASS'
    ELSE 'FAIL_NOT_IN_REALTIME'
  END AS check_status
FROM (
  VALUES
    ('orders'),
    ('restaurant_tables'),
    ('dining_tables'),
    ('rider_assignments'),
    ('riders'),
    ('print_jobs'),
    ('payments'),
    ('public_order_tracking')
) AS t(table_name)
LEFT JOIN pg_publication_tables pt
  ON pt.pubname = 'supabase_realtime'
  AND pt.schemaname = 'public'
  AND pt.tablename = t.table_name
ORDER BY t.table_name;

-- 10. PRIVATE STORAGE BUCKETS (must exist with public = false)
SELECT
  req.bucket_id,
  (b.id IS NOT NULL) AS bucket_exists,
  COALESCE(b.public, true) AS is_public,
  CASE
    WHEN b.id IS NULL THEN 'FAIL_BUCKET_MISSING'
    WHEN b.public = false THEN 'PASS'
    ELSE 'FAIL_BUCKET_IS_PUBLIC'
  END AS check_status
FROM (
  VALUES
    ('payment-proofs'),
    ('receipt-attachments'),
    ('operational-attachments')
) AS req(bucket_id)
LEFT JOIN storage.buckets b ON b.id = req.bucket_id
ORDER BY req.bucket_id;

-- 11. NON-DESTRUCTIVE PRODUCTION ROW COUNTS SUMMARY
SELECT
  relname AS table_name,
  n_live_tup AS estimated_live_rows
FROM pg_stat_user_tables
WHERE schemaname = 'public'
  AND relname IN (
    'orders',
    'print_jobs',
    'restaurant_tables',
    'dining_tables',
    'rider_assignments',
    'riders',
    'payments',
    'audit_logs',
    'device_push_tokens',
    'push_delivery_logs'
  )
ORDER BY relname;
