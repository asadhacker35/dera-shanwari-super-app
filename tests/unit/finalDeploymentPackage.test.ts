import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';

const ROOT = process.cwd();
const CONSOLIDATED_SQL_PATH = path.join(
  ROOT,
  'supabase/migrations/011_final_consolidated_production_migration.sql',
);
const VERIFICATION_SQL_PATH = path.join(
  ROOT,
  'supabase/verification/verify_final_database_deployment.sql',
);
const ZIP_PATH = path.join(ROOT, 'dera-shanwari-super-app-final.zip');

test('Final consolidated SQL (011) is non-destructive, idempotent, and zero-duplication', () => {
  const sql = fs.readFileSync(CONSOLIDATED_SQL_PATH, 'utf8');

  // Never destructive
  assert.doesNotMatch(sql, /\bDROP\s+TABLE\b/i, 'Must never DROP TABLE');
  assert.doesNotMatch(sql, /\bTRUNCATE\s+TABLE\b/i, 'Must never TRUNCATE TABLE');
  assert.doesNotMatch(sql, /\bDELETE\s+FROM\b/i, 'Must never DELETE production rows');

  // Consolidates 009 + 010 + missing live schema fields
  assert.match(sql, /GRANT USAGE ON SCHEMA public TO service_role;/);
  assert.match(sql, /DROP POLICY IF EXISTS "Allow all live operations on orders" ON public\.orders/);
  assert.match(sql, /DROP POLICY IF EXISTS "Allow all live operations on print_jobs" ON public\.print_jobs/);
  assert.match(sql, /DROP POLICY IF EXISTS "Allow all live operations on restaurant_tables" ON public\.restaurant_tables/);

  // Required missing live columns
  assert.match(sql, /ADD COLUMN IF NOT EXISTS metadata jsonb NOT NULL DEFAULT '\{\}'::jsonb/);
  assert.match(sql, /ADD COLUMN IF NOT EXISTS cod_collection_status text NOT NULL DEFAULT 'not_applicable'/);
  assert.match(sql, /ADD COLUMN IF NOT EXISTS attempts integer NOT NULL DEFAULT 0/);
  assert.match(sql, /ADD COLUMN IF NOT EXISTS bump_resolved_at timestamptz NULL/);
  assert.match(sql, /ADD COLUMN IF NOT EXISTS order_revision integer NOT NULL DEFAULT 1/);

  // Check zero duplicate ADD COLUMN IF NOT EXISTS on public.orders block
  const ordersAlterMatch = sql.match(/ALTER TABLE IF EXISTS public\.orders([\s\S]*?);/);
  assert.ok(ordersAlterMatch, 'Expected consolidated ALTER TABLE IF EXISTS public.orders block');
  const addedCols = [...ordersAlterMatch[1].matchAll(/ADD COLUMN IF NOT EXISTS\s+([a-z0-9_]+)/gi)].map((m) =>
    m[1].toLowerCase(),
  );
  const uniqueCols = new Set(addedCols);
  assert.equal(
    addedCols.length,
    uniqueCols.size,
    `Duplicate ADD COLUMN entries found on public.orders: ${addedCols.join(', ')}`,
  );

  // Required tables from 009 + 010
  assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.audit_logs/);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.device_push_tokens/);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.push_delivery_logs/);

  // Strict financial & push isolation
  for (const restricted of [
    'payments',
    'expenses',
    'cash_sessions',
    'khata_accounts',
    'khata_transactions',
    'audit_logs',
    'device_push_tokens',
    'push_delivery_logs',
  ]) {
    assert.ok(sql.includes(`'${restricted}'`), `Expected ${restricted} in restricted/isolated tables`);
  }
  assert.match(sql, /REVOKE ALL PRIVILEGES ON TABLE public\.%I FROM anon, authenticated/);

  // Reload PostgREST schema cache
  assert.match(sql, /NOTIFY pgrst,\s*'reload schema';/);
});

