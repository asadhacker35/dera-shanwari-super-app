# MASTER PROMPT — Dera Shanwari Super App: Production Hardening + Simplification

You are a senior full-stack engineer working inside this existing project (React 19 + Vite + Express + Firebase Firestore, five portals: Customer, Admin, Counter POS, Waiter, Rider). Do ALL of the work below in ONE pass, then report. Do not ask me questions; where something is ambiguous, pick the simplest option and list your assumption in the final report.

## GOAL
Make this a 100% production-ready, very easy restaurant management system. Owner's rules:
1. Counter app and Admin app must be simple, with few buttons.
2. Easy rider assignment and easy delivery with Cash On Delivery (COD) handover.
3. **Every action button must exist in exactly ONE screen.** No action may be duplicated on another screen. Other screens may only DISPLAY the data and, if needed, link ("Open in Counter") to the owning screen.
4. All existing functions must keep working.

## HARD CONSTRAINTS (do not break)
- Keep the Firestore data model backward compatible. Do not rename or delete existing collections or fields. Do not delete any data.
- Keep owner email lock, role-based access (RBAC) and `firestore.rules` security behaviour. If you must change rules (e.g. new fields a rider writes), change them minimally, keep `/firestore.rules` and any copy byte-identical, and update the security tests.
- Keep English + Urdu labels, dark/light theme, offline queue, PWA, RawBT printing.
- Do NOT deploy anything and do NOT change Firebase project IDs or secrets.
- All 84 existing unit tests must still pass (or be updated only where a button was intentionally moved). `npm run lint`, `npm run build` and `DERA_SERVER_IMPORT_ONLY=1 npx tsx --test tests/unit/*.test.ts` must pass at the end.

## STEP 1 — Fix CI / lint (blocker)
`npm run lint` fails because `tsconfig.json` lists `"vite-plugin-pwa/client"` in `types`, but the package is not in `package.json` and `vite.config.ts` does not use it. Remove that entry from `types` (or add the dependency only if it is truly used). The GitHub workflow runs lint before deploy, so this must be green.

## STEP 2 — Single-owner button map (the core task)
First, scan all components and produce a table of every action button (assign rider, receive COD cash, mark ready, cancel, bump/incomplete, reprint, release table, accept order, etc.) and which screens contain it. Then enforce this ownership:

| Action | Owner screen (only place with the button) |
|---|---|
| Take / edit / send order to kitchen | Counter |
| Accept → Preparing → Ready | Counter (Active Orders) |
| Assign / reassign rider | Counter (Delivery) |
| Receive COD cash from rider (exact / shortage) | Counter (Delivery) |
| Complete dine-in / takeaway + take payment | Counter |
| Table open / transfer / release | Counter (Tables) |
| Bump / Incomplete | Counter |
| Resolve bumped order (reopen / cancel / refund) | Admin → Orders |
| Cancel order (after kitchen start) with reason | Admin → Orders |
| Menu / prices / categories / offers | Admin → Menu |
| Staff, waiters, riders, attendance, access (Gmail roles) | Admin → Staff |
| Reports, finance, expenses, khata | Admin → Money |
| Delivery status steps | Rider |
| Add items to a table order | Waiter |

Known duplicates to remove (verify and find any others yourself):
- `assignRiderToOrder` is triggered from CounterApp (3 places), KdsAndPrintView, and AiAgentView → keep ONE "Assign Rider" in Counter; in KDS/Admin/AI show rider name + status as read-only text only.
- COD cash confirm / handover appears in CounterApp, OrdersView, StaffAndRidersView (and settings/staff-access text) → keep only Counter's handover; Admin shows COD pending/discrepancy as read-only with an "Open in Counter" link.
- Any "Print / Reprint", "Mark Ready", "Cancel" buttons repeated between Counter, KDS, Orders, Dashboard, Operations Monitor → keep one owner each per the table.
Extract shared logic into one hook/function per action so the rest of the code cannot render a second button by accident.

## STEP 3 — Counter app simplification
- Top-level navigation: only **New Order · Active Orders · Delivery · Tables** (+ one "More" menu for printer, shift/cash close, settings).
- New Order screen: menu grid, cart, and just two primary buttons: **Send to Kitchen** and **Pay & Complete** (plus Hold). Move secondary controls into the cart's "…" menu.
- Active Orders: group by status (New / Preparing / Ready). Each card shows ONE primary next-step button (e.g. Accept → Start → Ready → Done) and a small "…" for rare actions (bump, print, cancel).
- Delivery tab: list delivery orders. Ready orders show one **Assign Rider** button; the picker pre-selects the best rider (available, fewest active jobs) so it takes ONE tap ("Assign to Ali ✓"), with a "Choose another" option. Add an optional "Auto-assign when order is Ready" toggle (default OFF).
- COD handover: one **Receive Cash** button per delivered-COD order, amount prefilled with the order total, ONE confirm tap if exact; if different, ask the actual amount + short note and flag discrepancy to Admin (keep existing state-machine behaviour).
- Reduce on-screen clickable elements substantially (target: at least 40% fewer `onClick` targets in CounterApp), no feature loss.

