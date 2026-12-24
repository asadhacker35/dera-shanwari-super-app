import assert from 'node:assert/strict';
import test from 'node:test';
import {
  answerRestaurantQuestionLocally,
  evaluateAgentActionPlan,
  executeAgentPlan,
  isDeterministicFastPathEligible,
  parseLocalPosCommand,
  type AgentStoragePort,
  type AiPosAction,
} from '../../src/lib/aiAgentEngine';
import {safeApiJsonFetch} from '../../src/lib/apiClient';
import {LOCKED_OWNER_EMAIL} from '../../src/lib/adminResetHelpers';
import type {
  AiActionLog,
  AuthorizedStaffEmail,
  CustomerRecord,
  DiningTable,
  ExpenseRecord,
  MenuItem,
  OrderRecord,
  RestaurantSettings,
  RiderRecord,
} from '../../src/types';

const BASE_SETTINGS = {
  name: 'Dera Shanwari',
  defaultDeliveryFeePkr: 150,
  prepTargetMinutes: 20,
} as unknown as RestaurantSettings;

const SAMPLE_TABLES: DiningTable[] = [
  {id: 't1', number: '1', floorId: 'f1', floorName: 'Ground', seats: 4, shape: 'square', status: 'free'},
];

const SAMPLE_MENU: MenuItem[] = [
  {
    id: 'm1',
    name: 'Chicken Karahi',
    categoryName: 'Pakistani Food',
    pricePkr: 1600,
    available: true,
  } as MenuItem,
];

const SAMPLE_ORDERS: OrderRecord[] = [
  {
    id: 'ord_1',
    orderNumber: 'DS-1024',
    channel: 'customer_web',
    orderType: 'delivery',
    status: 'completed',
    customerName: 'Bilal Khan',
    customerPhone: '03001234567',
    items: [],
    subtotalPkr: 1600,
    discountPkr: 0,
    taxPkr: 0,
    deliveryFeePkr: 150,
    extraChargesPkr: 0,
    totalPkr: 1750,
    paidPkr: 1750,
    paymentMethod: 'Cash',
    paymentStatus: 'paid',
    createdAt: '2026-12-23T10:00:00.000Z',
    updatedAt: '2026-12-23T10:00:00.000Z',
  },
];

const SAMPLE_EXPENSES: ExpenseRecord[] = [
  {
    id: 'exp_1',
    title: 'Gas Cylinder Refill',
    category: 'Kitchen',
    amountPkr: 3500,
    dateKey: '2026-12-23',
    createdAt: '2026-12-23T09:00:00.000Z',
  } as ExpenseRecord,
];

const SAMPLE_STAFF: AuthorizedStaffEmail[] = [
  {
    id: LOCKED_OWNER_EMAIL,
    email: LOCKED_OWNER_EMAIL,
    name: 'Master Owner',
    role: 'owner',
    roles: ['owner'],
    status: 'active',
    active: true,
    createdBy: 'system',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'ali@gmail.com',
    email: 'ali@gmail.com',
    name: 'Ali Counter',
    role: 'counter',
    roles: ['counter', 'rider'],
    status: 'active',
    active: true,
    createdBy: LOCKED_OWNER_EMAIL,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
  },
];

const SAMPLE_RIDERS: RiderRecord[] = [
  {
    id: 'rid_1',
    name: 'Usman Rider',
    phone: '03110000001',
    status: 'approved',
    isOnline: true,
  },
];

const SAMPLE_CUSTOMERS: CustomerRecord[] = [
  {
    id: 'cust_1',
    name: 'Tariq Customer',
    phone: '03219998877',
    totalOrders: 4,
    khataBalancePkr: 500,
  },
];

