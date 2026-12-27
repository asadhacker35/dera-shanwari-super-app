# PostgreSQL RPC Compatibility & Caller Matrix Report

**Connected Supabase Project:** `ljxazpzltfnowsrhdgwe`  
**Audit Scope:** All 9 core/automation RPCs across `0003`, `0007`, and `0008` (all 52 live RPCs verified `[SERVICE_ONLY]`).

---

## 1. Core & Automation RPC Matrix

| RPC Function | Live Status | Migration | Security & Grants | App Callers | Repairs Applied |
| --- | --- | --- | --- | --- | --- |
| `next_daily_order_sequence` | Exists (`SERVICE_ONLY`) | `0003` | `SECURITY DEFINER`, `search_path=public` | `server/supabaseAdmin.ts`, `server/supabaseOrdersRouter.ts` | Preserved atomic daily sequence counter. |
| `is_valid_order_transition` | Exists (`SERVICE_ONLY`) | `0003` → `0008` | `IMMUTABLE`, `search_path=public` | `transition_order_status` | Lowercase canonical transitions + uppercase alias read compatibility. |
| `transition_order_status` | Exists (`SERVICE_ONLY`) | `0003` → `0008` | `SECURITY DEFINER`, `search_path=public`, `service_role` only | `server/supabaseOrdersRouter.ts` | Lowercase statuses, verified caller auth, `FOR UPDATE` row lock, `order_status_history` audit row. |
| `settle_table_bill_atomic` | Exists (`SERVICE_ONLY`) | `0003` → `0008` | `SECURITY DEFINER`, `search_path=public`, `service_role` only | `server/supabaseOrdersRouter.ts` | Blocks Waiters (`FORBIDDEN_TABLE_SETTLEMENT`), writes `payments.method` + `'received'`, completes order & releases table atomically. |
| `assign_rider_atomic` | Exists (`SERVICE_ONLY`) | `0003` → `0007` | `SECURITY DEFINER`, `search_path=public`, `service_role` only | `server/supabaseOrdersRouter.ts`, `server/onlineAutomationEngine.ts` | `FOR UPDATE` + `pg_advisory_xact_lock`, verified caller auth, approved rider check (`RIDER_NOT_ELIGIBLE`), blocks reassigning `picked_up`/`delivered` orders, syncs `delivery_records`. |
| `record_delivery_milestone` | Exists (`SERVICE_ONLY`) | `0003` → `0008` | `SECURITY DEFINER`, `search_path=public`, `service_role` only | `server/supabaseOrdersRouter.ts` | Lowercase `dispatched`/`delivered`, verified rider/staff auth, syncs `rider_assignments` + `delivery_records` + `orders`. |
| `record_print_job_idempotent` | Exists (`SERVICE_ONLY`) | `0003` → `0008` | `SECURITY DEFINER`, `search_path=public`, `service_role` only | `server/supabaseOrdersRouter.ts`, `server/supabaseAdmin.ts` | Populates live `NOT NULL` `payload_text`/`paper_width`/`printer_target`, supports all 12 RawBT job types, idempotent by `idempotency_key`. |
| `accept_order_atomic` | **Pending** | `0007` | `SECURITY DEFINER`, `search_path=public`, `service_role` only | `server/onlineAutomationEngine.ts` (conditional fallback until `0007` applied) | Lowercase `'pending'` → `'accepted'`, verified caller auth, `FOR UPDATE` idempotent guard preventing double acceptance. |
| `create_order_atomic` | **Pending** | `0007` | `SECURITY DEFINER`, `search_path=public`, `service_role` only | Available to verified `service_role` backend | `pg_advisory_xact_lock`, `idempotency_key` deduplication, lowercase status validation, live `order_items` (`line_id`, `item_external_id`, UUID-safe `menu_item_id`). |

---

## 2. Zero-Downtime Fallback Compatibility (Before `0007` / `0008` Execution)

- `server/supabaseAdmin.ts` falls back automatically from `0005` → legacy order columns and from 12 RawBT job types → legacy `print_jobs` CHECK values.
- `server/onlineAutomationEngine.ts` falls back from `0007` → `0005` `automation_settings` columns, writes both legacy (`type`, `message`) and new (`event_type`, `body`) notification columns, and falls back from `accept_order_atomic` to conditional lowercase/uppercase `orders.status` updates.
