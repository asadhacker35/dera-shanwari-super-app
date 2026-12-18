# Thermal Printing & RawBT Setup Guide

This guide covers end-to-end setup, pairing, paper width configuration, receipt templates, duplicate-print protection, offline printing, and honest status reporting for **Dera Shanwari Super App** (`src/lib/rawbtPrint.ts`, `src/lib/printer.ts`, and `server.ts`).

---

## 1. Role-Based Print Access Control

Thermal printing is enforced in `src/lib/rawbtPrint.ts` (`ALLOWED_PRINT_ROLES`, `canRolePrint`, `assertRoleCanPrint`):
- **Allowed Roles**: `owner`, `manager`, `counter`, `cashier`, `waiter`, `kitchen`.
- **Blocked Roles**: `customer` and `rider` (both Customer App and Rider App contain zero print triggers).

---

## 2. Supported Print Transports

| Mode (`PrinterConnectionMode`) | Transport | Best Used On |
| --- | --- | --- |
| `rawbt` (Default) | Capacitor `RawbtPrinter` native plugin or Android Chrome `rawbt:base64,<ESC/POS>` URI targeting `ru.a402d.rawbtprinter` | Android tablets & phones (Counter, Waiter) |
| `bluetooth_ble` | Web Bluetooth BLE GATT write | Chrome on Android / Desktop with BLE printers |
| `usb_serial` | Web Serial API (`navigator.serial`) | Desktop Counter PC with USB ESC/POS printer |
| `wifi_lan_tcp` | Authenticated `POST /api/print/tcp` to private LAN IPv4 port `9100` | Counter PC / Android over local restaurant Wi-Fi |
| `local_bridge` | Local HTTP print bridge daemon | Desktop Counter setups |
| `browser` | System print dialog fallback (`window.print`) | Fallback when no thermal transport is available |

---

## 3. RawBT Installation & Pairing (Android)

### Step 1: Install RawBT Print Service
1. On every Counter and Waiter Android device, install **RawBT Print Service** (`ru.a402d.rawbtprinter`) from Google Play Store.
2. Note: On Android 11+, both `counter-app/` and `waiter-app/` manifests include `<queries><package android:name="ru.a402d.rawbtprinter" /></queries>` so `checkRawBtAvailability()` detects RawBT accurately.

### Step 2: Grant Required Android Permissions
Open Android **Settings -> Apps -> RawBT** and grant:
- **Nearby Devices / Bluetooth** (`BLUETOOTH_CONNECT`, `BLUETOOTH_SCAN`) for Bluetooth printers.
- **Location** (required on Android 10–11 for Bluetooth discovery).
- **USB OTG Permission** (prompted on plug-in for USB thermal printers).
- **Battery Optimization -> Unrestricted** so Android does not kill RawBT background print spooling during busy dinner rushes.

### Step 3: Pair Your Printer in RawBT
- **Bluetooth**: Pair printer in Android Bluetooth settings (default PIN usually `0000` or `1234`), then open RawBT -> **Settings -> Connection method -> Bluetooth** and select the paired printer (e.g., POS-80, Xprinter, Rongta).
- **USB OTG**: Connect via OTG adapter, open RawBT -> **Settings -> Connection method -> USB**, and accept the USB permission dialog.
- **Wi-Fi / LAN TCP**:
  - **Option A (via RawBT)**: RawBT -> **Settings -> Connection method -> Ethernet/Wi-Fi**, enter static printer IP (e.g. `192.168.1.100`) and port `9100`.
  - **Option B (via Super App `wifi_lan_tcp` mode)**: Select `Wi-Fi / LAN TCP` in Printer Settings, set printer IP (`192.168.x.x` / `10.x.x.x` / `172.16-31.x.x`) and port `9100`. Requests are authenticated via Firebase ID token and relayed by `POST /api/print/tcp` in `server.ts`.

### Step 4: Verify with a Test Print
Run a test page inside RawBT first, then tap **Test Print** inside the Super App (`dispatchRawBtTestPrint`) to verify alignment and auto-cut.

---

## 4. Paper Width Configuration

Paper width preferences are persisted locally (`dera_rawbt_paper_width_v1` and `dera_rawbt_custom_cols_v1`) and resolved via `resolvePaperColumns`:

