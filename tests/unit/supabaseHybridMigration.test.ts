import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  isValidCanonicalTransition,
  isValidUuid,
  sanitizeRiderAssignmentRecord,
  toCanonicalOrderStatus,
} from '../../server/supabaseAdmin.ts';

function stripSqlCommentsAndStrings(sql: string): string {
  // Remove -- line comments and single-quoted string literals safely for parenthesis balance checks
  const withoutComments = sql.replace(/--[^\n]*/g, '');
  return withoutComments.replace(/'(?:''|[^'])*'/g, "''");
}

function assertBalancedSql(filePath: string, sql: string): void {
  const dollarMatches = sql.match(/\$\$/g) || [];
  assert.equal(
    dollarMatches.length % 2,
    0,
    `${filePath} has unbalanced $$ dollar-quoting (${dollarMatches.length} markers)`,
  );

  const stripped = stripSqlCommentsAndStrings(sql);
  let depth = 0;
  for (let i = 0; i < stripped.length; i++) {
    const ch = stripped[i];
    if (ch === '(') depth++;
    else if (ch === ')') depth--;
    assert.ok(depth >= 0, `${filePath} has unmatched closing parenthesis at offset ${i}`);
  }
  assert.equal(depth, 0, `${filePath} has unbalanced parentheses (remaining depth=${depth})`);
}

const REQUIRED_OPERATIONAL_TABLES = [
  'profiles',
  'staff_roles',
  'staff_permissions',
  'restaurant_settings',
  'restaurant_tables',
  'daily_order_counters',
  'orders',
  'order_items',
  'order_status_history',
  'rider_assignments',
  'delivery_records',
  'payments',
  'print_jobs',
  'device_tokens',
  'notifications',
  'activity_logs',
];

test('Canonical order status transitions enforce strict forward workflow (lowercase canonical statuses)', () => {
  assert.equal(toCanonicalOrderStatus('new'), 'pending');
  assert.equal(toCanonicalOrderStatus('NEW'), 'pending');
  assert.equal(toCanonicalOrderStatus('pending'), 'pending');
  assert.equal(toCanonicalOrderStatus('preparing'), 'preparing');
  assert.equal(toCanonicalOrderStatus('ON_THE_WAY'), 'dispatched');
  assert.equal(toCanonicalOrderStatus('dispatched'), 'dispatched');
  assert.equal(toCanonicalOrderStatus('completed'), 'completed');
  assert.equal(toCanonicalOrderStatus('REJECTED'), 'cancelled');

  assert.equal(isValidCanonicalTransition('pending', 'accepted'), true);
  assert.equal(isValidCanonicalTransition('accepted', 'preparing'), true);
  assert.equal(isValidCanonicalTransition('preparing', 'ready'), true);
  assert.equal(isValidCanonicalTransition('ready', 'dispatched'), true);
  assert.equal(isValidCanonicalTransition('dispatched', 'delivered'), true);
  assert.equal(isValidCanonicalTransition('delivered', 'completed'), true);
  assert.equal(isValidCanonicalTransition('dispatched', 'completed'), true);
  assert.equal(isValidCanonicalTransition('pending', 'cancelled'), true);

  // Disallow reversing completed or cancelled orders
  assert.equal(isValidCanonicalTransition('completed', 'pending'), false);
  assert.equal(isValidCanonicalTransition('cancelled', 'preparing'), false);
  assert.equal(isValidCanonicalTransition('cancelled', 'ready'), false);
});

test('UUID validator strictly accepts RFC 4122 UUIDs and rejects Firestore IDs / filter strings', () => {
  assert.equal(isValidUuid('550e8400-e29b-41d4-a716-446655440000'), true);
  assert.equal(isValidUuid('ord_1735000000_abc'), false);
  assert.equal(isValidUuid('1,id.neq.0'), false);
  assert.equal(isValidUuid(''), false);
});