function makeMockStorage() {
  const calls: string[] = [];
  const audits: AiActionLog[] = [];
  const port: AgentStoragePort = {
    async createTableOrderTx() {
      return {ok: false, error: 'unused'};
    },
    async addItemsToTableTx() {
      return {ok: false, error: 'unused'};
    },
    async updateOrRemoveTableItemsTx() {
      return {ok: false, error: 'unused'};
    },
    async occupyTableTx() {
      return {ok: false, error: 'unused'};
    },
    async freeTableOnlyTx() {
      return {ok: false, error: 'unused'};
    },
    async settleAndFreeTableTx() {
      return {ok: false, error: 'unused'};
    },
    async shiftTableTx() {
      return {ok: false, error: 'unused'};
    },
    async createWalkinOrder() {},
    async assignRiderAndNotify() {
      return {ok: false, error: 'unused'};
    },
    async printOrder() {
      return {attempted: false, printerConnected: false, mode: 'skipped', message: 'skipped'};
    },
    async undoActionTx() {
      return {ok: false, message: 'unused'};
    },
    async grantStaffAccessTx(p) {
      calls.push(`grant:${p.email}:${p.roles.join(',')}`);
      return {ok: true, message: `Granted ${p.roles.join(', ')} to ${p.email}`};
    },
    async deleteStaffAccessTx(p) {
      calls.push(`deleteStaff:${p.email}`);
      return {ok: true, message: `Removed ${p.email}`};
    },
    async deleteOrderTx(p) {
      calls.push(`deleteOrder:${p.order.id}`);
      return {ok: true, message: `Deleted ${p.order.orderNumber}`};
    },
    async deleteExpenseTx(p) {
      calls.push(`deleteExpense:${p.expenseId}`);
      return {ok: true, message: `Deleted ${p.title}`};
    },
    async deleteRiderTx(p) {
      calls.push(`deleteRider:${p.riderId}`);
      return {ok: true, message: `Deleted ${p.riderName}`};
    },
    async deleteCustomerTx(p) {
      calls.push(`deleteCustomer:${p.customerId}`);
      return {ok: true, message: `Deleted ${p.customerName}`};
    },
    async resetRecordsTx(p) {
      calls.push(`reset:${p.scope}`);
      return {ok: true, deletedCount: 12, message: `Cleared ${p.scope}`};
    },
    async addExpenseTx(p) {
      calls.push(`addExpense:${p.title}:${p.amountPkr}`);
      return {ok: true, expenseId: 'exp_new', message: `Saved ${p.title}`};
    },
    async updateMenuItemTx(p) {
      calls.push(`updateMenu:${p.menuItemId}:${p.pricePkr ?? ''}:${String(p.available ?? '')}`);
      return {ok: true, message: `Updated ${p.name}`};
    },
    async setOpeningCashTx(p) {
      calls.push(`openingCash:${p.amountPkr}`);
      return {ok: true, sessionId: 'cash_1', message: `Opening cash set to Rs ${p.amountPkr}`};
    },
    async writeAuditLog(log) {
      audits.push(log);
    },
  };
  return {port, calls, audits};
}

test('non-owner roles are denied for all Super Admin AI actions', () => {
  const adminActions: AiPosAction[] = [
    {type: 'grant_staff_access', targetEmail: 'new@gmail.com', staffRoles: ['counter']},
    {type: 'delete_staff_access', targetEmail: 'ali@gmail.com'},
    {type: 'delete_order_record', orderQuery: 'DS-1024'},
    {type: 'delete_expense_record', expenseTitle: 'Gas'},
    {type: 'delete_rider_record', riderName: 'Usman'},
    {type: 'delete_customer_record', customerName: 'Tariq'},
    {type: 'reset_records', resetScope: 'expenses'},
    {type: 'add_expense', expenseTitle: 'Ice', amountPkr: 500},
    {type: 'update_menu_item', menuItemName: 'Chicken Karahi', amountPkr: 1800},
    {type: 'set_opening_cash', amountPkr: 5000},
  ];

  for (const role of ['manager', 'cashier', 'waiter', 'kitchen'] as const) {
    for (const action of adminActions) {
      const plan = evaluateAgentActionPlan({
        action,
        rawPrompt: 'test',
        actorUid: 'u_staff',
        role,
        isOwner: false,
        tables: SAMPLE_TABLES,
        orders: SAMPLE_ORDERS,
        menuItems: SAMPLE_MENU,
        riders: SAMPLE_RIDERS,
        expenses: SAMPLE_EXPENSES,
        authorizedEmails: SAMPLE_STAFF,
        customers: SAMPLE_CUSTOMERS,
        settings: BASE_SETTINGS,
      });
      assert.equal(plan.status, 'denied', `Expected ${role} to be denied for ${action.type}`);
    }
  }
});

test('Master Super Admin email is permanently protected against delete_staff_access', () => {
  const plan = evaluateAgentActionPlan({
    action: {type: 'delete_staff_access', targetEmail: LOCKED_OWNER_EMAIL, confirmed: true},
    rawPrompt: 'remove master owner',
    actorUid: 'u_owner',
    role: 'owner',
    isOwner: true,
    tables: SAMPLE_TABLES,
    orders: SAMPLE_ORDERS,
    menuItems: SAMPLE_MENU,
    riders: SAMPLE_RIDERS,
    authorizedEmails: SAMPLE_STAFF,
    settings: BASE_SETTINGS,
  });
  assert.equal(plan.status, 'blocked');
  assert.match(plan.reason || '', /permanently locked/i);
});

