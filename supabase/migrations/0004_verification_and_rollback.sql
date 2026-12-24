-- =============================================================================
-- Dera Shanwari Super App — 0004: Verification SQL & Safe Rollback Guide
-- Run the SELECT queries below in Supabase SQL Editor AFTER 0001, 0002, 0003.
-- =============================================================================

-- 1. Verify all expected tables exist
SELECT table_name
FROM information_schema.tables
WHERE table_schema = 'public'
  AND table_name IN (
    'profiles','staff_roles','staff_permissions','restaurant_settings',
    'restaurant_tables','daily_order_counters','orders','order_items',
    'order_status_history','rider_assignments','payments','print_jobs',
    'device_tokens','notifications','activity_logs'
  )
ORDER BY table_name;

-- 2. Verify Row Level Security (RLS) is enabled on every operational table
SELECT tablename, rowsecurity
FROM pg_tables
WHERE schemaname = 'public'
  AND tablename IN (
    'profiles','staff_roles','staff_permissions','restaurant_settings',
    'restaurant_tables','daily_order_counters','orders','order_items',
    'order_status_history','rider_assignments','payments','print_jobs',
    'device_tokens','notifications','activity_logs'
  )
ORDER BY tablename;

-- 3. Verify privacy-safe rider view excludes money/payment columns
SELECT column_name
FROM information_schema.columns
WHERE table_schema = 'public' AND table_name = 'rider_delivery_assignments'
ORDER BY ordinal_position;

-- 4. Verify RLS policies
SELECT tablename, policyname, cmd
FROM pg_policies
WHERE schemaname = 'public'
ORDER BY tablename, policyname;

-- 5. Verify Supabase Realtime publication tables
SELECT tablename
FROM pg_publication_tables
WHERE pubname = 'supabase_realtime' AND schemaname = 'public'
ORDER BY tablename;

-- =============================================================================
-- SAFE ROLLBACK / RECOVERY NOTES (DO NOT RUN IN PRODUCTION WITHOUT BACKUP)
-- =============================================================================
-- Because migrations 0001-0003 are additive and non-destructive, rolling back
-- the application layer only requires removing/clearing SUPABASE_SECRET_KEY in
-- AI Studio Secrets. To revert a specific table policy or function:
--   DROP FUNCTION IF EXISTS public.settle_table_bill_atomic;
--   DROP FUNCTION IF EXISTS public.assign_rider_atomic;
--   DROP FUNCTION IF EXISTS public.transition_order_status;
--   DROP FUNCTION IF EXISTS public.record_print_job_idempotent;
-- Never DROP production tables with live order history without exporting a pg_dump backup first.
