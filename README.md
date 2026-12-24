# Dera Shanwari Super App

Unified web platform for **Dera Shanwari** on React 19 + Vite + Express + Firebase:

- **Customer Storefront** (`/`) — Menu, daily offers, cart, checkout, order tracking.
- **Admin Portal** (`/admin` or `/?mode=admin`) — 6 sections (`Home`, `Orders`, `Menu`, `Staff`, `Money`, `Settings`).
- **Counter POS** (`/counter` or `/?mode=counter`) — Order entry, tables, Start preparing / Ready / Assign rider / COD handover, RawBT printing, Start shift alert unlock.
- **Waiter Terminal** (`/waiter` or `/?mode=waiter`) — Table picker, dine-in ordering.
- **Rider Delivery** (`/rider` or `/?mode=rider`) — 2-tap `Picked up` → `Delivered` flow with COD / online-paid banner.
- **Kitchen Display** (`/?mode=kitchen`) — Optional Preparing → Ready board (toggle in Admin → Settings).

## Backend & PWA

- **Firebase Auth** (Google Sign-In, verified Owner email lock)
- **Cloud Firestore** (named database: `ai-studio-android-derashan-98dceec4-93fc-4e01-84ca-3f9b56493693`)
- **Single Service Worker**: `public/sw-notifications.js`
- **Installable Role Manifests**: `public/manifests/{customer,counter,waiter,rider,admin}.webmanifest`

## Setup & Scripts

```bash
npm install
npm run dev      # Express + Vite dev server on port 3000
npm run lint     # TypeScript check (tsc --noEmit)
npm run build    # Production build into dist/
npm start        # Run production server (node server.ts)
```

Run unit tests:

```bash
DERA_SERVER_IMPORT_ONLY=1 npx --yes tsx --test tests/unit/*.test.ts
```

Key documentation:
- `docs/DEPLOYMENT_GUIDE.md`
- `docs/KNOWN_ISSUES.md`
- `docs/PRINTING_RAWBT_SETUP.md`
- `docs/ORDER_STATE_MACHINE.md`
- `docs/ROLE_PERMISSION_MATRIX.md`
- `docs/SECURITY_ARCHITECTURE.md`
