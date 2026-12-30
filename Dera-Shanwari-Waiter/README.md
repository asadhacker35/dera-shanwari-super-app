# Dera Shanwari Waiter (Native Kotlin + Jetpack Compose Material 3)

CodeAssist-ready native Android waiter app for **Dera Shanwari Restaurant & Fast Food**.

- **Application ID / Namespace**: `com.derashanwari.waiter`
- **Language**: 100% Pure Kotlin (`*.kt`, zero `.java` files)
- **UI**: Jetpack Compose Material 3 (Gustov Ember Light + Obsidian Slate Dark + 4 Workspace Accents)
- **Local Storage**: Pure Kotlin `SQLiteOpenHelper` + `StateFlow` (zero KSP/KAPT)
- **Background Sync**: WorkManager (`WaiterSyncWorker`)
- **Thermal Printing**: RawBT (`ru.a402d.rawbtprinter`) 58mm / 80mm KOT (no PKR prices) & Table Bill

## Screens
1. **LoginScreen** — Google Sign-In with `authorizedEmails` / `waiters/{uid}` approval gate.
2. **TablesGridScreen** — Real-time floor & table status (strict waiter permission invariant: cannot release occupied tables).
3. **TableOrderScreen** — Auto menu sync on empty state, ID / `categoryName` category filtering, Refresh Menu button, variant picker, add-on KOT submission, and offline queue.
4. **ActiveOrdersScreen** — Send to Kitchen, Mark Served, Print Bill, Reprint KOT.
5. **AiChatScreen** — Waiter assistant via `/api/ai/portal-chat`.
6. **SettingsScreen** — Light/Dark/System theme, 4 accents (`Ember`, `Emerald`, `Royal`, `Gold`), RawBT paper width, sync status, and Sign Out.

## Important Security Notes
- Do **not** commit `app/google-services.json`, `.jks`, `.keystore`, or secrets.
- Copy `app/google-services.json.example` to `app/google-services.json` locally when building with Firebase Analytics/FCM.
- `app/build.gradle` applies `com.google.gms.google-services` conditionally only when `app/google-services.json` exists.
