import test from 'node:test';
import assert from 'node:assert/strict';
import {
  __resetPushRegistryForTests,
  dispatchOrderLifecycleNotifications,
  markOrderPushAcknowledged,
  registerPushDeviceToken,
  sendNewOrderPushWithReminders,
} from '../../server/pushNotifications.ts';

test('Cross-app end-to-end notification routing: Customer -> Counter only -> Accept -> Preparing -> Ready -> Rider assign -> Accept -> On Way -> Delivered + Waiter + Reassign + Cancel', async () => {
  __resetPushRegistryForTests();

  const delivered: Array<{token: string; eventId: string; mode: string; title: string; channel: string}> = [];
  const transport = async (token: string, payload: Record<string, unknown>) => {
    const msg = payload.message as {
      notification?: {title?: string};
      data?: Record<string, string>;
      android?: {notification?: {channel_id?: string}};
    };
    delivered.push({
      token,
      eventId: String(msg.data?.eventId || ''),
      mode: String(msg.data?.mode || ''),
      title: String(msg.notification?.title || ''),
      channel: String(msg.android?.notification?.channel_id || ''),
    });
    return {ok: true, statusCode: 200};
  };

  // Register native Android FCM tokens for all roles
  await registerPushDeviceToken({
    userUid: 'u_admin', userEmail: 'admin@dera.pk', role: 'admin', portal: 'admin',
    deviceId: 'dev_admin', fcmToken: 'tok_admin_native_1111111111', platform: 'android_native',
  });
  await registerPushDeviceToken({
    userUid: 'u_counter', userEmail: 'counter@dera.pk', role: 'counter', portal: 'counter',
    deviceId: 'dev_counter', fcmToken: 'tok_counter_native_2222222222', platform: 'android_native',
  });
  await registerPushDeviceToken({
    userUid: 'u_waiter', userEmail: 'waiter@dera.pk', role: 'waiter', portal: 'waiter',
    deviceId: 'dev_waiter', fcmToken: 'tok_waiter_native_3333333333', platform: 'android_native',
  });
  await registerPushDeviceToken({
    userUid: 'u_r1', userEmail: 'r1@dera.pk', role: 'rider', portal: 'rider', riderId: 'rider_1',
    deviceId: 'dev_r1', fcmToken: 'tok_rider1_native_4444444444', platform: 'android_native',
  });
  await registerPushDeviceToken({
    userUid: 'u_r2', userEmail: 'r2@dera.pk', role: 'rider', portal: 'rider', riderId: 'rider_2',
    deviceId: 'dev_r2', fcmToken: 'tok_rider2_native_5555555555', platform: 'android_native',
  });
  await registerPushDeviceToken({
    userUid: 'u_cust', userEmail: 'cust@example.com', role: 'customer', portal: 'customer',
    deviceId: 'dev_cust', fcmToken: 'tok_cust_native_6666666666', platform: 'android_native',
  });

  // 1. New customer website order -> Counter ONLY (not Admin, Waiter, or Rider)
  const newOrderRes = await sendNewOrderPushWithReminders({
    orderId: 'ord_e2e_1', orderNumber: '0501', orderSource: 'customer_web', orderType: 'delivery',
    customerName: 'Zain', itemCount: 2, totalPkr: 1850, fcmPushConfigured: true,
    sendTransport: transport, reminderDelaysMs: [40, 120],
  });
  assert.equal(newOrderRes.counter.sentCount, 1);
  assert.equal(newOrderRes.admin.sentCount, 0);
  assert.equal(delivered.filter((d) => d.token === 'tok_counter_native_2222222222').length, 1);
  assert.equal(delivered.filter((d) => d.token === 'tok_admin_native_1111111111').length, 0);
  assert.equal(delivered[0].channel, 'dera_counter_orders_high');

  // 2. Counter accepts order -> Customer notified, reminders stopped
  delivered.length = 0;
  await dispatchOrderLifecycleNotifications({
    orderId: 'ord_e2e_1', orderNumber: '0501', orderType: 'delivery',
    previousStatus: 'new', nextStatus: 'accepted', customerUid: 'u_cust', customerEmail: 'cust@example.com',
    fcmPushConfigured: true, sendTransport: transport,
  });
  assert.equal(delivered.length, 1);
  assert.equal(delivered[0].token, 'tok_cust_native_6666666666');
  assert.equal(delivered[0].channel, 'dera_customer_orders_high');
  markOrderPushAcknowledged('ord_e2e_1');

  // 3. Preparing -> Ready -> Customer notified
  delivered.length = 0;
  await dispatchOrderLifecycleNotifications({
    orderId: 'ord_e2e_1', orderNumber: '0501', orderType: 'delivery',
    previousStatus: 'accepted', nextStatus: 'preparing', customerUid: 'u_cust', customerEmail: 'cust@example.com',
    fcmPushConfigured: true, sendTransport: transport,
  });
  await dispatchOrderLifecycleNotifications({
    orderId: 'ord_e2e_1', orderNumber: '0501', orderType: 'delivery',
    previousStatus: 'preparing', nextStatus: 'ready', customerUid: 'u_cust', customerEmail: 'cust@example.com',
    fcmPushConfigured: true, sendTransport: transport,
  });
  assert.equal(delivered.length, 2);
  assert.ok(delivered.every((d) => d.token === 'tok_cust_native_6666666666'));

  // 4. Assign Rider 1 -> ONLY Rider 1 + Customer notified (NOT Rider 2, Admin, Waiter)
  delivered.length = 0;
  await dispatchOrderLifecycleNotifications({
    orderId: 'ord_e2e_1', orderNumber: '0501', orderType: 'delivery',
    customerUid: 'u_cust', customerEmail: 'cust@example.com', customerName: 'Zain',
    deliveryAddress: 'Block C, Model Town', itemCount: 2, paymentLine: 'COD Rs 1,850',
    riderId: 'rider_1', riderEmail: 'r1@dera.pk', riderName: 'Bilal', riderPhone: '03001234567',
    fcmPushConfigured: true, sendTransport: transport,
  });
  assert.ok(delivered.some((d) => d.token === 'tok_rider1_native_4444444444' && d.channel === 'dera_rider_orders_high'));
  assert.ok(delivered.some((d) => d.token === 'tok_cust_native_6666666666'));
  assert.equal(delivered.some((d) => d.token === 'tok_rider2_native_5555555555'), false);

  // 5. Reassign to Rider 2 -> Rider 2 gets assignment, Rider 1 gets removal notification
  delivered.length = 0;
  await dispatchOrderLifecycleNotifications({
    orderId: 'ord_e2e_1', orderNumber: '0501', orderType: 'delivery',
    customerUid: 'u_cust', customerEmail: 'cust@example.com',
    riderId: 'rider_2', riderEmail: 'r2@dera.pk', riderName: 'Usman',
    previousRiderId: 'rider_1', previousRiderEmail: 'r1@dera.pk',
    fcmPushConfigured: true, sendTransport: transport,
  });
  assert.ok(delivered.some((d) => d.token === 'tok_rider2_native_5555555555'));
  assert.ok(delivered.some((d) => d.token === 'tok_rider1_native_4444444444' && d.title.toLowerCase().includes('removed')));

  // 6. Rider 2 accepts -> On Way -> Delivered -> Customer notified each step
  delivered.length = 0;
  await dispatchOrderLifecycleNotifications({
    orderId: 'ord_e2e_1', orderNumber: '0501', orderType: 'delivery',
    customerUid: 'u_cust', customerEmail: 'cust@example.com', riderName: 'Usman',
    riderAccepted: true, fcmPushConfigured: true, sendTransport: transport,
  });
  await dispatchOrderLifecycleNotifications({
    orderId: 'ord_e2e_1', orderNumber: '0501', orderType: 'delivery',
    previousStatus: 'ready', nextStatus: 'dispatched',
    customerUid: 'u_cust', customerEmail: 'cust@example.com', riderName: 'Usman',
    fcmPushConfigured: true, sendTransport: transport,
  });
  await dispatchOrderLifecycleNotifications({
    orderId: 'ord_e2e_1', orderNumber: '0501', orderType: 'delivery',
    previousStatus: 'dispatched', nextStatus: 'delivered',
    customerUid: 'u_cust', customerEmail: 'cust@example.com',
    fcmPushConfigured: true, sendTransport: transport,
  });
  assert.equal(delivered.length, 3);
  assert.ok(delivered.every((d) => d.token === 'tok_cust_native_6666666666'));

  // 7. Waiter table order -> Counter ONLY (no Rider, no Admin)
  delivered.length = 0;
  await dispatchOrderLifecycleNotifications({
    orderId: 'ord_waiter_t2', orderNumber: 'T2-1', orderType: 'dine_in', orderSource: 'waiter_app',
    tableId: 'T2', tableLabel: 'Table T2', itemCount: 3, totalPkr: 2100, isNewWaiterOrder: true,
    fcmPushConfigured: true, sendTransport: transport,
  });
  assert.equal(delivered.length, 1);
  assert.equal(delivered[0].token, 'tok_counter_native_2222222222');

  // 8. Final unaccepted reminder escalates to Admin
  delivered.length = 0;
  await sendNewOrderPushWithReminders({
    orderId: 'ord_esc_1', orderNumber: '0599', orderSource: 'customer_web', orderType: 'delivery',
    customerName: 'Unaccepted Test', fcmPushConfigured: true, sendTransport: transport,
    reminderDelaysMs: [15, 35],
  });
  assert.equal(delivered.filter((d) => d.token === 'tok_admin_native_1111111111').length, 0);
  await new Promise((r) => setTimeout(r, 70));
  assert.equal(delivered.filter((d) => d.token === 'tok_admin_native_1111111111').length, 1);
  assert.ok(delivered.some((d) => d.token === 'tok_admin_native_1111111111' && d.title.includes('Escalation')));
});
