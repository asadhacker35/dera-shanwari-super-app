import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  connectPairedDevice,
  createInMemoryPairingStore,
  createPairingCodeForAdmin,
  hashPairingSecret,
  setPairedDeviceStatus,
  verifyPairedDeviceSync,
} from '../../server.ts';
import {
  assertPairingAllowsSync,
  buildPairingQrPayload,
  decidePairingSync,
  formatPairingCode,
  getPairingDeviceId,
  isPairingCodeExpired,
  normalizePairingCode,
  parsePairingQrPayload,
  writeLocalPairingState,
} from '../../src/lib/devicePairing';
import {createOutboxRecord} from '../../src/lib/offlineOutbox';

// Counter Pairing Developer, 27 Dec 2026. Asal server function chalte hain,
// in-memory store sirf test ke liye hai, production store Firestore/Supabase.

const admin = {actorUid: 'admin_uid', actorEmail: 'admin@example.com'};
const counter = {actorUid: 'counter_uid', actorEmail: 'counter@example.com'};

class FakeLocalStorage {
  private map = new Map<string, string>();
  getItem(k: string) {
    return this.map.has(k) ? (this.map.get(k) as string) : null;
  }
  setItem(k: string, v: string) {
    this.map.set(k, String(v));
  }
  removeItem(k: string) {
    this.map.delete(k);
  }
  clear() {
    this.map.clear();
  }
}

