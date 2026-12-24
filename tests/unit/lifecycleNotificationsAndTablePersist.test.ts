import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildCounterNewOrderNotification,
  buildCustomerKitchenSentNotification,
  buildCustomerOfferNotification,
  buildCustomerOrderUpdateNotification,
  buildCustomerRiderAssignedNotification,
  buildRiderAssignmentNotification,
} from '../../src/lib/lifecycleNotifications.ts';
import {
  readPersistedFloorPlanViewMode,
  savePersistedFloorPlanViewMode,
} from '../../src/lib/tableViewPersistence.ts';
import {
  __resetPushRegistryForTests,
  buildCustomerPushPayload,
  buildOfferPushPayload,
  collectActiveTokensForPortal,
  registerPushDeviceToken,
} from '../../server/pushNotifications.ts';
import {diagnoseServiceAccountEnv, parseServiceAccountFromEnv} from '../../server.ts';

function createMemoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem(k: string) {
      return map.has(k) ? map.get(k)! : null;
    },
    setItem(k: string, v: string) {
      map.set(k, v);
    },
  };
}

test('TableFloorPlan view mode persists across close/reopen via localStorage', () => {
  const store = createMemoryStorage();
  assert.equal(readPersistedFloorPlanViewMode('counter_tables', 'hall', store), 'hall');
  savePersistedFloorPlanViewMode('counter_tables', 'grid', store);
  assert.equal(readPersistedFloorPlanViewMode('counter_tables', 'hall', store), 'grid');
  assert.equal(readPersistedFloorPlanViewMode('admin_tables', 'hall', store), 'hall');

  store.setItem('dera_table_view_mode_counter_tables', 'invalid');
  assert.equal(readPersistedFloorPlanViewMode('counter_tables', 'hall', store), 'hall');
});

