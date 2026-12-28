# Dera Shanwari Rider — Native Android Application (Java + XML)

Official standalone **Native Android Application** for the **Dera Shanwari Rider Staff Portal**, engineered with **100% Java + XML + Android SDK + Gradle + Room Database + WorkManager + Firebase Android SDK + Fused Location Provider**.

No Kotlin. No Jetpack Compose. No WebView. No React Native or Flutter.

---

## 1. App Identity & Production Configuration

| Property | Value |
|---|---|
| **App Name** | Dera Shanwari Rider |
| **Package Name / `applicationId`** | `com.shanwari.rider` |
| **Firebase Project ID** | `gen-lang-client-0720723059` (Project Number `1062585678016`) |
| **Named Firestore Database ID** | `ai-studio-android-derashan-98dceec4-93fc-4e01-84ca-3f9b56493693` |
| **Backend Cloud Run API Base URL** | `https://ais-pre-rji3ftwmsp6rzor77h4rti-932750413110.asia-northeast1.run.app` |
| **Web OAuth Client ID (Google Sign-In)** | `1062585678016-avs4bdtvu58q64rqnbor32jhaa3f8p3e.apps.googleusercontent.com` |
| **Minimum / Target / Compile SDK** | `minSdk 24` / `targetSdk 35` / `compileSdk 35` (Java 17) |

- `app/google-services.json` is already bundled using the uploaded production Firebase config containing the registered `com.shanwari.rider` client (`1:1062585678016:android:7de6405131e483164a1525`).
- `app/google-services.json.example` is also included as a clean reference template.
- **Zero private keys, service-account JSONs, or `service_role` keys** are included in this Android app.

---

## 2. Offline-First Architecture (Room + WorkManager)

1. **Local Cache (`RiderDatabase`):**
   - `rider_profile`: caches approved Rider profile so the app opens directly into the dashboard even in Airplane Mode without requiring re-login.
   - `delivery_assignments`: delivery-only local table (strictly **zero** financial/payment columns).
   - `pending_operations`: persistent outbox with unique UUID `operationId` and unique `idempotencyKey` (`OnConflictStrategy.IGNORE`) to prevent duplicate sync writes across taps, retries, or device restarts.
   - `sync_history`: audit trail of sync confirmations, retries, conflicts, and revocation events.
   - `rider_notifications`: sanitized local delivery alerts inbox.
2. **Background Sync (`RiderSyncWorker` + `SyncScheduler` + `NetworkMonitor`):**
   - Every delivery workflow update (`Accept`, `Arrived at Restaurant`, `Picked Up / On Way`, `Arrived at Customer`, `Delivered`, `Decline`, `Report Issue`, `Online/Offline`, `Profile Update`) saves to Room first, displays an explicit **"Pending Sync"** badge (never falsely claiming server confirmation), and schedules WorkManager with `NetworkType.CONNECTED` and exponential backoff.
   - When connectivity returns, `NetworkMonitor` automatically enqueues immediate sync.
   - **Conflict Resolution:** Before replaying queued status transitions, the worker fetches fresh server assignments; if an order was already `cancelled`, `delivered`, or reassigned by Admin/Counter while offline, the conflicting local op is marked `CONFLICT`, logged in `sync_history`, and synced back to the authoritative server status.
   - **Revocation Safety:** If a Rider's account is suspended or returns HTTP `401`/`403`, live GPS sharing stops immediately, pending writes halt, and the user is returned to `LoginActivity` with the server notice.

---

## 3. Strict Financial Data Restriction

Riders can **never** access, store, or display:
- Total bill, subtotal, delivery fee, tax, discount, item prices, or line totals
- Payment status, payment method, payment proof images, COD/cash collection totals
- Restaurant revenue, profit, admin finance, or other Riders' private data

