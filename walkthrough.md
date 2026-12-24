# Security Summary

A full pre-production security audit and hardening pass was executed for **Dera Shanwari Super App** (Firebase Project `gen-lang-client-0720723059`, Firestore Database `ai-studio-android-derashan-98dceec4-93fc-4e01-84ca-3f9b56493693`, Owner `derashanwariresturantfastfood@gmail.com` / Display Name `Nasir`). All existing production menu data, Customer UI, 5 portals, printing workflows, and developer contact details (`Fan Studio 17` / `asadhacker770@gmail.com`) were preserved.

## Critical & High-Severity Vulnerabilities Remediated

1. **Private Financial Data Isolation (Firestore Rules & Client Listeners)**
   - **Finding**: Counter staff previously had read/write access to `expenses`, `cashSessions`, and `khataTransactions` in `firestore.rules`, and `AdminDataContext.tsx` subscribed Counter sessions to `khataTransactions`. Rider staff could also read `restaurantSettings` and `settings`.
   - **Fix**: Restricted `expenses`, `cashSessions`, and `khataTransactions` reads/writes strictly to `isAdmin()` and deletions strictly to `isOwner()` in `firestore.rules` and `firestore.rules.proposed`. Moved the `khataTransactions` listener in `src/context/AdminDataContext.tsx` strictly inside `if (canAttachAdmin)`. Restricted `restaurantSettings` and `settings` reads to `isAdmin() || isCounter() || isWaiter()`.

2. **Customer Order Tampering & Payment Status Forgery**
   - **Finding**: The `orders/{orderId}` customer self-update rule allowed authenticated customers to modify `totalPkr`, `subtotalPkr`, `items`, and `paymentStatus` without value constraints.
   - **Fix**: Split customer self-updates in `firestore.rules` and `firestore.rules.proposed` into two strictly validated paths:
     - Payment proof resubmission only (`paymentStatus == 'verification_pending'` strictly; never `'paid'` and never `totalPkr`/`subtotalPkr`/`paidPkr`/`items`).
     - Self-cancellation only while `status in ['new', 'pending']` and within the 5-minute `createdAtTs` server-timestamp window.

3. **Arbitrary Public Order Cancellation & Server-Side 5-Minute Cancellation Window**
   - **Finding**: `publicOrderTracking/{orderId}` previously permitted any unauthenticated caller to set `status: 'cancelled'`, and customer cancellation relied on client-side timing.
   - **Fix**: Removed anonymous public cancellation from `firestore.rules` and `firestore.rules.proposed`, added `isWithinCustomerCancelWindow(resource.data)` (`request.time <= data.createdAtTs + duration.value(5, 'm')`), added server-authoritative `POST /api/orders/cancel` in `server.ts` enforcing Firebase Auth UID ownership + pre-prep status + server-clock 5-minute window, and wired `src/components/CustomerApp.tsx` via `src/lib/customerOrderClient.ts`.

4. **Unauthenticated Customer Profile Overwrite**
   - **Finding**: `customers/{customerId}` previously allowed unauthenticated create/update of any customer document without field whitelisting.
   - **Fix**: Restricted customer self-writes in `firestore.rules` and `firestore.rules.proposed` to signed-in users bound to `customerUid == request.auth.uid` with a strict safe-field whitelist (forbidding `khataBalancePkr`, `totalOrders`, `totalSpentPkr`, `blocked`, `role`, `active`), and updated `CustomerApp.tsx` to bind `customerUid`.

5. **Rider Over-Broad Order Read Access & Self-Modification Guards**
   - **Finding**: `orders/{orderId}` `get`/`list` allowed `isStaff()` (which included Riders), allowing a Rider to read all restaurant orders and revenue.
   - **Fix**: Scoped Rider `orders` `get`/`list` strictly to `(isRider() && resource.data.riderId == request.auth.uid)`, blocked Rider order creation (`!isRider()`), bounded `codCollectedPkr` / `codCollectedByRiderPkr` to `0..resource.data.totalPkr`, restricted Rider `status` transitions to `['ready', 'dispatched', 'delivered', 'completed']`, and blocked Rider edits to `totalPkr`, `paymentStatus`, `paymentMethod`, `riderId`, and `orderId` on `riderAssignments`.

6. **Staff Privilege Escalation & Cash Drawer Reload Consistency**
   - **Finding**: Counter could list `authorizedEmails`; `setOpeningCashTx` did not sync `restaurantSettings/default/private/config` and generated timestamp-based `cashSessions` IDs that could create duplicate sessions.
   - **Fix**: Tightened `authorizedEmails` `list` to `isAdmin()` (keeping `create`/`update`/`delete` strictly `isOwner()`), blocked `status`/`role`/`roles`/`active` self-mutation on `riders` and `waiters`, synchronized `restaurantSettings/default/private/config` in `src/lib/aiAgentFirebase.ts`, used deterministic daily `cash_<dateKey>` session IDs to prevent duplicate Cash Drawer records, and added comma-formatted PKR parsing (`Rs 5,000`) in `src/lib/aiAgentEngine.ts`.

7. **Repository Hygiene & Design Token Compliance**
   - Removed temporary uploaded screenshot directory `public/assets/aistudio/` and replaced 10 hard-coded hex colours in `src/components/RiderApp.tsx` with Tailwind semantic tokens.

## Deployment Note

**Live production Firestore rules were NOT overwritten automatically.** Hardened rules are staged locally in `/firestore.rules` and `/firestore.rules.proposed` with the exact diff in `/RULES_CHANGES.md` and pass `npx eslint firestore.rules` with 0 errors and 0 warnings. Deploy only after explicit owner approval.

---

## PoC Verification

| Check | Method | Result |
| --- | --- | --- |
| Full automated unit & integration suite (`npm test`) | 37 test files, 258 test cases | **PASS (258/258)** |
| All 15 minimum security scenarios (`tests/unit/finalSecurityAudit.test.ts`) | Rules policy + live Express HTTP (`/api/orders/create`, `/api/orders/cancel`) | **PASS (12/12)** |
| AI Cash Drawer 4 commands + confirmation gate + duplicate guard + RBAC | `tests/unit/finalSecurityAudit.test.ts` & `tests/unit/aiAgentAdminActions.test.ts` | **PASS** |
| Firebase Security Rules ESLint check (`firestore.rules` & `firestore.rules.proposed`) | `npx eslint` | **PASS (0 errors, 0 warnings)** |
| Dependency vulnerability scan (`npm audit --omit=dev`) | npm audit | **PASS (0 vulnerabilities)** |
| TypeScript & Production Vite build (`tsc --noEmit` + `vite build`) | `lint_applet` + `compile_applet` | **PASS** |
| Live HTTP endpoints on `http://127.0.0.1:3000` | `/health` (200), `/api/ai/manager` unauth (401), `/api/orders/cancel` unauth (401), `/api/orders/create` invalid phone (400) | **PASS** |
| Live Browser 5-Portal Smoke Check (`playwright-cli`) | `customer`, `counter`, `waiter`, `rider`, `admin` — 0 console errors, 0 warnings | **PASS** |
| Live Firebase Firestore Emulator Suite (`@firebase/rules-unit-testing`) | Blocked: Java JRE/JDK not installed in container (`java: not found`) | **BLOCKED** |
