import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  canStaffManageOffers,
  canStaffPrint,
  hasPortalAccess,
  isRecordActive,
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
import type {AuthorizedStaffEmail, DailyOffer} from '../../src/types.ts';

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
    createdBy: 'derashanwariresturantfastfood@gmail.com',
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
    createdBy: 'derashanwariresturantfastfood@gmail.com',
    createdAt: '2026-12-18T00:00:00.000Z',
    updatedAt: '2026-12-18T00:00:00.000Z',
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
  assert.equal(canStaffManageOffers(manager), true);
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

test('firestore.rules: static assertions on single owner email, multi-role RBAC, dailyOffers, printJobs, tables, and audit hardening', () => {
  const rules = fs.readFileSync(path.join(ROOT_DIR, 'firestore.rules'), 'utf8');

  // Single bootstrapped primary owner email
  assert.ok(rules.includes("authEmailLower() == 'derashanwariresturantfastfood@gmail.com'"));
  assert.equal(rules.includes("'derashanwarirestaurantfastfood@gmail.com'"), false);

  // Global default deny
  assert.ok(rules.includes('allow read, write: if false;'));

  // Strict Admin separation (no cashier/kitchen/waiter in isAdmin)
  assert.ok(rules.includes("hasActiveEmailRole(['owner', 'manager', 'accountant'])"));
  assert.ok(rules.includes("activeAdminDoc().get('role', '') in ['owner', 'manager', 'accountant']"));

  // Multi-role support
  assert.ok(rules.includes('activeEmailRecord().roles is list'));
  assert.ok(rules.includes('activeEmailRecord().roles.hasAny(allowedRoles)'));
  assert.ok(rules.includes('function canManageOffers()'));
  assert.ok(rules.includes('function canReleaseTables()'));

  // Public vs private settings isolation
  assert.ok(rules.includes('match /publicSettings/{settingId}'));
  assert.ok(rules.includes('match /restaurantSettings/{settingId}'));
  assert.ok(rules.includes('allow get, list: if isAdminOrCounter() || isApprovedWaiter();'));
  assert.ok(rules.includes('match /private/{docId}'));

  // authorizedEmails allowlist extended & owner-only writes
  assert.ok(rules.includes("'roles', 'canManageOffers', 'canReleaseTables'"));
  assert.ok(rules.includes('data.roles is list && data.roles.size() <= 8'));
  assert.ok(rules.includes('match /permissionAuditLogs/{logId}'));
  assert.ok(rules.includes('incoming().actorEmail.lower() == authEmailLower()'));
  assert.ok(rules.includes('allow update, delete: if false;'));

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

test('storage.rules, firestore.indexes.json, and firebase.json: static security & production config assertions', () => {
  const storageRules = fs.readFileSync(path.join(ROOT_DIR, 'storage.rules'), 'utf8');
  assert.ok(storageRules.includes('match /dailyOffers/{offerId}/{fileName}'));
  assert.ok(storageRules.includes('match /menu/{allPaths=**}'));
  assert.ok(storageRules.includes('request.resource.size < 5 * 1024 * 1024'));
  assert.ok(storageRules.includes("request.resource.contentType.matches('image/.*')"));
  assert.ok(storageRules.includes("'derashanwariresturantfastfood@gmail.com'"));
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
