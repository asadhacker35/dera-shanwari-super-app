import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  canStaffManageOffers,
  canStaffPrint,
  getAuthorizedPortals,
  hasPortalAccess,
  isRecordActive,
  isRecordPending,
  pickPrimaryRole,
  resolveEffectiveRoles,
  toAdminRoleOrNull,
} from '../../src/lib/staffRoles.ts';
import {
  computeDiscountPercent,
  getOfferStatusLabel,
  isOfferCurrentlyValid,
  resolveValidatedOfferPrice,
  validateOfferDraft,
} from '../../src/lib/offers.ts';
import {
  isPrimaryOwnerEmail,
  PRIMARY_OWNER_EMAIL,
} from '../../src/firebase.ts';
import {
  buildOrderStageTransitionPatch,
  guardAgainstStaleOrderSyncPatch,
  validateOrderStatusTransition,
} from '../../src/lib/orderDocumentRef.ts';
import type {AuthorizedStaffEmail, DailyOffer, OrderRecord} from '../../src/types.ts';

const ROOT_DIR = path.resolve(import.meta.dirname, '../..');

function makeOffer(overrides: Partial<DailyOffer> = {}): DailyOffer {
  return {
    id: 'offer_karahi_special',
    title: 'Mutton Karahi Family Deal',
    description: '1 KG Mutton Karahi + 4 Roghni Naan + 1.5L Drink',
    regularPricePkr: 4000,
    discountedPricePkr: 3200,
    discountPercent: 20,
    startAt: '2026-12-18T00:00:00.000Z',
    expiresAt: '2026-12-18T23:59:59.000Z',
    available: true,
    published: true,
    createdBy: PRIMARY_OWNER_EMAIL,
    createdAt: '2026-12-18T00:00:00.000Z',
    updatedAt: '2026-12-18T00:00:00.000Z',
    ...overrides,
  };
}

function makeStaff(overrides: Partial<AuthorizedStaffEmail> = {}): AuthorizedStaffEmail {
  return {
    id: 'staff@example.com',
    email: 'staff@example.com',
    name: 'Ali Staff',
    role: 'counter',
    status: 'active',
    active: true,
    createdBy: PRIMARY_OWNER_EMAIL,
    createdAt: '2026-12-18T00:00:00.000Z',
    updatedAt: '2026-12-18T00:00:00.000Z',
    ...overrides,
  };
}

function makeOrder(overrides: Partial<OrderRecord> = {}): OrderRecord {
  return {
    id: 'order_1001',
    firestoreDocId: 'order_1001',
    orderNumber: 'DS-1001',
    channel: 'counter_app',
    orderType: 'delivery',
    status: 'pending',
    operationalState: 'NEW',
    orderRevision: 1,
    customerName: 'Bilal Khan',
    customerPhone: '03001234567',
    items: [
      {
        lineId: 'line_1',
        itemId: 'item_1',
        name: 'Chicken Karahi',
        quantity: 1,
        unitPricePkr: 1600,
        lineTotalPkr: 1600,
      },
    ],
    subtotalPkr: 1600,
    discountPkr: 0,
    taxPkr: 0,
    deliveryFeePkr: 150,
    extraChargesPkr: 0,
    totalPkr: 1750,
    paidPkr: 0,
    paymentMethod: 'Cash on Delivery',
    paymentStatus: 'unpaid',
    createdAt: '2026-12-18T09:00:00.000Z',
    updatedAt: '2026-12-18T09:00:00.000Z',
    ...overrides,
  };
}

test('staffRoles: resolves legacy single role and multi-role arrays without duplicates', () => {
  assert.deepEqual(resolveEffectiveRoles(null), []);
  assert.deepEqual(resolveEffectiveRoles({role: 'waiter'}), ['waiter']);
  assert.deepEqual(
    resolveEffectiveRoles({role: 'counter', roles: ['counter', 'waiter', 'counter']}),
    ['counter', 'waiter'],
  );
  assert.equal(pickPrimaryRole(['waiter', 'counter']), 'counter');
  assert.equal(pickPrimaryRole(['rider', 'manager']), 'manager');
  assert.equal(toAdminRoleOrNull(['rider']), null);
  assert.equal(toAdminRoleOrNull(['rider', 'waiter']), 'waiter');
});

