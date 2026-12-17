# Rollback Report — Dera Shanwari Admin Website

**Date:** 2026-12-14  
**Safety Backup Snapshot:** `/backups/before-admin-repair-20261214.tar.gz` (created before any rollback or fix edits; workspace had no `.git` repository).

---

## 1. Files Deleted (Reverted Previous Experimental Prompt Additions)

| File Path | Reason for Removal |
| --- | --- |
| `src/components/AiHubSettingsPanel.tsx` | Removed Turn 10 6-tab AI Hub configuration panel (Backend & Firebase, Multi-Model Routing, Custom API Management, Voice & Printer settings, Performance dashboard). |
| `src/lib/aiTelemetry.ts` | Removed Turn 10 local AI latency telemetry recorder and multi-provider default configuration objects. |
| `render.yaml` | Removed Turn 10 Render external backend deployment blueprint. |
| `public/dera-shanwari-complete-deploy.zip` | Removed Turn 10 deploy archive tied to the rolled-back AI Hub/Render architecture. |

---

## 2. Files Reverted to Clean Pre-Turn-10 Architecture

| File Path | Reverted Changes |
| --- | --- |
| `.env.example` | Removed `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `CUSTOM_LLM_*`, `CUSTOM_API_*`, `CORS_ORIGINS`, and `ALLOWED_CUSTOM_API_DOMAINS`; restored clean `GEMINI_API_KEY` + `APP_URL`. |
| `src/types.ts` | Removed Turn 10 types: `AiProviderId`, `AiModelRoutingConfig`, `CustomApiAuthType`, `CustomApiToolMapping`, `CustomApiConfig`, `AiVoiceConfig`, `AdminIntegrationsConfig`, `AiTelemetryRecord`. |
| `src/lib/apiClient.ts` | Removed Render `API_BASE_URL` localStorage persistence, `checkBackendHealth()`, and `/health` polling; restored clean same-origin `safeApiJsonFetch()` and `downloadPrintBridgeScript()`. |
| `src/lib/aiAgentFirebase.ts` | Removed `executeCustomApi()` proxy caller and unused imports. |
| `src/lib/aiAgentEngine.ts` | Removed `execute_custom_api` action type, `mappedTool`, `customApiQuery`, `customApis`, role gate, and custom API execution handler. |
| `src/components/SettingsView.tsx` | Removed Turn 10 Node.js/Render Backend API Connection card and unused state/handlers. |
| `src/components/AiAgentView.tsx` | Restored clean single-screen AI Operations Agent (removed 6-tab AI Hub, Render backend status badge, VAD silence auto-endpointing, multi-provider routing payloads, and telemetry recording). |
| `src/context/AdminDataContext.tsx` | Removed `integrations` state, `saveIntegrations()`, `dera_admin_integrations_cache_v1`, and `onSnapshot(doc(db, 'adminIntegrations', 'default'))` listener. |
| `server.ts` | Removed multi-provider OpenAI/Anthropic/Custom LLM router, `/api/ai/providers/status`, `/api/ai/models/test`, `/api/custom-apis/test`, `/api/custom-apis/execute`, and SSRF/custom env slot plumbing. |
| `firestore.rules` | Removed `isOwnerOrManager()`, `isValidAdminIntegrations()`, and `match /adminIntegrations/{configId}` (validated via `npx eslint firestore.rules` and deployed live). |
| `firebase-blueprint.json` | Removed `AdminIntegrations` entity schema and `/adminIntegrations/{configId}` mapping. |

---

## 3. Preserved Core Features & Boundaries (Untouched)

- **Firebase Project & Database**: `gen-lang-client-0720723059` and `ai-studio-android-derashan-98dceec4-93fc-4e01-84ca-3f9b56493693` in `firebase-applet-config.json` preserved verbatim.
- **Sibling Apps Preserved**: `src/components/CustomerApp.tsx`, `src/components/RiderApp.tsx`, and `src/components/WaiterApp.tsx` were NOT modified.
- **Core Admin Features Preserved**:
  - POS, Cart, Hold/Resume Sales, Dine-In Floor & Tables, QR Dine-In sync
  - Kitchen Display System (KDS) with 20-minute overdue alerts & audio/system notifications
  - Thermal Receipt Printing (Web Serial USB + Local POS80 Bridge + System Print Fallback)
  - Daily/Weekly PDF Reports & 4-Department Sales Breakdown
  - PIN-Confirmed Order Deletion (`DeleteOrderPinModal`)
  - Offline Workspace Cache (`src/lib/localCache.ts`) + Offline Write Queue (`src/lib/offlineQueue.ts`)
  - Android Chrome `ServiceWorkerRegistration.showNotification()` fix (`src/lib/notifications.ts`)
  - Single-screen Urdu / Roman Urdu / English AI Operations Agent with deterministic POS fast-path, Gemini `/api/ai/manager`, `/api/ai/transcribe`, confirmation cards, undo, and append-only audit log
