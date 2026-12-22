# PROMPT 3 (v2) — Staff Portals + Background Push + Instant Re-login

Work inside this existing project (React + Vite + Express + Firebase + FCM). Do everything below in ONE pass, without asking me questions (list assumptions in the final report). Do not deploy anything. Do not undo earlier work (6-section Admin, single-owner buttons, 2-tap Rider flow, design tokens, StatusBadge, role manifests, `/api/orders/create`). This prompt replaces the earlier "restore staff portals" prompt.

---
## PART 1 — Restore "Staff portals" in Customer Settings
An earlier instruction told you to remove this section. **That instruction is cancelled. Restore it** in the customer app Settings tab, after Terms & Conditions and before Logout.

1. One tile per portal: **Admin, Counter, Waiter, Rider, Kitchen** (Kitchen only when `kitchenModeEnabled`). Icon + name only, no marketing text, using the design tokens and shared components.
2. **Who may enter:** the owner Gmail (existing owner email lock; do not hard-code a new email) can sign in to Admin and open every portal. Any other Gmail can enter a portal only if the Admin granted it in Admin -> Staff -> Staff access (existing `authorizedEmails/{email}` and the existing role-to-portal mapping, including legacy approved waiter/rider status). Everyone else is blocked.
3. **Tile states:** signed out -> tap starts Google Sign-In for that portal (auto redirect fallback for WebView). Signed in + allowed -> opens immediately. Signed in + not allowed -> lock icon + "No access — ask admin to allow this Gmail", never opens, attempt written to the existing audit log with the existing attempt counter. Show the signed-in Gmail in one small line with "Switch account".
4. **Enforcement is not UI-only:** each portal's entry gate and Firestore rules re-check the role. Only owner/admin can write `authorizedEmails`. Any rules change goes only into `firestore.rules.proposed`.
5. Normalise emails (trim, lowercase, `normalizeAuthorizedEmailKey`). A revoked grant must be denied on the next check. Direct URLs (`/?mode=admin|counter|waiter|rider|kitchen`) keep working with the same checks. No staff data may be fetched or rendered, and no portal bundle loaded, before the role check passes.

---
## PART 2 — Real background push notifications (works with screen off / app closed)
Today push is sent via FCM through `server/pushNotifications.ts` and routes like `/api/push/register`, `/api/notifications/rider-push` and `/api/push/notify-new-order`, but sending is **triggered from client browsers** (Counter calls the server for rider push; the customer's browser triggers new-order push). That is fragile: if the triggering browser is closed or offline, nobody is notified. Make it server-authoritative and reliable.

### 2.1 Server-side triggers (authoritative, idempotent)
- **New order -> Counter and Admin devices.** Send the push from the server at the moment an order is created: inside `POST /api/orders/create`, and also for the legacy direct-write path via an Admin-SDK Firestore listener (or documented Cloud Function trigger) on `orders` where status is `new`/`pending`. Deduplicate with a deterministic id (`push_new_<orderId>`) so one order never rings twice.
- **Reminders:** if the order is still `new` after 60 s and again after 180 s, send a reminder push (`reminderCount` stored on a push-log doc, idempotent, stops as soon as the order is acknowledged/started).
- **Rider assignment -> only the assigned rider's devices.** Send from the server when an assignment is created (inside the Counter's assign action via a server endpoint, or via a listener on `riderAssignments`), not from the Counter browser. On reassignment, notify the new rider and send a "removed" update to the old one.
- Respect per-user push preferences, role authorization (`/api/push/register` already validates role), multiple devices per user, and delete invalid/expired FCM tokens on send errors.
- Protect every state-changing push route with `verifyFirebaseIdToken` or strict server-side validation (check `/api/push/unregister` and `/api/push/notify-new-order`), plus rate limiting.

### 2.2 Notification content
- **Rider (new assignment):** title `New delivery #0142`. Body must contain: **customer name**, **delivery address / area (short text)**, **parcel summary** (e.g. `2x Karahi, 4x Naan`), and payment line (`COD Rs 2,260` or `ONLINE PAID — do not collect cash`). **Do NOT put the customer's phone number or exact GPS coordinates in the push**; those stay inside the app after tapping. Update `buildSafeRiderAssignmentPushPayload` (rename if sensible) and its existing tests deliberately to this new, owner-approved content, and keep the rider-only recipient rule.
- **Counter / Admin (new order):** title `New order #0142`, body `Delivery · 3 items · Rs 2,260 · Asad`. Reminder pushes say `Still waiting: #0142`.
- Tapping a notification deep-links to the exact order (rider job card / counter order) even from a cold start.

