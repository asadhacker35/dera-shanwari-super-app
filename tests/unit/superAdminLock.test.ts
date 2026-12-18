import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import test from 'node:test';
import {
  isPrimaryOwnerEmail,
  isSuperAdminEmail,
  SUPER_ADMIN_EMAIL,
} from '../../src/firebase.ts';
import {getRoleCapabilities} from '../../src/lib/aiAgentEngine.ts';
import {
  canStaffManageOffers,
  getAuthorizedPortals,
  hasPortalAccess,
} from '../../src/lib/staffRoles.ts';
import type {AuthorizedStaffEmail} from '../../src/types.ts';

process.env.DERA_SERVER_IMPORT_ONLY = '1';

const ROOT_DIR = path.resolve(import.meta.dirname, '../..');

function makeStaffRecord(overrides: Partial<AuthorizedStaffEmail> = {}): AuthorizedStaffEmail {
  return {
    id: 'staff@gmail.com',
    email: 'staff@gmail.com',
    name: 'Test Staff',
    role: 'counter',
    roles: ['counter'],
    status: 'active',
    active: true,
    createdBy: SUPER_ADMIN_EMAIL,
    createdAt: '2026-12-18T00:00:00.000Z',
    updatedAt: '2026-12-18T00:00:00.000Z',
    ...overrides,
  };
}

test('Scenario A & B: Master Super Admin identity is strictly exclusive and normalized', () => {
  assert.equal(SUPER_ADMIN_EMAIL, 'derashanwarirestaurantfastfood@gmail.com');
  assert.equal(isSuperAdminEmail('derashanwarirestaurantfastfood@gmail.com'), true);
  assert.equal(isSuperAdminEmail('  DeRaShAnWaRiReStAuRaNtFaStFoOd@Gmail.com  '), true);

  // Misspelled variant and any other Google account are strictly rejected
  assert.equal(isSuperAdminEmail('derashanwariresturantfastfood@gmail.com'), false);
  assert.equal(isSuperAdminEmail('asadhacker35@gmail.com'), false);
  assert.equal(isSuperAdminEmail('manager@gmail.com'), false);
  assert.equal(isSuperAdminEmail(''), false);
  assert.equal(isSuperAdminEmail(null), false);
  assert.equal(isPrimaryOwnerEmail('derashanwariresturantfastfood@gmail.com'), false);
});

test('Scenario C, D, E: Client portal & AI capability isolation never grants Admin to Waiter, Counter, Rider, or Manager', () => {
  const manager = makeStaffRecord({email: 'manager@gmail.com', role: 'manager', roles: ['manager']});
  const accountant = makeStaffRecord({email: 'acct@gmail.com', role: 'accountant', roles: ['accountant']});
  const counter = makeStaffRecord({email: 'counter@gmail.com', role: 'counter', roles: ['counter']});
  const waiter = makeStaffRecord({email: 'waiter@gmail.com', role: 'waiter', roles: ['waiter']});
  const rider = makeStaffRecord({email: 'rider@gmail.com', role: 'rider', roles: ['rider']});
  const forgedOwnerDoc = makeStaffRecord({email: 'attacker@gmail.com', role: 'owner', roles: ['owner']});

  // Even if a Firestore document is forged with role='owner', non-Super-Admin isOwner=false NEVER opens Admin portal
  for (const record of [manager, accountant, counter, waiter, rider, forgedOwnerDoc]) {
    assert.equal(hasPortalAccess(record, 'admin', false), false);
    assert.equal(getAuthorizedPortals(record, false).includes('admin'), false);
  }

  // Waiter isolation
  assert.deepEqual(getAuthorizedPortals(waiter, false), ['waiter']);
  assert.equal(hasPortalAccess(waiter, 'counter', false), false);
  assert.equal(hasPortalAccess(waiter, 'rider', false), false);

  // Counter isolation
  assert.deepEqual(getAuthorizedPortals(counter, false), ['counter']);
  assert.equal(hasPortalAccess(counter, 'waiter', false), false);
  assert.equal(hasPortalAccess(counter, 'rider', false), false);

  // Rider isolation
  assert.deepEqual(getAuthorizedPortals(rider, false), ['rider']);
  assert.equal(hasPortalAccess(rider, 'counter', false), false);
  assert.equal(hasPortalAccess(rider, 'waiter', false), false);

  // Manager can operate Counter POS / Waiter / Rider if assigned, NEVER Admin or auto-offers
  assert.equal(canStaffManageOffers(manager, false), false);
  assert.equal(canStaffManageOffers(null, true), true);

  // AI capabilities: ONLY isOwner=true receives 'owner' & financial report visibility
  assert.equal(getRoleCapabilities('owner', true).canViewSalesAndReports, true);
  assert.equal(getRoleCapabilities('owner', true).role, 'owner');
  for (const nonOwnerRole of ['owner', 'manager', 'accountant', 'cashier', 'counter', 'waiter', 'kitchen'] as const) {
    const caps = getRoleCapabilities(nonOwnerRole, false);
    assert.equal(caps.canViewSalesAndReports, false, `${nonOwnerRole} must not view sales reports`);
    assert.equal(caps.canViewInventory, false, `${nonOwnerRole} must not view inventory`);
    assert.notEqual(caps.role, 'owner', `${nonOwnerRole} must not resolve to owner without isOwner=true`);
  }
});

