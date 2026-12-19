# Dera Shanwari — Independent Multi-App Project

This `Dera-Shanwari/` workspace contains **five completely independent, zero-build HTML/CSS/ES-Module JavaScript applications** built for manual editing in **AIDE Pro**, clean GitHub management, and independent Firebase Hosting deployments.

The original React/Vite production application in the repository root has been **preserved untouched** (plus backed up to `backups/original-project-backup-20261219.tar.gz`) so your existing live site and AI Studio preview remain completely safe until you decide to cut over.

## Directory Structure

```text
Dera-Shanwari/
├── customer/       # Online Ordering, Menu, Cart, GPS Checkout, QR Dine-In, Order Tracking
├── admin/          # Master Super Admin ERP (Locked to derashanwariresturantfastfood@gmail.com)
├── counter/        # Counter POS, Strict Dine-In Tables, Orders Queue, RawBT KOT/Bill, Riders & COD
├── waiter/         # Waiter Dine-In Table Ordering, Add-Ons, Offline Queue, KOT Preview
├── rider/          # Delivery Rider Dispatch, Privacy Gate, Maps Link, GPS & COD Handover
├── firebase/       # firestore.rules, firestore.indexes.json, storage.rules, firebase.json, .firebaserc
├── documentation/  # README, Firebase Setup, Security Report, Deployment Guide
├── .env.example    # Environment variable template (no secrets)
└── .gitignore      # Excludes .env, service accounts, keys, backups, and archives
```

Each app directory contains:
- `index.html` — clean entry HTML
- `css/` — `style.css`, `components.css`, `responsive.css`
- `js/` — `firebase.js`, `auth.js`, feature modules, `app.js`
- `assets/` — brand logos and app icons
- `firebase.json` — standalone Hosting configuration

## Editing in AIDE Pro

Because these apps use native browser ES Modules and Firebase JS SDK `11.4.0` from Google CDN, **no Node.js build step, Webpack, or Vite compilation is required** to edit or deploy them. You can edit any HTML, CSS, or JS file directly in AIDE Pro and upload to GitHub or Firebase Hosting immediately.

## Feature Scope Note

These five standalone apps provide clean, production-rule-compliant core operational workflows matching your live Firestore schema (`gen-lang-client-0720723059`). Specialized React-only tools from the root workspace (such as the AI Agent Hub, OCR receipt scanner, deep Khata charting, and Capacitor native Java bridges) remain intact inside the preserved root React/Vite project.
