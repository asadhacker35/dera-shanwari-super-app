# Dera Shanwari Admin — Native Android Studio Project

- **Package**: `com.derashanwari.admin`
- **Firebase Project**: `gen-lang-client-0720723059`
- **Firestore Database ID**: `ai-studio-android-derashan-98dceec4-93fc-4e01-84ca-3f9b56493693`
- **Master Super Admin Lock**: `derashanwariresturantfastfood@gmail.com`

## Setup & Build in Android Studio

1. Register Android app `com.derashanwari.admin` in Firebase Console (`gen-lang-client-0720723059`) with your debug/release SHA-1 fingerprints.
2. Download the real `google-services.json` and replace `app/google-services.json`.
3. Update `GOOGLE_WEB_CLIENT_ID` in `app/build.gradle` with the Web Client ID (`client_type: 3`) from your Firebase project.
4. Open `Dera-Shanwari-Android/Admin` in Android Studio (JDK 17, Android SDK 35) and run:
   ```bash
   ./gradlew assembleDebug
   ./gradlew assembleRelease
   ```
