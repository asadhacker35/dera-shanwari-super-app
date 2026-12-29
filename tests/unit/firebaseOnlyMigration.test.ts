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

test('Ordering sach: Supabase chal rahe order ka malik hai, Firebase login/menu ka (ORDERING-TRUTH.md)', () => {
  // Purana Firebase-only/Supabase-removal khayal naye ordering sach se takrata
  // tha, is liye ye test naye hukum mutabiq hai: Supabase operational database
  // chal rahe order, table, print aur payment record ka asal malik hai,
  // Firestore order copy sirf mirror hai. Supabase hatana ab ghalat hoga.
  const truth = fs.readFileSync(path.join(ROOT, 'ORDERING-TRUTH.md'), 'utf8');
  assert.match(truth, /Supabase operational database asal malik hai/);
  assert.match(truth, /Firestore order copy sirf mirror hai/);
  assert.match(truth, /Login aur menu catalog: Firebase/);

  // Supabase operational hissa maujood aur mukammal hai
  for (const rel of [
    'supabase/migrations/0009_bill_print_idempotency.sql',
    'supabase/migrations/0010_sales_history_admin_only.sql',
    'server/supabaseAdmin.ts',
    'src/lib/supabaseClient.ts',
  ]) {
    assert.equal(fs.existsSync(path.join(ROOT, rel)), true, `Ordering sach ke liye lazmi file ghayab: ${rel}`);
  }

  // Purani nakam migration wali files wapas nahi aani chahiyein
  for (const rel of [
    'scripts/migrate-firebase-to-supabase.ts',
    'src/lib/firebaseToSupabaseMapper.ts',
    'src/lib/supabaseAuth.ts',
    'src/lib/supabaseDb.ts',
    'src/lib/supabaseOfflineSync.ts',
    'src/lib/supabaseStorage.ts',
    'tests/unit/supabaseMigration.test.ts',
  ]) {
    assert.equal(fs.existsSync(path.join(ROOT, rel)), false, `Purani file wapas aa gayi: ${rel}`);
  }

  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')) as {
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
  };
  assert.equal(Boolean(pkg.dependencies?.['@supabase/supabase-js']), true);

  // Server secret sirf server env mein, VITE_ naam se browser mein kabhi nahi
  const envExample = fs.readFileSync(path.join(ROOT, '.env.example'), 'utf8');
  assert.match(envExample, /^SUPABASE_SECRET_KEY=/m);
  assert.doesNotMatch(envExample, /^VITE_SUPABASE_(SECRET|SERVICE)/m);
});

test('Orders live strictly in Supabase: zero Firestore orders or publicOrderTracking writes in active code', () => {
  const checkedFiles = [
    'src/components/CustomerApp.tsx',
    'src/components/CounterTablesPanel.tsx',
    'src/components/RiderApp.tsx',
    'src/context/AdminDataContext.tsx',
    'server.ts',
  ];
  for (const rel of checkedFiles) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.doesNotMatch(
      src,
      /(?:setDoc|updateDoc|tx\.update|tx\.set|batch\.set)\(\s*(?:doc\(\s*db,\s*|adminDb\.collection\(\s*)'(?:orders|publicOrderTracking)'/,
      `${rel} still contains a direct Firestore write to orders or publicOrderTracking`,
    );
    assert.doesNotMatch(
      src,
      /adminDb\.collection\('orders'\)\.doc\([^)]+\)\.set\(/,
      `${rel} still calls adminDb.collection('orders').doc().set()`,
    );
    assert.doesNotMatch(
      src,
      /adminDb\.collection\('publicOrderTracking'\)\.doc\([^)]+\)\.set\(/,
      `${rel} still calls adminDb.collection('publicOrderTracking').doc().set()`,
    );
  }
});

test('Firebase Auth & RBAC rules remain intact for non-order collections', () => {
  const rootRules = fs.readFileSync(path.join(ROOT, 'firestore.rules'), 'utf8');
  assert.equal(fs.existsSync(path.join(ROOT, 'database/firestore.rules')), false);

  assert.match(rootRules, /derashanwariresturantfastfood@gmail\.com/);
  assert.match(rootRules, /email_verified == true/);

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

  assert.match(rootRules, /canReleaseTables\(\)/);
  assert.match(rootRules, /resource\.data\.status != 'occupied'/);
  assert.match(rootRules, /!\(request\.resource\.data\.status in \['free', 'available', 'cleaning'\]\)/);
  assert.match(rootRules, /allow update, delete: if false;/);
  assert.match(rootRules, /match \/\{document=\*\*\}\s*\{\s*allow read, write: if false;/);
});

test('Portals Supabase se sirf mehfooz raaste se judte hain, secret ya seedha client kabhi nahi', () => {
  // Ordering sach ke baad portal mein Supabase ka naam aana lazmi hai (chal
  // raha order wahi hai), lekin asal hifazat ye hai: portal file seedha
  // @supabase/supabase-js client na banaye aur server secret kabhi browser
  // code mein na aaye. Raasta sirf server API, realtime bridge aur mapper hai.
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
    assert.doesNotMatch(src, /@supabase\/supabase-js/, `${rel} seedha Supabase client import karta hai`);
    assert.doesNotMatch(src, /createClient\s*\(/, `${rel} seedha Supabase client banata hai`);
    assert.doesNotMatch(src, /SUPABASE_SECRET|SERVICE_ROLE/, `${rel} mein server secret ka naam hai`);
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
