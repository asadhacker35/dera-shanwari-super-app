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

  for (const portal of ['customer', 'admin', 'counter', 'waiter', 'rider']) {
    const firebaseJs = readText(`Dera-Shanwari/${portal}/js/firebase.js`);
    assert.match(firebaseJs, new RegExp(rootConfig.projectId), `${portal} projectId mismatch`);
    assert.match(
      firebaseJs,
      new RegExp(rootConfig.firestoreDatabaseId),
      `${portal} firestoreDatabaseId mismatch`,
    );
  }

  const functionsCode = readText('functions/src/index.ts');
  assert.match(functionsCode, new RegExp(rootConfig.firestoreDatabaseId));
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

test('Firestore Rules enforce dynamic UID-bound RBAC without hardcoded staff emails or stale mirror bypasses', () => {
  const rules = readText('firestore.rules');
  const dbRules = readText('database/firestore.rules');
  const dsRules = readText('Dera-Shanwari/firebase/firestore.rules');
  assert.equal(rules, dbRules, 'database/firestore.rules drifted from root');
  assert.equal(rules, dsRules, 'Dera-Shanwari/firebase/firestore.rules drifted from root');

  // Only the single Super Admin owner email is hardcoded in rules
  const hardcodedEmails = Array.from(
    new Set(rules.match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi) || []),
  );
  assert.deepEqual(hardcodedEmails, [SUPER_ADMIN_EMAIL]);

  // No open write rules and ONLY explicitly allowlisted public catalog/settings reads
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
    'publicSettings/{settingId} :: allow get, list: if true;',
    'menuCategories/{categoryId} :: allow get, list: if true;',
    'menuItems/{itemId} :: allow get, list: if true;',
    'reviews/{reviewId} :: allow get, list: if true;',
  ]);

  // UID binding + granular permissions + instant revocation across mirrors
  assert.match(rules, /function hasBoundUidMatch\(docData\)/);
  assert.match(rules, /function hasGranularPermission\(docData, permKey\)/);
  assert.match(rules, /function isCounterActionAllowed\(permKey\)/);
  assert.match(rules, /function isApprovedRider\(\)\s*\{\s*return isVerifiedUser\(\) && !isEmailRevoked\(\)/);
  assert.match(rules, /function isApprovedWaiter\(\)\s*\{\s*return isVerifiedUser\(\) && !isEmailRevoked\(\)/);
  assert.match(rules, /incoming\(\)\.get\('permissions', \{\}\) == existing\(\)\.get\('permissions', \{\}\)/);
  assert.match(rules, /isCounterActionAllowed\('readOrders'\)/);
  assert.match(rules, /isCounterActionAllowed\('acceptOrders'\)/);
  assert.match(rules, /isCounterActionAllowed\('updateOrderStatus'\)/);
  assert.match(rules, /isCounterActionAllowed\('assignRiders'\)/);
  assert.match(rules, /isCounterActionAllowed\('confirmCod'\)/);
});

test('Standalone apps enforce schema compliance (createdBy), UID check, and live revocation listeners', () => {
  const adminStaffJs = readText('Dera-Shanwari/admin/js/staff.js');
  assert.match(adminStaffJs, /createdBy:/);
  assert.doesNotMatch(adminStaffJs, /grantedBy:/);
  assert.match(adminStaffJs, /permissions:/);

  for (const portal of ['counter', 'waiter', 'rider']) {
    const authJs = readText(`Dera-Shanwari/${portal}/js/auth.js`);
    const appJs = readText(`Dera-Shanwari/${portal}/js/app.js`);
    assert.match(authJs, /data\.status !== 'active'/, `${portal} must check status === active`);
    assert.match(authJs, /data\.uid !== user\.uid/, `${portal} must enforce UID match`);
    assert.match(authJs, /onSnapshot\(/, `${portal} must subscribe live for revocation`);
    assert.match(appJs, /permUnsub =/, `${portal} app must manage live permission watcher`);
  }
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

test('Counter online-order accept fixes: rules, React context/UI, standalone publicOrderTracking, and README', () => {
  const rules = readText('firestore.rules');
  // 1. pending -> accepted/preparing gated cleanly by acceptOrders
  assert.match(
    rules,
    /existing\(\)\.status == 'pending' && incoming\(\)\.status in \['accepted', 'preparing'\]\)\s*\?\s*isCounterActionAllowed\('acceptOrders'\)/,
  );
  // 2. admins/{uid} fallback strictly guarded by !hasEmailAuthDoc()
  assert.match(rules, /function hasEmailAuthDoc\(\)/);
  assert.match(rules, /!hasEmailAuthDoc\(\) && hasAdminRole/);
  // 3. legacy orderRevision: 0 allowed & staffNotifications 'order_ready' allowed
  assert.match(rules, /isNullableNumber\(data\.get\('orderRevision', null\), 0, 1000\)/);
  assert.match(rules, /'order_ready'/);

  // 4. Standalone Counter JS files write valid publicOrderTracking payloads (id, paymentMethod, paymentStatus, totalPkr; never orderId)
  for (const file of ['orders.js', 'pos.js', 'tables.js', 'riders.js']) {
    const src = readText(`Dera-Shanwari/counter/js/${file}`);
    assert.match(src, /publicOrderTracking/, `${file} should sync publicOrderTracking`);
    assert.doesNotMatch(src, /orderId\s*:/, `${file} must not write forbidden orderId field to publicOrderTracking`);
    assert.match(src, /paymentMethod\s*[:,]/, `${file} must include paymentMethod in publicOrderTracking`);
    assert.match(src, /paymentStatus\s*:/, `${file} must include paymentStatus in publicOrderTracking`);
    assert.match(src, /totalPkr\s*:/, `${file} must include totalPkr in publicOrderTracking`);
  }

  // 5. React AdminDataContext requires emailVerified, clears workspace cache on logout/revocation, syncs permissions to admins/{uid}
  const ctx = readText('src/context/AdminDataContext.tsx');
  assert.match(ctx, /clearWorkspaceSnapshot\(\)/);
  assert.match(ctx, /user\s*&&\s*user\.emailVerified\s*&&\s*\(\(currentAuthRecord && hasPortalAccess\(currentAuthRecord, 'counter', false\)\)/);
  assert.match(ctx, /hasStaffPermission\(/);

  // 6. StaffAccessView recomputes granularPerms on role toggle (both add and remove)
  const staffView = readText('src/components/StaffAccessView.tsx');
  assert.match(staffView, /const next = prev\.filter\([\s\S]*?setGranularPerms\(\s*buildDefaultPermissionsForRoles\(next/);

  // 7. Comprehensive README exists in root and Dera-Shanwari/documentation and stays identical
  const rootReadme = readText('DERA_SHANWARI_ACCESS_AND_WORKFLOW_README.md');
  const docsReadme = readText('Dera-Shanwari/documentation/ACCESS_AND_WORKFLOW_README.md');
  assert.equal(rootReadme, docsReadme, 'README copies must remain identical');
  assert.ok(rootReadme.length > 5000, 'README should contain full access matrix and workflows');
});

