-- =============================================================================
-- Dera Shanwari Super App — 0004: Read-Only Verification & Audit Script
-- =============================================================================
-- STRICTLY READ-ONLY (ZERO DDL, ZERO DML). NOT A SCHEMA MIGRATION.
-- Run in Supabase Dashboard -> SQL Editor BEFORE and AFTER applying
-- pending migrations 0007 and 0008.
-- =============================================================================

-- 1. Recorded Supabase Migration History
SELECT version, name
FROM supabase_migrations.schema_migrations
ORDER BY version;

-- 2. Verify All Operational Tables Exist in public Schema
SELECT table_name
FROM information_schema.tables
WHERE table_schema = 'public'
  AND table_name IN (
    'profiles','staff_roles','staff_permissions','staff_access','staff_members',
    'authorized_emails','restaurant_settings','restaurant_tables','daily_order_counters',
    'orders','order_items','order_status_history','rider_assignments','rider_availability',
    'delivery_records','payments','print_jobs','device_tokens','notifications',
    'activity_logs','automation_settings','automation_jobs','automation_logs',
    'menu_item_prep_times','public_order_tracking'
  )
ORDER BY table_name;

-- 3. Verify Row Level Security (RLS) Enabled + Policy Count per Operational Table
SELECT
  t.tablename,
  t.rowsecurity AS rls_enabled,
  COUNT(p.policyname) AS policy_count
FROM pg_tables t
LEFT JOIN pg_policies p
  ON p.schemaname = t.schemaname AND p.tablename = t.tablename
WHERE t.schemaname = 'public'
  AND t.tablename IN (
    'profiles','staff_roles','staff_permissions','restaurant_settings',
    'restaurant_tables','daily_order_counters','orders','order_items',
    'order_status_history','rider_assignments','rider_availability',
    'delivery_records','payments','print_jobs','device_tokens','notifications',
    'activity_logs','automation_settings','automation_jobs','automation_logs',
    'menu_item_prep_times','public_order_tracking'
  )
GROUP BY t.tablename, t.rowsecurity
ORDER BY t.tablename;

-- 4. Verify public.profiles.firebase_uid & Key Foreign Keys
SELECT
  c.table_name,
  c.column_name,
  c.data_type,
  c.is_nullable,
  c.column_default
FROM information_schema.columns c
WHERE c.table_schema = 'public'
  AND (
    (c.table_name IN ('profiles', 'staff_roles', 'staff_permissions') AND c.column_name = 'firebase_uid')
    OR (c.table_name = 'rider_assignments' AND c.column_name IN ('rider_id', 'rider_firebase_uid'))
    OR (c.table_name = 'order_items' AND c.column_name IN ('line_id', 'item_external_id', 'menu_item_id'))
  )
ORDER BY c.table_name, c.column_name;

-- 5. Verify Live orders.status Distribution & Active CHECK Constraints
SELECT status, COUNT(*) AS row_count
FROM public.orders
GROUP BY status
ORDER BY row_count DESC;

SELECT conname, pg_get_constraintdef(oid) AS constraint_definition, convalidated
FROM pg_constraint
WHERE conrelid = 'public.orders'::regclass
  AND contype = 'c'
ORDER BY conname;

-- 6. Security Check: Verify ZERO Unrestricted USING (true) or WITH CHECK (true) Policies
SELECT tablename, policyname, roles, cmd, qual, with_check
FROM pg_policies
WHERE schemaname = 'public'
  AND (
    btrim(COALESCE(qual, '')) = 'true'
    OR btrim(COALESCE(with_check, '')) = 'true'
  )
ORDER BY tablename, policyname;

-- 7. Security Check: Audit All anon Table/View Grants in public Schema
SELECT table_name, privilege_type
FROM information_schema.role_table_grants
WHERE grantee = 'anon'
  AND table_schema = 'public'
ORDER BY table_name, privilege_type;

-- 8. Security Check: Verify SECURITY DEFINER, search_path, and EXECUTE Grants on All 9 Core RPCs
SELECT
  p.proname AS function_name,
  p.prosecdef AS is_security_definer,
  p.proconfig AS function_config,
  has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_can_execute,
  has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated_can_execute,
  has_function_privilege('service_role', p.oid, 'EXECUTE') AS service_role_can_execute
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname IN (
    'next_daily_order_sequence',
    'is_valid_order_transition',
    'transition_order_status',
    'settle_table_bill_atomic',
    'assign_rider_atomic',
    'record_delivery_milestone',
    'record_print_job_idempotent',
    'accept_order_atomic',
    'create_order_atomic'
  )
ORDER BY p.proname;

-- 9. Privacy View Audits: rider_delivery_assignments & public_storefront_settings
SELECT table_name, column_name
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name IN ('rider_delivery_assignments', 'public_storefront_settings')
ORDER BY table_name, ordinal_position;

SELECT relname, reloptions
FROM pg_class
WHERE relnamespace = 'public'::regnamespace
  AND relname IN ('rider_delivery_assignments', 'public_storefront_settings')
ORDER BY relname;

-- 10. Verify Supabase Realtime Publication Membership
SELECT tablename
FROM pg_publication_tables
WHERE pubname = 'supabase_realtime' AND schemaname = 'public'
ORDER BY tablename;

-- 11. Verify Foreign Keys & Operational Indexes
SELECT
  tc.table_name AS source_table,
  kcu.column_name AS source_column,
  ccu.table_name AS target_table,
  ccu.column_name AS target_column,
  tc.constraint_name
FROM information_schema.table_constraints tc
JOIN information_schema.key_column_usage kcu
  ON tc.constraint_name = kcu.constraint_name AND tc.table_schema = kcu.table_schema
JOIN information_schema.constraint_column_usage ccu
  ON ccu.constraint_name = tc.constraint_name AND ccu.table_schema = tc.table_schema
WHERE tc.constraint_type = 'FOREIGN KEY'
  AND tc.table_schema = 'public'
ORDER BY tc.table_name, tc.constraint_name;

SELECT tablename, indexname, indexdef
FROM pg_indexes
WHERE schemaname = 'public'
  AND tablename IN (
    'orders','order_items','rider_assignments','print_jobs',
    'notifications','automation_settings','menu_item_prep_times'
  )
ORDER BY tablename, indexname;

-- =============================================================================
-- SAFE NON-DESTRUCTIVE ROLLBACK NOTES (See docs/ROLLBACK_AND_RECOVERY.md)
-- =============================================================================
-- Migrations 0007 and 0008 are strictly additive and never drop tables or delete
-- production data. Always capture a Supabase backup / PITR checkpoint first.
-- Never execute DROP TABLE or TRUNCATE on live operational tables.