## STEP 4 — Rider app: 2-tap delivery
Replace the 4 status buttons (Arrived at Restaurant, Picked Up, Arrived at Customer, Delivered) with a single big primary button that changes label:
1. **Order utha liya (Picked up)** → status out_for_delivery
2. **Delivered ✓** → for COD show the amount large ("Cash lena hai: Rs X"); one tap marks delivered and COD as collected; for online-paid show "ONLINE PAID — cash na lein".
Keep optional small links: Call customer, WhatsApp, Open map, Report problem (failed delivery with reason, SOS). Keep GPS sharing and offline status queue. Keep the rider's allowed Firestore fields compatible with the existing rules (`status, riderAcceptedAt, dispatchedAt, deliveredAt, riderFailureReason, codCollectedPkr, updatedAt`); map the removed intermediate steps so existing admin/customer tracking still works (do not break `arrived_*` consumers: either keep them optional/auto-derived or update all readers).
Rider home shows only: today's deliveries, cash in hand (COD to hand over), and the current job.

## STEP 5 — Admin app: consolidate to 6 sections
Replace the 5 groups / ~24 tabs with 6 top-level sections (sidebar on desktop, bottom bar on mobile). Keep every existing view as a sub-tab or section inside them, do not delete features:
1. **Home** — dashboard KPIs, live operations (merge Operations Monitor here, read-only), alerts.
2. **Orders** — all orders inspector, bumped/incomplete resolution, WhatsApp orders, customers, KDS/print logs (read-only history).
3. **Menu** — menu, categories, daily offers, inventory.
4. **Staff** — staff & attendance, waiters approval, riders (status + COD pending, read-only cash), staff access control (Gmail roles).
5. **Money** — finance & cash, reports & profit, 4-dept sales, daily reports.
6. **Settings** — business settings, printer, notifications, backend health, AI manager.
Keep deep links (`/?mode=admin`, existing `AdminTab` ids) working via a mapping so nothing else breaks. Remove the Admin "pos" duplication of Counter functions.

## STEP 6 — Design consistency
- Replace hard-coded colors (e.g. `#f97316`, `#0b0f17`, `#f8fafc`) in CounterApp/WaiterApp/RiderApp with the existing design tokens (`--ds-*`) so dark/light theme is consistent.
- Use consistent button hierarchy everywhere: ONE primary action per card/screen, secondary actions as text/ghost, destructive actions behind a confirm. Minimum 44px touch targets, readable text, no more than ~3 visible buttons per order card.

## STEP 7 — Production cleanup
- Demo mode (`src/components/demo/*`, `demoStore`) must NOT be reachable in production builds: gate it behind `import.meta.env.DEV` or an explicit `VITE_ENABLE_DEMO=true`, and make sure it is tree-shaken out otherwise.
- Server (`server.ts`): confirm every `/api/*` route that changes state or sends notifications requires `verifyFirebaseIdToken` (check `/api/push/notify-new-order` and `/api/push/unregister`); if unauthenticated, add auth or strict validation + rate limiting. Keep `/health`.
- Deployment: Firebase Hosting serves only static `dist`, but push notifications, print TCP bridge, AI and staff-resolve need the Express server. Update `docs/DEPLOYMENT_GUIDE.md` with a clear, simple setup: Hosting for the PWA + Express server on Cloud Run (or any Node host) and how `VITE_*`/`APP_URL`/`CORS_ORIGINS` connect them. Do not claim anything is deployed.
- `docs/KNOWN_ISSUES.md` and README reference folders/files that do not exist in this repo (`functions/`, `counter-app/`, `waiter-app/`, `rider-android/`, `docs/PRINTING_RAWBT_SETUP.md`). Either create the missing doc (`PRINTING_RAWBT_SETUP.md`, short and practical) or correct the references. Keep the "rules not yet deployed" warning accurate.
- Split the very large components where it is low-risk (CustomerApp ~5.3k lines, CounterApp ~3.4k, WaiterApp ~2.9k, RiderApp ~2.4k) by extracting clearly separable panels/hooks. Do not rewrite working logic.

## STEP 8 — Tests
Add/adjust tests so they protect the new behaviour:
- A test that scans components and fails if an action (e.g. `assignRiderToOrder`, COD confirm) is invoked from more than its owner screen.
- Rider 2-tap flow: picked-up → delivered with COD amount, online-paid shows no cash.
- COD handover: exact match completes the order; shortage creates discrepancy and admin alert.
- Admin route mapping: every old `AdminTab` id still resolves to a section.
- Firestore rules tests still pass for rider/counter/waiter/customer permissions.

## FINAL REPORT (required, short and clear)
1. Before/after button map table (action → old screens → new single owner).
2. Count of tabs/buttons before vs after for Counter, Rider, Admin.
3. List of files changed/added.
4. Results of `npm run lint`, `npm run build`, and the unit tests.
5. Remaining manual owner tasks (deploy rules/indexes, deploy server, real printer test, Firestore emulator E2E test) and any assumptions you made.