test('Rider assignment sanitizer strips all payment, total, and financial fields', () => {
  const sanitized = sanitizeRiderAssignmentRecord({
    id: 'asgn-1',
    order_id: 'ord-1',
    order_number: '1042',
    rider_firebase_uid: 'rider-uid-1',
    rider_name: 'Bilal',
    customer_name: 'Ali',
    customer_phone: '03001234567',
    delivery_address: 'Street 5, Main Boulevard',
    status: 'assigned',
    total_pkr: 4500,
    totalPkr: 4500,
    payment_method: 'Cash',
    paymentStatus: 'unpaid',
    cod_expected_pkr: 4500,
    codCollectedPkr: 0,
    amount_pkr: 4500,
  });

  assert.equal(sanitized.orderNumber, '1042');
  assert.equal(sanitized.customerName, 'Ali');
  assert.equal('totalPkr' in sanitized, false);
  assert.equal('total_pkr' in sanitized, false);
  assert.equal('paymentMethod' in sanitized, false);
  assert.equal('paymentStatus' in sanitized, false);
  assert.equal('codExpectedPkr' in sanitized, false);
  assert.equal('codCollectedPkr' in sanitized, false);
  assert.equal('amount_pkr' in sanitized, false);
});

test('RiderApp hides payment/COD totals and WaiterApp cannot free tables', () => {
  const riderSrc = fs.readFileSync(path.resolve('src/components/RiderApp.tsx'), 'utf8');
  assert.equal(riderSrc.includes('Collect Cash (COD)'), false);
  assert.equal(riderSrc.includes('COD Cash Collected:'), false);
  assert.equal(riderSrc.includes('Hand collected cash to Counter'), false);

  // Team E, 27 Dec: purana test canReleaseOccupiedTables variable maangta tha.
  // Naya hukum is se sakht hai: Waiter table clear/release bilkul nahi karega,
  // sirf Counter/Admin. Is liye variable hi khatam hai, button disabled hai.
  // Test ab wahi sakht hukum pin karta hai, kamzor nahi.
  const waiterSrc = fs.readFileSync(path.resolve('src/components/WaiterApp.tsx'), 'utf8');
  assert.equal(waiterSrc.includes('canReleaseOccupiedTables'), false, 'Waiter must have no table-release capability flag at all');
  assert.equal(waiterSrc.includes('Only Counter/Admin can release'), true);
  assert.equal(waiterSrc.includes('Only <strong'), true);
  assert.equal(waiterSrc.includes('settle bills and free occupied tables'), true, 'Waiter banner must state Counter settles and frees tables');
  assert.equal(waiterSrc.includes('collectOrderPayment'), false, 'Waiter must not collect payment or settle bills');
  assert.equal(waiterSrc.includes('Paid & Free Table'), false);
});

