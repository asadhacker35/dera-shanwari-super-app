# Security Summary

**Reviewed Files**: 22 (configs, workflows, frontend portals, backend secret boundaries, rules)  
**Issues Resolved**: 4

### Issues Resolved
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Private Files in `public/` | `public/assets/aistudio/` | — | Unreferenced uploaded files (`google-services__1__8ecf9de4.json` and screenshot) sat inside `public/`, which Vite copies into `dist/`. | High | Fixed | Removed `public/assets/aistudio/` and added a `closeBundle` guard in `vite.config.ts` to strip `dist/assets/aistudio` on every build. |
| Rider Financial Isolation | `src/components/RiderApp.tsx` | 491, 1779, 1951 | Offline flush logic and two `riderAssignments` offline outbox payloads referenced `totalPkr`, breaking strict Rider isolation from order totals. | Medium | Fixed | Removed all `totalPkr` references; Rider relies only on `paymentStatus` while the server computes authoritative order totals/payment state. |
| Missing CI Secret & Repo Guardrails | `.github/workflows/ci.yml`, `validate-repository.yml`, `deploy-firebase.yml` | — | No automated workflow blocked tracked secrets (`google-services.json`, `.env`, service accounts) or validated `firestore.rules` and `dist/` prior to Firebase Hosting deploy. | High | Fixed | Added `validate-repository.yml`, expanded `dist/` secret scanning in `ci.yml` and `deploy-firebase.yml`, and isolated credentials in `$RUNNER_TEMP` with `always()` cleanup. |
| Unverified Firebase Deployment Target | `.github/workflows/deploy-firebase.yml` | — | Deployment could previously drift between GitHub Pages and Firebase Hosting without explicit secret checks. | Medium | Fixed | Made Firebase Hosting (`dera-shanwari-super-app`) the sole primary deploy gated on CI success + explicit `FIREBASE_SERVICE_ACCOUNT` and `FIREBASE_PROJECT_ID` checks; made GitHub Pages opt-in via `ENABLE_GITHUB_PAGES=true`. |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| Server-Side Secrets | `.env.example`, `server.ts`, `server/supabaseAdmin.ts` | Private credentials (`FIREBASE_SERVICE_ACCOUNT_JSON`, `SUPABASE_SECRET_KEY`, `GEMINI_API_KEY`) are read exclusively from server `process.env` and never bundled into `dist/`. |
| Git Ignore Rules | `.gitignore` | Blocks `.env*` (except `.env.example`), `*service-account*.json`, `*firebase-adminsdk*.json`, `*.pem`, `*.key`, `*.p12`, `**/app/google-services.json`, and `public/assets/aistudio/`. |
| Firestore Rules | `firestore.rules` | ESLint security-rules check passes with zero errors; rules are never auto-deployed by CI/CD. |
| Production Dependency Audit | `package-lock.json` | Read-only `npm audit --omit=dev --audit-level=high` reports 0 high / 0 critical production issues (4 moderate advisories confined to dev-only `drizzle-kit` → `@esbuild-kit` chain, documented in `docs/GITHUB_AUDIT.md`). |
| Firebase Hosting Config | `firebase.json`, `.firebaserc` | Locked to project `gen-lang-client-0720723059`, site `dera-shanwari-super-app`, database `ai-studio-android-derashan-98dceec4-93fc-4e01-84ca-3f9b56493693`, and `no-cache` headers for SW/manifest/version files. |

## PoC Verification

### Private Upload Leakage Into Production `dist/`

#### Summary
| Field | Value |
|---|---|
| Issue Type | Sensitive file exposure inside static `public/` build output |
| Impact | High |
| Affected File | `public/assets/aistudio/`, `vite.config.ts:51-55` |
| Test Scenario | Run `npm run build` and check whether `dist/assets/aistudio/` or `google-services*.json` exists in `dist/` |

#### How It Was Fixed
Removed the unreferenced `public/assets/aistudio/` directory and added a post-bundle cleanup check in `vite.config.ts` plus failing assertions in `ci.yml`, `deploy-firebase.yml`, and `validate-repository.yml`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | `vite build` copies static assets from `public/` to `dist/` | No `assets/aistudio` directory present |
| 2 | `closeBundle` hook runs in `vite.config.ts` | Explicitly removes `dist/assets/aistudio` if ever recreated |
| 3 | CI secret scan runs across `dist/` | Exits 0 with zero private credentials found |

#### Conclusion
**Fix Verified** - Private Android config files and uploaded screenshots can no longer enter `dist/` or be committed via CI guardrails.

### Rider Financial Field Isolation

#### Summary
| Field | Value |
|---|---|
| Issue Type | Least-privilege role isolation regression |
| Impact | Medium |
| Affected File | `src/components/RiderApp.tsx:491, 1779, 1951` |
| Test Scenario | Run `tests/unit/masterAiAutomation.test.ts` verifying `RiderApp.tsx` contains zero `totalPkr`/`subtotalPkr` references |

#### How It Was Fixed
Removed the `item.payload.totalPkr <= 0` check from `flushRiderOutbox` and removed `totalPkr: assignment.totalPkr` from both `riderAssignments` offline outbox payloads (`handleAcceptAssignment` and `queueOfflineTransition`) so Rider only sends operational status patches while `server.ts` preserves authoritative order totals and payment completion state.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Rider accepts or completes an offline delivery and reconnects | Offline outbox contains no `totalPkr` field |
| 2 | `flushRiderOutbox` evaluates `isOnlinePaid` strictly from `paymentStatus === 'paid'` | Zero `totalPkr`/`subtotalPkr` references in `src/components/RiderApp.tsx` |
| 3 | Backend computes/preserves authoritative order totals and payment state | Financial state stays server-controlled (`394/394` tests passing) |

#### Conclusion
**Fix Verified** - Rider client code satisfies strict role isolation checks without losing delivery status sync (`394/394` tests passing).
