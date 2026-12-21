import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type {AddressInfo} from 'node:net';

process.env.DERA_SERVER_IMPORT_ONLY = '1';

import {app, __setServerAuthTestHooks, __resetServerAuthTestHooks} from '../../server';
import {PRIMARY_OWNER_EMAIL} from '../../server/staffAccessAuth';
import {sanitizeStaffErrorMessage} from '../../src/lib/staffErrorMessages';

type StaffDbRow = Record<string, unknown> & {
  id: string;
  email: string;
  user_id: string | null;
};

/**
 * Stateful in-memory Supabase service_role simulator mirroring public.staff_access,
 * public.riders, and public.permission_audit_logs.
 * Reflects observed live Supabase state:
 *   - Owner derashanwariresturantfastfood@gmail.com exists with user_id = NULL
 *   - public.profiles has zero records
 */
function createStatefulSupabaseAdminStub(initialStaff: StaffDbRow[]) {
  const staffRows: StaffDbRow[] = initialStaff.map((r) => ({...r}));
  const auditLogs: Record<string, unknown>[] = [];
  const ridersRows: Record<string, unknown>[] = [];

  const buildTableQuery = (table: string) => {
    let op: 'select' | 'insert' | 'update' | 'upsert' | 'delete' = 'select';
    let payload: Record<string, unknown> | null = null;
    const filters: Array<(row: Record<string, unknown>) => boolean> = [];
    let orderCol: string | null = null;
    let orderAsc = true;

    const getStore = (): Record<string, unknown>[] => {
      if (table === 'staff_access') return staffRows;
      if (table === 'permission_audit_logs') return auditLogs;
      if (table === 'riders') return ridersRows;
      return [];
    };

    const run = async (expectSingle: 'none' | 'maybe' | 'single') => {
      const store = getStore();

      if (op === 'insert') {
        const rec = {
          id: `uuid_${store.length + 1}_${Date.now()}`,
          ...(payload || {}),
        };
        store.push(rec);
        return {data: expectSingle === 'none' ? [rec] : rec, error: null};
      }

      if (op === 'upsert') {
        const emailLower = String(payload?.email || '').trim().toLowerCase();
        const existingIdx = store.findIndex(
          (r) => String(r.email || '').trim().toLowerCase() === emailLower,
        );
        let saved: Record<string, unknown>;
        if (existingIdx >= 0) {
          saved = {...store[existingIdx], ...(payload || {})};
          store[existingIdx] = saved;
        } else {
          saved = {
            id: `uuid_${store.length + 1}_${Date.now()}`,
            ...(payload || {}),
          };
          store.push(saved);
        }
        return {data: expectSingle === 'none' ? [saved] : saved, error: null};
      }

      if (op === 'update') {
        const matched = store.filter((r) => filters.every((fn) => fn(r)));
        for (const m of matched) {
          Object.assign(m, payload || {});
        }
        const first = matched[0] || null;
        return {
          data: expectSingle === 'none' ? matched : first,
          error: expectSingle === 'single' && !first ? {message: 'Row not found'} : null,
        };
      }

      if (op === 'delete') {
        const toKeep = store.filter((r) => !filters.every((fn) => fn(r)));
        store.length = 0;
        store.push(...toKeep);
        return {data: null, error: null};
      }

      // select
      let rows = store.filter((r) => filters.every((fn) => fn(r)));
      if (orderCol) {
        const col = orderCol;
        rows = [...rows].sort((a, b) => {
          const av = String(a[col] || '');
          const bv = String(b[col] || '');
          return orderAsc ? av.localeCompare(bv) : bv.localeCompare(av);
        });
      }
      if (expectSingle === 'maybe') {
        return {data: rows[0] || null, error: null};
      }
      if (expectSingle === 'single') {
        return rows[0]
          ? {data: rows[0], error: null}
          : {data: null, error: {message: 'Row not found'}};
      }
      return {data: rows, error: null};
    };

    const builder: Record<string, unknown> = {
      select: () => builder,
      insert: (row: Record<string, unknown>) => {
        op = 'insert';
        payload = row;
        return builder;
      },
      update: (row: Record<string, unknown>) => {
        op = 'update';
        payload = row;
        return builder;
      },
      upsert: (row: Record<string, unknown>) => {
        op = 'upsert';
        payload = row;
        return builder;
      },
      delete: () => {
        op = 'delete';
        return builder;
      },
      eq: (col: string, val: unknown) => {
        filters.push((r) => r[col] === val);
        return builder;
      },
      ilike: (col: string, val: string) => {
        const target = String(val || '').toLowerCase();
        filters.push((r) => String(r[col] || '').toLowerCase() === target);
        return builder;
      },
      order: (col: string, opts?: {ascending?: boolean}) => {
        orderCol = col;
        orderAsc = opts?.ascending !== false;
        return builder;
      },
      maybeSingle: () => run('maybe'),
      single: () => run('single'),
      then: (
        resolve: (v: unknown) => unknown,
        reject?: (e: unknown) => unknown,
      ) => run('none').then(resolve, reject),
    };

    return builder;
  };

  return {
    client: {
      from: (table: string) => buildTableQuery(table),
    },
    staffRows,
    auditLogs,
  };
}

