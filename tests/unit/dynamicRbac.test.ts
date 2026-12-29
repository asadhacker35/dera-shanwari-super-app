import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import test from 'node:test';
import {
  buildDefaultPermissionsForRoles,
  hasStaffPermission,
  resolveEffectivePermissions,
} from '../../src/lib/staffRoles';
import {SUPER_ADMIN_EMAIL} from '../../src/firebase';
import type {AuthorizedStaffEmail} from '../../src/types';

process.env.DERA_SERVER_IMPORT_ONLY = '1';
const serverModPromise = import('../../server.ts');

function readText(relPath: string): string {
  return fs.readFileSync(path.resolve(relPath), 'utf8');
}

function makeStaffRecord(overrides: Partial<AuthorizedStaffEmail> = {}): AuthorizedStaffEmail {
  return {
    id: 'counter.staff@gmail.com',
    email: 'counter.staff@gmail.com',
    name: 'Counter Staff',
    role: 'counter',
    roles: ['counter'],
    status: 'active',
    active: true,
    uid: 'uid_counter_01',
    createdBy: SUPER_ADMIN_EMAIL,
    createdAt: '2026-12-19T08:00:00.000Z',
    updatedAt: '2026-12-19T08:00:00.000Z',
    ...overrides,
  };
}

test('All apps share identical Firebase projectId and named Firestore database ID', () => {
  const rootConfig = JSON.parse(readText('firebase-applet-config.json')) as {
    projectId: string;
    firestoreDatabaseId: string;
  };
  assert.equal(rootConfig.projectId, 'gen-lang-client-0720723059');
  assert.equal(
    rootConfig.firestoreDatabaseId,
    'ai-studio-android-derashan-98dceec4-93fc-4e01-84ca-3f9b56493693',
  );

  const firebaseTs = readText('src/firebase.ts');
  assert.match(firebaseTs, /firebase-applet-config\.json/);
  assert.equal(fs.existsSync(path.resolve('Dera-Shanwari')), false);
  assert.equal(fs.existsSync(path.resolve('functions')), false);
});

test('Dynamic RBAC permissions: Counter defaults, explicit denials, UID binding, and instant revocation', () => {
  const counterPerms = buildDefaultPermissionsForRoles(['counter']);
  assert.equal(counterPerms.readOrders, true);
  assert.equal(counterPerms.acceptOrders, true);
  assert.equal(counterPerms.updateOrderStatus, true);
  assert.equal(counterPerms.updateOrderInfo, true);
  assert.equal(counterPerms.managePos, true);
  assert.equal(counterPerms.manageTables, true);
  assert.equal(counterPerms.assignRiders, true);
  assert.equal(counterPerms.confirmCod, true);
  assert.equal(counterPerms.viewReports, false);

  const activeCounter = makeStaffRecord();
  assert.equal(hasStaffPermission(activeCounter, 'readOrders', false, 'uid_counter_01'), true);
  assert.equal(hasStaffPermission(activeCounter, 'acceptOrders', false, 'uid_counter_01'), true);
  assert.equal(hasStaffPermission(activeCounter, 'viewReports', false, 'uid_counter_01'), false);

  // UID mismatch must deny immediately even if email matches
  assert.equal(hasStaffPermission(activeCounter, 'readOrders', false, 'uid_attacker_99'), false);

  // Granular override deny must block even for active Counter role
  const restrictedCounter = makeStaffRecord({
    permissions: {readOrders: true, acceptOrders: false, updateOrderStatus: false},
  });
  assert.equal(hasStaffPermission(restrictedCounter, 'readOrders', false, 'uid_counter_01'), true);
  assert.equal(hasStaffPermission(restrictedCounter, 'acceptOrders', false, 'uid_counter_01'), false);
  assert.equal(hasStaffPermission(restrictedCounter, 'updateOrderStatus', false, 'uid_counter_01'), false);

  // Suspension / revocation immediately clears all effective permissions
  const revoked = makeStaffRecord({status: 'revoked', active: false});
  const revokedPerms = resolveEffectivePermissions(revoked, false);
  assert.equal(Object.values(revokedPerms).every((v) => v === false), true);
  assert.equal(hasStaffPermission(revoked, 'readOrders', false, 'uid_counter_01'), false);

  const suspended = makeStaffRecord({status: 'suspended', active: false});
  assert.equal(hasStaffPermission(suspended, 'acceptOrders', false, 'uid_counter_01'), false);

  // Super Admin always allowed
  assert.equal(hasStaffPermission(null, 'viewReports', true), true);
});

