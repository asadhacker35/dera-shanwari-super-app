// Fix Team B 29 Dec 2026: (1) reservation naam/phone public table get se
// band, private subdoc staff-only. (2) waiter naya table order catalog
// price se server par dobara banta hai, farzi sasti price save nahi hoti.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {rebuildWaiterNewOrderFromCatalog} from '../../server.ts';

const read = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');

const catalog = {
  menuItems: [
    {
      id: 'karahi',
      name: 'Chicken Karahi',
      pricePkr: 1450,
      available: true,
      variants: [
        {id: 'half', name: 'Half', pricePkr: 800},
        {id: 'full', name: 'Full', pricePkr: 1450},
      ],
      modifiers: [{name: 'Extra Raita', priceDeltaPkr: 100}],
    },
    {id: 'naan', name: 'Naan', pricePkr: 60, available: true},
    {id: 'band', name: 'Band Dish', pricePkr: 500, available: false},
  ],
  dailyOffers: [
    {
      id: 'deal1',
      title: 'Family Deal',
      discountedPricePkr: 1999,
      regularPricePkr: 2600,
      available: true,
      published: true,
    },
    {
      id: 'deal-purani',
      title: 'Purani Deal',
      discountedPricePkr: 999,
      regularPricePkr: 2600,
      available: true,
      published: true,
      expiresAt: '2020-01-01T00:00:00.000Z',
    },
  ],
};

const basePayload = {
  orderType: 'dine_in',
  tableId: 'table_5',
  serverName: 'Ali',
  status: 'new',
};

test('waiter farzi sasti price: order catalog price se dobara banta hai', () => {
  const r = rebuildWaiterNewOrderFromCatalog({
    payload: {
      ...basePayload,
      items: [
        {lineId: 'l1', itemId: 'karahi', name: 'Chicken Karahi', variantLabel: 'Full', quantity: 2, unitPricePkr: 1, lineTotalPkr: 2},
        {lineId: 'l2', itemId: 'naan', name: 'Naan', quantity: 4, unitPricePkr: 1, lineTotalPkr: 4},
      ],
      subtotalPkr: 6,
      taxPkr: 999,
      extraChargesPkr: 999,
      totalPkr: 2004,
    },
    catalog,
  });
  assert.equal(r.ok, true);
  if (!r.ok) return;
  const items = r.clean.items as Array<Record<string, unknown>>;
  assert.equal(items[0].unitPricePkr, 1450);
  assert.equal(items[0].lineTotalPkr, 2900);
  assert.equal(items[1].unitPricePkr, 60);
  assert.equal(r.clean.subtotalPkr, 2900 + 240);
  assert.equal(r.clean.totalPkr, 2900 + 240);
  assert.equal(r.clean.remainingBalancePkr, 2900 + 240);
  assert.equal(r.clean.taxPkr, 0);
  assert.equal(r.clean.extraChargesPkr, 0);
  assert.equal(r.clean.discountPkr, 0);
  assert.equal(r.clean.paidPkr, 0);
});

test('waiter cart variant naam suffix "(Half)" catalog variant se milta hai', () => {
  const r = rebuildWaiterNewOrderFromCatalog({
    payload: {
      ...basePayload,
      items: [{lineId: 'karahi_Half', itemId: 'karahi', name: 'Chicken Karahi (Half)', quantity: 1, unitPricePkr: 1, lineTotalPkr: 1, department: 'kitchen'}],
      subtotalPkr: 1,
      totalPkr: 1,
    },
    catalog,
  });
  assert.equal(r.ok, true);
  if (!r.ok) return;
  const items = r.clean.items as Array<Record<string, unknown>>;
  assert.equal(items[0].unitPricePkr, 800);
  assert.equal(items[0].variantLabel, 'Half');
  assert.equal(items[0].department, 'kitchen');
  assert.equal(r.clean.totalPkr, 800);
  // Farzi suffix catalog variant nahi, base price lagegi, sasti nahi.
  const fake = rebuildWaiterNewOrderFromCatalog({
    payload: {
      ...basePayload,
      items: [{itemId: 'karahi', name: 'Chicken Karahi (Muft)', quantity: 1, unitPricePkr: 1, lineTotalPkr: 1}],
      subtotalPkr: 1,
      totalPkr: 1,
    },
    catalog,
  });
  assert.equal(fake.ok, true);
  if (fake.ok) assert.equal(fake.clean.totalPkr, 1450);
});

