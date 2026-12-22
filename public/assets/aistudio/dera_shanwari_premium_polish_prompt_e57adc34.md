# PROMPT 2 — Premium Product Polish + Order Flow Hardening (Dera Shanwari)

You are a principal product designer and senior engineer. Work inside this existing project (React 19 + Vite + Express + Firebase, portals: Customer, Counter, Waiter, Rider, Admin). Do everything below in ONE pass, without asking me questions (list assumptions in the final report).

## GOAL
The Counter, Waiter, Rider and Admin apps must feel like a premium product built by an experienced product team: calm, consistent, fast, and obviously intentional. Nobody should be able to tell the interface was AI-generated. At the same time the order flow (Customer website -> Counter -> Preparing -> Ready -> Delivery / Handover) must be reliable and tamper-proof.

## HARD CONSTRAINTS
- Keep Firestore collections/fields backward compatible; keep RBAC, owner email lock, offline queue, PWA, RawBT printing, dark/light theme, English + Urdu.
- Every action button lives on exactly ONE screen (single owner). If this was not already done: Assign Rider and COD cash receive only in Counter; resolve/cancel exceptions only in Admin; Admin shows read-only status + "Open in Counter" links.
- Do not deploy anything. `npm run lint`, `npm run build` and `DERA_SERVER_IMPORT_ONLY=1 npx tsx --test tests/unit/*.test.ts` must pass at the end.

## PART A — Remove the "AI-generated" look
Rules (apply everywhere in the four staff apps):
1. **Copy:** short, plain, sentence case. Remove jargon and filler: "Command Desk", "Executive Home/Monitoring", "Master Control", "Connected Activity Feed", "How X works" instruction cards, long explanatory paragraphs on login, taglines under titles. Use words staff actually say: Orders, Tables, Delivery, Cash, Menu, Staff, Reports.
2. **No mixed-language buttons.** Remove bracketed double labels like "Delivered (ڈیلیور ہو گیا)". Add one language setting per device (English / Urdu with RTL); show ONE language at a time, proper Urdu typeface (Noto Nastaliq or Noto Naskh) and correct line-height.
3. **Visual restraint:** one brand colour (derive it from the existing logo in `/public/branding`), one neutral scale, and semantic colours only for status (success, warning, danger, info). No gradient icon tiles, no glow/colour shadows, no decorative uppercase letter-spaced micro-labels, no emoji in UI, no random accent colours per screen. Prefer 1px borders over shadows. Use only two corner radii (e.g. 8px controls, 12px cards).
4. **Typography and numbers:** max two font families, a fixed type scale (12/14/16/20/28), tabular numerals for all money and counts, consistent money format `Rs 1,250` everywhere, consistent date/time format (Asia/Karachi).
5. **Icons:** a single icon set (lucide-react), one stroke width, sizes 16/20/24 only.
6. **One design-token file** (colours, spacing 4/8 grid, radii, type, elevation, motion) used by all apps. Replace every hard-coded hex colour in Counter/Waiter/Rider/Admin (e.g. `#f97316`, `#0b0f17`, `#f8fafc`) with tokens. Both themes must pass WCAG AA contrast.
7. **Touch targets:** minimum 44px (48px in Rider and Counter), clear focus states, no tiny text below 12px.

## PART B — Shared component kit (replace ad-hoc markup)
Build/clean a small kit and migrate all four apps to it: Button (primary / secondary / ghost / danger, sizes, loading + disabled states), IconButton, Card, **StatusBadge** (ONE mapping of order/payment/rider status -> label -> colour, used everywhere), SegmentedControl/Tabs, Sheet/Modal, ConfirmDialog (for destructive actions only), Toast, EmptyState (with a helpful next action), Skeleton loaders, ErrorState with retry, DataTable (admin), TextField/Select/Switch with inline validation. Rule: ONE primary button per card or screen; everything secondary is ghost or inside a "..." menu.

## PART C — Role-specific layouts
- **Counter (tablet, landscape):** two panes. Left: order queue grouped New / Preparing / Ready / Delivery with live counts and age timers. Right: selected order detail with items, notes, payment and ONE primary next-step button. "New order" is a persistent button. No more than 4 top-level destinations: Orders, New Order, Tables, Delivery (+ a "More" menu).
- **Waiter (phone):** table-first. Table grid -> menu -> cart -> "Send to kitchen". Large quantity steppers, search, favourites, notes per item, clear table status colours.
- **Rider (phone, one-handed):** current job card with a single large bottom action button that changes label (Picked up -> Delivered). COD amount shown large; "ONLINE PAID — do not collect cash" for paid orders. Call / WhatsApp / Map as compact secondary actions. Home shows only today's jobs and cash in hand.
- **Admin (desktop):** left sidebar with 6 sections (Home, Orders, Menu, Staff, Money, Settings), dense data tables with filters/search/export, mobile bottom bar. Home shows 4 KPI numbers, live order list and alerts only.
- **Login screens (all roles):** logo, app name, one "Sign in with Google" button, one-line error text. Nothing else. Remove the "Use redirect sign-in" button from the default view (auto-fallback for WebView instead).

