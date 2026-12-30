# Dera Shanwari Admin (Native Kotlin + Jetpack Compose)

CodeAssist-ready native Android Super Admin portal for **Dera Shanwari Super App**.

## Stack
- **100% Pure Kotlin + Jetpack Compose Material 3** (zero `.java` files, no KSP/KAPT)
- **Local Cache**: `SQLiteOpenHelper` (`AdminLocalDb.kt`) + `StateFlow`
- **Background Sync**: `WorkManager` (`AdminSyncWorker.kt`)
- **Networking**: `OkHttp 4.12.0` (`ApiClient.kt` with HTML fallback guard)
- **Firebase BOM `33.7.0`**: Auth, Firestore (named DB), Messaging (FCM)
- **Theme**: Gustov Ember + Smart QR Bento with Light/Dark/System + 4 Workspace Accents (`Ember`, `Emerald`, `Royal`, `Gold`)

## Security Setup (Required before Google Sign-In)
1. Download `google-services.json` from Firebase Console for package `com.derashanwari.admin`.
2. Place it at `app/google-services.json` (gitignored — never commit secrets).
3. Register your debug/release SHA-1 fingerprint in Firebase Console.

Only the verified `PRIMARY_OWNER_EMAIL` (`derashanwariresturantfastfood@gmail.com`) can sign in.

## Backend Endpoints & Named Database
- API Base URL: `https://dera-shanwari-super-app-46906385646.asia-south1.run.app`
- Web Portal: `https://derashanwariss.cc.cd`
- Firestore Database ID: `ai-studio-android-derashan-98dceec4-93fc-4e01-84ca-3f9b56493693`