test('staffRoles: Counter+Waiter multi-role user gets Counter & Waiter portals, blocked from Admin & Rider', () => {
  const dualStaff = makeStaff({
    role: 'counter',
    roles: ['counter', 'waiter'],
  });
  assert.equal(isRecordActive(dualStaff), true);
  assert.equal(hasPortalAccess(dualStaff, 'customer'), true);
  assert.equal(hasPortalAccess(dualStaff, 'counter'), true);
  assert.equal(hasPortalAccess(dualStaff, 'waiter'), true);
  assert.equal(hasPortalAccess(dualStaff, 'admin'), false);
  assert.equal(hasPortalAccess(dualStaff, 'rider'), false);
});

test('staffRoles: revoked or suspended users are denied all staff portals immediately', () => {
  const revoked = makeStaff({
    role: 'manager',
    roles: ['manager', 'counter', 'waiter', 'rider'],
    status: 'revoked',
    active: false,
  });
  const suspended = makeStaff({
    role: 'counter',
    roles: ['counter'],
    status: 'suspended',
    active: true,
  });

  for (const record of [revoked, suspended]) {
    assert.equal(isRecordActive(record), false);
    assert.equal(hasPortalAccess(record, 'admin'), false);
    assert.equal(hasPortalAccess(record, 'counter'), false);
    assert.equal(hasPortalAccess(record, 'waiter'), false);
    assert.equal(hasPortalAccess(record, 'rider'), false);
    assert.equal(hasPortalAccess(record, 'customer'), true);
  }
});

test('staffRoles: offer management and printing permissions enforce strict role boundaries', () => {
  const counterWithOffers = makeStaff({
    role: 'counter',
    roles: ['counter'],
    canManageOffers: true,
  });
  const counterWithoutOffers = makeStaff({
    role: 'counter',
    roles: ['counter'],
    canManageOffers: false,
  });
  const waiterWithFlag = makeStaff({
    role: 'waiter',
    roles: ['waiter'],
    canManageOffers: true,
  });
  const revokedCounterWithOffers = makeStaff({
    role: 'counter',
    roles: ['counter'],
    canManageOffers: true,
    status: 'revoked',
    active: false,
  });
  const manager = makeStaff({role: 'manager', roles: ['manager']});

  assert.equal(canStaffManageOffers(counterWithOffers), true);
  assert.equal(canStaffManageOffers(counterWithoutOffers), false);
  assert.equal(canStaffManageOffers(waiterWithFlag), false);
  assert.equal(canStaffManageOffers(revokedCounterWithOffers), false);
  assert.equal(canStaffManageOffers(manager), false);
  assert.equal(hasPortalAccess(manager, 'admin', false), false);
  assert.equal(hasPortalAccess(manager, 'counter', false), true);
  assert.equal(canStaffManageOffers(null, true), true);

  assert.equal(canStaffPrint(['counter']), true);
  assert.equal(canStaffPrint(['waiter']), true);
  assert.equal(canStaffPrint(['rider']), false);
  assert.equal(canStaffPrint([], true), true);
});

test('offers: computeDiscountPercent calculates accurate rounded percentage and rejects invalid prices', () => {
  assert.equal(computeDiscountPercent(4000, 3200), 20);
  assert.equal(computeDiscountPercent(1000, 750), 25);
  assert.equal(computeDiscountPercent(1000, 1000), 0);
  assert.equal(computeDiscountPercent(1000, 1200), 0);
  assert.equal(computeDiscountPercent(0, 0), 0);
  assert.equal(computeDiscountPercent(1000, -100), 0);
});

