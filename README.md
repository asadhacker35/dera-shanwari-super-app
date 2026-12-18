# Dera Shanwari Super App

Production-grade, unified 5-portal Restaurant Operations Super App for **Dera Shanwari Restaurant & Fast Food** (`derashanwariss.cc.cd`). Built as a single Progressive Web App (PWA) with strict backend-enforced multi-role Gmail RBAC, Daily Offers management, offline-first IndexedDB persistence, RawBT ESC/POS thermal printing, and shared Cloud Firestore Enterprise storage (`gen-lang-client-0720723059`).

---

## 5-Portal Routing Architecture

All five operational surfaces are served from a single unified bundle (`dist/`) with clean SPA path routing (plus `?mode=` backward compatibility):

| Portal | Route | Audience | Access Policy | Key Capabilities |
| --- | --- | --- | --- | --- |
| **Customer App** | `/` | Public guests | Public (no login required) | Mobile-first `HOME \| CART \| OFFERS \| SETTINGS` navigation, live menu, Daily Offers carousel & countdowns, cart & WhatsApp/online ordering, live order tracking, discreet Staff Portal entry in Settings |
| **Admin Portal** | `/admin` | Owner, Manager, Accountant | Strict Gmail RBAC (`owner`, `manager`, `accountant`) | Live operations dashboard, Daily Offers manager, menu & 5-category catalog, Customer Khata ledger, multi-role Staff Access control, financial reports, AI assistant, thermal print oversight |
| **Counter POS** | `/counter` | Owner, Manager, Cashier, Counter, Kitchen | Strict Gmail RBAC (`owner`, `manager`, `cashier`, `counter`, `kitchen`) | Walk-in/takeaway/delivery POS, split & partial payment ledger, Khata credit assignment, Kitchen Display System (KDS), RawBT/USB/Wi-Fi thermal printing, optional Daily Offers management (`canManageOffers`) |
| **Waiter Terminal** | `/waiter` | Owner, Manager, Waiter | Strict Gmail RBAC (`owner`, `manager`, `waiter`) | Table-only dine-in ordering, add-on items, Kitchen Order Ticket (KOT) dispatch via RawBT, table status tracking (table release restricted unless `canReleaseTables` is granted) |
| **Rider Portal** | `/rider` | Owner, Manager, Rider | Strict Gmail RBAC (`owner`, `manager`, `rider`) | Delivery dispatch board, live GPS tracking, customer Call/WhatsApp links, Cash-on-Delivery (COD) collection & counter handover |

---

## Core Capabilities

1. **Daily Offers Engine (`dailyOffers`)**:
   - Time-boxed promotional deals (`startAt` to `expiresAt`), regular vs. discounted PKR pricing, automatic discount percentage calculation, Firebase Storage banner images (`dailyOffers/{offerId}/{fileName}`), and offline IndexedDB caching (`dera_shanwari_offers_cache_v1`).
   - Managed by Owner/Manager or explicitly delegated Counter staff (`canManageOffers: true`). Expired or unpublished offers are blocked at validation time (`resolveValidatedOfferPrice`).
2. **Multi-Role Gmail RBAC & Real-Time Revocation**:
   - Bootstrapped Owner account (`derashanwariresturantfastfood@gmail.com`) controls staff access via `authorizedEmails/{email}`.
   - Supports multi-role assignment (`roles[]`: `owner`, `manager`, `cashier`, `counter`, `waiter`, `kitchen`, `accountant`, `rider`) plus granular flags (`canManageOffers`, `canReleaseTables`) and `active` / `suspended` / `revoked` lifecycle states.
   - Enforced at three layers: UI route guards, Firestore & Storage security rules, and Cloud Functions (`setStaffAccess` custom claims + refresh token revocation).
3. **RawBT & Multi-Transport Thermal Printing**:
   - Native Capacitor bridge (`RawbtPrinter`), Android Chrome URI (`rawbt:base64,...`), Web Bluetooth BLE, Web Serial USB, authenticated Wi-Fi/LAN TCP (`POST /api/print/tcp`, private LAN IPv4 port 9100), Local Print Bridge, and browser fallback.
   - Five dedicated ESC/POS receipt templates (`56mm`, `58mm`, `80mm`, or custom 24–64 cols), duplicate-print guard with controlled reprint, and honest status reporting (`sent_to_rawbt` vs. `printed` vs. `failed`).
