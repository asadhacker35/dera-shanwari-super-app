import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import test from 'node:test';
import type {AddressInfo} from 'node:net';
import {
  isSuperAdminEmail,
  PRIMARY_OWNER_EMAIL,
  SUPER_ADMIN_EMAIL,
} from '../../src/firebase.ts';
import {getAuthorizedPortals, hasPortalAccess} from '../../src/lib/staffRoles.ts';
import {getRoleCapabilities} from '../../src/lib/aiAgentEngine.ts';
import type {AuthorizedStaffEmail} from '../../src/types.ts';

process.env.DERA_SERVER_IMPORT_ONLY = '1';

const serverModPromise = import('../../server.ts');

const ROOT_DIR = path.resolve(import.meta.dirname, '../..');

function makeStaff(overrides: Partial<AuthorizedStaffEmail> = {}): AuthorizedStaffEmail {
  return {
    id: 'staff@example.com',
    email: 'staff@example.com',
    name: 'Test Staff',
    role: 'counter',
    status: 'active',
    active: true,
    createdBy: SUPER_ADMIN_EMAIL,
    createdAt: '2026-12-18T00:00:00.000Z',
    updatedAt: '2026-12-18T00:00:00.000Z',
    ...overrides,
  };
}

async function withTestServer<T>(fn: (baseUrl: string) => Promise<T>): Promise<T> {
  const {app} = await serverModPromise;
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const {port} = server.address() as AddressInfo;
  try {
    return await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve())),
    );
  }
}

test('Super Admin Lock: exclusive identity normalization and misspelling rejection', () => {
  assert.equal(SUPER_ADMIN_EMAIL, 'derashanwariresturantfastfood@gmail.com');
  assert.equal(PRIMARY_OWNER_EMAIL, SUPER_ADMIN_EMAIL);

  assert.equal(isSuperAdminEmail('derashanwariresturantfastfood@gmail.com'), true);
  assert.equal(isSuperAdminEmail('  DeRaShAnWaRiReStUrAnTfAsTfOoD@Gmail.Com  '), true);

  assert.equal(isSuperAdminEmail('derashanwarirestaurantfastfood@gmail.com'), false);
  assert.equal(isSuperAdminEmail('asadhacker35@gmail.com'), false);
  assert.equal(isSuperAdminEmail('manager@gmail.com'), false);
  assert.equal(isSuperAdminEmail(''), false);
  assert.equal(isSuperAdminEmail(undefined), false);
});

test('Super Admin Lock: Admin Portal access is exclusively granted to Super Admin owner flag', () => {
  const spoofedOwner = makeStaff({
    id: 'attacker@gmail.com',
    email: 'attacker@gmail.com',
    role: 'owner',
    roles: ['owner', 'manager', 'accountant', 'counter'],
  });
  const activeManager = makeStaff({
    id: 'mgr@gmail.com',
    email: 'mgr@gmail.com',
    role: 'manager',
    roles: ['manager', 'counter', 'waiter', 'rider'],
  });
  const activeAccountant = makeStaff({
    id: 'acc@gmail.com',
    email: 'acc@gmail.com',
    role: 'accountant',
    roles: ['accountant'],
  });

  // Even with spoofed 'owner' / 'manager' / 'accountant' roles, non-Super-Admin is denied Admin portal
  assert.equal(hasPortalAccess(spoofedOwner, 'admin', false), false);
  assert.equal(hasPortalAccess(activeManager, 'admin', false), false);
  assert.equal(hasPortalAccess(activeAccountant, 'admin', false), false);
  assert.equal(getAuthorizedPortals(spoofedOwner, false).includes('admin'), false);
  assert.equal(getAuthorizedPortals(activeManager, false).includes('admin'), false);
  assert.equal(getAuthorizedPortals(activeAccountant, false).includes('admin'), false);

  // Operational portals remain accessible according to active non-admin roles
  assert.equal(hasPortalAccess(activeManager, 'counter', false), true);
  assert.equal(hasPortalAccess(activeManager, 'waiter', false), true);
  assert.equal(hasPortalAccess(activeManager, 'rider', false), true);

  // Master Super Admin holds full portal access
  assert.equal(hasPortalAccess(null, 'admin', true), true);
  assert.deepEqual(getAuthorizedPortals(null, true), ['admin', 'counter', 'waiter', 'rider']);
});

test('Super Admin Lock: AI Agent capabilities clamp spoofed owner & lock financial reports to Super Admin', () => {
  const ownerCaps = getRoleCapabilities('owner', true);
  assert.equal(ownerCaps.role, 'owner');
  assert.equal(ownerCaps.canViewSalesAndReports, true);

  const spoofedOwnerCaps = getRoleCapabilities('owner', false);
  assert.equal(spoofedOwnerCaps.role, 'cashier');
  assert.equal(spoofedOwnerCaps.canViewSalesAndReports, false);

  const managerCaps = getRoleCapabilities('manager', false);
  assert.equal(managerCaps.role, 'manager');
  assert.equal(managerCaps.canViewSalesAndReports, false);

  const accountantCaps = getRoleCapabilities('accountant', false);
  assert.equal(accountantCaps.role, 'accountant');
  assert.equal(accountantCaps.canViewSalesAndReports, false);

  const cashierCaps = getRoleCapabilities('cashier', false);
  assert.equal(cashierCaps.role, 'cashier');
  assert.equal(cashierCaps.canViewSalesAndReports, false);
});