test('offers: validity, expiry blocking, status labels, and price validation', () => {
  const nowMid = Date.parse('2026-12-18T12:00:00.000Z');
  const beforeStart = Date.parse('2026-12-17T23:00:00.000Z');
  const afterExpiry = Date.parse('2026-12-19T00:00:01.000Z');

  const activeOffer = makeOffer();
  assert.equal(isOfferCurrentlyValid(activeOffer, nowMid), true);
  assert.equal(getOfferStatusLabel(activeOffer, nowMid), 'active');
  assert.equal(resolveValidatedOfferPrice(activeOffer, nowMid), 3200);

  // Scheduled (not started yet)
  assert.equal(isOfferCurrentlyValid(activeOffer, beforeStart), false);
  assert.equal(getOfferStatusLabel(activeOffer, beforeStart), 'scheduled');
  assert.throws(() => resolveValidatedOfferPrice(activeOffer, beforeStart), /no longer valid|expired/i);

  // Expired
  assert.equal(isOfferCurrentlyValid(activeOffer, afterExpiry), false);
  assert.equal(getOfferStatusLabel(activeOffer, afterExpiry), 'expired');
  assert.throws(() => resolveValidatedOfferPrice(activeOffer, afterExpiry), /no longer valid|expired/i);

  // Unpublished draft
  const draftOffer = makeOffer({published: false});
  assert.equal(isOfferCurrentlyValid(draftOffer, nowMid), false);
  assert.equal(getOfferStatusLabel(draftOffer, nowMid), 'draft');

  // Unavailable
  const unavailableOffer = makeOffer({available: false});
  assert.equal(isOfferCurrentlyValid(unavailableOffer, nowMid), false);
  assert.equal(getOfferStatusLabel(unavailableOffer, nowMid), 'unavailable');

  // Tampered price (discounted > regular)
  const tamperedOffer = makeOffer({regularPricePkr: 1000, discountedPricePkr: 1500});
  assert.equal(isOfferCurrentlyValid(tamperedOffer, nowMid), false);
  assert.throws(() => resolveValidatedOfferPrice(tamperedOffer, nowMid));

  // Draft validation
  assert.equal(validateOfferDraft(activeOffer), null);
  assert.ok(validateOfferDraft({...activeOffer, title: '   '}));
  assert.ok(validateOfferDraft({...activeOffer, discountedPricePkr: 4000}));
  assert.ok(
    validateOfferDraft({
      ...activeOffer,
      startAt: '2026-12-19T10:00:00.000Z',
      expiresAt: '2026-12-18T10:00:00.000Z',
    }),
  );
});