test('Counter new order notification includes channel, order number, total, and location/table', () => {
  const webNotif = buildCounterNewOrderNotification(
    {
      id: 'ord_1',
      orderNumber: 'DS-101',
      channel: 'customer_web',
      orderType: 'delivery',
      customerName: 'Ali Raza',
      customerPhone: '03001234567',
      deliveryAddress: 'Block 4 Gulshan',
      totalPkr: 2450,
      items: [{lineId: 'l1', itemId: 'i1', name: 'Karahi', quantity: 2, unitPricePkr: 1000, lineTotalPkr: 2000}],
    },
    'counter',
  );
  assert.match(webNotif.title, /Online Customer/);
  assert.match(webNotif.title, /#DS-101/);
  assert.match(webNotif.title, /2,450/);
  assert.match(webNotif.body, /Block 4 Gulshan/);
  assert.match(webNotif.url, /mode=counter/);

  const waiterNotif = buildCounterNewOrderNotification(
    {
      id: 'ord_2',
      orderNumber: 'DS-102',
      channel: 'waiter_app',
      orderType: 'dine_in',
      tableLabel: 'Table 5',
      guestCount: 4,
      totalPkr: 3100,
      items: [],
    },
    'counter',
  );
  assert.match(waiterNotif.title, /Waiter/);
  assert.match(waiterNotif.body, /Table 5/);
  assert.match(waiterNotif.body, /4 Guests/);
});

test('Customer order lifecycle notifications cover accepted, kitchen/preparing, ready, rider assigned, dispatched, delivered', () => {
  const base = {id: 'ord_99', orderNumber: 'DS-99', orderType: 'delivery' as const};

  assert.equal(
    buildCustomerOrderUpdateNotification({...base, status: 'pending'}, {...base, status: 'pending'}),
    null,
  );

  const accepted = buildCustomerOrderUpdateNotification(
    {...base, status: 'pending'},
    {...base, status: 'accepted'},
  );
  assert.ok(accepted);
  assert.match(accepted.title, /Accepted/i);

  const kitchen = buildCustomerKitchenSentNotification(base);
  assert.match(kitchen.title, /Sent to Kitchen/i);

  const preparing = buildCustomerOrderUpdateNotification(
    {...base, status: 'accepted'},
    {...base, status: 'preparing'},
  );
  assert.ok(preparing);
  assert.match(preparing.title, /Kitchen/i);

  const ready = buildCustomerOrderUpdateNotification(
    {...base, status: 'preparing'},
    {...base, status: 'ready'},
  );
  assert.ok(ready);
  assert.match(ready.title, /Ready/i);

  const riderAssigned = buildCustomerOrderUpdateNotification(
    {...base, status: 'ready'},
    {...base, status: 'ready', riderId: 'r1', riderName: 'Bilal', riderPhone: '03009998877'},
  );
  assert.ok(riderAssigned);
  assert.match(riderAssigned.title, /Rider Assigned/i);
  assert.match(riderAssigned.body, /Bilal/);
  assert.match(riderAssigned.body, /03009998877/);
  assert.match(riderAssigned.body, /location/i);

  const riderHelper = buildCustomerRiderAssignedNotification({
    orderId: 'ord_99',
    orderNumber: 'DS-99',
    riderId: 'r1',
    riderName: 'Bilal',
    riderPhone: '03009998877',
  });
  assert.match(riderHelper.body, /Bilal/);
  assert.match(riderHelper.body, /03009998877/);

  const dispatched = buildCustomerOrderUpdateNotification(
    {...base, status: 'ready', riderId: 'r1', riderName: 'Bilal', riderPhone: '03009998877'},
    {...base, status: 'dispatched', riderId: 'r1', riderName: 'Bilal', riderPhone: '03009998877'},
  );
  assert.ok(dispatched);
  assert.match(dispatched.title, /On the Way/i);
  assert.match(dispatched.body, /03009998877/);

  const delivered = buildCustomerOrderUpdateNotification(
    {...base, status: 'dispatched'},
    {...base, status: 'delivered'},
  );
  assert.ok(delivered);
  assert.match(delivered.title, /Delivered/i);
});

test('Customer new offer notification calculates discount and skips unpublished/expired offers', () => {
  const active = buildCustomerOfferNotification(
    {
      id: 'off_1',
      title: 'Friday Karahi Deal',
      published: true,
      regularPricePkr: 2000,
      discountedPricePkr: 1500,
      expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    },
    Date.now(),
  );
  assert.ok(active);
  assert.match(active.title, /Friday Karahi Deal/);
  assert.match(active.body, /1,500/);
  assert.match(active.body, /25% OFF/);

  assert.equal(
    buildCustomerOfferNotification({id: 'off_2', title: 'Draft', published: false}),
    null,
  );
  assert.equal(
    buildCustomerOfferNotification({
      id: 'off_3',
      title: 'Expired',
      published: true,
      expiresAt: new Date(Date.now() - 60_000).toISOString(),
    }),
    null,
  );
});

test('Rider assignment notification strictly strips customer phone numbers and GPS coordinates', () => {
  const alert = buildRiderAssignmentNotification({
    id: 'assign_1',
    orderId: 'ord_77',
    orderNumber: 'DS-77',
    customerName: 'Usman 03001234567',
    deliveryAddress: 'Street 4 24.8607, 67.0011 https://maps.google.com/?q=24.86,67.00',
    itemsSummary: '1x Mutton Karahi',
    paymentStatus: 'unpaid',
    totalPkr: 3200,
  });
  assert.equal(/03001234567/.test(alert.body), false);
  assert.equal(/24\.8607/.test(alert.body), false);
  assert.equal(/maps\.google/i.test(alert.body), false);
  assert.match(alert.body, /COD Rs 3,200/);
});

test('Server push builders support rider contact in customer payload, offer broadcast payload, and onlyUserUid filtering', async () => {
  const custPayload = buildCustomerPushPayload({
    eventId: 'ev_r1',
    orderId: 'ord_1',
    orderNumber: 'DS-1',
    statusLabel: 'Rider Assigned',
    riderName: 'Hamza',
    riderPhone: '03211112233',
  });
  assert.equal(custPayload.data.type, 'customer_rider_assigned');
  assert.equal(custPayload.data.riderName, 'Hamza');
  assert.equal(custPayload.data.riderPhone, '03211112233');

  const offerPayload = buildOfferPushPayload({
    eventId: 'ev_off1',
    offerId: 'off_1',
    title: 'BBQ Platter',
    regularPricePkr: 4000,
    discountedPricePkr: 3000,
  });
  assert.equal(offerPayload.data.type, 'customer_new_offer');
  assert.match(offerPayload.body, /25% OFF/);

  __resetPushRegistryForTests();
  await registerPushDeviceToken({
    userUid: 'anon_uid_1',
    userEmail: '',
    role: 'customer',
    portal: 'customer',
    deviceId: 'dev_cust_1',
    fcmToken: 'tok_customer_one_1234567890',
    platform: 'android_pwa',
    permissionState: 'granted',
    enabled: true,
  });
  await registerPushDeviceToken({
    userUid: 'anon_uid_2',
    userEmail: '',
    role: 'customer',
    portal: 'customer',
    deviceId: 'dev_cust_2',
    fcmToken: 'tok_customer_two_1234567890',
    platform: 'android_pwa',
    permissionState: 'granted',
    enabled: true,
  });

  const targeted = await collectActiveTokensForPortal({
    portal: 'customer',
    onlyUserUid: 'anon_uid_1',
  });
  assert.deepEqual(targeted.tokens, ['tok_customer_one_1234567890']);
});

test('diagnoseServiceAccountEnv handles raw, quoted, escaped, and base64 service account JSON cleanly', () => {
  const missing = diagnoseServiceAccountEnv('');
  assert.equal(missing.ok, false);
  assert.match(missing.reason, /FIREBASE_SERVICE_ACCOUNT_JSON/);

  const sample = JSON.stringify({
    project_id: 'demo-proj',
    client_email: 'svc@demo-proj.iam.gserviceaccount.com',
    private_key: '-----BEGIN PRIVATE KEY-----\nABC\n-----END PRIVATE KEY-----\n',
  });

  assert.equal(parseServiceAccountFromEnv(sample)?.client_email, 'svc@demo-proj.iam.gserviceaccount.com');
  assert.equal(parseServiceAccountFromEnv(`'${sample}'`)?.project_id, 'demo-proj');
  assert.equal(
    parseServiceAccountFromEnv(Buffer.from(sample, 'utf8').toString('base64'))?.project_id,
    'demo-proj',
  );
  assert.equal(diagnoseServiceAccountEnv('{bad json').ok, false);
});
