# Dera Shanwari Native Android Studio Projects

Four completely independent, native Android Studio (Java + XML + ViewBinding + Gradle) applications built to connect to your live Dera Shanwari Firebase backend **without modifying anything in your existing website or web portals**.

## Four Independent Projects & ZIP Archives

| Application | Package Name | Project Directory | ZIP Archive |
| :--- | :--- | :--- | :--- |
| **Admin App** | `com.derashanwari.admin` | `Dera-Shanwari-Android/Admin/` | `Dera-Shanwari-Android/Dera-Shanwari-Admin-Android.zip` |
| **Counter App** | `com.derashanwari.counter` | `Dera-Shanwari-Android/Counter/` | `Dera-Shanwari-Android/Dera-Shanwari-Counter-Android.zip` |
| **Waiter App** | `com.derashanwari.waiter` | `Dera-Shanwari-Android/Waiter/` | `Dera-Shanwari-Android/Dera-Shanwari-Waiter-Android.zip` |
| **Rider App** | `com.derashanwari.rider` | `Dera-Shanwari-Android/Rider/` | `Dera-Shanwari-Android/Dera-Shanwari-Rider-Android.zip` |

## Shared Production Firebase Backend

All four apps connect directly to your existing Firebase project and named Firestore database:
- **Firebase Project ID**: `gen-lang-client-0720723059`
- **Firestore Database ID**: `ai-studio-android-derashan-98dceec4-93fc-4e01-84ca-3f9b56493693`
- **Storage Bucket**: `gen-lang-client-0720723059.firebasestorage.app`
- **Project Number**: `1062585678016`

## Authentication & Security Model

1. **Admin App (`com.derashanwari.admin`)**:
   - Protected by Google Sign-In + Firebase Auth locked exclusively to Master Super Admin `derashanwariresturantfastfood@gmail.com` (exact spelling matching live `firestore.rules`).
   - Unauthorized Google accounts see the red **Access Denied — Super Admin Only** panel with a **Sign Out & Switch Google Account** button.
   - Manages both Staff Gmail RBAC (`authorizedEmails`) and Private Android Device Approvals (`deviceSyncState`).
2. **Counter, Waiter, and Rider Apps**:
   - Open **directly** into their operational dashboards with **no employee Gmail login wall**.
   - Protected by **Firebase App Check** (Play Integrity in release, Debug provider in debug) + per-installation hardware/UUID **Device Authorization** (`deviceSyncState/{deviceId}` approved by Super Admin inside the Admin App).
   - Zero hardcoded API keys, zero hardcoded secrets, zero WebViews.

## Building APKs in Android Studio

> **Note**: This cloud workspace container does not have Java JDK 17 or Android SDK installed, so APKs must be compiled on your development machine with Android Studio (or JDK 17 + Android SDK 35).

1. In Firebase Console (`gen-lang-client-0720723059`), register each of the four Android apps with its exact package name (`com.derashanwari.admin`, `com.derashanwari.counter`, `com.derashanwari.waiter`, `com.derashanwari.rider`).
2. Add your debug/release SHA-1 fingerprints for `com.derashanwari.admin` (required for Google Sign-In) and copy the Web Client ID (`client_type: 3`) into `Admin/app/build.gradle` (`GOOGLE_WEB_CLIENT_ID`).
3. Download the real `google-services.json` for each app and replace the template `app/google-services.json` inside each project.
4. Open any project folder (or extract its `.zip`) in **Android Studio** and run:
   ```bash
   ./gradlew assembleDebug
   ./gradlew assembleRelease
   ```
