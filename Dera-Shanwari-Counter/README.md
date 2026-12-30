# Dera Shanwari Counter (Native Android POS)

100% pure **Kotlin + Jetpack Compose Material 3** Android project (zero `.java` files), ready for **CodeAssist** and **Android Studio**.

## Architecture & Highlights
- **UI & Design System**: Gustov Ember + Smart QR Bento theme (`Light`, `Dark Obsidian Slate`, `System`) with 4 selectable workspace accents (`Ember`, `Emerald`, `Royal`, `Gold`), `12.dp` controls, `16.dp` cards.
- **Offline-First Sync**: Pure Kotlin `SQLiteOpenHelper` (`CounterLocalDb.kt`) + `StateFlow` + `WorkManager` (`CounterSyncWorker.kt`) — **zero KSP/KAPT**.
- **Thermal Printing**: `EscPosFormatter.kt` (58mm/80mm, zero PKR prices on KOT) + `RawBtPrinterManager.kt` (`ru.a402d.rawbtprinter`, `rawbt:base64,`, SHA-256 duplicate-print guard, honest `sent_to_rawbt` status) + LAN TCP relay via `/api/print/tcp`.
- **RBAC Security**: Google Sign-In verified against Firestore `authorizedEmails` (owner fallback `PRIMARY_OWNER_EMAIL`).
- **AI Copilot**: `ApiClient.kt` calling `POST /api/ai/portal-chat` with offline snapshot fallback.

## Screens (`ui/screens/`)
1. `LoginScreen.kt`
2. `DashboardScreen.kt`
3. `PosMenuScreen.kt`
4. `OrdersQueueScreen.kt` (8-stage pipeline: NEW → ACCEPTED → SENT TO KITCHEN → PREPARING → READY → DISPATCH → COMPLETED / CANCELLED)
5. `TablesScreen.kt` (All / Occupied / Free + Transfer, Reserve, Settle with Discount)
6. `WhatsAppImportScreen.kt`
7. `OffersScreen.kt` (`collection("dailyOffers")`, `discountedPricePkr`)
8. `AiChatScreen.kt`
9. `PrintQueueScreen.kt`
10. `SyncHistoryScreen.kt`
11. `SettingsScreen.kt`

## Setup
1. Copy `app/google-services.json.example` to `app/google-services.json` and fill in your Firebase Android app credentials.
2. Do **not** commit `google-services.json`, `.jks`, or `.keystore` files.
3. Open in CodeAssist or Android Studio and build with Gradle 8.7 / JDK 17.
