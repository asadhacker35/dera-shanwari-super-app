# Dera Shanwari Super App — GitHub Readiness Audit Report

**Audit Date:** 2026-12-28  
**Target Repository:** `https://github.com/asadhacker35/dera-shanwari-super-app`  
**Default Branch:** `main`  
**Firebase Project ID:** `gen-lang-client-0720723059`  
**Named Firestore Database:** `ai-studio-android-derashan-98dceec4-93fc-4e01-84ca-3f9b56493693`  
**Firebase Hosting Site:** `dera-shanwari-super-app`

---

## 1. Repository Root & Runtime Findings

- **Project Root:** Workspace root (`/app/applet`) directly contains `package.json`, `package-lock.json`, `tsconfig.json`, `vite.config.ts`, `firebase.json`, `.firebaserc`, `firestore.rules`, `firestore.indexes.json`, `index.html`, `src/`, `server/`, `server.ts`, `public/`, `supabase/`, `tests/`, `docs/`, and the four native Android subprojects (`Dera-Shanwari-Admin`, `Dera-Shanwari-Counter`, `Dera-Shanwari-Waiter`, `Dera-Shanwari-Rider`).
- **Node.js / npm:** `v22.24.0` / `10.9.9` (aligned with GitHub Actions `node-version: "22"` and `esbuild --target=node22`).
- **Git Status Inside Container:** Not initialized as a `.git` repository (`fatal: not a git repository`). No direct push to GitHub or remote commit could be executed from this workspace; GitHub synchronization must be performed through Google AI Studio's GitHub panel or a local git clone of `asadhacker35/dera-shanwari-super-app`.

---

## 2. All Six Web Application Areas Verified

| Area | Route / Mode | Primary Module | Status |
|---|---|---|---|
| Customer Web App | `/` (`?mode=customer`) | `src/components/CustomerApp.tsx` | Preserved |
| Admin Portal | `/admin` (`?mode=admin`) | `src/components/AdminPortalShell.tsx` | Preserved |
| Counter POS | `/counter` (`?mode=counter`) | `src/components/CounterApp.tsx` | Preserved |
| Waiter Terminal | `/waiter` (`?mode=waiter`) | `src/components/WaiterApp.tsx` | Preserved + ESLint/token repairs |
| Rider Delivery | `/rider` (`?mode=rider`) | `src/components/RiderApp.tsx` | Preserved + financial isolation fix |
| Kitchen Display | `/kitchen` (`?mode=kitchen`) | `src/components/KitchenDisplayView.tsx` | Preserved |

Backend & Database integrations preserved:
- **Express Server:** `server.ts` + `server/` (`onlineAutomationEngine.ts`, `orderTransitionAuth.ts`, `pushNotifications.ts`, `staffAccessAuth.ts`, `supabaseAdmin.ts`, `supabaseOrdersRouter.ts`)
- **Firebase:** Auth + Named Firestore DB (`ai-studio-android-derashan-98dceec4-93fc-4e01-84ca-3f9b56493693`) + Storage + FCM
- **Supabase:** `supabase/migrations/0001`–`0008` preserved untouched

---

## 3. Issues Found & Resolved During Audit

