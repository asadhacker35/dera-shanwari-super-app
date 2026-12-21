import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  getActiveBackendProvider,
  getOperationalBackendConfigError,
  isFirebaseActive,
} from '../../src/lib/backendMode';

const ROOT = process.cwd();

test('Firebase-only mode: backendMode defaults strictly to firebase with zero config error', () => {
  assert.equal(getActiveBackendProvider(), 'firebase');
  assert.equal(isFirebaseActive(), true);
  assert.equal(getOperationalBackendConfigError(), null);
});

test('Complete Supabase removal: zero Supabase files, dirs, or dependencies remain', () => {
  const removedPaths = [
    'supabase',
    'scripts/migrate-firebase-to-supabase.ts',
    'server/supabaseAdmin.ts',
    'src/lib/firebaseToSupabaseMapper.ts',
    'src/lib/supabaseAuth.ts',
    'src/lib/supabaseClient.ts',
    'src/lib/supabaseDb.ts',
    'src/lib/supabaseOfflineSync.ts',
    'src/lib/supabaseRealtime.ts',
    'src/lib/supabaseStorage.ts',
    'tests/unit/supabaseMigration.test.ts',
  ];
  for (const rel of removedPaths) {
    assert.equal(fs.existsSync(path.join(ROOT, rel)), false, `Expected removed path to be gone: ${rel}`);
  }

  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')) as {
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
  };
  assert.equal(Boolean(pkg.dependencies?.['@supabase/supabase-js']), false);
  assert.equal(Boolean(pkg.devDependencies?.['@supabase/supabase-js']), false);

  const envExample = fs.readFileSync(path.join(ROOT, '.env.example'), 'utf8');
  assert.doesNotMatch(envExample, /SUPABASE/i);
});

test('Firebase-only rules: firestore.rules and database/firestore.rules are byte-identical and enforce RBAC', () => {
  const rootRules = fs.readFileSync(path.join(ROOT, 'firestore.rules'), 'utf8');
  const dbRules = fs.readFileSync(path.join(ROOT, 'database/firestore.rules'), 'utf8');
  assert.equal(rootRules, dbRules);

  // Exact Primary Owner lock
  assert.match(rootRules, /derashanwariresturantfastfood@gmail\.com/);
  assert.match(rootRules, /email_verified == true/);

  // Operational collections explicitly defined with RBAC
  for (const col of [
    'match /orders/{orderId}',
    'match /tables/{tableId}',
    'match /riders/{riderId}',
    'match /riderAssignments/{assignmentId}',
    'match /authorizedEmails/{emailId}',
    'match /publicOrderTracking/{orderId}',
    'match /customers/{customerId}',
    'match /orderReviews/{reviewId}',
    'match /permissionAuditLogs/{logId}',
  ]) {
    assert.ok(rootRules.includes(col), `Missing rule block: ${col}`);
  }

  // Waiter blocked from freeing occupied tables
  assert.match(rootRules, /canReleaseTables\(\)/);
  assert.match(rootRules, /resource\.data\.status != 'occupied'/);
  assert.match(rootRules, /request\.resource\.data\.status != 'free'/);

  // Immutable audit logs & default deny fallback
  assert.match(rootRules, /allow update, delete: if false;/);
  assert.match(rootRules, /match \/\{document=\*\*\}\s*\{\s*allow read, write: if false;/);
});

test('All 5 portals have zero hard Supabase references or throws in Firebase-only mode', () => {
  const files = [
    'src/components/CustomerApp.tsx',
    'src/components/CustomerSettingsPanel.tsx',
    'src/components/OrdersView.tsx',
    'src/components/WaiterApp.tsx',
    'src/components/CounterApp.tsx',
    'src/components/RiderApp.tsx',
    'src/components/CounterTablesPanel.tsx',
    'src/components/BackendHealthView.tsx',
    'src/context/AdminDataContext.tsx',
  ];
  for (const rel of files) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.doesNotMatch(src, /supabase/i, `${rel} still contains a Supabase reference`);
  }
});

test('Target Firebase project and named Firestore database ID are explicitly configured', () => {
  const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'firebase-applet-config.json'), 'utf8')) as {
    projectId?: string;
    firestoreDatabaseId?: string;
    storageBucket?: string;
  };
  assert.equal(cfg.projectId, 'gen-lang-client-0720723059');
  assert.equal(cfg.firestoreDatabaseId, 'ai-studio-android-derashan-98dceec4-93fc-4e01-84ca-3f9b56493693');
  assert.equal(cfg.storageBucket, 'gen-lang-client-0720723059.firebasestorage.app');
});
