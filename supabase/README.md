# Supabase Setup Guide — Dera Shanwari Super App

**Target Project:** `Derashanwariseeray` (Branch: `main`)  
**Authentication Provider:** Firebase Auth ONLY (`gen-lang-client-0720723059`)  
**Hybrid Architecture:** Firebase preserves Auth, Google Sign-In, Menu, Categories, Offers, and Customer content; Supabase powers operational orders, tables, rider assignments, delivery records, print jobs, staff permissions, payments, and audit logs.

## 1. Required Environment Secrets

Configure these exact variables in your hosting environment / **AI Studio → Secrets**:

### Frontend (Safe for browser — `VITE_` prefix only)
- `VITE_SUPABASE_URL` — Your Supabase Project URL (`https://<project-ref>.supabase.co`)
- `VITE_SUPABASE_PUBLISHABLE_KEY` (or `VITE_SUPABASE_ANON_KEY`) — Your Supabase publishable/anon key

### Backend Only (NEVER expose in frontend or prefix with `VITE_`)
- `SUPABASE_SECRET_KEY` (or `SUPABASE_SERVICE_ROLE_KEY`) — Your Supabase service-role / secret key
- `FIREBASE_PROJECT_ID` — `gen-lang-client-0720723059`
- `FIREBASE_SERVICE_ACCOUNT_JSON` — Full JSON of your Firebase Admin service account (for server-side ID token verification and FCM push notifications)

## 2. Run SQL Setup in Supabase Dashboard → SQL Editor

### Option A — Recommended One-Click Master Script
1. Open **Supabase Dashboard → SQL Editor → New Query**.
2. Copy and paste the full contents of **`supabase/MASTER_DERA_SHANWARI_SETUP.sql`** and click **Run**.
3. Run the read-only verification queries in `supabase/migrations/0004_verification_and_rollback.sql` to confirm all 16 tables, `profiles.firebase_uid` `TEXT UNIQUE` constraints, foreign keys, RLS policies, `rider_delivery_assignments` view, and `supabase_realtime` publication.

### Option B — Step-by-Step Migrations (Exact Execution Order)
Execute each file in order in Supabase Dashboard → SQL Editor:
1. `supabase/migrations/0001_dera_shanwari_core_schema.sql`
2. `supabase/migrations/0002_dera_shanwari_rls_and_security.sql`
3. `supabase/migrations/0003_dera_shanwari_transactional_functions.sql`
4. `supabase/migrations/0005_master_ai_automation_ecosystem.sql`
5. `supabase/migrations/0006_order_flow_single_source_of_truth.sql`
6. `supabase/migrations/0007_ai_order_automation_upgrade.sql`
7. `supabase/migrations/0004_verification_and_rollback.sql` (read-only verification queries)

All scripts are **100% idempotent and non-destructive** (no `DROP TABLE`, no `TRUNCATE`, no `auth.users` FK references). Existing `public.profiles` rows are safely preserved and backfilled before `staff_roles` and `staff_permissions` foreign keys are attached.

## 3. Enable Firebase Third-Party Auth in Supabase (For Direct Realtime)

1. In Supabase Dashboard → **Authentication → Sign In / Up → Third-Party Auth**.
2. Add **Firebase Auth** with Project ID: `gen-lang-client-0720723059`.
3. Do **NOT** enable Supabase Google OAuth — Google Sign-In remains exclusively on Firebase Auth.
