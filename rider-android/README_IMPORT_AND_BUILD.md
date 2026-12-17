# Dera Shanwari — Rider Android App (`com.shanwari.rider` · v2.1.0)

Native **Java 17 + XML** Android Rider application synchronized with the Dera Shanwari Admin & Customer ecosystem on Firebase project `gen-lang-client-0720723059` (`ai-studio-android-derashan-98dceec4-93fc-4e01-84ca-3f9b56493693`).

## Open & Build in Android Studio / Android Code Assist
1. Extract `Dera_Shanwari_Rider_Android_Source.zip` to a local folder.
2. Open the extracted **`rider-android`** root directory containing `settings.gradle`.
3. Ensure **JDK 17**, **Android SDK Platform 34**, and **Android SDK Build-Tools 34.0.0** are selected.
4. For Google Sign-In on a custom/debug keystore, ensure your APK's **SHA-1** fingerprint is registered on Android app `com.shanwari.rider` in Firebase Console.
5. Build APK / run tests:
   ```bash
   ./gradlew testDebugUnitTest
   ./gradlew assembleDebug
   ```
   Expected APK output: `app/build/outputs/apk/debug/app-debug.apk`

## Operations v2.2 Sync Contract (Shared With Counter & Admin)
- **Privacy Gate**: Customer phone, full address, GPS map, Call, WhatsApp, and Navigation are revealed only after the rider accepts the delivery assignment (`status in ['accepted', 'arrived_restaurant', 'picked_up', 'arrived_customer', 'delivered']`).
- **Online-Paid vs COD**: Verified online-paid orders display `ONLINE PAID — DO NOT COLLECT CASH` and complete directly (`operationalState: 'COMPLETED'`, `paymentState: 'ONLINE_PAID_VERIFIED'`) with no COD cash handover; COD deliveries remain in `DELIVERED_PENDING_HANDOVER` until Counter confirms cash receipt.
- **GPS Freshness SLA**: Admin oversight classifies rider coordinates as `LIVE` (<= 2 minutes), `STALE` (> 2 minutes), or `OFFLINE` — never displaying stale fixes as live.