test('Firestore Rules enforce strict Firebase-only read-only public allowlist', () => {
  const rules = readText('firestore.rules');
  assert.equal(fs.existsSync(path.resolve('database/firestore.rules')), false);

  // Only the single Super Admin owner email is hardcoded in rules
  const hardcodedEmails = Array.from(
    new Set(rules.match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi) || []),
  );
  assert.deepEqual(hardcodedEmails, [SUPER_ADMIN_EMAIL]);

  // No open write rules and ONLY explicitly allowlisted read-only public catalog/tracking/review reads
  assert.equal(/allow\s+(write|create|update|delete)\s*:\s*if\s+true\b/.test(rules), false);
  const publicTrueMatches: string[] = [];
  const ruleLines = rules.split('\n');
  let currentMatch = '';
  for (const line of ruleLines) {
    const matchHeader = line.match(/^\s*match\s+\/(\S+)\s*\{/);
    if (matchHeader) currentMatch = matchHeader[1];
    if (/allow\s+[a-z,\s]+:\s*if\s+true\b/.test(line)) {
      publicTrueMatches.push(`${currentMatch} :: ${line.trim()}`);
    }
  }
  assert.deepEqual(publicTrueMatches, [
    'test/connection :: allow get: if true;',
    'publicSettings/{docId} :: allow get, list: if true;',
    'menuCategories/{categoryId} :: allow get, list: if true;',
    'menuItems/{itemId} :: allow get, list: if true;',
    'floors/{floorId} :: allow get, list: if true;',
    'publicOrderTracking/{orderId} :: allow get: if true;',
    'orderReviews/{reviewId} :: allow get, list: if true;',
  ]);
  // Fix Team B/E sakhti: tables public get khula nahi raha. Reservation
  // naam/phone wala table doc public ko bilkul nahi milega, list staff-only
  // hai aur private reservation subdoc bhi staff-only hai. Ye bandish
  // dheeli karna test fail karega.
  const tablesStart = rules.indexOf('match /tables/{tableId}');
  const tablesEnd = rules.indexOf('match /orders/{orderId}', tablesStart);
  assert.ok(tablesStart >= 0 && tablesEnd > tablesStart);
  const tablesBlock = rules.slice(tablesStart, tablesEnd);
  assert.equal(/allow get: if true;/.test(tablesBlock), false);
  assert.equal(/allow list: if true;/.test(tablesBlock), false);
  assert.match(tablesBlock, /function tableHasPrivateReservation\(data\)/);
  assert.match(tablesBlock, /'guestName' in data\.reservedFor/);
  assert.match(tablesBlock, /'phone' in data\.reservedFor/);
  assert.match(
    tablesBlock,
    /allow get: if isAdmin\(\) \|\| isCounter\(\) \|\| isWaiter\(\)\s*\|\| !tableHasPrivateReservation\(resource\.data\);/,
  );
  assert.match(tablesBlock, /allow list: if isAdmin\(\) \|\| isCounter\(\) \|\| isWaiter\(\);/);
  assert.match(tablesBlock, /match \/private\/\{privateId\} \{/);
  assert.match(
    tablesBlock,
    /allow get, list: if isAdmin\(\) \|\| isCounter\(\) \|\| isWaiter\(\);/,
  );
  assert.match(
    tablesBlock,
    /allow create, update, delete: if isAdmin\(\) \|\| isCounter\(\);/,
  );
  assert.equal(rules.includes('match /orders/{orderId}'), true);
  assert.equal(rules.includes('match /authorizedEmails/{emailId}'), true);
});


test('Active web app enforces schema compliance, UID checks, and live revocation listeners', () => {
  const staffView = readText('src/components/StaffAccessView.tsx');
  assert.match(staffView, /permissions/);
  const ctx = readText('src/context/AdminDataContext.tsx');
  assert.match(ctx, /onSnapshot\(/);
  assert.match(ctx, /hasStaffPermission\(/);
});

test('POST /api/admin/staff/resolve-uid enforces Super Admin lock and resolves Auth UID gracefully', async () => {
  const {app, __resetServerAuthTestHooks, __setServerAuthTestHooks} = await serverModPromise;
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  __setServerAuthTestHooks({
    verifyToken: async (token) => {
      if (token === 'owner-token') {
        return {uid: 'uid_owner', email: SUPER_ADMIN_EMAIL, email_verified: true, superAdmin: true};
      }
      if (token === 'counter-token') {
        return {uid: 'uid_counter', email: 'counter@gmail.com', email_verified: true};
      }
      return null;
    },
    lookupDoc: async (col, id) => {
      if (col === 'authorizedEmails' && id === 'counter@gmail.com') {
        return {email: 'counter@gmail.com', role: 'counter', status: 'active', active: true};
      }
      return null;
    },
    resolveUserByEmail: async (email) => {
      if (email === 'new.counter@gmail.com') {
        return {
          uid: 'uid_resolved_42',
          email,
          displayName: 'Ali Counter',
          emailVerified: true,
        };
      }
      return null;
    },
  });

  try {
    // 1. Unauthenticated rejected
    const r401 = await fetch(`${baseUrl}/api/admin/staff/resolve-uid`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({email: 'new.counter@gmail.com'}),
    });
    assert.equal(r401.status, 401);

    // 2. Active Counter staff rejected (must be Super Admin ONLY)
    const r403 = await fetch(`${baseUrl}/api/admin/staff/resolve-uid`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer counter-token',
      },
      body: JSON.stringify({email: 'new.counter@gmail.com'}),
    });
    assert.equal(r403.status, 403);

    // 3. Invalid email rejected
    const r400 = await fetch(`${baseUrl}/api/admin/staff/resolve-uid`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer owner-token',
      },
      body: JSON.stringify({email: 'not-an-email'}),
    });
    assert.equal(r400.status, 400);

    // 4. Super Admin resolves existing Firebase Auth UID
    const rFound = await fetch(`${baseUrl}/api/admin/staff/resolve-uid`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer owner-token',
      },
      body: JSON.stringify({email: 'New.Counter@gmail.com'}),
    });
    assert.equal(rFound.status, 200);
    const foundJson = (await rFound.json()) as {ok: boolean; found: boolean; uid: string; email: string};
    assert.equal(foundJson.ok, true);
    assert.equal(foundJson.found, true);
    assert.equal(foundJson.uid, 'uid_resolved_42');
    assert.equal(foundJson.email, 'new.counter@gmail.com');

    // 5. Super Admin gracefully gets found: false when user hasn't signed in yet
    const rMissing = await fetch(`${baseUrl}/api/admin/staff/resolve-uid`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer owner-token',
      },
      body: JSON.stringify({email: 'brand.new@gmail.com'}),
    });
    assert.equal(rMissing.status, 200);
    const missingJson = (await rMissing.json()) as {ok: boolean; found: boolean; reason: string};
    assert.equal(missingJson.ok, true);
    assert.equal(missingJson.found, false);
  } finally {
    __resetServerAuthTestHooks();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('Counter online-order accept fixes: Firebase-only rules, React context/UI, and concise README', () => {
  const rules = readText('firestore.rules');
  assert.equal(rules.includes('match /orders/{orderId}'), true);
  assert.match(rules, /allow read, write: if false;/);

  // React AdminDataContext requires emailVerified, clears workspace cache on logout/revocation, syncs permissions
  const ctx = readText('src/context/AdminDataContext.tsx');
  assert.match(ctx, /clearWorkspaceSnapshot\(\)/);
  assert.match(ctx, /user\s*&&\s*user\.emailVerified\s*&&\s*\(\(currentAuthRecord && hasPortalAccess\(currentAuthRecord, 'counter', false\)\)/);
  assert.match(ctx, /hasStaffPermission\(/);

  // StaffAccessView recomputes granularPerms on role toggle (both add and remove)
  const staffView = readText('src/components/StaffAccessView.tsx');
  assert.match(staffView, /const next = prev\.filter\([\s\S]*?setGranularPerms\(\s*buildDefaultPermissionsForRoles\(next/);

  // Concise root README exists and documents setup & deploy
  const rootReadme = readText('README.md');
  assert.match(rootReadme, /Firebase/i);
  assert.match(rootReadme, /npm run build/);
});