| Setting (`PaperWidthOption`) | Characters per Line | Typical Printer |
| --- | --- | --- |
| `56mm` | `30` columns | Compact 56mm portable Bluetooth printers |
| `58mm` | `32` columns | Standard 58mm thermal printers |
| `80mm` (Default) | `46` columns | Standard 80mm Counter/Kitchen POS printers |
| `custom` | `24` to `64` columns (clamped via `clampCustomPaperCols`) | Non-standard roll widths |

Ensure the width configured in RawBT (**Settings -> Printer width**) matches the width selected in the Super App to prevent line wrapping.

---

## 5. The 5 ESC/POS Receipt Templates

All templates are encoded to ESC/POS byte packets (`0x1B 0x40` init, bold/double-height headers, sanitized ASCII via `sanitizeEscPosAscii`, feed & cut) in `src/lib/rawbtPrint.ts`:

1. **Customer Bill (`formatThermalCustomerReceipt`)**:
   - Restaurant brand header, address, phone, order number, date/time (Asia/Karachi), customer details, itemized quantities & PKR prices, subtotal/discount/delivery/tax breakdown, payment summary (paid, remaining balance, Khata credit if any), and footer greeting.
2. **Kitchen Order Ticket / KOT (`formatThermalKitchenTicket`)**:
   - **Privacy & Financial Strip**: Intentionally omits all prices, totals, payment methods, customer phone numbers, and delivery street addresses.
   - Prints only Order #, Order Type/Channel, Table & Guest count, timestamp, dish quantities, modifiers, add-on markers, and kitchen preparation notes.
3. **Waiter Table Order (`formatThermalWaiterTableOrder`)**:
   - Optimized for table-side service verification: Table number, Waiter name, guest count, order revision, itemized dishes, modifiers, and special instructions.
4. **Counter POS Receipt (`formatThermalCounterPosReceipt`)**:
   - Full cashier settlement slip including cashier name, split/partial payment breakdown (`Cash`, `Card`, `EasyPaisa`, `JazzCash`, `Bank Transfer`), cash received, change returned, remaining balance, and Khata balance snapshot.
5. **Rider Delivery Slip (`formatThermalRiderDeliverySlip`)**:
   - Dispatch handover ticket with Order #, Rider name, Customer Name, Phone, Delivery Address/Area, GPS/landmark notes, itemized checklist, and exact COD amount to collect (or `PAID ONLINE` indicator).

*(Bonus ledger printout: `formatCustomerKhataStatementText` formats 58mm/80mm Customer Khata balance & transaction statements.)*

---

## 6. Duplicate-Print Guard & Controlled Reprint

- Every print job computes a deterministic signature via `getPrintSignature(orderId, orderRevision, jobType)`.
- `hasAlreadyPrintedRevision()` blocks accidental double-prints of the same `(orderId, orderRevision, jobType)` combination and returns `{ duplicateBlocked: true }` without wasting paper.
- Operators can intentionally bypass the guard by tapping **Reprint** (`allowReprint: true`), which stamps `*** REPRINT / DUPLICATE ***` on the header and logs `isReprint: true` to `printJobs` for Admin oversight.

---

## 7. Offline Printing & Local Print History

- Thermal printing over RawBT (Bluetooth/USB) works **100% offline** with zero internet dependency.
- Every print job is persisted locally in IndexedDB database **`dera_shanwari_print_history_v1`** (store: `print_jobs`, with `localStorage` fallback `dera_shanwari_print_history_v1`) via `savePrintHistoryRecord()`.
- When offline, the Firestore `printJobs` audit record is queued in the offline outbox (`dera_shanwari_ops_offline_v2`) and synced automatically when connectivity returns.

---

## 8. Honest Status Reporting (`sent_to_rawbt`)

Android intents (`rawbt:base64,...`) are fire-and-forget handoffs: the Android OS cannot confirm whether physical thermal paper exited the printer or if the roll jammed.
- Accordingly, RawBT dispatches strictly report **`sent_to_rawbt`** (never falsely claiming `printed`).
- Direct hardware-acknowledged transports (e.g., TCP socket flush on `/api/print/tcp`, Web Serial write completion) report `printed` only after the byte stream succeeds.
- Failed handoffs report `failed` with the exact error reason and remain retryable in **Admin -> Kitchen Display -> Thermal Print Oversight**.
