import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();

test('Waiter/Table Android app queries menuCategories (not forbidden categories), isolates menuItems fetch, and safely parses String/Number table & variant fields', () => {
  const repoSrc = fs.readFileSync(
    path.join(
      ROOT,
      'Dera-Shanwari-Waiter/app/src/main/java/com/derashanwari/waiter/data/repository/WaiterRepository.java',
    ),
    'utf8',
  );

  // Must NOT query forbidden /categories collection
  assert.equal(repoSrc.includes('collection("categories")'), false);
  // Must query Firestore /menuCategories and /menuItems
  assert.equal(repoSrc.includes('collection("menuCategories")'), true);
  assert.equal(repoSrc.includes('collection("menuItems")'), true);
  // Must read categoryName before legacy category
  assert.equal(repoSrc.includes('doc.getString("categoryName")'), true);
  // Must safely parse table number & seats & timestamps without unsafe doc.getLong("number")
  assert.equal(repoSrc.includes('doc.getLong("number")'), false);
  assert.equal(repoSrc.includes('doc.getLong("tableNumber")'), false);
  assert.equal(repoSrc.includes('readInt(doc, "number"'), true);
  assert.equal(repoSrc.includes("yyyy-MM-dd'T'HH:mm:ss"), true);
  // Must support both List and Map variants (and priceDeltaPkr)
  assert.equal(repoSrc.includes('raw instanceof Map'), true);
  assert.equal(repoSrc.includes('priceDeltaPkr'), true);
});

test('TableOrderActivity uses NestedScrollView, triggers silent menu sync when empty, and matches category by id or name', () => {
  const layoutXml = fs.readFileSync(
    path.join(
      ROOT,
      'Dera-Shanwari-Waiter/app/src/main/res/layout/activity_table_order.xml',
    ),
    'utf8',
  );
  assert.equal(layoutXml.includes('<androidx.core.widget.NestedScrollView'), true);
  assert.equal(layoutXml.includes('<ScrollView'), false);
  assert.equal(layoutXml.includes('btnRefreshMenu'), true);

  const activitySrc = fs.readFileSync(
    path.join(
      ROOT,
      'Dera-Shanwari-Waiter/app/src/main/java/com/derashanwari/waiter/ui/activities/TableOrderActivity.java',
    ),
    'utf8',
  );
  assert.equal(activitySrc.includes('autoMenuSyncRequested'), true);
  assert.equal(activitySrc.includes('selectedCategoryName.equalsIgnoreCase'), true);
  assert.equal(activitySrc.includes('btnRefreshMenu'), true);
});

test('Counter & Admin Android repositories safely parse tables, publicSettings/default, List+Map variants, and Offer discountedPricePkr', () => {
  const counterRepo = fs.readFileSync(
    path.join(
      ROOT,
      'Dera-Shanwari-Counter/app/src/main/java/com/derashanwari/counter/data/repository/CounterRepository.java',
    ),
    'utf8',
  );
  assert.equal(counterRepo.includes('doc.getLong("number")'), false);
  assert.equal(counterRepo.includes('doc.getLong("updatedAt")'), false);
  assert.equal(counterRepo.includes('doc.getLong("occupiedSince")'), false);
  assert.equal(counterRepo.includes('document("default")'), true);
  assert.equal(counterRepo.includes('defaultDeliveryFeePkr'), true);
  assert.equal(counterRepo.includes('doc.getString("categoryName")'), true);

  const adminMenuRepo = fs.readFileSync(
    path.join(
      ROOT,
      'Dera-Shanwari-Admin/app/src/main/java/com/shanwari/admin/repositories/MenuRepository.java',
    ),
    'utf8',
  );
  assert.equal(adminMenuRepo.includes('vObj instanceof List'), true);
  assert.equal(adminMenuRepo.includes('vObj instanceof Map'), true);

  const adminOfferRepo = fs.readFileSync(
    path.join(
      ROOT,
      'Dera-Shanwari-Admin/app/src/main/java/com/shanwari/admin/repositories/OfferRepository.java',
    ),
    'utf8',
  );
  assert.equal(adminOfferRepo.includes('"discountedPricePkr"'), true);
});

test('Web Waiter/Table portal supports ?mode=table, raises menuItems limit to 250, supports custom categories, and hides Menu on ai_chat tab', () => {
  const appSrc = fs.readFileSync(path.join(ROOT, 'src/App.tsx'), 'utf8');
  assert.equal(appSrc.includes("modeParam === 'table'"), true);

  const ctxSrc = fs.readFileSync(path.join(ROOT, 'src/context/AdminDataContext.tsx'), 'utf8');
  assert.equal(ctxSrc.includes("collection(db, 'menuItems'), limit(250)"), true);
  assert.equal(ctxSrc.includes("collection(db, 'menuCategories'), limit(100)"), true);

  const waiterSrc = fs.readFileSync(path.join(ROOT, 'src/components/WaiterApp.tsx'), 'utf8');
  assert.equal(waiterSrc.includes(") : activeView === 'menu' ? ("), true);
  assert.equal(waiterSrc.includes('customCategoryPills'), true);
  assert.equal(waiterSrc.includes('Sync Menu'), true);
});
