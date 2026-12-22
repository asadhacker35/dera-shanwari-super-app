# PROMPT 4 ADDENDUM — Fix the unsafe proposed rules + last duplicate buttons
(Paste this together with the "Stability + Delete + Wipe" prompt, or run it right after it. Same safety rules apply: do not deploy, do not remove any portal/feature, lint + build + tests must pass.)

## A. `firestore.rules.proposed` is NOT safe — rebuild it
The current `firestore.rules.proposed` is a 177-line rewrite of the 530-line active `firestore.rules`. It silently drops about 30 collections and several helper functions. Firestore denies anything not matched, so deploying it would break the app (settings, riderAssignments, riders, waiters, admins, expenses, cashSessions, khataTransactions, attendance, inventory, printJobs, notifications, reviews, auditLogs, securityAlerts, backupLogs and more) and would remove menu-manager access (`canManageMenu`, `canManageOffers`, `menuManagers`), `canReleaseTables`, approved legacy rider/waiter access, and the input validators (`isValidMenuItem`, `isValidDailyOffer`, `isValidNewCustomerOrder`, `isValidPublicTrackingWrite`, `isValidCustomerProfileWrite`, `isValidPublicSettings` ...).

Do this instead:
1. Start from a byte-for-byte copy of the current active `firestore.rules`.
2. Apply ONLY these targeted changes to the copy, each with a short comment:
   - Close direct customer `orders` create (server Admin SDK / authenticated staff only), but keep every other rule on `orders`.
   - Add `orderCounters` (server only) and `pushLog` (server only / owner read) as new collections.
   - Tighten `publicOrderTracking` create/update to staff/server only.
   - Allow the owner to delete `orders/{orderId}/events/*` (needed by the order-history wipe).
   - Keep the owner-only private PIN document (`restaurantSettings/{docId}/private/{privDoc}`).
3. Keep the legacy roles/lists support exactly as in the active file (`'roles' in ... && roles is list && roleName in roles`), the `admins` collection check, approved `waiters`/`riders` documents, `menuManagers`, `canReleaseTables`, and all validators.
4. Produce `RULES_CHANGES.md` that lists every difference between active and proposed (a real diff, not prose). The diff must be small. If the diff touches anything not listed in step 2, explain why or revert it.
5. Add a unit/emulator test (or a script) that loads both files and fails if any `match /collection/` block or helper function present in the active rules is missing from the proposed rules, unless it is on an explicit allow-list in the test.
6. Keep `/firestore.rules` and `/database/firestore.rules` untouched and identical.

## B. Remove the last duplicate action buttons (single owner)
- **COD cash confirm** still exists in `StaffAndRidersView.tsx` (Admin -> Riders: counted-cash input + `confirmRiderCashAtCounter`). Counter is the only owner. In Admin show the same data read-only (amount due, counted, shortage, status) with an "Open in Counter" link. Keep Admin's *dispute resolution* for shortages only if it is a different action with a different name (resolve/forgive/charge rider), not a second "Receive cash" button.
- **Print / reprint receipts:** `printOrderReceipts` is invoked from the WhatsApp bot view and the Admin layout in addition to Counter. Decide one owner per print action: Counter prints kitchen + customer receipts; Admin may only "Reprint customer copy" from Orders (single place). Remove the others, or replace with a link to the order in Counter.
- Update the single-owner scan test so it checks these exact actions and fails if they reappear.

## C. Hard-coded colours
The earlier colour clean-up barely moved the numbers (CounterApp ~152 hex values, OrdersView ~148, WaiterApp 24). Replace hard-coded hex colours in CounterApp, OrdersView, WaiterApp, RiderApp, AdminLayout and DashboardView with the design tokens, without changing behaviour. Add a lint-style test with a per-file maximum that only goes down.

## D. Report
List exactly: the rules differences (from `RULES_CHANGES.md`), buttons removed/moved, files changed, test results, and what still needs manual owner action.