### 2.3 Delivery while the screen is off
- Use FCM with high priority: `android.priority: 'high'`, `webpush.headers.Urgency: 'high'`, sensible `TTL`, an Android notification channel with sound and vibration, and `requireInteraction: true`, `renotify: true`, a `tag` per order, `vibrate` pattern and icon/badge in the service worker `showNotification`.
- Make sure the service worker that receives background messages is registered at the root scope and handles `push` and `notificationclick` (focus the open window or open `/?mode=<portal>&orderId=...`). Verify `public/sw-notifications.js` (and any `firebase-messaging-sw.js` needed by FCM) are correct, built with the right Firebase config, and cached by the PWA service worker.
- Use the per-role manifests so each role installs as its own app; push registration is per portal.
- **Push health + setup checklist (first login only, per device):** in Rider and Counter show a one-time guided step: 1) allow notifications, 2) install the app to the home screen (required for iOS 16.4+), 3) on Android, "Allow background activity / disable battery optimisation", 4) send a test push. Afterwards show a small status chip `Alerts: OK / Blocked / Not set up` (keep the existing Start shift audio/WakeLock logic for foreground alarms).
- Add a "Send test push" button only in the owner-only Settings -> Notifications page (no duplicate buttons elsewhere).

---
## PART 3 — Log in once, never see the login loading again
Firebase Auth already persists sessions (IndexedDB/local), but each portal still re-verifies the role before rendering, so the user sees a loading/login screen every time. Fix so loading appears **only on the very first login on a device**, for every portal including Admin:

1. After a successful verified sign-in, store a minimal signed-in marker per portal (uid, normalised email, role, portal, `verifiedAt`) in IndexedDB/localStorage. No tokens or secrets in it.
2. On the next open (or tapping a portal tile), if Firebase has a persisted user AND the marker matches that uid and portal AND it is younger than 30 days: **render the portal shell immediately** (skeleton of the real layout, not a spinner or login screen) and re-verify the role in the background. If background verification says the grant was revoked or the account changed, immediately sign out of that portal, clear the marker and show the "No access" screen.
3. The cached role is only for UI speed. Every Firestore read/write and server call still goes through the real Firebase token, rules and server checks.
4. Navigating from Settings tile -> portal must not trigger a second Google sign-in screen when a valid session exists. Remember the last used portal per device and restore it.
5. Preload the portal chunk (prefetch on idle / on tile tap) and precache it in the service worker so the portal opens instantly, also offline-first when the device has no network (show cached shell + an offline banner).
6. Logout, "Switch account" and "Clear local profile" clear the markers. Fix any sign-in redirect loops and any `authLoading` state that blocks rendering when a persisted user exists.

---
## TESTS TO ADD
- Portal access table: owner (all), granted cashier (Counter only), granted rider (Rider only), unknown Gmail (none, attempt logged); email normalisation; revoked grant denied on next check; direct URL without access fetches no staff data.
- Push: payload builder (name, address text, parcel summary, COD/ONLINE PAID line; no phone/GPS), rider-only recipient, assignment/reassignment, idempotent `push_new_<orderId>`, reminder schedule stops after acknowledgement, invalid-token cleanup, unauthenticated push routes rejected (mock FCM).
- Fast login: valid marker renders shell without spinner; revoked role during background check signs out; expired/mismatched marker falls back to normal login; logout clears markers.
- Existing tests (single-owner buttons, adminRoutes, roleManifest, orderFlowHardening, StatusBadge) still pass.

## ACCEPTANCE CHECKLIST
- Settings shows Staff portals; owner enters Admin; other Gmails enter only what Admin granted.
- New order push reaches Counter/Admin devices when the browser/app is closed; rider assignment push shows customer name, address, parcel and payment line and opens the right job.
- After the first login, reopening Admin, Counter, Waiter or Rider shows no login/loading screen.
- `npm run lint`, `npm run build` and all unit tests pass; 360x800 and 1440x900 sweeps show 0 console errors.

## FINAL REPORT (short)
Files changed; tile-state table; push flow diagram in text (trigger -> server -> FCM -> device -> deep link); what still needs manual owner action (VAPID key, FCM server credentials / IAM roles, server running always-on with min 1 instance, deploy proposed rules, real-device tests with screen off, app swiped away, battery saver on, iPhone installed PWA).
