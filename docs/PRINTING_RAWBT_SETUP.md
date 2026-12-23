# RawBT & Thermal Printer Setup

Dera Shanwari Counter POS and Waiter terminals are **RawBT-first** on Android, supporting **58mm** and **80mm** thermal rolls with optional **Wi-Fi / LAN TCP (port 9100)** via the Express server (`POST /api/print/tcp`).

---

## 1. Quick Setup (Counter & Waiter → Printer Setup)

1. Install **RawBT Print Service** (`ru.a402d.rawbtprinter`) from the Google Play Store on the Android phone/tablet.
2. Connect your thermal printer inside RawBT (3 supported transports):
   - **Bluetooth (Recommended)**: Pair in Android → select in RawBT → Test Print.
   - **USB OTG**: Cable → allow permission → select in RawBT → Test Print.
   - **Wi-Fi Thermal**: Same network → static IP → RawBT network printer OR server TCP port `9100`.
3. Open **Counter → ⋯ More → Printer & Profile** or **Waiter → Printer**:
   - Channel: **RawBT** (recommended default), **Wi-Fi LAN** (optional server TCP port `9100`), or **Browser** (fallback only).
   - Paper Width: **`58mm`** or **`80mm`** to match your installed roll.
   - Tap **Test Print** before starting shift and confirm the physical paper slip.

### Honest Confirmation
RawBT intents are one-way Android handoffs. Test Print reports **`sent_to_rawbt`** (or **`failed`** + an actionable hint) — always confirm the first slip visually at shift start.

---

## 2. Optional Wi-Fi / LAN TCP (`POST /api/print/tcp`)

When `server.ts` runs on a PC inside the restaurant LAN:
- Only private LAN IPv4 addresses (`10.x.x.x`, `172.16–31.x.x`, `192.168.x.x`) are allowed.
- Requests require a verified Firebase ID token from authorized staff.
- Set a **static LAN IP** on the thermal printer so it never drifts after a router restart.
- If the server TCP path fails, the panel advises: **Try RawBT Wi-Fi mode on the Counter phone.**

---

## 3. Troubleshooting

- **Slip prints too narrow or wrapped**: Switch between **`58mm`** and **`80mm`** in Printer & Profile.
- **Bluetooth printer does not react**: Confirm it is paired in Android settings and selected as default inside RawBT.
- **Wi-Fi LAN fails**: Verify same network, static IP, and port `9100`, or switch to **RawBT Wi-Fi mode** on the Counter phone.
- **No sound on new orders**: Open **⋯ More → Start shift / Alerts** once per shift, or pick a bell under **⋯ More → Alert Sound**.
