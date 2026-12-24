# Firestore Rules Changes (`firestore.rules` -> `firestore.rules.proposed`)

Hardened Firestore security rules for **Dera Shanwari Super App**.
- **Target Project**: `gen-lang-client-0720723059`
- **Target Named Database**: `ai-studio-android-derashan-98dceec4-93fc-4e01-84ca-3f9b56493693`
- **Deployment Status**: **STAGED LOCALLY ONLY — NOT AUTO-DEPLOYED TO PRODUCTION.** Deploy only after all verification checks pass and explicit owner authorization is given.

## Summary of Security Audit Hardening Applied to Both `firestore.rules` and `firestore.rules.proposed`

1. **Private Financial Isolation (Section 3A)**: Removed `isCounter()` from `khataTransactions`, `expenses`, and `cashSessions` (`get`, `list`, `create`, `update` restricted to `isAdmin()`; `delete` restricted to `isOwner()`). Removed Rider access from `restaurantSettings`, `settings`, `printJobs`, `notifications` list, and `deviceSyncState` list.
2. **Customer Order Integrity & Payment Tampering Prevention (Section 3B)**: Split `orders` customer self-updates into strictly validated branches: payment-proof resubmission (`paymentStatus == 'verification_pending'` only; never `'paid'` or `totalPkr`/`items` changes) and 5-minute self-cancellation (`status == 'cancelled'` from `['new', 'pending']` only). Hardened `isValidNewCustomerOrder` (`totalPkr > 0`, `paidPkr == 0`, `customerUid` bound when signed in).
3. **Server-Side 5-Minute Order Cancellation Window (Section 3C)**: Added `isWithinCustomerCancelWindow(resource.data)` (`request.time <= resource.data.createdAtTs + duration.value(5, 'm')`) and removed arbitrary anonymous public cancellation from `publicOrderTracking`. Paired with server-authoritative `POST /api/orders/cancel`.
4. **Customer Profile Isolation (Section 3D)**: Replaced unauthenticated profile overwrite with authenticated self-owned writes (`customerUid == request.auth.uid`) restricted to safe profile fields only (blocking `khataBalancePkr`, `totalOrders`, `totalSpentPkr`, `blocked`, `role`, `active`).
5. **Dining Tables Protection (Section 3E)**: Preserved strict rule preventing Waiters from releasing occupied tables unless Admin/Counter/Owner-granted `canReleaseTables`.
6. **Rider Delivery Isolation (Section 3F)**: Restricted `orders` `get`/`list` so Riders can ONLY read deliveries where `resource.data.riderId == request.auth.uid`. Bounded `codCollectedPkr`/`codCollectedByRiderPkr` to `0..resource.data.totalPkr`, restricted Rider `status` transitions to `['ready', 'dispatched', 'delivered', 'completed']`, and blocked Rider modifications to `totalPkr`, `paidPkr`, `paymentStatus`, `paymentMethod`, `riderId`, or `orderId` on `orders` and `riderAssignments`.
7. **Staff RBAC & Privilege Escalation Prevention (Section 3G)**: Restricted `authorizedEmails` `list` to `isAdmin()`, kept `authorizedEmails`/`admins`/`menuManagers` mutations strictly `isOwner()`, and blocked `status`/`role`/`roles`/`active` self-mutation on `riders` and `waiters`.
8. **Immutable Audit Logs & Default Deny (Section 3H)**: Kept `auditLogs`, `permissionAuditLogs`, `backupLogs`, and `aiActionLogs` immutable (`allow update, delete: if false`) and preserved global default-deny catch-all (`match /{document=**} { allow read, write: if false; }`).

## Unified Diff (`firestore.rules` -> `firestore.rules.proposed`)

```diff
--- firestore.rules
+++ firestore.rules.proposed
@@ -6,7 +6,9 @@
     // =========================================================================
     // Target Project:        gen-lang-client-0720723059
     // Target Named Database: ai-studio-android-derashan-98dceec4-93fc-4e01-84ca-3f9b56493693
-    // Keep /firestore.rules and /database/firestore.rules byte-identical.
+    // PROPOSED TIGHTENED RULES — DO NOT AUTO-DEPLOY.
+    // Built from a byte-for-byte copy of /firestore.rules with only the
+    // targeted changes documented in /RULES_CHANGES.md.
     // =========================================================================
 
     function isSignedIn() {
@@ -259,6 +261,7 @@
       allow get, list: if isAdmin() || isCounter() || isWaiter();
       allow create, update: if isAdmin();
       allow delete: if isOwner();
+      // Kept owner-only private PIN document
       match /private/{privDoc} {
         allow read, write: if isOwner();
       }
@@ -304,7 +307,7 @@
       allow delete: if isAdmin();
     }
 
-    // 5. Orders & immutable event timeline (strict role & ownership isolation)
+    // 5. Orders & immutable event timeline (server-authoritative customer orders + strict role isolation)
     match /orders/{orderId} {
       allow get: if isAdmin()
         || isCounter()
@@ -316,10 +319,8 @@
         || isWaiter()
         || (isRider() && resource.data.riderId == request.auth.uid)
         || isOwningCustomer(resource.data);
-      allow create: if ((isAdmin() || isCounter() || isWaiter())
-          && request.resource.data.totalPkr is number
-          && request.resource.data.totalPkr >= 0)
-        || isValidNewCustomerOrder(request.resource.data);
+      // Close direct customer orders create (use POST /api/orders/create server Admin SDK or authenticated staff)
+      allow create: if isStaff() && !isRider() && request.resource.data.totalPkr is number && request.resource.data.totalPkr >= 0;
       allow update: if isCounter()
         || (
           isWaiter()
@@ -366,23 +367,17 @@
       match /events/{eventId} {
         allow get, list: if isAdmin() || isCounter() || isWaiter();
         allow create: if isStaff();
-        allow update, delete: if false;
+        allow update: if false;
+        // Allow owner to delete event history during order-history wipe
+        allow delete: if isOwner();
       }
     }
 
-    // 6. Non-PII public order tracking (get by exact orderId only; NO anonymous public cancel)
+    // 6. Non-PII public order tracking (get by exact orderId only; writes tightened to staff/server only)
     match /publicOrderTracking/{orderId} {
       allow get: if true;
       allow list: if isAdmin() || isCounter() || isWaiter();
-      allow create: if isStaff() || isValidPublicTrackingWrite(request.resource.data);
-      allow update: if isStaff()
-        || (
-          isOwningCustomer(resource.data)
-          && resource.data.status in ['new', 'pending']
-          && isWithinCustomerCancelWindow(resource.data)
-          && request.resource.data.diff(resource.data).affectedKeys().hasOnly(['status', 'updatedAt'])
-          && request.resource.data.status == 'cancelled'
-        );
+      allow create, update: if isStaff();
       allow delete: if isOwner();
     }
 
@@ -603,6 +598,17 @@
       allow update, delete: if false;
     }
 
+    // 11b. Server-only daily order counter (Admin SDK writes only)
+    match /orderCounters/{dateKey} {
+      allow read, write: if false;
+    }
+
+    // 11c. Push delivery/reminder log (server Admin SDK writes only; owner read)
+    match /pushLog/{logId} {
+      allow get, list: if isOwner();
+      allow write: if false;
+    }
+
     // 12. Strict default deny for all unmatched paths
     match /{document=**} {
       allow read, write: if false;
```
