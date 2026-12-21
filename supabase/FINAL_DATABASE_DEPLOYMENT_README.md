# Dera Shanwari Super App — Final Database Deployment Package

Target Supabase Project: **`ljxazpzltfnowsrhdgwe`** (`https://ljxazpzltfnowsrhdgwe.supabase.co`)

## Package Deliverables

1. **Final Consolidated Supabase SQL Migration**
   - Path: `supabase/migrations/011_final_consolidated_production_migration.sql`
   - Run this **single** SQL file in the Supabase SQL Editor. It is 100% non-destructive, idempotent, and safe to re-run without duplicating columns, constraints, indexes, functions, grants, or policies.
2. **Read-Only Verification SQL Script**
   - Path: `supabase/verification/verify_final_database_deployment.sql`
   - Run immediately after `011_final_consolidated_production_migration.sql` to verify every table, column, RPC signature, privilege boundary, RLS flag, Realtime publication entry, and private Storage bucket.
3. **Updated Complete Project Source ZIP**
   - Path: `dera-shanwari-super-app-final.zip` (at project root)
   - Clean production source archive excluding `.env`, private keys, `node_modules/`, `dist/`, `.git/`, and temporary files.

---

## Migration Status & Lineage

| Migration File | Status | Notes |
| --- | --- | --- |
| `001_initial_schema.sql` | Base schema layer | Initial tables & constraints; preserve existing live data. |
| `002_rls_and_security.sql` | Base security layer | Initial RLS & `has_staff_permission()` / `is_super_admin()` helpers. |
| `003_financial_and_ops_rpcs.sql` | Base RPC layer (partially superseded) | `rpc_transition_order_stage` and `rpc_record_order_payment` are upgraded in `011` for `service_role` + `restaurant_tables` compatibility. |
| `004_realtime_and_storage.sql` | Base Realtime/Storage layer | Preserved; idempotently ensured in `011`. |
| `005_checkout_grants_and_rls_repairs.sql` | Base checkout layer | Customer checkout RPCs preserved untouched. |
| `006_advanced_tables_and_identity.sql` | Base table RPC layer (partially superseded) | `table_settle` and `table_free` are upgraded in `011` for dual-table (`restaurant_tables` + `dining_tables`) and `service_role` compatibility. |
| `007_firebase_auth_hardened_rls.sql` | Optional / superseded draft | `is_active_staff_email()` and `rpc_soft_delete_order(text, text)` are superseded & hardened in `011`. |
| `008_fix_orders_anon_select_grant.sql` | Deprecated — **do NOT run** | Temporary `anon` SELECT grant superseded by server-side `/api/ops/*` `service_role` proxies. |
| `009_master_grants_and_central_schema.sql` | **Included in `011`** | Fully consolidated into `011_final_consolidated_production_migration.sql`. Do not run separately after `011`. |
| `010_offline_sync_bump_and_financial_security.sql` | **Included in `011`** | Fully consolidated into `011_final_consolidated_production_migration.sql`. Do not run separately after `011`. |
| `011_final_consolidated_production_migration.sql` | **APPLY THIS FINAL FILE** | Combines `009` + `010` + missing live columns (`orders.metadata`, `orders.cod_collection_status`, `print_jobs.attempts`) + RPC fixes (Accept Order, Admin Soft-Delete, Counter Payment, Table Settle, Table Free). |

---

## Execution Steps on Live Supabase (`ljxazpzltfnowsrhdgwe`)

1. Open Supabase Dashboard → **SQL Editor** for project `ljxazpzltfnowsrhdgwe`.
2. Paste and execute **`supabase/migrations/011_final_consolidated_production_migration.sql`**.
3. Paste and execute **`supabase/verification/verify_final_database_deployment.sql`** and verify every `check_status` column returns **`PASS`** (or `SKIPPED_TABLE_ABSENT` for optional legacy tables not present in your live schema).
4. Confirm Cloud Run / server environment has `SUPABASE_SECRET_KEY` (and optional `FCM_SERVICE_ACCOUNT_JSON` / `VITE_FIREBASE_VAPID_KEY` for live push notifications) configured before deploying the updated app bundle.