test('Server Auth & Routes: /api/auth/verify-super-admin, admin routes & financial stripping enforce Super Admin lock', async () => {
  const {__setServerAuthTestHooks, __resetServerAuthTestHooks} = await serverModPromise;

  try {
    await withTestServer(async (baseUrl) => {
      // 1. Unauthenticated request -> 401
      const unauth = await fetch(`${baseUrl}/api/auth/verify-super-admin`);
      assert.equal(unauth.status, 401);

      // 2. Active Manager Gmail (non-Super-Admin) -> 403 on Super Admin routes
      __setServerAuthTestHooks({
        verifyToken: async () => ({
          uid: 'uid_mgr',
          email: 'manager@gmail.com',
          email_verified: true,
        }),
        lookupDoc: async (col, id) => {
          if (col === 'authorizedEmails' && id === 'manager@gmail.com') {
            // Even if Firestore record was tampered to include 'owner', backend strips escalation
            return {role: 'owner', roles: ['owner', 'manager'], status: 'active', active: true};
          }
          return null;
        },
      });

      const mgrVerify = await fetch(`${baseUrl}/api/auth/verify-super-admin`, {
        headers: {Authorization: 'Bearer tok-mgr'},
      });
      assert.equal(mgrVerify.status, 403);

      const mgrCatalog = await fetch(`${baseUrl}/api/source-catalog/refresh`, {
        headers: {Authorization: 'Bearer tok-mgr'},
      });
      assert.equal(mgrCatalog.status, 403);

      const mgrEnrich = await fetch(`${baseUrl}/api/ai/enrich-menu-item`, {
        method: 'POST',
        headers: {Authorization: 'Bearer tok-mgr', 'Content-Type': 'application/json'},
        body: JSON.stringify({name: 'Chicken Karahi'}),
      });
      assert.equal(mgrEnrich.status, 403);

      // 3. Misspelled Owner Gmail -> 403
      __setServerAuthTestHooks({
        verifyToken: async () => ({
          uid: 'uid_typo',
          email: 'derashanwarirestaurantfastfood@gmail.com',
          email_verified: true,
        }),
        lookupDoc: async () => null,
      });
      const typoVerify = await fetch(`${baseUrl}/api/auth/verify-super-admin`, {
        headers: {Authorization: 'Bearer tok-typo'},
      });
      assert.equal(typoVerify.status, 403);

      // 4. Master Super Admin with superAdmin claim explicitly false -> 403
      __setServerAuthTestHooks({
        verifyToken: async () => ({
          uid: 'uid_owner_revoked',
          email: SUPER_ADMIN_EMAIL,
          email_verified: true,
          superAdmin: false,
        }),
        lookupDoc: async () => null,
      });
      const revokedOwnerVerify = await fetch(`${baseUrl}/api/auth/verify-super-admin`, {
        headers: {Authorization: 'Bearer tok-revoked'},
      });
      assert.equal(revokedOwnerVerify.status, 403);

      // 5. Verified Master Super Admin -> 200 OK
      __setServerAuthTestHooks({
        verifyToken: async () => ({
          uid: 'uid_super_admin',
          email: '  DeRaShAnWaRiReStUrAnTfAsTfOoD@gmail.com  ',
          email_verified: true,
          superAdmin: true,
        }),
        lookupDoc: async () => null,
      });
      const ownerVerify = await fetch(`${baseUrl}/api/auth/verify-super-admin`, {
        headers: {Authorization: 'Bearer tok-owner'},
      });
      assert.equal(ownerVerify.status, 200);
      const ownerJson = (await ownerVerify.json()) as {ok: boolean; superAdmin: boolean; email: string; role: string};
      assert.equal(ownerJson.ok, true);
      assert.equal(ownerJson.superAdmin, true);
      assert.equal(ownerJson.email, SUPER_ADMIN_EMAIL);
      assert.equal(ownerJson.role, 'owner');

      // 6. AI Manager: Rider is blocked (403); Manager has financials stripped & get_sales_report overridden
      __setServerAuthTestHooks({
        verifyToken: async () => ({
          uid: 'uid_rider',
          email: 'rider@gmail.com',
          email_verified: true,
        }),
        lookupDoc: async (col, id) =>
          col === 'authorizedEmails' && id === 'rider@gmail.com'
            ? {role: 'rider', roles: ['rider'], status: 'active', active: true}
            : null,
      });
      const riderAiResp = await fetch(`${baseUrl}/api/ai/manager`, {
        method: 'POST',
        headers: {Authorization: 'Bearer tok-rider', 'Content-Type': 'application/json'},
        body: JSON.stringify({prompt: 'Show today sales'}),
      });
      assert.equal(riderAiResp.status, 403);

      let capturedPrompt = '';
      __setServerAuthTestHooks({
        verifyToken: async () => ({
          uid: 'uid_mgr',
          email: 'manager@gmail.com',
          email_verified: true,
        }),
        lookupDoc: async (col, id) =>
          col === 'authorizedEmails' && id === 'manager@gmail.com'
            ? {role: 'manager', roles: ['manager'], status: 'active', active: true}
            : null,
        aiGenerator: async (prompt) => {
          capturedPrompt = prompt;
          return JSON.stringify({
            reply: 'Total sales Rs 99999',
            action: {type: 'get_sales_report', dateRange: 'today'},
          });
        },
      });
      const mgrAiResp = await fetch(`${baseUrl}/api/ai/manager`, {
        method: 'POST',
        headers: {Authorization: 'Bearer tok-mgr', 'Content-Type': 'application/json'},
        body: JSON.stringify({
          prompt: 'Give me today profit and sales report',
          restaurantContext: {
            totals: {
              activeTables: 4,
              todayNetSalesPkr: 99999,
              todayProfitPkr: 55000,
              todayExpensesPkr: 12000,
            },
            departmentSales: {fastFood: 50000},
            weeklySummary: {revenue: 300000},
            expenses: [{title: 'Meat', amountPkr: 12000}],
            cashSessions: [{openingBalancePkr: 5000}],
          },
        }),
      });
      assert.equal(mgrAiResp.status, 200);
      assert.equal(capturedPrompt.includes('99999'), false);
      assert.equal(capturedPrompt.includes('departmentSales'), false);
      assert.equal(capturedPrompt.includes('weeklySummary'), false);
      assert.equal(capturedPrompt.includes('todayProfitPkr'), false);
      const mgrAiJson = (await mgrAiResp.json()) as {
        action: {type: string};
        isOwner: boolean;
        verifiedRole: string;
      };
      assert.equal(mgrAiJson.isOwner, false);
      assert.equal(mgrAiJson.verifiedRole, 'manager');
      assert.equal(mgrAiJson.action.type, 'none');
    });
  } finally {
    __resetServerAuthTestHooks();
  }
});

