# Deployment & Build Guide

## 1. Shared Firebase Configuration (Already Live)
- **Project ID**: `gen-lang-client-0720723059`
- **Database ID**: `ai-studio-android-derashan-98dceec4-93fc-4e01-84ca-3f9b56493693`
- **Firestore Security Rules**: `firestore.rules` has been linted (`npx eslint firestore.rules`) and deployed live.

## 2. Provisioning Counter Staff Accounts (Owner Action)
To grant a staff member access **only** to the Counter App (blocking accounting, sales totals, history, and order deletion):
1. Have the counter staff member sign in once with their Google account or note their Firebase Auth UID.
2. In Firebase Console -> Firestore (`ai-studio-android-derashan-98dceec4-93fc-4e01-84ca-3f9b56493693`) -> collection `admins`, create a document with ID = `<user_uid>`:
   ```json
   {
     "email": "counter.staff@example.com",
     "name": "Counter Cashier 1",
     "role": "counter",
     "active": true,
     "createdAt": "2026-12-14T10:00:00.000Z"
   }
   ```
3. Counter staff automatically land in Counter mode and are blocked at both UI and Firestore rules levels from accessing Admin accounting/reporting collections.

## 3. Deploying Admin / Web Surfaces (GitHub Pages)
Upload the contents of `release/Dera-Shanwari-Admin-Web.zip` to your GitHub Pages repository (`https://dhacker35.github.io/`), or build locally:
```bash
npm install
npm run build
```
URL routes on the same deployment:
- Admin Website: `/`
- Counter Web Mode: `/?mode=counter`
- Waiter Web Mode: `/?mode=waiter`
- Rider Web Mode: `/?mode=rider`
- Customer Website: `/?mode=customer`

## 4. Building Android APKs Locally (Android Studio / Gradle)
> **Honest Build Environment Note**: The AI Studio cloud container does not include Java JDK, Android SDK, or Gradle, so `.apk` binaries are **NOT BUILT** inside the container. Complete Capacitor & Native Android projects with pre-built `www/` web bundles are packaged in `release/`.

### Counter App APK (`release/Dera-Shanwari-Counter-App.zip`)
Requirements: JDK 17+, Android Studio / Android SDK Platform 34+, Node.js 18+.
```bash
unzip Dera-Shanwari-Counter-App.zip -d counter-app
cd counter-app
npm install
npx cap sync android
cd android
./gradlew assembleDebug
# Output: android/app/build/outputs/apk/debug/app-debug.apk
```

### Waiter App APK (`release/Dera-Shanwari-Waiter-App.zip`)
```bash
unzip Dera-Shanwari-Waiter-App.zip -d waiter-app
cd waiter-app
npm install
npx cap sync android
cd android
./gradlew assembleDebug
# Output: android/app/build/outputs/apk/debug/app-debug.apk
```

### Rider App APK (`release/Dera-Shanwari-Rider-App.zip`)
Open the extracted `rider-android/` folder in Android Studio (ensure `google-services.json` from Firebase project `gen-lang-client-0720723059` is placed in `app/`), sync Gradle, and run **Build -> Build Bundle(s) / APK(s) -> Build APK(s)** or `./gradlew assembleDebug`.