test('firestore.rules & app code: strictly enforce exact Primary Owner Gmail (restaurant) and reject misspelled resturant', () => {
  assert.equal(PRIMARY_OWNER_EMAIL, 'derashanwarirestaurantfastfood@gmail.com');
  assert.equal(isPrimaryOwnerEmail('derashanwarirestaurantfastfood@gmail.com'), true);
  assert.equal(isPrimaryOwnerEmail('  DERASHANWARIRESTAURANTFASTFOOD@GMAIL.COM  '), true);
  assert.equal(isPrimaryOwnerEmail('derashanwariresturantfastfood@gmail.com'), false);
  assert.equal(isPrimaryOwnerEmail(''), false);
  assert.equal(isPrimaryOwnerEmail(null), false);

  const rules = fs.readFileSync(path.join(ROOT_DIR, 'firestore.rules'), 'utf8');
  const dbRules = fs.readFileSync(path.join(ROOT_DIR, 'database/firestore.rules'), 'utf8');
  const storageRules = fs.readFileSync(path.join(ROOT_DIR, 'storage.rules'), 'utf8');
  const firebaseTs = fs.readFileSync(path.join(ROOT_DIR, 'src/firebase.ts'), 'utf8');
  const serverTs = fs.readFileSync(path.join(ROOT_DIR, 'server.ts'), 'utf8');

  // Single bootstrapped primary owner email (correct spelling only)
  assert.ok(rules.includes("authEmailLower() == 'derashanwarirestaurantfastfood@gmail.com'"));
  assert.equal(rules.includes('derashanwariresturantfastfood@gmail.com'), false);
  assert.ok(dbRules.includes("authEmailLower() == 'derashanwarirestaurantfastfood@gmail.com'"));
  assert.equal(dbRules.includes('derashanwariresturantfastfood@gmail.com'), false);
  assert.ok(storageRules.includes("authEmailLower() == 'derashanwarirestaurantfastfood@gmail.com'"));
  assert.equal(storageRules.includes('derashanwariresturantfastfood@gmail.com'), false);
  assert.equal(firebaseTs.includes('derashanwariresturantfastfood@gmail.com'), false);
  assert.equal(serverTs.includes('derashanwariresturantfastfood@gmail.com'), false);

  // Global default deny
  assert.ok(rules.includes('allow read, write: if false;'));

  // Strict Super Admin separation (ONLY Super Admin email holds isAdmin())
  assert.ok(rules.includes('function isSuperAdmin()'));
  assert.ok(rules.includes('return isSuperAdmin();'));
  assert.equal(rules.includes("hasActiveEmailRole(['owner', 'manager', 'accountant'])"), false);
  assert.equal(rules.includes("hasAdminRole(['owner', 'manager', 'accountant'])"), false);

  // Multi-role support
  assert.ok(rules.includes('docData.roles is list'));
  assert.ok(rules.includes('docData.roles.hasAny(allowedRoles)'));
  assert.ok(rules.includes('function canManageOffers()'));
  assert.ok(rules.includes('function canReleaseTables()'));

  // Public vs private settings isolation
  assert.ok(rules.includes('match /publicSettings/{settingId}'));
  assert.ok(rules.includes('match /restaurantSettings/{settingId}'));
  assert.ok(rules.includes('allow get, list: if isAdminOrCounter() || isApprovedWaiter();'));
  assert.ok(rules.includes('match /private/{docId}'));

  // authorizedEmails allowlist supports pending + multi-role and is locked to Master Super Admin
  assert.ok(rules.includes("'roles', 'canManageOffers', 'canReleaseTables'"));
  assert.ok(rules.includes("data.status in ['pending', 'active', 'suspended', 'revoked']"));
  assert.ok(rules.includes('data.roles is list && data.roles.size() <= 8'));
  assert.ok(rules.includes('match /permissionAuditLogs/{logId}'));
  assert.ok(rules.includes('incoming().actorEmail.lower() == authEmailLower()'));
  assert.ok(rules.includes('allow update, delete: if false;'));
  assert.ok(rules.includes("'kitchenSentAt'"));

  // dailyOffers rules, schema, and immutability
  assert.ok(rules.includes('match /dailyOffers/{offerId}'));
  assert.ok(rules.includes("allow get: if resource.data.get('published', false) == true || isAdmin() || isCounterStaff();"));
  assert.ok(rules.includes('allow list: if resource.data.published == true || isAdmin() || isCounterStaff();'));
  assert.ok(rules.includes("incoming().get('createdBy', '') == existing().get('createdBy', '')"));
  assert.ok(rules.includes("incoming().get('createdAt', '') == existing().get('createdAt', '')"));
  assert.ok(rules.includes('allow delete: if isValidId(offerId) && canManageOffers();'));
  assert.ok(rules.includes('data.discountedPricePkr < data.regularPricePkr'));

  // printJobs rules: paper widths, 7 job types, strict staff gate
  for (const width of ['56mm', '58mm', '80mm', 'custom']) {
    assert.ok(rules.includes(`'${width}'`), `printJobs missing paperWidth ${width}`);
  }
  for (const jobType of [
    'customer_receipt',
    'kitchen_ticket',
    'kitchen_addon_ticket',
    'duplicate_receipt',
    'waiter_table_order',
    'counter_pos_receipt',
    'rider_delivery_slip',
  ]) {
    assert.ok(rules.includes(`'${jobType}'`), `printJobs missing jobType ${jobType}`);
  }
  assert.ok(
    rules.includes('allow create, update: if isValidId(jobId) && (isAdminOrCounter() || isApprovedWaiter()) && isValidPrintJob(incoming());'),
  );

  // tables release protection for waiters & authenticated customer ownership
  assert.ok(rules.includes('canReleaseTables() &&'));
  assert.ok(rules.includes("getAfter(/databases/$(database)/documents/orders/$(incoming().activeOrderId)).data.get('customerUid', '') == request.auth.uid"));
  assert.ok(rules.includes("!(getAfter(/databases/$(database)/documents/orders/$(incoming().activeOrderId)).data.get('status', '') in ['completed', 'cancelled'])"));

  // Customers Khata guard, reviews parent order ownership, rider paymentState, and publicOrderTracking scoping
  assert.ok(rules.includes("existing().get('khataBalancePkr', 0) == 0"));
  assert.ok(rules.includes("get(/databases/$(database)/documents/orders/$(incoming().orderId)).data.get('customerUid', '') == request.auth.uid"));
  assert.ok(rules.includes("incoming().paymentState in ['COD_COLLECTED_BY_RIDER', 'COD_PENDING_COLLECTION']"));
  assert.ok(rules.includes("isApprovedRider() && existing().get('riderId', '') == request.auth.uid"));
});

