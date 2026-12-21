import {describe, it} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type {AddressInfo} from 'node:net';
import {
  mergeAdminOrdersConsistent,
  pickNewerOrderRecord,
  resolveAdminOrderRefreshOutcome,
  sanitizeOrderForAdminCache,
} from '../../src/lib/adminOrderCache';
import {selectCatalogAfterRefresh} from '../../src/lib/customerOfflineCatalog';
import {
  computeBackoffWithJitterMs,
  sortSyncEntriesByDependency,
  type PortalSyncHistoryEntry,
} from '../../src/lib/offlineSyncEngine';
import {
  computeWhatsAppOrderFingerprint,
  parseWhatsAppOrderText,
} from '../../src/lib/whatsappOrderParser';
import {
  mapOrderToSupabaseRow,
  mapSupabaseRowToOrder,
} from '../../src/lib/firebaseToSupabaseMapper';
import type {MenuItem, OrderRecord} from '../../src/types';

const ROOT = process.cwd();

function makeOrder(overrides: Partial<OrderRecord> = {}): OrderRecord {
  return {
    id: 'ord_1',
    orderNumber: 'DS-1001',
    channel: 'customer_web',
    orderType: 'delivery',
    status: 'pending',
    customerName: 'Bilal Ahmed',
    customerPhone: '03001234567',
    items: [
      {
        lineId: 'l1',
        itemId: 'm1',
        name: 'Special Mutton Karahi',
        unitPricePkr: 2300,
        quantity: 1,
        lineTotalPkr: 2300,
      },
    ],
    subtotalPkr: 2300,
    discountPkr: 0,
    taxPkr: 0,
    deliveryFeePkr: 150,
    extraChargesPkr: 0,
    totalPkr: 2450,
    paidPkr: 0,
    paymentMethod: 'Cash on Delivery',
    paymentStatus: 'unpaid',
    createdAt: '2026-01-01T10:00:00.000Z',
    updatedAt: '2026-01-01T10:00:00.000Z',
    ...overrides,
  };
}

describe('Admin Persistent Order Cache Pure Logic & Security', () => {
  it('picks the newer revision / timestamp without letting stale cache overwrite server state', () => {
    const older = makeOrder({id: 'o1', status: 'pending', revision: 1, updatedAt: '2026-01-01T10:00:00.000Z'});
    const newer = makeOrder({id: 'o1', status: 'preparing', revision: 2, updatedAt: '2026-01-01T10:05:00.000Z'});
    assert.equal(pickNewerOrderRecord(older, newer).status, 'preparing');
    assert.equal(pickNewerOrderRecord(newer, older).status, 'preparing');
  });

  it('merges orders consistently without duplicates and sorts newest first', () => {
    const cached = [
      makeOrder({id: 'o1', status: 'pending', updatedAt: '2026-01-01T10:00:00.000Z', createdAt: '2026-01-01T10:00:00.000Z'}),
      makeOrder({id: 'o2', status: 'completed', updatedAt: '2026-01-01T09:00:00.000Z', createdAt: '2026-01-01T09:00:00.000Z'}),
    ];
    const incoming = [
      makeOrder({id: 'o1', status: 'accepted', updatedAt: '2026-01-01T10:02:00.000Z', createdAt: '2026-01-01T10:00:00.000Z'}),
      makeOrder({id: 'o3', status: 'pending', updatedAt: '2026-01-01T11:00:00.000Z', createdAt: '2026-01-01T11:00:00.000Z'}),
    ];
    const merged = mergeAdminOrdersConsistent(cached, incoming);
    assert.equal(merged.length, 3);
    assert.equal(merged[0].id, 'o3');
    assert.equal(merged.find((o) => o.id === 'o1')?.status, 'accepted');
  });

  it('never wipes cached orders when a network refresh fails or offline', () => {
    const cached = [makeOrder({id: 'o1'}), makeOrder({id: 'o2'})];
    const offlineOutcome = resolveAdminOrderRefreshOutcome({
      cachedOrders: cached,
      incomingOrders: [],
      hadError: true,
      isOffline: true,
    });
    assert.equal(offlineOutcome.status, 'offline');
    assert.equal(offlineOutcome.orders.length, 2);

    const failedOutcome = resolveAdminOrderRefreshOutcome({
      cachedOrders: cached,
      incomingOrders: [],
      hadError: true,
      isOffline: false,
      errorMessage: 'Network timeout',
    });
    assert.equal(failedOutcome.status, 'sync_failed');
    assert.equal(failedOutcome.orders.length, 2);
  });

  it('strips auth secrets and tokens before persisting orders to IndexedDB', () => {
    const raw = {
      ...makeOrder({id: 'o_sec'}),
      idToken: 'secret-jwt',
      accessToken: 'secret-access',
      refreshToken: 'secret-refresh',
      serviceRoleKey: 'sb_secret_123',
      authorization: 'Bearer xyz',
    } as unknown as OrderRecord;
    const sanitized = sanitizeOrderForAdminCache(raw) as unknown as Record<string, unknown>;
    assert.equal(sanitized.idToken, undefined);
    assert.equal(sanitized.accessToken, undefined);
    assert.equal(sanitized.refreshToken, undefined);
    assert.equal(sanitized.serviceRoleKey, undefined);
    assert.equal(sanitized.authorization, undefined);
    assert.equal(sanitized.orderNumber, 'DS-1001');
  });
});

