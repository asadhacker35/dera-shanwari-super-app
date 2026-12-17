# Migration & Rollback Guide — Dera Shanwari Operations

## 1. Preserved Firebase Configuration
- **Project ID:** `gen-lang-client-0720723059`
- **Firestore Database ID:** `ai-studio-android-derashan-98dceec4-93fc-4e01-84ca-3f9b56493693`
- **Collections Preserved:** `orders`, `customers`, `khataTransactions`, `tables`, `riders`, `riderAssignments`, `menuItems`, `categories`, `printJobs`, `settings`, `staff`, `authorizedEmails`, `dailyMetrics`.

## 2. Idempotent Legacy Order Normalization
1. Open the **Admin Web Dashboard → Orders**.
2. Click **"Normalize Legacy Orders"**.
3. The migration engine (`buildLegacyOrderMigrationPlan`) scans existing `orders` documents and safely backfills normalized fields (`orderLifecycleState`, `paymentStateNormalized`, `remainingBalancePkr`, `codCashStatus`) using batched writes.
4. **Safety Guarantee:**
   - Strictly **idempotent** — running it multiple times produces zero duplicate changes.
   - Never deletes existing order documents, customer records, or historical receipts.
   - Legacy `delivered` COD orders missing explicit counter cash verification are **never** auto-marked as cash received; instead, they are flagged with `needsAdminReview: true` so an Admin can verify them inside the **Admin Review Queue** filter.

## 3. Rollback Procedure
- **Firestore Security Rules:** Previous rules can be restored via Firebase Console → Firestore → Rules → Version History.
- **Web Deployment:** Re-deploy any previous target archive from `release/` (`Dera-Shanwari-Admin-Web.zip`, `Dera-Shanwari-Counter-App.zip`, `Dera-Shanwari-Waiter-App.zip`, `Dera-Shanwari-Rider-App.zip`, `Dera-Shanwari-Customer-App.zip`).
- **Android Capacitor Wrappers (`counter-app/`, `waiter-app/`):** Run `npx cap sync android` and `./gradlew assembleRelease` on a machine with Android SDK + Java 17 installed.
- **Data Compatibility:** All newly added fields on `orders`, `customers`, and `riders` are strictly additive and backwards-compatible with existing reads.
