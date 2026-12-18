# Security & RBAC Architecture

This document defines the authentication, multi-role authorization, real-time revocation, secret isolation, and backend-enforced security rules for **Dera Shanwari Super App**.

---

## 1. Authentication & Bootstrapped Owner Model

- **Identity Provider**: Firebase Authentication with **Google Sign-In only** (no custom password databases, no client-minted JWTs, no hardcoded staff passwords).
- **Verified Email Requirement**: Every privileged Firestore rule, Storage rule, and Cloud Function requires `request.auth != null && request.auth.token.email_verified == true`.
- **Single Bootstrapped Owner**:
  - Primary Owner Email: `derashanwariresturantfastfood@gmail.com` (spelling alias `derashanwarirestaurantfastfood@gmail.com` also recognized).
  - The Owner email is bootstrapped across `firestore.rules`, `storage.rules`, `functions/src/index.ts`, and `src/lib/staffRoles.ts` so the Owner can never be locked out.
  - `setStaffAccess` explicitly rejects any attempt to revoke, suspend, or strip the `owner` role from the primary Owner account (`failed-precondition`).
- **Public Customer Surface**:
  - Root `/` (Customer App) is public for browsing menu, Daily Offers, cart, and order tracking.
  - All staff portals (`/admin`, `/counter`, `/waiter`, `/rider`) render a strict authentication gate until the user signs in with an authorized, active Gmail account.

---

## 2. Multi-Role Gmail RBAC (`authorizedEmails`)

Staff access is governed by documents in `authorizedEmails/{lowercaseEmail}`:

```json
{
  "id": "staff@gmail.com",
  "email": "staff@gmail.com",
  "name": "Ali Counter",
  "role": "counter",
  "roles": ["counter", "waiter"],
  "canManageOffers": true,
  "canReleaseTables": true,
  "status": "active",
  "active": true,
  "updatedAt": "2026-12-18T02:00:00.000Z"
}
```

- **Valid Roles (8)**: `owner`, `manager`, `accountant`, `counter`, `cashier`, `waiter`, `kitchen`, `rider`.
- **Granular Capability Flags**:
  - `canManageOffers`: Allows a delegated Counter staff member to create/edit/publish `dailyOffers` and upload offer images.
  - `canReleaseTables`: Allows a delegated Waiter to release/clear tables (otherwise table release is restricted to Admin/Counter).
- **Backward Compatibility**: `resolveEffectiveRoles()` (`src/lib/staffRoles.ts`) merges legacy single `role` and multi-role `roles[]` without requiring destructive migrations.

---

## 3. Real-Time Revocation & Defense in Depth

When the Owner changes a staff member's status to `suspended` or `revoked`:

1. **Immediate Firestore Rule Denial**: `firestore.rules` verifies `active == true && status == 'active'` directly against `authorizedEmails/{email}` on every read/write, immediately blocking access even before an ID token expires.
2. **Real-Time Client Snapshot Lockout**: Active staff portals subscribe to their own `authorizedEmails/{email}` document via `onSnapshot` and immediately lock the UI and sign the user out if `active !== true` or `status !== 'active'`.
3. **Cloud Functions Token Revocation (`setStaffAccess`)**:
   - Clears custom claims (`roles: []`, `active: false`, `admin: false`, `canManageOffers: false`, `canReleaseTables: false`).
   - Calls `auth.revokeRefreshTokens(uid)` to invalidate existing refresh tokens.
   - Writes an immutable audit record to `permissionAuditLogs`.

---

## 4. Backend-Enforced Firestore & Storage Rules

- **Firestore (`firestore.rules`)**:
  - Enforces role-scoped access to `orders`, `customers`, `khataTransactions`, `tables`, `dailyOffers`, `printJobs`, `authorizedEmails`, and `restaurantSettings`.
  - Enforces append-only immutability (`allow update, delete: if false`) on `khataTransactions`, `permissionAuditLogs`, and `orders/{orderId}/events`.
  - Strips public access to staff directories, financial reports, and internal operational settings.
- **Cloud Storage (`storage.rules`)**:
  - Uses Owner email check + Firebase Auth custom claims (`active`, `admin`, `canManageOffers`) provisioned by `setStaffAccess`.
  - Enforces `image/*` MIME type and `< 5 MB` upload limit on `/dailyOffers/{offerId}/{fileName}` and `/menu/{allPaths=**}`.
  - Denies all other paths by default (`match /{allPaths=**} { allow read, write: if false; }`).

---

## 5. Private PIN Isolation

- Sensitive administrative PINs (`deletePinCode` used for order deletion, payment ledger reversals/refunds, and over-limit Khata overrides) are isolated in **`restaurantSettings/default/private/config`**.
- `firestore.rules` restricts `restaurantSettings/default/private/config` strictly to Owner/Admin accounts.
- Public storefront data is served separately from `publicSettings` (containing zero PINs, internal notes, or staff emails).

---

## 6. Cloud Functions Custom Claims (`functions/src/index.ts`)

`setStaffAccess` sets the following Firebase Auth custom claims on each staff user:
- `roles`: `string[]` (empty array when suspended/revoked)
- `active`: `boolean`
- `admin`: `boolean` (`true` for active `owner`, `manager`, `accountant`, `cashier`, `kitchen`)
- `canManageOffers`: `boolean`
- `canReleaseTables`: `boolean`

Additionally, `onOrderStatusChangeAudit` listens to `orders/{orderId}` updates on the server and writes tamper-proof `server_status_transition_audit` events to `orders/{orderId}/events`.

---

## 7. Role Permission Matrix

| Capability | Customer (`/`) | Rider (`/rider`) | Waiter (`/waiter`) | Kitchen (`/counter`) | Counter / Cashier (`/counter`) | Accountant (`/admin`) | Manager (`/admin`) | Owner (All) |
| --- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| Browse Menu & Active Daily Offers | Yes | Yes | Yes | Yes | Yes | Yes | Yes | Yes |
| Place Public Online Order | Yes | — | — | — | — | — | — | — |
| Access `/admin` Portal | No | No | No | No | No | Yes | Yes | Yes |
| Access `/counter` Portal | No | No | No | Yes | Yes | No | Yes | Yes |
| Access `/waiter` Portal | No | No | Yes | No | No | No | Yes | Yes |
| Access `/rider` Portal | No | Yes | No | No | No | No | Yes | Yes |
| Create Table Dine-In Orders | No | No | Yes | No | Yes | No | Yes | Yes |
| Release / Clear Occupied Tables | No | No | Only if `canReleaseTables` | No | Yes | No | Yes | Yes |
| Collect Split/Partial Payments & Khata | No | COD Only | No | No | Yes | Read | Yes | Yes |
| Thermal Printing (RawBT / USB / LAN) | **Blocked** | **Blocked** | Yes (KOT / Table) | Yes (KOT) | Yes (All) | No | Yes | Yes |
| Manage Daily Offers (`dailyOffers`) | No | No | No | No | Only if `canManageOffers` | No | Yes | Yes |
| Delete Orders / Reverse Payments (PIN) | No | No | No | No | No (PIN required) | No | With PIN | Yes |
| Manage Staff RBAC (`authorizedEmails`) | No | No | No | No | No | No | No | **Owner Only** |
