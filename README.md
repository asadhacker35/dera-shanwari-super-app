# Dera Shanwari Super App

Unified web platform for **Dera Shanwari** on React 19 + Vite + Express + Firebase:

- **Customer Storefront** (`/`) — Menu, daily offers, cart, checkout, order tracking.
- **Admin Portal** (`/admin` or `/?mode=admin`) — 6 sections (`Home`, `Orders`, `Menu`, `Staff`, `Money`, `Settings`).
- **Counter POS** (`/counter` or `/?mode=counter`) — Order entry, tables, Start preparing / Ready / Assign rider / COD handover, RawBT printing, Start shift alert unlock.
- **Waiter Terminal** (`/waiter` or `/?mode=waiter`) — Table picker, dine-in ordering.
- **Rider Delivery** (`/rider` or `/?mode=rider`) — 2-tap `Picked up` → `Delivered` flow with COD / online-paid banner.
- **Kitchen Display** (`/?mode=kitchen`) — Optional Preparing → Ready board (toggle in Admin → Settings).

## Backend & PWA

- **Firebase Auth** (Google Sign-In, verified Owner email lock — `gen-lang-client-0720723059`)
- **Cloud Firestore** (named database: `ai-studio-android-derashan-98dceec4-93fc-4e01-84ca-3f9b56493693` — menu, categories, offers, storefront config)
- **Supabase PostgreSQL + Realtime** (`supabase/migrations/0001`–`0008` — operational orders, items, tables, riders, automation, printing, audit logs)
- **Single Service Worker**: `public/sw-notifications.js`
- **Installable Role Manifests**: `public/manifests/{customer,counter,waiter,rider,admin}.webmanifest`

## Setup & Scripts

```bash
npm install
npm run dev          # Express + Vite dev server on port 3000
npm run lint         # TypeScript check (tsc --noEmit)
npm run lint:eslint  # ESLint + unused-imports check
npm run build        # Production build into dist/ (includes 404.html & .nojekyll)
npm start            # Run production server (node server.ts)
```

Run core unit & integration tests:

```bash
DERA_SERVER_IMPORT_ONLY=1 npx tsx --test tests/supabaseOrderFlow.test.ts tests/unit/supabaseMigrationRepairAudit.test.ts tests/unit/aiOrderAutomationUpgrade.test.ts tests/unit/orderFlowHardening.test.ts tests/unit/deletedOrderTombstones.test.ts tests/unit/finalSecurityAudit.test.ts tests/unit/portalAiChatBot.test.ts tests/integration/productionRepair.test.ts
```

## GitHub Pages + Custom Domain Setup

1. Upload or push all root files (keeping `src/`, `server/`, `public/`, `supabase/`, `docs/`, `tests/`, `.github/`) directly to your repository root on `main`.
2. In GitHub **Settings → Pages**, set **Source** to **GitHub Actions** (`.github/workflows/static.yml`).
3. In GitHub **Settings → Secrets and variables → Actions → Variables**, add:
   - `CUSTOM_DOMAIN` — optional custom domain (generates `dist/CNAME`)
   - `VITE_API_BASE_URL` — deployed Express/Cloud Run backend URL for AI chat & push APIs
   - Optional: `VITE_FIREBASE_VAPID_KEY`, `VITE_GOOGLE_MAPS_API_KEY`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`
4. Add your custom domain to Firebase **Authentication → Settings → Authorized domains** and to your backend `CORS_ORIGINS`.

Key documentation:
- `supabase/README.md`
- `docs/MIGRATION_RECONCILIATION_REPORT.md`
- `docs/DATABASE_SCHEMA_REPORT.md`
- `docs/RLS_SECURITY_AUDIT_REPORT.md`
- `docs/RPC_COMPATIBILITY_REPORT.md`
- `docs/FIREBASE_SUPABASE_INTEGRATION_REPORT.md`
- `docs/ORDER_LIFECYCLE_TEST_REPORT.md`
- `docs/ROLLBACK_AND_RECOVERY.md`
- `docs/DEPLOYMENT_GUIDE.md`
- `docs/KNOWN_ISSUES.md`
- `docs/PRINTING_RAWBT_SETUP.md`
- `docs/ORDER_STATE_MACHINE.md`
- `docs/ROLE_PERMISSION_MATRIX.md`
- `docs/SECURITY_ARCHITECTURE.md`