test('Owner gets confirmation gate first, then executes grant, delete, and reset cleanly', async () => {
  const {port, calls, audits} = makeMockStorage();

  const cases: {action: AiPosAction; expectedCall: string; expectedBadge: string}[] = [
    {
      action: {type: 'grant_staff_access', targetEmail: 'zain@gmail.com', targetName: 'Zain', staffRoles: ['rider', 'counter']},
      expectedCall: 'grant:zain@gmail.com:rider,counter',
      expectedBadge: 'ACCESS GRANTED',
    },
    {
      action: {type: 'delete_staff_access', targetEmail: 'ali@gmail.com'},
      expectedCall: 'deleteStaff:ali@gmail.com',
      expectedBadge: 'STAFF REMOVED',
    },
    {
      action: {type: 'delete_order_record', orderQuery: 'DS-1024'},
      expectedCall: 'deleteOrder:ord_1',
      expectedBadge: 'ORDER DELETED',
    },
    {
      action: {type: 'delete_expense_record', expenseTitle: 'Gas'},
      expectedCall: 'deleteExpense:exp_1',
      expectedBadge: 'EXPENSE DELETED',
    },
    {
      action: {type: 'delete_rider_record', riderName: 'Usman'},
      expectedCall: 'deleteRider:rid_1',
      expectedBadge: 'RIDER DELETED',
    },
    {
      action: {type: 'delete_customer_record', customerName: 'Tariq'},
      expectedCall: 'deleteCustomer:cust_1',
      expectedBadge: 'CUSTOMER DELETED',
    },
    {
      action: {type: 'reset_records', resetScope: 'expenses'},
      expectedCall: 'reset:expenses',
      expectedBadge: 'RECORDS CLEARED',
    },
    {
      action: {type: 'add_expense', expenseTitle: 'Milk Supply', amountPkr: 2200, expenseCategory: 'Dairy'},
      expectedCall: 'addExpense:Milk Supply:2200',
      expectedBadge: 'EXPENSE SAVED',
    },
    {
      action: {type: 'update_menu_item', menuItemName: 'Chicken Karahi', amountPkr: 1750, available: true},
      expectedCall: 'updateMenu:m1:1750:true',
      expectedBadge: 'MENU UPDATED',
    },
    {
      action: {type: 'set_opening_cash', amountPkr: 5000},
      expectedCall: 'openingCash:5000',
      expectedBadge: 'OPENING CASH SET',
    },
  ];

  for (const c of cases) {
    const firstPlan = evaluateAgentActionPlan({
      action: c.action,
      rawPrompt: `run ${c.action.type}`,
      actorUid: 'u_owner',
      role: 'owner',
      isOwner: true,
      tables: SAMPLE_TABLES,
      orders: SAMPLE_ORDERS,
      menuItems: SAMPLE_MENU,
      riders: SAMPLE_RIDERS,
      expenses: SAMPLE_EXPENSES,
      authorizedEmails: SAMPLE_STAFF,
      customers: SAMPLE_CUSTOMERS,
      settings: BASE_SETTINGS,
    });
    assert.equal(firstPlan.status, 'needs_confirmation', `First pass of ${c.action.type} must ask confirmation`);

    const confirmedPlan = evaluateAgentActionPlan({
      action: {...firstPlan.action, confirmed: true},
      rawPrompt: `run ${c.action.type}`,
      actorUid: 'u_owner',
      role: 'owner',
      isOwner: true,
      tables: SAMPLE_TABLES,
      orders: SAMPLE_ORDERS,
      menuItems: SAMPLE_MENU,
      riders: SAMPLE_RIDERS,
      expenses: SAMPLE_EXPENSES,
      authorizedEmails: SAMPLE_STAFF,
      customers: SAMPLE_CUSTOMERS,
      settings: BASE_SETTINGS,
    });
    assert.equal(confirmedPlan.status, 'ready', `Confirmed pass of ${c.action.type} must be ready`);

    const receipt = await executeAgentPlan(
      confirmedPlan,
      {
        plan: confirmedPlan,
        rawPrompt: `run ${c.action.type}`,
        actorEmail: LOCKED_OWNER_EMAIL,
        actorRole: 'owner',
        settings: BASE_SETTINGS,
        orders: SAMPLE_ORDERS,
        tables: SAMPLE_TABLES,
        expenses: SAMPLE_EXPENSES,
        menuItems: SAMPLE_MENU,
        inventoryItems: [],
        riders: SAMPLE_RIDERS,
        printerStatus: {
          serialConnected: false,
          serialName: null,
          bridgeOnline: false,
          directHardwareReady: false,
          modeLabel: 'Manual',
        },
      },
      port,
    );
    assert.equal(receipt.badge, c.expectedBadge);
    assert.ok(calls.includes(c.expectedCall), `Expected call ${c.expectedCall}`);
  }

  assert.equal(audits.length, cases.length, 'Every executed admin action must write an audit log');
});

