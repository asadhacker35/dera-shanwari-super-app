import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import {afterEach, describe, it} from 'node:test';
import {
  __resetServerAuthTestHooks,
  __setServerAuthTestHooks,
  app,
  SUPER_ADMIN_EMAIL,
} from '../../server';
import {
  answerRestaurantQuestionLocally,
  evaluateAgentActionPlan,
  executeAgentPlan,
  parseLocalPosCommand,
  type AgentStoragePort,
} from '../../src/lib/aiAgentEngine';
import {canWaiterReleaseTable} from '../../src/lib/counterOperations';
import {
  buildOrderStageTransitionPatch,
  validateOrderStatusTransition,
} from '../../src/lib/orderDocumentRef';
import {buildRiderTransitionPatches} from '../../src/lib/riderDeliveryFlow';
import type {CashSession, DiningTable, MenuItem, OrderRecord, RestaurantSettings} from '../../src/types';

const ROOT = path.resolve(import.meta.dirname, '../..');
const ACTIVE_RULES = fs.readFileSync(path.join(ROOT, 'firestore.rules'), 'utf8');
const PROPOSED_RULES = fs.readFileSync(path.join(ROOT, 'firestore.rules.proposed'), 'utf8');

function extractBlock(rules: string, matchPath: string): string {
  const escaped = matchPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const startRx = new RegExp(`match\\s+${escaped}\\s*\\{`);
  const m = startRx.exec(rules);
  assert.ok(m, `Missing match block for ${matchPath}`);
  let depth = 0;
  let idx = m.index + m[0].length - 1;
  for (; idx < rules.length; idx += 1) {
    if (rules[idx] === '{') depth += 1;
    else if (rules[idx] === '}') {
      depth -= 1;
      if (depth === 0) return rules.slice(m.index, idx + 1);
    }
  }
  throw new Error(`Unclosed match block for ${matchPath}`);
}

