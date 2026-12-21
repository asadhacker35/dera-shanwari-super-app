-- ============================================================================
-- DERA SHANWARI SUPER APP — SUPABASE MIGRATION 008: FIX 42501 ANON SELECT GRANT
-- Target Project: https://ljxazpzltfnowsrhdgwe.supabase.co
-- Run this ONLY if you are NOT using the server-side /api/ops/orders proxy
-- (SUPABASE_SECRET_KEY) and want direct browser anon reads/Realtime while
-- transitioning to Firebase Third-Party Auth (migration 007).
--
-- Root Cause:
--   Migration 005 granted SELECT on public.orders ONLY to `authenticated`.
--   Because the browser signs in with Firebase Auth (not Supabase Auth),
--   direct browser queries execute as the PostgreSQL `anon` role and fail with:
--     42501: permission denied for table orders
--     HINT: GRANT SELECT ON public.orders TO anon;
--
-- SECURITY NOTE:
--   Granting SELECT to `anon` lets unauthenticated clients read rows matched
--   by your RLS policies. Keep RLS policies tight and switch to either:
--     (a) server-side /api/ops/orders (recommended; uses SUPABASE_SECRET_KEY), or
--     (b) Firebase Third-Party Auth + migration 007 (authenticated staff only),
--   and then run: REVOKE SELECT ON public.orders FROM anon;
-- ============================================================================

GRANT USAGE ON SCHEMA public TO anon, authenticated;

-- Minimum table-level read grants so direct browser sync / Realtime do not hit 42501
GRANT SELECT ON TABLE public.orders TO anon, authenticated;

-- Ensure restaurant_tables and print_jobs are also readable if present
DO $$
BEGIN
  IF to_regclass('public.restaurant_tables') IS NOT NULL THEN
    EXECUTE 'GRANT SELECT ON TABLE public.restaurant_tables TO anon, authenticated';
  END IF;
  IF to_regclass('public.print_jobs') IS NOT NULL THEN
    EXECUTE 'GRANT SELECT ON TABLE public.print_jobs TO anon, authenticated';
  END IF;
END $$;