describe('Customer Offline Catalog & Offline Sync Engine Pure Logic', () => {
  it('never deletes usable cached catalog when incoming refresh fails or returns empty', () => {
    const usable = {
      key: 'primary' as const,
      categories: [{id: 'c1', name: 'Karahi', sortOrder: 1, active: true}],
      menuItems: [
        {
          id: 'm1',
          name: 'Mutton Karahi',
          categoryId: 'c1',
          categoryName: 'Karahi',
          pricePkr: 2300,
          available: true,
        },
      ],
      dailyOffers: [],
      settings: {name: 'Dera Shanwari'},
      updatedAt: '2026-01-01T00:00:00.000Z',
    };
    const keptOnFail = selectCatalogAfterRefresh({
      cached: usable,
      fresh: null,
      refreshFailed: true,
    });
    assert.equal(keptOnFail.usedFallback, true);
    assert.equal(keptOnFail.catalog?.menuItems.length, 1);

    const keptOnEmpty = selectCatalogAfterRefresh({
      cached: usable,
      fresh: {
        categories: [],
        menuItems: [],
        dailyOffers: [],
        settings: {name: 'Dera Shanwari'},
      },
      refreshFailed: false,
    });
    assert.equal(keptOnEmpty.usedFallback, true);
    assert.equal(keptOnEmpty.catalog?.menuItems.length, 1);
  });

  it('computes bounded exponential backoff with jitter <= 60s', () => {
    for (let attempt = 0; attempt <= 12; attempt++) {
      const delay = computeBackoffWithJitterMs(attempt);
      assert.ok(delay >= 1500 && delay <= 60_000, `Expected 1500..60000, got ${delay}`);
    }
  });

  it('sorts sync entries causally: create_order before table_add_items before bump_order', () => {
    const entries: PortalSyncHistoryEntry[] = [
      {
        eventId: 'b1',
        localRecordId: 'b1',
        portal: 'waiter',
        operationType: 'bump_order',
        deviceId: 'dev_1',
        syncStatus: 'waiting_for_internet',
        printStatus: 'not_applicable',
        bumpSyncStatus: 'waiting',
        retryCount: 0,
        createdAt: '2026-01-01T10:00:00.000Z',
      },
      {
        eventId: 'a1',
        localRecordId: 'a1',
        portal: 'waiter',
        operationType: 'table_add_items',
        deviceId: 'dev_1',
        syncStatus: 'waiting_for_internet',
        printStatus: 'printed_locally',
        bumpSyncStatus: 'none',
        retryCount: 0,
        createdAt: '2026-01-01T10:01:00.000Z',
      },
      {
        eventId: 'c1',
        localRecordId: 'c1',
        portal: 'waiter',
        operationType: 'create_order',
        deviceId: 'dev_1',
        syncStatus: 'waiting_for_internet',
        printStatus: 'printed_locally',
        bumpSyncStatus: 'none',
        retryCount: 0,
        createdAt: '2026-01-01T10:02:00.000Z',
      },
    ];
    const sorted = sortSyncEntriesByDependency(entries);
    assert.deepEqual(
      sorted.map((s) => s.operationType),
      ['create_order', 'table_add_items', 'bump_order'],
    );
  });
});