test('Repaired SQL migrations fix 42703 firebase_uid FK order, enforce syntax balance, and forbid destructive DDL', () => {
  const files = [
    'supabase/migrations/0001_dera_shanwari_core_schema.sql',
    'supabase/migrations/0002_dera_shanwari_rls_and_security.sql',
    'supabase/migrations/0003_dera_shanwari_transactional_functions.sql',
    'supabase/migrations/0004_verification_and_rollback.sql',
    'supabase/MASTER_DERA_SHANWARI_SETUP.sql',
  ];

  for (const rel of files) {
    const sql = fs.readFileSync(path.resolve(rel), 'utf8');
    assertBalancedSql(rel, sql);
    const activeSql = stripSqlCommentsAndStrings(sql);
    assert.equal(/\bDROP\s+TABLE\b/i.test(activeSql), false, `${rel} must never DROP TABLE`);
    assert.equal(/\bTRUNCATE\s+TABLE\b/i.test(activeSql), false, `${rel} must never TRUNCATE TABLE`);
    assert.equal(/REFERENCES\s+auth\.users/i.test(activeSql), false, `${rel} must never reference auth.users`);
  }

  const m1 = fs.readFileSync(path.resolve('supabase/migrations/0001_dera_shanwari_core_schema.sql'), 'utf8');
  const m2 = fs.readFileSync(path.resolve('supabase/migrations/0002_dera_shanwari_rls_and_security.sql'), 'utf8');
  const m3 = fs.readFileSync(path.resolve('supabase/migrations/0003_dera_shanwari_transactional_functions.sql'), 'utf8');

  // Verify 42703 root-cause fix: profiles.firebase_uid column repair + UNIQUE constraint happen BEFORE any FK references it
  const alterProfileFirebaseUidIdx = m1.indexOf('ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS firebase_uid text;');
  const profileUniqueIdx = m1.indexOf('ADD CONSTRAINT profiles_firebase_uid_unique UNIQUE (firebase_uid);');
  const staffRolesFkIdx = m1.indexOf('FOREIGN KEY (firebase_uid) REFERENCES public.profiles(firebase_uid)');

  assert.ok(alterProfileFirebaseUidIdx > 0, '0001 must repair pre-existing profiles with ADD COLUMN IF NOT EXISTS firebase_uid');
  assert.ok(profileUniqueIdx > alterProfileFirebaseUidIdx, '0001 must add UNIQUE(firebase_uid) after adding column');
  assert.ok(staffRolesFkIdx > profileUniqueIdx, '0001 must attach child FKs AFTER profiles(firebase_uid) UNIQUE constraint');

  // Verify all 16 tables exist in 0001 and have RLS enabled in 0002
  for (const tbl of REQUIRED_OPERATIONAL_TABLES) {
    assert.equal(m1.includes(`CREATE TABLE IF NOT EXISTS public.${tbl}`), true, `Missing table ${tbl} in 0001`);
    assert.equal(m2.includes(`ALTER TABLE public.${tbl} ENABLE ROW LEVEL SECURITY;`), true, `RLS not enabled on ${tbl} in 0002`);
  }

  // Verify security hardening in 0002
  const activeM2 = stripSqlCommentsAndStrings(m2);
  assert.equal(/USING\s*\(\s*true\s*\)/i.test(activeM2), false, '0002 must have ZERO unrestricted USING (true) policies');
  assert.equal(/WITH\s+CHECK\s*\(\s*true\s*\)/i.test(activeM2), false, '0002 must have ZERO unrestricted WITH CHECK (true) policies');
  assert.equal(m2.includes('CREATE OR REPLACE VIEW public.rider_delivery_assignments'), true);
  assert.equal(m2.includes('WITH (security_invoker = true)'), true, 'rider_delivery_assignments view must use security_invoker = true');
  assert.equal(m2.includes("SELECT NULLIF(\n    btrim(COALESCE(NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub', '')),\n    ''\n  );"), true, 'firebase_uid() must return NULL when unauthenticated');

  // Verify transactional function fixes & RPC privilege lockdown in 0003
  assert.equal(m3.includes('v_prev_status := v_order.status;'), true);
  assert.equal(m3.includes('FORBIDDEN_TABLE_SETTLEMENT'), true);
  assert.equal(m3.includes('CREATE OR REPLACE FUNCTION public.record_delivery_milestone'), true);
  assert.equal(m3.includes('REVOKE ALL ON FUNCTION public.settle_table_bill_atomic'), true);
  assert.equal(m3.includes('GRANT EXECUTE ON FUNCTION public.settle_table_bill_atomic'), true);
  assert.equal(m3.includes('REVOKE ALL ON FUNCTION public.assign_rider_atomic'), true);
  assert.equal(m3.includes('REVOKE ALL ON FUNCTION public.transition_order_status'), true);
  assert.equal(m3.includes('supabase_realtime'), true);
  assert.equal(m3.includes("'delivery_records'"), true);
});

test('MASTER_DERA_SHANWARI_SETUP.sql is a complete consolidated parity mirror of 0001 + 0002 + 0003', () => {
  const master = fs.readFileSync(path.resolve('supabase/MASTER_DERA_SHANWARI_SETUP.sql'), 'utf8');
  const m1 = fs.readFileSync(path.resolve('supabase/migrations/0001_dera_shanwari_core_schema.sql'), 'utf8').trim();
  const m2 = fs.readFileSync(path.resolve('supabase/migrations/0002_dera_shanwari_rls_and_security.sql'), 'utf8').trim();
  const m3 = fs.readFileSync(path.resolve('supabase/migrations/0003_dera_shanwari_transactional_functions.sql'), 'utf8').trim();

  const idx1 = master.indexOf(m1);
  const idx2 = master.indexOf(m2);
  const idx3 = master.indexOf(m3);

  assert.ok(idx1 >= 0, 'MASTER script must contain complete 0001 migration');
  assert.ok(idx2 > idx1, 'MASTER script must contain complete 0002 migration after 0001');
  assert.ok(idx3 > idx2, 'MASTER script must contain complete 0003 migration after 0002');
});