async function withTestServer<T>(fn: (baseUrl: string) => Promise<T>): Promise<T> {
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  try {
    return await fn(baseUrl);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

const SAMPLE_MENU: MenuItem[] = [
  {
    id: 'item_karahi',
    name: 'Chicken Karahi',
    categoryId: 'cat_karahi',
    categoryName: 'Karahi',
    pricePkr: 1800,
    available: true,
    description: 'Authentic Shinwari karahi',
    imageUrl: '',
  },
  {
    id: 'item_naan',
    name: 'Roghni Naan',
    categoryId: 'cat_tandoor',
    categoryName: 'Tandoor',
    pricePkr: 80,
    available: true,
    description: 'Fresh tandoori naan',
    imageUrl: '',
  },
];

const SAMPLE_SETTINGS: RestaurantSettings = {
  id: 'default',
  name: 'Dera Shanwari',
  urduName: 'ڈیرہ شنواری',
  descriptor: 'Restaurant & Fast Food',
  logoUrl: '',
  officialWhatsApp: '923001234567',
  phone: '03001234567',
  address: 'Main GT Road',
  openingHours: '12:00 PM - 2:00 AM',
  deliveryAreas: 'City Center',
  taxPercent: 0,
  defaultDeliveryFeePkr: 150,
  deliveryFeePresets: [100, 150, 200],
  allowCustomDeliveryFee: true,
  paymentMethods: ['Cash', 'EasyPaisa', 'JazzCash'],
  receiptFooter: 'Thank you for dining with Dera Shanwari!',
  prepTargetMinutes: 25,
  language: 'en',
  printerPaperWidth: '80mm',
  autoPrintOnAccept: false,
  autoPrintWebOrders: false,
  localBridgeUrl: '',
  openingCashPkr: 0,
};

const SAMPLE_TABLES: DiningTable[] = [
  {id: 'table_1', floorId: 'hall', number: '1', shape: 'square', seats: 4, status: 'free'},
  {
    id: 'table_2',
    floorId: 'hall',
    number: '2',
    shape: 'square',
    seats: 4,
    status: 'occupied',
    activeOrderId: 'ord_t2',
  },
];

afterEach(() => {
  __resetServerAuthTestHooks();
});

describe('Final Security Audit — All 15 Minimum Firestore & Backend Security Scenarios', () => {
  it('Scenario 1 & 2: Public menu read allowed; unauthorized menu modification denied', () => {
    for (const [label, rules] of [
      ['firestore.rules', ACTIVE_RULES],
      ['firestore.rules.proposed', PROPOSED_RULES],
    ] as const) {
      for (const col of ['/menuCategories/{categoryId}', '/menuItems/{itemId}', '/publicSettings/{docId}']) {
        const block = extractBlock(rules, col);
        assert.match(block, /allow get, list: if true;/, `${label} ${col} must allow public read`);
        assert.doesNotMatch(block, /allow (create|update|delete|write): if true;/, `${label} ${col} must deny public write`);
        assert.match(block, /(canManageMenu|canManageOffers|isAdmin)\(\)/, `${label} ${col} must restrict writes to authorized managers/admins`);
      }
      // Security High: draft offer public nahi, sirf published offer public hai.
      const offerBlock = extractBlock(rules, '/dailyOffers/{offerId}');
      assert.match(offerBlock, /resource\.data\.published == true/, `${label} draft offer public nahi hona chahiye`);
      assert.doesNotMatch(offerBlock, /allow get, list: if true;/, `${label} offer list public nahi honi chahiye`);
    }
  });

  it('Scenario 3 & 4: Server-authoritative POST /api/orders/create recomputes prices & rejects tampered/invalid orders', async () => {
    const savedOrders = new Map<string, {orderDoc: Record<string, unknown>; trackingDoc: Record<string, unknown>}>();
    let seqCounter = 0;

    __setServerAuthTestHooks({
      verifyToken: async (tok) => {
        if (tok === 'cust-alice-token') return {uid: 'uid_alice', email: 'alice@example.com', email_verified: true};
        return null;
      },
      orderStore: {
        getCatalog: async () => ({
          menuItems: [
            {id: 'item_karahi', name: 'Chicken Karahi', pricePkr: 1800, available: true},
            {id: 'item_naan', name: 'Roghni Naan', pricePkr: 80, available: true},
          ],
          dailyOffers: [],
          settings: {
            defaultDeliveryFeePkr: 150,
            taxPercent: 0,
            minDeliveryOrderPkr: 0,
            pauseOnlineOrders: false,
            blockedPhones: ['03119999999'],
          },
        }),
        getExistingOrder: async (id) => savedOrders.get(id)?.orderDoc ?? null,
        nextDailyOrderSequence: async () => ++seqCounter,
        saveOrder: async (id, orderDoc, trackingDoc) => {
          savedOrders.set(id, {orderDoc, trackingDoc});
        },
      },
    });

    await withTestServer(async (baseUrl) => {
      // Scenario 3: Valid order creation with attempted client price forgery (client sends unitPricePkr: 1, totalPkr: 1)
      const validResp = await fetch(`${baseUrl}/api/orders/create`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer cust-alice-token',
          'X-Idempotency-Key': 'ord_valid_0001',
        },
        body: JSON.stringify({
          clientOrderId: 'ord_valid_0001',
          orderType: 'delivery',
          customerName: 'Alice Customer',
          customerPhone: '03001234567',
          deliveryAddress: 'House 12, Street 4, Rawalpindi',
          paymentMethod: 'Cash on Delivery',
          totalPkr: 1, // forged client total MUST be ignored
          paymentStatus: 'paid', // forged paymentStatus MUST be ignored
          items: [
            {itemId: 'item_karahi', name: 'Chicken Karahi', quantity: 1, unitPricePkr: 1},
            {itemId: 'item_naan', name: 'Roghni Naan', quantity: 2, unitPricePkr: 1},
          ],
        }),
      });
      assert.equal(validResp.status, 201);
      const validJson = (await validResp.json()) as {
        ok: boolean;
        orderId: string;
        subtotalPkr: number;
        deliveryFeePkr: number;
        totalPkr: number;
        status: string;
      };
      assert.equal(validJson.ok, true);
      assert.equal(validJson.subtotalPkr, 1960); // 1800 + 2*80 (server catalog truth!)
      assert.equal(validJson.deliveryFeePkr, 150);
      assert.equal(validJson.totalPkr, 2110);
      assert.equal(validJson.status, 'new');

      const stored = savedOrders.get('ord_valid_0001')!;
      assert.equal(stored.orderDoc.paymentStatus, 'unpaid'); // forged 'paid' ignored
      assert.equal(stored.orderDoc.paidPkr, 0);
      assert.equal(stored.orderDoc.customerUid, 'uid_alice');
      // Security High: public tracking mein customer pehchan/phone/GPS nahi.
      assert.equal(stored.trackingDoc.customerUid, undefined);
      assert.equal(stored.trackingDoc.customerPhone, undefined);

      // Duplicate submission with same idempotency key returns duplicate=true and does NOT increment sequence
      const dupResp = await fetch(`${baseUrl}/api/orders/create`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Idempotency-Key': 'ord_valid_0001',
        },
        body: JSON.stringify({
          clientOrderId: 'ord_valid_0001',
          orderType: 'delivery',
          customerName: 'Alice Customer',
          customerPhone: '03001234567',
          deliveryAddress: 'House 12, Street 4, Rawalpindi',
          paymentMethod: 'Cash on Delivery',
          items: [{itemId: 'item_karahi', quantity: 1}],
        }),
      });
      assert.equal(dupResp.status, 200);
      const dupJson = (await dupResp.json()) as {duplicate?: boolean};
      assert.equal(dupJson.duplicate, true);
      assert.equal(seqCounter, 1);

      // Scenario 4: Invalid/unknown menu item rejected (400)
      const invalidItemResp = await fetch(`${baseUrl}/api/orders/create`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({
          clientOrderId: 'ord_invalid_0002',
          orderType: 'delivery',
          customerName: 'Attacker',
          customerPhone: '03001234567',
          deliveryAddress: 'Street 9, Lahore',
          paymentMethod: 'Cash on Delivery',
          items: [{itemId: 'fake_free_item', name: 'Free Gold', quantity: 1}],
        }),
      });
      assert.equal(invalidItemResp.status, 400);

      // Scenario 4b: Blocked phone rejected (403)
      const blockedResp = await fetch(`${baseUrl}/api/orders/create`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({
          clientOrderId: 'ord_blocked_0003',
          orderType: 'delivery',
          customerName: 'Blocked Caller',
          customerPhone: '03119999999',
          deliveryAddress: 'Street 9, Lahore',
          paymentMethod: 'Cash on Delivery',
          items: [{itemId: 'item_karahi', quantity: 1}],
        }),
      });
      assert.equal(blockedResp.status, 403);
    });
  });

  it('Scenario 5 & 6: Customer isolated to own orders and cannot forge paymentStatus="paid" or tamper totalPkr', () => {
    for (const [label, rules] of [
      ['firestore.rules', ACTIVE_RULES],
      ['firestore.rules.proposed', PROPOSED_RULES],
    ] as const) {
      const ordersBlock = extractBlock(rules, '/orders/{orderId}');
      // Customer read strictly requires isOwningCustomer(resource.data)
      assert.match(ordersBlock, /allow get:[\s\S]*?isOwningCustomer\(resource\.data\)/, `${label}: customer get isolated`);
      assert.match(ordersBlock, /allow list:[\s\S]*?isOwningCustomer\(resource\.data\)/, `${label}: customer list isolated`);
      // Customer payment-proof update strictly forces verification_pending (NEVER paid) and forbids totalPkr/items/paidPkr
      assert.match(
        ordersBlock,
        /request\.resource\.data\.paymentStatus == 'verification_pending'/,
        `${label}: customer update must lock paymentStatus to verification_pending`,
      );
      // Verify no customer update branch includes totalPkr, subtotalPkr, paidPkr, or items
      const customerSection = ordersBlock.slice(ordersBlock.indexOf('Customer payment proof resubmission'));
      assert.equal(customerSection.includes("'totalPkr'"), false, `${label}: customer must not update totalPkr`);
      assert.equal(customerSection.includes("'subtotalPkr'"), false, `${label}: customer must not update subtotalPkr`);
      assert.equal(customerSection.includes("'paidPkr'"), false, `${label}: customer must not update paidPkr`);
      assert.equal(customerSection.includes("'items'"), false, `${label}: customer must not update items`);
    }
  });

  it('Scenario 7: Public cannot cancel arbitrary orders; server & rules enforce ownership + 5-minute cancel window', async () => {
    // Rules check: no anonymous cancel on publicOrderTracking, and 5-minute timestamp guard exists
    const activeTracking = extractBlock(ACTIVE_RULES, '/publicOrderTracking/{orderId}');
    assert.match(activeTracking, /isOwningCustomer\(resource\.data\)/);
    assert.match(activeTracking, /isWithinCustomerCancelWindow\(resource\.data\)/);
    const proposedTracking = extractBlock(PROPOSED_RULES, '/publicOrderTracking/{orderId}');
    assert.match(proposedTracking, /allow create: if isStaff\(\) && trackingHasNoSensitiveFields\(request\.resource\.data\);/);
    assert.match(ACTIVE_RULES, /request\.time <= data\.createdAtTs \+ duration\.value\(5, 'm'\)/);

    const nowMs = Date.now();
    const ordersMap = new Map<string, Record<string, unknown>>([
      [
        'ord_recent_1',
        {
          id: 'ord_recent_1',
          customerUid: 'uid_alice',
          status: 'new',
          createdAt: new Date(nowMs - 90_000).toISOString(), // 1.5 mins ago
        },
      ],
      [
        'ord_expired_2',
        {
          id: 'ord_expired_2',
          customerUid: 'uid_alice',
          status: 'new',
          createdAt: new Date(nowMs - 6 * 60_000).toISOString(), // 6 mins ago (> 5m)
        },
      ],
      [
        'ord_preparing_3',
        {
          id: 'ord_preparing_3',
          customerUid: 'uid_alice',
          status: 'preparing',
          createdAt: new Date(nowMs - 60_000).toISOString(), // 1 min ago, already preparing
        },
      ],
    ]);

    __setServerAuthTestHooks({
      verifyToken: async (tok) => {
        if (tok === 'alice-tok') return {uid: 'uid_alice', email: 'alice@example.com', email_verified: true};
        if (tok === 'bob-tok') return {uid: 'uid_bob', email: 'bob@example.com', email_verified: true};
        if (tok === 'owner-tok') return {uid: 'uid_owner', email: SUPER_ADMIN_EMAIL, email_verified: true};
        return null;
      },
      orderStore: {
        getCatalog: async () => ({menuItems: [], dailyOffers: [], settings: {defaultDeliveryFeePkr: 150}}),
        getExistingOrder: async (id) => ordersMap.get(id) ?? null,
        nextDailyOrderSequence: async () => 1,
        saveOrder: async () => {},
        cancelOrder: async (id, patch) => {
          const cur = ordersMap.get(id);
          if (cur) ordersMap.set(id, {...cur, ...patch});
        },
      },
    });

    await withTestServer(async (baseUrl) => {
      // Unauthenticated public visitor -> 401
      const unauth = await fetch(`${baseUrl}/api/orders/cancel`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({orderId: 'ord_recent_1'}),
      });
      assert.equal(unauth.status, 401);

      // Different customer (Bob) trying to cancel Alice's order -> 403
      const wrongUser = await fetch(`${baseUrl}/api/orders/cancel`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json', Authorization: 'Bearer bob-tok'},
        body: JSON.stringify({orderId: 'ord_recent_1'}),
      });
      assert.equal(wrongUser.status, 403);

      // Alice trying to cancel after 5-minute window -> 403
      const expired = await fetch(`${baseUrl}/api/orders/cancel`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json', Authorization: 'Bearer alice-tok'},
        body: JSON.stringify({orderId: 'ord_expired_2'}),
      });
      assert.equal(expired.status, 403);

      // Alice trying to cancel order already preparing -> 409
      const prep = await fetch(`${baseUrl}/api/orders/cancel`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json', Authorization: 'Bearer alice-tok'},
        body: JSON.stringify({orderId: 'ord_preparing_3'}),
      });
      assert.equal(prep.status, 409);

      // Alice cancelling her own eligible order within 5 minutes -> 200
      const okCancel = await fetch(`${baseUrl}/api/orders/cancel`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json', Authorization: 'Bearer alice-tok'},
        body: JSON.stringify({orderId: 'ord_recent_1'}),
      });
      assert.equal(okCancel.status, 200);
      assert.equal(ordersMap.get('ord_recent_1')?.status, 'cancelled');

      // Owner cancelling even an expired/preparing order -> 200
      const ownerCancel = await fetch(`${baseUrl}/api/orders/cancel`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json', Authorization: 'Bearer owner-tok'},
        body: JSON.stringify({orderId: 'ord_expired_2'}),
      });
      assert.equal(ownerCancel.status, 200);
      assert.equal(ordersMap.get('ord_expired_2')?.status, 'cancelled');
    });
  });

  it('Scenario 8: Waiter cannot release occupied table', () => {
    assert.equal(canWaiterReleaseTable({isAuthorizedAdmin: false, canReleaseTablesFlag: false}), false);
    assert.equal(canWaiterReleaseTable({isAuthorizedAdmin: false, canReleaseTablesFlag: undefined}), false);
    for (const rules of [ACTIVE_RULES, PROPOSED_RULES]) {
      const tablesBlock = extractBlock(rules, '/tables/{tableId}');
      assert.match(tablesBlock, /resource\.data\.status != 'occupied'/);
      assert.match(
        tablesBlock,
        /request\.resource\.data\.status != 'free'|!\(request\.resource\.data\.status in \['free', 'available', 'cleaning'\]\)/,
      );
    }
  });

  it('Scenario 9: Counter, Waiter, and Rider denied access to private financial collections & reports', () => {
    for (const [label, rules] of [
      ['firestore.rules', ACTIVE_RULES],
      ['firestore.rules.proposed', PROPOSED_RULES],
    ] as const) {
      for (const col of ['/khataTransactions/{txId}', '/expenses/{expenseId}', '/cashSessions/{sessionId}']) {
        const block = extractBlock(rules, col);
        assert.equal(block.includes('isCounter()'), false, `${label} ${col} must NOT allow Counter access`);
        assert.equal(block.includes('isWaiter()'), false, `${label} ${col} must NOT allow Waiter access`);
        assert.equal(block.includes('isRider()'), false, `${label} ${col} must NOT allow Rider access`);
        assert.match(block, /allow get, list: if isAdmin\(\);/);
        assert.match(block, /allow create, update: if isAdmin\(\);/);
        assert.match(block, /allow delete: if isOwner\(\);/);
      }
      const privBlock = extractBlock(rules, '/private/{privDoc}');
      assert.match(privBlock, /allow read, write: if isOwner\(\);/);
    }

    // Verify AdminDataContext never subscribes Counter to khataTransactions, expenses, or cashSessions
    const ctxSrc = fs.readFileSync(path.join(ROOT, 'src/context/AdminDataContext.tsx'), 'utf8');
    const counterBranchStart = ctxSrc.indexOf('if (canAttachAdmin || canAttachCounter)');
    const adminBranchStart = ctxSrc.indexOf('if (canAttachAdmin) {', counterBranchStart);
    assert.ok(counterBranchStart > 0 && adminBranchStart > counterBranchStart);
    const counterOnlySection = ctxSrc.slice(counterBranchStart, adminBranchStart);
    assert.equal(counterOnlySection.includes("'khataTransactions'"), false);
    assert.equal(counterOnlySection.includes("'expenses'"), false);
    assert.equal(counterOnlySection.includes("'cashSessions'"), false);
  });

  it('Scenario 10 & 11: Rider isolated strictly to assigned deliveries and cannot modify payments or read finances', () => {
    for (const [label, rules] of [
      ['firestore.rules', ACTIVE_RULES],
      ['firestore.rules.proposed', PROPOSED_RULES],
    ] as const) {
      const ordersBlock = extractBlock(rules, '/orders/{orderId}');
      // Rider get/list MUST require resource.data.riderId == request.auth.uid (never global isStaff() read)
      assert.doesNotMatch(ordersBlock, /allow get: if isStaff\(\)/, `${label}: Rider must not read all orders`);
      assert.doesNotMatch(ordersBlock, /allow list: if isStaff\(\)/, `${label}: Rider must not list all orders`);
      // Naya hukum (27 Dec): chal raha order canReadRunningOrder() se milta hai.
      // Rider branch wahan apni delivery (riderId == uid) aur sirf ready/dispatched
      // par band hai, purani inline shakal se zyada sakht. Dono shaklon mein rider
      // ki bandish lazmi check hoti hai, test kamzor nahi hua.
      if (ordersBlock.includes('canReadRunningOrder(resource.data)')) {
        assert.match(ordersBlock, /allow get: if isAdmin\(\)[\s\S]*?canReadRunningOrder\(resource\.data\)/);
        assert.match(ordersBlock, /allow list: if isAdmin\(\)[\s\S]*?canReadRunningOrder\(resource\.data\)/);
        const fnStart = rules.indexOf('function canReadRunningOrder(data)');
        assert.ok(fnStart > 0, `${label}: canReadRunningOrder missing`);
        const fnBody = rules.slice(fnStart, rules.indexOf('function canReleaseTables()', fnStart));
        assert.match(fnBody, /isRider\(\)[\s\S]*?data\.riderId == request\.auth\.uid[\s\S]*?data\.status in \['ready', 'dispatched'\]/);
        // Operational role mein rider/waiter ghus jaye to woh saare chal rahe
        // order parh sakega, ye bandish bhi pakki check hai.
        const opStart = rules.indexOf('function isOperationalRole()');
        assert.ok(opStart > 0, `${label}: isOperationalRole missing`);
        const opBody = rules.slice(opStart, rules.indexOf('}', opStart));
        assert.equal(opBody.includes("'rider'"), false, `${label}: rider operational role mein nahi hona chahiye`);
        assert.equal(opBody.includes("'waiter'"), false, `${label}: waiter operational role mein nahi hona chahiye`);
      } else {
        assert.match(ordersBlock, /allow get:[\s\S]*?\(isRider\(\) && resource\.data\.riderId == request\.auth\.uid\)/);
        assert.match(ordersBlock, /allow list:[\s\S]*?\(isRider\(\) && resource\.data\.riderId == request\.auth\.uid\)/);
      }
      // Rider cannot create orders
      assert.equal(ordersBlock.includes('allow create: if (isAdmin() || isOperationalRole() || isWaiterRole())'), true);

      // Rider cannot read restaurantSettings or settings
      const rsBlock = extractBlock(rules, '/restaurantSettings/{docId}');
      assert.equal(rsBlock.includes('isRider()'), false);
      assert.equal(rsBlock.includes('isStaff()'), false);

      // Rider assignments: cannot self-assign (create) or modify riderId/orderId/totalPkr/paymentStatus/paymentMethod
      const assignBlock = extractBlock(rules, '/riderAssignments/{assignmentId}');
      assert.match(assignBlock, /allow create: if isAdmin\(\) \|\| isCounter\(\);/);
      assert.equal(assignBlock.includes("'riderId'") && /hasOnly\(\[[^\]]*'riderId'/.test(assignBlock), false, 'riderId rider update hasOnly mein nahi hona chahiye');
      assert.equal(assignBlock.includes("'totalPkr'") && /hasOnly\(\[[^\]]*'totalPkr'/.test(assignBlock), false, 'totalPkr rider update hasOnly mein nahi hona chahiye');
      assert.equal(assignBlock.includes("'paymentStatus'") && /hasOnly\(\[[^\]]*'paymentStatus'/.test(assignBlock), false, 'paymentStatus rider update hasOnly mein nahi hona chahiye');
    }

    // Verify customer profiles block unauthenticated overwrite and financial field tampering
    for (const rules of [ACTIVE_RULES, PROPOSED_RULES]) {
      const custBlock = extractBlock(rules, '/customers/{customerId}');
      assert.match(custBlock, /request\.resource\.data\.customerUid == request\.auth\.uid/);
      assert.equal(custBlock.includes("'khataBalancePkr'"), false);
      assert.equal(custBlock.includes("'totalSpentPkr'"), false);
    }
  });

  it('Scenario 12, 13, 14 & 15: Owner-only permissions/deletes, immutable audit logs, and default-deny catch-all', () => {
    for (const [label, rules] of [
      ['firestore.rules', ACTIVE_RULES],
      ['firestore.rules.proposed', PROPOSED_RULES],
    ] as const) {
      // Scenario 12: Only Owner can mutate staff permissions; active status enforced.
      // admins aur menuManagers poori tarah owner-only hain.
      for (const acl of ['/admins/{adminId}', '/menuManagers/{emailId}']) {
        const block = extractBlock(rules, acl);
        assert.match(block, /allow create, update, delete: if isOwner\(\);/, `${label} ${acl} must be owner-only`);
      }
      // authorizedEmails mein Team F ki pending darkhwast wali aik hi
      // istisna hai: naya sign-in sirf apni pending darkhwast bana sakta
      // hai. Approve, reject, suspend sab update hai aur update/delete
      // sirf Owner ka hai. Pin sakht hai, bandish dheeli nahi hui:
      // allow lines ki poori list gin kar pin hai, koi chhupi hui extra
      // allow write/update line ghus jaye to test fail hoga.
      const authBlock = extractBlock(rules, '/authorizedEmails/{emailId}');
      const authAllowLines = authBlock
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line.startsWith('allow '));
      assert.deepEqual(
        authAllowLines,
        [
          'allow get: if isAdmin() || (hasVerifiedEmail() && callerEmail() == emailId.lower());',
          'allow list: if isAdmin();',
          'allow create: if isOwner()',
          'allow update, delete: if isOwner();',
        ],
        `${label} authorizedEmails allow lines badal gayi hain`,
      );
      assert.match(
        authBlock,
        /allow create: if isOwner\(\)\s*\|\| isValidSelfPendingStaffRequest\(emailId, request\.resource\.data\);/,
        `${label} authorizedEmails create sirf Owner ya apni pending darkhwast`,
      );
      // isOwner sirf aik pakki email hai, admin role is mein ghus jaye
      // to approve ka haq phail jayega, ye bhi pin hai.
      assert.match(
        rules,
        /function isOwner\(\) \{\s*return hasVerifiedEmail\(\)\s*&& callerEmail\(\) == 'derashanwariresturantfastfood@gmail\.com';\s*\}/,
        `${label} isOwner sirf owner email hona chahiye`,
      );
      // Pending darkhwast ki asal sakhti poori pin hai. Mutant soch:
      // status active kar do, active true kar do, permission true kar
      // do, role mein admin jod do, doosre ki email par darkhwast banao,
      // hasOnly mein extra field jod do, har aik par ye pin fail hoga.
      const fnStart = rules.indexOf('function isValidSelfPendingStaffRequest(emailId, data)');
      assert.ok(fnStart > 0, `${label}: isValidSelfPendingStaffRequest missing`);
      const fnEnd = rules.indexOf('function isValidSelfStaffApprovalNotification', fnStart);
      assert.ok(fnEnd > fnStart, `${label}: pending function ka aakhir nahi mila`);
      const pendingFn = rules.slice(fnStart, fnEnd);
      assert.match(pendingFn, /return hasVerifiedEmail\(\)/);
      assert.match(pendingFn, /callerEmail\(\) == emailId\.lower\(\)/);
      assert.match(pendingFn, /callerEmail\(\) != 'derashanwariresturantfastfood@gmail\.com'/);
      assert.match(
        pendingFn,
        /data\.keys\(\)\.hasOnly\(\['id', 'email', 'name', 'role', 'roles',\s*'canManageOffers', 'canReleaseTables', 'permissions', 'status',\s*'active', 'uid', 'photoUrl', 'notes', 'requestedPortal',\s*'approvalRequestedAt', 'createdBy', 'createdAt', 'updatedAt',\s*'lastLoginAt', 'lastActivityAt'\]\)/,
      );
      assert.match(pendingFn, /data\.id == callerEmail\(\)/);
      assert.match(pendingFn, /data\.email == callerEmail\(\)/);
      assert.match(pendingFn, /data\.uid == request\.auth\.uid/);
      assert.match(pendingFn, /data\.status == 'pending'/);
      assert.match(pendingFn, /data\.active == false/);
      assert.match(
        pendingFn,
        /data\.role in \['counter', 'waiter', 'rider', 'kitchen', 'manager'\]/,
      );
      // requestedPortal mein 'admin' portal ka naam hai, role nahi. Role
      // wali line upar exact pin hai, us mein owner/admin/accountant
      // ghus hi nahi sakta. Baqi function mein bhi ye role naam nahi.
      assert.equal(pendingFn.includes("'owner'"), false, `${label} pending role mein owner nahi`);
      assert.equal(pendingFn.includes("'accountant'"), false, `${label} pending role mein accountant nahi`);
      assert.match(pendingFn, /data\.roles == \[data\.role\]/);
      assert.match(pendingFn, /data\.canManageOffers == false/);
      assert.match(pendingFn, /data\.canReleaseTables == false/);
      assert.match(pendingFn, /data\.permissions is map/);
      assert.match(pendingFn, /!data\.permissions\.values\(\)\.hasAny\(\[true\]\)/);
      assert.match(
        pendingFn,
        /data\.requestedPortal in \['admin', 'counter', 'waiter', 'rider', 'kitchen'\]/,
      );
      assert.match(pendingFn, /data\.createdBy == 'self-sign-in'/);
      assert.match(rules, /get\(staffAuthDocPath\(\)\)\.data\.active == true/);
      assert.match(rules, /get\(staffAuthDocPath\(\)\)\.data\.status == 'active'/);

      // Scenario 13: Only Owner can delete protected records
      for (const col of ['/orders/{orderId}', '/customers/{customerId}', '/expenses/{expenseId}', '/cashSessions/{sessionId}', '/khataTransactions/{txId}', '/riders/{riderId}', '/waiters/{waiterId}']) {
        const block = extractBlock(rules, col);
        assert.match(block, /allow delete: if isOwner\(\);/, `${label} ${col} delete must be owner-only`);
      }

      // Scenario 14: Audit logs immutable
      for (const logCol of ['/auditLogs/{logId}', '/permissionAuditLogs/{logId}', '/backupLogs/{logId}', '/aiActionLogs/{logId}']) {
        const block = extractBlock(rules, logCol);
        assert.match(block, /allow update, delete: if false;/, `${label} ${logCol} must be immutable`);
      }

      // Scenario 15: Default deny for all unknown collections
      const catchAll = extractBlock(rules, '/{document=**}');
      assert.match(catchAll, /allow read, write: if false;/, `${label} must end with default deny`);
    }
  });
});

