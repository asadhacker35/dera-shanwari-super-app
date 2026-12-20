# Dera Shanwari Waiter — Native Android Studio Project

- **Package**: `com.derashanwari.waiter`
- **Firebase Project**: `gen-lang-client-0720723059`
- **Firestore Database ID**: `ai-studio-android-derashan-98dceec4-93fc-4e01-84ca-3f9b56493693`
- **Direct Waiter Access**: Opens directly into table ordering dashboard with App Check & private device authorization (no employee Gmail login wall).
- **Offline Support**: Local SQLite queue (`OfflineOrderDatabase`) automatically syncs queued orders to Counter when connectivity returns.
- **Table Release Rule**: Preserves strict Counter-only table release & settlement policy unless Admin enables `canReleaseTables`.

## Build in Android Studio

1. Register `com.derashanwari.waiter` in Firebase Console and replace `app/google-services.json`.
2. Open `Dera-Shanwari-Android/Waiter` in Android Studio and run `./gradlew assembleDebug` or `./gradlew assembleRelease`.
