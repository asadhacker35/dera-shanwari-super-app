# Dera Shanwari Operations — System Architecture

## Overview
The Dera Shanwari Operations System unifies five role-separated surfaces over a single existing Firebase project and Firestore database without duplicating or breaking the live Customer Website or Admin ERP:

| Surface | Entry / Mode | Primary Responsibility | Strict Exclusions |
|---|---|---|---|
| **Counter App (Android / Mobile-First)** | `?mode=counter`, `/counter`, `VITE_APP_MODE=counter`, `/counter-app/` (Capacitor Android) | Fast Dine-In / Takeaway / Delivery POS, Active Order Board, Dining Table Status & PIN-gated Release, COD Rider Cash Handover, RawBT 58mm/80mm Printing, BUMP / INCOMPLETE escalation | Zero accounting, sales totals, revenue charts, expenses, salary, completed-order history/search, or order deletion |
| **Waiter App (Android / Mobile)** | `?mode=waiter`, `VITE_APP_MODE=waiter`, `/waiter-app/` (Capacitor Android) | Dine-In table order taking & add-ons, atomic table occupancy locking, RawBT KOT printing, sync-status visibility | Cannot free tables, cannot mark orders completed/cancelled, no history/accounting |
| **Rider App (Android / Mobile)** | `?mode=rider`, `VITE_APP_MODE=rider`, `/rider-android/` (Native Android) + Web `RiderApp.tsx` | Delivery acceptance, pickup, delivery completion, online-paid vs COD awareness, live GPS tracking, SOS | Customer phone/address/GPS/Call/WhatsApp hidden until rider accepts assignment; cannot alter totals or confirm counter handover |
| **Admin Website (Oversight & ERP)** | Default root (`/`), `AdminLayout.tsx` | Full operations oversight, BUMP/INCOMPLETE resolution, print event & unprinted order monitoring, honest Rider GPS freshness (`LIVE` <=2m / `STALE` >2m / `OFFLINE`), COD shortage alerts, device sync monitor, full accounting & reporting | Owner / Full Admin access only |
| **Customer Website** | `?mode=customer` (`CustomerApp.tsx`) | Live menu browsing, QR Dine-In / Takeaway / Delivery ordering, real-time order tracking | Unchanged; 100% backward-compatible |

## Shared Firebase Backend (Preserved Unchanged)
- **Firebase Project ID**: `gen-lang-client-0720723059`
- **Firestore Database ID**: `ai-studio-android-derashan-98dceec4-93fc-4e01-84ca-3f9b56493693`
- **Local Cache**: `memoryLocalCache()` in `src/firebase.ts` (prevents IndexedDB assertion crashes across multiple browser/WebView contexts).

## Shared Core Modules
- `src/types.ts` — Shared TypeScript contract (`counter` role, `counter_app` channel, `OperationalOrderState`, `PaymentLifecycleState`, `IncompleteReason`, `DeviceSyncRecord`).
- `src/lib/orderStateMachine.ts` — Deterministic transitions, Counter active board visibility predicate, COD reconciliation evaluator, Rider PII privacy gate, role capability assertions, and 2-minute GPS freshness SLA.
- `src/lib/rawbtPrint.ts` — Multi-transport thermal print engine (Capacitor `RawBtPrint` plugin -> `rawbt:base64,...` URI -> Web Serial -> Local PC Bridge -> Browser print), ESC/POS 58mm/80mm generator, KOT PII scrubber, and duplicate-print prevention.
- `src/lib/offlineOutbox.ts` — Durable IndexedDB/localStorage outbox with exponential backoff and idempotent order IDs.
