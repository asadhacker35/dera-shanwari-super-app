# RawBT & Thermal Printer Setup

Dera Shanwari Counter POS supports thermal printing (58mm and 80mm) via **RawBT** on Android and optional **LAN TCP (port 9100)** via the Express server (`POST /api/print/tcp`).

---

## 1. Android Counter Device (RawBT)

1. Install **RawBT Print Service** from the Google Play Store on the Counter Android tablet or phone.
2. Open RawBT and pair your thermal printer:
   - **Bluetooth**: Pair printer in Android Bluetooth settings first, then select it in RawBT.
   - **USB OTG**: Connect the printer via OTG cable and grant USB permission when prompted.
   - **Wi-Fi / LAN**: Enter the printer's static local IP (e.g., `192.168.1.50`) and port `9100`.
3. Set paper width in RawBT (`58mm` or `80mm`) to match the setting inside **Counter → Profile & Printer**.
4. In Counter POS, tap **Profile & Printer** and run a **Test Print** before the shift starts.

### Important Note on Confirmation
RawBT intents are one-way Android handoffs. The Counter UI records `sent_to_rawbt` — always visually verify the first paper slip at shift start.

---

## 2. Optional Wi-Fi / LAN TCP Bridge (`POST /api/print/tcp`)

When `server.ts` runs on a local PC inside the restaurant network:
- Only private LAN IPv4 addresses (`10.x.x.x`, `172.16–31.x.x`, `192.168.x.x`) are accepted.
- Requests require a verified Firebase ID token from authorized staff.
- Configure your thermal printer with a **static LAN IP** on your router so it does not change after power cycles.

---

## 3. Troubleshooting Checklist

- **Slip prints blank / garbled**: Switch paper width (`58mm` vs `80mm`) and ensure ESC/POS encoding matches the printer model.
- **Duplicate tickets**: Use the Counter **Reprint** action only when paper jammed or ran out; Kitchen Display (`/?mode=kitchen`) and Admin KDS view are read-only for printing.
- **No sound on new web orders**: Tap **Start shift** in the Counter header at the beginning of each shift so the browser unlocks audio and notifications.