test('safeApiJsonFetch retries transient non-JSON 503 response and succeeds without static-host false alarm', async () => {
  const originalFetch = globalThis.fetch;
  let attempts = 0;
  globalThis.fetch = (async () => {
    attempts += 1;
    if (attempts === 1) {
      return new Response('<html>503 Service Unavailable</html>', {
        status: 503,
        headers: {'content-type': 'text/html'},
      });
    }
    return new Response(JSON.stringify({reply: 'Aaj 14 log visit kiye.'}), {
      status: 200,
      headers: {'content-type': 'application/json'},
    });
  }) as typeof fetch;

  try {
    const res = await safeApiJsonFetch<{reply: string}>('/api/ai/manager', {method: 'POST'});
    assert.equal(attempts, 2);
    assert.equal(res.ok, true);
    assert.equal(res.data?.reply, 'Aaj 14 log visit kiye.');
    assert.notEqual(res.isStaticHost, true);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('parseLocalPosCommand handles Roman Urdu daraz/opening cash, expense, and staff access commands deterministically', () => {
  const darazTypo = parseLocalPosCommand(
    'Opening time hai daraz Cash 5000 add akro',
    SAMPLE_MENU,
    SAMPLE_TABLES,
    SAMPLE_ORDERS,
  );
  assert.deepEqual(darazTypo, {type: 'set_opening_cash', amountPkr: 5000});
  assert.equal(isDeterministicFastPathEligible(darazTypo), true);

  const shortCash = parseLocalPosCommand('5000 cash add karo', SAMPLE_MENU, SAMPLE_TABLES, SAMPLE_ORDERS);
  assert.deepEqual(shortCash, {type: 'set_opening_cash', amountPkr: 5000});

  const exp = parseLocalPosCommand('Gas bill 3500 expense add kar do', SAMPLE_MENU, SAMPLE_TABLES, SAMPLE_ORDERS);
  assert.equal(exp?.type, 'add_expense');
  assert.equal(exp?.amountPkr, 3500);
  assert.equal(isDeterministicFastPathEligible(exp), true);

  const grant = parseLocalPosCommand(
    'ali@gmail.com ko counter aur rider ka access de do',
    SAMPLE_MENU,
    SAMPLE_TABLES,
    SAMPLE_ORDERS,
  );
  assert.deepEqual(grant, {
    type: 'grant_staff_access',
    targetEmail: 'ali@gmail.com',
    staffRoles: ['counter', 'rider'],
  });

  const revoke = parseLocalPosCommand(
    'ali@gmail.com ka access remove kar do',
    SAMPLE_MENU,
    SAMPLE_TABLES,
    SAMPLE_ORDERS,
  );
  assert.deepEqual(revoke, {
    type: 'delete_staff_access',
    targetEmail: 'ali@gmail.com',
  });
});

test('answerRestaurantQuestionLocally answers visitor and daraz cash questions from live data', () => {
  const visitReply = answerRestaurantQuestionLocally({
    prompt: 'How many people visit today?',
    isOwner: true,
    canViewSalesAndReports: true,
    orders: SAMPLE_ORDERS,
    tables: SAMPLE_TABLES,
    expenses: SAMPLE_EXPENSES,
    riders: SAMPLE_RIDERS,
    customers: SAMPLE_CUSTOMERS,
    authorizedEmails: SAMPLE_STAFF,
    settings: {...BASE_SETTINGS, openingCashPkr: 5000},
    cashSessions: [],
    todayKey: '2026-12-23',
  });
  assert.match(visitReply, /Estimated Total Visitors: 1/);
  assert.match(visitReply, /Total Orders Today: 1/);

  const cashReply = answerRestaurantQuestionLocally({
    prompt: 'Daraz mein kitna cash hai?',
    isOwner: true,
    canViewSalesAndReports: true,
    orders: SAMPLE_ORDERS,
    tables: SAMPLE_TABLES,
    expenses: SAMPLE_EXPENSES,
    riders: SAMPLE_RIDERS,
    customers: SAMPLE_CUSTOMERS,
    authorizedEmails: SAMPLE_STAFF,
    settings: {...BASE_SETTINGS, openingCashPkr: 5000},
    cashSessions: [],
    todayKey: '2026-12-23',
  });
  assert.match(cashReply, /Opening Cash \(Daraz\): Rs 5,000/);
  assert.match(cashReply, /Expected Cash in Drawer: Rs 3,250/);
});

test('safeApiJsonFetch marks persistent non-JSON 404 as serverUnavailable so local fallback engages', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response('<!doctype html><html><body>404 Not Found</body></html>', {
      status: 404,
      headers: {'content-type': 'text/html'},
    })) as typeof fetch;

  try {
    const res = await safeApiJsonFetch<{reply: string}>('/api/ai/manager', {method: 'POST'});
    assert.equal(res.ok, false);
    assert.equal(res.statusCode, 404);
    assert.equal(res.serverUnavailable, true);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
