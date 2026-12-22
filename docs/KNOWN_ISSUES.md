# Known Issues & Pending Owner Actions

Current honest limitations and manual owner actions for **Dera Shanwari Super App**.

---

## 1. Security Rules Proposal Pending Review

- **File**: `/firestore.rules.proposed`
- **Active File**: `/firestore.rules` (intentionally left unchanged and not deployed)
- **Action Required**: Review `/firestore.rules.proposed`, verify against your staff roles and customer flows, and deploy manually when ready.

---

## 2. Server-Side Order Creation Needs IAM Role

- **Endpoint**: `POST /api/orders/create`
- **Behavior**: Recomputes totals from live `menuItems`/`dailyOffers`, validates Pakistan mobile format, checks `blockedPhones` and `pauseOnlineOrders` from `restaurantSettings/default`, enforces per-IP and per-phone rate limits, assigns sequential daily `#0142` order numbers (Asia/Karachi), and atomically writes `orders` + `publicOrderTracking`.
- **Current Limitation**: On environments where the server runtime lacks IAM `roles/datastore.user` on `gen-lang-client-0720723059`, the endpoint returns HTTP `503` with `fallbackAllowed: true`.
- **Action Required**: Grant `roles/datastore.user` to your server service account before enabling `VITE_USE_SERVER_ORDER_CREATE=true` (and optionally `REQUIRE_APP_CHECK=true` with Firebase App Check site keys).

---

## 3. Physical Hardware & Printer Testing Pending

- Automated unit tests cover RawBT ESC/POS formatting, Base64 encoding, and single-owner print controls, but **live thermal printing has not been tested on physical hardware** in this cloud environment.
- Follow `docs/PRINTING_RAWBT_SETUP.md` to test Bluetooth, USB OTG, or LAN TCP (`POST /api/print/tcp`) printing on real Counter devices before shift cutover.

---

## 4. End-to-End Live Order Drill

- Before peak service, run 10 real test orders covering Delivery (COD + online paid), Takeaway, Dine-In (Waiter → Counter), Kitchen display (`/?mode=kitchen`), Rider 2-tap delivery, and Rider cash handover.