| # | Area | Finding | Resolution |
|---|---|---|---|
| 1 | ESLint (`src/context/AdminDataContext.tsx:49`) | Unused import `compareDateAsc` (`unused-imports/no-unused-imports`) | Removed unused import. |
| 2 | ESLint (`src/components/WaiterApp.tsx:226-227`) | Unused variables `lastSyncError` and `syncHealthState` (`unused-imports/no-unused-vars`) | Removed unused destructured bindings. |
| 3 | Design Tokens (`src/components/WaiterApp.tsx`) | 15 hard-coded hex colors (`#f4f7fc`, `#45e8ac`, `#0b1d45`, `#10285c`, `#081737`) failed the `prompt4RulesAndTokens` ratchet (max allowed: 0) | Replaced all 15 literals with `--cpos-*` CSS variables. |
| 4 | Role Isolation (`src/components/RiderApp.tsx:491, 1779, 1951`) | References to `totalPkr` in `flushRiderOutbox` and two offline outbox payloads tripped `masterAiAutomation` Rider financial-isolation test | Removed all `totalPkr` references from `RiderApp.tsx`; server remains authoritative for order totals and online-paid vs COD state. |
| 5 | UI Contract (`src/components/WaiterApp.tsx:2673`) | Button label changed from `Transfer Table` to `Transfer`, failing `tableTransfer.test.ts` | Restored explicit `Transfer Table` label. |
| 6 | Security Hygiene (`public/assets/aistudio/`) | Unreferenced uploaded files (`google-services__1__8ecf9de4.json` and screenshot) lived inside `public/` (which Vite copies into `dist/`) | Deleted `public/assets/aistudio/` and added a build-time safeguard in `vite.config.ts` to strip `dist/assets/aistudio` if ever recreated. |
| 7 | CI/CD Workflows (`.github/workflows/`) | Only `static.yml` existed (GitHub Pages deploy only; no dedicated CI, Firebase Hosting, or repo-validation workflows) | Added `ci.yml`, `deploy-firebase.yml`, `deploy-pages.yml` (opt-in via `ENABLE_GITHUB_PAGES=true`), and `validate-repository.yml`; kept `static.yml` manual-only to avoid collisions. |
| 8 | Governance Templates (`.github/`) | Missing issue and pull request templates | Added `.github/ISSUE_TEMPLATE/bug_report.md`, `.github/ISSUE_TEMPLATE/feature_request.md`, and `.github/PULL_REQUEST_TEMPLATE.md`. |
| 9 | Package Scripts (`package.json`) | No dedicated script for Firestore rules ESLint check | Added `"lint:rules": "eslint firestore.rules"` while preserving all existing scripts. |

---

## 4. Final Verification Results

| Check | Result |
|---|---|
| TypeScript (`tsc --noEmit`) | **0 errors** |
| ESLint (`npm run lint:eslint`) | **0 errors**, 27 pre-existing `react-hooks/exhaustive-deps` warnings |
| Firestore Rules ESLint (`npm run lint:rules`) | **0 errors** |
| Full Test Suite (after `buildPortalGithubZips.mjs`) | **394 / 394 passed** (`13` suites, `0` failed, `0` skipped) |
| Production Build (`npm run build`) | **Succeeded** (`dist/index.html`, `dist/sw-notifications.js`, `dist/version.json`, `dist/assets/`, `server.js`; `dist/assets/aistudio/` absent) |
| `dist/` Secret Scan | **Clean** (no private keys, service accounts, or server tokens found) |
| Workflow Structure Check (`.github/workflows/*.yml`) | **5/5 valid structure** (no tabs, valid `name`/`on`/`jobs` roots) |

---

## 5. Warnings & Follow-Up Items

1. **ESLint Warnings (27 `react-hooks/exhaustive-deps`):** Non-blocking warnings remain across legacy components (`AdminLayout.tsx`, `CounterApp.tsx`, `CustomerApp.tsx`, `DashboardView.tsx`, `PortalAiChatBot.tsx`, `PortalSyncHistoryModal.tsx`, `RiderApp.tsx`, `WaiterApp.tsx`, `AdminDataContext.tsx`). They were intentionally NOT suppressed or hastily rewritten to avoid altering working production state machines and timers.
2. **Dependency Audit (`npm audit --omit=dev --audit-level=high`):**
   - **0 high / 0 critical** production vulnerabilities.
   - **4 moderate** advisories inside dev-tooling chain `drizzle-kit` → `@esbuild-kit/esm-loader` → `@esbuild-kit/core-utils` → `esbuild <=0.24.2` (GHSA-67mh-4wv8-2f99, dev server CORS advisory; NOT bundled into frontend `dist/`). Do NOT run `npm audit fix --force` because it would downgrade `drizzle-kit` to breaking `0.18.1`.
3. **Native Android `google-services.json`:** Local files exist under `Dera-Shanwari-Counter/app/`, `Dera-Shanwari-Waiter/app/`, and `Dera-Shanwari-Rider/app/`. They are properly excluded by `.gitignore` (`**/app/google-services.json`) and excluded from the GitHub-ready ZIP.
4. **External GitHub Secrets Required:** `FIREBASE_SERVICE_ACCOUNT` and `FIREBASE_PROJECT_ID` must be configured in GitHub repository settings before `deploy-firebase.yml` can deploy to `dera-shanwari-super-app`.
5. **Existing Documentation Preserved:** All prior reports under `docs/` remain untouched.
