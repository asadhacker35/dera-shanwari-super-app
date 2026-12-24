import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildPrintOnceKey,
  hasSlipPrintedOnce,
  markSlipPrintedOnce,
  shouldBlockDuplicatePrint,
} from '../../src/lib/printOnceGuard.ts';

function createMemoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
    removeItem: (k: string) => {
      map.delete(k);
    },
  };
}

test('printOnceGuard allows first kitchen & bill print and blocks duplicates', () => {
  const storage = createMemoryStorage();
  const kitchenTarget = {orderId: 'ord-101', slipType: 'kitchen' as const, orderRevision: 1};
  const billTarget = {orderId: 'ord-101', slipType: 'bill' as const, orderRevision: 1};

  assert.equal(hasSlipPrintedOnce(kitchenTarget, storage), false);
  assert.equal(shouldBlockDuplicatePrint({target: kitchenTarget, kitchenPrintCount: 0, storage}), false);

  markSlipPrintedOnce(kitchenTarget, storage);
  assert.equal(hasSlipPrintedOnce(kitchenTarget, storage), true);
  assert.equal(shouldBlockDuplicatePrint({target: kitchenTarget, kitchenPrintCount: 0, storage}), true);

  // Bill is independent of kitchen slip
  assert.equal(shouldBlockDuplicatePrint({target: billTarget, customerPrintCount: 0, storage}), false);
  markSlipPrintedOnce(billTarget, storage);
  assert.equal(shouldBlockDuplicatePrint({target: billTarget, customerPrintCount: 0, storage}), true);
});

test('printOnceGuard allows new orderRevision and unique addOnId only once', () => {
  const storage = createMemoryStorage();
  const rev1 = {orderId: 'ord-202', slipType: 'kitchen' as const, orderRevision: 1};
  const rev2 = {orderId: 'ord-202', slipType: 'kitchen' as const, orderRevision: 2};
  const addOnA = {orderId: 'ord-202', slipType: 'kitchen' as const, addOnId: 'addon-A'};
  const addOnB = {orderId: 'ord-202', slipType: 'kitchen' as const, addOnId: 'addon-B'};

  markSlipPrintedOnce(rev1, storage);
  assert.equal(shouldBlockDuplicatePrint({target: rev1, kitchenPrintCount: 1, storage}), true);
  // Higher revision is allowed even if server count is > 0
  assert.equal(shouldBlockDuplicatePrint({target: rev2, kitchenPrintCount: 1, storage}), false);

  // Unique add-on KOTs each print once
  assert.equal(buildPrintOnceKey(addOnA).includes('addon-A'), true);
  assert.equal(shouldBlockDuplicatePrint({target: addOnA, kitchenPrintCount: 2, storage}), false);
  markSlipPrintedOnce(addOnA, storage);
  assert.equal(shouldBlockDuplicatePrint({target: addOnA, kitchenPrintCount: 2, storage}), true);
  assert.equal(shouldBlockDuplicatePrint({target: addOnB, kitchenPrintCount: 2, storage}), false);
});

test('printOnceGuard blocks rev 1 reprint when customerPrintCount > 0 unless explicitReprint', () => {
  const storage = createMemoryStorage();
  const target = {orderId: 'ord-303', slipType: 'bill' as const, orderRevision: 1};

  assert.equal(shouldBlockDuplicatePrint({target, customerPrintCount: 1, storage}), true);
  assert.equal(
    shouldBlockDuplicatePrint({target, customerPrintCount: 1, explicitReprint: true, storage}),
    false,
  );
});

test('standalone portals: src/App.tsx omits cross-portal switcher props on live portals', () => {
  const appSrc = fs.readFileSync(path.resolve('src/App.tsx'), 'utf8');
  const livePortalSection = appSrc.slice(appSrc.indexOf('if (mode ==='));
  const forbiddenProps = [
    'onSwitchPortal={',
    'onOpenCounterApp={',
    'onOpenRiderApp={',
    'onOpenAdminPortal={',
    'onOpenCustomerMenu={',
    'onBackToCustomer={',
    'onOpenCustomerStorefront={',
    'onOpenPortal={',
  ];
  for (const prop of forbiddenProps) {
    assert.equal(
      livePortalSection.includes(prop),
      false,
      `Expected live portal routing in src/App.tsx not to pass ${prop}`,
    );
  }
});

test('offline-first boot & print-once wiring checks', () => {
  const ctxSrc = fs.readFileSync(path.resolve('src/context/AdminDataContext.tsx'), 'utf8');
  assert.equal(
    ctxSrc.includes('hasCachedCounterSession'),
    true,
    'AdminDataContext must include hasCachedCounterSession for instant offline Counter boot',
  );

  const counterSrc = fs.readFileSync(path.resolve('src/components/CounterApp.tsx'), 'utf8');
  assert.equal(
    counterSrc.includes('setActiveDeskTab'),
    false,
    'CounterApp must not reference nonexistent setActiveDeskTab setter',
  );
  assert.equal(
    counterSrc.includes('shouldBlockDuplicatePrint'),
    true,
    'CounterApp must enforce shouldBlockDuplicatePrint before printing',
  );

  const settingsSrc = fs.readFileSync(path.resolve('src/components/CustomerSettingsPanel.tsx'), 'utf8');
  assert.equal(
    settingsSrc.includes('{(onOpenPortal || onOpenAdminPortal) && ('),
    true,
    'CustomerSettingsPanel must hide Staff portals section when no portal switcher handler is passed',
  );
});