test('staffRoles: strict 5-portal filtering & pending status handling', () => {
  const pendingStaff = makeStaff({status: 'pending', active: false, role: 'counter', roles: ['counter']});
  assert.equal(isRecordPending(pendingStaff), true);
  assert.equal(isRecordActive(pendingStaff), false);
  assert.deepEqual(getAuthorizedPortals(pendingStaff, false), []);
  assert.deepEqual(getAuthorizedPortals(null, false), []);

  const ownerPortals = getAuthorizedPortals(null, true);
  assert.deepEqual(ownerPortals, ['admin', 'counter', 'waiter', 'rider']);

  const waiterOnly = makeStaff({role: 'waiter', roles: ['waiter']});
  assert.deepEqual(getAuthorizedPortals(waiterOnly, false), ['waiter']);

  const counterRider = makeStaff({role: 'counter', roles: ['counter', 'rider']});
  assert.deepEqual(getAuthorizedPortals(counterRider, false), ['counter', 'rider']);
});

test('orderDocumentRef: enforces monotonic non-reversing Counter transitions and strips stale offline queue status patches', () => {
  // Forward progression across all 6 stages
  const newOrder = makeOrder({status: 'pending', operationalState: 'NEW', orderRevision: 1});
  assert.equal(validateOrderStatusTransition(newOrder, 'CONFIRMED').allowed, true);
  const patch1 = buildOrderStageTransitionPatch({
    liveOrder: newOrder,
    targetStage: 'CONFIRMED',
    actor: PRIMARY_OWNER_EMAIL,
    nowIso: '2026-12-18T09:05:00.000Z',
  });
  assert.equal(patch1.nextOperationalState, 'CONFIRMED');
  assert.equal(patch1.nextRevision, 2);

  // Ready order cannot move backward to PREPARING or CONFIRMED or SENT_TO_KITCHEN
  const readyOrder = makeOrder({status: 'ready', operationalState: 'READY', orderRevision: 4});
  assert.equal(validateOrderStatusTransition(readyOrder, 'CONFIRMED').allowed, false);
  assert.equal(validateOrderStatusTransition(readyOrder, 'SENT_TO_KITCHEN').allowed, false);
  assert.equal(validateOrderStatusTransition(readyOrder, 'PREPARING').allowed, false);
  assert.equal(validateOrderStatusTransition(readyOrder, 'READY').allowed, false);
  assert.equal(validateOrderStatusTransition(readyOrder, 'DISPATCHED').allowed, true);

  // Stale queued offline write from revision 2 attempting to set status='accepted' onto live revision 4 ('ready') is blocked
  const strippedOnlyStatus = guardAgainstStaleOrderSyncPatch(readyOrder, {
    status: 'accepted',
    operationalState: 'CONFIRMED',
    orderRevision: 2,
    updatedAt: '2026-12-18T09:02:00.000Z',
  });
  assert.equal(strippedOnlyStatus, null);

  // Stale queued write containing non-status notes keeps notes while stripping status regression
  const sanitized = guardAgainstStaleOrderSyncPatch(readyOrder, {
    status: 'preparing',
    operationalState: 'PREPARING',
    orderRevision: 2,
    notes: 'Extra green chutney',
    updatedAt: '2026-12-18T09:03:00.000Z',
  });
  assert.ok(sanitized);
  assert.equal(sanitized.notes, 'Extra green chutney');
  assert.equal('status' in sanitized, false);
  assert.equal('operationalState' in sanitized, false);
});