4. **Offline-First IndexedDB Architecture**:
   - Uses Firestore `memoryLocalCache()` to avoid WebView IndexedDB crashes while persisting all operational outbox queues and caches in dedicated IndexedDB databases (`dera_shanwari_ops_offline_v2`, `dera_shanwari_offers_cache_v1`, `dera_shanwari_print_history_v1`).
   - Priority-ordered transactional replay (`orders` → `payments/khata` → `customers` → `rider events` → `tables` → `logs`), exponential backoff, and a 6-state live sync status badge.
5. **Counter Payment Ledger & Customer Khata**:
   - Live balance calculation (`Remaining Balance = Total Bill - Valid Payments Received`) supporting split/partial installments across Cash, Card, EasyPaisa, JazzCash, and Bank Transfer.
   - Credit limit enforcement (`creditLimitPkr` vs. `khataBalancePkr`) with Owner/Admin PIN override stored privately in `restaurantSettings/default/private/config`.

---

## Quick Start

### Prerequisites
- Node.js `22+` and `npm`
- Firebase CLI (`firebase-tools`) for Hosting, Rules, and Functions deployment

### Local Setup
1. Copy `.env.example` to `.env` and populate your runtime environment variables (never commit `.env`).
2. Verify `firebase-applet-config.json` points to project `gen-lang-client-0720723059` and named database `ai-studio-android-derashan-98dceec4-93fc-4e01-84ca-3f9b56493693`.
3. Install dependencies:
   ```bash
   npm install
   ```

### Development, Verification & Build
```bash
# Start local development server (Express + Vite)
npm run dev

# Static TypeScript type check
npm run lint

# Run automated unit & integration test suite (89 tests)
npx tsx --test tests/*.test.ts tests/**/*.test.ts

# Lint Firestore security rules
npx eslint firestore.rules

# Production build (Vite + PWA Service Worker & manifest)
npm run build

# Preview production build locally
npm run preview
```

### Deployment Overview
See [docs/DEPLOYMENT_GUIDE.md](docs/DEPLOYMENT_GUIDE.md) for the complete rollback-ready Firebase Hosting deployment procedure (preserving `derashanwariss.cc.cd`), Owner-approved Rules deployment, and Blaze-tier Cloud Functions setup.

---

## Documentation Index

| Document | Purpose |
| --- | --- |
| [docs/DEPLOYMENT_GUIDE.md](docs/DEPLOYMENT_GUIDE.md) | Installation, build, rollback-ready Firebase Hosting deployment (`derashanwariss.cc.cd`), Rules & Cloud Functions prerequisites |
| [docs/PRINTING_RAWBT_SETUP.md](docs/PRINTING_RAWBT_SETUP.md) | RawBT (`ru.a402d.rawbtprinter`) setup, Bluetooth/USB/Wi-Fi TCP pairing, paper widths, 5 templates, duplicate guard & honest status |
| [docs/firebase-setup.md](docs/firebase-setup.md) | Firebase project, named Firestore Enterprise DB, complete collections inventory, Storage buckets, Cloud Functions & non-destructive migration plan |
| [docs/SECURITY_ARCHITECTURE.md](docs/SECURITY_ARCHITECTURE.md) | Bootstrapped Owner model, multi-role Gmail RBAC, real-time revocation, Firestore/Storage rules, private PIN isolation & permission matrix |
| [docs/OFFLINE_SYNC_DESIGN.md](docs/OFFLINE_SYNC_DESIGN.md) | IndexedDB databases, 6-state sync badge, priority replay order, conflict handling, offline WhatsApp drafts & recovery guide |
| [docs/TEST_REPORT.md](docs/TEST_REPORT.md) | Factual report of lint, build, 89/89 automated tests, live mobile E2E checks & Owner hardware/OAuth verification checklist |
| [docs/KNOWN_ISSUES.md](docs/KNOWN_ISSUES.md) | Known limitations, staged pending Owner-approved Firebase deployments & bundle optimization candidates |
| [CHANGELOG.md](CHANGELOG.md) | Release history and upgrade log |
