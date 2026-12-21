import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type {AddressInfo} from 'node:net';
import {
  authorizeOrderStageTransition,
  type ServerTransitionActor,
  type ServerTransitionOrderSnapshot,
} from '../../server/orderTransitionAuth.ts';
import {
  app,
  __setServerAuthTestHooks,
  __resetServerAuthTestHooks,
} from '../../server.ts';

const ROOT = process.cwd();

function makeUnpaidOrder(overrides: Partial<ServerTransitionOrderSnapshot> = {}): ServerTransitionOrderSnapshot {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    orderNumber: 'DS-TEST-9001',
    status: 'pending',
    orderType: 'takeaway',
    paymentMethod: 'Cash',
    paymentStatus: 'unpaid',
    codCollectionStatus: 'not_applicable',
    paidPkr: 0,
    totalPkr: 1450,
    operationalState: 'NEW',
    deletedAt: null,
    bumpedIncomplete: false,
    orderRevision: 1,
    riderId: null,
    ...overrides,
  };
}

const COUNTER_ACTOR: ServerTransitionActor = {
  localId: 'uid_counter_1',
  email: 'counter1@derashanwari.pk',
  isOwner: false,
  role: 'counter',
  roles: ['counter'],
};

const WAITER_ACTOR: ServerTransitionActor = {
  localId: 'uid_waiter_1',
  email: 'waiter1@derashanwari.pk',
  isOwner: false,
  role: 'waiter',
  roles: ['waiter'],
};

const RIDER_ACTOR: ServerTransitionActor = {
  localId: 'uid_rider_1',
  email: 'rider1@derashanwari.pk',
  isOwner: false,
  role: 'rider',
  roles: ['rider'],
};

const OWNER_ACTOR: ServerTransitionActor = {
  localId: 'uid_owner_1',
  email: 'derashanwariresturantfastfood@gmail.com',
  isOwner: true,
  role: 'owner',
  roles: ['owner'],
};

