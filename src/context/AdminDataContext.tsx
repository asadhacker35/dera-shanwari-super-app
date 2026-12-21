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
  firebaseConfig,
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
import {
  buildDailyReportRecord,
  getBusinessCycleBounds,
  resolveOpeningCashPkr,
  type BusinessCycleBounds,
} from '../lib/businessDay';
import {compareDateAsc, compareDateDesc, normalizePkPhone, toSafeDate, toSafeIsoString} from '../lib/format';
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
  subscribeForegroundFcmMessages,
  syncPortalPushRegistration,
  unregisterPortalPush,
} from '../lib/pushNotifications';
import {
  enqueueOfflineOp,
  getOfflineOps,
  removeOfflineOp,
  updateOfflineOpRetry,
} from '../lib/offlineQueue';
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
  resolveAuthoritativeOrderRef,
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
  pickPrimaryRole,
  resolveEffectiveRoles,
  toAdminRoleOrNull,
} from '../lib/staffRoles';
import {
  getActiveBackendProvider,
  getOperationalBackendConfigError,
  isSupabaseActive,
} from '../lib/backendMode';
import {recordOpsError} from '../lib/opsErrorLog';
import {
  formatSupabaseFriendlyError,
  resolveSupabaseStaffAccess,
} from '../lib/supabaseAuth';
import {
  mapSupabaseRowToOrder,
  mapSupabaseRowToTable,
} from '../lib/firebaseToSupabaseMapper';
import {
  clearAdminOrderCache,
  loadAdminOrderCache,
  mergeAdminOrdersConsistent,
  resolveAdminOrderRefreshOutcome,
  saveAdminOrderCache,
  type AdminOrdersCacheStatus,
} from '../lib/adminOrderCache';
import {
  assignRiderAtomicSupabase,
  assignRiderViaServerProxy,
  deleteCollectionDocSupabase,
  fetchAllStaffAccessViaServerProxy,
  fetchRiderStateViaServerProxy,
  fetchSupabaseOrdersPage,
  fetchSupabaseOrdersViaServerProxy,
  fetchSupabasePublicCatalog,
  fetchSupabaseStaffPortalData,
  fetchSupabaseTablesDirect,
  fetchSupabaseTablesViaServerProxy,
  softDeleteOrderViaServerProxy,
  transitionOrderStageViaServerProxy,
  updateStaffAccessViaServerProxy,
  upsertCollectionDocSupabase,
  upsertStaffAccessViaServerProxy,
} from '../lib/supabaseDb';
import {subscribePortalRealtime} from '../lib/supabaseRealtime';
import {
  enqueueSupabaseOfflineOperation,
  flushSupabaseOfflineQueue,
  startAutomaticOfflineSync,
} from '../lib/supabaseOfflineSync';
import type {
  AdminUser,
  AiActionLog,
  AttendanceRecord,
  AuthorizedStaffEmail,
  BackupLog,
  CashSession,
  CustomerRecord,
  DailyOffer,
  DailyReportRecord,
  DeviceSyncRecord,
  DiningTable,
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
  lastSyncedAt: string | null;
  lastSyncError: string | null;
  syncHealthState: {state: SyncHealthState; label: string};
  shiftStartedAt: string;
  flushSyncQueue: (forceRetry?: boolean) => Promise<void>;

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

  seedInitialFloorsAndTables: () => Promise<void>;
  runDryRunMenuAudit: () => Promise<DryRunSummary>;
  executeMenuResetAndImport: (confirmPhrase: string) => Promise<{deleted: number; importedCategories: number; importedItems: number}>;
}

const AdminDataContext = createContext<AdminDataContextValue | null>(null);

function stripUndefined<T extends Record<string, unknown>>(obj: T): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined && k !== 'pendingSync' && k !== 'firestoreDocId') out[k] = v;
  }
  return out;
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
    updatedAt: safeStr(raw.updatedAt, 64) || new Date().toISOString(),
  });
}

