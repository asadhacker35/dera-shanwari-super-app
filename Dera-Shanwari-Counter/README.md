# Dera Shanwari Counter — Native Android POS App

Genuine Native Android application (**Java + XML + Room + WorkManager + RawBT Thermal Printing + Firebase SDK**) converted directly from the existing Dera Shanwari Counter Staff Portal.

## Application Identity
- **App Name:** `Dera Shanwari Counter`
- **Package Name / Application ID:** `com.derashanwari.counter`
- **Firebase Project ID:** `gen-lang-client-0720723059`
- **Firestore Named Database ID:** `ai-studio-android-derashan-98dceec4-93fc-4e01-84ca-3f9b56493693`
- **Backend API Base URL:** `https://ais-pre-rji3ftwmsp6rzor77h4rti-932750413110.asia-northeast1.run.app`
- **Minimum SDK:** API 24 (Android 7.0) | **Target / Compile SDK:** API 35 (Android 15) | **Java:** 17

---

## Key Capabilities
1. **100% Offline-First POS & Dine-In Operations**
   - Full menu categories, items, variants (Half/Full/KG), tables, riders, operational settings, and menu product images are cached locally in **Room Database** and persistent app storage.
   - Opens directly offline into the POS & Counter workspace when a valid cached staff session exists.
   - Takeaway, Dine-In, Delivery, Table updates, Rider assignments, and WhatsApp order imports write to Room FIRST with unique UUIDs and idempotency keys, then automatically sync to Supabase/Firestore via **WorkManager** once internet returns.
2. **Local Offline RawBT Thermal Printing (`ru.a402d.rawbtprinter`)**
   - Supports **58mm (32 cols)** and **80mm (48 cols)** ESC/POS slips (Kitchen KOT, Add-On KOT, Table Bill, Customer Receipt, Counter POS Receipt, Controlled Reprint).
   - Kitchen Tickets NEVER print PKR prices or totals.
   - Works 100% offline with zero network calls via RawBT Intent (`rawbt:base64,...`), optional local RawBT WebSocket (`ws://localhost:40213/`), or private LAN TCP port `9100`.
   - Duplicate print guard (`duplicateKey`) prevents duplicate slips on sync retries or accidental double taps.
   - Honest status reporting (`Queued`, `Printing`, `Submitted to RawBT`, `Completed`, `Failed`, `Needs Manual Retry`).
3. **Strict Counter Privacy & Security**
   - Admin-only financial analytics, net revenue/profit reports, expenses, khata ledgers, and staff role management are **not included** in the Counter app.
   - Role & permission checks (`releaseTables`, `forceFreeTable`, `applyDiscount`, `assignRiders`) are enforced both client-side and in Firestore/Supabase rules.

---

## Setup & Build Instructions (Android Studio)

### 1. Register Android SHA-1 / SHA-256 for Google Sign-In (REQUIRED)
The included `app/google-services.json` already registers `com.derashanwari.counter`, **but does not yet have an Android SHA-1 certificate hash attached** (`client_type: 1`). To enable Google Sign-In on physical Android phones:
1. Open `/Dera-Shanwari-Counter` in **Android Studio** (Ladybug / Jellyfish+ with JDK 17).
2. Run:
   ```bash
   ./gradlew signingReport
   ```
3. Copy the **SHA-1** and **SHA-256** fingerprints for your `debug` and `release` keystores.
4. Open **Firebase Console -> Project `gen-lang-client-0720723059` -> Project Settings -> Your Apps -> `com.derashanwari.counter`**.
5. Add both SHA-1 and SHA-256 fingerprints, download the updated `google-services.json`, and replace `app/google-services.json`.

### 2. Run Unit Tests & Build APKs
```bash
# Run pure JVM JUnit 4 tests
./gradlew testDebugUnitTest

# Build Debug APK
./gradlew assembleDebug

# Build Signed Release APK (after configuring signingConfigs in Android Studio)
./gradlew assembleRelease
```

---

## Airplane Mode & RawBT Physical Device Verification Steps
1. **Online First Sync:** Sign in with an authorized Counter/Cashier/Manager/Owner Google account while connected to Wi-Fi/4G. Pull-to-refresh once to cache Menu, Images, Tables, Riders, and Settings into Room.
2. **Enable Airplane Mode:** Turn on Airplane Mode (no Wi-Fi, no Mobile Data). Close and relaunch `Dera Shanwari Counter` — verify it opens immediately without a login blocker and shows the top `OFFLINE` pill.
3. **Offline POS & Dine-In:** Create a Takeaway order and open a Dining Table order, add items, edit quantities, and tap **Save & Print**.
4. **Offline RawBT Printing:** With Bluetooth enabled (in Airplane Mode) and **RawBT** (`ru.a402d.rawbtprinter`) paired to your 58mm/80mm Bluetooth thermal printer, verify the slip prints immediately and shows `Submitted to RawBT` in **Print Queue**.
5. **Kill & Restart App:** Force-close the app and reboot the phone while still offline — reopen the app and verify pending orders and tables are still intact in **Sync & Log**.
6. **Reconnect & Verify Admin Sync:** Turn off Airplane Mode. WorkManager uploads queued orders to `/api/sql/orders/:id` and tables to Firestore automatically — verify zero duplicate orders and zero duplicate prints appear in Admin Portal.

## Staff Portal UI Parity, Offline Sync & FCM Upgrade

- **Design System:** Aligned light and dark color tokens (`res/values/colors.xml`, `res/values-night/colors.xml`), headers, monogram badges, and cards with the original Dera Shanwari Staff Portal (`--ds-*` tokens: `#EEF3FA` canvas, `#FFFFFF` surface, `#0F172A` primary, `#D9480F`/`#E64A19` accent, `#059669` success, `#B45309` warning, `#DC2626` danger, `#2563EB` info).
- **Offline-First Storage & Sync:** Room Database + WorkManager (`guava:32.1.3-android` + `concurrent-futures`) with persistent local cache, `Idempotency-Key` headers, conflict detection, and cached session restore.
- **FCM Notifications:** Channel `dera_counter_orders_high`, `POST /api/push/register` payload using `fcmToken`, `deviceId`, `platform: "android_native"`, `permissionState`, and `enabled`, plus client-side `eventId` deduplication.
- **Build & Test Commands:**
  ```bash
  # Place your Firebase-downloaded google-services.json into app/ (see app/google-services.json.example)
  ./gradlew test
  ./gradlew assembleDebug
  ./gradlew assembleRelease
  ./gradlew signingReport
  ```
- **Visual Verification:** Robolectric native graphics screenshot tests live in `PortalUiScreenshotAndParityTest.java` and output PNGs to `app/build/screenshots/`.
