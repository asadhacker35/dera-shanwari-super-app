# CI/CD Architecture — Dera Shanwari Super App

## End-to-End Automated Flow

```text
Google AI Studio / Local Editor
            │
            ▼
   Sync / Push to GitHub
(asadhacker35/dera-shanwari-super-app · main)
            │
            ├──► validate-repository.yml
            │      • Root layout & Firebase target check
            │      • Block tracked secrets / google-services.json
            │      • .env.example hygiene check
            │      • ESLint check on firestore.rules
            │
            └──► ci.yml (CI)
                   • Node.js 22 + deterministic npm ci
                   • TypeScript check (npm run lint)
                   • ESLint + unused-imports (npm run lint:eslint)
                   • Automated test suite (npm test)
                   • Production build (npm run build)
                   • Output validation + secret scan in dist/
                   • Upload dist/ + server.js artifact (7 days)
                   │
                   ▼ (ONLY when CI concludes with success on main)
          deploy-firebase.yml
                   • Verify FIREBASE_SERVICE_ACCOUNT & FIREBASE_PROJECT_ID
                   • Deterministic npm ci + production build + secret scan
                   • Deploy Hosting site: dera-shanwari-super-app
                   • Project: gen-lang-client-0720723059
                   • Cleanup temp service-account file (always())
                   │
                   ▼
         Production Website Updated
   (https://dera-shanwari-super-app.web.app)
```

---

## Separate / Optional Targets

| Workflow | Trigger | Target | Notes |
|---|---|---|---|
| `ci.yml` | Push to `main`, PR to `main`, manual | Validation & artifacts | Single gatekeeper before deploy |
| `validate-repository.yml` | Push to `main`, PR to `main`, manual | Structure, secrets, rules lint | Blocks accidental secret commits |
| `deploy-firebase.yml` | `CI` success on `main`, manual (`DEPLOY`) | **Primary:** Firebase Hosting (`dera-shanwari-super-app`) | Never auto-deploys `firestore.rules` |
| `deploy-pages.yml` | Manual, or `CI` success on `main` when `vars.ENABLE_GITHUB_PAGES == 'true'` | **Optional:** GitHub Pages mirror | Disabled by default to prevent two workflows deploying unexpectedly |
| `static.yml` | Manual only (`workflow_dispatch`) | Legacy GitHub Pages workflow | Retained manual-only for compatibility |

---

## Failure-Stop Guarantee

If **any** step in `ci.yml` or `validate-repository.yml` fails:
- `deploy-firebase.yml` does **not** run.
- The last successful Firebase Hosting release stays live.
- Exact failure logs are shown under the GitHub **Actions** tab.
- No workflow modifies or runs destructive Supabase/Firestore migrations.

---

## Backend API Hosting Note

Firebase Hosting serves the static frontend (`dist/`) and SPA rewrites (`/counter`, `/waiter`, `/rider`, `/admin`, `/kitchen`, `/`).  
The always-on Express backend (`server.ts`, built to `server.js`) runs separately on **Cloud Run** or **Render** (`Dockerfile` / `render.yaml`) and is linked via `VITE_API_BASE_URL` build variable (or left empty if served from the same origin).