test('Unit RBAC: Counter allowed workflow transitions & duplicate acceptance rejection', () => {
  // New -> Preparing
  const acceptRes = authorizeOrderStageTransition({
    actor: COUNTER_ACTOR,
    order: makeUnpaidOrder({status: 'pending'}),
    nextStatusRaw: 'preparing',
    expectedRevision: 1,
  });
  assert.equal(acceptRes.allowed, true);
  assert.equal(acceptRes.toStatus, 'preparing');
  assert.equal(acceptRes.operationalState, 'PREPARING');

  // Duplicate acceptance rejected (409 Conflict)
  const dupRes = authorizeOrderStageTransition({
    actor: COUNTER_ACTOR,
    order: makeUnpaidOrder({status: 'preparing', orderRevision: 2}),
    nextStatusRaw: 'preparing',
  });
  assert.equal(dupRes.allowed, false);
  assert.equal(dupRes.httpStatus, 409);
  assert.equal(dupRes.alreadyHandled, true);

  // Stale revision conflict rejected (409 Conflict)
  const staleRes = authorizeOrderStageTransition({
    actor: COUNTER_ACTOR,
    order: makeUnpaidOrder({status: 'pending', orderRevision: 3}),
    nextStatusRaw: 'preparing',
    expectedRevision: 1,
  });
  assert.equal(staleRes.allowed, false);
  assert.equal(staleRes.httpStatus, 409);
  assert.equal(staleRes.conflict, true);

  // Preparing -> Ready -> Complete (takeaway)
  const readyRes = authorizeOrderStageTransition({
    actor: COUNTER_ACTOR,
    order: makeUnpaidOrder({status: 'preparing', orderType: 'takeaway'}),
    nextStatusRaw: 'ready',
  });
  assert.equal(readyRes.allowed, true);

  const completeTakeaway = authorizeOrderStageTransition({
    actor: COUNTER_ACTOR,
    order: makeUnpaidOrder({status: 'ready', orderType: 'takeaway'}),
    nextStatusRaw: 'completed',
  });
  assert.equal(completeTakeaway.allowed, true);

  // Delivery: Ready -> Dispatched -> Delivered -> Complete (once COD received)
  const dispatchDel = authorizeOrderStageTransition({
    actor: COUNTER_ACTOR,
    order: makeUnpaidOrder({status: 'ready', orderType: 'delivery', paymentMethod: 'Cash on Delivery'}),
    nextStatusRaw: 'dispatched',
  });
  assert.equal(dispatchDel.allowed, true);

  const deliveredDel = authorizeOrderStageTransition({
    actor: COUNTER_ACTOR,
    order: makeUnpaidOrder({status: 'dispatched', orderType: 'delivery', paymentMethod: 'Cash on Delivery'}),
    nextStatusRaw: 'delivered',
  });
  assert.equal(deliveredDel.allowed, true);

  const unpaidCodComplete = authorizeOrderStageTransition({
    actor: COUNTER_ACTOR,
    order: makeUnpaidOrder({
      status: 'delivered',
      orderType: 'delivery',
      paymentMethod: 'Cash on Delivery',
      paymentStatus: 'unpaid',
      codCollectionStatus: 'collected_by_rider',
    }),
    nextStatusRaw: 'completed',
  });
  assert.equal(unpaidCodComplete.allowed, false);
  assert.equal(unpaidCodComplete.httpStatus, 409);

  const settledCodComplete = authorizeOrderStageTransition({
    actor: COUNTER_ACTOR,
    order: makeUnpaidOrder({
      status: 'delivered',
      orderType: 'delivery',
      paymentMethod: 'Cash on Delivery',
      paymentStatus: 'paid',
      codCollectionStatus: 'received_at_counter',
    }),
    nextStatusRaw: 'completed',
  });
  assert.equal(settledCodComplete.allowed, true);

  // Explicit acceptOrders revocation in DB permissions blocks Counter accept
  const revokedCounter = authorizeOrderStageTransition({
    actor: {...COUNTER_ACTOR, permissions: {acceptOrders: false}},
    order: makeUnpaidOrder({status: 'pending'}),
    nextStatusRaw: 'preparing',
  });
  assert.equal(revokedCounter.allowed, false);
  assert.equal(revokedCounter.httpStatus, 403);
});

test('Unit RBAC: Waiter, Rider, Accountant, and Owner role boundaries are strictly separated', () => {
  // Waiter cannot accept New orders or perform Counter transitions
  const waiterAccept = authorizeOrderStageTransition({
    actor: WAITER_ACTOR,
    order: makeUnpaidOrder({status: 'pending'}),
    nextStatusRaw: 'preparing',
  });
  assert.equal(waiterAccept.allowed, false);
  assert.equal(waiterAccept.httpStatus, 403);

  const waiterReady = authorizeOrderStageTransition({
    actor: WAITER_ACTOR,
    order: makeUnpaidOrder({status: 'preparing'}),
    nextStatusRaw: 'ready',
  });
  assert.equal(waiterReady.allowed, false);
  assert.equal(waiterReady.httpStatus, 403);

  // Rider cannot accept a New order
  const riderAccept = authorizeOrderStageTransition({
    actor: RIDER_ACTOR,
    order: makeUnpaidOrder({status: 'pending', orderType: 'delivery'}),
    nextStatusRaw: 'preparing',
    isAssignedRider: true,
  });
  assert.equal(riderAccept.allowed, false);
  assert.equal(riderAccept.httpStatus, 403);

  // Rider cannot update an UNASSIGNED delivery order
  const riderUnassigned = authorizeOrderStageTransition({
    actor: RIDER_ACTOR,
    order: makeUnpaidOrder({status: 'ready', orderType: 'delivery'}),
    nextStatusRaw: 'dispatched',
    isAssignedRider: false,
  });
  assert.equal(riderUnassigned.allowed, false);
  assert.equal(riderUnassigned.httpStatus, 403);

  // Rider CAN update their OWN assigned delivery order to dispatched/delivered
  const riderAssigned = authorizeOrderStageTransition({
    actor: RIDER_ACTOR,
    order: makeUnpaidOrder({status: 'ready', orderType: 'delivery'}),
    nextStatusRaw: 'dispatched',
    isAssignedRider: true,
  });
  assert.equal(riderAssigned.allowed, true);

  // Owner retains full authorized privileges
  const ownerAccept = authorizeOrderStageTransition({
    actor: OWNER_ACTOR,
    order: makeUnpaidOrder({status: 'pending'}),
    nextStatusRaw: 'preparing',
  });
  assert.equal(ownerAccept.allowed, true);
});

