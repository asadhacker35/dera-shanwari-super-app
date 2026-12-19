import React, {useEffect, useMemo, useState} from 'react';
import {
  AlertTriangle,
  Banknote,
  Bike,
  BookOpen,
  CheckCircle2,
  ChefHat,
  Clock,
  Edit3,
  Eye,
  FileText,
  Globe,
  LogOut,
  Minus,
  Plus,
  Printer,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  Settings2,
  ShoppingBag,
  Sparkles,
  Trash2,
  User,
  UserCheck,
  Users,
  UtensilsCrossed,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import {deleteUser} from 'firebase/auth';
import {deleteDoc, doc, runTransaction} from 'firebase/firestore';
import {useAdminData} from '../context/AdminDataContext';
import {auth, db} from '../firebase';
import {
  compareDateAsc,
  compareDateDesc,
  formatPkr,
  formatTimeOnly,
  getKarachiDateKey,
  normalizePkPhone,
  toSafeIsoString,
} from '../lib/format';
import {
  BUMP_QUICK_REASONS,
  computeDailyItemCounts,
  getOccupiedTablesForBumpStrip,
} from '../lib/counterOperations';
import {reportUnauthorizedAccessAttempt} from '../lib/securityAlerts';
import {isOfferCurrentlyValid, resolveValidatedOfferPrice} from '../lib/offers';
import {resolveOrderDocId} from '../lib/orderDocumentRef';
import {
  buildPaymentLedgerEntry,
  computeOrderPaymentSummary,
  evaluateCustomerCreditLimit,
  type PaymentRowInput,
} from '../lib/paymentLedger';
import {
  evaluateCodHandover,
  getLocationFreshness,
  getOrCreateDeviceId,
  isAwaitingCodCashHandover,
  isCodOrder,
  isOrderReadOnlyForStaff,
  isOrderVisibleInCounterActiveBoard,
  isVerifiedOnlinePaid,
  resolveCounterBoardStage,
  resolveCounterSixQueue,
  resolveOperationalState,
  resolveOrderDisplayStatusLabel,
} from '../lib/orderStateMachine';
import {resolveDishDisplayImage, resolveDishFallbackImage} from '../lib/dishAssets';
import {createOutboxRecord, generateIdempotentOrderId, putOutboxItem} from '../lib/offlineOutbox';
import {
  checkRawBtAvailability,
  dispatchRawBtPrint,
  dispatchRawBtTestPrint,
  dispatchRawBtTextPrint,
  formatCustomerKhataStatementText,
  formatThermalCustomerReceipt,
  formatThermalKitchenTicket,
  getPaperWidthSetting,
  getRawBtTransportSetting,
  setPaperWidthSetting,
  setRawBtTransportSetting,
  type RawBtAvailabilityStatus,
  type RawBtTransportMode,
} from '../lib/rawbtPrint';
import {downloadCustomerKhataStatementPdf} from '../lib/reports';
import {isValidLatLng, normalizeGoogleMapsUrl} from '../lib/locationSharing';
import {
  getSelectableDishOptions,
  MENU_PRIMARY_CATEGORIES,
  resolveMenuClassification,
  resolveVariantPricePkr,
  type CounterSixQueueKey,
  type DailyOffer,
  type DiningTable,
  type IncompleteReason,
  type MenuItem,
  type MenuItemVariant,
  type MenuPrimaryCategory,
  type OrderChannel,
  type OrderLineItem,
  type OrderRecord,
  type OrderType,
  type RiderAssignment,
  type RiderRecord,
} from '../types';
import {LocationShareControls} from './LocationShareControls';
import {OffersManagerView} from './OffersManagerView';

type CounterTab = 'new_order' | 'online_orders' | 'board' | 'tables' | 'offers' | 'cod';
type SixQueue = CounterSixQueueKey;

type OnlineBoardColumnKey =
  | 'new'
  | 'accepted'
  | 'sent_to_kitchen'
  | 'preparing'
  | 'ready'
  | 'dispatch'
  | 'completed'
  | 'cancelled';

const ONLINE_BOARD_COLUMNS: {
  key: OnlineBoardColumnKey;
  label: string;
  accent: string;
  activeStage: boolean;
}[] = [
  {key: 'new', label: 'NEW', accent: 'bg-sky-500 text-slate-950', activeStage: true},
  {key: 'accepted', label: 'ACCEPTED', accent: 'bg-blue-500 text-white', activeStage: true},
  {key: 'sent_to_kitchen', label: 'SENT TO KITCHEN', accent: 'bg-violet-500 text-white', activeStage: true},
  {key: 'preparing', label: 'PREPARING', accent: 'bg-amber-500 text-slate-950', activeStage: true},
  {key: 'ready', label: 'READY', accent: 'bg-emerald-500 text-slate-950', activeStage: true},
  {key: 'dispatch', label: 'DISPATCH', accent: 'bg-indigo-500 text-white', activeStage: true},
  {key: 'completed', label: 'COMPLETED', accent: 'bg-slate-500 text-white', activeStage: false},
  {key: 'cancelled', label: 'CANCELLED', accent: 'bg-rose-600 text-white', activeStage: false},
];

function resolveOnlineBoardColumn(order: OrderRecord): OnlineBoardColumnKey {
  const op = order.operationalState;
  const st = order.status;
  if (st === 'cancelled' || op === 'CANCELLED' || op === 'ABANDONED') return 'cancelled';
  if (st === 'completed' || st === 'delivered' || op === 'COMPLETED' || op === 'DELIVERED_PENDING_HANDOVER') {
    return 'completed';
  }
  if (
    st === 'dispatched' ||
    op === 'ASSIGNED_TO_RIDER' ||
    op === 'PICKED_UP' ||
    op === 'OUT_FOR_DELIVERY'
  ) {
    return 'dispatch';
  }
  if (st === 'ready' || op === 'READY') return 'ready';
  if (st === 'preparing' || op === 'PREPARING') return 'preparing';
  const kitchenSentAt = (order as OrderRecord & {kitchenSentAt?: string}).kitchenSentAt;
  if (st === 'accepted' || op === 'CONFIRMED') {
    if (kitchenSentAt || (order.kitchenPrintCount || 0) > 0) return 'sent_to_kitchen';
    return 'accepted';
  }
  return 'new';
}

function resolveStageEnteredIso(order: OrderRecord, col: OnlineBoardColumnKey): string {
  const ext = order as OrderRecord & {kitchenSentAt?: string; preparingAt?: string};
  switch (col) {
    case 'new':
      return order.createdAt || order.updatedAt;
    case 'accepted':
      return order.acceptedAt || order.updatedAt || order.createdAt;
    case 'sent_to_kitchen':
      return ext.kitchenSentAt || order.lastPrintedAt || order.acceptedAt || order.updatedAt || order.createdAt;
    case 'preparing':
      return ext.preparingAt || order.preparationStartedAt || order.updatedAt || order.createdAt;
    case 'ready':
      return order.readyAt || order.updatedAt || order.createdAt;
    case 'dispatch':
      return order.dispatchedAt || order.updatedAt || order.createdAt;
    case 'completed':
      return order.completedAt || order.deliveredAt || order.updatedAt || order.createdAt;
    case 'cancelled':
      return order.rejectedAt || order.updatedAt || order.createdAt;
  }
}

function formatElapsedDuration(iso: string | undefined, nowMs: number): {label: string; minutes: number} {
  if (!iso) return {label: '0m', minutes: 0};
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed)) return {label: '0m', minutes: 0};
  const diffSec = Math.max(0, Math.floor((nowMs - parsed) / 1000));
  const mins = Math.floor(diffSec / 60);
  const secs = diffSec % 60;
  if (mins >= 60) {
    const hrs = Math.floor(mins / 60);
    const remM = mins % 60;
    return {label: `${hrs}h ${remM}m`, minutes: mins};
  }
  if (mins >= 1) {
    return {label: `${mins}m ${secs < 10 ? '0' : ''}${secs}s`, minutes: mins};
  }
  return {label: `${secs}s`, minutes: 0};
}

const INCOMPLETE_REASONS: {value: IncompleteReason; label: string}[] = [
  {value: 'kitchen_unable_to_prepare', label: 'Kitchen Unable to Prepare'},
  {value: 'customer_cancelled', label: 'Customer Cancelled'},
  {value: 'customer_walked_out', label: 'Customer Walked Out'},
  {value: 'payment_issue', label: 'Payment Verification Issue'},
  {value: 'duplicate_order', label: 'Duplicate Order'},
  {value: 'delivery_failed', label: 'Rider / Delivery Issue'},
  {value: 'wrong_entry', label: 'Wrong Entry'},
  {value: 'other', label: 'Other Operational Exception'},
];

const PAYMENT_OPTIONS = ['Cash', 'EasyPaisa', 'JazzCash', 'Bank Transfer', 'Card'];

