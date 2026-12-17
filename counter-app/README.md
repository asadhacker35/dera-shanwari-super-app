# Dera Shanwari Counter App (Web PWA & Capacitor Android + RawBT)

Mobile-first Counter Operations App built on top of the shared Dera Shanwari Firebase project (`gen-lang-client-0720723059`, database `ai-studio-android-derashan-98dceec4-93fc-4e01-84ca-3f9b56493693`).

## What Is Included
- `www/` — Pre-built Counter web bundle (`VITE_APP_MODE=counter`) with custom Counter branding (`public/branding/counter/`)
- `capacitor.config.json` — Capacitor Android config (`com.derashanwari.counter`, `#070709` theme background)
- `android/app/src/main/res/mipmap-*/` — Custom Dera Shanwari Counter Android launcher icons
- `android/app/src/main/java/com/derashanwari/counter/RawBtPrintPlugin.java` — Native Android RawBT Intent bridge (`rawbt:base64,...`) for 58mm/80mm ESC/POS printing
- `android/app/src/main/AndroidManifest.xml` — Portrait lock + `<queries>` for `ru.a402d.rawbtprinter`

## Key Features
- 5-stage order board (`NEW`, `PREPARING`, `READY`, `OUT_FOR_DELIVERY`, `COMPLETED`) with `doc.id` authoritative updates.
- Split, partial, and multi-installment payment collection (`Cash`, `Card`, `EasyPaisa`, `JazzCash`, `Bank Transfer`) with live Remaining Balance calculation and PIN-protected payment reversals/refunds.
- Customer credit limit validation, Khata credit charges, and Owner/Admin PIN overrides.
- Offline-first IndexedDB outbox + truthful sync status banner (`offline`, `pending_sync`, `syncing`, `synced`, `sync_failed`).
- 5 primary food categories + `Karahi` filter.

## Build APK Locally (Requires JDK 17 + Android SDK)
```bash
npm install
npx cap sync android
cd android
./gradlew assembleDebug
```
Output APK: `android/app/build/outputs/apk/debug/app-debug.apk`