Enforced across **all 4 layers**:
1. **Android UI & Room Schema:** `DeliveryAssignmentEntity` intentionally has zero financial columns; cards and details show delivery package item names/quantities only.
2. **Client Sanitizer (`RiderDataSanitizer`):** Recursively strips financial/secret JSON keys and currency figures in push notification bodies.
3. **Firestore Rules (`/firestore.rules` — deployed):** Scopes Riders strictly to their own `riders/{riderId}`, `riderAssignments/{assignmentId}` (blocking financial/price/payment tampering), and `riderDevices` / `riderSOS`.
4. **Supabase RLS & View (`0002` + `0008`):** `public.rider_delivery_assignments` view (`security_invoker = true`) excludes all financial/COD/payment columns; `/api/sql/orders` rejects Riders with HTTP `403`.

---

## 4. How to Open, Build, and Test in Android Studio

> **Important Note on Gradle Wrapper JAR & Local Build Environment:**  
> This project was generated in a container without Java/Gradle/Android SDK installed, so `gradle/wrapper/gradle-wrapper.jar` is not committed as a binary blob. Android Studio automatically downloads Gradle `8.9` on sync (or run `gradle wrapper` once if using CLI).

1. **Open in Android Studio (Ladybug 2024.2+ / JDK 17):**
   - Extract `dera-shanwari-rider-android.zip`.
   - Select **Open** -> choose the `Dera-Shanwari-Rider` folder.
   - Allow **Gradle Sync** to finish.
2. **Check SHA-1 / SHA-256 Fingerprints for Google Sign-In:**
   ```bash
   ./gradlew signingReport
   ```
   - The current `app/google-services.json` has Android OAuth SHA-1 `f3f0c13543c70770415ef1096b5cf643fc40d213` registered for `com.shanwari.rider`.
   - If your local debug or release keystore prints a different SHA-1 / SHA-256, add that fingerprint to Firebase Console -> **Project Settings -> Your Apps -> `com.shanwari.rider`** and download the updated `google-services.json` into `app/google-services.json`.
3. **Run JVM Unit Tests:**
   ```bash
   ./gradlew test
   ```
4. **Build Debug & Release APKs:**
   ```bash
   ./gradlew assembleDebug
   ./gradlew assembleRelease
   ```
5. **Physical Device Checklist:**
   - Sign in with an approved Rider Google account (or Counter-approved Phone access).
   - Toggle **Online**, grant Location & Notification permissions, and confirm live GPS updates appear in Counter/Customer tracking.
   - Accept an assigned order -> verify Customer phone, address, Call, WhatsApp, and Google Maps navigation unlock immediately.
   - Enable **Airplane Mode**, mark **Picked Up** -> verify **"Pending Sync"** badge appears -> kill and reopen the app -> verify offline launch and queued state persist -> disable Airplane Mode -> verify automatic WorkManager sync updates Counter & Admin in real time.

## Staff Portal UI Parity, Offline Sync & FCM Upgrade

- **Design System:** Aligned light and dark color tokens (`res/values/colors.xml`, `res/values-night/colors.xml`), headers, monogram badges, and cards with the original Dera Shanwari Staff Portal (`--ds-*` tokens: `#EEF3FA` canvas, `#FFFFFF` surface, `#0F172A` primary, `#D9480F`/`#E64A19` accent, `#059669` success, `#B45309` warning, `#DC2626` danger, `#2563EB` info).
- **Offline-First Storage & Sync:** Room Database + WorkManager (`guava:32.1.3-android` + `concurrent-futures`) with persistent local cache, `Idempotency-Key` headers, conflict detection, and cached session restore.
- **FCM Notifications:** Channel `dera_rider_orders_high`, `POST /api/push/register` payload using `fcmToken`, `deviceId`, `platform: "android_native"`, `permissionState`, and `enabled`, plus client-side `eventId` deduplication.
- **Build & Test Commands:**
  ```bash
  # Place your Firebase-downloaded google-services.json into app/ (see app/google-services.json.example)
  ./gradlew test
  ./gradlew assembleDebug
  ./gradlew assembleRelease
  ./gradlew signingReport
  ```
- **Visual Verification:** Robolectric native graphics screenshot tests live in `PortalUiScreenshotAndParityTest.java` and output PNGs to `app/build/screenshots/`.
