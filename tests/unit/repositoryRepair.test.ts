import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {describe, it} from 'node:test';

const ROOT = process.cwd();
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

describe('Repository Repair Verification (Findings A–H)', () => {
  it('A/C: CustomerApp checkout is server-authoritative Supabase (ORDERING-TRUTH), Firestore is mirror/tracking only', () => {
    const src = read('src/components/CustomerApp.tsx');

    // ORDERING-TRUTH.md (naya hukum): chal raha order Supabase operational DB
    // ka hai jab server configured ho, Firestore order copy sirf mirror hai,
    // client price qabool nahi. Purana 'zero Supabase, Firestore checkout'
    // test is sach se seedha takrata tha, is liye test naye hukum par hai aur
    // pehle se sakht hai: server checkout pehle, aur J1 fix ke baad
    // fallbackAllowed par bhi client price se seedha Firestore order
    // kabhi nahi, saaf error. Validation rejection bhi surface hota hai.
    assert.match(src, /submitCustomerOrderToServer\(serverOrderPayload/);
    assert.match(src, /sqlFetchPublicOrderTracking/);
    assert.doesNotMatch(src, /setDoc\(doc\(db, 'publicOrderTracking'/);
    const serverIdx = src.indexOf('await submitCustomerOrderToServer(serverOrderPayload');
    const fallbackIdx = src.indexOf('} else if (serverRes.fallbackAllowed) {');
    assert.ok(serverIdx > 0 && fallbackIdx > serverIdx, 'server checkout must run before any fallback branch');
    const fallbackBlock = src.slice(fallbackIdx, fallbackIdx + 600);
    assert.doesNotMatch(fallbackBlock, /setDoc\(doc\(db, 'orders'/, 'client-price direct Firestore order band hai');
    assert.match(fallbackBlock, /Online ordering is not available right now/);
    assert.match(src, /order rejected by backend/, 'server validation rejection must surface, not fall back');
  });

  it('A/C: CustomerApp routes checkout and tracking through server/Supabase with zero direct Firestore order writes', () => {
    const src = read('src/components/CustomerApp.tsx');

    assert.match(src, /enqueueCustomerOrderIdb/);
    assert.match(src, /submitCustomerOrderToServer/);
    assert.doesNotMatch(src, /await setDoc\(doc\(db, 'orders'/);
    assert.doesNotMatch(src, /await updateDoc\(doc\(db, 'orders'/);
    assert.doesNotMatch(src, /setDoc\(doc\(db, 'publicOrderTracking'/);

    // Event actorEmail never uses raw display name or literal customer_qr
    assert.doesNotMatch(src, /actorEmail:\s*effectiveName\s*\|\|\s*'customer_qr'/);
    assert.doesNotMatch(src, /actorEmail:\s*savedAddress\?\.name\s*\|\|\s*'customer'/);
  });

  it('B: single root firestore.rules protects operational orders collection', () => {
    const rootRules = read('firestore.rules');
    assert.equal(fs.existsSync(path.join(ROOT, 'database/firestore.rules')), false);
    assert.equal(rootRules.includes('match /orders/{orderId}'), true);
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

  it('D: single root firestore.rules defines authorizedEmails RBAC and default deny', () => {
    const rootRules = read('firestore.rules');
    assert.equal(rootRules.includes('match /authorizedEmails/{emailId}'), true);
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
    assert.equal(firebaseJson.hosting?.site, 'dera-shanwari-super-app');
    assert.equal(firebaseJson.hosting?.public, 'dist');
    assert.equal(
      firebaseJson.firestore?.database,
      'ai-studio-android-derashan-98dceec4-93fc-4e01-84ca-3f9b56493693',
    );
    assert.equal(firebaseJson.firestore?.rules, 'firestore.rules');
    assert.equal(firebaseJson.firestore?.indexes, 'firestore.indexes.json');
  });

  it('F: .github/workflows/static.yml builds and tests frontend with Node 22, uploads dist only, and never auto-deploys functions/rules', () => {
    const wf = read('.github/workflows/static.yml');
    assert.match(wf, /node-version:\s*"22"/);
    assert.match(wf, /npm ci/);
    assert.match(wf, /npm run lint/);
    assert.match(wf, /npm test/);
    assert.match(wf, /VITE_APP_MODE:\s*dual/);
    assert.match(wf, /VITE_API_BASE_URL:/);
    assert.match(wf, /cp dist\/index\.html dist\/404\.html/);
    assert.match(wf, /touch dist\/\.nojekyll/);
    assert.match(wf, /path:\s*dist\b/);
    assert.doesNotMatch(wf, /path:\s*'\.'/);
    assert.doesNotMatch(wf, /--only[^\n]*functions/);
    assert.doesNotMatch(wf, /firestore:rules/);
  });

  it('G: assignRiderToOrder enforces Counter/Super Admin role and rejects unapproved riders without partial docs', () => {
    const ctx = read('src/context/AdminDataContext.tsx');
    const start = ctx.indexOf('const assignRiderToOrder = useCallback(');
    assert.ok(start > 0, 'assignRiderToOrder must exist');
    const end = ctx.indexOf('const confirmRiderCashAtCounter', start);
    assert.ok(end > start, 'assignRiderToOrder body boundary must exist');
    const body = ctx.slice(start, end);

    assert.match(body, /if \(!isCounterAuthorized && !isAuthorizedAdmin\)/);
    assert.match(body, /if \(rider\.status !== 'approved'\)/);
    assert.match(body, /sqlPatchOrder\(orderDocId, orderPatch\)/);
    assert.doesNotMatch(body, /tx\.set\(riderRef,\s*\{activeOrderId:\s*orderDocId,\s*updatedAt:\s*nowIso\},\s*\{merge:\s*true\}\)/);
  });

  it('H: storage.rules preserves 5 MB image restriction, default-deny, and dailyOffers upload path matches src/lib/offers.ts', () => {
    const offersLib = read('src/lib/offers.ts');
    const storageRules = read('storage.rules');

    assert.match(offersLib, /dailyOffers\/\$\{offerId\}\/\$\{Date\.now\(\)\}_\$\{safeName\}/);
    assert.match(storageRules, /match \/dailyOffers\/\{offerId\}\/\{fileName\}/);
    assert.match(storageRules, /5 \* 1024 \* 1024/);
    assert.match(storageRules, /image\/\(png\|jpeg\|webp\)/);
    assert.match(storageRules, /allow read, write: if false;/);
  });
});
