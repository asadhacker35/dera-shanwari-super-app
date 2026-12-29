# GitHub Secrets & Environment Variables Setup

Never commit `.env`, `.env.local`, Firebase service-account JSON files, Supabase secret/service-role keys, or Android `google-services.json` files to GitHub.

---

## 1. Required GitHub Actions Secrets (for Firebase Hosting Deploy)

Navigate to:  
**GitHub Repository → Settings → Secrets and variables → Actions → Secrets → New repository secret**

| Secret Name | Required | Value |
|---|---|---|
| `FIREBASE_SERVICE_ACCOUNT` | **Yes** (for `deploy-firebase.yml`) | Full minified JSON contents of a Firebase Admin / GCP service account key with **Firebase Hosting Admin** permission on project `gen-lang-client-0720723059`. |
| `FIREBASE_PROJECT_ID` | **Yes** (for `deploy-firebase.yml`) | `gen-lang-client-0720723059` |

### How to Create the Least-Privilege Service Account Key

1. Open [Google Cloud Console → IAM & Admin → Service Accounts](https://console.cloud.google.com/iam-admin/serviceaccounts?project=gen-lang-client-0720723059).
2. Create a dedicated service account (e.g., `github-hosting-deploy`) and grant **Firebase Hosting Admin** (`roles/firebasehosting.admin`).
3. Create a JSON key, copy its contents into `FIREBASE_SERVICE_ACCOUNT` in GitHub Secrets, and delete the local downloaded copy immediately.

If either secret is missing, `deploy-firebase.yml` fails explicitly with a clear configuration message and never claims deployment succeeded.

---

## 2. Optional GitHub Actions Variables (Non-Secret Frontend Build Config)

Navigate to:  
**GitHub Repository → Settings → Secrets and variables → Actions → Variables → New repository variable**

| Variable Name | Purpose | Example |
|---|---|---|
| `VITE_API_BASE_URL` | Base URL of Express backend (Cloud Run / Render). Leave empty for same-origin hosting. | `https://api.derashanwari.com` |
| `VITE_SUPABASE_URL` | Supabase project URL (public identifier) | `https://<ref>.supabase.co` |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | Supabase publishable/anon key (safe for browser with RLS) | `sb_publishable_...` |
| `VITE_FIREBASE_VAPID_KEY` | FCM Web Push public VAPID key | `<public-key>` |
| `VITE_GOOGLE_MAPS_API_KEY` | HTTP-referrer-restricted Google Maps browser key | `<restricted-key>` |
| `ENABLE_GITHUB_PAGES` | Set to `true` **only** if you want automatic GitHub Pages deploys alongside Firebase Hosting | `false` (default) |
| `CUSTOM_DOMAIN` | Optional custom domain for GitHub Pages `CNAME` generation | `derashanwari.com` |

---

## 3. Backend Server Environment Variables (Cloud Run / Render — NOT GitHub Frontend)

Configure these directly on your backend server host (never prefix with `VITE_`):

- `NODE_ENV=production`
- `PORT=3000`
- `FIREBASE_PROJECT_ID=gen-lang-client-0720723059`
- `FIREBASE_SERVICE_ACCOUNT_JSON` (full single-line JSON string)
- `SUPABASE_SECRET_KEY` (backend-only service/secret key)
- `APP_URL` (public frontend URL)
- `CORS_ORIGINS` (comma-separated allowed origins, e.g., `https://dera-shanwari-super-app.web.app,https://dera-shanwari-super-app.firebaseapp.com`)
- `GEMINI_API_KEY` (optional, for server-side Admin AI agent)
- `REQUIRE_APP_CHECK=false` (set `true` only after configuring App Check)

---

## 4. Credential Rotation

If a private key or secret is ever accidentally exposed:
1. Revoke/delete the compromised key in GCP/Firebase/Supabase immediately.
2. Generate a replacement key.
3. Update the secret in GitHub Actions Secrets and/or Cloud Run / Render.
4. Re-run `deploy-firebase.yml` via manual dispatch.