test('storage.rules, firestore.indexes.json, and firebase.json: static security & production config assertions', () => {
  const storageRules = fs.readFileSync(path.join(ROOT_DIR, 'storage.rules'), 'utf8');
  assert.ok(storageRules.includes('match /dailyOffers/{offerId}/{fileName}'));
  assert.ok(storageRules.includes('match /menu/{allPaths=**}'));
  assert.ok(storageRules.includes('request.resource.size < 5 * 1024 * 1024'));
  assert.ok(storageRules.includes("request.resource.contentType.matches('image/.*')"));
  assert.equal(storageRules.includes('derashanwariresturantfastfood@gmail.com'), false);
  assert.ok(storageRules.includes("'derashanwarirestaurantfastfood@gmail.com'"));
  assert.ok(storageRules.includes('allow read, write: if false;'));

  const indexes = JSON.parse(
    fs.readFileSync(path.join(ROOT_DIR, 'firestore.indexes.json'), 'utf8'),
  ) as {indexes: Array<{collectionGroup: string; fields: Array<{fieldPath: string}>}>};
  const hasDailyOffersExpiryIndex = indexes.indexes.some(
    (idx) =>
      idx.collectionGroup === 'dailyOffers' &&
      idx.fields.some((f) => f.fieldPath === 'published') &&
      idx.fields.some((f) => f.fieldPath === 'expiresAt'),
  );
  assert.equal(hasDailyOffersExpiryIndex, true);

  const firebaseJson = JSON.parse(
    fs.readFileSync(path.join(ROOT_DIR, 'firebase.json'), 'utf8'),
  ) as {
    hosting: {
      public: string;
      rewrites: Array<{source: string; destination: string}>;
      headers: Array<{source: string; headers: Array<{key: string; value: string}>}>;
    };
    firestore: {rules: string; indexes: string};
    storage: {rules: string};
    functions: Array<{source: string}>;
  };
  assert.equal(firebaseJson.hosting.public, 'dist');
  assert.ok(
    firebaseJson.hosting.rewrites.some((r) => r.source === '**' && r.destination === '/index.html'),
  );
  for (const noCachePath of ['/sw.js', '/manifest.webmanifest', '/index.html']) {
    const entry = firebaseJson.hosting.headers.find((h) => h.source === noCachePath);
    assert.ok(entry, `Missing no-cache header for ${noCachePath}`);
    assert.ok(entry.headers.some((h) => h.key === 'Cache-Control' && h.value.includes('no-cache')));
  }
  const assetsEntry = firebaseJson.hosting.headers.find((h) => h.source === '/assets/**');
  assert.ok(assetsEntry);
  assert.ok(assetsEntry.headers.some((h) => h.key === 'Cache-Control' && h.value.includes('immutable')));
  assert.equal(firebaseJson.firestore.rules, 'firestore.rules');
  assert.equal(firebaseJson.firestore.indexes, 'firestore.indexes.json');
  assert.equal(firebaseJson.storage.rules, 'storage.rules');
  assert.ok(firebaseJson.functions.some((f) => f.source === 'functions'));
});