describe('WhatsApp Order Parser & Schema-Safe Mapper', () => {
  const catalog: MenuItem[] = [
    {
      id: 'karahi_1',
      name: 'Special Mutton Karahi',
      categoryId: 'karahi',
      categoryName: 'Karahi',
      pricePkr: 2300,
      available: true,
    },
    {
      id: 'naan_1',
      name: 'Garlic Naan',
      categoryId: 'tandoor',
      categoryName: 'Tandoor',
      pricePkr: 80,
      available: true,
    },
  ];

  it('produces deterministic fingerprints for duplicate WhatsApp detection', () => {
    const fp1 = computeWhatsAppOrderFingerprint('  2x Garlic Naan\nPhone: 03001234567  ');
    const fp2 = computeWhatsAppOrderFingerprint('2x garlic naan   phone: 03001234567');
    assert.equal(fp1, fp2);
    assert.ok(fp1.length >= 8);
  });

  it('uses trusted catalog pricing for matched items and flags unknown items as unresolved without inventing prices', () => {
    const raw = `Name: Ali Khan
Phone: 03001234567
Address: Block 7 Gulshan
- 2x Garlic Naan @ Rs 10 = Rs 20
- 1x Mystery Special Platter`;
    const parsed = parseWhatsAppOrderText(raw, catalog, 150);
    assert.equal(parsed.items.length, 1);
    assert.equal(parsed.items[0].itemId, 'naan_1');
    assert.equal(parsed.items[0].unitPricePkr, 80, 'Must prefer trusted catalog price over pasted price');
    assert.equal(parsed.items[0].lineTotalPkr, 160);
    assert.equal(parsed.unresolvedItems.length, 1);
    assert.match(parsed.unresolvedItems[0].rawName, /Mystery Special Platter/i);
  });

  it('omits null bump_resolved_at from Supabase row payload and preserves soft-delete metadata', () => {
    const row = mapOrderToSupabaseRow(
      makeOrder({
        deletedAt: '2026-01-01T12:00:00.000Z',
        deletedBy: 'owner@dera.pk',
        deleteReason: 'Duplicate test order',
        revision: 3,
      }),
    );
    assert.equal('bump_resolved_at' in row, false, 'Unset bump_resolved_at must be omitted to avoid PGRST204');
    assert.equal(row.deleted_at, '2026-01-01T12:00:00.000Z');
    assert.equal(row.delete_reason, 'Duplicate test order');
    assert.equal(row.order_revision, 3);

    const mappedBack = mapSupabaseRowToOrder(row);
    assert.equal(mappedBack.deletedAt, '2026-01-01T12:00:00.000Z');
    assert.equal(mappedBack.deleteReason, 'Duplicate test order');
    assert.equal(mappedBack.revision, 3);
  });
});

