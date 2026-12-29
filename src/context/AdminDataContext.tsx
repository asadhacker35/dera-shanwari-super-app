import React, {createContext, useCallback, useContext, useEffect, useMemo, useRef, useState} from 'react';
import {
  getRedirectResult,
  onAuthStateChanged,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  type User,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import sourceCatalog from '../data/sourceCatalog.json';
import {
  auth,
  authPersistenceReady,
  db,
  formatStaffFriendlyError,
  googleProvider,
  handleFirestoreError,
  isFirestoreInternalError,
  isPrimaryOwnerEmail,
  isSuperAdminEmail,
  logFirestoreDiagnostic,
  OperationType,
} from '../firebase';
import {useOnlineStatus} from '../hooks/usePWA';
import {LANGUAGE_CHANGE_EVENT, readStoredLanguage, setAppLanguage} from '../lib/i18n';
import {playConfiguredAlertSound, type StaffAlertPortal} from '../lib/alertSounds';
import {apiUrl} from '../lib/apiClient';
import {
  buildDailyReportRecord,
  getBusinessCycleBounds,
  resolveOpeningCashPkr,
  type BusinessCycleBounds,
} from '../lib/businessDay';
import {compareDateDesc, getKarachiDateKey, normalizePkPhone, toSafeDate, toSafeIsoString} from '../lib/format';
import {getTableActiveOrder} from '../lib/counterOperations';
import {buildMarkServedPatches} from '../lib/dineInTracking';
import {
  applyDefaultCatalogVariants,
  clearWorkspaceSnapshot,
  getDefaultOfflineCatalog,
  getDefaultOfflineTablesAndFloors,
  readCachedAdminSession,
  readCachedWaiterSession,
  readShiftStartedAt,
  readWorkspaceSnapshot,
  writeCachedAdminSession,
  writeCachedWaiterSession,
  writeWorkspaceSnapshot,
} from '../lib/localCache';
import {
  getNotificationPermissionState,
  registerNotificationServiceWorker,
  requestSystemNotificationPermission,
  showSystemNotification,
  type SystemNotificationPermission,
} from '../lib/notifications';
import {
  buildCounterNewOrderNotification,
  buildCustomerKitchenSentNotification,
  buildCustomerOrderUpdateNotification,
  buildCustomerRiderAssignedNotification,
} from '../lib/lifecycleNotifications';
import {
  subscribeForegroundFcmMessages,
  syncPortalPushRegistration,
  triggerCustomerOrderUpdatePush,
  triggerNewOfferPushNotification,
  unregisterPortalPush,
} from '../lib/pushNotifications';
import {clearAllFastSessionMarkers} from '../lib/fastAuthSession';
import {
  enqueueOfflineOp,
  getOfflineOps,
  isPermanentSyncError,
  markOfflineOpDeadLetter,
  removeOfflineOp,
  setOfflineQueueOwner,
  resetOfflineOpForRetry,
  setOfflineOpStatus,
  sortOfflineOpsByDependency,
  updateOfflineOpRetry,
  type OfflineQueuedOp,
} from '../lib/offlineQueue';
import {
  hasCachedCounterAccess,
  mergePendingOfflineOpsIntoOrders,
  mergePendingOfflineOpsIntoTables,
  resolveOfflineStaffProfile,
} from '../lib/offlinePosSession';
import {checkServerConnectivity, patchSyncHistoryEntry, planOfflineFlush} from '../lib/offlineSyncEngine';
import {assertPairingAllowsSync} from '../lib/devicePairing';
import {
  getLastSqlClientError,
  isSqlClientTransientError,
  sqlAddOrderEvent,
  sqlDeleteOrder,
  sqlFetchOrders,
  sqlFetchPrintJobs,
  sqlGetOrder,
  sqlMergeCustomerTableItems,
  sqlPatchOrder,
  sqlPatchRiderAssignment,
  sqlUpsertOrder,
  sqlUpsertPrintJob,
  sqlUpsertRiderAssignment,
} from '../lib/sqlOrdersClient';
import {mergeUnifiedOrderLists} from '../lib/supabaseOrderMapper';
import {subscribeSupabaseOperationalChanges} from '../lib/supabaseRealtimeBridge';
import {
  checkLocalPrintBridge,
  connectSerialPrinter,
  DEFAULT_RECEIPT_TEMPLATE,
  disconnectSerialPrinter,
  formatReceiptText,
  getSerialPrinterStatus,
  mergeReceiptTemplate,
  sendToLocalPrintBridge,
  sendToSerialPrinter,
  triggerSystemPrintWindow,
} from '../lib/printer';
import {downloadDailyReportArchivePdf} from '../lib/reports';
import {
  attachFirestoreDocIdentity,
  buildOrderStageTransitionPatch,
  guardAgainstStaleOrderSyncPatch,
  resolveOrderDocId,
  validateOrderStatusTransition,
  type CounterTargetStage,
} from '../lib/orderDocumentRef';
import {normalizeOrderDoc as normalizeOrderFields} from '../lib/orderNormalizer';
import {
  buildKhataTransactionRecord,
  buildPaymentLedgerEntry,
  buildReversalLedgerEntry,
  computeOrderPaymentSummary,
  evaluateCustomerCreditLimit,
  evaluateSyncStatus,
  validatePaymentEntries,
  type PaymentRowInput,
  type SyncHealthState,
} from '../lib/paymentLedger';
import {
  buildSafeRiderAssignmentPushPayload,
  evaluateCodHandover,
  getOperationalStateRank,
  getOrCreateDeviceId,
  isIncomingNewOrderStatus,
  isValidStaffEmailFormat,
  isVerifiedOnlinePaid,
  normalizeAuthorizedEmailKey,
  resolveOperationalState,
} from '../lib/orderStateMachine';
import {buildLegacyOrderMigrationPlan} from '../lib/legacyMigration';
import {
  deleteDailyOfferFromFirestore,
  saveDailyOfferToFirestore,
  subscribeAllDailyOffers,
  subscribePublicDailyOffers,
} from '../lib/offers';
import {
  buildDefaultPermissionsForRoles,
  canStaffManageOffers,
  hasPortalAccess,
  hasStaffPermission,
  isRecordActive,
  pickPrimaryRole,
  resolveEffectiveRoles,
  toAdminRoleOrNull,
} from '../lib/staffRoles';
import {
  buildPendingStaffRecord,
  buildStaffApprovalNotification,
  pendingApprovalMessage,
  staffApprovalNotificationId,
  type StaffApprovalPortal,
} from '../lib/staffApproval';
import {
  clearAdminOrderCache,
  loadAdminOrderCache,
  saveAdminOrderCache,
  type AdminOrdersCacheStatus,
} from '../lib/adminOrderCache';
import {
  extractDeletedKeysFromAuditLog,
  extractOrderIdentityKeys,
  filterOutTombstonedOrders,
  getDeletedOrderTombstoneIds,
  isOrderTombstoned,
  recordDeletedOrderTombstones,
} from '../lib/deletedOrderTombstones';
import {
  CACHE_TTL_POLICIES,
  clearAllCachesForUid,
  clearAllPrivateCaches,
  mergeOrdersMonotonic,
  readScopedCache,
  writeScopedCache,
} from '../lib/persistentCache';
import {
  mergeTablesWithPrivateReservations,
  normalizeTableReservation,
  privateReservationDocData,
  reservationFromPrivateDoc,
  splitTableReservationWrite,
  stripTableReservation,
  TABLE_PRIVATE_RESERVATION_DOC_ID,
  tablePrivateReservationPath,
} from '../lib/tableReservationPrivate';
import type {
  AdminUser,
  AiActionLog,
  AttendanceRecord,
  AuthorizedStaffEmail,
  BackupLog,
  CashSession,
  CustomSaleRecord,
  CustomerRecord,
  DailyOffer,
  DailyReportRecord,
  DeviceSyncRecord,
  DiningTable,
  DiningTableReservation,
  ExpenseRecord,
  Floor,
  HeldSale,
  IncompleteReason,
  InventoryItem,
  KhataTransaction,
  KhataTransactionType,
  LanguageMode,
  MenuCategory,
  MenuItem,
  NotificationLog,
  OrderLineItem,
  OrderRecord,
  OrderReview,
  PaymentLedgerEntry,
  PermissionAuditLog,
  SecurityAlert,
  PrintJob,
  RestaurantSettings,
  RiderAssignment,
  RiderDeviceToken,
  RiderRecord,
  RiderSOS,
  StaffRoleOption,
  StaffAccessStatus,
  StaffMember,
  StockMovement,
  SupplierRecord,
  WaiterRecord,
} from '../types';

export interface ToastMessage {
  id: string;
  type: 'info' | 'success' | 'warning' | 'error';
  text: string;
}

export interface DryRunSummary {
  liveCategories: number;
  liveItems: number;
  legacyCounts: Record<string, number>;
  totalToRemove: number;
  incomingCategories: number;
  incomingItems: number;
  checkedAt: string;
}

const DEFAULT_SETTINGS: RestaurantSettings = {
  id: 'default',
  name: 'Dera Shanwari',
  urduName: 'دیره شنوار',
  descriptor: 'Restaurant and Fast Food',
  logoUrl: sourceCatalog.brandLogoUrl || '',
  officialWhatsApp: '',
  phone: '',
  address: '',
  openingHours: '',
  deliveryAreas: '',
  taxPercent: 0,
  defaultDeliveryFeePkr: 150,
  deliveryFeePresets: [100, 150, 200],
  allowCustomDeliveryFee: true,
  paymentMethods: ['Cash', 'EasyPaisa', 'JazzCash', 'Bank Transfer', 'Card'],
  receiptFooter: 'Thank you for dining with Dera Shanwari!',
  prepTargetMinutes: 20,
  language: 'en',
  printerPaperWidth: '80mm',
  autoPrintOnAccept: false,
  autoPrintWebOrders: true,
  localBridgeUrl: 'http://127.0.0.1:18080',
  receiptTemplate: DEFAULT_RECEIPT_TEMPLATE,
  easypaisaNumber: '',
  easypaisaTitle: 'Dera Shanwari Restaurant',
  jazzcashNumber: '',
  jazzcashTitle: 'Dera Shanwari Restaurant',
  dailyClosingTime: '12:00',
  deletePinCode: '',
  autoGenerateDailyPdf: true,
  lastDayClosedAt: '',
  openingCashPkr: 0,
  customerWebUrl: 'https://derashanwariss.cc.cd',
};

// Zahid sakht hukum (27 Dec 2026): total sale, payment record aur
// complete/clear order sirf Admin. Ye filter backend (server endpoint,
// Firestore rules, Supabase RLS) ke saath aakhri hifazat hai taake cache,
// snapshot ya direct fallback se bhi purana hisaab ghair-Admin ko na mile.
const SALES_HISTORY_ADMIN_ONLY_STATUSES = ['completed', 'cancelled', 'delivered'];
const RUNNING_ORDER_STATUSES = ['new', 'pending', 'accepted', 'preparing', 'ready', 'dispatched'];
const KITCHEN_TICKET_STATUSES = ['new', 'pending', 'accepted', 'preparing', 'ready'];

interface OrderRoleScope {
  isAdmin: boolean;
  isWaiterOnly: boolean;
  waiterName: string;
  isKitchenOnly: boolean;
  isOperational: boolean;
}

function filterOrdersForRoleScope(list: OrderRecord[], scope: OrderRoleScope): OrderRecord[] {
  if (scope.isAdmin) return list;
  return list.filter((order) => {
    const status = String(order.status || '').toLowerCase();
    const codStillDue =
      status === 'delivered' &&
      scope.isOperational &&
      !scope.isWaiterOnly &&
      !scope.isKitchenOnly &&
      order.paymentStatus !== 'paid' &&
      Number(order.remainingBalancePkr ?? (order.totalPkr || 0) - (order.paidPkr || 0)) > 0;
    if (!codStillDue && SALES_HISTORY_ADMIN_ONLY_STATUSES.includes(status)) return false;
    if (codStillDue) return true;
    if (scope.isWaiterOnly) {
      return (
        order.orderType === 'dine_in' &&
        RUNNING_ORDER_STATUSES.includes(status) &&
        Boolean(scope.waiterName) &&
        String(order.serverName || '').trim() === scope.waiterName
      );
    }
    if (scope.isKitchenOnly) return KITCHEN_TICKET_STATUSES.includes(status);
    if (scope.isOperational) return RUNNING_ORDER_STATUSES.includes(status);
    return false;
  });
}

interface AdminDataContextValue {
  authReady: boolean;
  user: User | null;
  currentAuthRecord: AuthorizedStaffEmail | null;
  adminProfile: AdminUser | null;
  waiterProfile: WaiterRecord | null;
  waiterProfileLoaded: boolean;
  isOwner: boolean;
  isAuthorizedAdmin: boolean;
  isCounterStaff: boolean;
  isCounterAuthorized: boolean;
  isApprovedWaiter: boolean;
  isWaiterStaff: boolean;
  isRiderStaff: boolean;
  canManageOffers: boolean;
  assignedRoles: StaffRoleOption[];
  isOfflinePosMode: boolean;
  authError: string | null;
  signInWithGoogle: () => Promise<void>;
  signInWithGoogleRedirect: () => Promise<void>;
  submitWaiterProfileUpdate: (name: string, phone?: string) => Promise<void>;
  enterOfflinePosMode: () => void;
  exitOfflinePosMode: () => void;
  logout: () => Promise<void>;

  isOnline: boolean;
  isSyncing: boolean;
  pendingSyncCount: number;
  failedOrderOpsCount: number;
  lastSyncedAt: string | null;
  lastSyncError: string | null;
  syncHealthState: {state: SyncHealthState; label: string};
  shiftStartedAt: string;
  flushSyncQueue: (forceRetry?: boolean) => Promise<void>;
  retryFailedOrderSync: (orderId?: string) => Promise<void>;

  serialPrinterConnected: boolean;
  serialPrinterName: string | null;
  bridgeOnline: boolean;
  connectDirectPrinter: () => Promise<boolean>;
  disconnectDirectPrinter: () => Promise<void>;
  checkPrintBridgeStatus: () => Promise<boolean>;

  language: LanguageMode;
  setLanguage: (lang: LanguageMode) => void;

  settings: RestaurantSettings;
  admins: AdminUser[];
  authorizedEmails: AuthorizedStaffEmail[];
  permissionAuditLogs: PermissionAuditLog[];
  securityAlerts: SecurityAlert[];
  dailyOffers: DailyOffer[];
  riderDevices: RiderDeviceToken[];
  categories: MenuCategory[];
  menuItems: MenuItem[];
  floors: Floor[];
  tables: DiningTable[];
  heldSales: HeldSale[];
  orders: OrderRecord[];
  printJobs: PrintJob[];
  customers: CustomerRecord[];
  khataTransactions: KhataTransaction[];
  waiters: WaiterRecord[];
  riders: RiderRecord[];
  riderAssignments: RiderAssignment[];
  riderSOS: RiderSOS[];
  inventoryItems: InventoryItem[];
  stockMovements: StockMovement[];
  suppliers: SupplierRecord[];
  expenses: ExpenseRecord[];
  cashSessions: CashSession[];
  customSales: CustomSaleRecord[];
  staff: StaffMember[];
  attendance: AttendanceRecord[];
  notifications: NotificationLog[];
  backupLogs: BackupLog[];
  aiActionLogs: AiActionLog[];
  reviews: OrderReview[];
  dailyReports: DailyReportRecord[];
  deviceSyncStates: DeviceSyncRecord[];
  businessCycle: BusinessCycleBounds;

  overdueKitchenOrders: OrderRecord[];
  dismissedAlarmIds: string[];
  dismissKitchenAlarm: (orderId: string) => void;
  incomingWebAlerts: OrderRecord[];
  dismissIncomingWebAlert: (orderId: string) => void;
  audioUnlocked: boolean;
  unlockAudio: () => void;
  playAlertSound: (kind: 'kitchen_overdue' | 'new_order') => void;
  notificationPermission: SystemNotificationPermission;
  enableSystemNotifications: () => Promise<SystemNotificationPermission>;
  pendingPrintPreview: {order: OrderRecord; mode: 'both' | 'kitchen' | 'customer' | 'kitchen_addon'} | null;
  closePrintPreview: () => void;
  printOrderReceipts: (order: OrderRecord, mode?: 'both' | 'kitchen' | 'customer' | 'kitchen_addon') => Promise<boolean>;
  executeDirectPrint: (order: OrderRecord, mode?: 'both' | 'kitchen' | 'customer' | 'kitchen_addon') => Promise<boolean>;
  assignRiderToOrder: (
    order: OrderRecord,
    rider: RiderRecord,
    options?: {allowReassign?: boolean},
  ) => Promise<void>;
  confirmRiderCashAtCounter: (
    assignment: RiderAssignment,
    options?: {confirmedAmountPkr?: number; note?: string; markDisputed?: boolean},
  ) => Promise<void>;
  bumpOrderIncomplete: (
    order: OrderRecord,
    reason: IncompleteReason,
    notes?: string,
  ) => Promise<void>;
  resolveBumpedOrder: (
    order: OrderRecord,
    resolution: 'reopen_preparing' | 'cancel' | 'resolve_refunded',
    note?: string,
  ) => Promise<void>;
  reportDeviceSyncHeartbeat: (
    appRole: DeviceSyncRecord['appRole'],
    overridePendingCount?: number,
  ) => Promise<void>;
  grantOrUpdateStaffEmail: (input: {
    email: string;
    name: string;
    role: AuthorizedStaffEmail['role'];
    roles?: StaffRoleOption[];
    canManageOffers?: boolean;
    canReleaseTables?: boolean;
    permissions?: AuthorizedStaffEmail['permissions'];
    notes?: string;
  }) => Promise<void>;
  setStaffEmailStatus: (
    emailKey: string,
    status: StaffAccessStatus,
    reason?: string,
  ) => Promise<void>;
  revokeStaffEmail: (emailKey: string, reason: string) => Promise<void>;
  reviewSecurityAlert: (alertId: string, status: 'reviewed' | 'dismissed') => Promise<void>;
  approveStaffRequest: (input: {
    email: string;
    name: string;
    roles: StaffRoleOption[];
    canManageOffers?: boolean;
    canReleaseTables?: boolean;
    notes?: string;
    sourceUid?: string;
    sourceType?: 'waiter' | 'rider' | 'email';
  }) => Promise<void>;
  rejectStaffRequest: (input: {
    email: string;
    name?: string;
    reason: string;
    sourceUid?: string;
    sourceType?: 'waiter' | 'rider' | 'email';
  }) => Promise<void>;
  saveDailyOffer: (input: Omit<DailyOffer, 'createdBy' | 'createdAt' | 'updatedAt' | 'updatedBy'>) => Promise<void>;
  deleteDailyOffer: (offerId: string) => Promise<void>;
  toggleDailyOfferPublished: (offerId: string, published: boolean) => Promise<void>;
  adminEmergencyOrderOverride: (
    order: OrderRecord,
    patch: {
      status: OrderRecord['status'];
      operationalState?: OrderRecord['operationalState'];
      paymentStatus?: OrderRecord['paymentStatus'];
      releaseTable?: boolean;
    },
    reason: string,
  ) => Promise<void>;
  counterEditOrderItems: (params: {
    order: OrderRecord;
    updatedItems: OrderLineItem[];
    reason: string;
    adminPin?: string;
  }) => Promise<{ok: boolean; message: string; updatedOrder?: OrderRecord}>;
  markDineInOrderServed: (order: OrderRecord) => Promise<{ok: boolean; message: string}>;
  runLegacyOrdersMigration: () => Promise<{
    scanned: number;
    updatedCount: number;
    flaggedReviewCount: number;
  }>;
  deleteOrderWithCleanup: (order: OrderRecord, reason?: string) => Promise<void>;
  deleteRiderProfile: (riderId: string, reason?: string) => Promise<{ok: boolean; message: string}>;
  deleteCustomerRecord: (customerId: string, reason?: string) => Promise<{ok: boolean; message: string}>;
  closeCurrentBusinessDay: (downloadPdf?: boolean) => Promise<DailyReportRecord>;

  ordersTotalCount: number | null;
  hasMoreOrders: boolean;
  isLoadingMoreOrders: boolean;
  ordersCacheStatus: AdminOrdersCacheStatus;
  ordersCacheLoadedFromIdb: boolean;
  ordersCacheLastSyncedAt: string | null;
  loadMoreOrders: () => Promise<number>;
  refreshOrdersNow: () => Promise<OrderRecord[]>;
  patchLocalTables: (patches: Array<{tableId: string; patch: Partial<DiningTable>}>) => void;
  transitionOrderStage: (
    order: OrderRecord,
    targetStage: CounterTargetStage,
  ) => Promise<{
    ok: boolean;
    alreadyHandled?: boolean;
    notFound?: boolean;
    offlineQueued?: boolean;
    docId?: string;
    toStatus?: OrderRecord['status'];
    orderRevision?: number;
    message?: string;
  }>;

  collectOrderPayment: (params: {
    order: OrderRecord;
    payments: PaymentRowInput[];
    moveRemainingToKhata?: boolean;
    customerId?: string;
    customerName?: string;
    customerPhone?: string;
    adminOverridePin?: string;
    note?: string;
    completeOrderAfter?: boolean;
    tableId?: string;
    discountPkr?: number;
  }) => Promise<{
    ok: boolean;
    message: string;
    updatedOrder?: OrderRecord;
    offlineQueued?: boolean;
  }>;

  reverseOrderPaymentEntry: (params: {
    order: OrderRecord;
    entryId: string;
    reason: string;
    adminPin: string;
    isRefund?: boolean;
  }) => Promise<{ok: boolean; message: string; updatedOrder?: OrderRecord}>;

  recordKhataOperation: (params: {
    customerId: string;
    customerName?: string;
    customerPhone?: string;
    type: KhataTransactionType;
    amountPkr: number;
    orderId?: string;
    orderNumber?: string;
    paymentMethod?: string;
    referenceNote?: string;
    adminPin?: string;
  }) => Promise<{ok: boolean; message: string; transaction?: KhataTransaction}>;

  updateCustomerCreditLimit: (params: {
    customerId: string;
    creditLimitPkr: number;
    creditStatus?: CustomerRecord['creditStatus'];
  }) => Promise<void>;

  toasts: ToastMessage[];
  pushToast: (type: ToastMessage['type'], text: string) => void;
  dismissToast: (id: string) => void;

  safeSetDoc: (
    collectionName: string,
    docId: string,
    data: Record<string, unknown>,
    options?: {awaitCloud?: boolean},
  ) => Promise<void>;
  safeUpdateDoc: (collectionName: string, docId: string, data: Record<string, unknown>) => Promise<void>;
  safeDeleteDoc: (collectionName: string, docId: string) => Promise<void>;
  setOpeningCashAmount: (amountPkr: number) => Promise<void>;

  seedInitialFloorsAndTables: () => Promise<void>;
  runDryRunMenuAudit: () => Promise<DryRunSummary>;
  executeMenuResetAndImport: (confirmPhrase: string) => Promise<{deleted: number; importedCategories: number; importedItems: number}>;
}

const AdminDataContext = createContext<AdminDataContextValue | null>(null);

function stripUndefined<T extends Record<string, unknown>>(obj: T): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj ?? {})) {
    if (v !== undefined && k !== 'pendingSync' && k !== 'firestoreDocId') out[k] = v;
  }
  return out;
}

// Zahid 29 Dec approval flow: naya sign-in pending record + Admin
// notification record + Admin push request. Teeno idempotent hain,
// deterministic notification id aur server push dedupe se dohra nahi banta.
const staffApprovalPushRequested = new Set<string>();

async function notifyAdminOfPendingStaffRequest(params: {
  user: User;
  email: string;
  portal: StaffApprovalPortal;
}): Promise<void> {
  const {user, email, portal} = params;
  const notification = buildStaffApprovalNotification({
    uid: user.uid,
    email,
    name: user.displayName,
    portal,
  });
  // Pehli dafa create hoga. Dobara sign-in par ye update banega jo rules
  // pending user ko nahi dete, is liye khamoshi se ruk jayega, dohra nahi banega.
  await setDoc(
    doc(db, 'notifications', staffApprovalNotificationId(user.uid, portal)),
    notification,
  ).catch(() => {});

  const pushKey = `${user.uid}:${portal}`;
  if (staffApprovalPushRequested.has(pushKey)) return;
  staffApprovalPushRequested.add(pushKey);
  try {
    const idToken = await user.getIdToken();
    await fetch(apiUrl('/api/notifications/staff-approval-request'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({portal}),
    });
  } catch {
    // Push na jaye to bhi pending record aur Admin notification record
    // Staff Access mein maujood hai. Agli sign-in par push dobara try hoga.
    staffApprovalPushRequested.delete(pushKey);
  }
}

function normalizeOrderDoc(id: string, raw: Record<string, unknown>): OrderRecord {
  return attachFirestoreDocIdentity(id, normalizeOrderFields(id, raw));
}

const OPERATIONAL_SETTINGS_KEYS = [
  'id',
  'name',
  'urduName',
  'descriptor',
  'logoUrl',
  'officialWhatsApp',
  'phone',
  'address',
  'openingHours',
  'deliveryAreas',
  'receiptFooter',
  'easypaisaNumber',
  'easypaisaTitle',
  'jazzcashNumber',
  'jazzcashTitle',
  'taxPercent',
  'defaultDeliveryFeePkr',
  'prepTargetMinutes',
  'autoPrintWebOrders',
  'dailyClosingTime',
  'autoGenerateDailyPdf',
  'customerWebUrl',
  'riderCanAcceptDecline',
  'deliveryFeePresets',
  'allowCustomDeliveryFee',
  'paymentMethods',
  'language',
  'printerPaperWidth',
  'autoPrintOnAccept',
  'localBridgeUrl',
  'receiptTemplate',
  'pauseOnlineOrders',
  'pauseOnlineOrdersMessage',
  'autoAcceptSeconds',
  'kitchenModeEnabled',
  'autoAssignRiderWhenReady',
  'minDeliveryOrderPkr',
  'blockedPhones',
  'updatedAt',
] as const;

const PRIVATE_SETTINGS_KEYS = [
  'deletePinCode',
  'openingCashPkr',
  'lastDayClosedAt',
  'dailyClosingTime',
  'autoGenerateDailyPdf',
  'riderCommissionText',
  'updatedBy',
  'updatedAt',
] as const;

function toOperationalSettingsDoc(
  raw: Record<string, unknown>,
  fallbackName = 'Dera Shanwari',
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of OPERATIONAL_SETTINGS_KEYS) {
    if (raw[key] !== undefined) out[key] = raw[key];
  }
  const cleanName = typeof out.name === 'string' && out.name.trim() ? out.name.trim() : fallbackName;
  out.name = cleanName.slice(0, 120);
  out.id = 'default';
  if (typeof out.urduName === 'string') out.urduName = out.urduName.slice(0, 120);
  if (typeof out.descriptor === 'string') out.descriptor = out.descriptor.slice(0, 160);
  if (typeof out.logoUrl === 'string') out.logoUrl = out.logoUrl.slice(0, 1000);
  if (typeof out.officialWhatsApp === 'string') out.officialWhatsApp = out.officialWhatsApp.slice(0, 32);
  if (typeof out.phone === 'string') out.phone = out.phone.slice(0, 32);
  if (typeof out.address === 'string') out.address = out.address.slice(0, 300);
  if (typeof out.openingHours === 'string') out.openingHours = out.openingHours.slice(0, 160);
  if (typeof out.deliveryAreas === 'string') out.deliveryAreas = out.deliveryAreas.slice(0, 500);
  if (typeof out.receiptFooter === 'string') out.receiptFooter = out.receiptFooter.slice(0, 300);
  if (typeof out.easypaisaNumber === 'string') out.easypaisaNumber = out.easypaisaNumber.slice(0, 32);
  if (typeof out.easypaisaTitle === 'string') out.easypaisaTitle = out.easypaisaTitle.slice(0, 120);
  if (typeof out.jazzcashNumber === 'string') out.jazzcashNumber = out.jazzcashNumber.slice(0, 32);
  if (typeof out.jazzcashTitle === 'string') out.jazzcashTitle = out.jazzcashTitle.slice(0, 120);
  if (typeof out.dailyClosingTime === 'string') out.dailyClosingTime = out.dailyClosingTime.slice(0, 10);
  if (typeof out.customerWebUrl === 'string') out.customerWebUrl = out.customerWebUrl.slice(0, 500);
  if (typeof out.localBridgeUrl === 'string') out.localBridgeUrl = out.localBridgeUrl.slice(0, 200);
  if (out.taxPercent !== undefined) {
    out.taxPercent = Math.min(100, Math.max(0, Number(out.taxPercent) || 0));
  }
  if (out.defaultDeliveryFeePkr !== undefined) {
    out.defaultDeliveryFeePkr = Math.min(50000, Math.max(0, Number(out.defaultDeliveryFeePkr) || 0));
  }
  if (out.prepTargetMinutes !== undefined) {
    out.prepTargetMinutes = Math.min(180, Math.max(1, Number(out.prepTargetMinutes) || 20));
  }
  if (typeof out.pauseOnlineOrdersMessage === 'string') {
    out.pauseOnlineOrdersMessage = out.pauseOnlineOrdersMessage.slice(0, 240);
  }
  if (out.autoAcceptSeconds !== undefined) {
    out.autoAcceptSeconds = Math.min(300, Math.max(0, Math.round(Number(out.autoAcceptSeconds) || 0)));
  }
  if (out.minDeliveryOrderPkr !== undefined) {
    out.minDeliveryOrderPkr = Math.min(50000, Math.max(0, Math.round(Number(out.minDeliveryOrderPkr) || 0)));
  }
  if (Array.isArray(out.blockedPhones)) {
    out.blockedPhones = out.blockedPhones
      .map((p) => String(p || '').trim())
      .filter(Boolean)
      .slice(0, 200);
  }
  return out;
}

function toPrivateSettingsDoc(
  raw: Record<string, unknown>,
  actorEmail?: string | null,
): Record<string, unknown> | null {
  let hasPrivateField = false;
  const out: Record<string, unknown> = {};
  for (const key of PRIVATE_SETTINGS_KEYS) {
    if (raw[key] !== undefined) {
      out[key] = raw[key];
      if (key === 'deletePinCode' || key === 'openingCashPkr' || key === 'lastDayClosedAt' || key === 'riderCommissionText') {
        hasPrivateField = true;
      }
    }
  }
  if (!hasPrivateField) return null;
  if (typeof out.deletePinCode === 'string') out.deletePinCode = out.deletePinCode.slice(0, 16);
  if (out.openingCashPkr !== undefined) {
    out.openingCashPkr = Math.min(50000000, Math.max(0, Number(out.openingCashPkr) || 0));
  }
  if (typeof out.lastDayClosedAt === 'string') out.lastDayClosedAt = out.lastDayClosedAt.slice(0, 64);
  if (typeof out.dailyClosingTime === 'string') out.dailyClosingTime = out.dailyClosingTime.slice(0, 10);
  if (typeof out.riderCommissionText === 'string') out.riderCommissionText = out.riderCommissionText.slice(0, 200);
  if (actorEmail) out.updatedBy = actorEmail.slice(0, 200);
  out.updatedAt = typeof raw.updatedAt === 'string' ? raw.updatedAt.slice(0, 64) : new Date().toISOString();
  return out;
}

function toPublicSettingsDoc(raw: Partial<RestaurantSettings> & Record<string, unknown>): Record<string, unknown> {
  const safeStr = (val: unknown, maxLen: number): string | undefined =>
    typeof val === 'string' ? val.slice(0, maxLen) : undefined;
  return stripUndefined({
    id: 'default',
    name: (safeStr(raw.name, 120) || DEFAULT_SETTINGS.name).trim() || DEFAULT_SETTINGS.name,
    urduName: safeStr(raw.urduName, 120),
    descriptor: safeStr(raw.descriptor, 160),
    logoUrl: safeStr(raw.logoUrl, 1000),
    officialWhatsApp: safeStr(raw.officialWhatsApp, 32),
    phone: safeStr(raw.phone, 32),
    address: safeStr(raw.address, 300),
    openingHours: safeStr(raw.openingHours, 160),
    deliveryAreas: safeStr(raw.deliveryAreas, 500),
    receiptFooter: safeStr(raw.receiptFooter, 300),
    easypaisaNumber: safeStr(raw.easypaisaNumber, 32),
    easypaisaTitle: safeStr(raw.easypaisaTitle, 120),
    jazzcashNumber: safeStr(raw.jazzcashNumber, 32),
    jazzcashTitle: safeStr(raw.jazzcashTitle, 120),
    taxPercent: raw.taxPercent !== undefined ? Math.min(100, Math.max(0, Number(raw.taxPercent) || 0)) : undefined,
    defaultDeliveryFeePkr:
      raw.defaultDeliveryFeePkr !== undefined
        ? Math.min(50000, Math.max(0, Number(raw.defaultDeliveryFeePkr) || 0))
        : undefined,
    prepTargetMinutes:
      raw.prepTargetMinutes !== undefined
        ? Math.min(180, Math.max(1, Number(raw.prepTargetMinutes) || 20))
        : undefined,
    customerWebUrl: safeStr(raw.customerWebUrl, 500) || DEFAULT_SETTINGS.customerWebUrl,
    pauseOnlineOrders: typeof raw.pauseOnlineOrders === 'boolean' ? raw.pauseOnlineOrders : undefined,
    pauseOnlineOrdersMessage: safeStr(raw.pauseOnlineOrdersMessage, 240),
    kitchenModeEnabled: typeof raw.kitchenModeEnabled === 'boolean' ? raw.kitchenModeEnabled : undefined,
    minDeliveryOrderPkr:
      raw.minDeliveryOrderPkr !== undefined
        ? Math.min(50000, Math.max(0, Math.round(Number(raw.minDeliveryOrderPkr) || 0)))
        : undefined,
    updatedAt: safeStr(raw.updatedAt, 64) || new Date().toISOString(),
  });
}

export const AdminDataProvider: React.FC<{
  children: React.ReactNode;
  disableAutoPrint?: boolean;
  // Kis app se sign-in hua, pending darkhwast isi portal ki banti hai.
  portal?: StaffApprovalPortal;
}> = ({children, disableAutoPrint = false, portal = 'counter'}) => {
  const isOnline = useOnlineStatus();
  const initialCachedSession = useMemo(() => readCachedAdminSession(), []);
  const initialCachedWaiterSession = useMemo(() => readCachedWaiterSession(), []);
  const initialPortalScope: 'admin' | 'counter' | 'waiter' = disableAutoPrint
    ? initialCachedWaiterSession && !initialCachedSession
      ? 'waiter'
      : 'counter'
    : 'admin';
  const initialCacheUid = initialCachedSession?.uid || initialCachedWaiterSession?.uid || null;
  const initialSnapshot = useMemo(
    () =>
      initialCacheUid
        ? readWorkspaceSnapshot({uid: initialCacheUid, portal: initialPortalScope})
        : null,
    [initialCacheUid, initialPortalScope],
  );
  const fallbackCatalog = useMemo(() => getDefaultOfflineCatalog(), []);
  const fallbackLayout = useMemo(() => getDefaultOfflineTablesAndFloors(), []);
  // Instant zero-loading launch ONLY for standalone Waiter App when offline; Admin portal always requires live Firebase verification
  const hasCachedWaiterSession = Boolean(
    initialCachedWaiterSession && initialCachedWaiterSession.status === 'approved',
  );
  const isOfflinePosMode = false;
  useEffect(() => {
    try {
      localStorage.removeItem('dera_offline_pos_mode_v1');
    } catch {
      // ignore storage errors
    }
  }, []);
  const sessionRestoredRef = useRef<boolean>(false);
  const autoRequestedWaiterUidRef = useRef<string | null>(null);
  const syncingRef = useRef<boolean>(false);
  const deletingOrderIdsRef = useRef<Set<string>>(new Set());
  const inFlightOrderWritesRef = useRef<Map<string, Promise<void>>>(new Map());
  const queuedDocKeysRef = useRef<Set<string>>(new Set());
  const settledOrderGuardsRef = useRef<Map<string, number>>(new Map());
  const freedTableGuardsRef = useRef<Map<string, {orderIds: Set<string>; expiresAt: number}>>(new Map());

  // Instant zero-loading launch for standalone Counter POS & Waiter App when cached session exists
  const hasCachedCounterSession = Boolean(
    initialCachedSession &&
      hasCachedCounterAccess({
        uid: initialCachedSession.uid,
        email: initialCachedSession.email,
        name: initialCachedSession.name,
        role: initialCachedSession.role,
        roles: initialCachedSession.roles,
        canManageOffers: initialCachedSession.canManageOffers,
        canReleaseTables: initialCachedSession.canReleaseTables,
        active: initialCachedSession.active,
      }),
  );

  const [authReady, setAuthReady] = useState<boolean>(
    () => disableAutoPrint && (hasCachedWaiterSession || hasCachedCounterSession),
  );
  const [superAdminClaim, setSuperAdminClaim] = useState<boolean | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [adminProfile, setAdminProfile] = useState<AdminUser | null>(() =>
    initialCachedSession
      ? {
          uid: initialCachedSession.uid,
          email: initialCachedSession.email,
          name: initialCachedSession.name,
          role: initialCachedSession.role,
          roles: initialCachedSession.roles,
          canManageOffers: initialCachedSession.canManageOffers,
          canReleaseTables: initialCachedSession.canReleaseTables,
          active: initialCachedSession.active,
        }
      : null,
  );
  const [waiterProfile, setWaiterProfile] = useState<WaiterRecord | null>(() =>
    initialCachedWaiterSession
      ? {
          id: initialCachedWaiterSession.uid,
          uid: initialCachedWaiterSession.uid,
          email: initialCachedWaiterSession.email,
          name: initialCachedWaiterSession.name,
          phone: initialCachedWaiterSession.phone,
          photoUrl: initialCachedWaiterSession.photoUrl,
          status: 'approved',
        }
      : null,
  );
  const [waiterProfileLoaded, setWaiterProfileLoaded] = useState<boolean>(
    () => hasCachedWaiterSession,
  );
  const [authError, setAuthError] = useState<string | null>(null);
  const [loggedOutExplicitly, setLoggedOutExplicitly] = useState(false);
  const loggedOutExplicitlyRef = useRef<boolean>(false);
  const disableAutoPrintRef = useRef<boolean>(disableAutoPrint);
  const hasCachedWaiterSessionRef = useRef<boolean>(hasCachedWaiterSession);
  const authorizedWaiterEmailRef = useRef<boolean>(false);
  const publicSettingsSyncedOnceRef = useRef<boolean>(false);
  useEffect(() => {
    loggedOutExplicitlyRef.current = loggedOutExplicitly;
  }, [loggedOutExplicitly]);
  useEffect(() => {
    disableAutoPrintRef.current = disableAutoPrint;
  }, [disableAutoPrint]);
  useEffect(() => {
    hasCachedWaiterSessionRef.current = hasCachedWaiterSession;
  }, [hasCachedWaiterSession]);

  const [isSyncing, setIsSyncing] = useState(false);
  const [pendingSyncCount, setPendingSyncCount] = useState(0);
  const [failedOrderOpsCount, setFailedOrderOpsCount] = useState(0);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(() => initialSnapshot?.lastSyncedAt ?? null);
  const [lastSyncError, setLastSyncError] = useState<string | null>(null);
  const [shiftFallbackStart] = useState<string>(() => readShiftStartedAt());
  const [serialPrinterConnected, setSerialPrinterConnected] = useState(false);
  const [serialPrinterName, setSerialPrinterName] = useState<string | null>(null);
  const [bridgeOnline, setBridgeOnline] = useState(false);
  const [language, setLanguageState] = useState<LanguageMode>(() => readStoredLanguage());
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [incomingWebAlerts, setIncomingWebAlerts] = useState<OrderRecord[]>([]);
  const [pendingPrintPreview, setPendingPrintPreview] = useState<{
    order: OrderRecord;
    mode: 'both' | 'kitchen' | 'customer' | 'kitchen_addon';
  } | null>(null);

  const [settings, setSettings] = useState<RestaurantSettings>(
    () => initialSnapshot?.settings || DEFAULT_SETTINGS,
  );
  const [admins, setAdmins] = useState<AdminUser[]>(() => initialSnapshot?.admins || []);
  const [authorizedEmails, setAuthorizedEmails] = useState<AuthorizedStaffEmail[]>([]);
  const [permissionAuditLogs, setPermissionAuditLogs] = useState<PermissionAuditLog[]>([]);
  const [securityAlerts, setSecurityAlerts] = useState<SecurityAlert[]>([]);
  const [dailyOffers, setDailyOffers] = useState<DailyOffer[]>([]);
  const [currentAuthRecord, setCurrentAuthRecord] = useState<AuthorizedStaffEmail | null>(null);
  const [riderDevices, setRiderDevices] = useState<RiderDeviceToken[]>([]);
  const [categories, setCategories] = useState<MenuCategory[]>(() =>
    initialSnapshot?.categories?.length ? initialSnapshot.categories : fallbackCatalog.categories,
  );
  const [menuItems, setMenuItems] = useState<MenuItem[]>(() =>
    initialSnapshot?.menuItems?.length ? initialSnapshot.menuItems : fallbackCatalog.menuItems,
  );
  const [floors, setFloors] = useState<Floor[]>(() =>
    initialSnapshot?.floors?.length ? initialSnapshot.floors : fallbackLayout.floors,
  );
  const [tables, setTables] = useState<DiningTable[]>(() =>
    (initialSnapshot?.tables?.length ? initialSnapshot.tables : fallbackLayout.tables).map(
      (tbl) => stripTableReservation(tbl),
    ),
  );
  // Fix Team E: reservation naam/phone sirf tables/{id}/private/reservation
  // mein hai. Staff listener yahan jama karke mergedTables mein merge karta
  // hai, table doc aur QR customer ko naam/phone kabhi nahi milta.
  const [privateTableReservations, setPrivateTableReservations] = useState<
    Record<string, DiningTableReservation | null>
  >({});
  const legacyReservationMigrationRef = useRef<Map<string, number>>(new Map());
  const privateTableReservationsRef = useRef(privateTableReservations);
  privateTableReservationsRef.current = privateTableReservations;
  const canWritePrivateReservationRef = useRef(false);
  const [heldSales, setHeldSales] = useState<HeldSale[]>(() => initialSnapshot?.heldSales || []);
  const [orders, setOrders] = useState<OrderRecord[]>(() =>
    (initialSnapshot?.orders || []).map((o, idx) =>
      normalizeOrderDoc(
        String(o?.id || o?.firestoreDocId || `cached_ord_${idx}`),
        (o && typeof o === 'object' ? o : {}) as unknown as Record<string, unknown>,
      ),
    ),
  );
  const [ordersTotalCount, setOrdersTotalCount] = useState<number | null>(null);
  const [hasMoreOrders] = useState<boolean>(false);
  const [isLoadingMoreOrders] = useState<boolean>(false);
  const [ordersCacheStatus, setOrdersCacheStatus] = useState<AdminOrdersCacheStatus>('loading_initial');
  const [ordersCacheLoadedFromIdb, setOrdersCacheLoadedFromIdb] = useState<boolean>(false);
  const [ordersCacheLastSyncedAt, setOrdersCacheLastSyncedAt] = useState<string | null>(null);
  const ordersRef = useRef<OrderRecord[]>(orders);
  const activeAdminCacheUidRef = useRef<string | null>(initialCacheUid);
  const lastAuthUidRef = useRef<string | null>(initialCacheUid);
  const firestoreFallbackOrdersRef = useRef<OrderRecord[]>([]);
  const firestoreOrdersActiveRef = useRef<boolean>(false);
  const lastSupabaseOrdersRef = useRef<OrderRecord[] | null>(null);
  const backfilledFirestoreOrderIdsRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    ordersRef.current = orders;
  }, [orders]);
  const [printJobs, setPrintJobs] = useState<PrintJob[]>(() =>
    (initialSnapshot?.printJobs || []).map((j) => ({
      ...j,
      jobType: j?.jobType || 'customer_receipt',
      status: j?.status || 'printed',
    })),
  );
  const [customers, setCustomers] = useState<CustomerRecord[]>(() =>
    (initialSnapshot?.customers || []).map((c) => ({
      ...c,
      creditStatus: c?.creditStatus || 'good',
    })),
  );
  const [khataTransactions, setKhataTransactions] = useState<KhataTransaction[]>(() =>
    (initialSnapshot?.khataTransactions || []).map((k) => ({
      ...k,
      type: k?.type || 'credit_charge',
    })),
  );
  const [waiters, setWaiters] = useState<WaiterRecord[]>(() => initialSnapshot?.waiters || []);
  const [riders, setRiders] = useState<RiderRecord[]>(() => initialSnapshot?.riders || []);
  const [riderAssignments, setRiderAssignments] = useState<RiderAssignment[]>(() =>
    (initialSnapshot?.riderAssignments || []).map((r) => ({
      ...r,
      status: r?.status || 'assigned',
    })),
  );
  const [riderSOS, setRiderSOS] = useState<RiderSOS[]>(() => initialSnapshot?.riderSOS || []);
  const [inventoryItems, setInventoryItems] = useState<InventoryItem[]>(
    () => initialSnapshot?.inventoryItems || [],
  );
  const [stockMovements, setStockMovements] = useState<StockMovement[]>(
    () => initialSnapshot?.stockMovements || [],
  );
  const [suppliers, setSuppliers] = useState<SupplierRecord[]>(() => initialSnapshot?.suppliers || []);
  const [expenses, setExpenses] = useState<ExpenseRecord[]>(() => initialSnapshot?.expenses || []);
  const [cashSessions, setCashSessions] = useState<CashSession[]>(() => initialSnapshot?.cashSessions || []);
  const [customSales, setCustomSales] = useState<CustomSaleRecord[]>(() => initialSnapshot?.customSales || []);
  const [staff, setStaff] = useState<StaffMember[]>(() => initialSnapshot?.staff || []);
  const [attendance, setAttendance] = useState<AttendanceRecord[]>(() => initialSnapshot?.attendance || []);
  const [notifications, setNotifications] = useState<NotificationLog[]>(
    () => initialSnapshot?.notifications || [],
  );
  const [backupLogs, setBackupLogs] = useState<BackupLog[]>(() => initialSnapshot?.backupLogs || []);
  const [aiActionLogs, setAiActionLogs] = useState<AiActionLog[]>([]);
  const [deviceSyncStates, setDeviceSyncStates] = useState<DeviceSyncRecord[]>([]);
  const [reviews, setReviews] = useState<OrderReview[]>(() => {
    try {
      const raw = localStorage.getItem('dera_admin_reviews_cache_v1');
      return raw ? (JSON.parse(raw) as OrderReview[]) : [];
    } catch {
      return [];
    }
  });
  const [localDailyReports, setLocalDailyReports] = useState<DailyReportRecord[]>(() => {
    try {
      const raw = localStorage.getItem('dera_daily_reports_archive_v1');
      return raw ? (JSON.parse(raw) as DailyReportRecord[]) : [];
    } catch {
      return [];
    }
  });

  const [nowTick, setNowTick] = useState(() => Date.now());
  const [dismissedAlarmIds, setDismissedAlarmIds] = useState<string[]>([]);
  const alarmedOnceRef = useRef<Set<string>>(new Set());
  const audioCtxRef = useRef<AudioContext | null>(null);
  const [audioUnlocked, setAudioUnlocked] = useState(false);

  const ordersBootstrappedRef = useRef(false);
  const autoPrintedIdsRef = useRef<Set<string>>(
    (() => {
      try {
        const raw = localStorage.getItem('dera_autoprinted_orders_v1');
        return raw ? new Set<string>(JSON.parse(raw) as string[]) : new Set<string>();
      } catch {
        return new Set<string>();
      }
    })(),
  );

  const playAlertSound = useCallback((kind: 'kitchen_overdue' | 'new_order') => {
    try {
      const AudioCtx =
        window.AudioContext || (window as unknown as {webkitAudioContext: typeof AudioContext}).webkitAudioContext;
      if (!AudioCtx) return;
      if (!audioCtxRef.current) {
        audioCtxRef.current = new AudioCtx();
      }
      const ctx = audioCtxRef.current;
      if (ctx.state === 'suspended') {
        void ctx.resume();
      }

      const modeParam =
        typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('mode') : null;
      const portal: StaffAlertPortal =
        modeParam === 'counter' ? 'counter' : modeParam === 'waiter' ? 'waiter' : 'admin';

      playConfiguredAlertSound({
        portal,
        kind,
        ctx,
      });
      setAudioUnlocked(ctx.state === 'running');
    } catch {
      // autoplay blocked prior to user interaction
    }
  }, []);

  const unlockAudio = useCallback(() => {
    try {
      const AudioCtx =
        window.AudioContext || (window as unknown as {webkitAudioContext: typeof AudioContext}).webkitAudioContext;
      if (!AudioCtx) return;
      if (!audioCtxRef.current) {
        audioCtxRef.current = new AudioCtx();
      }
      if (audioCtxRef.current.state === 'suspended') {
        void audioCtxRef.current.resume().then(() => setAudioUnlocked(true));
      } else {
        setAudioUnlocked(true);
      }
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    const onFirstGesture = () => {
      unlockAudio();
    };
    window.addEventListener('pointerdown', onFirstGesture, {once: true});
    window.addEventListener('keydown', onFirstGesture, {once: true});
    return () => {
      window.removeEventListener('pointerdown', onFirstGesture);
      window.removeEventListener('keydown', onFirstGesture);
    };
  }, [unlockAudio]);

  const pushToast = useCallback((type: ToastMessage['type'], text: string) => {
    const id = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev.slice(-4), {id, type, text}]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((item) => item.id !== id));
    }, 5200);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const isOwner = Boolean(
    !loggedOutExplicitly &&
      user?.email &&
      user.emailVerified &&
      isSuperAdminEmail(user.email) &&
      superAdminClaim !== false,
  );
  const assignedRoles = useMemo<StaffRoleOption[]>(() => {
    if (isOwner) return ['owner'];
    if (isRecordActive(currentAuthRecord)) {
      return resolveEffectiveRoles(currentAuthRecord).filter((r) => r !== 'owner');
    }
    if (adminProfile?.active) {
      return resolveEffectiveRoles({role: adminProfile.role, roles: adminProfile.roles}).filter(
        (r) => r !== 'owner',
      );
    }
    if (waiterProfile?.status === 'approved') {
      return ['waiter'];
    }
    return [];
  }, [isOwner, currentAuthRecord, adminProfile, waiterProfile]);

  const isCounterStaff = Boolean(
    !loggedOutExplicitly &&
      !isOwner &&
      user &&
      user.emailVerified &&
      ((currentAuthRecord && hasPortalAccess(currentAuthRecord, 'counter', false)) ||
        (!currentAuthRecord && hasCachedCounterAccess(adminProfile))),
  );
  const isWaiterStaff = Boolean(
    !loggedOutExplicitly &&
      (isOwner ||
        hasPortalAccess(currentAuthRecord, 'waiter', isOwner) ||
        assignedRoles.includes('waiter') ||
        waiterProfile?.status === 'approved'),
  );
  const isRiderStaff = Boolean(
    !loggedOutExplicitly &&
      (isOwner || hasPortalAccess(currentAuthRecord, 'rider', isOwner) || assignedRoles.includes('rider')),
  );
  const isAuthorizedAdmin = isOwner;
  // Sales history sirf Admin (owner). Manager/cashier/kitchen/waiter ko
  // context se bhi sirf chal raha order milega, completed kabhi nahi.
  const orderRoleScope = useMemo<OrderRoleScope>(
    () => ({
      isAdmin: isAuthorizedAdmin,
      isWaiterOnly: Boolean(
        !isAuthorizedAdmin &&
          !isCounterStaff &&
          (assignedRoles.includes('waiter') || waiterProfile?.status === 'approved'),
      ),
      waiterName: String(waiterProfile?.name || currentAuthRecord?.name || '').trim(),
      isKitchenOnly: Boolean(
        assignedRoles.includes('kitchen') &&
          !assignedRoles.some((r) => ['manager', 'counter', 'cashier'].includes(r)),
      ),
      isOperational: Boolean(
        isCounterStaff ||
          assignedRoles.some((r) => ['manager', 'counter', 'cashier', 'kitchen'].includes(r)),
      ),
    }),
    [isAuthorizedAdmin, isCounterStaff, assignedRoles, waiterProfile, currentAuthRecord],
  );
  const visibleOrders = useMemo(
    () => filterOrdersForRoleScope(orders, orderRoleScope),
    [orders, orderRoleScope],
  );
  const isCounterAuthorized = Boolean(
    isAuthorizedAdmin ||
      isCounterStaff ||
      (!loggedOutExplicitly &&
        user &&
        user.emailVerified &&
        (hasPortalAccess(currentAuthRecord, 'counter', isOwner) || hasCachedCounterAccess(adminProfile))),
  );
  const isApprovedWaiter = Boolean(
    !loggedOutExplicitly &&
      (isOwner ||
        isWaiterStaff ||
        waiterProfile?.status === 'approved'),
  );
  const canManageOffers = Boolean(
    !loggedOutExplicitly &&
      (isOwner ||
        canStaffManageOffers(currentAuthRecord, isOwner) ||
        Boolean(adminProfile?.active && adminProfile?.canManageOffers)),
  );
  const canSyncCloud = Boolean(
    user &&
      user.emailVerified &&
      (isOwner ||
        isRecordActive(currentAuthRecord) ||
        Boolean(adminProfile && adminProfile.active) ||
        waiterProfile?.status === 'approved'),
  );

  // Fix Team E: private reservation parhne ka haq rules ke mutabiq sirf
  // Admin/Counter/Waiter ko hai, likhne ka sirf Admin/Counter ko. Kitchen
  // aur Rider ko naam/phone nahi milega.
  const canReadPrivateReservation = Boolean(
    !loggedOutExplicitly &&
      user &&
      user.emailVerified &&
      assignedRoles.some((r) =>
        ['owner', 'manager', 'cashier', 'counter', 'waiter'].includes(r),
      ),
  );
  const canWritePrivateReservation = Boolean(
    !loggedOutExplicitly &&
      user &&
      user.emailVerified &&
      assignedRoles.some((r) => ['owner', 'manager', 'cashier', 'counter'].includes(r)),
  );
  canWritePrivateReservationRef.current = canWritePrivateReservation;
  const mergedTables = useMemo(
    () =>
      canReadPrivateReservation
        ? mergeTablesWithPrivateReservations(tables, privateTableReservations)
        : tables.map((tbl) => stripTableReservation(tbl)),
    [tables, privateTableReservations, canReadPrivateReservation],
  );
  const tableIdsKey = tables.map((tbl) => tbl.id).join('|');

  // Staff listener: har table ki private reservation alag doc se suno aur
  // mergedTables mein merge karo. CollectionGroup rules mein band hai,
  // is liye per-table doc listener hi sahi raasta hai.
  useEffect(() => {
    if (!canReadPrivateReservation || !tableIdsKey) {
      setPrivateTableReservations((prev) => (Object.keys(prev).length ? {} : prev));
      return;
    }
    const unsubs = tableIdsKey.split('|').filter(Boolean).map((tableId) =>
      onSnapshot(
        doc(db, 'tables', tableId, 'private', TABLE_PRIVATE_RESERVATION_DOC_ID),
        (snap) => {
          const reservation = snap.exists()
            ? reservationFromPrivateDoc(snap.data() as Record<string, unknown>)
            : null;
          setPrivateTableReservations((prev) =>
            JSON.stringify(prev[tableId] || null) === JSON.stringify(reservation)
              ? prev
              : {...prev, [tableId]: reservation},
          );
        },
        () => {
          // Permission ya network masla ho to naam/phone guess nahi hoga,
          // table reserved hi dikhegi, QR raasta mehfooz rahega.
          setPrivateTableReservations((prev) =>
            tableId in prev && prev[tableId] === null ? prev : {...prev, [tableId]: null},
          );
        },
      ),
    );
    return () => unsubs.forEach((stop) => stop());
  }, [canReadPrivateReservation, tableIdsKey]);

  // Purani reservation jo abhi table doc mein hai: Admin/Counter listener
  // usay pehle private doc mein likhe, phir table doc se reservedFor
  // delete kare. Is ke baad reserved table par QR verified chalega aur
  // activeOrderId milega. Waiter ye migration nahi karega, rules band hain.
  useEffect(() => {
    if (!canWritePrivateReservation || !isOnline) return;
    for (const tbl of tables) {
      const legacy = normalizeTableReservation(tbl.reservedFor);
      if (!legacy) continue;
      const guardKey = `${tbl.id}:${legacy.guestName}:${legacy.phone || ''}`;
      const lastTry = legacyReservationMigrationRef.current.get(guardKey) || 0;
      if (Date.now() - lastTry < 60_000) continue;
      legacyReservationMigrationRef.current.set(guardKey, Date.now());
      const nowIso = new Date().toISOString();
      const batch = writeBatch(db);
      batch.set(
        doc(db, 'tables', tbl.id, 'private', TABLE_PRIVATE_RESERVATION_DOC_ID),
        privateReservationDocData(privateTableReservations[tbl.id] || legacy, nowIso),
      );
      batch.update(doc(db, 'tables', tbl.id), {reservedFor: deleteField(), updatedAt: nowIso});
      void batch.commit().catch(() => {
        // Agli table snapshot par dobara koshish hogi, naam/phone tab tak
        // rules ki wajah se public ko nahi milega.
      });
    }
  }, [tables, privateTableReservations, canWritePrivateReservation, isOnline]);

  // Real-time subscription to centralized Daily Offers (scoped to published-only until Admin/Counter auth resolves)
  useEffect(() => {
    if (!authReady) return;
    if (isAuthorizedAdmin || isCounterAuthorized) {
      return subscribeAllDailyOffers((list) => {
        setDailyOffers(list);
      });
    }
    return subscribePublicDailyOffers((list) => {
      setDailyOffers(list);
    });
  }, [authReady, isAuthorizedAdmin, isCounterAuthorized]);

  useEffect(() => {
    document.documentElement.dir = language === 'ur' ? 'rtl' : 'ltr';
    document.documentElement.lang = language;
  }, [language]);

  const setLanguage = useCallback((lang: LanguageMode) => {
    // Team G: choice localStorage mein yaad, har portal wahi parhega.
    setLanguageState(setAppLanguage(lang));
  }, []);

  useEffect(() => {
    const onLanguageChange = () => setLanguageState(readStoredLanguage());
    window.addEventListener(LANGUAGE_CHANGE_EVENT, onLanguageChange);
    return () => window.removeEventListener(LANGUAGE_CHANGE_EVENT, onLanguageChange);
  }, []);

  useEffect(() => {
    const fastFallbackTimer = setTimeout(() => setAuthReady(true), 3000);
    let cancelled = false;
    let unsubAuth: (() => void) | null = null;

    const attachAuth = () => {
      if (cancelled) return;
      unsubAuth = onAuthStateChanged(auth, async (u) => {
        clearTimeout(fastFallbackTimer);
        setUser(u);
        setAuthError(null);
        const isDisableAutoPrint = disableAutoPrintRef.current;
        const hadCachedWaiter = hasCachedWaiterSessionRef.current;
        if (!u) {
          setSuperAdminClaim(null);
          if (loggedOutExplicitlyRef.current) {
            const prevUid = lastAuthUidRef.current;
            lastAuthUidRef.current = null;
            activeAdminCacheUidRef.current = null;
            sessionRestoredRef.current = false;
            setCurrentAuthRecord(null);
            setAdminProfile(null);
            setWaiterProfile(null);
            setWaiterProfileLoaded(false);
            setOrders([]);
            setCustomers([]);
            setKhataTransactions([]);
            setRiderAssignments([]);
            writeCachedAdminSession(null);
            writeCachedWaiterSession(null);
            clearWorkspaceSnapshot();
            if (prevUid) {
              void clearAdminOrderCache(prevUid).catch(() => {});
              void clearAllCachesForUid(prevUid).catch(() => {});
            }
          } else if (!hadCachedWaiter) {
            setCurrentAuthRecord(null);
            setAdminProfile(null);
            writeCachedAdminSession(null);
            setWaiterProfile(null);
            setWaiterProfileLoaded(true);
          }
          setAuthReady(true);
          return;
        }

        // Strict cross-account isolation: if Firebase Auth UID changed, purge previous user's private in-memory & cached state immediately
        if (lastAuthUidRef.current && lastAuthUidRef.current !== u.uid) {
          const prevUid = lastAuthUidRef.current;
          setOrders([]);
          setCustomers([]);
          setKhataTransactions([]);
          setPrintJobs([]);
          setExpenses([]);
          setCashSessions([]);
          setCustomSales([]);
          setStaff([]);
          setAttendance([]);
          setRiderAssignments([]);
          setOrdersCacheLoadedFromIdb(false);
          setOrdersCacheLastSyncedAt(null);
          setOrdersCacheStatus('loading_initial');
          writeCachedAdminSession(null);
          writeCachedWaiterSession(null);
          clearWorkspaceSnapshot();
          void clearAdminOrderCache(prevUid).catch(() => {});
          void clearAllCachesForUid(prevUid).catch(() => {});
        }
        lastAuthUidRef.current = u.uid;
        activeAdminCacheUidRef.current = u.uid;

        loggedOutExplicitlyRef.current = false;
        setLoggedOutExplicitly(false);
        try {
          localStorage.removeItem('dera_offline_pos_mode_v1');
        } catch {
          // ignore storage errors
        }
        const emailLower = normalizeAuthorizedEmailKey(u.email || '');
        let tokenSuperAdminClaim: boolean | null = null;
        if (u.emailVerified && isSuperAdminEmail(emailLower)) {
          try {
            const tokenResult = await u.getIdTokenResult();
            if (typeof tokenResult?.claims?.superAdmin === 'boolean') {
              tokenSuperAdminClaim = tokenResult.claims.superAdmin;
            }
          } catch {
            // Keep null if offline/token fetch fails while emailVerified & canonical email already match
          }
        }
        setSuperAdminClaim(tokenSuperAdminClaim);
        const ownerMatch = Boolean(u.emailVerified && isSuperAdminEmail(emailLower) && tokenSuperAdminClaim !== false);
        sessionRestoredRef.current = ownerMatch;

        const cachedOfflineStaff = resolveOfflineStaffProfile({
          uid: u.uid,
          emailVerified: u.emailVerified,
          isOwner: ownerMatch,
          cachedSession: readCachedAdminSession(),
        });

        if (ownerMatch) {
          const immediateProfile: AdminUser = {
            uid: u.uid,
            email: emailLower,
            name: u.displayName || 'Dera Shanwari Owner',
            role: 'owner',
            roles: ['owner'],
            canManageOffers: true,
            canReleaseTables: true,
            active: true,
          };
          setAdminProfile(immediateProfile);
          writeCachedAdminSession({...immediateProfile, cachedAt: new Date().toISOString()});
          setAuthReady(true);
        } else if (cachedOfflineStaff) {
          // Preserve verified Counter/Staff profile while offline or awaiting Firestore re-check
          // (Admin Portal remains strictly Owner-only via isAuthorizedAdmin === isOwner)
          setAdminProfile(cachedOfflineStaff);
        } else {
          setAdminProfile(null);
          writeCachedAdminSession(null);
        }

        if (!navigator.onLine) {
          const cachedWaiter = readCachedWaiterSession();
          if (cachedWaiter && cachedWaiter.uid === u.uid && cachedWaiter.status === 'approved') {
            setWaiterProfile({
              id: cachedWaiter.uid,
              uid: cachedWaiter.uid,
              email: cachedWaiter.email,
              name: cachedWaiter.name,
              phone: cachedWaiter.phone,
              photoUrl: cachedWaiter.photoUrl,
              status: 'approved',
            });
            setWaiterProfileLoaded(true);
          }
          setAuthReady(true);
          return;
        }

        try {
          // 1. Check Gmail-based staff authorization registry first (supports multi-role: Counter+Waiter, etc. + pending/revocation)
          if (emailLower && isValidStaffEmailFormat(emailLower) && !ownerMatch) {
            const emailAuthRef = doc(db, 'authorizedEmails', emailLower);
            const emailAuthSnap = await getDoc(emailAuthRef).catch(() => null);
            if (emailAuthSnap && emailAuthSnap.exists()) {
              const authData = {id: emailAuthSnap.id, ...(emailAuthSnap.data() as Omit<AuthorizedStaffEmail, 'id'>)};
              if (isRecordActive(authData)) {
                const strictUidLock = Boolean((authData as unknown as Record<string, unknown>).strictUidLock);
                if (strictUidLock && authData.uid && authData.uid.trim() !== '' && authData.uid !== u.uid) {
                  setCurrentAuthRecord(null);
                  setAdminProfile(null);
                  setWaiterProfile(null);
                  writeCachedAdminSession(null);
                  writeCachedWaiterSession(null);
                  setAuthError(
                    `Access Denied: This Gmail authorization (${emailLower}) is locked to a different Firebase Auth UID.`,
                  );
                  setAuthReady(true);
                  return;
                }
                const nowIso = new Date().toISOString();
                const effRoles = resolveEffectiveRoles(authData);
                const safePhotoUrl = (u.photoURL || authData.photoUrl || '').slice(0, 950);
                const boundRecord: AuthorizedStaffEmail = {
                  ...authData,
                  uid: u.uid,
                  photoUrl: safePhotoUrl || authData.photoUrl,
                  lastLoginAt: nowIso,
                  lastActivityAt: nowIso,
                  updatedAt: nowIso,
                };
                setCurrentAuthRecord(boundRecord);
                // Only Owner may mutate authorizedEmails per firestore.rules (non-owner staff read-only)
                if (ownerMatch) {
                  await updateDoc(emailAuthRef, {
                    uid: u.uid,
                    photoUrl: safePhotoUrl,
                    lastLoginAt: nowIso,
                    lastActivityAt: nowIso,
                    updatedAt: nowIso,
                  }).catch(() => {});
                }

                if (effRoles.includes('waiter')) {
                  authorizedWaiterEmailRef.current = true;
                  const approvedWaiter: WaiterRecord = {
                    id: u.uid,
                    uid: u.uid,
                    email: emailLower,
                    name: authData.name || u.displayName || 'Waiter',
                    photoUrl: u.photoURL || '',
                    status: 'approved',
                    lastSeenAt: nowIso,
                    updatedAt: nowIso,
                  };
                  setWaiterProfile(approvedWaiter);
                  setWaiterProfileLoaded(true);
                  writeCachedWaiterSession({
                    uid: u.uid,
                    email: approvedWaiter.email || '',
                    name: approvedWaiter.name,
                    photoUrl: approvedWaiter.photoUrl,
                    status: 'approved',
                    cachedAt: nowIso,
                  });
                } else {
                  authorizedWaiterEmailRef.current = false;
                }
                const adminRole = toAdminRoleOrNull(effRoles);
                if (adminRole && (hasPortalAccess(authData, 'admin', false) || hasPortalAccess(authData, 'counter', false))) {
                  const profile: AdminUser = {
                    uid: u.uid,
                    email: emailLower,
                    name: authData.name || u.displayName || 'Staff',
                    role: adminRole,
                    roles: effRoles,
                    canManageOffers: Boolean(authData.canManageOffers),
                    canReleaseTables: Boolean(authData.canReleaseTables),
                    active: true,
                  };
                  setAdminProfile(profile);
                  writeCachedAdminSession({...profile, cachedAt: nowIso});
                  setAuthReady(true);
                  return;
                }
                if (effRoles.includes('waiter') && isDisableAutoPrint) {
                  setAuthReady(true);
                  return;
                }
              } else if (authData.status === 'pending') {
                // Pending page hi rahega. Waiter profile waiter watcher sambhalta
                // hai taake purana approved waiter kisi aur portal ki pending
                // darkhwast se na toote.
                setCurrentAuthRecord(authData);
                setAdminProfile(null);
                writeCachedAdminSession(null);
                setAuthError(
                  pendingApprovalMessage(authData.requestedPortal || portal, emailLower),
                );
                void notifyAdminOfPendingStaffRequest({
                  user: u,
                  email: emailLower,
                  portal: authData.requestedPortal || portal,
                });
                setAuthReady(true);
                return;
              } else {
                // Explicitly suspended or revoked (reject bhi yahi hai):
                // access band, khud se nayi pending darkhwast nahi banegi.
                setCurrentAuthRecord(authData);
                setAdminProfile(null);
                setWaiterProfile(null);
                writeCachedAdminSession(null);
                writeCachedWaiterSession(null);
                setAuthError(
                  `Access Not Approved: This Gmail account (${emailLower}) has been deactivated by the Dera Shanwari Admin. ` +
                    'رسائی منظور نہیں ہوئی۔ ایڈمن نے اس اکاؤنٹ کی منظوری نہیں دی، اس لیے پورٹل تک رسائی بند ہے۔',
                );
                setAuthReady(true);
                return;
              }
            }
          }

          // 2. Fallback to legacy admins/{uid} collection
          const adminRef = doc(db, 'admins', u.uid);
          const found = await getDoc(adminRef);
          if (found.exists()) {
            const rawProfile = {uid: found.id, ...(found.data() as Omit<AdminUser, 'uid'>)};
            if (ownerMatch) {
              // Owner can NEVER be suspended, demoted, or locked out; replace legacy "Asad" owner label with "Nasir"
              const resolvedOwnerName =
                !rawProfile.name || /^asad(\b|\s)/i.test(rawProfile.name.trim())
                  ? 'Nasir'
                  : rawProfile.name.trim();
              const ownerProfile: AdminUser = {
                ...rawProfile,
                uid: u.uid,
                email: emailLower,
                name: resolvedOwnerName,
                role: 'owner',
                roles: ['owner'],
                canManageOffers: true,
                canReleaseTables: true,
                active: true,
              };
              setAdminProfile(ownerProfile);
              writeCachedAdminSession({...ownerProfile, cachedAt: new Date().toISOString()});
              if (!rawProfile.active || rawProfile.role !== 'owner' || rawProfile.name !== resolvedOwnerName) {
                const nowIso = new Date().toISOString();
                void setDoc(adminRef, {...ownerProfile, updatedAt: nowIso}, {merge: true}).catch(() => {});
                void setDoc(
                  doc(db, 'authorizedEmails', emailLower),
                  {email: emailLower, name: resolvedOwnerName, role: 'owner', roles: ['owner'], status: 'active', active: true, updatedAt: nowIso},
                  {merge: true},
                ).catch(() => {});
              }
            } else if (
              rawProfile.active &&
              rawProfile.role !== 'owner' &&
              (!Array.isArray(rawProfile.roles) || !rawProfile.roles.includes('owner'))
            ) {
              setAdminProfile(rawProfile);
              writeCachedAdminSession({...rawProfile, cachedAt: new Date().toISOString()});
            } else if (
              rawProfile.role === 'owner' ||
              (Array.isArray(rawProfile.roles) && rawProfile.roles.includes('owner'))
            ) {
              setAdminProfile(null);
              writeCachedAdminSession(null);
              setAuthError('Access Denied: Only the verified Master Super Admin may hold Owner privileges.');
            } else {
              setAdminProfile(null);
              writeCachedAdminSession(null);
              setAuthError('Your account has been deactivated by the Dera Shanwari Admin.');
            }
          } else if (ownerMatch) {
            const ownerName =
              !u.displayName || /^asad(\b|\s)/i.test(u.displayName.trim()) ? 'Nasir' : u.displayName.trim();
            const nowIso = new Date().toISOString();
            const ownerDoc: AdminUser = {
              uid: u.uid,
              email: emailLower,
              name: ownerName,
              role: 'owner',
              roles: ['owner'],
              canManageOffers: true,
              canReleaseTables: true,
              active: true,
              createdAt: nowIso,
              updatedAt: nowIso,
            };
            await setDoc(adminRef, ownerDoc, {merge: true}).catch(() => {});
            void setDoc(
              doc(db, 'authorizedEmails', emailLower),
              {email: emailLower, name: ownerName, role: 'owner', roles: ['owner'], status: 'active', active: true, updatedAt: nowIso},
              {merge: true},
            ).catch(() => {});
            setAdminProfile(ownerDoc);
            writeCachedAdminSession({...ownerDoc, cachedAt: nowIso});
          } else if (
            emailLower &&
            u.emailVerified &&
            isValidStaffEmailFormat(emailLower) &&
            !isPrimaryOwnerEmail(emailLower)
          ) {
            // Zahid 29 Dec: naya profile sign in pending mein Admin ke paas
            // jayega. Purana approved waiter/rider record ho to woh na toote,
            // us ke liye nayi pending darkhwast nahi banti.
            const [legacyWaiterSnap, legacyRiderSnap] = await Promise.all([
              getDoc(doc(db, 'waiters', u.uid)).catch(() => null),
              getDoc(doc(db, 'riders', u.uid)).catch(() => null),
            ]);
            const legacyApproved =
              legacyWaiterSnap?.data()?.status === 'approved' ||
              legacyRiderSnap?.data()?.status === 'approved';
            setAdminProfile(null);
            writeCachedAdminSession(null);
            if (legacyApproved) {
              setAuthError(
                'This Google account is approved for its own portal only. Ask Admin to grant this portal in Staff Access. ' +
                  'یہ اکاؤنٹ صرف اپنے پورٹل کے لیے منظور ہے۔ اس پورٹل کے لیے ایڈمن سے منظوری لیں۔',
              );
            } else {
              const pendingRecord = buildPendingStaffRecord({
                uid: u.uid,
                email: emailLower,
                name: u.displayName,
                photoUrl: u.photoURL,
                portal,
              });
              // Transaction: record pehle se ho to kabhi overwrite nahi,
              // purana approved staff pending mein nahi girega.
              const effectiveRecord = await runTransaction(db, async (tx) => {
                const ref = doc(db, 'authorizedEmails', emailLower);
                const existingSnap = await tx.get(ref);
                if (existingSnap.exists()) {
                  return {
                    id: existingSnap.id,
                    ...(existingSnap.data() as Omit<AuthorizedStaffEmail, 'id'>),
                  } as AuthorizedStaffEmail;
                }
                tx.set(
                  ref,
                  stripUndefined(pendingRecord as unknown as Record<string, unknown>),
                );
                return pendingRecord;
              });
              setCurrentAuthRecord(effectiveRecord);
              if (effectiveRecord.status !== 'pending') {
                setAuthError(
                  effectiveRecord.status === 'active' && effectiveRecord.active
                    ? 'Your access is approved. Please sign in again. آپ کی رسائی منظور ہے، دوبارہ سائن اِن کریں۔'
                    : 'Access Not Approved: Admin has not approved this account. رسائی منظور نہیں ہوئی۔',
                );
                setAuthReady(true);
                return;
              }
              setAuthError(pendingApprovalMessage(portal, emailLower));
              await notifyAdminOfPendingStaffRequest({user: u, email: emailLower, portal});
            }
          } else {
            setAdminProfile(null);
            writeCachedAdminSession(null);
            setAuthError(
              'This Google account is not authorized for Dera Shanwari staff access. ' +
                'یہ گوگل اکاؤنٹ ڈیرہ شنواری اسٹاف رسائی کے لیے منظور نہیں ہے۔',
            );
          }
        } catch (err) {
          if (ownerMatch) {
            const fallbackName =
              !u.displayName || /^asad(\b|\s)/i.test(u.displayName.trim()) ? 'Nasir' : u.displayName.trim();
            const fallbackProfile: AdminUser = {
              uid: u.uid,
              email: emailLower,
              name: fallbackName,
              role: 'owner',
              roles: ['owner'],
              canManageOffers: true,
              canReleaseTables: true,
              active: true,
            };
            setAdminProfile(fallbackProfile);
            writeCachedAdminSession({...fallbackProfile, cachedAt: new Date().toISOString()});
          } else if (cachedOfflineStaff) {
            // Transient network error while online check failed: keep cached non-owner Counter staff unlocked until next online revalidation
            setAdminProfile(cachedOfflineStaff);
          } else if (!sessionRestoredRef.current && !isDisableAutoPrint) {
            setAuthError(err instanceof Error ? err.message : 'Unable to verify staff role.');
          }
        } finally {
          setAuthReady(true);
        }
      });
    };

    void Promise.race([
      authPersistenceReady,
      new Promise<void>((resolve) => setTimeout(resolve, 350)),
    ]).finally(attachAuth);

    return () => {
      cancelled = true;
      clearTimeout(fastFallbackTimer);
      if (unsubAuth) unsubAuth();
    };
  }, [portal]);

  // Real-time session revalidation watcher: if Admin suspends/revokes a Gmail account, kick out immediately!
  useEffect(() => {
    if (!user || !user.emailVerified || !isOnline) return;
    const emailLower = normalizeAuthorizedEmailKey(user.email || '');
    if (!emailLower || isPrimaryOwnerEmail(emailLower) || !isValidStaffEmailFormat(emailLower)) return;

    const emailAuthRef = doc(db, 'authorizedEmails', emailLower);
    const unsub = onSnapshot(
      emailAuthRef,
      (snap) => {
        if (!snap.exists()) {
          // Record removed by Admin — immediately revoke any active non-owner session!
          sessionRestoredRef.current = false;
          setCurrentAuthRecord(null);
          setAdminProfile(null);
          setWaiterProfile(null);
          authorizedWaiterEmailRef.current = false;
          writeCachedAdminSession(null);
          writeCachedWaiterSession(null);
          clearWorkspaceSnapshot();
          setOrders([]);
          return;
        }
        const authData = {id: snap.id, ...(snap.data() as Omit<AuthorizedStaffEmail, 'id'>)};
        if (authData.uid && authData.uid.trim() !== '' && authData.uid !== user.uid) {
          sessionRestoredRef.current = false;
          setCurrentAuthRecord(null);
          setAdminProfile(null);
          setWaiterProfile(null);
          writeCachedAdminSession(null);
          writeCachedWaiterSession(null);
          clearWorkspaceSnapshot();
          setOrders([]);
          setAuthError(`Access Denied: UID mismatch for ${emailLower}.`);
          return;
        }
        if (authData.status === 'pending') {
          // Pending ko portal data bilkul nahi. Waiter profile waiter
          // watcher ke paas hai taake purana approved waiter na toote.
          setCurrentAuthRecord(authData);
          setAdminProfile(null);
          writeCachedAdminSession(null);
          clearWorkspaceSnapshot();
          setOrders([]);
          setAuthError(pendingApprovalMessage(authData.requestedPortal || portal, emailLower));
          return;
        }
        if (!isRecordActive(authData)) {
          sessionRestoredRef.current = false;
          setCurrentAuthRecord(authData);
          setAdminProfile(null);
          setWaiterProfile(null);
          writeCachedAdminSession(null);
          writeCachedWaiterSession(null);
          clearWorkspaceSnapshot();
          setOrders([]);
          setAuthError(
            `Access ${authData.status || 'revoked'}: Your Dera Shanwari authorization was revoked by Admin.`,
          );
          pushToast('error', 'Your staff access was deactivated by Admin.');
          return;
        }
        setCurrentAuthRecord(authData);
        const effRoles = resolveEffectiveRoles(authData);
        if (effRoles.includes('waiter')) {
          authorizedWaiterEmailRef.current = true;
          setWaiterProfile((prev) => ({
            ...(prev || {id: user.uid, uid: user.uid, email: emailLower}),
            name: authData.name || prev?.name || user.displayName || 'Waiter',
            status: 'approved',
          }));
          setWaiterProfileLoaded(true);
        } else {
          authorizedWaiterEmailRef.current = false;
          setWaiterProfile(null);
          writeCachedWaiterSession(null);
        }
        const adminRole = toAdminRoleOrNull(effRoles);
        if (adminRole && (hasPortalAccess(authData, 'admin', false) || hasPortalAccess(authData, 'counter', false))) {
          const updatedProfile: AdminUser = {
            uid: user.uid,
            email: emailLower,
            name: authData.name || user.displayName || 'Staff',
            role: adminRole,
            roles: effRoles,
            canManageOffers: Boolean(authData.canManageOffers),
            canReleaseTables: Boolean(authData.canReleaseTables),
            active: true,
          };
          setAdminProfile(updatedProfile);
          setAuthError(null);
          writeCachedAdminSession({...updatedProfile, cachedAt: new Date().toISOString()});
        } else {
          setAdminProfile(null);
          writeCachedAdminSession(null);
        }
      },
      () => {
        // Ignore transient offline errors; cached role remains active until online check
      },
    );
    return unsub;
  }, [portal, user, user?.uid, user?.email, user?.emailVerified, isOnline, pushToast]);

  // Real-time Waiter approval watcher & auto-request creation for standalone Waiter App
  useEffect(() => {
    if (!disableAutoPrint) return;
    if (!user || !user.emailVerified) {
      if (loggedOutExplicitly) {
        setWaiterProfile(null);
        setWaiterProfileLoaded(true);
      }
      return;
    }

    if (!isOnline) {
      setWaiterProfileLoaded(true);
      return;
    }

    const waiterRef = doc(db, 'waiters', user.uid);
    const unsub = onSnapshot(
      waiterRef,
      (snap) => {
        if (snap.exists()) {
          const raw = snap.data() as Record<string, unknown>;
          const effectiveStatus: WaiterRecord['status'] = authorizedWaiterEmailRef.current
            ? 'approved'
            : ((raw.status as WaiterRecord['status']) || 'pending');
          const rec: WaiterRecord = {
            id: snap.id,
            uid: String(raw.uid || snap.id),
            email: typeof raw.email === 'string' ? raw.email : user.email || '',
            photoUrl: typeof raw.photoUrl === 'string' ? raw.photoUrl : user.photoURL || '',
            name: String(raw.name || user.displayName || 'Waiter'),
            phone: typeof raw.phone === 'string' ? raw.phone : '',
            status: effectiveStatus,
            approvedBy: typeof raw.approvedBy === 'string' ? raw.approvedBy : undefined,
            approvedAt: toSafeIsoString(raw.approvedAt) || undefined,
            lastSeenAt: toSafeIsoString(raw.lastSeenAt) || undefined,
            createdAt: toSafeIsoString(raw.createdAt) || undefined,
            updatedAt: toSafeIsoString(raw.updatedAt) || undefined,
          };
          setWaiterProfile(rec);
          setWaiterProfileLoaded(true);
          if (rec.status === 'approved') {
            writeCachedWaiterSession({
              uid: user.uid,
              email: rec.email || user.email || '',
              name: rec.name,
              phone: rec.phone || '',
              photoUrl: rec.photoUrl || user.photoURL || '',
              status: 'approved',
              cachedAt: new Date().toISOString(),
            });
            try {
              localStorage.setItem('dera_waiter_name_v1', rec.name);
            } catch {
              // ignore
            }
          } else {
            writeCachedWaiterSession(null);
          }
          return;
        }

        // No waiter doc yet — if Owner/Admin, no approval request needed.
        // Waiter darkhwast sirf Waiter app se banti hai, Counter/Admin
        // sign-in se waiter pending record nahi banta.
        if (isOwner || adminProfile?.active || portal !== 'waiter') {
          setWaiterProfileLoaded(true);
          return;
        }

        // Auto-register Waiter doc: pre-authorized Gmail waiters get status 'approved' (permitted by Firestore rules), others request 'pending'
        if (autoRequestedWaiterUidRef.current !== user.uid) {
          autoRequestedWaiterUidRef.current = user.uid;
          const nowIso = new Date().toISOString();
          const newReq: WaiterRecord = {
            id: user.uid,
            uid: user.uid,
            email: user.email || '',
            photoUrl: user.photoURL || '',
            name: (user.displayName || user.email?.split('@')[0] || 'Waiter').slice(0, 120),
            phone: '',
            status: authorizedWaiterEmailRef.current ? 'approved' : 'pending',
            lastSeenAt: nowIso,
            createdAt: nowIso,
            updatedAt: nowIso,
          };
          setWaiterProfile(newReq);
          setWaiterProfileLoaded(true);
          void setDoc(waiterRef, newReq).catch((err) => {
            autoRequestedWaiterUidRef.current = null;
            if (!authorizedWaiterEmailRef.current) {
              setAuthError(
                err instanceof Error ? err.message : 'Unable to send Waiter approval request.',
              );
            }
          });
        } else {
          setWaiterProfileLoaded(true);
        }
      },
      (err) => {
        const code = (err as {code?: string})?.code;
        if (code === 'unavailable' || code === 'failed-precondition') {
          setWaiterProfileLoaded(true);
          return;
        }
        setWaiterProfileLoaded(true);
        setAuthError(err instanceof Error ? err.message : 'Unable to check Waiter approval status.');
      },
    );

    return unsub;
  }, [disableAutoPrint, portal, user?.uid, user?.email, user?.emailVerified, isOnline, isOwner, adminProfile?.active, loggedOutExplicitly]);

  const submitWaiterProfileUpdate = useCallback(
    async (name: string, phone?: string) => {
      if (!user || !user.emailVerified) return;
      const cleanName = name.trim().slice(0, 120);
      if (!cleanName) return;
      const cleanPhone = (phone || '').trim().slice(0, 32);
      const nowIso = new Date().toISOString();
      const waiterRef = doc(db, 'waiters', user.uid);
      if (waiterProfile) {
        await updateDoc(waiterRef, {
          name: cleanName,
          phone: cleanPhone,
          photoUrl: user.photoURL || waiterProfile.photoUrl || '',
          lastSeenAt: nowIso,
          updatedAt: nowIso,
        });
      } else {
        const reqDoc: WaiterRecord = {
          id: user.uid,
          uid: user.uid,
          email: user.email || '',
          photoUrl: user.photoURL || '',
          name: cleanName,
          phone: cleanPhone,
          status: 'pending',
          lastSeenAt: nowIso,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        await setDoc(waiterRef, reqDoc);
      }
      try {
        localStorage.setItem('dera_waiter_name_v1', cleanName);
      } catch {
        // ignore
      }
      pushToast('success', 'Waiter details saved and sent to Admin.');
    },
    [user, waiterProfile, pushToast],
  );

  useEffect(() => {
    void getRedirectResult(auth).catch((err) => {
      const msg = err instanceof Error ? err.message : '';
      if (msg) {
        setAuthError(msg);
      }
    });
  }, []);

  const formatAuthErrorMessage = useCallback((err: unknown): string => {
    const code = (err as {code?: string})?.code || '';
    const raw = err instanceof Error ? err.message : 'Google Sign-In failed.';
    if (code === 'auth/unauthorized-domain' || raw.includes('unauthorized-domain')) {
      const host = typeof window !== 'undefined' ? window.location.hostname : '';
      return `Domain "${host}" is not authorized in Firebase Authentication yet. Add "${host}" under Firebase Console → Authentication → Settings → Authorized domains, or open the live authorized link below.`;
    }
    if (code === 'auth/popup-blocked' || raw.includes('popup-blocked')) {
      return 'Your browser blocked the Google Sign-In popup. Tap "Try Redirect Login" or "Open in Chrome / External Browser" below.';
    }
    if (code === 'auth/operation-not-supported-in-this-environment' || raw.includes('not-supported')) {
      return 'Embedded browser / local file preview does not support Google popup login. Tap "Open in Chrome / External Browser" below.';
    }
    if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
      return 'Sign-in window was closed before completing login. Please try again or use Redirect Login.';
    }
    return raw;
  }, []);

  const signInWithGoogle = useCallback(async () => {
    setAuthError(null);
    loggedOutExplicitlyRef.current = false;
    setLoggedOutExplicitly(false);
    if (typeof window !== 'undefined') {
      const proto = window.location.protocol;
      if (proto !== 'http:' && proto !== 'https:') {
        const msg =
          'Google Sign-In cannot run from a local file:// folder. Open the deployed https:// link to sign in.';
        setAuthError(msg);
        pushToast('warning', msg);
        return;
      }
    }
    try {
      // Must be invoked synchronously inside the user tap gesture so mobile Chrome does not block the popup
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const code = (err as {code?: string})?.code || '';
      if (code === 'auth/popup-blocked' || code === 'auth/operation-not-supported-in-this-environment') {
        try {
          await signInWithRedirect(auth, googleProvider);
          return;
        } catch (redirectErr) {
          const msg = formatAuthErrorMessage(redirectErr);
          setAuthError(msg);
          pushToast('error', msg);
          return;
        }
      }
      const msg = formatAuthErrorMessage(err);
      setAuthError(msg);
      pushToast('error', msg);
    }
  }, [pushToast, formatAuthErrorMessage]);

  const signInWithGoogleRedirect = useCallback(async () => {
    setAuthError(null);
    loggedOutExplicitlyRef.current = false;
    setLoggedOutExplicitly(false);
    if (typeof window !== 'undefined' && window.location.protocol !== 'http:' && window.location.protocol !== 'https:') {
      const msg = 'Redirect sign-in requires https:// or http:// (cannot run on file://). Open the Live Admin Website below.';
      setAuthError(msg);
      pushToast('warning', msg);
      return;
    }
    try {
      await signInWithRedirect(auth, googleProvider);
    } catch (err) {
      const msg = formatAuthErrorMessage(err);
      setAuthError(msg);
      pushToast('error', msg);
    }
  }, [pushToast, formatAuthErrorMessage]);

  const enterOfflinePosMode = useCallback(() => {
    try {
      localStorage.removeItem('dera_offline_pos_mode_v1');
    } catch {
      // ignore storage errors
    }
    pushToast('error', 'Offline Admin bypass is disabled under Super Admin Lock. Sign in with the Super Admin Google account.');
  }, [pushToast]);

  const exitOfflinePosMode = useCallback(() => {
    try {
      localStorage.removeItem('dera_offline_pos_mode_v1');
    } catch {
      // ignore storage errors
    }
  }, []);

  const logout = useCallback(async () => {
    loggedOutExplicitlyRef.current = true;
    setLoggedOutExplicitly(true);
    setSuperAdminClaim(null);
    try {
      localStorage.removeItem('dera_offline_pos_mode_v1');
    } catch {
      // ignore
    }
    sessionRestoredRef.current = false;
    autoRequestedWaiterUidRef.current = null;
    setCurrentAuthRecord(null);
    setAdminProfile(null);
    setWaiterProfile(null);
    setWaiterProfileLoaded(false);
    setOrders([]);
    setCustomers([]);
    setKhataTransactions([]);
    setRiderAssignments([]);
    writeCachedAdminSession(null);
    writeCachedWaiterSession(null);
    const prevUid = user?.uid || lastAuthUidRef.current || activeAdminCacheUidRef.current;
    lastAuthUidRef.current = null;
    clearAllFastSessionMarkers();
    clearWorkspaceSnapshot();
    activeAdminCacheUidRef.current = null;
    setOrdersCacheLoadedFromIdb(false);
    setOrdersCacheLastSyncedAt(null);
    setOrdersCacheStatus('loading_initial');
    await Promise.allSettled([
      clearAdminOrderCache(prevUid || undefined),
      prevUid ? clearAllCachesForUid(prevUid) : clearAllPrivateCaches(),
    ]);
    const currentIdToken = await auth.currentUser?.getIdToken().catch(() => null);
    if (currentIdToken) {
      await Promise.allSettled([
        unregisterPortalPush({idToken: currentIdToken, portal: 'admin'}),
        unregisterPortalPush({idToken: currentIdToken, portal: 'counter'}),
        unregisterPortalPush({idToken: currentIdToken, portal: 'waiter'}),
      ]);
    }
    await signOut(auth);
  }, []);

  // Offline queue staff uid se bandhi hai: har nayi op isi uid se stamp hogi,
  // shared phone par purane staff ki op naya staff automatic nahi bhejega.
  useEffect(() => {
    setOfflineQueueOwner(user?.uid || null, adminProfile?.name || user?.displayName || undefined);
  }, [user?.uid, user?.displayName, adminProfile?.name]);

  // Dead-letter par Admin ko alert record sync hota hai, order delete nahi hota.
  const enqueueDeadLetterAdminAlert = useCallback(
    async (op: OfflineQueuedOp, reason: string) => {
      if (op.id.startsWith('offline_dead_')) return;
      const alertId = `offline_dead_${op.id}`.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 180);
      const payloadItems = Array.isArray(
        (op.payload as {items?: unknown} | undefined)?.items,
      )
        ? ((op.payload as {items: Array<Record<string, unknown>>}).items || []).map((line) => ({
            name: String(line.name || line.itemId || ''),
            quantity: Number(line.quantity || 1),
            unitPricePkr: Number(line.unitPricePkr || 0),
          }))
        : undefined;
      await enqueueOfflineOp({
        id: alertId,
        idempotencyKey: `offline_dead_letter:${op.id}`,
        collectionName: 'notifications',
        docId: alertId,
        action: 'set',
        payload: {
          id: alertId,
          idempotencyKey: `offline_dead_letter:${op.id}`,
          type: 'offline_dead_letter',
          title: 'Offline order sync stopped',
          message: `Offline ${op.action} (${op.collectionName}/${op.docId}) by ${op.staffName || 'Staff'}, created ${op.createdAt}, could not sync. Reason: ${reason.slice(0, 200)}. The record is safe on the phone and was not deleted.`,
          channel: 'admin_app',
          orderId: op.collectionName === 'orders' ? op.docId : undefined,
          targetAudience: 'admin',
          status: 'logged',
          read: false,
          offlineOpId: op.id,
          offlineCreatedAt: op.createdAt,
          staffName: op.staffName,
          ...(payloadItems ? {items: payloadItems} : {}),
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
        createdAt: new Date().toISOString(),
        ownerUid: user?.uid,
        staffName: adminProfile?.name || user?.displayName || undefined,
      }).catch(() => {});
    },
    [user?.uid, user?.displayName, adminProfile?.name],
  );

  const refreshPendingCount = useCallback(async () => {
    try {
      const ops = await getOfflineOps();
      queuedDocKeysRef.current = new Set(ops.map((op) => `${op.collectionName}:${op.docId}`));
      setPendingSyncCount(ops.length);
      setFailedOrderOpsCount(
        ops.filter(
(op) => (op.collectionName === 'orders' || op.action === 'khata_tx') && op.status === 'failed',
).length,
      );
      if (ops.length > 0) {
        if (ops.some((op) => op.collectionName === 'orders')) {
          setOrders((prev) => mergePendingOfflineOpsIntoOrders(prev, ops));
        }
        if (ops.some((op) => op.collectionName === 'tables')) {
          setTables((prev) => mergePendingOfflineOpsIntoTables(prev, ops));
        }
        // Offline reservation reload ke baad bhi staff ko dikhe: private
        // doc wali queued op aur purani tables op mein phansi reservation
        // dono private map mein wapas lao, table doc mein kabhi nahi.
        const queuedReservations: Record<string, DiningTableReservation | null> = {};
        for (const op of ops) {
          const privateMatch = /^tables\/([^/]+)\/private$/.exec(op.collectionName);
          if (privateMatch && op.docId === TABLE_PRIVATE_RESERVATION_DOC_ID) {
            queuedReservations[privateMatch[1]] =
              op.action === 'delete'
                ? null
                : reservationFromPrivateDoc(op.payload as Record<string, unknown> | undefined);
          } else if (op.collectionName === 'tables' && op.payload) {
            const split = splitTableReservationWrite(op.payload as Record<string, unknown>);
            if (split.hasReservationField && split.reservation) {
              queuedReservations[op.docId] = split.reservation;
            }
          }
        }
        if (Object.keys(queuedReservations).length > 0) {
          setPrivateTableReservations((prev) => ({...prev, ...queuedReservations}));
        }
      }
    } catch {
      // ignore idb errors in private mode
    }
  }, []);

  const flushSyncQueue = useCallback(async (forceRetry = false, ignoreNavigatorOffline = false) => {
    if (!canSyncCloud || (!ignoreNavigatorOffline && (!navigator.onLine || !isOnline))) return;
    if (syncingRef.current) return;
    syncingRef.current = true;
    setIsSyncing(true);
    try {
      const ops = sortOfflineOpsByDependency(await getOfflineOps());
      setPendingSyncCount(ops.length);
      if (ops.length === 0) {
        setLastSyncError(null);
        return;
      }

      // Pairing gate: band (revoked) ya Admin approval ke intezar wala
      // device sync nahi karega. Ops cache mein mehfooz rahen gi,
      // dead-letter nahi hongi aur delete bilkul nahi. Kabhi pair na
      // hua device abhi sync kar sakta hai taake counter na ruke.
      const pairingGate = assertPairingAllowsSync();
      if (!pairingGate.canSync) {
        setLastSyncError(
          pairingGate.reason === 'revoked'
            ? 'This device is blocked by the Admin. Offline records are safe in the cache and were not deleted. / یہ ڈیوائس ایڈمن نے بند کی ہے۔ آف لائن ریکارڈ محفوظ ہے، حذف نہیں ہوا۔'
            : 'This device is waiting for Admin approval. Offline records are safe in the cache and will sync after approval. / یہ ڈیوائس ایڈمن کی منظوری کے انتظار میں ہے۔ آف لائن ریکارڈ محفوظ ہے۔',
        );
        return;
      }

      let syncedCount = 0;
      let droppedCount = 0;
      let deadLetterCount = 0;
      let firstRetryError: string | null = null;
      let consecutiveSqlFailures = 0;
      const nowMs = Date.now();
      const tombstones = getDeletedOrderTombstoneIds();

      // Sirf apni uid ki op automatic jayegi. Doosre staff ya bina uid wali
      // purani op delete nahi hogi, dead-letter mein ruk kar Admin alert degi.
      // Backoff wali op plan mein nextRetryAt tak rukti hai, forceRetry par jati hai.
      const plan = planOfflineFlush(ops, user?.uid, nowMs, forceRetry);
      for (const op of plan.otherOwner) {
        const reason = op.ownerUid
          ? 'This offline record belongs to another staff member and will not sync from this login. Tell the Admin.'
          : 'This old offline record has no staff identity, so automatic sync is stopped. Tell the Admin.';
        await markOfflineOpDeadLetter(op.id, reason);
        await enqueueDeadLetterAdminAlert(op, reason);
        deadLetterCount++;
      }
      if (plan.deadLetter.length > 0 || deadLetterCount > 0) {
        setLastSyncError(
          `${plan.deadLetter.length + deadLetterCount} offline record(s) could not sync and are safe on the phone. Tell the Admin. Nothing was deleted.`,
        );
      }

      for (const op of plan.ready) {
        if (!forceRetry && op.status === 'failed') {
          continue;
        }
        // Instantly drop queued writes for orders that were already deleted locally/remotely
        if (op.collectionName === 'orders' && op.action !== 'delete' && tombstones.has(op.docId)) {
          await removeOfflineOp(op.id);
          queuedDocKeysRef.current.delete(`${op.collectionName}:${op.docId}`);
          droppedCount++;
          continue;
        }
        // Stop hammering SQL during the same flush cycle if it already failed transiently twice in a row
        if (
          !forceRetry &&
          consecutiveSqlFailures >= 2 &&
          (op.collectionName === 'orders' || op.action === 'payment_collect')
        ) {
          continue;
        }
        const ref = doc(db, op.collectionName, op.docId);
        try {
          if (op.action === 'table_add_items' && op.payload) {
            // Offline ADD ITEM: sync par server catalog se asal price lagegi,
            // wahi idempotencyKey jayegi taake retry par item do dafa na lage.
            const p = op.payload as {
              orderId: string;
              tableId: string;
              items: Array<{
                itemId: string;
                variantId?: string;
                variantLabel?: string;
                quantity: number;
              }>;
            };
            const mergeRes = await sqlMergeCustomerTableItems({
              orderId: p.orderId || op.docId,
              tableId: p.tableId,
              idempotencyKey: op.idempotencyKey,
              items: (p.items || []).map((line) => ({
                itemId: line.itemId,
                variantId: line.variantId,
                variantLabel: line.variantLabel,
                quantity: line.quantity,
              })),
            } as Parameters<typeof sqlMergeCustomerTableItems>[0]);
            if (!mergeRes.ok) {
              throw Object.assign(
                new Error(mergeRes.error || 'Offline add item could not sync.'),
                {code: mergeRes.fallbackAllowed ? 'unavailable' : 'invalid-argument'},
              );
            }
            await removeOfflineOp(op.id);
            queuedDocKeysRef.current.delete(`${op.collectionName}:${op.docId}`);
            syncedCount++;
            void patchSyncHistoryEntry(op.docId, {
              serverRecordId: op.docId,
              syncStatus: 'synced_to_admin',
              failureReason: undefined,
            });
            continue;
          }
          if (op.action === 'payment_collect' && op.payload) {
            const p = op.payload as {
              orderDocId: string;
              newEntries: PaymentLedgerEntry[];
              khataTx?: KhataTransaction;
              customerDocId?: string;
              customerCreateSeed?: Record<string, unknown>;
              completeOrderAfter?: boolean;
              tableId?: string;
              discountPkr?: number;
              actor: string;
              nowIso: string;
            };
            const rawLiveOrder = await sqlGetOrder(p.orderDocId);
            if (!rawLiveOrder && getLastSqlClientError()?.status === 403) {
              // Order complete ho chuka hai, record sirf Admin ka hai, Counter
              // ko wapas nahi milega. Offline payment phir bhi Admin tak jaye:
              // server paymentLedger unique id/idempotencyKey se merge karta
              // hai, dobara sync par duplicate paisa nahi lagta.
              const offlinePatch = stripUndefined({
                paymentLedger: p.newEntries || [],
                __offlinePaymentSync: true,
                discountPkr: p.discountPkr,
                updatedBy: p.actor,
                updatedAt: p.nowIso,
                ...(p.completeOrderAfter
                  ? {
                      status: 'completed',
                      operationalState: 'COMPLETED',
                      completedAt: p.nowIso,
                      completedBy: p.actor,
                    }
                  : {}),
              });
              const offlineOk = await sqlPatchOrder(p.orderDocId, offlinePatch);
              if (!offlineOk) {
                const sqlErr = getLastSqlClientError();
                throw Object.assign(
                  new Error(sqlErr?.message || 'Failed to sync offline payment to Admin.'),
                  {code: sqlErr?.status === 404 ? 'not-found' : 'unavailable'},
                );
              }
              if (p.completeOrderAfter && p.tableId) {
                await updateDoc(doc(db, 'tables', p.tableId), {
                  status: 'free',
                  guestCount: 0,
                  activeOrderId: '',
                  occupiedSince: '',
                  serverName: '',
                  updatedAt: p.nowIso,
                }).catch(() => {});
              }
              // Sync ho gaya, purana record Counter par nahi rakho
              setOrders((prev) =>
                prev.filter((o) => o.id !== p.orderDocId && o.firestoreDocId !== p.orderDocId),
              );
            } else if (!rawLiveOrder) {
              const sqlErr = getLastSqlClientError();
              if (sqlErr?.status === 404) {
                const fallbackTableId = String(p.tableId || '').trim();
                if (p.completeOrderAfter && fallbackTableId) {
                  await updateDoc(doc(db, 'tables', fallbackTableId), {
                    status: 'free',
                    guestCount: 0,
                    activeOrderId: '',
                    occupiedSince: '',
                    serverName: '',
                    updatedAt: p.nowIso,
                  }).catch(() => {});
                }
                throw Object.assign(new Error('Order no longer exists for payment sync.'), {code: 'not-found'});
              }
              throw Object.assign(
                new Error(sqlErr?.message || 'Unable to fetch order from Supabase for payment sync.'),
                {code: sqlErr?.status === 403 ? 'permission-denied' : 'unavailable'},
              );
            }

            if (rawLiveOrder) {
            const cleanDisc =
              typeof p.discountPkr === 'number' && Number.isFinite(p.discountPkr)
                ? Math.max(0, Math.round(p.discountPkr))
                : undefined;
            const liveOrder: OrderRecord =
              cleanDisc !== undefined
                ? {
                    ...rawLiveOrder,
                    discountPkr: cleanDisc,
                    totalPkr: Math.max(
                      0,
                      (rawLiveOrder.subtotalPkr || 0) -
                        cleanDisc +
                        (rawLiveOrder.taxPkr || 0) +
                        (rawLiveOrder.deliveryFeePkr || 0) +
                        (rawLiveOrder.extraChargesPkr || 0),
                    ),
                  }
                : rawLiveOrder;
            const existingLedger = Array.isArray(liveOrder.paymentLedger) ? liveOrder.paymentLedger : [];
            const existingKeys = new Set(existingLedger.map((e) => e.idempotencyKey || e.id));
            const dedupedNew = (p.newEntries || []).filter(
              (e) => !existingKeys.has(e.idempotencyKey || e.id),
            );
            const mergedLedger = [...existingLedger, ...dedupedNew];
            const existingKhataIds = Array.isArray(liveOrder.khataTransactionIds)
              ? liveOrder.khataTransactionIds
              : [];

            const addedCreditPkr =
              p.khataTx && !existingKhataIds.includes(p.khataTx.id) ? p.khataTx.amountPkr : 0;
            const nextCreditTotal = (liveOrder.creditTransferredPkr || 0) + addedCreditPkr;
            const summary = computeOrderPaymentSummary({
              ...liveOrder,
              creditTransferredPkr: nextCreditTotal,
              paymentLedger: mergedLedger,
            });
            const methodDisplay =
              summary.methodBreakdown.length > 1
                ? 'Split'
                : summary.methodBreakdown[0]?.method || liveOrder.paymentMethod;

            const nextPaymentState: OrderRecord['paymentState'] =
              summary.paymentStatusNormalized === 'PAID'
                ? 'PAID_COMPLETE'
                : summary.paymentStatusNormalized === 'REFUNDED'
                  ? 'REFUNDED'
                  : liveOrder.paymentState || 'UNPAID';

            const shouldComplete =
              Boolean(p.completeOrderAfter) &&
              liveOrder.status !== 'completed' &&
              liveOrder.status !== 'cancelled' &&
              liveOrder.orderType !== 'delivery';

            const orderPatch: Record<string, unknown> = stripUndefined({
              ...(cleanDisc !== undefined
                ? {discountPkr: cleanDisc, totalPkr: liveOrder.totalPkr}
                : {}),
              paidPkr: summary.totalValidPaidPkr,
              remainingBalancePkr: summary.remainingBalancePkr,
              creditTransferredPkr: nextCreditTotal,
              paymentMethod: methodDisplay,
              paymentStatus: summary.legacyPaymentStatus,
              paymentStateNormalized: summary.paymentStatusNormalized,
              paymentState: nextPaymentState,
              paymentLedger: mergedLedger,
              khataTransactionIds:
                p.khataTx && !existingKhataIds.includes(p.khataTx.id)
                  ? [...existingKhataIds, p.khataTx.id]
                  : existingKhataIds,
              updatedBy: p.actor,
              updatedAt: p.nowIso,
              ...(shouldComplete
                ? {
                    status: 'completed',
                    operationalState: 'COMPLETED',
                    completedAt: liveOrder.completedAt || p.nowIso,
                    completedBy: p.actor,
                  }
                : {}),
            });

            const patchedOk = await sqlPatchOrder(p.orderDocId, orderPatch);
            if (!patchedOk) {
              const sqlErr = getLastSqlClientError();
              throw Object.assign(
                new Error(sqlErr?.message || 'Failed to sync payment to Supabase.'),
                {
                  code:
                    sqlErr?.status === 403
                      ? 'permission-denied'
                      : sqlErr?.status === 404
                        ? 'not-found'
                        : 'unavailable',
                },
              );
            }

            // Best-effort Firestore mirror for tables & khata ONLY (orders live strictly in Supabase)
            try {
              await runTransaction(db, async (tx) => {
                let khataTxExists = false;
                let custSnapData: Record<string, unknown> | null = null;
                let tableSnapExists = false;
                const khataRef = p.khataTx ? doc(db, 'khataTransactions', p.khataTx.id) : null;
                const custRef = p.customerDocId ? doc(db, 'customers', p.customerDocId) : null;
                const txTableId = String(p.tableId || liveOrder.tableId || '').trim();
                const shouldFreeTableInTx =
                  Boolean(p.completeOrderAfter) &&
                  Boolean(txTableId) &&
                  (liveOrder.orderType === 'dine_in' || Boolean(p.tableId));
                const tableRef = shouldFreeTableInTx ? doc(db, 'tables', txTableId) : null;
                if (khataRef) {
                  const kSnap = await tx.get(khataRef);
                  khataTxExists = kSnap.exists();
                }
                if (custRef) {
                  const cSnap = await tx.get(custRef);
                  custSnapData = cSnap.exists() ? (cSnap.data() as Record<string, unknown>) : null;
                }
                if (tableRef) {
                  const tSnap = await tx.get(tableRef);
                  tableSnapExists = tSnap.exists();
                }

                if (tableRef && tableSnapExists) {
                  tx.update(tableRef, {
                    status: 'free',
                    guestCount: 0,
                    activeOrderId: '',
                    occupiedSince: '',
                    serverName: '',
                    updatedAt: p.nowIso,
                  });
                }

                if (khataRef && p.khataTx && !khataTxExists && custRef) {
                  const prevBal = custSnapData
                    ? Math.max(0, Math.round(Number(custSnapData.khataBalancePkr) || 0))
                    : 0;
                  const creditLimit = custSnapData
                    ? Math.max(0, Math.round(Number(custSnapData.creditLimitPkr) || 0))
                    : 0;
                  const prevGiven = custSnapData
                    ? Math.max(0, Math.round(Number(custSnapData.totalCreditGivenPkr) || 0))
                    : 0;
                  const nextBal = prevBal + p.khataTx.amountPkr;
                  const nextStatus: CustomerRecord['creditStatus'] =
                    custSnapData?.creditStatus === 'suspended'
                      ? 'suspended'
                      : creditLimit > 0 && nextBal > creditLimit
                        ? 'over_limit'
                        : creditLimit > 0 && nextBal >= creditLimit * 0.8
                          ? 'near_limit'
                          : 'good';
                  const txPayload: KhataTransaction = {
                    ...p.khataTx,
                    balanceBeforePkr: prevBal,
                    balanceAfterPkr: nextBal,
                  };
                  tx.set(khataRef, stripUndefined(txPayload as unknown as Record<string, unknown>));
                  if (custSnapData) {
                    tx.update(custRef, {
                      khataBalancePkr: nextBal,
                      totalCreditGivenPkr: prevGiven + p.khataTx.amountPkr,
                      lastKhataAt: p.nowIso,
                      creditStatus: nextStatus,
                      updatedAt: p.nowIso,
                    });
                  } else if (p.customerCreateSeed) {
                    tx.set(custRef, {
                      ...p.customerCreateSeed,
                      khataBalancePkr: nextBal,
                      totalCreditGivenPkr: p.khataTx.amountPkr,
                      lastKhataAt: p.nowIso,
                      creditStatus: nextStatus,
                      updatedAt: p.nowIso,
                    });
                  }
                }

                // Orders & publicOrderTracking are stored ONLY in Supabase (no Firestore order writes)
              });
            } catch {
              // Non-blocking mirror error
            }
            }
          } else if (op.action === 'khata_tx' && op.payload) {
            const p = op.payload as {
              txDoc: KhataTransaction;
              customerCreateSeed?: Record<string, unknown>;
              nowIso: string;
            };
            const khataRef = doc(db, 'khataTransactions', p.txDoc.id);
            const custRef = doc(db, 'customers', p.txDoc.customerId);
            await runTransaction(db, async (tx) => {
              const kSnap = await tx.get(khataRef);
              if (kSnap.exists()) return; // Idempotent replay guard
              const cSnap = await tx.get(custRef);
              const cData = cSnap.exists() ? (cSnap.data() as Record<string, unknown>) : null;
              const prevBal = cData ? Math.max(0, Math.round(Number(cData.khataBalancePkr) || 0)) : 0;
              const creditLimit = cData ? Math.max(0, Math.round(Number(cData.creditLimitPkr) || 0)) : 0;
              const prevGiven = cData ? Math.max(0, Math.round(Number(cData.totalCreditGivenPkr) || 0)) : 0;
              const prevRepaid = cData ? Math.max(0, Math.round(Number(cData.totalRepaidPkr) || 0)) : 0;
              const nextBal = Math.max(0, prevBal + p.txDoc.signedDeltaPkr);
              const nextStatus: CustomerRecord['creditStatus'] =
                cData?.creditStatus === 'suspended'
                  ? 'suspended'
                  : creditLimit > 0 && nextBal > creditLimit
                    ? 'over_limit'
                    : creditLimit > 0 && nextBal >= creditLimit * 0.8
                      ? 'near_limit'
                      : 'good';

              const finalTx: KhataTransaction = {
                ...p.txDoc,
                balanceBeforePkr: prevBal,
                balanceAfterPkr: nextBal,
              };
              tx.set(khataRef, stripUndefined(finalTx as unknown as Record<string, unknown>));

              const givenDelta = p.txDoc.type === 'credit_charge' ? p.txDoc.amountPkr : 0;
              const repaidDelta = p.txDoc.type === 'repayment' ? p.txDoc.amountPkr : 0;
              if (cData) {
                tx.update(custRef, {
                  khataBalancePkr: nextBal,
                  totalCreditGivenPkr: prevGiven + givenDelta,
                  totalRepaidPkr: prevRepaid + repaidDelta,
                  lastKhataAt: p.nowIso,
                  creditStatus: nextStatus,
                  updatedAt: p.nowIso,
                });
              } else if (p.customerCreateSeed) {
                tx.set(custRef, {
                  ...p.customerCreateSeed,
                  khataBalancePkr: nextBal,
                  totalCreditGivenPkr: givenDelta,
                  totalRepaidPkr: repaidDelta,
                  lastKhataAt: p.nowIso,
                  creditStatus: nextStatus,
                  updatedAt: p.nowIso,
                });
              }
            });
          } else if (op.action === 'set' && op.payload) {
            const cleanPayload = stripUndefined(op.payload);
            let effectiveOrderPayload: Record<string, unknown> | null = cleanPayload;
            if (op.collectionName === 'orders') {
              const localLive = ordersRef.current.find(
                (o) => o.id === op.docId || o.firestoreDocId === op.docId,
              );
              if (localLive) {
                effectiveOrderPayload = guardAgainstStaleOrderSyncPatch(localLive, cleanPayload);
              }
              if (effectiveOrderPayload) {
                const sqlOk = await sqlUpsertOrder(op.docId, effectiveOrderPayload);
                if (!sqlOk) {
                  const sqlErr = getLastSqlClientError();
                  if (isSqlClientTransientFailure(sqlErr)) {
                    consecutiveSqlFailures++;
                  }
                  const errCode =
                    sqlErr?.status && sqlErr.status >= 400 && sqlErr.status < 500 && sqlErr.status !== 408 && sqlErr.status !== 429 && sqlErr.status !== 401
                      ? sqlErr.status === 403
                        ? 'permission-denied'
                        : 'invalid-argument'
                      : sqlErr?.status === 401
                        ? 'unauthenticated'
                        : 'unavailable';
                  throw Object.assign(
                    new Error(sqlErr?.message || 'Failed to sync order to Supabase.'),
                    {code: errCode, status: sqlErr?.status},
                  );
                }
                consecutiveSqlFailures = 0;
              }
            } else if (op.collectionName.startsWith('orders/') && op.collectionName.endsWith('/events')) {
              const eventOrderId = op.collectionName.split('/')[1] || '';
              if (eventOrderId) {
                const evtOk = await sqlAddOrderEvent(eventOrderId, op.docId, cleanPayload);
                if (!evtOk) {
                  throw Object.assign(new Error('Failed to sync order event.'), {code: 'unavailable'});
                }
              }
            } else if (op.collectionName === 'printJobs') {
              const pjOk = await sqlUpsertPrintJob(op.docId, cleanPayload);
              if (!pjOk) {
                throw Object.assign(new Error('Failed to sync print job to Supabase.'), {code: 'unavailable'});
              }
            } else if (op.collectionName === 'riderAssignments') {
              const raOk = await sqlUpsertRiderAssignment(op.docId, cleanPayload);
              if (!raOk) {
                throw Object.assign(new Error('Failed to sync rider assignment to Supabase.'), {code: 'unavailable'});
              }
              await withNetworkTimeout(setDoc(ref, cleanPayload, {merge: true}), 6000).catch(() => {});
            } else if (op.collectionName === 'tables') {
              // Purani queued op mein reservedFor ho to bhi table doc mein
              // naam/phone nahi jayega, private doc mein jayega.
              const split = splitTableReservationWrite(cleanPayload);
              const batch = writeBatch(db);
              batch.set(
                ref,
                split.hasReservationField
                  ? {...split.tableData, reservedFor: deleteField()}
                  : split.tableData,
                {merge: true},
              );
              if (split.hasReservationField) {
                const privateRef = doc(
                  db,
                  'tables',
                  op.docId,
                  'private',
                  TABLE_PRIVATE_RESERVATION_DOC_ID,
                );
                if (split.reservation) {
                  batch.set(
                    privateRef,
                    privateReservationDocData(
                      split.reservation,
                      String(cleanPayload.updatedAt || new Date().toISOString()),
                    ),
                  );
                } else {
                  batch.delete(privateRef);
                }
              }
              await withNetworkTimeout(batch.commit(), 8000);
            } else {
              await withNetworkTimeout(setDoc(ref, cleanPayload, {merge: true}), 8000);
            }
          } else if (op.action === 'update' && op.payload) {
            const cleanPayload = stripUndefined(op.payload);
            let effectiveOrderPatch: Record<string, unknown> | null = cleanPayload;
            if (op.collectionName === 'orders') {
              const localLive = ordersRef.current.find(
                (o) => o.id === op.docId || o.firestoreDocId === op.docId,
              );
              const live = localLive || (await sqlGetOrder(op.docId));
              if (live) {
                effectiveOrderPatch = guardAgainstStaleOrderSyncPatch(live, cleanPayload);
              }
              if (effectiveOrderPatch) {
                let sqlOk = await sqlPatchOrder(op.docId, effectiveOrderPatch);
                if (!sqlOk && getLastSqlClientError()?.status === 404) {
                  let backfillBase: OrderRecord | null =
                    live ||
                    ordersRef.current.find(
                      (o) => o.id === op.docId || o.firestoreDocId === op.docId,
                    ) ||
                    null;
                  if (!backfillBase) {
                    try {
                      const fsSnap = await getDoc(doc(db, 'orders', op.docId));
                      if (fsSnap.exists()) {
                        backfillBase = normalizeOrderDoc(
                          fsSnap.id,
                          fsSnap.data() as Record<string, unknown>,
                        );
                      }
                    } catch {
                      // ignore
                    }
                  }
                  if (backfillBase || effectiveOrderPatch.orderNumber) {
                    const mergedBackfill = stripUndefined({
                      ...(backfillBase || {}),
                      ...effectiveOrderPatch,
                      id: op.docId,
                    });
                    sqlOk = await sqlUpsertOrder(op.docId, mergedBackfill);
                  }
                }
                if (!sqlOk) {
                  const sqlErr = getLastSqlClientError();
                  if (isSqlClientTransientFailure(sqlErr)) {
                    consecutiveSqlFailures++;
                  }
                  const errCode =
                    sqlErr?.status && sqlErr.status >= 400 && sqlErr.status < 500 && sqlErr.status !== 408 && sqlErr.status !== 429 && sqlErr.status !== 401
                      ? sqlErr.status === 403
                        ? 'permission-denied'
                        : 'invalid-argument'
                      : sqlErr?.status === 401
                        ? 'unauthenticated'
                        : 'unavailable';
                  throw Object.assign(
                    new Error(sqlErr?.message || 'Failed to sync order update to Supabase.'),
                    {code: errCode, status: sqlErr?.status},
                  );
                }
                consecutiveSqlFailures = 0;
              }
            } else if (op.collectionName === 'riderAssignments') {
              const raOk = await sqlUpsertRiderAssignment(op.docId, cleanPayload);
              if (!raOk) {
                throw Object.assign(new Error('Failed to sync rider assignment update.'), {code: 'unavailable'});
              }
              await withNetworkTimeout(updateDoc(ref, cleanPayload), 6000).catch(() => {});
            } else if (op.collectionName === 'tables') {
              const split = splitTableReservationWrite(cleanPayload);
              const tablePatch = split.hasReservationField
                ? {...split.tableData, reservedFor: deleteField()}
                : split.tableData;
              const writePrivate = async () => {
                if (!split.hasReservationField) return;
                const privateRef = doc(
                  db,
                  'tables',
                  op.docId,
                  'private',
                  TABLE_PRIVATE_RESERVATION_DOC_ID,
                );
                if (split.reservation) {
                  await setDoc(
                    privateRef,
                    privateReservationDocData(
                      split.reservation,
                      String(cleanPayload.updatedAt || new Date().toISOString()),
                    ),
                  );
                } else {
                  await deleteDoc(privateRef);
                }
              };
              try {
                const batch = writeBatch(db);
                batch.update(ref, tablePatch);
                if (split.hasReservationField) {
                  const privateRef = doc(
                    db,
                    'tables',
                    op.docId,
                    'private',
                    TABLE_PRIVATE_RESERVATION_DOC_ID,
                  );
                  if (split.reservation) {
                    batch.set(
                      privateRef,
                      privateReservationDocData(
                        split.reservation,
                        String(cleanPayload.updatedAt || new Date().toISOString()),
                      ),
                    );
                  } else {
                    batch.delete(privateRef);
                  }
                }
                await batch.commit();
              } catch (updErr) {
                const updCode = (updErr as {code?: string})?.code || '';
                if (updCode === 'not-found') {
                  await setDoc(ref, split.tableData, {merge: true});
                  await writePrivate();
                } else {
                  throw updErr;
                }
              }
            } else {
              try {
                await updateDoc(ref, cleanPayload);
              } catch (updErr) {
                const updCode = (updErr as {code?: string})?.code || '';
                if (updCode === 'not-found') {
                  await setDoc(ref, cleanPayload, {merge: true});
                } else {
                  throw updErr;
                }
              }
            }
          } else if (op.action === 'delete') {
            if (op.collectionName === 'orders') {
              recordDeletedOrderTombstones([op.docId]);
              firestoreFallbackOrdersRef.current = filterOutTombstonedOrders(
                firestoreFallbackOrdersRef.current,
              );
              if (lastSupabaseOrdersRef.current) {
                lastSupabaseOrdersRef.current = filterOutTombstonedOrders(
                  lastSupabaseOrdersRef.current,
                );
              }
              const delOk = await sqlDeleteOrder(op.docId);
              if (!delOk) {
                const sqlErr = getLastSqlClientError();
                if (sqlErr?.status !== 404) {
                  throw Object.assign(
                    new Error(sqlErr?.message || 'Failed to delete order from Supabase.'),
                    {code: sqlErr?.status === 403 ? 'permission-denied' : 'unavailable'},
                  );
                }
              }
            } else {
              await deleteDoc(ref);
            }
          }
          await removeOfflineOp(op.id);
          syncedCount++;
          if (op.collectionName === 'orders') {
            if (op.action === 'delete') {
              setOrders((prev) => prev.filter((o) => o.id !== op.docId && o.firestoreDocId !== op.docId));
            } else {
              setOrders((prev) =>
                prev.map((o) =>
                  o.id === op.docId
                    ? {...o, pendingSync: false, syncState: 'synced', syncError: undefined}
                    : o,
                ),
              );
            }
            void patchSyncHistoryEntry(op.docId, {
              serverRecordId: op.docId,
              syncStatus: 'synced_to_admin',
              failureReason: undefined,
            });
          } else if (op.collectionName === 'tables') {
            setTables((prev) =>
              prev.map((t) =>
                t.id === op.docId ? ({...t, pendingSync: false} as DiningTable) : t,
              ),
            );
          } else if (op.collectionName === 'printJobs') {
            setPrintJobs((prev) =>
              prev.map((p) =>
                p.id === op.docId ? ({...p, pendingSync: false} as PrintJob) : p,
              ),
            );
          }
        } catch (opErr) {
          const code = (opErr as {code?: string})?.code || '';
          const msg = opErr instanceof Error ? opErr.message : String(opErr);
          const isPermanentRejection = isPermanentSyncError(code, msg);
          if ((op.collectionName === 'orders' || op.action === 'khata_tx') && isPermanentRejection) {
            await setOfflineOpStatus(op.id, 'failed', msg);
            if (op.collectionName === 'orders') {
              setOrders((prev) => prev.map((o) => (o.id === op.docId ? {...o, pendingSync: true} : o)));
              void patchSyncHistoryEntry(op.docId, {syncStatus: 'sync_failed', failureReason: msg.slice(0, 200)});
            }
            setLastSyncError('One offline record was rejected by the server and is kept as Failed. Press Retry after fixing it. Nothing was deleted.');
          } else if (isPermanentRejection) {
            // Khamoshi se delete bilkul nahi: dead-letter, Admin alert,
            // staff ko saaf error, order screen par pendingSync ke saath rahega.
            const reason = `Sync ruk gaya (${code || 'error'}): ${msg.slice(0, 180)}`;
            await markOfflineOpDeadLetter(op.id, reason);
            await enqueueDeadLetterAdminAlert(op, reason);
            deadLetterCount++;
            if (op.collectionName === 'orders') {
              setOrders((prev) =>
                prev.map((o) => (o.id === op.docId ? {...o, pendingSync: true} : o)),
              );
              void patchSyncHistoryEntry(op.docId, {
                syncStatus: 'dead_letter',
                failureReason: reason.slice(0, 200),
              });
            }
            setLastSyncError(
              'One offline record could not sync and is safe on the phone. Tell the Admin. Nothing was deleted.',
            );
          } else {
            const retried = await updateOfflineOpRetry(op.id, msg);
            if (retried?.status === 'dead_letter') {
              await enqueueDeadLetterAdminAlert(op, retried.deadLetterReason || msg);
              deadLetterCount++;
              if (op.collectionName === 'orders') {
                void patchSyncHistoryEntry(op.docId, {
                  syncStatus: 'dead_letter',
                  failureReason: (retried.deadLetterReason || msg).slice(0, 200),
                });
              }
              setLastSyncError(
                'The offline record still did not sync after repeated tries and is safe on the phone. Tell the Admin.',
              );
            } else if (op.collectionName === 'orders') {
              void patchSyncHistoryEntry(op.docId, {
                syncStatus: 'waiting_for_internet',
                failureReason: msg.slice(0, 200),
              });
            }
            if (!firstRetryError) firstRetryError = msg;
          }
        }
      }

      const remainingOps = await getOfflineOps();
      queuedDocKeysRef.current = new Set(remainingOps.map((op) => `${op.collectionName}:${op.docId}`));
      setPendingSyncCount(remainingOps.length);
      setFailedOrderOpsCount(
        remainingOps.filter(
(op) => (op.collectionName === 'orders' || op.action === 'khata_tx') && op.status === 'failed',
).length,
      );
      if (remainingOps.length === 0) {
        setLastSyncError(null);
      } else if (firstRetryError) {
        const sqlErr = getLastSqlClientError();
        if (firestoreOrdersActiveRef.current && isSqlClientTransientFailure(sqlErr)) {
          setLastSyncError(null);
        } else {
          setLastSyncError(firstRetryError);
        }
      }
      if (syncedCount > 0) {
        setLastSyncedAt(new Date().toISOString());
        pushToast('success', `Synced ${syncedCount} offline operation(s) to cloud!`);
      }
      if (deadLetterCount > 0) {
        pushToast(
          'error',
          `${deadLetterCount} offline record(s) could not sync and are safe on the phone. Tell the Admin. Nothing was deleted.`,
        );
      } else if (droppedCount > 0 && syncedCount === 0) {
        pushToast('info', `Cleared ${droppedCount} outdated offline queue item(s).`);
      }
    } catch (outerErr) {
      const msg = outerErr instanceof Error ? outerErr.message : 'Cloud sync paused — retrying automatically.';
      setLastSyncError(msg);
    } finally {
      syncingRef.current = false;
      setIsSyncing(false);
    }
  }, [isOnline, canSyncCloud, pushToast, user?.uid, enqueueDeadLetterAdminAlert]);

  const retryFailedOrderSync = useCallback(
    async (orderId?: string) => {
      if (orderId) {
        await resetOfflineOpForRetry(orderId);
        setOrders((prev) =>
          prev.map((o) =>
            o.id === orderId || o.firestoreDocId === orderId
              ? {...o, pendingSync: true, syncState: 'pending', syncError: undefined}
              : o,
          ),
        );
      } else {
        const all = await getOfflineOps();
        const failedOrders = all.filter(
(op) => (op.collectionName === 'orders' || op.action === 'khata_tx') && op.status === 'failed',
);
        for (const op of failedOrders) {
          await resetOfflineOpForRetry(op.id);
        }
        setOrders((prev) =>
          prev.map((o) =>
            o.syncState === 'failed'
              ? {...o, pendingSync: true, syncState: 'pending', syncError: undefined}
              : o,
          ),
        );
      }
      const remainingOps = await getOfflineOps();
      setFailedOrderOpsCount(
        remainingOps.filter(
(op) => (op.collectionName === 'orders' || op.action === 'khata_tx') && op.status === 'failed',
).length,
      );
      setPendingSyncCount(remainingOps.length);
      await flushSyncQueue(true);
    },
    [flushSyncQueue],
  );

  // 100% Automatic Firebase Sync on startup, auth restore, reconnect, and tab focus
  useEffect(() => {
    void refreshPendingCount();
    if (isOnline && canSyncCloud) {
      void flushSyncQueue();
    }
  }, [isOnline, canSyncCloud, refreshPendingCount, flushSyncQueue]);

  useEffect(() => {
    const triggerAutoSync = () => {
      if (navigator.onLine) {
        void flushSyncQueue();
      }
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible' && navigator.onLine) {
        void flushSyncQueue();
      }
    };
    window.addEventListener('online', triggerAutoSync);
    window.addEventListener('focus', triggerAutoSync);
    document.addEventListener('visibilitychange', onVisibility);
    const hourlySyncId = window.setInterval(triggerAutoSync, 60 * 60 * 1000);
    return () => {
      window.removeEventListener('online', triggerAutoSync);
      window.removeEventListener('focus', triggerAutoSync);
      document.removeEventListener('visibilitychange', onVisibility);
      window.clearInterval(hourlySyncId);
    };
  }, [flushSyncQueue]);

  useEffect(() => {
    if (pendingSyncCount <= 0 || !canSyncCloud) return;
    const runProbeAndFlush = () => {
      if (isOnline && navigator.onLine) {
        void flushSyncQueue();
        return;
      }
      // Recover even when navigator.onLine is stale on mobile Wi-Fi/hotspots
      void checkServerConnectivity()
        .then((res) => {
          if (res.online) {
            void flushSyncQueue(false, true);
          }
        })
        .catch(() => {});
    };
    const immediateTimer = setTimeout(runProbeAndFlush, 2500);
    const retryId = setInterval(runProbeAndFlush, 12_000);
    return () => {
      clearTimeout(immediateTimer);
      clearInterval(retryId);
    };
  }, [pendingSyncCount, isOnline, canSyncCloud, flushSyncQueue]);

  // Immediate optimistic state mutation so all restaurant workflows work without network
  const applyOptimisticMutation = useCallback(
    (
      collectionName: string,
      docId: string,
      action: 'set' | 'update' | 'delete',
      payload?: Record<string, unknown>,
    ) => {
      if (collectionName === 'restaurantSettings' && docId === 'default' && payload) {
        setSettings((prev) => ({...prev, ...(payload as Partial<RestaurantSettings>), id: 'default'}));
        return;
      }

      const patchList = <T extends {id: string}>(
        setter: React.Dispatch<React.SetStateAction<T[]>>,
        prependOnNew = false,
      ) => {
        setter((prev) => {
          if (action === 'delete') {
            return prev.filter((item) => item.id !== docId);
          }
          const idx = prev.findIndex((item) => item.id === docId);
          if (idx >= 0) {
            const next = [...prev];
            next[idx] = {...next[idx], ...(payload as Partial<T>), id: docId};
            return next;
          }
          const created = {id: docId, ...(payload as Partial<T>)} as T;
          return prependOnNew ? [created, ...prev] : [...prev, created];
        });
      };

      switch (collectionName) {
        case 'menuCategories':
          patchList(setCategories);
          break;
        case 'menuItems':
          patchList(setMenuItems);
          break;
        case 'floors':
          patchList(setFloors);
          break;
        case 'tables':
          patchList(setTables);
          break;
        case 'heldSales':
          patchList(setHeldSales, true);
          break;
        case 'orders':
          if (action === 'delete') {
            const matchedOrder = ordersRef.current.find(
              (o) => o.id === docId || o.firestoreDocId === docId || o.supabaseId === docId,
            );
            const tombKeys = matchedOrder ? extractOrderIdentityKeys(matchedOrder) : [docId];
            if (!tombKeys.includes(docId)) tombKeys.push(docId);
            const tombSet = recordDeletedOrderTombstones(tombKeys);
            firestoreFallbackOrdersRef.current = filterOutTombstonedOrders(
              firestoreFallbackOrdersRef.current,
              tombSet,
            );
            if (lastSupabaseOrdersRef.current) {
              lastSupabaseOrdersRef.current = filterOutTombstonedOrders(
                lastSupabaseOrdersRef.current,
                tombSet,
              );
            }
            for (const key of tombKeys) {
              backfilledFirestoreOrderIdsRef.current.add(key);
            }
            setOrders((prev) => filterOutTombstonedOrders(prev, tombSet));
            break;
          }
          patchList(setOrders, true);
          break;
        case 'printJobs':
          patchList(setPrintJobs, true);
          break;
        case 'customers':
          patchList(setCustomers);
          break;
        case 'khataTransactions':
          patchList(setKhataTransactions, true);
          break;
        case 'waiters':
          patchList(setWaiters, true);
          break;
        case 'riders':
          patchList(setRiders);
          break;
        case 'riderAssignments':
          patchList(setRiderAssignments, true);
          break;
        case 'riderSOS':
          patchList(setRiderSOS, true);
          break;
        case 'inventoryItems':
          patchList(setInventoryItems);
          break;
        case 'stockMovements':
          patchList(setStockMovements, true);
          break;
        case 'suppliers':
          patchList(setSuppliers);
          break;
        case 'expenses':
          patchList(setExpenses, true);
          break;
        case 'cashSessions':
          patchList(setCashSessions, true);
          break;
        case 'customSales':
          patchList(setCustomSales, true);
          break;
        case 'staff':
          patchList(setStaff);
          break;
        case 'attendance':
          patchList(setAttendance, true);
          break;
        case 'notifications':
          patchList(setNotifications, true);
          break;
        case 'backupLogs':
          patchList(setBackupLogs, true);
          break;
        case 'reviews':
          patchList(setReviews, true);
          break;
        case 'authorizedEmails':
          patchList(setAuthorizedEmails, true);
          break;
        case 'permissionAuditLogs':
          patchList(setPermissionAuditLogs, true);
          break;
        case 'securityAlerts':
          patchList(setSecurityAlerts, true);
          break;
        default:
          break;
      }
    },
    [],
  );

  const isTransientNetworkError = (err: unknown) => {
    const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
    return (
      !navigator.onLine ||
      msg.includes('offline') ||
      msg.includes('unavailable') ||
      msg.includes('network') ||
      msg.includes('timeout') ||
      msg.includes('failed to fetch') ||
      msg.includes('failed to get document')
    );
  };

  const isSqlClientTransientFailure = (errInfo: { status?: number; message?: string; isProxyHtml?: boolean; isTransient?: boolean; needsFirestoreFallback?: boolean } | null) => {
    return isSqlClientTransientError(errInfo);
  };

  const mirrorOrderAndTrackingToFirestore = useCallback(
    async (_docId: string, _orderData: Record<string, unknown>, _mode: 'set' | 'update') => {
      // Orders & publicOrderTracking live exclusively in Supabase — zero Firestore order writes.
    },
    [],
  );

  const makeQueueOpId = (collectionName: string, docId: string, suffix = '') =>
    `${collectionName}_${docId}_${Date.now()}${suffix}_${Math.random().toString(36).slice(2, 7)}`;

  const withNetworkTimeout = <T,>(promise: Promise<T>, ms = 3500): Promise<T> =>
    Promise.race([
      promise,
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('network_timeout_offline_queue')), ms),
      ),
    ]);

  // Fix Team E: table write ke saath reservation hamesha private doc mein.
  // Offline ho to table op aur private op alag queue hongi, sync par table
  // doc mein reservedFor delete hoga aur naam/phone private doc mein jayega.
  const enqueueTableWriteWithReservation = useCallback(async (
    action: 'set' | 'update',
    tableId: string,
    tablePayload: Record<string, unknown>,
    split: ReturnType<typeof splitTableReservationWrite>,
  ) => {
    queuedDocKeysRef.current.add(`tables:${tableId}`);
    await enqueueOfflineOp({
      id: makeQueueOpId('tables', tableId),
      idempotencyKey: `tables:${tableId}:${Date.now()}`,
      collectionName: 'tables',
      docId: tableId,
      action,
      payload: split.hasReservationField
        ? {...tablePayload, reservedFor: null}
        : tablePayload,
      createdAt: new Date().toISOString(),
    });
    if (split.hasReservationField) {
      const privateCollection = tablePrivateReservationPath(tableId);
      queuedDocKeysRef.current.add(
        `${privateCollection}:${TABLE_PRIVATE_RESERVATION_DOC_ID}`,
      );
      await enqueueOfflineOp({
        id: makeQueueOpId(privateCollection, TABLE_PRIVATE_RESERVATION_DOC_ID),
        idempotencyKey: `${privateCollection}:${TABLE_PRIVATE_RESERVATION_DOC_ID}:${Date.now()}`,
        collectionName: privateCollection,
        docId: TABLE_PRIVATE_RESERVATION_DOC_ID,
        action: split.reservation ? 'set' : 'delete',
        payload: split.reservation
          ? privateReservationDocData(
              split.reservation,
              String(tablePayload.updatedAt || new Date().toISOString()),
            )
          : undefined,
        createdAt: new Date().toISOString(),
      });
    }
    await refreshPendingCount();
  }, [refreshPendingCount]);

  const safeSetDoc = useCallback(
    async (
      collectionName: string,
      docId: string,
      data: Record<string, unknown>,
      options?: {awaitCloud?: boolean},
    ) => {
      const isMainSettingsSave = collectionName === 'restaurantSettings' && docId === 'default';
      const tableSplit =
        collectionName === 'tables' ? splitTableReservationWrite(data) : null;
      const rawClean = stripUndefined(tableSplit ? tableSplit.tableData : data);
      const clean = isMainSettingsSave
        ? stripUndefined(toOperationalSettingsDoc(rawClean, settings.name || DEFAULT_SETTINGS.name))
        : rawClean;
      const privateSettingsPayload = isMainSettingsSave
        ? toPrivateSettingsDoc(rawClean, user?.email)
        : null;
      if (
        tableSplit &&
        !tableSplit.hasReservationField &&
        (clean.status === 'free' || clean.status === 'cleaning') &&
        canWritePrivateReservationRef.current &&
        privateTableReservationsRef.current[docId]
      ) {
        tableSplit.hasReservationField = true;
        tableSplit.reservation = null;
      }
      const offline = !isOnline || !canSyncCloud;
      if (tableSplit?.hasReservationField) {
        setPrivateTableReservations((prev) => ({...prev, [docId]: tableSplit.reservation}));
      }
      // 0ms optimistic state update — every table, order, customer & rider change is instant
      applyOptimisticMutation(collectionName, docId, 'set', {
        ...(isMainSettingsSave ? rawClean : clean),
        ...(tableSplit?.hasReservationField
          ? {reservedFor: tableSplit.reservation || undefined}
          : {}),
        ...(collectionName === 'orders' ? {firestoreDocId: docId} : {}),
        pendingSync: offline,
      });

      if (offline) {
        if (tableSplit) {
          await enqueueTableWriteWithReservation('set', docId, clean, tableSplit);
          return;
        }
        queuedDocKeysRef.current.add(`${collectionName}:${docId}`);
        await enqueueOfflineOp({
          id: makeQueueOpId(collectionName, docId),
          idempotencyKey: `${collectionName}:${docId}:${Date.now()}`,
          collectionName,
          docId,
          action: 'set',
          payload: clean,
          createdAt: new Date().toISOString(),
        }).then(() => refreshPendingCount());
        return;
      }

      if (collectionName.startsWith('orders/') && collectionName.endsWith('/events')) {
        const eventOrderId = collectionName.split('/')[1] || '';
        if (!eventOrderId) return;
        const enqueueEvent = () => {
          queuedDocKeysRef.current.add(`${collectionName}:${docId}`);
          void enqueueOfflineOp({
            id: makeQueueOpId(collectionName, docId),
            idempotencyKey: `${collectionName}:${docId}:${Date.now()}`,
            collectionName,
            docId,
            action: 'set',
            payload: clean,
            status: 'pending',
            createdAt: new Date().toISOString(),
          }).then(() => refreshPendingCount());
        };
        if (isOnline && user) {
          void sqlAddOrderEvent(eventOrderId, docId, clean)
            .then((ok) => {
              if (!ok) enqueueEvent();
            })
            .catch(() => enqueueEvent());
        } else {
          enqueueEvent();
        }
        return;
      }

      if (collectionName === 'orders') {
        if (!isOnline || !user) {
          queuedDocKeysRef.current.add(`orders:${docId}`);
          await enqueueOfflineOp({
            id: makeQueueOpId('orders', docId),
            idempotencyKey: `orders:${docId}:${String(clean.orderRevision || 1)}:${Date.now()}`,
            collectionName: 'orders',
            docId,
            action: 'set',
            payload: clean,
            status: 'pending',
            createdAt: new Date().toISOString(),
          }).then(() => refreshPendingCount());
          return;
        }
        // RULE 1: Persist to IndexedDB queue FIRST BEFORE any network call; remove ONLY after server confirms.
        const orderOpId = makeQueueOpId('orders', docId);
        queuedDocKeysRef.current.add(`orders:${docId}`);
        await enqueueOfflineOp({
          id: orderOpId,
          idempotencyKey: `orders:${docId}:${String(clean.orderRevision || 1)}:${Date.now()}`,
          collectionName: 'orders',
          docId,
          action: 'set',
          payload: clean,
          status: 'pending',
          createdAt: new Date().toISOString(),
        });
        void refreshPendingCount();

        const sqlWrite = withNetworkTimeout(sqlUpsertOrder(docId, clean), 7500)
          .then(async (ok) => {
            if (ok) {
              await removeOfflineOp(orderOpId);
              queuedDocKeysRef.current.delete(`orders:${docId}`);
              void refreshPendingCount();
              applyOptimisticMutation('orders', docId, 'update', {
                firestoreDocId: docId,
                pendingSync: false,
                syncState: 'synced',
                syncError: undefined,
              });
              void patchSyncHistoryEntry(docId, {
                serverRecordId: docId,
                syncStatus: 'synced_to_admin',
                failureReason: undefined,
              });
              setLastSyncedAt(new Date().toISOString());
              return;
            }
            const sqlErr = getLastSqlClientError();
            if (isSqlClientTransientFailure(sqlErr)) {
              // Keep queued in IndexedDB as pending for auto-retry
              applyOptimisticMutation('orders', docId, 'update', {
                pendingSync: true,
                syncState: 'pending',
              });
              return;
            }
            // RULE 2: Server rejected — NEVER delete order; keep in IndexedDB as Failed with Retry!
            const errMsg = sqlErr?.message || 'Supabase rejected order.';
            await setOfflineOpStatus(orderOpId, 'failed', errMsg);
            void refreshPendingCount();
            applyOptimisticMutation('orders', docId, 'update', {
              pendingSync: true,
              syncState: 'failed',
              syncError: errMsg,
            });
            pushToast('error', `${errMsg} — Order kept locally. Tap Retry.`);
          })
          .catch(async (err) => {
            const errMsg = err instanceof Error ? err.message : 'Network error saving order';
            if (isTransientNetworkError(err)) {
              applyOptimisticMutation('orders', docId, 'update', {
                pendingSync: true,
                syncState: 'pending',
              });
            } else {
              await setOfflineOpStatus(orderOpId, 'failed', errMsg);
              applyOptimisticMutation('orders', docId, 'update', {
                pendingSync: true,
                syncState: 'failed',
                syncError: errMsg,
              });
            }
            void refreshPendingCount();
          });
        inFlightOrderWritesRef.current.set(docId, sqlWrite);
        void sqlWrite.finally(() => {
          if (inFlightOrderWritesRef.current.get(docId) === sqlWrite) {
            inFlightOrderWritesRef.current.delete(docId);
          }
        });
        if (options?.awaitCloud) {
          await sqlWrite;
        }
        return;
      }

      if (collectionName === 'printJobs') {
        const enqueuePrintJob = () => {
          queuedDocKeysRef.current.add(`printJobs:${docId}`);
          void enqueueOfflineOp({
            id: makeQueueOpId('printJobs', docId),
            idempotencyKey: `printJobs:${docId}:${Date.now()}`,
            collectionName: 'printJobs',
            docId,
            action: 'set',
            payload: clean,
            status: 'pending',
            createdAt: new Date().toISOString(),
          }).then(() => refreshPendingCount());
        };
        if (isOnline && user) {
          void sqlUpsertPrintJob(docId, clean)
            .then((ok) => {
              if (!ok) enqueuePrintJob();
            })
            .catch(() => enqueuePrintJob());
        } else {
          enqueuePrintJob();
        }
        return;
      }

      if (collectionName === 'riderAssignments') {
        const enqueueAssignment = () => {
          queuedDocKeysRef.current.add(`riderAssignments:${docId}`);
          void enqueueOfflineOp({
            id: makeQueueOpId('riderAssignments', docId),
            idempotencyKey: `riderAssignments:${docId}:${Date.now()}`,
            collectionName: 'riderAssignments',
            docId,
            action: 'set',
            payload: clean,
            status: 'pending',
            createdAt: new Date().toISOString(),
          }).then(() => refreshPendingCount());
        };
        if (isOnline && user) {
          void sqlUpsertRiderAssignment(docId, clean)
            .then((ok) => {
              if (!ok) enqueueAssignment();
            })
            .catch(() => enqueueAssignment());
          void setDoc(doc(db, collectionName, docId), clean, {merge: true}).catch(() => {});
        } else {
          enqueueAssignment();
        }
        return;
      }

      if (tableSplit?.hasReservationField) {
        // Table doc aur private reservation aik batch mein, aadhi
        // reservation kabhi nahi banegi. Fail ho to caller ko saaf error.
        try {
          const batch = writeBatch(db);
          batch.set(
            doc(db, 'tables', docId),
            {...clean, reservedFor: deleteField()},
            {merge: true},
          );
          const privateRef = doc(
            db,
            'tables',
            docId,
            'private',
            TABLE_PRIVATE_RESERVATION_DOC_ID,
          );
          if (tableSplit.reservation) {
            batch.set(
              privateRef,
              privateReservationDocData(
                tableSplit.reservation,
                String(clean.updatedAt || new Date().toISOString()),
              ),
            );
          } else {
            batch.delete(privateRef);
          }
          await withNetworkTimeout(batch.commit(), 12000);
          setLastSyncedAt(new Date().toISOString());
        } catch (err) {
          if (isTransientNetworkError(err)) {
            await enqueueTableWriteWithReservation('set', docId, clean, tableSplit);
            applyOptimisticMutation(collectionName, docId, 'update', {pendingSync: true});
            return;
          }
          throw err;
        }
        return;
      }

      const writePromise = withNetworkTimeout(
        setDoc(doc(db, collectionName, docId), clean, {merge: true}),
        12000,
      )
        .then(() => {
          if (isMainSettingsSave && isAuthorizedAdmin) {
            const mergedSettings = {...settings, ...(rawClean as Partial<RestaurantSettings>)};
            const pubPayload = toPublicSettingsDoc(mergedSettings as Partial<RestaurantSettings> & Record<string, unknown>);
            void setDoc(doc(db, 'publicSettings', 'default'), pubPayload, {merge: true}).catch(() => {});
            if (privateSettingsPayload) {
              void setDoc(
                doc(db, 'restaurantSettings', 'default', 'private', 'config'),
                stripUndefined(privateSettingsPayload),
                {merge: true},
              ).catch(() => {});
            }
          }
          setLastSyncedAt(new Date().toISOString());
        })
        .catch((err) => {
          if (isTransientNetworkError(err)) {
            queuedDocKeysRef.current.add(`${collectionName}:${docId}`);
            void enqueueOfflineOp({
              id: makeQueueOpId(collectionName, docId),
              idempotencyKey: `${collectionName}:${docId}:${Date.now()}`,
              collectionName,
              docId,
              action: 'set',
              payload: clean,
              createdAt: new Date().toISOString(),
            }).then(() => refreshPendingCount());
            applyOptimisticMutation(collectionName, docId, 'update', {pendingSync: true});
            return;
          }
          // Non-transient error (e.g. permission denied / validation failure): rollback local ghost doc on order create
          if (collectionName === 'orders') {
            applyOptimisticMutation('orders', docId, 'delete');
          }
          const traceId = logFirestoreDiagnostic(OperationType.WRITE, `${collectionName}/${docId}`, err);
          pushToast('error', `${formatStaffFriendlyError(err, 'Cloud sync failed.')} (Ref: ${traceId})`);
          if (options?.awaitCloud) {
            throw err;
          }
        })
        .finally(() => {
          if (collectionName === 'orders') {
            if (inFlightOrderWritesRef.current.get(docId) === writePromise) {
              inFlightOrderWritesRef.current.delete(docId);
            }
          }
        });

      if (collectionName === 'orders') {
        inFlightOrderWritesRef.current.set(docId, writePromise);
      }

      if (options?.awaitCloud) {
        await writePromise;
      }
    },
    [isOnline, canSyncCloud, applyOptimisticMutation, refreshPendingCount, pushToast, settings, user, isAuthorizedAdmin, enqueueTableWriteWithReservation],
  );

  const safeUpdateDoc = useCallback(
    async (collectionName: string, docId: string, data: Record<string, unknown>) => {
      const tableSplit =
        collectionName === 'tables' ? splitTableReservationWrite(data) : null;
      const clean = stripUndefined(tableSplit ? tableSplit.tableData : data);
      if (
        tableSplit &&
        !tableSplit.hasReservationField &&
        (clean.status === 'free' || clean.status === 'cleaning') &&
        canWritePrivateReservationRef.current &&
        privateTableReservationsRef.current[docId]
      ) {
        tableSplit.hasReservationField = true;
        tableSplit.reservation = null;
      }
      const offline = !isOnline || !canSyncCloud;
      if (tableSplit?.hasReservationField) {
        setPrivateTableReservations((prev) => ({...prev, [docId]: tableSplit.reservation}));
      }
      // 0ms optimistic state update
      applyOptimisticMutation(collectionName, docId, 'update', {
        ...clean,
        ...(tableSplit?.hasReservationField
          ? {reservedFor: tableSplit.reservation || undefined}
          : {}),
        pendingSync: offline,
      });

      if (offline) {
        if (tableSplit) {
          await enqueueTableWriteWithReservation('update', docId, clean, tableSplit);
          return;
        }
        queuedDocKeysRef.current.add(`${collectionName}:${docId}`);
        await enqueueOfflineOp({
          id: makeQueueOpId(collectionName, docId),
          idempotencyKey: `${collectionName}:${docId}:${Date.now()}`,
          collectionName,
          docId,
          action: 'update',
          payload: clean,
          createdAt: new Date().toISOString(),
        }).then(() => refreshPendingCount());
        return;
      }

      // If an order creation write for this docId is currently in flight, wait briefly (max 4s) so updateDoc never races ahead of setDoc
      if (collectionName === 'orders') {
        const pendingCreate = inFlightOrderWritesRef.current.get(docId);
        if (pendingCreate) {
          await withNetworkTimeout(pendingCreate, 4000).catch(() => {});
        }
      }

      if (collectionName === 'orders') {
        if (!isOnline || !user) {
          queuedDocKeysRef.current.add(`orders:${docId}`);
          await enqueueOfflineOp({
            id: makeQueueOpId('orders', docId, '_upd'),
            idempotencyKey: `orders:${docId}:upd:${Date.now()}`,
            collectionName: 'orders',
            docId,
            action: 'update',
            payload: clean,
            status: 'pending',
            createdAt: new Date().toISOString(),
          }).then(() => refreshPendingCount());
          return;
        }
        // RULE 1: Persist order update to IndexedDB FIRST BEFORE network call; remove ONLY after server confirms.
        const orderOpId = makeQueueOpId('orders', docId, '_upd');
        queuedDocKeysRef.current.add(`orders:${docId}`);
        await enqueueOfflineOp({
          id: orderOpId,
          idempotencyKey: `orders:${docId}:upd:${Date.now()}`,
          collectionName: 'orders',
          docId,
          action: 'update',
          payload: clean,
          status: 'pending',
          createdAt: new Date().toISOString(),
        });
        void refreshPendingCount();

        void withNetworkTimeout(sqlPatchOrder(docId, clean), 7500)
          .then(async (ok) => {
            if (ok) {
              await removeOfflineOp(orderOpId);
              queuedDocKeysRef.current.delete(`orders:${docId}`);
              void refreshPendingCount();
              applyOptimisticMutation('orders', docId, 'update', {
                pendingSync: false,
                syncState: 'synced',
                syncError: undefined,
              });
              setLastSyncedAt(new Date().toISOString());
              return;
            }
            const sqlErr = getLastSqlClientError();
            if (isSqlClientTransientFailure(sqlErr)) {
              applyOptimisticMutation('orders', docId, 'update', {
                pendingSync: true,
                syncState: 'pending',
              });
              return;
            }
            // RULE 2: Server rejected — keep order update in IndexedDB as Failed with Retry!
            const errMsg = sqlErr?.message || 'Supabase rejected order update.';
            await setOfflineOpStatus(orderOpId, 'failed', errMsg);
            void refreshPendingCount();
            applyOptimisticMutation('orders', docId, 'update', {
              pendingSync: true,
              syncState: 'failed',
              syncError: errMsg,
            });
            pushToast('error', `${errMsg} — Update kept locally. Tap Retry.`);
          })
          .catch(async (err) => {
            const errMsg = err instanceof Error ? err.message : 'Network error updating order';
            if (isTransientNetworkError(err)) {
              applyOptimisticMutation('orders', docId, 'update', {
                pendingSync: true,
                syncState: 'pending',
              });
            } else {
              await setOfflineOpStatus(orderOpId, 'failed', errMsg);
              applyOptimisticMutation('orders', docId, 'update', {
                pendingSync: true,
                syncState: 'failed',
                syncError: errMsg,
              });
            }
            void refreshPendingCount();
          });
        return;
      }

      if (collectionName === 'riderAssignments') {
        const enqueueAssignmentUpd = () => {
          queuedDocKeysRef.current.add(`riderAssignments:${docId}`);
          void enqueueOfflineOp({
            id: makeQueueOpId('riderAssignments', docId),
            idempotencyKey: `riderAssignments:${docId}:upd:${Date.now()}`,
            collectionName: 'riderAssignments',
            docId,
            action: 'update',
            payload: clean,
            status: 'pending',
            createdAt: new Date().toISOString(),
          }).then(() => refreshPendingCount());
        };
        if (isOnline && user) {
          void sqlUpsertRiderAssignment(docId, clean)
            .then((ok) => {
              if (!ok) enqueueAssignmentUpd();
            })
            .catch(() => enqueueAssignmentUpd());
          void updateDoc(doc(db, collectionName, docId), clean).catch(() => {});
        } else {
          enqueueAssignmentUpd();
        }
        return;
      }

      if (tableSplit?.hasReservationField) {
        // Reserve save / cancel: table doc se reservedFor delete aur
        // private doc set/delete aik batch mein. Fail caller ko milega.
        try {
          const batch = writeBatch(db);
          batch.update(doc(db, 'tables', docId), {...clean, reservedFor: deleteField()});
          const privateRef = doc(
            db,
            'tables',
            docId,
            'private',
            TABLE_PRIVATE_RESERVATION_DOC_ID,
          );
          if (tableSplit.reservation) {
            batch.set(
              privateRef,
              privateReservationDocData(
                tableSplit.reservation,
                String(clean.updatedAt || new Date().toISOString()),
              ),
            );
          } else {
            batch.delete(privateRef);
          }
          await withNetworkTimeout(batch.commit(), 12000);
          setLastSyncedAt(new Date().toISOString());
        } catch (err) {
          if (isTransientNetworkError(err)) {
            await enqueueTableWriteWithReservation('update', docId, clean, tableSplit);
            applyOptimisticMutation(collectionName, docId, 'update', {pendingSync: true});
            return;
          }
          throw err;
        }
        return;
      }

      // Non-blocking background cloud sync (non-order collections only; orders returned above)
      void withNetworkTimeout(updateDoc(doc(db, collectionName, docId), clean), 12000)
        .then(() => {
          setLastSyncedAt(new Date().toISOString());
        })
        .catch((err) => {
          if (isTransientNetworkError(err)) {
            queuedDocKeysRef.current.add(`${collectionName}:${docId}`);
            void enqueueOfflineOp({
              id: makeQueueOpId(collectionName, docId),
              idempotencyKey: `${collectionName}:${docId}:${Date.now()}`,
              collectionName,
              docId,
              action: 'update',
              payload: clean,
              createdAt: new Date().toISOString(),
            }).then(() => refreshPendingCount());
            return;
          }
          const traceId = logFirestoreDiagnostic(OperationType.UPDATE, `${collectionName}/${docId}`, err, {
            affectedKeys: Object.keys(clean),
            isOwner,
            isCounterStaff,
            authStatus: currentAuthRecord?.status || null,
          });
          pushToast('error', `${formatStaffFriendlyError(err, 'Cloud update failed.')} (Ref: ${traceId})`);
        });
    },
    [isOnline, canSyncCloud, applyOptimisticMutation, refreshPendingCount, pushToast, isOwner, isCounterStaff, currentAuthRecord, enqueueTableWriteWithReservation, user],
  );

  const safeDeleteDoc = useCallback(
    async (collectionName: string, docId: string) => {
      if (!collectionName || !docId) {
        throw new Error('Invalid record identifier.');
      }
      if (collectionName === 'orders' && isOnline && user) {
        const matchedOrder = ordersRef.current.find(
          (o) => o.id === docId || o.firestoreDocId === docId || o.supabaseId === docId,
        );
        const tombKeys = matchedOrder ? extractOrderIdentityKeys(matchedOrder) : [docId];
        if (!tombKeys.includes(docId)) tombKeys.push(docId);
        recordDeletedOrderTombstones(tombKeys);
        const deletedOk = await sqlDeleteOrder(docId);
        if (!deletedOk) {
          const sqlErr = getLastSqlClientError();
          if (isSqlClientTransientFailure(sqlErr)) {
            applyOptimisticMutation('orders', docId, 'delete');
            await enqueueOfflineOp({
              id: makeQueueOpId('orders', docId, '_del'),
              idempotencyKey: `orders:${docId}:del:${Date.now()}`,
              collectionName: 'orders',
              docId,
              action: 'delete',
              createdAt: new Date().toISOString(),
            });
            await refreshPendingCount();
            return;
          }
          if (sqlErr?.status !== 404) {
            throw new Error(sqlErr?.message || 'Unable to delete order from Supabase.');
          }
        }
        applyOptimisticMutation('orders', docId, 'delete');
        setLastSyncedAt(new Date().toISOString());
        return;
      }
      const enqueueDeleteOps = async () => {
        await enqueueOfflineOp({
          id: makeQueueOpId(collectionName, docId, '_del'),
          idempotencyKey: `${collectionName}:${docId}:del:${Date.now()}`,
          collectionName,
          docId,
          action: 'delete',
          createdAt: new Date().toISOString(),
        });
        if (collectionName === 'tables') {
          // Table delete se subcollection khud nahi marti, private
          // reservation ka phone orphan nahi chhorna.
          const privateCollection = tablePrivateReservationPath(docId);
          await enqueueOfflineOp({
            id: makeQueueOpId(privateCollection, TABLE_PRIVATE_RESERVATION_DOC_ID, '_del'),
            idempotencyKey: `${privateCollection}:${TABLE_PRIVATE_RESERVATION_DOC_ID}:del:${Date.now()}`,
            collectionName: privateCollection,
            docId: TABLE_PRIVATE_RESERVATION_DOC_ID,
            action: 'delete',
            createdAt: new Date().toISOString(),
          });
        }
        await refreshPendingCount();
      };
      if (!isOnline || !user || !user.emailVerified) {
        applyOptimisticMutation(collectionName, docId, 'delete');
        if (collectionName === 'tables') {
          setPrivateTableReservations((prev) => ({...prev, [docId]: null}));
        }
        await enqueueDeleteOps();
        return;
      }

      try {
        if (collectionName === 'tables') {
          const batch = writeBatch(db);
          batch.delete(doc(db, 'tables', docId));
          batch.delete(doc(db, 'tables', docId, 'private', TABLE_PRIVATE_RESERVATION_DOC_ID));
          await withNetworkTimeout(batch.commit(), 8000);
          setPrivateTableReservations((prev) => ({...prev, [docId]: null}));
        } else {
          await withNetworkTimeout(deleteDoc(doc(db, collectionName, docId)), 8000);
        }
        applyOptimisticMutation(collectionName, docId, 'delete');
        setLastSyncedAt(new Date().toISOString());
      } catch (err) {
        if (isTransientNetworkError(err)) {
          applyOptimisticMutation(collectionName, docId, 'delete');
          await enqueueDeleteOps();
          return;
        }
        const traceId = logFirestoreDiagnostic(OperationType.DELETE, `${collectionName}/${docId}`, err);
        throw new Error(`${formatStaffFriendlyError(err, 'Unable to delete record.')} (Ref: ${traceId})`);
      }
    },
    [isOnline, user, applyOptimisticMutation, refreshPendingCount],
  );

  const deleteOrderWithCleanup = useCallback(
    async (order: OrderRecord, reason?: string) => {
      if (!isOwner || !isAuthorizedAdmin) {
        throw new Error('Only the verified Super Admin may delete orders.');
      }
      const orderDocId = resolveOrderDocId(order);
      if (!orderDocId) {
        throw new Error('Cannot delete order: missing order ID.');
      }
      const cleanReason = (reason || 'Deleted by Admin').trim().slice(0, 400) || 'Deleted by Admin';
      if (deletingOrderIdsRef.current.has(orderDocId)) {
        return;
      }
      deletingOrderIdsRef.current.add(orderDocId);
      try {
        const nowIso = new Date().toISOString();
        const actor = user?.email || adminProfile?.email || 'admin';

        // Record durable tombstones before deleting so no cache/backfill can resurrect this order
        recordDeletedOrderTombstones(extractOrderIdentityKeys(order).concat(orderDocId));

        // Permanently delete order document from Supabase and Firestore
        await safeDeleteDoc('orders', orderDocId);
        if (order.id && order.id !== orderDocId) {
          applyOptimisticMutation('orders', order.id, 'delete');
        }
        setOrdersTotalCount((prev) => (typeof prev === 'number' && prev > 0 ? prev - 1 : prev));

        // Best-effort cleanup of linked records (never block order deletion)
        const cleanupTasks: Promise<unknown>[] = [
          safeDeleteDoc('publicOrderTracking', orderDocId).catch(() => {}),
          safeDeleteDoc('riderAssignments', `assign_${orderDocId}`).catch(() => {}),
        ];

        for (const a of riderAssignments) {
          if (a.orderId === orderDocId || a.orderId === order.id) {
            cleanupTasks.push(safeDeleteDoc('riderAssignments', a.id).catch(() => {}));
          }
        }

        const orderTableId = String(order.tableId || '').trim();
        const orderTableNumMatch = String(order.tableLabel || '').match(/\d+/);
        const orderTableNum = orderTableNumMatch ? orderTableNumMatch[0] : '';
        const linkedTable = tables.find(
          (t) =>
            (orderTableId && (t.id === orderTableId || String(t.number) === orderTableId)) ||
            (orderTableNum && String(t.number) === orderTableNum),
        );
        if (linkedTable) {
          const orderKeys = new Set(extractOrderIdentityKeys(order).concat(orderDocId));
          const tableOrderRef = String(linkedTable.activeOrderId || '').trim();
          const shouldFreeTable =
            !tableOrderRef ||
            orderKeys.has(tableOrderRef) ||
            linkedTable.status === 'occupied';
          if (shouldFreeTable && !orders.some((other) => {
            const otherId = resolveOrderDocId(other);
            if (!otherId || orderKeys.has(otherId)) return false;
            const otherTableRef = String(other.tableId || '').trim();
            const otherTableNumMatch = String(other.tableLabel || '').match(/\d+/);
            const otherTableNum = otherTableNumMatch ? otherTableNumMatch[0] : '';
            const sameTable =
              otherTableRef === linkedTable.id ||
              (otherTableRef && otherTableRef === String(linkedTable.number)) ||
              (otherTableNum && otherTableNum === String(linkedTable.number));
            const s = String(other.status || '').toLowerCase();
            const terminal = s === 'completed' || s === 'cancelled' || s === 'delivered' || other.bumpedIncomplete;
            return sameTable && !terminal;
          })) {
            const guardUntil = Date.now() + 45_000;
            freedTableGuardsRef.current.set(linkedTable.id, {orderIds: orderKeys, expiresAt: guardUntil});
            applyOptimisticMutation('tables', linkedTable.id, 'update', {
              status: 'free',
              guestCount: 0,
              activeOrderId: '',
              occupiedSince: '',
              serverName: '',
              updatedAt: nowIso,
            });
            cleanupTasks.push(
              safeUpdateDoc('tables', linkedTable.id, {
                status: 'free',
                guestCount: 0,
                activeOrderId: '',
                occupiedSince: '',
                serverName: '',
                updatedAt: nowIso,
              }).catch(() => {}),
            );
          }
        }

        if (order.riderId) {
          const linkedRider = riders.find((r) => r.id === order.riderId);
          if (linkedRider && (linkedRider.activeOrderId === orderDocId || linkedRider.activeOrderId === order.id)) {
            cleanupTasks.push(
              safeUpdateDoc('riders', order.riderId, {
                activeOrderId: '',
                updatedAt: nowIso,
              }).catch(() => {}),
            );
          }
        }

        const auditId = `audit_del_ord_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        cleanupTasks.push(
          safeSetDoc('auditLogs', auditId, {
            id: auditId,
            action: 'order_deleted',
            entityType: 'order',
            entityId: orderDocId,
            summary: `Deleted order #${order.orderNumber}`,
            details: `Status: ${order.status}, Payment: ${order.paymentStatus}, Total: Rs ${order.totalPkr}, Reason: ${cleanReason}`,
            actorEmail: actor,
            actorUid: user?.uid || '',
            createdAt: nowIso,
          }).catch(() => {}),
        );

        await Promise.allSettled(cleanupTasks);
        pushToast('success', `Order #${order.orderNumber} permanently deleted.`);
      } finally {
        deletingOrderIdsRef.current.delete(orderDocId);
      }
    },
    [
      isOwner,
      isAuthorizedAdmin,
      user,
      adminProfile,
      safeDeleteDoc,
      safeSetDoc,
      safeUpdateDoc,
      applyOptimisticMutation,
      tables,
      riders,
      riderAssignments,
      pushToast,
    ],
  );

  const deleteRiderProfile = useCallback(
    async (riderId: string, reason?: string): Promise<{ok: boolean; message: string}> => {
      if (!isOwner || !isAuthorizedAdmin) {
        pushToast('error', 'Only the verified Super Admin can delete rider profiles.');
        return {ok: false, message: 'Unauthorized'};
      }
      try {
        const actor = user?.email || adminProfile?.email || 'admin';
        const nowIso = new Date().toISOString();
        const auditId = `audit_del_rider_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        await safeSetDoc('auditLogs', auditId, {
          id: auditId,
          action: 'rider_deleted',
          entityType: 'rider',
          entityId: riderId,
          summary: `Deleted rider ${riderId}`,
          details: (reason || 'Admin manual deletion').slice(0, 400),
          actorEmail: actor,
          actorUid: user?.uid || '',
          createdAt: nowIso,
        });
        await safeDeleteDoc('riders', riderId);
        if (isOnline && user && user.emailVerified) {
          await deleteDoc(doc(db, 'riderDevices', riderId)).catch(() => {});
        }
        pushToast('success', 'Rider profile permanently deleted from fleet.');
        return {ok: true, message: 'Rider deleted successfully'};
      } catch (err) {
        const msg = formatStaffFriendlyError(err, 'Failed to delete rider.');
        pushToast('error', msg);
        return {ok: false, message: msg};
      }
    },
    [isAuthorizedAdmin, isOwner, user, adminProfile, isOnline, safeSetDoc, safeDeleteDoc, pushToast],
  );

  const deleteCustomerRecord = useCallback(
    async (customerId: string, reason?: string): Promise<{ok: boolean; message: string}> => {
      if (!isOwner || !isAuthorizedAdmin) {
        pushToast('error', 'Only the verified Super Admin can delete customer records.');
        return {ok: false, message: 'Unauthorized'};
      }
      try {
        const actor = user?.email || adminProfile?.email || 'admin';
        const nowIso = new Date().toISOString();
        const auditId = `audit_del_cust_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        await safeSetDoc('auditLogs', auditId, {
          id: auditId,
          action: 'customer_deleted',
          entityType: 'customer',
          entityId: customerId,
          summary: `Deleted customer ${customerId}`,
          details: (reason || 'Admin manual deletion').slice(0, 400),
          actorEmail: actor,
          actorUid: user?.uid || '',
          createdAt: nowIso,
        });
        await safeDeleteDoc('customers', customerId);
        pushToast('success', 'Customer record permanently deleted from directory.');
        return {ok: true, message: 'Customer deleted successfully'};
      } catch (err) {
        const msg = formatStaffFriendlyError(err, 'Failed to delete customer.');
        pushToast('error', msg);
        return {ok: false, message: msg};
      }
    },
    [isAuthorizedAdmin, isOwner, user, adminProfile, safeSetDoc, safeDeleteDoc, pushToast],
  );

  const dailyReports = useMemo(() => {
    const byKey = new Map<string, DailyReportRecord>();
    for (const r of localDailyReports) {
      byKey.set(r.cycleKey || r.id, r);
    }
    for (const log of backupLogs) {
      if (log.type === 'daily_closing_report' && log.backupDataJson) {
        try {
          const parsed = JSON.parse(log.backupDataJson) as DailyReportRecord;
          const k = parsed.cycleKey || parsed.id;
          const existing = byKey.get(k);
          if (!existing || (existing.ordersSnapshot.length === 0 && parsed.ordersSnapshot?.length > 0)) {
            byKey.set(k, parsed);
          }
        } catch {
          // ignore malformed log json
        }
      }
    }
    return Array.from(byKey.values()).sort((a, b) => compareDateDesc(a.createdAt, b.createdAt));
  }, [localDailyReports, backupLogs]);

  const businessCycle = useMemo(
    () =>
      getBusinessCycleBounds(
        settings.dailyClosingTime,
        settings.lastDayClosedAt,
        new Date(nowTick),
      ),
    [settings.dailyClosingTime, settings.lastDayClosedAt, nowTick],
  );

  const persistArchivedDailyReport = useCallback(
    async (report: DailyReportRecord) => {
      setLocalDailyReports((prev) => {
        const filtered = prev.filter((r) => r.cycleKey !== report.cycleKey && r.id !== report.id);
        const next = [report, ...filtered].slice(0, 90);
        try {
          localStorage.setItem('dera_daily_reports_archive_v1', JSON.stringify(next));
        } catch {
          // ignore quota overflow by storing slimmed snapshots
          try {
            const slim = next.map((item, idx) =>
              idx > 14 ? {...item, ordersSnapshot: [], expensesSnapshot: []} : item,
            );
            localStorage.setItem('dera_daily_reports_archive_v1', JSON.stringify(slim));
          } catch {
            // ignore
          }
        }
        return next;
      });

      const slimForCloud: DailyReportRecord = {
        ...report,
        ordersSnapshot: report.ordersSnapshot.slice(0, 40).map((o) => ({
          ...o,
          paymentProofDataUrl: undefined,
        })),
        expensesSnapshot: report.expensesSnapshot.slice(0, 40),
      };

      const logDoc: BackupLog = {
        id: report.id,
        type: 'daily_closing_report',
        summary: `Daily Closing (${report.businessDateLabel}): ${report.totalOrders} orders · Sales Rs ${Math.round(report.netSalesPkr)} · Cash in Daraj Rs ${Math.round(report.expectedCashInDrawerPkr)}`,
        affectedCount: report.totalOrders,
        backupDataJson: JSON.stringify(slimForCloud).slice(0, 350000),
        actorEmail: report.actorEmail,
        createdAt: report.createdAt,
      };
      await safeSetDoc('backupLogs', report.id, logDoc as unknown as Record<string, unknown>);
    },
    [safeSetDoc],
  );

  const closeCurrentBusinessDay = useCallback(
    async (downloadPdf = true): Promise<DailyReportRecord> => {
      if (!isOwner || !isAuthorizedAdmin) {
        throw new Error('Only the verified Super Admin may close the business day.');
      }
      const nowIso = new Date().toISOString();
      const startIso = businessCycle.effectiveStartIso;
      const cycleOrders = orders.filter((o) => {
        const ts = toSafeIsoString(o.createdAt);
        return Boolean(ts) && ts >= startIso && ts <= nowIso;
      });
      const cycleExpenses = expenses.filter((e) => {
        const ts = toSafeIsoString(e.createdAt);
        return Boolean(ts) && ts >= startIso && ts <= nowIso;
      });
      const openingCashPkr = resolveOpeningCashPkr(settings, cashSessions);
      const report = buildDailyReportRecord({
        cycleKey: `${businessCycle.cycleKey}_closed_${nowIso.slice(11, 19).replace(/:/g, '')}`,
        businessDateLabel: businessCycle.cycleLabel,
        cycleStartIso: startIso,
        cycleEndIso: nowIso,
        closingTimeLabel: businessCycle.closingTimeLabel,
        orders: cycleOrders,
        expenses: cycleExpenses,
        tables,
        openingCashPkr,
        triggerMode: 'manual_close',
        pdfAutoGenerated: downloadPdf,
        actorEmail: user?.email || adminProfile?.email || 'admin',
      });

      await persistArchivedDailyReport(report);

      try {
        const raw = localStorage.getItem('dera_archived_cycles_v1');
        const list = raw ? (JSON.parse(raw) as string[]) : [];
        if (!list.includes(report.cycleKey)) {
          localStorage.setItem('dera_archived_cycles_v1', JSON.stringify([...list, report.cycleKey].slice(-60)));
        }
        localStorage.setItem('dera_last_seen_cycle_key_v1', businessCycle.cycleKey);
      } catch {
        // ignore
      }

      if (downloadPdf) {
        downloadDailyReportArchivePdf(report, settings);
      }

      await safeSetDoc('restaurantSettings/default/private', 'config', {
        lastDayClosedAt: nowIso,
        updatedAt: nowIso,
      });

      pushToast(
        'success',
        `Day closed (${report.totalOrders} orders archived, Dashboard reset to 0).${downloadPdf ? ' Daily PDF downloaded.' : ''}`,
      );
      return report;
    },
    [
      isOwner,
      isAuthorizedAdmin,
      businessCycle,
      orders,
      expenses,
      settings,
      cashSessions,
      tables,
      user,
      adminProfile,
      persistArchivedDailyReport,
      safeSetDoc,
      pushToast,
    ],
  );

  // Automatic Daily Closing Rollover & Auto-PDF Archive when Closing Time (e.g. 12:00 PM) passes
  useEffect(() => {
    if (!authReady || !isAuthorizedAdmin) return;
    const prevKey = businessCycle.prevCycleKey;
    const curKey = businessCycle.cycleKey;

    let archivedKeys: string[] = [];
    let lastSeenKey = '';
    try {
      const rawArch = localStorage.getItem('dera_archived_cycles_v1');
      archivedKeys = rawArch ? (JSON.parse(rawArch) as string[]) : [];
      lastSeenKey = localStorage.getItem('dera_last_seen_cycle_key_v1') || '';
    } catch {
      // ignore
    }

    const alreadyArchived =
      archivedKeys.includes(prevKey) || dailyReports.some((r) => r.cycleKey === prevKey);

    const prevOrders = orders.filter((o) => {
      const ts = toSafeIsoString(o.createdAt);
      return (
        Boolean(ts) &&
        ts >= businessCycle.prevCycleStartIso &&
        ts < businessCycle.prevCycleEndIso
      );
    });
    const prevExpenses = expenses.filter((e) => {
      const ts = toSafeIsoString(e.createdAt);
      return (
        Boolean(ts) &&
        ts >= businessCycle.prevCycleStartIso &&
        ts < businessCycle.prevCycleEndIso
      );
    });

    const hasPreviousActivity = prevOrders.length > 0 || prevExpenses.length > 0;
    const crossedClosingBoundary = Boolean(lastSeenKey) && lastSeenKey !== curKey;

    if (!alreadyArchived && (hasPreviousActivity || crossedClosingBoundary)) {
      try {
        localStorage.setItem(
          'dera_archived_cycles_v1',
          JSON.stringify([...archivedKeys, prevKey].slice(-60)),
        );
      } catch {
        // ignore
      }

      const openingCashPkr = resolveOpeningCashPkr(settings, cashSessions);
      const autoPdf = settings.autoGenerateDailyPdf !== false;
      const report = buildDailyReportRecord({
        cycleKey: prevKey,
        businessDateLabel: businessCycle.prevCycleLabel,
        cycleStartIso: businessCycle.prevCycleStartIso,
        cycleEndIso: businessCycle.prevCycleEndIso,
        closingTimeLabel: businessCycle.closingTimeLabel,
        orders: prevOrders,
        expenses: prevExpenses,
        tables,
        openingCashPkr,
        triggerMode: 'auto_closing',
        pdfAutoGenerated: autoPdf,
        actorEmail: user?.email || adminProfile?.email || 'auto-closing',
      });

      void persistArchivedDailyReport(report).then(() => {
        if (autoPdf) {
          downloadDailyReportArchivePdf(report, settings);
        }
        pushToast(
          'info',
          `Closing time (${businessCycle.closingTimeLabel}) reached — Daily Report saved to Daily Archive${autoPdf ? ' & PDF created' : ''}.`,
        );
      });
    }

    if (lastSeenKey !== curKey) {
      try {
        localStorage.setItem('dera_last_seen_cycle_key_v1', curKey);
      } catch {
        // ignore
      }
    }
  }, [
    authReady,
    isAuthorizedAdmin,
    businessCycle,
    dailyReports,
    orders,
    expenses,
    settings,
    cashSessions,
    tables,
    user,
    adminProfile,
    persistArchivedDailyReport,
    pushToast,
  ]);

  // Attach bounded real-time Firestore listeners once authenticated as Admin, Counter Staff, OR Approved Waiter
  const userUid = user?.uid || null;
  const userEmailVerified = Boolean(user?.emailVerified);
  useEffect(() => {
    const canAttachAdmin = Boolean(authReady && isAuthorizedAdmin && userUid && userEmailVerified);
    const canAttachCounter = Boolean(
      authReady &&
        !canAttachAdmin &&
        isCounterStaff &&
        userUid &&
        userEmailVerified,
    );
    const canAttachWaiter = Boolean(
      authReady &&
        disableAutoPrint &&
        !canAttachAdmin &&
        !canAttachCounter &&
        (isApprovedWaiter || waiterProfile?.status === 'approved') &&
        userUid &&
        userEmailVerified,
    );
    if (!canAttachAdmin && !canAttachCounter && !canAttachWaiter) return;

    let disposed = false;
    let secondaryAttached = false;
    let quotaExceeded = false;
    let quotaNotified = false;
    let supabaseSqlSynced = false;
    let wave2Timer: ReturnType<typeof setTimeout> | null = null;
    const unsubs: (() => void)[] = [];
    const fsUnsubs: (() => void)[] = [];

    const QUOTA_COOLDOWN_KEY = 'dera_fs_quota_cooldown_until_v1';
    const isInQuotaCooldown = (): boolean => {
      try {
        const until = Number(localStorage.getItem(QUOTA_COOLDOWN_KEY) || '0');
        return Number.isFinite(until) && until > Date.now();
      } catch {
        return false;
      }
    };
    const markQuotaCooldown = (minutes = 15) => {
      try {
        localStorage.setItem(QUOTA_COOLDOWN_KEY, String(Date.now() + minutes * 60_000));
      } catch {
        // ignore storage errors
      }
    };
    const stopAllListeners = () => {
      while (fsUnsubs.length > 0) {
        const stop = fsUnsubs.pop();
        try {
          stop?.();
        } catch {
          // ignore teardown errors
        }
      }
      while (unsubs.length > 0) {
        const stop = unsubs.pop();
        try {
          stop?.();
        } catch {
          // ignore teardown errors
        }
      }
    };
    const tripQuotaBreaker = (_op: OperationType, path: string, err: unknown) => {
      quotaExceeded = true;
      markQuotaCooldown(15);
      if (wave2Timer) {
        clearTimeout(wave2Timer);
        wave2Timer = null;
      }
      // Immediately unsubscribe all Firestore listeners so no retry storm hits the exhausted quota
      stopAllListeners();
      if (!quotaNotified) {
        quotaNotified = true;
        console.warn(
          `[DeraAdmin:QuotaGuard] Firestore daily quota reached at ${path}. Pausing Firestore listeners for 15m; live Supabase operational sync remains active.`,
        );
      }
      if (path === 'orders' && !supabaseSqlSynced) {
        setOrdersCacheStatus('cached');
        setLastSyncError(formatStaffFriendlyError(err));
      }
    };

    const listen = <T,>(
      path: string,
      q: ReturnType<typeof query>,
      setter: React.Dispatch<React.SetStateAction<T[]>>,
      mapper?: (id: string, data: Record<string, unknown>) => T,
      sortFn?: (a: T, b: T) => number,
    ) => {
      const u = onSnapshot(
        q,
        (snap) => {
          const nowMs = Date.now();
          if (path === 'orders' && settledOrderGuardsRef.current.size > 0) {
            for (const [k, exp] of settledOrderGuardsRef.current) {
              if (exp <= nowMs) settledOrderGuardsRef.current.delete(k);
            }
          }
          if (path === 'tables' && freedTableGuardsRef.current.size > 0) {
            for (const [k, entry] of freedTableGuardsRef.current) {
              if (entry.expiresAt <= nowMs) freedTableGuardsRef.current.delete(k);
            }
          }
          const mapped = snap.docs.map((d) => {
            const raw = d.data() as Record<string, unknown>;
            const item = mapper ? mapper(d.id, raw) : ({id: d.id, ...raw} as T);
            if (path === 'orders') {
              const ord = item as unknown as OrderRecord;
              const isGuarded =
                settledOrderGuardsRef.current.has(d.id) ||
                (ord.id && settledOrderGuardsRef.current.has(ord.id)) ||
                (ord.firestoreDocId && settledOrderGuardsRef.current.has(ord.firestoreDocId));
              if (isGuarded && ord.status !== 'completed' && ord.status !== 'cancelled') {
                return {
                  ...ord,
                  status: 'completed',
                  operationalState: 'COMPLETED',
                  paymentStatus: 'paid',
                  paymentState: 'PAID_COMPLETE',
                  paymentStateNormalized: 'PAID',
                  remainingBalancePkr: 0,
                } as unknown as T;
              }
            } else if (path === 'tables') {
              const tbl = item as unknown as DiningTable;
              const guard = freedTableGuardsRef.current.get(d.id);
              if (guard && tbl.status !== 'free') {
                const refOrderId = String(tbl.activeOrderId || '').trim();
                const isSameOrSettledOrder =
                  !refOrderId ||
                  guard.orderIds.has(refOrderId) ||
                  settledOrderGuardsRef.current.has(refOrderId);
                if (isSameOrSettledOrder) {
                  return {
                    ...tbl,
                    status: 'free',
                    guestCount: 0,
                    activeOrderId: '',
                    occupiedSince: '',
                    serverName: '',
                  } as unknown as T;
                }
              }
            }
            return item;
          });
          setter((prev) => {
            // Preserve ONLY genuinely queued offline ops or currently in-flight writes (never resurrect deleted/stale localStorage ghosts)
            const pendingLocal = prev.filter((item) => {
              const id = (item as {id?: string}).id || '';
              if (!id) return false;
              const isQueued = queuedDocKeysRef.current.has(`${path}:${id}`);
              const isInFlight = path === 'orders' && inFlightOrderWritesRef.current.has(id);
              return Boolean((item as {pendingSync?: boolean}).pendingSync) && (isQueued || isInFlight);
            });
            if (pendingLocal.length === 0) {
              if (sortFn) mapped.sort(sortFn);
              return mapped;
            }
            const byId = new Map<string, T>();
            for (const item of mapped) {
              byId.set((item as {id: string}).id, item);
            }
            for (const localItem of pendingLocal) {
              byId.set((localItem as {id: string}).id, localItem);
            }
            const merged = Array.from(byId.values());
            if (sortFn) merged.sort(sortFn);
            return merged;
          });
          setLastSyncedAt(new Date().toISOString());
          if (path === 'orders') {
            setOrdersCacheStatus('synced');
            setLastSyncError(null);
          }
        },
        (err) => {
          const code = (err as {code?: string})?.code;
          if (code === 'failed-precondition') {
            console.warn(
              `Firestore listener (${path}) requires a composite index or precondition:`,
              err.message,
            );
            logFirestoreDiagnostic(OperationType.LIST, path, err);
            if (path === 'orders') setOrdersCacheStatus('sync_failed');
            return;
          }
          if (code === 'resource-exhausted' || String(err.message || '').toLowerCase().includes('quota exceeded')) {
            tripQuotaBreaker(OperationType.LIST, path, err);
            return;
          }
          if (code === 'unavailable' || code === 'cancelled') {
            console.warn(`Firestore listener (${path}) waiting for network:`, err.message);
            return;
          }
          if (path === 'orders') {
            setOrdersCacheStatus('sync_failed');
            setLastSyncError(formatStaffFriendlyError(err));
          }
          logFirestoreDiagnostic(OperationType.LIST, path, err);
          if (isFirestoreInternalError(err)) {
            pushToast('warning', formatStaffFriendlyError(err));
          }
        },
      );
      unsubs.push(u);
    };

    const attachSecondaryListeners = () => {
      if (disposed || secondaryAttached || quotaExceeded) return;
      secondaryAttached = true;

      listen<MenuCategory>(
        'menuCategories',
        query(collection(db, 'menuCategories'), limit(60)),
        setCategories,
        (id, d) => ({
          ...(d as unknown as MenuCategory),
          id,
          name: String(d.name || id),
          sortOrder: Number(d.sortOrder ?? 999) || 0,
          active: d.active !== false,
        }),
        (a, b) => a.sortOrder - b.sortOrder,
      );
      listen<MenuItem>(
        'menuItems',
        query(collection(db, 'menuItems'), limit(150)),
        setMenuItems,
        (id, d) =>
          applyDefaultCatalogVariants({
            ...(d as unknown as MenuItem),
            id,
            name: String(d.name || id),
            categoryId: String(d.categoryId || ''),
            categoryName: String(d.categoryName || ''),
            pricePkr: Number(d.pricePkr ?? d.price ?? 0) || 0,
            available: d.available !== false,
          }),
      );

      // Operational dispatch & rider listeners for both Admin and Counter staff (never waiters)
      if (canAttachAdmin || canAttachCounter) {
        listen<RiderRecord>(
          'riders',
          query(collection(db, 'riders'), limit(50)),
          setRiders,
          (id, d) => ({
            ...(d as unknown as RiderRecord),
            id,
            lastSeenAt: toSafeIsoString(d.lastSeenAt) || undefined,
          }),
        );
        listen<RiderAssignment>(
          'riderAssignments',
          query(collection(db, 'riderAssignments'), orderBy('assignedAt', 'desc'), limit(60)),
          setRiderAssignments,
          (id, d) => ({
            ...(d as unknown as RiderAssignment),
            id,
            assignedAt: toSafeIsoString(d.assignedAt),
          }),
          (a, b) => compareDateDesc(a.assignedAt, b.assignedAt),
        );
        listen<NotificationLog>(
          'notifications',
          query(collection(db, 'notifications'), orderBy('createdAt', 'desc'), limit(50)),
          setNotifications,
          (id, d) => ({
            ...(d as unknown as NotificationLog),
            id,
            createdAt: toSafeIsoString(d.createdAt),
          }),
          (a, b) => compareDateDesc(a.createdAt, b.createdAt),
        );
        listen<CustomerRecord>(
          'customers',
          query(collection(db, 'customers'), limit(120)),
          setCustomers,
          (id, d) => ({
            ...(d as unknown as CustomerRecord),
            id,
            locationUpdatedAt: toSafeIsoString(d.locationUpdatedAt) || undefined,
            loggedInAt: toSafeIsoString(d.loggedInAt) || undefined,
            lastKhataAt: toSafeIsoString(d.lastKhataAt) || undefined,
            lastOrderAt: toSafeIsoString(d.lastOrderAt) || undefined,
            updatedAt: toSafeIsoString(d.updatedAt) || undefined,
          }),
        );
      }

      // Admin-only collections (strictly blocked for Counter & Waiter roles)
      if (canAttachAdmin) {
        listen<KhataTransaction>(
          'khataTransactions',
          query(collection(db, 'khataTransactions'), orderBy('createdAt', 'desc'), limit(100)),
          setKhataTransactions,
          (id, d) => ({
            ...(d as unknown as KhataTransaction),
            id,
            createdAt: toSafeIsoString(d.createdAt),
          }),
          (a, b) => compareDateDesc(a.createdAt, b.createdAt),
        );
        listen<AdminUser>('admins', query(collection(db, 'admins'), limit(30)), setAdmins);
        listen<AuthorizedStaffEmail>(
          'authorizedEmails',
          query(collection(db, 'authorizedEmails'), limit(60)),
          setAuthorizedEmails,
          (id, d) => {
            const emailStr = String(d.email || id);
            const rawName = typeof d.name === 'string' ? d.name.trim() : '';
            const isLegacyAsadOwner = isPrimaryOwnerEmail(emailStr) && (!rawName || /^asad(\b|\s)/i.test(rawName));
            if (isLegacyAsadOwner && isOwner) {
              void setDoc(
                doc(db, 'authorizedEmails', id),
                {name: 'Nasir', updatedAt: new Date().toISOString()},
                {merge: true},
              ).catch(() => {});
            }
            return {
              ...(d as unknown as AuthorizedStaffEmail),
              id,
              email: emailStr,
              name: isLegacyAsadOwner ? 'Nasir' : rawName || emailStr.split('@')[0],
              createdAt: toSafeIsoString(d.createdAt) || '',
              updatedAt: toSafeIsoString(d.updatedAt) || '',
              lastLoginAt: toSafeIsoString(d.lastLoginAt) || undefined,
              lastActivityAt: toSafeIsoString(d.lastActivityAt) || undefined,
            };
          },
          (a, b) => compareDateDesc(a.updatedAt, b.updatedAt),
        );
        listen<PermissionAuditLog>(
          'permissionAuditLogs',
          query(collection(db, 'permissionAuditLogs'), orderBy('createdAt', 'desc'), limit(60)),
          setPermissionAuditLogs,
          (id, d) => ({
            ...(d as unknown as PermissionAuditLog),
            id,
            createdAt: toSafeIsoString(d.createdAt) || '',
          }),
          (a, b) => compareDateDesc(a.createdAt, b.createdAt),
        );
        listen<SecurityAlert>(
          'securityAlerts',
          query(collection(db, 'securityAlerts'), orderBy('lastAttemptAt', 'desc'), limit(30)),
          setSecurityAlerts,
          (id, d) => ({
            ...(d as unknown as SecurityAlert),
            id,
            email: String(d.email || ''),
            attemptCount: Number(d.attemptCount || 1),
            firstAttemptAt: toSafeIsoString(d.firstAttemptAt) || '',
            lastAttemptAt: toSafeIsoString(d.lastAttemptAt) || '',
            reviewedAt: toSafeIsoString(d.reviewedAt) || undefined,
            updatedAt: toSafeIsoString(d.updatedAt) || '',
          }),
          (a, b) => compareDateDesc(a.lastAttemptAt, b.lastAttemptAt),
        );
        listen<RiderDeviceToken>(
          'riderDevices',
          query(collection(db, 'riderDevices'), limit(60)),
          setRiderDevices,
          (id, d) => ({
            ...(d as unknown as RiderDeviceToken),
            id,
            deviceId: String(d.deviceId || id),
            lastRefreshedAt: toSafeIsoString(d.lastRefreshedAt) || '',
            updatedAt: toSafeIsoString(d.updatedAt) || '',
          }),
          (a, b) => compareDateDesc(a.updatedAt, b.updatedAt),
        );
        listen<HeldSale>('heldSales', query(collection(db, 'heldSales'), limit(30)), setHeldSales);
        listen<WaiterRecord>(
          'waiters',
          query(collection(db, 'waiters'), orderBy('createdAt', 'desc'), limit(50)),
          setWaiters,
          (id, d) => ({
            ...(d as unknown as WaiterRecord),
            id,
            createdAt: toSafeIsoString(d.createdAt) || undefined,
            updatedAt: toSafeIsoString(d.updatedAt) || undefined,
            approvedAt: toSafeIsoString(d.approvedAt) || undefined,
            lastSeenAt: toSafeIsoString(d.lastSeenAt) || undefined,
          }),
          (a, b) => compareDateDesc(a.createdAt, b.createdAt),
        );
        listen<DeviceSyncRecord>(
          'deviceSyncState',
          query(collection(db, 'deviceSyncState'), limit(30)),
          setDeviceSyncStates,
          (id, d) => ({
            ...(d as unknown as DeviceSyncRecord),
            id,
            deviceId: String(d.deviceId || id),
            lastSeenAt: toSafeIsoString(d.lastSeenAt || d.lastHeartbeatAt),
            lastHeartbeatAt: toSafeIsoString(d.lastSeenAt || d.lastHeartbeatAt),
            lastSyncedAt: toSafeIsoString(d.lastSyncedAt) || undefined,
            updatedAt: toSafeIsoString(d.updatedAt || d.lastSeenAt),
          }),
          (a, b) => compareDateDesc(a.lastSeenAt || a.lastHeartbeatAt, b.lastSeenAt || b.lastHeartbeatAt),
        );
        listen<RiderSOS>(
          'riderSOS',
          query(collection(db, 'riderSOS'), limit(25)),
          setRiderSOS,
          (id, d) => ({...(d as unknown as RiderSOS), id, createdAt: toSafeIsoString(d.createdAt)}),
          (a, b) => compareDateDesc(a.createdAt, b.createdAt),
        );
        listen<InventoryItem>(
          'inventoryItems',
          query(collection(db, 'inventoryItems'), limit(100)),
          setInventoryItems,
        );
        listen<StockMovement>(
          'stockMovements',
          query(collection(db, 'stockMovements'), limit(80)),
          setStockMovements,
          (id, d) => ({
            ...(d as unknown as StockMovement),
            id,
            createdAt: toSafeIsoString(d.createdAt),
          }),
          (a, b) => compareDateDesc(a.createdAt, b.createdAt),
        );
        listen<SupplierRecord>(
          'suppliers',
          query(collection(db, 'suppliers'), limit(50)),
          setSuppliers,
        );
        listen<ExpenseRecord>(
          'expenses',
          query(collection(db, 'expenses'), orderBy('createdAt', 'desc'), limit(80)),
          setExpenses,
          (id, d) => ({
            ...(d as unknown as ExpenseRecord),
            id,
            createdAt: toSafeIsoString(d.createdAt),
            dateKey: String(d.dateKey || ''),
          }),
          (a, b) => compareDateDesc(a.createdAt, b.createdAt),
        );
        listen<CashSession>(
          'cashSessions',
          query(collection(db, 'cashSessions'), limit(30)),
          setCashSessions,
          (id, d) => ({
            ...(d as unknown as CashSession),
            id,
            openedAt: toSafeIsoString(d.openedAt),
            closedAt: toSafeIsoString(d.closedAt) || undefined,
          }),
          (a, b) => compareDateDesc(a.openedAt, b.openedAt),
        );
        listen<CustomSaleRecord>(
          'customSales',
          query(collection(db, 'customSales'), orderBy('createdAt', 'desc'), limit(80)),
          setCustomSales,
          (id, d) => ({
            ...(d as unknown as CustomSaleRecord),
            id,
            createdAt: toSafeIsoString(d.createdAt),
            dateKey: String(d.dateKey || ''),
          }),
          (a, b) => compareDateDesc(a.createdAt, b.createdAt),
        );
        listen<StaffMember>('staff', query(collection(db, 'staff'), limit(50)), setStaff);
        listen<AttendanceRecord>(
          'attendance',
          query(collection(db, 'attendance'), limit(100)),
          setAttendance,
          undefined,
          (a, b) => String(b.dateKey || '').localeCompare(String(a.dateKey || '')),
        );
        listen<BackupLog>(
          'backupLogs',
          query(collection(db, 'backupLogs'), limit(25)),
          setBackupLogs,
          (id, d) => ({
            ...(d as unknown as BackupLog),
            id,
            createdAt: toSafeIsoString(d.createdAt),
          }),
          (a, b) => compareDateDesc(a.createdAt, b.createdAt),
        );
        listen<AiActionLog>(
          'aiActionLogs',
          query(collection(db, 'aiActionLogs'), orderBy('createdAt', 'desc'), limit(50)),
          setAiActionLogs,
          (id, d) => ({
            ...(d as unknown as AiActionLog),
            id,
            createdAt: toSafeIsoString(d.createdAt),
          }),
          (a, b) => compareDateDesc(a.createdAt, b.createdAt),
        );
        listen<OrderReview>(
          'reviews',
          query(collection(db, 'reviews'), orderBy('createdAt', 'desc'), limit(250)),
          (next) => {
            if (Array.isArray(next)) {
              setReviews(next);
              try {
                localStorage.setItem(
                  'dera_admin_reviews_cache_v1',
                  JSON.stringify(next.slice(0, 200)),
                );
              } catch {
                // ignore
              }
            } else {
              setReviews(next);
            }
          },
          (id, d) => ({
            ...(d as unknown as OrderReview),
            id,
            createdAt: toSafeIsoString(d.createdAt),
          }),
          (a, b) => compareDateDesc(a.createdAt, b.createdAt),
        );
        unsubs.push(
          onSnapshot(
            doc(db, 'restaurantSettings', 'default', 'private', 'config'),
            (privSnap) => {
              if (!privSnap.exists()) return;
              const p = privSnap.data() as Record<string, unknown>;
              setSettings((prev) => ({
                ...prev,
                ...(typeof p.deletePinCode === 'string' ? {deletePinCode: p.deletePinCode} : {}),
                ...(typeof p.openingCashPkr === 'number' ? {openingCashPkr: p.openingCashPkr} : {}),
                ...(typeof p.lastDayClosedAt === 'string' ? {lastDayClosedAt: p.lastDayClosedAt} : {}),
                ...(typeof p.dailyClosingTime === 'string' ? {dailyClosingTime: p.dailyClosingTime} : {}),
                ...(typeof p.autoGenerateDailyPdf === 'boolean'
                  ? {autoGenerateDailyPdf: p.autoGenerateDailyPdf}
                  : {}),
                ...(typeof p.riderCommissionText === 'string'
                  ? {riderCommissionText: p.riderCommissionText}
                  : {}),
              }));
            },
            () => {
              // Ignore transient private config errors
            },
          ),
        );
      }
    };

    // Always attach SQL live orders & printJobs polling first + Firestore live dual-channel fallback/merge
    const isWaiterOnlyListener = canAttachWaiter && !canAttachAdmin && !canAttachCounter;
    const listenerRoleScope: OrderRoleScope = {
      isAdmin: canAttachAdmin,
      isWaiterOnly: isWaiterOnlyListener,
      waiterName: String(waiterProfile?.name || currentAuthRecord?.name || '').trim(),
      isKitchenOnly: Boolean(
        assignedRoles.includes('kitchen') &&
          !assignedRoles.some((r) => ['manager', 'counter', 'cashier'].includes(r)),
      ),
      isOperational: canAttachCounter,
    };
    const backfillMissingFirestoreOrdersToSupabase = (
      sbOrders: OrderRecord[],
      fsOrders: OrderRecord[],
    ) => {
      if (isWaiterOnlyListener || !fsOrders.length) return;
      const tombstones = getDeletedOrderTombstoneIds();
      const sbIdSet = new Set<string>();
      for (const o of sbOrders) {
        if (o?.id) sbIdSet.add(o.id);
        if (o?.firestoreDocId) sbIdSet.add(o.firestoreDocId);
        if (o?.supabaseId) sbIdSet.add(o.supabaseId);
      }
      const missing = fsOrders
        .filter((o) => {
          if (!o?.id) return false;
          if (o.deletedAt) return false;
          if (isOrderTombstoned(o, tombstones)) return false;
          if (deletingOrderIdsRef.current.has(o.id)) return false;
          if (o.firestoreDocId && deletingOrderIdsRef.current.has(o.firestoreDocId)) return false;
          if (queuedDocKeysRef.current.has(`orders:${o.id}`)) return false;
          if (sbIdSet.has(o.id)) return false;
          if (o.firestoreDocId && sbIdSet.has(o.firestoreDocId)) return false;
          if (backfilledFirestoreOrderIdsRef.current.has(o.id)) return false;
          return true;
        })
        .slice(0, 8);
      for (const item of missing) {
        backfilledFirestoreOrderIdsRef.current.add(item.id);
        void sqlUpsertOrder(item.id, item as unknown as Record<string, unknown>).then((ok) => {
          if (!ok) {
            backfilledFirestoreOrderIdsRef.current.delete(item.id);
          }
        });
      }
    };

    const mergeAndPublishOrders = (sbOrders: OrderRecord[] | null) => {
      const tombstones = getDeletedOrderTombstoneIds();
      setOrders((prev) => {
        const pendingLocal = prev.filter(
          (o) =>
            Boolean(o.pendingSync) &&
            !isOrderTombstoned(o, tombstones) &&
            (queuedDocKeysRef.current.has(`orders:${o.id}`) ||
              inFlightOrderWritesRef.current.has(o.id)),
        );
        return filterOrdersForRoleScope(
          mergeUnifiedOrderLists({
            supabaseOrders: sbOrders,
            firestoreOrders: firestoreFallbackOrdersRef.current,
            pendingLocalOrders: pendingLocal,
            deletedOrderIds: tombstones,
          }),
          listenerRoleScope,
        );
      });
    };

    // Sync immutable order_deleted audit logs once for Admin so orders deleted on another
    // device/day (e.g. yesterday) are immediately tombstoned and never resurrected or backfilled.
    if (canAttachAdmin) {
      void getDocs(
        query(collection(db, 'auditLogs'), where('action', '==', 'order_deleted'), limit(150)),
      )
        .then((snap) => {
          if (disposed || snap.empty) return;
          const deletedKeys: string[] = [];
          for (const d of snap.docs) {
            const data = d.data() as {entityId?: unknown; summary?: unknown};
            deletedKeys.push(
              ...extractDeletedKeysFromAuditLog({
                entityId: typeof data.entityId === 'string' ? data.entityId : '',
                summary: typeof data.summary === 'string' ? data.summary : '',
              }),
            );
          }
          if (deletedKeys.length === 0) return;
          const tombSet = recordDeletedOrderTombstones(deletedKeys);
          for (const k of tombSet) {
            backfilledFirestoreOrderIdsRef.current.add(k);
          }
          firestoreFallbackOrdersRef.current = filterOutTombstonedOrders(
            firestoreFallbackOrdersRef.current,
            tombSet,
          );
          if (lastSupabaseOrdersRef.current) {
            lastSupabaseOrdersRef.current = filterOutTombstonedOrders(
              lastSupabaseOrdersRef.current,
              tombSet,
            );
          }
          mergeAndPublishOrders(lastSupabaseOrdersRef.current);
        })
        .catch(() => {
          // Non-fatal: local tombstones still guard this device
        });
    }

    // Live Firestore orders stream (picks up mobile fallback orders & offline-resilient Counter Table orders immediately)
    if (canAttachAdmin || canAttachCounter || isWaiterOnlyListener) {
      // Firestore rules filter nahi hote: ghair-Admin query ko chal rahe
      // status par bandhna lazmi hai warna poori list rok di jayegi aur
      // completed order kabhi client tak nahi aayega. Waiter query par
      // composite index (orderType, serverName, status, createdAt) chahiye.
      const fsOrdersQuery = canAttachAdmin
        ? query(collection(db, 'orders'), orderBy('createdAt', 'desc'), limit(150))
        : isWaiterOnlyListener
          ? query(
              collection(db, 'orders'),
              where('orderType', '==', 'dine_in'),
              where('serverName', '==', listenerRoleScope.waiterName),
              where('status', 'in', RUNNING_ORDER_STATUSES),
              orderBy('createdAt', 'desc'),
              limit(80),
            )
          : query(
              collection(db, 'orders'),
              where(
                'status',
                'in',
                listenerRoleScope.isKitchenOnly ? KITCHEN_TICKET_STATUSES : RUNNING_ORDER_STATUSES,
              ),
              limit(150),
            );

      fsUnsubs.push(
        onSnapshot(
          fsOrdersQuery,
          (snap) => {
            if (disposed) return;
            const tombstones = getDeletedOrderTombstoneIds();
            const mappedFs = filterOutTombstonedOrders(
              snap.docs.map((docSnap) =>
                normalizeOrderDoc(docSnap.id, docSnap.data() as Record<string, unknown>),
              ),
              tombstones,
            );
            firestoreFallbackOrdersRef.current = mappedFs;
            firestoreOrdersActiveRef.current = true;
            if (lastSupabaseOrdersRef.current) {
              backfillMissingFirestoreOrdersToSupabase(lastSupabaseOrdersRef.current, mappedFs);
            }
            mergeAndPublishOrders(lastSupabaseOrdersRef.current);
            if (!supabaseSqlSynced) {
              setOrdersCacheStatus('synced');
              setLastSyncError(null);
              setLastSyncedAt(new Date().toISOString());
            }
          },
          (err) => {
            const code = (err as {code?: string})?.code;
            if (code === 'resource-exhausted' || String(err.message || '').toLowerCase().includes('quota exceeded')) {
              tripQuotaBreaker(OperationType.LIST, 'orders', err);
              return;
            }
            if (code === 'unavailable' || code === 'failed-precondition' || code === 'cancelled') {
              return;
            }
            logFirestoreDiagnostic(OperationType.LIST, 'orders', err);
          },
        ),
      );
    }

    const attachFirestoreOperationalListeners = () => {
      if (quotaExceeded || isInQuotaCooldown()) {
        quotaExceeded = true;
        console.warn('[DeraAdmin:QuotaGuard] Using cached settings/floors/tables while Firestore quota cooldown is active.');
        return;
      }
      fsUnsubs.push(
        onSnapshot(
          doc(db, 'restaurantSettings', 'default'),
          (snap) => {
            if (snap.exists()) {
              const d = snap.data() as Partial<RestaurantSettings>;
              setSettings((prev) => {
                const merged: RestaurantSettings = {
                  ...DEFAULT_SETTINGS,
                  ...(prev.deletePinCode ? {deletePinCode: prev.deletePinCode} : {}),
                  ...(prev.openingCashPkr !== undefined ? {openingCashPkr: prev.openingCashPkr} : {}),
                  ...(prev.lastDayClosedAt ? {lastDayClosedAt: prev.lastDayClosedAt} : {}),
                  ...d,
                  customerWebUrl: (d.customerWebUrl || '').trim() || DEFAULT_SETTINGS.customerWebUrl,
                  id: 'default',
                };
                try {
                  localStorage.setItem('dera_admin_settings_cache_v1', JSON.stringify(merged));
                } catch {
                  // ignore
                }
                if (canAttachAdmin && !publicSettingsSyncedOnceRef.current) {
                  publicSettingsSyncedOnceRef.current = true;
                  void setDoc(
                    doc(db, 'publicSettings', 'default'),
                    toPublicSettingsDoc(merged as Partial<RestaurantSettings> & Record<string, unknown>),
                    {merge: true},
                  ).catch(() => {});
                }
                return merged;
              });
            }
            attachSecondaryListeners();
          },
          (err) => {
            const code = (err as {code?: string})?.code;
            if (code === 'resource-exhausted' || String(err.message || '').toLowerCase().includes('quota exceeded')) {
              tripQuotaBreaker(OperationType.GET, 'restaurantSettings/default', err);
              return;
            }
            attachSecondaryListeners();
            if (code === 'unavailable' || code === 'failed-precondition' || code === 'cancelled') {
              console.warn('Firestore settings listener waiting for network:', err.message);
              return;
            }
            logFirestoreDiagnostic(OperationType.GET, 'restaurantSettings/default', err);
          },
        ),
      );
      listen<Floor>(
        'floors',
        query(collection(db, 'floors'), limit(20)),
        setFloors,
        undefined,
        (a, b) => (a.sortOrder || 0) - (b.sortOrder || 0),
      );
      listen<DiningTable>('tables', query(collection(db, 'tables'), limit(60)), setTables);
    };
    attachFirestoreOperationalListeners();
    // Sync orders & printJobs directly from Supabase / SQL operational backend — zero Firestore read quota burn
    let sqlOrdersActive = true;
    const syncSqlOrders = async () => {
      if (disposed || !sqlOrdersActive) return;
      const rows = await sqlFetchOrders({
        ...(isWaiterOnlyListener ? {orderType: 'dine_in', limit: 80} : {limit: 200}),
      });
      if (disposed) return;
      if (!rows) {
        const sqlErr = getLastSqlClientError();
        if (firestoreOrdersActiveRef.current) {
          mergeAndPublishOrders(lastSupabaseOrdersRef.current);
          setOrdersCacheStatus('synced');
          setLastSyncError(null);
          return;
        }
        if (sqlErr) {
          setOrdersCacheStatus('sync_failed');
          setLastSyncError(sqlErr.message || 'Unable to sync orders from Supabase.');
        }
        return;
      }
      supabaseSqlSynced = true;
      const tombstones = getDeletedOrderTombstoneIds();
      const normalizedRows = filterOutTombstonedOrders(
        rows.map((r) =>
          normalizeOrderDoc(String(r.id || ''), r as unknown as Record<string, unknown>),
        ),
        tombstones,
      );
      lastSupabaseOrdersRef.current = normalizedRows;
      backfillMissingFirestoreOrdersToSupabase(normalizedRows, firestoreFallbackOrdersRef.current);
      mergeAndPublishOrders(normalizedRows);
      setOrdersCacheStatus('synced');
      setLastSyncError(null);
      setLastSyncedAt(new Date().toISOString());
    };
    const syncSqlPrintJobs = async () => {
      if (disposed || !sqlOrdersActive) return;
      const jobs = await sqlFetchPrintJobs(60);
      if (disposed || !jobs) return;
      const mapped = jobs
        .map((j) => ({
          ...(j as unknown as PrintJob),
          id: String(j.id || ''),
          createdAt: toSafeIsoString((j as unknown as Record<string, unknown>).createdAt),
        }))
        .sort((a, b) => compareDateDesc(a.createdAt, b.createdAt));
      setPrintJobs(mapped);
    };
    void syncSqlOrders();
    void syncSqlPrintJobs();
    // J10 perf: realtime SUBSCRIBED ho to naya order foran aata hai, polling
    // sirf safety hai is liye 20s. Realtime na ho/error ho to 4s waisa hi,
    // order late nahi hoga. Shared hosting par bojh 30 req/min se 6 req/min.
    let realtimeLive = false;
    let lastSqlPollAt = Date.now();
    const realtimeUnsub = subscribeSupabaseOperationalChanges({
      onOrderChange: () => {
        void syncSqlOrders();
      },
      onOrderItemChange: () => {
        void syncSqlOrders();
      },
      onRiderAssignmentChange: () => {
        void syncSqlOrders();
      },
      onPrintJobChange: () => {
        void syncSqlPrintJobs();
      },
      onStatusChange: (status) => {
        realtimeLive = status === 'SUBSCRIBED';
        if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          console.warn('[SupabaseRealtime] Operational channel status:', status);
        }
      },
    });
    const onOnlineOrFocusSync = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      if (typeof navigator !== 'undefined' && !navigator.onLine) return;
      void syncSqlOrders();
      void syncSqlPrintJobs();
    };
    if (typeof window !== 'undefined') {
      window.addEventListener('online', onOnlineOrFocusSync);
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onOnlineOrFocusSync);
    }
    const sqlPollTimer = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      if (realtimeLive && Date.now() - lastSqlPollAt < 20_000) return;
      lastSqlPollAt = Date.now();
      void syncSqlOrders();
      void syncSqlPrintJobs();
    }, 4000);
    unsubs.push(() => {
      sqlOrdersActive = false;
      clearInterval(sqlPollTimer);
      if (typeof window !== 'undefined') {
        window.removeEventListener('online', onOnlineOrFocusSync);
      }
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onOnlineOrFocusSync);
      }
      realtimeUnsub();
    });

    wave2Timer = setTimeout(attachSecondaryListeners, 600);

    return () => {
      disposed = true;
      if (wave2Timer) clearTimeout(wave2Timer);
      stopAllListeners();
    };
  }, [authReady, isAuthorizedAdmin, isCounterStaff, isApprovedWaiter, disableAutoPrint, waiterProfile?.status, waiterProfile?.name, currentAuthRecord?.name, assignedRoles, userUid, userEmailVerified, pushToast]);

  // 20-minute server-timestamp kitchen preparation alarm monitor
  useEffect(() => {
    const id = setInterval(() => setNowTick(Date.now()), 5000);
    return () => clearInterval(id);
  }, []);

  const overdueKitchenOrders = useMemo(() => {
    const targetMs = (settings.prepTargetMinutes || 20) * 60 * 1000;
    return orders.filter((o) => {
      if (o.status !== 'preparing' || !o.preparationStartedAt) return false;
      const started = toSafeDate(o.preparationStartedAt)?.getTime();
      if (!started) return false;
      return nowTick - started >= targetMs;
    });
  }, [orders, nowTick, settings.prepTargetMinutes]);

  useEffect(() => {
    const active = overdueKitchenOrders.filter((o) => !dismissedAlarmIds.includes(o.id));
    if (active.length === 0) return;

    for (const order of active) {
      if (!alarmedOnceRef.current.has(order.id)) {
        alarmedOnceRef.current.add(order.id);
        playAlertSound('kitchen_overdue');
        void showSystemNotification({
          title: `Kitchen Timer Alert: ${order.orderNumber}`,
          body: `Order ${order.orderNumber} has exceeded ${settings.prepTargetMinutes || 20} minutes in preparation.`,
          tag: `kitchen-overdue-${order.id}`,
          orderId: order.id,
          mode: 'admin',
        });
      }
    }

    const repeatTimer = setInterval(() => {
      playAlertSound('kitchen_overdue');
    }, 25_000);
    return () => clearInterval(repeatTimer);
  }, [overdueKitchenOrders, dismissedAlarmIds, settings.prepTargetMinutes, playAlertSound]);

  const dismissKitchenAlarm = useCallback((orderId: string) => {
    setDismissedAlarmIds((prev) => (prev.includes(orderId) ? prev : [...prev, orderId]));
  }, []);

  const dismissIncomingWebAlert = useCallback((orderId: string) => {
    setIncomingWebAlerts((prev) => prev.filter((o) => o.id !== orderId));
  }, []);

  const [notificationPermission, setNotificationPermission] = useState<SystemNotificationPermission>(() =>
    getNotificationPermissionState(),
  );

  useEffect(() => {
    if (!isAuthorizedAdmin) return;
    if (getNotificationPermissionState() === 'granted') {
      void registerNotificationServiceWorker();
    }
  }, [isAuthorizedAdmin]);

  const enableSystemNotifications = useCallback(async () => {
    const next = await requestSystemNotificationPermission();
    setNotificationPermission(next);
    if (next === 'granted' && user && isOwner) {
      const idToken = await user.getIdToken().catch(() => null);
      if (idToken) {
        const regRes = await syncPortalPushRegistration({
          idToken,
          portal: 'admin',
          requestPermissionIfDefault: false,
        });
        if (regRes.ok && regRes.tokenRegistered && regRes.fcmPushConfigured) {
          pushToast('success', 'Real FCM background notifications registered for this Admin device.');
        } else {
          pushToast(
            'info',
            regRes.reason ||
              'Notification permission granted; open Settings -> Push Notifications to verify FCM token & server status.',
          );
        }
      }
    } else if (next === 'denied') {
      pushToast('warning', 'Notifications blocked in browser settings. Allow notifications for this site to enable alerts.');
    }
    return next;
  }, [pushToast, user, isOwner]);

  // Auto-register Owner Admin FCM token when permission is already granted & subscribe to foreground dedup
  useEffect(() => {
    if (!user || !isOwner || disableAutoPrint || notificationPermission !== 'granted') return;
    let unsub: (() => void) | null = null;
    let cancelled = false;
    void (async () => {
      const idToken = await user.getIdToken().catch(() => null);
      if (idToken && !cancelled) {
        await syncPortalPushRegistration({idToken, portal: 'admin'});
      }
      if (!cancelled) {
        unsub = await subscribeForegroundFcmMessages('admin');
      }
    })();
    return () => {
      cancelled = true;
      unsub?.();
    };
  }, [user, isOwner, disableAutoPrint, notificationPermission]);

  // Hydrate scoped IndexedDB order & workspace cache immediately after UID resolves (no empty flash on refresh)
  useEffect(() => {
    const uid = user?.uid;
    if (!uid) return;
    if (!isAuthorizedAdmin && !isCounterAuthorized && !isApprovedWaiter) return;
    const portalScope: 'admin' | 'counter' | 'waiter' = isAuthorizedAdmin
      ? 'admin'
      : isCounterAuthorized && disableAutoPrint
        ? 'counter'
        : 'waiter';
    let cancelled = false;

    void (async () => {
      const [idbOrders, idbWorkspace] = await Promise.all([
        loadAdminOrderCache(`${portalScope}_${uid}`).catch(() => null),
        readScopedCache<{
          tables?: DiningTable[];
          floors?: Floor[];
          categories?: MenuCategory[];
          menuItems?: MenuItem[];
          printJobs?: PrintJob[];
          customers?: CustomerRecord[];
          riders?: RiderRecord[];
          waiters?: WaiterRecord[];
          riderAssignments?: RiderAssignment[];
          settings?: RestaurantSettings;
          lastSyncedAt?: string | null;
        }>({
          portal: portalScope,
          uid,
          slice: 'workspace',
        }).catch(() => null),
      ]);
      if (cancelled || lastAuthUidRef.current !== uid) return;

      if (
        idbOrders &&
        Array.isArray(idbOrders.orders) &&
        idbOrders.orders.length > 0 &&
        !firestoreOrdersActiveRef.current &&
        lastSupabaseOrdersRef.current === null
      ) {
        const filteredIdb = filterOrdersForRoleScope(
          filterOutTombstonedOrders(idbOrders.orders),
          orderRoleScope,
        );
        if (filteredIdb.length > 0) {
          setOrders((prev) => mergeOrdersMonotonic(prev, filteredIdb));
        }
        setOrdersCacheLoadedFromIdb(true);
        setOrdersCacheLastSyncedAt(idbOrders.lastSyncedAt || idbOrders.savedAt);
        setOrdersCacheStatus((prev) => (prev === 'synced' ? prev : 'cached'));
      }

      const ws = idbWorkspace?.data;
      if (ws) {
        if (ws.tables?.length) setTables((prev) => (prev.length === 0 ? ws.tables! : prev));
        if (ws.floors?.length) setFloors((prev) => (prev.length === 0 ? ws.floors! : prev));
        if (ws.categories?.length) setCategories((prev) => (prev.length === 0 ? ws.categories! : prev));
        if (ws.menuItems?.length) setMenuItems((prev) => (prev.length === 0 ? ws.menuItems! : prev));
        if (ws.printJobs?.length) setPrintJobs((prev) => (prev.length === 0 ? ws.printJobs! : prev));
        if (ws.customers?.length && isAuthorizedAdmin) setCustomers((prev) => (prev.length === 0 ? ws.customers! : prev));
        if (ws.riders?.length) setRiders((prev) => (prev.length === 0 ? ws.riders! : prev));
        if (ws.waiters?.length) setWaiters((prev) => (prev.length === 0 ? ws.waiters! : prev));
        if (ws.lastSyncedAt) setLastSyncedAt((prev) => prev || ws.lastSyncedAt || null);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [user?.uid, isAuthorizedAdmin, isCounterAuthorized, isApprovedWaiter, disableAutoPrint, orderRoleScope]);

  // Persist UID + portal-scoped workspace snapshot (L1 memory + IndexedDB + compact localStorage mirror)
  useEffect(() => {
    const uid = user?.uid;
    if (!uid) return;
    if (!isAuthorizedAdmin && !isCounterAuthorized && !isApprovedWaiter && !disableAutoPrint) return;
    const portalScope: 'admin' | 'counter' | 'waiter' = isAuthorizedAdmin
      ? 'admin'
      : isCounterAuthorized && disableAutoPrint
        ? 'counter'
        : 'waiter';
    const timer = setTimeout(() => {
      if (lastAuthUidRef.current !== uid) return;
      const nowIso = new Date().toISOString();
      const snapshotPayload = {
        settings,
        admins: isAuthorizedAdmin ? admins : undefined,
        categories,
        menuItems,
        floors,
        // Snapshot cache mein reservation naam/phone nahi rakho.
        tables: tables.map((tbl) => stripTableReservation(tbl)),
        heldSales,
        orders: visibleOrders,
        printJobs,
        customers: isAuthorizedAdmin || isCounterAuthorized ? customers : undefined,
        khataTransactions: isAuthorizedAdmin ? khataTransactions : undefined,
        waiters,
        riders,
        riderAssignments,
        riderSOS: isAuthorizedAdmin || isCounterAuthorized ? riderSOS : undefined,
        inventoryItems: isAuthorizedAdmin ? inventoryItems : undefined,
        stockMovements: isAuthorizedAdmin ? stockMovements : undefined,
        suppliers: isAuthorizedAdmin ? suppliers : undefined,
        expenses: isAuthorizedAdmin ? expenses : undefined,
        cashSessions: isAuthorizedAdmin ? cashSessions : undefined,
        customSales: isAuthorizedAdmin ? customSales : undefined,
        staff: isAuthorizedAdmin ? staff : undefined,
        attendance: isAuthorizedAdmin ? attendance : undefined,
        notifications,
        backupLogs: isAuthorizedAdmin ? backupLogs : undefined,
        lastSyncedAt,
        savedAt: nowIso,
      };
      writeWorkspaceSnapshot(snapshotPayload, {uid, portal: portalScope});
      void writeScopedCache({
        portal: portalScope,
        uid,
        slice: 'workspace',
        data: snapshotPayload,
        policy: CACHE_TTL_POLICIES.staffWorkspace,
        updatedAt: lastSyncedAt || nowIso,
      });
      if (
        orders.length > 0 ||
        ordersCacheLoadedFromIdb ||
        firestoreOrdersActiveRef.current ||
        lastSupabaseOrdersRef.current !== null
      ) {
        const cleanOrders = filterOutTombstonedOrders(visibleOrders);
        void saveAdminOrderCache(`${portalScope}_${uid}`, {
          orders: cleanOrders,
          pagination: {
            loadedPages: Math.max(1, Math.ceil(cleanOrders.length / 350)),
            pageSize: 350,
            hasMore: hasMoreOrders,
            totalKnown: ordersTotalCount ?? cleanOrders.length,
          },
          lastSyncedAt: lastSyncedAt || nowIso,
        }).catch(() => {});
        setOrdersCacheLastSyncedAt(lastSyncedAt || nowIso);
      }
    }, 350);
    return () => clearTimeout(timer);
  }, [
    user?.uid,
    isAuthorizedAdmin,
    isCounterAuthorized,
    isApprovedWaiter,
    disableAutoPrint,
    hasMoreOrders,
    ordersCacheLoadedFromIdb,
    ordersTotalCount,
    settings,
    admins,
    categories,
    menuItems,
    floors,
    tables,
    heldSales,
    orders,
    visibleOrders,
    printJobs,
    customers,
    khataTransactions,
    waiters,
    riders,
    riderAssignments,
    riderSOS,
    inventoryItems,
    stockMovements,
    suppliers,
    expenses,
    cashSessions,
    customSales,
    staff,
    attendance,
    notifications,
    backupLogs,
    lastSyncedAt,
  ]);

  const shiftStartedAt = useMemo(() => {
    const openSession = cashSessions.find((s) => s.status === 'open');
    return openSession?.openedAt || shiftFallbackStart;
  }, [cashSessions, shiftFallbackStart]);

  const checkPrintBridgeStatus = useCallback(async () => {
    const res = await checkLocalPrintBridge(settings.localBridgeUrl);
    setBridgeOnline(res.online);
    return res.online;
  }, [settings.localBridgeUrl]);

  useEffect(() => {
    if (!isAuthorizedAdmin) return;
    void checkPrintBridgeStatus();
  }, [isAuthorizedAdmin, checkPrintBridgeStatus]);

  const connectDirectPrinter = useCallback(async () => {
    const res = await connectSerialPrinter(9600);
    if (res.ok) {
      setSerialPrinterConnected(true);
      setSerialPrinterName(res.name || 'USB Thermal Printer');
      pushToast('success', `Direct thermal printer connected: ${res.name}`);
      return true;
    }
    const bridgeOk = await checkPrintBridgeStatus();
    if (bridgeOk) {
      pushToast('success', 'Local USB Print Bridge detected and active.');
      return true;
    }
    pushToast('warning', res.error || 'Connect via USB/Serial or run Print Bridge.');
    return false;
  }, [checkPrintBridgeStatus, pushToast]);

  const disconnectDirectPrinter = useCallback(async () => {
    await disconnectSerialPrinter();
    setSerialPrinterConnected(false);
    setSerialPrinterName(null);
    pushToast('info', 'Direct USB thermal printer disconnected.');
  }, [pushToast]);

  const closePrintPreview = useCallback(() => {
    setPendingPrintPreview(null);
  }, []);

  const executeDirectPrint = useCallback(
    async (order: OrderRecord, mode: 'both' | 'kitchen' | 'customer' | 'kitchen_addon' = 'both') => {
      const tpl = mergeReceiptTemplate(settings);
      const jobs: {jobType: PrintJob['jobType']; text: string; idempotencyKey: string}[] = [];

      // Automatically transition NEW / CONFIRMED orders to PREPARING on print atomically (never backwards!)
      const nowIso = new Date().toISOString();
      const shouldAutoStartPreparing =
        getOperationalStateRank(resolveOperationalState(order)) < getOperationalStateRank('PREPARING');
      const printedOrder: OrderRecord = shouldAutoStartPreparing
        ? {
            ...order,
            status: 'preparing',
            operationalState: 'PREPARING',
            preparationStartedAt: order.preparationStartedAt || nowIso,
            preparationTargetMinutes: order.preparationTargetMinutes || settings.prepTargetMinutes || 20,
            updatedAt: nowIso,
          }
        : order;

      if (shouldAutoStartPreparing) {
        void transitionOrderStage(order, 'PREPARING').then((res) => {
          if (res.ok) {
            dismissIncomingWebAlert(order.id);
            pushToast('success', `Parchi printed — #${printedOrder.orderNumber} auto-updated to Preparing.`);
          }
        });
      }

      if (mode === 'kitchen_addon') {
        jobs.push({
          jobType: 'kitchen_addon_ticket',
          text: formatReceiptText(printedOrder, settings, 'kitchen_addon_ticket', false),
          idempotencyKey: `addon:${printedOrder.id}:${printedOrder.lastAddOnId || Date.now()}`,
        });
      } else if (mode === 'both') {
        if (tpl.printKitchenBeforeCustomer) {
          jobs.push({
            jobType: 'kitchen_ticket',
            text: formatReceiptText(printedOrder, settings, 'kitchen_ticket', false),
            idempotencyKey: `${printedOrder.id}:kitchen_ticket:${Date.now()}`,
          });
        }
        jobs.push({
          jobType: 'customer_receipt',
          text: formatReceiptText(printedOrder, settings, 'customer_receipt', false),
          idempotencyKey: `${printedOrder.id}:customer_receipt:${Date.now()}`,
        });
      } else if (mode === 'kitchen') {
        jobs.push({
          jobType: 'kitchen_ticket',
          text: formatReceiptText(printedOrder, settings, 'kitchen_ticket', false),
          idempotencyKey: `${printedOrder.id}:kitchen_ticket:${Date.now()}`,
        });
      } else {
        jobs.push({
          jobType: 'customer_receipt',
          text: formatReceiptText(printedOrder, settings, 'customer_receipt', false),
          idempotencyKey: `${printedOrder.id}:customer_receipt:${Date.now()}`,
        });
      }

      if ((mode === 'kitchen' || mode === 'both') && isOnline && user) {
        const custKitchen = buildCustomerKitchenSentNotification(printedOrder);
        void user
          .getIdToken()
          .then((idToken) =>
            triggerCustomerOrderUpdatePush({
              eventId: custKitchen.eventId,
              orderId: printedOrder.id,
              orderNumber: printedOrder.orderNumber,
              customerUid: printedOrder.customerUid || null,
              statusLabel: 'Sent to Kitchen',
              title: custKitchen.title,
              body: custKitchen.body,
              idToken,
            }),
          )
          .catch(() => {});
      }

      const combinedText = jobs.map((j) => j.text).join('\n\n================================\n\n');
      const serialStatus = getSerialPrinterStatus();
      const isKitchenOnly = mode === 'kitchen' || mode === 'kitchen_addon';

      // Zero-delay instant browser/system print path when no USB/Serial or active local bridge is attached
      if (!serialStatus.connected && !bridgeOnline) {
        triggerSystemPrintWindow(
          combinedText,
          settings.printerPaperWidth,
          mode === 'kitchen_addon'
            ? `${printedOrder.orderNumber} ADDED ITEMS`
            : `${printedOrder.orderNumber} Parchi`,
          isKitchenOnly ? undefined : printedOrder.id,
        );
        for (const j of jobs) {
          const jobId = `pj_${printedOrder.id}_${j.jobType}_${Date.now().toString().slice(-5)}`;
          const jobDoc: PrintJob = {
            id: jobId,
            idempotencyKey: j.idempotencyKey,
            orderId: printedOrder.id,
            orderNumber: printedOrder.orderNumber,
            jobType: j.jobType,
            paperWidth: settings.printerPaperWidth,
            printerTarget: 'Instant Print',
            status: 'printed',
            isDuplicate: false,
            payloadText: j.text,
            attempts: 1,
            createdAt: new Date().toISOString(),
          };
          void safeSetDoc('printJobs', jobId, jobDoc as unknown as Record<string, unknown>);
        }
        return true;
      }

      let anyPrinted = false;
      for (const j of jobs) {
        const jobId = `pj_${printedOrder.id}_${j.jobType}_${Date.now().toString().slice(-5)}`;
        let printedDirectly = false;
        let printerTarget = 'Instant Print';
        let lastErr: string | undefined;

        if (serialStatus.connected) {
          const serialRes = await sendToSerialPrinter(j.text);
          if (serialRes.ok) {
            printedDirectly = true;
            printerTarget = serialStatus.name || 'USB/Serial Thermal';
          } else {
            lastErr = serialRes.error;
            setSerialPrinterConnected(false);
          }
        }

        if (!printedDirectly && bridgeOnline && settings.localBridgeUrl) {
          const bridgeRes = await sendToLocalPrintBridge(settings.localBridgeUrl, jobId, j.text);
          if (bridgeRes.ok) {
            printedDirectly = true;
            printerTarget = 'POS80 Bridge';
          } else {
            lastErr = bridgeRes.error;
            setBridgeOnline(false);
          }
        }

        if (printedDirectly) anyPrinted = true;

        const jobDoc: PrintJob = {
          id: jobId,
          idempotencyKey: j.idempotencyKey,
          orderId: printedOrder.id,
          orderNumber: printedOrder.orderNumber,
          jobType: j.jobType,
          paperWidth: settings.printerPaperWidth,
          printerTarget,
          status: printedDirectly ? 'printed' : 'queued',
          isDuplicate: false,
          payloadText: j.text,
          attempts: 1,
          lastError: printedDirectly ? undefined : lastErr,
          createdAt: new Date().toISOString(),
        };
        void safeSetDoc('printJobs', jobId, jobDoc as unknown as Record<string, unknown>);
      }

      if (!anyPrinted) {
        triggerSystemPrintWindow(
          combinedText,
          settings.printerPaperWidth,
          mode === 'kitchen_addon'
            ? `${printedOrder.orderNumber} ADDED ITEMS`
            : `${printedOrder.orderNumber} Parchi`,
          isKitchenOnly ? undefined : printedOrder.id,
        );
      }
      return anyPrinted;
    },
    [settings, bridgeOnline, safeSetDoc, safeUpdateDoc, user, dismissIncomingWebAlert, pushToast],
  );

  const printOrderReceipts = useCallback(
    async (order: OrderRecord, mode: 'both' | 'kitchen' | 'customer' | 'kitchen_addon' = 'both') => {
      setPendingPrintPreview({order, mode});
      return true;
    },
    [],
  );

  const assignRiderToOrder = useCallback(
    async (
      order: OrderRecord,
      rider: RiderRecord,
      options?: {allowReassign?: boolean},
    ) => {
      if (!isCounterAuthorized && !isAuthorizedAdmin) {
        pushToast('error', 'Only authorized Counter or Super Admin accounts can assign riders.');
        return;
      }
      if (!isOwner && currentAuthRecord && !hasStaffPermission(currentAuthRecord, 'assignRiders', false, user?.uid)) {
        pushToast(
          'error',
          'Permission denied: "Assign Riders" is disabled for your account. Ask Admin to enable Assign Riders in Staff Access Control.',
        );
        return;
      }
      if (order.orderType !== 'delivery') {
        pushToast('warning', 'Only delivery orders can be assigned to a rider.');
        return;
      }
      if (order.status === 'completed' || order.status === 'cancelled') {
        pushToast('warning', `Order #${order.orderNumber} is ${order.status} and cannot be assigned.`);
        return;
      }
      if (rider.status !== 'approved') {
        pushToast('warning', `Rider ${rider.name} is not approved for dispatch.`);
        return;
      }
      // Missing-rider guard: never create assignment/order partial docs for a
      // rider that is not in the known rider list, and when online verify the
      // live Firestore rider doc exists and is still approved before any write.
      const knownRider = riders.find(
        (r) => r.id === rider.id || Boolean(rider.uid && r.uid === rider.uid),
      );
      if (!knownRider || knownRider.status !== 'approved') {
        pushToast(
          'error',
          `Rider ${rider.name} does not exist in Firestore and cannot be assigned.`,
        );
        return;
      }
      if (isOnline && canSyncCloud) {
        try {
          const riderSnap = await getDoc(doc(db, 'riders', rider.id));
          if (!riderSnap.exists()) {
            pushToast(
              'error',
              `Rider ${rider.name} does not exist in Firestore and cannot be assigned.`,
            );
            return;
          }
          const liveRider = riderSnap.data() as RiderRecord;
          if (liveRider.status !== 'approved') {
            pushToast('warning', `Rider ${rider.name} is not approved for dispatch.`);
            return;
          }
        } catch {
          // Firestore read unavailable (quota/cache): local approved-rider
          // guard above already passed; queued sync still applies tx.update
          // below, which fails instead of creating a partial rider doc.
        }
      }

      const targetRiderUid = (rider.uid && rider.uid.trim()) || rider.id;
      if (
        order.riderId &&
        order.riderId !== targetRiderUid &&
        order.riderId !== rider.id &&
        options?.allowReassign === false
      ) {
        pushToast(
          'warning',
          `Order #${order.orderNumber} was already assigned to ${order.riderName || order.riderId}.`,
        );
        return;
      }

      const nowIso = new Date().toISOString();
      const actor = user?.email || adminProfile?.email || 'counter';
      const orderDocId = resolveOrderDocId(order);
      const assignId = `assign_${orderDocId}`;
      const isOnlinePaid = isVerifiedOnlinePaid(order);
      const isCod =
        !isOnlinePaid &&
        order.paymentStatus !== 'paid' &&
        (!order.paymentMethod || order.paymentMethod.toLowerCase().includes('cash'));
      const itemsSummary = (order.items || [])
        .map((i) => `${i.quantity}x ${i.name}`)
        .join(', ')
        .slice(0, 380);

      const nextRevision = (order.orderRevision || 1) + 1;
      const nextStatus: OrderRecord['status'] =
        order.status === 'dispatched' || order.status === 'delivered' ? order.status : 'ready';
      const liveOrderForPush = {...order, id: orderDocId};
      const previousRiderId =
        order.riderId && order.riderId !== targetRiderUid && order.riderId !== rider.id
          ? order.riderId
          : '';
      const previousRiderObj = previousRiderId
        ? riders.find((r) => r.id === previousRiderId || r.uid === previousRiderId)
        : undefined;
      const previousRiderEmail = previousRiderObj?.email || '';

      const riderLocTimestamp = rider.lastLocationAt || rider.lastSeenAt;
      const riderHasCoords =
        typeof rider.lastLat === 'number' &&
        Number.isFinite(rider.lastLat) &&
        typeof rider.lastLng === 'number' &&
        Number.isFinite(rider.lastLng);
      const riderLocationMapUrl = riderHasCoords
        ? `https://www.google.com/maps?q=${rider.lastLat},${rider.lastLng}`
        : undefined;

      const normalizedRiderEmail = rider.email ? rider.email.trim().toLowerCase() : '';
      const assignmentPayload: RiderAssignment = {
        id: assignId,
        orderId: orderDocId,
        orderNumber: order.orderNumber,
        riderId: targetRiderUid,
        ...(rider.id !== targetRiderUid ? {riderDocId: rider.id} : {}),
        ...(normalizedRiderEmail ? {riderEmail: normalizedRiderEmail} : {}),
        riderName: rider.name,
        riderPhone: rider.phone,
        riderEmail: (rider.email || '').trim().toLowerCase(),
        customerName: order.customerName,
        customerPhone: order.customerPhone || '',
        deliveryAddress: order.deliveryAddress || 'Address not provided',
        deliveryLat: order.deliveryLat,
        deliveryLng: order.deliveryLng,
        deliveryInstructions: order.deliveryInstructions,
        itemsSummary,
        riderLat: riderHasCoords ? rider.lastLat : undefined,
        riderLng: riderHasCoords ? rider.lastLng : undefined,
        riderLocationUpdatedAt: riderHasCoords ? riderLocTimestamp : undefined,
        paymentMethod: order.paymentMethod,
        paymentStatus: order.paymentStatus === 'refunded' ? 'unpaid' : order.paymentStatus,
        totalPkr: order.totalPkr,
        // Rider ko sirf baqi paisa, total sale nahi (Zahid hukum 27 Dec raat).
        codDuePkr:
          order.paymentStatus === 'paid'
            ? 0
            : Math.max(
                0,
                Math.round(
                  Number(order.remainingBalancePkr ?? order.totalPkr - (order.paidPkr || 0)) || 0,
                ),
              ),
        remainingBalancePkr: order.remainingBalancePkr,
        paidPkr: order.paidPkr,
        status: 'assigned',
        automationException: '',
        cashHandoverStatus: isCod ? 'pending_collection' : 'not_applicable',
        assignedAt: nowIso,
        updatedAt: nowIso,
      };

      const orderPatch = stripUndefined({
        riderId: targetRiderUid,
        riderName: rider.name,
        riderPhone: rider.phone,
        riderLat: riderHasCoords ? rider.lastLat : undefined,
        riderLng: riderHasCoords ? rider.lastLng : undefined,
        riderLocationUpdatedAt: riderHasCoords ? riderLocTimestamp : undefined,
        riderLocationMapUrl,
        automationException: '',
        status: nextStatus,
        operationalState: 'ASSIGNED_TO_RIDER',
        paymentState: isOnlinePaid
          ? 'ONLINE_PAID_VERIFIED'
          : order.paymentStatus === 'paid'
            ? 'PAID_COMPLETE'
            : isCod
              ? 'COD_PENDING_COLLECTION'
              : 'UNPAID',
        incompleteReason: '',
        orderRevision: nextRevision,
        updatedBy: actor,
        updatedAt: nowIso,
      });

      // Instant 0ms optimistic update so Counter & Admin update right on the first tap
      applyOptimisticMutation('orders', orderDocId, 'update', {
        ...orderPatch,
        pendingSync: !isOnline || !canSyncCloud,
      });
      applyOptimisticMutation(
        'riderAssignments',
        assignId,
        'set',
        assignmentPayload as unknown as Record<string, unknown>,
      );
      applyOptimisticMutation('riders', rider.id, 'update', {
        activeOrderId: orderDocId,
        updatedAt: nowIso,
      });
      if (previousRiderId && previousRiderObj?.activeOrderId === orderDocId) {
        applyOptimisticMutation('riders', previousRiderId, 'update', {
          activeOrderId: '',
          updatedAt: nowIso,
        });
      }

      pushToast(
        'success',
        `Rider ${rider.name} assigned to ${liveOrderForPush.orderNumber} (awaiting rider acceptance).`,
      );

      // Run Supabase sync, 404 backfill, Firestore mirrors & push notifications concurrently in background
      void (async () => {
        try {
          if (isOnline && canSyncCloud) {
            const fullFallbackOrder = stripUndefined({
              ...(ordersRef.current.find(
                (o) => o.id === orderDocId || o.firestoreDocId === orderDocId,
              ) || order),
              ...orderPatch,
              id: orderDocId,
              firestoreDocId: orderDocId,
            });

            let sqlOrderOk = await sqlPatchOrder(orderDocId, orderPatch);
            if (!sqlOrderOk && getLastSqlClientError()?.status === 404) {
              // Customer order was saved via Firestore fallback — backfill full order into Supabase automatically
              sqlOrderOk = await sqlUpsertOrder(orderDocId, fullFallbackOrder);
            }
            const sqlOrderErr = !sqlOrderOk ? getLastSqlClientError() : null;

            const sqlAssignOk = await sqlUpsertRiderAssignment(
              assignId,
              stripUndefined(assignmentPayload as unknown as Record<string, unknown>),
            );

            if (!sqlOrderOk && isSqlClientTransientFailure(sqlOrderErr)) {
              await mirrorOrderAndTrackingToFirestore(orderDocId, fullFallbackOrder, 'update');
              queuedDocKeysRef.current.add(`orders:${orderDocId}`);
              await enqueueOfflineOp({
                id: makeQueueOpId('orders', orderDocId, '_assign'),
                idempotencyKey: `orders:${orderDocId}:assign:${Date.now()}`,
                collectionName: 'orders',
                docId: orderDocId,
                action: 'update',
                payload: orderPatch,
                createdAt: nowIso,
              }).then(() => refreshPendingCount());
            } else if (!sqlOrderOk && sqlOrderErr?.status === 403) {
              pushToast('error', sqlOrderErr.message || 'Permission denied assigning rider.');
              return;
            }

            if (!sqlAssignOk) {
              void safeSetDoc(
                'riderAssignments',
                assignId,
                stripUndefined(assignmentPayload as unknown as Record<string, unknown>),
                {awaitCloud: false},
              ).catch(() => {});
            }

            void Promise.allSettled([
              setDoc(
                doc(db, 'riderAssignments', assignId),
                stripUndefined(assignmentPayload as unknown as Record<string, unknown>),
                {merge: true},
              ),
              runTransaction(db, async (tx) => {
                const riderRef = doc(db, 'riders', rider.id);
                tx.update(riderRef, {activeOrderId: orderDocId, updatedAt: nowIso});
              }),
              previousRiderId && previousRiderObj?.activeOrderId === orderDocId
                ? updateDoc(doc(db, 'riders', previousRiderId), {activeOrderId: '', updatedAt: nowIso})
                : Promise.resolve(),
            ]);
          } else {
            await Promise.allSettled([
              previousRiderId
                ? safeUpdateDoc('riders', previousRiderId, {activeOrderId: '', updatedAt: nowIso})
                : Promise.resolve(),
              safeSetDoc('riderAssignments', assignId, assignmentPayload as unknown as Record<string, unknown>, {
                awaitCloud: false,
              }),
              safeUpdateDoc('orders', orderDocId, orderPatch),
              safeUpdateDoc('riders', rider.id, {activeOrderId: orderDocId, updatedAt: nowIso}),
            ]);
          }

          const safePush = buildSafeRiderAssignmentPushPayload({
            order: liveOrderForPush,
            assignmentId: assignId,
            riderId: targetRiderUid,
            eventId: `push_${orderDocId}_r${nextRevision}_${targetRiderUid}`,
          });
          const notifId = safePush.eventId;
          void safeSetDoc('notifications', notifId, {
            id: notifId,
            idempotencyKey: safePush.eventId,
            type: 'order_assigned',
            title: safePush.title,
            message: safePush.body,
            channel: 'rider_app',
            orderId: orderDocId,
            riderId: targetRiderUid,
            ...(normalizedRiderEmail ? {riderEmail: normalizedRiderEmail} : {}),
            recipientPhone: rider.phone,
            targetAudience: 'riders',
            status: 'sent',
            deliveryMode: 'realtime_fallback',
            attempts: 1,
            read: false,
            createdAt: nowIso,
            updatedAt: nowIso,
          });

          if (isOnline && user) {
            const idToken = await user.getIdToken();
            void fetch(apiUrl('/api/notifications/rider-push'), {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${idToken}`,
              },
              body: JSON.stringify({
                eventId: safePush.eventId,
                orderId: orderDocId,
                assignmentId: assignId,
                orderNumber: liveOrderForPush.orderNumber,
                riderId: rider.id,
                riderEmail: rider.email || '',
                previousRiderId: previousRiderId || undefined,
                previousRiderEmail: previousRiderEmail || undefined,
                customerName: liveOrderForPush.customerName || '',
                deliveryAddress: liveOrderForPush.deliveryAddress || '',
                parcelSummary: Array.isArray(liveOrderForPush.items)
                  ? liveOrderForPush.items
                      .slice(0, 4)
                      .map((it) => `${Math.max(1, Number(it.quantity) || 1)}x ${String(it.name || 'Item').slice(0, 24)}`)
                      .join(', ')
                  : '',
                paymentLine:
                  String(liveOrderForPush.paymentStatus || '').toLowerCase() === 'paid'
                    ? 'ONLINE PAID — do not collect cash'
                    : `COD Rs ${Math.max(0, Math.round(Number(assignmentPayload.codDuePkr) || 0)).toLocaleString('en-PK')}`,
                title: safePush.title,
                body: safePush.body,
              }),
            })
              .then(async (resp) => {
                if (resp.ok) {
                  const pushResult = (await resp.json()) as {
                    delivered?: boolean;
                    deliveryMode?: string;
                    reason?: string;
                  };
                  await safeUpdateDoc('notifications', notifId, {
                    status: pushResult.delivered ? 'sent' : 'failed',
                    deliveryMode: pushResult.deliveryMode === 'fcm_push' ? 'fcm_push' : 'realtime_fallback',
                    deliveryError: pushResult.reason || '',
                    updatedAt: new Date().toISOString(),
                  });
                }
              })
              .catch(() => {});

            if (liveOrderForPush.customerUid) {
              const custRider = buildCustomerRiderAssignedNotification({
                orderId: orderDocId,
                orderNumber: liveOrderForPush.orderNumber,
                riderId: rider.id,
                riderName: rider.name,
                riderPhone: rider.phone,
              });
              void triggerCustomerOrderUpdatePush({
                eventId: custRider.eventId,
                orderId: orderDocId,
                orderNumber: liveOrderForPush.orderNumber,
                customerUid: liveOrderForPush.customerUid || null,
                statusLabel: 'Rider Assigned',
                title: custRider.title,
                body: custRider.body,
                riderName: rider.name,
                riderPhone: rider.phone,
                idToken,
              }).catch(() => {});
            }
          }

          void safeSetDoc(`orders/${orderDocId}/events`, `evt_${Date.now()}`, {
            action: 'rider_assigned',
            note: `Assigned to ${rider.name} (${rider.phone || 'no phone'}) · Status: ${nextStatus} · Awaiting rider accept`,
            actorEmail: actor,
            createdAt: nowIso,
          });
        } catch (bgErr) {
          const msg = bgErr instanceof Error ? bgErr.message : 'Unable to sync rider assignment.';
          pushToast('error', msg);
        }
      })();
    },
    [
      safeSetDoc,
      safeUpdateDoc,
      isOnline,
      canSyncCloud,
      isCounterAuthorized,
      isAuthorizedAdmin,
      isOwner,
      currentAuthRecord,
      user,
      adminProfile,
      riders,
      applyOptimisticMutation,
      refreshPendingCount,
      pushToast,
    ],
  );

  const confirmRiderCashAtCounter = useCallback(
    async (
      assignment: RiderAssignment,
      options?: {confirmedAmountPkr?: number; note?: string; markDisputed?: boolean},
    ) => {
      const nowIso = new Date().toISOString();
      const actor = user?.email || adminProfile?.email || 'admin';
      const expectedAmount = Math.max(
        0,
        Math.round(Number(assignment.collectedCashPkr ?? assignment.totalPkr ?? 0)),
      );
      const confirmedAmount = Math.max(
        0,
        Math.round(
          typeof options?.confirmedAmountPkr === 'number' && Number.isFinite(options.confirmedAmountPkr)
            ? options.confirmedAmountPkr
            : expectedAmount,
        ),
      );
      const shortagePkr = Math.max(0, expectedAmount - confirmedAmount);
      const isDisputed = Boolean(options?.markDisputed) || shortagePkr > 0;
      const nextHandoverStatus = isDisputed ? 'disputed' : 'received_at_counter';
      const handoverEventId = `cod_confirm_${assignment.id}_${Date.now()}`;
      const noteClean = (options?.note || '').trim();

      const evalCod = evaluateCodHandover({
        expectedPkr: expectedAmount,
        riderCollectedPkr: Number(assignment.collectedCashPkr ?? expectedAmount),
        counterReceivedPkr: confirmedAmount,
        markDisputed: options?.markDisputed,
      });

      try {
        if (assignment.cashHandoverStatus === 'received_at_counter') {
          pushToast(
            'info',
            `Counter cash for ${assignment.orderNumber} was already confirmed — skipped to prevent double-counting.`,
          );
          return;
        }

        const liveOrder =
          ordersRef.current.find(
            (o) => o.id === assignment.orderId || o.firestoreDocId === assignment.orderId,
          ) ||
          (await sqlGetOrder(assignment.orderId)) ||
          null;
        const assignPatch = stripUndefined({
          collectedCashPkr: expectedAmount,
          cashConfirmedPkr: confirmedAmount,
          cashShortagePkr: shortagePkr,
          cashHandoverStatus: nextHandoverStatus,
          cashHandoverNote: noteClean || (shortagePkr > 0 ? `Short by Rs ${shortagePkr}` : ''),
          cashHandoverEventId: handoverEventId,
          cashReceivedAtCounterAt: nowIso,
          cashReceivedByAdmin: actor,
          updatedAt: nowIso,
        });

        let orderPatch: Record<string, unknown> | undefined;
        if (liveOrder) {
          const orderTotal = Math.max(0, Math.round(Number(liveOrder.totalPkr || expectedAmount)));
          const nextPaid = Math.min(orderTotal, confirmedAmount);
          const nextPaymentStatus: OrderRecord['paymentStatus'] =
            !isDisputed && nextPaid >= orderTotal
              ? 'paid'
              : nextPaid > 0
                ? 'partial'
                : 'unpaid';
          const existingLedger = Array.isArray(liveOrder.paymentLedger)
            ? liveOrder.paymentLedger
            : [];
          const ledgerEntry: PaymentLedgerEntry = {
            id: handoverEventId,
            amountPkr: confirmedAmount,
            method: 'Cash on Delivery (Counter)',
            action: isDisputed ? 'cod_disputed' : 'cod_counter_confirmed',
            receivedBy: actor,
            note:
              noteClean ||
              (shortagePkr > 0
                ? `Received Rs ${confirmedAmount} of Rs ${expectedAmount} from ${assignment.riderName} (Short Rs ${shortagePkr})`
                : `Confirmed Rs ${confirmedAmount} received at counter from ${assignment.riderName}`),
            createdAt: nowIso,
          };

          orderPatch = stripUndefined({
            status: evalCod.legacyOrderStatus,
            completedAt: !evalCod.hasDiscrepancy
              ? liveOrder.completedAt || nowIso
              : undefined,
            completedBy: !evalCod.hasDiscrepancy
              ? liveOrder.completedBy || actor
              : undefined,
            operationalState: evalCod.operationalState,
            paymentState: evalCod.paymentState,
            needsAdminReview: evalCod.hasDiscrepancy ? true : liveOrder.needsAdminReview,
            paidPkr: nextPaid,
            remainingBalancePkr: Math.max(0, orderTotal - nextPaid),
            paymentStatus: nextPaymentStatus,
            codCollectionStatus: nextHandoverStatus,
            codExpectedPkr: expectedAmount,
            codConfirmedAmountPkr: confirmedAmount,
            codHandedOverPkr: confirmedAmount,
            codShortagePkr: shortagePkr,
            codDiscrepancyPkr: evalCod.discrepancyPkr,
            codReconciliationNote:
              noteClean ||
              (evalCod.hasDiscrepancy
                ? `Short Rs ${shortagePkr} from ${assignment.riderName}`
                : 'Exact COD handover confirmed at counter'),
            paymentLedger: [...existingLedger, ledgerEntry],
            updatedAt: nowIso,
          });
        }

        // Instant 0ms optimistic update across Counter & Admin views
        applyOptimisticMutation('riderAssignments', assignment.id, 'update', assignPatch);
        if (orderPatch && liveOrder) {
          applyOptimisticMutation('orders', assignment.orderId, 'update', {
            ...orderPatch,
            pendingSync: false,
          });
        }

        let sqlHandoverOk = await sqlPatchRiderAssignment(
          assignment.id,
          {...assignment, ...assignPatch},
          orderPatch,
        );
        if (!sqlHandoverOk && getLastSqlClientError()?.status === 404 && liveOrder && orderPatch) {
          const backfilled = await sqlUpsertOrder(
            assignment.orderId,
            stripUndefined({...liveOrder, ...orderPatch, id: assignment.orderId}),
          );
          if (backfilled) {
            sqlHandoverOk = await sqlPatchRiderAssignment(
              assignment.id,
              {...assignment, ...assignPatch},
              orderPatch,
            );
          }
        }
        if (!sqlHandoverOk) {
          const sqlErr = getLastSqlClientError();
          if (isSqlClientTransientFailure(sqlErr)) {
            if (orderPatch) {
              await mirrorOrderAndTrackingToFirestore(
                assignment.orderId,
                stripUndefined({...(liveOrder || {}), ...orderPatch, id: assignment.orderId}),
                'update',
              );
              queuedDocKeysRef.current.add(`orders:${assignment.orderId}`);
              await enqueueOfflineOp({
                id: makeQueueOpId('orders', assignment.orderId, '_cod'),
                idempotencyKey: `orders:${assignment.orderId}:cod:${Date.now()}`,
                collectionName: 'orders',
                docId: assignment.orderId,
                action: 'update',
                payload: orderPatch,
                createdAt: nowIso,
              }).then(() => refreshPendingCount());
            }
            void safeSetDoc('riderAssignments', assignment.id, assignPatch, {awaitCloud: false}).catch(() => {});
          } else {
            throw new Error(sqlErr?.message || 'Failed to confirm COD handover in Supabase.');
          }
        }

        const linkedOrder = liveOrder || ordersRef.current.find((o) => o.id === assignment.orderId);
        void (linkedOrder
          ? (() => {
              const orderTotal = Math.max(0, Math.round(linkedOrder.totalPkr));
              const nextPaid = Math.min(orderTotal, confirmedAmount);
              const nextPaymentStatus: OrderRecord['paymentStatus'] =
                !isDisputed && nextPaid >= orderTotal
                  ? 'paid'
                  : nextPaid > 0
                    ? 'partial'
                    : 'unpaid';
              return safeSetDoc(
                'publicOrderTracking',
                linkedOrder.id,
                stripUndefined({
                  id: linkedOrder.id,
                  orderNumber: linkedOrder.orderNumber,
                  orderType: linkedOrder.orderType,
                  status: evalCod.legacyOrderStatus,
                  completedAt: !evalCod.hasDiscrepancy
                    ? linkedOrder.completedAt || nowIso
                    : undefined,
                  paymentMethod: linkedOrder.paymentMethod,
                  paymentStatus: nextPaymentStatus,
                  paidPkr: nextPaid,
                  totalPkr: linkedOrder.totalPkr,
                  updatedAt: nowIso,
                }),
              );
            })()
          : Promise.resolve());

        // Non-blocking assignment mirror, events, and discrepancy alert (orders only in Supabase)
        void Promise.allSettled([
          setDoc(doc(db, 'riderAssignments', assignment.id), assignPatch, {merge: true}),
          orderPatch
            ? sqlPatchOrder(assignment.orderId, orderPatch).catch(() => {})
            : Promise.resolve(),
          safeSetDoc(`orders/${assignment.orderId}/events`, `evt_cash_${Date.now()}`, {
            action: isDisputed ? 'rider_cash_disputed_short' : 'rider_cash_received_at_counter',
            note: isDisputed
              ? `DISPUTED / SHORT: Counted Rs ${confirmedAmount} of Rs ${expectedAmount} from ${assignment.riderName} (Short Rs ${shortagePkr})${noteClean ? ` · ${noteClean}` : ''}`
              : `Confirmed Rs ${confirmedAmount} cash received at counter from ${assignment.riderName}${noteClean ? ` · ${noteClean}` : ''}`,
            actorEmail: actor,
            createdAt: nowIso,
          }),
          isDisputed
            ? (() => {
                const alertId = `notif_cod_disc_${assignment.orderId}_${Date.now()}`;
                return safeSetDoc('notifications', alertId, {
                  id: alertId,
                  type: 'system',
                  title: `COD Cash Discrepancy: #${assignment.orderNumber}`,
                  message: `Rider ${assignment.riderName} handed Rs ${confirmedAmount} vs expected Rs ${expectedAmount} (Short Rs ${shortagePkr}).${noteClean ? ` Note: ${noteClean}` : ''}`,
                  channel: 'in_app',
                  orderId: assignment.orderId,
                  riderId: assignment.riderId,
                  targetAudience: 'admin',
                  status: 'sent',
                  read: false,
                  createdAt: nowIso,
                  updatedAt: nowIso,
                });
              })()
            : Promise.resolve(),
        ]);

        if (isDisputed) {
          pushToast(
            'warning',
            `Recorded Rs ${confirmedAmount} (Short Rs ${shortagePkr}) for ${assignment.orderNumber} — Admin alerted.`,
          );
        } else {
          pushToast(
            'success',
            `Confirmed Rs ${confirmedAmount} received at counter from ${assignment.riderName} (${assignment.orderNumber}).`,
          );
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        pushToast('error', `Could not confirm counter cash: ${msg}`);
      }
    },
    [safeSetDoc, applyOptimisticMutation, refreshPendingCount, user, adminProfile, pushToast],
  );

  const bumpOrderIncomplete = useCallback(
    async (order: OrderRecord, reason: IncompleteReason, notes?: string) => {
      const nowIso = new Date().toISOString();
      const actor = user?.email || adminProfile?.email || 'counter';
      const cleanNotes = (notes || '').trim().slice(0, 300);

      await safeUpdateDoc('orders', order.id, {
        operationalState: 'BUMPED_INCOMPLETE',
        bumpedIncomplete: true,
        incompleteReason: reason,
        incompleteNotes: cleanNotes || undefined,
        bumpedAt: nowIso,
        bumpedBy: actor,
        bumpedResolvedAt: '',
        bumpedResolutionNote: '',
        updatedAt: nowIso,
      });

      await safeSetDoc(`orders/${order.id}/events`, `evt_bump_${Date.now()}`, {
        action: 'order_bumped_incomplete',
        fromStatus: order.status,
        toStatus: 'BUMPED_INCOMPLETE',
        note: `Bumped Incomplete (${reason})${cleanNotes ? `: ${cleanNotes}` : ''}`,
        actorEmail: actor,
        createdAt: nowIso,
      });

      const alertId = `notif_bump_${order.id}_${Date.now()}`;
      await safeSetDoc('notifications', alertId, {
        id: alertId,
        type: 'system',
        title: `Order Bumped Incomplete: #${order.orderNumber}`,
        message: `Reason: ${reason.replace(/_/g, ' ')} · Rs ${order.totalPkr}${cleanNotes ? ` · ${cleanNotes}` : ''}`,
        channel: 'in_app',
        orderId: order.id,
        targetAudience: 'admin',
        status: 'sent',
        read: false,
        createdAt: nowIso,
        updatedAt: nowIso,
      });

      pushToast('warning', `Order #${order.orderNumber} bumped to Admin Exception Queue.`);
    },
    [safeUpdateDoc, safeSetDoc, user, adminProfile, pushToast],
  );

  const resolveBumpedOrder = useCallback(
    async (
      order: OrderRecord,
      resolution: 'reopen_preparing' | 'cancel' | 'resolve_refunded',
      note?: string,
    ) => {
      const nowIso = new Date().toISOString();
      const actor = user?.email || adminProfile?.email || 'admin';
      const cleanNote = (note || '').trim().slice(0, 300);

      if (resolution === 'reopen_preparing') {
        await safeUpdateDoc('orders', order.id, {
          status: 'preparing',
          operationalState: 'PREPARING',
          bumpedIncomplete: false,
          bumpedResolvedAt: nowIso,
          bumpedResolvedBy: actor,
          bumpedResolutionNote: cleanNote || 'Reopened by Admin',
          preparationStartedAt: order.preparationStartedAt || nowIso,
          updatedAt: nowIso,
        });
      } else if (resolution === 'cancel') {
        await safeUpdateDoc('orders', order.id, {
          status: 'cancelled',
          operationalState: 'CANCELLED',
          bumpedIncomplete: false,
          bumpedResolvedAt: nowIso,
          bumpedResolvedBy: actor,
          bumpedResolutionNote: cleanNote || 'Cancelled by Admin',
          updatedAt: nowIso,
        });
        if (order.tableId) {
          await safeUpdateDoc('tables', order.tableId, {
            status: 'free',
            guestCount: 0,
            activeOrderId: '',
            serverName: '',
            updatedAt: nowIso,
          });
        }
      } else {
        await safeUpdateDoc('orders', order.id, {
          status: 'completed',
          completedAt: order.completedAt || nowIso,
          operationalState: 'COMPLETED',
          paymentStatus: 'refunded',
          paymentState: 'REFUNDED',
          bumpedIncomplete: false,
          bumpedResolvedAt: nowIso,
          bumpedResolvedBy: actor,
          bumpedResolutionNote: cleanNote || 'Resolved & Refunded by Admin',
          updatedAt: nowIso,
        });
        if (order.tableId) {
          await safeUpdateDoc('tables', order.tableId, {
            status: 'free',
            guestCount: 0,
            activeOrderId: '',
            serverName: '',
            updatedAt: nowIso,
          });
        }
      }

      await safeSetDoc(`orders/${order.id}/events`, `evt_bump_res_${Date.now()}`, {
        action: `bump_resolved_${resolution}`,
        note: `Admin resolved bumped order (${resolution})${cleanNote ? `: ${cleanNote}` : ''}`,
        actorEmail: actor,
        createdAt: nowIso,
      });

      pushToast('success', `Resolved bumped order #${order.orderNumber} (${resolution.replace(/_/g, ' ')}).`);
    },
    [safeUpdateDoc, safeSetDoc, user, adminProfile, pushToast],
  );

  const syncCrossPortalStaffRecords = useCallback(
    async (params: {
      emailKey: string;
      name: string;
      uid?: string;
      roles: StaffRoleOption[];
      isActive: boolean;
      canManageOffers: boolean;
      canReleaseTables: boolean;
      permissions?: AuthorizedStaffEmail['permissions'];
      nowIso: string;
    }) => {
      const {
        emailKey,
        name,
        uid,
        roles,
        isActive,
        canManageOffers: offersFlag,
        canReleaseTables: tablesFlag,
        permissions,
        nowIso,
      } = params;
      const shouldHaveWaiter = isActive && roles.includes('waiter');
      const shouldHaveRider = isActive && (roles.includes('rider') || roles.includes('owner'));
      const adminRole = toAdminRoleOrNull(roles);
      const shouldHaveAdminDoc = isActive && Boolean(adminRole) && (
        roles.includes('owner') || roles.includes('manager') || roles.includes('accountant') || roles.includes('counter') || roles.includes('cashier') || roles.includes('kitchen')
      );

      // Find all matching UIDs across state + Firestore for waiters, riders, admins
      const waiterIds = new Set<string>();
      const riderIds = new Set<string>();
      const adminIds = new Set<string>();
      if (uid) {
        waiterIds.add(uid);
        riderIds.add(uid);
        adminIds.add(uid);
      }
      for (const w of waiters) {
        if (normalizeAuthorizedEmailKey(w.email || '') === emailKey) waiterIds.add(w.id);
      }
      for (const r of riders) {
        if (normalizeAuthorizedEmailKey(r.email || '') === emailKey) riderIds.add(r.id);
      }
      for (const a of admins) {
        if (normalizeAuthorizedEmailKey(a.email || '') === emailKey) adminIds.add(a.uid);
      }

      if (isOnline && canSyncCloud) {
        await Promise.all([
          getDocs(query(collection(db, 'waiters'), where('email', '==', emailKey)))
            .then((snap) => snap.forEach((d) => waiterIds.add(d.id)))
            .catch(() => {}),
          getDocs(query(collection(db, 'riders'), where('email', '==', emailKey)))
            .then((snap) => snap.forEach((d) => riderIds.add(d.id)))
            .catch(() => {}),
          getDocs(query(collection(db, 'admins'), where('email', '==', emailKey)))
            .then((snap) => snap.forEach((d) => adminIds.add(d.id)))
            .catch(() => {}),
        ]);
      }

      for (const wId of waiterIds) {
        const ref = doc(db, 'waiters', wId);
        const existsInState = waiters.some((w) => w.id === wId);
        if (existsInState || isOnline) {
          const snap = existsInState ? null : await getDoc(ref).catch(() => null);
          if (existsInState || snap?.exists()) {
            await updateDoc(ref, {
              name,
              status: shouldHaveWaiter ? 'approved' : 'suspended',
              approvedBy: shouldHaveWaiter ? user?.email || 'admin' : undefined,
              approvedAt: shouldHaveWaiter ? nowIso : undefined,
              updatedAt: nowIso,
            }).catch(() => {});
          }
        }
      }

      for (const rId of riderIds) {
        const ref = doc(db, 'riders', rId);
        const existingRider = riders.find((r) => r.id === rId);
        if (existingRider || isOnline) {
          const snap = existingRider ? null : await getDoc(ref).catch(() => null);
          const snapData = snap?.exists() ? (snap.data() as Record<string, unknown>) : null;
          if (existingRider || snapData) {
            const currentStatus = String(existingRider?.status || snapData?.status || 'pending');
            // Only suspend a rider when the staff entry itself is deactivated/suspended,
            // never accidentally flip an active pending rider request into "Account Paused"
            // just because the admin approved another role (e.g. counter/waiter).
            const nextRiderStatus = shouldHaveRider
              ? 'approved'
              : !isActive
                ? 'suspended'
                : currentStatus === 'pending'
                  ? 'pending'
                  : 'suspended';
            const riderPatch = stripUndefined({
              name,
              status: nextRiderStatus,
              isOnline: nextRiderStatus === 'approved' ? undefined : false,
              updatedAt: nowIso,
            });
            await updateDoc(ref, riderPatch).catch(() => {});
            applyOptimisticMutation('riders', rId, 'update', riderPatch);
          }
        }
      }

      for (const aId of adminIds) {
        const ref = doc(db, 'admins', aId);
        const existsInState = admins.some((a) => a.uid === aId);
        if (shouldHaveAdminDoc) {
          // Upsert admins/{uid} mirror so UID-indexed records stay 100% in sync with authorizedEmails/{emailKey}
          await setDoc(
            ref,
            stripUndefined({
              uid: aId,
              email: emailKey,
              name,
              role: adminRole || 'counter',
              roles,
              canManageOffers: offersFlag,
              canReleaseTables: tablesFlag,
              permissions,
              active: true,
              updatedAt: nowIso,
            }),
            {merge: true},
          ).catch(() => {});
        } else if (existsInState || isOnline) {
          const snap = existsInState ? null : await getDoc(ref).catch(() => null);
          if (existsInState || snap?.exists()) {
            await updateDoc(
              ref,
              stripUndefined({
                name,
                role: adminRole || 'counter',
                roles,
                canManageOffers: offersFlag,
                canReleaseTables: tablesFlag,
                permissions,
                active: false,
                updatedAt: nowIso,
              }),
            ).catch(() => {});
          }
        }
      }
    },
    [waiters, riders, admins, isOnline, canSyncCloud, user],
  );

  const grantOrUpdateStaffEmail = useCallback(
    async (input: {
      email: string;
      name: string;
      role: AuthorizedStaffEmail['role'];
      roles?: StaffRoleOption[];
      canManageOffers?: boolean;
      canReleaseTables?: boolean;
      permissions?: AuthorizedStaffEmail['permissions'];
      notes?: string;
    }) => {
      if (!isOwner || !isAuthorizedAdmin) {
        throw new Error('Only the verified Super Admin may manage staff Gmail access.');
      }
      const emailKey = normalizeAuthorizedEmailKey(input.email);
      if (!isValidStaffEmailFormat(emailKey)) {
        throw new Error('Enter a valid Gmail / Google email address.');
      }
      if (isPrimaryOwnerEmail(emailKey) && !isOwner) {
        throw new Error('Only the Primary Owner account can modify Owner permissions.');
      }
      const cleanName = input.name.trim().slice(0, 120);
      if (!cleanName) {
        throw new Error('Staff full name is required.');
      }
      const nowIso = new Date().toISOString();
      const actorEmail = normalizeAuthorizedEmailKey(user?.email || adminProfile?.email || 'admin');
      const existing = authorizedEmails.find(
        (e) => e.id === emailKey || normalizeAuthorizedEmailKey(e.email) === emailKey,
      );
      const rawRoles: StaffRoleOption[] =
        Array.isArray(input.roles) && input.roles.length > 0
          ? Array.from(new Set(input.roles))
          : [input.role];
      const effectiveRoles: StaffRoleOption[] = isPrimaryOwnerEmail(emailKey)
        ? ['owner']
        : rawRoles.filter((r) => r !== 'owner');
      if (effectiveRoles.length === 0) {
        throw new Error('Select at least one valid staff role.');
      }
      const primaryRole = pickPrimaryRole(effectiveRoles, effectiveRoles[0]);

      // Best-effort Firebase Auth UID resolution via Super Admin backend endpoint (non-blocking if user hasn't signed in yet or IAM is restricted)
      let resolvedUid: string | undefined = existing?.uid;
      let resolvedPhotoUrl: string | undefined = existing?.photoUrl;
      if (!resolvedUid && user && isOnline) {
        try {
          const idToken = await user.getIdToken();
          const resp = await fetch(apiUrl('/api/admin/staff/resolve-uid'), {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${idToken}`,
            },
            body: JSON.stringify({email: emailKey}),
          });
          if (resp.ok) {
            const data = (await resp.json()) as {found?: boolean; uid?: string; photoUrl?: string | null};
            if (data.found && data.uid) {
              resolvedUid = data.uid;
              if (!resolvedPhotoUrl && data.photoUrl) resolvedPhotoUrl = data.photoUrl;
            }
          }
        } catch {
          // Graceful fallback: UID will bind automatically on the employee's first verified Google Sign-In
        }
      }

      const defaultPerms = buildDefaultPermissionsForRoles(effectiveRoles, {
        canManageOffers: Boolean(input.canManageOffers),
        canReleaseTables: Boolean(input.canReleaseTables),
      });
      const mergedPermissions: NonNullable<AuthorizedStaffEmail['permissions']> = {
        ...defaultPerms,
        ...(input.permissions || {}),
      };
      mergedPermissions.manageOffers = Boolean(input.canManageOffers) || mergedPermissions.manageOffers;
      mergedPermissions.releaseTables = Boolean(input.canReleaseTables) || mergedPermissions.releaseTables;

      const record: AuthorizedStaffEmail = {
        id: emailKey,
        email: emailKey,
        name: cleanName,
        role: primaryRole,
        roles: effectiveRoles,
        canManageOffers: Boolean(input.canManageOffers),
        canReleaseTables: Boolean(input.canReleaseTables),
        permissions: mergedPermissions,
        status: 'active',
        active: true,
        uid: resolvedUid,
        photoUrl: resolvedPhotoUrl,
        notes: (input.notes || '').trim().slice(0, 300) || undefined,
        createdBy: existing?.createdBy || actorEmail,
        createdAt: existing?.createdAt || nowIso,
        updatedAt: nowIso,
        lastLoginAt: existing?.lastLoginAt,
        lastActivityAt: existing?.lastActivityAt,
      };
      const cleanRecord = stripUndefined(record as unknown as Record<string, unknown>);
      if (!isOnline || !canSyncCloud) {
        throw new Error('Connect to the internet with your verified Admin account before saving staff permissions.');
      }

      const savedRecord: AuthorizedStaffEmail = record;
      await setDoc(doc(db, 'authorizedEmails', emailKey), cleanRecord, {merge: true});

      applyOptimisticMutation('authorizedEmails', emailKey, 'set', savedRecord as unknown as Record<string, unknown>);

      const auditId = `perm_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const prevRolesText = existing ? resolveEffectiveRoles(existing).join('+') : undefined;
      const newRolesText = effectiveRoles.join('+');
      const auditDoc: PermissionAuditLog = {
        id: auditId,
        action: existing
          ? existing.status === 'pending'
            ? 'approve'
            : prevRolesText !== newRolesText
              ? 'role_change'
              : 'activate'
          : 'grant',
        targetEmail: emailKey,
        targetName: cleanName,
        previousRole: prevRolesText || existing?.role,
        newRole: newRolesText,
        previousStatus: existing?.status,
        newStatus: 'active',
        reason: (input.notes || '').trim().slice(0, 300) || 'Granted by Admin',
        actorEmail,
        actorUid: user?.uid,
        createdAt: nowIso,
      };
      const cleanAudit = stripUndefined(auditDoc as unknown as Record<string, unknown>);
      await setDoc(doc(db, 'permissionAuditLogs', auditId), cleanAudit).catch((err) => {
        logFirestoreDiagnostic(OperationType.WRITE, `permissionAuditLogs/${auditId}`, err);
      });
      applyOptimisticMutation('permissionAuditLogs', auditId, 'set', auditDoc as unknown as Record<string, unknown>);

      await syncCrossPortalStaffRecords({
        emailKey,
        name: cleanName,
        uid: resolvedUid || existing?.uid,
        roles: effectiveRoles,
        isActive: true,
        canManageOffers: Boolean(input.canManageOffers),
        canReleaseTables: Boolean(input.canReleaseTables),
        permissions: mergedPermissions,
        nowIso,
      });

      setLastSyncedAt(nowIso);
      pushToast('success', `${cleanName} (${emailKey}) authorized as ${newRolesText.toUpperCase()}.`);
    },
    [
      isOwner,
      isAuthorizedAdmin,
      authorizedEmails,
      user,
      adminProfile,
      isOnline,
      canSyncCloud,
      applyOptimisticMutation,
      syncCrossPortalStaffRecords,
      pushToast,
    ],
  );

  const saveDailyOffer = useCallback(
    async (input: Omit<DailyOffer, 'createdBy' | 'createdAt' | 'updatedAt' | 'updatedBy'>) => {
      if (!canManageOffers) {
        throw new Error('You do not have permission to create or edit Daily Offers.');
      }
      const nowIso = new Date().toISOString();
      const actorEmail = user?.email || adminProfile?.email || 'staff';
      const existing = dailyOffers.find((o) => o.id === input.id);
      const record: DailyOffer = {
        ...input,
        createdBy: existing?.createdBy || actorEmail,
        createdAt: existing?.createdAt || nowIso,
        updatedAt: nowIso,
        updatedBy: actorEmail,
      };
      await saveDailyOfferToFirestore(record);
      const newlyPublished = record.published && (!existing || !existing.published);
      if (newlyPublished && isOnline && user) {
        void user
          .getIdToken()
          .then((idToken) =>
            triggerNewOfferPushNotification({
              offerId: record.id,
              title: record.title,
              discountedPricePkr: record.discountedPricePkr,
              regularPricePkr: record.regularPricePkr,
              idToken,
            }),
          )
          .catch(() => {});
      }
      pushToast('success', existing ? `Updated offer "${record.title}".` : `Created offer "${record.title}".`);
    },
    [canManageOffers, dailyOffers, isOnline, user, adminProfile, pushToast],
  );

  const deleteDailyOffer = useCallback(
    async (offerId: string) => {
      if (!canManageOffers) {
        throw new Error('You do not have permission to delete Daily Offers.');
      }
      await deleteDailyOfferFromFirestore(offerId);
      pushToast('warning', 'Daily offer deleted.');
    },
    [canManageOffers, pushToast],
  );

  const toggleDailyOfferPublished = useCallback(
    async (offerId: string, published: boolean) => {
      if (!canManageOffers) {
        throw new Error('You do not have permission to publish or unpublish Daily Offers.');
      }
      const existing = dailyOffers.find((o) => o.id === offerId);
      if (!existing) throw new Error('Offer not found.');
      await saveDailyOfferToFirestore({
        ...existing,
        published,
        updatedBy: user?.email || adminProfile?.email || 'staff',
        updatedAt: new Date().toISOString(),
      });
      if (published && !existing.published && isOnline && user) {
        void user
          .getIdToken()
          .then((idToken) =>
            triggerNewOfferPushNotification({
              offerId: existing.id,
              title: existing.title,
              discountedPricePkr: existing.discountedPricePkr,
              regularPricePkr: existing.regularPricePkr,
              idToken,
            }),
          )
          .catch(() => {});
      }
      pushToast('success', published ? `Published "${existing.title}".` : `Unpublished "${existing.title}".`);
    },
    [canManageOffers, dailyOffers, isOnline, user, adminProfile, pushToast],
  );

  const setStaffEmailStatus = useCallback(
    async (emailKeyRaw: string, status: StaffAccessStatus, reason?: string) => {
      if (!isOwner || !isAuthorizedAdmin) {
        throw new Error('Only the verified Super Admin may update staff access status.');
      }
      const emailKey = normalizeAuthorizedEmailKey(emailKeyRaw);
      if (isPrimaryOwnerEmail(emailKey) && status !== 'active') {
        throw new Error('The Primary Owner account cannot be suspended or revoked.');
      }
      const existing = authorizedEmails.find(
        (e) => e.id === emailKey || normalizeAuthorizedEmailKey(e.email) === emailKey,
      );
      if (!existing) {
        throw new Error('Authorized staff email record not found.');
      }
      if (!isOnline || !canSyncCloud) {
        throw new Error('Connect to the internet to update staff access status.');
      }
      const nowIso = new Date().toISOString();
      const actorEmail = normalizeAuthorizedEmailKey(user?.email || adminProfile?.email || 'admin');
      const isActive = status === 'active';
      const updatedRecord: AuthorizedStaffEmail = {
        ...existing,
        id: emailKey,
        email: emailKey,
        status,
        active: isActive,
        updatedAt: nowIso,
      };
      const cleanRecord = stripUndefined(updatedRecord as unknown as Record<string, unknown>);

      const savedStatusRecord: AuthorizedStaffEmail = updatedRecord;
      await setDoc(doc(db, 'authorizedEmails', emailKey), cleanRecord, {merge: true});

      applyOptimisticMutation(
        'authorizedEmails',
        emailKey,
        'set',
        savedStatusRecord as unknown as Record<string, unknown>,
      );

      const auditId = `perm_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const action: PermissionAuditLog['action'] =
        status === 'active'
          ? existing.status === 'pending'
            ? 'approve'
            : 'activate'
          : status === 'suspended'
            ? 'suspend'
            : existing.status === 'pending'
              ? 'reject'
              : 'revoke';
      const effRoles = resolveEffectiveRoles(existing);
      const rolesText = effRoles.join('+');
      const auditDoc: PermissionAuditLog = {
        id: auditId,
        action,
        targetEmail: emailKey,
        targetName: existing.name,
        previousRole: rolesText || existing.role,
        newRole: rolesText || existing.role,
        previousStatus: existing.status,
        newStatus: status,
        reason: (reason || '').trim().slice(0, 350) || `Status changed to ${status}`,
        actorEmail,
        actorUid: user?.uid,
        createdAt: nowIso,
      };
      await setDoc(doc(db, 'permissionAuditLogs', auditId), stripUndefined(auditDoc as unknown as Record<string, unknown>)).catch(
        (err) => logFirestoreDiagnostic(OperationType.WRITE, `permissionAuditLogs/${auditId}`, err),
      );
      applyOptimisticMutation('permissionAuditLogs', auditId, 'set', auditDoc as unknown as Record<string, unknown>);

      await syncCrossPortalStaffRecords({
        emailKey,
        name: existing.name,
        uid: existing.uid,
        roles: effRoles,
        isActive,
        canManageOffers: Boolean(existing.canManageOffers),
        canReleaseTables: Boolean(existing.canReleaseTables),
        nowIso,
      });

      setLastSyncedAt(nowIso);
      pushToast(
        isActive ? 'success' : 'warning',
        `${existing.email} marked ${status.toUpperCase()} — takes effect immediately.`,
      );
    },
    [
      isOwner,
      isAuthorizedAdmin,
      authorizedEmails,
      user,
      adminProfile,
      isOnline,
      canSyncCloud,
      applyOptimisticMutation,
      syncCrossPortalStaffRecords,
      pushToast,
    ],
  );

  const revokeStaffEmail = useCallback(
    async (emailKey: string, reason: string) => {
      await setStaffEmailStatus(emailKey, 'revoked', reason || 'Revoked by Admin');
    },
    [setStaffEmailStatus],
  );

  const reviewSecurityAlert = useCallback(
    async (alertId: string, status: 'reviewed' | 'dismissed') => {
      if (!isOwner || !isAuthorizedAdmin) {
        throw new Error('Only Master Super Admin can review security alerts.');
      }
      const nowIso = new Date().toISOString();
      const actorEmail = (user?.email || adminProfile?.email || '').trim().toLowerCase();
      const patch = {
        status,
        reviewedBy: actorEmail,
        reviewedAt: nowIso,
        updatedAt: nowIso,
      };
      await updateDoc(doc(db, 'securityAlerts', alertId), patch);
      applyOptimisticMutation('securityAlerts', alertId, 'update', patch);
      pushToast('success', status === 'reviewed' ? 'Security alert marked reviewed.' : 'Security alert dismissed.');
    },
    [isOwner, isAuthorizedAdmin, user?.email, adminProfile?.email, applyOptimisticMutation, pushToast],
  );

  const approveStaffRequest = useCallback(
    async (input: {
      email: string;
      name: string;
      roles: StaffRoleOption[];
      canManageOffers?: boolean;
      canReleaseTables?: boolean;
      notes?: string;
      sourceUid?: string;
      sourceType?: 'waiter' | 'rider' | 'email';
    }) => {
      const emailKey = normalizeAuthorizedEmailKey(input.email);
      const nowIso = new Date().toISOString();
      const includesRider = input.sourceType === 'rider' || input.roles.includes('rider') || input.roles.includes('owner');

      // 1. If there is a valid Gmail, authorize it in authorizedEmails
      if (emailKey && isValidStaffEmailFormat(emailKey)) {
        await grantOrUpdateStaffEmail({
          email: emailKey,
          name: input.name,
          role: pickPrimaryRole(input.roles, input.roles[0] || 'counter'),
          roles: input.roles,
          canManageOffers: input.canManageOffers,
          canReleaseTables: input.canReleaseTables,
          notes: input.notes || `Approved ${input.sourceType || 'staff'} request`,
        });
      }

      // 2. Always sync matching rider doc(s) to status: 'approved' so rider unlocks immediately!
      if (includesRider && isOnline && canSyncCloud) {
        const matchedIds = new Set<string>();
        const targetPhones = new Set<string>();
        if (input.sourceType === 'rider' && input.sourceUid) {
          matchedIds.add(input.sourceUid);
          const sourceRider = riders.find((r) => r.id === input.sourceUid || r.uid === input.sourceUid);
          if (sourceRider?.phone) targetPhones.add(sourceRider.phone.replace(/\D/g, ''));
        }
        for (const r of riders) {
          const rEmail = normalizeAuthorizedEmailKey(r.email || '');
          const rPhone = String(r.phone || '').replace(/\D/g, '');
          if (
            (emailKey && rEmail && rEmail === emailKey) ||
            (input.sourceUid && (r.id === input.sourceUid || r.uid === input.sourceUid)) ||
            (rPhone && targetPhones.has(rPhone))
          ) {
            matchedIds.add(r.id);
          }
        }
        const failedRiderIds: string[] = [];
        for (const riderDocId of matchedIds) {
          try {
            await setDoc(
              doc(db, 'riders', riderDocId),
              {status: 'approved', updatedAt: nowIso},
              {merge: true},
            );
            applyOptimisticMutation('riders', riderDocId, 'update', {status: 'approved', updatedAt: nowIso});
          } catch (err) {
            failedRiderIds.push(riderDocId);
            console.error('[AdminData] Failed to approve rider doc:', riderDocId, err);
          }
        }
        if (failedRiderIds.length > 0) {
          throw new Error(
            `Could not update rider approval in Firestore (${failedRiderIds.join(', ')}). Check Owner/Admin permissions and try again.`,
          );
        }
      }
      if (!emailKey && includesRider) {
        pushToast('success', `Phone rider ${input.name} approved — they can now deliver orders!`);
      }
    },
    [applyOptimisticMutation, canSyncCloud, grantOrUpdateStaffEmail, isOnline, pushToast, riders],
  );

  const rejectStaffRequest = useCallback(
    async (input: {
      email: string;
      name?: string;
      reason: string;
      sourceUid?: string;
      sourceType?: 'waiter' | 'rider' | 'email';
    }) => {
      if (!isOwner || !isAuthorizedAdmin) {
        throw new Error('Only the verified Super Admin may reject staff requests.');
      }
      const emailKey = normalizeAuthorizedEmailKey(input.email);
      const nowIso = new Date().toISOString();
      const actorEmail = normalizeAuthorizedEmailKey(user?.email || adminProfile?.email || 'admin');

      // Sync matching rider doc(s) to suspended so rejected request clears immediately
      if (input.sourceType === 'rider' && isOnline && canSyncCloud) {
        const matchedIds = new Set<string>();
        if (input.sourceUid) matchedIds.add(input.sourceUid);
        for (const r of riders) {
          const rEmail = normalizeAuthorizedEmailKey(r.email || '');
          if ((emailKey && rEmail && rEmail === emailKey) || (input.sourceUid && (r.id === input.sourceUid || r.uid === input.sourceUid))) {
            matchedIds.add(r.id);
          }
        }
        for (const riderDocId of matchedIds) {
          await setDoc(
            doc(db, 'riders', riderDocId),
            {status: 'suspended', updatedAt: nowIso},
            {merge: true},
          ).catch(() => {});
          applyOptimisticMutation('riders', riderDocId, 'update', {status: 'suspended', updatedAt: nowIso});
        }
      }

      if (emailKey && isValidStaffEmailFormat(emailKey) && !isPrimaryOwnerEmail(emailKey)) {
        const existing = authorizedEmails.find(
          (e) => e.id === emailKey || normalizeAuthorizedEmailKey(e.email) === emailKey,
        );
        const rejectedRecord: AuthorizedStaffEmail = {
          id: emailKey,
          email: emailKey,
          name: input.name?.trim() || existing?.name || emailKey.split('@')[0],
          role: existing?.role || (input.sourceType === 'rider' ? 'rider' : input.sourceType === 'waiter' ? 'waiter' : 'counter'),
          roles: existing?.roles || [input.sourceType === 'rider' ? 'rider' : input.sourceType === 'waiter' ? 'waiter' : 'counter'],
          canManageOffers: false,
          canReleaseTables: false,
          status: 'revoked',
          active: false,
          uid: input.sourceUid || existing?.uid,
          photoUrl: existing?.photoUrl,
          notes: input.reason.trim().slice(0, 300),
          createdBy: existing?.createdBy || actorEmail,
          createdAt: existing?.createdAt || nowIso,
          updatedAt: nowIso,
        };
        const savedRejectedRecord: AuthorizedStaffEmail = rejectedRecord;
        await setDoc(
          doc(db, 'authorizedEmails', emailKey),
          stripUndefined(rejectedRecord as unknown as Record<string, unknown>),
          {merge: true},
        );
        applyOptimisticMutation(
          'authorizedEmails',
          emailKey,
          'set',
          savedRejectedRecord as unknown as Record<string, unknown>,
        );

        const auditId = `perm_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        const auditDoc: PermissionAuditLog = {
          id: auditId,
          action: 'reject',
          targetEmail: emailKey,
          targetName: rejectedRecord.name,
          previousRole: rejectedRecord.role,
          newRole: rejectedRecord.role,
          previousStatus: existing?.status || 'pending',
          newStatus: 'revoked',
          reason: input.reason.trim().slice(0, 350) || 'Request rejected by Admin',
          actorEmail,
          actorUid: user?.uid,
          createdAt: nowIso,
        };
        await setDoc(
          doc(db, 'permissionAuditLogs', auditId),
          stripUndefined(auditDoc as unknown as Record<string, unknown>),
        ).catch(() => {});
        applyOptimisticMutation('permissionAuditLogs', auditId, 'set', auditDoc as unknown as Record<string, unknown>);
      }
      if (input.sourceUid) {
        if (input.sourceType === 'waiter') {
          await updateDoc(doc(db, 'waiters', input.sourceUid), {status: 'suspended', updatedAt: nowIso}).catch(() => {});
        } else if (input.sourceType === 'rider') {
          await updateDoc(doc(db, 'riders', input.sourceUid), {
            status: 'suspended',
            isOnline: false,
            updatedAt: nowIso,
          }).catch(() => {});
        }
      }
      pushToast('warning', `Rejected staff request for ${input.email || input.name || 'applicant'}.`);
    },
    [isOwner, isAuthorizedAdmin, user, adminProfile, authorizedEmails, applyOptimisticMutation, pushToast],
  );

  const adminEmergencyOrderOverride = useCallback(
    async (
      order: OrderRecord,
      patch: {
        status: OrderRecord['status'];
        operationalState?: OrderRecord['operationalState'];
        paymentStatus?: OrderRecord['paymentStatus'];
        releaseTable?: boolean;
      },
      reason: string,
    ) => {
      if (!isOwner || !isAuthorizedAdmin) {
        throw new Error('Only the verified Super Admin may perform an emergency override.');
      }
      const cleanReason = reason.trim().slice(0, 350);
      if (cleanReason.length < 4) {
        throw new Error('A clear audit reason is required for Admin Emergency Override.');
      }
      const nowIso = new Date().toISOString();
      const actor = user?.email || adminProfile?.email || 'admin';
      const nextOpState =
        patch.operationalState ||
        (patch.status === 'completed'
          ? 'COMPLETED'
          : patch.status === 'cancelled'
            ? 'CANCELLED'
            : patch.status === 'ready'
              ? 'READY'
              : patch.status === 'preparing'
                ? 'PREPARING'
                : patch.status === 'dispatched'
                  ? 'OUT_FOR_DELIVERY'
                  : 'NEW');

      await safeUpdateDoc('orders', order.id, {
        status: patch.status,
        operationalState: nextOpState,
        paymentStatus: patch.paymentStatus ?? order.paymentStatus,
        completedAt: patch.status === 'completed' ? order.completedAt || nowIso : order.completedAt,
        completedBy: patch.status === 'completed' ? actor : order.completedBy,
        updatedAt: nowIso,
      });

      await safeSetDoc('publicOrderTracking', order.id, {
        id: order.id,
        orderNumber: order.orderNumber,
        orderType: order.orderType,
        status: patch.status,
        paymentMethod: order.paymentMethod,
        paymentStatus: patch.paymentStatus ?? order.paymentStatus,
        totalPkr: order.totalPkr,
        completedAt: patch.status === 'completed' ? order.completedAt || nowIso : order.completedAt,
        updatedAt: nowIso,
      });

      if (patch.releaseTable && order.tableId) {
        await safeUpdateDoc('tables', order.tableId, {
          status: 'free',
          guestCount: 0,
          activeOrderId: '',
          serverName: '',
          updatedAt: nowIso,
        });
      }

      await safeSetDoc(`orders/${order.id}/events`, `evt_override_${Date.now()}`, {
        action: 'admin_emergency_override',
        fromStatus: order.status,
        toStatus: patch.status,
        note: `EMERGENCY OVERRIDE by ${actor}: ${cleanReason}`,
        actorEmail: actor,
        createdAt: nowIso,
      });

      pushToast('warning', `Emergency Override logged on #${order.orderNumber} (${patch.status.toUpperCase()}).`);
    },
    [isAuthorizedAdmin, user, adminProfile, safeUpdateDoc, safeSetDoc, pushToast],
  );

  const patchLocalTables = useCallback(
    (patches: Array<{tableId: string; patch: Partial<DiningTable>}>) => {
      if (!patches || patches.length === 0) return;
      const nowMs = Date.now();
      const byId = new Map(patches.map((p) => [String(p.tableId), p.patch]));
      for (const p of patches) {
        if (Object.prototype.hasOwnProperty.call(p.patch, 'reservedFor')) {
          setPrivateTableReservations((prev) => ({
            ...prev,
            [String(p.tableId)]: normalizeTableReservation(p.patch.reservedFor),
          }));
        }
      }
      setTables((prev) =>
        prev.map((tbl) => {
          const patch = byId.get(String(tbl.id));
          if (!patch) return tbl;
          if (patch.status === 'free') {
            const guardIds = new Set<string>();
            if (tbl.activeOrderId) guardIds.add(String(tbl.activeOrderId));
            freedTableGuardsRef.current.set(String(tbl.id), {
              orderIds: guardIds,
              expiresAt: nowMs + 30_000,
            });
          } else if (patch.status === 'occupied' && patch.activeOrderId) {
            freedTableGuardsRef.current.delete(String(tbl.id));
          }
          return {...tbl, ...patch};
        }),
      );
    },
    [],
  );

  const loadMoreOrders = useCallback(async (): Promise<number> => {
    return 0;
  }, []);

  const refreshOrdersNow = useCallback(async (): Promise<OrderRecord[]> => {
    if (!isOnline) {
      setOrdersCacheStatus('offline');
      return ordersRef.current;
    }
    if (!canSyncCloud) {
      return ordersRef.current;
    }
    const isWaiterOnly = Boolean(waiterProfile?.status === 'approved' && !isAuthorizedAdmin && !isCounterStaff);
    const refreshRoleScope: OrderRoleScope = {
      isAdmin: isAuthorizedAdmin,
      isWaiterOnly,
      waiterName: String(waiterProfile?.name || currentAuthRecord?.name || '').trim(),
      isKitchenOnly: Boolean(
        assignedRoles.includes('kitchen') &&
          !assignedRoles.some((r) => ['manager', 'counter', 'cashier'].includes(r)),
      ),
      isOperational: isCounterStaff,
    };
    const rows = await sqlFetchOrders({
      ...(isWaiterOnly ? {orderType: 'dine_in', limit: 80} : {limit: 200}),
    });
    if (!rows) {
      // Also try direct one-shot Firestore orders read if listener hasn't warmed yet
      if (!firestoreOrdersActiveRef.current) {
        try {
          const fsQ = isAuthorizedAdmin
            ? query(collection(db, 'orders'), orderBy('createdAt', 'desc'), limit(150))
            : isWaiterOnly
              ? query(
                  collection(db, 'orders'),
                  where('orderType', '==', 'dine_in'),
                  where('serverName', '==', refreshRoleScope.waiterName),
                  where('status', 'in', RUNNING_ORDER_STATUSES),
                  orderBy('createdAt', 'desc'),
                  limit(80),
                )
              : query(
                  collection(db, 'orders'),
                  where(
                    'status',
                    'in',
                    refreshRoleScope.isKitchenOnly
                      ? KITCHEN_TICKET_STATUSES
                      : RUNNING_ORDER_STATUSES,
                  ),
                  limit(150),
                );
          const snap = await getDocs(fsQ);
          const mappedFs = snap.docs.map((docSnap) =>
            normalizeOrderDoc(docSnap.id, docSnap.data() as Record<string, unknown>),
          );
          firestoreFallbackOrdersRef.current = mappedFs;
          firestoreOrdersActiveRef.current = true;
        } catch {
          // ignore if unavailable
        }
      }
      if (firestoreOrdersActiveRef.current) {
        const tombstones = getDeletedOrderTombstoneIds();
        let mergedList: OrderRecord[] = [];
        setOrders((prev) => {
          const pendingLocal = prev.filter(
            (o) =>
              Boolean(o.pendingSync) &&
              !isOrderTombstoned(o, tombstones) &&
              (queuedDocKeysRef.current.has(`orders:${o.id}`) ||
                inFlightOrderWritesRef.current.has(o.id)),
          );
          mergedList = filterOrdersForRoleScope(
            mergeUnifiedOrderLists({
              supabaseOrders: lastSupabaseOrdersRef.current,
              firestoreOrders: firestoreFallbackOrdersRef.current,
              pendingLocalOrders: pendingLocal,
              deletedOrderIds: tombstones,
            }),
            refreshRoleScope,
          );
          return mergedList;
        });
        setOrdersCacheStatus('synced');
        setLastSyncError(null);
        setLastSyncedAt(new Date().toISOString());
        return mergedList;
      }
      const sqlErr = getLastSqlClientError();
      setOrdersCacheStatus('sync_failed');
      setLastSyncError(sqlErr?.message || 'Failed to refresh orders from Supabase.');
      return ordersRef.current;
    }
    const tombstones = getDeletedOrderTombstoneIds();
    const liveOrders = filterOrdersForRoleScope(
      filterOutTombstonedOrders(
        rows.map((r) => normalizeOrderDoc(String(r.id || ''), r as unknown as Record<string, unknown>)),
        tombstones,
      ),
      refreshRoleScope,
    );
    lastSupabaseOrdersRef.current = liveOrders;
    let mergedList: OrderRecord[] = liveOrders;
    setOrders((prev) => {
      const pendingLocal = prev.filter(
        (o) =>
          Boolean(o.pendingSync) &&
          !isOrderTombstoned(o, tombstones) &&
          (queuedDocKeysRef.current.has(`orders:${o.id}`) || inFlightOrderWritesRef.current.has(o.id)),
      );
      mergedList = filterOrdersForRoleScope(
        mergeUnifiedOrderLists({
          supabaseOrders: liveOrders,
          firestoreOrders: firestoreFallbackOrdersRef.current,
          pendingLocalOrders: pendingLocal,
          deletedOrderIds: tombstones,
        }),
        refreshRoleScope,
      );
      return mergedList;
    });
    setOrdersCacheStatus('synced');
    setLastSyncError(null);
    setLastSyncedAt(new Date().toISOString());
    return mergedList;
  }, [isOnline, canSyncCloud, waiterProfile?.status, waiterProfile?.name, currentAuthRecord?.name, assignedRoles, isAuthorizedAdmin, isCounterStaff]);

  const transitionOrderStage = useCallback(
    async (
      order: OrderRecord,
      targetStage: CounterTargetStage,
    ): Promise<{
      ok: boolean;
      alreadyHandled?: boolean;
      notFound?: boolean;
      offlineQueued?: boolean;
      docId?: string;
      toStatus?: OrderRecord['status'];
      orderRevision?: number;
      message?: string;
    }> => {
      const primaryDocId = resolveOrderDocId(order);
      if (!primaryDocId) {
        return {ok: false, message: 'Cannot update order: missing order document ID.'};
      }
      const nowIso = new Date().toISOString();
      const actor = user?.email || adminProfile?.email || 'counter';

      // Offline-safe path: validate transition locally and queue into durable offline outbox
      if (!isOnline || !canSyncCloud) {
        const check = validateOrderStatusTransition(order, targetStage);
        if (!check.allowed) {
          return {
            ok: false,
            alreadyHandled: check.alreadyAtOrBeyondTarget,
            docId: primaryDocId,
            message: check.reason,
          };
        }
        const built = buildOrderStageTransitionPatch({
          liveOrder: order,
          targetStage,
          actor,
          nowIso,
          prepTargetMinutes: settings.prepTargetMinutes,
        });
        await safeUpdateDoc('orders', primaryDocId, built.orderPatch);
        if (targetStage === 'COMPLETED' && order.orderType === 'dine_in' && order.tableId) {
          await safeUpdateDoc('tables', order.tableId, {
            status: 'free',
            guestCount: 0,
            activeOrderId: '',
            serverName: '',
            updatedAt: nowIso,
          });
        }
        await safeSetDoc(`orders/${primaryDocId}/events`, built.deterministicEventId.slice(0, 120), {
          action:
            targetStage === 'CONFIRMED'
              ? 'counter_order_accepted'
              : targetStage === 'SENT_TO_KITCHEN'
                ? 'counter_sent_to_kitchen'
                : targetStage === 'PREPARING'
                  ? 'counter_order_preparing'
                  : targetStage === 'READY'
                    ? 'counter_order_ready'
                    : targetStage === 'DISPATCHED'
                      ? 'counter_order_dispatched'
                      : 'counter_order_completed',
          fromStatus: order.status,
          toStatus: built.nextLegacyStatus,
          note: `Queued offline transition to ${targetStage} by ${actor}`,
          actorEmail: actor,
          createdAt: nowIso,
        });
        return {
          ok: true,
          offlineQueued: true,
          docId: primaryDocId,
          message: `#${order.orderNumber} marked ${targetStage} offline (queued for sync).`,
        };
      }

      // Online path: ensure any in-flight creation or queued offline create for this order finishes FIRST
      const inFlightCreate = inFlightOrderWritesRef.current.get(primaryDocId);
      if (inFlightCreate) {
        await inFlightCreate.catch(() => {});
      }
      if (order.pendingSync || queuedDocKeysRef.current.has(`orders:${primaryDocId}`)) {
        await flushSyncQueue();
      }

      // Pre-flight granular RBAC check so staff receive an immediate, specific diagnostic message
      if (!isOwner && currentAuthRecord) {
        const needsAccept = isIncomingNewOrderStatus(order.status) && (targetStage === 'CONFIRMED' || targetStage === 'SENT_TO_KITCHEN' || targetStage === 'PREPARING');
        if (needsAccept && !hasStaffPermission(currentAuthRecord, 'acceptOrders', false, user?.uid)) {
          return {
            ok: false,
            docId: primaryDocId,
            message: `Permission denied: "${actor}" does not have the "Accept Orders" permission enabled. Ask Admin to enable Accept Orders in Staff Access Control.`,
          };
        }
        const canKitchenStage =
          (targetStage === 'PREPARING' || targetStage === 'READY') &&
          hasStaffPermission(currentAuthRecord, 'kitchenAccess', false, user?.uid);
        if (!needsAccept && !hasStaffPermission(currentAuthRecord, 'updateOrderStatus', false, user?.uid) && !canKitchenStage) {
          return {
            ok: false,
            docId: primaryDocId,
            message: `Permission denied: "${actor}" does not have the "Update Order Status" permission enabled. Ask Admin to enable it in Staff Access Control.`,
          };
        }
      }

      // Verify live order in Supabase (or backfill/use Firestore when order hasn't landed in Supabase yet)
      let liveOrder = await sqlGetOrder(primaryDocId);
      let sqlReadBlockedByProxy = false;
      if (!liveOrder) {
        const sqlErr = getLastSqlClientError();
        if (sqlErr?.status === 404 && !sqlErr.isProxyHtml) {
          try {
            const fsSnap = await getDoc(doc(db, 'orders', primaryDocId));
            if (fsSnap.exists()) {
              const fsData = fsSnap.data() as Record<string, unknown>;
              if (!fsData.deletedAt) {
                liveOrder = normalizeOrderDoc(fsSnap.id, fsData);
              }
            }
          } catch {
            // ignore
          }
          if (!liveOrder) {
            liveOrder =
              ordersRef.current.find(
                (o) =>
                  (o.id === primaryDocId || o.firestoreDocId === primaryDocId) && !o.deletedAt,
              ) || null;
          }
          if (!liveOrder) {
            applyOptimisticMutation('orders', primaryDocId, 'delete');
            void refreshOrdersNow();
            return {
              ok: false,
              notFound: true,
              docId: primaryDocId,
              message: `Order #${order.orderNumber} no longer exists. The order list has been refreshed.`,
            };
          }
        } else if (isSqlClientTransientFailure(sqlErr)) {
          sqlReadBlockedByProxy = true;
          try {
            const fsSnap = await getDoc(doc(db, 'orders', primaryDocId));
            if (fsSnap.exists()) {
              liveOrder = normalizeOrderDoc(fsSnap.id, fsSnap.data() as Record<string, unknown>);
            }
          } catch {
            // ignore
          }
          if (!liveOrder) {
            liveOrder =
              ordersRef.current.find((o) => o.id === primaryDocId || o.firestoreDocId === primaryDocId) ||
              order;
          }
        } else {
          return {
            ok: false,
            docId: primaryDocId,
            message: sqlErr?.message || `Unable to verify order #${order.orderNumber} in Supabase. Please retry.`,
          };
        }
      }

      const verifiedDocId = resolveOrderDocId(liveOrder) || primaryDocId;
      const check = validateOrderStatusTransition(liveOrder, targetStage);
      if (!check.allowed) {
        return {
          ok: false,
          alreadyHandled: check.alreadyAtOrBeyondTarget,
          docId: verifiedDocId,
          message: check.reason,
        };
      }

      const built = buildOrderStageTransitionPatch({
        liveOrder,
        targetStage,
        actor,
        nowIso,
        prepTargetMinutes: settings.prepTargetMinutes,
      });

      let stageQueuedForSql = false;
      const writePromise = (async () => {
        const patchPayload = {
          ...stripUndefined(built.orderPatch),
          status: built.nextLegacyStatus,
        };
        let ok = sqlReadBlockedByProxy ? false : await sqlPatchOrder(verifiedDocId, patchPayload);
        if (!ok && getLastSqlClientError()?.status === 404) {
          ok = await sqlUpsertOrder(
            verifiedDocId,
            stripUndefined({...liveOrder, ...patchPayload, id: verifiedDocId}),
          );
        }
        if (!ok) {
          const sqlErr = getLastSqlClientError();
          if (sqlReadBlockedByProxy || isSqlClientTransientFailure(sqlErr)) {
            stageQueuedForSql = true;
            await mirrorOrderAndTrackingToFirestore(
              verifiedDocId,
              {...liveOrder, ...patchPayload},
              'update',
            );
            queuedDocKeysRef.current.add(`orders:${verifiedDocId}`);
            await enqueueOfflineOp({
              id: makeQueueOpId('orders', verifiedDocId, `_${targetStage}`),
              idempotencyKey: `orders:${verifiedDocId}:${targetStage}:${Date.now()}`,
              collectionName: 'orders',
              docId: verifiedDocId,
              action: 'update',
              payload: patchPayload,
              createdAt: nowIso,
            }).then(() => refreshPendingCount());
            return;
          }
          throw new Error(sqlErr?.message || `Failed to persist ${targetStage} stage for #${order.orderNumber} in Supabase.`);
        }
      })();

      inFlightOrderWritesRef.current.set(primaryDocId, writePromise);
      if (verifiedDocId !== primaryDocId) {
        inFlightOrderWritesRef.current.set(verifiedDocId, writePromise);
      }

      try {
        await writePromise;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to update order status in Supabase.';
        return {
          ok: false,
          docId: verifiedDocId,
          message: msg,
        };
      } finally {
        if (inFlightOrderWritesRef.current.get(primaryDocId) === writePromise) {
          inFlightOrderWritesRef.current.delete(primaryDocId);
        }
        if (inFlightOrderWritesRef.current.get(verifiedDocId) === writePromise) {
          inFlightOrderWritesRef.current.delete(verifiedDocId);
        }
      }

      // Apply immediate optimistic state update so Counter/Admin UI reflects the committed stage instantly
      applyOptimisticMutation('orders', verifiedDocId, 'update', {
        ...built.orderPatch,
        status: built.nextLegacyStatus,
        pendingSync: stageQueuedForSql && !firestoreOrdersActiveRef.current,
      });
      if (verifiedDocId !== primaryDocId) {
        applyOptimisticMutation('orders', primaryDocId, 'delete');
      }
      if (targetStage === 'COMPLETED' && liveOrder.orderType === 'dine_in' && liveOrder.tableId) {
        applyOptimisticMutation('tables', liveOrder.tableId, 'update', {
          status: 'free',
          guestCount: 0,
          activeOrderId: '',
          occupiedSince: '',
          serverName: '',
          updatedAt: nowIso,
        });
        void updateDoc(doc(db, 'tables', liveOrder.tableId), {
          status: 'free',
          guestCount: 0,
          activeOrderId: '',
          occupiedSince: '',
          serverName: '',
          updatedAt: nowIso,
        }).catch(() => {});
      }
      // Best-effort Firestore mirror for legacy listeners if doc exists
      void mirrorOrderAndTrackingToFirestore(
        verifiedDocId,
        {...liveOrder, ...built.orderPatch, status: built.nextLegacyStatus},
        'update',
      );

      // Public tracking is served directly from Supabase (no Firestore publicOrderTracking write)

      if (user && isOnline && built.nextLegacyStatus !== 'pending') {
        void user
          .getIdToken()
          .then((idToken) => {
            void fetch(apiUrl('/api/push/ack-order'), {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${idToken}`,
              },
              body: JSON.stringify({orderId: verifiedDocId, status: built.nextLegacyStatus}),
            }).catch(() => {});

            const custUpdate = buildCustomerOrderUpdateNotification(
              {
                id: verifiedDocId,
                orderNumber: liveOrder.orderNumber,
                orderType: liveOrder.orderType,
                status: liveOrder.status,
                riderId: liveOrder.riderId,
                riderName: liveOrder.riderName,
                riderPhone: liveOrder.riderPhone,
              },
              {
                id: verifiedDocId,
                orderNumber: liveOrder.orderNumber,
                orderType: liveOrder.orderType,
                status: built.nextLegacyStatus,
                riderId: liveOrder.riderId,
                riderName: liveOrder.riderName,
                riderPhone: liveOrder.riderPhone,
              },
            );
            if (custUpdate && liveOrder.customerUid) {
              void triggerCustomerOrderUpdatePush({
                eventId: custUpdate.eventId,
                orderId: verifiedDocId,
                orderNumber: liveOrder.orderNumber,
                customerUid: liveOrder.customerUid || null,
                statusLabel: custUpdate.statusKey,
                title: custUpdate.title,
                body: custUpdate.body,
                riderName: custUpdate.riderName,
                riderPhone: custUpdate.riderPhone,
                idToken,
              });
            }
          })
          .catch(() => {});
      }

      const eventAction =
        targetStage === 'CONFIRMED'
          ? 'counter_order_accepted'
          : targetStage === 'SENT_TO_KITCHEN'
            ? 'counter_sent_to_kitchen'
            : targetStage === 'PREPARING'
              ? 'counter_order_preparing'
              : targetStage === 'READY'
                ? 'counter_order_ready'
                : targetStage === 'DISPATCHED'
                  ? 'counter_order_dispatched'
                  : 'counter_order_completed';
      const eventNote =
        targetStage === 'CONFIRMED'
          ? `Accepted & confirmed at Counter by ${actor}`
          : targetStage === 'SENT_TO_KITCHEN'
            ? `Sent to Kitchen (KOT) at Counter by ${actor}`
            : targetStage === 'PREPARING'
              ? `Marked PREPARING at Counter by ${actor}`
              : targetStage === 'READY'
                ? liveOrder.orderType === 'delivery'
                  ? 'Marked READY for Rider Dispatch by Counter'
                  : `Marked READY for Pickup/Service (${liveOrder.tableLabel || liveOrder.orderType}) by Counter`
                : targetStage === 'DISPATCHED'
                  ? `Moved to DISPATCH at Counter by ${actor}`
                  : `Completed & settled at Counter (${liveOrder.paymentMethod})${liveOrder.tableLabel ? ` · ${liveOrder.tableLabel} freed` : ''}`;

      void safeSetDoc(`orders/${verifiedDocId}/events`, built.deterministicEventId.slice(0, 120), {
        action: eventAction,
        fromStatus: liveOrder.status,
        toStatus: built.nextLegacyStatus,
        note: eventNote,
        actorEmail: actor,
        createdAt: nowIso,
      });

      if (targetStage === 'READY') {
        const notifId = built.deterministicNotificationId.slice(0, 120);
        const notifDoc: NotificationLog = {
          id: notifId,
          type: 'order_ready',
          channel: 'system',
          orderId: verifiedDocId,
          targetAudience: liveOrder.orderType === 'delivery' ? 'admin' : 'all',
          title: `Order #${liveOrder.orderNumber} Ready`,
          message:
            liveOrder.orderType === 'delivery'
              ? `Delivery order #${liveOrder.orderNumber} (${liveOrder.customerName || 'Customer'}) is READY for rider dispatch.`
              : `${liveOrder.tableLabel || 'Takeaway'} order #${liveOrder.orderNumber} is READY for pickup/service.`,
          status: 'sent',
          idempotencyKey: notifId,
          deliveryMode: 'realtime_fallback',
          read: false,
          createdAt: nowIso,
        };
        void safeSetDoc('notifications', notifId, notifDoc as unknown as Record<string, unknown>);
      }

      setLastSyncedAt(nowIso);
      return {
        ok: true,
        docId: verifiedDocId,
        toStatus: built.nextLegacyStatus,
        orderRevision: built.nextRevision,
        message:
          targetStage === 'CONFIRMED'
            ? `#${liveOrder.orderNumber} accepted & confirmed.`
            : targetStage === 'SENT_TO_KITCHEN'
              ? `#${liveOrder.orderNumber} sent to Kitchen.`
              : targetStage === 'PREPARING'
                ? `#${liveOrder.orderNumber} moved to PREPARING.`
                : targetStage === 'READY'
                  ? `#${liveOrder.orderNumber} marked READY${liveOrder.orderType === 'delivery' ? ' for dispatch' : ' for pickup/service'}.`
                  : targetStage === 'DISPATCHED'
                    ? `#${liveOrder.orderNumber} moved to DISPATCH.`
                    : `#${liveOrder.orderNumber} moved to COMPLETED${liveOrder.tableLabel ? ` & ${liveOrder.tableLabel} freed` : ''}.`,
      };
    },
    [
      user,
      isOwner,
      currentAuthRecord,
      adminProfile,
      isOnline,
      canSyncCloud,
      settings.prepTargetMinutes,
      safeUpdateDoc,
      safeSetDoc,
      flushSyncQueue,
      applyOptimisticMutation,
      refreshOrdersNow,
    ],
  );

  const collectOrderPayment = useCallback(
    async (params: {
      order: OrderRecord;
      payments: PaymentRowInput[];
      moveRemainingToKhata?: boolean;
      customerId?: string;
      customerName?: string;
      customerPhone?: string;
      adminOverridePin?: string;
      note?: string;
      completeOrderAfter?: boolean;
      tableId?: string;
      discountPkr?: number;
    }): Promise<{
      ok: boolean;
      message: string;
      updatedOrder?: OrderRecord;
      offlineQueued?: boolean;
    }> => {
      const orderDocId = resolveOrderDocId(params.order);
      if (!orderDocId) {
        return {ok: false, message: 'Missing order document ID.'};
      }
      const nowIso = new Date().toISOString();
      const actor = user?.email || adminProfile?.email || 'counter';
      const actorRole = adminProfile?.role || (isOwner ? 'owner' : 'counter');
      const deviceId = getOrCreateDeviceId();
      const targetTableId = (params.tableId || params.order.tableId || '').trim();
      const hasCustomDiscount = typeof params.discountPkr === 'number' && Number.isFinite(params.discountPkr);
      const cleanDiscountPkr = hasCustomDiscount ? Math.max(0, Math.round(params.discountPkr!)) : undefined;
      const effectiveInputOrder: OrderRecord =
        cleanDiscountPkr !== undefined
          ? {
              ...params.order,
              discountPkr: cleanDiscountPkr,
              totalPkr: Math.max(
                0,
                (params.order.subtotalPkr || 0) -
                  cleanDiscountPkr +
                  (params.order.taxPkr || 0) +
                  (params.order.deliveryFeePkr || 0) +
                  (params.order.extraChargesPkr || 0),
              ),
            }
          : params.order;

      const preSummary = computeOrderPaymentSummary(effectiveInputOrder);
      const validPayments = (params.payments || []).filter((p) => Number(p.amountPkr) > 0);
      const isAlreadySettledCompletion =
        Boolean(params.completeOrderAfter) &&
        (preSummary.remainingBalancePkr <= 0 || params.order.status === 'completed');
      if (validPayments.length > 0) {
        const val = validatePaymentEntries({order: effectiveInputOrder, payments: validPayments});
        if (!val.valid) {
          return {ok: false, message: val.error || 'Invalid payment entry.'};
        }
      } else if (!params.moveRemainingToKhata && !isAlreadySettledCompletion) {
        return {ok: false, message: 'Enter at least one payment amount or move balance to Khata.'};
      }

      const collectingNowPkr = validPayments.reduce((s, p) => s + Math.round(Number(p.amountPkr) || 0), 0);
      const remainingAfterCashPkr = Math.max(0, preSummary.remainingBalancePkr - collectingNowPkr);

      const newEntries: PaymentLedgerEntry[] = validPayments.map((row, idx) =>
        buildPaymentLedgerEntry({
          orderId: orderDocId,
          method: row.method,
          amountPkr: row.amountPkr,
          receivedBy: actor,
          deviceId,
          customerId: params.customerId,
          transactionId: row.transactionId,
          note: row.note || params.note,
          idempotencyKey: `pay_${orderDocId}_${Date.now()}_${idx}`,
          createdAt: nowIso,
        }),
      );

      let khataTx: KhataTransaction | undefined;
      let targetCustomerDocId: string | undefined;
      let customerCreateSeed: Record<string, unknown> | undefined;

      if (params.moveRemainingToKhata) {
        if (remainingAfterCashPkr <= 0) {
          return {ok: false, message: 'No remaining balance left to move to Khata.'};
        }
        const rawPhone = (params.customerPhone || params.order.customerPhone || '').trim();
        const rawName = (params.customerName || params.order.customerName || '').trim();
        const normPhone = rawPhone ? normalizePkPhone(rawPhone) : '';
        const matchedCustomer =
          (params.customerId && customers.find((c) => c.id === params.customerId)) ||
          (normPhone.length >= 7
            ? customers.find((c) => normalizePkPhone(c.phone || '') === normPhone)
            : undefined);

        const isIdentified = Boolean(matchedCustomer || (rawName && normPhone.length >= 7));
        const limitCheck = evaluateCustomerCreditLimit({
          creditLimitPkr: matchedCustomer?.creditLimitPkr || 0,
          currentBalancePkr: matchedCustomer?.khataBalancePkr || 0,
          requestedCreditPkr: remainingAfterCashPkr,
          isIdentifiedCustomer: isIdentified,
          isSuspended: matchedCustomer?.creditStatus === 'suspended',
        });

        const expectedPin = (settings.deletePinCode || '').trim();
        const pinProvided = (params.adminOverridePin || '').trim();
        const overrideAuthorized =
          isAuthorizedAdmin && (!expectedPin || pinProvided === expectedPin);

        if (limitCheck.requiresAdminOverride && !overrideAuthorized) {
          return {
            ok: false,
            message:
              limitCheck.reason ||
              'Customer credit limit exceeded or customer unidentified. Verified Super Admin authorization is required.',
          };
        }

        targetCustomerDocId =
          matchedCustomer?.id || (normPhone.length >= 7 ? `cust_${normPhone}` : `cust_anon_${Date.now()}`);
        const custSnapshot: Pick<CustomerRecord, 'id' | 'name' | 'phone' | 'khataBalancePkr'> = {
          id: targetCustomerDocId,
          name: matchedCustomer?.name || rawName || 'Walk-in Credit Guest',
          phone: matchedCustomer?.phone || rawPhone || 'Unidentified',
          khataBalancePkr: matchedCustomer?.khataBalancePkr || 0,
        };

        if (!matchedCustomer) {
          customerCreateSeed = {
            id: targetCustomerDocId,
            phone: custSnapshot.phone,
            name: custSnapshot.name,
            source: 'pos',
            totalOrders: 1,
            creditLimitPkr: 0,
            khataBalancePkr: 0,
            totalCreditGivenPkr: 0,
            totalRepaidPkr: 0,
            creditStatus: 'good',
            lastOrderAt: nowIso,
            updatedAt: nowIso,
          };
        }

        khataTx = buildKhataTransactionRecord({
          idempotencyKey: `khata_${orderDocId}_${targetCustomerDocId}_${Date.now()}`,
          customer: custSnapshot,
          type: 'credit_charge',
          amountPkr: remainingAfterCashPkr,
          orderId: orderDocId,
          orderNumber: params.order.orderNumber,
          paymentMethod: 'Khata Credit',
          referenceNote:
            params.note?.trim() ||
            `Unpaid order balance for #${params.order.orderNumber}`,
          approvedByAdmin: limitCheck.requiresAdminOverride && overrideAuthorized ? `${actor} (Admin Override)` : undefined,
          adminOverrideUsed: Boolean(limitCheck.requiresAdminOverride && overrideAuthorized),
          createdBy: actor,
          createdByRole: actorRole,
          deviceId,
          createdAt: nowIso,
        });
      }

      const existingLedger = Array.isArray(params.order.paymentLedger) ? params.order.paymentLedger : [];
      const optimisticLedger = [...existingLedger, ...newEntries];
      const optimisticCreditTotal = (params.order.creditTransferredPkr || 0) + (khataTx ? khataTx.amountPkr : 0);
      const optimisticSummary = computeOrderPaymentSummary({
        ...params.order,
        creditTransferredPkr: optimisticCreditTotal,
        paymentLedger: optimisticLedger,
      });
      const optimisticMethod =
        optimisticSummary.methodBreakdown.length > 1
          ? 'Split'
          : optimisticSummary.methodBreakdown[0]?.method || params.order.paymentMethod;
      const shouldComplete =
        Boolean(params.completeOrderAfter) &&
        params.order.status !== 'completed' &&
        params.order.status !== 'cancelled' &&
        params.order.orderType !== 'delivery';

      const optimisticOrder: OrderRecord = {
        ...params.order,
        id: orderDocId,
        firestoreDocId: orderDocId,
        paidPkr: optimisticSummary.totalValidPaidPkr,
        remainingBalancePkr: optimisticSummary.remainingBalancePkr,
        creditTransferredPkr: optimisticCreditTotal,
        paymentMethod: optimisticMethod,
        paymentStatus: optimisticSummary.legacyPaymentStatus,
        paymentStateNormalized: optimisticSummary.paymentStatusNormalized,
        paymentState:
          optimisticSummary.paymentStatusNormalized === 'PAID'
            ? 'PAID_COMPLETE'
            : params.order.paymentState || 'UNPAID',
        paymentLedger: optimisticLedger,
        khataTransactionIds: khataTx
          ? [...(params.order.khataTransactionIds || []), khataTx.id]
          : params.order.khataTransactionIds,
        updatedBy: actor,
        updatedAt: nowIso,
        ...(shouldComplete
          ? {
              status: 'completed',
              operationalState: 'COMPLETED',
              completedAt: params.order.completedAt || nowIso,
              completedBy: actor,
            }
          : {}),
      };

      // Guard settled order + freed table so mid-flight snapshots can never flip the table back to occupied/red
      if (Boolean(params.completeOrderAfter)) {
        const guardUntil = Date.now() + 45_000;
        settledOrderGuardsRef.current.set(orderDocId, guardUntil);
        if (params.order.id) settledOrderGuardsRef.current.set(params.order.id, guardUntil);
        if (params.order.firestoreDocId) settledOrderGuardsRef.current.set(params.order.firestoreDocId, guardUntil);
        if (targetTableId) {
          const orderIds = new Set<string>([orderDocId]);
          if (params.order.id) orderIds.add(params.order.id);
          if (params.order.firestoreDocId) orderIds.add(params.order.firestoreDocId);
          freedTableGuardsRef.current.set(targetTableId, {orderIds, expiresAt: guardUntil});
        }
      }

      // Optimistic local state update (pendingSync=true until cloud transaction commits)
      applyOptimisticMutation('orders', orderDocId, 'update', {
        ...optimisticOrder,
        ...(cleanDiscountPkr !== undefined
          ? {discountPkr: cleanDiscountPkr, totalPkr: effectiveInputOrder.totalPkr}
          : {}),
        pendingSync: true,
      });
      if (Boolean(params.completeOrderAfter) && targetTableId) {
        applyOptimisticMutation('tables', targetTableId, 'update', {
          status: 'free',
          guestCount: 0,
          activeOrderId: '',
          occupiedSince: '',
          serverName: '',
          updatedAt: nowIso,
        });
      }
      if (khataTx && targetCustomerDocId) {
        applyOptimisticMutation('khataTransactions', khataTx.id, 'set', khataTx as unknown as Record<string, unknown>);
        const existingCust = customers.find((c) => c.id === targetCustomerDocId);
        applyOptimisticMutation(
          'customers',
          targetCustomerDocId,
          existingCust ? 'update' : 'set',
          {
            ...(customerCreateSeed || {}),
            khataBalancePkr: khataTx.balanceAfterPkr,
            totalCreditGivenPkr: (existingCust?.totalCreditGivenPkr || 0) + khataTx.amountPkr,
            lastKhataAt: nowIso,
            updatedAt: nowIso,
          },
        );
      }

      const offlinePayload = {
        orderDocId,
        newEntries,
        khataTx,
        customerDocId: targetCustomerDocId,
        customerCreateSeed,
        completeOrderAfter: shouldComplete,
        tableId: targetTableId || undefined,
        discountPkr: cleanDiscountPkr,
        actor,
        nowIso,
      };

      if (!isOnline || !canSyncCloud) {
        queuedDocKeysRef.current.add(`orders:${orderDocId}`);
        await enqueueOfflineOp({
          id: makeQueueOpId('orders', orderDocId, '_pay'),
          idempotencyKey: `paycollect:${orderDocId}:${Date.now()}`,
          collectionName: 'orders',
          docId: orderDocId,
          action: 'payment_collect',
          payload: offlinePayload as unknown as Record<string, unknown>,
          createdAt: nowIso,
        });
        await refreshPendingCount();
        return {
          ok: true,
          offlineQueued: true,
          updatedOrder: optimisticOrder,
          message: `Payment recorded offline for #${params.order.orderNumber} (queued for sync).`,
        };
      }

      try {
        const inFlight = inFlightOrderWritesRef.current.get(orderDocId);
        if (inFlight) await inFlight.catch(() => {});
        if (params.order.pendingSync || queuedDocKeysRef.current.has(`orders:${orderDocId}`)) {
          await flushSyncQueue();
        }

        let rawLiveOrder = await sqlGetOrder(orderDocId);
        let sqlPayBlockedByProxy = false;
        if (!rawLiveOrder) {
          const sqlErr = getLastSqlClientError();
          if (sqlErr?.status === 404 && !sqlErr.isProxyHtml) {
            applyOptimisticMutation('orders', orderDocId, 'delete');
            if (Boolean(params.completeOrderAfter) && targetTableId) {
              await safeUpdateDoc('tables', targetTableId, {
                status: 'free',
                guestCount: 0,
                activeOrderId: '',
                occupiedSince: '',
                serverName: '',
                updatedAt: nowIso,
              });
              return {
                ok: true,
                updatedOrder: optimisticOrder,
                message: `Order #${params.order.orderNumber} was already closed; table has been cleared.`,
              };
            }
            return {
              ok: false,
              message: `Order #${params.order.orderNumber} no longer exists in Supabase.`,
            };
          }
          if (isSqlClientTransientFailure(sqlErr)) {
            sqlPayBlockedByProxy = true;
            try {
              const fsSnap = await getDoc(doc(db, 'orders', orderDocId));
              if (fsSnap.exists()) {
                rawLiveOrder = normalizeOrderDoc(fsSnap.id, fsSnap.data() as Record<string, unknown>);
              }
            } catch {
              // ignore
            }
            if (!rawLiveOrder) {
              rawLiveOrder =
                ordersRef.current.find((o) => o.id === orderDocId || o.firestoreDocId === orderDocId) ||
                params.order;
            }
          } else {
            throw new Error(sqlErr?.message || `Unable to reach Supabase to settle #${params.order.orderNumber}.`);
          }
        }

        const resolvedDocId = resolveOrderDocId(rawLiveOrder) || orderDocId;
        const liveOrder: OrderRecord =
          cleanDiscountPkr !== undefined
            ? {
                ...rawLiveOrder,
                discountPkr: cleanDiscountPkr,
                totalPkr: Math.max(
                  0,
                  (rawLiveOrder.subtotalPkr || 0) -
                    cleanDiscountPkr +
                    (rawLiveOrder.taxPkr || 0) +
                    (rawLiveOrder.deliveryFeePkr || 0) +
                    (rawLiveOrder.extraChargesPkr || 0),
                ),
              }
            : rawLiveOrder;
        const liveLedger = Array.isArray(liveOrder.paymentLedger) ? liveOrder.paymentLedger : [];
        const existingKeys = new Set(liveLedger.map((e) => e.idempotencyKey || e.id));
        const dedupedNew = newEntries.filter((e) => !existingKeys.has(e.idempotencyKey || e.id));
        const mergedLedger = [...liveLedger, ...dedupedNew];
        const existingKhataIds = Array.isArray(liveOrder.khataTransactionIds)
          ? liveOrder.khataTransactionIds
          : [];

        const addedCredit =
          khataTx && !existingKhataIds.includes(khataTx.id) ? khataTx.amountPkr : 0;
        const nextCreditTotal = (liveOrder.creditTransferredPkr || 0) + addedCredit;
        const summary = computeOrderPaymentSummary({
          ...liveOrder,
          creditTransferredPkr: nextCreditTotal,
          paymentLedger: mergedLedger,
        });
        const methodDisplay =
          summary.methodBreakdown.length > 1
            ? 'Split'
            : summary.methodBreakdown[0]?.method || liveOrder.paymentMethod;
        const nextPaymentState: OrderRecord['paymentState'] =
          summary.paymentStatusNormalized === 'PAID'
            ? 'PAID_COMPLETE'
            : summary.paymentStatusNormalized === 'REFUNDED'
              ? 'REFUNDED'
              : liveOrder.paymentState || 'UNPAID';

        const patch = stripUndefined({
          ...(cleanDiscountPkr !== undefined
            ? {discountPkr: cleanDiscountPkr, totalPkr: liveOrder.totalPkr}
            : {}),
          paidPkr: summary.totalValidPaidPkr,
          remainingBalancePkr: summary.remainingBalancePkr,
          creditTransferredPkr: nextCreditTotal,
          paymentMethod: methodDisplay,
          paymentStatus: summary.legacyPaymentStatus,
          paymentStateNormalized: summary.paymentStatusNormalized,
          paymentState: nextPaymentState,
          paymentLedger: mergedLedger,
          khataTransactionIds:
            khataTx && !existingKhataIds.includes(khataTx.id)
              ? [...existingKhataIds, khataTx.id]
              : existingKhataIds,
          updatedBy: actor,
          updatedAt: nowIso,
          ...(shouldComplete
            ? {
                status: 'completed',
                operationalState: 'COMPLETED',
                completedAt: liveOrder.completedAt || nowIso,
                completedBy: actor,
              }
            : {}),
        });

        const sqlPatched = sqlPayBlockedByProxy ? false : await sqlPatchOrder(resolvedDocId, patch);
        if (!sqlPatched) {
          const sqlErr = getLastSqlClientError();
          if (sqlPayBlockedByProxy || isSqlClientTransientFailure(sqlErr)) {
            await enqueueOfflineOp({
              id: makeQueueOpId('orders', resolvedDocId, '_pay'),
              idempotencyKey: `orders:${resolvedDocId}:pay:${Date.now()}`,
              collectionName: 'orders',
              docId: resolvedDocId,
              action: 'payment_collect',
              payload: {
                orderDocId: resolvedDocId,
                newEntries: dedupedNew,
                khataTx,
                customerDocId: targetCustomerDocId,
                completeOrderAfter: params.completeOrderAfter,
                tableId: targetTableId,
                discountPkr: cleanDiscountPkr,
                actor,
                nowIso,
              },
              createdAt: nowIso,
            }).then(() => refreshPendingCount());
          } else {
            throw new Error(sqlErr?.message || `Failed to save payment for #${params.order.orderNumber} in Supabase.`);
          }
        }

        const committedOrder: OrderRecord = {
          ...liveOrder,
          ...(patch as Partial<OrderRecord>),
          id: resolvedDocId,
          firestoreDocId: resolvedDocId,
        };

        // Best-effort Firestore mirror for tables, khataTransactions & customers ONLY (orders live strictly in Supabase)
        try {
          await runTransaction(db, async (tx) => {
            let khataSnapExists = false;
            let custSnapData: Record<string, unknown> | null = null;
            const khataRef = khataTx ? doc(db, 'khataTransactions', khataTx.id) : null;
            const custRef = targetCustomerDocId ? doc(db, 'customers', targetCustomerDocId) : null;
            if (khataRef) {
              const kSnap = await tx.get(khataRef);
              khataSnapExists = kSnap.exists();
            }
            if (custRef) {
              const cSnap = await tx.get(custRef);
              custSnapData = cSnap.exists() ? (cSnap.data() as Record<string, unknown>) : null;
            }

            let tableSnapExists = false;
            const txTableId = (params.tableId || liveOrder.tableId || '').trim();
            const shouldFreeTableInTx =
              Boolean(params.completeOrderAfter) &&
              Boolean(txTableId) &&
              (liveOrder.orderType === 'dine_in' || Boolean(params.tableId));
            const tableRef = shouldFreeTableInTx ? doc(db, 'tables', txTableId) : null;
            if (tableRef) {
              const tSnap = await tx.get(tableRef);
              tableSnapExists = tSnap.exists();
            }

            if (tableRef && tableSnapExists) {
              tx.update(tableRef, {
                status: 'free',
                guestCount: 0,
                activeOrderId: '',
                occupiedSince: '',
                serverName: '',
                updatedAt: nowIso,
              });
            }

            if (khataRef && khataTx && !khataSnapExists && custRef) {
              const prevBal = custSnapData ? Math.max(0, Math.round(Number(custSnapData.khataBalancePkr) || 0)) : 0;
              const limitPkr = custSnapData ? Math.max(0, Math.round(Number(custSnapData.creditLimitPkr) || 0)) : 0;
              const prevGiven = custSnapData ? Math.max(0, Math.round(Number(custSnapData.totalCreditGivenPkr) || 0)) : 0;
              const nextBal = prevBal + khataTx.amountPkr;
              const nextStatus: CustomerRecord['creditStatus'] =
                custSnapData?.creditStatus === 'suspended'
                  ? 'suspended'
                  : limitPkr > 0 && nextBal > limitPkr
                    ? 'over_limit'
                    : limitPkr > 0 && nextBal >= limitPkr * 0.8
                      ? 'near_limit'
                      : 'good';
              const txFinal: KhataTransaction = {
                ...khataTx,
                balanceBeforePkr: prevBal,
                balanceAfterPkr: nextBal,
              };
              tx.set(khataRef, stripUndefined(txFinal as unknown as Record<string, unknown>));
              if (custSnapData) {
                tx.update(custRef, {
                  khataBalancePkr: nextBal,
                  totalCreditGivenPkr: prevGiven + khataTx.amountPkr,
                  lastKhataAt: nowIso,
                  creditStatus: nextStatus,
                  updatedAt: nowIso,
                });
              } else if (customerCreateSeed) {
                tx.set(custRef, {
                  ...customerCreateSeed,
                  khataBalancePkr: nextBal,
                  totalCreditGivenPkr: khataTx.amountPkr,
                  lastKhataAt: nowIso,
                  creditStatus: nextStatus,
                  updatedAt: nowIso,
                });
              }
            }

            // Orders & publicOrderTracking are stored exclusively in Supabase
          });
        } catch {
          // Confirmed in Supabase
        }

        if (Boolean(params.completeOrderAfter)) {
          const guardUntil = Date.now() + 45_000;
          settledOrderGuardsRef.current.set(resolvedDocId, guardUntil);
          settledOrderGuardsRef.current.set(orderDocId, guardUntil);
          if (targetTableId) {
            const existingGuard = freedTableGuardsRef.current.get(targetTableId);
            const orderIds = existingGuard ? existingGuard.orderIds : new Set<string>();
            orderIds.add(resolvedDocId);
            orderIds.add(orderDocId);
            freedTableGuardsRef.current.set(targetTableId, {orderIds, expiresAt: guardUntil});
          }
        }
        applyOptimisticMutation('orders', resolvedDocId, 'update', {
          ...committedOrder,
          pendingSync: false,
        });
        if (resolvedDocId !== orderDocId) {
          applyOptimisticMutation('orders', orderDocId, 'delete');
        }
        if (Boolean(params.completeOrderAfter) && targetTableId) {
          applyOptimisticMutation('tables', targetTableId, 'update', {
            status: 'free',
            guestCount: 0,
            activeOrderId: '',
            occupiedSince: '',
            serverName: '',
            updatedAt: nowIso,
          });
        }

        void safeSetDoc(`orders/${resolvedDocId}/events`, `evt_pay_${Date.now()}`, {
          action: khataTx ? 'counter_payment_and_khata' : 'counter_payment_collected',
          note: `Collected Rs ${collectingNowPkr}${khataTx ? ` + Khata Credit Rs ${khataTx.amountPkr}` : ''} · Status: ${committedOrder.paymentStateNormalized || committedOrder.paymentStatus}`,
          actorEmail: actor,
          createdAt: nowIso,
        }).catch(() => {});

        setLastSyncedAt(nowIso);
        return {
          ok: true,
          updatedOrder: committedOrder,
          message: `Payment updated for #${params.order.orderNumber} (Paid Rs ${committedOrder.paidPkr}, Balance Rs ${committedOrder.remainingBalancePkr ?? 0}).`,
        };
      } catch (err) {
        if (isTransientNetworkError(err)) {
          queuedDocKeysRef.current.add(`orders:${orderDocId}`);
          await enqueueOfflineOp({
            id: makeQueueOpId('orders', orderDocId, '_pay'),
            idempotencyKey: `paycollect:${orderDocId}:${Date.now()}`,
            collectionName: 'orders',
            docId: orderDocId,
            action: 'payment_collect',
            payload: offlinePayload as unknown as Record<string, unknown>,
            createdAt: nowIso,
          });
          await refreshPendingCount();
          return {
            ok: true,
            offlineQueued: true,
            updatedOrder: optimisticOrder,
            message: `Network unstable — payment queued offline for #${params.order.orderNumber}.`,
          };
        }
        const msg = err instanceof Error ? err.message : 'Unable to record payment.';
        const lowerMsg = msg.toLowerCase();
        if (
          Boolean(params.completeOrderAfter) &&
          targetTableId &&
          (lowerMsg.includes('no longer exists') ||
            lowerMsg.includes('no document to update') ||
            lowerMsg.includes('not-found'))
        ) {
          applyOptimisticMutation('orders', orderDocId, 'delete');
          await safeUpdateDoc('tables', targetTableId, {
            status: 'free',
            guestCount: 0,
            activeOrderId: '',
            occupiedSince: '',
            serverName: '',
            updatedAt: nowIso,
          });
          return {
            ok: true,
            updatedOrder: optimisticOrder,
            message: `Order #${params.order.orderNumber} was already closed; table has been cleared.`,
          };
        }
        settledOrderGuardsRef.current.delete(orderDocId);
        if (params.order.id) settledOrderGuardsRef.current.delete(params.order.id);
        if (params.order.firestoreDocId) settledOrderGuardsRef.current.delete(params.order.firestoreDocId);
        if (targetTableId) freedTableGuardsRef.current.delete(targetTableId);
        return {ok: false, message: msg};
      }
    },
    [
      user,
      adminProfile,
      isOwner,
      isAuthorizedAdmin,
      customers,
      settings.deletePinCode,
      isOnline,
      canSyncCloud,
      applyOptimisticMutation,
      flushSyncQueue,
      refreshPendingCount,
      safeSetDoc,
      safeUpdateDoc,
    ],
  );

  const reverseOrderPaymentEntry = useCallback(
    async (params: {
      order: OrderRecord;
      entryId: string;
      reason: string;
      adminPin: string;
      isRefund?: boolean;
    }): Promise<{ok: boolean; message: string; updatedOrder?: OrderRecord}> => {
      if (!isAuthorizedAdmin) {
        return {
          ok: false,
          message: 'Only the verified Super Admin may reverse or refund a payment.',
        };
      }
      const expectedPin = (settings.deletePinCode || '').trim();
      if (expectedPin && params.adminPin.trim() !== expectedPin) {
        return {ok: false, message: 'Invalid Owner/Admin confirmation PIN. Payment reversal blocked.'};
      }
      if (!params.reason.trim()) {
        return {ok: false, message: 'Audit reason is required to reverse or refund a payment.'};
      }
      const orderDocId = resolveOrderDocId(params.order);
      const target = (params.order.paymentLedger || []).find((e) => e.id === params.entryId);
      if (!target) {
        return {ok: false, message: 'Payment ledger entry not found.'};
      }
      const nowIso = new Date().toISOString();
      const actor = user?.email || adminProfile?.email || 'admin';
      const reversalEntry = buildReversalLedgerEntry({
        orderId: orderDocId,
        targetEntry: target,
        actor,
        reason: params.reason,
        deviceId: getOrCreateDeviceId(),
        isRefund: params.isRefund,
        createdAt: nowIso,
      });

      const liveOrder = await sqlGetOrder(orderDocId);
      if (!liveOrder) {
        return {
          ok: false,
          message: getLastSqlClientError()?.message || `Order #${params.order.orderNumber} not found in Supabase.`,
        };
      }
      const ledger = Array.isArray(liveOrder.paymentLedger) ? liveOrder.paymentLedger : [];
      if (ledger.some((e) => e.reversalOfId === params.entryId)) {
        return {ok: false, message: 'This payment entry was already reversed.'};
      }
      const mergedLedger = [...ledger, reversalEntry];
      const summary = computeOrderPaymentSummary({...liveOrder, paymentLedger: mergedLedger});
      const patch = stripUndefined({
        paidPkr: summary.totalValidPaidPkr,
        refundedPkr: summary.totalRefundedPkr,
        remainingBalancePkr: summary.remainingBalancePkr,
        paymentStatus: summary.legacyPaymentStatus,
        paymentStateNormalized: summary.paymentStatusNormalized,
        paymentState: summary.paymentStatusNormalized === 'REFUNDED' ? 'REFUNDED' : 'UNPAID',
        paymentLedger: mergedLedger,
        updatedBy: actor,
        updatedAt: nowIso,
      });
      const revOk = await sqlPatchOrder(orderDocId, patch);
      if (!revOk) {
        return {
          ok: false,
          message: getLastSqlClientError()?.message || `Failed to save reversal for #${params.order.orderNumber} in Supabase.`,
        };
      }
      const updatedOrder = {...liveOrder, ...(patch as Partial<OrderRecord>), id: orderDocId} as OrderRecord;
      applyOptimisticMutation('orders', orderDocId, 'update', {...patch, pendingSync: false});

      await safeSetDoc(`orders/${orderDocId}/events`, `evt_rev_${Date.now()}`, {
        action: params.isRefund ? 'payment_refunded' : 'payment_reversed',
        note: `${params.isRefund ? 'Refund' : 'Reversal'} of Rs ${target.amountPkr} (${target.method}): ${params.reason}`,
        actorEmail: actor,
        createdAt: nowIso,
      });

      return {
        ok: true,
        updatedOrder,
        message: `${params.isRefund ? 'Refunded' : 'Reversed'} Rs ${target.amountPkr} on #${params.order.orderNumber}.`,
      };
    },
    [isAuthorizedAdmin, settings.deletePinCode, user, adminProfile, safeSetDoc],
  );

  const recordKhataOperation = useCallback(
    async (params: {
      customerId: string;
      customerName?: string;
      customerPhone?: string;
      type: KhataTransactionType;
      amountPkr: number;
      orderId?: string;
      orderNumber?: string;
      paymentMethod?: string;
      referenceNote?: string;
      adminPin?: string;
    }): Promise<{ok: boolean; message: string; transaction?: KhataTransaction}> => {
      const amt = Math.round(Number(params.amountPkr) || 0);
      if (amt <= 0) {
        return {ok: false, message: 'Enter an amount greater than Rs 0.'};
      }
      const existingCust = customers.find((c) => c.id === params.customerId);
      const custRecord: Pick<CustomerRecord, 'id' | 'name' | 'phone' | 'khataBalancePkr'> = {
        id: params.customerId,
        name: existingCust?.name || params.customerName || 'Customer',
        phone: existingCust?.phone || params.customerPhone || '—',
        khataBalancePkr: existingCust?.khataBalancePkr || 0,
      };
      const expectedPin = (settings.deletePinCode || '').trim();
      const overrideAuthorized =
        isAuthorizedAdmin &&
        (!expectedPin || Boolean(params.adminPin && params.adminPin.trim() === expectedPin));

      let overrideUsed = false;
      if (params.type === 'credit_charge') {
        const evalRes = evaluateCustomerCreditLimit({
          creditLimitPkr: existingCust?.creditLimitPkr || 0,
          currentBalancePkr: existingCust?.khataBalancePkr || 0,
          requestedCreditPkr: amt,
          isIdentifiedCustomer: Boolean(custRecord.name && custRecord.phone && custRecord.phone !== '—'),
          isSuspended: existingCust?.creditStatus === 'suspended',
        });
        if (evalRes.requiresAdminOverride && !overrideAuthorized) {
          return {
            ok: false,
            message: evalRes.reason || 'Verified Super Admin authorization required for credit override.',
          };
        }
        overrideUsed = evalRes.requiresAdminOverride && overrideAuthorized;
      }

      const nowIso = new Date().toISOString();
      const actor = user?.email || adminProfile?.email || 'counter';
      const actorRole = adminProfile?.role || (isOwner ? 'owner' : 'counter');
      const txDoc = buildKhataTransactionRecord({
        idempotencyKey: `ktx_${params.customerId}_${params.type}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        customer: custRecord,
        type: params.type,
        amountPkr: amt,
        orderId: params.orderId,
        orderNumber: params.orderNumber,
        paymentMethod: params.paymentMethod,
        referenceNote: params.referenceNote,
        approvedByAdmin: overrideUsed ? `${actor} (Admin Override)` : undefined,
        adminOverrideUsed: overrideUsed || undefined,
        createdBy: actor,
        createdByRole: actorRole,
        deviceId: getOrCreateDeviceId(),
        createdAt: nowIso,
      });

      const customerCreateSeed = !existingCust
        ? {
            id: params.customerId,
            phone: custRecord.phone,
            name: custRecord.name,
            source: 'pos',
            totalOrders: 0,
            creditLimitPkr: 0,
            khataBalancePkr: 0,
            totalCreditGivenPkr: 0,
            totalRepaidPkr: 0,
            creditStatus: 'good',
            updatedAt: nowIso,
          }
        : undefined;

      applyOptimisticMutation('khataTransactions', txDoc.id, 'set', txDoc as unknown as Record<string, unknown>);
      applyOptimisticMutation('customers', params.customerId, existingCust ? 'update' : 'set', {
        ...(customerCreateSeed || {}),
        khataBalancePkr: txDoc.balanceAfterPkr,
        totalCreditGivenPkr:
          (existingCust?.totalCreditGivenPkr || 0) + (params.type === 'credit_charge' ? amt : 0),
        totalRepaidPkr:
          (existingCust?.totalRepaidPkr || 0) + (params.type === 'repayment' ? amt : 0),
        lastKhataAt: nowIso,
        updatedAt: nowIso,
      });

      if (!isOnline || !canSyncCloud) {
        queuedDocKeysRef.current.add(`khataTransactions:${txDoc.id}`);
        await enqueueOfflineOp({
          id: makeQueueOpId('khataTransactions', txDoc.id),
          idempotencyKey: txDoc.idempotencyKey,
          collectionName: 'khataTransactions',
          docId: txDoc.id,
          action: 'khata_tx',
          payload: {txDoc, customerCreateSeed, nowIso} as unknown as Record<string, unknown>,
          createdAt: nowIso,
        });
        await refreshPendingCount();
        return {
          ok: true,
          transaction: txDoc,
          message: `Khata ${params.type.replace('_', ' ')} saved offline & queued for sync.`,
        };
      }

      const khataRef = doc(db, 'khataTransactions', txDoc.id);
      const custRef = doc(db, 'customers', params.customerId);
      const committed = await runTransaction(db, async (tx) => {
        const kSnap = await tx.get(khataRef);
        if (kSnap.exists()) return txDoc;
        const cSnap = await tx.get(custRef);
        const cData = cSnap.exists() ? (cSnap.data() as Record<string, unknown>) : null;
        const prevBal = cData ? Math.max(0, Math.round(Number(cData.khataBalancePkr) || 0)) : 0;
        const limitPkr = cData ? Math.max(0, Math.round(Number(cData.creditLimitPkr) || 0)) : 0;
        const prevGiven = cData ? Math.max(0, Math.round(Number(cData.totalCreditGivenPkr) || 0)) : 0;
        const prevRepaid = cData ? Math.max(0, Math.round(Number(cData.totalRepaidPkr) || 0)) : 0;
        const nextBal = Math.max(0, prevBal + txDoc.signedDeltaPkr);
        const nextStatus: CustomerRecord['creditStatus'] =
          cData?.creditStatus === 'suspended'
            ? 'suspended'
            : limitPkr > 0 && nextBal > limitPkr
              ? 'over_limit'
              : limitPkr > 0 && nextBal >= limitPkr * 0.8
                ? 'near_limit'
                : 'good';
        const finalTx: KhataTransaction = {
          ...txDoc,
          balanceBeforePkr: prevBal,
          balanceAfterPkr: nextBal,
        };
        tx.set(khataRef, stripUndefined(finalTx as unknown as Record<string, unknown>));
        const givenDelta = params.type === 'credit_charge' ? amt : 0;
        const repaidDelta = params.type === 'repayment' ? amt : 0;
        if (cData) {
          tx.update(custRef, {
            khataBalancePkr: nextBal,
            totalCreditGivenPkr: prevGiven + givenDelta,
            totalRepaidPkr: prevRepaid + repaidDelta,
            lastKhataAt: nowIso,
            creditStatus: nextStatus,
            updatedAt: nowIso,
          });
        } else if (customerCreateSeed) {
          tx.set(custRef, {
            ...customerCreateSeed,
            khataBalancePkr: nextBal,
            totalCreditGivenPkr: givenDelta,
            totalRepaidPkr: repaidDelta,
            lastKhataAt: nowIso,
            creditStatus: nextStatus,
            updatedAt: nowIso,
          });
        }
        return finalTx;
      });

      setLastSyncedAt(nowIso);
      return {
        ok: true,
        transaction: committed,
        message: `Khata updated: New balance Rs ${committed.balanceAfterPkr.toLocaleString()}.`,
      };
    },
    [
      customers,
      settings.deletePinCode,
      user,
      adminProfile,
      isOwner,
      isAuthorizedAdmin,
      isOnline,
      canSyncCloud,
      applyOptimisticMutation,
      refreshPendingCount,
    ],
  );

  const updateCustomerCreditLimit = useCallback(
    async (params: {
      customerId: string;
      creditLimitPkr: number;
      creditStatus?: CustomerRecord['creditStatus'];
    }) => {
      if (!isOwner || !isAuthorizedAdmin) {
        throw new Error('Only the verified Super Admin may update customer credit limits.');
      }
      const existing = customers.find((c) => c.id === params.customerId);
      const limitVal = Math.max(0, Math.round(Number(params.creditLimitPkr) || 0));
      const bal = existing?.khataBalancePkr || 0;
      const computedStatus: CustomerRecord['creditStatus'] =
        params.creditStatus === 'suspended'
          ? 'suspended'
          : limitVal > 0 && bal > limitVal
            ? 'over_limit'
            : limitVal > 0 && bal >= limitVal * 0.8
              ? 'near_limit'
              : 'good';

      await safeUpdateDoc('customers', params.customerId, {
        creditLimitPkr: limitVal,
        creditStatus: computedStatus,
        updatedAt: new Date().toISOString(),
      });
      pushToast('success', `Credit limit updated to Rs ${limitVal.toLocaleString()}.`);
    },
    [isOwner, isAuthorizedAdmin, customers, safeUpdateDoc, pushToast],
  );

  const counterEditOrderItems = useCallback(
    async (params: {
      order: OrderRecord;
      updatedItems: OrderLineItem[];
      reason: string;
      adminPin?: string;
    }): Promise<{ok: boolean; message: string; updatedOrder?: OrderRecord}> => {
      if (!isCounterAuthorized && !isAuthorizedAdmin) {
        return {ok: false, message: 'Only Counter staff or Admin may modify order items.'};
      }
      const cleanReason = (params.reason || '').trim().slice(0, 300);
      if (cleanReason.length < 3) {
        return {ok: false, message: 'Enter an audit reason (at least 3 characters) to modify order items.'};
      }
      if (
        (params.order.status === 'completed' || params.order.status === 'cancelled') &&
        !isAuthorizedAdmin
      ) {
        return {
          ok: false,
          message: `Completed/cancelled orders are read-only for Counter. Admin access required.`,
        };
      }
      if (params.order.status === 'completed' && isAuthorizedAdmin) {
        const expectedPin = (settings.deletePinCode || '').trim();
        if (expectedPin && (!params.adminPin || params.adminPin.trim() !== expectedPin)) {
          return {ok: false, message: 'Admin confirmation PIN required to modify a completed order.'};
        }
      }
      const cleanItems = (params.updatedItems || []).filter((i) => Number(i.quantity) > 0);
      if (cleanItems.length === 0) {
        return {ok: false, message: 'Order must keep at least 1 item. Use Reject or Bump to cancel an order.'};
      }

      const orderDocId = resolveOrderDocId(params.order);
      const nowIso = new Date().toISOString();
      const actor = user?.email || adminProfile?.email || 'counter';
      const subtotalPkr = cleanItems.reduce(
        (sum, i) => sum + (Number(i.lineTotalPkr) || Number(i.unitPricePkr || 0) * Number(i.quantity || 1)),
        0,
      );
      const totalPkr = Math.max(
        0,
        subtotalPkr -
          (params.order.discountPkr || 0) +
          (params.order.taxPkr || 0) +
          (params.order.deliveryFeePkr || 0) +
          (params.order.extraChargesPkr || 0),
      );
      const summary = computeOrderPaymentSummary({
        ...params.order,
        totalPkr,
      });
      const nextRevision = (params.order.orderRevision || 1) + 1;
      const patch = stripUndefined({
        items: cleanItems,
        subtotalPkr,
        totalPkr,
        paidPkr: summary.totalValidPaidPkr,
        remainingBalancePkr: summary.remainingBalancePkr,
        paymentStatus: summary.legacyPaymentStatus,
        paymentStateNormalized: summary.paymentStatusNormalized,
        orderRevision: nextRevision,
        lastEditedAt: nowIso,
        lastEditedBy: actor,
        lastEditReason: cleanReason,
        updatedBy: actor,
        updatedAt: nowIso,
      });

      await safeUpdateDoc('orders', orderDocId, patch);
      await safeSetDoc('publicOrderTracking', orderDocId, {
        id: orderDocId,
        orderNumber: params.order.orderNumber,
        orderType: params.order.orderType,
        status: params.order.status,
        paymentMethod: params.order.paymentMethod,
        paymentStatus: summary.legacyPaymentStatus,
        paidPkr: summary.totalValidPaidPkr,
        remainingBalancePkr: summary.remainingBalancePkr,
        totalPkr,
        updatedAt: nowIso,
      });
      await safeSetDoc(`orders/${orderDocId}/events`, `evt_edit_${Date.now()}`, {
        action: 'counter_order_items_edited',
        note: `Items updated (${params.order.items.length} -> ${cleanItems.length} lines · Total Rs ${params.order.totalPkr} -> Rs ${totalPkr}): ${cleanReason}`,
        actorEmail: actor,
        createdAt: nowIso,
      });

      const updatedOrder: OrderRecord = {
        ...params.order,
        ...(patch as Partial<OrderRecord>),
        id: orderDocId,
        firestoreDocId: orderDocId,
      };
      pushToast('success', `Updated #${params.order.orderNumber} (New total ${totalPkr.toLocaleString()} PKR).`);
      return {ok: true, message: 'Order items updated.', updatedOrder};
    },
    [isCounterAuthorized, isAuthorizedAdmin, settings.deletePinCode, user, adminProfile, safeUpdateDoc, safeSetDoc, pushToast],
  );

  const markDineInOrderServed = useCallback(
    async (order: OrderRecord): Promise<{ok: boolean; message: string}> => {
      const orderDocId = resolveOrderDocId(order);
      if (!orderDocId) return {ok: false, message: 'Missing order ID.'};
      if (order.status === 'completed' || order.status === 'cancelled') {
        return {ok: false, message: 'Completed or cancelled orders cannot be marked served.'};
      }
      const nowIso = new Date().toISOString();
      const actorName = waiterProfile?.name || user?.email || adminProfile?.email || 'waiter';
      const actorEmail = (user?.email || adminProfile?.email || '').toLowerCase();
      const {orderPatch, trackingPatch} = buildMarkServedPatches(
        order,
        orderDocId,
        actorName,
        nowIso,
      );
      await safeUpdateDoc('orders', orderDocId, {
        ...orderPatch,
        updatedBy: actorEmail || actorName,
      });
      await safeSetDoc('publicOrderTracking', orderDocId, trackingPatch).catch(() => {});
      await safeSetDoc(`orders/${orderDocId}/events`, `evt_served_${Date.now()}`, {
        action: 'waiter_marked_served',
        note: `Table served by ${actorName}`,
        actorEmail,
        createdAt: nowIso,
      });
      pushToast('success', `${order.tableLabel || `#${order.orderNumber}`} marked Served.`);
      return {ok: true, message: 'Order marked served.'};
    },
    [waiterProfile, user, adminProfile, safeUpdateDoc, safeSetDoc, pushToast],
  );

  const runLegacyOrdersMigration = useCallback(async () => {
    if (!isOwner || !isAuthorizedAdmin) {
      throw new Error('Only the verified Super Admin may run legacy order migration.');
    }
    const nowIso = new Date().toISOString();
    const actor = user?.email || adminProfile?.email || 'admin';
    const plan = buildLegacyOrderMigrationPlan(orders, riderAssignments, nowIso);
    let updatedCount = 0;
    let flaggedReviewCount = 0;

    if (plan.length > 0 && isOnline && canSyncCloud) {
      for (const item of plan) {
        const patched = await sqlPatchOrder(item.orderId, stripUndefined(item.patch as Record<string, unknown>));
        if (patched) {
          updatedCount += 1;
          if (item.flaggedForAdminReview) flaggedReviewCount += 1;
        }
      }
      // Orders live exclusively in Supabase (no Firestore batch write)
      await safeSetDoc('backupLogs', `legacy_mig_${Date.now()}`, {
        type: 'migration',
        summary: `Legacy orders backfill: ${updatedCount} orders normalized, ${flaggedReviewCount} uncertain COD orders flagged for Admin Review.`,
        affectedCount: updatedCount,
        actorEmail: actor,
        createdAt: nowIso,
      });
    } else if (plan.length > 0) {
      for (const item of plan) {
        await safeUpdateDoc('orders', item.orderId, item.patch as Record<string, unknown>);
        updatedCount += 1;
        if (item.flaggedForAdminReview) flaggedReviewCount += 1;
      }
    }

    pushToast(
      updatedCount > 0 ? 'success' : 'info',
      updatedCount > 0
        ? `Migrated ${updatedCount} legacy orders (${flaggedReviewCount} flagged for Admin Review).`
        : 'All orders already include unified state fields.',
    );

    return {
      scanned: orders.length,
      updatedCount,
      flaggedReviewCount,
    };
  }, [isOwner, isAuthorizedAdmin, user, adminProfile, orders, riderAssignments, isOnline, canSyncCloud, safeSetDoc, safeUpdateDoc, pushToast]);

  const reportDeviceSyncHeartbeat = useCallback(
    async (appRole: DeviceSyncRecord['appRole'], overridePendingCount?: number) => {
      if (!isOnline || !canSyncCloud || !user?.uid) return;
      const deviceId = getOrCreateDeviceId();
      const nowIso = new Date().toISOString();
      // Exact keys permitted by isValidDeviceSync in firestore.rules
      const payload = {
        id: deviceId,
        deviceId,
        appRole,
        userId: user.uid,
        userEmail: (user.email || '').slice(0, 200),
        userName: (waiterProfile?.name || adminProfile?.name || user.displayName || user.email || appRole).slice(0, 120),
        isOnline: true,
        pendingOpsCount:
          typeof overridePendingCount === 'number' ? overridePendingCount : pendingSyncCount,
        lastSyncedAt: lastSyncedAt || nowIso,
        lastSeenAt: nowIso,
        appVersion: '2026.12',
      };
      try {
        await setDoc(doc(db, 'deviceSyncState', deviceId), payload, {merge: true});
      } catch {
        // Heartbeat is best-effort telemetry; never block operations
      }
    },
    [isOnline, canSyncCloud, user, waiterProfile, adminProfile, pendingSyncCount, lastSyncedAt],
  );

  // Live top/mobile notifications & sound alerts for BOTH Admin and Counter (auto-print remains strictly guarded)
  useEffect(() => {
    const canAlertIncoming = isAuthorizedAdmin || isCounterAuthorized;
    if (!authReady || !canAlertIncoming) return;
    if (orders.length === 0) return;
    const allowAutoPrint = !disableAutoPrint && isAuthorizedAdmin;
    const alertPortalMode: 'admin' | 'counter' = isAuthorizedAdmin && !disableAutoPrint ? 'admin' : 'counter';

    const persistAutoPrinted = () => {
      try {
        const arr = Array.from(autoPrintedIdsRef.current).slice(-600);
        localStorage.setItem('dera_autoprinted_orders_v1', JSON.stringify(arr));
      } catch {
        // ignore storage quota
      }
    };

    const getOrderPrintKey = (o: OrderRecord) =>
      o.channel === 'waiter_app' ? `${o.id}:items:${o.items?.length || 0}` : o.id;
    const getAddOnPrintKey = (o: OrderRecord) =>
      o.lastAddOnId ? `addon:${o.id}:${o.lastAddOnId}` : '';

    if (!ordersBootstrappedRef.current) {
      ordersBootstrappedRef.current = true;
      const nowMs = Date.now();
      let changed = false;
      for (const o of orders) {
        const createdMs = toSafeDate(o.updatedAt || o.createdAt)?.getTime() ?? 0;
        const isFreshIncoming =
          isIncomingNewOrderStatus(o.status) &&
          (o.channel === 'customer_web' || o.channel === 'whatsapp' || o.channel === 'waiter_app') &&
          createdMs > 0 &&
          nowMs - createdMs < 2 * 60 * 60 * 1000;
        if (!isFreshIncoming) {
          const key = getOrderPrintKey(o);
          if (!autoPrintedIdsRef.current.has(key)) {
            autoPrintedIdsRef.current.add(key);
            changed = true;
          }
          if (!autoPrintedIdsRef.current.has(o.id)) {
            autoPrintedIdsRef.current.add(o.id);
            changed = true;
          }
        }
        const addOnKey = getAddOnPrintKey(o);
        if (addOnKey) {
          const addOnMs = toSafeDate(o.lastAddOnAt || o.updatedAt)?.getTime() ?? 0;
          const isFreshAddOn = addOnMs > 0 && nowMs - addOnMs < 30 * 60 * 1000;
          if (!isFreshAddOn && !autoPrintedIdsRef.current.has(addOnKey)) {
            autoPrintedIdsRef.current.add(addOnKey);
            changed = true;
          }
        }
      }
      if (changed) persistAutoPrinted();
    }

    const newlyArrived = orders.filter((o) => {
      if (o.status === 'cancelled') return false;
      if (o.channel === 'waiter_app') {
        if (!isIncomingNewOrderStatus(o.status)) return false;
        return !autoPrintedIdsRef.current.has(getOrderPrintKey(o));
      }
      if (o.channel === 'customer_web' || o.channel === 'whatsapp') {
        return !autoPrintedIdsRef.current.has(o.id);
      }
      return false;
    });

    const newlyAddedBatches = orders.filter((o) => {
      if (o.status === 'cancelled') return false;
      if (!o.lastAddOnId || !o.lastAddOnItems || o.lastAddOnItems.length === 0) return false;
      const addOnKey = getAddOnPrintKey(o);
      if (!addOnKey || autoPrintedIdsRef.current.has(addOnKey)) return false;
      // Only auto-alert customer QR / waiter add-ons (admin POS prints immediately on click)
      const isExternalAddOn = o.lastAddOnItems.some(
        (li) => li.source === 'customer_qr' || li.source === 'waiter_app',
      );
      return isExternalAddOn;
    });

    if (newlyArrived.length === 0 && newlyAddedBatches.length === 0) return;

    const shouldAutoPrint = settings.autoPrintWebOrders !== false;

    for (const order of newlyAddedBatches) {
      const addOnKey = getAddOnPrintKey(order);
      if (!addOnKey) continue;
      autoPrintedIdsRef.current.add(addOnKey);
      persistAutoPrinted();
      playAlertSound('new_order');

      const addedSummary = (order.lastAddOnItems || [])
        .map((i) => `${i.quantity}x ${i.name}`)
        .join(', ');
      pushToast(
        'info',
        `ADDED ITEMS · ${order.tableLabel || order.orderNumber}: ${addedSummary}`,
      );
      void showSystemNotification({
        title: `ADDED ITEMS · ${order.tableLabel || `#${order.orderNumber}`}`,
        body: `${addedSummary}\nUpdated Bill: Rs ${order.totalPkr}`,
        tag: `addon-${order.id}-${order.lastAddOnId}`,
        orderId: order.id,
        mode: alertPortalMode,
        url: `./?mode=${alertPortalMode}&orderId=${encodeURIComponent(order.id)}`,
      });
      if (allowAutoPrint && shouldAutoPrint) {
        const serialStatus = getSerialPrinterStatus();
        if (serialStatus.connected || bridgeOnline) {
          void executeDirectPrint(order, 'kitchen_addon');
        }
      }
    }

    for (const order of newlyArrived) {
      const printKey = getOrderPrintKey(order);
      autoPrintedIdsRef.current.add(printKey);
      autoPrintedIdsRef.current.add(order.id);
      persistAutoPrinted();
      playAlertSound('new_order');

      if (order.channel === 'waiter_app') {
        // Guarantee the selected table is immediately marked Occupied with guest count on Admin & Firestore
        if (order.tableId) {
          const existingTable = tables.find((t) => t.id === order.tableId);
          const tableNum =
            existingTable?.number ||
            (order.tableLabel || '').replace(/^Table\s*/i, '').trim() ||
            String(order.tableId || '').replace(/^table_/i, '');
          const numericNum = Number(tableNum);
          const alreadySynced =
            existingTable &&
            existingTable.status === 'occupied' &&
            existingTable.activeOrderId === order.id &&
            existingTable.guestCount === order.guestCount;
          if (!alreadySynced && tableNum) {
            void safeSetDoc('tables', order.tableId, {
              id: order.tableId,
              floorId: existingTable?.floorId || (numericNum > 6 ? 'second_floor' : 'hall'),
              floorName: existingTable?.floorName || (numericNum > 6 ? '2nd Floor' : 'Hall'),
              number: tableNum,
              shape: existingTable?.shape || 'square',
              seats: Math.min(40, Math.max(1, existingTable?.seats || order.guestCount || 4)),
              status: 'occupied',
              activeOrderId: order.id,
              guestCount: order.guestCount || existingTable?.guestCount || 2,
              serverName: order.serverName || existingTable?.serverName || 'Waiter',
              updatedAt: new Date().toISOString(),
            });
          }
        }

        const guestText = order.guestCount ? ` · ${order.guestCount} Guests` : '';
        pushToast(
          'success',
          allowAutoPrint
            ? `Waiter Order #${order.orderNumber} (${order.tableLabel || 'Table'}${guestText}) — Auto-printing receipt!`
            : `New Waiter Order #${order.orderNumber} (${order.tableLabel || 'Table'}${guestText})!`,
        );
        void showSystemNotification({
          title: allowAutoPrint
            ? `Waiter Order #${order.orderNumber} Auto-Printed`
            : `New Waiter Order #${order.orderNumber}`,
          body: `${order.tableLabel || 'Dine-In'}${guestText} · Rs ${order.totalPkr} · Waiter: ${order.serverName || 'Staff'}`,
          tag: `order-${order.id}`,
          orderId: order.id,
          mode: alertPortalMode,
          url: `./?mode=${alertPortalMode}&orderId=${encodeURIComponent(order.id)}`,
        });

        // Automatically print Waiter App receipt only when auto-print is explicitly enabled
        if (allowAutoPrint) {
          void executeDirectPrint(order, 'both');
        }
        continue;
      }

      if (order.channel === 'customer_web' || order.channel === 'whatsapp') {
        setIncomingWebAlerts((prev) =>
          prev.some((x) => x.id === order.id) ? prev : [order, ...prev].slice(0, 6),
        );
      }
      const counterAlert = buildCounterNewOrderNotification(order, alertPortalMode);
      pushToast('info', counterAlert.title);
      void showSystemNotification({
        title: counterAlert.title,
        body: `${counterAlert.body}\nTap to open order`,
        tag: counterAlert.tag,
        orderId: order.id,
        mode: alertPortalMode,
        url: counterAlert.url,
      });
      if (allowAutoPrint && shouldAutoPrint) {
        const serialStatus = getSerialPrinterStatus();
        if (serialStatus.connected || bridgeOnline) {
          void executeDirectPrint(order, 'both');
        }
      }
    }
  }, [
    disableAutoPrint,
    authReady,
    isAuthorizedAdmin,
    isCounterAuthorized,
    orders,
    tables,
    settings.autoPrintWebOrders,
    bridgeOnline,
    playAlertSound,
    pushToast,
    executeDirectPrint,
    safeSetDoc,
  ]);

  // Auto-mark matching dining tables as occupied in Firestore when a Customer QR / Web Dine-In
  // order arrives (works even on static GitHub Pages deployments without a backend server).
  const syncedDineInTableKeysRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    const canOccupyTable = Boolean(
      authReady &&
        isOnline &&
        user?.emailVerified &&
        (isAuthorizedAdmin || isCounterStaff || isWaiterStaff),
    );
    if (!canOccupyTable || tables.length === 0 || orders.length === 0) return;

    const nowIso = new Date().toISOString();
    for (const tbl of tables) {
      const liveOrder = getTableActiveOrder(tbl, orders);
      if (!liveOrder) continue;
      const orderDocId = resolveOrderDocId(liveOrder);
      if (!orderDocId) continue;
      const alreadySynced =
        tbl.status === 'occupied' &&
        (tbl.activeOrderId === orderDocId || tbl.activeOrderId === liveOrder.id);
      if (alreadySynced) continue;

      const syncKey = `${tbl.id}:${orderDocId}`;
      if (syncedDineInTableKeysRef.current.has(syncKey)) continue;
      syncedDineInTableKeysRef.current.add(syncKey);

      void safeUpdateDoc('tables', tbl.id, {
        status: 'occupied',
        activeOrderId: orderDocId,
        guestCount: liveOrder.guestCount || tbl.guestCount || 2,
        occupiedSince: tbl.occupiedSince || liveOrder.createdAt || nowIso,
        updatedAt: nowIso,
      });
    }
  }, [
    authReady,
    isOnline,
    user?.emailVerified,
    isAuthorizedAdmin,
    isCounterStaff,
    isWaiterStaff,
    tables,
    orders,
    safeUpdateDoc,
  ]);

  const seedInitialFloorsAndTables = useCallback(async () => {
    const presetFloors = [
      {id: 'hall', name: 'Hall', sortOrder: 1, active: true},
      {id: 'second_floor', name: '2nd Floor', sortOrder: 2, active: true},
    ];
    const presetTables: DiningTable[] = [
      {id: 'table_1', floorId: 'hall', floorName: 'Hall', number: '1', shape: 'round', seats: 4, status: 'free'},
      {id: 'table_2', floorId: 'hall', floorName: 'Hall', number: '2', shape: 'round', seats: 4, status: 'free'},
      {id: 'table_3', floorId: 'hall', floorName: 'Hall', number: '3', shape: 'square', seats: 4, status: 'free'},
      {id: 'table_4', floorId: 'hall', floorName: 'Hall', number: '4', shape: 'square', seats: 4, status: 'free'},
      {id: 'table_5', floorId: 'hall', floorName: 'Hall', number: '5', shape: 'square', seats: 6, status: 'free'},
      {id: 'table_6', floorId: 'hall', floorName: 'Hall', number: '6', shape: 'square', seats: 6, status: 'free'},
      {id: 'table_7', floorId: 'second_floor', floorName: '2nd Floor', number: '7', shape: 'square', seats: 4, status: 'free'},
      {id: 'table_8', floorId: 'second_floor', floorName: '2nd Floor', number: '8', shape: 'square', seats: 4, status: 'free'},
      {id: 'table_9', floorId: 'second_floor', floorName: '2nd Floor', number: '9', shape: 'square', seats: 4, status: 'free'},
      {id: 'table_10', floorId: 'second_floor', floorName: '2nd Floor', number: '10', shape: 'square', seats: 4, status: 'free'},
    ];

    const queueAllLocally = async () => {
      for (const fl of presetFloors) {
        const {id, ...flData} = fl;
        await safeSetDoc('floors', id, flData);
      }
      for (const tb of presetTables) {
        await safeSetDoc('tables', tb.id, tb as unknown as Record<string, unknown>);
      }
    };

    if (!isOnline || !user || !user.emailVerified) {
      await queueAllLocally();
      pushToast('info', 'Initialized Hall & 2nd Floor offline — will sync when online.');
      return;
    }

    try {
      const batch = writeBatch(db);
      for (const fl of presetFloors) {
        const {id, ...flData} = fl;
        batch.set(doc(db, 'floors', id), flData, {merge: true});
      }
      for (const tb of presetTables) {
        batch.set(doc(db, 'tables', tb.id), tb, {merge: true});
      }
      await withNetworkTimeout(batch.commit());
      pushToast('success', 'Initialized Hall & 2nd Floor table layout.');
    } catch (err) {
      if (isTransientNetworkError(err)) {
        await queueAllLocally();
        pushToast('warning', 'Network slow/offline — Hall & 2nd Floor saved locally for sync.');
        return;
      }
      handleFirestoreError(err, OperationType.WRITE, 'tables');
    }
  }, [isOnline, user, safeSetDoc, pushToast]);

  const runDryRunMenuAudit = useCallback(async (): Promise<DryRunSummary> => {
    if (!isOwner || !isAuthorizedAdmin) {
      throw new Error('Only the verified Super Admin may run menu audits.');
    }
    const [liveCatSnap, liveItemSnap] = await Promise.all([
      getDocs(query(collection(db, 'menuCategories'), limit(500))),
      getDocs(query(collection(db, 'menuItems'), limit(500))),
    ]);

    const legacyNames = ['categories', 'items', 'menu', 'products'];
    const legacyCounts: Record<string, number> = {};
    for (const colName of legacyNames) {
      try {
        const s = await getDocs(query(collection(db, colName), limit(500)));
        if (s.size > 0) legacyCounts[colName] = s.size;
      } catch {
        // collection may not exist or not readable
      }
    }

    const totalLegacy = Object.values(legacyCounts).reduce((a, b) => a + b, 0);
    const summary: DryRunSummary = {
      liveCategories: liveCatSnap.size,
      liveItems: liveItemSnap.size,
      legacyCounts,
      totalToRemove: liveCatSnap.size + liveItemSnap.size + totalLegacy,
      incomingCategories: sourceCatalog.categories.length,
      incomingItems: sourceCatalog.items.length,
      checkedAt: new Date().toISOString(),
    };

    const logId = `dryrun_${Date.now()}`;
    await setDoc(doc(db, 'backupLogs', logId), {
      type: 'dry_run',
      summary: `Dry-run audit: ${summary.totalToRemove} obsolete menu docs identified (${summary.liveCategories} categories, ${summary.liveItems} items, ${totalLegacy} legacy). Orders, riders, staff, expenses untouched.`,
      affectedCount: summary.totalToRemove,
      actorEmail: user?.email || 'owner',
      createdAt: new Date().toISOString(),
    });

    return summary;
  }, [isOwner, isAuthorizedAdmin, user]);

  const executeMenuResetAndImport = useCallback(
    async (confirmPhrase: string) => {
      if (!isOwner) {
        throw new Error('Only the verified Owner account may reset and replace the Firebase menu.');
      }
      if (confirmPhrase.trim().toUpperCase() !== 'RESET MENU') {
        throw new Error('Please type RESET MENU exactly to confirm.');
      }

      // 1. Export & backup all current menu + legacy menu docs
      const backupPayload: Record<string, unknown[]> = {};
      const docsToDelete: {col: string; id: string}[] = [];

      const collectionsToInspect = ['menuCategories', 'menuItems', 'categories', 'items', 'menu', 'products'];
      for (const colName of collectionsToInspect) {
        try {
          const snap = await getDocs(query(collection(db, colName), limit(500)));
          backupPayload[colName] = snap.docs.map((d) => ({id: d.id, ...d.data()}));
          snap.docs.forEach((d) => docsToDelete.push({col: colName, id: d.id}));
        } catch {
          backupPayload[colName] = [];
        }
      }

      const backupJson = JSON.stringify(
        {
          exportedAt: new Date().toISOString(),
          actorEmail: user?.email || 'owner',
          collections: backupPayload,
        },
        null,
        2,
      );

      // Save backup log & download local JSON backup file
      const backupId = `backup_${Date.now()}`;
      await setDoc(doc(db, 'backupLogs', backupId), {
        type: 'menu_reset_backup',
        summary: `Pre-reset backup of ${docsToDelete.length} existing menu/category documents before Cartline 19/92 import.`,
        affectedCount: docsToDelete.length,
        backupDataJson: backupJson.slice(0, 400000),
        actorEmail: user?.email || 'owner',
        createdAt: new Date().toISOString(),
      });

      const blob = new Blob([backupJson], {type: 'application/json'});
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `dera-shanwari-menu-backup-${Date.now()}.json`;
      a.click();
      URL.revokeObjectURL(url);

      // 2. Scoped deletion of ONLY obsolete menu/category docs in batches of 400
      for (let i = 0; i < docsToDelete.length; i += 400) {
        const batch = writeBatch(db);
        const chunk = docsToDelete.slice(i, i + 400);
        for (const target of chunk) {
          batch.delete(doc(db, target.col, target.id));
        }
        await batch.commit();
      }

      // 3. Import exact 19 categories & 92 items from sourceCatalog.json
      const nowIso = new Date().toISOString();
      const catBatch = writeBatch(db);
      for (const c of sourceCatalog.categories) {
        const cleanId = c.id.replace(/[^a-zA-Z0-9_-]/g, '_');
        catBatch.set(doc(db, 'menuCategories', cleanId), {
          id: cleanId,
          name: c.name,
          sortOrder: c.sortOrder,
          active: true,
          sourceId: c.id,
          updatedAt: nowIso,
        });
      }
      await catBatch.commit();

      for (let i = 0; i < sourceCatalog.items.length; i += 400) {
        const itemBatch = writeBatch(db);
        const chunk = sourceCatalog.items.slice(i, i + 400);
        for (const item of chunk as Array<(typeof sourceCatalog.items)[number] & {variants?: unknown[]}>) {
          const cleanItemId = item.id.replace(/[^a-zA-Z0-9_-]/g, '_');
          const cleanCatId = item.categoryId.replace(/[^a-zA-Z0-9_-]/g, '_');
          itemBatch.set(doc(db, 'menuItems', cleanItemId), {
            id: cleanItemId,
            slug: item.slug,
            categoryId: cleanCatId,
            categoryName: item.categoryName,
            name: item.name,
            description: item.description || '',
            pricePkr: item.pricePkr,
            ...(Array.isArray(item.variants) && item.variants.length > 0 ? {variants: item.variants} : {}),
            imageUrl: item.imageUrl,
            available: true,
            sortOrder: item.sortOrder,
            sourceId: item.id,
            updatedAt: nowIso,
          });
        }
        await itemBatch.commit();
      }

      // Also save restaurant logo from Cartline if not yet set (excluding private admin-only fields)
      if (sourceCatalog.brandLogoUrl) {
        const {
          deletePinCode: _pin,
          openingCashPkr: _cash,
          lastDayClosedAt: _closed,
          riderCommissionText: _comm,
          ...publicOperationalSettings
        } = {...DEFAULT_SETTINGS, ...settings};
        void _pin;
        void _cash;
        void _closed;
        void _comm;
        await setDoc(
          doc(db, 'restaurantSettings', 'default'),
          {
            ...publicOperationalSettings,
            logoUrl: settings.logoUrl || sourceCatalog.brandLogoUrl,
            updatedAt: nowIso,
          },
          {merge: true},
        );
      }

      // 4. Record migration audit log
      await setDoc(doc(db, 'backupLogs', `migration_${Date.now()}`), {
        type: 'migration',
        summary: `Replaced ${docsToDelete.length} old menu docs with ${sourceCatalog.categories.length} categories and ${sourceCatalog.items.length} items from dera-shanwari.cartline.pk.`,
        affectedCount: sourceCatalog.categories.length + sourceCatalog.items.length,
        actorEmail: user?.email || 'owner',
        createdAt: nowIso,
      });

      pushToast(
        'success',
        `Menu reset complete: backed up & cleared ${docsToDelete.length} old docs, imported ${sourceCatalog.categories.length} categories and ${sourceCatalog.items.length} dishes.`,
      );

      return {
        deleted: docsToDelete.length,
        importedCategories: sourceCatalog.categories.length,
        importedItems: sourceCatalog.items.length,
      };
    },
    [isOwner, user, settings, pushToast],
  );

  const syncHealthState = useMemo(
    () =>
      evaluateSyncStatus({
        isOnline,
        pendingCount: pendingSyncCount,
        isSyncing,
        lastSyncError,
      }),
    [isOnline, pendingSyncCount, isSyncing, lastSyncError],
  );

  const setOpeningCashAmount = useCallback(
    async (amountPkr: number) => {
      if (!isAuthorizedAdmin && !isOwner) {
        throw new Error('Only authorized Admin or Owner accounts can update opening cash.');
      }
      const safeAmount = Math.min(50_000_000, Math.max(0, Math.round(Number(amountPkr) || 0)));
      const nowIso = new Date().toISOString();
      const actorEmail = user?.email || adminProfile?.email || 'admin';

      // Sync both restaurantSettings/default and private/config so reloads always agree
      await safeSetDoc('restaurantSettings', 'default', {
        openingCashPkr: safeAmount,
        updatedAt: nowIso,
      });
      await safeSetDoc('restaurantSettings/default/private', 'config', {
        openingCashPkr: safeAmount,
        updatedAt: nowIso,
      }).catch(() => {});

      const openSession = cashSessions.find((s) => s.status === 'open');
      if (openSession) {
        await safeUpdateDoc('cashSessions', openSession.id, {
          openingBalancePkr: safeAmount,
          updatedAt: nowIso,
        });
      } else {
        const todayKey = getKarachiDateKey();
        const sessionId = `cash_${todayKey}`;
        const newSession: CashSession = {
          id: sessionId,
          openedBy: actorEmail,
          openingBalancePkr: safeAmount,
          cashInPkr: 0,
          cashOutPkr: 0,
          status: 'open',
          openedAt: nowIso,
        };
        await safeSetDoc('cashSessions', sessionId, newSession as unknown as Record<string, unknown>);
      }
    },
    [isAuthorizedAdmin, isOwner, user, adminProfile, cashSessions, safeSetDoc, safeUpdateDoc],
  );

  const value: AdminDataContextValue = {
    authReady,
    user,
    currentAuthRecord,
    adminProfile,
    waiterProfile,
    waiterProfileLoaded,
    isOwner,
    isAuthorizedAdmin,
    isCounterStaff,
    isCounterAuthorized,
    isApprovedWaiter,
    isWaiterStaff,
    isRiderStaff,
    canManageOffers,
    assignedRoles,
    isOfflinePosMode,
    authError,
    signInWithGoogle,
    signInWithGoogleRedirect,
    submitWaiterProfileUpdate,
    enterOfflinePosMode,
    exitOfflinePosMode,
    logout,
    isOnline,
    isSyncing,
    pendingSyncCount,
    lastSyncedAt,
    lastSyncError,
    syncHealthState,
    shiftStartedAt,
    flushSyncQueue,
    serialPrinterConnected,
    serialPrinterName,
    bridgeOnline,
    connectDirectPrinter,
    disconnectDirectPrinter,
    checkPrintBridgeStatus,
    language,
    setLanguage,
    settings,
    admins,
    authorizedEmails,
    permissionAuditLogs,
    securityAlerts,
    dailyOffers,
    riderDevices,
    categories,
    menuItems,
    floors,
    tables: mergedTables,
    heldSales,
    orders: visibleOrders,
    printJobs,
    customers,
    khataTransactions: isAuthorizedAdmin ? khataTransactions : [],
    waiters,
    riders,
    riderAssignments,
    riderSOS,
    inventoryItems,
    stockMovements,
    suppliers: isAuthorizedAdmin ? suppliers : [],
    expenses: isAuthorizedAdmin ? expenses : [],
    cashSessions: isAuthorizedAdmin ? cashSessions : [],
    customSales: isAuthorizedAdmin ? customSales : [],
    staff,
    attendance,
    notifications,
    backupLogs,
    aiActionLogs,
    reviews,
    dailyReports: isAuthorizedAdmin ? dailyReports : [],
    deviceSyncStates,
    businessCycle,
    overdueKitchenOrders,
    dismissedAlarmIds,
    dismissKitchenAlarm,
    incomingWebAlerts,
    dismissIncomingWebAlert,
    audioUnlocked,
    unlockAudio,
    playAlertSound,
    notificationPermission,
    enableSystemNotifications,
    pendingPrintPreview,
    closePrintPreview,
    printOrderReceipts,
    executeDirectPrint,
    assignRiderToOrder,
    confirmRiderCashAtCounter,
    bumpOrderIncomplete,
    resolveBumpedOrder,
    reportDeviceSyncHeartbeat,
    grantOrUpdateStaffEmail,
    setStaffEmailStatus,
    revokeStaffEmail,
    reviewSecurityAlert,
    approveStaffRequest,
    rejectStaffRequest,
    saveDailyOffer,
    deleteDailyOffer,
    toggleDailyOfferPublished,
    adminEmergencyOrderOverride,
    counterEditOrderItems,
    markDineInOrderServed,
    runLegacyOrdersMigration,
    deleteOrderWithCleanup,
    deleteRiderProfile,
    deleteCustomerRecord,
    closeCurrentBusinessDay,
    ordersTotalCount,
    hasMoreOrders,
    isLoadingMoreOrders,
    ordersCacheStatus,
    ordersCacheLoadedFromIdb,
    ordersCacheLastSyncedAt,
    loadMoreOrders,
    refreshOrdersNow,
    patchLocalTables,
    transitionOrderStage,
    collectOrderPayment,
    reverseOrderPaymentEntry,
    recordKhataOperation,
    updateCustomerCreditLimit,
    toasts,
    pushToast,
    dismissToast,
    failedOrderOpsCount,
    retryFailedOrderSync,
    safeSetDoc,
    safeUpdateDoc,
    safeDeleteDoc,
    setOpeningCashAmount,
    seedInitialFloorsAndTables,
    runDryRunMenuAudit,
    executeMenuResetAndImport,
  };

  return <AdminDataContext.Provider value={value}>{children}</AdminDataContext.Provider>;
};

export function useAdminData() {
  const ctx = useContext(AdminDataContext);
  if (!ctx) throw new Error('useAdminData must be used inside AdminDataProvider');
  return ctx;
}
