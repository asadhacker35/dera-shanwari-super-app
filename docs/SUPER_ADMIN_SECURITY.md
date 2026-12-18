# Dera Shanwari — Super Admin Lock & Recovery Runbook

## Master Super Admin Identity

Only one verified Google account is authorized to access the Admin Portal, financial reports, staff permissions, menu administration, and privileged backend operations:

- **Email**: `derashanwarirestaurantfastfood@gmail.com`
- **Custom Claim**: `superAdmin: true` (assigned exclusively by server-side Firebase Admin SDK)

All other accounts (including Counter, Waiter, Rider, Manager, Accountant, Cashier, Kitchen, Customer, and misspelled email variants) are denied Admin Portal access (`Access Denied — Super Admin Only`), cannot write `authorizedEmails` permissions, cannot inspect financial metrics, and cannot escalate their own claims or roles.

## Enforcement Layers

1. **Client Gate (`src/firebase.ts`, `src/lib/staffRoles.ts`, `src/context/AdminDataContext.tsx`, `src/components/LoginScreen.tsx`, `src/App.tsx`)**
   - `isSuperAdminEmail()` enforces exact trimmed lowercase equality against `derashanwarirestaurantfastfood@gmail.com`.
   - Offline/localStorage Admin bypasses are disabled; `localStorage` caches never grant `isOwner` or `isAuthorizedAdmin`.
   - Live Firebase ID token claims (`getIdTokenResult()`) reject any session where `superAdmin === false`.

2. **Express Backend (`server.ts`)**
   - Verifies Firebase ID tokens with `firebase-admin/auth` (`verifyIdToken`).
   - Enforces `requireSuperAdmin` middleware (`403 SUPER_ADMIN_ONLY`) on `/api/auth/verify-super-admin`, `/api/ai/enrich-menu-item`, and `/api/source-catalog/refresh`.
   - Strips financial metrics and blocks `get_sales_report` / `get_inventory_status` actions on `/api/ai/manager` for all non-Super-Admin callers.

3. **Firebase Security Rules (`firestore.rules`, `database/firestore.rules`, `storage.rules`)**
   - `isSuperAdmin()` requires `request.auth.token.email_verified == true`, exact lowercase email `derashanwarirestaurantfastfood@gmail.com`, and `(!('superAdmin' in request.auth.token) || request.auth.token.superAdmin == true)`.
   - `authorizedEmails/{emailKey}` writes, `admins/{uid}` writes, financial collections (`expenses`, `cashSessions`, `staff`, `attendance`, `backupLogs`, `aiActionLogs`, `inventoryItems`, `stockMovements`, `suppliers`), menu writes, settings writes, and order deletion are locked strictly to `isSuperAdmin()`.
   - Non-Super-Admin accounts cannot receive `'owner'` role or modify `authorizedEmails` role/status fields.

4. **Cloud Functions (`functions/src/index.ts`)**
   - `setStaffAccess`: verifies caller is `derashanwarirestaurantfastfood@gmail.com`, assigns `superAdmin: false` and `admin: false` for all non-owner staff, and revokes refresh tokens when staff access is suspended/revoked.
   - `syncSuperAdminClaim`: initializes or restores `{ superAdmin: true, admin: true, roles: ['owner'], active: true }` exclusively for the authenticated Master Super Admin.

## Recovering or Assigning the `superAdmin: true` Custom Claim

Option A — Call the deployed `syncSuperAdminClaim` HTTPS Callable while signed in as `derashanwarirestaurantfastfood@gmail.com`.

Option B — Run an authenticated Firebase Admin SDK script using Application Default Credentials (no static private keys stored in repo):

```ts
import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';

initializeApp({ projectId: 'gen-lang-client-0720723059' });
const user = await getAuth().getUserByEmail('derashanwarirestaurantfastfood@gmail.com');
await getAuth().setCustomUserClaims(user.uid, {
  roles: ['owner'],
  canManageOffers: true,
  canReleaseTables: true,
  active: true,
  admin: true,
  superAdmin: true,
});
```