describe('Final Security Audit — AI Assistant & Cash Drawer (All 4 Required Phrases + Safety Gates)', () => {
  const REQUIRED_PHRASES = [
    '5000 cash add karo',
    'Cash drawer mein Rs 5000 add karo',
    'Opening cash 5000 set karo',
    'Daraz cash 5000 add karo',
    'Cash drawer mein Rs 5,000 add karo',
  ];

  it('interprets all 4 required Cash Drawer commands + comma PKR format accurately', () => {
    for (const phrase of REQUIRED_PHRASES) {
      const parsed = parseLocalPosCommand(phrase, SAMPLE_MENU, SAMPLE_TABLES, []);
      assert.ok(parsed, `Failed to parse: "${phrase}"`);
      assert.equal(parsed.type, 'set_opening_cash', `Wrong action type for "${phrase}"`);
      assert.equal(parsed.amountPkr, 5000, `Wrong amount for "${phrase}"`);
    }
  });

  it('requires explicit Owner confirmation before saving, updates Cash Drawer & Settings consistently, prevents duplicates, and denies non-owners', async () => {
    const writes: Array<{col: string; id: string; data: Record<string, unknown>}> = [];
    const cashSessionsState: CashSession[] = [];
    const auditLogs: string[] = [];

    // Mirror exact deterministic Cash Drawer persistence contract from aiAgentFirebase.ts
    const storage: AgentStoragePort = {
      createTableOrderTx: async () => ({ok: false, error: 'unused'}),
      addItemsToTableTx: async () => ({ok: false, error: 'unused'}),
      updateOrRemoveTableItemsTx: async () => ({ok: false, error: 'unused'}),
      occupyTableTx: async () => ({ok: false, error: 'unused'}),
      freeTableOnlyTx: async () => ({ok: false, error: 'unused'}),
      shiftTableTx: async () => ({ok: false, error: 'unused'}),
      settleAndFreeTableTx: async () => ({ok: false, error: 'unused'}),
      createWalkinOrder: async () => undefined,
      assignRiderAndNotify: async () => ({ok: false, error: 'unused'}),
      printOrder: async () => ({attempted: false, printerConnected: false, mode: 'skipped', message: ''}),
      undoActionTx: async () => ({ok: false, message: 'unused'}),
      setOpeningCashTx: async ({amountPkr, actorEmail}) => {
        const nowIso = '2026-12-24T10:00:00.000Z';
        writes.push({col: 'restaurantSettings', id: 'default', data: {openingCashPkr: amountPkr, updatedAt: nowIso}});
        writes.push({col: 'restaurantSettings/default/private', id: 'config', data: {openingCashPkr: amountPkr, updatedAt: nowIso}});
        const openSession = cashSessionsState.find((s) => s.status === 'open');
        const sessionId = openSession ? openSession.id : 'cash_2026-12-24';
        if (openSession) {
          openSession.openingBalancePkr = amountPkr;
        } else {
          cashSessionsState.push({
            id: sessionId,
            openedBy: actorEmail,
            openingBalancePkr: amountPkr,
            cashInPkr: 0,
            cashOutPkr: 0,
            status: 'open',
            openedAt: nowIso,
          });
        }
        writes.push({col: 'cashSessions', id: sessionId, data: {openingBalancePkr: amountPkr}});
        return {ok: true, sessionId, message: `Cash Drawer & Settings updated to Rs ${amountPkr.toLocaleString()}.`};
      },
      writeAuditLog: async (log) => {
        auditLogs.push(log.id);
      },
    };

    // Also verify aiAgentFirebase.ts syncs private/config & uses deterministic daily session ID
    const fbAgentSrc = fs.readFileSync(path.join(ROOT, 'src/lib/aiAgentFirebase.ts'), 'utf8');
    assert.match(fbAgentSrc, /restaurantSettings\/default\/private/);
    assert.match(fbAgentSrc, /const sessionId = `cash_\$\{todayKey\}`;/);

    // 1. Unauthorized Counter/Manager/Waiter/Kitchen MUST be blocked
    for (const role of ['cashier', 'manager', 'waiter', 'kitchen'] as const) {
      const deniedPlan = evaluateAgentActionPlan({
        action: {type: 'set_opening_cash', amountPkr: 5000, confirmed: true},
        rawPrompt: '5000 cash add karo',
        actorUid: `uid_${role}`,
        role,
        isOwner: false,
        menuItems: SAMPLE_MENU,
        tables: SAMPLE_TABLES,
        orders: [],
        riders: [],
        settings: SAMPLE_SETTINGS,
      });
      assert.equal(deniedPlan.status, 'denied', `${role} must be denied set_opening_cash`);
    }
    assert.equal(writes.length, 0, 'No database write may occur for unauthorized staff');

    // 2. Owner without confirmation -> MUST return needs_confirmation and write NOTHING
    const unconfirmedPlan = evaluateAgentActionPlan({
      action: {type: 'set_opening_cash', amountPkr: 5000},
      rawPrompt: 'Daraz cash 5000 add karo',
      actorUid: 'uid_owner',
      role: 'owner',
      isOwner: true,
      menuItems: SAMPLE_MENU,
      tables: SAMPLE_TABLES,
      orders: [],
      riders: [],
      settings: SAMPLE_SETTINGS,
    });
    assert.equal(unconfirmedPlan.status, 'needs_confirmation');
    assert.equal(writes.length, 0, 'Must NOT save before explicit confirmation');

    // 3. Owner after confirmation -> updates restaurantSettings/default, private/config, and cashSessions consistently
    const confirmedPlan = evaluateAgentActionPlan({
      action: {...unconfirmedPlan.action, confirmed: true},
      rawPrompt: 'Daraz cash 5000 add karo',
      actorUid: 'uid_owner',
      role: 'owner',
      isOwner: true,
      menuItems: SAMPLE_MENU,
      tables: SAMPLE_TABLES,
      orders: [],
      riders: [],
      settings: SAMPLE_SETTINGS,
    });
    assert.equal(confirmedPlan.status, 'ready');

    const res1 = await executeAgentPlan(
      confirmedPlan,
      {
        plan: confirmedPlan,
        actorEmail: SUPER_ADMIN_EMAIL,
        actorRole: 'owner',
        rawPrompt: 'Daraz cash 5000 add karo',
        menuItems: SAMPLE_MENU,
        tables: SAMPLE_TABLES,
        orders: [],
        expenses: [],
        riders: [],
        inventoryItems: [],
        settings: SAMPLE_SETTINGS,
        printerStatus: {serialConnected: false, serialName: null, bridgeOnline: false, directHardwareReady: false, modeLabel: 'browser'},
      },
      storage,
    );
    assert.equal(res1.badge, 'OPENING CASH SET');
    assert.equal(cashSessionsState.length, 1);
    assert.equal(cashSessionsState[0].openingBalancePkr, 5000);
    assert.ok(writes.some((w) => w.col === 'restaurantSettings' && w.id === 'default' && w.data.openingCashPkr === 5000));
    assert.ok(writes.some((w) => w.col === 'restaurantSettings/default/private' && w.id === 'config' && w.data.openingCashPkr === 5000));
    assert.equal(auditLogs.length, 1);

    // 4. Duplicate prevention: confirming again updates the SAME session instead of creating a second session
    await executeAgentPlan(
      confirmedPlan,
      {
        plan: confirmedPlan,
        actorEmail: SUPER_ADMIN_EMAIL,
        actorRole: 'owner',
        rawPrompt: '5000 cash add karo',
        menuItems: SAMPLE_MENU,
        tables: SAMPLE_TABLES,
        orders: [],
        expenses: [],
        riders: [],
        inventoryItems: [],
        settings: {...SAMPLE_SETTINGS, openingCashPkr: 5000},
        printerStatus: {serialConnected: false, serialName: null, bridgeOnline: false, directHardwareReady: false, modeLabel: 'browser'},
      },
      storage,
    );
    assert.equal(cashSessionsState.length, 1, 'Duplicate cashSessions must NOT be created');

    // 5. Local fallback answers live restaurant cash drawer query cleanly without HTTP 404 failure
    const fallbackAnswer = answerRestaurantQuestionLocally({
      prompt: 'Aaj ka cash drawer aur sales kitna hai?',
      isOwner: true,
      canViewSalesAndReports: true,
      orders: [],
      tables: SAMPLE_TABLES,
      expenses: [],
      riders: [],
      customers: [],
      authorizedEmails: [],
      settings: {...SAMPLE_SETTINGS, openingCashPkr: 5000},
      cashSessions: cashSessionsState,
      todayKey: '2026-12-24',
    });
    assert.match(fallbackAnswer, /5,000/);
  });
});