test('Scenario A–H (Backend HTTP): Express API enforces ID token verification and Super Admin exclusivity', async () => {
  const {__setServerAuthTestHooks, app} = await import('../../server.ts');

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const baseUrl = `http://127.0.0.1:${address.port}`;

  const tokenPayloads: Record<
    string,
    {uid: string; email: string; email_verified: boolean; superAdmin?: boolean}
  > = {
    tok_super_admin: {
      uid: 'uid_owner_1',
      email: 'DeraShanwariRestaurantFastFood@gmail.com',
      email_verified: true,
      superAdmin: true,
    },
    tok_super_admin_revoked_claim: {
      uid: 'uid_owner_1',
      email: 'derashanwarirestaurantfastfood@gmail.com',
      email_verified: true,
      superAdmin: false,
    },
    tok_misspelled_owner: {
      uid: 'uid_fake_1',
      email: 'derashanwariresturantfastfood@gmail.com',
      email_verified: true,
      superAdmin: true,
    },
    tok_other_gmail: {
      uid: 'uid_other_1',
      email: 'randomuser@gmail.com',
      email_verified: true,
    },
    tok_counter: {
      uid: 'uid_counter_1',
      email: 'counter@gmail.com',
      email_verified: true,
    },
    tok_waiter: {
      uid: 'uid_waiter_1',
      email: 'waiter@gmail.com',
      email_verified: true,
    },
    tok_rider: {
      uid: 'uid_rider_1',
      email: 'rider@gmail.com',
      email_verified: true,
    },
    tok_manager_forged: {
      uid: 'uid_mgr_1',
      email: 'manager@gmail.com',
      email_verified: true,
      superAdmin: true,
    },
    tok_unverified: {
      uid: 'uid_unv_1',
      email: 'derashanwarirestaurantfastfood@gmail.com',
      email_verified: false,
      superAdmin: true,
    },
  };

  const staffDocs: Record<string, Record<string, unknown>> = {
    'authorizedEmails/counter@gmail.com': {active: true, status: 'active', role: 'counter'},
    'authorizedEmails/waiter@gmail.com': {active: true, status: 'active', role: 'waiter'},
    'authorizedEmails/rider@gmail.com': {active: true, status: 'active', role: 'rider'},
    'authorizedEmails/manager@gmail.com': {active: true, status: 'active', role: 'manager'},
  };

  __setServerAuthTestHooks({
    verifyIdToken: async (idToken: string) => {
      const found = tokenPayloads[idToken];
      if (!found) throw new Error('Invalid token');
      return found;
    },
    lookupDoc: async (collectionPath: string, docId: string) => {
      return staffDocs[`${collectionPath}/${docId}`] ?? null;
    },
  });

  try {
    // 1. Unauthenticated access rejected with 401
    const unauthRes = await fetch(`${baseUrl}/api/auth/verify-super-admin`);
    assert.equal(unauthRes.status, 401);

    // 2. Super Admin verified (case-normalized) -> 200 OK
    const ownerRes = await fetch(`${baseUrl}/api/auth/verify-super-admin`, {
      headers: {Authorization: 'Bearer tok_super_admin'},
    });
    assert.equal(ownerRes.status, 200);
    const ownerJson = (await ownerRes.json()) as {
      ok: boolean;
      isSuperAdmin: boolean;
      email: string;
      role: string;
    };
    assert.equal(ownerJson.ok, true);
    assert.equal(ownerJson.isSuperAdmin, true);
    assert.equal(ownerJson.email, SUPER_ADMIN_EMAIL);
    assert.equal(ownerJson.role, 'owner');

    // 3. Every non-Super-Admin account (including misspelled owner, spoofed superAdmin claim, counter, waiter, rider, unverified) -> 403
    for (const deniedToken of [
      'tok_super_admin_revoked_claim',
      'tok_misspelled_owner',
      'tok_other_gmail',
      'tok_counter',
      'tok_waiter',
      'tok_rider',
      'tok_manager_forged',
      'tok_unverified',
    ]) {
      const verifyRes = await fetch(`${baseUrl}/api/auth/verify-super-admin`, {
        headers: {Authorization: `Bearer ${deniedToken}`},
      });
      assert.equal(verifyRes.status, 403, `Expected 403 on verify-super-admin for ${deniedToken}`);

      const enrichRes = await fetch(`${baseUrl}/api/ai/enrich-menu-item`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${deniedToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({name: 'Chicken Karahi'}),
      });
      assert.equal(enrichRes.status, 403, `Expected 403 on enrich-menu-item for ${deniedToken}`);

      const catalogRes = await fetch(`${baseUrl}/api/source-catalog/refresh`, {
        headers: {Authorization: `Bearer ${deniedToken}`},
      });
      assert.equal(catalogRes.status, 403, `Expected 403 on source-catalog/refresh for ${deniedToken}`);
    }

    // 4. Rider blocked from AI Manager and Rider Push Dispatch
    const riderAiRes = await fetch(`${baseUrl}/api/ai/manager`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer tok_rider',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({prompt: 'Show today sales'}),
    });
    assert.equal(riderAiRes.status, 403);

    const waiterPushRes = await fetch(`${baseUrl}/api/notifications/rider-push`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer tok_waiter',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({eventId: 'e1', orderId: 'o1', riderId: 'r1'}),
    });
    assert.equal(waiterPushRes.status, 403);
  } finally {
    __setServerAuthTestHooks({verifyIdToken: null, lookupDoc: null});
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('Scenario F, G, H: Static security audit of Rules, Cloud Functions, LoginScreen, App & AdminDataContext', () => {
  const firestoreRules = fs.readFileSync(path.join(ROOT_DIR, 'firestore.rules'), 'utf8');
  const dbFirestoreRules = fs.readFileSync(path.join(ROOT_DIR, 'database/firestore.rules'), 'utf8');
  const storageRules = fs.readFileSync(path.join(ROOT_DIR, 'storage.rules'), 'utf8');
  const functionsTs = fs.readFileSync(path.join(ROOT_DIR, 'functions/src/index.ts'), 'utf8');
  const loginScreenTsx = fs.readFileSync(path.join(ROOT_DIR, 'src/components/LoginScreen.tsx'), 'utf8');
  const appTsx = fs.readFileSync(path.join(ROOT_DIR, 'src/App.tsx'), 'utf8');
  const contextTsx = fs.readFileSync(path.join(ROOT_DIR, 'src/context/AdminDataContext.tsx'), 'utf8');

  // Rules files are strictly identical and enforce isSuperAdmin()
  assert.equal(firestoreRules, dbFirestoreRules);
  assert.ok(firestoreRules.includes('function isSuperAdmin()'));
  assert.ok(firestoreRules.includes("(!('superAdmin' in request.auth.token) || request.auth.token.superAdmin == true)"));
  assert.equal(firestoreRules.includes("hasActiveEmailRole(['owner', 'manager'])"), false);
  assert.ok(storageRules.includes('function isSuperAdmin()'));
  assert.equal(storageRules.includes('hasAdminClaim()'), false);

  // Cloud Functions lock setStaffAccess + syncSuperAdminClaim to exact Super Admin
  assert.ok(functionsTs.includes('function isVerifiedSuperAdminCaller('));
  assert.ok(functionsTs.includes('export const syncSuperAdminClaim'));
  assert.ok(functionsTs.includes('superAdmin: isSuperAdminClaim'));
  assert.ok(functionsTs.includes('Only the Master Super Admin account may hold the owner role.'));

  // Frontend LoginScreen & App block direct /admin access without Super Admin and have no offline bypass
  assert.equal(loginScreenTsx.includes('Open Offline Local POS Mode'), false);
  assert.ok(loginScreenTsx.includes('data-testid="admin-access-denied"'));
  assert.equal(appTsx.includes('if (isCounterStaff && !isAuthorizedAdmin)'), false);
  assert.ok(appTsx.includes('if (!isOwner || !isAuthorizedAdmin)'));

  // AdminDataContext has no offline/localStorage Admin bypass and guards Admin actions with isOwner
  assert.equal(contextTsx.includes('isOfflinePosMode ||'), false);
  assert.ok(contextTsx.includes('const isAuthorizedAdmin = isOwner;'));
});
