# RawBT & Thermal Printer Setup

Dera Shanwari Counter POS and Waiter terminals are **RawBT-first** on Android, supporting **58mm** and **80mm** thermal rolls with optional **Wi-Fi / LAN TCP (port 9100)** via the Express server (`POST /api/print/tcp`).

---

## 1. Quick Setup (Counter & Waiter → More → Printer & Profile)

1. Install **RawBT Print Service** (`ru.a402d.rawbtprinter`) from the Google Play Store on your Android device.
2. Connect your printer inside RawBT:
   - **Bluetooth**: Pair the thermal printer in Android Bluetooth settings first, then choose it inside RawBT.
   - **USB OTG**: Plug the printer in via an OTG cable and tap **Allow** when Android prompts for USB permission.
   - **Wi-Fi / LAN Thermal**: Assign a static local IP (e.g., `192.168.1.50`) and port `9100`, then enter it in RawBT (or in the **Wi-Fi LAN** option inside Printer & Profile).
3. Inside Dera Shanwari (**Counter → ⋯ More → Printer & Profile** or **Waiter → Printer**):
   - Select **RawBT** (recommended on Android), **Wi-Fi LAN**, or **Browser** (fallback only).
   - Choose **`58mm`** or **`80mm`** to match your paper roll.
   - Tap **Test Print** once before starting the shift.

### Honest Confirmation
RawBT intents are one-way Android handoffs. The app logs **`sent_to_rawbt`** — always visually confirm the first paper slip comes out cleanly at shift start.

---

## 2. Optional Wi-Fi / LAN TCP Bridge (`POST /api/print/tcp`)

When `server.ts` runs on a local PC inside the restaurant network:
- Only private LAN IPv4 addresses (`10.x.x.x`, `172.16–31.x.x`, `192.168.x.x`) are allowed.
- Requests require a verified Firebase ID token from authorized staff.
- Configure your thermal printer with a **static LAN IP** on your router so it never drifts after a restart.

---

## 3. Troubleshooting

- **Slip prints too narrow or wrapped**: Switch between **`58mm`** and **`80mm`** inside Printer & Profile to match the installed roll.
- **Printer does not react on Bluetooth**: Verify the printer is paired in Android settings and selected as the active device inside RawBT.
- **Wi-Fi LAN fails to reach printer**: Confirm the tablet/server is on the same Wi-Fi network as the printer and port `9100` is reachable.
- **No sound on new orders**: Open **⋯ More → Start Shift & Alerts** once per shift, or choose one of the 10 high-frequency alert bells under **⋯ More → Alert Sound**.