test('Final consolidated SQL RPC signatures match actual application code callers', () => {
  const sql = fs.readFileSync(CONSOLIDATED_SQL_PATH, 'utf8');
  const supabaseDb = fs.readFileSync(path.join(ROOT, 'src/lib/supabaseDb.ts'), 'utf8');
  const serverTs = fs.readFileSync(path.join(ROOT, 'server.ts'), 'utf8');
  const mapperTs = fs.readFileSync(path.join(ROOT, 'src/lib/firebaseToSupabaseMapper.ts'), 'utf8');

  // 1. Accept Order: rpc_transition_order_stage(uuid, text, text) — server proxy service_role ONLY
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.rpc_transition_order_stage\(\s*p_order_id uuid,\s*p_next_status text,\s*p_note text DEFAULT NULL\s*\)/s);
  assert.match(serverTs, /admin\.rpc\('rpc_transition_order_stage',\s*\{\s*p_order_id:/s);
  assert.match(supabaseDb, /\/api\/ops\/orders\/transition-stage/);
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.rpc_transition_order_stage\(uuid, text, text\) FROM PUBLIC, anon, authenticated;/);
  assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.rpc_transition_order_stage\(uuid, text, text\) TO service_role;/);

  // 2. Admin Archive/Delete: rpc_soft_delete_order(text, text) — service_role ONLY
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.rpc_soft_delete_order\(\s*p_order_id text,\s*p_reason text DEFAULT 'Admin soft delete'\s*\)/s);
  assert.match(serverTs, /admin\.rpc\('rpc_soft_delete_order',\s*\{\s*p_order_id:/s);
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.rpc_soft_delete_order\(text, text\) FROM PUBLIC, anon, authenticated;/);
  assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.rpc_soft_delete_order\(text, text\) TO service_role;/);

  // 3. Counter Payment: rpc_record_order_payment(...)
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.rpc_record_order_payment\(\s*p_order_id uuid,\s*p_amount_pkr integer,\s*p_method text,\s*p_idempotency_key text,/s);
  assert.match(supabaseDb, /supabase\.rpc\('rpc_record_order_payment',\s*\{\s*p_order_id:/s);

  // 4. Counter Table Settlement: table_settle(...) — dual-table safe (dining_tables + restaurant_tables)
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.table_settle\(\s*p_table_ref text,\s*p_payment_method text,\s*p_amount_pkr integer,\s*p_idempotency_key text,\s*p_discount_pkr integer DEFAULT NULL,\s*p_complete_and_free boolean DEFAULT true,\s*p_note text DEFAULT NULL\s*\)/s);
  assert.match(supabaseDb, /supabase\.rpc\('table_settle',\s*\{\s*p_table_ref:/s);

  // 5. Counter Table Free: table_free(...) — dual-table safe (dining_tables + restaurant_tables)
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.table_free\(\s*p_table_ref text,\s*p_mode text DEFAULT 'orphan',\s*p_reason text DEFAULT NULL,\s*p_acknowledge_unpaid boolean DEFAULT false,\s*p_expected_version integer DEFAULT NULL\s*\)/s);
  assert.match(supabaseDb, /supabase\.rpc\('table_free',\s*\{\s*p_table_ref:/s);

  // Confirm dual-table support via to_jsonb(rt) for restaurant_tables
  assert.match(sql, /to_regclass\('public\.restaurant_tables'\)/);
  assert.match(sql, /to_regclass\('public\.dining_tables'\)/);
  assert.match(sql, /to_jsonb\(rt\) ->> ''table_id''/);

  // Confirm app mapper references orders.metadata, orders.cod_collection_status, print_jobs.attempts
  assert.match(mapperTs, /\bcod_collection_status\b/);
  assert.match(mapperTs, /\bmetadata\b/);
  assert.match(mapperTs, /\battempts:\s*safeNonNegInt\(job\.attempts/);
});

test('Verification SQL script is strictly read-only and covers all deployment checks', () => {
  const sql = fs.readFileSync(VERIFICATION_SQL_PATH, 'utf8');
  // Strip SQL comments and single-quoted string literals (e.g. 'SELECT,INSERT,UPDATE,DELETE' privilege arguments)
  const stripped = sql.replace(/--.*$/gm, '').replace(/'[^']*'/g, "''");

  // Strictly read-only: zero DDL or DML statements
  assert.doesNotMatch(stripped, /\b(INSERT|UPDATE|DELETE|DROP|ALTER|TRUNCATE|CREATE|GRANT|REVOKE)\b/i);

  // Covers columns, RPCs, privileges, unrestricted policies, Realtime, Storage
  assert.match(sql, /'metadata'/);
  assert.match(sql, /'cod_collection_status'/);
  assert.match(sql, /'attempts'/);
  assert.match(sql, /public\.rpc_transition_order_stage\(uuid,text,text\)/);
  assert.match(sql, /public\.rpc_soft_delete_order\(text,text\)/);
  assert.match(sql, /public\.table_settle\(text,text,integer,text,integer,boolean,text\)/);
  assert.match(sql, /public\.table_free\(text,text,text,boolean,integer\)/);
  assert.match(sql, /Allow all live operations on orders/);
  assert.match(sql, /supabase_realtime/);
  assert.match(sql, /storage\.buckets/);
});

test('Generated project ZIP archive exists, passes integrity test, and excludes secrets/build artifacts', () => {
  assert.ok(fs.existsSync(ZIP_PATH), `Expected project ZIP at ${ZIP_PATH}`);
  const stat = fs.statSync(ZIP_PATH);
  assert.ok(stat.size > 50_000, `ZIP file unexpectedly small (${stat.size} bytes)`);

  // Verify ZIP integrity and inspect entry list using python3 zipfile
  const listingJson = execFileSync(
    'python3',
    [
      '-c',
      `import json, sys, zipfile
with zipfile.ZipFile(sys.argv[1], 'r') as zf:
    bad = zf.testzip()
    if bad is not None:
        raise SystemExit(f"Corrupt ZIP member: {bad}")
    print(json.dumps(zf.namelist()))`,
      ZIP_PATH,
    ],
    {encoding: 'utf8'},
  );
  const entries = JSON.parse(listingJson) as string[];
  assert.ok(entries.length > 50, 'ZIP should contain the full project source tree');

  // Must include consolidated SQL, verification SQL, README, server.ts, package.json, .env.example
  for (const required of [
    'package.json',
    'server.ts',
    '.env.example',
    'supabase/migrations/011_final_consolidated_production_migration.sql',
    'supabase/verification/verify_final_database_deployment.sql',
    'supabase/FINAL_DATABASE_DEPLOYMENT_README.md',
  ]) {
    assert.ok(entries.includes(required), `ZIP missing required file: ${required}`);
  }

  // Must NEVER include secrets, node_modules, dist, .git, or nested zips
  for (const entry of entries) {
    assert.ok(!entry.startsWith('node_modules/'), `ZIP must exclude node_modules: ${entry}`);
    assert.ok(!entry.startsWith('dist/'), `ZIP must exclude dist: ${entry}`);
    assert.ok(!entry.startsWith('.git/'), `ZIP must exclude .git: ${entry}`);
    assert.ok(!entry.startsWith('.playwright-cli/'), `ZIP must exclude .playwright-cli: ${entry}`);
    assert.ok(!entry.endsWith('.zip'), `ZIP must not nest zip archives: ${entry}`);
    const base = path.basename(entry);
    assert.ok(
      !(base.startsWith('.env') && base !== '.env.example'),
      `ZIP must exclude secret env files: ${entry}`,
    );
    assert.ok(!/\.(pem|key|p12)$/i.test(base), `ZIP must exclude private key files: ${entry}`);
  }
});
