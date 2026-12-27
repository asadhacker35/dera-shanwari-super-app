# Supabase Setup Guide — Dera Shanwari Super App

**Connected Supabase Project:** `ljxazpzltfnowsrhdgwe` (`Derashanwariseeray`, Branch: `main`)  
**Authentication Provider:** Firebase Auth ONLY (`gen-lang-client-0720723059`)  
**Hybrid Architecture:** Firebase preserves Auth, Google Sign-In, Menu, Categories, Offers, and Customer storefront content; Supabase powers operational orders, order items, tables, rider assignments, delivery records, automation, print jobs, notifications, staff SQL roles/permissions, payments, and audit logs.

---

## 1. Required Environment Secrets

### Frontend (Safe for browser — `VITE_` prefix only)
- `VITE_SUPABASE_URL` — `https://<project-ref>.supabase.co`
- `VITE_SUPABASE_PUBLISHABLE_KEY` (or `VITE_SUPABASE_ANON_KEY`)

### Backend Only (NEVER expose in frontend or prefix with `VITE_`)
- `SUPABASE_SECRET_KEY` (or `SUPABASE_SERVICE_ROLE_KEY`)
- `FIREBASE_PROJECT_ID` — `gen-lang-client-0720723059`
- `FIREBASE_SERVICE_ACCOUNT_JSON` — Raw JSON object from Firebase Console → Service Accounts

---

## 2. Canonical Migration Execution Order

### Existing Production Database (`ljxazpzltfnowsrhdgwe`)
Migrations `0001`, `0002`, `0003`, and `0005` are already present live. Apply ONLY the pending migrations in order:
1. Run `supabase/migrations/0004_verification_and_rollback.sql` (**read-only** baseline).
2. Review and run `supabase/migrations/0007_ai_order_automation_upgrade.sql`.
3. Review and run `supabase/migrations/0008_production_schema_and_security_repair.sql`.
4. Re-run `supabase/migrations/0004_verification_and_rollback.sql` (**read-only** verification).

### Fresh / Staging Environments
1. `0001_dera_shanwari_core_schema.sql`
2. `0002_dera_shanwari_rls_and_security.sql`
3. `0003_dera_shanwari_transactional_functions.sql`
4. `0005_master_ai_automation_ecosystem.sql`
5. `0006_order_flow_single_source_of_truth.sql`
6. `0007_ai_order_automation_upgrade.sql`
7. `0008_production_schema_and_security_repair.sql`
8. `0004_verification_and_rollback.sql` *(read-only verification)*

---

## 3. Audit & Architecture Reports

- `docs/MIGRATION_RECONCILIATION_REPORT.md`
- `docs/DATABASE_SCHEMA_REPORT.md`
- `docs/RLS_SECURITY_AUDIT_REPORT.md`
- `docs/RPC_COMPATIBILITY_REPORT.md`
- `docs/FIREBASE_SUPABASE_INTEGRATION_REPORT.md`
- `docs/ORDER_LIFECYCLE_TEST_REPORT.md`
- `docs/ROLLBACK_AND_RECOVERY.md`