test('Static Security Invariants: rules, functions, frontend bypass removal, and spelling audit', () => {
  const filesToCheck = [
    'firestore.rules',
    'database/firestore.rules',
    'storage.rules',
    'functions/src/index.ts',
    'server.ts',
    'src/firebase.ts',
    'src/context/AdminDataContext.tsx',
    'src/components/LoginScreen.tsx',
    'src/App.tsx',
  ];

  for (const rel of filesToCheck) {
    const content = fs.readFileSync(path.join(ROOT_DIR, rel), 'utf8');
    assert.equal(
      content.includes('derashanwarirestaurantfastfood'),
      false,
      `Alternate owner email found in ${rel}`,
    );
  }

  const rootRules = fs.readFileSync(path.join(ROOT_DIR, 'firestore.rules'), 'utf8');
  const dbRules = fs.readFileSync(path.join(ROOT_DIR, 'database/firestore.rules'), 'utf8');
  const storageRules = fs.readFileSync(path.join(ROOT_DIR, 'storage.rules'), 'utf8');
  const functionsTs = fs.readFileSync(path.join(ROOT_DIR, 'functions/src/index.ts'), 'utf8');
  const loginTsx = fs.readFileSync(path.join(ROOT_DIR, 'src/components/LoginScreen.tsx'), 'utf8');
  const appTsx = fs.readFileSync(path.join(ROOT_DIR, 'src/App.tsx'), 'utf8');

  // Rules: minimal hybrid Firestore rules strictly lock writes to Owner / menuManagers
  assert.ok(rootRules.includes('function isOwner()'));
  assert.ok(dbRules.includes('function isOwner()'));
  assert.equal(rootRules, dbRules);
  assert.ok(/function hasAdminClaim\(\)\s*\{\s*return isSuperAdmin\(\);\s*\}/.test(storageRules));

  // Cloud Functions: superAdmin custom claim & syncSuperAdminClaim exported
  assert.ok(functionsTs.includes('isVerifiedSuperAdminCaller'));
  assert.ok(functionsTs.includes('export const syncSuperAdminClaim'));
  assert.ok(functionsTs.includes('superAdmin: isTargetOwner && active'));

  // Frontend: offline POS bypass button and Admin->Counter redirect removed
  assert.equal(loginTsx.includes('Open Offline Local POS Mode'), false);
  assert.ok(loginTsx.includes('data-testid="admin-access-denied"'));
  assert.equal(appTsx.includes('if (isCounterStaff && !isAuthorizedAdmin) return <CounterApp />'), false);
});
