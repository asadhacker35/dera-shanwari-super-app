# Thermal Printing & RawBT Setup Guide (58mm / 80mm ESC/POS)

## Supported Print Transports (`src/lib/rawbtPrint.ts`)
1. **Capacitor Native Android (`RawBtPrintPlugin.java`)**:
   - Invokes Android Intent `ru.a402d.rawbtprinter` with `rawbt:base64,<ESC/POS bytes>`.
   - Returns honest status `sent_to_rawbt` once handed off to RawBT (never fabricates a hardware paper-exit confirmation that RawBT intents cannot provide).
2. **Android Browser / PWA (`rawbt:base64,...` URI)**:
   - Opens the RawBT URI scheme directly from Chrome on Android tablets/phones.
3. **Desktop USB Thermal Printer (Web Serial API / Local Print Bridge)**:
   - Falls back cleanly when running Counter/Admin on Windows/Linux PC.
4. **System Print Dialog Fallback**:
   - Used if RawBT is not installed and no USB bridge is connected.

## Android Setup Steps (Counter & Waiter Devices)
1. Install **RawBT Print Service** (`ru.a402d.rawbtprinter`) from Google Play Store on the Counter and Waiter Android devices.
2. Open RawBT -> **Settings** -> pair your Bluetooth or USB OTG 58mm / 80mm ESC/POS thermal printer (e.g., POS-80 / Xprinter / Rongta).
3. Run a test page inside RawBT to verify paper width (58mm = 32 cols, 80mm = 42 cols).
4. In the Dera Shanwari Admin Settings (`Settings & Alerts`), set **Printer Paper Width** to `58mm` or `80mm`.
5. On Android 11+, both `/counter-app/` and `/waiter-app/` manifests declare `<queries><package android:name="ru.a402d.rawbtprinter" /></queries>` so RawBT detection works reliably.

## Privacy & Duplicate-Print Guards
- **Kitchen Tickets (KOT)** intentionally strip customer phone numbers and delivery street addresses — printing only order number, channel/type, table/guest count, timestamp, dish quantities, modifiers, and kitchen notes.
- **Duplicate Guard**: `shouldBlockDuplicatePrint` prevents accidental double-printing for the same `(orderId, orderRevision, jobType)` unless the operator explicitly taps **Reprint**.
- **Admin Oversight**: Every print attempt is logged to `printJobs` with `requestedByRole`, `orderRevision`, `isReprint`, and `status` (`sent_to_rawbt`, `printed`, or `failed`), surfaced in Admin -> **Kitchen Display -> Thermal Print Oversight**.