export const AdminDataProvider: React.FC<{children: React.ReactNode; disableAutoPrint?: boolean}> = ({
  children,
  disableAutoPrint = false,
}) => {
  const isOnline = useOnlineStatus();
  const initialCachedSession = useMemo(() => readCachedAdminSession(), []);
  const initialCachedWaiterSession = useMemo(() => readCachedWaiterSession(), []);
  const initialSnapshot = useMemo(() => readWorkspaceSnapshot(), []);
  const fallbackCatalog = useMemo(() => getDefaultOfflineCatalog(), []);
  const fallbackLayout = useMemo(() => getDefaultOfflineTablesAndFloors(), []);
  // Instant zero-loading launch ONLY for standalone Waiter App when offline; Admin portal always requires live Firebase verification
  const hasCachedSession = Boolean(initialCachedSession && initialCachedSession.active);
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

  const [authReady, setAuthReady] = useState<boolean>(
    () => disableAutoPrint && hasCachedWaiterSession,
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
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(() => initialSnapshot?.lastSyncedAt ?? null);
  const [lastSyncError, setLastSyncError] = useState<string | null>(null);
  const [shiftFallbackStart] = useState<string>(() => readShiftStartedAt());
  const [serialPrinterConnected, setSerialPrinterConnected] = useState(false);
  const [serialPrinterName, setSerialPrinterName] = useState<string | null>(null);
  const [bridgeOnline, setBridgeOnline] = useState(false);
  const [language, setLanguageState] = useState<LanguageMode>('en');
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
    initialSnapshot?.tables?.length ? initialSnapshot.tables : fallbackLayout.tables,
  );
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
  const [hasMoreOrders, setHasMoreOrders] = useState<boolean>(false);
  const [isLoadingMoreOrders, setIsLoadingMoreOrders] = useState<boolean>(false);
  const [ordersCacheStatus, setOrdersCacheStatus] = useState<AdminOrdersCacheStatus>('loading_initial');
  const [ordersCacheLoadedFromIdb, setOrdersCacheLoadedFromIdb] = useState<boolean>(false);
  const [ordersCacheLastSyncedAt, setOrdersCacheLastSyncedAt] = useState<string | null>(null);
  const ordersRef = useRef<OrderRecord[]>(orders);
  const activeAdminCacheUidRef = useRef<string | null>(null);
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

      const pulses = kind === 'kitchen_overdue' ? [880, 1046, 880] : [660, 880];
      pulses.forEach((freq, idx) => {
        const start = ctx.currentTime + idx * 0.22;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = kind === 'kitchen_overdue' ? 'sawtooth' : 'triangle';
        osc.frequency.setValueAtTime(freq, start);
        gain.gain.setValueAtTime(0.18, start);
        gain.gain.exponentialRampToValueAtTime(0.001, start + 0.19);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(start);
        osc.stop(start + 0.2);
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
    if (currentAuthRecord && currentAuthRecord.active && currentAuthRecord.status === 'active') {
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
        (!currentAuthRecord &&
          adminProfile?.active &&
          (adminProfile?.role === 'counter' || adminProfile?.role === 'cashier' || adminProfile?.role === 'manager' || adminProfile?.role === 'kitchen'))),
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
  const isFullAdminProfile = isOwner;
  const isAuthorizedAdmin = isOwner;
  const isCounterAuthorized = Boolean(
    isAuthorizedAdmin ||
      isCounterStaff ||
      (!loggedOutExplicitly &&
        user &&
        user.emailVerified &&
        (hasPortalAccess(currentAuthRecord, 'counter', isOwner) ||
          (adminProfile?.active && (adminProfile?.role === 'counter' || adminProfile?.role === 'cashier')))),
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
        Boolean(currentAuthRecord && currentAuthRecord.active && currentAuthRecord.status === 'active') ||
        Boolean(adminProfile && adminProfile.active) ||
        waiterProfile?.status === 'approved'),
  );

  // Real-time subscription to centralized Daily Offers (scoped to published-only until Admin/Counter auth resolves)
  useEffect(() => {
    if (isSupabaseActive() || !authReady) return;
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
    setLanguageState(lang);
  }, []);

  useEffect(() => {
    if (isSupabaseActive()) {
      let cancelled = false;
      let unsubRealtime: (() => void) | null = null;
      let stopOfflineSync: (() => void) | null = null;
      let realtimeDebounceTimer: number | null = null;
      let refreshInFlight = false;
      let pendingStaffRefresh = false;

      const refreshSupabasePortalData = async (signedIn: boolean) => {
        if (cancelled) return;
        if (refreshInFlight) {
          pendingStaffRefresh = pendingStaffRefresh || signedIn;
          return;
        }
        refreshInFlight = true;
        try {
          let fetchedTablesCount = 0;
          // 1. Load public catalog independently so a catalog table failure never blocks staff orders
          try {
            const catalog = await fetchSupabasePublicCatalog();
            if (cancelled) return;
            if (catalog.settings) setSettings((prev) => ({...prev, ...catalog.settings}));
            if (catalog.categories.length > 0) setCategories(catalog.categories);
            if (catalog.menuItems.length > 0) setMenuItems(catalog.menuItems);
            if (catalog.dailyOffers.length > 0) setDailyOffers(catalog.dailyOffers);
            if (catalog.floors.length > 0) setFloors(catalog.floors);
            if (catalog.tables.length > 0) {
              fetchedTablesCount = catalog.tables.length;
              setTables(catalog.tables);
            }
          } catch (catErr) {
            console.warn('[DeraSupabase:Catalog] Failed loading catalog snapshot:', formatSupabaseFriendlyError(catErr));
          }

          if (signedIn) {
            // Background refresh preserves previously cached Admin orders and never flashes 0 on failure
            const isAdminMode =
              typeof window === 'undefined' ||
              (!window.location.search.includes('mode=counter') &&
                !window.location.search.includes('mode=waiter') &&
                !window.location.search.includes('mode=rider'));
            const activeAdminUid = activeAdminCacheUidRef.current;
            if (isAdminMode && activeAdminUid) {
              setOrdersCacheStatus((prev) =>
                ordersRef.current.length > 0 ? 'syncing' : prev === 'loading_initial' ? 'loading_initial' : 'syncing',
              );
            }

            const data = await fetchSupabaseStaffPortalData();
            if (cancelled) return;

            let incomingOrders = data.orders;
            let incomingTotal = typeof data.ordersMeta.totalCount === 'number' ? data.ordersMeta.totalCount : null;
            let incomingHasMore = Boolean(data.ordersMeta.hasMore);
            let finalError: string | null = data.ordersMeta.error
              ? `Orders sync warning (${data.ordersMeta.source}): ${data.ordersMeta.error}`
              : null;

            if (data.ordersMeta.error && data.orders.length === 0 && auth.currentUser) {
              const idToken = await auth.currentUser.getIdToken().catch(() => '');
              if (idToken) {
                const proxyRes = await fetchSupabaseOrdersViaServerProxy(idToken, 350, 0);
                if (cancelled) return;
                if (!proxyRes.error) {
                  incomingOrders = proxyRes.orders;
                  incomingTotal = typeof proxyRes.totalCount === 'number' ? proxyRes.totalCount : null;
                  incomingHasMore = Boolean(proxyRes.hasMore);
                  finalError = null;
                } else {
                  console.error('[OrdersSync] Both direct anon read and /api/ops/orders failed:', {
                    direct: data.ordersMeta.errorCode || data.ordersMeta.error,
                    proxy: proxyRes.error,
                  });
                  finalError = `Orders sync error: ${data.ordersMeta.error} (proxy fallback: ${proxyRes.error})`;
                }
              }
            }

            const offlineNow = typeof navigator !== 'undefined' && navigator.onLine === false;
            const refreshOutcome = resolveAdminOrderRefreshOutcome({
              cachedOrders: ordersRef.current,
              incomingOrders,
              hadError: Boolean(finalError),
              isOffline: offlineNow,
              errorMessage: finalError,
              totalCount: incomingTotal,
              hasMore: incomingHasMore,
              pageSize: 350,
            });

            setOrders(refreshOutcome.orders);
            ordersRef.current = refreshOutcome.orders;
            setOrdersTotalCount(refreshOutcome.pagination.totalKnown);
            setHasMoreOrders(refreshOutcome.pagination.hasMore);
            setOrdersCacheStatus(refreshOutcome.status);
            setLastSyncError(refreshOutcome.errorMessage);
            if (refreshOutcome.lastSyncedAt) {
              setLastSyncedAt(refreshOutcome.lastSyncedAt);
              setOrdersCacheLastSyncedAt(refreshOutcome.lastSyncedAt);
            }
            if (isAdminMode && activeAdminUid && refreshOutcome.shouldPersistCache) {
              void saveAdminOrderCache(activeAdminUid, {
                orders: refreshOutcome.orders,
                pagination: refreshOutcome.pagination,
                lastSyncedAt: refreshOutcome.lastSyncedAt || new Date().toISOString(),
              });
            }

            setCustomers(data.customers);
            setKhataTransactions(data.khataTransactions);
            setRiders(data.riders);
            setRiderAssignments(data.riderAssignments);
            setWaiters(data.waiters);
            if (!data.failedTables.includes('staff_access') && data.staffAccess.length > 0) {
              setAuthorizedEmails(data.staffAccess);
            }
            setStaff(data.staffMembers);
            setAttendance(data.attendance);
            setInventoryItems(data.inventoryItems);
            setStockMovements(data.stockMovements);
            setSuppliers(data.suppliers);
            setExpenses(data.expenses);
            setCashSessions(data.cashSessions);
            setPrintJobs(data.printJobs);
            setNotifications(data.notifications);
            setHeldSales(data.heldSales);

            if (signedIn && auth.currentUser) {
              const idTokenForFallback = await auth.currentUser.getIdToken().catch(() => '');
              if (idTokenForFallback) {
                // Authenticated Owner load for Staff Access Control via service_role server proxy
                if (isSuperAdminEmail(auth.currentUser.email || '')) {
                  const serverStaff = await fetchAllStaffAccessViaServerProxy(idTokenForFallback).catch(() => null);
                  if (!cancelled && Array.isArray(serverStaff)) {
                    setAuthorizedEmails(serverStaff);
                  }
                }
                // Authenticated fallback for tables when anon hit 42501 or returned empty
                if (fetchedTablesCount === 0) {
                  const proxyTables = await fetchSupabaseTablesViaServerProxy(idTokenForFallback).catch(() => []);
                  if (!cancelled && proxyTables.length > 0) setTables(proxyTables);
                }
                // Authenticated fallback for riders & assignments if direct anon reads failed
                if (data.failedTables.includes('riders') || data.failedTables.includes('rider_assignments')) {
                  const riderState = await fetchRiderStateViaServerProxy(idTokenForFallback).catch(() => null);
                  if (!cancelled && riderState) {
                    if (Array.isArray(riderState.riders)) setRiders(riderState.riders);
                    setRiderAssignments(riderState.assignments);
                  }
                }
              }
            }
          }
        } catch (err) {
          if (!cancelled) {
            const offlineNow = typeof navigator !== 'undefined' && navigator.onLine === false;
            setOrdersCacheStatus(offlineNow ? 'offline' : 'sync_failed');
            setLastSyncError(formatSupabaseFriendlyError(err));
          }
        } finally {
          refreshInFlight = false;
          if (!cancelled && pendingStaffRefresh) {
            const nextSignedIn = pendingStaffRefresh;
            pendingStaffRefresh = false;
            void refreshSupabasePortalData(nextSignedIn);
          }
        }
      };

      const scheduleRealtimeRefresh = () => {
        if (cancelled || typeof window === 'undefined') return;
        if (realtimeDebounceTimer !== null) {
          window.clearTimeout(realtimeDebounceTimer);
        }
        realtimeDebounceTimer = window.setTimeout(() => {
          realtimeDebounceTimer = null;
          void refreshSupabasePortalData(true);
        }, 350);
      };

      const handleFirebaseUser = async (fbUser: User | null) => {
        if (cancelled) return;
        unsubRealtime?.();
        unsubRealtime = null;
        stopOfflineSync?.();
        stopOfflineSync = null;
        if (realtimeDebounceTimer !== null && typeof window !== 'undefined') {
          window.clearTimeout(realtimeDebounceTimer);
          realtimeDebounceTimer = null;
        }

        if (!fbUser) {
          if (activeAdminCacheUidRef.current) {
            void clearAdminOrderCache(activeAdminCacheUidRef.current);
            activeAdminCacheUidRef.current = null;
          }
          setOrdersCacheLoadedFromIdb(false);
          setOrdersCacheLastSyncedAt(null);
          setOrdersCacheStatus('loading_initial');
          setUser(null);
          setSuperAdminClaim(null);
          setCurrentAuthRecord(null);
          setAdminProfile(null);
          setWaiterProfile(null);
          setWaiterProfileLoaded(true);
          setAuthReady(true);
          void refreshSupabasePortalData(false);
          return;
        }

        // If switching accounts, immediately wipe previous Admin IndexedDB cache
        if (activeAdminCacheUidRef.current && activeAdminCacheUidRef.current !== fbUser.uid) {
          void clearAdminOrderCache(activeAdminCacheUidRef.current);
          activeAdminCacheUidRef.current = null;
          setOrders([]);
          ordersRef.current = [];
        }

        setUser(fbUser);
        setAuthError(null);
        loggedOutExplicitlyRef.current = false;
        setLoggedOutExplicitly(false);

        const emailLower = normalizeAuthorizedEmailKey(fbUser.email || '');
        if (!fbUser.emailVerified) {
          void clearAdminOrderCache();
          activeAdminCacheUidRef.current = null;
          setSuperAdminClaim(null);
          setCurrentAuthRecord(null);
          setAdminProfile(null);
          setWaiterProfile(null);
          setWaiterProfileLoaded(true);
          setAuthError('Please verify your Google email address before accessing staff portals.');
          setAuthReady(true);
          void refreshSupabasePortalData(false);
          return;
        }

        if (isSuperAdminEmail(emailLower)) {
          try {
            const tokenResult = await fbUser.getIdTokenResult();
            setSuperAdminClaim(
              typeof tokenResult?.claims?.superAdmin === 'boolean'
                ? tokenResult.claims.superAdmin
                : null,
            );
          } catch {
            setSuperAdminClaim(null);
          }
        } else {
          setSuperAdminClaim(null);
        }

        const searchStr = typeof window !== 'undefined' ? window.location.search : '';
        const portalHint: 'admin' | 'counter' | 'waiter' | 'rider' =
          searchStr.includes('mode=waiter')
            ? 'waiter'
            : searchStr.includes('mode=counter')
              ? 'counter'
              : searchStr.includes('mode=rider')
                ? 'rider'
                : 'admin';

        // Instant Admin IndexedDB hydration BEFORE waiting on Supabase network calls (strictly Owner + Admin portal only)
        if (portalHint === 'admin' && isSuperAdminEmail(emailLower)) {
          activeAdminCacheUidRef.current = fbUser.uid;
          const cached = await loadAdminOrderCache(fbUser.uid).catch(() => null);
          if (!cancelled && cached && cached.orders.length > 0) {
            setOrders(cached.orders);
            ordersRef.current = cached.orders;
            setOrdersTotalCount(cached.pagination.totalKnown);
            setHasMoreOrders(cached.pagination.hasMore);
            setOrdersCacheLoadedFromIdb(true);
            setOrdersCacheLastSyncedAt(cached.lastSyncedAt);
            const offlineNow = typeof navigator !== 'undefined' && navigator.onLine === false;
            setOrdersCacheStatus(offlineNow ? 'offline' : 'cached');
          } else if (!cancelled) {
            const offlineNow = typeof navigator !== 'undefined' && navigator.onLine === false;
            setOrdersCacheStatus(offlineNow ? 'offline' : 'loading_initial');
          }
        } else {
          activeAdminCacheUidRef.current = null;
        }

        const firebaseIdToken = await fbUser.getIdToken().catch(() => '');
        const resolved = await resolveSupabaseStaffAccess(
          {
            id: fbUser.uid,
            email: fbUser.email,
            displayName: fbUser.displayName,
            photoURL: fbUser.photoURL,
            createdAt: fbUser.metadata?.creationTime || null,
          },
          portalHint,
          firebaseIdToken || undefined,
        );
        if (cancelled) return;

        // Respect server-side access revocation immediately
        if (!resolved.authorized || (portalHint === 'admin' && !resolved.isOwner)) {
          void clearAdminOrderCache(fbUser.uid);
          activeAdminCacheUidRef.current = null;
          if (!resolved.authorized) {
            setOrders([]);
            ordersRef.current = [];
          }
        }

        setCurrentAuthRecord(resolved.staffRecord);
        setAdminProfile(resolved.adminProfile);
        if (resolved.roles.includes('waiter') || resolved.isOwner) {
          setWaiterProfile({
            id: fbUser.uid,
            uid: fbUser.uid,
            email: resolved.email,
            name: resolved.adminProfile?.name || resolved.email.split('@')[0],
            status: 'approved',
          });
        } else {
          setWaiterProfile(null);
        }
        setWaiterProfileLoaded(true);
        setAuthError(resolved.authorized ? null : resolved.denialReason || null);
        setAuthReady(true);

        await refreshSupabasePortalData(resolved.authorized);
        if (cancelled || !resolved.authorized) return;

        unsubRealtime = subscribePortalRealtime({
          channelName: `dera_${portalHint}_${fbUser.uid.slice(0, 8)}`,
          tables: [
            'orders',
            'order_items',
            'dining_tables',
            'restaurant_tables',
            'payments',
            'rider_assignments',
            'riders',
            'notifications',
            'print_jobs',
            'menu_items',
            'menu_categories',
            'daily_offers',
            'staff_access',
            'restaurant_settings',
            'khata_transactions',
            'inventory_items',
          ],
          onTableChange: (table, eventType, record) => {
            if (!cancelled && record && typeof record === 'object') {
              if (table === 'orders') {
                if (eventType === 'DELETE') {
                  const delId = String(record.external_id ?? record.id ?? '');
                  const delDocId = String(record.id ?? '');
                  const delNum = String(record.order_number ?? '');
                  if (delId || delDocId || delNum) {
                    setOrders((prev) =>
                      prev.filter(
                        (o) =>
                          !(
                            (delId && o.id === delId) ||
                            (delDocId && (o.firestoreDocId === delDocId || o.id === delDocId)) ||
                            (delNum && o.orderNumber === delNum)
                          ),
                      ),
                    );
                  }
                } else if (eventType === 'INSERT' || eventType === 'UPDATE') {
                  const mapped = mapSupabaseRowToOrder(record);
                  if (mapped.id || mapped.orderNumber) {
                    setOrders((prev) => {
                      const next = mergeAdminOrdersConsistent(prev, [mapped]);
                      ordersRef.current = next;
                      if (activeAdminCacheUidRef.current) {
                        void saveAdminOrderCache(activeAdminCacheUidRef.current, {
                          orders: next,
                          pagination: {
                            loadedPages: Math.max(1, Math.ceil(next.length / 350)),
                            pageSize: 350,
                            hasMore: false,
                            totalKnown: next.length,
                          },
                          lastSyncedAt: new Date().toISOString(),
                        });
                      }
                      return next;
                    });
                  }
                }
              } else if (table === 'dining_tables' || table === 'restaurant_tables') {
                if (eventType === 'DELETE') {
                  const delTableId = String(record.external_id ?? record.table_id ?? record.id ?? '');
                  const delTableNum = record.number ?? record.table_no;
                  if (delTableId || delTableNum != null) {
                    setTables((prev) =>
                      prev.filter(
                        (t) =>
                          !(
                            (delTableId && t.id === delTableId) ||
                            (delTableNum != null && String(t.number) === String(delTableNum))
                          ),
                      ),
                    );
                  }
                } else if (eventType === 'INSERT' || eventType === 'UPDATE') {
                  const mappedTable = mapSupabaseRowToTable(record);
                  if (mappedTable.id) {
                    setTables((prev) => {
                      const idx = prev.findIndex(
                        (t) =>
                          t.id === mappedTable.id ||
                          (mappedTable.number && String(t.number) === String(mappedTable.number)),
                      );
                      if (idx === -1) return [...prev, mappedTable];
                      const next = [...prev];
                      next[idx] = {...prev[idx], ...mappedTable};
                      return next;
                    });
                  }
                }
              }
            }
            scheduleRealtimeRefresh();
          },
          onReconnect: () => {
            void refreshSupabasePortalData(true);
          },
        });

        stopOfflineSync = startAutomaticOfflineSync(getOrCreateDeviceId(), portalHint, (summary) => {
          setPendingSyncCount(summary.remaining);
          if (summary.synced > 0) {
            setLastSyncedAt(new Date().toISOString());
            scheduleRealtimeRefresh();
          }
          if (summary.conflicts > 0) {
            pushToast(
              'warning',
              `${summary.conflicts} offline change(s) detected a newer server revision. Refreshed latest order state.`,
            );
          }
        });
      };

      const onBrowserOnline = () => {
        if (!cancelled) void refreshSupabasePortalData(Boolean(auth.currentUser));
      };
      const onBrowserOffline = () => {
        if (!cancelled && activeAdminCacheUidRef.current) {
          setOrdersCacheStatus('offline');
        }
      };
      const onVisibilityChange = () => {
        if (!cancelled && typeof document !== 'undefined' && document.visibilityState === 'visible') {
          void refreshSupabasePortalData(Boolean(auth.currentUser));
        }
      };
      if (typeof window !== 'undefined') {
        window.addEventListener('online', onBrowserOnline);
        window.addEventListener('offline', onBrowserOffline);
        document.addEventListener('visibilitychange', onVisibilityChange);
      }

      const unsubAuthFb = onAuthStateChanged(auth, (fbUser) => {
        void handleFirebaseUser(fbUser);
      });

      return () => {
        cancelled = true;
        if (typeof window !== 'undefined') {
          window.removeEventListener('online', onBrowserOnline);
          document.removeEventListener('visibilitychange', onVisibilityChange);
        }
        if (realtimeDebounceTimer !== null && typeof window !== 'undefined') {
          window.clearTimeout(realtimeDebounceTimer);
          realtimeDebounceTimer = null;
        }
        unsubAuthFb();
        unsubRealtime?.();
        stopOfflineSync?.();
      };
    }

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
            sessionRestoredRef.current = false;
            setCurrentAuthRecord(null);
            setAdminProfile(null);
            setWaiterProfile(null);
            setWaiterProfileLoaded(false);
            writeCachedAdminSession(null);
            writeCachedWaiterSession(null);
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
        } else {
          setAdminProfile(null);
          writeCachedAdminSession(null);
        }

        if (!navigator.onLine) {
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
              if (authData.active === true && authData.status === 'active') {
                if (authData.uid && authData.uid.trim() !== '' && authData.uid !== u.uid) {
                  setCurrentAuthRecord(null);
                  setAdminProfile(null);
                  setWaiterProfile(null);
                  writeCachedAdminSession(null);
                  writeCachedWaiterSession(null);
                  setAuthError(
                    `Access Denied: This Gmail authorization (${emailLower}) is bound to a different Firebase Auth UID.`,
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
                await updateDoc(emailAuthRef, {
                  uid: u.uid,
                  photoUrl: safePhotoUrl,
                  lastLoginAt: nowIso,
                  lastActivityAt: nowIso,
                  updatedAt: nowIso,
                }).catch(() => {});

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
                setCurrentAuthRecord(authData);
                setAdminProfile(null);
                setWaiterProfile(null);
                writeCachedAdminSession(null);
                writeCachedWaiterSession(null);
                if (!isDisableAutoPrint) {
                  setAuthError(
                    `Access Pending: Your Gmail account (${emailLower}) is waiting for Owner/Admin approval in Staff Access Control.`,
                  );
                }
                setAuthReady(true);
                return;
              } else {
                // Explicitly suspended or revoked — immediately deny access & clear cached session
                setCurrentAuthRecord(authData);
                setAdminProfile(null);
                setWaiterProfile(null);
                writeCachedAdminSession(null);
                writeCachedWaiterSession(null);
                setAuthError(
                  `Access ${authData.status || 'revoked'}: This Gmail account (${emailLower}) has been deactivated by the Dera Shanwari Admin.`,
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
              // Owner can NEVER be suspended, demoted, or locked out
              const ownerProfile: AdminUser = {
                ...rawProfile,
                uid: u.uid,
                email: emailLower,
                role: 'owner',
                roles: ['owner'],
                canManageOffers: true,
                canReleaseTables: true,
                active: true,
              };
              setAdminProfile(ownerProfile);
              writeCachedAdminSession({...ownerProfile, cachedAt: new Date().toISOString()});
              if (!rawProfile.active || rawProfile.role !== 'owner') {
                void setDoc(adminRef, {...ownerProfile, updatedAt: new Date().toISOString()}, {merge: true}).catch(() => {});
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
            const ownerDoc: AdminUser = {
              uid: u.uid,
              email: emailLower,
              name: u.displayName || 'Dera Shanwari Owner',
              role: 'owner',
              roles: ['owner'],
              canManageOffers: true,
              canReleaseTables: true,
              active: true,
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
            };
            await setDoc(adminRef, ownerDoc, {merge: true}).catch(() => {});
            setAdminProfile(ownerDoc);
            writeCachedAdminSession({...ownerDoc, cachedAt: new Date().toISOString()});
          } else {
            setAdminProfile(null);
            writeCachedAdminSession(null);
            if (!isDisableAutoPrint) {
              setAuthError(
                'This Google account is not authorized for Dera Shanwari Admin or Counter access. Ask the Owner to add your Gmail address in Staff Access Control.',
              );
            }
          }
        } catch (err) {
          if (ownerMatch) {
            const fallbackProfile: AdminUser = {
              uid: u.uid,
              email: emailLower,
              name: u.displayName || 'Owner',
              role: 'owner',
              roles: ['owner'],
              canManageOffers: true,
              canReleaseTables: true,
              active: true,
            };
            setAdminProfile(fallbackProfile);
            writeCachedAdminSession({...fallbackProfile, cachedAt: new Date().toISOString()});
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
  }, []);

  // Real-time session revalidation watcher: if Admin suspends/revokes a Gmail account, kick out immediately!
  useEffect(() => {
    if (isSupabaseActive()) return;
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
          setCurrentAuthRecord(authData);
          setAdminProfile(null);
          setWaiterProfile(null);
          writeCachedAdminSession(null);
          writeCachedWaiterSession(null);
          clearWorkspaceSnapshot();
          setOrders([]);
          setAuthError(`Access Pending: Your Gmail (${emailLower}) is waiting for Admin approval.`);
          return;
        }
        if (authData.active !== true || authData.status !== 'active') {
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
  }, [user, isOnline, pushToast]);

  // Real-time Waiter approval watcher & auto-request creation for standalone Waiter App
  useEffect(() => {
    if (isSupabaseActive() || !disableAutoPrint) return;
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

        // No waiter doc yet — if Owner/Admin, no approval request needed
        if (isOwner || adminProfile?.active) {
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
  }, [disableAutoPrint, user, isOnline, isOwner, adminProfile, loggedOutExplicitly]);

  const submitWaiterProfileUpdate = useCallback(
    async (name: string, phone?: string) => {
      if (!user || !user.emailVerified) return;
      const cleanName = name.trim().slice(0, 120);
      if (!cleanName) return;
      const cleanPhone = (phone || '').trim().slice(0, 32);
      const nowIso = new Date().toISOString();
      if (isSupabaseActive()) {
        const nextWaiter: WaiterRecord = waiterProfile
          ? {
              ...waiterProfile,
              name: cleanName,
              phone: cleanPhone,
              photoUrl: user.photoURL || waiterProfile.photoUrl || '',
              lastSeenAt: nowIso,
              updatedAt: nowIso,
            }
          : {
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
        await upsertCollectionDocSupabase('waiters', user.uid, nextWaiter as unknown as Record<string, unknown>);
        setWaiterProfile(nextWaiter);
        try {
          localStorage.setItem('dera_waiter_name_v1', cleanName);
        } catch {
          // ignore
        }
        pushToast('success', 'Waiter details saved and sent to Admin.');
        return;
      }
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
    clearWorkspaceSnapshot();
    activeAdminCacheUidRef.current = null;
    setOrdersCacheLoadedFromIdb(false);
    setOrdersCacheLastSyncedAt(null);
    setOrdersCacheStatus('loading_initial');
    await clearAdminOrderCache().catch(() => {});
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

  const refreshPendingCount = useCallback(async () => {
    try {
      const ops = await getOfflineOps();
      queuedDocKeysRef.current = new Set(ops.map((op) => `${op.collectionName}:${op.docId}`));
      setPendingSyncCount(ops.length);
    } catch {
      // ignore idb errors in private mode
    }
  }, []);

  const flushSyncQueue = useCallback(async (forceRetry = false) => {
    if (!navigator.onLine || !isOnline || !canSyncCloud) return;
    if (syncingRef.current) return;
    syncingRef.current = true;
    setIsSyncing(true);
    try {
      if (isSupabaseActive()) {
        const searchStr = typeof window !== 'undefined' ? window.location.search : '';
        const portalHint: 'admin' | 'counter' | 'waiter' | 'rider' = searchStr.includes('mode=waiter')
          ? 'waiter'
          : searchStr.includes('mode=counter')
            ? 'counter'
            : searchStr.includes('mode=rider')
              ? 'rider'
              : 'admin';
        const summary = await flushSupabaseOfflineQueue(getOrCreateDeviceId(), portalHint);
        const queuedOps = await getOfflineOps();
        let supaSynced = summary.synced;
        for (const op of queuedOps) {
          try {
            if (op.action === 'delete') {
              await deleteCollectionDocSupabase(op.collectionName, op.docId);
            } else if (op.payload) {
              await upsertCollectionDocSupabase(op.collectionName, op.docId, op.payload);
            }
            await removeOfflineOp(op.id);
            queuedDocKeysRef.current.delete(`${op.collectionName}:${op.docId}`);
            supaSynced += 1;
          } catch (opErr) {
            const msg = formatSupabaseFriendlyError(opErr);
            await updateOfflineOpRetry(op.id, msg);
            setLastSyncError(msg);
          }
        }
        const remainingLegacy = await getOfflineOps();
        setPendingSyncCount(remainingLegacy.length + summary.remaining);
        if (remainingLegacy.length === 0 && summary.remaining === 0) {
          setLastSyncError(null);
        }
        if (supaSynced > 0) {
          setLastSyncedAt(new Date().toISOString());
          pushToast('success', `Synced ${supaSynced} offline operation(s) to Supabase!`);
        }
        return;
      }
      const ops = (await getOfflineOps()).sort((a, b) => {
        const tDiff = compareDateAsc(a.createdAt, b.createdAt);
        if (tDiff !== 0) return tDiff;
        return String(a.id || '').localeCompare(String(b.id || ''));
      });
      setPendingSyncCount(ops.length);
      if (ops.length === 0) {
        setLastSyncError(null);
        return;
      }

      let syncedCount = 0;
      let droppedCount = 0;
      let firstRetryError: string | null = null;
      const nowMs = Date.now();

      for (const op of ops) {
        if (!forceRetry && op.nextRetryAt) {
          const retryAtMs = Date.parse(op.nextRetryAt);
          if (Number.isFinite(retryAtMs) && retryAtMs > nowMs) {
            continue;
          }
        }
        const ref = doc(db, op.collectionName, op.docId);
        try {
          if (op.action === 'payment_collect' && op.payload) {
            const p = op.payload as {
              orderDocId: string;
              newEntries: PaymentLedgerEntry[];
              khataTx?: KhataTransaction;
              customerDocId?: string;
              customerCreateSeed?: Record<string, unknown>;
              completeOrderAfter?: boolean;
              actor: string;
              nowIso: string;
            };
            const orderRef = doc(db, 'orders', p.orderDocId);
            await runTransaction(db, async (tx) => {
              const orderSnap = await tx.get(orderRef);
              if (!orderSnap.exists()) {
                throw Object.assign(new Error('Order no longer exists for payment sync.'), {code: 'not-found'});
              }
              const liveOrder = normalizeOrderDoc(orderSnap.id, orderSnap.data() as Record<string, unknown>);
              const existingLedger = Array.isArray(liveOrder.paymentLedger) ? liveOrder.paymentLedger : [];
              const existingKeys = new Set(existingLedger.map((e) => e.idempotencyKey || e.id));
              const dedupedNew = (p.newEntries || []).filter(
                (e) => !existingKeys.has(e.idempotencyKey || e.id),
              );
              const mergedLedger = [...existingLedger, ...dedupedNew];
              const existingKhataIds = Array.isArray(liveOrder.khataTransactionIds)
                ? liveOrder.khataTransactionIds
                : [];

              let khataTxExists = false;
              let custSnapData: Record<string, unknown> | null = null;
              const khataRef = p.khataTx ? doc(db, 'khataTransactions', p.khataTx.id) : null;
              const custRef = p.customerDocId ? doc(db, 'customers', p.customerDocId) : null;
              if (khataRef) {
                const kSnap = await tx.get(khataRef);
                khataTxExists = kSnap.exists();
              }
              if (custRef) {
                const cSnap = await tx.get(custRef);
                custSnapData = cSnap.exists() ? (cSnap.data() as Record<string, unknown>) : null;
              }

              const addedCreditPkr = p.khataTx && !khataTxExists ? p.khataTx.amountPkr : 0;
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

              tx.update(orderRef, orderPatch);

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

              const trackPayload = stripUndefined({
                id: p.orderDocId,
                orderNumber: liveOrder.orderNumber,
                orderType: liveOrder.orderType,
                status: shouldComplete ? 'completed' : liveOrder.status,
                paymentMethod: methodDisplay,
                paymentStatus: summary.legacyPaymentStatus,
                paymentStateNormalized: summary.paymentStatusNormalized,
                paidPkr: summary.totalValidPaidPkr,
                remainingBalancePkr: summary.remainingBalancePkr,
                totalPkr: liveOrder.totalPkr,
                completedAt: shouldComplete ? liveOrder.completedAt || p.nowIso : liveOrder.completedAt,
                updatedAt: p.nowIso,
              });
              tx.set(doc(db, 'publicOrderTracking', p.orderDocId), trackPayload, {merge: true});
            });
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
              effectiveOrderPayload = await runTransaction(db, async (tx) => {
                const snap = await tx.get(ref);
                if (!snap.exists()) {
                  tx.set(ref, cleanPayload, {merge: true});
                  return cleanPayload;
                }
                const live = normalizeOrderDoc(snap.id, snap.data() as Record<string, unknown>);
                const guarded = guardAgainstStaleOrderSyncPatch(live, cleanPayload);
                if (!guarded) return null;
                tx.update(ref, guarded);
                return guarded;
              });
            } else {
              await setDoc(ref, cleanPayload, {merge: true});
            }
            if (op.collectionName === 'orders' && effectiveOrderPayload && (effectiveOrderPayload.status || cleanPayload.orderNumber)) {
              const trackDoc = stripUndefined({
                id: op.docId,
                orderNumber: effectiveOrderPayload.orderNumber ? String(effectiveOrderPayload.orderNumber) : undefined,
                orderType: effectiveOrderPayload.orderType,
                status: effectiveOrderPayload.status,
                paymentMethod: effectiveOrderPayload.paymentMethod,
                paymentStatus: effectiveOrderPayload.paymentStatus,
                paymentStateNormalized: effectiveOrderPayload.paymentStateNormalized,
                paidPkr: effectiveOrderPayload.paidPkr !== undefined ? Number(effectiveOrderPayload.paidPkr) : undefined,
                remainingBalancePkr:
                  effectiveOrderPayload.remainingBalancePkr !== undefined
                    ? Number(effectiveOrderPayload.remainingBalancePkr)
                    : undefined,
                totalPkr:
                  effectiveOrderPayload.totalPkr !== undefined ? Number(effectiveOrderPayload.totalPkr) : undefined,
                preparationStartedAt: effectiveOrderPayload.preparationStartedAt,
                preparationTargetMinutes: effectiveOrderPayload.preparationTargetMinutes,
                readyAt: effectiveOrderPayload.readyAt,
                completedAt: effectiveOrderPayload.completedAt,
                riderId: effectiveOrderPayload.riderId,
                riderName: effectiveOrderPayload.riderName,
                riderPhone: effectiveOrderPayload.riderPhone,
                updatedAt: String(effectiveOrderPayload.updatedAt || new Date().toISOString()),
              });
              void setDoc(doc(db, 'publicOrderTracking', op.docId), trackDoc, {merge: true}).catch(() => {});
            }
          } else if (op.action === 'update' && op.payload) {
            const cleanPayload = stripUndefined(op.payload);
            let effectiveOrderPatch: Record<string, unknown> | null = cleanPayload;
            if (op.collectionName === 'orders') {
              effectiveOrderPatch = await runTransaction(db, async (tx) => {
                const snap = await tx.get(ref);
                if (!snap.exists()) {
                  tx.set(ref, cleanPayload, {merge: true});
                  return cleanPayload;
                }
                const live = normalizeOrderDoc(snap.id, snap.data() as Record<string, unknown>);
                const guarded = guardAgainstStaleOrderSyncPatch(live, cleanPayload);
                if (!guarded) return null;
                tx.update(ref, guarded);
                return guarded;
              });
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
            if (op.collectionName === 'orders' && effectiveOrderPatch && effectiveOrderPatch.status) {
              const trackPatch = stripUndefined({
                id: op.docId,
                status: effectiveOrderPatch.status,
                paymentStatus: effectiveOrderPatch.paymentStatus,
                paymentStateNormalized: effectiveOrderPatch.paymentStateNormalized,
                paidPkr: effectiveOrderPatch.paidPkr !== undefined ? Number(effectiveOrderPatch.paidPkr) : undefined,
                remainingBalancePkr:
                  effectiveOrderPatch.remainingBalancePkr !== undefined
                    ? Number(effectiveOrderPatch.remainingBalancePkr)
                    : undefined,
                totalPkr:
                  effectiveOrderPatch.totalPkr !== undefined ? Number(effectiveOrderPatch.totalPkr) : undefined,
                completedAt: effectiveOrderPatch.completedAt,
                updatedAt: String(effectiveOrderPatch.updatedAt || new Date().toISOString()),
              });
              void setDoc(doc(db, 'publicOrderTracking', op.docId), trackPatch, {merge: true}).catch(() => {});
            }
          } else if (op.action === 'delete') {
            await deleteDoc(ref);
            if (op.collectionName === 'orders') {
              void deleteDoc(doc(db, 'publicOrderTracking', op.docId)).catch(() => {});
            }
          }
          await removeOfflineOp(op.id);
          syncedCount++;
          if (op.collectionName === 'orders') {
            setOrders((prev) =>
              prev.map((o) => (o.id === op.docId ? {...o, pendingSync: false} : o)),
            );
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
          const msgLower = msg.toLowerCase();
          if (
            code === 'permission-denied' ||
            code === 'invalid-argument' ||
            code === 'not-found' ||
            msgLower.includes('permission') ||
            msgLower.includes('insufficient')
          ) {
            await removeOfflineOp(op.id);
            queuedDocKeysRef.current.delete(`${op.collectionName}:${op.docId}`);
            if (op.collectionName === 'orders') {
              setOrders((prev) =>
                op.action === 'set'
                  ? prev.filter((o) => o.id !== op.docId)
                  : prev.map((o) => (o.id === op.docId ? {...o, pendingSync: false} : o)),
              );
            }
            droppedCount++;
          } else {
            await updateOfflineOpRetry(op.id, msg);
            if (!firstRetryError) firstRetryError = msg;
          }
        }
      }

      const remainingOps = await getOfflineOps();
      queuedDocKeysRef.current = new Set(remainingOps.map((op) => `${op.collectionName}:${op.docId}`));
      setPendingSyncCount(remainingOps.length);
      if (remainingOps.length === 0) {
        setLastSyncError(null);
      } else if (firstRetryError) {
        setLastSyncError(firstRetryError);
      }
      if (syncedCount > 0) {
        setLastSyncedAt(new Date().toISOString());
        pushToast('success', `Synced ${syncedCount} offline operation(s) to Firebase!`);
      } else if (droppedCount > 0) {
        pushToast('info', `Cleared ${droppedCount} outdated offline queue item(s).`);
      }
    } catch (outerErr) {
      const msg = outerErr instanceof Error ? outerErr.message : 'Cloud sync paused — retrying automatically.';
      setLastSyncError(msg);
    } finally {
      syncingRef.current = false;
      setIsSyncing(false);
    }
  }, [isOnline, canSyncCloud, pushToast]);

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
    if (pendingSyncCount <= 0 || !isOnline || !canSyncCloud) return;
    const immediateTimer = setTimeout(() => {
      void flushSyncQueue();
    }, 1200);
    const retryId = setInterval(() => {
      void flushSyncQueue();
    }, 4_000);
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

  const makeQueueOpId = (collectionName: string, docId: string, suffix = '') =>
    `${collectionName}_${docId}_${Date.now()}${suffix}_${Math.random().toString(36).slice(2, 7)}`;

  const withNetworkTimeout = <T,>(promise: Promise<T>, ms = 3500): Promise<T> =>
    Promise.race([
      promise,
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('network_timeout_offline_queue')), ms),
      ),
    ]);

  const safeSetDoc = useCallback(
    async (
      collectionName: string,
      docId: string,
      data: Record<string, unknown>,
      options?: {awaitCloud?: boolean},
    ) => {
      const isMainSettingsSave = collectionName === 'restaurantSettings' && docId === 'default';
      const rawClean = stripUndefined(data);
      const clean = isMainSettingsSave
        ? stripUndefined(toOperationalSettingsDoc(rawClean, settings.name || DEFAULT_SETTINGS.name))
        : rawClean;
      const privateSettingsPayload = isMainSettingsSave
        ? toPrivateSettingsDoc(rawClean, user?.email)
        : null;
      const offline = !isOnline || !canSyncCloud;
      // 0ms optimistic state update — every table, order, customer & rider change is instant
      applyOptimisticMutation(collectionName, docId, 'set', {
        ...(isMainSettingsSave ? rawClean : clean),
        ...(collectionName === 'orders' ? {firestoreDocId: docId} : {}),
        pendingSync: offline,
      });

      const isMenuFirestoreCollection =
        collectionName === 'menuCategories' ||
        collectionName === 'menuItems' ||
        collectionName === 'dailyOffers' ||
        collectionName === 'publicSettings' ||
        collectionName === 'menuManagers';

      if (isSupabaseActive() && !isMenuFirestoreCollection) {
        if (offline) {
          if (collectionName === 'orders') {
            await enqueueSupabaseOfflineOperation({
              idempotencyKey: String(clean.idempotencyKey || `${collectionName}:${docId}:${Date.now()}`),
              deviceId: getOrCreateDeviceId(),
              appRole: isWaiterStaff && !isCounterStaff ? 'waiter' : 'counter',
              operationType: 'create_order',
              entityType: 'orders',
              entityExternalId: docId,
              payload: {order: clean, items: Array.isArray(clean.items) ? clean.items : []},
            });
            setPendingSyncCount((c) => c + 1);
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
        try {
          await upsertCollectionDocSupabase(collectionName, docId, clean);
          setLastSyncedAt(new Date().toISOString());
        } catch (err) {
          recordOpsError(`set_${collectionName}`, err);
          pushToast('error', formatSupabaseFriendlyError(err));
          if (options?.awaitCloud) throw err;
        }
        return;
      }

      if (!isMenuFirestoreCollection && !isSupabaseActive()) {
        const cfgErr =
          getOperationalBackendConfigError() ||
          `Operational backend (Supabase) is not configured for writing "${collectionName}".`;
        recordOpsError(`set_${collectionName}`, new Error(cfgErr));
        pushToast('error', cfgErr);
        if (options?.awaitCloud) throw new Error(cfgErr);
        return;
      }

      if (offline) {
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
          if (collectionName === 'orders') {
            applyOptimisticMutation('orders', docId, 'update', {
              firestoreDocId: docId,
              pendingSync: false,
            });
          }
          if (collectionName === 'orders' && clean.orderNumber && clean.status) {
            const trackDoc = stripUndefined({
              id: docId,
              orderNumber: String(clean.orderNumber),
              orderType: clean.orderType || 'delivery',
              status: clean.status,
              paymentMethod: clean.paymentMethod || 'Cash',
              paymentStatus: clean.paymentStatus || 'unpaid',
              paymentStateNormalized: clean.paymentStateNormalized,
              paymentVerificationStatus: clean.paymentVerificationStatus,
              paidPkr: typeof clean.paidPkr === 'number' ? clean.paidPkr : undefined,
              remainingBalancePkr:
                typeof clean.remainingBalancePkr === 'number' ? clean.remainingBalancePkr : undefined,
              totalPkr: Number(clean.totalPkr ?? 0) || 0,
              tableId: clean.tableId,
              tableLabel: clean.tableLabel,
              guestCount: typeof clean.guestCount === 'number' ? clean.guestCount : undefined,
              preparationStartedAt: clean.preparationStartedAt,
              preparationTargetMinutes: clean.preparationTargetMinutes,
              readyAt: clean.readyAt,
              completedAt: clean.completedAt,
              riderId: clean.riderId,
              riderName: clean.riderName,
              riderPhone: clean.riderPhone,
              deliveryLat: typeof clean.deliveryLat === 'number' ? clean.deliveryLat : undefined,
              deliveryLng: typeof clean.deliveryLng === 'number' ? clean.deliveryLng : undefined,
              updatedAt: String(clean.updatedAt || new Date().toISOString()),
            });
            void setDoc(doc(db, 'publicOrderTracking', docId), trackDoc, {merge: true}).catch(() => {});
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
    [isOnline, canSyncCloud, applyOptimisticMutation, refreshPendingCount, pushToast, settings, user, isAuthorizedAdmin],
  );

  const safeUpdateDoc = useCallback(
    async (collectionName: string, docId: string, data: Record<string, unknown>) => {
      const clean = stripUndefined(data);
      const offline = !isOnline || !canSyncCloud;
      // 0ms optimistic state update
      applyOptimisticMutation(collectionName, docId, 'update', {
        ...clean,
        pendingSync: offline,
      });

      if (offline) {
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

      // If an order creation write for this docId is currently in flight, wait for it so updateDoc never races ahead of setDoc
      if (collectionName === 'orders') {
        const pendingCreate = inFlightOrderWritesRef.current.get(docId);
        if (pendingCreate) {
          await pendingCreate.catch(() => {});
        }
      }

      // Non-blocking background cloud sync
      const matchedOrder =
        collectionName === 'orders'
          ? orders.find((o) => o.id === docId || o.firestoreDocId === docId)
          : undefined;
      const isMenuFirestoreCollection =
        collectionName === 'menuCategories' ||
        collectionName === 'menuItems' ||
        collectionName === 'dailyOffers' ||
        collectionName === 'publicSettings' ||
        collectionName === 'menuManagers';

      if (isSupabaseActive() && !isMenuFirestoreCollection) {
        try {
          await upsertCollectionDocSupabase(collectionName, docId, {
            ...(matchedOrder || {}),
            ...clean,
          });
          setLastSyncedAt(new Date().toISOString());
        } catch (err) {
          recordOpsError(`update_${collectionName}`, err);
          pushToast('error', formatSupabaseFriendlyError(err));
        }
        return;
      }

      if (!isMenuFirestoreCollection && !isSupabaseActive()) {
        const cfgErr =
          getOperationalBackendConfigError() ||
          `Operational backend (Supabase) is not configured for updating "${collectionName}".`;
        recordOpsError(`update_${collectionName}`, new Error(cfgErr));
        pushToast('error', cfgErr);
        return;
      }

      void withNetworkTimeout(updateDoc(doc(db, collectionName, docId), clean), 12000)
        .then(() => {
          if (collectionName === 'orders') {
            const merged = {...(matchedOrder || {}), ...clean};
            if (merged.orderNumber && merged.status) {
              const trackDoc = stripUndefined({
                id: docId,
                orderNumber: String(merged.orderNumber),
                orderType: merged.orderType || 'delivery',
                status: merged.status,
                paymentMethod: merged.paymentMethod || 'Cash',
                paymentStatus: merged.paymentStatus || 'unpaid',
                paymentStateNormalized: merged.paymentStateNormalized,
                paymentVerificationStatus: merged.paymentVerificationStatus,
                paidPkr: typeof merged.paidPkr === 'number' ? merged.paidPkr : undefined,
                remainingBalancePkr:
                  typeof merged.remainingBalancePkr === 'number' ? merged.remainingBalancePkr : undefined,
                totalPkr: Number(merged.totalPkr ?? 0) || 0,
                tableId: merged.tableId,
                tableLabel: merged.tableLabel,
                guestCount: typeof merged.guestCount === 'number' ? merged.guestCount : undefined,
                preparationStartedAt: merged.preparationStartedAt,
                preparationTargetMinutes: merged.preparationTargetMinutes,
                readyAt: merged.readyAt,
                completedAt: merged.completedAt,
                riderId: merged.riderId,
                riderName: merged.riderName,
                riderPhone: merged.riderPhone,
                deliveryLat: typeof merged.deliveryLat === 'number' ? merged.deliveryLat : undefined,
                deliveryLng: typeof merged.deliveryLng === 'number' ? merged.deliveryLng : undefined,
                updatedAt: String(clean.updatedAt || new Date().toISOString()),
              });
              void setDoc(doc(db, 'publicOrderTracking', docId), trackDoc, {merge: true}).catch(() => {});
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
    [isOnline, canSyncCloud, applyOptimisticMutation, refreshPendingCount, orders, pushToast, isOwner, isCounterStaff, currentAuthRecord],
  );

  const safeDeleteDoc = useCallback(
    async (collectionName: string, docId: string) => {
      if (!collectionName || !docId) {
        throw new Error('Invalid record identifier.');
      }
      if (!isOnline || !user || !user.emailVerified) {
        applyOptimisticMutation(collectionName, docId, 'delete');
        await enqueueOfflineOp({
          id: makeQueueOpId(collectionName, docId, '_del'),
          idempotencyKey: `${collectionName}:${docId}:del:${Date.now()}`,
          collectionName,
          docId,
          action: 'delete',
          createdAt: new Date().toISOString(),
        });
        await refreshPendingCount();
        return;
      }

      const isMenuFirestoreCollection =
        collectionName === 'menuCategories' ||
        collectionName === 'menuItems' ||
        collectionName === 'dailyOffers' ||
        collectionName === 'publicSettings' ||
        collectionName === 'menuManagers';

      if (isSupabaseActive() && !isMenuFirestoreCollection) {
        try {
          await deleteCollectionDocSupabase(collectionName, docId);
          applyOptimisticMutation(collectionName, docId, 'delete');
          setLastSyncedAt(new Date().toISOString());
        } catch (err) {
          recordOpsError(`delete_${collectionName}`, err);
          throw err;
        }
        return;
      }

      if (!isMenuFirestoreCollection && !isSupabaseActive()) {
        const cfgErr =
          getOperationalBackendConfigError() ||
          `Operational backend (Supabase) is not configured for deleting "${collectionName}".`;
        recordOpsError(`delete_${collectionName}`, new Error(cfgErr));
        throw new Error(cfgErr);
      }

      try {
        await withNetworkTimeout(deleteDoc(doc(db, collectionName, docId)), 8000);
        applyOptimisticMutation(collectionName, docId, 'delete');
        setLastSyncedAt(new Date().toISOString());
      } catch (err) {
        if (isTransientNetworkError(err)) {
          applyOptimisticMutation(collectionName, docId, 'delete');
          await enqueueOfflineOp({
            id: makeQueueOpId(collectionName, docId, '_del'),
            idempotencyKey: `${collectionName}:${docId}:del:${Date.now()}`,
            collectionName,
            docId,
            action: 'delete',
            createdAt: new Date().toISOString(),
          });
          await refreshPendingCount();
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
        throw new Error('Only the verified Super Admin may archive/delete orders.');
      }
      if (!order?.id) {
        throw new Error('Cannot archive order: missing order ID.');
      }
      const cleanReason = (reason || 'Admin archived/soft-deleted order').trim().slice(0, 400);
      if (cleanReason.length < 3) {
        throw new Error('Please enter a valid deletion/archive reason (at least 3 characters).');
      }
      const statusLower = String(order.status || '').toLowerCase();
      const payLower = String(order.paymentStatus || '').toLowerCase();
      if (payLower === 'paid' || statusLower === 'completed' || Number(order.paidPkr || 0) > 0) {
        throw new Error(
          'Financial record protection: paid or completed orders cannot be deleted. Use audited cancel/refund override to preserve accounting history.',
        );
      }
      if (deletingOrderIdsRef.current.has(order.id)) {
        return;
      }
      deletingOrderIdsRef.current.add(order.id);
      try {
        const nowIso = new Date().toISOString();
        const actor = user?.email || adminProfile?.email || 'admin';

        if (isSupabaseActive() && auth.currentUser) {
          const idToken = await auth.currentUser.getIdToken();
          const res = await softDeleteOrderViaServerProxy({
            firebaseIdToken: idToken,
            orderId: order.firestoreDocId || order.id,
            reason: cleanReason,
          });
          setOrders((prev) => {
            const next = prev.map((o) =>
              o.id === order.id
                ? {
                    ...o,
                    deletedAt: res.deletedAt || nowIso,
                    deletedBy: res.deletedBy || actor,
                    deleteReason: res.deleteReason || cleanReason,
                    updatedBy: actor,
                    updatedAt: res.deletedAt || nowIso,
                  }
                : o,
            );
            ordersRef.current = next;
            if (activeAdminCacheUidRef.current) {
              void saveAdminOrderCache(activeAdminCacheUidRef.current, {
                orders: next,
                pagination: {
                  loadedPages: Math.max(1, Math.ceil(next.length / 350)),
                  pageSize: 350,
                  hasMore: hasMoreOrders,
                  totalKnown: ordersTotalCount ?? next.length,
                },
                lastSyncedAt: new Date().toISOString(),
              });
            }
            return next;
          });
          if (order.tableId) {
            setTables((prev) =>
              prev.map((t) =>
                t.id === order.tableId && t.activeOrderId === order.id
                  ? {...t, status: 'free', guestCount: 0, activeOrderId: undefined, serverName: undefined}
                  : t,
              ),
            );
          }
          pushToast('success', `Order #${order.orderNumber} safely archived (soft-deleted) with audit trail.`);
          return;
        }

        const auditId = `audit_softdel_ord_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        await safeSetDoc('auditLogs', auditId, {
          id: auditId,
          action: 'order_soft_deleted',
          entityType: 'order',
          entityId: order.id,
          summary: `Soft-deleted order #${order.orderNumber}`,
          details: `Status before delete: ${order.status}, reason: ${cleanReason}`,
          actorEmail: actor,
          actorUid: user?.uid || '',
          createdAt: nowIso,
        });
        await safeUpdateDoc('orders', order.id, {
          deletedAt: nowIso,
          deletedBy: actor,
          deleteReason: cleanReason,
          notes: [order.notes, `[SOFT_DELETED ${nowIso} by ${actor}: ${cleanReason}]`].filter(Boolean).join(' | '),
          updatedBy: actor,
          updatedAt: nowIso,
        });
        if (order.tableId) {
          const linkedTable = tables.find((t) => t.id === order.tableId);
          if (linkedTable && linkedTable.activeOrderId === order.id) {
            await safeUpdateDoc('tables', order.tableId, {
              status: 'free',
              guestCount: 0,
              activeOrderId: '',
              serverName: '',
              updatedAt: nowIso,
            });
          }
        }
        pushToast('success', `Order #${order.orderNumber} safely archived (soft-deleted) with audit trail.`);
      } finally {
        deletingOrderIdsRef.current.delete(order.id);
      }
    },
    [isOwner, isAuthorizedAdmin, user, adminProfile, safeSetDoc, safeUpdateDoc, tables, pushToast, hasMoreOrders, ordersTotalCount],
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
    if (isSupabaseActive()) return;
    if (getActiveBackendProvider() === 'supabase') {
      const cfgErr = getOperationalBackendConfigError();
      if (cfgErr) {
        recordOpsError('supabase_env_config', new Error(cfgErr));
      }
      // Keep Firebase menu catalog live for Admin/Counter/Waiter without touching denied operational collections
      if (!authReady) return;
      const unsubsMenu: (() => void)[] = [];
      unsubsMenu.push(
        onSnapshot(
          query(collection(db, 'menuCategories'), limit(100)),
          (snap) => {
            const list = snap.docs
              .map((d) => {
                const raw = d.data() as Record<string, unknown>;
                return {
                  ...(raw as unknown as MenuCategory),
                  id: d.id,
                  name: String(raw.name || d.id),
                  sortOrder: Number(raw.sortOrder ?? 999) || 0,
                  active: raw.active !== false,
                };
              })
              .sort((a, b) => a.sortOrder - b.sortOrder);
            setCategories(list);
          },
          () => {},
        ),
      );
      unsubsMenu.push(
        onSnapshot(
          query(collection(db, 'menuItems'), limit(300)),
          (snap) => {
            const list = snap.docs.map((d) => {
              const raw = d.data() as Record<string, unknown>;
              return applyDefaultCatalogVariants({
                ...(raw as unknown as MenuItem),
                id: d.id,
                name: String(raw.name || d.id),
                categoryId: String(raw.categoryId || ''),
                categoryName: String(raw.categoryName || ''),
                pricePkr: Number(raw.pricePkr ?? raw.price ?? 0) || 0,
                available: raw.available !== false,
              });
            });
            setMenuItems(list);
          },
          () => {},
        ),
      );
      unsubsMenu.push(
        onSnapshot(
          doc(db, 'publicSettings', 'default'),
          (snap) => {
            if (!snap.exists()) return;
            const d = snap.data() as Partial<RestaurantSettings>;
            setSettings((prev) => ({
              ...DEFAULT_SETTINGS,
              ...prev,
              ...d,
              id: 'default',
            }));
          },
          () => {},
        ),
      );
      return () => {
        for (const u of unsubsMenu) {
          try {
            u();
          } catch {
            // ignore teardown error
          }
        }
      };
    }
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
    const unsubs: (() => void)[] = [];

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
          const mapped = snap.docs.map((d) => {
            const raw = d.data() as Record<string, unknown>;
            return mapper ? mapper(d.id, raw) : ({id: d.id, ...raw} as T);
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
        },
        (err) => {
          const code = (err as {code?: string})?.code;
          if (code === 'failed-precondition') {
            console.warn(
              `Firestore listener (${path}) requires a composite index or precondition:`,
              err.message,
            );
            logFirestoreDiagnostic(OperationType.LIST, path, err);
            return;
          }
          if (code === 'unavailable' || code === 'cancelled') {
            console.warn(`Firestore listener (${path}) waiting for network:`, err.message);
            return;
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
      if (disposed || secondaryAttached) return;
      secondaryAttached = true;

      listen<MenuCategory>(
        'menuCategories',
        query(collection(db, 'menuCategories'), limit(100)),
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
        query(collection(db, 'menuItems'), limit(300)),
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
          query(collection(db, 'riders'), limit(100)),
          setRiders,
          (id, d) => ({
            ...(d as unknown as RiderRecord),
            id,
            lastSeenAt: toSafeIsoString(d.lastSeenAt) || undefined,
          }),
        );
        listen<RiderAssignment>(
          'riderAssignments',
          query(collection(db, 'riderAssignments'), orderBy('assignedAt', 'desc'), limit(150)),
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
          query(collection(db, 'notifications'), orderBy('createdAt', 'desc'), limit(100)),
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
          query(collection(db, 'customers'), limit(300)),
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
        listen<KhataTransaction>(
          'khataTransactions',
          query(collection(db, 'khataTransactions'), orderBy('createdAt', 'desc'), limit(300)),
          setKhataTransactions,
          (id, d) => ({
            ...(d as unknown as KhataTransaction),
            id,
            createdAt: toSafeIsoString(d.createdAt),
          }),
          (a, b) => compareDateDesc(a.createdAt, b.createdAt),
        );
      }

      // Admin-only collections (strictly blocked for Counter & Waiter roles)
      if (canAttachAdmin) {
        listen<AdminUser>('admins', query(collection(db, 'admins'), limit(50)), setAdmins);
        listen<AuthorizedStaffEmail>(
          'authorizedEmails',
          query(collection(db, 'authorizedEmails'), limit(150)),
          setAuthorizedEmails,
          (id, d) => ({
            ...(d as unknown as AuthorizedStaffEmail),
            id,
            email: String(d.email || id),
            createdAt: toSafeIsoString(d.createdAt) || '',
            updatedAt: toSafeIsoString(d.updatedAt) || '',
            lastLoginAt: toSafeIsoString(d.lastLoginAt) || undefined,
            lastActivityAt: toSafeIsoString(d.lastActivityAt) || undefined,
          }),
          (a, b) => compareDateDesc(a.updatedAt, b.updatedAt),
        );
        listen<PermissionAuditLog>(
          'permissionAuditLogs',
          query(collection(db, 'permissionAuditLogs'), orderBy('createdAt', 'desc'), limit(150)),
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
          query(collection(db, 'securityAlerts'), orderBy('lastAttemptAt', 'desc'), limit(50)),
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
          query(collection(db, 'riderDevices'), limit(150)),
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
        listen<HeldSale>('heldSales', query(collection(db, 'heldSales'), limit(50)), setHeldSales);
        listen<WaiterRecord>(
          'waiters',
          query(collection(db, 'waiters'), orderBy('createdAt', 'desc'), limit(100)),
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
          query(collection(db, 'deviceSyncState'), limit(60)),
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
          query(collection(db, 'riderSOS'), limit(50)),
          setRiderSOS,
          (id, d) => ({...(d as unknown as RiderSOS), id, createdAt: toSafeIsoString(d.createdAt)}),
          (a, b) => compareDateDesc(a.createdAt, b.createdAt),
        );
        listen<InventoryItem>(
          'inventoryItems',
          query(collection(db, 'inventoryItems'), limit(250)),
          setInventoryItems,
        );
        listen<StockMovement>(
          'stockMovements',
          query(collection(db, 'stockMovements'), limit(200)),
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
          query(collection(db, 'suppliers'), limit(100)),
          setSuppliers,
        );
        listen<ExpenseRecord>(
          'expenses',
          query(collection(db, 'expenses'), orderBy('createdAt', 'desc'), limit(200)),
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
          query(collection(db, 'cashSessions'), limit(50)),
          setCashSessions,
          (id, d) => ({
            ...(d as unknown as CashSession),
            id,
            openedAt: toSafeIsoString(d.openedAt),
            closedAt: toSafeIsoString(d.closedAt) || undefined,
          }),
          (a, b) => compareDateDesc(a.openedAt, b.openedAt),
        );
        listen<StaffMember>('staff', query(collection(db, 'staff'), limit(100)), setStaff);
        listen<AttendanceRecord>(
          'attendance',
          query(collection(db, 'attendance'), limit(300)),
          setAttendance,
          undefined,
          (a, b) => String(b.dateKey || '').localeCompare(String(a.dateKey || '')),
        );
        listen<BackupLog>(
          'backupLogs',
          query(collection(db, 'backupLogs'), limit(50)),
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

    // Wave 1: lightweight core operational listeners so Firestore Watch Stream completes handshake quickly
    unsubs.push(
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
          attachSecondaryListeners();
          const code = (err as {code?: string})?.code;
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
      query(collection(db, 'floors'), limit(30)),
      setFloors,
      undefined,
      (a, b) => (a.sortOrder || 0) - (b.sortOrder || 0),
    );
    listen<DiningTable>('tables', query(collection(db, 'tables'), limit(100)), setTables);
    const isWaiterOnlyListener = canAttachWaiter && !canAttachAdmin && !canAttachCounter;
    listen<OrderRecord>(
      'orders',
      isWaiterOnlyListener
        ? query(collection(db, 'orders'), where('orderType', '==', 'dine_in'), orderBy('createdAt', 'desc'), limit(250))
        : query(collection(db, 'orders'), orderBy('createdAt', 'desc'), limit(250)),
      setOrders,
      normalizeOrderDoc,
      (a, b) => compareDateDesc(a.createdAt, b.createdAt),
    );
    listen<PrintJob>(
      'printJobs',
      query(collection(db, 'printJobs'), orderBy('createdAt', 'desc'), limit(100)),
      setPrintJobs,
      (id, d) => ({...(d as unknown as PrintJob), id, createdAt: toSafeIsoString(d.createdAt)}),
      (a, b) => compareDateDesc(a.createdAt, b.createdAt),
    );

    const wave2Timer = setTimeout(attachSecondaryListeners, 600);

    return () => {
      disposed = true;
      clearTimeout(wave2Timer);
      for (const u of unsubs) {
        try {
          u();
        } catch {
          // Ignore safe teardown errors during rapid sign-out or unmount
        }
      }
    };
  }, [authReady, isAuthorizedAdmin, isCounterStaff, isApprovedWaiter, disableAutoPrint, waiterProfile?.status, userUid, userEmailVerified, pushToast]);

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

  // Persist workspace snapshot locally for <1.5s instant cold launch & offline work
  useEffect(() => {
    if (!isAuthorizedAdmin && !disableAutoPrint) return;
    const timer = setTimeout(() => {
      writeWorkspaceSnapshot({
        settings,
        admins,
        categories,
        menuItems,
        floors,
        tables,
        heldSales,
        orders,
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
        staff,
        attendance,
        notifications,
        backupLogs,
        lastSyncedAt,
        savedAt: new Date().toISOString(),
      });
    }, 350);
    return () => clearTimeout(timer);
  }, [
    isAuthorizedAdmin,
    disableAutoPrint,
    settings,
    admins,
    categories,
    menuItems,
    floors,
    tables,
    heldSales,
    orders,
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

      let nextRevision = (order.orderRevision || 1) + 1;
      let nextStatus: OrderRecord['status'] =
        order.status === 'dispatched' || order.status === 'delivered' ? order.status : 'ready';
      let liveOrderForPush = {...order, id: orderDocId};

      try {
        if (isSupabaseActive()) {
          if (
            order.riderId &&
            order.riderId !== rider.id &&
            options?.allowReassign === false
          ) {
            pushToast(
              'warning',
              `Order #${order.orderNumber} is already assigned to ${order.riderName || order.riderId}. Confirm reassignment first.`,
            );
            return;
          }
          try {
            await assignRiderAtomicSupabase(orderDocId, rider.id);
          } catch (directAssignErr) {
            if (auth.currentUser) {
              const idToken = await auth.currentUser.getIdToken().catch(() => '');
              if (idToken) {
                await assignRiderViaServerProxy(idToken, {
                  orderId: orderDocId,
                  riderId: rider.id,
                  allowReassign: options?.allowReassign !== false,
                });
              } else {
                throw directAssignErr;
              }
            } else {
              throw directAssignErr;
            }
          }
          // Immediate optimistic local sync across Counter & Admin + background DB refresh
          setOrders((prev) =>
            prev.map((o) =>
              o.id === order.id || o.orderNumber === order.orderNumber
                ? {
                    ...o,
                    status: o.status === 'delivered' || o.status === 'completed' ? o.status : 'dispatched',
                    riderId: rider.id,
                    riderName: rider.name,
                    dispatchedAt: o.dispatchedAt || nowIso,
                    updatedAt: nowIso,
                  }
                : o,
            ),
          );
          pushToast('success', `Rider ${rider.name} assigned to #${order.orderNumber}.`);
          void refreshOrdersNow();
          return;
        }
        if (isOnline && canSyncCloud) {
          const txResult = await runTransaction(db, async (tx) => {
            const orderRef = doc(db, 'orders', orderDocId);
            const assignRef = doc(db, 'riderAssignments', assignId);
            const riderRef = doc(db, 'riders', rider.id);

            const orderSnap = await tx.get(orderRef);
            if (!orderSnap.exists()) {
              throw new Error(`Order #${order.orderNumber} no longer exists in Firestore.`);
            }
            const liveOrder = normalizeOrderDoc(orderSnap.id, orderSnap.data() as Record<string, unknown>);
            if (liveOrder.status === 'completed' || liveOrder.status === 'cancelled') {
              throw new Error(`Order #${liveOrder.orderNumber} is already ${liveOrder.status}.`);
            }
            if (
              liveOrder.riderId &&
              liveOrder.riderId !== rider.id &&
              options?.allowReassign === false
            ) {
              throw new Error(
                `Order #${liveOrder.orderNumber} was already assigned to ${liveOrder.riderName || liveOrder.riderId}.`,
              );
            }

            const prevRiderRef =
              liveOrder.riderId && liveOrder.riderId !== rider.id
                ? doc(db, 'riders', liveOrder.riderId)
                : null;

            const [riderSnap, prevRiderSnap] = await Promise.all([
              tx.get(riderRef),
              prevRiderRef ? tx.get(prevRiderRef) : Promise.resolve(null),
            ]);

            if (!riderSnap.exists()) {
              throw new Error(`Rider ${rider.name} does not exist in Firestore and cannot be assigned.`);
            }
            const liveRider = riderSnap.data() as RiderRecord;
            if (liveRider.status !== 'approved') {
              throw new Error(`Rider ${liveRider.name || rider.name} is not approved.`);
            }

            const computedRevision = (liveOrder.orderRevision || 1) + 1;
            const computedStatus: OrderRecord['status'] =
              liveOrder.status === 'dispatched' || liveOrder.status === 'delivered'
                ? liveOrder.status
                : 'ready';
            const liveOnlinePaid = isVerifiedOnlinePaid(liveOrder);
            const liveIsCod =
              !liveOnlinePaid &&
              liveOrder.paymentStatus !== 'paid' &&
              (!liveOrder.paymentMethod || liveOrder.paymentMethod.toLowerCase().includes('cash'));

            const assignmentPayload: RiderAssignment = {
              id: assignId,
              orderId: orderDocId,
              orderNumber: liveOrder.orderNumber,
              riderId: rider.id,
              riderName: rider.name,
              riderPhone: rider.phone,
              customerName: liveOrder.customerName,
              customerPhone: liveOrder.customerPhone || '',
              deliveryAddress: liveOrder.deliveryAddress || 'Address not provided',
              deliveryLat: liveOrder.deliveryLat,
              deliveryLng: liveOrder.deliveryLng,
              deliveryInstructions: liveOrder.deliveryInstructions,
              itemsSummary,
              riderLat: rider.lastLat,
              riderLng: rider.lastLng,
              riderLocationUpdatedAt: rider.lastSeenAt,
              paymentMethod: liveOrder.paymentMethod,
              paymentStatus: liveOrder.paymentStatus === 'refunded' ? 'unpaid' : liveOrder.paymentStatus,
              totalPkr: liveOrder.totalPkr,
              status: 'assigned',
              cashHandoverStatus: liveIsCod ? 'pending_collection' : 'not_applicable',
              assignedAt: nowIso,
              updatedAt: nowIso,
            };

            if (prevRiderRef && prevRiderSnap && prevRiderSnap.exists()) {
              const prevData = prevRiderSnap.data() as RiderRecord;
              if (prevData.activeOrderId === orderDocId) {
                tx.update(prevRiderRef, {activeOrderId: '', updatedAt: nowIso});
              }
            }

            tx.set(assignRef, stripUndefined(assignmentPayload as unknown as Record<string, unknown>));
            tx.update(
              orderRef,
              stripUndefined({
                riderId: rider.id,
                riderName: rider.name,
                riderPhone: rider.phone,
                status: computedStatus,
                operationalState: 'ASSIGNED_TO_RIDER',
                paymentState: liveOnlinePaid
                  ? 'ONLINE_PAID_VERIFIED'
                  : liveOrder.paymentStatus === 'paid'
                    ? 'PAID_COMPLETE'
                    : liveIsCod
                      ? 'COD_PENDING_COLLECTION'
                      : 'UNPAID',
                incompleteReason: '',
                orderRevision: computedRevision,
                updatedBy: actor,
                updatedAt: nowIso,
              }),
            );
            tx.update(riderRef, {activeOrderId: orderDocId, updatedAt: nowIso});

            return {
              computedRevision,
              computedStatus,
              liveOrder,
            };
          });

          nextRevision = txResult.computedRevision;
          nextStatus = txResult.computedStatus;
          liveOrderForPush = txResult.liveOrder;

          // Non-fatal publicOrderTracking sync outside the atomic assignment transaction
          void setDoc(
            doc(db, 'publicOrderTracking', orderDocId),
            stripUndefined({
              id: orderDocId,
              orderNumber: txResult.liveOrder.orderNumber,
              orderType: txResult.liveOrder.orderType,
              status: txResult.computedStatus,
              paymentMethod: txResult.liveOrder.paymentMethod || 'Cash on Delivery',
              paymentStatus: txResult.liveOrder.paymentStatus || 'unpaid',
              totalPkr: txResult.liveOrder.totalPkr,
              riderId: rider.id,
              riderName: rider.name,
              riderPhone: rider.phone,
              riderLat: rider.lastLat,
              riderLng: rider.lastLng,
              riderLocationUpdatedAt: rider.lastSeenAt,
              deliveryLat: txResult.liveOrder.deliveryLat,
              deliveryLng: txResult.liveOrder.deliveryLng,
              updatedAt: nowIso,
            }),
            {merge: true},
          ).catch(() => {});
        } else {
          if (order.riderId && order.riderId !== rider.id) {
            await safeUpdateDoc('riders', order.riderId, {
              activeOrderId: '',
              updatedAt: nowIso,
            }).catch(() => {});
          }
          const assignment: RiderAssignment = {
            id: assignId,
            orderId: orderDocId,
            orderNumber: order.orderNumber,
            riderId: rider.id,
            riderName: rider.name,
            riderPhone: rider.phone,
            customerName: order.customerName,
            customerPhone: order.customerPhone || '',
            deliveryAddress: order.deliveryAddress || 'Address not provided',
            deliveryLat: order.deliveryLat,
            deliveryLng: order.deliveryLng,
            deliveryInstructions: order.deliveryInstructions,
            itemsSummary,
            riderLat: rider.lastLat,
            riderLng: rider.lastLng,
            riderLocationUpdatedAt: rider.lastSeenAt,
            paymentMethod: order.paymentMethod,
            paymentStatus: order.paymentStatus === 'refunded' ? 'unpaid' : order.paymentStatus,
            totalPkr: order.totalPkr,
            status: 'assigned',
            cashHandoverStatus: isCod ? 'pending_collection' : 'not_applicable',
            assignedAt: nowIso,
            updatedAt: nowIso,
          };
          await safeSetDoc('riderAssignments', assignId, assignment as unknown as Record<string, unknown>);
          await safeUpdateDoc('orders', orderDocId, {
            riderId: rider.id,
            riderName: rider.name,
            riderPhone: rider.phone,
            status: nextStatus,
            operationalState: 'ASSIGNED_TO_RIDER',
            paymentState: isOnlinePaid
              ? 'ONLINE_PAID_VERIFIED'
              : isCod
                ? 'COD_PENDING_COLLECTION'
                : 'UNPAID',
            orderRevision: nextRevision,
            updatedBy: actor,
            updatedAt: nowIso,
          });
          await safeUpdateDoc('riders', rider.id, {activeOrderId: orderDocId, updatedAt: nowIso});
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to assign rider.';
        pushToast('error', msg);
        return;
      }

      // Strictly privacy-safe pre-accept notification payload (NEVER includes customer phone or address)
      const safePush = buildSafeRiderAssignmentPushPayload({
        order: liveOrderForPush,
        assignmentId: assignId,
        riderId: rider.id,
        eventId: `push_${orderDocId}_r${nextRevision}_${rider.id}`,
      });
      const notifId = safePush.eventId;
      await safeSetDoc('notifications', notifId, {
        id: notifId,
        idempotencyKey: safePush.eventId,
        type: 'order_assigned',
        title: safePush.title,
        message: safePush.body,
        channel: 'rider_app',
        orderId: orderDocId,
        riderId: rider.id,
        recipientPhone: rider.phone,
        targetAudience: 'riders',
        status: 'sent',
        deliveryMode: 'realtime_fallback',
        attempts: 1,
        read: false,
        createdAt: nowIso,
        updatedAt: nowIso,
      });

      // Attempt real FCM HTTP v1 push via authenticated backend endpoint (with honest delivery status logging)
      if (isOnline && user) {
        try {
          const idToken = await user.getIdToken();
          const resp = await fetch('/api/notifications/rider-push', {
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
              title: safePush.title,
              body: safePush.body,
            }),
          });
          if (resp.ok) {
            const pushResult = (await resp.json()) as {
              delivered?: boolean;
              deliveryMode?: 'fcm_push' | 'unconfigured' | 'no_tokens' | 'realtime_fallback' | 'failed';
              status?: 'succeeded' | 'failed';
              reason?: string;
            };
            await safeUpdateDoc('notifications', notifId, {
              status: pushResult.delivered ? 'sent' : 'failed',
              deliveryMode: pushResult.deliveryMode === 'fcm_push' ? 'fcm_push' : 'failed',
              deliveryError: pushResult.reason || '',
              updatedAt: new Date().toISOString(),
            });
          } else {
            const errText = await resp.text().catch(() => '');
            await safeUpdateDoc('notifications', notifId, {
              deliveryMode: 'realtime_fallback',
              deliveryError: `Push API HTTP ${resp.status}: ${errText.slice(0, 140)}`,
              updatedAt: new Date().toISOString(),
            });
          }
        } catch (pushErr) {
          await safeUpdateDoc('notifications', notifId, {
            deliveryMode: 'realtime_fallback',
            deliveryError:
              pushErr instanceof Error
                ? `Push API unreachable (${pushErr.message.slice(0, 120)}); real-time sync active.`
                : 'Push API unreachable; real-time sync active.',
            updatedAt: new Date().toISOString(),
          }).catch(() => {});
        }
      }

      await safeSetDoc(`orders/${orderDocId}/events`, `evt_${Date.now()}`, {
        action: 'rider_assigned',
        note: `Assigned to ${rider.name} (${rider.phone || 'no phone'}) · Status: ${nextStatus} · Awaiting rider accept`,
        actorEmail: actor,
        createdAt: nowIso,
      });
      pushToast('success', `Rider ${rider.name} assigned to ${liveOrderForPush.orderNumber} (awaiting rider acceptance).`);
    },
    [
      safeSetDoc,
      safeUpdateDoc,
      isOnline,
      canSyncCloud,
      isCounterAuthorized,
      isAuthorizedAdmin,
      user,
      adminProfile,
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
        const result = await runTransaction(db, async (tx) => {
          const assignRef = doc(db, 'riderAssignments', assignment.id);
          const orderRef = doc(db, 'orders', assignment.orderId);
          const assignSnap = await tx.get(assignRef);
          if (!assignSnap.exists()) {
            throw new Error('Rider assignment record not found.');
          }
          const currentAssign = assignSnap.data() as RiderAssignment;
          if (currentAssign.cashHandoverStatus === 'received_at_counter') {
            return {alreadyConfirmed: true as const};
          }

          const orderSnap = await tx.get(orderRef);
          const currentOrder = orderSnap.exists() ? (orderSnap.data() as OrderRecord) : null;

          tx.update(assignRef, {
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

          if (currentOrder) {
            const orderTotal = Math.max(0, Math.round(Number(currentOrder.totalPkr || expectedAmount)));
            const nextPaid = Math.min(orderTotal, confirmedAmount);
            const nextPaymentStatus: OrderRecord['paymentStatus'] =
              !isDisputed && nextPaid >= orderTotal
                ? 'paid'
                : nextPaid > 0
                  ? 'partial'
                  : 'unpaid';
            const existingLedger = Array.isArray(currentOrder.paymentLedger)
              ? currentOrder.paymentLedger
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

            tx.update(
              orderRef,
              stripUndefined({
                status: evalCod.legacyOrderStatus,
                completedAt: !evalCod.hasDiscrepancy
                  ? currentOrder.completedAt || nowIso
                  : undefined,
                completedBy: !evalCod.hasDiscrepancy
                  ? currentOrder.completedBy || actor
                  : undefined,
                operationalState: evalCod.operationalState,
                paymentState: evalCod.paymentState,
                needsAdminReview: evalCod.hasDiscrepancy ? true : currentOrder.needsAdminReview,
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
              }),
            );
          }

          return {alreadyConfirmed: false as const};
        });

        if (result.alreadyConfirmed) {
          pushToast(
            'info',
            `Counter cash for ${assignment.orderNumber} was already confirmed — skipped to prevent double-counting.`,
          );
          return;
        }

        const linkedOrder = orders.find((o) => o.id === assignment.orderId);
        if (linkedOrder) {
          const orderTotal = Math.max(0, Math.round(linkedOrder.totalPkr));
          const nextPaid = Math.min(orderTotal, confirmedAmount);
          const nextPaymentStatus: OrderRecord['paymentStatus'] =
            !isDisputed && nextPaid >= orderTotal
              ? 'paid'
              : nextPaid > 0
                ? 'partial'
                : 'unpaid';
          void safeSetDoc(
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
        }

        await safeSetDoc(`orders/${assignment.orderId}/events`, `evt_cash_${Date.now()}`, {
          action: isDisputed ? 'rider_cash_disputed_short' : 'rider_cash_received_at_counter',
          note: isDisputed
            ? `DISPUTED / SHORT: Counted Rs ${confirmedAmount} of Rs ${expectedAmount} from ${assignment.riderName} (Short Rs ${shortagePkr})${noteClean ? ` · ${noteClean}` : ''}`
            : `Confirmed Rs ${confirmedAmount} cash received at counter from ${assignment.riderName}${noteClean ? ` · ${noteClean}` : ''}`,
          actorEmail: actor,
          createdAt: nowIso,
        });

        if (isDisputed) {
          const alertId = `notif_cod_disc_${assignment.orderId}_${Date.now()}`;
          await safeSetDoc('notifications', alertId, {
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
    [safeSetDoc, orders, user, adminProfile, pushToast],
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
      const shouldHaveRider = isActive && roles.includes('rider');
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
        const existsInState = riders.some((r) => r.id === rId);
        if (existsInState || isOnline) {
          const snap = existsInState ? null : await getDoc(ref).catch(() => null);
          if (existsInState || snap?.exists()) {
            await updateDoc(
              ref,
              stripUndefined({
                name,
                status: shouldHaveRider ? 'approved' : 'suspended',
                isOnline: shouldHaveRider ? undefined : false,
                updatedAt: nowIso,
              }),
            ).catch(() => {});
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
          const resp = await fetch('/api/admin/staff/resolve-uid', {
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

      if (!isSupabaseActive()) {
        const cfgErr =
          getOperationalBackendConfigError() ||
          'Operational backend (Supabase) is not configured for saving staff permissions.';
        recordOpsError('staff_access_upsert', new Error(cfgErr));
        pushToast('error', cfgErr);
        throw new Error(cfgErr);
      }

      let savedRecord: AuthorizedStaffEmail = record;
      try {
        const idToken = user ? await user.getIdToken() : '';
        if (!idToken) {
          throw new Error('Your verified Owner session is required to save staff permissions.');
        }
        const saved = await upsertStaffAccessViaServerProxy(idToken, {
          email: emailKey,
          name: cleanName,
          role: primaryRole,
          roles: effectiveRoles,
          canManageOffers: Boolean(input.canManageOffers),
          canReleaseTables: Boolean(input.canReleaseTables),
          permissions: mergedPermissions,
          status: 'active',
          active: true,
          photoUrl: resolvedPhotoUrl,
          notes: (input.notes || '').trim().slice(0, 300) || undefined,
        });
        savedRecord = saved.record;
      } catch (err) {
        recordOpsError('staff_access_upsert', err);
        const msg = formatSupabaseFriendlyError(err);
        pushToast('error', msg);
        throw new Error(msg);
      }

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
      pushToast('success', existing ? `Updated offer "${record.title}".` : `Created offer "${record.title}".`);
    },
    [canManageOffers, dailyOffers, user, adminProfile, pushToast],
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
      pushToast('success', published ? `Published "${existing.title}".` : `Unpublished "${existing.title}".`);
    },
    [canManageOffers, dailyOffers, user, adminProfile, pushToast],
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

      if (!isSupabaseActive()) {
        const cfgErr =
          getOperationalBackendConfigError() ||
          'Operational backend (Supabase) is not configured for updating staff status.';
        recordOpsError('staff_access_status', new Error(cfgErr));
        pushToast('error', cfgErr);
        throw new Error(cfgErr);
      }

      let savedStatusRecord: AuthorizedStaffEmail = updatedRecord;
      try {
        const idToken = user ? await user.getIdToken() : '';
        if (!idToken) {
          throw new Error('Your verified Owner session is required to update staff access status.');
        }
        savedStatusRecord = await updateStaffAccessViaServerProxy(idToken, emailKey, {
          status,
          active: isActive,
          reason: (reason || '').trim().slice(0, 350) || `Status changed to ${status}`,
        });
      } catch (err) {
        recordOpsError('staff_access_status', err);
        const msg = formatSupabaseFriendlyError(err);
        pushToast('error', msg);
        throw new Error(msg);
      }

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
      await grantOrUpdateStaffEmail({
        email: emailKey,
        name: input.name,
        role: pickPrimaryRole(input.roles, input.roles[0] || 'counter'),
        roles: input.roles,
        canManageOffers: input.canManageOffers,
        canReleaseTables: input.canReleaseTables,
        notes: input.notes || `Approved ${input.sourceType || 'staff'} request`,
      });
    },
    [grantOrUpdateStaffEmail],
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
        if (!isSupabaseActive()) {
          const cfgErr =
            getOperationalBackendConfigError() ||
            'Operational backend (Supabase) is not configured for rejecting staff requests.';
          recordOpsError('staff_access_reject', new Error(cfgErr));
          throw new Error(cfgErr);
        }
        const idToken = user ? await user.getIdToken() : '';
        if (!idToken) {
          throw new Error('Your verified Owner session is required to reject staff requests.');
        }
        const savedRejected = await upsertStaffAccessViaServerProxy(idToken, {
          email: emailKey,
          name: rejectedRecord.name,
          role: rejectedRecord.role,
          roles: rejectedRecord.roles,
          canManageOffers: false,
          canReleaseTables: false,
          status: 'revoked',
          active: false,
          notes: rejectedRecord.notes,
        });
        applyOptimisticMutation(
          'authorizedEmails',
          emailKey,
          'set',
          savedRejected.record as unknown as Record<string, unknown>,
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
      const byId = new Map(patches.map((p) => [String(p.tableId), p.patch]));
      setTables((prev) =>
        prev.map((tbl) => {
          const patch = byId.get(String(tbl.id));
          return patch ? {...tbl, ...patch} : tbl;
        }),
      );
    },
    [],
  );

  const loadMoreOrders = useCallback(async (): Promise<number> => {
    if (!isOnline || !isSupabaseActive() || isLoadingMoreOrders) return 0;
    setIsLoadingMoreOrders(true);
    try {
      let page = await fetchSupabaseOrdersPage({offset: orders.length, limit: 200});
      if (page.error && auth.currentUser) {
        const idToken = await auth.currentUser.getIdToken().catch(() => '');
        if (idToken) {
          page = await fetchSupabaseOrdersViaServerProxy(idToken, 200, orders.length);
        }
      }
      if (page.error) {
        setLastSyncError(`Historical orders load warning: ${page.error}`);
        return 0;
      }
      if (typeof page.totalCount === 'number') setOrdersTotalCount(page.totalCount);
      setHasMoreOrders(Boolean(page.hasMore));
      if (page.orders.length === 0) return 0;
      let addedCount = 0;
      setOrders((prev) => {
        const prevIds = new Set(prev.map((o) => o.id));
        for (const item of page.orders) {
          if (!prevIds.has(item.id)) addedCount += 1;
        }
        const merged = mergeAdminOrdersConsistent(prev, page.orders);
        ordersRef.current = merged;
        if (activeAdminCacheUidRef.current) {
          void saveAdminOrderCache(activeAdminCacheUidRef.current, {
            orders: merged,
            pagination: {
              loadedPages: Math.max(1, Math.ceil(merged.length / 200)),
              pageSize: 200,
              hasMore: Boolean(page.hasMore),
              totalKnown: typeof page.totalCount === 'number' ? page.totalCount : merged.length,
            },
            lastSyncedAt: new Date().toISOString(),
          });
        }
        return merged;
      });
      return addedCount;
    } catch (err) {
      setLastSyncError(formatSupabaseFriendlyError(err));
      return 0;
    } finally {
      setIsLoadingMoreOrders(false);
    }
  }, [isOnline, isLoadingMoreOrders, orders.length]);

  const refreshOrdersNow = useCallback(async (): Promise<OrderRecord[]> => {
    if (!isOnline) {
      setOrdersCacheStatus('offline');
      return ordersRef.current;
    }
    if (isSupabaseActive()) {
      setOrdersCacheStatus((prev) => (ordersRef.current.length > 0 ? 'syncing' : prev));
      try {
        const [data, freshTables] = await Promise.all([
          fetchSupabaseStaffPortalData(),
          fetchSupabaseTablesDirect().catch(() => null),
        ]);
        let incomingOrders = data.orders;
        let nextTotal = typeof data.ordersMeta.totalCount === 'number' ? data.ordersMeta.totalCount : null;
        let nextHasMore = Boolean(data.ordersMeta.hasMore);
        let nextError = data.ordersMeta.error;

        if (nextError && incomingOrders.length === 0 && auth.currentUser) {
          const idToken = await auth.currentUser.getIdToken().catch(() => '');
          if (idToken) {
            const proxyRes = await fetchSupabaseOrdersViaServerProxy(idToken, 350, 0);
            if (!proxyRes.error) {
              incomingOrders = proxyRes.orders;
              nextTotal = typeof proxyRes.totalCount === 'number' ? proxyRes.totalCount : null;
              nextHasMore = Boolean(proxyRes.hasMore);
              nextError = undefined;
            }
          }
        }

        const outcome = resolveAdminOrderRefreshOutcome({
          cachedOrders: ordersRef.current,
          incomingOrders,
          hadError: Boolean(nextError),
          isOffline: typeof navigator !== 'undefined' && navigator.onLine === false,
          errorMessage: nextError || null,
          totalCount: nextTotal,
          hasMore: nextHasMore,
          pageSize: 350,
        });

        setOrders(outcome.orders);
        ordersRef.current = outcome.orders;
        setOrdersTotalCount(outcome.pagination.totalKnown);
        setHasMoreOrders(outcome.pagination.hasMore);
        setOrdersCacheStatus(outcome.status);
        setLastSyncError(outcome.errorMessage);
        if (freshTables && freshTables.length > 0) {
          setTables(freshTables);
        }
        if (auth.currentUser && isSuperAdminEmail(auth.currentUser.email || '')) {
          const staffToken = await auth.currentUser.getIdToken().catch(() => '');
          if (staffToken) {
            const serverStaff = await fetchAllStaffAccessViaServerProxy(staffToken).catch(() => null);
            if (Array.isArray(serverStaff)) {
              setAuthorizedEmails(serverStaff);
            }
          }
        }
        if (outcome.lastSyncedAt) {
          setLastSyncedAt(outcome.lastSyncedAt);
          setOrdersCacheLastSyncedAt(outcome.lastSyncedAt);
        }
        if (activeAdminCacheUidRef.current && outcome.shouldPersistCache) {
          void saveAdminOrderCache(activeAdminCacheUidRef.current, {
            orders: outcome.orders,
            pagination: outcome.pagination,
            lastSyncedAt: outcome.lastSyncedAt || new Date().toISOString(),
          });
        }
        return outcome.orders;
      } catch (err) {
        setOrdersCacheStatus('sync_failed');
        setLastSyncError(formatSupabaseFriendlyError(err));
        return ordersRef.current;
      }
    }
    if (!canSyncCloud) {
      return orders;
    }
    try {
      const snap = await getDocs(query(collection(db, 'orders'), orderBy('createdAt', 'desc'), limit(250)));
      const liveOrders = snap.docs.map((d) => normalizeOrderDoc(d.id, d.data() as Record<string, unknown>));
      setOrders((prev) => {
        const pendingLocal = prev.filter(
          (o) =>
            Boolean(o.pendingSync) &&
            (queuedDocKeysRef.current.has(`orders:${o.id}`) || inFlightOrderWritesRef.current.has(o.id)),
        );
        const byId = new Map<string, OrderRecord>();
        for (const item of liveOrders) byId.set(item.id, item);
        for (const localItem of pendingLocal) byId.set(localItem.id, localItem);
        return Array.from(byId.values()).sort((a, b) => compareDateDesc(a.createdAt, b.createdAt));
      });
      setLastSyncedAt(new Date().toISOString());
      return liveOrders;
    } catch (err) {
      logFirestoreDiagnostic(OperationType.LIST, 'orders', err);
      return orders;
    }
  }, [isOnline, canSyncCloud, orders]);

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

      if (isSupabaseActive()) {
        const mappedStatus: OrderRecord['status'] =
          targetStage === 'CONFIRMED'
            ? 'accepted'
            : targetStage === 'SENT_TO_KITCHEN' || targetStage === 'PREPARING'
              ? 'preparing'
              : targetStage === 'READY'
                ? 'ready'
                : targetStage === 'DISPATCHED'
                  ? 'dispatched'
                  : 'completed';

        if (!isOnline) {
          await enqueueSupabaseOfflineOperation({
            idempotencyKey: `stage:${primaryDocId}:${mappedStatus}:${order.orderRevision || 1}`,
            deviceId: getOrCreateDeviceId(),
            appRole: isWaiterStaff && !isCounterStaff ? 'waiter' : 'counter',
            operationType: 'transition_order',
            entityType: 'orders',
            entityExternalId: primaryDocId,
            expectedRevision: order.orderRevision || 1,
            payload: {order_id: order.firestoreDocId || primaryDocId, next_status: mappedStatus},
          });
          applyOptimisticMutation('orders', primaryDocId, 'update', {
            status: mappedStatus,
            pendingSync: true,
            updatedAt: nowIso,
          });
          setPendingSyncCount((c) => c + 1);
          return {
            ok: true,
            offlineQueued: true,
            docId: primaryDocId,
            toStatus: mappedStatus,
            orderRevision: order.orderRevision || 1,
          };
        }

        try {
          const currentFbUser = auth.currentUser;
          if (!currentFbUser) {
            return {
              ok: false,
              docId: primaryDocId,
              message: 'Permission denied: please sign in with your authorized Google staff account first.',
            };
          }
          const idToken = await currentFbUser.getIdToken();
          const res = await transitionOrderStageViaServerProxy({
            firebaseIdToken: idToken,
            orderId: primaryDocId,
            nextStatus: mappedStatus,
            targetStage,
            expectedRevision: order.orderRevision || undefined,
            note: `Updated to ${targetStage} by ${actor}`,
          });

          if (!res.ok) {
            if (res.alreadyHandled || res.conflict || res.notFound) {
              void refreshOrdersNow();
            }
            return {
              ok: false,
              alreadyHandled: res.alreadyHandled,
              notFound: res.notFound,
              docId: primaryDocId,
              message: res.message || 'Order update failed.',
            };
          }

          const committedStatus = res.toStatus || mappedStatus;
          const committedUpdatedAt = res.updatedAt || nowIso;
          applyOptimisticMutation('orders', primaryDocId, 'update', {
            status: committedStatus,
            ...(res.operationalState
              ? {operationalState: res.operationalState as OrderRecord['operationalState']}
              : {}),
            ...(res.acceptedAt ? {acceptedAt: res.acceptedAt} : {}),
            ...(res.acceptedBy ? {acceptedBy: res.acceptedBy} : {}),
            ...(committedStatus === 'preparing' && !order.preparationStartedAt
              ? {preparationStartedAt: committedUpdatedAt}
              : {}),
            ...(committedStatus === 'ready' && !order.readyAt ? {readyAt: committedUpdatedAt} : {}),
            ...(committedStatus === 'completed' && !order.completedAt
              ? {completedAt: committedUpdatedAt, completedBy: res.updatedBy || actor}
              : {}),
            orderRevision: res.orderRevision || (order.orderRevision || 1) + 1,
            updatedBy: res.updatedBy || actor,
            pendingSync: false,
            updatedAt: committedUpdatedAt,
          });
          return {
            ok: true,
            docId: res.orderId || primaryDocId,
            toStatus: committedStatus,
            orderRevision: res.orderRevision || (order.orderRevision || 1) + 1,
            message:
              committedStatus === 'preparing'
                ? `Order #${order.orderNumber} accepted & moved to Preparing.`
                : `Order #${order.orderNumber} updated to ${committedStatus}.`,
          };
        } catch (err) {
          return {ok: false, docId: primaryDocId, message: formatSupabaseFriendlyError(err)};
        }
      }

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

      // Verify exact Firestore document reference (doc.id first, safe read-only fallback by orderNumber)
      let resolved: Awaited<ReturnType<typeof resolveAuthoritativeOrderRef>>;
      try {
        resolved = await resolveAuthoritativeOrderRef(db, order);
      } catch (err) {
        logFirestoreDiagnostic(OperationType.GET, `orders/${primaryDocId}`, err);
        const code = (err as {code?: string})?.code;
        if (code === 'permission-denied') {
          throw new Error(
            `Firestore denied reading order #${order.orderNumber} for ${actor}. Check that this Gmail is Active with Counter role + Read Orders enabled and signed in with Google (not Guest).`,
          );
        }
        throw err;
      }
      if (!resolved.found) {
        applyOptimisticMutation('orders', primaryDocId, 'delete');
        void refreshOrdersNow();
        return {
          ok: false,
          notFound: true,
          docId: primaryDocId,
          message: `Order #${order.orderNumber} no longer exists in Firestore. The order list has been refreshed.`,
        };
      }

      const verifiedDocId = resolved.docId;
      const verifiedRef = resolved.ref;

      const txPromise = (async () => {
        return runTransaction(db, async (tx) => {
          const snap = await tx.get(verifiedRef);
          if (!snap.exists()) {
            return {outcome: 'not_found' as const};
          }
          const liveOrder = normalizeOrderDoc(snap.id, snap.data() as Record<string, unknown>);
          const check = validateOrderStatusTransition(liveOrder, targetStage);
          if (!check.allowed) {
            return {
              outcome: 'rejected' as const,
              alreadyHandled: check.alreadyAtOrBeyondTarget,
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

          let tableSnapExists = false;
          const tableRef =
            targetStage === 'COMPLETED' && liveOrder.orderType === 'dine_in' && liveOrder.tableId
              ? doc(db, 'tables', liveOrder.tableId)
              : null;
          if (tableRef) {
            const tableSnap = await tx.get(tableRef);
            tableSnapExists = tableSnap.exists();
          }

          tx.update(verifiedRef, stripUndefined(built.orderPatch));

          if (tableRef && tableSnapExists) {
            tx.update(tableRef, {
              status: 'free',
              guestCount: 0,
              activeOrderId: '',
              serverName: '',
              updatedAt: nowIso,
            });
          }

          return {
            outcome: 'updated' as const,
            liveOrder,
            built,
          };
        });
      })();

      const trackPromise = txPromise.then(() => undefined, () => undefined);
      inFlightOrderWritesRef.current.set(primaryDocId, trackPromise);
      if (verifiedDocId !== primaryDocId) {
        inFlightOrderWritesRef.current.set(verifiedDocId, trackPromise);
      }

      let txOutcome: Awaited<typeof txPromise>;
      try {
        txOutcome = await txPromise;
      } catch (err) {
        logFirestoreDiagnostic(OperationType.UPDATE, `orders/${verifiedDocId}`, err, {
          targetStage,
          isOwner,
          isCounterStaff,
          authStatus: currentAuthRecord?.status || null,
          acceptOrders: currentAuthRecord?.permissions?.acceptOrders ?? null,
          updateOrderStatus: currentAuthRecord?.permissions?.updateOrderStatus ?? null,
        });
        const code = (err as {code?: string})?.code;
        if (code === 'permission-denied') {
          throw new Error(
            `Firestore denied updating order #${order.orderNumber} to ${targetStage} for ${actor}. Verify in Admin → Staff Access Control that this Gmail is Active (Counter/Manager/Cashier/Kitchen) with Accept Orders & Update Status enabled and matching UID.`,
          );
        }
        throw err;
      } finally {
        if (inFlightOrderWritesRef.current.get(primaryDocId) === trackPromise) {
          inFlightOrderWritesRef.current.delete(primaryDocId);
        }
        if (inFlightOrderWritesRef.current.get(verifiedDocId) === trackPromise) {
          inFlightOrderWritesRef.current.delete(verifiedDocId);
        }
      }

      if (txOutcome.outcome === 'not_found') {
        applyOptimisticMutation('orders', primaryDocId, 'delete');
        if (verifiedDocId !== primaryDocId) {
          applyOptimisticMutation('orders', verifiedDocId, 'delete');
        }
        void refreshOrdersNow();
        return {
          ok: false,
          notFound: true,
          docId: verifiedDocId,
          message: `Order #${order.orderNumber} no longer exists in Firestore. The order list has been refreshed.`,
        };
      }

      if (txOutcome.outcome === 'rejected') {
        return {
          ok: false,
          alreadyHandled: txOutcome.alreadyHandled,
          docId: verifiedDocId,
          message: txOutcome.message,
        };
      }

      const {liveOrder, built} = txOutcome;

      const completedSummary = computeOrderPaymentSummary(liveOrder);
      const trackDoc = stripUndefined({
        id: verifiedDocId,
        orderNumber: liveOrder.orderNumber,
        orderType: liveOrder.orderType,
        status: built.nextLegacyStatus,
        paymentMethod: liveOrder.paymentMethod || 'Cash',
        paymentStatus: completedSummary.legacyPaymentStatus || 'unpaid',
        paymentStateNormalized: completedSummary.paymentStatusNormalized,
        paidPkr: completedSummary.totalValidPaidPkr,
        remainingBalancePkr: completedSummary.remainingBalancePkr,
        totalPkr: liveOrder.totalPkr,
        preparationStartedAt:
          (built.orderPatch.preparationStartedAt as string | undefined) || liveOrder.preparationStartedAt,
        preparationTargetMinutes:
          (built.orderPatch.preparationTargetMinutes as number | undefined) || liveOrder.preparationTargetMinutes,
        readyAt: (built.orderPatch.readyAt as string | undefined) || liveOrder.readyAt,
        completedAt: (built.orderPatch.completedAt as string | undefined) || liveOrder.completedAt,
        riderId: liveOrder.riderId,
        riderName: liveOrder.riderName,
        riderPhone: liveOrder.riderPhone,
        deliveryLat: typeof liveOrder.deliveryLat === 'number' ? liveOrder.deliveryLat : undefined,
        deliveryLng: typeof liveOrder.deliveryLng === 'number' ? liveOrder.deliveryLng : undefined,
        updatedAt: nowIso,
      });
      void setDoc(doc(db, 'publicOrderTracking', verifiedDocId), trackDoc, {merge: true}).catch(() => {});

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

      const validPayments = (params.payments || []).filter((p) => Number(p.amountPkr) > 0);
      if (validPayments.length > 0) {
        const val = validatePaymentEntries({order: params.order, payments: validPayments});
        if (!val.valid) {
          return {ok: false, message: val.error || 'Invalid payment entry.'};
        }
      } else if (!params.moveRemainingToKhata) {
        return {ok: false, message: 'Enter at least one payment amount or move balance to Khata.'};
      }

      const preSummary = computeOrderPaymentSummary(params.order);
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

      // Optimistic local state update
      applyOptimisticMutation('orders', orderDocId, 'update', {
        ...optimisticOrder,
        pendingSync: !isOnline || !canSyncCloud,
      });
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

        const orderRef = doc(db, 'orders', orderDocId);
        const committedOrder = await runTransaction(db, async (tx) => {
          const snap = await tx.get(orderRef);
          if (!snap.exists()) {
            throw new Error(`Order #${params.order.orderNumber} no longer exists in Firestore.`);
          }
          const liveOrder = normalizeOrderDoc(snap.id, snap.data() as Record<string, unknown>);
          const liveLedger = Array.isArray(liveOrder.paymentLedger) ? liveOrder.paymentLedger : [];
          const existingKeys = new Set(liveLedger.map((e) => e.idempotencyKey || e.id));
          const dedupedNew = newEntries.filter((e) => !existingKeys.has(e.idempotencyKey || e.id));
          const mergedLedger = [...liveLedger, ...dedupedNew];
          const existingKhataIds = Array.isArray(liveOrder.khataTransactionIds)
            ? liveOrder.khataTransactionIds
            : [];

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
          const tableRef =
            shouldComplete && liveOrder.orderType === 'dine_in' && liveOrder.tableId
              ? doc(db, 'tables', liveOrder.tableId)
              : null;
          if (tableRef) {
            const tSnap = await tx.get(tableRef);
            tableSnapExists = tSnap.exists();
          }

          const addedCredit = khataTx && !khataSnapExists ? khataTx.amountPkr : 0;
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

          tx.update(orderRef, patch);

          if (tableRef && tableSnapExists) {
            tx.update(tableRef, {
              status: 'free',
              guestCount: 0,
              activeOrderId: '',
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

          const trackPayload = stripUndefined({
            id: orderDocId,
            orderNumber: liveOrder.orderNumber,
            orderType: liveOrder.orderType,
            status: shouldComplete ? 'completed' : liveOrder.status,
            paymentMethod: methodDisplay,
            paymentStatus: summary.legacyPaymentStatus,
            paymentStateNormalized: summary.paymentStatusNormalized,
            paidPkr: summary.totalValidPaidPkr,
            remainingBalancePkr: summary.remainingBalancePkr,
            totalPkr: liveOrder.totalPkr,
            completedAt: shouldComplete ? liveOrder.completedAt || nowIso : liveOrder.completedAt,
            updatedAt: nowIso,
          });
          tx.set(doc(db, 'publicOrderTracking', orderDocId), trackPayload, {merge: true});

          return {
            ...liveOrder,
            ...(patch as Partial<OrderRecord>),
            id: orderDocId,
            firestoreDocId: orderDocId,
          } as OrderRecord;
        });

        await safeSetDoc(`orders/${orderDocId}/events`, `evt_pay_${Date.now()}`, {
          action: khataTx ? 'counter_payment_and_khata' : 'counter_payment_collected',
          note: `Collected Rs ${collectingNowPkr}${khataTx ? ` + Khata Credit Rs ${khataTx.amountPkr}` : ''} · Status: ${committedOrder.paymentStateNormalized || committedOrder.paymentStatus}`,
          actorEmail: actor,
          createdAt: nowIso,
        });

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
      refreshPendingCount,
      safeSetDoc,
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

      const orderRef = doc(db, 'orders', orderDocId);
      const updatedOrder = await runTransaction(db, async (tx) => {
        const snap = await tx.get(orderRef);
        if (!snap.exists()) {
          throw new Error(`Order #${params.order.orderNumber} not found.`);
        }
        const liveOrder = normalizeOrderDoc(snap.id, snap.data() as Record<string, unknown>);
        const ledger = Array.isArray(liveOrder.paymentLedger) ? liveOrder.paymentLedger : [];
        if (ledger.some((e) => e.reversalOfId === params.entryId)) {
          throw new Error('This payment entry was already reversed.');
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
        tx.update(orderRef, patch);
        tx.set(
          doc(db, 'publicOrderTracking', orderDocId),
          stripUndefined({
            id: orderDocId,
            orderNumber: liveOrder.orderNumber,
            orderType: liveOrder.orderType,
            status: liveOrder.status,
            paymentMethod: liveOrder.paymentMethod,
            paymentStatus: summary.legacyPaymentStatus,
            paymentStateNormalized: summary.paymentStatusNormalized,
            paidPkr: summary.totalValidPaidPkr,
            remainingBalancePkr: summary.remainingBalancePkr,
            totalPkr: liveOrder.totalPkr,
            updatedAt: nowIso,
          }),
          {merge: true},
        );
        return {...liveOrder, ...(patch as Partial<OrderRecord>), id: orderDocId} as OrderRecord;
      });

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
      if (order.status !== 'ready') {
        return {ok: false, message: 'Only READY orders can be marked served.'};
      }
      const nowIso = new Date().toISOString();
      const actorName = waiterProfile?.name || user?.email || adminProfile?.email || 'waiter';
      const actorEmail = (user?.email || adminProfile?.email || '').toLowerCase();
      await safeUpdateDoc('orders', orderDocId, {
        isServed: true,
        servedAt: nowIso,
        servedBy: actorName,
        updatedBy: actorEmail || actorName,
        updatedAt: nowIso,
      });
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
      for (let i = 0; i < plan.length; i += 350) {
        const chunk = plan.slice(i, i + 350);
        const batch = writeBatch(db);
        for (const item of chunk) {
          batch.update(doc(db, 'orders', item.orderId), stripUndefined(item.patch as Record<string, unknown>));
          updatedCount += 1;
          if (item.flaggedForAdminReview) flaggedReviewCount += 1;
        }
        await withNetworkTimeout(batch.commit());
      }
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
      if (isSupabaseActive() || !isOnline || !canSyncCloud || !user?.uid) return;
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

  // Automatic direct print & background OS notifications for incoming Website / Waiter App orders & QR Add-Ons
  useEffect(() => {
    if (disableAutoPrint) return;
    if (!authReady || !isAuthorizedAdmin) return;
    if (orders.length === 0) return;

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
        mode: 'admin',
        url: `./?mode=admin&orderId=${encodeURIComponent(order.id)}`,
      });
      if (shouldAutoPrint) {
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
          `Waiter Order #${order.orderNumber} (${order.tableLabel || 'Table'}${guestText}) — Auto-printing receipt!`,
        );
        void showSystemNotification({
          title: `Waiter Order #${order.orderNumber} Auto-Printed`,
          body: `${order.tableLabel || 'Dine-In'}${guestText} · Rs ${order.totalPkr} · Waiter: ${order.serverName || 'Staff'}`,
          tag: `order-${order.id}`,
          orderId: order.id,
          mode: 'admin',
          url: `./?mode=admin&orderId=${encodeURIComponent(order.id)}`,
        });

        // Automatically print Waiter App receipt directly from Admin (also moves status pending -> preparing)
        void executeDirectPrint(order, 'both');
        continue;
      }

      if (order.channel === 'customer_web' || order.channel === 'whatsapp') {
        setIncomingWebAlerts((prev) =>
          prev.some((x) => x.id === order.id) ? prev : [order, ...prev].slice(0, 6),
        );
      }
      const channelLabel = order.channel === 'customer_web' ? 'Online Customer' : 'WhatsApp';
      const guestBadge = order.orderType === 'dine_in' && order.guestCount ? ` · ${order.guestCount} Guests` : '';
      pushToast(
        'info',
        `New ${channelLabel} Order ${order.orderNumber} (${order.tableLabel || order.customerName || 'Guest'}${guestBadge} · Rs ${order.totalPkr})`,
      );
      const locLine = order.deliveryAddress
        ? `Location: ${order.deliveryAddress}`
        : order.tableLabel
          ? `Table: ${order.tableLabel}${guestBadge}`
          : `Type: ${order.orderType}`;
      void showSystemNotification({
        title: `New ${channelLabel} Order #${order.orderNumber} (Rs ${order.totalPkr})`,
        body: `${order.customerName || order.serverName || 'Customer'}${order.customerPhone ? ` · ${order.customerPhone}` : ''}\n${locLine}\nTap to open & print receipt`,
        tag: `order-${order.id}`,
        orderId: order.id,
        mode: 'admin',
        url: `./?mode=admin&orderId=${encodeURIComponent(order.id)}`,
      });
      if (shouldAutoPrint) {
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
    orders,
    tables,
    settings.autoPrintWebOrders,
    bridgeOnline,
    playAlertSound,
    pushToast,
    executeDirectPrint,
    safeSetDoc,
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
    tables,
    heldSales,
    orders,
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
    staff,
    attendance,
    notifications,
    backupLogs,
    aiActionLogs,
    reviews,
    dailyReports,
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
    safeSetDoc,
    safeUpdateDoc,
    safeDeleteDoc,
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