test('waiter farzi item, variant, modifier, band dish aur purani offer reject', () => {
  const cases: Array<Record<string, unknown>> = [
    {itemId: 'farzi-dish', name: 'Farzi', quantity: 1, unitPricePkr: 1},
    {itemId: 'band', name: 'Band Dish', quantity: 1, unitPricePkr: 1},
    {itemId: 'karahi', name: 'Chicken Karahi', variantLabel: 'Muft Size', quantity: 1, unitPricePkr: 1},
    {itemId: 'karahi', name: 'Chicken Karahi', quantity: 1, unitPricePkr: 1, modifiers: [{name: 'Muft Sab Kuch'}]},
    {itemId: 'offer::deal-purani', name: 'Purani Deal', quantity: 1, unitPricePkr: 1},
    {name: 'Naam Se Dish', quantity: 1, unitPricePkr: 1},
  ];
  for (const item of cases) {
    const r = rebuildWaiterNewOrderFromCatalog({
      payload: {...basePayload, items: [item], subtotalPkr: 1, totalPkr: 1},
      catalog,
    });
    assert.equal(r.ok, false, JSON.stringify(item));
  }
});

test('waiter modifier aur offer price bhi catalog se, client delta nahi', () => {
  const r = rebuildWaiterNewOrderFromCatalog({
    payload: {
      ...basePayload,
      items: [
        {itemId: 'karahi', name: 'Chicken Karahi', quantity: 1, unitPricePkr: 1, modifiers: [{name: 'Extra Raita', priceDeltaPkr: 0}]},
        {itemId: 'offer::deal1', name: 'Family Deal', quantity: 1, unitPricePkr: 1},
      ],
      subtotalPkr: 2,
      totalPkr: 2,
    },
    catalog,
  });
  assert.equal(r.ok, true);
  if (!r.ok) return;
  const items = r.clean.items as Array<Record<string, unknown>>;
  assert.equal(items[0].unitPricePkr, 1550);
  assert.equal(items[1].unitPricePkr, 1999);
  assert.equal(r.clean.totalPkr, 1550 + 1999);
});

test('server wiring: waiter naya order PUT mein catalog rebuild se guzarta hai', () => {
  const server = read('server.ts');
  const putIdx = server.indexOf("app.put('/api/sql/orders/:id'");
  const patchIdx = server.indexOf("app.patch('/api/sql/orders/:id'");
  const putBlock = server.slice(putIdx, patchIdx);
  assert.match(putBlock, /access\.isWaiterOnly/);
  assert.match(putBlock, /if \(!existing\) \{/);
  assert.match(putBlock, /rebuildWaiterNewOrderFromCatalog\(\{payload, catalog\}\)/);
  assert.match(putBlock, /CATALOG_UNAVAILABLE/);
});

test('rules: reservation naam/phone wala table public get band, private subdoc staff-only', () => {
  for (const file of ['firestore.rules', 'firestore.rules.proposed']) {
    const rules = read(file);
    const start = rules.indexOf('match /tables/{tableId}');
    const end = rules.indexOf('match /orders/{orderId}', start);
    assert.ok(start >= 0 && end > start, file);
    const block = rules.slice(start, end);
    // Public get khula nahi raha.
    assert.equal(/allow get: if true;/.test(block), false, file);
    assert.match(block, /function tableHasPrivateReservation\(data\)/, file);
    assert.match(block, /'guestName' in data\.reservedFor/, file);
    assert.match(block, /'phone' in data\.reservedFor/, file);
    assert.match(
      block,
      /allow get: if isAdmin\(\) \|\| isCounter\(\) \|\| isWaiter\(\)\s*\|\| !tableHasPrivateReservation\(resource\.data\);/,
      file,
    );
    // List staff-only hi rahi.
    assert.match(block, /allow list: if isAdmin\(\) \|\| isCounter\(\) \|\| isWaiter\(\);/, file);
    // Private reservation subdoc: public bilkul nahi.
    assert.match(block, /match \/private\/\{privateId\} \{/, file);
    assert.match(block, /allow get, list: if isAdmin\(\) \|\| isCounter\(\) \|\| isWaiter\(\);/, file);
    assert.match(block, /allow create, update, delete: if isAdmin\(\) \|\| isCounter\(\);/, file);
  }
});
