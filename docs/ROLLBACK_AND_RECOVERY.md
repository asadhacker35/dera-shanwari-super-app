# Rollback & Production Recovery Runbook

**Connected Supabase Project:** `ljxazpzltfnowsrhdgwe`  
**Policy:** Zero destructive rollback statements. Never execute `DROP TABLE` or `TRUNCATE` on production operational tables.

---

## 1. Pre-Execution Backup Checklist

1. Confirm a recent Supabase daily snapshot or PITR checkpoint in **Supabase Dashboard → Database → Backups**.
2. Execute read-only **`supabase/migrations/0004_verification_and_rollback.sql`** in SQL Editor and archive the output.

---

## 2. Safe Non-Destructive Rollback Steps

- **Revert `0008` status constraint (preserves all rows):**
  `ALTER TABLE public.orders DROP CONSTRAINT IF EXISTS orders_status_canonical_check;`
- **Pause `0007` automation immediately without schema changes:**
  `UPDATE public.automation_settings SET automation_paused = true, emergency_stop_automation = true, updated_at = now();`
- **Never re-grant `anon` SELECT on `restaurant_settings` or `public_order_tracking`** — use `public.public_storefront_settings` for public storefront metadata.
- **Application Resilience:** Even before `0007`/`0008` are executed, backend & client fallbacks in `server/supabaseAdmin.ts`, `server/onlineAutomationEngine.ts`, and `src/lib/sqlOrdersClient.ts` keep live production operational with zero downtime.
