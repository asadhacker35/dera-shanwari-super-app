# Dera Shanwari Super Admin Lock — Security Architecture

## 1. Exclusive Master Super Admin Identity
Only a single verified Google account holds Master Super Admin authority across the entire Dera Shanwari Super App:

- **Super Admin Email**: `derashanwarirestaurantfastfood@gmail.com`
- **Verification**: Case-normalized via `trim().toLowerCase()`, requires `emailVerified === true` (and `email_verified == true` in Firebase ID tokens/rules), and rejects any token with `superAdmin === false`.
- Misspelled variants (e.g. `derashanwariresturantfastfood@gmail.com`), unverified accounts, `localStorage` flags, and offline bypasses are strictly denied everywhere.

## 2. Defense-in-Depth Enforcement Layers

### Frontend (`src/`)
- `src/firebase.ts`: Exposes `SUPER_ADMIN_EMAIL = PRIMARY_OWNER_EMAIL` and `isSuperAdminEmail(email)` with strict exact matching.
- `src/context/AdminDataContext.tsx`:
  - Disables offline POS bypass (`isOfflinePosMode = false` and clears `dera_offline_pos_mode_v1` on mount).
  - Requires live Firebase Auth resolution plus `emailVerified === true`, `isSuperAdminEmail(user.email)`, and `superAdminClaim !== false` for `isOwner`, `isFullAdminProfile`, and `isAuthorizedAdmin`.
  - Strips `'owner'` role escalation attempts from non-owner `admins/{uid}` or staff records and locks all administrative mutations (`grantOrUpdateStaffEmail`, `setStaffEmailStatus`, `rejectStaffRequest`, `deleteOrderWithCleanup`, `deleteRiderProfile`, `deleteCustomerRecord`, `closeCurrentBusinessDay`, `adminEmergencyOrderOverride`, `updateCustomerCreditLimit`, `runLegacyOrdersMigration`, `runDryRunMenuAudit`) exclusively to Super Admin.
- `src/components/LoginScreen.tsx` & `src/App.tsx`: Removes offline local POS login bypass and renders an explicit Access Denied screen (`data-testid="admin-access-denied"`) for any non-Super-Admin authenticated account on `/admin` or `/?mode=admin`.
- `src/lib/staffRoles.ts` & `src/lib/aiAgentEngine.ts`: Locks `hasPortalAccess(..., 'admin', isOwner)` and financial/sales report capabilities (`canViewSalesAndReports`) strictly to `isOwner === true`.

### Express Backend (`server.ts`)
- Verifies incoming Bearer ID tokens via Firebase Admin SDK (`getAuth().verifyIdToken`) with Identity Toolkit `accounts:lookup` fallback and explicit test hooks for automated verification.
- Enforces `requireSuperAdmin` on `GET /api/auth/verify-super-admin`, `POST /api/ai/enrich-menu-item`, and `GET /api/source-catalog/refresh`.
- Blocks `rider` access to `POST /api/ai/manager`, strips all financial/expense/cash-session totals from AI Manager context for non-owners, and overrides `get_sales_report` / `get_inventory_status` actions for non-owners.

### Cloud Functions (`functions/src/index.ts`)
- Locks `setStaffAccess` strictly to verified `derashanwarirestaurantfastfood@gmail.com` callers, rejects assigning the `owner` role to any non-owner email, and sets `superAdmin: true` and `admin: true` claims exclusively for the Master Super Admin.
- Provides `syncSuperAdminClaim` (`us-east1`) to establish and refresh the Master Super Admin custom claims and registry record.

### Firebase Security Rules (`firestore.rules`, `database/firestore.rules`, `storage.rules`)
- Defines `isSuperAdmin()` (`isOwnerEmail()` + `!('superAdmin' in request.auth.token) || request.auth.token.superAdmin == true`) and locks `isAdmin()` exclusively to `isSuperAdmin()`.
- Restricts `authorizedEmails`, `admins`, `permissionAuditLogs`, `auditLogs`, `restaurantSettings/private`, `menuCategories`, `menuItems`, `inventoryItems`, `stockMovements`, `suppliers`, `expenses`, `cashSessions`, `staff`, `attendance`, `backupLogs`, `aiActionLogs`, order deletions, and `/menu/**` storage writes exclusively to `isSuperAdmin()`.
- Preserves operational least-privilege access for authorized Counter/Manager (`orders`, `tables`, `heldSales`, `khataTransactions`, `riderAssignments`), Waiter (`dine_in` orders and occupying tables), Rider (assigned deliveries and own location), and Customer (`customer_web` orders and public menu/offers reads).
