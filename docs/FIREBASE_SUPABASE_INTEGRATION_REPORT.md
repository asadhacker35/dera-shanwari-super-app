# Firebase + Supabase Hybrid Integration Report

**Project:** Dera Shanwari Super App  
**Firebase Project ID:** `gen-lang-client-0720723059`  
**Firestore Database ID:** `ai-studio-android-derashan-98dceec4-93fc-4e01-84ca-3f9b56493693`  
**Owner / Super Admin Email:** `derashanwariresturantfastfood@gmail.com`  
**Supabase Project Ref:** `ljxazpzltfnowsrhdgwe` (`https://ljxazpzltfnowsrhdgwe.supabase.co`)

> **Secret Hygiene Confirmation:** No secret values were printed, modified, replaced, or exposed in frontend code, logs, or reports.

---

## 1. Hybrid Data Ownership Split (Preserved Intact)

- **Firebase Auth:** Google Sign-In, Email/Password, Customer & Staff identity (`firebase_uid`). Zero foreign keys reference `auth.users`.
- **Cloud Firestore (`ai-studio-android-derashan-98dceec4-93fc-4e01-84ca-3f9b56493693`):** Menu items, categories, variants, prices, images, daily offers, customer storefront settings.
- **Supabase PostgreSQL + Realtime:** Operational `orders`, `order_items`, `order_status_history`, `restaurant_tables`, `rider_assignments`, `rider_availability`, `delivery_records`, `payments`, `print_jobs`, `notifications`, `automation_settings`, `automation_jobs`, `automation_logs`, `menu_item_prep_times`, `profiles`, `staff_roles`, `staff_permissions`, `activity_logs`.

---

## 2. Environment Secrets & Integration Audit Status

| Secret / Integration | Scope | Status | Verification Notes (No Secret Values Printed) |
| --- | --- | --- | --- |
| `VITE_SUPABASE_URL` | Frontend + Server | **PASS** | Configured and reachable (`https://ljxazpzltfnowsrhdgwe.supabase.co`). |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | Frontend (safe public key) | **PASS** | Configured; verified in browser Realtime & `anon` RLS audit. |
| `SUPABASE_SECRET_KEY` / `SUPABASE_SERVICE_ROLE_KEY` | Server Only | **PASS** | Configured server-side only; 0 occurrences in `src/` or `dist/`. |
| `FIREBASE_PROJECT_ID` | Server | **PASS** | Matches `gen-lang-client-0720723059`. |
| `FIREBASE_SERVICE_ACCOUNT_JSON` | Server Only | **FAIL (Misformatted Value)** | Contains a 263-char JS snippet (`var admin = require(...)`) instead of a raw service account JSON object. Preserved unchanged; owner should paste the raw JSON from Firebase Console → Service Accounts to activate server-side Admin SDK token verification & FCM push. |
| `VITE_API_BASE_URL` | Frontend | **WARN (Non-URL Guarded)** | Non-HTTP(S) 87-char token value safely ignored by `src/lib/apiClient.ts` so same-origin `/api/*` routing continues working. |
| `DATABASE_URL` | Server / CLI | **NOT CONFIGURED** | Not configured in container; catalog queries (`pg_policies`, `supabase_migrations.schema_migrations`) must be run in Supabase SQL Editor via `0004_verification_and_rollback.sql`. |

---

## 3. Firebase Third-Party Auth for Direct Realtime

In **Supabase Dashboard → Authentication → Sign In / Up → Third-Party Auth**, enable **Firebase Auth** for Project ID `gen-lang-client-0720723059` (keep Supabase Google OAuth disabled).
