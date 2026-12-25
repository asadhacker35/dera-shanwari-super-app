-- =============================================================================
-- Dera Shanwari Super App — 0004: Verification SQL & Safe Rollback Guide
-- Run the read-only SELECT queries below in Supabase SQL Editor AFTER running
-- 0001, 0002, 0003 (or MASTER_DERA_SHANWARI_SETUP.sql).
-- =============================================================================

-- 1. Verify all 16 expected operational tables exist
SELECT table_name
FROM information_schema.tables
WHERE table_schema = 'public'
  AND table_name IN (
    'profiles','staff_roles','staff_permissions','restaurant_settings',
    'restaurant_tables','daily_order_counters','orders','order_items',
    'order_status_history','rider_assignments','delivery_records','payments',
    'print_jobs','device_tokens','notifications','activity_logs'
  )
ORDER BY table_name;

-- 2. Verify public.profiles.firebase_uid is TEXT, NOT NULL, and UNIQUE (42703 fix check)
SELECT
  c.table_name,
  c.column_name,
  c.data_type,
  c.is_nullable
FROM information_schema.columns c
WHERE c.table_schema = 'public'
  AND c.table_name IN ('profiles', 'staff_roles', 'staff_permissions')
  AND c.column_name = 'firebase_uid'
ORDER BY c.table_name;

-- 3. Verify all foreign keys referencing public.profiles(firebase_uid) and public.orders(id)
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

-- 4. Verify Row Level Security (RLS) is enabled on EVERY operational table
SELECT tablename, rowsecurity
FROM pg_tables
WHERE schemaname = 'public'
  AND tablename IN (
    'profiles','staff_roles','staff_permissions','restaurant_settings',
    'restaurant_tables','daily_order_counters','orders','order_items',
    'order_status_history','rider_assignments','delivery_records','payments',
    'print_jobs','device_tokens','notifications','activity_logs'
  )
ORDER BY tablename;

-- 5. Verify ZERO unrestricted USING (true) or WITH CHECK (true) policies exist
SELECT tablename, policyname, cmd, qual, with_check
FROM pg_policies
WHERE schemaname = 'public'
  AND (
    btrim(COALESCE(qual, '')) = 'true'
    OR btrim(COALESCE(with_check, '')) = 'true'
  )
ORDER BY tablename, policyname;

-- 6. Verify privacy-safe rider view excludes money/payment columns & uses security_invoker
SELECT column_name
FROM information_schema.columns
WHERE table_schema = 'public' AND table_name = 'rider_delivery_assignments'
ORDER BY ordinal_position;

SELECT relname, reloptions
FROM pg_class
WHERE relnamespace = 'public'::regnamespace
  AND relname = 'rider_delivery_assignments';

-- 7. Verify all RLS policies
SELECT tablename, policyname, cmd
FROM pg_policies
WHERE schemaname = 'public'
ORDER BY tablename, policyname;

-- 8. Verify Supabase Realtime publication tables
SELECT tablename
FROM pg_publication_tables
WHERE pubname = 'supabase_realtime' AND schemaname = 'public'
ORDER BY tablename;

-- =============================================================================
-- SAFE ROLLBACK / RECOVERY NOTES (DO NOT RUN IN PRODUCTION WITHOUT BACKUP)
-- =============================================================================
-- Because migrations 0001-0003 are additive and non-destructive, rolling back
-- the application layer only requires clearing SUPABASE_SECRET_KEY /
-- SUPABASE_SERVICE_ROLE_KEY in environment secrets. To revert RPC functions:
--   DROP FUNCTION IF EXISTS public.record_delivery_milestone(uuid, text, text, numeric, numeric, text, text, text);
--   DROP FUNCTION IF EXISTS public.settle_table_bill_atomic(uuid, uuid, numeric, text, text, text, text);
--   DROP FUNCTION IF EXISTS public.assign_rider_atomic(uuid, text, text, text, text, text);
--   DROP FUNCTION IF EXISTS public.transition_order_status(uuid, text, text, text, text, text);
--   DROP FUNCTION IF EXISTS public.record_print_job_idempotent(text, uuid, text, text, text, integer, text, text, text, jsonb);
-- Never DROP or TRUNCATE production tables with live order history without a pg_dump backup first.
