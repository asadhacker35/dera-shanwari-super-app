import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {describe, it} from 'node:test';

const ROOT = process.cwd();
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

describe('J1 ordering sach, Counter 3 button, total sale sirf Admin', () => {
  it('Counter occupied table primary sirf ADD ITEM, PRINT BILL, CLEAR TABLE', () => {
    const panel = read('src/components/CounterTablesPanel.tsx');
    assert.match(panel, /<span>ADD ITEM<\/span>/);
    assert.match(panel, /'PRINT BILL'/);
    assert.match(panel, /<span>CLEAR TABLE<\/span>/);
    assert.match(panel, /'BILL PRINTED'/);
    // Clear confirmation ke baghair nahi, settle permission lazmi
    assert.match(panel, /CONFIRM CLEAR TABLE/);
    assert.match(panel, /can\('settle'\)/);
  });

  it('Rs 0 / client price: customer fallback seedha Firestore order band', () => {
    const client = read('src/lib/customerOrderClient.ts');
    assert.doesNotMatch(client, /fallbackAllowed: true/);
    const customer = read('src/components/CustomerApp.tsx');
    assert.doesNotMatch(customer, /await setDoc\(doc\(db, 'orders', orderId\), cleanOrderDoc/);
    assert.doesNotMatch(customer, /await setDoc\(doc\(db, 'orders', orderId\), next\.orderDoc/);
    // AI add-item server merge se, client total updateDoc se nahi
    assert.match(customer, /add_items_to_active_order[\s\S]*?sqlMergeCustomerTableItems\(\{\s*orderId: activeOrd\.id/);
    const server = read('server.ts');
    assert.match(server, /merge-table-items[\s\S]*?fallbackAllowed: false/);
    assert.match(server, /if \(totals\.items\.some\(\(it\) => !\(it\.unitPricePkr > 0\)\)\)/);
  });

  it('active firestore.rules direct customer create band, sirf staff', () => {
    const rules = read('firestore.rules');
    const orders = rules.slice(rules.indexOf('match /orders/{orderId}'));
    const createLine = orders.slice(0, orders.indexOf('allow update'));
    assert.match(createLine, /allow create: if \(isAdmin\(\) \|\| isOperationalRole\(\) \|\| isWaiterRole\(\)\)[\s\S]*?totalPkr > 0/);
    assert.doesNotMatch(createLine, /isValidNewCustomerOrder\(request\.resource\.data\)/);
    assert.match(rules, /canReadRunningOrder\(resource\.data\)/);
  });

  it('total sale aur purana payment sirf Admin, backend aur UI dono', () => {
    const server = read('server.ts');
    assert.match(server, /function hasSalesHistoryAccess[\s\S]*?return access\.isSuperAdmin;/);
    assert.match(server, /filterOrdersForRole\(access, rows/);
    assert.match(server, /Completed order aur payment record sirf Admin/);
    for (const file of [
      'src/components/CounterApp.tsx',
      'src/components/WaiterApp.tsx',
      'src/components/KitchenDisplayView.tsx',
    ]) {
      const src = read(file);
      assert.doesNotMatch(src, /Today's Item Counts|computeDailyItemCounts/, file);
    }
    const waiter = read('src/components/WaiterApp.tsx');
    assert.doesNotMatch(waiter, /customer_receipt|Print Table Bill/);
  });
});

import {recomputeOrderTotals} from '../../src/lib/orderFlowHardening.ts';

describe('J1 catalog price sach', () => {
  it('Rs 0 item, Rs 0 offer, kal wali offer aur ghalat variant sab reject', () => {
    const base = {orderType: 'delivery' as const, defaultDeliveryFeePkr: 0};
    assert.equal(recomputeOrderTotals({...base, items: [{itemId: 'a', quantity: 1}], menuItems: [{id: 'a', name: 'A', pricePkr: 0, available: true}]}).ok, false);
    assert.equal(recomputeOrderTotals({...base, items: [{offerId: 'o1', quantity: 1}], menuItems: [], dailyOffers: [{id: 'o1', title: 'O', discountedPricePkr: 0, available: true, published: true}]}).ok, false);
    const tomorrow = new Date(Date.now() + 86400000).toISOString();
    assert.equal(recomputeOrderTotals({...base, items: [{offerId: 'o1', quantity: 1}], menuItems: [], dailyOffers: [{id: 'o1', title: 'O', discountedPricePkr: 500, available: true, published: true, startAt: tomorrow}]}).ok, false);
    assert.equal(recomputeOrderTotals({...base, items: [{itemId: 'a', quantity: 1, variantId: 'full', variantLabel: 'Full'}], menuItems: [{id: 'a', name: 'A', pricePkr: 500, available: true, variants: [{id: 'half', name: 'Half', pricePkr: 500}]}]}).ok, false);
    const good = recomputeOrderTotals({...base, items: [{itemId: 'a', quantity: 2, unitPricePkr: 1} as never], menuItems: [{id: 'a', name: 'A', pricePkr: 500, available: true}]});
    assert.equal(good.ok, true);
    assert.equal(good.totalPkr, 1000);
  });
});
