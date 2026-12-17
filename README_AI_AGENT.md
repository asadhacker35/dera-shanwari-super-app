# Dera Shanwari — AI Operations Agent Guide

## Architecture
- **UI Workspace (`src/components/AiAgentView.tsx`, re-exported as `AiManagerView`)**: Voice/text command console (Urdu, Roman Urdu, English), live floor status pills, confirmation/clarification cards, printer status strip, TTS voice reply toggle, and append-only audit timeline drawer.
- **Pure Domain & Safety Engine (`src/lib/aiAgentEngine.ts`)**: Normalizes Urdu/Arabic numerals and spoken numbers (`"char"` -> `4`, `"do bande"` -> `2`), resolves real live `menuItems` prices/variants, enforces RBAC (`owner`, `manager`, `cashier`, `waiter`, `kitchen`, `accountant`), prevents duplicate orders (`CommandIdempotencyGuard`), blocks freeing tables with unpaid orders, and detects unknown dishes for operator clarification.
- **Transactional Firebase Adapter (`src/lib/aiAgentFirebase.ts`)**: Executes table/order writes inside Firestore `runTransaction(db, ...)` against named DB `ai-studio-android-derashan-98dceec4-93fc-4e01-84ca-3f9b56493693`, triggers print jobs only after save success, assigns delivery riders with live notification dispatch, and writes append-only `aiActionLogs`.
- **Authenticated Backend (`server.ts`)**:
  - `POST /api/ai/transcribe`: Speech-to-text via Gemini (`gemini-3.5-transcribe`) tuned for Dera Shanwari dish names, tables, and Urdu/English.
  - `POST /api/ai/manager`: Verifies Firebase ID token + verified Google staff role (`ALLOWED_OWNER_EMAILS` / `admins/{uid}` / `waiters/{uid}`), strips financial totals for restricted roles (`waiter` / `kitchen`), and parses intents via `gemini-4-hydrogen`.

## Environment & Configuration Checklist
- `GEMINI_API_KEY` (server-side environment secret — required for cloud Gemini NLU & audio transcription; browser Web Speech + deterministic local POS parser remain active as fallback).
- Firebase Auth & Firestore (`firebase-applet-config.json`): Project `gen-lang-client-0720723059`, named DB `ai-studio-android-derashan-98dceec4-93fc-4e01-84ca-3f9b56493693`, owner email `derashanwarirestaurantfastfood@gmail.com`.
- `firestore.rules`: Enforces `isAdmin()` / `isApprovedWaiter()` / `isOwnerEmail()` and append-only `aiActionLogs`.

## Thermal Printer Setup (58mm / 80mm)
1. **Direct USB (Chrome/Edge Desktop or Android OTG)**: Click **Connect USB** in the AI Agent status bar.
2. **Silent Local Print Bridge (`http://127.0.0.1:18080`)**: Download `dera-print-bridge.mjs` from `/api/print-bridge/script` (Settings -> Printer Bridge) and run on the counter PC:
   ```bash
   THERMAL_PRINTER_NAME="POS80" node dera-print-bridge.mjs
   ```
3. **Offline / Disconnected Fallback**: If neither USB Serial nor the local bridge is reachable, the agent honestly reports **Printer Not Connected** and opens the system receipt print dialog.

## Running Automated Tests
```bash
npx tsx --test tests/aiAgent.test.ts
npx eslint firestore.rules
```

## Adding a New Agent Action
1. Add the action literal to `AiActionType` in `src/lib/aiAgentEngine.ts` and the JSON schema enum in `server.ts`.
2. Add role checks and preconditions inside `evaluateAgentActionPlan()` in `src/lib/aiAgentEngine.ts`.
3. Add a transactional method to `AgentStoragePort` (`aiAgentEngine.ts`) and implement it via `runTransaction` in `aiAgentFirebase.ts`.
4. Add unit tests in `tests/aiAgent.test.ts`.
