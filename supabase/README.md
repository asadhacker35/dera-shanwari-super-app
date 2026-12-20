# Dera Shanwari Super App — Supabase Production Migration Guide

Target Supabase Project:
- **Project Reference**: `ljxazpzltfnowsrhdgwe`
- **Project URL**: `https://ljxazpzltfnowsrhdgwe.supabase.co`
- **Primary Owner Account**: `derashanwariresturantfastfood@gmail.com`

---

## 1. Required Environment Variables (Google AI Studio Secrets)

Add these in **Google AI Studio → Settings → Secrets** (never paste keys into source code):

| Variable | Visibility | Where to find in Supabase Dashboard |
|---|---|---|
| `VITE_SUPABASE_URL` | Frontend + Server | `https://ljxazpzltfnowsrhdgwe.supabase.co` |
| `VITE_SUPABASE_ANON_KEY` | Frontend (Publishable) | Project Settings → API Keys → **Publishable Key** (`sb_publishable_...`) |
| `SUPABASE_SECRET_KEY` | **Server-side ONLY** | Project Settings → API Keys → **Secret Key** (`sb_secret_...`) |

> **Security Rule**: `SUPABASE_SECRET_KEY` must NEVER be prefixed with `VITE_` and must NEVER appear in frontend code or browser requests. Legacy `service_role` JWTs are intentionally rejected when `SUPABASE_SECRET_KEY` is configured.

---

## 2. Run SQL Migrations in Order (Supabase SQL Editor)

Open **Supabase Dashboard → SQL Editor** and execute these four idempotent scripts in exact order:

1. `supabase/migrations/001_initial_schema.sql` — All 40+ normalized tables, UUID PKs, foreign keys, constraints, indexes, `updated_at` triggers, and owner bootstrap row.
2. `supabase/migrations/002_rls_and_security.sql` — Enables RLS on every table, creates `auth.users` auto-sync trigger (`handle_new_auth_user`), anti-escalation triggers, and role-based least-privilege policies.
3. `supabase/migrations/003_financial_and_ops_rpcs.sql` — Creates 9 atomic, idempotent RPCs (`rpc_create_order_atomic`, `rpc_transition_order_stage`, `rpc_record_order_payment`, `rpc_assign_rider_atomic`, `rpc_confirm_cod_handover`, `rpc_record_khata_entry`, `rpc_adjust_inventory_stock`, `rpc_transfer_table_atomic`, `rpc_sync_offline_batch`).
4. `supabase/migrations/004_realtime_and_storage.sql` — Enables Realtime `postgres_changes` on live tables and creates all 5 Storage buckets (`menu-images`, `restaurant-assets`, `payment-proofs`, `customer-images`, `reports-documents`) with bucket RLS policies.

---

## 3. Configure Supabase Authentication Providers

In **Supabase Dashboard → Authentication → Providers & URL Configuration**:
1. Enable **Google** provider (using your Google Cloud OAuth Client ID & Secret) and **Email** provider.
2. Set **Site URL** to your deployed app URL (and add `http://localhost:3000` + your AI Studio preview URLs + Firebase Hosting domain to **Redirect URLs**).
3. Sign in once with `derashanwariresturantfastfood@gmail.com` — the `on_auth_user_created` trigger automatically links your Auth UUID to the immutable `owner` profile and `staff_access` record.

---

## 4. Non-Destructive Firebase → Supabase Data Migration

Existing Firebase data is **never deleted or modified**. Once Secrets are configured and SQL migrations `001–004` are applied:

```bash
# Step A: Read-only Dry-Run Preview (verifies counts & FK integrity)
npx tsx scripts/migrate-firebase-to-supabase.ts --dry-run

# Step B: Apply Idempotent Upsert Migration into Supabase
npx tsx scripts/migrate-firebase-to-supabase.ts --apply
```

You can also trigger dry-run preview & migration securely via the Owner-only server routes:
- `GET /api/supabase/health`
- `POST /api/supabase/migrate/preview`
- `POST /api/supabase/migrate/run`
