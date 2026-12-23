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

## Final UI polish pass
- **Files touched**:
  - `src/components/CounterApp.tsx` (replaced residual orange/teal brand utilities with `--ds-*` tokens, widened `⋯ More` menu with `min-h-[44px]` tap targets, `whitespace-nowrap` on price/payment chips, friendly missing-order handling on table settle)
  - `src/components/WaiterApp.tsx` (replaced all 72 residual `teal-`/`cyan-` primary and accent utilities with `--ds-*` tokens to match Counter/Admin visual language; kept emerald/amber/rose strictly for status; `whitespace-nowrap` on price labels)
  - `src/components/CustomerApp.tsx` (shortened hero to 1-line meta row with truncate, 1-line `Karahi & BBQ` headline, 1-line `GPS · COD / EasyPaisa / JazzCash` subline)
  - `src/components/SettingsView.tsx` (collapsed advanced Local Thermal Print Bridge URL, optional delete PIN, and Web Serial / Print Bridge box into default-collapsed `<details>` disclosures)
  - `src/components/PrinterSetupPanel.tsx` (ultra-short arrow checklist cards for Bluetooth, USB OTG, and Wi-Fi Thermal; explicit `sent_to_rawbt` / `failed` Test Print toast + actionable line)
  - `src/lib/rawbtPrint.ts` (server TCP `wifi_lan_tcp` failures now append `Try RawBT Wi-Fi mode on the Counter phone.`)
  - `src/components/CounterTablesPanel.tsx` & `src/context/AdminDataContext.tsx` (idempotent table clear with friendly info toast when linked order doc is already missing during free/force-free/settle — no raw `[validation:OP_FAILED]` crash text)
  - `docs/PRINTING_RAWBT_SETUP.md` (synced with final `PrinterSetupPanel` 3 RawBT transports + optional server TCP)
- **Hardware reminder**: Owner should confirm a **Wi-Fi thermal test print** on the real LAN IP (`port 9100`) once before peak service. **Bluetooth via RawBT** remains the preferred production path on Android.
- **Note**: `RiderApp.tsx` retains its intentional dark neon glassy styling requested earlier (zero `teal-`/`bg-orange-` residuals). `KitchenDisplayView.tsx` has zero `teal-`/`bg-orange-` residuals. `firestore.rules` remains untouched and undeployed.

