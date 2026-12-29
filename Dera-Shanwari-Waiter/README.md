# Dera Shanwari Waiter — Native Android Application (Java + XML)

Independent, offline-first Native Android Waiter application built strictly in **Java + XML + Android SDK + Room + WorkManager + RawBT ESC/POS + Firebase Android SDK**, preserving the existing Dera Shanwari Waiter Staff Portal workflows and connected to the shared production backend.

## Application Identity
- **App Name:** Dera Shanwari Waiter
- **Application ID / Package Name:** `com.derashanwari.waiter`
- **Firebase Project ID:** `gen-lang-client-0720723059`
- **Firestore Database ID:** `ai-studio-android-derashan-98dceec4-93fc-4e01-84ca-3f9b56493693`
- **Shared Backend API Base URL:** `https://ais-pre-rji3ftwmsp6rzor77h4rti-932750413110.asia-northeast1.run.app`
- **Primary Offline Printer App:** RawBT (`ru.a402d.rawbtprinter`)

## Non-Negotiable Waiter Business Rules Enforced
1. **Waiters NEVER free, close, or release tables** (neither online nor offline). Only Counter / Admin staff can settle and free tables. Enforced in UI (no Free Table button), `WaiterPermissions`, `WaiterRepository`, unit tests, and deployed `firestore.rules`.
2. **Waiters NEVER delete orders, NEVER edit delivery/takeaway/completed orders, NEVER access Admin financial dashboards, NEVER change product prices, and NEVER assign riders.**
3. **Waiters NEVER Print Bill or View Bill** (Zahid hukum 29 Dec). Bill sirf Counter/Admin ka hai. `canPrintBills` flag Waiter app mein parha hi nahi jata, flag true ho tab bhi bill nahi khulta, purani `table_bill` print job queue/preview/retry mein bhi band hai. Waiter sirf Kitchen KOT print karta hai.
4. **Offline-First:** Menu, categories, prices, product photos, tables, and active dine-in orders cache locally in Room & disk storage. New orders, add-on rounds, edits, serve updates, and RawBT KOT prints work completely offline and auto-sync via WorkManager + NetworkMonitor when connectivity returns.

## Setup & Build in Android Studio
1. Extract `dera-shanwari-waiter-android.zip` and open the `Dera-Shanwari-Waiter` folder in **Android Studio** (JDK 17, Android SDK 35).
2. **Register SHA-1 for Google Sign-In (`com.derashanwari.waiter`):**
   - Run `./gradlew signingReport` in Android Studio Terminal.
   - Copy the **SHA-1** and **SHA-256** fingerprints for your debug/release keystore.
   - Open Firebase Console -> Project `gen-lang-client-0720723059` -> Project Settings -> Android app `com.derashanwari.waiter` -> **Add fingerprint**.
   - Download the updated `google-services.json` and replace `app/google-services.json`.
3. **Run Unit Tests & Build APKs:**
   ```bash
   ./gradlew test
   ./gradlew assembleDebug
   ./gradlew assembleRelease
   ```

## Offline & Airplane Mode Verification Checklist (Physical Android Device)
1. **First Online Sync:** Sign in with an authorized Waiter Google account (`authorizedEmails` or `waiters` collection), wait for tables, menu items, and dish images to sync.
2. **Enable Airplane Mode** (keep Bluetooth ON for RawBT thermal printer).
3. Verify the top bar shows **OFFLINE** and the orange offline banner appears.
4. Close and reopen the app while in Airplane Mode — verify instant launch directly into Dining Tables with cached menu photos and tables.
5. Open a **Free** table -> add dishes -> tap **Save & Print KOT**:
   - Confirm table immediately becomes **OCCUPIED**, pending badge increments (`1 pending`), and RawBT prints the Kitchen KOT (with ZERO prices/totals).
6. Re-open the same table -> add extra dishes -> tap **Add-On & Print KOT**:
   - Confirm Add-On KOT prints only the new round items.
7. Confirm there is **no button to Free or Close the table**.
8. Tap **Mark Served** -> confirm table shows **Served • Awaiting Counter Bill** and remains occupied.
9. Restart the phone while still in Airplane Mode -> reopen app -> verify pending order and print history remain intact.
10. **Disable Airplane Mode** -> confirm WorkManager automatically syncs all pending dine-in orders to the backend without duplicates, and the pending badge drops to `0`.

## Staff Portal UI Parity, Offline Sync & FCM Upgrade

- **Design System:** Aligned light and dark color tokens (`res/values/colors.xml`, `res/values-night/colors.xml`), headers, monogram badges, and cards with the original Dera Shanwari Staff Portal (`--ds-*` tokens: `#EEF3FA` canvas, `#FFFFFF` surface, `#0F172A` primary, `#D9480F`/`#E64A19` accent, `#059669` success, `#B45309` warning, `#DC2626` danger, `#2563EB` info).
- **Offline-First Storage & Sync:** Room Database + WorkManager (`guava:32.1.3-android` + `concurrent-futures`) with persistent local cache, `Idempotency-Key` headers, conflict detection, and cached session restore.
- **FCM Notifications:** Channel `dera_waiter_orders_high`, `POST /api/push/register` payload using `fcmToken`, `deviceId`, `platform: "android_native"`, `permissionState`, and `enabled`, plus client-side `eventId` deduplication.
- **Build & Test Commands:**
  ```bash
  # Place your Firebase-downloaded google-services.json into app/ (see app/google-services.json.example)
  ./gradlew test
  ./gradlew assembleDebug
  ./gradlew assembleRelease
  ./gradlew signingReport
  ```
- **Visual Verification:** Robolectric native graphics screenshot tests live in `PortalUiScreenshotAndParityTest.java` and output PNGs to `app/build/screenshots/`.
