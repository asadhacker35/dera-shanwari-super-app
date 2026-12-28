# Dera Shanwari Admin — Native Android Application (Java + XML)

Standalone native Android application extracted from the existing Dera Shanwari Admin web portal. Built exclusively with **Java + XML + Android SDK + Gradle + Firebase SDK + OkHttp** (no Kotlin, no Jetpack Compose, no WebView wrapper).

## Project Identity
- **App Name:** `Dera Shanwari Admin`
- **Package Name / `applicationId`:** `com.shanwari.admin`
- **Min SDK:** 24 (Android 7.0)
- **Target / Compile SDK:** 35 (Android 15)
- **Java Compatibility:** Java 17
- **AGP / Gradle:** Android Gradle Plugin `8.7.3` / Gradle `8.9`

## Modules Included
1. **Splash & Auth (`SplashActivity`, `LoginActivity`)**: Google Sign-In + Firebase Auth + Owner email verification + Firestore `authorizedEmails` role check + silent `/api/auth/verify-super-admin` validation.
2. **Dashboard (`DashboardFragment`)**: KPI summary cards (total/active/completed orders, today's sales, occupied tables), quick module actions, and recent orders.
3. **Order Management (`OrdersFragment`, `OrderDetailActivity`)**: Search, status filters, order detail view, item/variant breakdown, customer contact actions, authorized state transitions, and rider assignment.
4. **Menu Management (`MenuFragment`)**: Categories, products, Half/Full/KG variants, availability toggle, add/edit modal backed by Firestore named database.
5. **Table Management (`TablesFragment`)**: Occupied/free dining table grid, bill summary, and authorized free/release operation via Express/Supabase API with Firestore fallback.
6. **Staff & Access (`StaffFragment`)**: Staff roster, activation status, and Owner-only 16-permission editor backed by `/api/supabase/staff-permissions/:uid` and Firestore.
7. **Financial Dashboard (`FinanceFragment`)**: Revenue totals, payment method breakdown (COD, JazzCash, Easypaisa), expenses summary, and native animated Canvas bar chart (`SimpleBarChartView`).
8. **Customers (`CustomersFragment`)**: Merged Firestore customer profiles + Supabase order history totals, search, repeat customer badge, and dial action.
9. **Offers (`OffersFragment`)**: Daily offers & promotional banners manager with create/edit/pause/activate flows.
10. **Inventory (`InventoryFragment`)**: Kitchen stock tracking, low-stock warning banner, search, and add/update stock modal.
11. **Notifications (`NotificationsFragment`, `AdminMessagingService`)**: Live FCM push status check, notification history, deep-link to `OrderDetailActivity`, and token registration via `POST /api/push/register`.
12. **Settings (`SettingsFragment`)**: Admin profile, Light/Dark/System theme switcher, push notification toggle, live `/health` + `/api/sql/health` check, and sign out.

## Required Setup Before Building

### 1. Add your real `google-services.json`
> **Important:** The uploaded `google-services.json` was not present in the build workspace artifacts, so an example template is provided at `app/google-services.json.example` (with the verified project ID, project number, storage bucket, and Web OAuth client ID, and a **placeholder** `mobilesdk_app_id` — no fake SHA fingerprints).

Download the real `google-services.json` for `com.shanwari.admin` from **Firebase Console -> Project Settings -> Your Android App (`com.shanwari.admin`)** and place it at:

```
Dera-Shanwari-Admin/app/google-services.json
```

`app/build.gradle` conditionally applies `com.google.gms.google-services` only when `app/google-services.json` is present.

### 2. Gradle Wrapper JAR
Because `java` and `gradle` are not installed in the generator container, `gradle/wrapper/gradle-wrapper.jar` is not bundled. Open the `Dera-Shanwari-Admin` folder in **Android Studio (Ladybug / 2024.2+)** and click **Sync Project with Gradle Files** (or run `gradle wrapper --gradle-version 8.9` on a machine with Gradle installed) before running `./gradlew`.

## Build Commands

### Debug APK
```bash
# Linux / macOS
./gradlew assembleDebug

# Windows
gradlew.bat assembleDebug
```
Output APK location:
```
app/build/outputs/apk/debug/app-debug.apk
```

### Get Debug SHA-1 / SHA-256 Fingerprints
```bash
./gradlew signingReport
```
Copy the `SHA1` and `SHA-256` values from the `Variant: debug` block into **Firebase Console -> Project Settings -> Android App (`com.shanwari.admin`) -> Add fingerprint**, then re-download `google-services.json` for Google Sign-In to work on device.

## Backend & Security Architecture
- **Firebase Project:** `gen-lang-client-0720723059` (`1062585678016`)
- **Named Firestore Database:** `ai-studio-android-derashan-98dceec4-93fc-4e01-84ca-3f9b56493693`
- **Backend API Base URL:** `https://ais-pre-rji3ftwmsp6rzor77h4rti-932750413110.asia-northeast1.run.app` (HTTPS-enforced via `network_security_config.xml` and `PreferencesManager.java`)
- **Orders Storage:** Supabase/Express API endpoints only (zero Firestore order writes). All authenticated API calls attach the Firebase ID token as a `Bearer` header.
- **No Secrets Bundled:** Contains zero keystores, passwords, service account JSON keys, or Supabase `service_role` / secret keys.

## Build Verification Status
This project was generated inside a container without Java (`javac`), Gradle, or Android SDK installed. Static XML, resource-reference, class-reference, secret-scan, and ZIP CRC checks were executed, but **Gradle compilation, APK assembly, runtime testing, and SHA-1/SHA-256 extraction were NOT performed in this container** and must be run in Android Studio or a configured CI/local Android SDK environment.

## Staff Portal UI Parity, Offline Sync & FCM Upgrade

- **Design System:** Aligned light and dark color tokens (`res/values/colors.xml`, `res/values-night/colors.xml`), headers, monogram badges, and cards with the original Dera Shanwari Staff Portal (`--ds-*` tokens: `#EEF3FA` canvas, `#FFFFFF` surface, `#0F172A` primary, `#D9480F`/`#E64A19` accent, `#059669` success, `#B45309` warning, `#DC2626` danger, `#2563EB` info).
- **Offline-First Storage & Sync:** Room Database + WorkManager (`guava:32.1.3-android` + `concurrent-futures`) with persistent local cache, `Idempotency-Key` headers, conflict detection, and cached session restore.
- **FCM Notifications:** Channel `dera_admin_ops_high`, `POST /api/push/register` payload using `fcmToken`, `deviceId`, `platform: "android_native"`, `permissionState`, and `enabled`, plus client-side `eventId` deduplication.
- **Build & Test Commands:**
  ```bash
  # Place your Firebase-downloaded google-services.json into app/ (see app/google-services.json.example)
  ./gradlew test
  ./gradlew assembleDebug
  ./gradlew assembleRelease
  ./gradlew signingReport
  ```
- **Visual Verification:** Robolectric native graphics screenshot tests live in `PortalUiScreenshotAndParityTest.java` and output PNGs to `app/build/screenshots/`.