test('Bug A regression: Super Admin email, revocation guard, and WaitersView->authorizedEmails sync', () => {
  const rules = fs.readFileSync(path.join(ROOT_DIR, 'firestore.rules'), 'utf8');
  assert.ok(rules.includes('derashanwarirestaurantfastfood@gmail.com'));
  assert.ok(rules.includes('function isEmailRevoked()'));
  assert.ok(rules.includes('!isEmailRevoked()'));

  const waitersView = fs.readFileSync(
    path.join(ROOT_DIR, 'src/components/WaitersView.tsx'),
    'utf8',
  );
  assert.ok(waitersView.includes('grantOrUpdateStaffEmail'));
  assert.ok(waitersView.includes('setStaffEmailStatus'));
});

test('Bug B regression: OrdersView and DashboardView guard all string .replace() calls on order fields', () => {
  const ordersView = fs.readFileSync(
    path.join(ROOT_DIR, 'src/components/OrdersView.tsx'),
    'utf8',
  );
  const dashboardView = fs.readFileSync(
    path.join(ROOT_DIR, 'src/components/DashboardView.tsx'),
    'utf8',
  );
  assert.equal(/\bo\.orderType\.replace\(/.test(ordersView), false);
  assert.equal(/\bselectedOrder\.orderType\.replace\(/.test(ordersView), false);
  assert.equal(/\bev\.action\.replace\(/.test(ordersView), false);
  assert.equal(/\bj\.jobType\.replace\(/.test(ordersView), false);
  assert.equal(/\bo\.channel\.replace\(/.test(dashboardView), false);
});

test('Staff Portal visibility: Super Admin sees all 4 portals while staff see only assigned portals', () => {
  // 1. Super Admin sees all 4: Admin App, Counter App, Waiter App, Rider App
  assert.deepEqual(getAuthorizedPortals(null, true), ['admin', 'counter', 'waiter', 'rider']);

  // 2. Counter-only sees Counter only
  assert.deepEqual(
    getAuthorizedPortals({role: 'counter', roles: ['counter'], active: true, status: 'active'}, false),
    ['counter'],
  );

  // 3. Waiter-only sees Waiter only
  assert.deepEqual(
    getAuthorizedPortals({role: 'waiter', roles: ['waiter'], active: true, status: 'active'}, false),
    ['waiter'],
  );

  // 4. Rider-only sees Rider only
  assert.deepEqual(
    getAuthorizedPortals({role: 'rider', roles: ['rider'], active: true, status: 'active'}, false),
    ['rider'],
  );

  // 5. Multi-role Counter + Waiter sees Counter & Waiter only
  assert.deepEqual(
    getAuthorizedPortals({role: 'counter', roles: ['counter', 'waiter'], active: true, status: 'active'}, false),
    ['counter', 'waiter'],
  );

  // 6. Unapproved / suspended sees none
  assert.deepEqual(getAuthorizedPortals(null, false), []);
  assert.deepEqual(
    getAuthorizedPortals({role: 'counter', roles: ['counter'], active: false, status: 'suspended'}, false),
    [],
  );

  // 7. CustomerSettingsPanel defines all 4 portal labels
  const settingsPanel = fs.readFileSync(
    path.join(ROOT_DIR, 'src/components/CustomerSettingsPanel.tsx'),
    'utf8',
  );
  for (const label of ['Admin App', 'Counter App', 'Waiter App', 'Rider App']) {
    assert.ok(settingsPanel.includes(label), `Missing portal label: ${label}`);
  }
});


