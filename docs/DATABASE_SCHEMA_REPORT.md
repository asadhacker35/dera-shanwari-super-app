# Database Schema Audit & Repair Report

**Connected Supabase Project:** `ljxazpzltfnowsrhdgwe` (`https://ljxazpzltfnowsrhdgwe.supabase.co`)  
**Total Live Public Tables & Views Discovered:** 58  
**Total Live Service-Only RPCs Discovered:** 52  
**Production Data Preservation:** 100% preserved — zero tables dropped, zero rows deleted or mutated.

---

## 1. Live Operational Tables Inventory & Row Counts

| Table | Live Status | Live Row Count | Schema Audit Notes & Additive Repairs (`0007` / `0008`) |
| --- | --- | --- | --- |
| `orders` | Exists | 4 | All 4 live rows use lowercase `status = 'pending'`, `order_type = 'delivery'`, `order_source = 'customer_web'`, `operational_mode = 'ONLINE_AUTOMATED'`. Legacy `created_by_uid` is `uuid` (backend writes `updated_by_uid` instead). `0007` adds 7 automation columns; `0008` sets safe defaults and canonical lowercase CHECK (`NOT VALID` fallback preserves historical rows). |
| `order_items` | Exists | 4 | Legacy `line_id` (`text NOT NULL`) lacked a default; `menu_item_id` is `uuid` FK→`menu_items` while `item_external_id` stores Firebase IDs. Backend/client mappers now always supply `line_id`, `item_external_id`, and UUID-checked `menu_item_id`; `0008` adds `DEFAULT gen_random_uuid()::text` on `line_id`. |
| `order_status_history` | Exists | 0 | Exists alongside legacy `order_history` (4 rows). Both preserved untouched; `0008` sets `metadata` default. |
| `restaurant_tables` | Exists | 0 | Exists alongside legacy `dining_tables` (0 rows). Both preserved untouched; `0008` sets `metadata` default. |
| `rider_assignments` | Exists | 0 | **Critical conflict fixed:** legacy `rider_id` (`uuid NOT NULL` FK→`riders`), `delivery_address`, `rider_phone`, `total_pkr` lacked defaults. `0008` executes `ALTER COLUMN rider_id DROP NOT NULL`, sets safe defaults, and adds unique index on `(order_id, rider_firebase_uid)`. |
| `rider_availability` | Exists | 0 | Present from `0005`; verified intact. |
| `delivery_records` | Exists | 0 | Present from `0001`; `0007`/`0008` sync with `rider_assignments` and set `metadata` default. |
| `automation_settings` | Exists | 1 | Live row has 21 columns (`0005` schema). Missing 8 `0007` columns added in `0007`; backend falls back to `0005` until applied. |
| `automation_jobs` | Exists | 0 | Present from `0005`; `0008` sets `payload` default `'{}'::jsonb`. |
| `automation_logs` | Exists | 5,924 | Active production telemetry preserved untouched; `0008` sets `details` default `'{}'::jsonb`. |
| `print_jobs` | Exists | 0 | Legacy `payload_text`, `paper_width`, `printer_target` were `NOT NULL` without defaults. Backend/client now populate all three + 12 RawBT job types; `0007` expands CHECK and `0008` adds defaults. |
| `notifications` | Exists | 0 | Legacy `type`, `message`, `metadata` were `NOT NULL` without defaults and lacked `event_type`/`body` + `'kitchen'` portal. Backend writes both legacy and new fields; `0007` + `0008` add columns, defaults, and `'kitchen'` CHECK. |
| `device_tokens` | Exists | 0 | Preserved alongside legacy `fcm_tokens` (0 rows). |
| `payments` | Exists | 0 | `0008` aligns `settle_table_bill_atomic` with `method` + `'received'`; backend accepts both `'captured'` and `'received'`. |
| `daily_order_counters` | Exists | 0 | Exists live; `next_daily_order_sequence` RPC confirmed present. |
| `profiles` | Exists | 0 | Legacy `id`, `email`, `firebase_uid`, `metadata` lacked defaults. `ensureSupabaseProfile` now passes `email` + `metadata`; `0008` adds defaults. |
| `staff_roles` / `staff_permissions` | Exists | 0 / 0 | Present from `0001`; `firebase_uid` FKs verified. |
| `staff_access` / `staff_members` / `authorized_emails` | Exists | 1 / 0 / 1 | Pre-existing production RBAC tables preserved untouched. |
| `activity_logs` | Exists | 1,367 | Active production audit log preserved untouched; `0008` sets `details` default. |
| `menu_item_prep_times` | **Missing** | N/A | Created by pending migration `0007` with trigger, index, and strict `TO authenticated` RLS. |
| `restaurant_settings` | Exists | 2 | Active settings preserved; **live `anon` leak closed in `0008`** via `REVOKE` + `public_storefront_settings` view. |
| `public_order_tracking` | Exists | 4 | Active tracking table preserved; **live `anon` enumeration leak closed in `0008`**. |

---

## 2. Canonical Order Status Standardization

- **Canonical SQL & API Statuses (strictly lowercase):** `pending`, `accepted`, `preparing`, `ready`, `dispatched`, `delivered`, `completed`, `cancelled`.
- **Backward Compatibility:** Legacy uppercase values (`NEW`, `ON_THE_WAY`, `REJECTED`, etc.) remain normalized on read without rewriting historical rows.
- **Lowercase Partial Indexes:** `idx_orders_pending_acceptance` (`WHERE status = 'pending'`) and `idx_orders_preparing_due` (`WHERE status = 'preparing'`).
