# Supabase Migration Reconciliation Report

**Project:** Dera Shanwari Super App  
**Connected Supabase Project Ref:** `ljxazpzltfnowsrhdgwe` (`https://ljxazpzltfnowsrhdgwe.supabase.co`)  
**Firebase Project ID:** `gen-lang-client-0720723059`  
**Audit Mode:** Strictly read-only live inspection via PostgREST OpenAPI schema, row-count probes, and `anon` RLS probes. **Zero DDL, zero DML, and zero migrations were auto-executed against production.**

---

## 1. Three-Source Evidence Summary

| Source | Inspection Result | Notes |
| --- | --- | --- |
| **1. Repository SQL Migrations** (`supabase/migrations/`) | 8 files (`0001`–`0008`), unique sequential versions, syntax-balanced, zero `DROP TABLE` / `TRUNCATE` / `auth.users` FKs | `0004` is strictly read-only verification; `0007` repaired; `0008` added as additive corrective migration |
| **2. Supabase Migration History** (`supabase_migrations.schema_migrations`) | **Not directly queryable from container** (`DATABASE_URL` not configured; PostgREST exposes `public` schema only) | Verify manually in Supabase Dashboard → SQL Editor via Section 1 of `0004_verification_and_rollback.sql` |
| **3. Live PostgreSQL Schema** (`public` schema via PostgREST OpenAPI + probes) | **58 public tables/views** and **52 service-only RPCs** inspected live | Live data preserved untouched (`orders`: 4 rows, `order_items`: 4, `automation_logs`: 5,924, `activity_logs`: 1,367, `automation_settings`: 1) |

---

## 2. Migration-by-Migration Classification

| Version | File | Classification | Live Database Evidence & Findings |
| --- | --- | --- | --- |
| **0001** | `0001_dera_shanwari_core_schema.sql` | **Partially Applied (Unrecorded in Container)** | All 16 core tables exist along with `0001` columns, but pre-existing legacy tables retained stricter `NOT NULL` columns without defaults (`profiles.id/email/metadata`, `order_items.line_id`, `rider_assignments.rider_id/delivery_address/total_pkr`, `print_jobs.payload_text/paper_width/printer_target`, `notifications.type/message/metadata`), legacy `orders.created_by_uid` (`uuid`), and lowercase `orders.status` (`'pending'`). Reconciled non-destructively in `0008`. |
| **0002** | `0002_dera_shanwari_rls_and_security.sql` | **Applied (Unrecorded; Partial Conflict with Legacy `anon` Grants)** | All 5 helper functions and the 20-column `rider_delivery_assignments` view exist live. 22 of 27 probed tables return `HTTP 401 (42501)` to `anon`; `orders`, `dining_tables`, and `print_jobs` return `0` rows. **Conflict:** Legacy grants on `restaurant_settings` (exposing `delete_pin_hash`, `opening_cash_pkr`) and `public_order_tracking` (exposing GPS/phone/totals) remain readable by `anon`. Closed in `0008`. |
| **0003** | `0003_dera_shanwari_transactional_functions.sql` | **Applied (Unrecorded; Status & Schema Conflict)** | All 7 RPCs exist live and are `[SERVICE_ONLY]`, but expect uppercase order statuses (`NEW`, `PREPARING`, `ON_THE_WAY`, `COMPLETED`) whereas live `orders` rows use lowercase `'pending'`, and legacy `NOT NULL` columns on `rider_assignments` / `print_jobs` / `payments` can reject calls. Repaired in `0007` + `0008`. |
| **0004** | `0004_verification_and_rollback.sql` | **Read-Only Verification Script (Not a Schema Migration)** | Strictly read-only 11-point production verification script covering `schema_migrations`, RLS, `pg_policies`, `anon` grants, `SECURITY DEFINER` RPCs, privacy views, and Realtime. |
| **0005** | `0005_master_ai_automation_ecosystem.sql` | **Applied (Unrecorded in Container)** | All 4 automation tables (`rider_availability`, `automation_settings` [1 row, 21 cols], `automation_jobs`, `automation_logs` [5,924 rows]) and all 11 `orders` automation columns exist live. |
| **0006** | `0006_order_flow_single_source_of_truth.sql` | **Requires Manual Review** | Indexes, DELETE policies, and `supabase_realtime` publication membership require SQL Editor inspection via `0004`; reinforced idempotently with explicit `TO authenticated` scoping in `0008`. |
| **0007** | `0007_ai_order_automation_upgrade.sql` | **Pending (Confirmed NOT Applied)** | Confirmed missing live: `menu_item_prep_times` table absent; 8 `automation_settings` columns absent; 7 `orders` columns absent; `accept_order_atomic` & `create_order_atomic` RPCs absent. Repaired to strictly lowercase statuses, verified caller auth, `SET search_path = public`, `service_role`-only grants, and live schema compatibility. |
| **0008** | `0008_production_schema_and_security_repair.sql` | **Pending (New Corrective Migration — Ready for Owner Review)** | Additive, idempotent repair migration closing legacy `NOT NULL` conflicts, standardizing `orders.status` CHECK to lowercase without mutating historical rows, upgrading `0003` RPCs, closing both `anon` leaks (`restaurant_settings` + `public_order_tracking`), creating `public_storefront_settings`, scoping `0006` DELETE policies `TO authenticated`, and guaranteeing `supabase_realtime` membership. |

---

## 3. Canonical Execution Order

- **Existing Production DB (`ljxazpzltfnowsrhdgwe`):** Backup/PITR → `0004` (baseline) → **`0007`** → **`0008`** → `0004` (verify).
- **Fresh / Staging DB:** `0001` → `0002` → `0003` → `0005` → `0006` → `0007` → `0008` → `0004` (read-only verify).