describe('Final Security Audit — End-to-End 5-Portal Order Lifecycle & Preservation Checks', () => {
  it('verifies monotonic order lifecycle new -> accepted -> preparing -> ready -> dispatched -> delivered -> completed', () => {
    const baseOrder: OrderRecord = {
      id: 'ord_e2e_1',
      firestoreDocId: 'ord_e2e_1',
      orderNumber: '#0001',
      channel: 'customer_web',
      orderType: 'delivery',
      status: 'pending',
      operationalState: 'NEW',
      orderRevision: 1,
      customerName: 'Bilal',
      customerPhone: '03001234567',
      items: [{lineId: 'l1', itemId: 'item_karahi', name: 'Chicken Karahi', quantity: 1, unitPricePkr: 1800, lineTotalPkr: 1800}],
      subtotalPkr: 1800,
      discountPkr: 0,
      taxPkr: 0,
      deliveryFeePkr: 150,
      extraChargesPkr: 0,
      totalPkr: 1950,
      paidPkr: 0,
      paymentMethod: 'Cash on Delivery',
      paymentStatus: 'unpaid',
      createdAt: '2026-12-24T10:00:00.000Z',
      updatedAt: '2026-12-24T10:00:00.000Z',
    };

    // Counter: NEW -> CONFIRMED -> PREPARING -> READY -> DISPATCHED
    let current = baseOrder;
    for (const [targetStage, expectedStatus] of [
      ['CONFIRMED', 'accepted'],
      ['PREPARING', 'preparing'],
      ['READY', 'ready'],
      ['DISPATCHED', 'dispatched'],
    ] as const) {
      assert.equal(validateOrderStatusTransition(current, targetStage).allowed, true);
      const res = buildOrderStageTransitionPatch({
        liveOrder: current,
        targetStage,
        actor: 'counter@example.com',
        nowIso: '2026-12-24T10:05:00.000Z',
      });
      assert.equal(res.orderPatch.status, expectedStatus);
      current = {
        ...current,
        status: res.orderPatch.status as OrderRecord['status'],
        operationalState: res.nextOperationalState,
        orderRevision: res.nextRevision,
      };
    }

    // Rider delivers COD order -> status becomes 'delivered' (NOT 'completed' until Counter collects COD!)
    const riderCodPatch = buildRiderTransitionPatches({
      assignment: {
        id: 'assign_ord_e2e_1',
        orderId: 'ord_e2e_1',
        orderNumber: '#0001',
        paymentStatus: 'unpaid',
        paymentMethod: 'Cash on Delivery',
        totalPkr: 1950,
      },
      nextStatus: 'delivered',
      nowIso: '2026-12-24T10:30:00.000Z',
      riderActor: 'rider1@example.com',
      eventId: 'evt_r_1',
    });
    assert.equal(riderCodPatch.orderPatch?.status, 'delivered');
    assert.equal('paymentStatus' in (riderCodPatch.orderPatch || {}), false, 'Rider must never modify paymentStatus');
    assert.equal('totalPkr' in (riderCodPatch.orderPatch || {}), false, 'Rider must never modify totalPkr');

    // Rider delivers Online Paid order -> completes cleanly without modifying paymentStatus
    const riderPaidPatch = buildRiderTransitionPatches({
      assignment: {
        id: 'assign_ord_e2e_2',
        orderId: 'ord_e2e_2',
        orderNumber: '#0002',
        paymentStatus: 'paid',
        paymentMethod: 'EasyPaisa',
        totalPkr: 1950,
      },
      nextStatus: 'delivered',
      nowIso: '2026-12-24T10:35:00.000Z',
      riderActor: 'rider1@example.com',
      eventId: 'evt_r_2',
    });
    assert.equal(riderPaidPatch.orderPatch?.status, 'completed');
    assert.equal('paymentStatus' in (riderPaidPatch.orderPatch || {}), false);
  });

  it('preserves Firebase project ID, Firestore DB ID, Owner email, Owner display name Nasir, and developer email', () => {
    const fbConfig = JSON.parse(fs.readFileSync(path.join(ROOT, 'firebase-applet-config.json'), 'utf8')) as {
      projectId: string;
      firestoreDatabaseId: string;
    };
    assert.equal(fbConfig.projectId, 'gen-lang-client-0720723059');
    assert.equal(fbConfig.firestoreDatabaseId, 'ai-studio-android-derashan-98dceec4-93fc-4e01-84ca-3f9b56493693');
    assert.equal(SUPER_ADMIN_EMAIL, 'derashanwariresturantfastfood@gmail.com');

    const staffView = fs.readFileSync(path.join(ROOT, 'src/components/StaffAccessView.tsx'), 'utf8');
    assert.match(staffView, /'Nasir'/);

    const devInfo = fs.readFileSync(path.join(ROOT, 'src/components/AboutDeveloperSection.tsx'), 'utf8');
    assert.match(devInfo, /asadhacker770@gmail\.com/);
    assert.match(devInfo, /Fan Studio 17/);
  });
});
