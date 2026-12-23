# Upgrade Notes — Dera Shanwari Super App

## Stability & Reliability Fixes
- **Google Maps Crash Recovery**: Added a dedicated local `MapErrorBoundary` inside `LiveDeliveryMap.tsx` and guarded `<AdvancedMarker>` rendering in `LiveDeliveryMapCanvas.tsx` until `google.maps.marker.AdvancedMarkerElement` is initialized. If `VITE_GOOGLE_MAPS_API_KEY` triggers `InvalidKeyMapError` or fails to load, the map gracefully falls back to direct Google Maps links without crashing the app. Removed duplicate `Open in Maps` link in fallback mode.
- **Portal Persistence Across Reloads**: `src/App.tsx` now restores `readLastUsedPortal()` on reopen/reload when no explicit `?mode=` or customer QR `?tableId=` parameter is present, so Counter, Admin, Waiter, Rider, and Kitchen stay locked to their portal on custom domains (`derashanwariss.cc.cd`). Switching back to Customer explicitly resets the saved portal.
- **Order Status & Modal Polish**: Prevented `Rs 2,650` price wrapping (`whitespace-nowrap`), cleaned payment badges (`COD · UNPAID` instead of `UNPAID · NOT REQUIRED`), and hardened `shouldPromoteOrderToPreparingOnKitchenPrint` so KOT reprints can never downgrade `ready`/`dispatched`/`completed` orders back to `preparing`.
- **Login Screen Simplification**: Kept one primary "Sign in with Google" button on Admin login and collapsed domain/redirect/local-preview help under "Need help signing in?".

## Counter Header & RawBT-First Printing
- **Shared `PrinterSetupPanel`** (`src/components/PrinterSetupPanel.tsx`): Reachable in ≤2 taps from Counter (**⋯ More → Printer & Profile**) and Waiter (**Printer** icon).
  - Print channel selector: **RawBT** (recommended default), **Wi-Fi LAN** (`POST /api/print/tcp`), **Browser** (fallback only).
  - Paper width strictly **`58mm`** or **`80mm`**.
  - 3-card RawBT setup checklist (**Bluetooth**, **USB OTG**, **Wi-Fi thermal** IP + port `9100`).
  - Saved LAN IP + port fields and honest **Test Print** feedback (`sent_to_rawbt` — check paper on printer).
- **Decluttered Counter Header**: Primary visible actions are **Tables**, **Orders**, and **⋯ More** (with amber indicator when shift audio is locked or offline queue is non-empty). Escape key and click-outside close the menu. Removed duplicate Orders button next to search and styled channel switcher as a clean segmented control.

## AI Recipe / BOM Inventory & Daily Stock PDF
- **Pure Recipe & Stock Engine** (`src/lib/inventoryRecipeEngine.ts`): Supports per-menu-item ingredient recipes (stored persistently in Firestore via `restaurantSettings/menuRecipes`), automatic idempotent ingredient deduction per order (never double-deducts), morning stock-in logging, and evening **Daily Stock & Consumption PDF Report** generation.
- **Strict Role-Based Data Separation**: Money/financial records (PKR totals, costs, profits, expenses) remain strictly Admin Owner-only. Waiter and Counter staff see item sales **quantities only** (no money amounts).
