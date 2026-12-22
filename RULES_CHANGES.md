# Firestore Rules Changes (`firestore.rules` -> `firestore.rules.proposed`)

Built from a byte-for-byte copy of `/firestore.rules` with only the 5 targeted hardening changes below. Active `/firestore.rules` is untouched. Do NOT auto-deploy.

Note: `/database/firestore.rules` does not exist in this repository (only `/firestore.rules` and `/firestore.rules.proposed` exist).

```diff
--- firestore.rules	2026-12-22 01:39:26.371563683 +0000
+++ firestore.rules.proposed	2026-12-22 02:35:11.937496553 +0000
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
@@ -247,6 +249,7 @@
       allow get, list: if isStaff();
       allow create, update: if isAdmin();
       allow delete: if isOwner();
+      // Kept owner-only private PIN document
       match /private/{privDoc} {
         allow read, write: if isOwner();
       }
@@ -296,8 +299,8 @@
     match /orders/{orderId} {
       allow get: if isStaff() || isOwningCustomer(resource.data);
       allow list: if isStaff() || isOwningCustomer(resource.data);
-      allow create: if (isStaff() && request.resource.data.totalPkr is number && request.resource.data.totalPkr >= 0)
-        || isValidNewCustomerOrder(request.resource.data);
+      // Close direct customer orders create (use POST /api/orders/create server Admin SDK or authenticated staff)
+      allow create: if isStaff() && request.resource.data.totalPkr is number && request.resource.data.totalPkr >= 0;
       allow update: if isCounter()
         || (
           isWaiter()
@@ -320,17 +323,17 @@
       match /events/{eventId} {
         allow get, list: if isStaff();
         allow create: if isStaff();
-        allow update, delete: if false;
+        allow update: if false;
+        // Allow owner to delete event history during order-history wipe
+        allow delete: if isOwner();
       }
     }
 
-    // 6. Non-PII public order tracking (get by exact orderId only; never enumerable)
+    // 6. Non-PII public order tracking (get by exact orderId only; writes tightened to staff/server only)
     match /publicOrderTracking/{orderId} {
       allow get: if true;
       allow list: if isStaff();
-      allow create: if isValidPublicTrackingWrite(request.resource.data);
-      allow update: if isStaff()
-        || (request.resource.data.diff(resource.data).affectedKeys().hasOnly(['status', 'updatedAt']) && request.resource.data.status == 'cancelled');
+      allow create, update: if isStaff();
       allow delete: if isOwner();
     }
 
@@ -522,6 +525,17 @@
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
