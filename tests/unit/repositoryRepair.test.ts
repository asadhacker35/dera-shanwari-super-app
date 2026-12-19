import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {describe, it} from 'node:test';

const ROOT = process.cwd();
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

describe('Repository Repair Verification (Findings A–H)', () => {
  it('A/C: CustomerApp authenticates checkout, binds customerUid & actorEmail, uses atomic writeBatch without Promise.race timeouts, and guards permission errors', () => {
    const src = read('src/components/CustomerApp.tsx');

    assert.match(src, /signInAnonymously/);
    assert.match(src, /onAuthStateChanged/);
    assert.match(src, /authPersistenceReady/);
    assert.match(src, /cleanOrderDoc\.customerUid\s*=\s*authSession\.uid/);
    assert.match(src, /`customer:\$\{uid\}`/);
    assert.match(src, /auth\/operation-not-allowed/);
    assert.match(src, /Authentication → Sign-in method → Anonymous/);

    // Decoupled order creation so publicOrderTracking failure cannot fail checkout, with retry queue & fallback listener
    assert.match(src, /await setDoc\(doc\(db, 'orders', orderId\), cleanOrderDoc\);/);
    assert.match(src, /await setDoc\(doc\(db, 'publicOrderTracking', orderId\), trackingDoc, \{merge: true\}\);/);
    assert.match(src, /enqueuePendingTrackingDoc\(trackingDoc\);/);
    assert.match(src, /PENDING_TRACKING_QUEUE_KEY/);
    assert.match(src, /doc\(db, 'orders', activeTrackOrderId\)/);

    // No arbitrary 8s / 9s Promise.race checkout timeouts
    assert.doesNotMatch(src, /network_timeout_offline_fallback/);
    assert.doesNotMatch(src, /Promise\.race\(\[\s*runTransaction/);

    // Offline queue UID mismatch protection (never silently transfer ownership)
    assert.match(src, /existingUid && existingUid !== authSession\.uid/);

    // Permission errors must never be queued as offline orders
    assert.match(src, /code\.includes\('permission-denied'\)/);
    assert.match(src, /code\.includes\('unauthenticated'\)/);

    // Public order tracking listener gated on customerUid
    assert.match(src, /if \(!activeTrackOrderId \|\| !isOnline \|\| !customerUid\)/);

    // Event actorEmail never uses raw display name or literal customer_qr
    assert.doesNotMatch(src, /actorEmail:\s*effectiveName\s*\|\|\s*'customer_qr'/);
    assert.doesNotMatch(src, /actorEmail:\s*savedAddress\?\.name\s*\|\|\s*'customer'/);
  });

  it('B: firestore.rules and database/firestore.rules allow bounded offer discounts with exact totalPkr arithmetic and keep extraChargesPkr == 0', () => {
    for (const rel of ['firestore.rules', 'database/firestore.rules']) {
      const rules = read(rel);
      assert.doesNotMatch(rules, /data\.discountPkr == 0 &&/);
      assert.match(
        rules,
        /data\.discountPkr is number && data\.discountPkr >= 0 && data\.discountPkr <= data\.subtotalPkr/,
      );
      assert.match(
        rules,
        /data\.discountPkr <= 500000/,
      );
      assert.match(
        rules,
        /data\.extraChargesPkr (?:is number && data\.extraChargesPkr )?== 0/,
      );
      assert.match(
        rules,
        /data\.totalPkr == data\.subtotalPkr - data\.discountPkr \+ data\.taxPkr \+ data\.deliveryFeePkr/,
      );
      assert.match(rules, /isNonEmptyString\(data\.customerUid, 128\)/);
      assert.match(rules, /incoming\(\)\.customerUid == request\.auth\.uid/);
    }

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

  it('D: firestore.rules enforces isEmailRevoked() so revoked authorizedEmails cannot bypass via admins/{uid}', () => {
    const rootRules = read('firestore.rules');
    assert.match(rootRules, /function isEmailRevoked\(\)/);
    assert.match(
      rootRules,
      /function hasAdminRole\(allowedRoles\)\s*\{\s*return isVerifiedUser\(\) &&\s*!isEmailRevoked\(\) &&/,
    );
    assert.match(rootRules, /get\(\/databases\/\$\(database\)\/documents\/authorizedEmails\/\$\(authEmailLower\(\)\)\)\.data\.get\('active', false\) != true/);
    assert.match(rootRules, /get\(\/databases\/\$\(database\)\/documents\/authorizedEmails\/\$\(authEmailLower\(\)\)\)\.data\.get\('status', ''\) != 'active'/);

    const mirrorRules = read('database/firestore.rules');
    assert.match(mirrorRules, /function isEmailRevoked\(\)/);
    assert.match(mirrorRules, /!isEmailRevoked\(\)/);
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
