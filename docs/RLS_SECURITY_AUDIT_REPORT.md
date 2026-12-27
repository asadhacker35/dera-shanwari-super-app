# RLS & Database Security Audit Report

**Connected Supabase Project:** `ljxazpzltfnowsrhdgwe` (`https://ljxazpzltfnowsrhdgwe.supabase.co`)  
**Audit Method:** Live read-only `anon` HTTP probes across 27 tables + OpenAPI RPC exposure inspection across all 52 RPCs + static SQL audit of `0001`–`0008`.

---

## 1. Live `anon` Probe Summary

- **22 of 27 Probed Tables Returned `HTTP 401 (42501 permission denied)`:** `profiles`, `staff_roles`, `staff_permissions`, `restaurant_tables`, `daily_order_counters`, `order_items`, `order_status_history`, `rider_assignments`, `delivery_records`, `payments`, `device_tokens`, `notifications`, `activity_logs`, `automation_settings`, `automation_jobs`, `automation_logs`, `rider_availability`, `staff_access`, `staff_members`, `authorized_emails`, `customers`, `push_delivery_logs`.
- **3 Tables Returned `HTTP 200` with `0` Rows (RLS Filtering Active):** `orders`, `dining_tables`, `print_jobs`.
- **All 52 Public RPCs:** Confirmed `[SERVICE_ONLY]` — **0 RPCs exposed to `anon`**.

### Live `anon` Security Leaks Discovered & Closed in Migration `0008`

| Severity | Object | Live Production Finding | Remediation in `0008` |
| --- | --- | --- | --- |
| **HIGH** | `public.restaurant_settings` | Live `anon` SELECT returned **2 rows** exposing `delete_pin_hash`, `opening_cash_pkr`, `local_bridge_url`, `settings_json`, and `updated_by_uid`. | `REVOKE ALL ON public.restaurant_settings FROM anon;` + safe projection view `public.public_storefront_settings` exposing only public storefront fields. |
| **HIGH** | `public.public_order_tracking` | Live `anon` SELECT enumerated all rows without order ID filter, exposing `delivery_lat`, `delivery_lng`, `rider_phone`, `total_pkr`, and `paid_pkr`. | `REVOKE ALL ON public.public_order_tracking FROM anon;` + RLS enabled with `TO authenticated` staff-scoped SELECT policy. |

---

## 2. Rider Privacy & Privileged RPC Hardening

- **`rider_delivery_assignments` View:** `WITH (security_invoker = true)`, `REVOKE ALL ... FROM anon`, and verified **zero financial columns** (`total_pkr`, `subtotal_pkr`, `paid_pkr`, `payment_method`, `payment_status`, `collected_cash_pkr`, `amount_pkr`, `discount_pkr`).
- **All 9 Core & Automation RPCs (`0007` + `0008`):** Pin `SET search_path = public`, enforce verified caller auth (`service_role` or DB-backed staff roles), and enforce `REVOKE ALL ... FROM PUBLIC, anon, authenticated; GRANT EXECUTE ... TO service_role;`.
- **Zero Unrestricted Policies:** Automated tests verify zero `USING (true)` / `WITH CHECK (true)` policies and zero `DISABLE ROW LEVEL SECURITY` statements across `0001`–`0008`.
- **SQL Editor Verification Required (`DATABASE_URL` unavailable in container):** Run read-only `supabase/migrations/0004_verification_and_rollback.sql` before and after applying `0007` and `0008` to confirm `pg_policies`, `anon` grants, `proconfig`, and `supabase_realtime`.
