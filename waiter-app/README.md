# Dera Shanwari Waiter App (Table-Only Web PWA & Capacitor Android + RawBT)

Table-only Waiter Ordering App sharing the Dera Shanwari Firebase project (`gen-lang-client-0720723059`, database `ai-studio-android-derashan-98dceec4-93fc-4e01-84ca-3f9b56493693`).

## Enforced Operational Boundaries & Features
- Custom Dera Shanwari Waiter branding (`public/branding/waiter/` and `android/app/src/main/res/mipmap-*/`).
- Dine-in tables only (no takeaway, no delivery, no accounting, no order history, no table-free or payment completion actions).
- Only the Counter App or Admin can settle bills and free occupied tables (enforced both in UI and in `firestore.rules`).
- Atomic Firestore transactions prevent two waiters from simultaneously claiming the same free table.
- 5 primary food categories (`Fast Food`, `Tandoor`, `Bar Food`, `BBQ`, `Pakistani Food` + `Karahi` quick filter) with all menu dish photos preserved.
- Offline-capable kitchen ticket printing via RawBT (`RawBtPrintPlugin.java`) without customer phone/address PII or prices.

## Build APK Locally (Requires JDK 17 + Android SDK)
```bash
npm install
npx cap sync android
cd android
./gradlew assembleDebug
```
