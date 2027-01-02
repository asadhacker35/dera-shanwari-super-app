import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {formatEnumLabel, normalizeOrderDoc} from '../../src/lib/orderNormalizer';
import {formatReceiptText} from '../../src/lib/printer';
import {
  formatThermalCustomerReceipt,
  formatThermalKitchenTicket,
} from '../../src/lib/rawbtPrint';
import type {OrderRecord, RestaurantSettings} from '../../src/types';

const ROOT = process.cwd();

const BASE_SETTINGS: RestaurantSettings = {
  id: 'default',
  name: 'Dera Shanwari',
  urduName: 'دیره شنوار',
  descriptor: 'Restaurant and Fast Food',
  logoUrl: '',
  officialWhatsApp: '',
  phone: '',
  address: '',
  openingHours: '',
  deliveryAreas: '',
  taxPercent: 0,
  defaultDeliveryFeePkr: 150,
  deliveryFeePresets: [100, 150, 200],
  allowCustomDeliveryFee: true,
  paymentMethods: ['Cash'],
  receiptFooter: 'Thank you!',
  prepTargetMinutes: 20,
  language: 'en',
  printerPaperWidth: '80mm',
  autoPrintOnAccept: false,
  autoPrintWebOrders: true,
  localBridgeUrl: 'http://127.0.0.1:18080',
  customerWebUrl: 'https://derashanwariss.cc.cd',
};

test('1. normalizeOrderDoc & formatEnumLabel safely handle missing channel/orderType/status/createdAt without throwing', () => {
  assert.equal(formatEnumLabel(undefined, 'pos_walkin'), 'pos walkin');
  assert.equal(formatEnumLabel(null, 'delivery'), 'delivery');
  assert.equal(formatEnumLabel('customer_web'), 'customer web');

  const corruptRaw = {
    orderNumber: undefined,
    channel: undefined,
    orderType: undefined,
    status: undefined,
    paymentStatus: undefined,
    items: null,
    totalPkr: 'NaN',
    createdAt: 1730000000000,
  } as unknown as Record<string, unknown>;

  const normalized = normalizeOrderDoc('ord_legacy_1', corruptRaw);
  assert.equal(normalized.id, 'ord_legacy_1');
  assert.equal(normalized.orderNumber, 'ord_legacy_1');
  assert.equal(normalized.channel, 'pos_walkin');
  assert.equal(normalized.orderType, 'delivery');
  assert.equal(normalized.status, 'pending');
  assert.equal(normalized.paymentStatus, 'unpaid');
  assert.deepEqual(normalized.items, []);
  assert.equal(typeof normalized.createdAt, 'string');
  assert.ok(normalized.createdAt.length > 10);
});

test('2. Thermal & receipt formatters do not crash when legacy cached orders lack channel/orderType/orderNumber', () => {
  const partialOrder = {
    id: 'ord_partial_9',
    items: [
      {
        lineId: 'l1',
        itemId: 'i1',
        name: 'Chicken Karahi',
        unitPricePkr: 1800,
        quantity: 1,
        lineTotalPkr: 1800,
      },
    ],
    subtotalPkr: 1800,
    discountPkr: 0,
    taxPkr: 0,
    deliveryFeePkr: 0,
    extraChargesPkr: 0,
    totalPkr: 1800,
    paidPkr: 0,
    paymentMethod: 'Cash',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  } as unknown as OrderRecord;

  const receipt = formatReceiptText(partialOrder, BASE_SETTINGS, 'customer_receipt');
  assert.match(receipt, /ord_partial_9/);
  assert.match(receipt, /Chicken Karahi/);

  const kot = formatThermalKitchenTicket(partialOrder, '80mm');
  assert.match(kot, /DELIVERY/);
  assert.match(kot, /POS WALKIN/);

  const cust = formatThermalCustomerReceipt(partialOrder, BASE_SETTINGS);
  assert.match(cust, /CUSTOMER BILL/);
  assert.match(cust, /1x Chicken Karahi/);
});