test('Staff Access Control full lifecycle: Owner login (NULL user_id), search, duplicate-safe Counter create, granular permissions, Waiter auth, and unauthorized rejection', async () => {
  const db = createStatefulSupabaseAdminStub([
    {
      id: 'owner-row-uuid-1',
      external_id: PRIMARY_OWNER_EMAIL,
      user_id: null, // Live production state: owner user_id is NULL & profiles is empty
      email: PRIMARY_OWNER_EMAIL,
      name: 'Dera Shanwari Owner',
      role: 'owner',
      roles: ['owner'],
      status: 'active',
      active: true,
      can_manage_offers: true,
      can_release_tables: true,
      permissions: {readOrders: true, acceptOrders: true, viewReports: true},
      created_by: 'system',
      created_at: '2026-01-01T00:00:00.000Z',
      updated_at: '2026-01-01T00:00:00.000Z',
    },
  ]);

  const tokenDirectory: Record<
    string,
    {uid: string; email: string; email_verified: boolean; superAdmin?: boolean}
  > = {
    'tok-owner': {
      uid: 'firebase_owner_uid_999',
      email: PRIMARY_OWNER_EMAIL,
      email_verified: true,
      superAdmin: true,
    },
    'tok-counter': {
      uid: 'firebase_counter_uid_101',
      email: 'counter.staff@gmail.com',
      email_verified: true,
    },
    'tok-waiter': {
      uid: 'firebase_waiter_uid_202',
      email: 'waiter.ali@gmail.com',
      email_verified: true,
    },
    'tok-unknown': {
      uid: 'firebase_guest_uid_303',
      email: 'random.guest@gmail.com',
      email_verified: true,
    },
    'tok-unverified': {
      uid: 'firebase_unverified_uid_404',
      email: 'counter.staff@gmail.com',
      email_verified: false,
    },
  };

  __setServerAuthTestHooks({
    verifyToken: async (token) => tokenDirectory[token] || null,
    lookupDoc: async () => null,
    supabaseAdminClient: db.client as never,
  });

  const server = app.listen(0);
  const {port} = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. Owner Google Login with NULL user_id and empty profiles table
    const ownerMeResp = await fetch(`${baseUrl}/api/ops/staff-access/me?portal=admin`, {
      headers: {Authorization: 'Bearer tok-owner'},
    });
    assert.equal(ownerMeResp.status, 200);
    const ownerMe = (await ownerMeResp.json()) as {
      ok: boolean;
      authorized: boolean;
      isOwner: boolean;
      email: string;
      roles: string[];
      permissions: Record<string, boolean>;
      record: {email: string; role: string; status: string};
    };
    assert.equal(ownerMe.ok, true);
    assert.equal(ownerMe.authorized, true);
    assert.equal(ownerMe.isOwner, true);
    assert.equal(ownerMe.email, PRIMARY_OWNER_EMAIL);
    assert.deepEqual(ownerMe.roles, ['owner']);
    assert.equal(ownerMe.permissions.acceptOrders, true);
    assert.equal(ownerMe.permissions.viewReports, true);
    assert.equal(ownerMe.record.status, 'active');

    // 2. Owner creates a Counter staff account (mixed-case email normalized cleanly)
    const createCounterResp = await fetch(`${baseUrl}/api/ops/staff-access`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer tok-owner',
      },
      body: JSON.stringify({
        email: '  Counter.Staff@Gmail.com  ',
        name: 'Bilal Counter',
        role: 'counter',
        roles: ['counter'],
        notes: 'Evening shift counter',
      }),
    });
    assert.equal(createCounterResp.status, 201);
    const createdCounter = (await createCounterResp.json()) as {
      ok: boolean;
      created: boolean;
      record: {email: string; role: string; roles: string[]; permissions: Record<string, boolean>};
    };
    assert.equal(createdCounter.ok, true);
    assert.equal(createdCounter.created, true);
    assert.equal(createdCounter.record.email, 'counter.staff@gmail.com');
    assert.equal(createdCounter.record.role, 'counter');
    assert.equal(createdCounter.record.permissions.acceptOrders, true);
    assert.equal(createdCounter.record.permissions.viewReports, false);

    // 3. Re-submitting same Counter email in uppercase updates existing row with ZERO duplicates
    const dupCounterResp = await fetch(`${baseUrl}/api/ops/staff-access`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer tok-owner',
      },
      body: JSON.stringify({
        email: 'COUNTER.STAFF@GMAIL.COM',
        name: 'Bilal Counter Lead',
        role: 'counter',
        roles: ['counter'],
      }),
    });
    assert.equal(dupCounterResp.status, 200);
    const dupCounter = (await dupCounterResp.json()) as {ok: boolean; created: boolean; record: {name: string}};
    assert.equal(dupCounter.created, false);
    assert.equal(dupCounter.record.name, 'Bilal Counter Lead');
    const counterDbMatches = db.staffRows.filter((r) => r.email === 'counter.staff@gmail.com');
    assert.equal(counterDbMatches.length, 1, 'Duplicate staff_access record must never be created');
    assert.equal(counterDbMatches[0].user_id, null, 'Firebase UID must never be written into uuid user_id');

    // 4. Owner assigns granular permissions via PATCH
    const patchPermsResp = await fetch(
      `${baseUrl}/api/ops/staff-access/${encodeURIComponent('counter.staff@gmail.com')}`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer tok-owner',
        },
        body: JSON.stringify({
          canManageOffers: true,
          permissions: {
            acceptOrders: true,
            applyDiscount: false,
            manageOffers: true,
            assignRiders: true,
          },
        }),
      },
    );
    assert.equal(patchPermsResp.status, 200);
    const patched = (await patchPermsResp.json()) as {
      ok: boolean;
      record: {canManageOffers: boolean; permissions: Record<string, boolean>};
    };
    assert.equal(patched.record.canManageOffers, true);
    assert.equal(patched.record.permissions.manageOffers, true);
    assert.equal(patched.record.permissions.applyDiscount, false);
    assert.equal(patched.record.permissions.acceptOrders, true);

    // 5. Owner creates Waiter account
    const createWaiterResp = await fetch(`${baseUrl}/api/ops/staff-access`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer tok-owner',
      },
      body: JSON.stringify({
        email: 'waiter.ali@gmail.com',
        name: 'Ali Waiter',
        role: 'waiter',
        roles: ['waiter'],
      }),
    });
    assert.equal(createWaiterResp.status, 201);

    // 6. Owner searches Staff Access Control directory
    const searchAllResp = await fetch(`${baseUrl}/api/ops/staff-access`, {
      headers: {Authorization: 'Bearer tok-owner'},
    });
    assert.equal(searchAllResp.status, 200);
    const searchAll = (await searchAllResp.json()) as {
      ok: boolean;
      count: number;
      staff: Array<{email: string}>;
    };
    assert.equal(searchAll.count, 3);
    assert.equal(searchAll.staff[0].email, PRIMARY_OWNER_EMAIL, 'Primary owner sorted first');

    const searchCounterResp = await fetch(
      `${baseUrl}/api/ops/staff-access?search=bilal&role=counter&status=active`,
      {headers: {Authorization: 'Bearer tok-owner'}},
    );
    assert.equal(searchCounterResp.status, 200);
    const searchCounter = (await searchCounterResp.json()) as {
      ok: boolean;
      count: number;
      staff: Array<{email: string}>;
    };
    assert.equal(searchCounter.count, 1);
    assert.equal(searchCounter.staff[0].email, 'counter.staff@gmail.com');

    // 7. Counter authorization: allowed on counter portal, denied on admin portal, receives ONLY Counter permissions
    const counterMeResp = await fetch(`${baseUrl}/api/ops/staff-access/me?portal=counter`, {
      headers: {Authorization: 'Bearer tok-counter'},
    });
    assert.equal(counterMeResp.status, 200);
    const counterMe = (await counterMeResp.json()) as {
      authorized: boolean;
      isOwner: boolean;
      roles: string[];
      permissions: Record<string, boolean>;
    };
    assert.equal(counterMe.authorized, true);
    assert.equal(counterMe.isOwner, false);
    assert.deepEqual(counterMe.roles, ['counter']);
    assert.equal(counterMe.permissions.acceptOrders, true);
    assert.equal(counterMe.permissions.manageOffers, true);
    assert.equal(counterMe.permissions.applyDiscount, false);
    assert.equal(counterMe.permissions.viewReports, false);

    const counterAdminResp = await fetch(`${baseUrl}/api/ops/staff-access/me?portal=admin`, {
      headers: {Authorization: 'Bearer tok-counter'},
    });
    assert.equal(counterAdminResp.status, 200);
    const counterAdmin = (await counterAdminResp.json()) as {authorized: boolean; denialReason?: string};
    assert.equal(counterAdmin.authorized, false);
    assert.match(String(counterAdmin.denialReason), /owner/i);

    // 8. Waiter authorization: allowed on waiter portal, denied on counter/admin, receives ONLY Waiter permissions
    const waiterMeResp = await fetch(`${baseUrl}/api/ops/staff-access/me?portal=waiter`, {
      headers: {Authorization: 'Bearer tok-waiter'},
    });
    assert.equal(waiterMeResp.status, 200);
    const waiterMe = (await waiterMeResp.json()) as {
      authorized: boolean;
      roles: string[];
      permissions: Record<string, boolean>;
    };
    assert.equal(waiterMe.authorized, true);
    assert.deepEqual(waiterMe.roles, ['waiter']);
    assert.equal(waiterMe.permissions.manageTables, true);
    assert.equal(waiterMe.permissions.readOrders, true);
    assert.equal(waiterMe.permissions.printReceipts, true);
    assert.equal(waiterMe.permissions.acceptOrders, false);
    assert.equal(waiterMe.permissions.forceFreeTable, false);
    assert.equal(waiterMe.permissions.viewReports, false);

    const waiterCounterResp = await fetch(`${baseUrl}/api/ops/staff-access/me?portal=counter`, {
      headers: {Authorization: 'Bearer tok-waiter'},
    });
    const waiterCounter = (await waiterCounterResp.json()) as {authorized: boolean};
    assert.equal(waiterCounter.authorized, false);

    // 9. Unauthorized access rejections
    // 9a. Missing bearer token -> 401
    const noAuthResp = await fetch(`${baseUrl}/api/ops/staff-access/me`);
    assert.equal(noAuthResp.status, 401);

    // 9b. Unverified email -> 403
    const unverifiedResp = await fetch(`${baseUrl}/api/ops/staff-access/me?portal=counter`, {
      headers: {Authorization: 'Bearer tok-unverified'},
    });
    assert.equal(unverifiedResp.status, 403);

    // 9c. Unknown Google user -> authorized: false on /me, 403 on admin staff list
    const unknownMeResp = await fetch(`${baseUrl}/api/ops/staff-access/me?portal=counter`, {
      headers: {Authorization: 'Bearer tok-unknown'},
    });
    assert.equal(unknownMeResp.status, 200);
    const unknownMe = (await unknownMeResp.json()) as {authorized: boolean; record: unknown};
    assert.equal(unknownMe.authorized, false);
    assert.equal(unknownMe.record, null);

    const unknownListResp = await fetch(`${baseUrl}/api/ops/staff-access`, {
      headers: {Authorization: 'Bearer tok-unknown'},
    });
    assert.equal(unknownListResp.status, 403);

    // 9d. Non-owner (Counter) cannot list, create, patch, or delete staff records
    const counterListResp = await fetch(`${baseUrl}/api/ops/staff-access`, {
      headers: {Authorization: 'Bearer tok-counter'},
    });
    assert.equal(counterListResp.status, 403);

    const counterCreateResp = await fetch(`${baseUrl}/api/ops/staff-access`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer tok-counter',
      },
      body: JSON.stringify({email: 'rogue@gmail.com', name: 'Rogue', role: 'counter'}),
    });
    assert.equal(counterCreateResp.status, 403);

    // 9e. Primary Owner account cannot be suspended or deleted
    const suspendOwnerResp = await fetch(
      `${baseUrl}/api/ops/staff-access/${encodeURIComponent(PRIMARY_OWNER_EMAIL)}`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer tok-owner',
        },
        body: JSON.stringify({status: 'suspended', active: false}),
      },
    );
    assert.equal(suspendOwnerResp.status, 403);

    const deleteOwnerResp = await fetch(
      `${baseUrl}/api/ops/staff-access/${encodeURIComponent(PRIMARY_OWNER_EMAIL)}`,
      {
        method: 'DELETE',
        headers: {Authorization: 'Bearer tok-owner'},
      },
    );
    assert.equal(deleteOwnerResp.status, 403);

    // 9f. Suspending Counter immediately blocks their authorization
    const suspendCounterResp = await fetch(
      `${baseUrl}/api/ops/staff-access/${encodeURIComponent('counter.staff@gmail.com')}`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer tok-owner',
        },
        body: JSON.stringify({status: 'suspended', active: false, reason: 'Shift ended'}),
      },
    );
    assert.equal(suspendCounterResp.status, 200);

    const suspendedCheck = await fetch(`${baseUrl}/api/ops/staff-access/me?portal=counter`, {
      headers: {Authorization: 'Bearer tok-counter'},
    });
    const suspendedBody = (await suspendedCheck.json()) as {authorized: boolean; denialReason?: string};
    assert.equal(suspendedBody.authorized, false);
    assert.match(String(suspendedBody.denialReason), /suspended/i);
  } finally {
    __resetServerAuthTestHooks();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('Security check: SUPABASE_SECRET_KEY / service_role credentials are never read or embedded in browser src/ code', () => {
  const srcRoot = path.resolve(process.cwd(), 'src');
  const violations: string[] = [];
  const forbidden = [
    /import\.meta\.env\.[A-Z0-9_]*SECRET[A-Z0-9_]*/,
    /import\.meta\.env\.[A-Z0-9_]*SERVICE_ROLE[A-Z0-9_]*/,
    /process\.env\.SUPABASE_SECRET_KEY/,
    /process\.env\.SUPABASE_SERVICE_ROLE_KEY/,
    /sb_secret_[A-Za-z0-9_-]{8,}/,
  ];

  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (/\.(ts|tsx|js|jsx|mjs)$/.test(entry.name)) {
        const content = fs.readFileSync(full, 'utf8');
        for (const pattern of forbidden) {
          if (pattern.test(content)) {
            violations.push(`${path.relative(process.cwd(), full)} matched ${pattern}`);
          }
        }
      }
    }
  };

  walk(srcRoot);
  assert.deepEqual(violations, [], `Frontend secret exposure detected: ${violations.join(', ')}`);
});

test('Staff error sanitizer hides raw PostgreSQL/PostgREST SQL codes cleanly', () => {
  const rlsMsg = sanitizeStaffErrorMessage('42501: permission denied for table staff_access');
  assert.doesNotMatch(rlsMsg, /42501|permission denied for table/i);
  assert.match(rlsMsg, /Staff Access Control/i);

  const uuidMsg = sanitizeStaffErrorMessage('22P02: invalid input syntax for type uuid: "firebase_uid"');
  assert.doesNotMatch(uuidMsg, /22P02|uuid/i);

  const pgrstMsg = sanitizeStaffErrorMessage('PGRST116: JSON object requested, multiple rows returned');
  assert.doesNotMatch(pgrstMsg, /PGRST116/i);

  const cleanMsg = sanitizeStaffErrorMessage('Select at least one valid staff role.');
  assert.equal(cleanMsg, 'Select at least one valid staff role.');
});