test('Backend router & frontend Supabase client enforce Firebase auth, profile pre-sync, and secret key isolation', () => {
  const envEx = fs.readFileSync(path.resolve('.env.example'), 'utf8');
  assert.equal(envEx.includes('VITE_SUPABASE_URL=""'), true);
  assert.equal(envEx.includes('VITE_SUPABASE_PUBLISHABLE_KEY=""'), true);
  assert.equal(envEx.includes('SUPABASE_SECRET_KEY=""'), true);
  assert.equal(envEx.includes('FIREBASE_PROJECT_ID="gen-lang-client-0720723059"'), true);
  assert.equal(envEx.includes('FIREBASE_SERVICE_ACCOUNT_JSON=""'), true);

  const clientSrc = fs.readFileSync(path.resolve('src/lib/supabaseClient.ts'), 'utf8');
  assert.equal(clientSrc.includes('SUPABASE_SECRET_KEY'), false, 'Secret key must never appear in browser client');
  assert.equal(clientSrc.includes('SUPABASE_SERVICE_ROLE_KEY'), false, 'Service role key must never appear in browser client');

  const routerSrc = fs.readFileSync(path.resolve('server/supabaseOrdersRouter.ts'), 'utf8');
  assert.equal(routerSrc.includes('.or(`id.eq.'), false, 'Router must not interpolate user input into PostgREST .or()');
  assert.equal(routerSrc.includes('ensureSupabaseProfile(sb,'), true, 'Router must auto-ensure profiles row before FK writes');
  assert.equal(routerSrc.includes("supabaseOrdersRouter.post('/orders', requireAuth"), true);
  assert.equal(routerSrc.includes("supabaseOrdersRouter.patch('/rider-assignments/:id/status', requireAuth"), true);
  assert.equal(routerSrc.includes("supabaseOrdersRouter.put('/staff-roles/:firebaseUid', requireAuth"), true);
  assert.equal(routerSrc.includes("supabaseOrdersRouter.put('/staff-permissions/:firebaseUid', requireAuth"), true);

  const bridgeSrc = fs.readFileSync(path.resolve('src/lib/supabaseRealtimeBridge.ts'), 'utf8');
  assert.equal(bridgeSrc.includes('recentEventFingerprints'), true, 'Realtime bridge must deduplicate duplicate events');
  assert.equal(bridgeSrc.includes("table: 'delivery_records'"), true, 'Realtime bridge must subscribe to delivery_records');
});

test('Order creation & /api/sql operational routes persist to live Supabase and Realtime sync is wired', () => {
  const serverSrc = fs.readFileSync(path.resolve('server.ts'), 'utf8');
  assert.equal(serverSrc.includes('upsertSupabaseOrderFromUiRecord'), true);
  assert.equal(serverSrc.includes('listSupabaseOrdersForUi'), true);
  assert.equal(serverSrc.includes('nextSupabaseDailyOrderSequence'), true);
  assert.equal(serverSrc.includes('isSupabaseAdminConfigured()'), true);

  const ctxSrc = fs.readFileSync(path.resolve('src/context/AdminDataContext.tsx'), 'utf8');
  assert.equal(ctxSrc.includes('subscribeSupabaseOperationalChanges'), true);
  assert.equal(ctxSrc.includes('supabaseSqlSynced = true'), true);
});

test('Counter top Tables bar is removed, Exit button is wired across all staff portals, and Light Glassmorphism tokens exist', () => {
  const counterSrc = fs.readFileSync(path.resolve('src/components/CounterApp.tsx'), 'utf8');
  assert.equal(counterSrc.includes('renderBumpChips'), false, 'Counter top table bump strip must be removed');
  assert.equal(counterSrc.includes('Active table bump strip'), false);
  assert.equal(counterSrc.includes('PortalExitButton'), true);

  for (const rel of [
    'src/components/AdminLayout.tsx',
    'src/components/WaiterApp.tsx',
    'src/components/RiderApp.tsx',
    'src/components/KitchenDisplayView.tsx',
    'src/components/staff-ui/StaffLoginShell.tsx',
  ]) {
    const src = fs.readFileSync(path.resolve(rel), 'utf8');
    assert.equal(src.includes('PortalExitButton'), true, `${rel} must include top-left PortalExitButton`);
  }

  const css = fs.readFileSync(path.resolve('src/index.css'), 'utf8');
  assert.equal(css.includes('--ds-canvas-gradient:'), true);
  assert.equal(css.includes('.ds-glass-header'), true);
  assert.equal(css.includes('.ds-glass-card'), true);
  assert.equal(css.includes('.ds-glass-btn'), true);
});

