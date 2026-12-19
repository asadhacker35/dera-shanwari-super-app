# Deployment Guide — Independent Firebase Hosting

All five apps inside `Dera-Shanwari/` are pure static HTML/CSS/ES-Module sites with **zero build step**.

## Option A: Deploy Each App Independently (Recommended)

1. Install Firebase CLI (once):
   ```bash
   npm install -g firebase-tools
   firebase login
   ```
2. Navigate into a single app folder (for example `Dera-Shanwari/customer/`):
   ```bash
   cd Dera-Shanwari/customer
   firebase use gen-lang-client-0720723059
   firebase deploy --only hosting
   ```
3. Repeat for `admin/`, `counter/`, `waiter/`, and `rider/` once you create separate Hosting sites in Firebase Console → Hosting → Add another site.

## Option B: Multi-Target Deploy From `Dera-Shanwari/firebase/`

1. Create 5 Hosting sites in Firebase Console (e.g. `ds-customer`, `ds-admin`, `ds-counter`, `ds-waiter`, `ds-rider`). Do **not** overwrite `gen-lang-client-0720723059-d0609` until you have tested every new site.
2. Bind targets inside `Dera-Shanwari/firebase/`:
   ```bash
   cd Dera-Shanwari/firebase
   firebase target:apply hosting customer ds-customer
   firebase target:apply hosting admin ds-admin
   firebase target:apply hosting counter ds-counter
   firebase target:apply hosting waiter ds-waiter
   firebase target:apply hosting rider ds-rider
   ```
3. Deploy Firestore rules, indexes, and Storage rules:
   ```bash
   firebase deploy --only firestore:rules,firestore:indexes,storage
   ```
4. Deploy one or all Hosting sites:
   ```bash
   firebase deploy --only hosting:customer
   firebase deploy --only hosting
   ```

## Uploading to GitHub

Commit the `Dera-Shanwari/` folder cleanly — `.gitignore` automatically blocks `.env`, service account keys, `backups/`, `release/`, and `*.zip` archives from being committed.

## Local Preview (No Build Required)

Serve any app directory over HTTP (required for ES modules):
```bash
cd Dera-Shanwari/customer
python3 -m http.server 8080
```
Open `http://localhost:8080` in your browser.