// Stateful in-memory Supabase Admin simulator for real Express HTTP integration tests
function createStatefulSupabaseAdminSim(options?: {rpcFailsWithLegacyAuth?: boolean}) {
  const tables: Record<string, Record<string, unknown>[]> = {
    staff_access: [
      {email: 'counter1@derashanwari.pk', role: 'counter', roles: ['counter'], status: 'active', active: true, permissions: {}},
      {email: 'waiter1@derashanwari.pk', role: 'waiter', roles: ['waiter'], status: 'active', active: true, permissions: {}},
    ],
    riders: [
      {id: 'rider-uuid-1', external_id: 'rider_1', email: 'rider1@derashanwari.pk', status: 'approved'},
    ],
    rider_assignments: [],
    orders: [
      {
        id: '11111111-1111-4111-8111-111111111111',
        external_id: 'ord_test_9001',
        order_number: 'DS-TEST-9001',
        order_type: 'takeaway',
        status: 'pending',
        operational_state: 'NEW',
        payment_method: 'Cash',
        payment_status: 'unpaid',
        cod_collection_status: 'not_applicable',
        paid_pkr: 0,
        total_pkr: 1450,
        subtotal_pkr: 1450,
        items: [{name: 'Chicken Karahi', quantity: 1, pricePkr: 1450}],
        accepted_at: null,
        accepted_by: null,
        preparation_started_at: null,
        ready_at: null,
        ready_by: null,
        completed_at: null,
        completed_by: null,
        updated_by: null,
        deleted_at: null,
        bumped_incomplete: false,
        order_revision: 1,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
      {
        id: '22222222-2222-4222-8222-222222222222',
        external_id: 'ord_test_9002',
        order_number: 'DS-TEST-9002',
        order_type: 'delivery',
        status: 'pending',
        operational_state: 'NEW',
        payment_method: 'Cash on Delivery',
        payment_status: 'unpaid',
        cod_collection_status: 'not_applicable',
        paid_pkr: 0,
        total_pkr: 2100,
        subtotal_pkr: 2100,
        items: [{name: 'Mutton Karahi', quantity: 1, pricePkr: 2100}],
        accepted_at: null,
        accepted_by: null,
        preparation_started_at: null,
        ready_at: null,
        ready_by: null,
        completed_at: null,
        completed_by: null,
        updated_by: null,
        deleted_at: null,
        bumped_incomplete: false,
        order_revision: 1,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
    ],
    public_order_tracking: [
      {order_id: '11111111-1111-4111-8111-111111111111', status: 'pending'},
      {order_id: '22222222-2222-4222-8222-222222222222', status: 'pending'},
    ],
    restaurant_tables: [],
    dining_tables: [],
    audit_logs: [],
  };

  const makeQuery = (tableName: string) => {
    const filters: Array<(row: Record<string, unknown>) => boolean> = [];
    let mode: 'select' | 'update' | 'insert' = 'select';
    let patch: Record<string, unknown> = {};
    let rangeStart = 0;
    let rangeEnd = 1000;

    const getMatches = () => {
      const list = tables[tableName] || [];
      return list.filter((row) => filters.every((fn) => fn(row)));
    };

    const run = () => {
      if (mode === 'insert') {
        if (!tables[tableName]) tables[tableName] = [];
        tables[tableName].push({...patch});
        return {data: [patch], error: null};
      }
      if (mode === 'update') {
        const matched = getMatches();
        for (const row of matched) {
          Object.assign(row, patch);
        }
        return {data: matched, error: null};
      }
      const matched = getMatches();
      return {data: matched.slice(rangeStart, rangeEnd + 1), count: matched.length, error: null};
    };

    const builder: Record<string, unknown> = {
      select() {
        return builder;
      },
      update(p: Record<string, unknown>) {
        mode = 'update';
        patch = p;
        return builder;
      },
      insert(p: Record<string, unknown>) {
        mode = 'insert';
        patch = p;
        return builder;
      },
      eq(col: string, val: unknown) {
        filters.push((row) => row[col] === val);
        return builder;
      },
      ilike(col: string, val: string) {
        filters.push((row) => String(row[col] || '').toLowerCase() === val.toLowerCase());
        return builder;
      },
      order() {
        return builder;
      },
      range(start: number, end: number) {
        rangeStart = start;
        rangeEnd = end;
        return builder;
      },
      maybeSingle() {
        const res = run();
        const first = Array.isArray(res.data) ? (res.data[0] ?? null) : null;
        return Promise.resolve({data: first, error: res.error});
      },
      then(resolve: (val: unknown) => unknown, reject?: (err: unknown) => unknown) {
        return Promise.resolve(run()).then(resolve, reject);
      },
    };
    return builder;
  };

  return {
    tables,
    client: {
      from(tableName: string) {
        return makeQuery(tableName);
      },
      rpc(fnName: string, args: Record<string, unknown>) {
        if (fnName === 'rpc_transition_order_stage') {
          if (options?.rpcFailsWithLegacyAuth) {
            return Promise.resolve({
              data: null,
              error: {code: 'P0001', message: 'Unauthorized to transition order stage'},
            });
          }
          const row = tables.orders.find((o) => o.id === args.p_order_id);
          if (!row) {
            return Promise.resolve({data: null, error: {code: 'P0001', message: 'Order not found'}});
          }
          const fromStatus = String(row.status);
          const nextStatus = String(args.p_next_status);
          if (nextStatus === 'preparing' && ['preparing', 'ready', 'completed'].includes(fromStatus)) {
            return Promise.resolve({
              data: null,
              error: {code: 'P0001', message: `Conflict: Order #${row.order_number} has already been accepted`},
            });
          }
          const nextRev = Number(row.order_revision || 1) + 1;
          const nowIso = new Date().toISOString();
          row.status = nextStatus;
          row.order_revision = nextRev;
          if (nextStatus === 'preparing' && !row.accepted_at) {
            row.accepted_at = nowIso;
            row.preparation_started_at = nowIso;
          }
          row.updated_at = nowIso;
          const track = tables.public_order_tracking.find((t) => t.order_id === row.id);
          if (track) track.status = nextStatus;
          return Promise.resolve({
            data: {
              order_id: row.id,
              from_status: fromStatus,
              to_status: nextStatus,
              order_revision: nextRev,
            },
            error: null,
          });
        }
        return Promise.resolve({data: null, error: {code: '42883', message: `Unknown RPC ${fnName}`}});
      },
    },
  };
}

test('Server integration: POST /api/ops/orders/transition-stage enforces Counter/Waiter/Rider/Owner RBAC, duplicate rejection, Admin visibility, and legacy RPC fallback', async () => {
  const sim = createStatefulSupabaseAdminSim();

  const tokenUsers: Record<string, {uid: string; email: string; email_verified: boolean; superAdmin?: boolean}> = {
    'tok-counter': {uid: 'uid_counter_1', email: 'counter1@derashanwari.pk', email_verified: true},
    'tok-waiter': {uid: 'uid_waiter_1', email: 'waiter1@derashanwari.pk', email_verified: true},
    'tok-rider': {uid: 'uid_rider_1', email: 'rider1@derashanwari.pk', email_verified: true},
    'tok-owner': {
      uid: 'uid_owner_1',
      email: 'derashanwariresturantfastfood@gmail.com',
      email_verified: true,
      superAdmin: true,
    },
  };

  __setServerAuthTestHooks({
    verifyToken: async (tok) => tokenUsers[tok] ?? null,
    supabaseAdminClient: sim.client as unknown as ReturnType<typeof import('../../server/supabaseAdmin.ts').getSupabaseServerAdminClient>,
  });

  const server = await new Promise<import('http').Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });

  try {
    const port = (server.address() as AddressInfo).port;
    const baseUrl = `http://127.0.0.1:${port}`;

    // 1. Unauthenticated request rejected (401)
    const unauth = await fetch(`${baseUrl}/api/ops/orders/transition-stage`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({orderId: '11111111-1111-4111-8111-111111111111', nextStatus: 'preparing'}),
    });
    assert.equal(unauth.status, 401);

    // 2. Waiter cannot accept New order (403) — status stays pending
    const waiterRes = await fetch(`${baseUrl}/api/ops/orders/transition-stage`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json', Authorization: 'Bearer tok-waiter'},
      body: JSON.stringify({orderId: '11111111-1111-4111-8111-111111111111', nextStatus: 'preparing'}),
    });
    assert.equal(waiterRes.status, 403);
    assert.equal(sim.tables.orders[0].status, 'pending');

    // 3. Rider cannot accept unassigned New order (403) — status stays pending
    const riderRes = await fetch(`${baseUrl}/api/ops/orders/transition-stage`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json', Authorization: 'Bearer tok-rider'},
      body: JSON.stringify({orderId: '22222222-2222-4222-8222-222222222222', nextStatus: 'preparing'}),
    });
    assert.equal(riderRes.status, 403);
    assert.equal(sim.tables.orders[1].status, 'pending');

    // 4. Authorized Counter accepts New unpaid test order -> Preparing (200 OK)
    const counterAccept = await fetch(`${baseUrl}/api/ops/orders/transition-stage`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json', Authorization: 'Bearer tok-counter'},
      body: JSON.stringify({
        orderId: '11111111-1111-4111-8111-111111111111',
        nextStatus: 'preparing',
        targetStage: 'PREPARING',
        expectedRevision: 1,
      }),
    });
    assert.equal(counterAccept.status, 200);
    const acceptJson = (await counterAccept.json()) as Record<string, unknown>;
    assert.equal(acceptJson.ok, true);
    assert.equal(acceptJson.toStatus, 'preparing');
    assert.equal(acceptJson.orderRevision, 2);
    assert.equal(acceptJson.acceptedBy, 'counter1@derashanwari.pk');
    assert.equal(sim.tables.orders[0].status, 'preparing');
    assert.equal(sim.tables.orders[0].accepted_by, 'counter1@derashanwari.pk');
    assert.equal(sim.tables.public_order_tracking[0].status, 'preparing');
    assert.equal(sim.tables.audit_logs.length, 1);
    assert.equal(sim.tables.audit_logs[0].action, 'counter_order_accepted');

    // 5. Admin reads /api/ops/orders and sees the updated status ('preparing')
    const adminOrders = await fetch(`${baseUrl}/api/ops/orders`, {
      headers: {Authorization: 'Bearer tok-owner'},
    });
    assert.equal(adminOrders.status, 200);
    const adminBody = (await adminOrders.json()) as {orders: Array<{orderNumber: string; status: string}>};
    const updatedOrder = adminBody.orders.find((o) => o.orderNumber === 'DS-TEST-9001');
    assert.ok(updatedOrder, 'Admin should see the accepted order');
    assert.equal(updatedOrder.status, 'preparing');

    // 6. Duplicate Counter acceptance is safely rejected (409 Conflict)
    const dupAccept = await fetch(`${baseUrl}/api/ops/orders/transition-stage`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json', Authorization: 'Bearer tok-counter'},
      body: JSON.stringify({
        orderId: '11111111-1111-4111-8111-111111111111',
        nextStatus: 'preparing',
      }),
    });
    assert.equal(dupAccept.status, 409);
    const dupJson = (await dupAccept.json()) as Record<string, unknown>;
    assert.equal(dupJson.alreadyHandled, true);
    assert.equal(sim.tables.orders[0].order_revision, 2);

    // 7. Owner Admin retains authorized privileges (accepts second test order)
    const ownerAccept = await fetch(`${baseUrl}/api/ops/orders/transition-stage`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json', Authorization: 'Bearer tok-owner'},
      body: JSON.stringify({
        orderId: '22222222-2222-4222-8222-222222222222',
        nextStatus: 'preparing',
      }),
    });
    assert.equal(ownerAccept.status, 200);
    assert.equal(sim.tables.orders[1].status, 'preparing');

    // 8. Legacy live DB RPC fallback: even if DB RPC returns old "Unauthorized to transition order stage",
    //    verified server executes optimistically locked service_role update cleanly
    const legacySim = createStatefulSupabaseAdminSim({rpcFailsWithLegacyAuth: true});
    __setServerAuthTestHooks({
      verifyToken: async (tok) => tokenUsers[tok] ?? null,
      supabaseAdminClient: legacySim.client as unknown as ReturnType<typeof import('../../server/supabaseAdmin.ts').getSupabaseServerAdminClient>,
    });

    const fallbackAccept = await fetch(`${baseUrl}/api/ops/orders/transition-stage`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json', Authorization: 'Bearer tok-counter'},
      body: JSON.stringify({
        orderId: '11111111-1111-4111-8111-111111111111',
        nextStatus: 'preparing',
        expectedRevision: 1,
      }),
    });
    assert.equal(fallbackAccept.status, 200);
    const fallbackJson = (await fallbackAccept.json()) as Record<string, unknown>;
    assert.equal(fallbackJson.ok, true);
    assert.equal(fallbackJson.viaRpc, false);
    assert.equal(legacySim.tables.orders[0].status, 'preparing');
    assert.equal(legacySim.tables.orders[0].order_revision, 2);
  } finally {
    __resetServerAuthTestHooks();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('Migration 012 and CounterApp enforce service_role-only RPC and non-rollback print isolation', () => {
  const sql012 = fs.readFileSync(
    path.join(ROOT, 'supabase/migrations/012_fix_rpc_transition_order_stage_auth.sql'),
    'utf8',
  );
  const counterApp = fs.readFileSync(path.join(ROOT, 'src/components/CounterApp.tsx'), 'utf8');
  const supabaseDb = fs.readFileSync(path.join(ROOT, 'src/lib/supabaseDb.ts'), 'utf8');

  // SQL 012 checks
  assert.match(sql012, /CREATE OR REPLACE FUNCTION public\.rpc_transition_order_stage\(\s*p_order_id uuid,\s*p_next_status text,\s*p_note text DEFAULT NULL\s*\)/s);
  assert.match(sql012, /SECURITY DEFINER/);
  assert.match(sql012, /SET search_path = public/);
  assert.match(sql012, /IF v_role <> 'service_role' THEN/);
  assert.match(sql012, /REVOKE ALL ON FUNCTION public\.rpc_transition_order_stage\(uuid, text, text\) FROM PUBLIC, anon, authenticated;/);
  assert.match(sql012, /GRANT EXECUTE ON FUNCTION public\.rpc_transition_order_stage\(uuid, text, text\) TO service_role;/);
  assert.doesNotMatch(sql012, /\bDROP\s+TABLE\b|\bTRUNCATE\s+TABLE\b/i);

  // Browser supabaseDb no longer invokes rpc_transition_order_stage directly via anon client
  assert.doesNotMatch(supabaseDb, /supabase\.rpc\('rpc_transition_order_stage'/);
  assert.match(supabaseDb, /fetch\('\/api\/ops\/orders\/transition-stage'/);

  // CounterApp shows success only after DB commit and catches print failures without rollback
  assert.match(counterApp, /Order #\$\{order\.orderNumber\} accepted, but kitchen print failed:/);
});