test('All 5 standalone GitHub portal ZIP bundles exist and are strictly isolated and secret-free', () => {
  // Team E, 27 Dec: bundles public/downloads mein maujood hi nahi the, asal
  // bug tha. scripts/buildPortalGithubZips.mjs chala kar banaye. Test ab sirf
  // existence/size nahi, ZIP central directory parh kar isolation aur
  // secret-free hona bhi sabit karta hai.
  const ownComponent: Record<string, string> = {
    customer: 'src/components/CustomerApp.tsx',
    counter: 'src/components/CounterApp.tsx',
    waiter: 'src/components/WaiterApp.tsx',
    rider: 'src/components/RiderApp.tsx',
    admin: 'src/components/AdminPortalShell.tsx',
  };
  const allPortalComponents = [
    'src/components/CustomerApp.tsx',
    'src/components/CounterApp.tsx',
    'src/components/WaiterApp.tsx',
    'src/components/RiderApp.tsx',
    'src/components/AdminLayout.tsx',
    'src/components/AdminPortalShell.tsx',
  ];
  const listZipEntries = (buf: Buffer): string[] => {
    // End of central directory record is the last 22 bytes (no ZIP comment).
    const eocd = buf.length - 22;
    assert.equal(buf.readUInt32LE(eocd), 0x06054b50, 'ZIP end-of-central-directory signature missing');
    const count = buf.readUInt16LE(eocd + 10);
    let offset = buf.readUInt32LE(eocd + 16);
    const names: string[] = [];
    for (let i = 0; i < count; i++) {
      assert.equal(buf.readUInt32LE(offset), 0x02014b50, 'ZIP central directory entry signature missing');
      const nameLen = buf.readUInt16LE(offset + 28);
      const extraLen = buf.readUInt16LE(offset + 30);
      const commentLen = buf.readUInt16LE(offset + 32);
      names.push(buf.toString('utf8', offset + 46, offset + 46 + nameLen));
      offset += 46 + nameLen + extraLen + commentLen;
    }
    return names;
  };

  for (const portal of Object.keys(ownComponent)) {
    const zipPath = path.resolve('public', 'downloads', `dera-shanwari-${portal}-github.zip`);
    assert.equal(fs.existsSync(zipPath), true, `Missing ZIP bundle: ${zipPath} (run scripts/buildPortalGithubZips.mjs)`);
    const stat = fs.statSync(zipPath);
    assert.ok(stat.size > 100_000, `${portal} ZIP bundle unexpectedly small (${stat.size} bytes)`);
    const entries = listZipEntries(fs.readFileSync(zipPath));
    assert.ok(entries.length > 50, `${portal} ZIP bundle has too few files (${entries.length})`);
    assert.equal(entries.includes(ownComponent[portal]), true, `${portal} ZIP must contain its own portal component`);
    for (const other of allPortalComponents) {
      if (other === ownComponent[portal]) continue;
      if (portal === 'admin' && other === 'src/components/AdminLayout.tsx') continue;
      assert.equal(entries.includes(other), false, `${portal} ZIP leaks other portal component ${other}`);
    }
    for (const entry of entries) {
      assert.equal(/^\.env($|\.(?!example$))/i.test(entry), false, `${portal} ZIP contains env file ${entry}`);
      assert.equal(/\.(pem|key)$/i.test(entry), false, `${portal} ZIP contains key file ${entry}`);
      assert.equal(/service[-_]?account.*\.json$/i.test(entry), false, `${portal} ZIP contains service account ${entry}`);
      assert.equal(/^(node_modules|dist|tests)\//.test(entry), false, `${portal} ZIP contains forbidden path ${entry}`);
      assert.equal(/\.zip$/i.test(entry), false, `${portal} ZIP contains nested zip ${entry}`);
    }
  }
});

