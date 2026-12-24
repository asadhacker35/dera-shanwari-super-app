# Supabase Setup Guide — Dera Shanwari Super App

**Target Project:** `Derashanwariseeray` (Branch: `main`)  
**Authentication Provider:** Firebase Auth ONLY (`gen-lang-client-0720723059`)

## 1. Required AI Studio Secrets

Add these exact variables in **AI Studio → Secrets**:

### Frontend (Safe for browser)
- `VITE_SUPABASE_URL` — Your Supabase Project URL (`https://<project-ref>.supabase.co`)
- `VITE_SUPABASE_PUBLISHABLE_KEY` — Your Supabase publishable/anon key

### Backend Only (NEVER expose in frontend)
- `SUPABASE_SECRET_KEY` — Your Supabase service-role / secret key
- `FIREBASE_PROJECT_ID` — `gen-lang-client-0720723059`
- `FIREBASE_SERVICE_ACCOUNT_JSON` — Full JSON of your Firebase Admin service account (for FCM push notifications and Auth admin features)

## 2. Run SQL Migrations in Order (Supabase SQL Editor)

Open Supabase Dashboard → **SQL Editor** → execute each file in order:

1. `supabase/migrations/0001_dera_shanwari_core_schema.sql`
2. `supabase/migrations/0002_dera_shanwari_rls_and_security.sql`
3. `supabase/migrations/0003_dera_shanwari_transactional_functions.sql`
4. Run SELECT queries in `supabase/migrations/0004_verification_and_rollback.sql` to confirm tables, RLS, policies, rider privacy view, and Realtime publication.

## 3. Enable Firebase Third-Party Auth in Supabase (Recommended for Direct Realtime)

1. In Supabase Dashboard → **Authentication → Sign In / Up → Third-Party Auth**.
2. Add **Firebase Auth** with Project ID: `gen-lang-client-0720723059`.
3. Do NOT enable Supabase Google OAuth — Google Sign-In remains exclusively on Firebase Auth.

## 4. Operational Backend Switching

- When `VITE_SUPABASE_URL` + `SUPABASE_SECRET_KEY` are configured in Secrets, the Express backend automatically uses **Supabase PostgreSQL (`Derashanwariseeray`)** as the operational store with Firebase ID token verification and role enforcement on every endpoint.
- Before those secrets are added, the app safely uses the provisioned Cloud SQL (PostgreSQL) fallback so preview testing never breaks.
