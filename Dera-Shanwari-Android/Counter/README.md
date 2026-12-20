# Dera Shanwari Counter — Native Android Studio Project

- **Package**: `com.derashanwari.counter`
- **Firebase Project**: `gen-lang-client-0720723059`
- **Firestore Database ID**: `ai-studio-android-derashan-98dceec4-93fc-4e01-84ca-3f9b56493693`
- **Direct POS Access**: Opens directly into Counter POS dashboard with Firebase App Check & owner-approved private installation authorization (no employee Gmail login screen).
- **Thermal Printing**: Native RawBT bridge (`ru.a402d.rawbtprinter`, `rawbt:base64,...`) supporting 58mm & 80mm KOT and customer receipts.

## Build in Android Studio

1. Register `com.derashanwari.counter` in Firebase Console and replace `app/google-services.json`.
2. Open `Dera-Shanwari-Android/Counter` in Android Studio and run `./gradlew assembleDebug` or `./gradlew assembleRelease`.
