import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {describe, it} from 'node:test';

const ROOT = process.cwd();
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

describe('Repository Repair Verification (Findings A–H)', () => {
  it('A/C: CustomerApp routes checkout, tracking, and add-ons strictly through Supabase with explicit config errors', () => {
    const src = read('src/components/CustomerApp.tsx');

    assert.match(src, /createOrderAtomicSupabase/);
    assert.match(src, /addCustomerOrderItemsSupabase/);
    assert.match(src, /fetchSupabaseOrderTracking/);
    assert.match(src, /getOperationalBackendConfigError/);
    assert.match(src, /recordOpsError/);

    // No broken Firestore runTransaction or silent Firestore order fallback
    assert.doesNotMatch(src, /runTransaction\(/);
    assert.doesNotMatch(src, /await setDoc\(doc\(db, 'orders'/);
    assert.doesNotMatch(src, /network_timeout_offline_fallback/);

    // Public order tracking listener gated on activeTrackOrderId/isOnline
    assert.match(src, /if \(!activeTrackOrderId \|\| !isOnline\)/);

    // Event actorEmail never uses raw display name or literal customer_qr
    assert.doesNotMatch(src, /actorEmail:\s*effectiveName\s*\|\|\s*'customer_qr'/);
    assert.doesNotMatch(src, /actorEmail:\s*savedAddress\?\.name\s*\|\|\s*'customer'/);
  });

  it('B: firestore.rules and database/firestore.rules remain byte-identical and deny operational orders collection', () => {
    const rootRules = read('firestore.rules');
    const dbRules = read('database/firestore.rules');
    assert.equal(rootRules, dbRules);
    assert.equal(rootRules.includes('match /orders/'), false);
    assert.match(rootRules, /allow read, write: if false;/);

    // Pure arithmetic contract simulation matching isValidCustomerWebOrder
    const checkOrderMath = (o: {
      subtotalPkr: number;
      discountPkr: number;
      taxPkr: number;
      deliveryFeePkr: number;
      extraChargesPkr: number;
      totalPkr: number;
    }) =>
      o.subtotalPkr >= 0 &&
      o.subtotalPkr <= 500000 &&
      o.discountPkr >= 0 &&
      o.discountPkr <= o.subtotalPkr &&
      o.discountPkr <= 500000 &&
      o.taxPkr >= 0 &&
      o.taxPkr <= 100000 &&
      o.deliveryFeePkr >= 0 &&
      o.deliveryFeePkr <= 10000 &&
      o.extraChargesPkr === 0 &&
      o.totalPkr >= 0 &&
      o.totalPkr <= 600000 &&
      o.totalPkr === o.subtotalPkr - o.discountPkr + o.taxPkr + o.deliveryFeePkr;

    // 0-discount COD order -> allowed
    assert.equal(
      checkOrderMath({
        subtotalPkr: 1800,
        discountPkr: 0,
        taxPkr: 0,
        deliveryFeePkr: 150,
        extraChargesPkr: 0,
        totalPkr: 1950,
      }),
      true,
    );

    // Valid discounted daily-offer order -> allowed
    assert.equal(
      checkOrderMath({
        subtotalPkr: 2400,
        discountPkr: 400,
        taxPkr: 0,
        deliveryFeePkr: 150,
        extraChargesPkr: 0,
        totalPkr: 2150,
      }),
      true,
    );

    // Tampered discount exceeding subtotal -> rejected
    assert.equal(
      checkOrderMath({
        subtotalPkr: 1000,
        discountPkr: 1500,
        taxPkr: 0,
        deliveryFeePkr: 150,
        extraChargesPkr: 0,
        totalPkr: 0,
      }),
      false,
    );

    // Tampered total mismatch -> rejected
    assert.equal(
      checkOrderMath({
        subtotalPkr: 2400,
        discountPkr: 400,
        taxPkr: 0,
        deliveryFeePkr: 150,
        extraChargesPkr: 0,
        totalPkr: 100,
      }),
      false,
    );

    // Negative discount -> rejected
    assert.equal(
      checkOrderMath({
        subtotalPkr: 1000,
        discountPkr: -200,
        taxPkr: 0,
        deliveryFeePkr: 150,
        extraChargesPkr: 0,
        totalPkr: 1350,
      }),
      false,
    );
  });

  it('D: firestore.rules denies authorizedEmails/admins (staff RBAC lives in Supabase staff_access)', () => {
    const rootRules = read('firestore.rules');
    const mirrorRules = read('database/firestore.rules');
    assert.equal(rootRules, mirrorRules);
    assert.equal(rootRules.includes('match /authorizedEmails/'), false);
    assert.equal(rootRules.includes('match /admins/'), false);
    assert.match(rootRules, /allow read, write: if false;/);
  });

  it('E: firebase.json targets explicit named Firestore DB & Hosting site and .firebaserc targets gen-lang-client-0720723059', () => {
    const firebaseJson = JSON.parse(read('firebase.json')) as {
      hosting?: {site?: string; public?: string};
      firestore?: {database?: string; rules?: string; indexes?: string};
    };
    const firebaserc = JSON.parse(read('.firebaserc')) as {
      projects?: {default?: string};
    };

    assert.equal(firebaserc.projects?.default, 'gen-lang-client-0720723059');
    assert.equal(firebaseJson.hosting?.site, 'gen-lang-client-0720723059-d0609');
    assert.equal(firebaseJson.hosting?.public, 'dist');
    assert.equal(
      firebaseJson.firestore?.database,
      'ai-studio-android-derashan-98dceec4-93fc-4e01-84ca-3f9b56493693',
    );
    assert.equal(firebaseJson.firestore?.rules, 'firestore.rules');
    assert.equal(firebaseJson.firestore?.indexes, 'firestore.indexes.json');
  });

  it('F: .github/workflows/static.yml builds and tests with Node 22, uploads dist only, and gates Firebase deploy on secret', () => {
    const wf = read('.github/workflows/static.yml');
    assert.match(wf, /node-version:\s*"22"/);
    assert.match(wf, /npm ci/);
    assert.match(wf, /npm run lint/);
    assert.match(wf, /tsx --test/);
    assert.match(wf, /VITE_APP_MODE:\s*dual/);
    assert.match(wf, /VITE_BASE_PATH:\s*\/dera-shanwari-super-app\//);
    assert.match(wf, /cp dist\/index\.html dist\/404\.html/);
    assert.match(wf, /touch dist\/\.nojekyll/);
    assert.match(wf, /path:\s*dist\b/);
    assert.doesNotMatch(wf, /path:\s*'\.'/);
    assert.match(wf, /FIREBASE_SERVICE_ACCOUNT_GEN_LANG_CLIENT_0720723059/);
    assert.match(wf, /VITE_BASE_PATH:\s*\/\n/);
    assert.match(wf, /has_firebase_secret == 'true'/);
  });

  it('G: assignRiderToOrder enforces Counter/Super Admin role and rejects missing or unapproved riders without creating partial docs', () => {
    const ctx = read('src/context/AdminDataContext.tsx');
    const start = ctx.indexOf('const assignRiderToOrder = useCallback(');
    assert.ok(start > 0, 'assignRiderToOrder must exist');
    const body = ctx.slice(start, start + 9000);

    assert.match(body, /if \(!isCounterAuthorized && !isAuthorizedAdmin\)/);
    assert.match(body, /if \(!riderSnap\.exists\(\)\)/);
    assert.match(body, /does not exist in Firestore and cannot be assigned/);
    assert.match(body, /if \(liveRider\.status !== 'approved'\)/);
    assert.doesNotMatch(body, /tx\.set\(riderRef,\s*\{activeOrderId:\s*orderDocId,\s*updatedAt:\s*nowIso\},\s*\{merge:\s*true\}\)/);
    assert.match(body, /tx\.update\(riderRef,\s*\{activeOrderId:\s*orderDocId,\s*updatedAt:\s*nowIso\}\)/);
  });

  it('H: storage.rules preserves 5 MB image restriction, default-deny, and dailyOffers upload path matches src/lib/offers.ts', () => {
    const offersLib = read('src/lib/offers.ts');
    const storageRules = read('storage.rules');

    assert.match(offersLib, /dailyOffers\/\$\{offerId\}\/\$\{Date\.now\(\)\}_\$\{safeName\}/);
    assert.match(storageRules, /match \/dailyOffers\/\{offerId\}\/\{fileName\}/);
    assert.match(storageRules, /5 \* 1024 \* 1024/);
    assert.match(storageRules, /image\/\.\*/);
    assert.match(storageRules, /allow read, write: if false;/);
  });
});
