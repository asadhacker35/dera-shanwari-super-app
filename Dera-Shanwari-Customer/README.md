# Dera Shanwari Customer (Native Kotlin + Jetpack Compose)

CodeAssist-ready native Android customer app for **Dera Shanwari Restaurant & Fast Food**.

- **100% Pure Kotlin + Jetpack Compose Material 3** (zero `.java` files, zero KSP/KAPT)
- **Package / Namespace:** `com.derashanwari.customer`
- **Unified Theme:** Gustov Ember + Smart QR Bento (Light, Dark Obsidian Slate, System + 4 Workspace Accents: Ember, Emerald, Royal, Gold)
- **Offline Storage:** Pure Kotlin `SQLiteOpenHelper` + `StateFlow` + `WorkManager` auto-sync queue

## Screens
1. **Home** — Hero header, Delivery/Takeaway/Dine-In toggle, search, category chips, dish cards, variant modal sheet.
2. **Offers** — Live published `dailyOffers` (`discountedPricePkr`), `% OFF` badge, Add Offer to Cart.
3. **Cart & Checkout** — Quantity `+/-`, saved addresses, COD / EasyPaisa / JazzCash / Bank Transfer, `POST /api/orders/create` with `X-Idempotency-Key`, plus clearly labelled **Unconfirmed Offline WhatsApp Draft**.
4. **Track** — 5-stage lifecycle (`NEW -> PREPARING -> READY -> DISPATCH -> COMPLETE`), Reorder button, order history.
5. **Settings** — Profile, saved addresses, Theme Light/Dark/System + 4 Accent swatches, Web Storefront link, Google Sign-In / Sign Out.

## Firebase Setup (No Secrets Included)
This repo intentionally does **not** include `app/google-services.json` or any keystore.
The app initializes Firebase cleanly using `FirebaseOptions.Builder()` fallback for reading the public menu and offers.
For full Android Google Sign-In & FCM push notifications, copy `app/google-services.json.example` or download your real `google-services.json` from Firebase Console and place it at `app/google-services.json`.

See `CODEASSIST_BUILD_GUIDE.txt` for Roman Urdu + English instructions.