export const CounterApp: React.FC<{
  onBackToAdmin?: () => void;
  onOpenCustomerMenu?: () => void;
}> = () => {
  const {
    authReady,
    user,
    adminProfile,
    isAuthorizedAdmin,
    isCounterAuthorized,
    canManageOffers,
    authError,
    signInWithGoogle,
    signInWithGoogleRedirect,
    logout,
    isOnline,
    isSyncing,
    pendingSyncCount,
    lastSyncError,
    syncHealthState,
    flushSyncQueue,
    settings,
    dailyOffers,
    menuItems,
    floors,
    tables,
    orders,
    printJobs,
    customers,
    khataTransactions,
    riders,
    riderAssignments,
    assignRiderToOrder,
    confirmRiderCashAtCounter,
    bumpOrderIncomplete,
    reportDeviceSyncHeartbeat,
    refreshOrdersNow,
    transitionOrderStage,
    collectOrderPayment,
    reverseOrderPaymentEntry,
    recordKhataOperation,
    counterEditOrderItems,
    safeSetDoc,
    safeUpdateDoc,
    pushToast,
    toasts,
    dismissToast,
  } = useAdminData();

  const [activeTab, setActiveTab] = useState<CounterTab>('new_order');
  const [boardStage, setBoardStage] = useState<SixQueue>('new');
  const [onlineBoardScope, setOnlineBoardScope] = useState<'online' | 'all'>('online');
  const [nowTickMs, setNowTickMs] = useState<number>(() => Date.now());
  const [dismissedConflictIds, setDismissedConflictIds] = useState<string[]>([]);
  const [showTableGrid, setShowTableGrid] = useState<boolean>(false);
  const [completedSearch, setCompletedSearch] = useState<string>('');
  const [completedTypeFilter, setCompletedTypeFilter] = useState<'all' | OrderType>('all');
  const [paperWidth, setPaperWidth] = useState<'58mm' | '80mm'>(() => getPaperWidthSetting());

  // Live 15-second ticking clock for Online Orders Board elapsed & stage timers
  useEffect(() => {
    const timer = window.setInterval(() => {
      setNowTickMs(Date.now());
    }, 15_000);
    return () => window.clearInterval(timer);
  }, []);

  // Strict 6-state Sync Status badge (NEVER displays "Synced" when offline, pending > 0, or error)
  const counterSyncBadge = useMemo(() => {
    if (!isOnline || syncHealthState.state === 'offline') {
      return {
        state: 'offline' as const,
        label: pendingSyncCount > 0 ? `Offline (${pendingSyncCount})` : 'Offline',
        cls: 'bg-rose-500/15 border-rose-500/40 text-rose-300',
      };
    }
    if (isSyncing || syncHealthState.state === 'syncing') {
      return {
        state: 'syncing' as const,
        label: pendingSyncCount > 0 ? `Syncing (${pendingSyncCount})...` : 'Syncing...',
        cls: 'bg-amber-500/15 border-amber-500/40 text-amber-300',
      };
    }
    if (lastSyncError || syncHealthState.state === 'sync_failed') {
      return {
        state: 'sync_failed' as const,
        label: pendingSyncCount > 0 ? `Sync Failed (${pendingSyncCount})` : 'Sync Failed',
        cls: 'bg-rose-500/20 border-rose-500/50 text-rose-200',
      };
    }
    if (pendingSyncCount > 0 || syncHealthState.state === 'pending_sync') {
      return {
        state: 'pending_sync' as const,
        label: `Sync Pending (${pendingSyncCount})`,
        cls: 'bg-amber-500/15 border-amber-500/40 text-amber-300',
      };
    }
    if (syncHealthState.state === 'synced') {
      return {
        state: 'synced' as const,
        label: 'Synced',
        cls: 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300',
      };
    }
    return {
      state: 'online' as const,
      label: 'Online',
      cls: 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300',
    };
  }, [isOnline, isSyncing, lastSyncError, pendingSyncCount, syncHealthState.state]);

  // Currently valid Daily Offers for Counter POS quick-add
  const validDailyOffers = useMemo(
    () => dailyOffers.filter((offer) => isOfferCurrentlyValid(offer, nowTickMs)),
    [dailyOffers, nowTickMs],
  );

  // Table Conflict Flagging: detect offline/duplicate dine-in orders targeting an already occupied table
  const tableConflicts = useMemo(() => {
    const conflicts: {
      id: string;
      table: DiningTable;
      activeOrderNumber: string;
      conflictingOrder: OrderRecord;
    }[] = [];
    const activeDineIn = orders.filter(
      (o) =>
        o.orderType === 'dine_in' &&
        o.status !== 'completed' &&
        o.status !== 'cancelled' &&
        o.status !== 'delivered',
    );
    for (const tbl of tables) {
      if (tbl.status !== 'occupied' || !tbl.activeOrderId) continue;
      const matching = activeDineIn.filter(
        (o) =>
          (o.tableId === tbl.id || o.tableLabel === `Table ${tbl.number}`) &&
          o.id !== tbl.activeOrderId &&
          o.firestoreDocId !== tbl.activeOrderId,
      );
      for (const conflictOrd of matching) {
        const conflictKey = `${tbl.id}__${conflictOrd.id}`;
        if (dismissedConflictIds.includes(conflictKey)) continue;
        const primaryOrd = orders.find(
          (o) => o.id === tbl.activeOrderId || o.firestoreDocId === tbl.activeOrderId,
        );
        conflicts.push({
          id: conflictKey,
          table: tbl,
          activeOrderNumber: primaryOrd?.orderNumber || tbl.activeOrderId.slice(-6),
          conflictingOrder: conflictOrd,
        });
      }
    }
    return conflicts;
  }, [dismissedConflictIds, orders, tables]);

  // Online Orders Board (8 columns) — defaults to online/remote channels (customer_web, whatsapp, phone_call) with toggle for all orders
  const onlineBoardOrdersByColumn = useMemo(() => {
    const grouped: Record<OnlineBoardColumnKey, OrderRecord[]> = {
      new: [],
      accepted: [],
      sent_to_kitchen: [],
      preparing: [],
      ready: [],
      dispatch: [],
      completed: [],
      cancelled: [],
    };
    const filtered = orders.filter((o) => {
      if (onlineBoardScope === 'all') return true;
      return o.channel === 'customer_web' || o.channel === 'whatsapp' || o.channel === 'phone_call';
    });
    for (const ord of filtered) {
      const col = resolveOnlineBoardColumn(ord);
      grouped[col].push(ord);
    }
    for (const key of Object.keys(grouped) as OnlineBoardColumnKey[]) {
      grouped[key].sort((a, b) => compareDateAsc(a.createdAt, b.createdAt));
    }
    return grouped;
  }, [onlineBoardScope, orders]);

  const onlineActiveCount = useMemo(
    () =>
      onlineBoardOrdersByColumn.new.length +
      onlineBoardOrdersByColumn.accepted.length +
      onlineBoardOrdersByColumn.sent_to_kitchen.length +
      onlineBoardOrdersByColumn.preparing.length +
      onlineBoardOrdersByColumn.ready.length +
      onlineBoardOrdersByColumn.dispatch.length,
    [onlineBoardOrdersByColumn],
  );

  // Cashier Profile & Shift Switcher State
  const [activeCashier, setActiveCashier] = useState<string>(() => {
    try {
      return localStorage.getItem('dera_active_cashier_v1') || 'Cashier 1';
    } catch {
      return 'Cashier 1';
    }
  });
  const [cashierModalOpen, setCashierModalOpen] = useState(false);
  const [customCashierInput, setCustomCashierInput] = useState('');

  // New Order State
  const [orderType, setOrderType] = useState<OrderType>('dine_in');
  const [orderSource, setOrderSource] = useState<Extract<OrderChannel, 'counter_app' | 'phone_call' | 'whatsapp'>>('counter_app');
  const [selectedTableId, setSelectedTableId] = useState<string>('');
  const [guestCount, setGuestCount] = useState<number>(2);
  const [customGuestInput, setCustomGuestInput] = useState<string>('');
  const [customerName, setCustomerName] = useState<string>('');
  const [customerPhone, setCustomerPhone] = useState<string>('');
  const [deliveryAddress, setDeliveryAddress] = useState<string>('');
  const [deliveryInstructions, setDeliveryInstructions] = useState<string>('');
  const [deliveryFeePkr, setDeliveryFeePkr] = useState<number>(settings.defaultDeliveryFeePkr || 150);
  const [paymentMethod, setPaymentMethod] = useState<string>('Cash');
  const [markOnlinePaidNow, setMarkOnlinePaidNow] = useState<boolean>(false);
  const [newOrderUdhaarMode, setNewOrderUdhaarMode] = useState<boolean>(false);
  const [newOrderUdhaarCustId, setNewOrderUdhaarCustId] = useState<string>('');
  const [newOrderUdhaarPin, setNewOrderUdhaarPin] = useState<string>('');
  const [collectedNowInput, setCollectedNowInput] = useState<string>('0');
  const [newOrderTxRef, setNewOrderTxRef] = useState<string>('');
  const [selectedPrimaryCategory, setSelectedPrimaryCategory] = useState<'all' | MenuPrimaryCategory | 'Karahi'>('all');
  const [menuSearch, setMenuSearch] = useState<string>('');
  const [cart, setCart] = useState<OrderLineItem[]>([]);
  const [cartSheetOpen, setCartSheetOpen] = useState<boolean>(false);
  const [tableSplashModalOpen, setTableSplashModalOpen] = useState<boolean>(false);
  const [selectedSplashFloor, setSelectedSplashFloor] = useState<string>('all');
  const [variantPickerItem, setVariantPickerItem] = useState<MenuItem | null>(null);
  const [submittingOrder, setSubmittingOrder] = useState<boolean>(false);
  const [busyOrderId, setBusyOrderId] = useState<string | null>(null);

  // Payment Collection, Split-Pay & Khata Modal State
  const [paymentOrderId, setPaymentOrderId] = useState<string | null>(null);
  const [paymentCompleteAfter, setPaymentCompleteAfter] = useState<boolean>(false);
  const [paymentRows, setPaymentRows] = useState<PaymentRowInput[]>([
    {method: 'Cash', amountPkr: 0, transactionId: '', note: ''},
  ]);
  const [moveToKhata, setMoveToKhata] = useState<boolean>(false);
  const [khataCustomerId, setKhataCustomerId] = useState<string>('');
  const [khataCustomerName, setKhataCustomerName] = useState<string>('');
  const [khataCustomerPhone, setKhataCustomerPhone] = useState<string>('');
  const [khataOverridePin, setKhataOverridePin] = useState<string>('');
  const [paymentNote, setPaymentNote] = useState<string>('');
  const [paymentSubmitting, setPaymentSubmitting] = useState<boolean>(false);
  const [reversingEntryId, setReversingEntryId] = useState<string | null>(null);
  const [reversalReason, setReversalReason] = useState<string>('');
  const [reversalPin, setReversalPin] = useState<string>('');

  // Operational Modals (Table Detail, Audited Item Edit, Add Items, Print Preview, Printer Settings, Khata Drawer)
  const [selectedTableModalId, setSelectedTableModalId] = useState<string | null>(null);
  const [editingOrder, setEditingOrder] = useState<OrderRecord | null>(null);
  const [editDraftItems, setEditDraftItems] = useState<OrderLineItem[]>([]);
  const [editReason, setEditReason] = useState<string>('');
  const [editSubmitting, setEditSubmitting] = useState<boolean>(false);
  const [addingItemsOrderId, setAddingItemsOrderId] = useState<string | null>(null);
  const [addItemSearch, setAddItemSearch] = useState<string>('');
  const [printPreviewModal, setPrintPreviewModal] = useState<{
    order: OrderRecord;
    mode: 'kitchen' | 'customer' | 'both';
  } | null>(null);
  const [printerSettingsOpen, setPrinterSettingsOpen] = useState<boolean>(false);
  const [rawbtStatus, setRawbtStatus] = useState<RawBtAvailabilityStatus | null>(null);
  const [rawbtTransport, setRawbtTransport] = useState<RawBtTransportMode>(() =>
    getRawBtTransportSetting(),
  );
  const [itemCountsOpen, setItemCountsOpen] = useState<boolean>(false);
  const [testingPrint, setTestingPrint] = useState<boolean>(false);
  const [khataDrawerOpen, setKhataDrawerOpen] = useState<boolean>(false);
  const [khataDrawerSearch, setKhataDrawerSearch] = useState<string>('');
  const [khataDrawerCustomerId, setKhataDrawerCustomerId] = useState<string>('');
  const [khataPayAmount, setKhataPayAmount] = useState<string>('');
  const [khataPayMethod, setKhataPayMethod] = useState<string>('Cash');
  const [khataPayNote, setKhataPayNote] = useState<string>('');
  const [khataDateFrom, setKhataDateFrom] = useState<string>('');
  const [khataDateTo, setKhataDateTo] = useState<string>('');
  const [khataSubmitting, setKhataSubmitting] = useState<boolean>(false);
  const [confirmDeleteCounterAccount, setConfirmDeleteCounterAccount] = useState<boolean>(false);
  const [deletingCounterAccount, setDeletingCounterAccount] = useState<boolean>(false);

  // Modals
  const [assigningOrder, setAssigningOrder] = useState<OrderRecord | null>(null);
  const [offlineRiderConfirm, setOfflineRiderConfirm] = useState<{
    order: OrderRecord;
    rider: RiderRecord;
    reason: string;
  } | null>(null);
  const [rejectingOrder, setRejectingOrder] = useState<OrderRecord | null>(null);
  const [rejectReason, setRejectReason] = useState<string>('Item out of stock');
  const [bumpingOrder, setBumpingOrder] = useState<OrderRecord | null>(null);
  const [bumpReason, setBumpReason] = useState<IncompleteReason>('kitchen_unable_to_prepare');
  const [bumpNotes, setBumpNotes] = useState<string>('');

  // Table Free Modal (strictly gated on settled order or Manager PIN override)
  const [freeingTable, setFreeingTable] = useState<DiningTable | null>(null);
  const [overridePin, setOverridePin] = useState<string>('');
  const [overrideNote, setOverrideNote] = useState<string>('');
  const [freeTableError, setFreeTableError] = useState<string | null>(null);

  // COD Handover Modal
  const [handoverTarget, setHandoverTarget] = useState<{
    order: OrderRecord;
    assignment?: RiderAssignment;
  } | null>(null);
  const [receivedCashInput, setReceivedCashInput] = useState<string>('');
  const [handoverNote, setHandoverNote] = useState<string>('');
  const [confirmingHandover, setConfirmingHandover] = useState<boolean>(false);

  // Report unauthorized Counter access attempts directly to Admin Security Alerts
  useEffect(() => {
    if (!authReady || !user || isCounterAuthorized || !user.emailVerified || !user.email) return;
    void reportUnauthorizedAccessAttempt({
      user,
      portal: 'counter',
      reason: `Unauthorized Gmail (${user.email}) attempted to enter the Counter Portal.`,
      source: 'counter_login_gate',
    });
  }, [authReady, user, isCounterAuthorized]);

  // Heartbeat for Admin Device Sync Freshness
  useEffect(() => {
    if (!isCounterAuthorized) return;
    void reportDeviceSyncHeartbeat('counter', pendingSyncCount);
    const interval = window.setInterval(() => {
      void reportDeviceSyncHeartbeat('counter', pendingSyncCount);
    }, 45_000);
    return () => window.clearInterval(interval);
  }, [isCounterAuthorized, pendingSyncCount, reportDeviceSyncHeartbeat]);

  const togglePaperWidth = () => {
    const next = paperWidth === '80mm' ? '58mm' : '80mm';
    setPaperWidth(next);
    setPaperWidthSetting(next);
    pushToast('info', `RawBT thermal width set to ${next}`);
  };

  const handleChangeRawbtTransport = (mode: RawBtTransportMode) => {
    setRawbtTransport(mode);
    setRawBtTransportSetting(mode);
    pushToast(
      'info',
      mode === 'wifi'
        ? 'RawBT mode: Wi-Fi Local (ws://localhost:40213/)'
        : mode === 'bluetooth'
          ? 'RawBT mode: Bluetooth / Android Intent'
          : 'RawBT mode: Auto (Wi-Fi then Bluetooth)',
    );
  };

  const bumpStripEntries = useMemo(
    () => getOccupiedTablesForBumpStrip(tables, orders),
    [tables, orders],
  );

  const dailyItemCounts = useMemo(
    () => computeDailyItemCounts(orders, getKarachiDateKey()),
    [orders],
  );

  // Active Operational Orders (for bottom nav badge & COD queue)
  const activeBoardOrders = useMemo(
    () =>
      orders
        .filter((o) => isOrderVisibleInCounterActiveBoard(o))
        .sort((a, b) => compareDateDesc(a.createdAt, b.createdAt)),
    [orders],
  );

  const codAwaitingOrders = useMemo(
    () => activeBoardOrders.filter((o) => isAwaitingCodCashHandover(o)),
    [activeBoardOrders],
  );

  // 6-Queue Operational Counts: NEW | PREPARING | READY | DISPATCH | RIDER CASH DUE | COMPLETED
  const stageCounts = useMemo(() => {
    const counts: Record<SixQueue, number> & {activeTotal: number} = {
      new: 0,
      preparing: 0,
      ready: 0,
      dispatch: 0,
      cash_due: 0,
      completed: 0,
      activeTotal: 0,
    };
    for (const o of orders) {
      const q = resolveCounterSixQueue(o);
      if (q === 'exception') continue;
      counts[q] += 1;
      if (q !== 'completed') {
        counts.activeTotal += 1;
      }
    }
    return counts;
  }, [orders]);

  const filteredBoardOrders = useMemo(() => {
    const stageOrders = orders
      .filter((o) => resolveCounterSixQueue(o) === boardStage)
      .sort((a, b) =>
        boardStage === 'completed'
          ? compareDateDesc(a.completedAt || a.updatedAt || a.createdAt, b.completedAt || b.updatedAt || b.createdAt)
          : compareDateDesc(a.createdAt, b.createdAt),
      );

    if (boardStage !== 'completed') return stageOrders;

    const q = completedSearch.trim().toLowerCase();
    return stageOrders.filter((o) => {
      if (completedTypeFilter !== 'all' && o.orderType !== completedTypeFilter) return false;
      if (!q) return true;
      return (
        (o.orderNumber || '').toLowerCase().includes(q) ||
        (o.customerName || '').toLowerCase().includes(q) ||
        (o.customerPhone || '').toLowerCase().includes(q) ||
        (o.tableLabel || '').toLowerCase().includes(q) ||
        (o.riderName || '').toLowerCase().includes(q) ||
        (o.paymentMethod || '').toLowerCase().includes(q)
      );
    });
  }, [orders, boardStage, completedSearch, completedTypeFilter]);

  const filteredMenu = useMemo(() => {
    const q = menuSearch.trim().toLowerCase();
    return menuItems.filter((item) => {
      if (item.available === false) return false;
      const cls = resolveMenuClassification(item);
      if (selectedPrimaryCategory === 'Karahi') {
        if (cls.subcategory !== 'Karahi') return false;
      } else if (selectedPrimaryCategory !== 'all') {
        if (cls.primaryCategory !== selectedPrimaryCategory) return false;
      }
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        (item.categoryName || '').toLowerCase().includes(q) ||
        cls.primaryCategory.toLowerCase().includes(q)
      );
    });
  }, [menuItems, selectedPrimaryCategory, menuSearch]);

  const activePaymentOrder = useMemo(
    () => (paymentOrderId ? orders.find((o) => resolveOrderDocId(o) === paymentOrderId) || null : null),
    [orders, paymentOrderId],
  );

  const openPaymentModal = (order: OrderRecord, completeAfter = false) => {
    const docId = resolveOrderDocId(order);
    const summary = computeOrderPaymentSummary(order);
    const normPhone = order.customerPhone ? normalizePkPhone(order.customerPhone) : '';
    const matchedCust = normPhone.length >= 7
      ? customers.find((c) => normalizePkPhone(c.phone || '') === normPhone)
      : undefined;

    setPaymentOrderId(docId);
    setPaymentCompleteAfter(completeAfter);
    setPaymentRows([
      {
        method: order.paymentMethod && PAYMENT_OPTIONS.includes(order.paymentMethod) ? order.paymentMethod : 'Cash',
        amountPkr: summary.remainingBalancePkr,
        transactionId: '',
        note: '',
      },
    ]);
    setMoveToKhata(false);
    setKhataCustomerId(matchedCust?.id || '');
    setKhataCustomerName(matchedCust?.name || order.customerName || '');
    setKhataCustomerPhone(matchedCust?.phone || order.customerPhone || '');
    setKhataOverridePin('');
    setPaymentNote('');
    setReversingEntryId(null);
    setReversalReason('');
    setReversalPin('');
  };

  const cartSubtotal = useMemo(
    () => cart.reduce((sum, li) => sum + li.lineTotalPkr, 0),
    [cart],
  );
  const cartTotal = useMemo(
    () => cartSubtotal + (orderType === 'delivery' ? Math.max(0, deliveryFeePkr) : 0),
    [cartSubtotal, orderType, deliveryFeePkr],
  );

  const addItemToCart = (item: MenuItem, variant?: MenuItemVariant) => {
    const unitPrice = variant ? resolveVariantPricePkr(item.pricePkr, variant) : item.pricePkr;
    const labelName = variant ? `${item.name} (${variant.name})` : item.name;
    const lineKey = variant ? `${item.id}__${variant.id || variant.name}` : item.id;

    setCart((prev) => {
      const existingIdx = prev.findIndex((x) => x.lineId === lineKey);
      if (existingIdx >= 0) {
        const next = [...prev];
        const qty = next[existingIdx].quantity + 1;
        next[existingIdx] = {
          ...next[existingIdx],
          quantity: qty,
          lineTotalPkr: qty * next[existingIdx].unitPricePkr,
        };
        return next;
      }
      return [
        ...prev,
        {
          lineId: lineKey,
          itemId: item.id,
          name: labelName,
          unitPricePkr: unitPrice,
          quantity: 1,
          lineTotalPkr: unitPrice,
          source: 'pos',
          addedAt: new Date().toISOString(),
        },
      ];
    });
  };

  const addDailyOfferToCart = (offer: DailyOffer) => {
    try {
      const validatedPrice = resolveValidatedOfferPrice(offer, Date.now());
      const lineKey = `offer__${offer.id}`;
      const labelName = `[OFFER] ${offer.title}`;
      setCart((prev) => {
        const existingIdx = prev.findIndex((x) => x.lineId === lineKey);
        if (existingIdx >= 0) {
          const next = [...prev];
          const qty = next[existingIdx].quantity + 1;
          next[existingIdx] = {
            ...next[existingIdx],
            unitPricePkr: validatedPrice,
            quantity: qty,
            lineTotalPkr: qty * validatedPrice,
          };
          return next;
        }
        return [
          ...prev,
          {
            lineId: lineKey,
            itemId: offer.id,
            name: labelName,
            unitPricePkr: validatedPrice,
            quantity: 1,
            note: `Daily Offer (${offer.discountPercent}% OFF · Reg Rs ${offer.regularPricePkr})`,
            lineTotalPkr: validatedPrice,
            source: 'pos',
            addedAt: new Date().toISOString(),
          },
        ];
      });
      pushToast('success', `Added Daily Offer "${offer.title}" at validated price ${formatPkr(validatedPrice)}.`);
    } catch (err) {
      pushToast(
        'error',
        err instanceof Error ? err.message : 'This Daily Offer has expired or is no longer valid.',
      );
    }
  };

  const handleOnlineBoardAction = async (
    order: OrderRecord,
    action: 'accept' | 'send_kitchen' | 'preparing' | 'ready' | 'dispatch' | 'complete',
  ) => {
    const orderDocId = resolveOrderDocId(order);
    if (busyOrderId === orderDocId) return;
    if (action === 'dispatch' && order.orderType === 'delivery') {
      setAssigningOrder(order);
      return;
    }
    if (action === 'complete') {
      const paySummary = computeOrderPaymentSummary(order);
      if (paySummary.remainingBalancePkr > 0) {
        openPaymentModal(order, true);
        return;
      }
    }
    setBusyOrderId(orderDocId);
    try {
      const targetStage =
        action === 'accept'
          ? 'CONFIRMED'
          : action === 'send_kitchen'
            ? 'SENT_TO_KITCHEN'
            : action === 'preparing'
              ? 'PREPARING'
              : action === 'ready'
                ? 'READY'
                : action === 'dispatch'
                  ? 'DISPATCHED'
                  : 'COMPLETED';
      const res = await transitionOrderStage(order, targetStage);
      if (res.ok) {
        if (action === 'send_kitchen') {
          void handlePrintViaRawBt(order, 'kitchen_ticket', false);
        }
        if (res.message) {
          pushToast('success', res.message);
        }
      } else {
        if (action === 'send_kitchen' && res.alreadyHandled) {
          void handlePrintViaRawBt(order, 'kitchen_ticket', false);
        }
        if (res.message) {
          pushToast(res.notFound ? 'warning' : 'info', res.message);
        }
      }
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Failed to update order stage.');
    } finally {
      setBusyOrderId(null);
    }
  };

  const updateCartQty = (lineId: string, delta: number) => {
    setCart((prev) =>
      prev
        .map((li) => {
          if (li.lineId !== lineId) return li;
          const nextQty = li.quantity + delta;
          if (nextQty <= 0) return null;
          return {...li, quantity: nextQty, lineTotalPkr: nextQty * li.unitPricePkr};
        })
        .filter((x): x is OrderLineItem => x !== null),
    );
  };

  const handlePrintViaRawBt = async (
    order: OrderRecord,
    jobType: 'kitchen_ticket' | 'customer_receipt',
    explicitReprint = false,
  ) => {
    const actor = user?.email || adminProfile?.email || 'counter';
    const result = await dispatchRawBtPrint({
      order,
      settings,
      jobType,
      paperWidth,
      requestedByRole: 'counter',
      requestedByEmail: actor,
      deviceId: getOrCreateDeviceId(),
      explicitReprint,
    });

    if (result.duplicateBlocked) {
      pushToast(
        'info',
        `Already printed (${jobType === 'kitchen_ticket' ? 'KOT' : 'Bill'}) for rev #${order.orderRevision || 1}. Use Reprint to print again.`,
      );
      return;
    }

    const nowIso = new Date().toISOString();
    const orderDocId = resolveOrderDocId(order);
    void safeSetDoc('printJobs', result.job.id, result.job as unknown as Record<string, unknown>);
    void safeUpdateDoc('orders', orderDocId, {
      lastPrintJobId: result.job.id,
      lastPrintStatus: result.honestStatus,
      lastPrintedAt: nowIso,
      ...(jobType === 'kitchen_ticket'
        ? {kitchenPrintCount: (order.kitchenPrintCount || 0) + 1}
        : {customerPrintCount: (order.customerPrintCount || 0) + 1}),
      updatedAt: nowIso,
    });

    if (result.ok) {
      const label = result.honestStatus === 'sent_to_rawbt' ? 'Sent to RawBT' : 'Printed';
      pushToast(
        'success',
        `${label}: #${order.orderNumber} (${jobType === 'kitchen_ticket' ? 'Kitchen Ticket' : 'Customer Receipt'})`,
      );
    } else {
      pushToast('error', result.message || 'Print failed — check RawBT app or printer connection.');
    }
  };

  const handleSubmitNewOrder = async (overrideTableId?: string, overrideGuests?: number) => {
    if (cart.length === 0) {
      pushToast('warning', 'Add at least one item to place an order.');
      return;
    }

    const effectiveTableId = overrideTableId !== undefined ? overrideTableId : selectedTableId;
    const effectiveGuests = overrideGuests !== undefined ? overrideGuests : guestCount;

    if (orderType === 'dine_in') {
      if (!effectiveTableId) {
        setTableSplashModalOpen(true);
        return;
      }
      if (!effectiveGuests || effectiveGuests < 1) {
        pushToast('warning', 'Enter a valid guest count (minimum 1).');
        return;
      }
    }

    if (orderType === 'delivery') {
      if (!customerPhone.trim() || !deliveryAddress.trim()) {
        pushToast('warning', 'Delivery orders require customer phone and delivery address.');
        return;
      }
    }

    const selectedTable = tables.find((t) => t.id === effectiveTableId);

    // Validate Direct Udhaar / Khata if enabled at order creation
    let udhaarCust: {id: string; name: string; phone: string} | undefined;
    if (newOrderUdhaarMode) {
      const selected = newOrderUdhaarCustId
        ? customers.find((c) => c.id === newOrderUdhaarCustId)
        : undefined;
      const normPhone = customerPhone.trim() ? normalizePkPhone(customerPhone.trim()) : '';
      const matched =
        selected ||
        (normPhone.length >= 7
          ? customers.find((c) => normalizePkPhone(c.phone || '') === normPhone)
          : undefined);
      const effName = (matched?.name || customerName).trim();
      const effPhone = (matched?.phone || customerPhone).trim();
      if (!effName || normalizePkPhone(effPhone).length < 7) {
        pushToast('warning', 'Direct Udhaar requires selecting a Khata customer or entering name + phone.');
        return;
      }
      const requestedCollected = Math.max(0, Math.round(Number(collectedNowInput || 0) || 0));
      const remainingCredit = Math.max(0, cartTotal - Math.min(cartTotal, requestedCollected));
      if (remainingCredit <= 0) {
        pushToast('warning', 'Order total is already covered by collected cash. Uncheck Direct Udhaar.');
        return;
      }
      const creditCheck = evaluateCustomerCreditLimit({
        creditLimitPkr: matched?.creditLimitPkr || 0,
        currentBalancePkr: matched?.khataBalancePkr || 0,
        requestedCreditPkr: remainingCredit,
        isIdentifiedCustomer: true,
        isSuspended: matched?.creditStatus === 'suspended',
      });
      const expectedPin = (settings.deletePinCode || '1755').trim();
      if (creditCheck.requiresAdminOverride && newOrderUdhaarPin.trim() !== expectedPin) {
        pushToast(
          'error',
          creditCheck.reason || 'Credit limit exceeded. Enter Manager PIN Override to place Udhaar order.',
        );
        return;
      }
      udhaarCust = {
        id: matched?.id || `cust_${normalizePkPhone(effPhone)}`,
        name: effName,
        phone: effPhone,
      };
    }

    setSubmittingOrder(true);
    try {
      const nowIso = new Date().toISOString();
      const orderId = generateIdempotentOrderId('ctr');
      const orderNumber = `DS-${Date.now().toString().slice(-4)}-${orderId.slice(-3).toUpperCase()}`;
      const isOnlineMethod = !newOrderUdhaarMode && paymentMethod !== 'Cash';
      const isPaidOnline = isOnlineMethod && markOnlinePaidNow;
      const requestedCollected = newOrderUdhaarMode
        ? Math.max(0, Math.round(Number(collectedNowInput || 0) || 0))
        : Math.max(0, Math.round(Number(collectedNowInput || 0) || 0));
      const initialPaidPkr = isPaidOnline
        ? cartTotal
        : Math.min(cartTotal, requestedCollected);
      const actor = user?.email || adminProfile?.email || 'counter';
      const initialLedger =
        initialPaidPkr > 0
          ? [
              buildPaymentLedgerEntry({
                orderId,
                method: paymentMethod,
                amountPkr: initialPaidPkr,
                receivedBy: actor,
                deviceId: getOrCreateDeviceId(),
                transactionId: newOrderTxRef.trim() || undefined,
                note: 'Collected at order creation',
                createdAt: nowIso,
              }),
            ]
          : [];
      const paySummary = computeOrderPaymentSummary({
        totalPkr: cartTotal,
        paidPkr: initialPaidPkr,
        paymentMethod: newOrderUdhaarMode ? 'Khata Credit' : paymentMethod,
        paymentStatus: initialPaidPkr >= cartTotal && cartTotal > 0 ? 'paid' : initialPaidPkr > 0 ? 'partial' : 'unpaid',
        paymentLedger: initialLedger,
      });

      // Instant optimistic table occupancy update (0ms, non-blocking)
      if (orderType === 'dine_in' && selectedTable) {
        void safeUpdateDoc('tables', selectedTable.id, {
          status: 'occupied',
          guestCount: effectiveGuests,
          activeOrderId: orderId,
          serverName: adminProfile?.name || user?.displayName || 'Counter',
          updatedAt: nowIso,
        });
      }

      const newOrder: OrderRecord = {
        id: orderId,
        firestoreDocId: orderId,
        orderNumber,
        channel: orderSource,
        orderType,
        status: 'preparing',
        operationalState: 'PREPARING',
        paymentState: isPaidOnline
          ? 'ONLINE_PAID_VERIFIED'
          : paySummary.paymentStatusNormalized === 'PAID'
            ? 'PAID_COMPLETE'
            : orderType === 'delivery' && paymentMethod === 'Cash' && !newOrderUdhaarMode
              ? 'COD_PENDING_COLLECTION'
              : 'UNPAID',
        orderRevision: 1,
        tableId: orderType === 'dine_in' ? selectedTable?.id : undefined,
        tableLabel: orderType === 'dine_in' && selectedTable ? `Table ${selectedTable.number}` : undefined,
        guestCount: orderType === 'dine_in' ? effectiveGuests : undefined,
        serverName: adminProfile?.name || user?.displayName || 'Counter',
        customerName:
          udhaarCust?.name ||
          customerName.trim() ||
          (orderType === 'dine_in' ? 'Dine-In Guest' : 'Walk-In Customer'),
        customerPhone: udhaarCust?.phone || customerPhone.trim() || undefined,
        deliveryAddress: orderType === 'delivery' ? deliveryAddress.trim() : undefined,
        deliveryInstructions: orderType === 'delivery' ? deliveryInstructions.trim() || undefined : undefined,
        items: cart,
        subtotalPkr: cartSubtotal,
        discountPkr: 0,
        taxPkr: 0,
        deliveryFeePkr: orderType === 'delivery' ? Math.max(0, deliveryFeePkr) : 0,
        extraChargesPkr: 0,
        totalPkr: cartTotal,
        paidPkr: paySummary.totalValidPaidPkr,
        remainingBalancePkr: paySummary.remainingBalancePkr,
        paymentMethod: newOrderUdhaarMode ? 'Khata Credit' : paymentMethod,
        paymentStatus: paySummary.legacyPaymentStatus,
        paymentStateNormalized: paySummary.paymentStatusNormalized,
        paymentLedger: initialLedger,
        paymentVerificationStatus: isPaidOnline ? 'verified' : 'not_required',
        transactionId: newOrderTxRef.trim() || undefined,
        codExpectedPkr:
          orderType === 'delivery' && paymentMethod === 'Cash' && !newOrderUdhaarMode
            ? paySummary.remainingBalancePkr
            : 0,
        offlinePriceSnapshot: !isOnline,
        createdByRole: 'counter',
        createdDeviceId: getOrCreateDeviceId(),
        acceptedAt: nowIso,
        acceptedBy: actor,
        updatedBy: actor,
        preparationStartedAt: nowIso,
        preparationTargetMinutes: settings.prepTargetMinutes || 20,
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      // Non-blocking instant write to Firestore IndexedDB cache (0ms)
      // Background outbox sync handles cloud replication without blocking cashier UI (awaitCloud: true supported when hard cloud flush requested).
      if (!isOnline) {
        void putOutboxItem(
          createOutboxRecord({
            operationId: `ctr_ord_${orderId}`,
            entityId: orderId,
            collectionName: 'orders',
            type: 'set',
            payload: newOrder as unknown as Record<string, unknown>,
            sourcePortal: 'counter',
            userId: user?.uid,
            idempotencyKey: orderId,
            offlinePriceSnapshot: true,
          }),
        );
      }
      void safeSetDoc('orders', orderId, newOrder as unknown as Record<string, unknown>, {
        awaitCloud: false,
      });

      // Background Udhaar settlement if active
      if (newOrderUdhaarMode && udhaarCust && paySummary.remainingBalancePkr > 0) {
        void collectOrderPayment({
          order: newOrder,
          payments: [],
          moveRemainingToKhata: true,
          customerId: udhaarCust.id,
          customerName: udhaarCust.name,
          customerPhone: udhaarCust.phone,
          adminOverridePin: newOrderUdhaarPin.trim() || undefined,
          note: `Direct Udhaar at order creation (#${orderNumber})`,
        });
      }

      // Background event logging
      void safeSetDoc(`orders/${orderId}/events`, `evt_create_${Date.now()}`, {
        action: 'counter_order_created',
        toStatus: 'preparing',
        note: `Created at Counter App (${orderType}, ${orderSource}, ${newOrderUdhaarMode ? 'Khata Credit' : paymentMethod}, Paid Rs ${paySummary.totalValidPaidPkr}, Due Rs ${paySummary.remainingBalancePkr}${!isOnline ? ', offline snapshot' : ''})`,
        actorEmail: actor,
        createdAt: nowIso,
      });

      // Non-blocking background RawBT KOT print
      void handlePrintViaRawBt(newOrder, 'kitchen_ticket', false);

      // Instant UI reset — keep cashier on Menu screen ready for next order!
      setCart([]);
      setCartSheetOpen(false);
      setTableSplashModalOpen(false);
      setSelectedTableId('');
      setCustomerName('');
      setCustomerPhone('');
      setDeliveryAddress('');
      setDeliveryInstructions('');
      setMarkOnlinePaidNow(false);
      setNewOrderUdhaarMode(false);
      setNewOrderUdhaarCustId('');
      setNewOrderUdhaarPin('');
      setCollectedNowInput('0');
      setNewOrderTxRef('');
      setOrderSource('counter_app');
      pushToast(
        'success',
        `Order #${orderNumber} placed & sent to Kitchen!`,
      );
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Failed to create order.');
    } finally {
      setSubmittingOrder(false);
    }
  };

  const handleAdvanceOrderStatus = async (order: OrderRecord) => {
    const orderDocId = resolveOrderDocId(order);
    if (busyOrderId === orderDocId) return;
    const st = resolveOperationalState(order);

    if (st === 'READY' && order.orderType === 'delivery') {
      setAssigningOrder(order);
      return;
    }

    if (st === 'READY') {
      const paySummary = computeOrderPaymentSummary(order);
      if (paySummary.remainingBalancePkr > 0) {
        openPaymentModal(order, true);
        return;
      }
    }

    const targetStage =
      st === 'NEW' || st === 'CONFIRMED'
        ? 'PREPARING'
        : st === 'PREPARING'
          ? 'READY'
          : st === 'READY'
            ? 'COMPLETED'
            : null;
    if (!targetStage) return;

    setBusyOrderId(orderDocId);
    try {
      const result = await transitionOrderStage(order, targetStage);

      if (!result.ok) {
        if (result.alreadyHandled) {
          pushToast('info', result.message || `#${order.orderNumber} was already updated on another terminal.`);
        } else if (result.notFound) {
          pushToast('error', result.message || `Order #${order.orderNumber} no longer exists. Order list refreshed.`);
        } else {
          pushToast('warning', result.message || 'Unable to update order status.');
        }
        return;
      }

      if (targetStage === 'PREPARING') {
        void handlePrintViaRawBt(
          {...order, id: result.docId || orderDocId, firestoreDocId: result.docId || orderDocId, status: 'preparing', operationalState: 'PREPARING'},
          'kitchen_ticket',
          false,
        );
      }

      pushToast('success', result.message || `#${order.orderNumber} updated to ${targetStage}.`);
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Failed to update order stage.');
    } finally {
      setBusyOrderId(null);
    }
  };

  const handleConfirmRejectOrder = async () => {
    if (!rejectingOrder) return;
    const reason = rejectReason.trim();
    if (!reason) {
      pushToast('warning', 'Enter a short reason for rejecting this order.');
      return;
    }
    const nowIso = new Date().toISOString();
    const actor = user?.email || adminProfile?.email || 'counter';
    const rejectDocId = resolveOrderDocId(rejectingOrder);
    try {
      await safeUpdateDoc('orders', rejectDocId, {
        status: 'cancelled',
        operationalState: 'CANCELLED',
        rejectedAt: nowIso,
        rejectedReason: reason.slice(0, 300),
        updatedBy: actor,
        updatedAt: nowIso,
      });
      await safeSetDoc('publicOrderTracking', rejectDocId, {
        id: rejectDocId,
        orderNumber: rejectingOrder.orderNumber,
        orderType: rejectingOrder.orderType,
        status: 'cancelled',
        paymentMethod: rejectingOrder.paymentMethod,
        paymentStatus: rejectingOrder.paymentStatus,
        totalPkr: rejectingOrder.totalPkr,
        updatedAt: nowIso,
      });
      if (rejectingOrder.tableId) {
        await safeUpdateDoc('tables', rejectingOrder.tableId, {
          status: 'free',
          guestCount: 0,
          activeOrderId: '',
          serverName: '',
          updatedAt: nowIso,
        });
      }
      await safeSetDoc(`orders/${rejectDocId}/events`, `evt_rej_${Date.now()}`, {
        action: 'counter_order_rejected',
        fromStatus: rejectingOrder.status,
        toStatus: 'cancelled',
        note: `Rejected at Counter: ${reason}`,
        actorEmail: actor,
        createdAt: nowIso,
      });
      pushToast('warning', `Order #${rejectingOrder.orderNumber} rejected & logged.`);
      setRejectingOrder(null);
      setRejectReason('Item out of stock');
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Unable to reject order.');
    }
  };

  const handleConfirmFreeTable = async () => {
    if (!freeingTable) return;
    setFreeTableError(null);

    const activeOrder = orders.find(
      (o) =>
        o.id === freeingTable.activeOrderId ||
        (o.tableId === freeingTable.id && isOrderVisibleInCounterActiveBoard(o)),
    );
    const hasUnsettledOrder =
      Boolean(activeOrder) &&
      activeOrder!.status !== 'completed' &&
      activeOrder!.status !== 'cancelled' &&
      activeOrder!.paymentStatus !== 'paid';

    const expectedPin = (settings.deletePinCode || '1755').trim();
    if (hasUnsettledOrder) {
      if (overridePin.trim() !== expectedPin) {
        setFreeTableError(
          `Active order #${activeOrder?.orderNumber} is not settled yet. Settle it first OR enter the Manager Override PIN.`,
        );
        return;
      }
      if (!overrideNote.trim()) {
        setFreeTableError('Enter a short audit reason for manager override table release.');
        return;
      }
    }

    const nowIso = new Date().toISOString();
    const actor = user?.email || adminProfile?.email || 'counter';
    await safeUpdateDoc('tables', freeingTable.id, {
      status: 'free',
      guestCount: 0,
      activeOrderId: '',
      serverName: '',
      updatedAt: nowIso,
    });

    if (activeOrder && hasUnsettledOrder) {
      await safeSetDoc(`orders/${activeOrder.id}/events`, `evt_tbl_free_${Date.now()}`, {
        action: 'counter_table_freed_override',
        note: `Table ${freeingTable.number} freed via Manager Override: ${overrideNote.trim()}`,
        actorEmail: actor,
        createdAt: nowIso,
      });
    }

    pushToast('success', `Table ${freeingTable.number} is now FREE.`);
    setFreeingTable(null);
    setOverridePin('');
    setOverrideNote('');
  };

  const openCodHandoverModal = (order: OrderRecord) => {
    const assignment = riderAssignments.find((a) => a.orderId === order.id);
    const expected = Math.round(
      Number(assignment?.collectedCashPkr ?? order.codCollectedByRiderPkr ?? order.totalPkr ?? 0),
    );
    setHandoverTarget({order, assignment});
    setReceivedCashInput(String(expected));
    setHandoverNote('');
  };

  const handleConfirmCodHandover = async () => {
    if (!handoverTarget) return;
    const received = Math.max(0, Math.round(Number(receivedCashInput || 0)));
    setConfirmingHandover(true);
    try {
      if (handoverTarget.assignment) {
        await confirmRiderCashAtCounter(handoverTarget.assignment, {
          confirmedAmountPkr: received,
          note: handoverNote.trim(),
        });
      } else {
        // Fallback if COD delivery was completed without a riderAssignment doc
        const order = handoverTarget.order;
        const evalCod = evaluateCodHandover({
          expectedPkr: order.totalPkr,
          riderCollectedPkr: order.codCollectedByRiderPkr ?? order.totalPkr,
          counterReceivedPkr: received,
        });
        const nowIso = new Date().toISOString();
        await safeUpdateDoc('orders', order.id, {
          status: evalCod.legacyOrderStatus,
          ...(evalCod.hasDiscrepancy ? {needsAdminReview: true} : {completedAt: order.completedAt || nowIso}),
          operationalState: evalCod.operationalState,
          paymentState: evalCod.paymentState,
          paymentStatus: evalCod.hasDiscrepancy ? 'partial' : 'paid',
          paidPkr: Math.min(order.totalPkr, received),
          remainingBalancePkr: Math.max(0, order.totalPkr - Math.min(order.totalPkr, received)),
          codCollectionStatus: evalCod.hasDiscrepancy ? 'disputed' : 'received_at_counter',
          codExpectedPkr: order.totalPkr,
          codConfirmedAmountPkr: received,
          codHandedOverPkr: received,
          codShortagePkr: evalCod.shortagePkr,
          codDiscrepancyPkr: evalCod.discrepancyPkr,
          codReconciliationNote: handoverNote.trim() || undefined,
          updatedAt: nowIso,
        });
        pushToast(
          evalCod.hasDiscrepancy ? 'warning' : 'success',
          evalCod.hasDiscrepancy
            ? `COD discrepancy recorded (Short Rs ${evalCod.shortagePkr}) — Admin alerted.`
            : `COD Rs ${received} confirmed for #${order.orderNumber}.`,
        );
      }
      setHandoverTarget(null);
      setReceivedCashInput('');
      setHandoverNote('');
    } finally {
      setConfirmingHandover(false);
    }
  };

  const openPrinterSettings = async () => {
    setPrinterSettingsOpen(true);
    const status = await checkRawBtAvailability();
    setRawbtStatus(status);
  };

  const handleRunTestPrint = async () => {
    setTestingPrint(true);
    try {
      const res = await dispatchRawBtTestPrint({
        paperWidth,
        settings,
        appLabel: 'Dera Counter Terminal',
      });
      if (res.ok) {
        pushToast('success', res.message);
      } else {
        pushToast('error', res.message);
      }
    } finally {
      setTestingPrint(false);
    }
  };

  const openCounterEditModal = (order: OrderRecord) => {
    if (isOrderReadOnlyForStaff(order)) {
      pushToast('warning', 'Completed/cancelled orders are read-only for Counter.');
      return;
    }
    setEditingOrder(order);
    setEditDraftItems(order.items.map((i) => ({...i})));
    setEditReason('');
  };

  const handleSaveCounterOrderEdit = async () => {
    if (!editingOrder) return;
    setEditSubmitting(true);
    try {
      const res = await counterEditOrderItems({
        order: editingOrder,
        updatedItems: editDraftItems,
        reason: editReason,
      });
      if (!res.ok) {
        pushToast('error', res.message);
        return;
      }
      setEditingOrder(null);
      setEditReason('');
    } finally {
      setEditSubmitting(false);
    }
  };

  const handleAppendItemToExistingOrder = async (order: OrderRecord, item: MenuItem, variant?: MenuItemVariant) => {
    if (isOrderReadOnlyForStaff(order)) {
      pushToast('warning', 'Completed orders are read-only for Counter.');
      return;
    }
    const unitPrice = variant ? resolveVariantPricePkr(item.pricePkr, variant) : item.pricePkr;
    const labelName = variant ? `${item.name} (${variant.name})` : item.name;
    const nowIso = new Date().toISOString();
    const actor = user?.email || adminProfile?.email || 'counter';
    const newLine: OrderLineItem = {
      lineId: `${variant ? `${item.id}__${variant.id || variant.name}` : item.id}_add_${Date.now().toString().slice(-4)}`,
      itemId: item.id,
      name: labelName,
      unitPricePkr: unitPrice,
      quantity: 1,
      lineTotalPkr: unitPrice,
      source: 'pos',
      isAddOn: true,
      addedAt: nowIso,
    };
    const updatedItems = [...order.items, newLine];
    const subtotalPkr = updatedItems.reduce((s, x) => s + x.lineTotalPkr, 0);
    const totalPkr = Math.max(
      0,
      subtotalPkr - (order.discountPkr || 0) + (order.taxPkr || 0) + (order.deliveryFeePkr || 0) + (order.extraChargesPkr || 0),
    );
    const summary = computeOrderPaymentSummary({...order, totalPkr});
    const orderDocId = resolveOrderDocId(order);
    const nextRevision = (order.orderRevision || 1) + 1;
    await safeUpdateDoc('orders', orderDocId, {
      items: updatedItems,
      lastAddOnId: `addon_${Date.now()}`,
      lastAddOnItems: [newLine],
      lastAddOnAt: nowIso,
      subtotalPkr,
      totalPkr,
      paidPkr: summary.totalValidPaidPkr,
      remainingBalancePkr: summary.remainingBalancePkr,
      paymentStatus: summary.legacyPaymentStatus,
      paymentStateNormalized: summary.paymentStatusNormalized,
      orderRevision: nextRevision,
      updatedBy: actor,
      updatedAt: nowIso,
    });
    await safeSetDoc(`orders/${orderDocId}/events`, `evt_add_${Date.now()}`, {
      action: 'counter_item_added',
      note: `Added 1x ${labelName} (Rs ${unitPrice})`,
      actorEmail: actor,
      createdAt: nowIso,
    });
    pushToast('success', `Added 1x ${labelName} to #${order.orderNumber}.`);
  };

  const handleReceiveUdhaarPayment = async () => {
    const targetCust = customers.find((c) => c.id === khataDrawerCustomerId);
    if (!targetCust) {
      pushToast('warning', 'Select a Khata customer first.');
      return;
    }
    const amt = Math.round(Number(khataPayAmount || 0) || 0);
    if (amt <= 0) {
      pushToast('warning', 'Enter a valid payment amount greater than Rs 0.');
      return;
    }
    setKhataSubmitting(true);
    try {
      const res = await recordKhataOperation({
        customerId: targetCust.id,
        customerName: targetCust.name,
        customerPhone: targetCust.phone,
        type: 'repayment',
        amountPkr: amt,
        paymentMethod: khataPayMethod,
        referenceNote: khataPayNote.trim() || `Counter Udhaar payment (${khataPayMethod})`,
      });
      if (!res.ok) {
        pushToast('error', res.message);
        return;
      }
      pushToast('success', res.message);
      setKhataPayAmount('');
      setKhataPayNote('');
    } finally {
      setKhataSubmitting(false);
    }
  };

  const handlePrintKhataStatement = async (mode: 'rawbt' | 'pdf') => {
    const targetCust = customers.find((c) => c.id === khataDrawerCustomerId);
    if (!targetCust) {
      pushToast('warning', 'Select a customer first.');
      return;
    }
    const filteredTx = khataTransactions
      .filter((t) => t.customerId === targetCust.id)
      .filter((t) => {
        const d = toSafeIsoString(t.createdAt).slice(0, 10);
        if (khataDateFrom && d < khataDateFrom) return false;
        if (khataDateTo && d > khataDateTo) return false;
        return true;
      })
      .sort((a, b) => compareDateAsc(a.createdAt, b.createdAt));

    if (mode === 'pdf') {
      downloadCustomerKhataStatementPdf({
        customer: targetCust,
        transactions: filteredTx,
        settings,
        filterLabel:
          khataDateFrom || khataDateTo
            ? `${khataDateFrom || 'Start'} to ${khataDateTo || 'Today'}`
            : 'All Time',
      });
      pushToast('success', `Downloaded Khata PDF statement for ${targetCust.name}.`);
      return;
    }

    const statementText = formatCustomerKhataStatementText({
      customer: targetCust,
      transactions: filteredTx,
      settings,
      paperWidth,
      fromDate: khataDateFrom || undefined,
      toDate: khataDateTo || undefined,
    });
    const res = await dispatchRawBtTextPrint({
      plainText: statementText,
      paperWidth,
      title: `Khata-${targetCust.name}`,
      settings,
    });
    pushToast(res.ok ? 'success' : 'error', res.message);
  };

  // Auth Gate
  if (!authReady) {
    return (
      <div className="min-h-screen bg-[#0f172a] text-[#f8fafc] flex items-center justify-center p-6">
        <div className="bg-slate-800 border border-slate-700 rounded-2xl px-6 py-5 flex items-center gap-3">
          <RefreshCw className="w-5 h-5 text-[#3B82F6] animate-spin" />
          <span className="text-sm font-semibold">Starting Dera Shanwari Counter...</span>
        </div>
      </div>
    );
  }

  if (!isCounterAuthorized) {
    return (
      <div className="min-h-screen bg-[#0f172a] text-[#f8fafc] flex items-center justify-center p-5">
        <div className="w-full max-w-md rounded-3xl bg-slate-900 border border-slate-700/80 shadow-2xl p-6 space-y-5 text-center">
          <div className="w-14 h-14 rounded-2xl bg-amber-500/15 border border-amber-400/35 text-amber-400 flex items-center justify-center mx-auto">
            <ShoppingBag className="w-7 h-7" />
          </div>
          <div>
            <h1 className="text-xl font-extrabold text-white">Dera Shanwari Counter Portal</h1>
            <p className="text-xs text-slate-400 mt-1">
              Authorized Counter &amp; Cashier Gmail access required. Permissions are enforced server-side.
            </p>
          </div>
          {authError && (
            <div role="alert" className="rounded-xl bg-rose-950/70 border border-rose-500/40 px-3.5 py-2.5 text-xs text-rose-200 text-left">
              {authError}
            </div>
          )}
          {user && !authError && (
            <div className="rounded-xl bg-amber-950/50 border border-amber-500/40 px-3.5 py-2.5 text-xs text-amber-200">
              Signed in as <strong>{user.email}</strong>, which does not have an active Counter role. Ask the Owner to grant Counter access in Staff Access Control.
            </div>
          )}
          <div className="space-y-2.5">
            <button
              type="button"
              onClick={() => void signInWithGoogle()}
              className="w-full py-3 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-sm transition cursor-pointer"
            >
              Sign In with Authorized Gmail (Counter)
            </button>
            <button
              type="button"
              onClick={() => void signInWithGoogleRedirect()}
              className="w-full py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold text-xs border border-slate-700 transition cursor-pointer"
            >
              Use Redirect Sign-In (Mobile / WebView)
            </button>
            {user && (
              <button
                type="button"
                onClick={() => void logout()}
                className="w-full py-2 rounded-xl bg-rose-950/60 hover:bg-rose-900/70 text-rose-200 font-semibold text-xs border border-rose-800/60 transition cursor-pointer"
              >
                Sign Out ({user.email})
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#0f172a] text-[#f8fafc] flex flex-col pb-24">
      {/* Top Command Bar: 1. Menu POS, 2. Online Orders, 3. Tables (RED count), 4. Printer, 5. Profile */}
      <header className="sticky top-0 z-30 bg-[#0f172a]/95 backdrop-blur-md border-b border-slate-800 px-3 py-2 shadow-lg">
        <div className="max-w-4xl mx-auto flex items-center justify-between gap-2">
          {/* Logo & Operational Status */}
          <div className="flex items-center gap-2 min-w-0 shrink-0">
            <img
              src="./branding/counter/counter-logo.svg"
              alt="Dera Counter"
              onError={(e) => {
                const target = e.currentTarget;
                if (!target.dataset.fallbackUsed) {
                  target.dataset.fallbackUsed = '1';
                  target.src = './branding/counter/counter-icon-192.png';
                }
              }}
              className="w-8 h-8 rounded-xl object-cover border border-red-500/40 bg-zinc-950 shrink-0"
            />
            <div className="hidden sm:block min-w-0">
              <h1 className="text-xs font-black tracking-tight text-white uppercase leading-none">
                Dera Counter
              </h1>
              <p className="text-[10px] text-slate-400 font-semibold truncate leading-tight mt-0.5">
                {activeCashier} · {paperWidth}
              </p>
            </div>
          </div>

          {/* 5 Core Top Command Bar Actions */}
          <div className="flex items-center gap-1.5 flex-1 justify-end sm:justify-center flex-wrap">
            {/* 1. Menu POS */}
            <button
              type="button"
              onClick={() => setActiveTab('new_order')}
              className={`min-h-[38px] px-2.5 sm:px-3 rounded-xl border text-xs font-extrabold flex items-center gap-1.5 transition cursor-pointer relative ${
                activeTab === 'new_order'
                  ? 'bg-[#2563EB] border-[#3B82F6] text-white shadow-md shadow-blue-900/40'
                  : 'bg-slate-800/90 border-slate-700 text-slate-200 hover:border-slate-500'
              }`}
              title="Open Local Counter POS Menu"
            >
              <Plus className="w-3.5 h-3.5 text-emerald-400" />
              <span>Menu POS</span>
              {cart.length > 0 && (
                <span className="px-1.5 min-w-[18px] h-[18px] rounded-full bg-emerald-500 text-slate-950 text-[10px] font-black flex items-center justify-center">
                  {cart.length}
                </span>
              )}
            </button>

            {/* 2. Dedicated Online Orders Board (8 columns) */}
            <button
              type="button"
              onClick={() => setActiveTab('online_orders')}
              className={`min-h-[38px] px-2.5 sm:px-3 rounded-xl border text-xs font-extrabold flex items-center gap-1.5 transition cursor-pointer relative ${
                activeTab === 'online_orders'
                  ? 'bg-[#2563EB] border-[#3B82F6] text-white shadow-md shadow-blue-900/40'
                  : 'bg-slate-800/90 border-slate-700 text-slate-200 hover:border-slate-500'
              }`}
              title="Dedicated 8-Column Online Orders Board"
            >
              <Globe className="w-3.5 h-3.5 text-sky-400" />
              <span className="hidden xs:inline">Online Orders</span>
              <span
                className={`px-1.5 min-w-[18px] h-[18px] rounded-full text-[10px] font-black flex items-center justify-center ${
                  onlineActiveCount > 0
                    ? 'bg-amber-500 text-slate-950 animate-pulse'
                    : 'bg-slate-700 text-slate-300'
                }`}
              >
                {onlineActiveCount}
              </span>
            </button>

            {/* 2b. All Orders 6-Queue Board */}
            <button
              type="button"
              onClick={() => setActiveTab('board')}
              className={`min-h-[38px] px-2.5 rounded-xl border text-xs font-extrabold flex items-center gap-1.5 transition cursor-pointer relative ${
                activeTab === 'board'
                  ? 'bg-[#2563EB] border-[#3B82F6] text-white shadow-md shadow-blue-900/40'
                  : 'bg-slate-800/90 border-slate-700 text-slate-200 hover:border-slate-500'
              }`}
              title="Kitchen & Local Orders Queue"
            >
              <Clock className="w-3.5 h-3.5 text-indigo-300" />
              <span className="hidden md:inline">Queue</span>
              <span className="px-1.5 min-w-[18px] h-[18px] rounded-full bg-slate-700 text-slate-200 text-[10px] font-black flex items-center justify-center">
                {stageCounts.activeTotal}
              </span>
            </button>

            {/* 3. Tables with prominent RED occupied count */}
            <button
              type="button"
              onClick={() => setActiveTab('tables')}
              className={`min-h-[38px] px-2.5 sm:px-3 rounded-xl border text-xs font-extrabold flex items-center gap-1.5 transition cursor-pointer relative ${
                activeTab === 'tables'
                  ? 'bg-[#2563EB] border-[#3B82F6] text-white shadow-md shadow-blue-900/40'
                  : 'bg-slate-800/90 border-slate-700 text-slate-200 hover:border-slate-500'
              }`}
              title="Dine-In Tables & Floor Plan"
            >
              <UtensilsCrossed className="w-3.5 h-3.5 text-amber-300" />
              <span className="hidden xs:inline">Tables</span>
              {tables.filter((t) => t.status === 'occupied').length > 0 ? (
                <span className="px-1.5 min-w-[18px] h-[18px] rounded-full bg-rose-600 text-white text-[10px] font-black flex items-center justify-center shadow-sm shadow-rose-950">
                  {tables.filter((t) => t.status === 'occupied').length} RED
                </span>
              ) : (
                <span className="px-1.5 min-w-[18px] h-[18px] rounded-full bg-emerald-600 text-white text-[10px] font-black flex items-center justify-center">
                  0
                </span>
              )}
            </button>

            {/* 3b. Daily Offers Tab */}
            <button
              type="button"
              onClick={() => setActiveTab('offers')}
              className={`min-h-[38px] px-2.5 rounded-xl border text-xs font-extrabold flex items-center gap-1.5 transition cursor-pointer relative ${
                activeTab === 'offers'
                  ? 'bg-amber-500 border-amber-400 text-slate-950 shadow-md'
                  : 'bg-slate-800/90 border-slate-700 text-amber-200 hover:border-amber-400/60'
              }`}
              title={canManageOffers ? 'Manage Daily Offers' : 'View Daily Offers (Read-Only)'}
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Offers</span>
              {validDailyOffers.length > 0 && (
                <span className="px-1.5 min-w-[18px] h-[18px] rounded-full bg-amber-400 text-slate-950 text-[10px] font-black flex items-center justify-center">
                  {validDailyOffers.length}
                </span>
              )}
            </button>

            {/* 3c. Today's Item Counts */}
            <button
              type="button"
              onClick={() => setItemCountsOpen(true)}
              className="min-h-[38px] px-2.5 rounded-xl bg-slate-800/90 border border-slate-700 text-xs font-bold text-cyan-200 hover:border-cyan-400 flex items-center gap-1 cursor-pointer"
              title="Today's Sold Item Counts"
            >
              <ChefHat className="w-3.5 h-3.5 text-cyan-300" />
              <span className="hidden lg:inline">Items</span>
              {dailyItemCounts.length > 0 && (
                <span className="px-1.5 min-w-[18px] h-[18px] rounded-full bg-cyan-500/20 text-cyan-200 text-[10px] font-black flex items-center justify-center">
                  {dailyItemCounts.reduce((acc, row) => acc + row.qty, 0)}
                </span>
              )}
            </button>

            {/* 4. Printer Settings / Test */}
            <button
              type="button"
              onClick={() => void openPrinterSettings()}
              className="min-h-[38px] px-2.5 rounded-xl bg-slate-800/90 border border-slate-700 text-xs font-bold text-slate-200 hover:border-[#3B82F6] flex items-center gap-1 cursor-pointer"
              title="RawBT Printer Settings & Test Print"
            >
              <Printer className="w-3.5 h-3.5 text-[#3B82F6]" />
              <span className="hidden md:inline">{paperWidth}</span>
            </button>

            {/* 5. Profile Switcher */}
            <button
              type="button"
              onClick={() => setCashierModalOpen(true)}
              className="min-h-[38px] px-2.5 rounded-xl bg-slate-800/90 border border-slate-700 hover:border-amber-400 text-xs font-bold text-amber-200 flex items-center gap-1.5 cursor-pointer"
              title="Cashier Profile Switcher & Account Link"
            >
              <User className="w-3.5 h-3.5 text-amber-400" />
              <span className="max-w-[75px] truncate">{activeCashier.split(' ')[0]}</span>
            </button>

            {/* Udhaar Khata */}
            <button
              type="button"
              onClick={() => {
                setKhataDrawerOpen(true);
                if (!khataDrawerCustomerId && customers.length > 0) {
                  setKhataDrawerCustomerId(customers[0].id);
                }
              }}
              className="min-h-[38px] px-2 rounded-xl bg-amber-500/15 border border-amber-500/40 text-[11px] font-bold text-amber-200 hover:bg-amber-500/25 flex items-center gap-1 cursor-pointer"
              title="Receive Udhaar Payment"
            >
              <BookOpen className="w-3.5 h-3.5" />
              <span className="hidden lg:inline">Udhaar</span>
            </button>

            {/* Visible 6-State Sync Status Badge (Online / Offline / Sync pending / Syncing / Synced / Sync failed) */}
            <button
              type="button"
              onClick={() => void flushSyncQueue(true).then(() => refreshOrdersNow())}
              className={`min-h-[38px] px-2.5 rounded-xl border text-[11px] font-extrabold flex items-center gap-1.5 cursor-pointer ${counterSyncBadge.cls}`}
              title={lastSyncError || counterSyncBadge.label}
            >
              {isSyncing ? (
                <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" />
              ) : isOnline ? (
                <Wifi className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <WifiOff className="w-3.5 h-3.5 shrink-0" />
              )}
              <span>{counterSyncBadge.label}</span>
            </button>
          </div>
        </div>
      </header>

      {/* Toasts */}
      {toasts.length > 0 && (
        <div className="fixed top-16 left-1/2 -translate-x-1/2 z-50 w-[92%] max-w-md space-y-2 pointer-events-none">
          {toasts.slice(-2).map((t) => (
            <div
              key={t.id}
              className={`pointer-events-auto rounded-xl px-3.5 py-2.5 text-xs font-semibold shadow-xl border flex items-center justify-between gap-2 ${
                t.type === 'error'
                  ? 'bg-rose-950/95 border-rose-500/50 text-rose-100'
                  : t.type === 'warning'
                    ? 'bg-amber-950/95 border-amber-500/50 text-amber-100'
                    : t.type === 'success'
                      ? 'bg-emerald-950/95 border-emerald-500/50 text-emerald-100'
                      : 'bg-slate-800/95 border-[#3B82F6]/50 text-slate-100'
              }`}
            >
              <span>{t.text}</span>
              <button
                type="button"
                onClick={() => dismissToast(t.id)}
                className="p-1 opacity-80 hover:opacity-100 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Clear Offline / Sync Failure Banner */}
      {!isOnline ? (
        <div className="bg-amber-950/90 border-b border-amber-500/40 px-4 py-2 text-center text-xs text-amber-200 font-semibold">
          Offline Mode Active — New orders, payments &amp; Khata updates are queued locally ({pendingSyncCount} pending) and will sync automatically when online.
        </div>
      ) : lastSyncError || syncHealthState.state === 'sync_failed' ? (
        <div className="bg-rose-950/90 border-b border-rose-500/40 px-4 py-2 flex items-center justify-center gap-3 text-xs text-rose-200 font-semibold">
          <span>
            Sync Attention ({pendingSyncCount} pending): {lastSyncError}
          </span>
          <button
            type="button"
            onClick={() => void flushSyncQueue(true)}
            className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-bold cursor-pointer"
          >
            Retry Sync Now
          </button>
        </div>
      ) : null}

      {/* Table Conflict Warning Banner (Manual Counter Resolution) */}
      {tableConflicts.length > 0 && (
        <div role="alert" className="bg-rose-950/95 border-b border-rose-500/60 px-4 py-2.5 text-xs text-rose-100">
          <div className="max-w-5xl mx-auto space-y-1.5">
            {tableConflicts.map((c) => (
              <div key={c.id} className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-semibold">
                  <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                  <span>
                    Table Conflict on <strong>Table {c.table.number}</strong>: Already occupied by{' '}
                    <span className="font-mono text-amber-300">#{c.activeOrderNumber}</span>, but{' '}
                    {c.conflictingOrder.pendingSync ? 'offline-synced ' : ''}order{' '}
                    <span className="font-mono text-rose-300">#{c.conflictingOrder.orderNumber}</span> also targets this table. Resolve manually.
                  </span>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setActiveTab('tables');
                      setSelectedTableModalId(c.table.id);
                    }}
                    className="px-2.5 py-1 rounded-lg bg-amber-500 text-slate-950 font-extrabold text-[11px] cursor-pointer"
                  >
                    Inspect Table
                  </button>
                  <button
                    type="button"
                    onClick={() => setDismissedConflictIds((prev) => [...prev, c.id])}
                    className="px-2 py-1 rounded-lg bg-slate-800 border border-slate-700 text-slate-300 text-[11px] font-bold cursor-pointer"
                  >
                    Dismiss
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 50px Horizontal Per-Table BUMP Strip (Individual table only — NO Bump All) */}
      {bumpStripEntries.length > 0 && (
        <section
          aria-label="Active table bump strip"
          className="w-full h-[50px] bg-slate-900/95 border-b border-rose-500/35 px-3 flex items-center gap-2 overflow-x-auto no-scrollbar"
        >
          <span className="shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded-md bg-rose-600/20 border border-rose-500/45 text-[10px] font-black tracking-wider uppercase text-rose-300">
            <AlertTriangle className="w-3 h-3" />
            BUMP
          </span>
          {bumpStripEntries.map((entry) => (
            <button
              key={entry.tableId}
              type="button"
              onClick={() => {
                setBumpingOrder(entry.order);
                setBumpReason('customer_walked_out');
                setBumpNotes('');
              }}
              className="shrink-0 h-[34px] px-2.5 rounded-lg bg-rose-950/70 hover:bg-rose-900/80 border border-rose-500/45 text-[11px] font-bold text-rose-100 flex items-center gap-1.5 cursor-pointer transition whitespace-nowrap"
              title={`Bump Table ${entry.tableNumber} (#${entry.orderNumber}) to Admin`}
            >
              <span className="font-black text-white">{entry.tableLabel}</span>
              <span className="text-rose-300 font-mono text-[10px]">#{entry.orderNumber}</span>
              <span className="text-amber-300 font-mono text-[10px]">{formatPkr(entry.totalPkr)}</span>
            </button>
          ))}
        </section>
      )}

      {/* Main Content */}
      <main
        className={`flex-1 w-full mx-auto px-3.5 py-3.5 space-y-3.5 ${
          activeTab === 'online_orders' ? 'max-w-[1600px]' : activeTab === 'offers' ? 'max-w-5xl' : 'max-w-3xl'
        }`}
      >
        {/* ======================== ONE-SCREEN RED/GREEN TABLE GRID STRIP ======================== */}
        {showTableGrid && activeTab === 'board' && (
          <section className="rounded-2xl bg-slate-800/80 border border-slate-700 p-3 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-extrabold text-white">
                <UtensilsCrossed className="w-4 h-4 text-[#3B82F6]" />
                <span>Floor Tables</span>
                <span className="px-2 py-0.5 rounded-md bg-rose-500/20 border border-rose-500/50 text-rose-300 text-[10px]">
                  RED: Occupied
                </span>
                <span className="px-2 py-0.5 rounded-md bg-emerald-500/20 border border-emerald-500/50 text-emerald-300 text-[10px]">
                  GREEN: Free
                </span>
              </div>
              <button
                type="button"
                onClick={() => setShowTableGrid(false)}
                className="text-[11px] font-bold text-[#94a3b8] hover:text-white cursor-pointer"
              >
                Hide Grid
              </button>
            </div>
            <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">
              {tables.map((tbl) => {
                const activeOrder = orders.find(
                  (o) =>
                    o.id === tbl.activeOrderId ||
                    (o.tableId === tbl.id && isOrderVisibleInCounterActiveBoard(o)),
                );
                const isOccupied = tbl.status === 'occupied' || Boolean(activeOrder);
                const elapsedMin = activeOrder?.createdAt
                  ? Math.max(0, Math.floor((Date.now() - new Date(activeOrder.createdAt).getTime()) / 60000))
                  : 0;
                return (
                  <button
                    key={tbl.id}
                    type="button"
                    onClick={() => {
                      if (isOccupied) {
                        setSelectedTableModalId(tbl.id);
                      } else {
                        setOrderType('dine_in');
                        setSelectedTableId(tbl.id);
                        setActiveTab('new_order');
                      }
                    }}
                    className={`rounded-xl p-2 text-left border transition cursor-pointer ${
                      isOccupied
                        ? 'bg-rose-950/60 border-rose-500/70 hover:border-rose-400 text-rose-100'
                        : 'bg-emerald-950/50 border-emerald-500/60 hover:border-emerald-400 text-emerald-100'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-xs font-extrabold">T{tbl.number}</span>
                      <span
                        className={`w-2.5 h-2.5 rounded-full ${
                          isOccupied ? 'bg-rose-500 animate-pulse' : 'bg-emerald-400'
                        }`}
                      />
                    </div>
                    <p className="text-[10px] opacity-80 truncate">{tbl.floorName || 'Hall'}</p>
                    {isOccupied ? (
                      <div className="mt-1 space-y-0.5 text-[10px]">
                        <p className="font-bold text-white truncate">
                          {tbl.guestCount || activeOrder?.guestCount || 0}G ·{' '}
                          {activeOrder ? formatPkr(activeOrder.totalPkr) : 'Occupied'}
                        </p>
                        {activeOrder && <p className="text-rose-200/80">{elapsedMin}m ago</p>}
                      </div>
                    ) : (
                      <p className="mt-1 text-[10px] font-bold text-emerald-300">
                        Free · {tbl.seats || 4} Seats
                      </p>
                    )}
                  </button>
                );
              })}
            </div>
          </section>
        )}

        {/* ======================== DEDICATED 8-COLUMN ONLINE ORDERS BOARD ======================== */}
        {activeTab === 'online_orders' && (
          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-800/80 border border-slate-700 rounded-2xl px-4 py-3">
              <div>
                <h2 className="text-sm sm:text-base font-extrabold text-white flex items-center gap-2">
                  <Globe className="w-4 h-4 text-sky-400" />
                  <span>Online Orders Board</span>
                  <span className="px-2 py-0.5 rounded-full bg-sky-500/20 border border-sky-400/40 text-sky-200 text-[11px] font-bold">
                    {onlineActiveCount} Active
                  </span>
                </h2>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  8-stage operational pipeline · Live timers refresh every 15s · Amber &gt; 10m · Red &gt; 20m in stage
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {!isOnline && (
                  <span className="px-2.5 py-1 rounded-xl bg-amber-500/20 border border-amber-400/50 text-amber-200 text-[11px] font-bold flex items-center gap-1">
                    <WifiOff className="w-3.5 h-3.5" />
                    Stale / Offline Cache
                  </span>
                )}
                <div className="flex rounded-xl bg-slate-900 border border-slate-700 p-0.5 text-[11px] font-bold">
                  <button
                    type="button"
                    onClick={() => setOnlineBoardScope('online')}
                    className={`px-2.5 py-1 rounded-lg cursor-pointer transition ${
                      onlineBoardScope === 'online'
                        ? 'bg-[#2563EB] text-white'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    Online / Web / Phone
                  </button>
                  <button
                    type="button"
                    onClick={() => setOnlineBoardScope('all')}
                    className={`px-2.5 py-1 rounded-lg cursor-pointer transition ${
                      onlineBoardScope === 'all'
                        ? 'bg-[#2563EB] text-white'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    All Orders
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => void refreshOrdersNow()}
                  className="px-2.5 py-1.5 rounded-xl bg-slate-900 border border-slate-700 text-slate-200 hover:border-sky-400 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Refresh</span>
                </button>
              </div>
            </div>

            {/* 8-Column Horizontal Kanban Grid */}
            <div className="flex gap-3 overflow-x-auto pb-4 -mx-1 px-1">
              {ONLINE_BOARD_COLUMNS.map((col) => {
                const colOrders = onlineBoardOrdersByColumn[col.key];
                return (
                  <div
                    key={col.key}
                    className="w-[270px] sm:w-[290px] shrink-0 rounded-2xl bg-slate-900/80 border border-slate-700/80 flex flex-col max-h-[74vh]"
                  >
                    <div className="px-3 py-2.5 border-b border-slate-800 flex items-center justify-between gap-2 sticky top-0 bg-slate-900/95 rounded-t-2xl z-10">
                      <span className="text-[11px] font-black tracking-wide text-white uppercase">
                        {col.label}
                      </span>
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-black ${col.accent}`}>
                        {colOrders.length}
                      </span>
                    </div>

                    <div className="p-2.5 space-y-2.5 overflow-y-auto flex-1">
                      {colOrders.length === 0 ? (
                        <div className="py-8 text-center text-[11px] text-slate-500 font-medium">
                          No orders
                        </div>
                      ) : (
                        colOrders.map((order) => {
                          const totalElapsed = formatElapsedDuration(order.createdAt, nowTickMs);
                          const stageIso = resolveStageEnteredIso(order, col.key);
                          const stageElapsed = formatElapsedDuration(stageIso, nowTickMs);
                          const isRedAlert = col.activeStage && stageElapsed.minutes >= 20;
                          const isAmberAlert = col.activeStage && !isRedAlert && stageElapsed.minutes >= 10;
                          const paySummary = computeOrderPaymentSummary(order);
                          const cardBorder = isRedAlert
                            ? 'border-rose-500 ring-1 ring-rose-500/40 bg-rose-950/30'
                            : isAmberAlert
                              ? 'border-amber-400 ring-1 ring-amber-400/35 bg-amber-950/25'
                              : 'border-slate-700/80 bg-slate-800/90';

                          return (
                            <article
                              key={order.id}
                              className={`rounded-xl border p-3 space-y-2 transition ${cardBorder}`}
                            >
                              <div className="flex items-start justify-between gap-2">
                                <div className="min-w-0">
                                  <div className="flex flex-wrap items-center gap-1">
                                    <span className="text-xs font-black text-white">
                                      #{order.orderNumber}
                                    </span>
                                    <span className="px-1.5 py-0.5 rounded bg-slate-950 text-sky-300 text-[9px] font-bold uppercase">
                                      {String(order.orderType || 'delivery').replace(/_/g, ' ')}
                                    </span>
                                    {!isOnline && (
                                      <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 text-[9px] font-bold">
                                        STALE
                                      </span>
                                    )}
                                    {order.pendingSync && (
                                      <span className="px-1.5 py-0.5 rounded bg-amber-500/25 text-amber-200 text-[9px] font-bold">
                                        QUEUED
                                      </span>
                                    )}
                                  </div>
                                  <p className="text-[11px] text-slate-300 truncate mt-0.5">
                                    {order.customerName || 'Guest'}
                                    {order.customerPhone ? ` · ${order.customerPhone}` : ''}
                                  </p>
                                </div>
                                <span className="text-xs font-extrabold text-emerald-300 shrink-0 tabular-nums">
                                  {formatPkr(paySummary.totalBillPkr)}
                                </span>
                              </div>

                              {/* Live Timers: Elapsed Since Creation & Time in Current Stage */}
                              <div className="grid grid-cols-2 gap-1.5 text-[10px] font-bold">
                                <div className="px-2 py-1 rounded-lg bg-slate-950/80 border border-slate-800 text-slate-300 flex items-center justify-between">
                                  <span className="text-slate-400">Total</span>
                                  <span className="font-mono text-white">{totalElapsed.label}</span>
                                </div>
                                <div
                                  className={`px-2 py-1 rounded-lg border flex items-center justify-between ${
                                    isRedAlert
                                      ? 'bg-rose-600/25 border-rose-500/60 text-rose-200'
                                      : isAmberAlert
                                        ? 'bg-amber-500/25 border-amber-400/60 text-amber-200'
                                        : 'bg-slate-950/80 border-slate-800 text-slate-300'
                                  }`}
                                >
                                  <span>Stage</span>
                                  <span className="font-mono">{stageElapsed.label}</span>
                                </div>
                              </div>

                              {/* Items Preview */}
                              <div className="text-[11px] text-slate-300 space-y-0.5 max-h-20 overflow-y-auto">
                                {order.items.slice(0, 4).map((li) => (
                                  <div key={li.lineId} className="flex justify-between gap-1">
                                    <span className="truncate">
                                      {li.quantity}× {li.name}
                                    </span>
                                    <span className="text-slate-400 shrink-0">{formatPkr(li.lineTotalPkr)}</span>
                                  </div>
                                ))}
                                {order.items.length > 4 && (
                                  <div className="text-[10px] text-slate-400">
                                    +{order.items.length - 4} more item(s)
                                  </div>
                                )}
                              </div>

                              {/* Delivery Customer & Rider Location Links */}
                              {order.orderType === 'delivery' && (() => {
                                const ordAssignment = riderAssignments.find((a) => a.orderId === order.id);
                                const ordRider = order.riderId ? riders.find((r) => r.id === order.riderId) : undefined;
                                const rLat = ordAssignment?.riderLat ?? ordRider?.lastLat;
                                const rLng = ordAssignment?.riderLng ?? ordRider?.lastLng;
                                const rUpdatedAt = ordAssignment?.riderLocationUpdatedAt ?? ordRider?.lastSeenAt;
                                const hasCustLoc = isValidLatLng(order.deliveryLat, order.deliveryLng) || Boolean(order.locationMapUrl);
                                const hasRiderLoc = col.activeStage && isValidLatLng(rLat, rLng);
                                if (!hasCustLoc && !hasRiderLoc) return null;
                                return (
                                  <div className="space-y-1.5 pt-1">
                                    {hasCustLoc && (
                                      <LocationShareControls
                                        theme="dark"
                                        compact
                                        lat={order.deliveryLat}
                                        lng={order.deliveryLng}
                                        mapUrl={normalizeGoogleMapsUrl(order.locationMapUrl, order.deliveryLat, order.deliveryLng) || undefined}
                                        label="Customer Delivery Pin"
                                        orderNumber={order.orderNumber}
                                        onFeedback={(msg) => pushToast('info', msg)}
                                      />
                                    )}
                                    {hasRiderLoc && (
                                      <LocationShareControls
                                        theme="dark"
                                        compact
                                        lat={rLat}
                                        lng={rLng}
                                        timestamp={rUpdatedAt}
                                        label={order.riderName ? `Rider: ${order.riderName}` : 'Rider Shared Location'}
                                        orderNumber={order.orderNumber}
                                        trackingStatus={
                                          getLocationFreshness(rUpdatedAt).status === 'live'
                                            ? 'live_tracking'
                                            : 'single_snapshot'
                                        }
                                        onFeedback={(msg) => pushToast('info', msg)}
                                      />
                                    )}
                                  </div>
                                );
                              })()}

                              {/* Stage Quick Actions */}
                              <div className="pt-1.5 border-t border-slate-700/60 flex flex-wrap gap-1.5">
                                {col.key === 'new' && (
                                  <button
                                    type="button"
                                    disabled={busyOrderId === resolveOrderDocId(order)}
                                    onClick={() => void handleOnlineBoardAction(order, 'accept')}
                                    className="flex-1 py-1.5 px-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-[10px] font-extrabold cursor-pointer disabled:opacity-50"
                                  >
                                    Accept Order
                                  </button>
                                )}
                                {col.key === 'accepted' && (
                                  <button
                                    type="button"
                                    disabled={busyOrderId === resolveOrderDocId(order)}
                                    onClick={() => void handleOnlineBoardAction(order, 'send_kitchen')}
                                    className="flex-1 py-1.5 px-2 rounded-lg bg-violet-600 hover:bg-violet-500 text-white text-[10px] font-extrabold flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50"
                                  >
                                    <Send className="w-3 h-3" />
                                    Send to Kitchen
                                  </button>
                                )}
                                {col.key === 'sent_to_kitchen' && (
                                  <button
                                    type="button"
                                    disabled={busyOrderId === resolveOrderDocId(order)}
                                    onClick={() => void handleOnlineBoardAction(order, 'preparing')}
                                    className="flex-1 py-1.5 px-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-[10px] font-extrabold cursor-pointer disabled:opacity-50"
                                  >
                                    Start Preparing
                                  </button>
                                )}
                                {col.key === 'preparing' && (
                                  <button
                                    type="button"
                                    disabled={busyOrderId === resolveOrderDocId(order)}
                                    onClick={() => void handleOnlineBoardAction(order, 'ready')}
                                    className="flex-1 py-1.5 px-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-[10px] font-extrabold cursor-pointer disabled:opacity-50"
                                  >
                                    Mark Ready
                                  </button>
                                )}
                                {col.key === 'ready' && (
                                  <button
                                    type="button"
                                    disabled={busyOrderId === resolveOrderDocId(order)}
                                    onClick={() => void handleOnlineBoardAction(order, 'dispatch')}
                                    className="flex-1 py-1.5 px-2 rounded-lg bg-indigo-500 hover:bg-indigo-400 text-white text-[10px] font-extrabold cursor-pointer disabled:opacity-50"
                                  >
                                    {order.orderType === 'delivery' ? 'Assign Rider' : 'Dispatch / Handover'}
                                  </button>
                                )}
                                {col.key === 'dispatch' && (
                                  <button
                                    type="button"
                                    disabled={busyOrderId === resolveOrderDocId(order)}
                                    onClick={() => void handleOnlineBoardAction(order, 'complete')}
                                    className="flex-1 py-1.5 px-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[10px] font-extrabold cursor-pointer disabled:opacity-50"
                                  >
                                    Complete Order
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => void handlePrintViaRawBt(order, 'kitchen_ticket', false)}
                                  className="py-1.5 px-2 rounded-lg bg-slate-900 border border-slate-700 text-slate-200 hover:border-sky-400 text-[10px] font-bold cursor-pointer"
                                  title="Print KOT"
                                >
                                  <Printer className="w-3 h-3" />
                                </button>
                                {col.activeStage && (
                                  <button
                                    type="button"
                                    onClick={() => setRejectingOrder(order)}
                                    className="py-1.5 px-2 rounded-lg bg-rose-950/60 border border-rose-500/40 text-rose-300 hover:bg-rose-900/60 text-[10px] font-bold cursor-pointer"
                                    title="Cancel / Reject Order"
                                  >
                                    <X className="w-3 h-3" />
                                  </button>
                                )}
                              </div>
                            </article>
                          );
                        })
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* ======================== DAILY OFFERS TAB ======================== */}
        {activeTab === 'offers' && (
          <section className="rounded-2xl bg-slate-900/60 border border-slate-800 p-4">
            <OffersManagerView compact />
          </section>
        )}

        {/* ======================== TAB 1: 6-QUEUE ORDER BOARD ======================== */}
        {activeTab === 'board' && (
          <>
            {/* 6-Queue Operational Filter Bar: NEW | PREPARING | READY | DISPATCH | RIDER CASH DUE | COMPLETED */}
            <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5">
              {(
                [
                  {id: 'new', label: 'Open', count: stageCounts.new, accent: 'bg-sky-500'},
                  {id: 'preparing', label: 'Preparing', count: stageCounts.preparing, accent: 'bg-amber-500'},
                  {id: 'ready', label: 'Ready', count: stageCounts.ready, accent: 'bg-emerald-500'},
                  {id: 'dispatch', label: 'Pending', count: stageCounts.dispatch, accent: 'bg-indigo-500'},
                  {id: 'completed', label: 'Delivered', count: stageCounts.completed, accent: 'bg-slate-500'},
                  {id: 'cash_due', label: 'Paid / Unpaid', count: stageCounts.cash_due, accent: 'bg-rose-500'},
                ] as {id: SixQueue; label: string; count: number; accent: string}[]
              ).map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setBoardStage(s.id)}
                  className={`min-h-[54px] px-1.5 py-2 rounded-xl text-[10px] font-extrabold flex flex-col items-center justify-center gap-1 border transition cursor-pointer ${
                    boardStage === s.id
                      ? 'bg-[#2563EB] border-[#3B82F6] text-white shadow-lg shadow-blue-950/50'
                      : 'bg-slate-800/90 border-slate-700 text-[#94a3b8] hover:text-slate-100'
                  }`}
                >
                  <span className="tracking-tight leading-none">{s.label}</span>
                  <span
                    className={`px-2 py-0.5 rounded-md text-[11px] font-black leading-none ${
                      boardStage === s.id
                        ? 'bg-white/20 text-white'
                        : s.count > 0 && s.id !== 'completed'
                          ? `${s.accent} text-slate-950`
                          : 'bg-slate-900 text-slate-300'
                    }`}
                  >
                    {s.count}
                  </span>
                </button>
              ))}
            </div>

            {/* Completed Stage Search & Filter Controls */}
            {boardStage === 'completed' && (
              <div className="space-y-2">
                <div className="relative">
                  <Search className="w-4 h-4 text-[#94a3b8] absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={completedSearch}
                    onChange={(e) => setCompletedSearch(e.target.value)}
                    placeholder="Search completed orders (#order, phone, customer, table, rider)..."
                    className="w-full min-h-[42px] pl-10 pr-4 rounded-xl bg-slate-800 border border-slate-700 text-xs text-[#f8fafc] placeholder:text-[#94a3b8]"
                  />
                </div>
                <div className="flex gap-1.5 overflow-x-auto pb-0.5">
                  {(
                    [
                      {id: 'all', label: 'All Completed'},
                      {id: 'dine_in', label: 'Dine-In'},
                      {id: 'takeaway', label: 'Takeaway'},
                      {id: 'delivery', label: 'Delivery'},
                    ] as const
                  ).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setCompletedTypeFilter(f.id)}
                      className={`min-h-[34px] px-3 rounded-lg text-[11px] font-bold border cursor-pointer shrink-0 ${
                        completedTypeFilter === f.id
                          ? 'bg-[#1E3A8A] border-[#3B82F6] text-white'
                          : 'bg-slate-800 border-slate-700 text-[#94a3b8]'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {filteredBoardOrders.length === 0 ? (
              <div className="bg-slate-800/70 border border-slate-700/80 rounded-2xl p-8 text-center space-y-2">
                <CheckCircle2 className="w-8 h-8 text-[#3B82F6] mx-auto" />
                <p className="text-sm font-bold text-[#f8fafc]">
                  No orders in {boardStage.toUpperCase()}
                </p>
                <p className="text-xs text-[#94a3b8]">
                  {boardStage === 'completed'
                    ? 'Completed orders remain searchable here and in Admin Monitoring.'
                    : 'Orders automatically appear here in real time as they progress.'}
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {filteredBoardOrders.map((order) => {
                  const opState = resolveOperationalState(order);
                  const stageKey = resolveCounterBoardStage(order);
                  const onlinePaid = isVerifiedOnlinePaid(order);
                  const codOrder = isCodOrder(order);
                  const awaitingCod = opState === 'DELIVERED_PENDING_HANDOVER';
                  const paySummary = computeOrderPaymentSummary(order);
                  const payBadgeCls =
                    paySummary.paymentStatusNormalized === 'PAID'
                      ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                      : paySummary.paymentStatusNormalized === 'PARTIALLY_PAID'
                        ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                        : paySummary.paymentStatusNormalized === 'REFUNDED' ||
                            paySummary.paymentStatusNormalized === 'PARTIALLY_REFUNDED'
                          ? 'bg-slate-700/70 text-slate-200 border border-slate-600'
                          : 'bg-rose-500/20 text-rose-300 border border-rose-500/40';
                  const assignment = riderAssignments.find((a) => a.orderId === order.id);
                  const orderPrints = printJobs.filter((p) => p.orderId === order.id);
                  const hasKitchenPrint =
                    (order.kitchenPrintCount || 0) > 0 ||
                    orderPrints.some((p) => p.jobType === 'kitchen_ticket');
                  const sourceLabel =
                    order.channel === 'customer_web'
                      ? 'Customer Web'
                      : order.channel === 'waiter_app'
                        ? 'Waiter App'
                        : order.channel === 'counter_app'
                          ? 'Counter POS'
                          : order.channel === 'whatsapp'
                            ? 'WhatsApp'
                            : order.channel === 'phone_call'
                              ? 'Phone / Manual'
                              : 'POS';
                  const riderStepLabel =
                    assignment?.status === 'assigned'
                      ? 'Awaiting Rider Accept'
                      : assignment?.status === 'accepted'
                        ? 'Rider Accepted'
                        : assignment?.status === 'arrived_restaurant'
                          ? 'Rider at Restaurant'
                          : assignment?.status === 'picked_up'
                            ? 'Picked Up · Out for Delivery'
                            : assignment?.status === 'arrived_customer'
                              ? 'Rider at Customer'
                              : assignment?.status === 'delivered'
                                ? awaitingCod
                                  ? 'Delivered · Awaiting COD Cash'
                                  : 'Delivered'
                                : opState.replace(/_/g, ' ');

                  return (
                    <article
                      key={order.id}
                      className={`rounded-2xl border p-4 space-y-3 ${
                        awaitingCod
                          ? 'bg-amber-950/30 border-amber-500/50'
                          : stageKey === 'completed'
                            ? 'bg-slate-800/70 border-emerald-500/30'
                            : 'bg-slate-800/90 border-slate-700/80'
                      }`}
                    >
                      {/* Top Header Row */}
                      <div className="flex items-start justify-between gap-2">
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-base font-extrabold text-[#f8fafc]">
                              #{order.orderNumber}
                            </span>
                            <span className="px-2 py-0.5 rounded-lg bg-[#1E3A8A] text-blue-200 text-[10px] font-bold uppercase">
                              {sourceLabel}
                            </span>
                            <span className="px-2 py-0.5 rounded-lg bg-slate-900 text-slate-300 text-[10px] font-bold uppercase">
                              {order.orderType === 'dine_in'
                                ? `${order.tableLabel || 'Dine-In'}${order.guestCount ? ` · ${order.guestCount}G` : ''}`
                                : order.orderType}
                            </span>
                            {order.isServed && (
                              <span className="px-2 py-0.5 rounded-lg bg-emerald-500/20 text-emerald-300 text-[10px] font-bold">
                                Served ✓
                              </span>
                            )}
                            {order.pendingSync && (
                              <span className="px-2 py-0.5 rounded-lg bg-amber-500/20 text-amber-300 text-[10px] font-bold">
                                Pending Sync
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-[#94a3b8]">
                            {order.customerName || order.serverName || 'Guest'}
                            {order.customerPhone ? ` · ${order.customerPhone}` : ''} ·{' '}
                            {formatTimeOnly(order.createdAt)}
                            {stageKey === 'completed' && order.completedAt
                              ? ` → Done ${formatTimeOnly(order.completedAt)}`
                              : ''}
                          </p>
                        </div>

                        <div className="text-right shrink-0 space-y-1">
                          <p className="text-base font-extrabold text-[#f8fafc]">
                            {formatPkr(paySummary.totalBillPkr)}
                          </p>
                          <span
                            className={`inline-block px-2 py-0.5 rounded-lg text-[10px] font-extrabold uppercase ${payBadgeCls}`}
                          >
                            {stageKey === 'completed'
                              ? resolveOrderDisplayStatusLabel(order)
                              : onlinePaid
                                ? 'ONLINE PAID'
                                : paySummary.paymentStatusNormalized.replace(/_/g, ' ')}
                          </span>
                          {codOrder && paySummary.remainingBalancePkr > 0 && (
                            <p className="text-[10px] font-bold text-amber-300">COD COLLECT</p>
                          )}
                        </div>
                      </div>

                      {/* Order Items */}
                      <div className="rounded-xl bg-[#0f172a]/80 border border-slate-700/60 px-3 py-2 space-y-1">
                        {order.items.map((li) => (
                          <div
                            key={li.lineId}
                            className="flex items-center justify-between text-xs gap-2"
                          >
                            <span className="text-slate-200 font-medium">
                              <span className="text-[#3B82F6] font-extrabold">{li.quantity}x</span>{' '}
                              {li.name}
                            </span>
                            <span className="text-[#94a3b8] shrink-0">
                              {formatPkr(li.lineTotalPkr)}
                            </span>
                          </div>
                        ))}
                        {order.deliveryAddress && (
                          <p className="text-[11px] text-slate-400 pt-1 border-t border-slate-800">
                            Addr: {order.deliveryAddress}
                          </p>
                        )}
                        {(order.riderName || stageKey === 'delivery') && (
                          <div className="pt-1 border-t border-slate-800 flex flex-wrap items-center justify-between gap-1 text-[11px]">
                            <span className="text-blue-300 font-semibold">
                              Rider: {order.riderName || 'Unassigned'}
                              {order.riderPhone ? ` (${order.riderPhone})` : ''}
                            </span>
                            <span className="px-2 py-0.5 rounded bg-slate-900 text-slate-200 font-bold">
                              {riderStepLabel}
                            </span>
                          </div>
                        )}
                        {order.orderType === 'delivery' && (() => {
                          const ordRider = order.riderId ? riders.find((r) => r.id === order.riderId) : undefined;
                          const rLat = assignment?.riderLat ?? ordRider?.lastLat;
                          const rLng = assignment?.riderLng ?? ordRider?.lastLng;
                          const rUpdatedAt = assignment?.riderLocationUpdatedAt ?? ordRider?.lastSeenAt;
                          const hasCustLoc = isValidLatLng(order.deliveryLat, order.deliveryLng) || Boolean(order.locationMapUrl);
                          const hasRiderLoc = stageKey !== 'completed' && isValidLatLng(rLat, rLng);
                          if (!hasCustLoc && !hasRiderLoc) return null;
                          return (
                            <div className="pt-1.5 border-t border-slate-800 space-y-1.5">
                              {hasCustLoc && (
                                <LocationShareControls
                                  theme="dark"
                                  compact
                                  lat={order.deliveryLat}
                                  lng={order.deliveryLng}
                                  mapUrl={normalizeGoogleMapsUrl(order.locationMapUrl, order.deliveryLat, order.deliveryLng) || undefined}
                                  label="Customer Delivery Pin"
                                  orderNumber={order.orderNumber}
                                  onFeedback={(msg) => pushToast('info', msg)}
                                />
                              )}
                              {hasRiderLoc && (
                                <LocationShareControls
                                  theme="dark"
                                  compact
                                  lat={rLat}
                                  lng={rLng}
                                  timestamp={rUpdatedAt}
                                  label={order.riderName ? `Rider: ${order.riderName}` : 'Rider Shared Location'}
                                  orderNumber={order.orderNumber}
                                  trackingStatus={
                                    getLocationFreshness(rUpdatedAt).status === 'live'
                                      ? 'live_tracking'
                                      : 'single_snapshot'
                                  }
                                  onFeedback={(msg) => pushToast('info', msg)}
                                />
                              )}
                            </div>
                          );
                        })()}
                        {/* Live Payment & Remaining Balance Strip */}
                        <div className="pt-1.5 mt-1 border-t border-slate-800 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-slate-400">
                              Paid:{' '}
                              <strong className="text-emerald-300 font-mono">
                                {formatPkr(paySummary.totalValidPaidPkr)}
                              </strong>
                            </span>
                            {paySummary.creditTransferredPkr > 0 && (
                              <span className="text-amber-300">
                                Khata:{' '}
                                <strong className="font-mono">
                                  {formatPkr(paySummary.creditTransferredPkr)}
                                </strong>
                              </span>
                            )}
                            <span className="text-slate-400">
                              Remaining:{' '}
                              <strong
                                className={`font-mono ${
                                  paySummary.remainingBalancePkr > 0 ? 'text-rose-300' : 'text-emerald-300'
                                }`}
                              >
                                {formatPkr(paySummary.remainingBalancePkr)}
                              </strong>
                            </span>
                          </div>
                          <span className="text-[10px] text-slate-400">{order.paymentMethod}</span>
                        </div>
                      </div>

                      {/* Primary Action Row */}
                      {stageKey === 'completed' ? (
                        <div className="space-y-2">
                          <div className="rounded-lg bg-slate-900/90 border border-slate-700/70 px-2.5 py-1.5 text-[10px] font-bold text-[#94a3b8] flex items-center justify-between">
                            <span>Completed Order · Read-Only for Counter</span>
                            <span className="text-slate-300">
                              {resolveOrderDisplayStatusLabel(order)}
                            </span>
                          </div>
                          <div className="grid grid-cols-3 gap-2">
                            {paySummary.remainingBalancePkr > 0 && (
                              <button
                                type="button"
                                onClick={() => openPaymentModal(order, false)}
                                className="col-span-3 min-h-[40px] rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
                              >
                                <Banknote className="w-4 h-4" />
                                <span>
                                  Collect Remaining ({formatPkr(paySummary.remainingBalancePkr)}) / Khata
                                </span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => openPaymentModal(order, false)}
                              className="min-h-[40px] rounded-xl bg-slate-900 border border-slate-700 hover:border-[#3B82F6] text-slate-100 font-bold text-[11px] flex items-center justify-center gap-1 cursor-pointer"
                            >
                              <Banknote className="w-3.5 h-3.5 text-emerald-400" />
                              <span>Ledger</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setPrintPreviewModal({order, mode: 'customer'})}
                              className="min-h-[40px] rounded-xl bg-slate-900 border border-slate-700 hover:border-[#3B82F6] text-slate-100 font-bold text-[11px] flex items-center justify-center gap-1 cursor-pointer"
                            >
                              <Eye className="w-3.5 h-3.5 text-sky-400" />
                              <span>View Bill</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => void handlePrintViaRawBt(order, 'customer_receipt', true)}
                              className="min-h-[40px] rounded-xl bg-slate-900 border border-slate-700 hover:border-[#3B82F6] text-slate-100 font-bold text-[11px] flex items-center justify-center gap-1 cursor-pointer"
                            >
                              <Printer className="w-3.5 h-3.5 text-[#3B82F6]" />
                              <span>Reprint</span>
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="grid grid-cols-2 gap-2">
                          {awaitingCod ? (
                            <button
                              type="button"
                              onClick={() => openCodHandoverModal(order)}
                              className="col-span-2 min-h-[46px] rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-sm flex items-center justify-center gap-2 cursor-pointer"
                            >
                              <Banknote className="w-4 h-4" />
                              <span>Confirm COD Cash Handover &amp; Complete</span>
                            </button>
                          ) : (
                            <>
                              {(opState === 'NEW' ||
                                opState === 'CONFIRMED' ||
                                opState === 'PREPARING' ||
                                opState === 'READY') && (
                                <button
                                  type="button"
                                  disabled={busyOrderId === resolveOrderDocId(order)}
                                  onClick={() => void handleAdvanceOrderStatus(order)}
                                  className="col-span-2 min-h-[46px] rounded-xl bg-[#2563EB] hover:bg-[#3B82F6] disabled:opacity-50 text-white font-extrabold text-sm flex items-center justify-center gap-2 cursor-pointer"
                                >
                                  {opState === 'NEW' || opState === 'CONFIRMED' ? (
                                    <>
                                      <ChefHat className="w-4 h-4" />
                                      <span>Accept Order &amp; Start Preparing</span>
                                    </>
                                  ) : opState === 'PREPARING' ? (
                                    <>
                                      <CheckCircle2 className="w-4 h-4" />
                                      <span>Mark Ready for Pickup / Dispatch</span>
                                    </>
                                  ) : order.orderType === 'delivery' ? (
                                    <>
                                      <Bike className="w-4 h-4" />
                                      <span>Assign Rider &amp; Send Push Alert</span>
                                    </>
                                  ) : paySummary.remainingBalancePkr > 0 ? (
                                    <>
                                      <Banknote className="w-4 h-4" />
                                      <span>
                                        Collect {formatPkr(paySummary.remainingBalancePkr)} &amp; Complete
                                      </span>
                                    </>
                                  ) : (
                                    <>
                                      <CheckCircle2 className="w-4 h-4" />
                                      <span>
                                        {order.orderType === 'dine_in'
                                          ? 'Complete Order & Free Table'
                                          : 'Handover & Complete Takeaway'}
                                      </span>
                                    </>
                                  )}
                                </button>
                              )}

                              <button
                                type="button"
                                onClick={() => openPaymentModal(order, false)}
                                className="col-span-2 min-h-[42px] rounded-xl bg-emerald-950/60 border border-emerald-500/40 hover:bg-emerald-900/50 text-emerald-200 font-extrabold text-xs flex items-center justify-center gap-2 cursor-pointer"
                              >
                                <Banknote className="w-4 h-4 text-emerald-400" />
                                <span>
                                  {paySummary.remainingBalancePkr > 0
                                    ? `Collect Payment / Split / Khata (${formatPkr(paySummary.remainingBalancePkr)} Due)`
                                    : 'Payment Ledger / Reversal'}
                                </span>
                              </button>

                              {/* Counter Audited Add Items + Edit/Remove Items */}
                              <button
                                type="button"
                                onClick={() => {
                                  setAddingItemsOrderId(resolveOrderDocId(order));
                                  setAddItemSearch('');
                                }}
                                className="min-h-[40px] rounded-xl bg-slate-900 border border-slate-700 hover:border-[#3B82F6] text-slate-100 font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
                              >
                                <Plus className="w-3.5 h-3.5 text-emerald-400" />
                                <span>Add Items</span>
                              </button>

                              <button
                                type="button"
                                onClick={() => openCounterEditModal(order)}
                                className="min-h-[40px] rounded-xl bg-slate-900 border border-slate-700 hover:border-amber-400 text-slate-100 font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
                              >
                                <Edit3 className="w-3.5 h-3.5 text-amber-400" />
                                <span>Edit / Remove Items</span>
                              </button>

                              {(opState === 'NEW' || opState === 'CONFIRMED') && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setRejectingOrder(order);
                                    setRejectReason('Item out of stock');
                                  }}
                                  className="col-span-2 min-h-[40px] rounded-xl bg-rose-950/60 border border-rose-500/40 text-rose-200 hover:bg-rose-900/60 font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
                                >
                                  <X className="w-3.5 h-3.5" />
                                  <span>Reject Order (Requires Reason)</span>
                                </button>
                              )}

                              {(opState === 'ASSIGNED_TO_RIDER' ||
                                opState === 'PICKED_UP' ||
                                opState === 'OUT_FOR_DELIVERY') && (
                                <button
                                  type="button"
                                  onClick={() => setAssigningOrder(order)}
                                  className="col-span-2 min-h-[44px] rounded-xl bg-[#1E3A8A] border border-[#3B82F6]/40 text-blue-100 font-bold text-xs flex items-center justify-center gap-2 cursor-pointer"
                                >
                                  <Bike className="w-4 h-4" />
                                  <span>
                                    {order.riderName
                                      ? `Reassign Rider (${order.riderName})`
                                      : 'Assign Rider'}
                                  </span>
                                </button>
                              )}
                            </>
                          )}

                          <button
                            type="button"
                            onClick={() =>
                              void handlePrintViaRawBt(order, 'kitchen_ticket', hasKitchenPrint)
                            }
                            className="min-h-[44px] rounded-xl bg-slate-900 border border-slate-700 hover:border-[#3B82F6] text-slate-100 font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
                          >
                            {hasKitchenPrint ? (
                              <RotateCcw className="w-3.5 h-3.5 text-[#3B82F6]" />
                            ) : (
                              <Printer className="w-3.5 h-3.5 text-[#3B82F6]" />
                            )}
                            <span>{hasKitchenPrint ? 'Reprint KOT' : 'Print KOT'}</span>
                          </button>

                          <button
                            type="button"
                            onClick={() =>
                              void handlePrintViaRawBt(
                                order,
                                'customer_receipt',
                                (order.customerPrintCount || 0) > 0,
                              )
                            }
                            className="min-h-[44px] rounded-xl bg-slate-900 border border-slate-700 hover:border-[#3B82F6] text-slate-100 font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
                          >
                            <Printer className="w-3.5 h-3.5 text-slate-300" />
                            <span>
                              {(order.customerPrintCount || 0) > 0 ? 'Reprint Bill' : 'Print Bill'}
                            </span>
                          </button>

                          <button
                            type="button"
                            onClick={() => setPrintPreviewModal({order, mode: 'both'})}
                            className="col-span-2 min-h-[38px] rounded-xl bg-slate-900 border border-slate-700 hover:border-sky-400 text-sky-200 font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            <span>Preview Bill / KOT &amp; Print History</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              setBumpingOrder(order);
                              setBumpReason('kitchen_unable_to_prepare');
                              setBumpNotes('');
                            }}
                            className="col-span-2 min-h-[42px] rounded-xl bg-rose-950/50 border border-rose-500/40 text-rose-200 hover:bg-rose-900/60 font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
                          >
                            <AlertTriangle className="w-3.5 h-3.5" />
                            <span>BUMP / INCOMPLETE (Flag for Admin)</span>
                          </button>
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            )}
          </>
        )}

        {/* ======================== TAB 2: NEW ORDER ======================== */}
        {activeTab === 'new_order' && (
          <div className="space-y-3.5">
            {/* Order Type Segmented Switch */}
            <div className="grid grid-cols-3 gap-2 bg-slate-800/80 p-1.5 rounded-2xl border border-slate-700">
              {(
                [
                  {id: 'dine_in', label: 'Dine-In'},
                  {id: 'takeaway', label: 'Takeaway'},
                  {id: 'delivery', label: 'Delivery'},
                ] as {id: OrderType; label: string}[]
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setOrderType(t.id)}
                  className={`min-h-[44px] rounded-xl text-xs font-extrabold transition cursor-pointer ${
                    orderType === t.id
                      ? 'bg-[#2563EB] text-white shadow'
                      : 'text-[#94a3b8] hover:text-white'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            {/* Compact Selected Table Chip or Pick Trigger */}
            {orderType === 'dine_in' && (
              selectedTableId ? (() => {
                const selTbl = tables.find((t) => t.id === selectedTableId);
                return (
                  <div className="flex items-center justify-between px-3.5 py-2 rounded-xl bg-blue-950/60 border border-blue-500/40 text-xs">
                    <div className="flex items-center gap-2">
                      <UtensilsCrossed className="w-3.5 h-3.5 text-blue-400" />
                      <span className="font-extrabold text-white">Table {selTbl?.number} ({selTbl?.floorName || 'Hall'})</span>
                      <span className="text-blue-300">· {guestCount} Guests</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setTableSplashModalOpen(true)}
                        className="px-2.5 py-1 rounded-lg bg-blue-600/50 hover:bg-blue-600 text-[11px] font-bold text-white cursor-pointer transition"
                      >
                        Change Table
                      </button>
                      <button
                        type="button"
                        onClick={() => setSelectedTableId('')}
                        className="p-1 rounded-lg text-slate-400 hover:text-white cursor-pointer transition"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })() : (
                <div className="flex items-center justify-between px-3.5 py-2 rounded-xl bg-slate-800/60 border border-slate-700 text-xs">
                  <div className="flex items-center gap-2 text-slate-400">
                    <UtensilsCrossed className="w-3.5 h-3.5 text-blue-400" />
                    <span>Dine-In Table: <span className="text-slate-300 font-medium">Auto-prompt on print KOT</span></span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setTableSplashModalOpen(true)}
                    className="px-2.5 py-1 rounded-lg bg-blue-600/30 hover:bg-blue-600 border border-blue-500/40 text-[11px] font-bold text-blue-200 hover:text-white cursor-pointer transition"
                  >
                    Select Table
                  </button>
                </div>
              )
            )}

            {/* Search & Clean 5-Category + Karahi Bar */}
            <div className="relative">
              <Search className="w-4 h-4 text-[#94a3b8] absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={menuSearch}
                onChange={(e) => setMenuSearch(e.target.value)}
                placeholder="Search menu items..."
                className="w-full min-h-[46px] pl-10 pr-4 rounded-xl bg-slate-800 border border-slate-700 text-sm text-[#f8fafc] placeholder:text-[#94a3b8]"
              />
            </div>

            <div className="flex gap-1.5 overflow-x-auto pb-1 no-scrollbar">
              <button
                type="button"
                onClick={() => setSelectedPrimaryCategory('all')}
                className={`min-h-[40px] px-3.5 rounded-xl text-xs font-bold shrink-0 border cursor-pointer ${
                  selectedPrimaryCategory === 'all'
                    ? 'bg-[#2563EB] border-[#3B82F6] text-white'
                    : 'bg-slate-800 border-slate-700 text-[#94a3b8]'
                }`}
              >
                All Menu
              </button>
              {MENU_PRIMARY_CATEGORIES.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setSelectedPrimaryCategory(cat)}
                  className={`min-h-[40px] px-3.5 rounded-xl text-xs font-bold shrink-0 border cursor-pointer ${
                    selectedPrimaryCategory === cat
                      ? 'bg-[#2563EB] border-[#3B82F6] text-white'
                      : 'bg-slate-800 border-slate-700 text-[#94a3b8]'
                  }`}
                >
                  {cat}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setSelectedPrimaryCategory('Karahi')}
                className={`min-h-[40px] px-3.5 rounded-xl text-xs font-bold shrink-0 border cursor-pointer ${
                  selectedPrimaryCategory === 'Karahi'
                    ? 'bg-amber-500 border-amber-400 text-slate-950'
                    : 'bg-slate-800 border-slate-700 text-amber-300'
                }`}
              >
                Karahi (Pakistani)
              </button>
            </div>

            {/* Quick-Add Valid Daily Offers Strip (Validated Price Only) */}
            {validDailyOffers.length > 0 && (
              <div className="rounded-2xl bg-amber-950/35 border border-amber-500/40 p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-extrabold text-amber-200 flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-amber-400" />
                    Active Daily Offers (Tap to Add)
                  </span>
                  <button
                    type="button"
                    onClick={() => setActiveTab('offers')}
                    className="text-[11px] font-bold text-amber-300 hover:text-amber-100 underline cursor-pointer"
                  >
                    {canManageOffers ? 'Manage Offers' : 'View All'}
                  </button>
                </div>
                <div className="flex gap-2 overflow-x-auto pb-1 no-scrollbar">
                  {validDailyOffers.map((offer) => (
                    <button
                      key={offer.id}
                      type="button"
                      onClick={() => addDailyOfferToCart(offer)}
                      className="min-w-[190px] max-w-[220px] shrink-0 text-left rounded-xl bg-slate-900/95 border border-amber-500/40 hover:border-amber-400 p-2.5 flex flex-col justify-between gap-1.5 cursor-pointer transition active:scale-[0.98]"
                    >
                      <div className="flex items-start justify-between gap-1.5">
                        <span className="text-xs font-extrabold text-white line-clamp-2 leading-tight">
                          {offer.title}
                        </span>
                        <span className="px-1.5 py-0.5 rounded bg-amber-500 text-slate-950 text-[10px] font-black shrink-0">
                          {offer.discountPercent}% OFF
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-1 pt-1">
                        <div className="flex items-baseline gap-1.5">
                          <span className="text-sm font-black text-amber-400">
                            {formatPkr(offer.discountedPricePkr)}
                          </span>
                          <span className="text-[10px] line-through text-slate-400">
                            {formatPkr(offer.regularPricePkr)}
                          </span>
                        </div>
                        <span className="w-6 h-6 rounded-lg bg-amber-500 text-slate-950 flex items-center justify-center shrink-0">
                          <Plus className="w-3.5 h-3.5" />
                        </span>
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Menu Grid — Displays Dish Images for ALL Menu Items */}
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 pb-16">
              {filteredMenu.map((item) => {
                const selectableOptions = getSelectableDishOptions(item);
                const hasVariants = selectableOptions.length > 0;
                const displayImg = resolveDishDisplayImage(item);
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      if (hasVariants) {
                        setVariantPickerItem(item);
                      } else {
                        addItemToCart(item);
                      }
                    }}
                    className="text-left rounded-2xl bg-slate-800/95 border border-slate-700/80 hover:border-[#3B82F6] overflow-hidden flex flex-col justify-between active:scale-[0.98] transition cursor-pointer group"
                  >
                    <div className="relative w-full aspect-[4/3] bg-slate-900 overflow-hidden">
                      <img
                        src={displayImg}
                        alt={item.name}
                        loading="lazy"
                        onError={(e) => {
                          const target = e.currentTarget;
                          const fb = resolveDishFallbackImage(item);
                          if (target.src !== fb) target.src = fb;
                        }}
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                      />
                      {hasVariants && (
                        <span className="absolute top-1.5 right-1.5 px-1.5 py-0.5 rounded-md bg-slate-950/85 border border-slate-700 text-[10px] font-bold text-blue-200">
                          {selectableOptions.length} options
                        </span>
                      )}
                    </div>
                    <div className="p-2.5 flex-1 flex flex-col justify-between gap-2">
                      <div>
                        <p className="text-xs font-bold text-[#f8fafc] leading-snug line-clamp-2">
                          {item.name}
                        </p>
                        {item.categoryName && (
                          <p className="text-[10px] text-[#94a3b8] truncate mt-0.5">
                            {item.categoryName}
                          </p>
                        )}
                      </div>
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-sm font-extrabold text-[#3B82F6]">
                          {formatPkr(item.pricePkr)}
                        </span>
                        <span className="w-7 h-7 rounded-lg bg-[#1E3A8A] text-white flex items-center justify-center shrink-0">
                          <Plus className="w-4 h-4" />
                        </span>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Sticky Floating Cart Bar */}
            {cart.length > 0 && (
              <div className="fixed bottom-20 left-1/2 -translate-x-1/2 z-30 w-[94%] max-w-xl">
                <button
                  type="button"
                  onClick={() => {
                    if (orderType === 'dine_in' && !selectedTableId) {
                      setTableSplashModalOpen(true);
                    } else {
                      setCartSheetOpen(true);
                    }
                  }}
                  className="w-full min-h-[54px] rounded-2xl bg-[#2563EB] hover:bg-[#3B82F6] text-white px-4 flex items-center justify-between shadow-2xl border border-blue-400/40 cursor-pointer transition active:scale-[0.99]"
                >
                  <div className="flex items-center gap-2.5">
                    <ShoppingBag className="w-5 h-5" />
                    <span className="font-extrabold text-sm">
                      {cart.reduce((s, x) => s + x.quantity, 0)} Items · {orderType === 'dine_in' && !selectedTableId ? 'Select Table & Print KOT' : 'Review & Print KOT'}
                    </span>
                  </div>
                  <span className="font-extrabold text-base">{formatPkr(cartTotal)}</span>
                </button>
              </div>
            )}
          </div>
        )}

        {/* ======================== TAB 3: TABLES (ONLY COUNTER CAN FREE) ======================== */}
        {activeTab === 'tables' && (
          <div className="space-y-4">
            <div className="rounded-2xl bg-[#1E3A8A]/35 border border-[#3B82F6]/30 p-3.5 text-xs text-blue-100">
              <strong className="text-white">Counter Table Control:</strong> Only Counter App can
              free occupied tables. Freeing a table with an unpaid active order requires the
              Manager Override PIN and an audit reason.
            </div>

            {(floors.length > 0
              ? floors
              : [
                  {id: 'hall', name: 'Hall', sortOrder: 1, active: true},
                  {id: 'second_floor', name: '2nd Floor', sortOrder: 2, active: true},
                ]
            ).map((floor) => {
              const floorTables = tables.filter(
                (t) => t.floorId === floor.id || t.floorName === floor.name,
              );
              if (floorTables.length === 0) return null;
              return (
                <section key={floor.id} className="space-y-2.5">
                  <h2 className="text-xs font-extrabold uppercase tracking-wider text-[#94a3b8]">
                    {floor.name}
                  </h2>
                  <div className="grid grid-cols-2 gap-2.5">
                    {floorTables.map((tbl) => {
                      const activeOrder = orders.find(
                        (o) =>
                          o.id === tbl.activeOrderId ||
                          (o.tableId === tbl.id && isOrderVisibleInCounterActiveBoard(o)),
                      );
                      const isOccupied = tbl.status === 'occupied' || Boolean(activeOrder);
                      return (
                        <div
                          key={tbl.id}
                          className={`rounded-2xl border p-3.5 space-y-2.5 ${
                            isOccupied
                              ? 'bg-slate-800 border-[#3B82F6]/60'
                              : 'bg-slate-800/50 border-slate-700/70'
                          }`}
                        >
                          <div className="flex items-center justify-between">
                            <span className="text-base font-extrabold text-[#f8fafc]">
                              Table {tbl.number}
                            </span>
                            <span
                              className={`px-2 py-0.5 rounded-lg text-[10px] font-extrabold uppercase ${
                                isOccupied
                                  ? 'bg-[#2563EB]/25 text-blue-200'
                                  : 'bg-emerald-500/20 text-emerald-300'
                              }`}
                            >
                              {isOccupied ? 'Occupied' : 'Free'}
                            </span>
                          </div>

                          <div className="text-xs text-[#94a3b8] space-y-0.5">
                            <p className="flex items-center gap-1">
                              <Users className="w-3.5 h-3.5" />
                              <span>
                                {isOccupied
                                  ? `${tbl.guestCount || activeOrder?.guestCount || 0} Guests`
                                  : `${tbl.seats || 4} Seats`}
                              </span>
                            </p>
                            {activeOrder && (
                              <p className="text-slate-200 font-semibold">
                                #{activeOrder.orderNumber} · {formatPkr(activeOrder.totalPkr)}
                              </p>
                            )}
                          </div>

                          {isOccupied ? (
                            <div className="grid grid-cols-2 gap-1.5">
                              <button
                                type="button"
                                onClick={() => setSelectedTableModalId(tbl.id)}
                                className="min-h-[44px] rounded-xl bg-[#2563EB] hover:bg-[#3B82F6] text-white font-bold text-xs cursor-pointer"
                              >
                                Order &amp; Bill
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setFreeingTable(tbl);
                                  setOverridePin('');
                                  setOverrideNote('');
                                  setFreeTableError(null);
                                }}
                                className="min-h-[44px] rounded-xl bg-amber-500/20 border border-amber-500/40 text-amber-200 hover:bg-amber-500/30 font-bold text-xs cursor-pointer"
                              >
                                Free Table
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                setOrderType('dine_in');
                                setSelectedTableId(tbl.id);
                                setActiveTab('new_order');
                              }}
                              className="w-full min-h-[44px] rounded-xl bg-[#1E3A8A] hover:bg-[#2563EB] text-white font-bold text-xs cursor-pointer"
                            >
                              New Table Order
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </section>
              );
            })}
          </div>
        )}

        {/* ======================== TAB 4: COD CASH HANDOVER ======================== */}
        {activeTab === 'cod' && (
          <div className="space-y-3">
            <div className="rounded-2xl bg-amber-950/35 border border-amber-500/40 p-3.5 text-xs text-amber-100">
              <strong className="text-amber-300">COD Cash Handover Queue:</strong> Delivered COD
              orders stay here until the rider hands over cash and Counter confirms receipt. Once
              confirmed, the order clears from Counter and stays permanently archived in Admin.
            </div>

            {codAwaitingOrders.length === 0 ? (
              <div className="bg-slate-800/70 border border-slate-700 rounded-2xl p-8 text-center space-y-2">
                <Banknote className="w-8 h-8 text-emerald-400 mx-auto" />
                <p className="text-sm font-bold">All COD cash handovers are settled</p>
                <p className="text-xs text-[#94a3b8]">
                  No delivered COD orders are waiting for cash handover right now.
                </p>
              </div>
            ) : (
              codAwaitingOrders.map((order) => {
                const assignment = riderAssignments.find((a) => a.orderId === order.id);
                const riderReported = Number(
                  assignment?.collectedCashPkr ?? order.codCollectedByRiderPkr ?? order.totalPkr,
                );
                return (
                  <div
                    key={order.id}
                    className="rounded-2xl bg-slate-800 border border-amber-500/50 p-4 space-y-3"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="text-base font-extrabold text-[#f8fafc]">
                          #{order.orderNumber}
                        </p>
                        <p className="text-xs text-[#94a3b8]">
                          Rider: {order.riderName || assignment?.riderName || 'Assigned Rider'}
                        </p>
                      </div>
                      <div className="text-right">
                        <p className="text-[11px] text-[#94a3b8]">Expected COD</p>
                        <p className="text-base font-extrabold text-amber-300">
                          {formatPkr(order.totalPkr)}
                        </p>
                      </div>
                    </div>

                    <div className="rounded-xl bg-[#0f172a] border border-slate-700 px-3 py-2 text-xs flex items-center justify-between">
                      <span className="text-[#94a3b8]">Rider Collected</span>
                      <span className="font-bold text-slate-100">{formatPkr(riderReported)}</span>
                    </div>

                    <button
                      type="button"
                      onClick={() => openCodHandoverModal(order)}
                      className="w-full min-h-[48px] rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-sm flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <Banknote className="w-4 h-4" />
                      <span>Receive Cash &amp; Close Order</span>
                    </button>
                  </div>
                );
              })
            )}
          </div>
        )}
      </main>

      {/* Thumb-Zone Bottom Navigation Bar (6 Operational Tabs) */}
      <nav className="fixed bottom-0 inset-x-0 z-30 bg-[#0f172a]/98 backdrop-blur-md border-t border-slate-800 px-1.5 py-2">
        <div className="max-w-3xl mx-auto grid grid-cols-6 gap-1">
          {(
            [
              {id: 'new_order', label: 'POS', icon: Plus, badge: cart.length},
              {id: 'online_orders', label: 'Online', icon: Globe, badge: onlineActiveCount},
              {id: 'board', label: 'Queue', icon: Clock, badge: stageCounts.activeTotal},
              {
                id: 'tables',
                label: 'Tables',
                icon: UtensilsCrossed,
                badge: tables.filter((t) => t.status === 'occupied').length,
              },
              {id: 'offers', label: 'Offers', icon: Sparkles, badge: validDailyOffers.length},
              {id: 'cod', label: 'COD', icon: Banknote, badge: codAwaitingOrders.length},
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`min-h-[52px] rounded-xl flex flex-col items-center justify-center gap-0.5 relative transition cursor-pointer ${
                  active
                    ? 'bg-[#1E3A8A] text-white border border-[#3B82F6]/50'
                    : 'text-[#94a3b8] hover:text-slate-200'
                }`}
              >
                <Icon className="w-4 h-4 sm:w-5 sm:h-5" />
                <span className="text-[10px] sm:text-[11px] font-bold">{tab.label}</span>
                {tab.badge > 0 && (
                  <span
                    className={`absolute top-1 right-1 px-1 min-w-[16px] h-[16px] rounded-full text-[9px] font-extrabold flex items-center justify-center ${
                      tab.id === 'cod' || tab.id === 'offers'
                        ? 'bg-amber-500 text-slate-950'
                        : 'bg-[#2563EB] text-white'
                    }`}
                  >
                    {tab.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </nav>

      {/* ======================== VARIANT PICKER MODAL ======================== */}
      {variantPickerItem && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-end sm:items-center justify-center p-3">
          <div className="w-full max-w-md bg-slate-800 border border-slate-700 rounded-2xl p-4 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <img
                  src={resolveDishDisplayImage(variantPickerItem)}
                  alt={variantPickerItem.name}
                  onError={(e) => {
                    const target = e.currentTarget;
                    const fb = resolveDishFallbackImage(variantPickerItem);
                    if (target.src !== fb) target.src = fb;
                  }}
                  className="w-12 h-12 rounded-xl object-cover border border-slate-700 shrink-0"
                />
                <div className="min-w-0">
                  <h3 className="text-base font-extrabold truncate">{variantPickerItem.name}</h3>
                  <p className="text-[11px] text-[#94a3b8]">Select size / portion</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setVariantPickerItem(null)}
                className="min-h-[40px] min-w-[40px] rounded-xl bg-slate-900 flex items-center justify-center cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-2">
              {getSelectableDishOptions(variantPickerItem).map((opt) => (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => {
                    addItemToCart(
                      variantPickerItem,
                      opt.variant || {
                        id: opt.key,
                        name: opt.label,
                        priceDeltaPkr: 0,
                        pricePkr: opt.pricePkr,
                      },
                    );
                    setVariantPickerItem(null);
                  }}
                  className="w-full min-h-[48px] rounded-xl bg-[#0f172a] border border-slate-700 hover:border-[#3B82F6] px-4 flex items-center justify-between cursor-pointer"
                >
                  <span className="font-bold text-sm">{opt.label}</span>
                  <span className="font-extrabold text-[#3B82F6]">
                    {formatPkr(opt.pricePkr)}
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ======================== CART REVIEW BOTTOM SHEET ======================== */}
      {cartSheetOpen && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-end sm:items-center justify-center p-2">
          <div className="w-full max-w-lg max-h-[88vh] flex flex-col bg-slate-800 border border-slate-700 rounded-2xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-700 flex items-center justify-between">
              <h3 className="text-base font-extrabold">Confirm Counter Order</h3>
              <button
                type="button"
                onClick={() => setCartSheetOpen(false)}
                className="min-h-[40px] min-w-[40px] rounded-xl bg-slate-900 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
              {cart.map((li) => (
                <div
                  key={li.lineId}
                  className="rounded-xl bg-[#0f172a] border border-slate-700 p-3 flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-[#f8fafc] truncate">{li.name}</p>
                    <p className="text-xs text-[#3B82F6] font-extrabold">
                      {formatPkr(li.lineTotalPkr)}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => updateCartQty(li.lineId, -1)}
                      className="min-h-[38px] min-w-[38px] rounded-lg bg-slate-800 border border-slate-700 flex items-center justify-center cursor-pointer"
                    >
                      {li.quantity === 1 ? (
                        <Trash2 className="w-3.5 h-3.5 text-rose-400" />
                      ) : (
                        <Minus className="w-3.5 h-3.5" />
                      )}
                    </button>
                    <span className="w-6 text-center text-sm font-extrabold">{li.quantity}</span>
                    <button
                      type="button"
                      onClick={() => updateCartQty(li.lineId, 1)}
                      className="min-h-[38px] min-w-[38px] rounded-lg bg-slate-800 border border-slate-700 flex items-center justify-center cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>

            <div className="p-4 border-t border-slate-700 bg-[#0f172a]/85 space-y-3">
              <div className="flex items-center justify-between text-sm">
                <span className="text-[#94a3b8]">Order Total ({paymentMethod})</span>
                <span className="text-lg font-extrabold text-[#f8fafc]">
                  {formatPkr(cartTotal)}
                </span>
              </div>

              {/* Payment Method Selector */}
              <div className="space-y-1.5">
                <span className="text-xs font-bold text-slate-300">Payment Method:</span>
                <div className="flex flex-wrap gap-1.5">
                  {(['Cash', 'EasyPaisa', 'JazzCash', 'Card'] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => {
                        setPaymentMethod(m);
                        setNewOrderUdhaarMode(false);
                      }}
                      className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition cursor-pointer ${
                        !newOrderUdhaarMode && paymentMethod === m
                          ? 'bg-blue-600 border-blue-400 text-white shadow'
                          : 'bg-slate-900 border-slate-700 text-slate-300 hover:text-white'
                      }`}
                    >
                      {m}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => setNewOrderUdhaarMode((prev) => !prev)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition cursor-pointer ${
                      newOrderUdhaarMode
                        ? 'bg-amber-500 border-amber-400 text-slate-950 font-black shadow'
                        : 'bg-slate-900 border-slate-700 text-amber-400 hover:text-amber-300'
                    }`}
                  >
                    Udhaar / Khata
                  </button>
                </div>
              </div>

              {/* Delivery specific fields */}
              {orderType === 'delivery' && (
                <div className="rounded-xl bg-slate-900 border border-slate-700 p-2.5 space-y-2">
                  <div>
                    <label className="text-[11px] font-bold text-slate-300">Customer Phone *</label>
                    <input
                      type="tel"
                      value={customerPhone}
                      onChange={(e) => setCustomerPhone(e.target.value)}
                      placeholder="03001234567"
                      className="w-full min-h-[38px] rounded-lg bg-slate-800 border border-slate-700 px-3 text-xs text-white"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] font-bold text-slate-300">Delivery Address *</label>
                    <input
                      type="text"
                      value={deliveryAddress}
                      onChange={(e) => setDeliveryAddress(e.target.value)}
                      placeholder="House / Street / Sector"
                      className="w-full min-h-[38px] rounded-lg bg-slate-800 border border-slate-700 px-3 text-xs text-white"
                    />
                  </div>
                </div>
              )}

              {/* Amount Collected Now */}
              <div className="rounded-xl bg-slate-900 border border-slate-700 p-2.5 space-y-2">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <label className="font-bold text-slate-200">
                    Amount Collected Now (PKR)
                  </label>
                  <div className="flex gap-1.5">
                    <button
                      type="button"
                      onClick={() => setCollectedNowInput('0')}
                      className="px-2 py-1 rounded-md bg-slate-800 border border-slate-700 text-[10px] font-bold text-slate-300 cursor-pointer"
                    >
                      Unpaid (Rs 0)
                    </button>
                    <button
                      type="button"
                      onClick={() => setCollectedNowInput(String(cartTotal))}
                      className="px-2 py-1 rounded-md bg-emerald-600 text-[10px] font-bold text-white cursor-pointer"
                    >
                      Collect Full ({formatPkr(cartTotal)})
                    </button>
                  </div>
                </div>
                <input
                  type="number"
                  min={0}
                  max={cartTotal}
                  value={markOnlinePaidNow ? String(cartTotal) : collectedNowInput}
                  disabled={markOnlinePaidNow}
                  onChange={(e) => setCollectedNowInput(e.target.value)}
                  className="w-full min-h-[40px] rounded-lg bg-[#0f172a] border border-slate-700 px-3 text-sm font-extrabold text-emerald-300 font-mono"
                />
                <div className="flex justify-between text-[11px] text-[#94a3b8]">
                  <span>Remaining Balance After Order:</span>
                  <span className="font-mono font-bold text-rose-300">
                    {formatPkr(
                      Math.max(
                        0,
                        cartTotal - (markOnlinePaidNow ? cartTotal : Math.min(cartTotal, Number(collectedNowInput || 0))),
                      ),
                    )}
                  </span>
                </div>
              </div>

              {/* Action Buttons based on order type */}
              {orderType === 'dine_in' ? (
                selectedTableId ? (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between px-3 py-2 rounded-xl bg-blue-950/60 border border-blue-500/40 text-xs">
                      <div className="flex items-center gap-2">
                        <UtensilsCrossed className="w-3.5 h-3.5 text-blue-400" />
                        <span className="font-extrabold text-white">
                          Table {tables.find((t) => t.id === selectedTableId)?.number}
                        </span>
                        <span className="text-blue-300">· {guestCount} Guests</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setCartSheetOpen(false);
                          setTableSplashModalOpen(true);
                        }}
                        className="px-2 py-0.5 rounded-lg bg-blue-600/50 hover:bg-blue-600 text-[11px] font-bold text-white cursor-pointer"
                      >
                        Change Table
                      </button>
                    </div>
                    <button
                      type="button"
                      disabled={submittingOrder}
                      onClick={() => void handleSubmitNewOrder()}
                      className="w-full min-h-[50px] rounded-xl bg-[#2563EB] hover:bg-[#3B82F6] disabled:opacity-50 text-white font-extrabold text-sm flex items-center justify-center gap-2 cursor-pointer shadow-lg"
                    >
                      <Printer className="w-4 h-4" />
                      <span>Confirm Table {tables.find((t) => t.id === selectedTableId)?.number} &amp; Print KOT (Instant)</span>
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setCartSheetOpen(false);
                      setTableSplashModalOpen(true);
                    }}
                    className="w-full min-h-[50px] rounded-xl bg-[#2563EB] hover:bg-[#3B82F6] text-white font-extrabold text-sm flex items-center justify-center gap-2 cursor-pointer shadow-lg"
                  >
                    <UtensilsCrossed className="w-4 h-4" />
                    <span>Select Table &amp; Print KOT →</span>
                  </button>
                )
              ) : orderType === 'takeaway' ? (
                <button
                  type="button"
                  disabled={submittingOrder}
                  onClick={() => void handleSubmitNewOrder()}
                  className="w-full min-h-[50px] rounded-xl bg-[#2563EB] hover:bg-[#3B82F6] disabled:opacity-50 text-white font-extrabold text-sm flex items-center justify-center gap-2 cursor-pointer shadow-lg"
                >
                  <Printer className="w-4 h-4" />
                  <span>Place Takeaway &amp; Print KOT (Instant)</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={submittingOrder}
                  onClick={() => void handleSubmitNewOrder()}
                  className="w-full min-h-[50px] rounded-xl bg-[#2563EB] hover:bg-[#3B82F6] disabled:opacity-50 text-white font-extrabold text-sm flex items-center justify-center gap-2 cursor-pointer shadow-lg"
                >
                  <Bike className="w-4 h-4" />
                  <span>Place Delivery &amp; Print KOT (Instant)</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ======================== TABLE SELECTION SPLASH SCREEN ======================== */}
      {tableSplashModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-end sm:items-center justify-center p-2 sm:p-4 animate-in fade-in duration-150">
          <div className="w-full max-w-xl max-h-[92vh] flex flex-col bg-slate-900 border border-slate-700/80 rounded-2xl overflow-hidden shadow-2xl">
            {/* Header */}
            <div className="px-4 py-3 bg-slate-800/90 border-b border-slate-700 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-xl bg-blue-600/30 border border-blue-500/40 flex items-center justify-center text-blue-400">
                  <UtensilsCrossed className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-base font-extrabold text-white">Select Table &amp; Guests</h3>
                  <p className="text-[11px] text-slate-400">
                    {cart.length > 0
                      ? `${cart.reduce((s, x) => s + x.quantity, 0)} Items (${formatPkr(cartTotal)}) · Ready to print KOT`
                      : 'Select table for dine-in order'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setTableSplashModalOpen(false)}
                className="min-h-[38px] min-w-[38px] rounded-xl bg-slate-800 border border-slate-700 hover:bg-slate-700 flex items-center justify-center text-slate-300 hover:text-white cursor-pointer transition"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Body */}
            <div className="flex-1 overflow-y-auto p-4 space-y-4">
              {/* Floor Filter Tabs */}
              <div className="flex gap-2 overflow-x-auto pb-1 no-scrollbar">
                <button
                  type="button"
                  onClick={() => setSelectedSplashFloor('all')}
                  className={`min-h-[36px] px-3.5 rounded-xl text-xs font-bold shrink-0 border cursor-pointer transition ${
                    selectedSplashFloor === 'all'
                      ? 'bg-blue-600 border-blue-500 text-white shadow'
                      : 'bg-slate-800 border-slate-700 text-slate-400 hover:text-white'
                  }`}
                >
                  All Floors ({tables.length})
                </button>
                {(floors.length > 0
                  ? floors
                  : [
                      {id: 'hall', name: 'Hall', sortOrder: 1, active: true},
                      {id: 'second_floor', name: '2nd Floor', sortOrder: 2, active: true},
                    ]
                ).map((floor) => {
                  const count = tables.filter((t) => t.floorId === floor.id || t.floorName === floor.name).length;
                  return (
                    <button
                      key={floor.id}
                      type="button"
                      onClick={() => setSelectedSplashFloor(floor.id)}
                      className={`min-h-[36px] px-3.5 rounded-xl text-xs font-bold shrink-0 border cursor-pointer transition ${
                        selectedSplashFloor === floor.id
                          ? 'bg-blue-600 border-blue-500 text-white shadow'
                          : 'bg-slate-800 border-slate-700 text-slate-400 hover:text-white'
                      }`}
                    >
                      {floor.name} ({count})
                    </button>
                  );
                })}
              </div>

              {/* Legend */}
              <div className="flex items-center gap-4 text-[11px] font-semibold text-slate-400 px-1">
                <div className="flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 animate-pulse" />
                  <span className="text-emerald-400">Green = Free Table</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-full bg-rose-500" />
                  <span className="text-rose-400">Red = Occupied</span>
                </div>
              </div>

              {/* Table Selection Grid */}
              <div className="grid grid-cols-3 sm:grid-cols-4 gap-2.5">
                {tables
                  .filter((t) => {
                    if (selectedSplashFloor === 'all') return true;
                    return t.floorId === selectedSplashFloor || t.floorName === selectedSplashFloor;
                  })
                  .map((table) => {
                    const isOccupied = table.status === 'occupied' || Boolean(table.activeOrderId);
                    const isSelected = selectedTableId === table.id;

                    return (
                      <button
                        key={table.id}
                        type="button"
                        onClick={() => {
                          setSelectedTableId(table.id);
                        }}
                        className={`relative p-3 rounded-2xl border text-left flex flex-col justify-between transition-all cursor-pointer min-h-[82px] ${
                          isSelected
                            ? 'bg-blue-600/30 border-blue-400 ring-2 ring-blue-500 shadow-lg'
                            : isOccupied
                              ? 'bg-rose-950/30 border-rose-800/60 hover:border-rose-600'
                              : 'bg-emerald-950/30 border-emerald-800/60 hover:border-emerald-500'
                        }`}
                      >
                        <div className="flex items-start justify-between">
                          <div>
                            <span className="text-sm font-black text-white">T{table.number}</span>
                            <p className="text-[10px] text-slate-400 leading-tight">
                              {table.floorName || 'Hall'}
                            </p>
                          </div>
                          <span
                            className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                              isOccupied ? 'bg-rose-500' : 'bg-emerald-500'
                            }`}
                          />
                        </div>

                        <div className="flex items-center justify-between text-[11px] mt-2 font-bold">
                          <span className={isOccupied ? 'text-rose-300' : 'text-emerald-300'}>
                            {isOccupied ? 'Occupied' : `Free · ${table.seats || 4}p`}
                          </span>
                          {isSelected && (
                            <CheckCircle2 className="w-4 h-4 text-blue-400 shrink-0" />
                          )}
                        </div>
                      </button>
                    );
                  })}
              </div>

              {/* Guest Count Selector */}
              <div className="rounded-xl bg-slate-800/80 border border-slate-700/80 p-3 space-y-2">
                <label className="text-xs font-bold text-slate-200 flex items-center justify-between">
                  <span>Number of Guests:</span>
                  <span className="font-extrabold text-blue-400">{guestCount} Guests</span>
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {[1, 2, 3, 4, 5, 6, 8, 10].map((num) => (
                    <button
                      key={num}
                      type="button"
                      onClick={() => setGuestCount(num)}
                      className={`min-h-[36px] min-w-[38px] px-2.5 rounded-xl text-xs font-bold border transition cursor-pointer ${
                        guestCount === num
                          ? 'bg-blue-600 border-blue-500 text-white shadow'
                          : 'bg-slate-900 border-slate-700 text-slate-300 hover:text-white'
                      }`}
                    >
                      {num}
                    </button>
                  ))}
                  <div className="flex items-center gap-1 ml-auto">
                    <button
                      type="button"
                      onClick={() => setGuestCount((c) => Math.max(1, c - 1))}
                      className="min-h-[36px] min-w-[36px] rounded-xl bg-slate-900 border border-slate-700 flex items-center justify-center text-slate-300 hover:text-white cursor-pointer"
                    >
                      <Minus className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setGuestCount((c) => c + 1)}
                      className="min-h-[36px] min-w-[36px] rounded-xl bg-slate-900 border border-slate-700 flex items-center justify-center text-slate-300 hover:text-white cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>

              {/* Selected Table Confirmation Strip */}
              {selectedTableId && (() => {
                const t = tables.find((x) => x.id === selectedTableId);
                return (
                  <div className="rounded-xl bg-blue-950/70 border border-blue-500/40 p-3 flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <UtensilsCrossed className="w-4 h-4 text-blue-400" />
                      <div>
                        <p className="text-xs font-extrabold text-white">
                          Table {t?.number} selected ({t?.floorName || 'Hall'})
                        </p>
                        <p className="text-[11px] text-blue-300">
                          {guestCount} Guests · Ready for instant KOT print
                        </p>
                      </div>
                    </div>
                    <span className="px-2 py-0.5 rounded-lg bg-emerald-500/20 text-emerald-300 text-[10px] font-extrabold border border-emerald-500/30">
                      READY
                    </span>
                  </div>
                );
              })()}
            </div>

            {/* Footer CTA */}
            <div className="p-4 bg-slate-800 border-t border-slate-700 flex gap-2">
              <button
                type="button"
                onClick={() => setTableSplashModalOpen(false)}
                className="min-h-[48px] px-4 rounded-xl bg-slate-900 border border-slate-700 text-slate-300 font-bold text-xs hover:text-white cursor-pointer transition"
              >
                Cancel
              </button>

              {cart.length > 0 ? (
                <button
                  type="button"
                  disabled={!selectedTableId || submittingOrder}
                  onClick={() => {
                    if (!selectedTableId) {
                      pushToast('warning', 'Please tap a table first.');
                      return;
                    }
                    void handleSubmitNewOrder(selectedTableId, guestCount);
                  }}
                  className="flex-1 min-h-[48px] rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white font-extrabold text-sm flex items-center justify-center gap-2 cursor-pointer shadow-lg transition"
                >
                  <Printer className="w-4 h-4" />
                  <span>
                    {selectedTableId
                      ? `Confirm Table ${tables.find((x) => x.id === selectedTableId)?.number} & Print KOT`
                      : 'Select Table to Print KOT'}
                  </span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={!selectedTableId}
                  onClick={() => {
                    setTableSplashModalOpen(false);
                    pushToast('success', `Table ${tables.find((x) => x.id === selectedTableId)?.number} chosen. Now add items from menu.`);
                  }}
                  className="flex-1 min-h-[48px] rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white font-extrabold text-sm flex items-center justify-center gap-2 cursor-pointer shadow-lg transition"
                >
                  <span>Confirm Table Selection</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ======================== RIDER ASSIGN MODAL (WITH ONLINE/OFFLINE/GPS FRESHNESS) ======================== */}
      {assigningOrder && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-end sm:items-center justify-center p-3">
          <div className="w-full max-w-md bg-slate-800 border border-slate-700 rounded-2xl p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-extrabold">
                Assign Rider · #{assigningOrder.orderNumber}
              </h3>
              <button
                type="button"
                onClick={() => {
                  setAssigningOrder(null);
                  setOfflineRiderConfirm(null);
                }}
                className="min-h-[40px] min-w-[40px] rounded-xl bg-slate-900 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-2 max-h-80 overflow-y-auto">
              {riders.filter((r) => r.status === 'approved').length === 0 ? (
                <p className="text-xs text-[#94a3b8] py-4 text-center">
                  No approved riders registered yet. Approve riders in Admin.
                </p>
              ) : (
                riders
                  .filter((r) => r.status === 'approved')
                  .map((rider) => {
                    const gps = getLocationFreshness(rider.lastSeenAt);
                    const activeCount = riderAssignments.filter(
                      (a) =>
                        a.riderId === rider.id &&
                        (a.status === 'assigned' ||
                          a.status === 'accepted' ||
                          a.status === 'arrived_restaurant' ||
                          a.status === 'picked_up' ||
                          a.status === 'arrived_customer'),
                    ).length;
                    const isBusy = Boolean(rider.activeOrderId) || activeCount > 0;
                    const isStaleOrOffline = !rider.isOnline || gps.status !== 'live';
                    return (
                      <button
                        key={rider.id}
                        type="button"
                        onClick={() => {
                          if (isStaleOrOffline) {
                            setOfflineRiderConfirm({
                              order: assigningOrder,
                              rider,
                              reason: !rider.isOnline
                                ? `${rider.name} is currently OFFLINE.`
                                : `${rider.name} GPS heartbeat is ${gps.status.toUpperCase()} (${gps.label}).`,
                            });
                            return;
                          }
                          void assignRiderToOrder(assigningOrder, rider, {allowReassign: true});
                          setAssigningOrder(null);
                        }}
                        className="w-full min-h-[58px] rounded-xl bg-[#0f172a] border border-slate-700 hover:border-[#3B82F6] px-3.5 py-2 flex items-center justify-between text-left cursor-pointer"
                      >
                        <div className="space-y-0.5">
                          <p className="text-sm font-bold text-[#f8fafc] flex items-center gap-1.5">
                            <span
                              className={`w-2.5 h-2.5 rounded-full ${
                                rider.isOnline ? 'bg-emerald-400' : 'bg-rose-500'
                              }`}
                            />
                            <span>{rider.name}</span>
                            <span
                              className={`px-1.5 py-0.5 rounded text-[9px] font-extrabold uppercase ${
                                rider.isOnline
                                  ? isBusy
                                    ? 'bg-amber-500/20 text-amber-300'
                                    : 'bg-emerald-500/20 text-emerald-300'
                                  : 'bg-rose-500/20 text-rose-300'
                              }`}
                            >
                              {!rider.isOnline ? 'OFFLINE' : isBusy ? 'BUSY' : 'ONLINE'}
                            </span>
                          </p>
                          <p className="text-[11px] text-[#94a3b8]">
                            {rider.phone || 'No phone'} · Active: {activeCount} · GPS:{' '}
                            <span className={gps.status === 'live' ? 'text-emerald-300' : 'text-amber-300'}>
                              {gps.label}
                            </span>
                          </p>
                        </div>
                        <span className="px-2.5 py-1 rounded-lg bg-[#1E3A8A] text-blue-100 text-xs font-bold flex items-center gap-1 shrink-0">
                          <UserCheck className="w-3.5 h-3.5" />
                          Assign
                        </span>
                      </button>
                    );
                  })
              )}
            </div>

            {offlineRiderConfirm && (
              <div className="rounded-xl bg-amber-950/75 border border-amber-500/60 p-3 space-y-2 text-xs">
                <p className="font-bold text-amber-200">
                  Warning: {offlineRiderConfirm.reason} Assign anyway?
                </p>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      void assignRiderToOrder(offlineRiderConfirm.order, offlineRiderConfirm.rider, {
                        allowReassign: true,
                      });
                      setOfflineRiderConfirm(null);
                      setAssigningOrder(null);
                    }}
                    className="flex-1 min-h-[38px] rounded-lg bg-amber-500 text-slate-950 font-extrabold cursor-pointer"
                  >
                    Yes, Assign Anyway
                  </button>
                  <button
                    type="button"
                    onClick={() => setOfflineRiderConfirm(null)}
                    className="px-3 min-h-[38px] rounded-lg bg-slate-900 text-slate-200 font-bold cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ======================== REJECT NEW ORDER MODAL ======================== */}
      {rejectingOrder && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-end sm:items-center justify-center p-3">
          <div className="w-full max-w-md bg-slate-800 border border-rose-500/50 rounded-2xl p-4 space-y-3.5">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-extrabold text-rose-200">
                Reject Order · #{rejectingOrder.orderNumber}
              </h3>
              <button
                type="button"
                onClick={() => setRejectingOrder(null)}
                className="min-h-[40px] min-w-[40px] rounded-xl bg-slate-900 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-[#94a3b8]">
              Rejecting cancels this incoming order with a mandatory audit reason visible in Admin Monitoring.
            </p>
            <input
              type="text"
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder="Reason (e.g., Item out of stock, Outside delivery zone)"
              className="w-full min-h-[44px] rounded-xl bg-[#0f172a] border border-slate-700 px-3 text-sm text-[#f8fafc]"
            />
            <button
              type="button"
              onClick={() => void handleConfirmRejectOrder()}
              className="w-full min-h-[48px] rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-extrabold text-sm cursor-pointer"
            >
              Confirm Reject Order
            </button>
          </div>
        </div>
      )}

      {/* ======================== BUMP / INCOMPLETE MODAL ======================== */}
      {bumpingOrder && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-end sm:items-center justify-center p-3">
          <div className="w-full max-w-md bg-slate-800 border border-rose-500/50 rounded-2xl p-4 space-y-3.5">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-extrabold text-rose-200">
                BUMP / INCOMPLETE · #{bumpingOrder.orderNumber}
              </h3>
              <button
                type="button"
                onClick={() => setBumpingOrder(null)}
                className="min-h-[40px] min-w-[40px] rounded-xl bg-slate-900 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-[#94a3b8]">
              This removes the order from Counter active queue and flags it in Admin Exception
              Oversight for resolution. The order is NEVER deleted.
            </p>
            <div className="space-y-2">
              <div className="flex flex-wrap gap-1.5">
                {BUMP_QUICK_REASONS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => {
                      setBumpReason(preset.reason);
                      setBumpNotes(preset.note);
                    }}
                    className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-bold cursor-pointer transition ${
                      bumpReason === preset.reason && bumpNotes === preset.note
                        ? 'bg-rose-600 border-rose-400 text-white'
                        : 'bg-[#0f172a] border-slate-700 text-slate-300 hover:border-rose-400/60'
                    }`}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
              <label className="block text-xs font-bold text-slate-200">Reason *</label>
              <select
                value={bumpReason}
                onChange={(e) => setBumpReason(e.target.value as IncompleteReason)}
                className="w-full min-h-[44px] rounded-xl bg-[#0f172a] border border-slate-700 px-3 text-sm text-[#f8fafc]"
              >
                {INCOMPLETE_REASONS.map((r) => (
                  <option key={r.value} value={r.value}>
                    {r.label}
                  </option>
                ))}
              </select>
              <textarea
                rows={2}
                value={bumpNotes}
                onChange={(e) => setBumpNotes(e.target.value)}
                placeholder="Optional operational details for Admin..."
                className="w-full rounded-xl bg-[#0f172a] border border-slate-700 p-3 text-sm text-[#f8fafc] placeholder:text-slate-500"
              />
            </div>
            <button
              type="button"
              onClick={() => {
                void bumpOrderIncomplete(bumpingOrder, bumpReason, bumpNotes);
                setBumpingOrder(null);
              }}
              className="w-full min-h-[48px] rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-extrabold text-sm cursor-pointer"
            >
              Confirm BUMP / Send to Admin
            </button>
          </div>
        </div>
      )}

      {/* ======================== FREE TABLE MODAL ======================== */}
      {freeingTable && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-end sm:items-center justify-center p-3">
          <div className="w-full max-w-md bg-slate-800 border border-slate-700 rounded-2xl p-4 space-y-3.5">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-extrabold">Free Table {freeingTable.number}</h3>
              <button
                type="button"
                onClick={() => setFreeingTable(null)}
                className="min-h-[40px] min-w-[40px] rounded-xl bg-slate-900 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-[#94a3b8]">
              Tables with settled orders can be freed immediately. Unsettled tables require the
              Manager Override PIN and an audit reason.
            </p>
            <input
              type="password"
              inputMode="numeric"
              value={overridePin}
              onChange={(e) => setOverridePin(e.target.value)}
              placeholder="Manager Override PIN (only if order unsettled)"
              className="w-full min-h-[44px] rounded-xl bg-[#0f172a] border border-slate-700 px-3 text-sm text-[#f8fafc]"
            />
            <input
              type="text"
              value={overrideNote}
              onChange={(e) => setOverrideNote(e.target.value)}
              placeholder="Audit note (e.g., Guests moved to Table 5)"
              className="w-full min-h-[44px] rounded-xl bg-[#0f172a] border border-slate-700 px-3 text-sm text-[#f8fafc]"
            />
            {freeTableError && (
              <div className="rounded-xl bg-rose-950/70 border border-rose-500/40 p-2.5 text-xs text-rose-200">
                {freeTableError}
              </div>
            )}
            <button
              type="button"
              onClick={() => void handleConfirmFreeTable()}
              className="w-full min-h-[48px] rounded-xl bg-[#2563EB] hover:bg-[#3B82F6] text-white font-extrabold text-sm cursor-pointer"
            >
              Confirm Free Table
            </button>
          </div>
        </div>
      )}

      {/* ======================== COD CASH HANDOVER MODAL ======================== */}
      {handoverTarget && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-end sm:items-center justify-center p-3">
          <div className="w-full max-w-md bg-slate-800 border border-amber-500/50 rounded-2xl p-4 space-y-3.5">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-extrabold text-amber-200">
                COD Handover · #{handoverTarget.order.orderNumber}
              </h3>
              <button
                type="button"
                onClick={() => setHandoverTarget(null)}
                className="min-h-[40px] min-w-[40px] rounded-xl bg-slate-900 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="rounded-xl bg-[#0f172a] border border-slate-700 p-3 text-xs space-y-1">
              <div className="flex justify-between">
                <span className="text-[#94a3b8]">Expected Order Total:</span>
                <span className="font-extrabold text-[#f8fafc]">
                  {formatPkr(handoverTarget.order.totalPkr)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#94a3b8]">Rider:</span>
                <span className="font-bold text-slate-200">
                  {handoverTarget.order.riderName || handoverTarget.assignment?.riderName || '—'}
                </span>
              </div>
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-200 mb-1">
                Actual Cash Counted at Counter (PKR) *
              </label>
              <input
                type="number"
                min={0}
                value={receivedCashInput}
                onChange={(e) => setReceivedCashInput(e.target.value)}
                className="w-full min-h-[48px] rounded-xl bg-[#0f172a] border border-slate-700 px-3 text-base font-extrabold text-[#f8fafc]"
              />
              {Number(receivedCashInput || 0) < handoverTarget.order.totalPkr && (
                <p className="text-xs text-rose-300 font-semibold mt-1.5">
                  Shortage of{' '}
                  {formatPkr(handoverTarget.order.totalPkr - Number(receivedCashInput || 0))} will
                  be logged &amp; flagged to Admin.
                </p>
              )}
            </div>
            <input
              type="text"
              value={handoverNote}
              onChange={(e) => setHandoverNote(e.target.value)}
              placeholder="Optional handover note (e.g., short change note)"
              className="w-full min-h-[44px] rounded-xl bg-[#0f172a] border border-slate-700 px-3 text-sm text-[#f8fafc]"
            />
            <button
              type="button"
              disabled={confirmingHandover}
              onClick={() => void handleConfirmCodHandover()}
              className="w-full min-h-[50px] rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 font-extrabold text-sm cursor-pointer"
            >
              {confirmingHandover ? 'Confirming...' : 'Confirm Cash Handover & Close'}
            </button>
          </div>
        </div>
      )}

      {/* ======================== PAYMENT COLLECTION, SPLIT-PAY & KHATA MODAL ======================== */}
      {activePaymentOrder && (() => {
        const paySummary = computeOrderPaymentSummary(activePaymentOrder);
        const collectingNow = paymentRows.reduce((s, r) => s + Math.max(0, Math.round(Number(r.amountPkr) || 0)), 0);
        const remainingAfterCash = Math.max(0, paySummary.remainingBalancePkr - collectingNow);
        const overCollecting = collectingNow > paySummary.remainingBalancePkr;

        const normPhone = normalizePkPhone(khataCustomerPhone);
        const selectedCustomer =
          (khataCustomerId && customers.find((c) => c.id === khataCustomerId)) ||
          (normPhone.length >= 7 ? customers.find((c) => normalizePkPhone(c.phone || '') === normPhone) : undefined);

        const creditEval = moveToKhata
          ? evaluateCustomerCreditLimit({
              creditLimitPkr: selectedCustomer?.creditLimitPkr || 0,
              currentBalancePkr: selectedCustomer?.khataBalancePkr || 0,
              requestedCreditPkr: remainingAfterCash,
              isIdentifiedCustomer: Boolean(selectedCustomer || (khataCustomerName.trim() && normPhone.length >= 7)),
              isSuspended: selectedCustomer?.creditStatus === 'suspended',
            })
          : null;

        const submitCollection = async (andPrintReceipt: boolean) => {
          setPaymentSubmitting(true);
          try {
            const validRows = paymentRows.filter((r) => Number(r.amountPkr) > 0);
            const res = await collectOrderPayment({
              order: activePaymentOrder,
              payments: validRows,
              moveRemainingToKhata: moveToKhata,
              customerId: selectedCustomer?.id || (khataCustomerId || undefined),
              customerName: khataCustomerName.trim() || undefined,
              customerPhone: khataCustomerPhone.trim() || undefined,
              adminOverridePin: khataOverridePin.trim() || undefined,
              note: paymentNote.trim() || undefined,
              completeOrderAfter: paymentCompleteAfter,
            });
            if (!res.ok) {
              pushToast('error', res.message);
              return;
            }
            pushToast('success', res.message);
            if (andPrintReceipt && res.updatedOrder) {
              void handlePrintViaRawBt(res.updatedOrder, 'customer_receipt', true);
            }
            setPaymentOrderId(null);
          } finally {
            setPaymentSubmitting(false);
          }
        };

        return (
          <div className="fixed inset-0 z-50 bg-black/80 flex items-end sm:items-center justify-center p-2">
            <div className="w-full max-w-lg max-h-[92vh] flex flex-col bg-slate-800 border border-slate-700 rounded-2xl overflow-hidden shadow-2xl">
              <div className="px-4 py-3 border-b border-slate-700 flex items-center justify-between">
                <div>
                  <h3 className="text-base font-extrabold text-white">
                    Payment &amp; Khata · #{activePaymentOrder.orderNumber}
                  </h3>
                  <p className="text-[11px] text-[#94a3b8]">
                    Status: {paySummary.paymentStatusNormalized.replace(/_/g, ' ')} ·{' '}
                    {activePaymentOrder.customerName || 'Walk-In'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setPaymentOrderId(null)}
                  className="min-h-[40px] min-w-[40px] rounded-xl bg-slate-900 flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto p-4 space-y-3.5 text-xs">
                {/* Balance Summary Grid */}
                <div className="grid grid-cols-3 gap-2 rounded-xl bg-[#0f172a] border border-slate-700 p-3">
                  <div>
                    <div className="text-[10px] text-[#94a3b8]">Total Bill</div>
                    <div className="text-sm font-extrabold font-mono text-white">
                      {formatPkr(paySummary.totalBillPkr)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-[#94a3b8]">Paid So Far</div>
                    <div className="text-sm font-extrabold font-mono text-emerald-400">
                      {formatPkr(paySummary.totalValidPaidPkr)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-[#94a3b8]">Remaining Due</div>
                    <div
                      className={`text-sm font-extrabold font-mono ${
                        paySummary.remainingBalancePkr > 0 ? 'text-rose-400' : 'text-emerald-400'
                      }`}
                    >
                      {formatPkr(paySummary.remainingBalancePkr)}
                    </div>
                  </div>
                </div>

                {/* Split / Partial Payment Rows */}
                {paySummary.remainingBalancePkr > 0 && (
                  <div className="space-y-2.5 rounded-xl bg-[#0f172a]/70 border border-slate-700 p-3">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-slate-200">Collect Payment (Split / Partial)</span>
                      <div className="flex gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            setPaymentRows([{method: paymentRows[0]?.method || 'Cash', amountPkr: paySummary.remainingBalancePkr, transactionId: '', note: ''}])
                          }
                          className="px-2 py-1 rounded-md bg-emerald-600 text-[10px] font-bold text-white cursor-pointer"
                        >
                          Exact Remaining
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setPaymentRows((prev) => [
                              ...prev,
                              {method: 'EasyPaisa', amountPkr: Math.max(0, remainingAfterCash), transactionId: '', note: ''},
                            ])
                          }
                          className="px-2 py-1 rounded-md bg-slate-800 border border-slate-600 text-[10px] font-bold text-blue-300 cursor-pointer"
                        >
                          + Split Row
                        </button>
                      </div>
                    </div>

                    {paymentRows.map((row, idx) => (
                      <div key={idx} className="grid grid-cols-12 gap-1.5 items-center">
                        <select
                          value={row.method}
                          onChange={(e) =>
                            setPaymentRows((prev) =>
                              prev.map((r, i) => (i === idx ? {...r, method: e.target.value} : r)),
                            )
                          }
                          className="col-span-4 min-h-[38px] rounded-lg bg-slate-900 border border-slate-700 px-2 text-xs text-white"
                        >
                          {PAYMENT_OPTIONS.map((m) => (
                            <option key={m} value={m}>
                              {m}
                            </option>
                          ))}
                        </select>
                        <input
                          type="number"
                          min={0}
                          value={row.amountPkr || ''}
                          placeholder="PKR"
                          onChange={(e) =>
                            setPaymentRows((prev) =>
                              prev.map((r, i) =>
                                i === idx ? {...r, amountPkr: Math.max(0, Number(e.target.value) || 0)} : r,
                              ),
                            )
                          }
                          className="col-span-4 min-h-[38px] rounded-lg bg-slate-900 border border-slate-700 px-2.5 text-xs font-bold font-mono text-white"
                        />
                        <input
                          type="text"
                          value={row.transactionId || ''}
                          placeholder="Tx Ref"
                          onChange={(e) =>
                            setPaymentRows((prev) =>
                              prev.map((r, i) => (i === idx ? {...r, transactionId: e.target.value} : r)),
                            )
                          }
                          className="col-span-3 min-h-[38px] rounded-lg bg-slate-900 border border-slate-700 px-2 text-xs text-white"
                        />
                        {paymentRows.length > 1 && (
                          <button
                            type="button"
                            onClick={() => setPaymentRows((prev) => prev.filter((_, i) => i !== idx))}
                            className="col-span-1 min-h-[38px] rounded-lg bg-rose-950 text-rose-300 flex items-center justify-center cursor-pointer"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    ))}

                    <div className="flex justify-between text-[11px] pt-1 border-t border-slate-800">
                      <span className="text-[#94a3b8]">
                        Collecting Now: <strong className="text-emerald-300 font-mono">{formatPkr(collectingNow)}</strong>
                      </span>
                      <span className={overCollecting ? 'text-rose-400 font-bold' : 'text-[#94a3b8]'}>
                        {overCollecting
                          ? `Over by ${formatPkr(collectingNow - paySummary.remainingBalancePkr)}`
                          : `Balance After: ${formatPkr(remainingAfterCash)}`}
                      </span>
                    </div>

                    {/* Move Remaining to Customer Khata */}
                    {remainingAfterCash > 0 && (
                      <div className="pt-2 border-t border-slate-800 space-y-2">
                        <label className="flex items-center gap-2 font-bold text-amber-300 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={moveToKhata}
                            onChange={(e) => setMoveToKhata(e.target.checked)}
                            className="w-4 h-4 rounded accent-amber-500"
                          />
                          <span>Move Remaining {formatPkr(remainingAfterCash)} to Customer Khata (Credit)</span>
                        </label>

                        {moveToKhata && (
                          <div className="rounded-lg bg-slate-900 border border-amber-500/40 p-2.5 space-y-2">
                            <select
                              value={khataCustomerId}
                              onChange={(e) => {
                                const cid = e.target.value;
                                setKhataCustomerId(cid);
                                const found = customers.find((c) => c.id === cid);
                                if (found) {
                                  setKhataCustomerName(found.name);
                                  setKhataCustomerPhone(found.phone);
                                }
                              }}
                              className="w-full min-h-[38px] rounded-lg bg-[#0f172a] border border-slate-700 px-2 text-xs text-white"
                            >
                              <option value="">-- Select Registered Customer or Enter Below --</option>
                              {customers.map((c) => (
                                <option key={c.id} value={c.id}>
                                  {c.name} ({c.phone}) · Due {formatPkr(c.khataBalancePkr || 0)} / Limit{' '}
                                  {formatPkr(c.creditLimitPkr || 0)}
                                </option>
                              ))}
                            </select>

                            <div className="grid grid-cols-2 gap-1.5">
                              <input
                                type="text"
                                value={khataCustomerName}
                                onChange={(e) => setKhataCustomerName(e.target.value)}
                                placeholder="Customer Name"
                                className="min-h-[36px] rounded-lg bg-[#0f172a] border border-slate-700 px-2 text-xs text-white"
                              />
                              <input
                                type="tel"
                                value={khataCustomerPhone}
                                onChange={(e) => setKhataCustomerPhone(e.target.value)}
                                placeholder="Customer Phone *"
                                className="min-h-[36px] rounded-lg bg-[#0f172a] border border-slate-700 px-2 text-xs text-white"
                              />
                            </div>

                            {creditEval && (
                              <div
                                className={`rounded-lg p-2 text-[11px] space-y-1 ${
                                  creditEval.requiresAdminOverride
                                    ? 'bg-rose-950/70 border border-rose-500/40 text-rose-200'
                                    : 'bg-emerald-950/50 border border-emerald-500/40 text-emerald-200'
                                }`}
                              >
                                <div className="flex justify-between font-semibold">
                                  <span>Limit: {formatPkr(creditEval.creditLimitPkr)}</span>
                                  <span>Current Due: {formatPkr(creditEval.currentBalancePkr)}</span>
                                  <span>After: {formatPkr(creditEval.projectedBalancePkr)}</span>
                                </div>
                                {creditEval.requiresAdminOverride && (
                                  <>
                                    <p className="font-semibold">{creditEval.reason}</p>
                                    <input
                                      type="password"
                                      inputMode="numeric"
                                      value={khataOverridePin}
                                      onChange={(e) => setKhataOverridePin(e.target.value)}
                                      placeholder="Owner / Admin PIN Override Required"
                                      className="w-full min-h-[36px] rounded-lg bg-[#0f172a] border border-rose-400/50 px-2.5 text-xs text-white"
                                    />
                                  </>
                                )}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    )}

                    <input
                      type="text"
                      value={paymentNote}
                      onChange={(e) => setPaymentNote(e.target.value)}
                      placeholder="Optional payment note"
                      className="w-full min-h-[36px] rounded-lg bg-slate-900 border border-slate-700 px-2.5 text-xs text-white"
                    />

                    {activePaymentOrder.status !== 'completed' && activePaymentOrder.orderType !== 'delivery' && (
                      <label className="flex items-center gap-2 text-xs text-slate-200 font-semibold cursor-pointer">
                        <input
                          type="checkbox"
                          checked={paymentCompleteAfter}
                          onChange={(e) => setPaymentCompleteAfter(e.target.checked)}
                          className="w-4 h-4 rounded accent-[#2563EB]"
                        />
                        <span>Also mark Order COMPLETED &amp; Free Table</span>
                      </label>
                    )}

                    <div className="grid grid-cols-2 gap-2 pt-1">
                      <button
                        type="button"
                        disabled={paymentSubmitting || overCollecting}
                        onClick={() => void submitCollection(false)}
                        className="min-h-[44px] rounded-xl bg-[#2563EB] hover:bg-[#3B82F6] disabled:opacity-50 text-white font-extrabold text-xs cursor-pointer"
                      >
                        {paymentSubmitting ? 'Saving...' : 'Save Payment'}
                      </button>
                      <button
                        type="button"
                        disabled={paymentSubmitting || overCollecting}
                        onClick={() => void submitCollection(true)}
                        className="min-h-[44px] rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-extrabold text-xs cursor-pointer"
                      >
                        Collect &amp; Print Receipt
                      </button>
                    </div>
                  </div>
                )}

                {/* Complete Without Full Payment Option when READY non-delivery has partial/Khata */}
                {activePaymentOrder.status !== 'completed' &&
                  activePaymentOrder.orderType !== 'delivery' &&
                  paySummary.remainingBalancePkr > 0 && (
                    <button
                      type="button"
                      onClick={async () => {
                        const res = await transitionOrderStage(activePaymentOrder, 'COMPLETED');
                        if (res.ok) {
                          pushToast('success', res.message || 'Completed with remaining balance due.');
                          setPaymentOrderId(null);
                        } else {
                          pushToast('warning', res.message || 'Unable to complete order.');
                        }
                      }}
                      className="w-full min-h-[40px] rounded-xl bg-slate-900 border border-slate-700 hover:border-amber-400 text-amber-200 font-bold text-xs cursor-pointer"
                    >
                      Mark Completed &amp; Keep Remaining {formatPkr(paySummary.remainingBalancePkr)} Unpaid
                    </button>
                  )}

                {/* Immutable Payment Ledger History + PIN Reversal */}
                <div className="space-y-2 rounded-xl bg-[#0f172a]/70 border border-slate-700 p-3">
                  <div className="font-bold text-slate-200">
                    Immutable Payment Ledger ({(activePaymentOrder.paymentLedger || []).length})
                  </div>
                  {(activePaymentOrder.paymentLedger || []).length === 0 ? (
                    <p className="text-[11px] text-[#94a3b8]">No payment entries recorded yet.</p>
                  ) : (
                    <div className="space-y-1.5 max-h-52 overflow-y-auto">
                      {(activePaymentOrder.paymentLedger || []).map((entry) => {
                        const alreadyReversed =
                          entry.status === 'reversed' ||
                          entry.action === 'reversal' ||
                          paySummary.reversedEntryIds.includes(entry.id);
                        return (
                          <div
                            key={entry.id}
                            className="rounded-lg bg-slate-900 border border-slate-700/80 p-2 space-y-1.5"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div>
                                <span className="font-bold text-white">
                                  {entry.method} · {(entry.action || 'payment').replace(/_/g, ' ')}
                                </span>
                                <span className="block text-[10px] text-[#94a3b8]">
                                  {formatTimeOnly(entry.createdAt)} · {entry.receivedBy}
                                  {entry.transactionId ? ` · Ref: ${entry.transactionId}` : ''}
                                </span>
                              </div>
                              <div className="text-right">
                                <span
                                  className={`font-mono font-extrabold ${
                                    entry.amountPkr < 0 || alreadyReversed
                                      ? 'text-rose-400 line-through'
                                      : 'text-emerald-400'
                                  }`}
                                >
                                  {formatPkr(entry.amountPkr)}
                                </span>
                                {!alreadyReversed && entry.amountPkr > 0 && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setReversingEntryId(entry.id);
                                      setReversalReason('');
                                      setReversalPin('');
                                    }}
                                    className="block text-[10px] text-rose-300 underline mt-0.5 cursor-pointer"
                                  >
                                    Reverse (PIN)
                                  </button>
                                )}
                              </div>
                            </div>
                            {entry.note && <p className="text-[10px] text-slate-400">{entry.note}</p>}

                            {reversingEntryId === entry.id && (
                              <div className="pt-1.5 border-t border-slate-800 space-y-1.5">
                                <input
                                  type="text"
                                  value={reversalReason}
                                  onChange={(e) => setReversalReason(e.target.value)}
                                  placeholder="Audit reason for reversal *"
                                  className="w-full min-h-[34px] rounded bg-[#0f172a] border border-slate-700 px-2 text-xs text-white"
                                />
                                <div className="flex gap-1.5">
                                  <input
                                    type="password"
                                    inputMode="numeric"
                                    value={reversalPin}
                                    onChange={(e) => setReversalPin(e.target.value)}
                                    placeholder="Admin PIN *"
                                    className="flex-1 min-h-[34px] rounded bg-[#0f172a] border border-rose-500/50 px-2 text-xs text-white"
                                  />
                                  <button
                                    type="button"
                                    onClick={async () => {
                                      const res = await reverseOrderPaymentEntry({
                                        order: activePaymentOrder,
                                        entryId: entry.id,
                                        reason: reversalReason,
                                        adminPin: reversalPin,
                                      });
                                      if (res.ok) {
                                        pushToast('success', res.message);
                                        setReversingEntryId(null);
                                      } else {
                                        pushToast('error', res.message);
                                      }
                                    }}
                                    className="px-3 rounded bg-rose-600 text-white font-bold text-xs cursor-pointer"
                                  >
                                    Confirm
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setReversingEntryId(null)}
                                    className="px-2 rounded bg-slate-800 text-slate-300 text-xs cursor-pointer"
                                  >
                                    Cancel
                                  </button>
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* ======================== ACTIVE TABLE ORDER DETAIL MODAL ======================== */}
      {selectedTableModalId && (() => {
        const tbl = tables.find((t) => t.id === selectedTableModalId);
        if (!tbl) return null;
        const activeOrder = orders.find(
          (o) =>
            o.id === tbl.activeOrderId ||
            (o.tableId === tbl.id && isOrderVisibleInCounterActiveBoard(o)),
        );
        const paySummary = activeOrder ? computeOrderPaymentSummary(activeOrder) : null;
        const isSettled = !activeOrder || activeOrder.status === 'completed' || (paySummary && paySummary.remainingBalancePkr <= 0);

        return (
          <div className="fixed inset-0 z-50 bg-black/80 flex items-end sm:items-center justify-center p-2">
            <div className="w-full max-w-lg max-h-[90vh] flex flex-col bg-slate-800 border border-slate-700 rounded-2xl overflow-hidden shadow-2xl">
              <div className="px-4 py-3 border-b border-slate-700 flex items-center justify-between">
                <div>
                  <h3 className="text-base font-extrabold text-white flex items-center gap-2">
                    <span>Table {tbl.number}</span>
                    <span className="px-2 py-0.5 rounded-md bg-rose-500/20 border border-rose-500/50 text-rose-300 text-[10px]">
                      OCCUPIED (RED)
                    </span>
                  </h3>
                  <p className="text-[11px] text-[#94a3b8]">
                    {tbl.floorName || 'Hall'} · {tbl.guestCount || activeOrder?.guestCount || 0} Guests
                    {activeOrder ? ` · #${activeOrder.orderNumber}` : ''}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedTableModalId(null)}
                  className="min-h-[40px] min-w-[40px] rounded-xl bg-slate-900 flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto p-4 space-y-3 text-xs">
                {!activeOrder ? (
                  <div className="rounded-xl bg-[#0f172a] border border-slate-700 p-4 text-center space-y-2">
                    <p className="text-slate-300 font-semibold">
                      Table is marked occupied with no active open order attached.
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedTableModalId(null);
                        setFreeingTable(tbl);
                        setOverridePin('');
                        setOverrideNote('');
                        setFreeTableError(null);
                      }}
                      className="min-h-[42px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold cursor-pointer"
                    >
                      Free Table Now
                    </button>
                  </div>
                ) : (
                  <>
                    <div className="rounded-xl bg-[#0f172a] border border-slate-700 p-3 space-y-1.5">
                      <div className="flex items-center justify-between font-bold text-slate-200 border-b border-slate-800 pb-1.5">
                        <span>Items ({activeOrder.items.length})</span>
                        <span className="uppercase text-[10px] text-amber-300">
                          {resolveOperationalState(activeOrder).replace(/_/g, ' ')}
                        </span>
                      </div>
                      {activeOrder.items.map((li) => (
                        <div key={li.lineId} className="flex items-center justify-between gap-2 py-0.5">
                          <span className="text-slate-200">
                            <strong className="text-[#3B82F6]">{li.quantity}×</strong> {li.name}{' '}
                            <span className="text-[#94a3b8] font-mono">@{formatPkr(li.unitPricePkr)}</span>
                          </span>
                          <span className="font-mono font-bold text-white">{formatPkr(li.lineTotalPkr)}</span>
                        </div>
                      ))}
                      {paySummary && (
                        <div className="pt-2 border-t border-slate-800 grid grid-cols-3 gap-2 text-center">
                          <div>
                            <div className="text-[10px] text-[#94a3b8]">Bill Total</div>
                            <div className="font-mono font-extrabold text-white">{formatPkr(paySummary.totalBillPkr)}</div>
                          </div>
                          <div>
                            <div className="text-[10px] text-[#94a3b8]">Paid</div>
                            <div className="font-mono font-extrabold text-emerald-400">{formatPkr(paySummary.totalValidPaidPkr)}</div>
                          </div>
                          <div>
                            <div className="text-[10px] text-[#94a3b8]">Due</div>
                            <div className={`font-mono font-extrabold ${paySummary.remainingBalancePkr > 0 ? 'text-rose-400' : 'text-emerald-400'}`}>
                              {formatPkr(paySummary.remainingBalancePkr)}
                            </div>
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Primary Occupied Table Actions */}
                    <div className="space-y-2">
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedTableModalId(null);
                            setAddingItemsOrderId(resolveOrderDocId(activeOrder));
                            setAddItemSearch('');
                          }}
                          className="min-h-[46px] rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-extrabold flex items-center justify-center gap-1.5 cursor-pointer shadow-md shadow-blue-950 text-xs transition active:scale-[0.98]"
                        >
                          <Plus className="w-4 h-4 text-emerald-300" />
                          <span>Add Menu Item</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => void handlePrintViaRawBt(activeOrder, 'customer_receipt', (activeOrder.customerPrintCount || 0) > 0)}
                          className="min-h-[46px] rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-extrabold flex items-center justify-center gap-1.5 cursor-pointer shadow-md shadow-emerald-950 text-xs transition active:scale-[0.98]"
                        >
                          <Printer className="w-4 h-4 text-emerald-200" />
                          <span>Print Total Bill</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            setSelectedTableModalId(null);
                            if (isSettled) {
                              void handleAdvanceOrderStatus(activeOrder);
                            } else {
                              openPaymentModal(activeOrder, true);
                            }
                          }}
                          className="min-h-[46px] rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white font-black flex items-center justify-center gap-1.5 cursor-pointer shadow-md shadow-teal-950 text-xs transition active:scale-[0.98]"
                        >
                          <CheckCircle2 className="w-4 h-4 text-white" />
                          <span>Mark Paid &amp; Release Table</span>
                        </button>
                      </div>

                      {/* Secondary Operations */}
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 pt-1">
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedTableModalId(null);
                            openCounterEditModal(activeOrder);
                          }}
                          className="min-h-[38px] rounded-xl bg-slate-900 border border-slate-700 hover:border-amber-400 text-white font-bold flex items-center justify-center gap-1 cursor-pointer text-[11px]"
                        >
                          <Edit3 className="w-3.5 h-3.5 text-amber-400" />
                          <span>Edit / Remove</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            setSelectedTableModalId(null);
                            setPrintPreviewModal({order: activeOrder, mode: 'both'});
                          }}
                          className="min-h-[38px] rounded-xl bg-slate-900 border border-slate-700 hover:border-sky-400 text-sky-200 font-bold flex items-center justify-center gap-1 cursor-pointer text-[11px]"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          <span>View Bill</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => void handlePrintViaRawBt(activeOrder, 'kitchen_ticket', (activeOrder.kitchenPrintCount || 0) > 0)}
                          className="min-h-[38px] rounded-xl bg-slate-900 border border-slate-700 text-white font-bold flex items-center justify-center gap-1 cursor-pointer text-[11px]"
                        >
                          <Printer className="w-3.5 h-3.5 text-[#3B82F6]" />
                          <span>Print KOT</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            void handlePrintViaRawBt(activeOrder, 'kitchen_ticket', (activeOrder.kitchenPrintCount || 0) > 0);
                            void handlePrintViaRawBt(activeOrder, 'customer_receipt', (activeOrder.customerPrintCount || 0) > 0);
                          }}
                          className="min-h-[38px] rounded-xl bg-[#1E3A8A] border border-[#3B82F6]/40 text-blue-100 font-bold flex items-center justify-center gap-1 cursor-pointer text-[11px]"
                        >
                          <Printer className="w-3.5 h-3.5 text-amber-300" />
                          <span>Print Both</span>
                        </button>
                      </div>

                      <button
                        type="button"
                        onClick={() => {
                          setSelectedTableModalId(null);
                          setFreeingTable(tbl);
                          setOverridePin('');
                          setOverrideNote('');
                          setFreeTableError(null);
                        }}
                        className="w-full min-h-[38px] rounded-xl bg-amber-500/15 border border-amber-500/40 text-amber-200 font-bold flex items-center justify-center gap-1.5 cursor-pointer text-xs"
                      >
                        <AlertTriangle className="w-4 h-4" />
                        <span>Manager Override Free Table (PIN)</span>
                      </button>
                    </div>
                  </>
                )}
              </div>
            </div>
          </div>
        );
      })()}

      {/* ======================== AUDITED COUNTER ORDER ITEM EDIT / REMOVE MODAL ======================== */}
      {editingOrder && (
        <div className="fixed inset-0 z-50 bg-black/80 flex items-end sm:items-center justify-center p-2">
          <div className="w-full max-w-lg max-h-[90vh] flex flex-col bg-slate-800 border border-amber-500/50 rounded-2xl overflow-hidden shadow-2xl">
            <div className="px-4 py-3 border-b border-slate-700 flex items-center justify-between">
              <div>
                <h3 className="text-base font-extrabold text-white">
                  Edit / Remove Items · #{editingOrder.orderNumber}
                </h3>
                <p className="text-[11px] text-amber-200">
                  Every quantity reduction or item removal requires an audit reason.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingOrder(null)}
                className="min-h-[40px] min-w-[40px] rounded-xl bg-slate-900 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-2.5 text-xs">
              {editDraftItems.length === 0 ? (
                <p className="text-rose-300 font-semibold text-center py-4">
                  Cannot save an order with 0 items. Use Reject Order or Cancel instead.
                </p>
              ) : (
                editDraftItems.map((li) => (
                  <div
                    key={li.lineId}
                    className="rounded-xl bg-[#0f172a] border border-slate-700 p-2.5 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="font-bold text-white truncate">{li.name}</div>
                      <div className="text-[11px] text-[#94a3b8] font-mono">
                        {formatPkr(li.unitPricePkr)} × {li.quantity} = {formatPkr(li.lineTotalPkr)}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          setEditDraftItems((prev) =>
                            prev
                              .map((x) =>
                                x.lineId === li.lineId
                                  ? x.quantity <= 1
                                    ? null
                                    : {...x, quantity: x.quantity - 1, lineTotalPkr: (x.quantity - 1) * x.unitPricePkr}
                                  : x,
                              )
                              .filter((x): x is OrderLineItem => x !== null),
                          )
                        }
                        className="w-8 h-8 rounded-lg bg-slate-800 hover:bg-slate-700 text-white flex items-center justify-center cursor-pointer"
                      >
                        <Minus className="w-3.5 h-3.5" />
                      </button>
                      <span className="font-mono font-extrabold text-sm text-white min-w-[20px] text-center">
                        {li.quantity}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setEditDraftItems((prev) =>
                            prev.map((x) =>
                              x.lineId === li.lineId
                                ? {...x, quantity: x.quantity + 1, lineTotalPkr: (x.quantity + 1) * x.unitPricePkr}
                                : x,
                            ),
                          )
                        }
                        className="w-8 h-8 rounded-lg bg-[#2563EB] hover:bg-[#3B82F6] text-white flex items-center justify-center cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditDraftItems((prev) => prev.filter((x) => x.lineId !== li.lineId))}
                        className="w-8 h-8 rounded-lg bg-rose-950 text-rose-300 hover:bg-rose-900 flex items-center justify-center cursor-pointer"
                        title="Remove line item"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))
              )}

              <div className="pt-2 space-y-1.5">
                <label className="block font-bold text-slate-200">Audit Reason for Change *</label>
                <input
                  type="text"
                  value={editReason}
                  onChange={(e) => setEditReason(e.target.value)}
                  placeholder="e.g. Guest changed 2 Naan to 1 / Item out of stock..."
                  className="w-full min-h-[42px] rounded-xl bg-[#0f172a] border border-slate-700 px-3 text-xs text-white"
                />
              </div>

              <div className="flex items-center justify-between pt-2 border-t border-slate-700 font-bold text-sm">
                <span className="text-[#94a3b8]">Updated Items Subtotal:</span>
                <span className="font-mono text-emerald-400">
                  {formatPkr(editDraftItems.reduce((s, x) => s + x.lineTotalPkr, 0))}
                </span>
              </div>

              <button
                type="button"
                disabled={editSubmitting || editDraftItems.length === 0 || editReason.trim().length < 3}
                onClick={() => void handleSaveCounterOrderEdit()}
                className="w-full min-h-[46px] rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 font-extrabold text-sm cursor-pointer"
              >
                {editSubmitting ? 'Saving Audited Edit...' : 'Save Item Changes & Log Audit'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ======================== ADD ITEMS TO ACTIVE ORDER MODAL ======================== */}
      {addingItemsOrderId && (() => {
        const targetOrder = orders.find((o) => resolveOrderDocId(o) === addingItemsOrderId);
        if (!targetOrder) return null;
        const q = addItemSearch.trim().toLowerCase();
        const matchingDishes = menuItems.filter(
          (m) =>
            m.available !== false &&
            (!q || m.name.toLowerCase().includes(q) || (m.categoryName || '').toLowerCase().includes(q)),
        );
        return (
          <div className="fixed inset-0 z-50 bg-black/80 flex items-end sm:items-center justify-center p-2">
            <div className="w-full max-w-lg max-h-[90vh] flex flex-col bg-slate-800 border border-slate-700 rounded-2xl overflow-hidden shadow-2xl">
              <div className="px-4 py-3 border-b border-slate-700 flex items-center justify-between">
                <div>
                  <h3 className="text-base font-extrabold text-white">
                    Add Items · #{targetOrder.orderNumber}
                  </h3>
                  <p className="text-[11px] text-[#94a3b8]">
                    Tap any dish to add immediately · Total: {formatPkr(targetOrder.totalPkr)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setAddingItemsOrderId(null)}
                  className="min-h-[40px] min-w-[40px] rounded-xl bg-slate-900 flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="p-3 border-b border-slate-700">
                <div className="relative">
                  <Search className="w-4 h-4 text-[#94a3b8] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={addItemSearch}
                    onChange={(e) => setAddItemSearch(e.target.value)}
                    placeholder="Search dish to add..."
                    className="w-full min-h-[40px] pl-9 pr-3 rounded-xl bg-[#0f172a] border border-slate-700 text-xs text-white"
                  />
                </div>
              </div>
              <div className="flex-1 overflow-y-auto p-3 grid grid-cols-1 sm:grid-cols-2 gap-2">
                {matchingDishes.slice(0, 40).map((item) => (
                  <div
                    key={item.id}
                    className="rounded-xl bg-[#0f172a] border border-slate-700 p-2.5 flex items-center gap-2.5"
                  >
                    <img
                      src={resolveDishDisplayImage(item)}
                      alt={item.name}
                      onError={(e) => {
                        const target = e.currentTarget;
                        const fb = resolveDishFallbackImage(item);
                        if (target.src !== fb) target.src = fb;
                      }}
                      className="w-12 h-12 rounded-lg object-cover shrink-0 border border-slate-700"
                    />
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="text-xs font-bold text-white truncate">{item.name}</div>
                      {item.variants && item.variants.length > 0 ? (
                        <div className="flex flex-wrap gap-1">
                          {item.variants.map((v) => (
                            <button
                              key={v.name}
                              type="button"
                              onClick={() => void handleAppendItemToExistingOrder(targetOrder, item, v)}
                              className="px-2 py-1 rounded-md bg-[#2563EB] hover:bg-[#3B82F6] text-white text-[10px] font-bold cursor-pointer"
                            >
                              + {v.name} ({formatPkr(resolveVariantPricePkr(item.pricePkr, v))})
                            </button>
                          ))}
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void handleAppendItemToExistingOrder(targetOrder, item)}
                          className="w-full min-h-[32px] rounded-lg bg-[#2563EB] hover:bg-[#3B82F6] text-white text-[11px] font-bold cursor-pointer"
                        >
                          + Add ({formatPkr(item.pricePkr)})
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        );
      })()}

      {/* ======================== BILL / KOT / BOTH THERMAL PREVIEW & PRINT HISTORY MODAL ======================== */}
      {printPreviewModal && (() => {
        const ord = printPreviewModal.order;
        const ordPrints = printJobs.filter((j) => j.orderId === ord.id);
        const kotText = formatThermalKitchenTicket(ord, paperWidth, {
          isReprint: (ord.kitchenPrintCount || 0) > 0,
        });
        const billText = formatThermalCustomerReceipt(
          ord,
          {...settings, printerPaperWidth: paperWidth},
          {isReprint: (ord.customerPrintCount || 0) > 0},
        );

        return (
          <div className="fixed inset-0 z-50 bg-black/80 flex items-end sm:items-center justify-center p-2">
            <div className="w-full max-w-lg max-h-[92vh] flex flex-col bg-slate-800 border border-slate-700 rounded-2xl overflow-hidden shadow-2xl">
              <div className="px-4 py-3 border-b border-slate-700 flex items-center justify-between">
                <div>
                  <h3 className="text-base font-extrabold text-white">
                    Print Preview ({paperWidth}) · #{ord.orderNumber}
                  </h3>
                  <p className="text-[11px] text-[#94a3b8]">
                    KOT hides Customer PII · Receipt shows itemized bill &amp; payment ledger
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setPrintPreviewModal(null)}
                  className="min-h-[40px] min-w-[40px] rounded-xl bg-slate-900 flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-3 border-b border-slate-700 flex gap-1.5">
                {(
                  [
                    {id: 'customer', label: 'Customer Bill'},
                    {id: 'kitchen', label: 'Kitchen KOT'},
                    {id: 'both', label: 'Both Previews'},
                  ] as const
                ).map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setPrintPreviewModal({order: ord, mode: m.id})}
                    className={`flex-1 min-h-[36px] rounded-xl text-xs font-bold border cursor-pointer ${
                      printPreviewModal.mode === m.id
                        ? 'bg-[#2563EB] border-[#3B82F6] text-white'
                        : 'bg-slate-900 border-slate-700 text-[#94a3b8]'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>

              <div className="flex-1 overflow-y-auto p-4 space-y-3 text-xs">
                {(printPreviewModal.mode === 'customer' || printPreviewModal.mode === 'both') && (
                  <div className="space-y-1">
                    <div className="font-bold text-emerald-300 text-[11px] uppercase">Customer Bill Preview</div>
                    <pre className="rounded-xl bg-white text-slate-950 p-3 font-mono text-[11px] leading-snug whitespace-pre-wrap overflow-x-auto border border-slate-300">
                      {billText}
                    </pre>
                  </div>
                )}

                {(printPreviewModal.mode === 'kitchen' || printPreviewModal.mode === 'both') && (
                  <div className="space-y-1">
                    <div className="font-bold text-sky-300 text-[11px] uppercase">Kitchen Ticket (KOT) Preview</div>
                    <pre className="rounded-xl bg-slate-950 text-slate-100 p-3 font-mono text-[11px] leading-snug whitespace-pre-wrap overflow-x-auto border border-slate-700">
                      {kotText}
                    </pre>
                  </div>
                )}

                <div className="rounded-xl bg-[#0f172a] border border-slate-700 p-3 space-y-1.5">
                  <div className="font-bold text-slate-200">Order Print History ({ordPrints.length})</div>
                  {ordPrints.length === 0 ? (
                    <p className="text-[11px] text-[#94a3b8]">No print jobs recorded yet.</p>
                  ) : (
                    ordPrints.map((pj) => (
                      <div key={pj.id} className="flex items-center justify-between text-[11px] border-b border-slate-800 pb-1 last:border-b-0">
                        <span className="text-slate-300 capitalize">
                          {String(pj.jobType || 'receipt').replace(/_/g, ' ')} ({pj.paperWidth || paperWidth}) · {formatTimeOnly(pj.createdAt)}
                        </span>
                        <span className={`font-bold uppercase ${pj.status === 'failed' ? 'text-rose-400' : 'text-emerald-400'}`}>
                          {pj.status}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </div>

              <div className="p-3 border-t border-slate-700 grid grid-cols-3 gap-2">
                <button
                  type="button"
                  onClick={() => void handlePrintViaRawBt(ord, 'kitchen_ticket', (ord.kitchenPrintCount || 0) > 0)}
                  className="min-h-[42px] rounded-xl bg-slate-900 border border-slate-700 text-white font-bold text-xs cursor-pointer"
                >
                  Print KOT
                </button>
                <button
                  type="button"
                  onClick={() => void handlePrintViaRawBt(ord, 'customer_receipt', (ord.customerPrintCount || 0) > 0)}
                  className="min-h-[42px] rounded-xl bg-slate-900 border border-slate-700 text-white font-bold text-xs cursor-pointer"
                >
                  Print Bill
                </button>
                <button
                  type="button"
                  onClick={() => {
                    void handlePrintViaRawBt(ord, 'kitchen_ticket', (ord.kitchenPrintCount || 0) > 0);
                    void handlePrintViaRawBt(ord, 'customer_receipt', (ord.customerPrintCount || 0) > 0);
                  }}
                  className="min-h-[42px] rounded-xl bg-[#2563EB] hover:bg-[#3B82F6] text-white font-extrabold text-xs cursor-pointer"
                >
                  Print Both
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* ======================== RAWBT PRINTER SETTINGS & DIAGNOSTICS MODAL ======================== */}
      {printerSettingsOpen && (
        <div className="fixed inset-0 z-50 bg-black/80 flex items-end sm:items-center justify-center p-3">
          <div className="w-full max-w-md bg-slate-800 border border-slate-700 rounded-2xl p-4 space-y-3.5 shadow-2xl max-h-[88vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Settings2 className="w-5 h-5 text-[#3B82F6]" />
                <h3 className="text-base font-extrabold text-white">RawBT Thermal Printer Setup</h3>
              </div>
              <button
                type="button"
                onClick={() => setPrinterSettingsOpen(false)}
                className="min-h-[38px] min-w-[38px] rounded-xl bg-slate-900 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="rounded-xl bg-[#0f172a] border border-slate-700 p-3 space-y-2.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-[#94a3b8]">Bridge Detection:</span>
                <span className={`font-bold ${rawbtStatus?.rawbtInstalled ? 'text-emerald-400' : 'text-amber-300'}`}>
                  {rawbtStatus ? rawbtStatus.summary : 'Checking RawBT bridge...'}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[#94a3b8]">Thermal Paper Width:</span>
                <button
                  type="button"
                  onClick={togglePaperWidth}
                  className="px-3 py-1.5 rounded-lg bg-[#2563EB] text-white font-extrabold cursor-pointer"
                >
                  {paperWidth} (Tap to Switch)
                </button>
              </div>
              <div className="space-y-1.5 pt-1 border-t border-slate-800">
                <span className="text-[#94a3b8] block">RawBT Transport Mode:</span>
                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      {id: 'auto', label: 'Auto'},
                      {id: 'wifi', label: 'Wi-Fi 40213'},
                      {id: 'bluetooth', label: 'Bluetooth'},
                    ] as const
                  ).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => handleChangeRawbtTransport(m.id)}
                      className={`py-1.5 rounded-lg border text-[11px] font-bold cursor-pointer transition ${
                        rawbtTransport === m.id
                          ? 'bg-emerald-600 border-emerald-400 text-white'
                          : 'bg-slate-900 border-slate-700 text-slate-300 hover:border-slate-500'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <button
              type="button"
              disabled={testingPrint}
              onClick={() => void handleRunTestPrint()}
              className="w-full min-h-[46px] rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-extrabold text-xs flex items-center justify-center gap-2 cursor-pointer"
            >
              <Printer className="w-4 h-4" />
              <span>{testingPrint ? 'Sending Test Print...' : `Send RawBT ${paperWidth} Test Print`}</span>
            </button>

            <div className="rounded-xl bg-[#0f172a] border border-slate-700 p-3 space-y-1.5 text-xs">
              <div className="font-bold text-slate-200">Recent Print Jobs ({printJobs.length})</div>
              {printJobs.slice(0, 8).map((pj) => (
                <div key={pj.id} className="flex items-center justify-between text-[11px] border-b border-slate-800 pb-1 last:border-b-0">
                  <span className="text-slate-300 truncate">
                    #{pj.orderNumber} · {String(pj.jobType || 'receipt').replace(/_/g, ' ')}
                  </span>
                  <span className={`font-bold uppercase ${pj.status === 'failed' ? 'text-rose-400' : 'text-emerald-400'}`}>
                    {pj.status}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ======================== TODAY'S ITEM COUNTS MODAL ======================== */}
      {itemCountsOpen && (
        <div className="fixed inset-0 z-50 bg-black/80 flex items-end sm:items-center justify-center p-3">
          <div className="w-full max-w-md bg-slate-800 border border-cyan-500/40 rounded-2xl p-4 space-y-3 shadow-2xl max-h-[82vh] flex flex-col">
            <div className="flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2">
                <ChefHat className="w-5 h-5 text-cyan-300" />
                <div>
                  <h3 className="text-base font-extrabold text-white">Today&apos;s Item Counts</h3>
                  <p className="text-[11px] text-slate-400">
                    {getKarachiDateKey()} · Total qty:{' '}
                    <strong className="text-cyan-300">
                      {dailyItemCounts.reduce((acc, row) => acc + row.qty, 0)}
                    </strong>
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setItemCountsOpen(false)}
                className="min-h-[38px] min-w-[38px] rounded-xl bg-slate-900 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="overflow-y-auto space-y-1.5 pr-1">
              {dailyItemCounts.length === 0 ? (
                <div className="rounded-xl bg-[#0f172a] border border-slate-700 p-4 text-center text-xs text-slate-400">
                  No active or completed item sales recorded yet today.
                </div>
              ) : (
                dailyItemCounts.map((row) => (
                  <div
                    key={row.key}
                    className="rounded-xl bg-[#0f172a] border border-slate-700 px-3 py-2 flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <span className="font-bold text-slate-100 block truncate">{row.name}</span>
                      {row.variantLabel && (
                        <span className="text-[10px] text-slate-400 block truncate">{row.variantLabel}</span>
                      )}
                    </div>
                    <div className="flex items-center gap-2.5 shrink-0">
                      <span className="text-[11px] font-mono text-amber-300">
                        {formatPkr(row.revenuePkr)}
                      </span>
                      <span className="min-w-[34px] text-center px-2 py-1 rounded-lg bg-cyan-500/20 border border-cyan-500/40 font-black text-cyan-200 font-mono">
                        {row.qty}x
                      </span>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* ======================== COUNTER RECEIVE UDHAAR & KHATA STATEMENT DRAWER ======================== */}
      {khataDrawerOpen && (() => {
        const q = khataDrawerSearch.trim().toLowerCase();
        const khataCustomers = customers.filter(
          (c) =>
            !q ||
            (c.name || '').toLowerCase().includes(q) ||
            (c.phone || '').toLowerCase().includes(q),
        );
        const activeCust = customers.find((c) => c.id === khataDrawerCustomerId) || khataCustomers[0] || null;
        const custTx = activeCust
          ? khataTransactions
              .filter((t) => t.customerId === activeCust.id)
              .filter((t) => {
                const d = toSafeIsoString(t.createdAt).slice(0, 10);
                if (khataDateFrom && d < khataDateFrom) return false;
                if (khataDateTo && d > khataDateTo) return false;
                return true;
              })
              .sort((a, b) => compareDateDesc(a.createdAt, b.createdAt))
          : [];

        return (
          <div className="fixed inset-0 z-50 bg-black/80 flex items-end sm:items-center justify-center p-2">
            <div className="w-full max-w-lg max-h-[92vh] flex flex-col bg-slate-800 border border-amber-500/40 rounded-2xl overflow-hidden shadow-2xl">
              <div className="px-4 py-3 border-b border-slate-700 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <BookOpen className="w-5 h-5 text-amber-400" />
                  <div>
                    <h3 className="text-base font-extrabold text-white">Counter Udhaar / Khata</h3>
                    <p className="text-[11px] text-[#94a3b8]">
                      Receive Khata payments &amp; print customer date-range statements
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setKhataDrawerOpen(false)}
                  className="min-h-[40px] min-w-[40px] rounded-xl bg-slate-900 flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto p-4 space-y-3 text-xs">
                <input
                  type="text"
                  value={khataDrawerSearch}
                  onChange={(e) => setKhataDrawerSearch(e.target.value)}
                  placeholder="Search Khata customer name or phone..."
                  className="w-full min-h-[40px] rounded-xl bg-[#0f172a] border border-slate-700 px-3 text-white"
                />

                <select
                  value={activeCust?.id || ''}
                  onChange={(e) => setKhataDrawerCustomerId(e.target.value)}
                  className="w-full min-h-[42px] rounded-xl bg-[#0f172a] border border-slate-700 px-3 text-white font-bold"
                >
                  {khataCustomers.length === 0 ? (
                    <option value="">No Khata customers found</option>
                  ) : (
                    khataCustomers.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} ({c.phone}) · Due: {formatPkr(c.khataBalancePkr || 0)}
                      </option>
                    ))
                  )}
                </select>

                {activeCust && (
                  <>
                    <div className="grid grid-cols-3 gap-2 rounded-xl bg-[#0f172a] border border-slate-700 p-3 text-center">
                      <div>
                        <div className="text-[10px] text-[#94a3b8]">Current Due</div>
                        <div className="font-mono font-extrabold text-rose-400 text-sm">
                          {formatPkr(activeCust.khataBalancePkr || 0)}
                        </div>
                      </div>
                      <div>
                        <div className="text-[10px] text-[#94a3b8]">Credit Limit</div>
                        <div className="font-mono font-extrabold text-white text-sm">
                          {formatPkr(activeCust.creditLimitPkr || 0)}
                        </div>
                      </div>
                      <div>
                        <div className="text-[10px] text-[#94a3b8]">Total Repaid</div>
                        <div className="font-mono font-extrabold text-emerald-400 text-sm">
                          {formatPkr(activeCust.totalRepaidPkr || 0)}
                        </div>
                      </div>
                    </div>

                    <div className="rounded-xl bg-[#0f172a] border border-emerald-500/40 p-3 space-y-2">
                      <div className="font-bold text-emerald-300">Receive Udhaar Payment</div>
                      <div className="grid grid-cols-2 gap-2">
                        <input
                          type="number"
                          min={1}
                          value={khataPayAmount}
                          onChange={(e) => setKhataPayAmount(e.target.value)}
                          placeholder="Amount PKR *"
                          className="min-h-[40px] rounded-xl bg-slate-900 border border-slate-700 px-3 font-mono font-bold text-white"
                        />
                        <select
                          value={khataPayMethod}
                          onChange={(e) => setKhataPayMethod(e.target.value)}
                          className="min-h-[40px] rounded-xl bg-slate-900 border border-slate-700 px-2.5 text-white"
                        >
                          {PAYMENT_OPTIONS.map((m) => (
                            <option key={m} value={m}>
                              {m}
                            </option>
                          ))}
                        </select>
                      </div>
                      <input
                        type="text"
                        value={khataPayNote}
                        onChange={(e) => setKhataPayNote(e.target.value)}
                        placeholder="Optional payment note / receipt ref"
                        className="w-full min-h-[38px] rounded-xl bg-slate-900 border border-slate-700 px-3 text-white"
                      />
                      <button
                        type="button"
                        disabled={khataSubmitting}
                        onClick={() => void handleReceiveUdhaarPayment()}
                        className="w-full min-h-[42px] rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-extrabold cursor-pointer"
                      >
                        {khataSubmitting ? 'Recording...' : 'Record Udhaar Payment'}
                      </button>
                    </div>

                    <div className="rounded-xl bg-[#0f172a] border border-slate-700 p-3 space-y-2">
                      <div className="font-bold text-slate-200">Statement Date Range &amp; Print</div>
                      <div className="grid grid-cols-2 gap-2">
                        <input
                          type="date"
                          value={khataDateFrom}
                          onChange={(e) => setKhataDateFrom(e.target.value)}
                          className="min-h-[38px] rounded-lg bg-slate-900 border border-slate-700 px-2 text-white"
                        />
                        <input
                          type="date"
                          value={khataDateTo}
                          onChange={(e) => setKhataDateTo(e.target.value)}
                          className="min-h-[38px] rounded-lg bg-slate-900 border border-slate-700 px-2 text-white"
                        />
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => void handlePrintKhataStatement('rawbt')}
                          className="min-h-[40px] rounded-xl bg-[#2563EB] hover:bg-[#3B82F6] text-white font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          <Printer className="w-3.5 h-3.5" />
                          <span>Print Statement (RawBT)</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handlePrintKhataStatement('pdf')}
                          className="min-h-[40px] rounded-xl bg-slate-900 border border-slate-700 text-slate-100 font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          <FileText className="w-3.5 h-3.5 text-amber-400" />
                          <span>Download PDF</span>
                        </button>
                      </div>
                      <div className="space-y-1 max-h-40 overflow-y-auto pt-1">
                        {custTx.slice(0, 15).map((tx) => (
                          <div key={tx.id} className="flex items-center justify-between text-[11px] border-b border-slate-800 pb-1 last:border-b-0">
                            <span className="text-slate-300 truncate">
                              {String(tx.type || 'credit_charge').replace(/_/g, ' ')} · {formatTimeOnly(tx.createdAt)}
                              {tx.orderNumber ? ` · #${tx.orderNumber}` : ''}
                            </span>
                            <span className={`font-mono font-bold ${tx.signedDeltaPkr > 0 ? 'text-rose-400' : 'text-emerald-400'}`}>
                              {tx.signedDeltaPkr > 0 ? `+${formatPkr(tx.amountPkr)}` : `-${formatPkr(tx.amountPkr)}`}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </>
                )}
              </div>
            </div>
          </div>
        );
      })()}

      {/* Cashier Profile Switcher & Account Link Modal */}
      {cashierModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-3"
          onClick={() => setCashierModalOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-2xl bg-slate-800 border border-slate-700 p-5 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-slate-700 pb-3">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-amber-500/20 text-amber-400 flex items-center justify-center">
                  <User className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-extrabold text-white">Cashier Profile</h3>
                  <p className="text-[11px] text-slate-400">Select active shift cashier</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setCashierModalOpen(false)}
                className="p-1.5 rounded-lg bg-slate-900 text-slate-300 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2">
              <label className="text-[11px] font-bold text-slate-300 block">Preset Profiles</label>
              <div className="grid grid-cols-2 gap-2">
                {['Cashier 1', 'Cashier 2', 'Counter Lead', 'Shift Manager'].map((name) => {
                  const isSel = activeCashier === name;
                  return (
                    <button
                      key={name}
                      type="button"
                      onClick={() => {
                        setActiveCashier(name);
                        try {
                          localStorage.setItem('dera_active_cashier_v1', name);
                        } catch {}
                        pushToast('success', `Active Cashier: ${name}`);
                        setCashierModalOpen(false);
                      }}
                      className={`min-h-[40px] px-2.5 rounded-xl text-xs font-bold border transition cursor-pointer flex items-center justify-center gap-1.5 ${
                        isSel
                          ? 'bg-amber-500 text-slate-950 border-amber-400 font-extrabold shadow-md'
                          : 'bg-slate-900 border-slate-700 text-slate-200 hover:border-slate-500'
                      }`}
                    >
                      {isSel && <CheckCircle2 className="w-3.5 h-3.5" />}
                      <span>{name}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-1.5 pt-1">
              <label className="text-[11px] font-bold text-slate-300 block">Or Custom Name</label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={customCashierInput}
                  onChange={(e) => setCustomCashierInput(e.target.value)}
                  placeholder="Enter cashier name..."
                  className="flex-1 min-h-[38px] px-3 rounded-xl bg-slate-900 border border-slate-700 text-xs text-white placeholder:text-slate-500"
                />
                <button
                  type="button"
                  onClick={() => {
                    const clean = customCashierInput.trim();
                    if (!clean) return;
                    setActiveCashier(clean);
                    try {
                      localStorage.setItem('dera_active_cashier_v1', clean);
                    } catch {}
                    setCustomCashierInput('');
                    setCashierModalOpen(false);
                    pushToast('success', `Active Cashier set to: ${clean}`);
                  }}
                  className="px-3 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-bold text-xs cursor-pointer"
                >
                  Save
                </button>
              </div>
            </div>

            {/* Google Account Link Section */}
            <div className="pt-3 border-t border-slate-700 space-y-2">
              <label className="text-[11px] font-bold text-slate-300 block">Google Account Link (Optional)</label>
              {user?.email ? (
                <div className="p-2.5 rounded-xl bg-slate-900 border border-slate-700 flex items-center justify-between gap-2">
                  <div className="min-w-0 text-xs">
                    <p className="font-bold text-white truncate">{user.displayName || user.email}</p>
                    <p className="text-[10px] text-emerald-400 font-semibold truncate">Connected: {user.email}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      void logout();
                      setCashierModalOpen(false);
                    }}
                    className="px-2.5 py-1 rounded-lg bg-rose-500/20 text-rose-300 hover:bg-rose-500/30 text-[11px] font-bold cursor-pointer"
                  >
                    Disconnect
                  </button>
                </div>
              ) : (
                <div className="space-y-1.5">
                  <button
                    type="button"
                    onClick={() => void signInWithGoogle()}
                    className="w-full min-h-[38px] rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-bold text-xs cursor-pointer flex items-center justify-center gap-1.5"
                  >
                    <span>Link Google Account</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void signInWithGoogleRedirect()}
                    className="w-full min-h-[34px] rounded-xl bg-slate-900 border border-slate-700 text-slate-300 text-[11px] font-medium cursor-pointer"
                  >
                    Use Redirect Login (Mobile)
                  </button>
                </div>
              )}
            </div>

            {/* Delete Counter Account (Admin / Owner accounts are strictly protected from deletion) */}
            <div className="pt-3 border-t border-slate-700 space-y-2">
              {isAuthorizedAdmin && adminProfile?.role !== 'counter' ? (
                <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-[11px] text-amber-200 leading-relaxed">
                  Admin / Owner accounts are protected and cannot be deleted from Counter POS.
                </div>
              ) : !confirmDeleteCounterAccount ? (
                <button
                  type="button"
                  onClick={() => setConfirmDeleteCounterAccount(true)}
                  className="w-full min-h-[38px] rounded-xl bg-rose-500/15 border border-rose-500/40 hover:bg-rose-500/25 text-rose-300 font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Delete Counter Account</span>
                </button>
              ) : (
                <div className="p-3 rounded-xl bg-rose-950/50 border border-rose-500/50 space-y-2 text-xs">
                  <div className="font-bold text-rose-200">Delete Counter Account?</div>
                  <p className="text-[11px] text-rose-300/85 leading-relaxed">
                    This removes your counter staff profile from Firestore, clears saved cashier preferences on this device, and signs you out.
                  </p>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      disabled={deletingCounterAccount}
                      onClick={() => setConfirmDeleteCounterAccount(false)}
                      className="h-9 rounded-lg bg-slate-800 text-slate-300 font-bold text-xs cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={deletingCounterAccount}
                      onClick={async () => {
                        setDeletingCounterAccount(true);
                        try {
                          if (user?.uid) {
                            await deleteDoc(doc(db, 'admins', user.uid)).catch(() => {});
                          }
                          if (user?.email) {
                            const emailKey = user.email.trim().toLowerCase();
                            await deleteDoc(doc(db, 'authorizedEmails', emailKey)).catch(() => {});
                          }
                          if (auth.currentUser) {
                            await deleteUser(auth.currentUser).catch(() => {});
                          }
                          try {
                            localStorage.removeItem('dera_active_cashier_v1');
                            localStorage.removeItem('dera_counter_offline_profile_v1');
                          } catch {}
                          setActiveCashier('Cashier 1');
                          await logout().catch(() => {});
                          setConfirmDeleteCounterAccount(false);
                          setCashierModalOpen(false);
                          pushToast('success', 'Counter account deleted and signed out.');
                        } catch (err) {
                          pushToast(
                            'error',
                            `Could not delete counter account: ${err instanceof Error ? err.message : String(err)}`,
                          );
                        } finally {
                          setDeletingCounterAccount(false);
                        }
                      }}
                      className="h-9 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-extrabold text-xs cursor-pointer disabled:opacity-60"
                    >
                      {deletingCounterAccount ? 'Deleting...' : 'Confirm Delete'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