test('3. Vite config enables code splitting, static manifest, and version.json emission', () => {
  const viteCfg = fs.readFileSync(path.resolve(ROOT, 'vite.config.ts'), 'utf8');
  assert.match(viteCfg, /base:\s*['"]\.\/['"]/);
  assert.doesNotMatch(viteCfg, /codeSplitting:\s*false/);
  assert.match(viteCfg, /version\.json/);
  assert.match(viteCfg, /VITE_BUILD_VERSION/);

  const manifest = JSON.parse(
    fs.readFileSync(path.resolve(ROOT, 'public/manifest.webmanifest'), 'utf8'),
  ) as {start_url?: string; scope?: string};
  assert.equal(manifest.start_url, './');
  assert.equal(manifest.scope, './');
});

test('4. Single authoritative sw-notifications.js uses cache v12+, hashed asset caching, and version.json bypass', () => {
  assert.equal(fs.existsSync(path.resolve(ROOT, 'public/firebase-messaging-sw.js')), false);
  const swSrc = fs.readFileSync(path.resolve(ROOT, 'public/sw-notifications.js'), 'utf8');
  assert.match(swSrc, /dera-offline-app-v1[2-9]/);
  assert.match(swSrc, /dera-hashed-assets-v[1-9]/);
  assert.match(swSrc, /PRECACHE_BUILD_ASSETS/);
  assert.match(swSrc, /version\.json/);
  assert.match(swSrc, /addEventListener\('push'/);
  assert.match(swSrc, /addEventListener\('notificationclick'/);
  assert.match(swSrc, /caches\.delete/);
  assert.doesNotMatch(swSrc, /supabase/i);
});

test('5. main.tsx, index.html, and App.tsx enforce single SW authority, smart watchdog, version check, and lazy portals', () => {
  const mainSrc = fs.readFileSync(path.resolve(ROOT, 'src/main.tsx'), 'utf8');
  assert.match(mainSrc, /register\('\.\/sw-notifications\.js'/);
  assert.match(mainSrc, /updateViaCache:\s*'none'/);
  assert.match(mainSrc, /version\.json/);
  assert.doesNotMatch(mainSrc, /virtual:pwa-register/);

  const htmlSrc = fs.readFileSync(path.resolve(ROOT, 'index.html'), 'utf8');
  assert.match(htmlSrc, /Loading Dera Shanwari/);
  assert.match(htmlSrc, /__DERA_RESET_CACHE_AND_RELOAD__/);
  assert.match(htmlSrc, /__DERA_SHOW_BOOT_ERROR__/);
  assert.match(htmlSrc, /Application Recovery|Startup Recovery/);
  assert.match(htmlSrc, /Details/);
  assert.match(htmlSrc, /vite:preloadError/);

  const appSrc = fs.readFileSync(path.resolve(ROOT, 'src/App.tsx'), 'utf8');
  assert.match(appSrc, /url\.searchParams\.set\('mode',\s*nextMode\)/);
  assert.match(appSrc, /React\.lazy|lazyWithRetry\(|lazy\(/);
  assert.doesNotMatch(appSrc, /url\.pathname\s*=\s*'\/'\s*;/);
});

test('6. firebase.json prevents stale caching of sw-notifications.js and /version.json while allowing hashed asset caching', () => {
  const fbJson = JSON.parse(fs.readFileSync(path.resolve(ROOT, 'firebase.json'), 'utf8')) as {
    hosting?: {headers?: Array<{source: string; headers: Array<{key: string; value: string}>}>};
  };
  const headers = fbJson.hosting?.headers || [];
  const swNotifHeader = headers.find((h) => h.source === '/sw-notifications.js');
  assert.ok(swNotifHeader, 'firebase.json must define no-cache headers for /sw-notifications.js');
  assert.ok(
    swNotifHeader.headers.some((h) => h.key.toLowerCase() === 'cache-control' && h.value.includes('no-store')),
  );
  const versionHeader = headers.find((h) => h.source === '/version.json');
  assert.ok(versionHeader, 'firebase.json must define no-cache headers for /version.json');
  assert.ok(
    versionHeader.headers.some((h) => h.key.toLowerCase() === 'cache-control' && h.value.includes('no-store')),
  );
});

test('7. AdminDataContext hydrates cached snapshots safely, syncs publicSettings, and preserves authorizedEmails waiter access', () => {
  const ctxSrc = fs.readFileSync(path.resolve(ROOT, 'src/context/AdminDataContext.tsx'), 'utf8');
  assert.match(ctxSrc, /import\s+\{normalizeOrderDoc as normalizeOrderFields\}\s+from\s+'\.\.\/lib\/orderNormalizer'/);
  assert.match(ctxSrc, /\(initialSnapshot\?\.orders \|\| \[\]\)\.map\(/);
  assert.match(ctxSrc, /toPublicSettingsDoc/);
  assert.match(ctxSrc, /toOperationalSettingsDoc/);
  assert.match(ctxSrc, /toPrivateSettingsDoc/);
  assert.match(ctxSrc, /doc\(db,\s*'publicSettings',\s*'default'\)/);
  assert.match(ctxSrc, /authorizedWaiterEmailRef\.current/);

  const customerSrc = fs.readFileSync(path.resolve(ROOT, 'src/components/CustomerApp.tsx'), 'utf8');
  assert.match(customerSrc, /doc\(db,\s*'publicSettings',\s*'default'\)/);
  assert.doesNotMatch(customerSrc, /doc\(db,\s*'restaurantSettings',\s*'default'\)/);
});