test('code banta hai, hash save hota hai asal code nahi, expiry 10 minute', async () => {
  const store = createInMemoryPairingStore();
  const now = Date.parse('2026-12-27T20:00:00.000Z');
  const info = await createPairingCodeForAdmin(store, {
    storeName: 'Dera Shanwari',
    ...admin,
    nowMs: now,
  });
  assert.match(info.code, /^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  assert.equal(info.storeName, 'Dera Shanwari');
  assert.equal(Date.parse(info.expiresAt) - now, 10 * 60_000);
  assert.equal(isPairingCodeExpired(info.expiresAt, now + 9 * 60_000), false);
  assert.equal(isPairingCodeExpired(info.expiresAt, now + 11 * 60_000), true);

  const saved = await store.getCodeByHash(hashPairingSecret(normalizePairingCode(info.code)));
  assert.ok(saved, 'hash se code record milna chahiye');
  assert.equal(JSON.stringify(saved).includes(normalizePairingCode(info.code)), false);

  const qr = parsePairingQrPayload(info.qrPayload);
  assert.equal(qr?.code, normalizePairingCode(info.code));
  assert.equal(qr?.storeName, 'Dera Shanwari');
  assert.equal(
    parsePairingQrPayload(buildPairingQrPayload(info))?.code,
    normalizePairingCode(info.code),
  );
  assert.equal(parsePairingQrPayload('https://example.com/?pair=' + info.code)?.code, normalizePairingCode(info.code));
  assert.equal(parsePairingQrPayload('{"type":"ajnabi","code":"ABCD2345"}'), null);
  assert.equal(formatPairingCode(info.code), info.code);
});

test('sahi code connect, pending par sync band, approve par sync khula', async () => {
  const store = createInMemoryPairingStore();
  const info = await createPairingCodeForAdmin(store, {storeName: 'Dera Shanwari', ...admin});
  const connected = await connectPairedDevice(store, {
    code: info.code.toLowerCase(),
    deviceId: 'counter_tablet_1',
    deviceName: 'Counter Tablet 1',
    ...counter,
  });
  assert.equal(connected.ok, true);
  if (!connected.ok) return;
  assert.equal(connected.device.status, 'pending');
  assert.equal(connected.device.deviceName, 'Counter Tablet 1');
  assert.equal('deviceTokenHash' in connected.device, false);

  const pendingVerify = await verifyPairedDeviceSync(store, {
    deviceId: 'counter_tablet_1',
    deviceToken: connected.deviceToken,
  });
  assert.equal(pendingVerify.canSync, false);
  assert.equal(pendingVerify.reason, 'pending_approval');

  const approved = await setPairedDeviceStatus(store, {
    deviceId: 'counter_tablet_1',
    action: 'approve',
    ...admin,
  });
  assert.equal(approved.ok, true);

  const approvedVerify = await verifyPairedDeviceSync(store, {
    deviceId: 'counter_tablet_1',
    deviceToken: connected.deviceToken,
  });
  assert.equal(approvedVerify.canSync, true);
  assert.equal(approvedVerify.status, 'approved');
  assert.equal(approvedVerify.deviceName, 'Counter Tablet 1');

  // Wahi code dobara istemal nahi hoga.
  const reused = await connectPairedDevice(store, {
    code: info.code,
    deviceId: 'counter_tablet_2',
    deviceName: 'Counter Tablet 2',
    ...counter,
  });
  assert.equal(reused.ok, false);
  if (!reused.ok) assert.equal(reused.code, 'PAIRING_CODE_USED');
});

test('galat code rok, expire code rok, 5 galat koshish par lock', async () => {
  const store = createInMemoryPairingStore();
  const now = Date.parse('2026-12-27T20:00:00.000Z');
  const info = await createPairingCodeForAdmin(store, {...admin, nowMs: now});

  const wrong = await connectPairedDevice(store, {
    code: 'ZZZZ-9999',
    deviceId: 'counter_galat',
    deviceName: 'Galat Tablet',
    ...counter,
    nowMs: now,
  });
  assert.equal(wrong.ok, false);
  if (!wrong.ok) assert.equal(wrong.code, 'PAIRING_CODE_INVALID');

  const expired = await connectPairedDevice(store, {
    code: info.code,
    deviceId: 'counter_der',
    deviceName: 'Der Tablet',
    ...counter,
    nowMs: now + 11 * 60_000,
  });
  assert.equal(expired.ok, false);
  if (!expired.ok) assert.equal(expired.code, 'PAIRING_CODE_EXPIRED');

  for (let i = 0; i < 5; i += 1) {
    await connectPairedDevice(store, {
      code: 'ZZZZ-9999',
      deviceId: 'counter_lock',
      deviceName: 'Lock Tablet',
      ...counter,
      nowMs: now,
    });
  }
  const locked = await connectPairedDevice(store, {
    code: info.code,
    deviceId: 'counter_lock',
    deviceName: 'Lock Tablet',
    ...counter,
    nowMs: now,
  });
  assert.equal(locked.ok, false);
  if (!locked.ok) assert.equal(locked.code, 'PAIRING_LOCKED');
});

test('band device sync rok, purana token bhi band, ghair device abhi chale', async () => {
  const store = createInMemoryPairingStore();
  const info = await createPairingCodeForAdmin(store, {...admin});
  const connected = await connectPairedDevice(store, {
    code: info.code,
    deviceId: 'counter_band',
    deviceName: 'Band Tablet',
    ...counter,
  });
  assert.equal(connected.ok, true);
  if (!connected.ok) return;
  await setPairedDeviceStatus(store, {deviceId: 'counter_band', action: 'approve', ...admin});
  assert.equal(
    (await verifyPairedDeviceSync(store, {deviceId: 'counter_band', deviceToken: connected.deviceToken})).canSync,
    true,
  );

  await setPairedDeviceStatus(store, {deviceId: 'counter_band', action: 'revoke', ...admin});
  const revokedVerify = await verifyPairedDeviceSync(store, {
    deviceId: 'counter_band',
    deviceToken: connected.deviceToken,
  });
  assert.equal(revokedVerify.canSync, false);
  assert.equal(revokedVerify.status, 'revoked');

  // Galat token wala bhi sync nahi kar sakta.
  const info2 = await createPairingCodeForAdmin(store, {...admin});
  const second = await connectPairedDevice(store, {
    code: info2.code,
    deviceId: 'counter_doosra',
    deviceName: 'Doosra Tablet',
    ...counter,
  });
  assert.equal(second.ok, true);
  if (!second.ok) return;
  await setPairedDeviceStatus(store, {deviceId: 'counter_doosra', action: 'approve', ...admin});
  const badToken = await verifyPairedDeviceSync(store, {
    deviceId: 'counter_doosra',
    deviceToken: 'galat-token',
  });
  assert.equal(badToken.canSync, false);
  assert.equal(badToken.reason, 'device_token_invalid');

  // Kabhi pair na hua device: ordering aur sync abhi chale, counter na ruke.
  const unknown = await verifyPairedDeviceSync(store, {deviceId: 'counter_ajnabi', deviceToken: ''});
  assert.equal(unknown.status, 'unpaired');
  assert.equal(unknown.canSync, true);
  assert.equal(decidePairingSync('unpaired', true).canSync, false);
  assert.equal(decidePairingSync('revoked').canSync, false);
  assert.equal(decidePairingSync('pending').canSync, false);
  assert.equal(decidePairingSync('approved').canSync, true);
});

test('offline order device pehchan wahi jo paired device ki hai', () => {
  (globalThis as Record<string, unknown>).localStorage = new FakeLocalStorage();
  const deviceId = getPairingDeviceId();
  writeLocalPairingState({
    deviceId,
    deviceName: 'Counter Tablet 1',
    storeName: 'Dera Shanwari',
    status: 'approved',
    deviceToken: 'test-token',
    canSync: true,
  });
  const offlineOrder = createOutboxRecord({
    entityId: 'order_offline_1',
    collectionName: 'orders',
    type: 'set',
    payload: {tableId: 'table_1', items: [{name: 'Karahi', quantity: 1}]},
    sourcePortal: 'counter',
  });
  assert.equal(offlineOrder.deviceId, deviceId);
  assert.equal(assertPairingAllowsSync().canSync, true);

  writeLocalPairingState({
    deviceId,
    deviceName: 'Counter Tablet 1',
    storeName: 'Dera Shanwari',
    status: 'revoked',
    canSync: false,
  });
  assert.equal(assertPairingAllowsSync().canSync, false);
  assert.equal(assertPairingAllowsSync().reason, 'revoked');
});

test('endpoint aur UI wiring maujood, Counter ko total sale pairing se nahi', () => {
  const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
  const server = fs.readFileSync(path.join(root, 'server.ts'), 'utf8');
  for (const route of [
    '/api/pairing/code',
    '/api/pairing/connect',
    '/api/pairing/devices',
    '/api/pairing/verify',
    'camera=(self)',
  ]) {
    assert.ok(server.includes(route), `server mein ${route} hona chahiye`);
  }
  const panel = fs.readFileSync(path.join(root, 'src/components/DevicePairingPanel.tsx'), 'utf8');
  // J4 language hukum: label English ya Urdu script, Roman Urdu nahi.
  assert.ok(panel.includes('Scan QR'));
  assert.ok(panel.includes('کیو آر اسکین کریں'));
  assert.equal(panel.includes('QR Scan Karo'), false);
  assert.equal(/totalPkr|total sale|Total Sale/.test(panel.replace('total sale sirf Admin reports mein hai', '')), false);
  const counterApp = fs.readFileSync(path.join(root, 'src/components/CounterApp.tsx'), 'utf8');
  assert.ok(counterApp.includes('counter-device-pairing-btn'));
  assert.ok(counterApp.includes('ADD ITEM') || counterApp.includes('Add Item'));
  const settings = fs.readFileSync(path.join(root, 'src/components/SettingsView.tsx'), 'utf8');
  assert.ok(settings.includes('device_pairing'));
  const migration = fs.readFileSync(
    path.join(root, 'supabase/migrations/0012_counter_device_pairing.sql'),
    'utf8',
  );
  assert.ok(migration.includes('ENABLE ROW LEVEL SECURITY'));
  assert.ok(migration.includes('SIRF FILE HAI'));
});
