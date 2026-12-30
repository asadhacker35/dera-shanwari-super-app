# Dera Shanwari Rider (Native Android — Kotlin + Jetpack Compose)

CodeAssist-ready native Android delivery rider app built with **100% pure Kotlin + Jetpack Compose Material 3**.

## Key Features
- **Google Sign-In + Approval Gate**: Verifies riders against `authorizedEmails` and `riders/{uid}` in Firestore.
- **Own-Orders-Only Dispatch**: Queries strictly `orders` where `riderId == currentUid`.
- **Operational-Only Security Model**:
  - `DeliveryAssignmentEntity.kt` strictly omits financial fields.
  - `RiderRepository.kt` sends operational `orderPatch` updates only.
  - Zero printing buttons or printing code anywhere in the app.
- **Offline-First SQLite + WorkManager**: Pure Kotlin `SQLiteOpenHelper` (`RiderLocalDb.kt`) queues status, duty, GPS, and SOS mutations and auto-syncs via `RiderSyncWorker.kt`.
- **Live GPS Sharing & Emergency SOS**: Runtime location permission flow, real-time coordinate pings, and dispatch SOS alert dialog.
- **Unified Gustov Ember Theme**: Defaults to Dark Obsidian Slate (`#0B1120`) with optional Light Slate mode and 4 accent presets (`Ember`, `Emerald`, `Royal`, `Gold`).

## Project Configuration
- `applicationId` / `namespace`: `com.derashanwari.rider`
- `compileSdk`: `35`, `minSdk`: `24`, `targetSdk`: `35`
- Gradle: `8.7`, AGP: `8.5.2`, Kotlin: `1.9.24`, Compose BOM: `2024.06.00`, Firebase BOM: `33.7.0`
- Zero KSP/KAPT annotation processors and zero `.java` source files.

## Firebase Setup
1. Copy `app/google-services.json.example` to `app/google-services.json` locally.
2. Fill in your Android app ID and API key from the Firebase Console for project `gen-lang-client-0720723059`.
3. Add your debug/release SHA-1 fingerprint to Firebase Auth for Google Sign-In.
4. Never commit `app/google-services.json` or any `.jks`/`.keystore` file.
