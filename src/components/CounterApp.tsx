import React, {useCallback, useEffect, useMemo, useRef, useState, lazy, Suspense} from 'react';
import {AnimatePresence, motion} from 'framer-motion';
import {DS_SPRING_SNAPPY} from './ui';
import type {PortalAiChatBotProps} from './PortalAiChatBot';
// J10 perf: chatbot sirf ai_chat tab par khulta hai, is liye 232KB chunk
// portal ke pehle load ke saath nahi, tab khulne par aata hai.
const LazyPortalAiChatBot = lazy(() =>
  import('./PortalAiChatBot').then((m) => ({default: m.PortalAiChatBot})),
);
const PortalAiChatBot = (props: PortalAiChatBotProps) => (
  <Suspense
    fallback={
      <div className="flex min-h-[300px] items-center justify-center text-sm font-semibold opacity-70">
        Loading… / لوڈ ہو رہا ہے
      </div>
    }
  >
    <LazyPortalAiChatBot {...props} />
  </Suspense>
);
import {
  findBestMenuItemMatch,
  findBestOrderMatch,
  findBestTableMatch,
  loadOnlineAutopilotConfig,
  normalizePortalUiOverrides,
  saveOnlineAutopilotConfig,
  type AgentActionPayload,
  type AgentActionResult,
  type OnlineAutopilotConfig,
} from '../lib/portalAiAgent';
import {
  computeAcceptanceCountdown,
  computePrepRemainingSeconds,
  deriveAutomationPipelineState,
  resolveOperationalMode,
  type AutomationSettingsConfig,
} from '../lib/onlineAutomation';
import {apiUrl} from '../lib/apiClient';
import {isTestMode} from '../lib/testMode';
import {rankCounterMenu} from '../lib/counterQuickSearch';
import {pushCartHistory, readCounterRushMode, saveCounterRushMode, undoCart} from '../lib/counterRushMode';
import {
  Bell,
  Bike,
  Bot,
  CheckCircle2,
  FileText,
  Home,
  LayoutGrid,
  LogOut,
  MapPin,
  Minus,
  MoreVertical,
  Plus,
  Printer,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Tag,
  Trash2,
  UtensilsCrossed,
  Volume2,
  X,
} from 'lucide-react';
import {deleteUser} from 'firebase/auth';
import {useAdminData} from '../context/AdminDataContext';
import {auth} from '../firebase';
import {
  clearFastSessionMarker,
  readValidFastSessionMarker,
  saveFastSessionMarker,
} from '../lib/fastAuthSession';
import {PushSetupChecklist} from './staff-ui/PushSetupChecklist';
import {Skeleton} from '../design';
import {
  compareDateDesc,
  formatPkr,
  formatTimeOnly,
} from '../lib/format';
import {
  BUMP_QUICK_REASONS,
  getActiveOrdersByStage,
  buildOptimisticStagePatch,
  getCounterNonTableActiveCount,
  getTableActiveOrder,
  isTableOrderForCounter,
  filterOnlineOrdersForCounterPipeline,
  mergeOptimisticCounterOrders,
  resolveCounterInitialOrderStage,
  type CounterPipelineStage,
} from '../lib/counterOperations';
import {reportUnauthorizedAccessAttempt} from '../lib/securityAlerts';
import {resolveOrderDocId} from '../lib/orderDocumentRef';
import {
  buildPaymentLedgerEntry,
  computeOrderPaymentSummary,
} from '../lib/paymentLedger';
import {
  evaluateCodHandover,
  getLocationFreshness,
  getOrCreateDeviceId,
} from '../lib/orderStateMachine';
import {resolveDishDisplayImage, resolveDishFallbackImage} from '../lib/dishAssets';
import {generateIdempotentOrderId} from '../lib/offlineOutbox';
import {
  buildKitchenPrintTrackingPatch,
  buildMarkServedPatches,
} from '../lib/dineInTracking';
import {
  checkRawBtAvailability,
  dispatchRawBtPrint,
  formatThermalCustomerReceipt,
  formatThermalKitchenTicket,
  getPaperWidthSetting,
  getRawBtTransportSetting,
  setPaperWidthSetting,
  setRawBtTransportSetting,
  type RawBtAvailabilityStatus,
  type RawBtTransportMode,
} from '../lib/rawbtPrint';
import {resolveBestAvailableRider} from '../lib/orderFlowHardening';
import {isValidLatLng, normalizeGoogleMapsUrl} from '../lib/locationSharing';
import {resolveCounterStaffRecord} from '../lib/tableOperations';
import {
  getSelectableDishOptions,
  resolveFoodDepartment,
  resolveVariantPricePkr,
  type DiningTable,
  type IncompleteReason,
  type MenuItem,
  type MenuItemVariant,
  type OrderLineItem,
  type OrderRecord,
  type OrderType,
  type PortalKey,
  type RiderAssignment,
  type RiderRecord,
} from '../types';
import {LocationShareControls} from './LocationShareControls';
import {OffersManagerView} from './OffersManagerView';
import {
  CounterTablesPanel,
  type CounterAddItemSelection,
  type CounterPrintBillResult,
} from './CounterTablesPanel';
import {sqlMergeCustomerTableItems} from '../lib/sqlOrdersClient';
import {resolveTableServingStatus, resolveTableState} from '../lib/tableOperations';
import {WhatsAppOrderBotView} from './WhatsAppOrderBotView';
import {AlertSoundPickerModal} from './AlertSoundPickerModal';
import {NotificationSettingsPanel} from './NotificationSettingsPanel';
import {CounterDevicePairingPanel} from './DevicePairingPanel';
import {
  readLocalPairingState,
  verifyPairingWithServer,
  type LocalPairingState,
} from '../lib/devicePairing';
import {PortalSwitcherModal} from './PortalSwitcherModal';
import {patchSyncHistoryEntry, recordSyncHistoryEntry} from '../lib/offlineSyncEngine';
import {
  enqueueOfflineOp,
  getOfflineOps,
  requeueDeadLetterOps,
  summarizeOfflineOps,
} from '../lib/offlineQueue';
import {createTableAddItemsOp} from '../lib/offlinePosSession';
import {getNotificationPermissionState} from '../lib/notifications';
import {
  subscribeForegroundFcmMessages,
  syncPortalPushRegistration,
} from '../lib/pushNotifications';
import {
  acquireInFlightPrintLock,
  buildPrintOnceKey,
  isOrderSlipPrinted,
  markSlipPrintedOnce,
  releaseInFlightPrintLock,
  shouldBlockDuplicatePrint,
} from '../lib/printOnceGuard';
import {
  buildPrintOrderSnapshot,
  drainPrintPending,
  enqueuePrintPending,
  listPrintPending,
  printPendingBannerText,
  removePrintPending,
  type PrintPendingEntry,
} from '../lib/printPendingQueue';
import {
  sqlClaimBillPrintJob,
  sqlFinalizeBillPrintJob,
} from '../lib/sqlOrdersClient';
import {
  StaffActionButton,
  StaffLoadingScreen,
} from './staff-ui/StaffDesignSystem';
import {StaffLoginShell} from './staff-ui/StaffLoginShell';
import {StaffApprovalPendingScreen} from './StaffApprovalPendingScreen';
import {PortalExitButton} from './PortalExitButton';
import {PrinterSetupPanel} from './PrinterSetupPanel';
import {
  CounterPosSheets,
  type CounterPosSheetView,
  type CounterTablePickMode,
  type DirectPayMethod,
  type DirectSlipPreview,
  type SettlePayMethod,
} from './CounterPosSheets';

type ThemeMode = 'dark' | 'light';
type PrintMode = 'rawbt' | 'wifi_lan_tcp' | 'browser';
// Zahid hukum 27 Dec: Counter par total sale / item-count report nahi, sirf chal raha order.
type PipelineTab = CounterPipelineStage;

const THEME_STORAGE_KEY = 'dera_counter_pos_theme_v2';
const PRINT_MODE_STORAGE_KEY = 'dera_print_mode_v1';
const CASHIER_STORAGE_KEY = 'dera_active_cashier_v1';
const SHIFT_START_STORAGE_KEY = 'dera_counter_shift_start_ms_v1';

const PIPELINE_TABS: readonly {id: PipelineTab; label: string}[] = [
  {id: 'new', label: 'New'},
  {id: 'preparing', label: 'Preparing'},
  {id: 'ready', label: 'Ready'},
  {id: 'on_way', label: 'On Way'},
  {id: 'cod_unpaid', label: 'COD Collect'},
];

function readInitialTheme(): ThemeMode {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {
    // ignore storage errors
  }
  return 'light'; // Safed Dera staff default, Team C 9.5
}

function readOrInitShiftStartMs(): number {
  try {
    const raw = sessionStorage.getItem(SHIFT_START_STORAGE_KEY);
    const parsed = raw ? Number.parseInt(raw, 10) : Number.NaN;
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
    const now = Date.now();
    sessionStorage.setItem(SHIFT_START_STORAGE_KEY, String(now));
    return now;
  } catch {
    return Date.now();
  }
}

function formatShiftDuration(startMs: number, nowMs: number): string {
  const totalMinutes = Math.max(0, Math.floor((nowMs - startMs) / 60_000));
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  return `${hours}h ${String(mins).padStart(2, '0')}m`;
}

function readInitialPrintMode(): PrintMode {
  try {
    const saved = localStorage.getItem(PRINT_MODE_STORAGE_KEY);
    if (saved === 'browser' || saved === 'rawbt' || saved === 'wifi_lan_tcp') return saved;
  } catch {
    // ignore storage errors
  }
  return 'rawbt';
}

function readInitialCashierName(): string {
  try {
    const saved = localStorage.getItem(CASHIER_STORAGE_KEY);
    if (saved && saved.trim()) return saved.trim();
  } catch {
    // ignore storage errors
  }
  return 'Counter Operator';
}

function orderTypeToLabel(type: OrderType): 'Dine-In' | 'Takeaway' | 'Delivery' {
  if (type === 'dine_in') return 'Dine-In';
  if (type === 'takeaway') return 'Takeaway';
  return 'Delivery';
}

function sortTablesNumerically(tables: readonly DiningTable[]): DiningTable[] {
  return [...tables].sort((a, b) => {
    const na = Number.parseInt(String(a.number), 10);
    const nb = Number.parseInt(String(b.number), 10);
    if (Number.isFinite(na) && Number.isFinite(nb) && na !== nb) return na - nb;
    return String(a.number).localeCompare(String(b.number));
  });
}

function summarizeOrderItems(order: OrderRecord): string {
  const items = order.items || [];
  if (items.length === 0) return 'No items';
  return items.map((it) => `${it.quantity}x ${it.name}`).join(', ');
}

