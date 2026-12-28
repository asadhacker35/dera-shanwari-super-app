import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const ROOT = process.cwd();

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