describe('Migration 010 & Portal Financial Isolation Invariants', () => {
  it('Migration 010 adds bump_resolved_at, soft-delete RPC, financial REVOKEs, and schema cache reload', () => {
    const sql = fs.readFileSync(
      path.join(ROOT, 'supabase/migrations/010_offline_sync_bump_and_financial_security.sql'),
      'utf8',
    );
    assert.match(sql, /bump_resolved_at/i);
    assert.match(sql, /rpc_soft_delete_order\s*\(/i);
    assert.match(sql, /REVOKE ALL PRIVILEGES ON TABLE public\./i);
    assert.match(sql, /NOTIFY pgrst,\s*'reload schema'/i);
  });

  it('RiderApp strictly removes financial totals, formatPkr, and cash handover tab', () => {
    const riderSrc = fs.readFileSync(path.join(ROOT, 'src/components/RiderApp.tsx'), 'utf8');
    assert.equal(riderSrc.includes('formatPkr'), false, 'RiderApp must not format or display PKR totals');
    assert.equal(riderSrc.includes("type RiderTab = 'orders' | 'cash'"), false, 'RiderApp must not have a cash tab');
    assert.equal(riderSrc.includes('handleSubmitCashToCounter'), false, 'RiderApp must not contain cash handover handler');
    assert.match(riderSrc, /type RiderTab = 'orders' \| 'history'/);
  });

  it('CounterApp includes WhatsApp Bot tab, Sync History, and omits revenuePkr financial display', () => {
    const counterSrc = fs.readFileSync(path.join(ROOT, 'src/components/CounterApp.tsx'), 'utf8');
    assert.match(counterSrc, /counter-whatsapp-bot-tab/);
    assert.match(counterSrc, /WhatsAppOrderBotView/);
    assert.match(counterSrc, /PortalSyncHistoryModal/);
    assert.equal(counterSrc.includes('formatPkr(row.revenuePkr)'), false, 'CounterApp must not render revenuePkr');
  });

  it('WaiterApp includes offline Bump queue and Waiter Sync History modal', () => {
    const waiterSrc = fs.readFileSync(path.join(ROOT, 'src/components/WaiterApp.tsx'), 'utf8');
    assert.match(waiterSrc, /WAITER_BUMP_QUEUE_KEY/);
    assert.match(waiterSrc, /syncOfflineOpsViaServerProxy/);
    assert.match(waiterSrc, /waiter-sync-history-btn/);
    assert.match(waiterSrc, /PortalSyncHistoryModal/);
  });
});

describe('Server API Strict Role & Financial Access Enforcement', () => {
  it('blocks Counter, Waiter, and Rider from /api/admin/financials/summary and blocks Rider from /api/ops/orders & soft-delete', async () => {
    process.env.DERA_SERVER_IMPORT_ONLY = '1';
    const {app, __setServerAuthTestHooks, __resetServerAuthTestHooks} = await import('../../server');
    __setServerAuthTestHooks({
      verifyToken: async (token: string) => {
        if (token === 'owner-token') return {uid: 'u_owner', email: 'derashanwariresturantfastfood@gmail.com', email_verified: true};
        if (token === 'counter-token') return {uid: 'u_ctr', email: 'counter@dera.pk', email_verified: true};
        if (token === 'waiter-token') return {uid: 'u_wtr', email: 'waiter@dera.pk', email_verified: true};
        if (token === 'rider-token') return {uid: 'u_rdr', email: 'rider@dera.pk', email_verified: true};
        return null;
      },
      lookupDoc: async (collectionPath: string, docId: string) => {
        const key = `${collectionPath}/${docId}`;
        if (key.includes('counter@dera.pk')) {
          return {email: 'counter@dera.pk', active: true, status: 'active', role: 'counter', roles: ['counter']};
        }
        if (key.includes('waiter@dera.pk')) {
          return {email: 'waiter@dera.pk', active: true, status: 'active', role: 'waiter', roles: ['waiter']};
        }
        if (key.includes('rider@dera.pk')) {
          return {email: 'rider@dera.pk', active: true, status: 'active', role: 'rider', roles: ['rider']};
        }
        return null;
      },
    });

    const server = app.listen(0);
    try {
      const {port} = server.address() as AddressInfo;
      const base = `http://127.0.0.1:${port}`;

      // 1. Financial summary strictly blocked for non-owner roles
      for (const tok of ['counter-token', 'waiter-token', 'rider-token']) {
        const res = await fetch(`${base}/api/admin/financials/summary`, {
          headers: {Authorization: `Bearer ${tok}`},
        });
        assert.equal(res.status, 403, `Expected 403 for ${tok} on /api/admin/financials/summary, got ${res.status}`);
      }

      // Owner passes auth check (503 if SUPABASE_SECRET_KEY not configured in test env, never 401/403)
      const ownerFinRes = await fetch(`${base}/api/admin/financials/summary`, {
        headers: {Authorization: 'Bearer owner-token'},
      });
      assert.notEqual(ownerFinRes.status, 401);
      assert.notEqual(ownerFinRes.status, 403);

      // 2. Rider strictly blocked from /api/ops/orders
      const riderOrdersRes = await fetch(`${base}/api/ops/orders`, {
        headers: {Authorization: 'Bearer rider-token'},
      });
      assert.equal(riderOrdersRes.status, 403, 'Rider must be blocked with 403 on /api/ops/orders');

      // 3. Soft-delete strictly blocked for non-owner roles & requires deletion reason for Owner
      for (const tok of ['counter-token', 'waiter-token', 'rider-token']) {
        const res = await fetch(`${base}/api/ops/orders/soft-delete`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${tok}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({orderId: 'ord_1', reason: 'Test delete'}),
        });
        assert.equal(res.status, 403, `Expected 403 for ${tok} on /api/ops/orders/soft-delete`);
      }

      const ownerMissingReason = await fetch(`${base}/api/ops/orders/soft-delete`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer owner-token',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({orderId: 'ord_1', reason: ''}),
      });
      assert.equal(ownerMissingReason.status, 400, 'Owner soft-delete must require deletion reason');
    } finally {
      __resetServerAuthTestHooks();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