export const CounterApp: React.FC<{
  onBackToAdmin?: () => void;
  onOpenCustomerMenu?: () => void;
  onSwitchPortal?: (portal: PortalKey | 'kitchen') => void;
}> = ({onOpenCustomerMenu, onSwitchPortal}) => {
  const {
    authReady,
    user,
    adminProfile,
    isOwner,
    isAuthorizedAdmin,
    isCounterAuthorized,
    canManageOffers,
    currentAuthRecord,
    authorizedEmails,
    authError,
    signInWithGoogle,
    signInWithGoogleRedirect,
    logout,
    isOnline,
    isSyncing,
    pendingSyncCount,
    failedOrderOpsCount,
    retryFailedOrderSync,
    flushSyncQueue,
    settings,
    menuItems,
    floors,
    tables,
    orders,
    printJobs,
    riders,
    riderAssignments,
    assignRiderToOrder,
    confirmRiderCashAtCounter,
    bumpOrderIncomplete,
    reportDeviceSyncHeartbeat,
    refreshOrdersNow,
    patchLocalTables,
    transitionOrderStage,
    collectOrderPayment,
    safeSetDoc,
    safeUpdateDoc,
    safeDeleteDoc,
    pushToast,
    toasts,
    dismissToast,
    audioUnlocked,
    unlockAudio,
    enableSystemNotifications,
  } = useAdminData();

  // Theme & Printer preferences
  const [themeMode, setThemeMode] = useState<ThemeMode>(readInitialTheme);
  const [printMode, setPrintMode] = useState<PrintMode>(readInitialPrintMode);
  const [paperWidth, setPaperWidth] = useState<'58mm' | '80mm'>(() => getPaperWidthSetting());
  const [rawbtTransport, setRawbtTransport] = useState<RawBtTransportMode>(() => getRawBtTransportSetting());
  const [rawbtStatus, setRawbtStatus] = useState<RawBtAvailabilityStatus | null>(null);
  const [operatorName, setOperatorName] = useState<string>(readInitialCashierName);
  const [operatorDraft, setOperatorDraft] = useState<string>(readInitialCashierName);
  const [browserPrintText, setBrowserPrintText] = useState<string>('');
  // Printer na ho to print baqi list, POS kaam ruka nahi (Zahid hukum 27 Dec raat).
  const [printPendingEntries, setPrintPendingEntries] = useState<PrintPendingEntry[]>(() =>
    listPrintPending(),
  );
  const printDrainingRef = useRef(false);
  // Bill printer ko gaya lekin kagaz pakka nahi (RawBT sent ya browser dialog).
  // Staff confirm kare tab hi printed, cancel/fail par retry. Jhoot printed nahi.
  const [pendingBillConfirm, setPendingBillConfirm] = useState<{
    orderId: string;
    orderNumber: string;
    tableId?: string;
    order: OrderRecord;
  } | null>(null);
  const [billConfirmBusy, setBillConfirmBusy] = useState(false);
  const lastAutoPrintDrainRef = useRef(0);
  const [shiftStarted, setShiftStarted] = useState<boolean>(false);
  const [counterScreen, setCounterScreen] = useState<'pos' | 'ai_chat'>('pos');
  const [fastCounterOk] = useState<boolean>(() =>
    Boolean(readValidFastSessionMarker('counter', auth.currentUser?.uid || undefined)),
  );

  useEffect(() => {
    if (!authReady) return;
    if (isCounterAuthorized && user?.email) {
      saveFastSessionMarker({
        uid: user.uid,
        email: user.email,
        role: adminProfile?.role || 'counter',
        portal: 'counter',
      });
    } else {
      clearFastSessionMarker('counter');
    }
  }, [authReady, isCounterAuthorized, user?.uid, user?.email, adminProfile?.role]);

  const handleStartShift = async () => {
    unlockAudio();
    try {
      await enableSystemNotifications();
    } catch {
      // Ignore permission denials; sound unlock still applies.
    }
    try {
      const nav = navigator as Navigator & {
        wakeLock?: {request: (type: 'screen') => Promise<unknown>};
      };
      if (nav.wakeLock?.request) {
        await nav.wakeLock.request('screen');
      }
    } catch {
      // Wake Lock not supported or denied on this device.
    }
    setShiftStarted(true);
    pushToast('success', 'Shift started: alerts and sound unlocked.');
  };

  // Menu & Cart POS State
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [selectedCategory, setSelectedCategory] = useState<string>('All Menu');
  const [orderType, setOrderType] = useState<OrderType>('dine_in');
  const [selectedTableId, setSelectedTableId] = useState<string>('');
  const [guestCount, setGuestCount] = useState<number>(2);
  const [customerName, setCustomerName] = useState<string>('');
  const [customerPhone, setCustomerPhone] = useState<string>('');
  const [deliveryAddress, setDeliveryAddress] = useState<string>('');
  const [orderNote, setOrderNote] = useState<string>('');
  const [posPayStatus, setPosPayStatus] = useState<'unpaid' | 'paid'>('unpaid');
  const [cart, setCart] = useState<OrderLineItem[]>([]);
  // Team O rush mode: bare button, choice yaad. Ghalti wapas: cart history.
  const [rushMode, setRushMode] = useState<boolean>(() => readCounterRushMode());
  const [cartHistory, setCartHistory] = useState<OrderLineItem[][]>([]);
  const rememberCart = () => setCartHistory((prev) => pushCartHistory(prev, cart));
  const handleUndoCart = () => {
    const undone = undoCart(cartHistory);
    if (!undone) return;
    setCart(undone.cart);
    setCartHistory(undone.history);
  };
  const [submittingOrder, setSubmittingOrder] = useState<boolean>(false);
  const [busyOrderId] = useState<string | null>(null);
  const [printingBillOrderId, setPrintingBillOrderId] = useState<string | null>(null);
  const [addOnTableId, setAddOnTableId] = useState<string | null>(null);

  // Modals State
  const [ordersModalOpen, setOrdersModalOpen] = useState<boolean>(false);
  const [ordersStageTab, setOrdersStageTab] = useState<PipelineTab>('new');
  const [tablesModalOpen, setTablesModalOpen] = useState<boolean>(false);
  const [tableDetailId, setTableDetailId] = useState<string | null>(null);
  const [soundPickerOpen, setSoundPickerOpen] = useState<boolean>(false);
  const [mobileHeaderMenuOpen, setMobileHeaderMenuOpen] = useState<boolean>(false);
  // Offline POS ishara: kitne record baqi hain, kitne ruk gaye. Sirf count,
  // total sale ya purana hisaab Counter par kabhi nahi, woh sirf Admin ka hai.
  const [offlineSummary, setOfflineSummary] = useState<{
    pending: number;
    deadLetter: number;
    otherOwner: number;
  }>({pending: 0, deadLetter: 0, otherOwner: 0});
  useEffect(() => {
    let alive = true;
    const refresh = async () => {
      try {
        const ops = await getOfflineOps();
        if (alive) setOfflineSummary(summarizeOfflineOps(ops, user?.uid));
      } catch {
        // banner na mile to bhi queue mehfooz hai
      }
    };
    void refresh();
    const timer = window.setInterval(() => void refresh(), 5000);
    const onSaveFailed = (ev: Event) => {
      const message = (ev as CustomEvent<{message?: string}>).detail?.message;
      pushToast('error', message || 'Offline record save nahi ho saka. Admin ko batao.');
      void refresh();
    };
    window.addEventListener('dera:offline-save-failed', onSaveFailed);
    return () => {
      alive = false;
      window.clearInterval(timer);
      window.removeEventListener('dera:offline-save-failed', onSaveFailed);
    };
  }, [user?.uid, pendingSyncCount, isOnline, pushToast]);

  const [bumpTarget, setBumpTarget] = useState<{
    tableLabel: string;
    order: OrderRecord;
  } | null>(null);
  const [bumpReason, setBumpReason] = useState<IncompleteReason>('customer_walked_out');
  const [bumpNotes, setBumpNotes] = useState<string>('');
  const [bumpingSubmitting, setBumpingSubmitting] = useState<boolean>(false);

  const [variantPickerItem, setVariantPickerItem] = useState<MenuItem | null>(null);
  const [viewOrderModalOpen, setViewOrderModalOpen] = useState<boolean>(false);
  const [posSheet, setPosSheet] = useState<CounterPosSheetView>(null);
  const [tablePickMode, setTablePickMode] = useState<CounterTablePickMode>('pick');
  const [seatServerDraft, setSeatServerDraft] = useState<string>('');
  const [shiftStartMs] = useState<number>(readOrInitShiftStartMs);
  const [assignRiderOrder, setAssignRiderOrder] = useState<OrderRecord | null>(null);
  const [riderGpsOrder, setRiderGpsOrder] = useState<OrderRecord | null>(null);
  const [profileModalOpen, setProfileModalOpen] = useState<boolean>(false);
  const [offersModalOpen, setOffersModalOpen] = useState<boolean>(false);
  const [whatsappBotOpen, setWhatsappBotOpen] = useState<boolean>(false);
  const [notificationsModalOpen, setNotificationsModalOpen] = useState<boolean>(false);
  const [pairingModalOpen, setPairingModalOpen] = useState<boolean>(false);
  const [pairingState, setPairingState] = useState<LocalPairingState>(() =>
    readLocalPairingState(),
  );

  // Device pairing haalat: khulne par aur network aane par server se pakki
  // karo. Band ya pending device ka sync rukega, ordering aur cache nahi.
  useEffect(() => {
    if (!isOnline) return;
    let cancelled = false;
    void verifyPairingWithServer(async () =>
      auth.currentUser ? auth.currentUser.getIdToken().catch(() => null) : null,
    ).then((result) => {
      if (!cancelled) setPairingState(result.state);
    });
    return () => {
      cancelled = true;
    };
  }, [isOnline]);
  const [portalSwitcherOpen, setPortalSwitcherOpen] = useState<boolean>(false);
  const [highlightedOrderId, setHighlightedOrderId] = useState<string | null>(null);

  const [rejectingOrder, setRejectingOrder] = useState<OrderRecord | null>(null);
  const [rejectReason, setRejectReason] = useState<string>('Item out of stock');
  const [rejectSubmitting, setRejectSubmitting] = useState<boolean>(false);

  const [handoverTarget, setHandoverTarget] = useState<{
    order: OrderRecord;
    assignment?: RiderAssignment;
  } | null>(null);
  const [receivedCashInput, setReceivedCashInput] = useState<string>('');
  const [handoverNote, setHandoverNote] = useState<string>('');
  const [confirmingHandover, setConfirmingHandover] = useState<boolean>(false);

  const [confirmDeleteAccount, setConfirmDeleteAccount] = useState<boolean>(false);
  const [deletingAccount, setDeletingAccount] = useState<boolean>(false);

  // Instant 0ms optimistic overlay for Counter orders (no waiting/Updating spinner)
  const [optimisticOrderPatches, setOptimisticOrderPatches] = useState<
    Record<string, Partial<OrderRecord>>
  >({});
  const [optimisticNewOrders, setOptimisticNewOrders] = useState<OrderRecord[]>([]);

  const swipeTrackRef = useRef<HTMLDivElement | null>(null);

  // Keep legacy viewOrderModalOpen state bridged into the Royal Sapphire Order Sheet
  useEffect(() => {
    if (viewOrderModalOpen) {
      setPosSheet('order');
      setViewOrderModalOpen(false);
    }
  }, [viewOrderModalOpen]);

  // Close More header menu on Escape key
  useEffect(() => {
    if (!mobileHeaderMenuOpen) return;
    const onKeyDown = (evt: KeyboardEvent) => {
      if (evt.key === 'Escape') {
        setMobileHeaderMenuOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mobileHeaderMenuOpen]);

  // Sync theme preference in localStorage
  useEffect(() => {
    try {
      localStorage.setItem(THEME_STORAGE_KEY, themeMode);
    } catch {
      // ignore
    }
  }, [themeMode]);

  // Keep operator display name updated from adminProfile once logged in
  useEffect(() => {
    const remoteName = adminProfile?.name || user?.displayName;
    if (remoteName && operatorName === 'Counter Operator') {
      setOperatorName(remoteName);
      setOperatorDraft(remoteName);
    }
  }, [adminProfile?.name, user?.displayName, operatorName]);

  // Report unauthorized Counter access attempts directly to Admin Security Alerts
  useEffect(() => {
    if (!authReady || !user || isCounterAuthorized || !user.emailVerified || !user.email) return;
    // Pending darkhwast asal approval flow hai, security alert nahi.
    if (currentAuthRecord?.status === 'pending') return;
    void reportUnauthorizedAccessAttempt({
      user,
      portal: 'counter',
      reason: `Unauthorized Gmail (${user.email}) attempted to enter the Counter Portal.`,
      source: 'counter_login_gate',
    });
  }, [authReady, user, isCounterAuthorized, currentAuthRecord?.status]);

  // Auto-register Counter FCM token when permission is already granted & subscribe to foreground dedup
  useEffect(() => {
    if (!authReady || !user || !isCounterAuthorized) return;
    if (getNotificationPermissionState() !== 'granted') return;
    let unsub: (() => void) | null = null;
    let cancelled = false;
    void (async () => {
      const idToken = await user.getIdToken().catch(() => null);
      if (idToken && !cancelled) {
        await syncPortalPushRegistration({idToken, portal: 'counter'});
      }
      if (!cancelled) {
        unsub = await subscribeForegroundFcmMessages('counter');
      }
    })();
    return () => {
      cancelled = true;
      unsub?.();
    };
  }, [authReady, user, isCounterAuthorized]);

  // Deep-link to specific order when Counter taps a push notification (?orderId= or SW postMessage)
  useEffect(() => {
    const openDeepLinkedOrder = (rawOrderId: string) => {
      const cleanId = rawOrderId.trim();
      if (!cleanId) return;
      const found = orders.find((o) => o.id === cleanId || o.orderNumber === cleanId);
      if (!found) {
        setHighlightedOrderId(cleanId);
        setOrdersModalOpen(true);
        return;
      }
      setHighlightedOrderId(found.id);
      if (isTableOrderForCounter(found) && found.tableId) {
        setTablesModalOpen(true);
        setTableDetailId(found.tableId);
      } else {
        setOrdersModalOpen(true);
        const st = String(found.status || '').toLowerCase();
        if (st === 'preparing' || st === 'accepted') setOrdersStageTab('preparing');
        else if (st === 'ready') setOrdersStageTab('ready');
        else if (st === 'dispatched' || st === 'out_for_delivery') setOrdersStageTab('on_way');
        else if (st === 'delivered' && found.paymentStatus !== 'paid') setOrdersStageTab('cod_unpaid');
        else setOrdersStageTab('new');
      }
      pushToast('info', `Opened Order #${found.orderNumber}`);
    };

    try {
      const params = new URLSearchParams(window.location.search);
      const oid = params.get('orderId');
      if (oid && orders.length > 0) {
        openDeepLinkedOrder(oid);
        params.delete('orderId');
        const nextUrl = `${window.location.pathname}${params.toString() ? `?${params.toString()}` : ''}`;
        window.history.replaceState({}, '', nextUrl);
      }
    } catch {
      // ignore URL errors
    }

    const onNotifOrderClick = (e: Event) => {
      const custom = e as CustomEvent<{orderId?: string; mode?: string}>;
      if (custom.detail?.orderId) {
        openDeepLinkedOrder(custom.detail.orderId);
      }
    };
    window.addEventListener('dera-notification-order-click', onNotifOrderClick);
    return () => window.removeEventListener('dera-notification-order-click', onNotifOrderClick);
  }, [orders, pushToast]);

  // Device sync heartbeat for Admin dashboard
  useEffect(() => {
    if (!isCounterAuthorized) return;
    void reportDeviceSyncHeartbeat('counter', pendingSyncCount);
    const interval = window.setInterval(() => {
      void reportDeviceSyncHeartbeat('counter', pendingSyncCount);
    }, 45_000);
    return () => window.clearInterval(interval);
  }, [isCounterAuthorized, pendingSyncCount, reportDeviceSyncHeartbeat]);

  // Royal Navy & Mint-Emerald POS Theme Class Map
  const isDark = themeMode === 'dark';
  const ui = useMemo(
    () => ({
      canvas: 'ds-counter-pos text-[var(--cpos-text)]',
      surface: 'bg-[var(--cpos-s)] border-[var(--cpos-line)] text-[var(--cpos-text)]',
      elevated: 'bg-[var(--cpos-card)] text-[var(--cpos-text)]',
      glass: 'bg-[var(--cpos-bg)]/95 backdrop-blur-md border-[var(--cpos-line)]',
      border: 'border-[var(--cpos-line)]',
      muted: 'text-[var(--cpos-muted)]',
      shadow3d: isDark
        ? 'shadow-[0_12px_28px_-14px_rgba(0,0,0,0.62)]'
        : 'shadow-[0_10px_24px_-14px_rgba(11,29,69,0.14)]',
      input:
        'bg-[var(--cpos-s)] text-[var(--cpos-text)] border-[var(--cpos-line)] placeholder:text-[var(--cpos-muted)] focus:border-[var(--cpos-g)]',
      neutralBtn:
        'bg-[var(--cpos-s)] hover:bg-[var(--cpos-s-hover)] border border-[var(--cpos-line)] text-[var(--cpos-text)]',
      modalBg: 'ds-counter-pos text-[var(--cpos-text)]',
      paneCard: 'bg-[var(--cpos-s)] border-[var(--cpos-line)]',
      orderCard: 'bg-[var(--cpos-card)] border-[var(--cpos-line)]',
      backdrop: 'bg-slate-950/75 backdrop-blur-xs',
    }),
    [isDark],
  );

  // Derived data (STRICT TABLE-ORDER ISOLATION)
  const sortedTables = useMemo(() => sortTablesNumerically(tables), [tables]);

  const effectiveOrders = useMemo(
    () => mergeOptimisticCounterOrders(orders, optimisticOrderPatches, optimisticNewOrders),
    [orders, optimisticOrderPatches, optimisticNewOrders],
  );

  // Orders Pipeline strictly shows ONLINE orders only (Customer Web / WhatsApp / Online AI).
  // Local POS and Table orders stay in POS & Tables.
  const onlinePipelineOrders = useMemo(
    () => filterOnlineOrdersForCounterPipeline(effectiveOrders),
    [effectiveOrders],
  );

  const stageBuckets = useMemo(() => {
    const raw = getActiveOrdersByStage(onlinePipelineOrders);
    return {
      new: [...raw.new].sort((a, b) => compareDateDesc(a.createdAt, b.createdAt)),
      preparing: [...raw.preparing].sort((a, b) => compareDateDesc(a.createdAt, b.createdAt)),
      ready: [...raw.ready].sort((a, b) => compareDateDesc(a.createdAt, b.createdAt)),
      on_way: [...raw.on_way].sort((a, b) => compareDateDesc(a.createdAt, b.createdAt)),
      cod_unpaid: [...raw.cod_unpaid].sort((a, b) => compareDateDesc(a.createdAt, b.createdAt)),
    };
  }, [onlinePipelineOrders]);

  const nonTableActiveCount = useMemo(
    () => getCounterNonTableActiveCount(onlinePipelineOrders),
    [onlinePipelineOrders],
  );

  const activeTablesCount = useMemo(
    () =>
      sortedTables.filter(
        (t) =>
          t.status === 'occupied' ||
          Boolean(getTableActiveOrder(t, effectiveOrders)) ||
          (orderType === 'dine_in' && t.id === selectedTableId),
      ).length,
    [sortedTables, effectiveOrders, orderType, selectedTableId],
  );

  const selectedTableObj = useMemo(
    () => sortedTables.find((t) => t.id === selectedTableId) || null,
    [sortedTables, selectedTableId],
  );

  const selectedTableActiveOrder = useMemo(
    () => (selectedTableObj ? getTableActiveOrder(selectedTableObj, effectiveOrders) : null),
    [selectedTableObj, effectiveOrders],
  );

  const activeAddOnTable = useMemo(() => {
    const candidateId = addOnTableId || (orderType === 'dine_in' ? selectedTableId : '');
    if (!candidateId) return null;
    const tbl = sortedTables.find((t) => t.id === candidateId) || null;
    if (!tbl) return null;
    const activeOrd = getTableActiveOrder(tbl, effectiveOrders);
    if (!activeOrd) return null;
    return {table: tbl, order: activeOrd};
  }, [addOnTableId, orderType, selectedTableId, sortedTables, effectiveOrders]);



  // Categories & Filtered Menu (includes 1-tap Drinks / Bar chip)
  const categories = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = ['All Menu'];
    const hasDrinks = menuItems.some(
      (item) => item.available !== false && resolveFoodDepartment(item) === 'Bar Food',
    );
    if (hasDrinks) {
      list.push('🥤 Drinks / Bar');
    }
    for (const item of menuItems) {
      if (item.available === false) continue;
      const cat = String(item.categoryName || 'Specials').trim();
      if (cat && !seen.has(cat)) {
        seen.add(cat);
        list.push(cat);
      }
    }
    return list;
  }, [menuItems]);

  const filteredMenu = useMemo(() => {
    const inCategory = menuItems.filter((item) => {
      if (item.available === false) return false;
      const cat = String(item.categoryName || 'Specials').trim();
      if (selectedCategory === '🥤 Drinks / Bar') {
        if (resolveFoodDepartment(item) !== 'Bar Food') return false;
      } else if (selectedCategory !== 'All Menu' && cat !== selectedCategory) {
        return false;
      }
      return true;
    });
    // Team L tez search: har lafz match, naam shuru wala upar,
    // pasandeeda (asal orderCount/tag) tie-break aur bina query upar.
    return rankCounterMenu(inCategory, searchQuery);
  }, [menuItems, selectedCategory, searchQuery]);

  // Cart Calculations
  const cartQtyByItemId = useMemo(() => {
    const map = new Map<string, number>();
    for (const line of cart) {
      map.set(line.itemId, (map.get(line.itemId) || 0) + line.quantity);
    }
    return map;
  }, [cart]);

  const cartItemCount = useMemo(
    () => cart.reduce((sum, line) => sum + line.quantity, 0),
    [cart],
  );

  const cartSubtotal = useMemo(
    () => cart.reduce((sum, line) => sum + line.lineTotalPkr, 0),
    [cart],
  );

  const deliveryFeePkr = orderType === 'delivery' ? Math.max(0, Number(settings.defaultDeliveryFeePkr || 0)) : 0;
  const cartTotal = cartSubtotal + deliveryFeePkr;

  // Cart helpers
  const addItemToCart = (item: MenuItem, variant?: MenuItemVariant) => {
    rememberCart();
    const unitPrice = variant ? resolveVariantPricePkr(item.pricePkr, variant) : item.pricePkr;
    const labelName = variant ? `${item.name} (${variant.name})` : item.name;
    const lineKey = variant ? `${item.id}__${variant.id || variant.name}` : item.id;

    setCart((prev) => {
      const idx = prev.findIndex((x) => x.lineId === lineKey);
      if (idx >= 0) {
        const next = [...prev];
        const qty = next[idx].quantity + 1;
        next[idx] = {...next[idx], quantity: qty, lineTotalPkr: qty * next[idx].unitPricePkr};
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

  const updateCartLineQty = (lineId: string, delta: number) => {
    rememberCart();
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

  const updateCartSimpleItemQty = (item: MenuItem, delta: number) => {
    const lineKey = item.id;
    const existing = cart.find((l) => l.lineId === lineKey);
    if (!existing && delta > 0) {
      addItemToCart(item);
      return;
    }
    if (existing) {
      updateCartLineQty(lineKey, delta);
    }
  };

  const handleTapDish = (item: MenuItem) => {
    const options = getSelectableDishOptions(item);
    if (options.length > 0) {
      setVariantPickerItem(item);
      return;
    }
    addItemToCart(item);
  };

  const notePrintPending = (entry: {
    orderId: string;
    orderNumber: string;
    slipType: 'kitchen' | 'bill';
    orderRevision: number;
    addOnId?: string;
    tableId?: string;
    kind: 'slip' | 'bill_claim';
    reason: string;
    orderSnapshot?: OrderRecord;
  }) => {
    setPrintPendingEntries(enqueuePrintPending(entry));
  };
  const notePrintDone = (target: {
    orderId: string;
    slipType: 'kitchen' | 'bill';
    orderRevision: number;
    addOnId?: string;
  }) => {
    setPrintPendingEntries(removePrintPending(buildPrintOnceKey(target)));
  };

  // Strict Print-Once + Instant Local Printing helper (RawBT Direct + Browser Print fallback)
  const triggerSlipPrint = async (
    order: OrderRecord,
    slipType: 'kitchen' | 'bill',
    explicitReprint = false,
  ): Promise<boolean> => {
    const nowIso = new Date().toISOString();
    const orderDocId = resolveOrderDocId(order);
    const actor = user?.email || adminProfile?.email || 'counter';
    const currentRev = Math.max(1, Math.floor(Number(order.orderRevision || 1)));
    const printTarget = {
      orderId: orderDocId,
      slipType,
      orderRevision: currentRev,
      addOnId:
        slipType === 'kitchen' && order.lastAddOnId && order.notes?.includes('ADD-ON')
          ? order.lastAddOnId
          : undefined,
    };

    if (
      shouldBlockDuplicatePrint({
        target: printTarget,
        kitchenPrintCount: order.kitchenPrintCount,
        customerPrintCount: order.customerPrintCount,
        explicitReprint,
      })
    ) {
      lastHonestPrintResultRef.current.set(orderDocId, 'printed');
      notePrintDone(printTarget);
      pushToast(
        'info',
        `${slipType === 'kitchen' ? 'Kitchen KOT' : 'Bill'} already printed for #${order.orderNumber}.`,
      );
      return true;
    }

    const lockKey = buildPrintOnceKey(printTarget);
    if (slipType === 'bill' && !acquireInFlightPrintLock(lockKey)) {
      pushToast('info', `Bill print already in progress for #${order.orderNumber}.`);
      return false;
    }
    if (slipType === 'bill') {
      setPrintingBillOrderId(orderDocId);
    }

    let claimedIdempotencyKey: string | null = null;
    try {
      if (slipType === 'bill') {
        const offlineNow = !isOnline || (typeof navigator !== 'undefined' && !navigator.onLine);
        if (!offlineNow) {
          const claimRes = await sqlClaimBillPrintJob({
            orderId: orderDocId,
            orderNumber: order.orderNumber,
            orderRevision: currentRev,
            isTableBill: order.orderType === 'dine_in',
            printerChannel: printMode,
            allowReprint: explicitReprint,
          }).catch(() => ({
            claimed: true,
            duplicateBlocked: false,
            offlineFallback: true,
            idempotencyKey: `${orderDocId}:bill:r${currentRev}`,
            orderRevision: currentRev,
            message: undefined as string | undefined,
          }));
          claimedIdempotencyKey = claimRes.offlineFallback ? null : claimRes.idempotencyKey;
          if (!claimRes.claimed || claimRes.duplicateBlocked) {
            if (!String(claimRes.message || '').toLowerCase().includes('progress')) {
              markSlipPrintedOnce(printTarget);
              setOptimisticOrderPatches((prev) => ({
                ...prev,
                [orderDocId]: {
                  ...(prev[orderDocId] || {}),
                  customerPrintedRevision: currentRev,
                  customerPrintCount: Math.max(1, Number(order.customerPrintCount || 0)),
                },
              }));
            }
            pushToast(
              'info',
              claimRes.message || `Bill already printed for #${order.orderNumber} (Rev #${currentRev}).`,
            );
            return false;
          }
        }
      }

      const kitchenPromotion =
        slipType === 'kitchen'
          ? buildKitchenPrintTrackingPatch(order, orderDocId, nowIso)
          : {shouldPromote: false, orderPatch: {}, trackingPatch: null};
      const formatted =
        slipType === 'kitchen'
          ? formatThermalKitchenTicket(order, paperWidth)
          : formatThermalCustomerReceipt(order, settings, {paperWidth, isReprint: explicitReprint});
      // Browser print dialog cancel honay ka pakka signal browser deta hi
      // nahi (afterprint print aur cancel dono par aata hai). Is liye yahan
      // printed mark, print count aur kitchen promotion bilkul nahi:
      // haalat sent/unconfirmed hai. Bill par staff confirm bar se
      // "print ho gaya" kahe tab backend confirm + local printed mark hoga,
      // "nahi hua" kahe to backend fail + retry. Cancel par BILL PRINTED
      // jhoot kabhi nahi lagega.
      lastHonestPrintResultRef.current.set(orderDocId, 'sent_to_rawbt');
      setBrowserPrintText(formatted);
      if (printMode === 'browser') {
        try {
          await new Promise<void>((resolve) => {
            window.setTimeout(() => {
              window.print();
              resolve();
            }, 80);
          });
        } catch (err) {
          if (slipType === 'bill' && claimedIdempotencyKey) {
            void sqlFinalizeBillPrintJob({
              idempotencyKey: claimedIdempotencyKey,
              orderId: orderDocId,
              orderRevision: currentRev,
              outcome: 'failed',
              printerChannel: 'browser_print',
              errorMessage: err instanceof Error ? err.message : 'Browser print dialog failed',
            });
          }
          pushToast('error', `Print failed for #${order.orderNumber}. Please try again.`);
          return false;
        }
      const browserPrintOutcome = 'sent_to_rawbt' as const;
      void browserPrintOutcome;
      pushToast(
        'info',
        slipType === 'bill'
          ? `Print dialog opened for bill #${order.orderNumber}. Confirm below only if the paper came out. / پرنٹ ڈائیلاگ کھل گیا ہے۔ کاغذ نکلے تو نیچے تصدیق کریں۔`
          : `Print dialog opened for Kitchen KOT #${order.orderNumber}. It is not marked printed until paper comes out.`,
      );
      return true;
    }

    const jobType = slipType === 'kitchen' ? 'kitchen_ticket' : 'customer_receipt';
    const result = await dispatchRawBtPrint({
      order,
      settings,
      jobType,
      paperWidth,
      requestedByRole: 'counter',
      requestedByEmail: actor,
      deviceId: getOrCreateDeviceId(),
      explicitReprint,
      connectionMode: printMode,
    });

    if (result.duplicateBlocked) {
      notePrintDone(printTarget);
      if (kitchenPromotion.shouldPromote && kitchenPromotion.trackingPatch) {
        void safeUpdateDoc('orders', orderDocId, kitchenPromotion.orderPatch).catch(() => {});
        void safeSetDoc('publicOrderTracking', orderDocId, kitchenPromotion.trackingPatch).catch(() => {});
      }
      pushToast(
        'info',
        `Already printed (${slipType === 'kitchen' ? 'KOT' : 'Bill'}) for rev #${currentRev}.`,
      );
      return true;
    }

    const isConfirmedPrinted = result.ok && result.honestStatus === 'printed';
    const isSentToRawBt = result.ok && result.honestStatus === 'sent_to_rawbt';
    lastHonestPrintResultRef.current.set(orderDocId, isConfirmedPrinted ? 'printed' : isSentToRawBt ? 'sent_to_rawbt' : 'failed');

    const rawBtRevisionPatch =
      jobType === 'kitchen_ticket'
        ? isConfirmedPrinted
          ? {
              kitchenPrintCount: (order.kitchenPrintCount || 0) + 1,
              kitchenPrintedRevision: currentRev,
              kitchenPrintedAt: nowIso,
              printStatus: 'printed' as const,
              ...kitchenPromotion.orderPatch,
            }
          : {
              printStatus: (isSentToRawBt ? 'sent_to_rawbt' : 'failed') as 'sent_to_rawbt' | 'failed',
            }
        : isConfirmedPrinted
          ? {
              customerPrintCount: (order.customerPrintCount || 0) + 1,
              customerPrintedRevision: currentRev,
            }
          : {};
    setOptimisticOrderPatches((prev) => ({
      ...prev,
      [orderDocId]: {
        ...(prev[orderDocId] || {}),
        lastPrintJobId: result.job.id,
        lastPrintStatus: result.honestStatus,
        ...(isConfirmedPrinted ? {lastPrintedAt: nowIso} : {}),
        ...rawBtRevisionPatch,
        updatedAt: nowIso,
      },
    }));

    void safeSetDoc('printJobs', result.job.id, result.job as unknown as Record<string, unknown>);
    void safeUpdateDoc('orders', orderDocId, {
      lastPrintJobId: result.job.id,
      lastPrintStatus: result.honestStatus,
      ...(isConfirmedPrinted ? {lastPrintedAt: nowIso} : {}),
      ...rawBtRevisionPatch,
      updatedAt: nowIso,
    }).catch(() => {});

    if (isConfirmedPrinted && kitchenPromotion.shouldPromote && kitchenPromotion.trackingPatch) {
      void safeSetDoc('publicOrderTracking', orderDocId, kitchenPromotion.trackingPatch).catch(() => {});
      void safeSetDoc(`orders/${orderDocId}/events`, `evt_kot_prep_${Date.now()}`, {
        action: 'kitchen_kot_preparing',
        note: `Kitchen Parchi confirmed printed by ${actor} — status auto-updated to PREPARING`,
        actorEmail: actor,
        createdAt: nowIso,
      }).catch(() => {});
    }

    if (isConfirmedPrinted) {
      markSlipPrintedOnce(printTarget);
      notePrintDone(printTarget);
      pushToast(
        'success',
        kitchenPromotion.shouldPromote
          ? `Printed & confirmed: #${order.orderNumber} (Kitchen Parchi · Preparing).`
          : `Printed: #${order.orderNumber} (${slipType === 'kitchen' ? 'Kitchen Parchi' : 'Bill'}).`,
      );
      return true;
    }
    if (isSentToRawBt) {
      notePrintDone(printTarget);
      pushToast(
        'info',
        `Sent to RawBT for #${order.orderNumber}. Tap "Confirm Printed" once the receipt finishes printing.`,
      );
      return false;
    }
    notePrintPending({
      orderId: orderDocId,
      orderNumber: String(order.orderNumber || orderDocId),
      slipType,
      orderRevision: currentRev,
      addOnId: printTarget.addOnId,
      tableId: order.tableId || undefined,
      kind: slipType === 'bill' ? 'bill_claim' : 'slip',
      reason: result.message || 'printer_failed',
      orderSnapshot: buildPrintOrderSnapshot(order),
    });
    pushToast(
      'error',
      `Print pending for #${order.orderNumber}. Work is not stopped. Orders and payments can continue. / پرنٹ باقی ہے۔ کام رکا نہیں ہے۔`,
    );
    return false;
    } finally {
      if (slipType === 'bill') {
        releaseInFlightPrintLock(lockKey);
        setPrintingBillOrderId((prev) => (prev === orderDocId ? null : prev));
      }
    }
  };


  // ---- Table action: ADD ITEM seedha purane table order mein, price asal catalog se ----
  // Client sirf itemId/variantId/quantity bhejta hai. Backend catalog se price karega;
  // backend fail ho to client-price fallback nahi chalega, add ruk jayega.
  const handleAddItemsToTableOrder = async (
    tbl: DiningTable,
    ord: OrderRecord,
    selections: CounterAddItemSelection[],
    idempotencyKey: string,
  ): Promise<{totalPkr: number; addedCount: number}> => {
    if (selections.length === 0) throw new Error('Pehle koi item chunein.');
    const snapshotLines: Array<{
      itemId: string;
      variantId?: string;
      variantLabel?: string;
      quantity: number;
      name: string;
      unitPricePkr: number;
    }> = [];
    for (const sel of selections) {
      const item = menuItems.find((m) => m.id === sel.itemId);
      if (!item || item.available === false) {
        throw new Error('Chuna hua item menu mein available nahi hai. Add roka gaya hai.');
      }
      const options = getSelectableDishOptions(item);
      const matched = sel.variantId
        ? options.find((o) => (o.variant?.id || o.key) === sel.variantId || o.label === sel.variantLabel)
        : undefined;
      if (sel.variantId && !matched) {
        throw new Error(`${item.name} ka variant menu se match nahi hua. Add roka gaya hai.`);
      }
      const unitPricePkr = matched ? matched.pricePkr : Math.max(0, Math.round(item.pricePkr || 0));
      if (unitPricePkr <= 0) {
        throw new Error(`${item.name} ki menu price saaf nahi hai. Add roka gaya hai, Admin se price theek karwayen.`);
      }
      if (!Number.isFinite(sel.quantity) || sel.quantity < 1 || sel.quantity > 99) {
        throw new Error('Quantity saheeh nahi hai.');
      }
      snapshotLines.push({
        itemId: sel.itemId,
        variantId: sel.variantId,
        variantLabel: sel.variantLabel,
        quantity: sel.quantity,
        name: item.name,
        unitPricePkr,
      });
    }

    const orderDocId = resolveOrderDocId(ord);
    const addedCountOffline = selections.reduce((sum, sel) => sum + sel.quantity, 0);
    const snapshotTotalPkr =
      ord.totalPkr +
      snapshotLines.reduce((sum, line) => sum + line.unitPricePkr * line.quantity, 0);

    // Offline ADD ITEM cache mein mehfooz: network aate hi wahi idempotencyKey
    // se server catalog price par sync hoga, duplicate nahi banega, app band
    // ya phone restart ho to bhi item ghayab nahi hoga.
    const queueOfflineAdd = async (): Promise<{totalPkr: number; addedCount: number}> => {
      const nowIso = new Date().toISOString();
      await enqueueOfflineOp(
        createTableAddItemsOp({
          orderId: orderDocId,
          tableId: tbl.id,
          tableLabel: tbl.label || `Table T${tbl.number}`,
          items: snapshotLines,
          idempotencyKey,
          ownerUid: user?.uid,
          staffName: operatorName || adminProfile?.name,
          createdAt: nowIso,
        }),
      );
      setOptimisticOrderPatches((prev) => {
        const existingPatch = prev[orderDocId] || {};
        const baseItems = Array.isArray(existingPatch.items) ? existingPatch.items : ord.items;
        if (baseItems.some((line) => line.batchId === idempotencyKey)) return prev;
        return {
          ...prev,
          [orderDocId]: {
            ...existingPatch,
            items: [
              ...baseItems,
              ...snapshotLines.map((line, idx) => ({
                lineId: `${idempotencyKey}_${idx}`,
                itemId: line.itemId,
                name: line.variantLabel ? `${line.name} (${line.variantLabel})` : line.name,
                unitPricePkr: line.unitPricePkr,
                quantity: line.quantity,
                lineTotalPkr: line.unitPricePkr * line.quantity,
                addedAt: nowIso,
                source: 'counter_app' as const,
                batchId: idempotencyKey,
              })),
            ],
            totalPkr: snapshotTotalPkr,
            orderRevision: (ord.orderRevision || 1) + 1,
            updatedAt: nowIso,
          },
        };
      });
      void recordSyncHistoryEntry({
        eventId: orderDocId,
        localRecordId: orderDocId,
        orderNumber: ord.orderNumber,
        portal: 'counter',
        operationType: 'table_add_items',
        source: 'counter',
        tableLabel: tbl.label || `Table T${tbl.number}`,
        deviceId: getOrCreateDeviceId(),
        syncStatus: 'waiting_for_internet',
        printStatus: 'not_printed',
        bumpSyncStatus: 'none',
        retryCount: 0,
        staffName: operatorName || adminProfile?.name,
        ownerUid: user?.uid,
        createdAt: nowIso,
      });
      pushToast(
        'info',
        'Network nahi hai, item offline save ho gaya hai. Network aate hi Admin ko khud sync ho jayega.',
      );
      return {totalPkr: snapshotTotalPkr, addedCount: addedCountOffline};
    };

    if (!isOnline) {
      return queueOfflineAdd();
    }
    const mergeRes = await sqlMergeCustomerTableItems({
      orderId: orderDocId,
      tableId: tbl.id,
      idempotencyKey,
      items: selections.map((sel) => ({
        itemId: sel.itemId,
        variantId: sel.variantId,
        variantLabel: sel.variantLabel,
        quantity: sel.quantity,
      })),
    } as Parameters<typeof sqlMergeCustomerTableItems>[0]);

    if (!mergeRes.ok) {
      // Network ya endpoint gira hai to offline queue, lekin catalog ne item
      // reject kiya hai to price safety ke liye add rukega, queue nahi hoga.
      if (mergeRes.fallbackAllowed) {
        return queueOfflineAdd();
      }
      throw new Error(
        mergeRes.error ||
          'Item add nahi ho saka. Server se asal price confirm nahi hui, is liye add roka gaya hai.',
      );
    }

    const addedCount = selections.reduce((sum, sel) => sum + sel.quantity, 0);
    const nextTotalPkr =
      typeof mergeRes.totalPkr === 'number' && Number.isFinite(mergeRes.totalPkr)
        ? Math.round(mergeRes.totalPkr)
        : ord.totalPkr;
    if (Array.isArray(mergeRes.items) && mergeRes.items.length > 0) {
      setOptimisticOrderPatches((prev) => ({
        ...prev,
        [orderDocId]: {
          ...(prev[orderDocId] || {}),
          items: mergeRes.items,
          totalPkr: nextTotalPkr,
          orderRevision: (ord.orderRevision || 1) + 1,
          updatedAt: new Date().toISOString(),
        },
      }));
    }
    void refreshOrdersNow().catch(() => {});
    return {totalPkr: nextTotalPkr, addedCount};
  };

  // ---- Table action: PRINT BILL, pehle backend claim, phir printer, phir confirm/fail ----
  // Contract master chatbox mein likha hai. billPrintClient na mile to print rukega,
  // claim ke baghair bill nahi niklega.
  const billPrintInFlightRef = useRef<Set<string>>(new Set());
  const lastBillPrintIdRef = useRef<Map<string, string>>(new Map());
  // Counter ke SAB bill raaste isi handler se: table PRINT BILL, pipeline
  // Print Bill, POS submit bill, AI bill print, pending drain bill.
  // Claim ke baghair bill kahin se nahi niklega. Table na ho (takeaway,
  // delivery, clear ho chuki table) to bhi claim orderId se chalta hai.
  const handlePrintBillWithClaim = async (
    tbl: DiningTable | {id?: string} | null,
    ord: OrderRecord,
    action: 'print' | 'confirm_sent_printed' | 'sent_failed_retry' = 'print',
    opts?: {showConfirmBar?: boolean},
  ): Promise<CounterPrintBillResult> => {
    const orderDocId = resolveOrderDocId(ord);
    const claimTableId = tbl?.id || ord.tableId || '';
    const queueBillPending = (reason: string) =>
      notePrintPending({
        orderId: orderDocId,
        orderNumber: String(ord.orderNumber || orderDocId),
        slipType: 'bill',
        orderRevision: Math.max(1, Math.floor(Number(ord.orderRevision || 1))),
        tableId: claimTableId || undefined,
        kind: 'bill_claim',
        reason,
        orderSnapshot: buildPrintOrderSnapshot(ord),
      });
    const markBillPrintedLocally = () => {
      const rev = Math.max(1, Math.floor(Number(ord.orderRevision || 1)));
      const nowIso = new Date().toISOString();
      markSlipPrintedOnce({orderId: orderDocId, slipType: 'bill', orderRevision: rev});
      notePrintDone({orderId: orderDocId, slipType: 'bill', orderRevision: rev});
      const patch = {
        customerPrintCount: (ord.customerPrintCount || 0) + 1,
        customerPrintedRevision: rev,
        lastPrintedAt: nowIso,
        lastPrintStatus: 'printed' as const,
        updatedAt: nowIso,
      };
      setOptimisticOrderPatches((prev) => ({
        ...prev,
        [orderDocId]: {...(prev[orderDocId] || {}), ...patch},
      }));
      void safeUpdateDoc('orders', orderDocId, patch).catch(() => {});
      setPendingBillConfirm((prev) => (prev?.orderId === orderDocId ? null : prev));
    };
    const revision = Math.max(1, Math.floor(Number(ord.orderRevision || 1)));
    const flightKey = `${orderDocId}:${revision}`;
    if (billPrintInFlightRef.current.has(flightKey)) {
      return {status: 'failed', message: 'Print pehle se chal raha hai, dobara na dabayen.'};
    }
    billPrintInFlightRef.current.add(flightKey);
    try {
      const loaders = import.meta.glob('../lib/billPrintClient.ts');
      const loader = Object.values(loaders)[0] as
        | (() => Promise<Record<string, unknown>>)
        | undefined;
      if (!loader) {
        queueBillPending('bill_print_backend_missing');
        return {
          status: 'failed',
          message: 'Print backend tayyar nahi hai, is liye bill roka gaya hai. Coordinator ko batayen.',
        };
      }
      const client = (await loader()) as {
        claimBillPrint?: (input: {
          orderId: string;
          tableId: string;
          orderRevision: number;
          totalPkr: number;
        }) => Promise<{
          ok: boolean;
          printId?: string;
          status?: string;
          alreadyPrinted?: boolean;
          revised?: boolean;
          message?: string;
        }>;
        confirmBillPrint?: (input: {
          printId: string;
          orderId: string;
          status: 'printed' | 'sent_to_rawbt';
        }) => Promise<unknown>;
        failBillPrint?: (input: {
          printId: string;
          orderId: string;
          reason: string;
        }) => Promise<unknown>;
      };
      if (!client.claimBillPrint || !client.confirmBillPrint || !client.failBillPrint) {
        queueBillPending('bill_print_contract_missing');
        return {
          status: 'failed',
          message: 'Print backend contract adhoora hai, is liye bill roka gaya hai. Coordinator ko batayen.',
        };
      }

      const previousPrintId = lastBillPrintIdRef.current.get(flightKey);
      if (action === 'confirm_sent_printed') {
        // Staff ne kagaz nikla dekh kar confirm kiya, tab hi printed mark.
        if (previousPrintId) {
          await client.confirmBillPrint({printId: previousPrintId, orderId: orderDocId, status: 'printed'});
        }
        markBillPrintedLocally();
        void patchSyncHistoryEntry(orderDocId, {printStatus: 'printed_locally'});
        return {status: 'printed', printId: previousPrintId};
      }
      if (action === 'sent_failed_retry' && previousPrintId) {
        // Pehle backend ko fail batao, phir naya claim, taake duplicate rok sach rahe.
        await client
          .failBillPrint({printId: previousPrintId, orderId: orderDocId, reason: 'sent_not_printed'})
          .catch(() => {});
        lastBillPrintIdRef.current.delete(flightKey);
      }

      const claim = await client.claimBillPrint({
        orderId: orderDocId,
        tableId: claimTableId,
        orderRevision: revision,
        totalPkr: ord.totalPkr,
      });
      if (claim.alreadyPrinted || claim.status === 'printed') {
        notePrintDone({orderId: orderDocId, slipType: 'bill', orderRevision: revision});
        setPendingBillConfirm((prev) => (prev?.orderId === orderDocId ? null : prev));
        return {status: 'printed', printId: claim.printId, message: claim.message};
      }
      if (!claim.ok || !claim.printId) {
        // Print halat cache (IndexedDB) mein mehfooz, app band ho to bhi rahegi.
        void patchSyncHistoryEntry(orderDocId, {
          printStatus: 'print_failed',
          failureReason: isOnline
            ? 'Bill print claim nahi ho saka'
            : 'Network nahi tha, bill print ruka hai, order mehfooz hai',
        });
        queueBillPending(claim.message || 'bill_claim_failed');
        return {
          status: 'failed',
          message:
            claim.message ||
            (isOnline
              ? 'Bill print claim nahi ho saka. Dobara koshish karein.'
              : 'Network nahi hai, bill abhi print nahi hoga. Order mehfooz hai, network aane par PRINT BILL dabayen.'),
        };
      }

      lastBillPrintIdRef.current.set(flightKey, claim.printId);
      const ok = await triggerSlipPrint(ord, 'bill', false);
      const honest = lastHonestPrintResultRef.current.get(orderDocId) || (ok ? 'sent_to_rawbt' : 'failed');
      if (ok && honest === 'printed') {
        await client.confirmBillPrint({printId: claim.printId, orderId: orderDocId, status: 'printed'});
        void patchSyncHistoryEntry(orderDocId, {printStatus: 'printed_locally'});
        setPendingBillConfirm((prev) => (prev?.orderId === orderDocId ? null : prev));
        return {status: 'printed', printId: claim.printId};
      }
      if (ok && honest === 'sent_to_rawbt') {
        // Sent printed nahi hai: backend claim printing rehta hai, staff
        // kagaz dekh kar confirm kare ya fail/retry kare.
        await client.confirmBillPrint({printId: claim.printId, orderId: orderDocId, status: 'sent_to_rawbt'});
        if (opts?.showConfirmBar) {
          setPendingBillConfirm({
            orderId: orderDocId,
            orderNumber: String(ord.orderNumber || orderDocId),
            tableId: claimTableId || undefined,
            order: ord,
          });
        }
        return {
          status: 'sent',
          printId: claim.printId,
          message: 'Bill printer ko bhej diya gaya hai. Kagaz nikle to confirm karein.',
        };
      }
      await client
        .failBillPrint({printId: claim.printId, orderId: orderDocId, reason: 'printer_failed'})
        .catch(() => {});
      void patchSyncHistoryEntry(orderDocId, {
        printStatus: 'print_failed',
        failureReason: 'Printer se bill nahi nikla',
      });
      queueBillPending('printer_failed');
      setPendingBillConfirm((prev) => (prev?.orderId === orderDocId ? null : prev));
      return {
        status: 'failed',
        printId: claim.printId,
        message: 'Bill print nahi ho saka. Printer check karke RETRY PRINT dabayen.',
      };
    } catch (err) {
      queueBillPending('bill_print_exception');
      void patchSyncHistoryEntry(orderDocId, {
        printStatus: 'print_failed',
        failureReason: isOnline ? 'Bill print fail' : 'Network nahi tha, bill print ruka hai',
      });
      return {
        status: 'failed',
        message:
          err instanceof Error
            ? err.message
            : 'Bill print nahi ho saka. Dobara koshish karein.',
      };
    } finally {
      billPrintInFlightRef.current.delete(flightKey);
    }
  };

  // Table sheet ke bahir ke sab bill button isi se claim raaste par jate hain.
  const printBillViaClaim = async (ord: OrderRecord): Promise<CounterPrintBillResult> => {
    const tbl = tables.find((t) => t.id === ord.tableId) || {id: ord.tableId};
    const result = await handlePrintBillWithClaim(tbl, ord, 'print', {showConfirmBar: true});
    if (result.status === 'failed') {
      pushToast(
        'error',
        result.message ||
          'Bill print nahi ho saka. Print pending list mein mehfooz hai, kaam ruka nahi hai.',
      );
    } else if (result.status === 'printed' && result.message) {
      pushToast('info', result.message);
    }
    return result;
  };

  // Printer wapas aaye to baqi print aik dafa: bill backend claim se,
  // parchi seedha printer se. Duplicate print-once guard rokta hai.
  const drainPendingPrints = async (manual: boolean) => {
    if (printDrainingRef.current) return;
    if (listPrintPending().length === 0) return;
    printDrainingRef.current = true;
    try {
      const result = await drainPrintPending({
        printEntry: async (entry) => {
          const liveOrd = orders.find(
            (o) => resolveOrderDocId(o) === entry.orderId || o.id === entry.orderId,
          );
          // Table clear ya order complete ho kar list se nikal gaya ho to
          // snapshot se print karo, entry atki na rahe. Snapshot bhi na ho
          // (purani entry) to skip karo: baqi print chalenge, ye entry list
          // mein mehfooz rahegi, khamoshi se delete nahi hogi.
          const ord = liveOrd || entry.orderSnapshot;
          if (!ord) return 'skipped' as const;
          if (entry.kind === 'bill_claim' || entry.slipType === 'bill') {
            const tbl =
              tables.find((t) => t.id === entry.tableId) ||
              tables.find((t) => t.id === ord.tableId) ||
              {id: entry.tableId || ord.tableId};
            const claimResult = await handlePrintBillWithClaim(tbl, ord, 'print', {
              showConfirmBar: true,
            });
            return claimResult.status === 'printed' || claimResult.status === 'sent';
          }
          // Snapshot wali kitchen parchi completed order ko preparing par
          // wapas na le jaye, is liye promotion band rakho.
          const slipOrder = liveOrd ? ord : {...ord, status: 'preparing' as const};
          return triggerSlipPrint(slipOrder, entry.slipType, false);
        },
      });
      setPrintPendingEntries(result.remaining);
      if (result.printedKeys.length > 0) {
        pushToast(
          'success',
          `Printed ${result.printedKeys.length} pending print(s). / باقی پرنٹ مکمل ہو گیا۔`,
        );
      }
      if (result.skippedKeys.length > 0) {
        pushToast(
          'error',
          `${result.skippedKeys.length} pending print order not found in Counter list. It is saved in the pending list, tell Admin. Other prints were not stopped. / کچھ باقی پرنٹ کا آرڈر نہیں ملا۔ وہ فہرست میں محفوظ ہے، ایڈمن کو بتائیں۔ باقی پرنٹ نہیں رکے۔`,
        );
      } else if (manual && result.printedKeys.length === 0 && result.remaining.length > 0) {
        pushToast(
          'error',
          'Printer still not printing. Print is saved as pending. Work is not stopped. / پرنٹر ابھی نہیں چل رہا۔ پرنٹ باقی محفوظ ہے۔ کام رکا نہیں ہے۔',
        );
      }
    } finally {
      printDrainingRef.current = false;
    }
  };

  // Auto koshish sirf har 5 minute, taake band printer par RawBT baar baar na khule.
  // Staff banner ke bare button se kabhi bhi print kar sakta hai.
  useEffect(() => {
    if (printPendingEntries.length === 0 || printMode === 'browser') return;
    const timer = window.setInterval(() => {
      if (Date.now() - lastAutoPrintDrainRef.current < 5 * 60_000) return;
      void checkRawBtAvailability().then((status) => {
        setRawbtStatus(status);
        if (!status.rawbtInstalled) return;
        lastAutoPrintDrainRef.current = Date.now();
        void drainPendingPrints(false);
      });
    }, 30_000);
    return () => window.clearInterval(timer);
    // drainPendingPrints har render naya banta hai, pending count hi trigger hai.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [printPendingEntries.length, printMode]);

  // Submit Counter Order (new Dine-In / append to busy Table / Takeaway / Delivery)
  const submitCounterOrder = async (
    slipType: 'kitchen' | 'bill',
    overrideTableId?: string,
    options?: {
      skipPrint?: boolean;
      discountPkr?: number;
      paymentMethodOverride?: DirectPayMethod;
      printBothKitchenAndBill?: boolean;
    },
  ): Promise<DirectSlipPreview | null> => {
    if (cart.length === 0) {
      pushToast('warning', 'Select at least one dish from the menu first.');
      return null;
    }
    if (submittingOrder) return null;

    const effectiveTableId = overrideTableId !== undefined ? overrideTableId : selectedTableId;
    const effectiveGuests = Math.max(1, Math.min(50, guestCount || 2));

    if (orderType === 'dine_in' && !effectiveTableId) {
      setTablePickMode('pick');
      setPosSheet('tables');
      pushToast('info', 'Select a table first to send this Dine-In order.');
      return null;
    }
    if (orderType === 'takeaway' && (!customerName.trim() || !customerPhone.trim())) {
      if (!posSheet) setPosSheet('order');
      pushToast('warning', 'Enter Customer Name and Phone for Takeaway.');
      return null;
    }
    if (
      orderType === 'delivery' &&
      (!customerName.trim() || !customerPhone.trim() || !deliveryAddress.trim())
    ) {
      if (!posSheet) setPosSheet('order');
      pushToast('warning', 'Enter Customer Name, Phone, and Delivery Address.');
      return null;
    }

    const targetTable =
      orderType === 'dine_in'
        ? sortedTables.find((t) => t.id === effectiveTableId) || null
        : null;
    const existingTableOrder = targetTable
      ? getTableActiveOrder(targetTable, effectiveOrders)
      : null;

    setSubmittingOrder(true);
    try {
      const nowIso = new Date().toISOString();
      const actor = user?.email || adminProfile?.email || 'counter';
      const activeServerName = (seatServerDraft || '').trim() || operatorName;
      const extraDiscount = Math.max(0, Math.round(Number(options?.discountPkr) || 0));

      // Case A: Adding items onto an already occupied table's active order
      if (targetTable && existingTableOrder) {
        const orderDocId = resolveOrderDocId(existingTableOrder);
        const addOnLines: OrderLineItem[] = cart.map((line, i) => ({
          ...line,
          lineId: `${line.lineId}_add_${Date.now()}_${i}`,
          isAddOn: true,
          addedAt: nowIso,
        }));
        let finalUpdatedItems = [...(existingTableOrder.items || []), ...addOnLines];
        let nextSubtotal = finalUpdatedItems.reduce((s, x) => s + Number(x.lineTotalPkr || 0), 0);
        const combinedDiscount = (existingTableOrder.discountPkr || 0) + extraDiscount;
        let nextTotal = Math.max(
          0,
          nextSubtotal -
            combinedDiscount +
            (existingTableOrder.taxPkr || 0) +
            (existingTableOrder.deliveryFeePkr || 0) +
            (existingTableOrder.extraChargesPkr || 0),
        );
        let nextSummary = computeOrderPaymentSummary({
          ...existingTableOrder,
          totalPkr: nextTotal,
        });
        let nextRevision = (existingTableOrder.orderRevision || 1) + 1;
        const addOnId = `addon_${Date.now()}`;
        const buildAddOnPatch = (base: OrderRecord) => {
          const mergedItems = [...(base.items || []), ...addOnLines];
          const sub = mergedItems.reduce((s, x) => s + Number(x.lineTotalPkr || 0), 0);
          const disc = (base.discountPkr || 0) + extraDiscount;
          const tot = Math.max(
            0,
            sub -
              disc +
              (base.taxPkr || 0) +
              (base.deliveryFeePkr || 0) +
              (base.extraChargesPkr || 0),
          );
          const pay = computeOrderPaymentSummary({...base, totalPkr: tot});
          const rev = (base.orderRevision || 1) + 1;
          const note = orderNote.trim()
            ? [base.notes, orderNote.trim()].filter(Boolean).join(' | ')
            : base.notes;
          return {mergedItems, sub, disc, tot, pay, rev, note};
        };

        const calc = buildAddOnPatch(existingTableOrder);
        finalUpdatedItems = calc.mergedItems;
        nextSubtotal = calc.sub;
        nextTotal = calc.tot;
        nextSummary = calc.pay;
        nextRevision = calc.rev;
        const updatedItems = finalUpdatedItems;

        const addOnOrderPatch: Partial<OrderRecord> & Record<string, unknown> = {
          items: calc.mergedItems,
          lastAddOnId: addOnId,
          lastAddOnItems: addOnLines,
          lastAddOnAt: nowIso,
          subtotalPkr: calc.sub,
          discountPkr: calc.disc,
          totalPkr: calc.tot,
          paidPkr: calc.pay.totalValidPaidPkr,
          remainingBalancePkr: calc.pay.remainingBalancePkr,
          paymentStatus: calc.pay.legacyPaymentStatus,
          paymentStateNormalized: calc.pay.paymentStatusNormalized,
          orderRevision: calc.rev,
          ...(calc.note ? {notes: calc.note} : {}),
          updatedBy: actor,
          updatedAt: nowIso,
        };

        // 0ms optimistic update on the table's running order
        setOptimisticOrderPatches((prev) => ({
          ...prev,
          [orderDocId]: {...(prev[orderDocId] || {}), ...addOnOrderPatch},
        }));

        const printOrder: OrderRecord = {
          ...existingTableOrder,
          id: orderDocId,
          firestoreDocId: orderDocId,
          items: updatedItems,
          lastAddOnId: addOnId,
          lastAddOnItems: addOnLines,
          subtotalPkr: nextSubtotal,
          discountPkr: calc.disc,
          totalPkr: nextTotal,
          paidPkr: nextSummary.totalValidPaidPkr,
          remainingBalancePkr: nextSummary.remainingBalancePkr,
          orderRevision: nextRevision,
          notes:
            slipType === 'kitchen'
              ? orderNote.trim()
                ? `${orderNote.trim()} (ADD-ON — FULL ORDER)`
                : `ADD-ON — FULL ORDER Table ${targetTable.number}`
              : calc.note || existingTableOrder.notes,
          updatedAt: nowIso,
        };

        const preview: DirectSlipPreview = {
          title: options?.printBothKitchenAndBill
            ? 'Kitchen + Customer Slip'
            : 'Added to Table · Kitchen KOT',
          orderNumber: existingTableOrder.orderNumber,
          orderTypeLabel: 'Dine-In',
          tableLabel: `Table ${targetTable.number}`,
          paymentMethod: options?.paymentMethodOverride || existingTableOrder.paymentMethod || 'Cash',
          lines: addOnLines.map((l) => ({qty: l.quantity, name: l.name, totalPkr: l.lineTotalPkr})),
          note: orderNote.trim() || undefined,
          discountPkr: calc.disc,
          totalPkr: nextTotal,
        };

        const addedQty = addOnLines.reduce((sum, x) => sum + Number(x.quantity || 1), 0);
        setCart([]);
        setOrderNote('');
        setAddOnTableId(null);
        setViewOrderModalOpen(false);
        if (posSheet !== 'direct' && posSheet !== 'table_bill') {
          setPosSheet(null);
        }
        setTablesModalOpen(false);
        pushToast(
          'success',
          `Added ${addedQty} item(s) to Table T${targetTable.number} (#${existingTableOrder.orderNumber}) · New Bill ${formatPkr(nextTotal)}.`,
        );

        const addOnSyncPromise = Promise.allSettled([
          safeUpdateDoc('orders', orderDocId, addOnOrderPatch),
          safeUpdateDoc('tables', targetTable.id, {
            status: 'occupied',
            guestCount: effectiveGuests || targetTable.guestCount || 2,
            activeOrderId: orderDocId,
            serverName: activeServerName,
            updatedAt: nowIso,
          }),
          safeSetDoc(`orders/${orderDocId}/events`, `evt_add_${Date.now()}`, {
            action: 'counter_table_addon',
            note: `Added ${addOnLines.map((x) => `${x.quantity}x ${x.name}`).join(', ')} to Table ${targetTable.number}`,
            actorEmail: actor,
            createdAt: nowIso,
          }),
        ]);
        if (slipType === 'bill') {
          // Revised bill ka claim server ke taza order par ho, purana bill
          // na nikle. Sync fail/offline ho to claim fail par bill pending
          // snapshot ke saath mehfooz rahega, POS ruke ga nahi.
          void addOnSyncPromise.then(() => printBillViaClaim(printOrder));
        } else if (!options?.skipPrint) {
          void triggerSlipPrint(printOrder, slipType, false);
        }
        return preview;
      }

      // Case B: Brand new order (Dine-In, Takeaway, or Delivery)
      const orderId = generateIdempotentOrderId('ctr');
      const orderNumber = `DS-${Date.now().toString().slice(-4)}-${orderId.slice(-3).toUpperCase()}`;
      const netOrderTotal = Math.max(0, cartTotal - extraDiscount);
      const overrideMethod = options?.paymentMethodOverride;
      const isPaidNow =
        orderType !== 'dine_in' &&
        (posPayStatus === 'paid' || overrideMethod === 'Online' || overrideMethod === 'Card');
      const resolvedPayMethod =
        overrideMethod === 'Online'
          ? 'Online Paid'
          : overrideMethod === 'Card'
            ? 'Card'
            : isPaidNow
              ? 'Online Paid'
              : 'Cash';
      const initialPaidPkr = isPaidNow ? netOrderTotal : 0;
      const initialLedger =
        initialPaidPkr > 0
          ? [
              buildPaymentLedgerEntry({
                orderId,
                method: resolvedPayMethod === 'Card' ? 'Bank Transfer' : 'Online Paid',
                amountPkr: initialPaidPkr,
                receivedBy: actor,
                deviceId: getOrCreateDeviceId(),
                note: `Marked ${resolvedPayMethod} at Counter POS`,
                createdAt: nowIso,
              }),
            ]
          : [];
      const paySummary = computeOrderPaymentSummary({
        totalPkr: netOrderTotal,
        paidPkr: initialPaidPkr,
        paymentMethod: resolvedPayMethod,
        paymentStatus: isPaidNow ? 'paid' : 'unpaid',
        paymentLedger: initialLedger,
      });

      const initialStage = resolveCounterInitialOrderStage(orderType);

      const newOrder: OrderRecord = {
        id: orderId,
        firestoreDocId: orderId,
        orderNumber,
        channel: 'counter_app',
        orderSource: targetTable || orderType === 'dine_in' ? 'DINE_IN' : 'WALK_IN',
        operationalMode: 'LOCAL_HUMAN',
        orderType,
        status: initialStage.status,
        operationalState: initialStage.operationalState,
        paymentState: isPaidNow
          ? 'ONLINE_PAID_VERIFIED'
          : orderType === 'delivery'
            ? 'COD_PENDING_COLLECTION'
            : 'UNPAID',
        orderRevision: 1,
        tableId: targetTable ? targetTable.id : undefined,
        tableLabel: targetTable ? `Table ${targetTable.number}` : undefined,
        guestCount: targetTable ? effectiveGuests : undefined,
        serverName: activeServerName,
        customerName:
          customerName.trim() ||
          (orderType === 'dine_in'
            ? `Table ${targetTable?.number || ''}`.trim() || 'Dine-In Guest'
            : 'Walk-In Customer'),
        customerPhone: customerPhone.trim() || undefined,
        deliveryAddress: orderType === 'delivery' ? deliveryAddress.trim() : undefined,
        notes: orderNote.trim() || undefined,
        items: cart,
        subtotalPkr: cartSubtotal,
        discountPkr: extraDiscount,
        taxPkr: 0,
        deliveryFeePkr,
        extraChargesPkr: 0,
        totalPkr: netOrderTotal,
        paidPkr: paySummary.totalValidPaidPkr,
        remainingBalancePkr: paySummary.remainingBalancePkr,
        paymentMethod: resolvedPayMethod,
        paymentStatus: paySummary.legacyPaymentStatus,
        paymentStateNormalized: paySummary.paymentStatusNormalized,
        paymentLedger: initialLedger,
        paymentVerificationStatus: isPaidNow ? 'verified' : 'not_required',
        codExpectedPkr: orderType === 'delivery' && !isPaidNow ? paySummary.remainingBalancePkr : 0,
        offlinePriceSnapshot: !isOnline,
        syncStatus: isOnline ? 'syncing' : 'waiting_for_internet',
        createdByUid: user?.uid,
        createdByRole: 'counter',
        createdDeviceId: getOrCreateDeviceId(),
        acceptedAt: nowIso,
        acceptedBy: actor,
        updatedBy: actor,
        preparationStartedAt: nowIso,
        ...(initialStage.status === 'ready' ? {readyAt: nowIso} : {}),
        preparationTargetMinutes: settings.prepTargetMinutes || 20,
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      // Instant 0ms local insertion — Takeaway/Delivery land directly in Ready!
      setOptimisticNewOrders((prev) => [newOrder, ...prev.slice(0, 40)]);
      if (initialStage.status === 'ready') {
        setOrdersStageTab('ready');
      }
      if (targetTable) {
        patchLocalTables([
          {
            tableId: targetTable.id,
            patch: {
              status: 'occupied',
              guestCount: effectiveGuests,
              activeOrderId: orderId,
              occupiedSince: nowIso,
              serverName: activeServerName,
              updatedAt: nowIso,
            },
          },
        ]);
      }

      void recordSyncHistoryEntry({
        eventId: orderId,
        localRecordId: orderId,
        orderNumber,
        portal: 'counter',
        operationType: targetTable ? 'table_open' : 'create_order',
        source: 'counter',
        tableLabel: targetTable ? `Table ${targetTable.number}` : undefined,
        deviceId: getOrCreateDeviceId(),
        syncStatus: isOnline ? 'syncing' : 'waiting_for_internet',
        printStatus: 'not_printed',
        bumpSyncStatus: 'none',
        retryCount: 0,
        createdAt: nowIso,
      });

      // Non-blocking save: instantaneous locally, sync_history updates to synced_to_admin ONLY after server confirms
      void safeSetDoc('orders', orderId, newOrder as unknown as Record<string, unknown>, {
        awaitCloud: false,
      }).catch(() => {
        void patchSyncHistoryEntry(orderId, {syncStatus: 'waiting_for_internet'});
      });

      if (targetTable) {
        void safeUpdateDoc('tables', targetTable.id, {
          status: 'occupied',
          guestCount: effectiveGuests,
          activeOrderId: orderId,
          occupiedSince: nowIso,
          serverName: activeServerName,
          updatedAt: nowIso,
        });
      }

      void safeSetDoc(`orders/${orderId}/events`, `evt_create_${Date.now()}`, {
        action: 'counter_order_created',
        toStatus: initialStage.status,
        note: `Created at Counter POS (${orderType}, ${paySummary.legacyPaymentStatus}${initialStage.status === 'ready' ? ', direct to READY' : ''}${!isOnline ? ', offline queued' : ''})`,
        actorEmail: actor,
        createdAt: nowIso,
      });

      if (slipType === 'bill') {
        // Bill hamesha backend claim se. Naya order server tak pohanchne ko
        // zara waqt do, phir claim; na mile to bill pending snapshot ke
        // saath mehfooz, order aur POS kaam ruka nahi.
        void new Promise((resolve) => window.setTimeout(resolve, 900))
          .then(() => printBillViaClaim(newOrder))
          .then((billResult) => {
            void patchSyncHistoryEntry(orderId, {
              printStatus:
                billResult.status === 'printed'
                  ? 'printed_locally'
                  : billResult.status === 'sent'
                    ? 'printing'
                    : 'print_failed',
              ...(billResult.status === 'failed'
                ? {failureReason: 'Bill claim/print nahi hua, baqi list mein hai'}
                : {}),
            });
          });
      } else {
        void triggerSlipPrint(newOrder, slipType, false).then((printedOk) => {
          const honest = lastHonestPrintResultRef.current.get(orderId);
          void patchSyncHistoryEntry(orderId, {
            printStatus:
              printedOk && honest === 'printed'
                ? 'printed_locally'
                : printedOk
                  ? 'printing'
                  : 'print_failed',
            ...(printedOk ? {} : {failureReason: 'Printer se print nahi nikla, baqi list mein hai'}),
          });
        });
      }

      setCart([]);
      setOrderNote('');
      setPosPayStatus('unpaid');
      setViewOrderModalOpen(false);
      if (posSheet === 'table_bill' && targetTable) {
        setPosSheet('table_bill');
      } else if (posSheet !== 'direct') {
        setPosSheet(null);
      }
      setTablesModalOpen(false);
      if (orderType !== 'dine_in') {
        setCustomerName('');
        setCustomerPhone('');
        setDeliveryAddress('');
      }
      pushToast(
        'success',
        targetTable
          ? `Order #${orderNumber} saved on Table T${targetTable.number} (${slipType === 'kitchen' ? 'Kitchen Parchi' : 'Bill'}).`
          : `Local POS Order #${orderNumber} saved & sent to printer!`,
      );
      return {
        title: slipType === 'kitchen' ? 'Kitchen KOT' : 'Customer Bill',
        orderNumber,
        orderTypeLabel: targetTable ? 'Dine-In' : orderType === 'delivery' ? 'Delivery' : 'Takeaway',
        tableLabel: targetTable ? `Table ${targetTable.number}` : undefined,
        paymentMethod: resolvedPayMethod,
        lines: (newOrder.items || []).map((l) => ({qty: l.quantity, name: l.name, totalPkr: l.lineTotalPkr})),
        note: orderNote.trim() || undefined,
        discountPkr: extraDiscount,
        totalPkr: netOrderTotal,
      };
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Could not save order.');
      return null;
    } finally {
      setSubmittingOrder(false);
    }
  };

  const handleAddCustomLineItem = (name: string, amountPkr: number) => {
    const cleanPrice = Math.max(1, Math.round(amountPkr));
    const customId = `custom_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`;
    setCart((prev) => [
      ...prev,
      {
        lineId: customId,
        itemId: customId,
        name,
        unitPricePkr: cleanPrice,
        quantity: 1,
        lineTotalPkr: cleanPrice,
        source: 'pos',
        addedAt: new Date().toISOString(),
      },
    ]);
    pushToast('success', `Added custom item "${name}" (${formatPkr(cleanPrice)}).`);
  };

  const handleCycleNextTable = () => {
    if (sortedTables.length === 0) {
      setTablePickMode('pick');
      setPosSheet('tables');
      return;
    }
    setOrderType('dine_in');
    const curIdx = sortedTables.findIndex((t) => t.id === selectedTableId);
    const nextTbl = sortedTables[(curIdx + 1) % sortedTables.length];
    setSelectedTableId(nextTbl.id);
    const existing = getTableActiveOrder(nextTbl, effectiveOrders);
    if (existing) {
      setAddOnTableId(nextTbl.id);
      setGuestCount(nextTbl.guestCount || existing.guestCount || 2);
    } else {
      setAddOnTableId(null);
      setGuestCount(Math.min(nextTbl.seats || 4, Math.max(1, guestCount || 2)));
    }
  };

  const handlePickFloorTable = async (
    targetTbl: DiningTable,
    targetExistingOrder: OrderRecord | null,
  ) => {
    const isTargetBusy = targetTbl.status === 'occupied' || Boolean(targetExistingOrder);

    // 1. Standard Table Pick: Occupied tables open Dedicated Table Bill (View Order, Print, Add Item, Free)
    if (tablePickMode === 'pick') {
      setOrderType('dine_in');
      setSelectedTableId(targetTbl.id);
      if (isTargetBusy) {
        setAddOnTableId(targetExistingOrder ? targetTbl.id : null);
        setGuestCount(targetTbl.guestCount || targetExistingOrder?.guestCount || 2);
        setSeatServerDraft(targetTbl.serverName || targetExistingOrder?.serverName || operatorName);
        setPosSheet('table_bill');
      } else {
        setAddOnTableId(null);
        setGuestCount(Math.min(targetTbl.seats || 4, Math.max(1, guestCount || 2)));
        setSeatServerDraft(targetTbl.serverName || operatorName);
        setPosSheet('seat');
      }
      return;
    }

    // Move or Merge requires a currently occupied source table
    if (!selectedTableObj || !selectedTableActiveOrder) {
      setTablePickMode('pick');
      return;
    }
    if (targetTbl.id === selectedTableObj.id) {
      pushToast('warning', 'Yeh mojooda table hai — doosri table chunein.');
      return;
    }

    const nowIso = new Date().toISOString();
    const actor = user?.email || adminProfile?.email || 'counter';
    const srcOrderDocId = resolveOrderDocId(selectedTableActiveOrder);

    // 2. Move Occupied Table to a Free Table
    if (tablePickMode === 'move') {
      if (isTargetBusy) {
        pushToast('warning', 'Table occupied hai — move karne ke liye green free table chunein.');
        return;
      }
      const movedGuests =
        selectedTableObj.guestCount || selectedTableActiveOrder.guestCount || 2;
      setOptimisticOrderPatches((prev) => ({
        ...prev,
        [srcOrderDocId]: {
          ...(prev[srcOrderDocId] || {}),
          tableId: targetTbl.id,
          tableLabel: targetTbl.label || `Table ${targetTbl.number}`,
          updatedAt: nowIso,
        },
      }));
      patchLocalTables([
        {
          tableId: targetTbl.id,
          patch: {
            status: 'occupied',
            activeOrderId: srcOrderDocId,
            guestCount: movedGuests,
            occupiedSince: selectedTableObj.occupiedSince || nowIso,
            serverName: selectedTableObj.serverName || operatorName,
            updatedAt: nowIso,
          },
        },
        {
          tableId: selectedTableObj.id,
          patch: {
            status: 'free',
            activeOrderId: '',
            guestCount: 0,
            occupiedSince: '',
            serverName: '',
            updatedAt: nowIso,
          },
        },
      ]);
      setSelectedTableId(targetTbl.id);
      setAddOnTableId(targetTbl.id);
      setTablePickMode('pick');
      setPosSheet(null);
      pushToast(
        'success',
        `Moved #${selectedTableActiveOrder.orderNumber} from T${selectedTableObj.number} → T${targetTbl.number}.`,
      );

      void Promise.allSettled([
        safeUpdateDoc('orders', srcOrderDocId, {
          tableId: targetTbl.id,
          tableLabel: targetTbl.label || `Table ${targetTbl.number}`,
          updatedBy: actor,
          updatedAt: nowIso,
        }),
        safeUpdateDoc('tables', targetTbl.id, {
          status: 'occupied',
          activeOrderId: srcOrderDocId,
          guestCount: movedGuests,
          occupiedSince: selectedTableObj.occupiedSince || nowIso,
          serverName: selectedTableObj.serverName || operatorName,
          updatedAt: nowIso,
        }),
        safeUpdateDoc('tables', selectedTableObj.id, {
          status: 'free',
          activeOrderId: '',
          guestCount: 0,
          occupiedSince: '',
          serverName: '',
          updatedAt: nowIso,
        }),
      ]);
      return;
    }

    // 3. Merge Current Occupied Table into Another Occupied Table
    if (!isTargetBusy || !targetExistingOrder) {
      pushToast('warning', 'Merge karne ke liye red occupied table chunein.');
      return;
    }
    const destOrderDocId = resolveOrderDocId(targetExistingOrder);
    const mergedItems: OrderLineItem[] = [
      ...(targetExistingOrder.items || []),
      ...(selectedTableActiveOrder.items || []).map((li, idx) => ({
        ...li,
        lineId: `${li.lineId}_mrg_${Date.now()}_${idx}`,
        isAddOn: true,
        addedAt: nowIso,
      })),
    ];
    const mergedSubtotal = mergedItems.reduce((s, x) => s + Number(x.lineTotalPkr || 0), 0);
    const mergedDiscount =
      (targetExistingOrder.discountPkr || 0) + (selectedTableActiveOrder.discountPkr || 0);
    const mergedTotal = Math.max(
      0,
      mergedSubtotal -
        mergedDiscount +
        (targetExistingOrder.taxPkr || 0) +
        (targetExistingOrder.extraChargesPkr || 0),
    );
    const mergedPay = computeOrderPaymentSummary({
      ...targetExistingOrder,
      totalPkr: mergedTotal,
    });
    const mergedRev = (targetExistingOrder.orderRevision || 1) + 1;
    const combinedGuests =
      (targetTbl.guestCount || targetExistingOrder.guestCount || 2) +
      (selectedTableObj.guestCount || selectedTableActiveOrder.guestCount || 0);

    setOptimisticOrderPatches((prev) => ({
      ...prev,
      [destOrderDocId]: {
        ...(prev[destOrderDocId] || {}),
        items: mergedItems,
        subtotalPkr: mergedSubtotal,
        discountPkr: mergedDiscount,
        totalPkr: mergedTotal,
        paidPkr: mergedPay.totalValidPaidPkr,
        remainingBalancePkr: mergedPay.remainingBalancePkr,
        orderRevision: mergedRev,
        guestCount: combinedGuests,
        updatedAt: nowIso,
      },
      [srcOrderDocId]: {
        ...(prev[srcOrderDocId] || {}),
        status: 'cancelled',
        operationalState: 'CANCELLED',
        updatedAt: nowIso,
      },
    }));
    patchLocalTables([
      {
        tableId: targetTbl.id,
        patch: {
          status: 'occupied',
          activeOrderId: destOrderDocId,
          guestCount: combinedGuests,
          updatedAt: nowIso,
        },
      },
      {
        tableId: selectedTableObj.id,
        patch: {
          status: 'free',
          activeOrderId: '',
          guestCount: 0,
          occupiedSince: '',
          serverName: '',
          updatedAt: nowIso,
        },
      },
    ]);
    setSelectedTableId(targetTbl.id);
    setAddOnTableId(targetTbl.id);
    setGuestCount(combinedGuests);
    setTablePickMode('pick');
    setPosSheet(null);
    pushToast(
      'success',
      `Merged T${selectedTableObj.number} into T${targetTbl.number} (#${targetExistingOrder.orderNumber}) · ${formatPkr(mergedTotal)}.`,
    );

    void Promise.allSettled([
      safeUpdateDoc('orders', destOrderDocId, {
        items: mergedItems,
        subtotalPkr: mergedSubtotal,
        discountPkr: mergedDiscount,
        totalPkr: mergedTotal,
        paidPkr: mergedPay.totalValidPaidPkr,
        remainingBalancePkr: mergedPay.remainingBalancePkr,
        orderRevision: mergedRev,
        guestCount: combinedGuests,
        updatedBy: actor,
        updatedAt: nowIso,
      }),
      safeUpdateDoc('orders', srcOrderDocId, {
        status: 'cancelled',
        operationalState: 'CANCELLED',
        rejectedReason: `Merged into Table ${targetTbl.number} (#${targetExistingOrder.orderNumber})`,
        updatedBy: actor,
        updatedAt: nowIso,
      }),
      safeUpdateDoc('tables', targetTbl.id, {
        status: 'occupied',
        activeOrderId: destOrderDocId,
        guestCount: combinedGuests,
        updatedAt: nowIso,
      }),
      safeUpdateDoc('tables', selectedTableObj.id, {
        status: 'free',
        activeOrderId: '',
        guestCount: 0,
        occupiedSince: '',
        serverName: '',
        updatedAt: nowIso,
      }),
    ]);
  };

  const handleConfirmOpenSeatTab = () => {
    if (!selectedTableObj) {
      setPosSheet('tables');
      return;
    }
    setOrderType('dine_in');
    if (seatServerDraft.trim() && seatServerDraft.trim() !== operatorName) {
      setOperatorName(seatServerDraft.trim());
    }
    if (cart.length > 0) {
      setPosSheet('order');
    } else {
      setPosSheet(null);
      pushToast(
        'success',
        `Table ${selectedTableObj.number} ready (${guestCount} guests) — tap dishes to add.`,
      );
    }
  };

  const handleSettleTableUnified = async (
    tbl: DiningTable,
    ord: OrderRecord,
    method: SettlePayMethod,
    discountPkr: number,
  ) => {
    const cleanDiscount = Math.max(0, Math.round(Number(discountPkr) || 0));
    const effectiveTotal = Math.max(
      0,
      (ord.subtotalPkr || 0) -
        cleanDiscount +
        (ord.taxPkr || 0) +
        (ord.deliveryFeePkr || 0) +
        (ord.extraChargesPkr || 0),
    );
    const effectiveOrder: OrderRecord = {
      ...ord,
      discountPkr: cleanDiscount,
      totalPkr: effectiveTotal,
    };
    const paySummary = computeOrderPaymentSummary(effectiveOrder);
    const due = Math.max(0, paySummary.remainingBalancePkr);
    const nowIso = new Date().toISOString();
    const prevSnapshot = {
      status: tbl.status,
      guestCount: tbl.guestCount,
      activeOrderId: tbl.activeOrderId,
      occupiedSince: tbl.occupiedSince,
      serverName: tbl.serverName,
      updatedAt: tbl.updatedAt,
    };
    const clearedPatch = {
      status: 'free' as const,
      guestCount: 0,
      activeOrderId: '',
      occupiedSince: '',
      serverName: '',
      updatedAt: nowIso,
    };

    const orderDocId = resolveOrderDocId(effectiveOrder);
    const donePatch = buildOptimisticStagePatch('COMPLETED', nowIso);
    setOptimisticOrderPatches((prev) => ({
      ...prev,
      [orderDocId]: {
        ...(prev[orderDocId] || {}),
        ...donePatch,
        paymentStatus: 'paid',
        paidPkr: Math.round(effectiveTotal),
      },
    }));
    patchLocalTables([{tableId: tbl.id, patch: clearedPatch}]);
    if (selectedTableId === tbl.id) {
      setSelectedTableId('');
      setAddOnTableId(null);
    }
    pushToast('success', `${tbl.label || `Table T${tbl.number}`} paid (${method}) & cleared!`);

    const res = await collectOrderPayment({
      order: effectiveOrder,
      payments: due > 0 ? [{method, amountPkr: due}] : [],
      note: `Settled at Counter POS (${method})`,
      completeOrderAfter: true,
      tableId: tbl.id,
      discountPkr: cleanDiscount,
    });
    if (!res.ok) {
      const lowerMsg = String(res.message || '').toLowerCase();
      if (
        lowerMsg.includes('no longer exists') ||
        lowerMsg.includes('no document to update') ||
        lowerMsg.includes('not-found')
      ) {
        await safeUpdateDoc('tables', tbl.id, clearedPatch).catch(() => {});
        pushToast('info', `${tbl.label || `Table T${tbl.number}`} cleared — linked order was already closed.`);
        return;
      }
      patchLocalTables([{tableId: tbl.id, patch: prevSnapshot}]);
      throw new Error(res.message || 'Could not settle table bill.');
    }
    await safeUpdateDoc('tables', tbl.id, clearedPatch).catch(() => {});
    if (res.offlineQueued) {
      pushToast('info', `${tbl.label || `Table T${tbl.number}`} saved offline — will sync automatically.`);
    }
  };

  const handleMarkTableServedUnified = async (tbl: DiningTable, ord: OrderRecord) => {
    const nowIso = new Date().toISOString();
    const orderDocId = resolveOrderDocId(ord);
    const actorName = user?.email || operatorName;
    const {orderPatch, trackingPatch} = buildMarkServedPatches(
      ord,
      orderDocId,
      actorName,
      nowIso,
    );
    setOptimisticOrderPatches((prev) => ({
      ...prev,
      [orderDocId]: {...(prev[orderDocId] || {}), ...orderPatch},
    }));
    await safeUpdateDoc('orders', orderDocId, orderPatch);
    await safeSetDoc('publicOrderTracking', orderDocId, trackingPatch).catch(() => {});
    await safeSetDoc(`orders/${orderDocId}/events`, `evt_served_${Date.now()}`, {
      action: 'counter_marked_served',
      note: `${tbl.label || `Table T${tbl.number}`} marked Served by ${actorName}`,
      actorEmail: (user?.email || adminProfile?.email || '').toLowerCase(),
      createdAt: nowIso,
    }).catch(() => {});
    pushToast('success', `Marked ${tbl.label || `Table T${tbl.number}`} as served.`);
  };

  const handleAddItemsToTableFromSheet = (tbl: DiningTable, ord: OrderRecord | null) => {
    setOrderType('dine_in');
    setSelectedTableId(tbl.id);
    setAddOnTableId(ord ? tbl.id : null);
    setGuestCount(tbl.guestCount || ord?.guestCount || tbl.seats || 2);
    setPosSheet(null);
    setTablesModalOpen(false);
    setTableDetailId(null);
    pushToast(
      'info',
      ord
        ? `Tap dishes to add to Table ${tbl.number} (#${ord.orderNumber}).`
        : `Tap dishes to start order on Table ${tbl.number}.`,
    );
  };

  const handleFreeOrphanTableUnified = async (tbl: DiningTable) => {
    const nowIso = new Date().toISOString();
    const actor = user?.email || adminProfile?.email || 'counter';
    const clearedPatch = {
      status: 'free' as const,
      activeOrderId: '',
      guestCount: 0,
      occupiedSince: '',
      serverName: '',
      updatedBy: actor,
      updatedAt: nowIso,
    };
    patchLocalTables([{tableId: tbl.id, patch: clearedPatch}]);
    if (selectedTableId === tbl.id) {
      setSelectedTableId('');
      setAddOnTableId(null);
    }
    await safeUpdateDoc('tables', tbl.id, clearedPatch).catch(() => {});
    pushToast('success', `Table ${tbl.number} is now Free (Green).`);
  };

  // Bump Table handler
  const handleConfirmBump = async () => {
    if (!bumpTarget || bumpingSubmitting) return;
    const trimmed = bumpNotes.trim();
    if (!trimmed) {
      pushToast('warning', 'Please enter or pick a bump reason.');
      return;
    }
    setBumpingSubmitting(true);
    try {
      await bumpOrderIncomplete(bumpTarget.order, bumpReason, trimmed);
      if (bumpTarget.order.tableId && selectedTableId === bumpTarget.order.tableId) {
        setSelectedTableId('');
      }
      setBumpTarget(null);
      setBumpNotes('');
      setTableDetailId(null);
      pushToast('success', `${bumpTarget.tableLabel} bumped & logged to Admin.`);
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Failed to bump table.');
    } finally {
      setBumpingSubmitting(false);
    }
  };

  // Pipeline stage actions (INSTANT 0ms optimistic move — zero "Updating..." freeze)
  const handlePipelineTransition = (
    order: OrderRecord,
    targetStage: 'CONFIRMED' | 'PREPARING' | 'READY' | 'DISPATCHED' | 'COMPLETED',
    autoPrintKot = false,
  ) => {
    const docId = resolveOrderDocId(order);
    const nowIso = new Date().toISOString();
    const optimisticPatch = buildOptimisticStagePatch(targetStage, nowIso);
    const prevPatch = optimisticOrderPatches[docId];

    // 1. Move immediately in UI (0ms)
    setOptimisticOrderPatches((prev) => ({
      ...prev,
      [docId]: {...(prev[docId] || {}), ...optimisticPatch},
    }));

    if (targetStage === 'PREPARING') {
      scrollToStagePane('preparing');
    } else if (targetStage === 'READY') {
      scrollToStagePane('ready');
    } else if (targetStage === 'DISPATCHED') {
      scrollToStagePane('on_way');
    }

    if (autoPrintKot) {
      const committedOrder: OrderRecord = {
        ...order,
        ...optimisticPatch,
        id: docId,
        firestoreDocId: docId,
      };
      void triggerSlipPrint(committedOrder, 'kitchen', false).catch((printErr) => {
        pushToast(
          'error',
          `Order #${order.orderNumber} accepted, but kitchen print failed: ${
            printErr instanceof Error ? printErr.message : 'check RawBT printer connection.'
          }`,
        );
      });
    }

    // 2. Sync to Firestore/Admin in the background without blocking the screen
    void transitionOrderStage(order, targetStage)
      .then((res) => {
        if (!res.ok && res.message) {
          const lowerMsg = res.message.toLowerCase();
          const isAuthError =
            lowerMsg.includes('permission denied') ||
            lowerMsg.includes('forbidden') ||
            lowerMsg.includes('unauthorized');
          setOptimisticOrderPatches((prev) => {
            const next = {...prev};
            if (prevPatch) next[docId] = prevPatch;
            else delete next[docId];
            return next;
          });
          pushToast(
            isAuthError ? 'error' : res.notFound || res.alreadyHandled ? 'warning' : 'error',
            res.message,
          );
        }
      })
      .catch((err) => {
        setOptimisticOrderPatches((prev) => {
          const next = {...prev};
          if (prevPatch) next[docId] = prevPatch;
          else delete next[docId];
          return next;
        });
        pushToast('error', err instanceof Error ? err.message : 'Order sync queued.');
      });
  };

  const handleMarkOrderDelivered = (order: OrderRecord) => {
    const docId = resolveOrderDocId(order);
    const curStatus = String(order.status || '').toLowerCase();
    if (order.orderType === 'delivery' && !order.riderId && curStatus !== 'dispatched' && curStatus !== 'delivered') {
      pushToast(
        'warning',
        `Assign a rider to #${order.orderNumber} before marking it delivered.`,
      );
      return;
    }
    if (order.orderType === 'delivery' && ['new', 'pending', 'accepted', 'preparing', 'ready'].includes(curStatus)) {
      pushToast(
        'warning',
        `Order #${order.orderNumber} must be dispatched with rider before marking delivered.`,
      );
      return;
    }
    const isPaid = order.paymentStatus === 'paid';
    const nowIso = new Date().toISOString();
    const actor = user?.email || adminProfile?.email || 'counter';
    const deliveredPatch: Partial<OrderRecord> & Record<string, unknown> = {
      status: isPaid ? 'completed' : 'delivered',
      operationalState: isPaid ? 'COMPLETED' : 'DELIVERED_PENDING_HANDOVER',
      deliveredAt: order.deliveredAt || nowIso,
      ...(isPaid
        ? {completedAt: order.completedAt || nowIso, completedBy: actor}
        : {codCollectionStatus: 'collected_by_rider'}),
      updatedBy: actor,
      updatedAt: nowIso,
    };

    // Instant 0ms optimistic update
    setOptimisticOrderPatches((prev) => ({
      ...prev,
      [docId]: {...(prev[docId] || {}), ...deliveredPatch},
    }));
    pushToast(
      'success',
      isPaid
        ? `Order #${order.orderNumber} delivered & completed!`
        : `Order #${order.orderNumber} moved to COD Collect.`,
    );

    void Promise.allSettled([
      safeUpdateDoc('orders', docId, deliveredPatch),
      safeSetDoc('publicOrderTracking', docId, {
        id: docId,
        orderNumber: order.orderNumber,
        orderType: order.orderType,
        status: isPaid ? 'completed' : 'delivered',
        paymentMethod: order.paymentMethod || 'Cash on Delivery',
        paymentStatus: order.paymentStatus || 'unpaid',
        totalPkr: order.totalPkr,
        ...(isPaid ? {completedAt: order.completedAt || nowIso} : {}),
        updatedAt: nowIso,
      }),
    ]);
  };

  // ============================================================================
  // COUNTER BACKEND ONLINE AUTOMATION SYNC + HARDWARE PRINT BRIDGE
  // Backend server/onlineAutomationEngine.ts is the single source of truth for
  // ONLINE_AUTOMATED orders. Counter only executes queued hardware prints (RawBT/USB/LAN)
  // and issues manual overrides. Local POS / walk-in / waiter orders stay 100% manual.
  // ============================================================================
  const [autopilotConfig, setAutopilotConfig] = useState<OnlineAutopilotConfig>(() =>
    loadOnlineAutopilotConfig(),
  );
  const [autopilotLogs, setAutopilotLogs] = useState<
    Array<{id: string; text: string; time: string}>
  >([]);
  const [backendAutomationSettings, setBackendAutomationSettings] =
    useState<AutomationSettingsConfig | null>(null);
  const [countdownNowMs, setCountdownNowMs] = useState<number>(() => Date.now());
  const lastHonestPrintResultRef = useRef<Map<string, 'printed' | 'sent_to_rawbt' | 'failed'>>(new Map());
  const processedBackendPrintJobIdsRef = useRef<Set<string>>(new Set());
  const autopilotRunningRef = useRef(false);

  useEffect(() => {
    const id = window.setInterval(() => {
      if (document.visibilityState === 'hidden') return;
      setCountdownNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  const pushAutopilotLog = useCallback((text: string) => {
    const time = new Date().toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'});
    setAutopilotLogs((prev) =>
      [
        {id: `ap_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`, text, time},
        ...prev,
      ].slice(0, 30),
    );
  }, []);

  const callCounterAutomationOverride = useCallback(
    async (
      orderId: string,
      action:
        | 'accept_manual'
        | 'toggle_hold'
        | 'mark_ready_early'
        | 'extend_prep'
        | 'mark_delayed'
        | 'retry_print'
        | 'retry_rider'
        | 'resolve_exception'
        | 'report_print_result',
      extra: Record<string, unknown> = {},
    ) => {
      try {
        const token = auth.currentUser ? await auth.currentUser.getIdToken().catch(() => null) : null;
        if (!token) {
          pushToast('warning', 'Sign in with staff account to send backend override.');
          return;
        }
        const resp = await fetch(
          apiUrl(`/api/automation/orders/${encodeURIComponent(orderId)}/override`),
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({action, ...extra}),
          },
        );
        const data = (await resp.json().catch(() => ({}))) as {ok?: boolean; error?: string};
        if (!resp.ok || !data.ok) {
          throw new Error(data.error || 'Override request failed');
        }
        if (action !== 'report_print_result') {
          pushToast('success', `Override applied (${action.replace(/_/g, ' ')}).`);
        }
      } catch (err) {
        if (action !== 'report_print_result') {
          pushToast('error', err instanceof Error ? err.message : 'Override failed.');
        }
      }
    },
    [pushToast],
  );

  const handleUpdateAutopilotConfig = useCallback(
    (next: OnlineAutopilotConfig) => {
      const saved = saveOnlineAutopilotConfig(next);
      setAutopilotConfig(saved);
      pushAutopilotLog(
        saved.enabled
          ? 'Counter Hardware Print Bridge ACTIVE (Backend Online AI governs workflow)'
          : 'Counter Print Bridge paused locally (Backend Online AI unaffected)',
      );
    },
    [pushAutopilotLog],
  );

  const runOnlineAutopilotTick = useCallback(
    async (forceServerRun = false) => {
      if (!isCounterAuthorized || autopilotRunningRef.current) return;
      autopilotRunningRef.current = true;
      try {
        const token = auth.currentUser ? await auth.currentUser.getIdToken().catch(() => null) : null;

        // 1. Trigger/Read Backend Automation State (Single Source of Truth)
        if (token) {
          try {
            const endpoint = forceServerRun ? '/api/automation/run-now' : '/api/automation/state';
            const resp = await fetch(apiUrl(endpoint), {
              method: forceServerRun ? 'POST' : 'GET',
              headers: {Authorization: `Bearer ${token}`},
            });
            const data = (await resp.json().catch(() => ({}))) as {
              ok?: boolean;
              settings?: AutomationSettingsConfig;
              recentLogs?: Array<{id?: string; message?: string; createdAt?: string; orderNumber?: string}>;
            };
            if (resp.ok && data.ok && data.settings) {
              setBackendAutomationSettings(data.settings);
            }
            if (resp.ok && data.ok && Array.isArray(data.recentLogs)) {
              setAutopilotLogs(
                data.recentLogs.slice(0, 25).map((l, idx) => ({
                  id: String(l.id || `srv_${idx}`),
                  text: `${l.orderNumber ? `#${l.orderNumber} · ` : ''}${String(l.message || '')}`,
                  time: l.createdAt
                    ? new Date(l.createdAt).toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'})
                    : '',
                })),
              );
            }
          } catch {
            // Keep running print bridge gracefully even if telemetry poll fails
          }
        }

        // 2. Execute queued backend KOT print jobs on this Counter's local printer (RawBT / USB / LAN)
        if (autopilotConfig.enabled) {
          for (const job of printJobs || []) {
            if (!job || job.status !== 'queued') continue;
            const idem = String(job.idempotencyKey || '');
            if (!idem.startsWith('auto_kot_') && job.requestedByRole !== 'system') continue;
            if (processedBackendPrintJobIdsRef.current.has(job.id)) continue;

            const ord = orders.find(
              (o) => resolveOrderDocId(o) === job.orderId || o.id === job.orderId,
            );
            if (!ord) continue;
            if (resolveOperationalMode(ord) !== 'ONLINE_AUTOMATED') continue;

            processedBackendPrintJobIdsRef.current.add(job.id);
            const ordDocId = resolveOrderDocId(ord);
            const ok = await triggerSlipPrint(ord, 'kitchen', job.isReprint === true);
            const honestResult =
              lastHonestPrintResultRef.current.get(ordDocId) || (ok ? 'sent_to_rawbt' : 'failed');
            await callCounterAutomationOverride(ordDocId, 'report_print_result', {
              printStatus: honestResult,
              note:
                honestResult === 'printed'
                  ? `Counter hardware confirmed print ${job.id}`
                  : honestResult === 'sent_to_rawbt'
                    ? `Dispatched to RawBT (${job.id}) — awaiting print confirmation`
                    : 'Counter printer offline / RawBT print failed',
            });
            pushAutopilotLog(
              honestResult === 'printed'
                ? `Hardware KOT confirmed printed for online #${ord.orderNumber}`
                : honestResult === 'sent_to_rawbt'
                  ? `KOT sent to RawBT for #${ord.orderNumber} (awaiting confirm)`
                  : `KITCHEN_PRINTER_OFFLINE flagged for #${ord.orderNumber}`,
            );
          }
        }
      } finally {
        autopilotRunningRef.current = false;
      }
    },
    [
      isCounterAuthorized,
      autopilotConfig.enabled,
      printJobs,
      orders,
      callCounterAutomationOverride,
      pushAutopilotLog,
    ],
  );

  useEffect(() => {
    if (!isCounterAuthorized) return;
    void runOnlineAutopilotTick(false);
    const timer = window.setInterval(() => {
      void runOnlineAutopilotTick(false);
    }, 10_000);
    return () => window.clearInterval(timer);
  }, [isCounterAuthorized, runOnlineAutopilotTick]);

  // ============================================================================
  // COUNTER AUTONOMOUS VOICE / TEXT AI ACTION EXECUTOR
  // ============================================================================
  const counterAiSubmitRef = useRef<{
    pending: boolean;
    slipType: 'kitchen' | 'bill';
    tableId?: string;
  }>({
    pending: false,
    slipType: 'kitchen',
  });
  const [counterAiSubmitTick, setCounterAiSubmitTick] = useState(0);

  useEffect(() => {
    if (!counterAiSubmitRef.current.pending) return;
    if (cart.length === 0) {
      counterAiSubmitRef.current.pending = false;
      return;
    }
    const {slipType, tableId} = counterAiSubmitRef.current;
    counterAiSubmitRef.current.pending = false;
    void submitCounterOrder(slipType, tableId);
  }, [counterAiSubmitTick, cart.length]);

  const handleCounterAiActions = async (
    actions: AgentActionPayload[],
  ): Promise<AgentActionResult[]> => {
    const results: AgentActionResult[] = [];
    let resolvedTableIdForOrder = selectedTableId;

    for (const act of actions) {
      if (act.type === 'navigate') {
        const t = (act.target || '').toLowerCase();
        if (t === 'tables') {
          setTablesModalOpen(true);
          setOrdersModalOpen(false);
          results.push({type: act.type, ok: true, summary: 'Opened Tables'});
        } else if (t === 'orders') {
          setOrdersModalOpen(true);
          setTablesModalOpen(false);
          results.push({type: act.type, ok: true, summary: 'Opened Live Orders'});
        } else if (t === 'checkout' || t === 'cart') {
          setViewOrderModalOpen(true);
          results.push({type: act.type, ok: true, summary: 'Opened Current Order'});
        } else {
          setTablesModalOpen(false);
          setOrdersModalOpen(false);
          results.push({type: act.type, ok: true, summary: 'Opened POS Menu'});
        }
        continue;
      }

      if (act.type === 'search_menu' && act.query) {
        setSearchQuery(act.query);
        setTablesModalOpen(false);
        setOrdersModalOpen(false);
        results.push({type: act.type, ok: true, summary: `Searched "${act.query}"`});
        continue;
      }

      if (act.type === 'add_to_cart' && act.itemName) {
        const matched = findBestMenuItemMatch(act.itemName, menuItems);
        if (matched) {
          const qty = Math.max(1, act.quantity || 1);
          for (let i = 0; i < qty; i++) {
            addItemToCart(matched);
          }
          results.push({type: act.type, ok: true, summary: `Added ${qty}× ${matched.name}`});
        } else {
          results.push({type: act.type, ok: false, summary: `"${act.itemName}" not found`});
        }
        continue;
      }

      if (act.type === 'remove_from_cart' && act.itemName) {
        const matched = findBestMenuItemMatch(act.itemName, menuItems);
        if (matched) {
          const line = cart.find((l) => l.itemId === matched.id || l.lineId === matched.id);
          if (line) {
            updateCartLineQty(line.lineId, -(act.quantity || line.quantity));
            results.push({type: act.type, ok: true, summary: `Removed ${matched.name}`});
          } else {
            results.push({type: act.type, ok: false, summary: `${matched.name} not in cart`});
          }
        }
        continue;
      }

      if (act.type === 'clear_cart') {
        setCart([]);
        results.push({type: act.type, ok: true, summary: 'Cleared POS cart'});
        continue;
      }

      if (act.type === 'set_order_details') {
        if (act.orderType) setOrderType(act.orderType);
        if (act.customerName) setCustomerName(act.customerName);
        if (act.customerPhone) setCustomerPhone(act.customerPhone);
        if (act.deliveryAddress) {
          setDeliveryAddress(act.deliveryAddress);
          if (!act.orderType) setOrderType('delivery');
        }
        if (act.tableNumber) {
          const tbl = findBestTableMatch(act.tableNumber, tables);
          if (tbl) {
            setSelectedTableId(tbl.id);
            resolvedTableIdForOrder = tbl.id;
            setOrderType('dine_in');
          }
        }
        if (act.guestCount) setGuestCount(act.guestCount);
        results.push({type: act.type, ok: true, summary: 'Updated POS order details'});
        continue;
      }

      if (act.type === 'place_order') {
        const slip = act.slipType === 'bill' ? 'bill' : 'kitchen';
        counterAiSubmitRef.current = {
          pending: true,
          slipType: slip,
          tableId: resolvedTableIdForOrder || undefined,
        };
        setCounterAiSubmitTick((n) => n + 1);
        results.push({
          type: act.type,
          ok: true,
          summary: `Placing POS order & printing ${slip === 'kitchen' ? 'Kitchen KOT' : 'Bill'}`,
        });
        continue;
      }

      if (act.type === 'kitchen_print') {
        const slip = act.slipType === 'bill' ? 'bill' : 'kitchen';
        const matched = findBestOrderMatch(act.orderRef, orders);
        if (matched) {
          if (slip === 'bill') {
            const billResult = await printBillViaClaim(matched);
            results.push({
              type: act.type,
              ok: billResult.status !== 'failed',
              summary:
                billResult.status === 'printed'
                  ? `Bill printed for #${matched.orderNumber}`
                  : billResult.status === 'sent'
                    ? `Bill sent to printer for #${matched.orderNumber}, confirm paper on Counter`
                    : `Bill could not print for #${matched.orderNumber}, saved as pending`,
            });
          } else {
            await triggerSlipPrint(matched, slip, true);
            results.push({
              type: act.type,
              ok: true,
              summary: `Printed Kitchen KOT for #${matched.orderNumber}`,
            });
          }
        } else if (cart.length > 0) {
          counterAiSubmitRef.current = {pending: true, slipType: slip};
          setCounterAiSubmitTick((n) => n + 1);
          results.push({type: act.type, ok: true, summary: 'Submitting cart & printing Kitchen KOT'});
        } else {
          results.push({type: act.type, ok: false, summary: 'No matching order to print'});
        }
        continue;
      }

      if (act.type === 'update_order_status') {
        const matched = findBestOrderMatch(act.orderRef, orders);
        if (!matched) {
          results.push({type: act.type, ok: false, summary: 'Order not found'});
          continue;
        }
        const st = (act.status || '').toLowerCase();
        if (st.includes('prep') || st.includes('accept')) {
          handlePipelineTransition(matched, 'PREPARING', true);
          results.push({type: act.type, ok: true, summary: `#${matched.orderNumber} → Preparing & KOT`});
        } else if (st.includes('ready')) {
          handlePipelineTransition(matched, 'READY', false);
          results.push({type: act.type, ok: true, summary: `#${matched.orderNumber} → Ready`});
        } else if (st.includes('deliver')) {
          await handleMarkOrderDelivered(matched);
          results.push({type: act.type, ok: true, summary: `#${matched.orderNumber} → Delivered`});
        } else if (st.includes('complet') || st.includes('done') || st.includes('clear')) {
          handlePipelineTransition(matched, 'COMPLETED', false);
          results.push({type: act.type, ok: true, summary: `#${matched.orderNumber} → Completed`});
        }
        continue;
      }

      if (act.type === 'mark_table_served') {
        const matched = findBestOrderMatch(act.orderRef || act.tableNumber, orders);
        if (matched) {
          const docId = resolveOrderDocId(matched);
          const nowIso = new Date().toISOString();
          await safeUpdateDoc('orders', docId, {
            isServed: true,
            servedAt: nowIso,
            servedBy: user?.email || 'counter-ai',
            updatedAt: nowIso,
          });
          results.push({
            type: act.type,
            ok: true,
            summary: `Marked ${matched.tableLabel || `#${matched.orderNumber}`} served`,
          });
        } else {
          results.push({type: act.type, ok: false, summary: 'Table order not found'});
        }
        continue;
      }

      if (act.type === 'verify_payment') {
        const matched = findBestOrderMatch(act.orderRef, orders);
        if (!matched) {
          results.push({type: act.type, ok: false, summary: 'Order not found for payment verify'});
          continue;
        }
        const docId = resolveOrderDocId(matched);
        const nowIso = new Date().toISOString();
        await safeUpdateDoc('orders', docId, {
          paymentStatus: 'paid',
          paymentStateNormalized: 'PAID',
          paymentVerificationStatus: 'verified',
          paymentVerifiedBy: user?.email || 'counter-ai',
          paymentVerifiedAt: nowIso,
          paidPkr: matched.totalPkr,
          remainingBalancePkr: 0,
          ...(act.transactionId ? {transactionId: act.transactionId} : {}),
          updatedAt: nowIso,
        });
        results.push({
          type: act.type,
          ok: true,
          summary: `Verified payment for #${matched.orderNumber}`,
        });
      }
    }
    return results;
  };

  const handleConfirmRejectOrder = async () => {
    if (!rejectingOrder || rejectSubmitting) return;
    const reason = rejectReason.trim();
    if (!reason) {
      pushToast('warning', 'Enter a reason to reject this order.');
      return;
    }
    setRejectSubmitting(true);
    try {
      const nowIso = new Date().toISOString();
      const actor = user?.email || adminProfile?.email || 'counter';
      const rejectDocId = resolveOrderDocId(rejectingOrder);
      await safeUpdateDoc('orders', rejectDocId, {
        status: 'cancelled',
        operationalState: 'CANCELLED',
        rejectedAt: nowIso,
        rejectedReason: reason.slice(0, 300),
        updatedBy: actor,
        updatedAt: nowIso,
      });
      void safeSetDoc('publicOrderTracking', rejectDocId, {
        id: rejectDocId,
        orderNumber: rejectingOrder.orderNumber,
        orderType: rejectingOrder.orderType,
        status: 'cancelled',
        paymentMethod: rejectingOrder.paymentMethod || 'Cash',
        paymentStatus: rejectingOrder.paymentStatus || 'unpaid',
        totalPkr: rejectingOrder.totalPkr,
        updatedAt: nowIso,
      }).catch(() => {});
      void safeSetDoc(`orders/${rejectDocId}/events`, `evt_rej_${Date.now()}`, {
        action: 'counter_order_rejected',
        fromStatus: rejectingOrder.status,
        toStatus: 'cancelled',
        note: `Rejected at Counter: ${reason}`.slice(0, 400),
        actorEmail: actor,
        createdAt: nowIso,
      }).catch(() => {});
      pushToast('warning', `Order #${rejectingOrder.orderNumber} rejected.`);
      setRejectingOrder(null);
      setRejectReason('Item out of stock');
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Could not reject order.');
    } finally {
      setRejectSubmitting(false);
    }
  };

  const openCodHandover = (order: OrderRecord) => {
    const orderDocId = resolveOrderDocId(order);
    const assignment = riderAssignments.find(
      (a) => a.orderId === orderDocId || a.orderId === order.id,
    );
    const expected = Math.round(
      Number(
        assignment?.collectedCashPkr ??
          order.codCollectedByRiderPkr ??
          order.codCollectedPkr ??
          order.totalPkr ??
          0,
      ),
    );
    setHandoverTarget({order, assignment});
    setReceivedCashInput(String(expected));
    setHandoverNote('');
  };

  const handleConfirmCodHandover = async () => {
    if (!handoverTarget || confirmingHandover) return;
    const received = Math.max(0, Math.round(Number(receivedCashInput || 0)));
    setConfirmingHandover(true);
    try {
      if (handoverTarget.assignment) {
        const orderDocId = resolveOrderDocId(handoverTarget.order);
        setOptimisticOrderPatches((prev) => ({
          ...prev,
          [orderDocId]: {
            ...(prev[orderDocId] || {}),
            status: 'completed',
            operationalState: 'COMPLETED',
            paymentStatus: 'paid',
            paidPkr: Math.min(handoverTarget.order.totalPkr, received),
            updatedAt: new Date().toISOString(),
          },
        }));
        const targetAssignment = handoverTarget.assignment;
        const noteCopy = handoverNote.trim();
        setHandoverTarget(null);
        setReceivedCashInput('');
        setHandoverNote('');
        void confirmRiderCashAtCounter(targetAssignment, {
          confirmedAmountPkr: received,
          note: noteCopy,
        }).catch(() => {});
        return;
      } else {
        const order = handoverTarget.order;
        const orderDocId = resolveOrderDocId(order);
        const evalCod = evaluateCodHandover({
          expectedPkr: order.totalPkr,
          riderCollectedPkr: order.codCollectedByRiderPkr ?? order.totalPkr,
          counterReceivedPkr: received,
        });
        const nowIso = new Date().toISOString();
        const patch = {
          status: evalCod.legacyOrderStatus,
          ...(evalCod.hasDiscrepancy
            ? {needsAdminReview: true}
            : {completedAt: order.completedAt || nowIso}),
          operationalState: evalCod.operationalState,
          paymentState: evalCod.paymentState,
          paymentStatus: (evalCod.hasDiscrepancy ? 'partial' : 'paid') as OrderRecord['paymentStatus'],
          paidPkr: Math.min(order.totalPkr, received),
          remainingBalancePkr: Math.max(0, order.totalPkr - Math.min(order.totalPkr, received)),
          codCollectionStatus: (evalCod.hasDiscrepancy ? 'disputed' : 'received_at_counter') as OrderRecord['codCollectionStatus'],
          codExpectedPkr: order.totalPkr,
          codConfirmedAmountPkr: received,
          codHandedOverPkr: received,
          codShortagePkr: evalCod.shortagePkr,
          codDiscrepancyPkr: evalCod.discrepancyPkr,
          codReconciliationNote: handoverNote.trim() || undefined,
          updatedAt: nowIso,
        };
        setOptimisticOrderPatches((prev) => ({
          ...prev,
          [orderDocId]: {...(prev[orderDocId] || {}), ...patch},
        }));
        setHandoverTarget(null);
        setReceivedCashInput('');
        setHandoverNote('');
        pushToast(
          evalCod.hasDiscrepancy ? 'warning' : 'success',
          evalCod.hasDiscrepancy
            ? `COD discrepancy recorded (Short ${formatPkr(evalCod.shortagePkr)}).`
            : `Cash ${formatPkr(received)} received & synced to Admin for #${order.orderNumber}.`,
        );
        void safeUpdateDoc('orders', orderDocId, patch).catch(() => {});
        return;
      }
      setHandoverTarget(null);
      setReceivedCashInput('');
      setHandoverNote('');
    } finally {
      setConfirmingHandover(false);
    }
  };

  const handleMoveTakeawayToCashPending = (order: OrderRecord) => {
    const docId = resolveOrderDocId(order);
    const nowIso = new Date().toISOString();
    const actor = user?.email || adminProfile?.email || 'counter';
    // Move instantaneously to COD Cash Pending (final handover section)
    setOptimisticOrderPatches((prev) => ({
      ...prev,
      [docId]: {
        ...(prev[docId] || {}),
        status: 'delivered',
        operationalState: 'DELIVERED_PENDING_HANDOVER',
        paymentStatus: 'unpaid',
        updatedAt: nowIso,
      },
    }));
    scrollToStagePane('cod_unpaid');
    pushToast('info', `Order #${order.orderNumber} moved to Cash Pending.`);
    void safeUpdateDoc('orders', docId, {
      status: 'delivered',
      operationalState: 'DELIVERED_PENDING_HANDOVER',
      deliveredAt: nowIso,
      updatedBy: actor,
      updatedAt: nowIso,
    }).catch(() => {});
  };

  const handleCompleteTakeawayOrder = (order: OrderRecord) => {
    const docId = resolveOrderDocId(order);
    const nowIso = new Date().toISOString();
    const paySummary = computeOrderPaymentSummary(order);
    // Move immediately out of active queue (0ms) and sync payment + completion to Admin
    setOptimisticOrderPatches((prev) => ({
      ...prev,
      [docId]: {
        ...(prev[docId] || {}),
        status: 'completed',
        operationalState: 'COMPLETED',
        paymentStatus: 'paid',
        paidPkr: order.totalPkr,
        remainingBalancePkr: 0,
        completedAt: nowIso,
        updatedAt: nowIso,
      },
    }));
    pushToast('success', `Order #${order.orderNumber} paid & synced to Admin.`);
    if (paySummary.remainingBalancePkr > 0) {
      void collectOrderPayment({
        order,
        payments: [{method: 'Cash', amountPkr: paySummary.remainingBalancePkr}],
        note: 'Takeaway cash collected at Counter POS',
        completeOrderAfter: true,
      }).catch(() => {});
      return;
    }
    handlePipelineTransition(order, 'COMPLETED');
  };

  const scrollToStagePane = (tab: PipelineTab) => {
    setOrdersStageTab(tab);
    const track = swipeTrackRef.current;
    if (!track) return;
    const pane = track.querySelector<HTMLElement>(`[data-pane="${tab}"]`);
    if (pane) {
      pane.scrollIntoView({behavior: 'smooth', inline: 'start', block: 'nearest'});
    }
  };

  const openProfileModal = async () => {
    setOperatorDraft(operatorName);
    setProfileModalOpen(true);
    const status = await checkRawBtAvailability();
    setRawbtStatus(status);
  };

  const handleSaveOperatorName = () => {
    const clean = operatorDraft.trim() || 'Counter Operator';
    setOperatorName(clean);
    try {
      localStorage.setItem(CASHIER_STORAGE_KEY, clean);
    } catch {
      // ignore
    }
    pushToast('success', `Operator name updated to ${clean}.`);
  };

  const handleSetPrintMode = (mode: PrintMode) => {
    setPrintMode(mode);
    try {
      localStorage.setItem(PRINT_MODE_STORAGE_KEY, mode);
    } catch {
      // ignore
    }
    pushToast(
      'info',
      mode === 'rawbt'
        ? 'RawBT Direct printing enabled.'
        : mode === 'wifi_lan_tcp'
          ? 'Wi-Fi LAN TCP printing enabled.'
          : 'Browser Print fallback enabled.',
    );
  };

  const handleSetPaperWidth = (width: '58mm' | '80mm') => {
    setPaperWidth(width);
    setPaperWidthSetting(width);
    pushToast('info', `Paper width set to ${width}.`);
  };

  const handleSetTransport = (mode: RawBtTransportMode) => {
    setRawbtTransport(mode);
    setRawBtTransportSetting(mode);
    pushToast('info', `RawBT transport set to ${mode.toUpperCase()}.`);
  };

  const handleDeleteAccount = async () => {
    if (deletingAccount) return;
    setDeletingAccount(true);
    try {
      if (auth.currentUser) {
        await deleteUser(auth.currentUser).catch(() => {});
      }
      try {
        localStorage.removeItem(CASHIER_STORAGE_KEY);
      } catch {
        // ignore
      }
      await logout().catch(() => {});
      setConfirmDeleteAccount(false);
      setProfileModalOpen(false);
      pushToast('success', 'Counter account deleted and signed out.');
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Could not delete account.');
    } finally {
      setDeletingAccount(false);
    }
  };

  // Instant layout shell for returning Counter staff while role re-verifies in background
  if (!authReady && fastCounterOk) {
    return (
      <div className={`min-h-screen ${ui.canvas} p-4 space-y-4`}>
        <Skeleton className="h-14 w-full rounded-xl" />
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <Skeleton className="h-48 w-full rounded-xl md:col-span-2" />
          <Skeleton className="h-48 w-full rounded-xl" />
        </div>
      </div>
    );
  }

  // Loading Screen (first login only)
  if (!authReady && !isTestMode()) {
    return <StaffLoadingScreen label="Starting Dera Shanwari Counter POS..." />;
  }

  // Strict Firebase Google RBAC Auth Gate (Unified Enterprise POS Shell)
  if (!isCounterAuthorized && !isTestMode()) {
    // Naya sign-in pending page par hi rahega jab tak Admin approve na kare.
    if (user && currentAuthRecord?.status === 'pending') {
      return (
        <StaffApprovalPendingScreen
          portal="counter"
          email={user.email}
          name={currentAuthRecord.name || user.displayName}
          onSignOut={() => void logout()}
        />
      );
    }
    if (
      user &&
      (currentAuthRecord?.status === 'revoked' || currentAuthRecord?.status === 'suspended')
    ) {
      return (
        <StaffApprovalPendingScreen
          portal="counter"
          email={user.email}
          name={currentAuthRecord.name || user.displayName}
          rejected
          onSignOut={() => void logout()}
        />
      );
    }
    const counterAlerts = (
      <div className="space-y-2.5">
        {authError && (
          <div
            role="alert"
            className="rounded-lg bg-red-50 dark:bg-red-950/35 border border-red-200 dark:border-red-500/40 px-3.5 py-2.5 text-xs text-red-800 dark:text-red-200"
          >
            {authError}
          </div>
        )}
        {user && !authError && (
          <div className="rounded-lg bg-red-50 dark:bg-red-950/35 border border-red-200 dark:border-red-500/40 px-3.5 py-3 text-xs text-red-800 dark:text-red-200 space-y-2">
            <div className="font-bold text-red-900 dark:text-red-100">Access Denied</div>
            <p className="leading-relaxed">
              Signed in as <strong>{user.email}</strong>, which is not authorized for the Counter Portal. This attempt has been logged for the Owner.
            </p>
            <StaffActionButton variant="danger" size="sm" fullWidth onClick={() => void logout()}>
              Sign Out ({user.email})
            </StaffActionButton>
          </div>
        )}
      </div>
    );

    return (
      <StaffLoginShell
        portal="counter"
        title="Dera Shanwari Counter"
        logoSrc="./branding/counter/counter-logo.svg"
        logoFallbackSrc="./branding/counter/counter-icon-192.png"
        signInLabel="Sign in with Google"
        onSignIn={() => void signInWithGoogle()}
        onRedirectSignIn={() => void signInWithGoogleRedirect()}
        onBackToCustomer={onOpenCustomerMenu}
        extraAlerts={counterAlerts}
      />
    );
  }

  // Helper to render order card inside Orders Pipeline (NON-TABLE orders only)
  const renderPipelineOrderCard = (order: OrderRecord, stage: CounterPipelineStage) => {
    const docId = resolveOrderDocId(order);
    const isBusy = busyOrderId === docId;
    const isCodCard = stage === 'cod_unpaid';
    const hasCustPin =
      isValidLatLng(order.deliveryLat, order.deliveryLng) || Boolean(order.locationMapUrl);
    const rider = order.riderId ? riders.find((r) => r.id === order.riderId) : undefined;
    const hasRiderPin = isValidLatLng(rider?.lastLat, rider?.lastLng);

    const opMode = resolveOperationalMode(order);
    const isAutomatedOnline = opMode === 'ONLINE_AUTOMATED';
    const pipelineState = isAutomatedOnline ? deriveAutomationPipelineState(order) : 'LOCAL_MANUAL';
    const prepStats =
      isAutomatedOnline && (order.status === 'preparing' || order.status === 'accepted')
        ? computePrepRemainingSeconds({
            prepStartedAt: order.prepStartedAt || order.preparationStartedAt,
            prepDueAt: order.prepDueAt,
            prepTargetMinutes: order.prepTargetMinutes ?? order.preparationTargetMinutes,
            prepExtendedMinutes: order.prepExtendedMinutes,
            nowMs: countdownNowMs,
          })
        : null;
    const acceptCountdown =
      isAutomatedOnline && order.status === 'new'
        ? computeAcceptanceCountdown({
            createdAt: order.createdAt,
            acceptanceDueAt: order.acceptanceDueAt,
            nowMs: countdownNowMs,
            config: backendAutomationSettings || undefined,
          })
        : null;
    const effectivePrintStatus = order.printStatus || order.lastPrintStatus || (order.kitchenPrintedAt ? 'printed' : 'pending');

    return (
      <div
        key={order.id}
        className={`rounded-2xl border p-3 mb-2.5 ${
          isCodCard
            ? 'border-[var(--ds-warning)]/75 bg-[var(--ds-warning)]/10'
            : ui.orderCard
        }`}
      >
        <div className="flex items-start justify-between gap-2 mb-1">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-sm font-extrabold">#{order.orderNumber}</span>
              <span
                className={`px-1.5 py-0.5 rounded text-[9px] font-extrabold uppercase ${
                  isAutomatedOnline
                    ? 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border border-sky-500/30'
                    : 'bg-stone-500/15 text-stone-700 dark:text-stone-300 border border-stone-500/30'
                }`}
              >
                {isAutomatedOnline ? 'ONLINE AI' : 'LOCAL POS'}
              </span>
              {acceptCountdown && (
                <span
                  className={`px-1.5 py-0.5 rounded text-[9px] font-extrabold uppercase tabular-nums ${
                    acceptCountdown.mode === 'manual'
                      ? 'bg-stone-500/15 text-stone-700 dark:text-stone-300 border border-stone-500/30'
                      : 'bg-amber-500/15 text-amber-800 dark:text-amber-200 border border-amber-500/35'
                  }`}
                >
                  {acceptCountdown.mode === 'manual'
                    ? 'MANUAL ACCEPT'
                    : `AUTO-ACCEPT ${acceptCountdown.remainingSeconds}s`}
                </span>
              )}
              {isAutomatedOnline && order.kitchenHold && (
                <span className="px-1.5 py-0.5 rounded text-[9px] font-extrabold bg-rose-600/20 text-rose-700 dark:text-rose-200 border border-rose-500/40">
                  HOLD
                </span>
              )}
              {isAutomatedOnline && (order.status === 'accepted' || order.status === 'preparing') && (
                <span
                  className={`px-1.5 py-0.5 rounded text-[9px] font-extrabold uppercase ${
                    effectivePrintStatus === 'printed'
                      ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30'
                      : effectivePrintStatus === 'failed'
                        ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/35'
                        : 'bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/30'
                  }`}
                >
                  {effectivePrintStatus === 'printed'
                    ? 'PRINTED'
                    : effectivePrintStatus === 'sent_to_rawbt'
                      ? 'RAWBT SENT'
                      : effectivePrintStatus === 'failed'
                        ? 'PRINT FAILED'
                        : 'PRINT PENDING'}
                </span>
              )}
              {isAutomatedOnline && order.orderType === 'delivery' && order.status === 'ready' && !order.riderId && (
                <span className="px-1.5 py-0.5 rounded text-[9px] font-extrabold bg-amber-500/20 text-amber-900 dark:text-amber-200 border border-amber-500/40">
                  AWAITING RIDER
                </span>
              )}
              {isAutomatedOnline && order.automationException && (
                <span className="px-1.5 py-0.5 rounded text-[9px] font-extrabold bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/30">
                  {order.automationException.replace(/_/g, ' ')}
                </span>
              )}
            </div>
            <div className={`text-[11px] font-semibold ${ui.muted}`}>
              {orderTypeToLabel(order.orderType)} · {formatTimeOnly(order.createdAt)}
              {prepStats
                ? ` · Prep ${Math.floor(prepStats.remainingSeconds / 60)}:${String(prepStats.remainingSeconds % 60).padStart(2, '0')}`
                : ''}
              {isAutomatedOnline ? ` · ${pipelineState.replace(/_/g, ' ')}` : ''}
            </div>
          </div>
          <div className="text-right shrink-0">
            <div className="text-sm font-black text-[var(--ds-accent-text)] whitespace-nowrap tabular-nums">{formatPkr(order.totalPkr)}</div>
            <span
              className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-extrabold whitespace-nowrap ${
                order.paymentStatus === 'paid'
                  ? 'bg-[var(--ds-success)]/20 text-[var(--ds-success)]'
                  : 'bg-[var(--ds-warning)]/20 text-[var(--ds-warning)]'
              }`}
            >
              {order.paymentStatus === 'paid' ? 'PAID' : 'UNPAID'}
            </span>
          </div>
        </div>

        <div className={`text-[11px] ${ui.muted} space-y-0.5 mb-2`}>
          {order.customerName && (
            <div>
              <strong className={isDark ? 'text-slate-200' : 'text-slate-800'}>
                {order.customerName}
              </strong>
              {order.customerPhone ? ` · ${order.customerPhone}` : ''}
            </div>
          )}
          {order.deliveryAddress && <div className="truncate">{order.deliveryAddress}</div>}
          {order.riderName && (
            <div className="text-[var(--ds-accent-text)] font-bold">
              Rider: {order.riderName}
            </div>
          )}
          {order.notes && (
            <div className="text-[var(--ds-warning)] font-semibold">Note: {order.notes}</div>
          )}
        </div>

        <div className={`text-xs rounded-[10px] px-2.5 py-2 mb-2.5 ${ui.elevated}`}>
          {summarizeOrderItems(order)}
        </div>

        {(hasCustPin || hasRiderPin) && (
          <div className="mb-2">
            <button
              type="button"
              onClick={() => setRiderGpsOrder(order)}
              className="w-full py-1.5 rounded-xl bg-[var(--ds-accent)]/15 border border-[var(--ds-accent)]/40 text-[var(--ds-accent-text)] text-[11px] font-extrabold flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <MapPin className="w-3.5 h-3.5" />
              <span>{hasRiderPin ? 'Track Live Rider GPS' : 'View Delivery Location'}</span>
            </button>
          </div>
        )}

        <div className="grid grid-cols-2 gap-2">
          {stage === 'new' && (
            <>
              {!settings.kitchenModeEnabled ? (
                <button
                  type="button"
                  onClick={() => handlePipelineTransition(order, 'PREPARING', true)}
                  className="col-span-2 min-h-[48px] px-3 py-2 rounded-xl bg-orange-700 hover:bg-orange-800 text-white font-extrabold text-sm shadow-xs transition active:scale-[0.98] cursor-pointer"
                >
                  Start preparing
                </button>
              ) : (
                <div className="col-span-2 min-h-[42px] px-3 rounded-xl border border-[var(--ds-border)] bg-[var(--ds-surface-2)] text-xs font-semibold text-[var(--ds-text-muted)] flex items-center justify-center">
                  Managed on Kitchen screen
                </div>
              )}
              {(() => {
                const kotDone = isOrderSlipPrinted({
                  orderId: resolveOrderDocId(order),
                  slipType: 'kitchen',
                  orderRevision: order.orderRevision,
                  kitchenPrintCount: order.kitchenPrintCount,
                  kitchenPrintedRevision: order.kitchenPrintedRevision,
                  lastAddOnId: order.lastAddOnId,
                  notes: order.notes,
                });
                return (
                  <button
                    type="button"
                    disabled={kotDone}
                    onClick={() => void triggerSlipPrint(order, 'kitchen', false)}
                    className={`min-h-[44px] px-2.5 py-1.5 rounded-xl font-bold text-xs cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed ${ui.neutralBtn}`}
                  >
                    {kotDone ? 'KOT Printed ✓' : 'Print KOT'}
                  </button>
                );
              })()}
              <button
                type="button"
                onClick={() => {
                  setRejectingOrder(order);
                  setRejectReason('Item out of stock');
                }}
                className="min-h-[44px] px-2.5 py-1.5 rounded-xl border border-red-300 dark:border-red-500/45 bg-red-50 dark:bg-red-950/35 text-red-700 dark:text-red-300 font-bold text-xs cursor-pointer"
              >
                Reject
              </button>
            </>
          )}

          {stage === 'preparing' && (
            <>
              {!settings.kitchenModeEnabled ? (
                <button
                  type="button"
                  onClick={() => handlePipelineTransition(order, 'READY')}
                  className="col-span-2 min-h-[48px] px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-sm shadow-xs transition active:scale-[0.98] cursor-pointer"
                >
                  Ready
                </button>
              ) : (
                <div className="col-span-2 min-h-[42px] px-3 rounded-xl border border-[var(--ds-border)] bg-[var(--ds-surface-2)] text-xs font-semibold text-[var(--ds-text-muted)] flex items-center justify-center">
                  Preparing on Kitchen screen
                </div>
              )}
              {order.orderType === 'dine_in' && order.tableId && (
                <button
                  type="button"
                  onClick={() => {
                    setOrderType('dine_in');
                    setSelectedTableId(order.tableId || '');
                    setViewOrderModalOpen(false);
                    setTablesModalOpen(false);
                    pushToast('info', `Add new items for ${order.tableLabel || `#${order.orderNumber}`}.`);
                  }}
                  className="min-h-[44px] px-2.5 py-1.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-extrabold text-xs cursor-pointer"
                >
                  + Add Items
                </button>
              )}
              {(() => {
                const billDone = isOrderSlipPrinted({
                  orderId: resolveOrderDocId(order),
                  slipType: 'bill',
                  orderRevision: order.orderRevision,
                  customerPrintCount: order.customerPrintCount,
                  customerPrintedRevision: order.customerPrintedRevision,
                });
                return (
                  <button
                    type="button"
                    disabled={billDone}
                    onClick={() => void printBillViaClaim(order)}
                    className={`${order.orderType === 'dine_in' && order.tableId ? '' : 'col-span-2'} min-h-[44px] px-2.5 py-1.5 rounded-xl font-bold text-xs cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed ${ui.neutralBtn}`}
                  >
                    {billDone ? 'Bill Printed ✓' : 'Print Bill'}
                  </button>
                );
              })()}
            </>
          )}

          {stage === 'ready' && (
            <>
              {order.orderType === 'delivery' ? (
                order.riderId ? (
                  <div className="col-span-2 rounded-xl border border-orange-700/40 bg-orange-700/10 px-3 py-2 text-xs font-bold text-orange-700 dark:text-orange-400 flex items-center justify-between gap-2">
                    <span className="truncate">
                      Assigned: {order.riderName || 'Rider'} · Waiting pickup
                    </span>
                    <button
                      type="button"
                      onClick={() => setAssignRiderOrder(order)}
                      className="shrink-0 min-h-[34px] px-3 py-1 rounded-lg bg-[var(--ds-surface)] border border-[var(--ds-border)] text-[var(--ds-text)] text-xs font-bold cursor-pointer"
                    >
                      Reassign
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setAssignRiderOrder(order)}
                    className="col-span-2 min-h-[48px] px-3 py-2 rounded-xl bg-orange-700 hover:bg-orange-800 text-white font-extrabold text-sm shadow-xs transition active:scale-[0.98] cursor-pointer whitespace-nowrap"
                  >
                    Assign Rider
                  </button>
                )
              ) : order.paymentStatus === 'paid' ? (
                <button
                  type="button"
                  onClick={() => handleCompleteTakeawayOrder(order)}
                  className="col-span-2 min-h-[48px] py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-sm shadow-xs active:scale-[0.98] cursor-pointer"
                >
                  Handover &amp; Complete
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => handleMoveTakeawayToCashPending(order)}
                    className="min-h-[48px] py-2 px-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-extrabold text-xs active:scale-[0.98] cursor-pointer"
                  >
                    Handover → Cash
                  </button>
                  <button
                    type="button"
                    onClick={() => handleCompleteTakeawayOrder(order)}
                    className="min-h-[48px] py-2 px-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-xs shadow-xs active:scale-[0.98] cursor-pointer"
                  >
                    Paid &amp; Complete
                  </button>
                </>
              )}
              {order.orderType === 'dine_in' && order.tableId && (
                <button
                  type="button"
                  onClick={() => {
                    setOrderType('dine_in');
                    setSelectedTableId(order.tableId || '');
                    setViewOrderModalOpen(false);
                    setTablesModalOpen(false);
                    pushToast('info', `Add new items for ${order.tableLabel || `#${order.orderNumber}`}.`);
                  }}
                  className="min-h-[42px] py-1.5 rounded-[11px] bg-amber-500 text-slate-950 font-extrabold text-xs cursor-pointer"
                >
                  + Add Items
                </button>
              )}
              {(() => {
                const billDone = isOrderSlipPrinted({
                  orderId: resolveOrderDocId(order),
                  slipType: 'bill',
                  orderRevision: order.orderRevision,
                  customerPrintCount: order.customerPrintCount,
                  customerPrintedRevision: order.customerPrintedRevision,
                });
                return (
                  <button
                    type="button"
                    disabled={billDone}
                    onClick={() => void printBillViaClaim(order)}
                    className={`${order.orderType === 'dine_in' && order.tableId ? '' : 'col-span-2'} min-h-[42px] py-1.5 rounded-[11px] font-extrabold text-xs cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed ${ui.neutralBtn}`}
                  >
                    {billDone ? 'Bill Printed ✓' : 'Print Bill'}
                  </button>
                );
              })()}
            </>
          )}

          {stage === 'on_way' && (
            <>
              <button
                type="button"
                disabled={isBusy}
                onClick={() => void handleMarkOrderDelivered(order)}
                className="col-span-2 min-h-[46px] py-2 rounded-[11px] bg-[var(--ds-success)] text-white font-extrabold text-xs active:scale-[0.97] disabled:opacity-60 cursor-pointer"
              >
                {order.paymentStatus === 'paid' ? 'Mark Delivered & Done' : 'Delivered (COD)'}
              </button>
              <button
                type="button"
                onClick={() => setRiderGpsOrder(order)}
                className="min-h-[42px] py-1.5 rounded-[11px] bg-[var(--ds-accent)] text-white font-extrabold text-xs cursor-pointer"
              >
                Track GPS
              </button>
              <button
                type="button"
                onClick={() => setAssignRiderOrder(order)}
                className={`min-h-[42px] py-1.5 rounded-[11px] font-extrabold text-xs cursor-pointer ${ui.neutralBtn}`}
              >
                Reassign
              </button>
            </>
          )}

          {stage === 'cod_unpaid' && (
            <>
              <button
                type="button"
                onClick={() => openCodHandover(order)}
                className="col-span-2 min-h-[46px] py-2 rounded-[11px] bg-[var(--ds-success)] text-white font-extrabold text-xs active:scale-[0.97] cursor-pointer"
              >
                Cash Received &amp; Complete
              </button>
              {(() => {
                const billDone = isOrderSlipPrinted({
                  orderId: resolveOrderDocId(order),
                  slipType: 'bill',
                  orderRevision: order.orderRevision,
                  customerPrintCount: order.customerPrintCount,
                  customerPrintedRevision: order.customerPrintedRevision,
                });
                return (
                  <button
                    type="button"
                    disabled={billDone}
                    onClick={() => void printBillViaClaim(order)}
                    className={`col-span-2 min-h-[42px] py-1.5 rounded-[11px] font-extrabold text-xs cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed ${ui.neutralBtn}`}
                  >
                    {billDone ? 'Bill Printed ✓' : 'Print Bill'}
                  </button>
                );
              })()}
            </>
          )}
        </div>

        {/* Counter Quick Overrides for Backend-Automated Online Orders */}
        {isAutomatedOnline && !['delivered', 'completed', 'cancelled', 'served'].includes(String(order.status || '').toLowerCase()) && (
          <div className="mt-2 pt-2 border-t border-[var(--ds-border)] flex flex-wrap gap-1.5">
            {order.status === 'new' && (
              <button
                type="button"
                onClick={() => void callCounterAutomationOverride(docId, 'accept_manual')}
                className="px-2.5 py-1.5 rounded-lg bg-orange-700 text-white text-[10px] font-extrabold cursor-pointer shadow-xs"
              >
                Accept Now
              </button>
            )}
            {order.status === 'accepted' && effectivePrintStatus !== 'printed' && (
              <button
                type="button"
                onClick={async () => {
                  const ok = await triggerSlipPrint(order, 'kitchen', effectivePrintStatus === 'failed');
                  const honest = lastHonestPrintResultRef.current.get(docId) || (ok ? 'sent_to_rawbt' : 'failed');
                  await callCounterAutomationOverride(docId, 'report_print_result', {
                    printStatus: honest,
                    note: 'Counter PRINT ORDER action',
                  });
                }}
                className="px-2.5 py-1.5 rounded-lg bg-orange-700 hover:bg-orange-800 text-white text-[10px] font-extrabold cursor-pointer shadow-xs"
              >
                PRINT ORDER
              </button>
            )}
            {(order.status === 'accepted' || order.status === 'preparing') &&
              effectivePrintStatus === 'sent_to_rawbt' && (
                <button
                  type="button"
                  onClick={() =>
                    void callCounterAutomationOverride(docId, 'report_print_result', {
                      printStatus: 'printed',
                      note: 'Staff confirmed RawBT print completed',
                    })
                  }
                  className="px-2.5 py-1.5 rounded-lg bg-emerald-600 text-white text-[10px] font-extrabold cursor-pointer shadow-xs"
                >
                  Confirm Printed → Preparing
                </button>
              )}
            {(order.status === 'accepted' || order.status === 'preparing') && (
              <>
                <button
                  type="button"
                  onClick={() => void callCounterAutomationOverride(docId, 'mark_ready_early')}
                  className="px-2 py-1 rounded-lg bg-emerald-600/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 text-[10px] font-extrabold cursor-pointer"
                >
                  Ready Early
                </button>
                <button
                  type="button"
                  onClick={() => void callCounterAutomationOverride(docId, 'extend_prep', {minutes: 10})}
                  className="px-2 py-1 rounded-lg bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/30 text-[10px] font-extrabold cursor-pointer"
                >
                  +10m Prep
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() =>
                void callCounterAutomationOverride(docId, 'toggle_hold', {
                  hold: !order.kitchenHold,
                  note: order.kitchenHold ? 'Hold cleared from Counter' : 'Manual kitchen hold from Counter',
                })
              }
              className={`px-2 py-1 rounded-lg text-[10px] font-extrabold cursor-pointer border ${
                order.kitchenHold
                  ? 'bg-emerald-600/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                  : 'bg-stone-500/15 text-[var(--ds-text)] border-[var(--ds-border)]'
              }`}
            >
              {order.kitchenHold ? 'Resume Auto' : 'Hold'}
            </button>
            {(order.automationException === 'KITCHEN_PRINTER_OFFLINE' ||
              order.automationException === 'KITCHEN_TICKET_FAILED' ||
              effectivePrintStatus === 'failed') && (
              <button
                type="button"
                onClick={async () => {
                  const ok = await triggerSlipPrint(order, 'kitchen', true);
                  const honest = lastHonestPrintResultRef.current.get(docId) || (ok ? 'sent_to_rawbt' : 'failed');
                  await callCounterAutomationOverride(docId, 'report_print_result', {
                    printStatus: honest,
                    note: 'Manual retry from Counter',
                  });
                }}
                className="px-2 py-1 rounded-lg bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/30 text-[10px] font-extrabold cursor-pointer"
              >
                Retry KOT Print
              </button>
            )}
            {order.orderType === 'delivery' && !order.riderId && order.status === 'ready' && (
              <button
                type="button"
                onClick={() => void callCounterAutomationOverride(docId, 'retry_rider')}
                className="px-2 py-1 rounded-lg bg-sky-500/15 text-sky-700 dark:text-sky-300 border border-sky-500/30 text-[10px] font-extrabold cursor-pointer"
              >
                Retry Auto Rider
              </button>
            )}
            {order.automationException && (
              <button
                type="button"
                onClick={() => void callCounterAutomationOverride(docId, 'resolve_exception')}
                className="px-2 py-1 rounded-lg bg-stone-500/15 text-[var(--ds-text)] border border-[var(--ds-border)] text-[10px] font-extrabold cursor-pointer"
              >
                Clear Hold
              </button>
            )}
          </div>
        )}
      </div>
    );
  };

  const activeGuestsValue = Math.max(1, guestCount || 2);

  const showFloatingOrderBar =
    counterScreen === 'pos' &&
    (cartItemCount > 0 || Boolean(orderType === 'dine_in' && selectedTableActiveOrder));
  const floatingBarCount =
    cartItemCount > 0
      ? cartItemCount
      : (selectedTableActiveOrder?.items || []).reduce((s, it) => s + (it.quantity || 1), 0);
  const floatingBarTotal =
    cartTotal + (orderType === 'dine_in' && selectedTableActiveOrder ? selectedTableActiveOrder.totalPkr : 0);

  return (
    <div
      data-theme={themeMode}
      className={`min-h-screen ${ui.canvas} pb-28 overflow-x-hidden transition-colors duration-200`}
    >
      {/* STICKY TOP HEADER */}
      <header
        className={`sticky top-0 z-40 h-16 px-3 sm:px-4 border-b shadow-[0_8px_28px_-16px_rgba(15,23,42,0.35)] flex items-center justify-between gap-2 backdrop-blur-md ${ui.glass}`}
      >
        <div className="flex items-center gap-2 sm:gap-2.5 min-w-0">
          <PortalExitButton onClick={onOpenCustomerMenu} compact />
          <div className="w-[36px] h-[36px] rounded-xl bg-[var(--ds-primary)] text-[var(--ds-primary-text)] flex items-center justify-center shrink-0 shadow-sm">
            <UtensilsCrossed className="w-[18px] h-[18px]" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <h1 className="text-[14px] sm:text-[15px] font-bold tracking-tight whitespace-nowrap truncate">
                Dera Shanwari
              </h1>
              <span
                title={isOnline ? (isSyncing ? 'Syncing' : 'Online') : 'Offline'}
                className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                  isOnline ? 'ds-live-dot bg-emerald-600 text-emerald-500' : 'bg-amber-500'
                }`}
              />
            </div>
            <div className="flex items-center gap-1.5 mt-0.5 text-[11px] font-medium text-[var(--ds-text-muted)] truncate">
              <span className="text-[var(--ds-accent-text)] font-semibold whitespace-nowrap">
                {orderTypeToLabel(orderType)}
              </span>
              {orderType === 'dine_in' && selectedTableObj && (
                <span>
                  · T{selectedTableObj.number} ({activeGuestsValue}g)
                </span>
              )}
              {pendingSyncCount > 0 && (
                <span className="text-amber-700 dark:text-amber-400 font-semibold">
                  · {pendingSyncCount} Queued
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="relative flex items-center gap-1.5 shrink-0">
          {/* Orders Pipeline Button (NON-TABLE orders only — Tables lives exclusively in Bottom Navigation) */}
          <motion.button
            type="button"
            whileTap={{scale: 0.94}}
            transition={DS_SPRING_SNAPPY}
            onClick={() => setOrdersModalOpen(true)}
            title="Orders Pipeline (Takeaway & Delivery)"
            className={`relative flex flex-col items-center justify-center min-w-[50px] sm:min-w-[58px] h-[44px] px-2 rounded-xl border text-[10px] font-semibold gap-0.5 cursor-pointer transition-colors whitespace-nowrap ${ui.surface} ${ui.border} hover:border-[var(--ds-accent)]`}
          >
            <FileText className="w-[16px] h-[16px]" />
            <motion.span
              key={nonTableActiveCount}
              initial={{scale: 0.7}}
              animate={{scale: 1}}
              transition={DS_SPRING_SNAPPY}
              className="absolute -top-1.5 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-[var(--ds-primary)] text-[var(--ds-primary-text)] text-[10px] font-bold flex items-center justify-center tabular-nums"
            >
              {nonTableActiveCount}
            </motion.span>
            <span>Orders</span>
          </motion.button>

          {/* AI Chat Board Toggle Button */}
          <motion.button
            type="button"
            data-testid="counter-header-ai-chat"
            whileTap={{scale: 0.94}}
            transition={DS_SPRING_SNAPPY}
            onClick={() => setCounterScreen((s) => (s === 'ai_chat' ? 'pos' : 'ai_chat'))}
            title="Open Counter AI Chat Board"
            className={`relative hidden sm:flex flex-col items-center justify-center min-w-[56px] h-[44px] px-2 rounded-xl border text-[10px] font-semibold gap-0.5 cursor-pointer transition-colors whitespace-nowrap ${
              counterScreen === 'ai_chat'
                ? 'bg-[var(--ds-accent)] border-[var(--ds-accent)] text-[var(--ds-accent-ink)]'
                : `${ui.surface} ${ui.border} hover:border-[var(--ds-accent)]`
            }`}
          >
            <Sparkles className="w-[16px] h-[16px]" />
            <span>AI Chat</span>
            {autopilotConfig.enabled && (
              <span
                className="absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full bg-emerald-400 border border-[var(--ds-surface)]"
                title="Online Autopilot ON"
              />
            )}
          </motion.button>

          {/* Unified More Menu (WhatsApp Bot, Start Shift/Alerts, Alert Sound, Printer & Profile). Purana order/sync history yahan nahi, sirf Admin. */}
          <button
            type="button"
            data-testid="counter-more-menu-btn"
            aria-label="More Counter Options"
            aria-expanded={mobileHeaderMenuOpen}
            onClick={() => setMobileHeaderMenuOpen((v) => !v)}
            title="More Counter Options"
            className={`relative flex flex-col items-center justify-center min-w-[46px] h-[42px] sm:h-[44px] px-2 rounded-lg border text-[10px] font-semibold gap-0.5 cursor-pointer transition-colors whitespace-nowrap ${ui.surface} ${ui.border} hover:border-[var(--ds-accent)]`}
          >
            <MoreVertical className="w-[16px] h-[16px]" />
            <span>More</span>
            {(!audioUnlocked || pendingSyncCount > 0) && (
              <span
                aria-hidden="true"
                className="absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full bg-[var(--ds-warning)] border border-[var(--ds-surface)]"
              />
            )}
          </button>

          {mobileHeaderMenuOpen && (
            <>
              <div
                className="fixed inset-0 z-40"
                onClick={() => setMobileHeaderMenuOpen(false)}
              />
              <div
                role="menu"
                className={`absolute right-0 top-[50px] z-50 w-64 max-w-[calc(100vw-24px)] rounded-[var(--ds-radius-card)] border shadow-xl p-1.5 space-y-1 ${ui.modalBg} ${ui.border}`}
              >
                <button
                  type="button"
                  role="menuitem"
                  data-testid="counter-whatsapp-bot-tab"
                  onClick={() => {
                    setMobileHeaderMenuOpen(false);
                    setWhatsappBotOpen(true);
                  }}
                  className="w-full min-h-[44px] flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-xs font-semibold hover:bg-[var(--ds-surface-elevated)] text-[var(--ds-text)] cursor-pointer text-left"
                >
                  <Bot className="w-4 h-4 shrink-0 text-[var(--ds-accent-text)]" />
                  <span className="truncate">WhatsApp Bot</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  data-testid="counter-notifications-btn"
                  onClick={() => {
                    setMobileHeaderMenuOpen(false);
                    if (!audioUnlocked && !shiftStarted) {
                      void handleStartShift();
                    } else {
                      setNotificationsModalOpen(true);
                    }
                  }}
                  className="w-full min-h-[44px] flex items-center justify-between gap-2 px-3 py-2.5 rounded-lg text-xs font-semibold hover:bg-[var(--ds-surface-elevated)] text-[var(--ds-text)] cursor-pointer text-left"
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <Bell className={`w-4 h-4 shrink-0 ${audioUnlocked ? 'text-[var(--ds-success)]' : 'text-[var(--ds-warning)]'}`} />
                    <span className="truncate">{audioUnlocked ? 'Alerts & Push' : 'Start shift / Alerts'}</span>
                  </span>
                  {!audioUnlocked && (
                    <span className="w-2 h-2 rounded-full bg-[var(--ds-warning)] shrink-0" />
                  )}
                </button>
                <button
                  type="button"
                  role="menuitem"
                  data-testid="counter-bell-sound-btn"
                  onClick={() => {
                    setMobileHeaderMenuOpen(false);
                    unlockAudio();
                    setSoundPickerOpen(true);
                  }}
                  className="w-full min-h-[44px] flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-xs font-semibold hover:bg-[var(--ds-surface-elevated)] text-[var(--ds-text)] cursor-pointer text-left"
                >
                  <Volume2 className="w-4 h-4 shrink-0 text-[var(--ds-accent-text)]" />
                  <span className="truncate">Alert Sound (10 Bells)</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  data-testid="counter-device-pairing-btn"
                  onClick={() => {
                    setMobileHeaderMenuOpen(false);
                    setPairingModalOpen(true);
                  }}
                  className="w-full min-h-[44px] flex items-center justify-between gap-2 px-3 py-2.5 rounded-lg text-xs font-semibold hover:bg-[var(--ds-surface-elevated)] text-[var(--ds-text)] cursor-pointer text-left"
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <ShieldCheck className="w-4 h-4 shrink-0 text-[var(--ds-accent-text)]" />
                    <span className="truncate">Device Pairing</span>
                  </span>
                  {(pairingState.status === 'pending' || pairingState.status === 'revoked') && (
                    <span className="w-2 h-2 rounded-full bg-[var(--ds-warning)] shrink-0" />
                  )}
                </button>
                <div className="my-1 border-t border-[var(--ds-border)]" />
                <button
                  type="button"
                  role="menuitem"
                  data-testid="counter-printer-profile-btn"
                  onClick={() => {
                    setMobileHeaderMenuOpen(false);
                    void openProfileModal();
                  }}
                  className="w-full min-h-[44px] flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-xs font-semibold hover:bg-[var(--ds-surface-elevated)] text-[var(--ds-text)] cursor-pointer text-left"
                >
                  <Printer className="w-4 h-4 shrink-0 text-[var(--ds-accent-text)]" />
                  <span className="truncate">Printer &amp; Profile</span>
                </button>
                {(onSwitchPortal || onOpenCustomerMenu) && (
                  <>
                    <div className="my-1 border-t border-[var(--ds-border)]" />
                    <button
                      type="button"
                      role="menuitem"
                      data-testid="counter-back-to-menu-btn"
                      onClick={() => {
                        setMobileHeaderMenuOpen(false);
                        if (onSwitchPortal) onSwitchPortal('customer');
                        else if (onOpenCustomerMenu) onOpenCustomerMenu();
                      }}
                      className="w-full min-h-[44px] flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-xs font-semibold hover:bg-[var(--ds-surface-elevated)] text-[var(--ds-text)] cursor-pointer text-left"
                    >
                      <Home className="w-4 h-4 shrink-0 text-[var(--ds-accent-text)]" />
                      <span className="truncate">Customer Menu (Main Website)</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      data-testid="counter-switch-app-btn"
                      onClick={() => {
                        setMobileHeaderMenuOpen(false);
                        setPortalSwitcherOpen(true);
                      }}
                      className="w-full min-h-[44px] flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-xs font-semibold hover:bg-[var(--ds-surface-elevated)] text-[var(--ds-text)] cursor-pointer text-left"
                    >
                      <LayoutGrid className="w-4 h-4 shrink-0 text-[var(--ds-accent-text)]" />
                      <span className="truncate">Switch App (All Portals)</span>
                    </button>
                  </>
                )}
              </div>
            </>
          )}
        </div>
      </header>

          {/* ROW 2: Live Shift Pill + Sync Status + WiFi / Sync Trigger */}
          <div className="flex items-center justify-between gap-2 px-3.5 py-1.5">
            <div className="flex items-center gap-2 min-w-0 flex-wrap">
              <button
                type="button"
                onClick={() => {
                  if (!audioUnlocked && !shiftStarted) {
                    void handleStartShift();
                  } else {
                    void flushSyncQueue(true);
                  }
                }}
                className="inline-flex items-center gap-1.5 rounded-full bg-[var(--cpos-l)] text-[var(--cpos-ink-dark)] px-3 py-1.5 text-xs font-bold tabular-nums shadow-xs cursor-pointer active:scale-95 transition"
              >
                <span
                  className={`w-2 h-2 rounded-full ${
                    isOnline ? 'bg-emerald-600' : 'bg-amber-500'
                  }`}
                />
                <span>
                  Shift live · {formatShiftDuration(shiftStartMs, countdownNowMs)}
                </span>
              </button>

              {failedOrderOpsCount > 0 ? (
                <button
                  type="button"
                  onClick={() => void retryFailedOrderSync()}
                  className="px-2.5 py-1 rounded-full bg-rose-500/20 border border-rose-400/50 text-rose-200 text-[11px] font-extrabold underline cursor-pointer"
                >
                  {failedOrderOpsCount} Failed · Retry
                </button>
              ) : (
                pendingSyncCount > 0 && (
                  <span className="px-2.5 py-1 rounded-full bg-amber-400/20 border border-amber-400/40 text-amber-200 text-[11px] font-bold tabular-nums">
                    {pendingSyncCount} Queued
                  </span>
                )
              )}
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                aria-label={isOnline ? 'WiFi Online — Sync Now' : 'Offline — Queuing Locally'}
                title={
                  isOnline
                    ? isSyncing
                      ? 'Syncing with Admin...'
                      : 'Online · Tap to sync now'
                    : 'Offline · Orders saved locally'
                }
                onClick={() =>
                  void flushSyncQueue(true).then(() => {
                    void refreshOrdersNow();
                    pushToast(
                      'info',
                      isOnline ? 'Synced live with Admin.' : 'Offline — queued locally.',
                    );
                  })
                }
                className={`cpos-ib ${isOnline ? 'is-on' : '!border-amber-400 !text-amber-300'}`}
              >
                <svg viewBox="0 0 24 24" className="w-[19px] h-[19px]" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M2 9a15 15 0 0 1 20 0M5.5 13a10 10 0 0 1 13 0M9 16.5a5 5 0 0 1 6 0M12 20h.1" />
                </svg>
              </button>
            </div>
          </div>

      {/* Pairing ishara: band ya pending device ka sync ruka hai, order cache mein mehfooz */}
      {(pairingState.status === 'pending' || pairingState.status === 'revoked') && (
        <div className="px-3 pt-3" data-testid="counter-pairing-banner">
          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2.5 text-[13px] font-semibold text-amber-800 dark:text-amber-200">
            <span className="min-w-0 flex-1">
              {pairingState.status === 'pending'
                ? 'Device pairing Admin approve ka intezaar kar raha hai. Order cache mein save ho rahe hain, approve hote hi sync ho jayenge.'
                : 'Ye device Admin ne band kar diya hai, sync ruka hai. Order cache mein mehfooz hain, Admin se naya pairing code lo.'}
            </span>
            <button
              type="button"
              className="min-h-[44px] rounded-lg bg-amber-600 px-3 text-[13px] font-bold text-white cursor-pointer"
              onClick={() => setPairingModalOpen(true)}
            >
              Pairing Kholo
            </button>
          </div>
        </div>
      )}

      {/* Offline POS ishara: sirf baqi count, total sale Counter par nahi */}
      {(offlineSummary.pending > 0 ||
        offlineSummary.deadLetter > 0 ||
        offlineSummary.otherOwner > 0 ||
        !isOnline) && (
        <div className="px-3 pt-3 space-y-2" data-testid="counter-offline-banner">
          {(!isOnline || offlineSummary.pending > 0) && (
            <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2.5 text-[13px] font-semibold text-amber-800 dark:text-amber-200">
              {isOnline
                ? `${offlineSummary.pending} offline record Admin ko sync ho rahe hain, baqi ${offlineSummary.pending} hain.`
                : `Network nahi hai. Order phone mein save hota rahega, ${offlineSummary.pending} record baqi hain, network aate hi Admin ko khud sync ho jayenge.`}
            </div>
          )}
          {(offlineSummary.deadLetter > 0 || offlineSummary.otherOwner > 0) && (
            <div className="flex flex-wrap items-center gap-2 rounded-xl border border-rose-500/50 bg-rose-500/10 px-3 py-2.5 text-[13px] font-semibold text-rose-800 dark:text-rose-200">
              <span className="min-w-0 flex-1">
                {offlineSummary.deadLetter + offlineSummary.otherOwner} offline record sync ruk
                gaya hai, phone par mehfooz hai, delete nahi hua. Admin ko batao.
              </span>
              <button
                type="button"
                className="min-h-[44px] rounded-lg bg-rose-600 px-3 text-[13px] font-bold text-white"
                onClick={async () => {
                  if (!user?.uid) {
                    pushToast('error', 'Pehle login karo, phir retry hoga.');
                    return;
                  }
                  const count = await requeueDeadLetterOps(
                    user.uid,
                    operatorName || adminProfile?.name,
                  );
                  pushToast(
                    'info',
                    count > 0
                      ? `${count} record dobara sync ke liye tayyar hai.`
                      : 'Retry ke liye koi ruka record nahi mila.',
                  );
                  if (isOnline) void flushSyncQueue(true);
                }}
              >
                Dobara Try Karo
              </button>
            </div>
          )}
        </div>
      )}

      {/* Printer na ho to print baqi, kaam ruka nahi (English + Urdu script) */}
      {printPendingEntries.length > 0 && (
        <div className="px-3 pt-3" data-testid="counter-print-pending-banner">
          <div className="flex flex-wrap items-center gap-3 rounded-xl border border-amber-500/50 bg-amber-500/10 px-3 py-3 text-amber-900 dark:text-amber-100">
            <div className="min-w-0 flex-1">
              <div className="text-[15px] font-black leading-snug">
                {printPendingBannerText(printPendingEntries.length).en}
              </div>
              <div dir="rtl" lang="ur" className="text-[15px] font-bold leading-relaxed text-right">
                {printPendingBannerText(printPendingEntries.length).ur}
              </div>
              <div className="mt-1 text-[12px] font-semibold opacity-80">
                {printPendingEntries
                  .map((entry) => `#${entry.orderNumber} ${entry.slipType === 'bill' ? 'Bill' : 'Kitchen'}`)
                  .join(' · ')}
              </div>
            </div>
            <button
              type="button"
              data-testid="counter-print-pending-retry"
              className="min-h-[52px] shrink-0 rounded-xl bg-amber-600 px-4 text-[15px] font-black text-white cursor-pointer"
              onClick={() => void drainPendingPrints(true)}
            >
              Print now / ابھی پرنٹ کریں
            </button>
          </div>
        </div>
      )}

      {/* Bill printer ko gaya, kagaz pakka nahi: staff confirm kare tab printed */}
      {pendingBillConfirm && (
        <div className="px-3 pt-3" data-testid="counter-bill-confirm-bar">
          <div className="flex flex-wrap items-center gap-3 rounded-xl border border-sky-500/50 bg-sky-500/10 px-3 py-3 text-sky-950 dark:text-sky-100">
            <div className="min-w-0 flex-1">
              <div className="text-[15px] font-black leading-snug">
                Bill #{pendingBillConfirm.orderNumber} sent to printer. Did the paper come out?
              </div>
              <div dir="rtl" lang="ur" className="text-[15px] font-bold leading-relaxed text-right">
                بل پرنٹر کو بھیج دیا گیا ہے۔ کیا کاغذ نکل آیا؟
              </div>
            </div>
            <button
              type="button"
              data-testid="counter-bill-confirm-printed"
              disabled={billConfirmBusy}
              className="min-h-[52px] shrink-0 rounded-xl bg-emerald-600 px-4 text-[15px] font-black text-white cursor-pointer disabled:opacity-60"
              onClick={() => {
                if (billConfirmBusy) return;
                setBillConfirmBusy(true);
                void handlePrintBillWithClaim(
                  {id: pendingBillConfirm.tableId},
                  pendingBillConfirm.order,
                  'confirm_sent_printed',
                  {showConfirmBar: true},
                )
                  .then((result) => {
                    if (result.status === 'printed') {
                      pushToast('success', `Bill #${pendingBillConfirm.orderNumber} printed confirmed.`);
                    }
                  })
                  .finally(() => setBillConfirmBusy(false));
              }}
            >
              Paper came out / کاغذ نکل آیا
            </button>
            <button
              type="button"
              data-testid="counter-bill-confirm-retry"
              disabled={billConfirmBusy}
              className="min-h-[52px] shrink-0 rounded-xl bg-red-600 px-4 text-[15px] font-black text-white cursor-pointer disabled:opacity-60"
              onClick={() => {
                if (billConfirmBusy) return;
                setBillConfirmBusy(true);
                void handlePrintBillWithClaim(
                  {id: pendingBillConfirm.tableId},
                  pendingBillConfirm.order,
                  'sent_failed_retry',
                  {showConfirmBar: true},
                )
                  .then((result) => {
                    if (result.status === 'failed') {
                      setPendingBillConfirm(null);
                      pushToast(
                        'error',
                        result.message ||
                          'Bill print nahi ho saka. Print pending list mein mehfooz hai.',
                      );
                    }
                  })
                  .finally(() => setBillConfirmBusy(false));
              }}
            >
              No paper, retry / کاغذ نہیں نکلا، دوبارہ
            </button>
          </div>
        </div>
      )}

      {/* One-time background alerts setup checklist (Counter device) */}
      <div className="max-w-[1180px] mx-auto px-3.5 pt-2.5 empty:hidden">
        <PushSetupChecklist
          portal="counter"
          onEnablePush={async () => {
            await handleStartShift();
          }}
        />
      </div>

      {/* MAIN POS WORKSPACE */}
      <main className="max-w-[1180px] mx-auto px-3.5 pt-2 pb-28">
        {counterScreen === 'ai_chat' ? (
          <PortalAiChatBot
            portal="counter"
            mode="board"
            boardClassName="h-[calc(100dvh-190px)] min-h-[450px]"
            onExecuteActions={handleCounterAiActions}
            portalUiOverrides={normalizePortalUiOverrides(settings?.portalUiOverrides)}
            autopilotControls={{
              config: autopilotConfig,
              onChangeConfig: handleUpdateAutopilotConfig,
              onRunNow: () => void runOnlineAutopilotTick(true),
              logs: autopilotLogs,
            }}
            context={{
              orderType,
              activeTablesCount,
              nonTableActiveOrders: nonTableActiveCount,
              cartItemCount,
              isOnline,
              pendingSyncCount,
              selectedTable: selectedTableObj?.number || null,
              menuCatalog: menuItems
                .filter((m) => m.available !== false)
                .slice(0, 140)
                .map((m) => ({name: m.name, pkr: m.pricePkr})),
              activeOrders: orders
                .filter((o) => !o.deletedAt && !['completed', 'delivered', 'cancelled'].includes(o.status))
                .slice(0, 20)
                .map((o) => ({
                  orderNumber: o.orderNumber,
                  channel: o.channel,
                  orderType: o.orderType,
                  status: o.status,
                  table: o.tableLabel || null,
                  customer: o.customerName || null,
                  paymentStatus: o.paymentStatus,
                  paymentVerificationStatus: o.paymentVerificationStatus || null,
                })),
              onlineFreeRidersCount: riders.filter((r) => r.status === 'approved' && r.isOnline).length,
            }}
          />
        ) : (
          <>
            {/* ROW 3: Order Type Segmented Control (Dine-in / Takeaway / Delivery) + Quick Table Picker & Cycler */}
            <div className="flex items-center gap-2 overflow-x-auto no-scrollbar py-1">
              <div role="tablist" aria-label="Order channel" className="cpos-seg shrink-0">
                {(
                  [
                    {id: 'dine_in' as const, label: 'Dine-in'},
                    {id: 'takeaway' as const, label: 'Takeaway'},
                    {id: 'delivery' as const, label: 'Delivery'},
                  ] as const
                ).map((mode) => {
                  const active = orderType === mode.id;
                  return (
                    <button
                      key={mode.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setOrderType(mode.id)}
                      className={active ? 'is-on' : ''}
                    >
                      {mode.label}
                    </button>
                  );
                })}
              </div>

              <div className="cpos-tbl-picker">
                <button
                  type="button"
                  onClick={() => {
                    setTablePickMode('pick');
                    setPosSheet('tables');
                  }}
                  className="h-full px-3 bg-transparent border-0 text-[13px] font-bold text-[var(--cpos-text)] whitespace-nowrap cursor-pointer"
                >
                  Table{' '}
                  <span className="text-[var(--cpos-g)] font-extrabold">
                    {selectedTableObj ? `${selectedTableObj.number}` : 'pick'}
                  </span>
                  {selectedTableObj && (
                    <span className="text-[11px] opacity-80 ml-1">({activeGuestsValue}g)</span>
                  )}{' '}
                  ▾
                </button>
                <button
                  type="button"
                  aria-label="Next table"
                  title="Cycle to next table"
                  onClick={handleCycleNextTable}
                  className="w-9 h-full border-0 border-l border-[var(--cpos-line)] bg-transparent hover:bg-white/10 text-[var(--cpos-text)] text-xl font-bold grid place-items-center cursor-pointer"
                >
                  ›
                </button>
              </div>
            </div>

            {/* ROW 4: Search Menu Items + Quick Scan / WhatsApp Import Button */}
            <div className="flex items-center gap-2 mt-2">
              <label className="cpos-search">
                <Search className={`w-[18px] h-[18px] shrink-0 ${ui.muted}`} />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search menu items..."
                  autoComplete="off"
                  className="flex-1 min-w-0 bg-transparent border-0 outline-none text-[14px] text-[var(--cpos-text)] placeholder:text-[var(--cpos-muted)]"
                />
                {searchQuery && (
                  <button
                    type="button"
                    aria-label="Clear search"
                    onClick={() => setSearchQuery('')}
                    className="w-6 h-6 rounded-full bg-white/15 text-xs font-extrabold grid place-items-center cursor-pointer"
                  >
                    ×
                  </button>
                )}
              </label>
              <button
                type="button"
                aria-label="Quick WhatsApp or Direct Order"
                title="Import WhatsApp Order"
                onClick={() => setWhatsappBotOpen(true)}
                className="cpos-ib !w-[48px] !h-[50px] !rounded-[14px]"
              >
                <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M3 8V3h5M16 3h5v5M3 16v5h5M16 21h5v-5M8 12h8" />
                </svg>
              </button>
            </div>

        {/* Team O rush mode + ghalti wapas */}
        <div className="flex gap-2 pt-3">
          <button
            type="button"
            data-testid="counter-rush-toggle"
            aria-pressed={rushMode}
            onClick={() => {
              const next = !rushMode;
              setRushMode(next);
              saveCounterRushMode(next);
            }}
            className={`flex-1 min-h-[52px] rounded-xl border text-sm font-extrabold cursor-pointer ${rushMode ? 'bg-[var(--ds-accent)] border-[var(--ds-accent)] text-white' : `${ui.surface} ${ui.border}`}`}
          >
            {rushMode ? 'Rush Mode ON / رش موڈ آن' : 'Rush Mode / رش موڈ'}
          </button>
          <button
            type="button"
            data-testid="counter-undo-cart"
            disabled={cartHistory.length === 0}
            onClick={handleUndoCart}
            className={`flex-1 min-h-[52px] rounded-xl border text-sm font-extrabold cursor-pointer disabled:opacity-40 ${ui.surface} ${ui.border}`}
          >
            Undo / واپس
          </button>
        </div>

            {/* Compact Customer Details Strip when Takeaway / Delivery is selected */}
            {orderType !== 'dine_in' && (
              <div className={`mt-2.5 p-2.5 rounded-[14px] border ${ui.surface}`}>
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="text"
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    placeholder="Customer Name *"
                    className={`w-full px-3 py-2 rounded-xl border text-[13px] outline-none ${ui.input}`}
                  />
                  <input
                    type="tel"
                    value={customerPhone}
                    onChange={(e) => setCustomerPhone(e.target.value)}
                    placeholder="Phone (03XXXXXXXXX) *"
                    className={`w-full px-3 py-2 rounded-xl border text-[13px] outline-none ${ui.input}`}
                  />
                  {orderType === 'delivery' && (
                    <input
                      type="text"
                      value={deliveryAddress}
                      onChange={(e) => setDeliveryAddress(e.target.value)}
                      placeholder="Delivery Address *"
                      className={`col-span-2 w-full px-3 py-2 rounded-xl border text-[13px] outline-none ${ui.input}`}
                    />
                  )}
                </div>
              </div>
            )}

            {/* Occupied Table Resume / Add-On Context Strip */}
            {orderType === 'dine_in' && activeAddOnTable && (
              <div className="mt-2.5 px-3.5 py-2.5 rounded-[14px] border border-[var(--cpos-g-border)] bg-[var(--cpos-g-soft)] flex items-center justify-between gap-2 flex-wrap">
                <button
                  type="button"
                  onClick={() => setPosSheet('table_bill')}
                  className="min-w-0 text-left cursor-pointer"
                >
                  <div className="text-xs font-extrabold text-[var(--cpos-g)]">
                    Table {activeAddOnTable.table.number} Active · #{activeAddOnTable.order.orderNumber}
                  </div>
                  <div className="text-[11px] font-semibold opacity-90 tabular-nums">
                    Running Bill: {formatPkr(activeAddOnTable.order.totalPkr)}
                    {cartItemCount > 0
                      ? ` + ${formatPkr(cartSubtotal)} new = ${formatPkr(
                          activeAddOnTable.order.totalPkr + cartSubtotal,
                        )}`
                      : ' · Tap dishes to add or View Bill / Free'}
                  </div>
                </button>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setPosSheet('table_bill')}
                    className="px-2.5 py-1.5 rounded-lg bg-[var(--cpos-g)] text-[var(--cpos-ink-dark)] text-[11px] font-extrabold cursor-pointer"
                  >
                    View Bill / Free
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAddOnTableId(null);
                      setSelectedTableId('');
                      setCart([]);
                    }}
                    className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold cursor-pointer ${ui.neutralBtn}`}
                  >
                    Unselect
                  </button>
                </div>
              </div>
            )}

            {/* ROW 5: Horizontal Scrollable Category Pills */}
            <div className="flex gap-2 overflow-x-auto pt-3 pb-2 no-scrollbar">
              {categories.map((cat) => {
                const active = selectedCategory === cat;
                const displayCat = cat === 'All Menu' ? 'All' : cat;
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setSelectedCategory(cat)}
                    className={`cpos-cat-pill ${active ? 'is-on' : ''}`}
                  >
                    {displayCat}
                  </button>
                );
              })}
            </div>

            {/* MAIN RESPONSIVE DISH CARDS GRID */}
            {filteredMenu.length === 0 ? (
              <div className={`mt-3 rounded-2xl border p-8 text-center ${ui.surface}`}>
                <h3 className="text-sm font-extrabold">Koi item nahi mila</h3>
                <p className={`text-xs mt-1 ${ui.muted}`}>
                  Try searching another dish name or category.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3.5 mt-1.5">
                {filteredMenu.map((item) => {
                  const qty = cartQtyByItemId.get(item.id) || 0;
                  const options = getSelectableDishOptions(item);
                  const hasVariants = options.length > 0;
                  const displayImg = resolveDishDisplayImage(item);
                  const catLabel = String(item.categoryName || 'Specials');
                  return (
                    <div
                      key={item.id}
                      className={`cpos-dish-card ${qty > 0 ? 'in-cart' : ''}`}
                    >
                      <div
                        role="button"
                        tabIndex={0}
                        onClick={() => handleTapDish(item)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            handleTapDish(item);
                          }
                        }}
                        className="cpos-dish-pic cursor-pointer select-none"
                      >
                        <img
                          src={displayImg}
                          alt={item.name}
                          loading="lazy"
                          onError={(e) => {
                            const img = e.currentTarget;
                            if (!img.dataset.fallbackUsed) {
                              img.dataset.fallbackUsed = '1';
                              img.src = resolveDishFallbackImage(item);
                            }
                          }}
                          className="w-full h-full object-cover"
                        />

                        {hasVariants && (
                          <span className="absolute top-2 left-2 px-2 py-0.5 rounded-full bg-[var(--cpos-badge-dark)] border border-white/15 text-white text-[10px] font-bold">
                            {options.length} options
                          </span>
                        )}

                        {qty > 0 && !hasVariants && (
                          <button
                            type="button"
                            aria-label={`Decrease ${item.name}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              updateCartSimpleItemQty(item, -1);
                            }}
                            className="absolute left-2 bottom-2 w-[44px] h-[44px] rounded-[10px] bg-[var(--cpos-badge-dark)] border border-white/25 text-white grid place-items-center cursor-pointer active:scale-90"
                          >
                            <Minus className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          aria-label={`Add ${item.name}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            handleTapDish(item);
                          }}
                          className="absolute right-2 bottom-2 min-w-[44px] h-[44px] px-2 rounded-[11px] bg-[var(--cpos-g)] hover:bg-[var(--cpos-g-hover)] text-[var(--cpos-ink-dark)] text-[15px] font-black grid place-items-center shadow-md cursor-pointer active:scale-90 tabular-nums"
                        >
                          {qty > 0 ? qty : <Plus className="w-4 h-4 stroke-[2.6]" />}
                        </button>
                      </div>

                      <button
                        type="button"
                        onClick={() => handleTapDish(item)}
                        className="p-3 text-left flex-1 flex flex-col justify-between bg-transparent border-0 cursor-pointer"
                      >
                        <div>
                          <div className="text-[14px] font-bold leading-snug line-clamp-2 text-[var(--cpos-text)]">
                            {item.name}
                          </div>
                          <div className={`text-[11px] mt-0.5 truncate ${ui.muted}`}>
                            {catLabel}
                          </div>
                        </div>
                        <b className="block mt-1.5 text-[var(--cpos-g)] text-[15px] font-extrabold tabular-nums">
                          {formatPkr(item.pricePkr)}
                        </b>
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </>
        )}
      </main>

      {/* FLOATING MINT-EMERALD "View order / Table Bill" BOTTOM BAR */}
      <AnimatePresence>
        {showFloatingOrderBar && (
          <motion.div
            initial={{opacity: 0, y: 24, scale: 0.97}}
            animate={{opacity: 1, y: 0, scale: 1}}
            exit={{opacity: 0, y: 20, scale: 0.97}}
            transition={DS_SPRING_SNAPPY}
            className="fixed bottom-[72px] left-1/2 -translate-x-1/2 w-[calc(100%-24px)] max-w-[540px] z-40"
          >
            <button
              type="button"
              onClick={() =>
                setPosSheet(
                  cartItemCount === 0 && orderType === 'dine_in' && selectedTableObj
                    ? 'table_bill'
                    : 'order',
                )
              }
              className="w-full h-[64px] rounded-[18px] bg-[var(--cpos-g)] hover:bg-[var(--cpos-g-hover)] text-[var(--cpos-ink-dark)] px-4.5 shadow-[0_16px_36px_rgba(0,0,0,0.55)] border border-white/30 flex items-center justify-between gap-3 cursor-pointer active:scale-[0.99] transition"
            >
              <span className="min-w-[34px] h-[34px] px-2.5 rounded-xl bg-[var(--cpos-ink-pill)] text-[var(--cpos-ink-dark)] text-[15px] font-black grid place-items-center tabular-nums">
                {floatingBarCount}
              </span>
              <span className="text-center leading-tight">
                <strong className="block text-[15px] font-black">
                  {cartItemCount > 0 ? 'View order' : `Table ${selectedTableObj?.number || ''} Bill`}
                </strong>
                <small className="block text-[11px] font-bold opacity-80">
                  {cartItemCount > 0
                    ? `tap to review${
                        orderType === 'dine_in' && selectedTableObj
                          ? ` · Table ${selectedTableObj.number}`
                          : ` · ${orderTypeToLabel(orderType)}`
                      }`
                    : 'tap for bill, print, add item & free'}
                </small>
              </span>
              <strong className="text-[16px] font-black tabular-nums whitespace-nowrap">
                {formatPkr(floatingBarTotal)}
              </strong>
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* MODAL 1: FULL-SCREEN HORIZONTAL SWIPE ORDERS PIPELINE (ONLINE ORDERS ONLY) */}
      {ordersModalOpen && (
        <div className={`fixed inset-0 z-50 flex flex-col ${ui.modalBg}`}>
          <div className={`flex items-center justify-between gap-2 px-4 py-3.5 border-b ${ui.glass}`}>
            <div>
              <h3 className="text-base font-extrabold">Orders Pipeline</h3>
              <p className={`text-[11px] ${ui.muted}`}>
                Online Orders Only: New → Preparing → Ready → On Way → COD Collect (Local POS &amp; Table bills stay in Tables)
              </p>
            </div>
            <button
              type="button"
              aria-label="Close Orders Pipeline"
              onClick={() => setOrdersModalOpen(false)}
              className={`w-[34px] h-[34px] rounded-[11px] border flex items-center justify-center font-extrabold cursor-pointer ${ui.surface} ${ui.border}`}
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Deep-linked Order Banner when opened via Push Notification */}
          {highlightedOrderId && (
            <div className="px-4 py-2 bg-amber-500/15 border-b border-amber-500/40 text-xs font-bold text-amber-300 flex items-center justify-between gap-2 shrink-0">
              <span>
                Focused Order from Notification:{' '}
                {orders.find((o) => o.id === highlightedOrderId)?.orderNumber || highlightedOrderId}
              </span>
              <button
                type="button"
                onClick={() => setHighlightedOrderId(null)}
                className="px-2 py-0.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 text-[11px] font-extrabold cursor-pointer"
              >
                Clear
              </button>
            </div>
          )}

          {/* Stage Tabs (Tables stay exclusively in bottom navigation) */}
          <div className={`flex gap-1.5 overflow-x-auto px-3.5 py-2.5 border-b shrink-0 no-scrollbar ${ui.border}`}>
            {PIPELINE_TABS.map((tab) => {
              const active = ordersStageTab === tab.id;
              const cnt = stageBuckets[tab.id].length;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => scrollToStagePane(tab.id)}
                  className={`shrink-0 inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border text-xs font-extrabold whitespace-nowrap cursor-pointer ${
                    active
                      ? 'bg-[var(--ds-accent)] border-[var(--ds-accent)] text-white'
                      : `${ui.surface} ${ui.border}`
                  }`}
                >
                  <span>{tab.label}</span>
                  <span
                    className={`px-1.5 py-0.2 rounded-full text-[10px] font-black ${
                      active ? 'bg-black/25 text-white' : ui.elevated
                    }`}
                  >
                    {cnt}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Horizontal Snap Swipe Track */}
          <div
            ref={swipeTrackRef}
            className="flex flex-1 overflow-x-auto overflow-y-hidden snap-x snap-mandatory gap-3 px-3.5 py-3 no-scrollbar"
          >
            {(
              [
                {id: 'new' as const, title: 'New Orders', badgeCls: 'bg-[var(--ds-warning)]/20 text-[var(--ds-warning)]'},
                {id: 'preparing' as const, title: 'Preparing (Kitchen)', badgeCls: 'bg-[var(--ds-accent)]/20 text-[var(--ds-accent-text)]'},
                {id: 'ready' as const, title: 'Ready for Dispatch', badgeCls: 'bg-[var(--ds-success)]/20 text-[var(--ds-success)]'},
                {id: 'on_way' as const, title: 'On Way (With Rider)', badgeCls: 'bg-[var(--ds-accent)]/20 text-[var(--ds-accent-text)]'},
                {id: 'cod_unpaid' as const, title: 'COD Cash Pending', badgeCls: 'bg-[var(--ds-warning)]/20 text-[var(--ds-warning)]'},
              ] as const
            ).map((pane) => {
              const list = stageBuckets[pane.id];
              return (
                <section
                  key={pane.id}
                  data-pane={pane.id}
                  className={`shrink-0 w-[92%] max-w-[440px] md:w-[360px] h-full flex flex-col snap-start rounded-[20px] border overflow-hidden ${ui.paneCard}`}
                >
                  <div className={`flex items-center justify-between px-3.5 py-3 border-b text-[13px] font-extrabold ${ui.elevated} ${ui.border}`}>
                    <strong>{pane.title}</strong>
                    <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-extrabold ${pane.badgeCls}`}>
                      {list.length}
                    </span>
                  </div>
                  <div className="flex-1 overflow-y-auto p-3">
                    {list.length === 0 ? (
                      <div className={`text-center py-10 text-xs ${ui.muted}`}>
                        No {pane.title.toLowerCase()} right now.
                      </div>
                    ) : (
                      list.map((ord) => renderPipelineOrderCard(ord, pane.id))
                    )}
                  </div>
                </section>
              );
            })}

          </div>
        </div>
      )}

      {/* MODAL 2 & 3: UNIFIED TABLES MANAGER PANEL (Floor tabs, search, status chips, orphan handling, transfer/merge/split/move, force-free, repair) */}
      <CounterTablesPanel
        open={tablesModalOpen || Boolean(tableDetailId)}
        onClose={() => {
          setTablesModalOpen(false);
          setTableDetailId(null);
        }}
        tables={tables}
        floors={floors}
        orders={effectiveOrders}
        cartCount={cart.length}
        selectedTableId={selectedTableId}
        staffRecord={resolveCounterStaffRecord({
          currentAuthRecord,
          authorizedEmails,
          userEmail: user?.email,
          adminProfile,
        })}
        isOwner={Boolean(isOwner)}
        actorEmail={user?.email || adminProfile?.email || 'counter'}
        operatorName={operatorName}
        isDark={themeMode === 'dark'}
        initialFocusTableId={tableDetailId}
        printingOrderId={printingBillOrderId}
        onStartOrderForTable={(tbl) => {
          setAddOnTableId(null);
          setOrderType('dine_in');
          setSelectedTableId(tbl.id);
          setGuestCount(tbl.seats || 2);
          pushToast('info', `Selected ${tbl.label || `Table T${tbl.number}`} — pick items to start order.`);
        }}
        menuItems={menuItems}
        onAddItemsToTableOrder={handleAddItemsToTableOrder}
        onPrintBill={handlePrintBillWithClaim}
        onSendCartToTable={async (tbl) => {
          setOrderType('dine_in');
          setSelectedTableId(tbl.id);
          await submitCounterOrder('kitchen', tbl.id);
        }}
        onPrintSlip={async (ord, type, duplicate = false) => {
          if (type === 'bill') {
            await printBillViaClaim(ord);
            return;
          }
          await triggerSlipPrint(ord, type, duplicate);
        }}
        onSettleTable={handleSettleTableUnified}
        onBumpTable={(tbl, ord) => {
          setBumpTarget({tableLabel: tbl.label || `T${tbl.number}`, order: ord});
          setBumpReason('customer_walked_out');
          setBumpNotes('');
        }}
        onMarkServed={handleMarkTableServedUnified}
        onTransferTable={async (fromTbl, toTbl, ord) => {
          const nowIso = new Date().toISOString();
          await safeUpdateDoc('orders', resolveOrderDocId(ord), {
            tableId: toTbl.id,
            tableLabel: toTbl.label || `Table ${toTbl.number}`,
            updatedAt: nowIso,
          });
          await safeUpdateDoc('tables', toTbl.id, {
            status: 'occupied',
            activeOrderId: resolveOrderDocId(ord),
            guestCount: fromTbl.guestCount || ord.guestCount || 2,
            serverName: operatorName,
            updatedAt: nowIso,
          });
          await safeUpdateDoc('tables', fromTbl.id, {
            status: 'free',
            activeOrderId: '',
            guestCount: 0,
            serverName: '',
            updatedAt: nowIso,
          });
          pushToast('success', `Transferred #${ord.orderNumber} from T${fromTbl.number} to T${toTbl.number}.`);
        }}
        onLocalTableUpdate={async (tblId, patch) => {
          await safeUpdateDoc('tables', tblId, {
            ...patch,
            updatedAt: new Date().toISOString(),
          });
        }}
        onCreateTable={async (record) => {
          await safeSetDoc('tables', record.id, record as unknown as Record<string, unknown>);
        }}
        canDeleteTables={Boolean(isOwner || isAuthorizedAdmin)}
        onDeleteTable={
          isOwner || isAuthorizedAdmin
            ? async (tblId) => {
                await safeDeleteDoc('tables', tblId);
              }
            : undefined
        }
        onPatchLocalTables={patchLocalTables}
        onRefreshOps={async () => {
          await refreshOrdersNow();
        }}
        pushToast={pushToast}
      />

      {/* MODAL 4: BUMP REASON MODAL */}
      {bumpTarget && (
        <div
          className={`fixed inset-0 z-[80] ${ui.backdrop} backdrop-blur-sm flex items-end sm:items-center justify-center sm:p-4`}
          onClick={() => setBumpTarget(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className={`w-full max-w-[480px] rounded-t-[24px] sm:rounded-[24px] border flex flex-col overflow-hidden ${ui.modalBg} ${ui.border}`}
          >
            <div className={`flex items-center justify-between px-4 py-3.5 border-b ${ui.glass}`}>
              <div>
                <h3 className="text-base font-extrabold">Bump {bumpTarget.tableLabel}</h3>
                <p className={`text-[11px] ${ui.muted}`}>
                  {formatPkr(bumpTarget.order.totalPkr)} • Removed from Counter &amp; logged to Admin
                </p>
              </div>
              <button
                type="button"
                aria-label="Close Bump Modal"
                onClick={() => setBumpTarget(null)}
                className={`w-[34px] h-[34px] rounded-[11px] border flex items-center justify-center cursor-pointer ${ui.surface} ${ui.border}`}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 space-y-3">
              <div>
                <div className={`text-[11px] font-bold mb-1.5 ${ui.muted}`}>Quick Reason</div>
                <div className="grid grid-cols-2 gap-2">
                  {BUMP_QUICK_REASONS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => {
                        setBumpReason(preset.reason);
                        setBumpNotes(preset.note);
                      }}
                      className={`py-2 px-2.5 rounded-xl border text-xs font-extrabold cursor-pointer ${
                        bumpNotes === preset.note
                          ? 'bg-[var(--cpos-g)] border-[var(--cpos-g)] text-[var(--cpos-ink-dark)]'
                          : `${ui.surface} ${ui.border}`
                      }`}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div className={`text-[11px] font-bold mb-1.5 ${ui.muted}`}>
                  Reason Details (Required)
                </div>
                <textarea
                  rows={3}
                  value={bumpNotes}
                  onChange={(e) => setBumpNotes(e.target.value)}
                  placeholder="Write why this table/order was not completed..."
                  className={`w-full px-3 py-2 rounded-xl border text-[13px] outline-none ${ui.input}`}
                />
              </div>
            </div>

            <div className={`p-3.5 border-t grid grid-cols-2 gap-2 ${ui.glass}`}>
              <button
                type="button"
                onClick={() => setBumpTarget(null)}
                className={`py-2.5 rounded-[13px] font-extrabold text-xs cursor-pointer ${ui.neutralBtn}`}
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={bumpingSubmitting}
                onClick={() => void handleConfirmBump()}
                className="py-2.5 rounded-[13px] bg-[var(--ds-danger)] text-white font-extrabold text-xs shadow-[0_3px_0_var(--ds-danger)] disabled:opacity-60 cursor-pointer"
              >
                {bumpingSubmitting ? 'Bumping...' : 'Confirm Bump'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 5: VARIANT PICKER */}
      {variantPickerItem && (
        <div
          className={`fixed inset-0 z-[75] ${ui.backdrop} backdrop-blur-sm flex items-end sm:items-center justify-center sm:p-4`}
          onClick={() => setVariantPickerItem(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className={`w-full max-w-[460px] max-h-[80vh] rounded-t-[24px] sm:rounded-[24px] border flex flex-col overflow-hidden cpos-sheet-navy`}
          >
            <div className="flex items-center justify-between px-4 py-3.5 border-b border-white/15">
              <div>
                <h3 className="text-base font-extrabold text-white">{variantPickerItem.name}</h3>
                <p className="text-[11px] text-blue-200/80">Choose size or variant</p>
              </div>
              <button
                type="button"
                onClick={() => setVariantPickerItem(null)}
                className="cpos-ib !bg-[var(--cpos-sheet-btn)] !border-[var(--cpos-sheet-line)] !text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 overflow-y-auto space-y-2">
              {getSelectableDishOptions(variantPickerItem).map((opt) => (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => {
                    addItemToCart(variantPickerItem, opt.variant || undefined);
                    setVariantPickerItem(null);
                  }}
                  className="w-full flex items-center justify-between px-4 py-3.5 rounded-[14px] border border-[var(--cpos-sheet-line)] bg-[var(--cpos-field-deep)] hover:border-[var(--cpos-g)] text-[13px] font-extrabold text-white cursor-pointer transition"
                >
                  <span>{opt.label}</span>
                  <span className="text-[var(--cpos-g)] tabular-nums">
                    {formatPkr(opt.pricePkr)}
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* MODAL 6: INTERACTIVE COUNTER POS SHEETS (Floor Tables, Seat Guests, Order & Tab, Settle, Customer Phone, Direct Order, About) */}
      <CounterPosSheets
        view={posSheet}
        onChangeView={setPosSheet}
        onClose={() => {
          setPosSheet(null);
          setTablePickMode('pick');
        }}
        tablePickMode={tablePickMode}
        onChangeTablePickMode={setTablePickMode}
        tables={sortedTables}
        floors={floors}
        orders={effectiveOrders}
        selectedTable={selectedTableObj}
        activeTableOrder={selectedTableActiveOrder}
        onPickFloorTable={(tbl, existingOrd) => {
          void handlePickFloorTable(tbl, existingOrd);
        }}
        onOpenAdvancedTablesModal={() => setTablesModalOpen(true)}
        onAddItemsToTableFromSheet={handleAddItemsToTableFromSheet}
        onFreeOrphanTable={handleFreeOrphanTableUnified}
        guestCount={activeGuestsValue}
        onChangeGuestCount={(cnt) => setGuestCount(cnt)}
        serverDraft={seatServerDraft}
        onChangeServerDraft={setSeatServerDraft}
        onConfirmOpenSeatTab={handleConfirmOpenSeatTab}
        orderType={orderType}
        onChangeOrderType={setOrderType}
        cart={cart}
        cartItemCount={cartItemCount}
        cartSubtotal={cartSubtotal}
        deliveryFeePkr={deliveryFeePkr}
        cartTotal={cartTotal}
        onUpdateCartLineQty={updateCartLineQty}
        onClearCart={() => setCart([])}
        onAddCustomLineItem={handleAddCustomLineItem}
        menuItems={menuItems}
        onQuickAddMenuItem={handleTapDish}
        customerName={customerName}
        onChangeCustomerName={setCustomerName}
        customerPhone={customerPhone}
        onChangeCustomerPhone={setCustomerPhone}
        deliveryAddress={deliveryAddress}
        onChangeDeliveryAddress={setDeliveryAddress}
        orderNote={orderNote}
        onChangeOrderNote={setOrderNote}
        posPayStatus={posPayStatus}
        onChangePosPayStatus={setPosPayStatus}
        submittingOrder={submittingOrder}
        onFireOrSubmitOrder={(opts) =>
          submitCounterOrder(opts.slipType, undefined, {
            discountPkr: opts.discountPkr,
            paymentMethodOverride: opts.paymentMethodOverride,
            printBothKitchenAndBill: opts.printBothKitchenAndBill,
          })
        }
        onPrintExistingOrderSlip={async (ord, type, duplicate = false) => {
          await triggerSlipPrint(ord, type, duplicate);
        }}
        onMarkTableServed={handleMarkTableServedUnified}
        onSettleOccupiedTable={handleSettleTableUnified}
        onRequestCancelOrBumpTable={(tbl, ord) => {
          setBumpTarget({tableLabel: tbl.label || `T${tbl.number}`, order: ord});
          setBumpReason('customer_walked_out');
          setBumpNotes('');
        }}
        buildVersion={String(import.meta.env.VITE_BUILD_VERSION || 'v1.0')}
        printModeLabel={`${printMode} · ${paperWidth}`}
        isOnline={isOnline}
        pendingSyncCount={pendingSyncCount}
        onCheckUpdatesAndSync={async () => {
          await flushSyncQueue(true);
          await refreshOrdersNow();
          pushToast('success', 'Latest menu, orders, and sync state verified.');
        }}
        pushToast={pushToast}
      />

      {/* MODAL 7: ASSIGN RIDER */}
      {assignRiderOrder && (
        <div
          className={`fixed inset-0 z-[60] ${ui.backdrop} backdrop-blur-sm flex items-end sm:items-center justify-center sm:p-4`}
          onClick={() => setAssignRiderOrder(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className={`w-full max-w-[460px] max-h-[82vh] rounded-t-[24px] sm:rounded-[24px] border flex flex-col overflow-hidden ${ui.modalBg} ${ui.border}`}
          >
            <div className={`flex items-center justify-between px-4 py-3.5 border-b ${ui.glass}`}>
              <div>
                <h3 className="text-base font-extrabold">Assign Delivery Rider</h3>
                <p className={`text-[11px] ${ui.muted}`}>
                  Order #{assignRiderOrder.orderNumber} · {formatPkr(assignRiderOrder.totalPkr)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAssignRiderOrder(null)}
                className={`w-[34px] h-[34px] rounded-[11px] border flex items-center justify-center cursor-pointer ${ui.surface} ${ui.border}`}
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 overflow-y-auto space-y-2">
              {riders.length === 0 ? (
                <div className={`text-center py-8 text-xs ${ui.muted}`}>
                  No delivery riders registered yet.
                </div>
              ) : (
                (() => {
                const activeByRider: Record<string, number> = {};
                for (const a of riderAssignments) {
                  if (a.riderId && !['delivered', 'completed', 'cancelled', 'failed'].includes(String(a.status || '').toLowerCase())) {
                    activeByRider[a.riderId] = (activeByRider[a.riderId] || 0) + 1;
                  }
                }
                const recommended = resolveBestAvailableRider(riders, activeByRider);
                const ordered = recommended
                  ? [recommended, ...riders.filter((r) => r.id !== recommended.id)]
                  : riders;
                return ordered.map((rider: RiderRecord) => {
                  const isRiderOnline = Boolean(rider.isOnline);
                  const isBest = recommended?.id === rider.id;
                  const activeCount = activeByRider[rider.id] || 0;
                  return (
                    <div
                      key={rider.id}
                      className={`flex items-center justify-between gap-2 p-3 rounded-[var(--ds-radius-card)] border ${
                        isBest
                          ? 'border-[var(--ds-accent)] bg-[var(--ds-accent-soft)]'
                          : `${ui.surface} ${ui.border}`
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 text-sm font-semibold">
                          <Bike className="w-4 h-4 text-[var(--ds-accent-text)]" />
                          <span className="truncate">{rider.name}</span>
                          {isBest && (
                            <span className="text-[11px] font-medium text-[var(--ds-accent-text)]">
                              · Best match
                            </span>
                          )}
                        </div>
                        <div className={`text-xs ${ui.muted}`}>
                          {rider.phone} · {isRiderOnline ? 'Online' : 'Offline'} · {activeCount} active
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          const targetOrder = assignRiderOrder;
                          const docId = resolveOrderDocId(targetOrder);
                          const nowIso = new Date().toISOString();
                          setAssignRiderOrder(null);
                          setOptimisticOrderPatches((prev) => ({
                            ...prev,
                            [docId]: {
                              ...(prev[docId] || {}),
                              status:
                                targetOrder.status === 'pending' ||
                                targetOrder.status === 'new' ||
                                targetOrder.status === 'preparing'
                                  ? 'ready'
                                  : targetOrder.status,
                              operationalState: 'ASSIGNED_TO_RIDER',
                              riderId: rider.id,
                              riderName: rider.name,
                              riderPhone: rider.phone,
                              updatedAt: nowIso,
                            },
                          }));
                          void assignRiderToOrder(targetOrder, rider, {allowReassign: true});
                        }}
                        className="min-h-[44px] px-4 rounded-[var(--ds-radius-control)] bg-[var(--ds-primary)] text-[var(--ds-primary-text)] text-xs font-semibold shrink-0 cursor-pointer"
                      >
                        Assign
                      </button>
                    </div>
                  );
                });
              })()
              )}
            </div>
          </div>
        </div>
      )}

      {/* MODAL 8: RIDER LIVE GPS (NO API KEY NEEDED) */}
      {riderGpsOrder && (
        <div
          className={`fixed inset-0 z-[60] ${ui.backdrop} backdrop-blur-sm flex items-end sm:items-center justify-center sm:p-4`}
          onClick={() => setRiderGpsOrder(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className={`w-full max-w-[480px] rounded-t-[24px] sm:rounded-[24px] border flex flex-col overflow-hidden ${ui.modalBg} ${ui.border}`}
          >
            <div className={`flex items-center justify-between px-4 py-3.5 border-b ${ui.glass}`}>
              <div>
                <h3 className="text-base font-extrabold">Rider &amp; Delivery Location</h3>
                <p className={`text-[11px] ${ui.muted}`}>
                  Order #{riderGpsOrder.orderNumber}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setRiderGpsOrder(null)}
                className={`w-[34px] h-[34px] rounded-[11px] border flex items-center justify-center cursor-pointer ${ui.surface} ${ui.border}`}
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 space-y-3">
              {(() => {
                const rider = riderGpsOrder.riderId
                  ? riders.find((r) => r.id === riderGpsOrder.riderId)
                  : undefined;
                const hasRider = isValidLatLng(rider?.lastLat, rider?.lastLng);
                const hasCust =
                  isValidLatLng(riderGpsOrder.deliveryLat, riderGpsOrder.deliveryLng) ||
                  Boolean(riderGpsOrder.locationMapUrl);

                if (!hasRider && !hasCust) {
                  return (
                    <div className={`text-center py-6 text-xs ${ui.muted}`}>
                      No GPS pin shared for this order yet.
                    </div>
                  );
                }

                return (
                  <>
                    {hasCust && (
                      <LocationShareControls
                        theme={isDark ? 'dark' : 'light'}
                        lat={riderGpsOrder.deliveryLat}
                        lng={riderGpsOrder.deliveryLng}
                        mapUrl={
                          normalizeGoogleMapsUrl(
                            riderGpsOrder.locationMapUrl,
                            riderGpsOrder.deliveryLat,
                            riderGpsOrder.deliveryLng,
                          ) || undefined
                        }
                        label="Customer Delivery Pin"
                        orderNumber={riderGpsOrder.orderNumber}
                        onFeedback={(msg) => pushToast('info', msg)}
                      />
                    )}
                    {hasRider && rider && (
                      <LocationShareControls
                        theme={isDark ? 'dark' : 'light'}
                        lat={rider.lastLat}
                        lng={rider.lastLng}
                        timestamp={rider.lastSeenAt}
                        label={`Rider: ${rider.name}`}
                        orderNumber={riderGpsOrder.orderNumber}
                        trackingStatus={
                          getLocationFreshness(rider.lastSeenAt).status === 'live'
                            ? 'live_tracking'
                            : 'single_snapshot'
                        }
                        onFeedback={(msg) => pushToast('info', msg)}
                      />
                    )}
                  </>
                );
              })()}
            </div>
          </div>
        </div>
      )}

      {/* MODAL 9: PROFILE & PRINTER */}
      {profileModalOpen && (
        <div
          className={`fixed inset-0 z-50 ${ui.backdrop} backdrop-blur-sm flex items-end sm:items-center justify-center sm:p-4`}
          onClick={() => setProfileModalOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className={`w-full max-w-[480px] max-h-[90vh] rounded-t-[24px] sm:rounded-[24px] border flex flex-col overflow-hidden ${ui.modalBg} ${ui.border}`}
          >
            <div className={`flex items-center justify-between px-4 py-3.5 border-b ${ui.glass}`}>
              <div className="min-w-0">
                <h3 className="text-base font-extrabold truncate">{operatorName}</h3>
                <p className={`text-[11px] truncate ${ui.muted}`}>
                  {user?.email || 'Approved Counter Staff'}
                </p>
              </div>
              <button
                type="button"
                aria-label="Close Profile"
                onClick={() => setProfileModalOpen(false)}
                className={`w-[34px] h-[34px] rounded-[11px] border flex items-center justify-center cursor-pointer ${ui.surface} ${ui.border}`}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 overflow-y-auto space-y-4">
              {/* Stats Pair */}
              <div className="grid grid-cols-2 gap-2.5">
                <div className={`p-3 rounded-[14px] border text-center ${ui.surface} ${ui.border}`}>
                  <span className={`text-[11px] block ${ui.muted}`}>Running Orders</span>
                  <strong className="text-xl font-black text-[var(--ds-accent-text)] block mt-0.5">
                    {activeTablesCount + nonTableActiveCount}
                  </strong>
                </div>
                <div className={`p-3 rounded-[14px] border text-center ${ui.surface} ${ui.border}`}>
                  <span className={`text-[11px] block ${ui.muted}`}>Queued Sync</span>
                  <strong className="text-xl font-black text-[var(--ds-accent-text)] block mt-0.5">
                    {pendingSyncCount}
                  </strong>
                </div>
              </div>

              <button
                type="button"
                onClick={() => void flushSyncQueue(true).then(() => refreshOrdersNow())}
                className="w-full py-2.5 rounded-[13px] bg-[var(--ds-success)] text-white font-extrabold text-xs shadow-[0_3px_0_var(--ds-success)] flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Sync Queue to Admin Now</span>
              </button>

              {/* Operator Display Name */}
              <div>
                <div className={`text-[11px] font-bold mb-1.5 ${ui.muted}`}>
                  Operator Display Name
                </div>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={operatorDraft}
                    onChange={(e) => setOperatorDraft(e.target.value)}
                    placeholder="Operator Name"
                    className={`flex-1 px-3 py-2 rounded-xl border text-[13px] outline-none ${ui.input}`}
                  />
                  <button
                    type="button"
                    onClick={handleSaveOperatorName}
                    className="px-4 py-2 rounded-[12px] bg-[var(--ds-accent)] text-white font-extrabold text-xs shadow-[0_2px_0_var(--ds-accent-text)] cursor-pointer"
                  >
                    Save
                  </button>
                </div>
              </div>

              {/* Unified RawBT-First Printer Setup Panel */}
              <PrinterSetupPanel
                settings={settings}
                appLabel="Dera Counter POS"
                rawbtStatus={rawbtStatus}
                paperWidth={paperWidth}
                onPaperWidthChange={handleSetPaperWidth}
                connectionMode={printMode}
                onConnectionModeChange={handleSetPrintMode}
                rawbtTransport={rawbtTransport}
                onRawbtTransportChange={handleSetTransport}
                onToast={(type, message) => pushToast(type, message)}
              />

              {/* Appearance Theme */}
              <div>
                <div className={`text-[11px] font-bold mb-1.5 ${ui.muted}`}>
                  Appearance Theme
                </div>
                <div className="grid grid-cols-2 gap-1.5 p-1 rounded-[var(--ds-radius-control)] border bg-[var(--ds-surface-elevated)] border-[var(--ds-border)]">
                  <button
                    type="button"
                    onClick={() => setThemeMode('dark')}
                    className={`py-2 rounded-md text-xs font-semibold cursor-pointer ${
                      themeMode === 'dark'
                        ? 'bg-[var(--ds-primary)] text-[var(--ds-primary-text)]'
                        : `${ui.muted} hover:text-[var(--ds-text)]`
                    }`}
                  >
                    Dark
                  </button>
                  <button
                    type="button"
                    onClick={() => setThemeMode('light')}
                    className={`py-2 rounded-md text-xs font-semibold cursor-pointer ${
                      themeMode === 'light'
                        ? 'bg-[var(--ds-primary)] text-[var(--ds-primary-text)]'
                        : `${ui.muted} hover:text-[var(--ds-text)]`
                    }`}
                  >
                    Light
                  </button>
                </div>
              </div>

              {/* Actions */}
              <div className="flex flex-col gap-2 pt-1">
                {(onSwitchPortal || onOpenCustomerMenu) && (
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setProfileModalOpen(false);
                        if (onSwitchPortal) onSwitchPortal('customer');
                        else if (onOpenCustomerMenu) onOpenCustomerMenu();
                      }}
                      className="min-h-[42px] px-2 rounded-[var(--ds-radius-control)] font-semibold text-xs flex items-center justify-center gap-1.5 cursor-pointer bg-[var(--ds-accent-soft)] border border-[var(--ds-accent)]/45 text-[var(--ds-text)]"
                    >
                      <Home className="w-3.5 h-3.5 text-[var(--ds-accent-text)] shrink-0" />
                      <span className="truncate">Customer Menu</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setProfileModalOpen(false);
                        setPortalSwitcherOpen(true);
                      }}
                      className={`min-h-[42px] px-2 rounded-[var(--ds-radius-control)] font-semibold text-xs flex items-center justify-center gap-1.5 cursor-pointer ${ui.neutralBtn}`}
                    >
                      <LayoutGrid className="w-3.5 h-3.5 text-[var(--ds-accent-text)] shrink-0" />
                      <span className="truncate">Switch App</span>
                    </button>
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => {
                    setProfileModalOpen(false);
                    setOffersModalOpen(true);
                  }}
                  className={`w-full py-2.5 rounded-[var(--ds-radius-control)] font-semibold text-xs flex items-center justify-center gap-1.5 cursor-pointer ${ui.neutralBtn}`}
                >
                  <Tag className="w-3.5 h-3.5 text-[var(--ds-accent-text)]" />
                  <span>{canManageOffers ? 'Manage Daily Offers' : 'View Daily Offers'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    void logout();
                    setProfileModalOpen(false);
                  }}
                  className={`w-full py-2.5 rounded-[13px] font-extrabold text-xs flex items-center justify-center gap-1.5 cursor-pointer ${ui.neutralBtn}`}
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>Sign Out</span>
                </button>

                {isAuthorizedAdmin && adminProfile?.role !== 'counter' ? (
                  <div className="p-2.5 rounded-xl bg-[var(--ds-warning)]/10 border border-[var(--ds-warning)]/35 text-[11px] text-[var(--ds-warning)]">
                    Admin / Owner accounts are protected and cannot be deleted from Counter POS.
                  </div>
                ) : !confirmDeleteAccount ? (
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteAccount(true)}
                    className="w-full py-2.5 rounded-[13px] bg-[var(--ds-danger)] text-white font-extrabold text-xs shadow-[0_3px_0_var(--ds-danger)] flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Delete Counter Account</span>
                  </button>
                ) : (
                  <div className="p-3 rounded-xl bg-[var(--ds-danger)]/15 border border-[var(--ds-danger)]/45 space-y-2 text-xs">
                    <div className="font-extrabold text-red-300">Confirm permanent deletion?</div>
                    <p className={`text-[11px] ${ui.muted}`}>
                      This removes your Counter staff access and signs you out on this device.
                    </p>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteAccount(false)}
                        className={`py-2 rounded-lg font-extrabold text-xs cursor-pointer ${ui.neutralBtn}`}
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={deletingAccount}
                        onClick={() => void handleDeleteAccount()}
                        className="py-2 rounded-lg bg-[var(--ds-danger)] text-white font-extrabold text-xs cursor-pointer disabled:opacity-60"
                      >
                        {deletingAccount ? 'Deleting...' : 'Confirm Delete'}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* REJECT ORDER CONFIRM MODAL (NO window.confirm) */}
      {rejectingOrder && (
        <div
          className={`fixed inset-0 z-[60] ${ui.backdrop} backdrop-blur-sm flex items-end sm:items-center justify-center sm:p-4`}
          onClick={() => setRejectingOrder(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className={`w-full max-w-[440px] rounded-t-[24px] sm:rounded-[24px] border overflow-hidden ${ui.modalBg} ${ui.border}`}
          >
            <div className={`flex items-center justify-between px-4 py-3.5 border-b ${ui.glass}`}>
              <h3 className="text-base font-extrabold">
                Reject Order #{rejectingOrder.orderNumber}
              </h3>
              <button
                type="button"
                onClick={() => setRejectingOrder(null)}
                className={`w-[34px] h-[34px] rounded-[11px] border flex items-center justify-center cursor-pointer ${ui.surface} ${ui.border}`}
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 space-y-2.5">
              <div className={`text-[11px] font-bold ${ui.muted}`}>Rejection Reason</div>
              <input
                type="text"
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                className={`w-full px-3 py-2 rounded-xl border text-[13px] outline-none ${ui.input}`}
              />
            </div>
            <div className={`p-3.5 border-t grid grid-cols-2 gap-2 ${ui.glass}`}>
              <button
                type="button"
                onClick={() => setRejectingOrder(null)}
                className={`py-2.5 rounded-[13px] font-extrabold text-xs cursor-pointer ${ui.neutralBtn}`}
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={rejectSubmitting}
                onClick={() => void handleConfirmRejectOrder()}
                className="py-2.5 rounded-[13px] bg-[var(--ds-danger)] text-white font-extrabold text-xs shadow-[0_3px_0_var(--ds-danger)] cursor-pointer disabled:opacity-60"
              >
                {rejectSubmitting ? 'Rejecting...' : 'Confirm Reject'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* COD CASH HANDOVER MODAL */}
      {handoverTarget && (
        <div
          className={`fixed inset-0 z-[60] ${ui.backdrop} backdrop-blur-sm flex items-end sm:items-center justify-center sm:p-4`}
          onClick={() => setHandoverTarget(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className={`w-full max-w-[440px] rounded-t-[24px] sm:rounded-[24px] border overflow-hidden ${ui.modalBg} ${ui.border}`}
          >
            <div className={`flex items-center justify-between px-4 py-3.5 border-b ${ui.glass}`}>
              <div>
                <h3 className="text-base font-extrabold">COD Cash Handover</h3>
                <p className={`text-[11px] ${ui.muted}`}>
                  Order #{handoverTarget.order.orderNumber} · Expected{' '}
                  {formatPkr(handoverTarget.order.totalPkr)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setHandoverTarget(null)}
                className={`w-[34px] h-[34px] rounded-[11px] border flex items-center justify-center cursor-pointer ${ui.surface} ${ui.border}`}
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 space-y-3">
              <div>
                <div className={`text-[11px] font-bold mb-1 ${ui.muted}`}>
                  Cash Received at Counter (PKR)
                </div>
                <input
                  type="number"
                  min={0}
                  value={receivedCashInput}
                  onChange={(e) => setReceivedCashInput(e.target.value)}
                  className={`w-full px-3 py-2 rounded-xl border text-[13px] outline-none ${ui.input}`}
                />
              </div>
              <div>
                <div className={`text-[11px] font-bold mb-1 ${ui.muted}`}>Note (Optional)</div>
                <input
                  type="text"
                  value={handoverNote}
                  onChange={(e) => setHandoverNote(e.target.value)}
                  placeholder="Handover note..."
                  className={`w-full px-3 py-2 rounded-xl border text-[13px] outline-none ${ui.input}`}
                />
              </div>
            </div>
            <div className={`p-3.5 border-t grid grid-cols-2 gap-2 ${ui.glass}`}>
              <button
                type="button"
                onClick={() => setHandoverTarget(null)}
                className={`py-2.5 rounded-[13px] font-extrabold text-xs cursor-pointer ${ui.neutralBtn}`}
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={confirmingHandover}
                onClick={() => void handleConfirmCodHandover()}
                className="py-2.5 rounded-[13px] bg-[var(--ds-success)] text-white font-extrabold text-xs shadow-[0_3px_0_var(--ds-success)] cursor-pointer disabled:opacity-60"
              >
                {confirmingHandover ? 'Saving...' : 'Confirm Cash'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* FULL-SCREEN WHATSAPP BOT ORDER IMPORT SCREEN */}
      {whatsappBotOpen && (
        <div className="fixed inset-0 z-50 bg-[var(--ds-surface)] text-[var(--ds-text)] overflow-y-auto">
          <WhatsAppOrderBotView
            embeddedInCounter
            onClose={() => setWhatsappBotOpen(false)}
          />
        </div>
      )}

      {/* DAILY OFFERS MODAL */}
      {offersModalOpen && (
        <div
          className={`fixed inset-0 z-50 ${ui.backdrop} backdrop-blur-sm flex items-end sm:items-center justify-center sm:p-4`}
          onClick={() => setOffersModalOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className={`w-full max-w-[780px] max-h-[90vh] rounded-t-[24px] sm:rounded-[24px] border flex flex-col overflow-hidden ${ui.modalBg} ${ui.border}`}
          >
            <div className={`flex items-center justify-between px-4 py-3.5 border-b ${ui.glass}`}>
              <div className="flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-[var(--ds-accent-text)]" />
                <h3 className="text-base font-extrabold">Daily Offers</h3>
              </div>
              <button
                type="button"
                onClick={() => setOffersModalOpen(false)}
                className={`w-[34px] h-[34px] rounded-[11px] border flex items-center justify-center cursor-pointer ${ui.surface} ${ui.border}`}
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 overflow-y-auto flex-1">
              <OffersManagerView compact />
            </div>
          </div>
        </div>
      )}

      {/* PUSH NOTIFICATIONS SETTINGS MODAL */}
      {notificationsModalOpen && (
        <div
          className={`fixed inset-0 z-50 ${ui.backdrop} backdrop-blur-sm flex items-end sm:items-center justify-center sm:p-4`}
          onClick={() => setNotificationsModalOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className={`w-full max-w-[600px] max-h-[90vh] rounded-t-[24px] sm:rounded-[24px] border flex flex-col overflow-hidden ${ui.modalBg} ${ui.border}`}
          >
            <div className={`flex items-center justify-between px-4 py-3.5 border-b ${ui.glass}`}>
              <div className="flex items-center gap-2">
                <Bell className="w-4 h-4 text-[var(--ds-accent-text)]" />
                <h3 className="text-base font-extrabold">Counter Notification Settings</h3>
              </div>
              <button
                type="button"
                onClick={() => setNotificationsModalOpen(false)}
                className={`w-[34px] h-[34px] rounded-[11px] border flex items-center justify-center cursor-pointer ${ui.surface} ${ui.border}`}
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 overflow-y-auto flex-1">
              <NotificationSettingsPanel portal="counter" theme={themeMode} />
            </div>
          </div>
        </div>
      )}

      {/* DEVICE PAIRING MODAL */}
      {pairingModalOpen && (
        <div
          className={`fixed inset-0 z-50 ${ui.backdrop} backdrop-blur-sm flex items-end sm:items-center justify-center sm:p-4`}
          onClick={() => setPairingModalOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className={`w-full max-w-[600px] max-h-[90vh] rounded-t-[24px] sm:rounded-[24px] border flex flex-col overflow-hidden ${ui.modalBg} ${ui.border}`}
          >
            <div className={`flex items-center justify-between px-4 py-3.5 border-b ${ui.glass}`}>
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-[var(--ds-accent-text)]" />
                <h3 className="text-base font-extrabold">Device Pairing</h3>
              </div>
              <button
                type="button"
                onClick={() => setPairingModalOpen(false)}
                className={`w-[34px] h-[34px] rounded-[11px] border flex items-center justify-center cursor-pointer ${ui.surface} ${ui.border}`}
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 overflow-y-auto flex-1">
              <CounterDevicePairingPanel onStateChange={setPairingState} />
            </div>
          </div>
        </div>
      )}

      {/* CUSTOM 10-SOUND ORDER ALERT PICKER */}
      <AlertSoundPickerModal
        portal="counter"
        open={soundPickerOpen}
        onClose={() => setSoundPickerOpen(false)}
      />

      {/* TOAST BANNER */}
      {toasts.length > 0 && (
        <div className="fixed top-[70px] left-1/2 -translate-x-1/2 z-[110] flex flex-col gap-1.5 items-center max-w-[92vw]">
          {toasts.slice(-2).map((toast) => (
            <button
              key={toast.id}
              type="button"
              onClick={() => dismissToast(toast.id)}
              className={`px-4 py-2 rounded-full border text-xs font-extrabold shadow-xl flex items-center gap-1.5 cursor-pointer ${
                toast.type === 'error'
                  ? 'bg-red-600 border-red-700 text-white'
                  : toast.type === 'warning'
                    ? 'bg-amber-500 border-amber-600 text-slate-950'
                    : 'bg-slate-900 dark:bg-slate-800 border-[var(--ds-accent)] text-white'
              }`}
            >
              {toast.type === 'success' && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />}
              <span>{toast.text}</span>
            </button>
          ))}
        </div>
      )}

      {/* BROWSER PRINT FALLBACK CONTAINER */}
      <div
        id="printSlipContainer"
        className={`hidden print:block bg-white text-black font-mono whitespace-pre-wrap p-2 ${
          paperWidth === '80mm' ? 'w-[80mm] text-[12px]' : 'w-[58mm] text-[11px]'
        }`}
      >
        <pre className="m-0 font-mono whitespace-pre-wrap">{browserPrintText}</pre>
      </div>

      <PortalSwitcherModal
        open={portalSwitcherOpen}
        currentPortal="counter"
        onClose={() => setPortalSwitcherOpen(false)}
        onSelectPortal={(portal) => {
          if (onSwitchPortal) onSwitchPortal(portal);
          else if (portal === 'customer' && onOpenCustomerMenu) onOpenCustomerMenu();
        }}
      />

      {/* FIXED COUNTER BOTTOM NAVIGATION BAR: POS | TABLES | ORDERS | AI CHAT */}
      <nav
        aria-label="Counter bottom navigation"
        className={`fixed bottom-0 inset-x-0 z-40 h-16 border-t shadow-[0_-8px_28px_-12px_rgba(15,23,42,0.35)] grid grid-cols-4 px-1 pb-safe no-print backdrop-blur-md ${ui.glass} ${ui.border}`}
        style={{paddingBottom: 'env(safe-area-inset-bottom, 0px)'}}
      >
        <button
          type="button"
          onClick={() => {
            setPosSheet(null);
            setTablesModalOpen(false);
            setOrdersModalOpen(false);
            setCounterScreen('pos');
          }}
          className={`relative flex flex-col items-center justify-center gap-1 text-[10px] font-extrabold tracking-wider cursor-pointer transition ${
            counterScreen === 'pos' && !tablesModalOpen && !ordersModalOpen && !posSheet
              ? 'text-[var(--cpos-g)]'
              : ui.muted
          }`}
        >
          {counterScreen === 'pos' && !tablesModalOpen && !ordersModalOpen && !posSheet && (
            <span className="absolute top-0 inset-x-4 h-[3px] rounded-b-full bg-[var(--cpos-g)]" />
          )}
          <UtensilsCrossed className="w-5 h-5" />
          <span>POS</span>
        </button>

        <button
          type="button"
          data-testid="counter-open-tables-btn"
          onClick={() => {
            setOrdersModalOpen(false);
            setCounterScreen('pos');
            setTablePickMode('pick');
            setPosSheet('tables');
          }}
          className={`relative flex flex-col items-center justify-center gap-1 text-[10px] font-extrabold tracking-wider cursor-pointer transition ${
            tablesModalOpen ||
            posSheet === 'tables' ||
            posSheet === 'table_bill' ||
            posSheet === 'seat' ||
            posSheet === 'settle'
              ? 'text-[var(--cpos-g)]'
              : ui.muted
          }`}
        >
          {(tablesModalOpen ||
            posSheet === 'tables' ||
            posSheet === 'table_bill' ||
            posSheet === 'seat' ||
            posSheet === 'settle') && (
            <span className="absolute top-0 inset-x-4 h-[3px] rounded-b-full bg-[var(--cpos-g)]" />
          )}
          <span className="relative">
            <LayoutGrid className="w-5 h-5" />
            {activeTablesCount > 0 && (
              <span className="absolute -top-1.5 -end-2.5 min-w-[17px] h-[17px] px-1 rounded-full bg-[var(--cpos-g)] text-[var(--cpos-ink-dark)] text-[9px] font-black flex items-center justify-center tabular-nums">
                {activeTablesCount}
              </span>
            )}
          </span>
          <span>TABLES</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setPosSheet(null);
            setTablesModalOpen(false);
            setOrdersModalOpen(true);
          }}
          className={`relative flex flex-col items-center justify-center gap-1 text-[10px] font-extrabold tracking-wider cursor-pointer transition ${
            ordersModalOpen ? 'text-[var(--cpos-g)]' : ui.muted
          }`}
        >
          {ordersModalOpen && (
            <span className="absolute top-0 inset-x-4 h-[3px] rounded-b-full bg-[var(--cpos-g)]" />
          )}
          <span className="relative">
            <FileText className="w-5 h-5" />
            {nonTableActiveCount > 0 && (
              <span className="absolute -top-1.5 -end-2.5 min-w-[17px] h-[17px] px-1 rounded-full bg-[var(--cpos-l)] text-[var(--cpos-ink-dark)] text-[9px] font-black flex items-center justify-center tabular-nums">
                {nonTableActiveCount}
              </span>
            )}
          </span>
          <span>ORDERS</span>
        </button>

        <button
          type="button"
          data-testid="counter-nav-ai-chat"
          onClick={() => {
            setPosSheet(null);
            setTablesModalOpen(false);
            setOrdersModalOpen(false);
            setCounterScreen('ai_chat');
          }}
          className={`relative flex flex-col items-center justify-center gap-1 text-[10px] font-extrabold tracking-wider cursor-pointer transition ${
            counterScreen === 'ai_chat' ? 'text-[var(--cpos-g)]' : ui.muted
          }`}
        >
          {counterScreen === 'ai_chat' && (
            <span className="absolute top-0 inset-x-4 h-[3px] rounded-b-full bg-[var(--cpos-g)]" />
          )}
          <span className="relative">
            <Sparkles className="w-5 h-5" />
            {autopilotConfig.enabled && (
              <span className="absolute -top-1 -end-1.5 w-2.5 h-2.5 rounded-full bg-[var(--cpos-g)]" />
            )}
          </span>
          <span>AI CHAT</span>
        </button>
      </nav>
    </div>
  );
};