## PART D — Settings clean-up
`SettingsView` and `CustomerSettingsPanel` are huge. Restructure into short pages: Business, Printing, Notifications, Staff access, Appearance & language, About. Each setting = one-line label + one-line helper + the control. Add search inside settings. **Remove staff-portal sign-in/unlock from the customer app settings**: staff open their own app by its own URL/installed icon. Demo mode and "demo" banners must not exist in production builds.

## PART E — Installable role apps
Create a separate web manifest per role (customer, counter, waiter, rider, admin) with its own name, icon (already in `/public/branding/<role>`), theme colour and `start_url`, so each role installs as its own app. Select the right manifest per route. Keep a single service worker.

## PART F — Order flow hardening (functional)
Current flow is sound: customer writes `orders` + `publicOrderTracking`, Counter listens, stage patches with `orderRevision` and deterministic event IDs. Improve it:
1. **Server-authoritative order creation.** Add an authenticated-or-App-Check protected endpoint (e.g. `POST /api/orders/create` in `server.ts`, Firebase Admin SDK) that: validates items against the live menu/offers, **recomputes totals server-side** (today `totalPkr` is trusted from the client and rules only check 0..5,000,000), enforces delivery fee / minimum order, assigns the order number, and writes `orders` + `publicOrderTracking` atomically. Customer checkout uses it; keep the current direct-write path only as a documented fallback behind a flag. Provide the tightened `firestore.rules` change as a separate file for the owner to deploy later (do not weaken existing rules).
2. **Order numbers:** replace `DS-<last4 of timestamp>-<random>` with a daily sequential, human-friendly number (e.g. `#0142`, resets daily in Asia/Karachi) generated in a Firestore transaction (counter doc). Keep the old `orderNumber` field populated and keep internal document IDs unchanged.
3. **Anti-spam:** the current rules allow unauthenticated order creation. Add Firebase App Check (reCAPTCHA) and/or anonymous auth + per-phone and per-IP rate limiting on the new endpoint, phone number validation, and an admin setting to block a number.
4. **Fewer steps for the kitchen path:** on a New order show ONE button "Start preparing" that performs accept + preparing in a single patch (keep `CONFIRMED` as a legacy state, do not remove it). Add an optional setting "Auto-accept after N seconds" (default off). Then one button "Ready". After Ready: dine-in/takeaway -> "Handed over" (with payment), delivery -> "Assign rider".
5. **Impossible-to-miss new order alert:** repeat sound + full-width banner + vibration + tab-title counter until the order is acknowledged. Add a "Start shift" screen/button that unlocks audio, requests notification permission and requests a screen Wake Lock (browsers block audio until a tap). Keep FCM as fallback and show a visible "Alerts: OK / Sound blocked" indicator.
6. **Single source of truth for status:** keep `status` and `operationalState` but derive all displayed labels/colours/buttons from ONE function; add guards and tests so the two can never disagree; reuse `StatusBadge` everywhere.
7. **Customer tracking page:** friendly 5-step timeline (Received -> Preparing -> Ready -> On the way -> Delivered) with an ETA from `preparationTargetMinutes`, cancel only within the existing window, and a clear message if the restaurant is closed/busy (admin toggle "Pause online orders").
8. **Kitchen device (optional setting):** add a `kitchen` view/role that shows large tickets with only Preparing -> Ready. When enabled in Settings, hide those two buttons in the Counter so each button still has one owner.

## PART G — Quality bar
- No console errors, no layout shift, loading skeletons, offline state banner, optimistic UI with rollback on failure, friendly error messages (no raw Firebase codes).
- Keep each portal lazy-loaded; lazy-load PDF and map code; split `AdminDataContext` subscriptions so each role subscribes only to the collections it needs.
- Add tests: order total recomputation, sequential order number, anti-duplicate submit, Start preparing single-patch transition, StatusBadge mapping, role manifest selection, no hard-coded hex colours in the four staff apps (lint-style test).

## FINAL REPORT (required)
1. Design system summary (tokens, components) and a list of every copy/label you changed or removed.
2. Before/after counts of tabs, buttons and hard-coded colours per app.
3. Files changed/added, and the separate `firestore.rules` proposal.
4. Results of lint, build and tests.
5. Manual owner tasks: deploy rules/indexes/server, App Check keys, real printer test, test 10 real orders end to end, assumptions made.
