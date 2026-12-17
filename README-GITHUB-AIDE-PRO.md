# Dera Shanwari — 5-App AIDE Pro & GitHub Release Guide

## Shared Firebase Backend Configuration (All 5 Apps)
- **Project ID**: `gen-lang-client-0720723059`
- **Firestore Named Database ID**: `ai-studio-android-derashan-98dceec4-93fc-4e01-84ca-3f9b56493693`
- **Firestore Client Flags**: `experimentalForceLongPolling: true`, `ignoreUndefinedProperties: true`
- **Customer Domain**: `https://derashanwariss.cc.cd/`

## Clean AIDE Pro Multi-File Structure
Each of the 5 apps is packaged in a clean, separated multi-file folder structure ready to open directly in **AIDE Pro** or host statically on **GitHub Pages**:

1. `Customerapp/` (`index.html`, `404.html`, `.nojekyll`, `css/styles.css`, `js/customer.js`, `manifest.webmanifest`, `branding/customer/`, `images/`)
2. `Adminapp/` (`index.html`, `404.html`, `.nojekyll`, `css/styles.css`, `js/admin.js`, `manifest.webmanifest`, `branding/admin/`, `images/`)
3. `Counterapp/` (`index.html`, `404.html`, `.nojekyll`, `css/styles.css`, `js/counter.js`, `manifest.webmanifest`, `branding/counter/`, `images/`)
4. `Waiterapp/` (`index.html`, `404.html`, `.nojekyll`, `css/styles.css`, `js/waiter.js`, `manifest.webmanifest`, `branding/waiter/`, `images/`)
5. `Riderapp/` (`index.html`, `404.html`, `.nojekyll`, `css/styles.css`, `js/rider.js`, `manifest.webmanifest`, `branding/rider/`, `images/`)

## Ready-to-Extract AIDE Pro ZIP Packages
Generated inside `aide-pro-zips/`:
- `aide-pro-zips/Customerapp.zip`
- `aide-pro-zips/Adminapp.zip`
- `aide-pro-zips/Counterapp.zip`
- `aide-pro-zips/Waiterapp.zip`
- `aide-pro-zips/Riderapp.zip`
- `aide-pro-zips/Dera-Shanwari-All-5-Apps-AIDE-Pro.zip`

## Re-Building All 5 AIDE Pro Folders & ZIPs
```bash
python3 scripts/package_apps.py
```

## Clean GitHub Repository Setup / Push Commands
```bash
git init
git branch -M main
git add .gitignore .nojekyll README-GITHUB-AIDE-PRO.md Customerapp Adminapp Counterapp Waiterapp Riderapp src public scripts firestore.rules firebase-blueprint.json package.json vite.config.ts tsconfig.json
git commit -m "Release Dera Shanwari 5-app AIDE Pro multi-file ecosystem"
git remote add origin https://github.com/<your-username>/<your-repo>.git
git push -u origin main
```

To host any app on GitHub Pages (e.g. `Customerapp/` for `https://derashanwariss.cc.cd/`), upload the contents of `Customerapp/` (or extract `aide-pro-zips/Customerapp.zip`) to the target repo root alongside `CNAME` (`derashanwariss.cc.cd`).
