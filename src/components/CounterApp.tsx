import React, {useEffect, useMemo, useRef, useState} from 'react';
import {
  Bike,
  CheckCircle2,
  FileText,
  LogOut,
  MapPin,
  MessageSquare,
  Minus,
  Plus,
  Printer,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Tag,
  Trash2,
  User,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import {deleteUser} from 'firebase/auth';
import {deleteDoc, doc, runTransaction} from 'firebase/firestore';
import {useAdminData} from '../context/AdminDataContext';
import {auth, db} from '../firebase';
import {
  compareDateDesc,
  formatPkr,
  formatTimeOnly,
  getKarachiDateKey,
} from '../lib/format';
import {
  BUMP_QUICK_REASONS,
  computeDailyItemCounts,
  getActiveOrdersByStage,
  getCounterNonTableActiveCount,
  getOccupiedTablesForBumpStrip,
  getTableActiveOrder,
  isTableOrderForCounter,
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
import {normalizeOrderDoc} from '../lib/orderNormalizer';
import {
  checkRawBtAvailability,
  dispatchRawBtPrint,
  dispatchRawBtTestPrint,
  formatThermalCustomerReceipt,
  formatThermalKitchenTicket,
  getPaperWidthSetting,
  getRawBtTransportSetting,
  setPaperWidthSetting,
  setRawBtTransportSetting,
  type RawBtAvailabilityStatus,
  type RawBtTransportMode,
} from '../lib/rawbtPrint';
import {isValidLatLng, normalizeGoogleMapsUrl} from '../lib/locationSharing';
import {
  getSelectableDishOptions,
  resolveVariantPricePkr,
  type DiningTable,
  type IncompleteReason,
  type MenuItem,
  type MenuItemVariant,
  type OrderLineItem,
  type OrderRecord,
  type OrderType,
  type RiderAssignment,
  type RiderRecord,
} from '../types';
import {LocationShareControls} from './LocationShareControls';
import {OffersManagerView} from './OffersManagerView';
import {PortalSyncStatusBadge} from './PortalSyncStatusBadge';
import {
  WhatsAppOrderImportModal,
  type ConfirmedWhatsAppImportPayload,
} from './WhatsAppOrderImportModal';
import {recordImportedWhatsAppFingerprint} from '../lib/whatsappOrderParser';

type ThemeMode = 'dark' | 'light';
type PrintMode = 'rawbt' | 'browser';
type PipelineTab = CounterPipelineStage | 'item_counts';
type BusyPaymentMethod = 'Cash' | 'EasyPaisa' | 'JazzCash';

const THEME_STORAGE_KEY = 'dera_theme_mode_v1';
const PRINT_MODE_STORAGE_KEY = 'dera_print_mode_v1';
const CASHIER_STORAGE_KEY = 'dera_active_cashier_v1';

const PIPELINE_TABS: readonly {id: PipelineTab; label: string}[] = [
  {id: 'new', label: 'New'},
  {id: 'preparing', label: 'Preparing'},
  {id: 'ready', label: 'Ready'},
  {id: 'on_way', label: 'On Way'},
  {id: 'cod_unpaid', label: 'COD Collect'},
  {id: 'item_counts', label: 'Item Counts'},
];

const GUEST_PRESETS = [1, 2, 4, 6] as const;

function readInitialTheme(): ThemeMode {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {
    // ignore storage errors
  }
  return 'dark';
}

function readInitialPrintMode(): PrintMode {
  try {
    const saved = localStorage.getItem(PRINT_MODE_STORAGE_KEY);
    if (saved === 'browser' || saved === 'rawbt') return saved;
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

function getZoneLabel(floorName?: string, floorId?: string): string {
  if (floorName && floorName.trim()) return floorName.trim();
  if (floorId === 'second_floor') return '2nd Floor';
  return 'Hall';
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
}> = ({onOpenCustomerMenu}) => {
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
    syncConflicts,
    dismissSyncConflict,
    settings,
    menuItems,
    floors,
    tables,
    orders,
    riders,
    riderAssignments,
    assignRiderToOrder,
    confirmRiderCashAtCounter,
    bumpOrderIncomplete,
    reportDeviceSyncHeartbeat,
    refreshOrdersNow,
    transitionOrderStage,
    collectOrderPayment,
    safeSetDoc,
    safeUpdateDoc,
    pushToast,
    toasts,
    dismissToast,
  } = useAdminData();

  // Theme & Printer preferences
  const [themeMode, setThemeMode] = useState<ThemeMode>(readInitialTheme);
  const [printMode, setPrintMode] = useState<PrintMode>(readInitialPrintMode);
  const [paperWidth, setPaperWidth] = useState<'58mm' | '80mm'>(() => getPaperWidthSetting());
  const [rawbtTransport, setRawbtTransport] = useState<RawBtTransportMode>(() => getRawBtTransportSetting());
  const [rawbtStatus, setRawbtStatus] = useState<RawBtAvailabilityStatus | null>(null);
  const [testingPrint, setTestingPrint] = useState<boolean>(false);
  const [operatorName, setOperatorName] = useState<string>(readInitialCashierName);
  const [operatorDraft, setOperatorDraft] = useState<string>(readInitialCashierName);
  const [browserPrintText, setBrowserPrintText] = useState<string>('');

  // Menu & Cart POS State
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [selectedCategory, setSelectedCategory] = useState<string>('All Menu');
  const [orderType, setOrderType] = useState<OrderType>('dine_in');
  const [selectedTableId, setSelectedTableId] = useState<string>('');
  const [guestCount, setGuestCount] = useState<number>(2);
  const [customGuestMode, setCustomGuestMode] = useState<boolean>(false);
  const [customGuestInput, setCustomGuestInput] = useState<string>('8');
  const [customerName, setCustomerName] = useState<string>('');
  const [customerPhone, setCustomerPhone] = useState<string>('');
  const [deliveryAddress, setDeliveryAddress] = useState<string>('');
  const [orderNote, setOrderNote] = useState<string>('');
  const [posPayStatus, setPosPayStatus] = useState<'unpaid' | 'paid'>('unpaid');
  const [cart, setCart] = useState<OrderLineItem[]>([]);
  const [submittingOrder, setSubmittingOrder] = useState<boolean>(false);
  const [busyOrderId, setBusyOrderId] = useState<string | null>(null);

  // Modals State
  const [ordersModalOpen, setOrdersModalOpen] = useState<boolean>(false);
  const [ordersStageTab, setOrdersStageTab] = useState<PipelineTab>('new');
  const [tablesModalOpen, setTablesModalOpen] = useState<boolean>(false);
  const [tableDetailId, setTableDetailId] = useState<string | null>(null);
  const [busyPaymentMethod, setBusyPaymentMethod] = useState<BusyPaymentMethod>('Cash');
  const [settlingTable, setSettlingTable] = useState<boolean>(false);

  const [bumpTarget, setBumpTarget] = useState<{
    tableLabel: string;
    order: OrderRecord;
  } | null>(null);
  const [bumpReason, setBumpReason] = useState<IncompleteReason>('customer_walked_out');
  const [bumpNotes, setBumpNotes] = useState<string>('');
  const [bumpingSubmitting, setBumpingSubmitting] = useState<boolean>(false);

  const [variantPickerItem, setVariantPickerItem] = useState<MenuItem | null>(null);
  const [viewOrderModalOpen, setViewOrderModalOpen] = useState<boolean>(false);
  const [assignRiderOrder, setAssignRiderOrder] = useState<OrderRecord | null>(null);
  const [riderGpsOrder, setRiderGpsOrder] = useState<OrderRecord | null>(null);
  const [profileModalOpen, setProfileModalOpen] = useState<boolean>(false);
  const [offersModalOpen, setOffersModalOpen] = useState<boolean>(false);
  const [whatsappImportOpen, setWhatsappImportOpen] = useState<boolean>(false);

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

  const swipeTrackRef = useRef<HTMLDivElement | null>(null);

  // Sync theme attribute on documentElement for consistent browser chrome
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
    void reportUnauthorizedAccessAttempt({
      user,
      portal: 'counter',
      reason: `Unauthorized Gmail (${user.email}) attempted to enter the Counter Portal.`,
      source: 'counter_login_gate',
    });
  }, [authReady, user, isCounterAuthorized]);

  // Device sync heartbeat for Admin dashboard
  useEffect(() => {
    if (!isCounterAuthorized) return;
    void reportDeviceSyncHeartbeat('counter', pendingSyncCount);
    const interval = window.setInterval(() => {
      void reportDeviceSyncHeartbeat('counter', pendingSyncCount);
    }, 45_000);
    return () => window.clearInterval(interval);
  }, [isCounterAuthorized, pendingSyncCount, reportDeviceSyncHeartbeat]);

  // Theme helper class map
  const isDark = themeMode === 'dark';
  const ui = useMemo(
    () => ({
      canvas: isDark ? 'bg-[#0b0f17] text-[#f8fafc]' : 'bg-[#f1f5f9] text-[#0f172a]',
      surface: isDark ? 'bg-[#131b29] text-[#f8fafc]' : 'bg-white text-[#0f172a]',
      elevated: isDark ? 'bg-[#1b2538] text-[#f8fafc]' : 'bg-[#f8fafc] text-[#0f172a]',
      glass: isDark
        ? 'bg-[#131b29]/92 backdrop-blur-xl border-white/10'
        : 'bg-white/95 backdrop-blur-xl border-slate-900/10',
      border: isDark ? 'border-white/10' : 'border-slate-900/10',
      muted: isDark ? 'text-[#94a3b8]' : 'text-[#64748b]',
      shadow3d: isDark
        ? 'shadow-[0_10px_24px_rgba(0,0,0,0.4),inset_0_1px_0_rgba(255,255,255,0.12)]'
        : 'shadow-[0_8px_20px_rgba(15,23,42,0.08),inset_0_1px_0_rgba(255,255,255,0.95)]',
      input: isDark
        ? 'bg-[#131b29] text-[#f8fafc] border-white/10 placeholder:text-[#64748b] focus:border-[#f97316]'
        : 'bg-white text-[#0f172a] border-slate-900/15 placeholder:text-[#64748b] focus:border-[#f97316]',
      neutralBtn: isDark
        ? 'bg-[#1b2538] text-[#f8fafc] border border-white/10 hover:bg-[#24324b]'
        : 'bg-[#f8fafc] text-[#0f172a] border border-slate-900/10 hover:bg-slate-200/70',
      modalBg: isDark ? 'bg-[#0b0f17] text-[#f8fafc]' : 'bg-[#f1f5f9] text-[#0f172a]',
      paneCard: isDark ? 'bg-[#131b29] border-white/10' : 'bg-white border-slate-900/10',
      orderCard: isDark ? 'bg-[#0b0f17] border-white/10' : 'bg-[#f8fafc] border-slate-900/10',
      backdrop: isDark ? 'bg-black/75' : 'bg-slate-950/60',
    }),
    [isDark],
  );

  // Derived data (STRICT TABLE-ORDER ISOLATION)
  const sortedTables = useMemo(() => sortTablesNumerically(tables), [tables]);

  const floorNameMap = useMemo(() => {
    const map = new Map<string, string>();
    floors.forEach((f) => map.set(f.id, f.name));
    return map;
  }, [floors]);

  const bumpStripEntries = useMemo(
    () => getOccupiedTablesForBumpStrip(sortedTables, orders),
    [sortedTables, orders],
  );

  const stageBuckets = useMemo(() => {
    const raw = getActiveOrdersByStage(orders);
    return {
      new: [...raw.new].sort((a, b) => compareDateDesc(a.createdAt, b.createdAt)),
      preparing: [...raw.preparing].sort((a, b) => compareDateDesc(a.createdAt, b.createdAt)),
      ready: [...raw.ready].sort((a, b) => compareDateDesc(a.createdAt, b.createdAt)),
      on_way: [...raw.on_way].sort((a, b) => compareDateDesc(a.createdAt, b.createdAt)),
      cod_unpaid: [...raw.cod_unpaid].sort((a, b) => compareDateDesc(a.createdAt, b.createdAt)),
    };
  }, [orders]);

  const nonTableActiveCount = useMemo(
    () => getCounterNonTableActiveCount(orders),
    [orders],
  );

  const activeTablesCount = useMemo(
    () =>
      sortedTables.filter(
        (t) => t.status === 'occupied' || (orderType === 'dine_in' && t.id === selectedTableId),
      ).length,
    [sortedTables, orderType, selectedTableId],
  );

  const todayDateKey = getKarachiDateKey();
  const todayOrderCount = useMemo(
    () =>
      orders.filter(
        (o) =>
          o.status !== 'cancelled' &&
          o.operationalState !== 'CANCELLED' &&
          getKarachiDateKey(o.createdAt) === todayDateKey,
      ).length,
    [orders, todayDateKey],
  );

  const dailyItemCounts = useMemo(
    () => computeDailyItemCounts(orders, todayDateKey),
    [orders, todayDateKey],
  );

  const selectedTableObj = useMemo(
    () => sortedTables.find((t) => t.id === selectedTableId) || null,
    [sortedTables, selectedTableId],
  );

  const detailTableObj = useMemo(
    () => (tableDetailId ? sortedTables.find((t) => t.id === tableDetailId) || null : null),
    [sortedTables, tableDetailId],
  );

  const detailTableOrder = useMemo(
    () => (detailTableObj ? getTableActiveOrder(detailTableObj, orders) : null),
    [detailTableObj, orders],
  );

  // Categories & Filtered Menu
  const categories = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = ['All Menu'];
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
    const q = searchQuery.trim().toLowerCase();
    return menuItems.filter((item) => {
      if (item.available === false) return false;
      const cat = String(item.categoryName || 'Specials').trim();
      if (selectedCategory !== 'All Menu' && cat !== selectedCategory) return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        cat.toLowerCase().includes(q) ||
        (item.description || '').toLowerCase().includes(q)
      );
    });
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

  // Printing helper (RawBT Direct + Browser Print fallback)
  const triggerSlipPrint = async (
    order: OrderRecord,
    slipType: 'kitchen' | 'bill',
    explicitReprint = false,
  ) => {
    if (printMode === 'browser') {
      const formatted =
        slipType === 'kitchen'
          ? formatThermalKitchenTicket(order, paperWidth)
          : formatThermalCustomerReceipt(order, settings, {paperWidth});
      setBrowserPrintText(formatted);
      window.setTimeout(() => {
        try {
          window.print();
        } catch {
          // ignore
        }
      }, 120);
      pushToast(
        'success',
        `Opened browser print preview for #${order.orderNumber} (${slipType === 'kitchen' ? 'Kitchen Ticket' : 'Bill'}).`,
      );
      return;
    }

    const jobType = slipType === 'kitchen' ? 'kitchen_ticket' : 'customer_receipt';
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
        `Already printed (${slipType === 'kitchen' ? 'KOT' : 'Bill'}) for rev #${order.orderRevision || 1}.`,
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
        ? {
            kitchenPrintCount: (order.kitchenPrintCount || 0) + 1,
            kitchenPrintedAt: nowIso,
          }
        : {customerPrintCount: (order.customerPrintCount || 0) + 1}),
      updatedAt: nowIso,
    }).catch(() => {});

    if (result.ok) {
      pushToast(
        'success',
        `${result.honestStatus === 'sent_to_rawbt' ? 'Sent to RawBT' : 'Printed'}: #${order.orderNumber} (${slipType === 'kitchen' ? 'Kitchen Parchi' : 'Bill'}).`,
      );
    } else {
      pushToast('error', result.message || 'RawBT print failed — check printer connection.');
    }
  };

  // Submit Counter Order (new Dine-In / append to busy Table / Takeaway / Delivery)
  const submitCounterOrder = async (
    slipType: 'kitchen' | 'bill',
    overrideTableId?: string,
  ) => {
    if (cart.length === 0) {
      pushToast('warning', 'Select at least one dish from the menu first.');
      return;
    }
    if (submittingOrder) return;

    const effectiveTableId = overrideTableId !== undefined ? overrideTableId : selectedTableId;
    const effectiveGuests = customGuestMode
      ? Math.max(1, Math.min(50, Number.parseInt(customGuestInput, 10) || 2))
      : guestCount;

    if (orderType === 'dine_in' && !effectiveTableId) {
      setViewOrderModalOpen(false);
      setTablesModalOpen(true);
      pushToast('info', 'Select a table first to send this Dine-In order.');
      return;
    }
    if (orderType === 'takeaway' && (!customerName.trim() || !customerPhone.trim())) {
      pushToast('warning', 'Enter Customer Name and Phone for Takeaway.');
      return;
    }
    if (
      orderType === 'delivery' &&
      (!customerName.trim() || !customerPhone.trim() || !deliveryAddress.trim())
    ) {
      pushToast('warning', 'Enter Customer Name, Phone, and Delivery Address.');
      return;
    }

    const targetTable =
      orderType === 'dine_in'
        ? sortedTables.find((t) => t.id === effectiveTableId) || null
        : null;
    const existingTableOrder = targetTable ? getTableActiveOrder(targetTable, orders) : null;

    setSubmittingOrder(true);
    try {
      const nowIso = new Date().toISOString();
      const actor = user?.email || adminProfile?.email || 'counter';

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
        let nextTotal = Math.max(
          0,
          nextSubtotal -
            (existingTableOrder.discountPkr || 0) +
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
          const tot = Math.max(
            0,
            sub -
              (base.discountPkr || 0) +
              (base.taxPkr || 0) +
              (base.deliveryFeePkr || 0) +
              (base.extraChargesPkr || 0),
          );
          const pay = computeOrderPaymentSummary({...base, totalPkr: tot});
          const rev = (base.orderRevision || 1) + 1;
          const note = orderNote.trim()
            ? [base.notes, orderNote.trim()].filter(Boolean).join(' | ')
            : base.notes;
          return {mergedItems, sub, tot, pay, rev, note};
        };

        let txSucceeded = false;
        if (isOnline && user?.emailVerified) {
          try {
            const txResult = await runTransaction(db, async (tx) => {
              const orderRef = doc(db, 'orders', orderDocId);
              const snap = await tx.get(orderRef);
              if (!snap.exists()) return null;
              const liveBase = normalizeOrderDoc(snap.id, snap.data() as Record<string, unknown>);
              if (liveBase.status === 'completed' || liveBase.status === 'cancelled') {
                throw new Error(
                  `Order #${liveBase.orderNumber} is already ${liveBase.status} and cannot receive add-ons.`,
                );
              }
              const calc = buildAddOnPatch(liveBase);
              tx.update(orderRef, {
                items: calc.mergedItems,
                lastAddOnId: addOnId,
                lastAddOnItems: addOnLines,
                lastAddOnAt: nowIso,
                subtotalPkr: calc.sub,
                totalPkr: calc.tot,
                paidPkr: calc.pay.totalValidPaidPkr,
                remainingBalancePkr: calc.pay.remainingBalancePkr,
                paymentStatus: calc.pay.legacyPaymentStatus,
                paymentStateNormalized: calc.pay.paymentStatusNormalized,
                orderRevision: calc.rev,
                ...(calc.note ? {notes: calc.note} : {}),
                updatedBy: actor,
                updatedAt: nowIso,
              });
              return calc;
            });
            if (txResult) {
              finalUpdatedItems = txResult.mergedItems;
              nextSubtotal = txResult.sub;
              nextTotal = txResult.tot;
              nextSummary = txResult.pay;
              nextRevision = txResult.rev;
              txSucceeded = true;
            }
          } catch (txErr) {
            const msg = txErr instanceof Error ? txErr.message.toLowerCase() : '';
            if (msg.includes('already completed') || msg.includes('already cancelled')) {
              throw txErr;
            }
          }
        }

        if (!txSucceeded) {
          const calc = buildAddOnPatch(existingTableOrder);
          finalUpdatedItems = calc.mergedItems;
          nextSubtotal = calc.sub;
          nextTotal = calc.tot;
          nextSummary = calc.pay;
          nextRevision = calc.rev;
          await safeUpdateDoc('orders', orderDocId, {
            items: calc.mergedItems,
            lastAddOnId: addOnId,
            lastAddOnItems: addOnLines,
            lastAddOnAt: nowIso,
            subtotalPkr: calc.sub,
            totalPkr: calc.tot,
            paidPkr: calc.pay.totalValidPaidPkr,
            remainingBalancePkr: calc.pay.remainingBalancePkr,
            paymentStatus: calc.pay.legacyPaymentStatus,
            paymentStateNormalized: calc.pay.paymentStatusNormalized,
            orderRevision: calc.rev,
            ...(calc.note ? {notes: calc.note} : {}),
            updatedBy: actor,
            updatedAt: nowIso,
          });
        }

        const updatedItems = finalUpdatedItems;

        await safeUpdateDoc('tables', targetTable.id, {
          status: 'occupied',
          guestCount: effectiveGuests || targetTable.guestCount || 2,
          activeOrderId: orderDocId,
          serverName: operatorName,
          updatedAt: nowIso,
        });

        void safeSetDoc(`orders/${orderDocId}/events`, `evt_add_${Date.now()}`, {
          action: 'counter_table_addon',
          note: `Added ${addOnLines.map((x) => `${x.quantity}x ${x.name}`).join(', ')} to Table ${targetTable.number}`,
          actorEmail: actor,
          createdAt: nowIso,
        });

        const printOrder: OrderRecord =
          slipType === 'kitchen'
            ? {
                ...existingTableOrder,
                id: orderDocId,
                firestoreDocId: orderDocId,
                items: addOnLines,
                orderRevision: nextRevision,
                notes: orderNote.trim() || `ADD-ON Table ${targetTable.number}`,
                updatedAt: nowIso,
              }
            : {
                ...existingTableOrder,
                id: orderDocId,
                firestoreDocId: orderDocId,
                items: updatedItems,
                subtotalPkr: nextSubtotal,
                totalPkr: nextTotal,
                paidPkr: nextSummary.totalValidPaidPkr,
                remainingBalancePkr: nextSummary.remainingBalancePkr,
                orderRevision: nextRevision,
                updatedAt: nowIso,
              };

        void triggerSlipPrint(printOrder, slipType, true);

        setCart([]);
        setOrderNote('');
        setViewOrderModalOpen(false);
        setTablesModalOpen(false);
        pushToast(
          'success',
          `Added ${addOnLines.length} item(s) to Table T${targetTable.number} (#${existingTableOrder.orderNumber}).`,
        );
        return;
      }

      // Case B: Brand new order (Dine-In, Takeaway, or Delivery)
      const orderId = generateIdempotentOrderId('ctr');
      const orderNumber = `DS-${Date.now().toString().slice(-4)}-${orderId.slice(-3).toUpperCase()}`;
      const isPaidNow = orderType !== 'dine_in' && posPayStatus === 'paid';
      const initialPaidPkr = isPaidNow ? cartTotal : 0;
      const initialLedger =
        initialPaidPkr > 0
          ? [
              buildPaymentLedgerEntry({
                orderId,
                method: 'Online Paid',
                amountPkr: initialPaidPkr,
                receivedBy: actor,
                deviceId: getOrCreateDeviceId(),
                note: 'Marked Paid Online at Counter POS',
                createdAt: nowIso,
              }),
            ]
          : [];
      const paySummary = computeOrderPaymentSummary({
        totalPkr: cartTotal,
        paidPkr: initialPaidPkr,
        paymentMethod: isPaidNow ? 'Online Paid' : 'Cash',
        paymentStatus: isPaidNow ? 'paid' : 'unpaid',
        paymentLedger: initialLedger,
      });

      const newOrder: OrderRecord = {
        id: orderId,
        firestoreDocId: orderId,
        orderNumber,
        channel: 'counter_app',
        orderType,
        status: 'preparing',
        operationalState: 'PREPARING',
        paymentState: isPaidNow
          ? 'ONLINE_PAID_VERIFIED'
          : orderType === 'delivery'
            ? 'COD_PENDING_COLLECTION'
            : 'UNPAID',
        orderRevision: 1,
        tableId: targetTable ? targetTable.id : undefined,
        tableLabel: targetTable ? `Table ${targetTable.number}` : undefined,
        guestCount: targetTable ? effectiveGuests : undefined,
        serverName: operatorName,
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
        discountPkr: 0,
        taxPkr: 0,
        deliveryFeePkr,
        extraChargesPkr: 0,
        totalPkr: cartTotal,
        paidPkr: paySummary.totalValidPaidPkr,
        remainingBalancePkr: paySummary.remainingBalancePkr,
        paymentMethod: isPaidNow ? 'Online Paid' : 'Cash',
        paymentStatus: paySummary.legacyPaymentStatus,
        paymentStateNormalized: paySummary.paymentStatusNormalized,
        paymentLedger: initialLedger,
        paymentVerificationStatus: isPaidNow ? 'verified' : 'not_required',
        codExpectedPkr: orderType === 'delivery' && !isPaidNow ? paySummary.remainingBalancePkr : 0,
        offlinePriceSnapshot: !isOnline,
        createdByUid: user?.uid,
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

      if (!isOnline) {
        void safeSetDoc('orders', orderId, newOrder as unknown as Record<string, unknown>, {
          awaitCloud: false,
        });
      } else {
        await safeSetDoc('orders', orderId, newOrder as unknown as Record<string, unknown>, {
          awaitCloud: true,
        });
      }

      if (targetTable) {
        void safeUpdateDoc('tables', targetTable.id, {
          status: 'occupied',
          guestCount: effectiveGuests,
          activeOrderId: orderId,
          serverName: operatorName,
          updatedAt: nowIso,
        });
      }

      void safeSetDoc(`orders/${orderId}/events`, `evt_create_${Date.now()}`, {
        action: 'counter_order_created',
        toStatus: 'preparing',
        note: `Created at Counter POS (${orderType}, ${paySummary.legacyPaymentStatus}${!isOnline ? ', offline queued' : ''})`,
        actorEmail: actor,
        createdAt: nowIso,
      });

      void triggerSlipPrint(newOrder, slipType, false);

      setCart([]);
      setOrderNote('');
      setPosPayStatus('unpaid');
      setViewOrderModalOpen(false);
      setTablesModalOpen(false);
      if (orderType !== 'dine_in') {
        setCustomerName('');
        setCustomerPhone('');
        setDeliveryAddress('');
      }
      pushToast(
        'success',
        targetTable
          ? `Order #${orderNumber} sent to Table T${targetTable.number} (${slipType === 'kitchen' ? 'Kitchen Parchi' : 'Bill'}).`
          : `Order #${orderNumber} placed & sent to ${orderTypeToLabel(orderType)} pipeline.`,
      );
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Could not save order.');
    } finally {
      setSubmittingOrder(false);
    }
  };

  // Confirm & Create structured Order from pasted WhatsApp Order message
  const handleConfirmWhatsAppImport = async (payload: ConfirmedWhatsAppImportPayload) => {
    const nowIso = new Date().toISOString();
    const actor = user?.email || adminProfile?.email || 'counter';
    const orderId = generateIdempotentOrderId('wa');
    const uniqueSuffix = orderId.slice(-4).toUpperCase();
    const orderNumber = `DS-WA-${Date.now().toString().slice(-4)}-${uniqueSuffix}`;

    const isPrepaid =
      payload.paymentMethod === 'EasyPaisa' ||
      payload.paymentMethod === 'JazzCash' ||
      payload.paymentMethod === 'Bank Transfer';
    const paySummary = computeOrderPaymentSummary({
      totalPkr: payload.totalPkr,
      paidPkr: 0,
      paymentMethod: payload.paymentMethod,
      paymentStatus: 'unpaid',
      paymentLedger: [],
    });

    const targetTable =
      payload.orderType === 'dine_in' && payload.tableId
        ? sortedTables.find((t) => t.id === payload.tableId) || null
        : null;

    const newOrder: OrderRecord & {whatsappImportFingerprint?: string} = {
      id: orderId,
      firestoreDocId: orderId,
      idempotencyKey: payload.idempotencyKey,
      whatsappImportFingerprint: payload.fingerprint,
      orderNumber,
      channel: 'whatsapp',
      orderType: payload.orderType,
      status: 'pending',
      operationalState: 'NEW',
      paymentState:
        payload.orderType === 'delivery' && !isPrepaid ? 'COD_PENDING_COLLECTION' : 'UNPAID',
      orderRevision: 1,
      tableId: targetTable?.id,
      tableLabel: targetTable ? `Table ${targetTable.number}` : payload.tableLabel,
      serverName: operatorName,
      customerName: payload.customerName,
      customerPhone: payload.customerPhone || undefined,
      deliveryAddress: payload.orderType === 'delivery' ? payload.deliveryAddress : undefined,
      deliveryInstructions: payload.deliveryInstructions,
      locationMapUrl: payload.locationMapUrl,
      deliveryLat: payload.deliveryLat,
      deliveryLng: payload.deliveryLng,
      notes: payload.notes,
      items: payload.items,
      subtotalPkr: payload.subtotalPkr,
      discountPkr: payload.discountPkr,
      taxPkr: payload.taxPkr,
      deliveryFeePkr: payload.deliveryFeePkr,
      extraChargesPkr: 0,
      totalPkr: payload.totalPkr,
      paidPkr: paySummary.totalValidPaidPkr,
      remainingBalancePkr: paySummary.remainingBalancePkr,
      paymentMethod: payload.paymentMethod,
      transactionId: payload.transactionId,
      paymentStatus: paySummary.legacyPaymentStatus,
      paymentStateNormalized: paySummary.paymentStatusNormalized,
      paymentLedger: [],
      paymentVerificationStatus: isPrepaid && payload.transactionId ? 'pending_verification' : 'not_required',
      codExpectedPkr:
        payload.orderType === 'delivery' ? paySummary.remainingBalancePkr : 0,
      offlinePriceSnapshot: !isOnline,
      createdByUid: user?.uid,
      createdByRole: 'counter',
      createdDeviceId: getOrCreateDeviceId(),
      updatedBy: actor,
      preparationTargetMinutes: settings.prepTargetMinutes || 20,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    await safeSetDoc('orders', orderId, newOrder as unknown as Record<string, unknown>, {
      awaitCloud: isOnline,
    });

    if (targetTable) {
      void safeUpdateDoc('tables', targetTable.id, {
        status: 'occupied',
        activeOrderId: orderId,
        serverName: operatorName,
        updatedAt: nowIso,
      });
    }

    void safeSetDoc(`orders/${orderId}/events`, `evt_wa_imp_${Date.now()}`, {
      action: 'whatsapp_order_imported',
      toStatus: 'pending',
      note: `Imported from WhatsApp at Counter (${payload.orderType}, ${payload.items.length} item(s)${!isOnline ? ', offline queued' : ''})`,
      actorEmail: actor,
      createdAt: nowIso,
    });

    recordImportedWhatsAppFingerprint({
      fingerprint: payload.fingerprint,
      idempotencyKey: payload.idempotencyKey,
      orderId,
      orderNumber,
      importedAt: nowIso,
    });

    if (payload.orderType !== 'dine_in') {
      setOrdersStageTab('new');
      setOrdersModalOpen(true);
    }

    pushToast(
      'success',
      !isOnline
        ? `WhatsApp Order #${orderNumber} saved offline & queued for automatic sync!`
        : `WhatsApp Order #${orderNumber} created and synced to Admin & Counter NEW queue!`,
    );
  };

  // Busy Table Cash Collect ("Paid & Clear")
  const handleSettleBusyTable = async () => {
    if (!detailTableObj || !detailTableOrder || settlingTable) return;
    setSettlingTable(true);
    try {
      const paySummary = computeOrderPaymentSummary(detailTableOrder);
      const due = Math.max(0, paySummary.remainingBalancePkr);
      const payments =
        due > 0 ? [{method: busyPaymentMethod, amountPkr: due}] : [];

      const res = await collectOrderPayment({
        order: detailTableOrder,
        payments,
        note: `Settled at Counter POS (${busyPaymentMethod}) — Table T${detailTableObj.number} cleared`,
        completeOrderAfter: true,
      });

      if (!res.ok) {
        pushToast('error', res.message || 'Could not settle table bill.');
        return;
      }

      const nowIso = new Date().toISOString();
      await safeUpdateDoc('tables', detailTableObj.id, {
        status: 'free',
        guestCount: 0,
        activeOrderId: '',
        serverName: '',
        updatedAt: nowIso,
      });

      if (selectedTableId === detailTableObj.id) {
        setSelectedTableId('');
      }
      setTableDetailId(null);
      pushToast(
        'success',
        `Table T${detailTableObj.number} paid (${formatPkr(detailTableOrder.totalPkr)} · ${busyPaymentMethod}) & cleared!`,
      );
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Table settlement failed.');
    } finally {
      setSettlingTable(false);
    }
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

  // Pipeline stage actions (NON-TABLE orders only)
  const handlePipelineTransition = async (
    order: OrderRecord,
    targetStage: 'CONFIRMED' | 'PREPARING' | 'READY' | 'DISPATCHED' | 'COMPLETED',
    autoPrintKot = false,
  ) => {
    const docId = resolveOrderDocId(order);
    if (busyOrderId === docId) return;
    setBusyOrderId(docId);
    try {
      const res = await transitionOrderStage(order, targetStage);
      if (res.ok) {
        if (autoPrintKot) {
          void triggerSlipPrint(
            {...order, id: res.docId || docId, firestoreDocId: res.docId || docId},
            'kitchen',
            false,
          );
        }
        pushToast('success', res.message || `Order #${order.orderNumber} updated.`);
      } else if (res.message) {
        const isPermDenied = res.message.toLowerCase().includes('permission denied');
        pushToast(isPermDenied ? 'error' : res.notFound ? 'warning' : 'info', res.message);
      }
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Order update failed.');
    } finally {
      setBusyOrderId(null);
    }
  };

  const handleMarkOrderDelivered = async (order: OrderRecord) => {
    const docId = resolveOrderDocId(order);
    if (busyOrderId === docId) return;
    setBusyOrderId(docId);
    try {
      const isPaid = order.paymentStatus === 'paid';
      const nowIso = new Date().toISOString();
      const actor = user?.email || adminProfile?.email || 'counter';
      await safeUpdateDoc('orders', docId, {
        status: isPaid ? 'completed' : 'delivered',
        operationalState: isPaid ? 'COMPLETED' : 'DELIVERED_PENDING_HANDOVER',
        deliveredAt: order.deliveredAt || nowIso,
        ...(isPaid ? {completedAt: order.completedAt || nowIso, completedBy: actor} : {codCollectionStatus: 'collected_by_rider'}),
        updatedBy: actor,
        updatedAt: nowIso,
      });
      void safeSetDoc('publicOrderTracking', docId, {
        id: docId,
        orderNumber: order.orderNumber,
        orderType: order.orderType,
        status: isPaid ? 'completed' : 'delivered',
        paymentMethod: order.paymentMethod || 'Cash on Delivery',
        paymentStatus: order.paymentStatus || 'unpaid',
        totalPkr: order.totalPkr,
        ...(isPaid ? {completedAt: order.completedAt || nowIso} : {}),
        updatedAt: nowIso,
      }).catch(() => {});
      pushToast(
        'success',
        isPaid
          ? `Order #${order.orderNumber} delivered & completed!`
          : `Order #${order.orderNumber} moved to COD Collect.`,
      );
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Could not mark delivered.');
    } finally {
      setBusyOrderId(null);
    }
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
    const assignment = riderAssignments.find((a) => a.orderId === order.id);
    const expected = Math.round(
      Number(assignment?.collectedCashPkr ?? order.codCollectedByRiderPkr ?? order.totalPkr ?? 0),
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
        await confirmRiderCashAtCounter(handoverTarget.assignment, {
          confirmedAmountPkr: received,
          note: handoverNote.trim(),
        });
      } else {
        const order = handoverTarget.order;
        const evalCod = evaluateCodHandover({
          expectedPkr: order.totalPkr,
          riderCollectedPkr: order.codCollectedByRiderPkr ?? order.totalPkr,
          counterReceivedPkr: received,
        });
        const nowIso = new Date().toISOString();
        await safeUpdateDoc('orders', resolveOrderDocId(order), {
          status: evalCod.legacyOrderStatus,
          ...(evalCod.hasDiscrepancy
            ? {needsAdminReview: true}
            : {completedAt: order.completedAt || nowIso}),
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
            ? `COD discrepancy recorded (Short ${formatPkr(evalCod.shortagePkr)}).`
            : `COD ${formatPkr(received)} received for #${order.orderNumber}.`,
        );
      }
      setHandoverTarget(null);
      setReceivedCashInput('');
      setHandoverNote('');
    } finally {
      setConfirmingHandover(false);
    }
  };

  const handleCompleteTakeawayOrder = async (order: OrderRecord) => {
    const paySummary = computeOrderPaymentSummary(order);
    if (paySummary.remainingBalancePkr > 0) {
      const res = await collectOrderPayment({
        order,
        payments: [{method: 'Cash', amountPkr: paySummary.remainingBalancePkr}],
        note: `Takeaway cash collected at Counter POS`,
        completeOrderAfter: true,
      });
      if (res.ok) {
        pushToast('success', `Order #${order.orderNumber} paid & completed!`);
      } else {
        pushToast('error', res.message);
      }
      return;
    }
    await handlePipelineTransition(order, 'COMPLETED');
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
    pushToast('info', mode === 'rawbt' ? 'RawBT Direct printing enabled.' : 'Browser Print mode enabled.');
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

  const handleRunTestPrint = async () => {
    setTestingPrint(true);
    try {
      const res = await dispatchRawBtTestPrint({
        paperWidth,
        settings,
        appLabel: 'Dera Counter POS',
      });
      pushToast(res.ok ? 'success' : 'error', res.message);
    } finally {
      setTestingPrint(false);
    }
  };

  const handleDeleteAccount = async () => {
    if (deletingAccount) return;
    setDeletingAccount(true);
    try {
      if (user?.uid) {
        await deleteDoc(doc(db, 'admins', user.uid)).catch(() => {});
      }
      if (user?.email) {
        await deleteDoc(doc(db, 'authorizedEmails', user.email.trim().toLowerCase())).catch(() => {});
      }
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

  // Loading Screen
  if (!authReady) {
    return (
      <div className={`min-h-screen ${ui.canvas} flex items-center justify-center p-6`}>
        <div className={`${ui.surface} border ${ui.border} ${ui.shadow3d} rounded-3xl px-6 py-5 flex items-center gap-3`}>
          <RefreshCw className="w-5 h-5 text-[#f97316] animate-spin" />
          <span className="text-sm font-extrabold">Starting Dera Shanwari Counter POS...</span>
        </div>
      </div>
    );
  }

  // Strict Firebase Google RBAC Auth Gate (Command Desk Theme)
  if (!isCounterAuthorized) {
    return (
      <div className="min-h-screen bg-[#0b0f17] text-[#f8fafc] flex items-center justify-center p-4">
        <div className="w-full max-w-[400px] rounded-[24px] bg-[#131b29] border border-white/10 shadow-[0_18px_40px_rgba(0,0,0,0.55),inset_0_1px_0_rgba(255,255,255,0.12)] px-5 py-6 text-center space-y-4">
          <div className="w-[54px] h-[54px] mx-auto rounded-2xl bg-gradient-to-br from-[#f97316] to-[#c2410c] text-white flex items-center justify-center shadow-lg shadow-orange-950/50">
            <ShieldCheck className="w-7 h-7" />
          </div>
          <div>
            <h1 className="text-[19px] font-extrabold tracking-tight text-[#f8fafc]">
              Dera Shanwari Counter POS
            </h1>
            <p className="text-xs text-[#94a3b8] mt-1">
              Seeray, Mandi Bahauddin • Cashier &amp; Dispatch Terminal
            </p>
          </div>

          {authError && (
            <div
              role="alert"
              className="rounded-xl bg-[#ef4444]/15 border border-[#ef4444]/45 px-3 py-2.5 text-xs text-red-200 text-left"
            >
              {authError}
            </div>
          )}

          {user && !authError && (
            <div className="rounded-xl bg-[#ef4444]/15 border border-[#ef4444]/45 px-3 py-2.5 text-xs text-red-200 text-left space-y-1">
              <div className="inline-block px-2.5 py-0.5 rounded-full bg-[#ef4444]/25 text-red-300 text-[11px] font-extrabold">
                Access Denied
              </div>
              <p className="leading-relaxed">
                Signed in as <strong>{user.email}</strong>, which is not authorized for the Counter Portal. This attempt has been logged for the Owner.
              </p>
            </div>
          )}

          {!user && (
            <p className="text-[13px] text-[#94a3b8] leading-relaxed">
              Sign in with your Owner-approved Counter Google account to open the Command Desk.
            </p>
          )}

          <div className="space-y-2.5 pt-1">
            <button
              type="button"
              onClick={() => void signInWithGoogle()}
              className="w-full py-3 rounded-[13px] bg-[#f97316] hover:bg-[#fb923c] active:scale-[0.98] text-white font-extrabold text-[13px] shadow-[0_3px_0_#c2410c] transition cursor-pointer"
            >
              Sign in with Google
            </button>
            <button
              type="button"
              onClick={() => void signInWithGoogleRedirect()}
              className="w-full py-2.5 rounded-[13px] bg-[#1b2538] hover:bg-[#24324b] text-[#f8fafc] border border-white/10 font-bold text-xs transition cursor-pointer"
            >
              Use Redirect Sign-In (Mobile / WebView)
            </button>
            {user && (
              <button
                type="button"
                onClick={() => void logout()}
                className="w-full py-2.5 rounded-[13px] bg-[#ef4444]/15 hover:bg-[#ef4444]/25 text-red-300 border border-[#ef4444]/40 font-bold text-xs transition cursor-pointer"
              >
                Sign Out ({user.email})
              </button>
            )}
            {onOpenCustomerMenu && (
              <button
                type="button"
                onClick={onOpenCustomerMenu}
                className="w-full py-2 rounded-[13px] text-[#94a3b8] hover:text-white text-xs font-semibold transition cursor-pointer"
              >
                ← Back to Customer Menu
              </button>
            )}
          </div>
        </div>
      </div>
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

    return (
      <div
        key={order.id}
        className={`rounded-2xl border p-3 mb-2.5 ${
          isCodCard
            ? 'border-[#eab308]/75 bg-[#eab308]/10'
            : ui.orderCard
        }`}
      >
        <div className="flex items-start justify-between gap-2 mb-1">
          <div>
            <div className="text-sm font-extrabold">
              #{order.orderNumber}
            </div>
            <div className={`text-[11px] font-semibold ${ui.muted}`}>
              {orderTypeToLabel(order.orderType)} · {formatTimeOnly(order.createdAt)}
            </div>
          </div>
          <div className="text-right">
            <div className="text-sm font-black text-[#f97316]">{formatPkr(order.totalPkr)}</div>
            <span
              className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-extrabold ${
                order.paymentStatus === 'paid'
                  ? 'bg-[#22c55e]/20 text-[#4ade80]'
                  : 'bg-[#eab308]/20 text-[#facc15]'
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
            <div className="text-[#0ea5e9] font-bold">
              Rider: {order.riderName}
            </div>
          )}
          {order.notes && (
            <div className="text-[#facc15] font-semibold">Note: {order.notes}</div>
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
              className="w-full py-1.5 rounded-xl bg-[#0ea5e9]/15 border border-[#0ea5e9]/40 text-[#38bdf8] text-[11px] font-extrabold flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <MapPin className="w-3.5 h-3.5" />
              <span>{hasRiderPin ? 'Track Live Rider GPS' : 'View Delivery Location'}</span>
            </button>
          </div>
        )}

        <div className="grid grid-cols-2 gap-1.5">
          {stage === 'new' && (
            <>
              <button
                type="button"
                disabled={isBusy}
                onClick={() => void handlePipelineTransition(order, 'PREPARING', true)}
                className="col-span-2 py-2 rounded-[11px] bg-[#22c55e] text-white font-extrabold text-[11px] shadow-[0_3px_0_#15803d] active:scale-[0.97] disabled:opacity-60 cursor-pointer"
              >
                {isBusy ? 'Updating...' : 'Accept & Kitchen Print'}
              </button>
              <button
                type="button"
                onClick={() => void triggerSlipPrint(order, 'bill', true)}
                className={`py-1.5 rounded-[11px] font-extrabold text-[11px] cursor-pointer ${ui.neutralBtn}`}
              >
                Print Bill
              </button>
              <button
                type="button"
                onClick={() => {
                  setRejectingOrder(order);
                  setRejectReason('Item out of stock');
                }}
                className="py-1.5 rounded-[11px] bg-[#ef4444] text-white font-extrabold text-[11px] shadow-[0_2px_0_#b91c1c] active:scale-[0.97] cursor-pointer"
              >
                Reject
              </button>
            </>
          )}

          {stage === 'preparing' && (
            <>
              <button
                type="button"
                disabled={isBusy}
                onClick={() => void handlePipelineTransition(order, 'READY')}
                className="col-span-2 py-2 rounded-[11px] bg-[#22c55e] text-white font-extrabold text-[11px] shadow-[0_3px_0_#15803d] active:scale-[0.97] disabled:opacity-60 cursor-pointer"
              >
                {isBusy ? 'Updating...' : 'Mark Ready'}
              </button>
              <button
                type="button"
                onClick={() => void triggerSlipPrint(order, 'kitchen', true)}
                className="py-1.5 rounded-[11px] bg-[#eab308] text-slate-950 font-extrabold text-[11px] shadow-[0_2px_0_#a16207] cursor-pointer"
              >
                Kitchen Print
              </button>
              <button
                type="button"
                onClick={() => void triggerSlipPrint(order, 'bill', true)}
                className={`py-1.5 rounded-[11px] font-extrabold text-[11px] cursor-pointer ${ui.neutralBtn}`}
              >
                Print Bill
              </button>
            </>
          )}

          {stage === 'ready' && (
            <>
              {order.orderType === 'delivery' ? (
                <button
                  type="button"
                  onClick={() => setAssignRiderOrder(order)}
                  className="col-span-2 py-2 rounded-[11px] bg-[#f97316] text-white font-extrabold text-[11px] shadow-[0_3px_0_#c2410c] active:scale-[0.97] cursor-pointer"
                >
                  Assign Rider
                </button>
              ) : (
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => void handleCompleteTakeawayOrder(order)}
                  className="col-span-2 py-2 rounded-[11px] bg-[#22c55e] text-white font-extrabold text-[11px] shadow-[0_3px_0_#15803d] active:scale-[0.97] disabled:opacity-60 cursor-pointer"
                >
                  {order.paymentStatus === 'paid' ? 'Handover & Complete' : 'Collect Cash & Complete'}
                </button>
              )}
              <button
                type="button"
                onClick={() => void triggerSlipPrint(order, 'bill', true)}
                className={`py-1.5 rounded-[11px] font-extrabold text-[11px] cursor-pointer ${ui.neutralBtn}`}
              >
                Print Bill
              </button>
              <button
                type="button"
                onClick={() => void triggerSlipPrint(order, 'kitchen', true)}
                className="py-1.5 rounded-[11px] bg-[#eab308] text-slate-950 font-extrabold text-[11px] shadow-[0_2px_0_#a16207] cursor-pointer"
              >
                Kitchen Print
              </button>
            </>
          )}

          {stage === 'on_way' && (
            <>
              <button
                type="button"
                disabled={isBusy}
                onClick={() => void handleMarkOrderDelivered(order)}
                className="col-span-2 py-2 rounded-[11px] bg-[#22c55e] text-white font-extrabold text-[11px] shadow-[0_3px_0_#15803d] active:scale-[0.97] disabled:opacity-60 cursor-pointer"
              >
                {order.paymentStatus === 'paid' ? 'Mark Delivered & Done' : 'Delivered (COD)'}
              </button>
              <button
                type="button"
                onClick={() => setRiderGpsOrder(order)}
                className="py-1.5 rounded-[11px] bg-[#0ea5e9] text-white font-extrabold text-[11px] cursor-pointer"
              >
                Track GPS
              </button>
              <button
                type="button"
                onClick={() => setAssignRiderOrder(order)}
                className={`py-1.5 rounded-[11px] font-extrabold text-[11px] cursor-pointer ${ui.neutralBtn}`}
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
                className="col-span-2 py-2 rounded-[11px] bg-[#22c55e] text-white font-extrabold text-[11px] shadow-[0_3px_0_#15803d] active:scale-[0.97] cursor-pointer"
              >
                Cash Received &amp; Complete
              </button>
              <button
                type="button"
                onClick={() => void triggerSlipPrint(order, 'bill', true)}
                className={`col-span-2 py-1.5 rounded-[11px] font-extrabold text-[11px] cursor-pointer ${ui.neutralBtn}`}
              >
                Print Bill
              </button>
            </>
          )}
        </div>
      </div>
    );
  };

  // Shared 50px per-table BUMP bar content (NO "Bump All" button!)
  const renderBumpChips = () => {
    if (bumpStripEntries.length === 0) {
      return <span className={`text-[11px] whitespace-nowrap ${ui.muted}`}>No active tables</span>;
    }
    return bumpStripEntries.map((entry) => (
      <button
        key={entry.tableId}
        type="button"
        onClick={() => {
          setBumpTarget({tableLabel: entry.tableLabel, order: entry.order});
          setBumpReason('customer_walked_out');
          setBumpNotes('');
        }}
        className="shrink-0 inline-flex items-center gap-1.5 h-[34px] px-2.5 rounded-[10px] border border-[#ef4444]/55 bg-[#ef4444]/15 text-[11px] font-extrabold whitespace-nowrap cursor-pointer active:scale-95 transition"
      >
        <span>{entry.tableLabel}</span>
        <strong className="text-red-400">{formatPkr(entry.totalPkr)}</strong>
        <span className={ui.muted}>· Bump</span>
      </button>
    ));
  };

  const activeGuestsValue = customGuestMode
    ? Math.max(1, Number.parseInt(customGuestInput, 10) || 2)
    : guestCount;

  return (
    <div
      data-theme={themeMode}
      className={`min-h-screen ${ui.canvas} pb-24 overflow-x-hidden transition-colors duration-200`}
    >
      {/* STICKY TOP HEADER */}
      <header
        className={`sticky top-0 z-40 h-16 px-2.5 sm:px-3.5 border-b flex items-center justify-between gap-1.5 sm:gap-2 ${ui.glass}`}
      >
        <div className="flex items-center gap-1.5 sm:gap-2 min-w-0 flex-1 overflow-hidden">
          <div className="w-[34px] h-[34px] sm:w-[38px] sm:h-[38px] rounded-xl bg-gradient-to-br from-[#f97316] to-[#c2410c] text-white flex items-center justify-center shrink-0 shadow-md shadow-orange-950/30">
            <UtensilsCrossed className="w-[18px] h-[18px] sm:w-[20px] sm:h-[20px]" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <h1 className="hidden min-[460px]:block text-[14px] sm:text-[15px] font-extrabold whitespace-nowrap truncate">
                Dera Shanwari
              </h1>
              <PortalSyncStatusBadge
                isOnline={isOnline}
                isSyncing={isSyncing}
                pendingCount={pendingSyncCount}
                lastSyncError={lastSyncError}
                syncConflicts={syncConflicts}
                onDismissConflict={(id) => void dismissSyncConflict(id)}
                isDark={isDark}
                compact
                testId="counter-sync-status-badge"
              />
            </div>
            <div className="flex items-center gap-1 mt-0.5 flex-wrap">
              <span className="px-1.5 py-[1px] rounded-full bg-[#22c55e]/15 text-[#4ade80] text-[9px] sm:text-[10px] font-extrabold">
                {orderTypeToLabel(orderType)}
              </span>
              {orderType === 'dine_in' && selectedTableObj && (
                <span className="px-1.5 py-[1px] rounded-full bg-[#f97316]/20 text-[#f97316] text-[9px] sm:text-[10px] font-extrabold">
                  T{selectedTableObj.number} · {activeGuestsValue}G
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
          {/* Import WhatsApp Order Button inside Counter Header */}
          <button
            type="button"
            data-testid="counter-import-whatsapp-btn"
            aria-label="Import WhatsApp Order"
            onClick={() => setWhatsappImportOpen(true)}
            title="Import WhatsApp Order"
            className="relative flex flex-col items-center justify-center min-w-[50px] sm:min-w-[82px] h-[42px] sm:h-[44px] px-1.5 sm:px-2 rounded-[12px] sm:rounded-[13px] border border-[#25D366]/60 bg-[#25D366]/15 hover:bg-[#25D366]/25 text-[#25D366] text-[9px] sm:text-[10px] font-extrabold gap-0.5 cursor-pointer transition"
          >
            <MessageSquare className="w-[15px] h-[15px] sm:w-[17px] sm:h-[17px]" />
            <span className="sm:hidden">WhatsApp</span>
            <span className="hidden sm:inline whitespace-nowrap">Import WhatsApp</span>
          </button>

          {/* T Tables Button */}
          <button
            type="button"
            onClick={() => setTablesModalOpen(true)}
            title="Tables Grid & Kitchen Print"
            className={`relative flex flex-col items-center justify-center min-w-[44px] sm:min-w-[54px] h-[42px] sm:h-[44px] px-1 sm:px-1.5 rounded-[12px] sm:rounded-[13px] border text-[9px] sm:text-[10px] font-extrabold gap-0.5 cursor-pointer transition ${
              activeTablesCount > 0
                ? 'bg-[#f97316] border-[#f97316] text-white'
                : 'border-[#f97316] bg-[#f97316]/15 text-[#fb923c]'
            }`}
          >
            <span className="text-[14px] sm:text-[15px] font-black leading-none">T</span>
            <span
              className={`absolute -top-1.5 -right-1 min-w-[16px] sm:min-w-[18px] h-[16px] sm:h-[18px] px-1 rounded-full text-[9px] sm:text-[10px] font-extrabold flex items-center justify-center border ${
                activeTablesCount > 0
                  ? 'bg-[#f97316] border-white/30 text-white'
                  : `${ui.elevated} ${ui.border}`
              }`}
            >
              {activeTablesCount}
            </span>
            <span>Tables</span>
          </button>

          {/* Orders Pipeline Button (NON-TABLE orders only!) */}
          <button
            type="button"
            onClick={() => setOrdersModalOpen(true)}
            title="Orders Pipeline (Takeaway & Delivery)"
            className={`relative flex flex-col items-center justify-center min-w-[44px] sm:min-w-[52px] h-[42px] sm:h-[44px] px-1 sm:px-1.5 rounded-[12px] sm:rounded-[13px] border text-[9px] sm:text-[10px] font-extrabold gap-0.5 cursor-pointer ${ui.surface} ${ui.border}`}
          >
            <FileText className="w-[15px] h-[15px] sm:w-[17px] sm:h-[17px]" />
            <span className="absolute -top-1.5 -right-1 min-w-[16px] sm:min-w-[18px] h-[16px] sm:h-[18px] px-1 rounded-full bg-[#f97316] text-white text-[9px] sm:text-[10px] font-extrabold flex items-center justify-center">
              {nonTableActiveCount}
            </span>
            <span>Orders</span>
          </button>

          {/* Profile & Printer Button */}
          <button
            type="button"
            onClick={() => void openProfileModal()}
            title="Profile & Printer"
            className={`relative flex flex-col items-center justify-center min-w-[44px] sm:min-w-[52px] h-[42px] sm:h-[44px] px-1 sm:px-1.5 rounded-[12px] sm:rounded-[13px] border text-[9px] sm:text-[10px] font-extrabold gap-0.5 cursor-pointer ${ui.surface} ${ui.border}`}
          >
            <User className="w-[15px] h-[15px] sm:w-[17px] sm:h-[17px]" />
            <span>Profile</span>
          </button>
        </div>
      </header>

      {/* FULL-WIDTH 50PX HORIZONTAL BUMP STRIP (NO "Bump All") */}
      <div
        aria-label="Active table bump strip"
        className={`sticky top-16 z-30 w-full h-[50px] px-3 border-b flex items-center gap-2 ${ui.surface} ${ui.border}`}
      >
        <div className="shrink-0 px-2 py-1 rounded-lg bg-[#ef4444]/15 border border-[#ef4444]/50 text-[#f87171] text-[10px] font-black tracking-wider">
          BUMP
        </div>
        <div className="flex items-center gap-2 overflow-x-auto flex-1 h-full no-scrollbar">
          {renderBumpChips()}
        </div>
      </div>

      {/* MAIN POS WORKSPACE (MENU UPFRONT) */}
      <main className="max-w-[1180px] mx-auto px-3.5 py-3">
        {/* Search Toolbar */}
        <div className="flex items-center gap-2 flex-wrap">
          <div
            className={`flex-1 min-w-[190px] flex items-center gap-2 px-3 py-2.5 rounded-[15px] border ${ui.surface} ${ui.border} ${ui.shadow3d}`}
          >
            <Search className={`w-4 h-4 shrink-0 ${ui.muted}`} />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search Karahi, Bar B Q, Pizza, Drinks..."
              autoComplete="off"
              className="flex-1 bg-transparent outline-none text-[13px]"
            />
            {searchQuery && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => setSearchQuery('')}
                className={`w-6 h-6 rounded-full text-xs font-extrabold cursor-pointer ${
                  isDark ? 'bg-white/15 text-white' : 'bg-slate-200 text-slate-900'
                }`}
              >
                ×
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={() => setOrdersModalOpen(true)}
            className="px-3.5 py-2.5 rounded-[15px] border border-[#f97316]/50 bg-[#f97316]/15 text-[#fb923c] text-xs font-extrabold whitespace-nowrap cursor-pointer"
          >
            Orders ({nonTableActiveCount})
          </button>
        </div>

        {/* 3-Column Channel Switcher Bar (Dine-In / Takeaway / Delivery — no WA button) */}
        <div className="grid grid-cols-3 gap-2 mt-2.5">
          {(['dine_in', 'takeaway', 'delivery'] as OrderType[]).map((mode) => {
            const active = orderType === mode;
            return (
              <button
                key={mode}
                type="button"
                onClick={() => setOrderType(mode)}
                className={`py-2.5 px-2 rounded-[13px] border text-xs font-extrabold cursor-pointer transition ${
                  active
                    ? 'bg-[#f97316] border-[#f97316] text-white shadow-[0_4px_12px_rgba(249,115,22,0.28)]'
                    : `${ui.surface} ${ui.border}`
                }`}
              >
                {orderTypeToLabel(mode)}
              </button>
            );
          })}
        </div>

        {/* Inline Customer Fields for Takeaway / Delivery */}
        {orderType !== 'dine_in' && (
          <div className={`mt-2 p-2.5 rounded-[14px] border ${ui.surface} ${ui.border}`}>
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
                placeholder="Phone (03XX-XXXXXXX) *"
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

        {/* Horizontal Category Strip */}
        <div className="flex gap-2 overflow-x-auto pt-3 pb-1.5 no-scrollbar">
          {categories.map((cat) => {
            const active = selectedCategory === cat;
            return (
              <button
                key={cat}
                type="button"
                onClick={() => setSelectedCategory(cat)}
                className={`shrink-0 px-3.5 py-[7px] rounded-full border text-xs font-bold whitespace-nowrap cursor-pointer transition ${
                  active
                    ? 'bg-[#f97316] border-[#f97316] text-white'
                    : `${ui.surface} ${ui.border}`
                }`}
              >
                {cat}
              </button>
            );
          })}
        </div>

        {/* Responsive Menu Grid */}
        {filteredMenu.length === 0 ? (
          <div className={`mt-4 rounded-2xl border p-8 text-center ${ui.surface} ${ui.border}`}>
            <h3 className="text-sm font-extrabold">No dishes found</h3>
            <p className={`text-xs mt-1 ${ui.muted}`}>
              Try searching another item name or category.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3 mt-2">
            {filteredMenu.map((item) => {
              const qty = cartQtyByItemId.get(item.id) || 0;
              const options = getSelectableDishOptions(item);
              const hasVariants = options.length > 0;
              const displayImg = resolveDishDisplayImage(item);
              const catLabel = String(item.categoryName || 'Specials');
              return (
                <div
                  key={item.id}
                  className={`flex flex-col rounded-[18px] border overflow-hidden ${ui.surface} ${ui.shadow3d} ${
                    qty > 0 ? 'border-[#f97316]' : ui.border
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => handleTapDish(item)}
                    className={`relative h-[110px] w-full flex items-center justify-center overflow-hidden cursor-pointer ${ui.elevated}`}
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
                    {qty > 0 && (
                      <span className="absolute top-2 right-2 px-2 py-0.5 rounded-full bg-[#f97316] text-white text-[11px] font-extrabold">
                        {qty}x
                      </span>
                    )}
                    {hasVariants && (
                      <span className="absolute bottom-1.5 left-2 px-1.5 py-0.5 rounded-md bg-[#0b0f17]/80 text-[#f8fafc] text-[10px] font-bold">
                        {options.length} options
                      </span>
                    )}
                  </button>

                  <div className="p-2.5 flex flex-col justify-between flex-1 gap-2">
                    <div>
                      <div className="text-[13px] font-extrabold leading-tight line-clamp-2">
                        {item.name}
                      </div>
                      <div className={`text-[11px] mt-0.5 ${ui.muted}`}>{catLabel}</div>
                    </div>

                    <div className="flex items-center justify-between gap-1.5">
                      <span className="text-[13px] font-extrabold text-[#f97316]">
                        {formatPkr(item.pricePkr)}
                      </span>

                      {qty > 0 && !hasVariants ? (
                        <div
                          className={`flex items-center gap-1 p-0.5 rounded-[11px] border ${ui.elevated} ${ui.border}`}
                        >
                          <button
                            type="button"
                            aria-label={`Decrease ${item.name}`}
                            onClick={() => updateCartSimpleItemQty(item, -1)}
                            className="w-[26px] h-[26px] rounded-lg bg-[#f97316] text-white font-extrabold flex items-center justify-center cursor-pointer"
                          >
                            <Minus className="w-3.5 h-3.5" />
                          </button>
                          <span className="min-w-[18px] text-center text-xs font-extrabold">
                            {qty}
                          </span>
                          <button
                            type="button"
                            aria-label={`Increase ${item.name}`}
                            onClick={() => updateCartSimpleItemQty(item, 1)}
                            className="w-[26px] h-[26px] rounded-lg bg-[#f97316] text-white font-extrabold flex items-center justify-center cursor-pointer"
                          >
                            <Plus className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          aria-label={`Add ${item.name}`}
                          onClick={() => handleTapDish(item)}
                          className="w-[34px] h-[34px] rounded-[11px] bg-[#f97316] text-white text-lg font-extrabold flex items-center justify-center shadow-[0_2px_0_#c2410c] active:scale-95 cursor-pointer"
                        >
                          <Plus className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </main>

      {/* FLOATING BOTTOM CART BAR */}
      {cartItemCount > 0 && (
        <div
          className={`fixed bottom-3 left-1/2 -translate-x-1/2 w-[calc(100%-20px)] max-w-[620px] z-40 flex items-center justify-between gap-2 px-3 py-2.5 rounded-[18px] border border-[#f97316] shadow-[0_14px_32px_rgba(0,0,0,0.55)] ${ui.surface}`}
        >
          <div className="flex items-center gap-2">
            <span className="px-2.5 py-1 rounded-full bg-[#f97316]/20 text-[#f97316] text-[11px] font-extrabold">
              {cartItemCount} {cartItemCount === 1 ? 'Item' : 'Items'}
            </span>
            <strong className="text-sm font-extrabold">{formatPkr(cartTotal)}</strong>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={submittingOrder}
              onClick={() => void submitCounterOrder('kitchen')}
              className="px-3 py-2 rounded-[12px] bg-[#eab308] text-slate-950 font-extrabold text-[11px] shadow-[0_3px_0_#a16207] active:scale-95 disabled:opacity-60 cursor-pointer"
            >
              Kitchen Print
            </button>
            <button
              type="button"
              onClick={() => setViewOrderModalOpen(true)}
              className="px-3 py-2 rounded-[12px] bg-[#f97316] text-white font-extrabold text-[11px] shadow-[0_3px_0_#c2410c] active:scale-95 cursor-pointer"
            >
              Checkout
            </button>
          </div>
        </div>
      )}

      {/* MODAL 1: FULL-SCREEN HORIZONTAL SWIPE ORDERS PIPELINE (TABLE ORDERS EXCLUDED) */}
      {ordersModalOpen && (
        <div className={`fixed inset-0 z-50 flex flex-col ${ui.modalBg}`}>
          <div className={`flex items-center justify-between gap-2 px-4 py-3.5 border-b ${ui.glass}`}>
            <div>
              <h3 className="text-base font-extrabold">Orders Pipeline</h3>
              <p className={`text-[11px] ${ui.muted}`}>
                Takeaway &amp; Delivery Orders: New → Preparing → Ready → On Way → COD Collect (Table orders stay in Tables)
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

          {/* 50PX Per-Table Bump Bar inside Orders Pipeline (NO "Bump All") */}
          <div className={`w-full h-[50px] px-3 border-b flex items-center gap-2 shrink-0 ${ui.surface} ${ui.border}`}>
            <span className="shrink-0 px-2 py-1 rounded-lg bg-[#ef4444]/15 border border-[#ef4444]/50 text-[#f87171] text-[10px] font-black tracking-wider">
              TABLES
            </span>
            <div className="flex items-center gap-2 overflow-x-auto flex-1 h-full no-scrollbar">
              {renderBumpChips()}
            </div>
          </div>

          {/* Stage Tabs */}
          <div className={`flex gap-1.5 overflow-x-auto px-3.5 py-2.5 border-b shrink-0 no-scrollbar ${ui.border}`}>
            {PIPELINE_TABS.map((tab) => {
              const active = ordersStageTab === tab.id;
              const cnt = tab.id === 'item_counts' ? null : stageBuckets[tab.id].length;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => scrollToStagePane(tab.id)}
                  className={`shrink-0 inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border text-xs font-extrabold whitespace-nowrap cursor-pointer ${
                    active
                      ? 'bg-[#f97316] border-[#f97316] text-white'
                      : `${ui.surface} ${ui.border}`
                  }`}
                >
                  <span>{tab.label}</span>
                  {cnt !== null && (
                    <span
                      className={`px-1.5 py-0.2 rounded-full text-[10px] font-black ${
                        active ? 'bg-black/25 text-white' : ui.elevated
                      }`}
                    >
                      {cnt}
                    </span>
                  )}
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
                {id: 'new' as const, title: 'New Orders', badgeCls: 'bg-[#eab308]/20 text-[#facc15]'},
                {id: 'preparing' as const, title: 'Preparing (Kitchen)', badgeCls: 'bg-[#f97316]/20 text-[#f97316]'},
                {id: 'ready' as const, title: 'Ready for Dispatch', badgeCls: 'bg-[#22c55e]/20 text-[#4ade80]'},
                {id: 'on_way' as const, title: 'On Way (With Rider)', badgeCls: 'bg-[#0ea5e9]/20 text-[#38bdf8]'},
                {id: 'cod_unpaid' as const, title: 'COD Cash Pending', badgeCls: 'bg-[#eab308]/20 text-[#facc15]'},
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

            {/* Today's Item Counts Pane */}
            <section
              data-pane="item_counts"
              className={`shrink-0 w-[92%] max-w-[440px] md:w-[360px] h-full flex flex-col snap-start rounded-[20px] border overflow-hidden ${ui.paneCard}`}
            >
              <div className={`flex items-center justify-between px-3.5 py-3 border-b text-[13px] font-extrabold ${ui.elevated} ${ui.border}`}>
                <strong>Today&apos;s Item Counts</strong>
                <span className="px-2.5 py-0.5 rounded-full bg-[#f97316]/20 text-[#f97316] text-[11px] font-extrabold">
                  {dailyItemCounts.reduce((s, x) => s + x.qty, 0)} sold
                </span>
              </div>
              <div className="flex-1 overflow-y-auto p-3 space-y-2">
                {dailyItemCounts.length === 0 ? (
                  <div className={`text-center py-10 text-xs ${ui.muted}`}>
                    No items recorded today yet.
                  </div>
                ) : (
                  dailyItemCounts.map((row) => (
                    <div
                      key={row.key}
                      className={`flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl border ${ui.orderCard}`}
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-extrabold truncate">{row.name}</div>
                        {row.variantLabel && (
                          <div className={`text-[10px] ${ui.muted}`}>{row.variantLabel}</div>
                        )}
                      </div>
                      <div className="text-right shrink-0">
                        <div className="text-sm font-black text-[#f97316]">{row.qty}x</div>
                        <div className={`text-[10px] font-bold ${ui.muted}`}>
                          {formatPkr(row.revenuePkr)}
                        </div>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </section>
          </div>
        </div>
      )}

      {/* MODAL 2: TABLES GRID (T) */}
      {tablesModalOpen && (
        <div
          className={`fixed inset-0 z-50 ${ui.backdrop} backdrop-blur-sm flex items-end sm:items-center justify-center sm:p-4`}
          onClick={() => setTablesModalOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className={`w-full max-w-[780px] max-h-[90vh] rounded-t-[24px] sm:rounded-[24px] border flex flex-col overflow-hidden ${ui.modalBg} ${ui.border}`}
          >
            <div className={`flex items-center justify-between gap-2 px-4 py-3.5 border-b ${ui.glass}`}>
              <div>
                <h3 className="text-base font-extrabold">T — Dining Tables Grid</h3>
                <p className={`text-[11px] ${ui.muted}`}>
                  Tap Free Table to assign • Tap Busy Table for + Add Items / Bill / Cash Collect / Bump
                </p>
              </div>
              <button
                type="button"
                aria-label="Close Tables Grid"
                onClick={() => setTablesModalOpen(false)}
                className={`w-[34px] h-[34px] rounded-[11px] border flex items-center justify-center cursor-pointer ${ui.surface} ${ui.border}`}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 overflow-y-auto flex-1">
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                {sortedTables.map((tbl) => {
                  const activeOrder = getTableActiveOrder(tbl, orders);
                  const occupied = tbl.status === 'occupied' || Boolean(activeOrder);
                  const isSelected = selectedTableId === tbl.id && orderType === 'dine_in';
                  const zone = getZoneLabel(floorNameMap.get(tbl.floorId), tbl.floorId);
                  const guests = tbl.guestCount || activeOrder?.guestCount || 0;
                  const bill = activeOrder?.totalPkr || 0;

                  return (
                    <div
                      key={tbl.id}
                      onClick={() => {
                        if (occupied && cart.length === 0) {
                          setTableDetailId(tbl.id);
                          setBusyPaymentMethod('Cash');
                        }
                      }}
                      className={`flex flex-col gap-1.5 p-3 rounded-2xl border transition ${
                        occupied
                          ? 'border-[#ef4444]/70 bg-[#ef4444]/10 cursor-pointer'
                          : 'border-[#22c55e]/50'
                      } ${isSelected ? 'ring-2 ring-[#f97316]/60 border-[#f97316]' : ''} ${
                        !occupied ? ui.surface : ''
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-base font-black">T{tbl.number}</span>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold border ${
                            occupied
                              ? 'bg-[#ef4444]/20 border-[#ef4444]/40 text-red-400'
                              : 'bg-[#22c55e]/15 border-[#22c55e]/40 text-[#4ade80]'
                          }`}
                        >
                          {occupied ? `${guests || 2} Guests` : 'FREE'}
                        </span>
                      </div>

                      <div className={`text-[11px] ${ui.muted}`}>
                        {zone} · {tbl.seats} Seats
                      </div>

                      {occupied && activeOrder && (
                        <>
                          <div className={`text-[11px] leading-snug px-2 py-1.5 rounded-[10px] max-h-[64px] overflow-hidden ${ui.elevated}`}>
                            {summarizeOrderItems(activeOrder)}
                          </div>
                          <div className="flex items-center justify-between text-[13px] font-black text-[#f97316]">
                            <span className={`text-[11px] font-bold ${ui.muted}`}>Total Bill</span>
                            <span>{formatPkr(bill)}</span>
                          </div>
                        </>
                      )}

                      <div className={`grid gap-1.5 mt-auto pt-1 ${occupied && cart.length === 0 ? 'grid-cols-2' : 'grid-cols-1'}`}>
                        {cart.length > 0 ? (
                          <button
                            type="button"
                            disabled={submittingOrder}
                            onClick={(e) => {
                              e.stopPropagation();
                              setOrderType('dine_in');
                              setSelectedTableId(tbl.id);
                              void submitCounterOrder('kitchen', tbl.id);
                            }}
                            className="py-1.5 rounded-[10px] bg-[#eab308] text-slate-950 font-extrabold text-[11px] shadow-[0_2px_0_#a16207] cursor-pointer"
                          >
                            Kitchen Print (T{tbl.number})
                          </button>
                        ) : occupied ? (
                          <>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                if (activeOrder) {
                                  void triggerSlipPrint(activeOrder, 'kitchen', true);
                                }
                              }}
                              className="py-1.5 rounded-[10px] bg-[#eab308] text-slate-950 font-extrabold text-[11px] shadow-[0_2px_0_#a16207] cursor-pointer"
                            >
                              Kitchen Print
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                if (activeOrder) {
                                  setBumpTarget({tableLabel: `T${tbl.number}`, order: activeOrder});
                                  setBumpReason('customer_walked_out');
                                  setBumpNotes('');
                                }
                              }}
                              className="py-1.5 rounded-[10px] bg-[#ef4444] text-white font-extrabold text-[11px] shadow-[0_2px_0_#b91c1c] cursor-pointer"
                            >
                              Bump
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setOrderType('dine_in');
                              setSelectedTableId(tbl.id);
                              setTablesModalOpen(false);
                              pushToast('info', `Selected Table T${tbl.number} for Dine-In.`);
                            }}
                            className="py-1.5 rounded-[10px] bg-[#22c55e] text-white font-extrabold text-[11px] shadow-[0_2px_0_#15803d] cursor-pointer"
                          >
                            Select T{tbl.number}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 3: BUSY TABLE DETAIL & SETTLEMENT (+ Add Items, Kitchen Print, Print Bill, Bump, Paid & Clear) */}
      {detailTableObj && detailTableOrder && (
        <div
          className={`fixed inset-0 z-50 ${ui.backdrop} backdrop-blur-sm flex items-end sm:items-center justify-center sm:p-4`}
          onClick={() => setTableDetailId(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className={`w-full max-w-[540px] max-h-[88vh] rounded-t-[24px] sm:rounded-[24px] border flex flex-col overflow-hidden ${ui.modalBg} ${ui.border}`}
          >
            <div className={`flex items-center justify-between gap-2 px-4 py-3.5 border-b ${ui.glass}`}>
              <div>
                <h3 className="text-base font-extrabold">
                  Table T{detailTableObj.number}
                </h3>
                <p className={`text-[11px] ${ui.muted}`}>
                  {getZoneLabel(floorNameMap.get(detailTableObj.floorId), detailTableObj.floorId)} ·{' '}
                  {detailTableObj.guestCount || detailTableOrder.guestCount || 2} Guests · #
                  {detailTableOrder.orderNumber}
                </p>
              </div>
              <button
                type="button"
                aria-label="Close Table Detail"
                onClick={() => setTableDetailId(null)}
                className={`w-[34px] h-[34px] rounded-[11px] border flex items-center justify-center cursor-pointer ${ui.surface} ${ui.border}`}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 overflow-y-auto flex-1 space-y-3">
              <div className={`px-3.5 py-3 rounded-[14px] border border-[#f97316] flex items-center justify-between ${ui.surface}`}>
                <span className="text-sm font-extrabold">Current Table Bill</span>
                <strong className="text-lg font-black text-[#f97316]">
                  {formatPkr(detailTableOrder.totalPkr)}
                </strong>
              </div>

              <div>
                <div className={`text-[11px] font-bold mb-1.5 ${ui.muted}`}>Ordered Dishes</div>
                <div className={`rounded-xl border p-3 space-y-1.5 ${ui.surface} ${ui.border}`}>
                  {(detailTableOrder.items || []).map((it) => (
                    <div key={it.lineId} className="flex items-center justify-between text-[13px] gap-2">
                      <span>
                        <strong>{it.quantity}x</strong> {it.name}
                      </span>
                      <span className="font-bold text-[#f97316] shrink-0">
                        {formatPkr(it.lineTotalPkr)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              <div>
                <div className={`text-[11px] font-bold mb-1.5 ${ui.muted}`}>Payment Method</div>
                <div className="grid grid-cols-3 gap-2">
                  {(['Cash', 'EasyPaisa', 'JazzCash'] as BusyPaymentMethod[]).map((method) => {
                    const active = busyPaymentMethod === method;
                    return (
                      <button
                        key={method}
                        type="button"
                        onClick={() => setBusyPaymentMethod(method)}
                        className={`py-2 rounded-xl border text-xs font-extrabold cursor-pointer ${
                          active
                            ? 'bg-[#f97316] border-[#f97316] text-white'
                            : `${ui.surface} ${ui.border}`
                        }`}
                      >
                        {method}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className={`p-3.5 border-t grid grid-cols-2 gap-2 ${ui.glass}`}>
              <button
                type="button"
                onClick={() => {
                  setOrderType('dine_in');
                  setSelectedTableId(detailTableObj.id);
                  setGuestCount(detailTableObj.guestCount || detailTableOrder.guestCount || 2);
                  setTableDetailId(null);
                  setTablesModalOpen(false);
                  pushToast('info', `Pick dishes to add to Table T${detailTableObj.number}.`);
                }}
                className={`py-2.5 rounded-[13px] font-extrabold text-xs cursor-pointer ${ui.neutralBtn}`}
              >
                + Add Items
              </button>
              <button
                type="button"
                onClick={() => void triggerSlipPrint(detailTableOrder, 'kitchen', true)}
                className="py-2.5 rounded-[13px] bg-[#eab308] text-slate-950 font-extrabold text-xs shadow-[0_3px_0_#a16207] active:scale-95 cursor-pointer"
              >
                Kitchen Print
              </button>
              <button
                type="button"
                onClick={() => void triggerSlipPrint(detailTableOrder, 'bill', true)}
                className="col-span-2 py-2.5 rounded-[13px] bg-[#0ea5e9] text-white font-extrabold text-xs active:scale-95 flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>Print Bill</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setBumpTarget({
                    tableLabel: `T${detailTableObj.number}`,
                    order: detailTableOrder,
                  });
                  setBumpReason('customer_walked_out');
                  setBumpNotes('');
                }}
                className="py-2.5 rounded-[13px] bg-[#ef4444] text-white font-extrabold text-xs shadow-[0_3px_0_#b91c1c] active:scale-95 cursor-pointer"
              >
                Bump Table
              </button>
              <button
                type="button"
                disabled={settlingTable}
                onClick={() => void handleSettleBusyTable()}
                className="py-2.5 rounded-[13px] bg-[#22c55e] text-white font-extrabold text-xs shadow-[0_3px_0_#15803d] active:scale-95 disabled:opacity-60 cursor-pointer"
              >
                {settlingTable ? 'Collecting...' : 'Paid & Clear'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 4: BUMP REASON MODAL */}
      {bumpTarget && (
        <div
          className={`fixed inset-0 z-[60] ${ui.backdrop} backdrop-blur-sm flex items-end sm:items-center justify-center sm:p-4`}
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
                          ? 'bg-[#f97316] border-[#f97316] text-white'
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
                className="py-2.5 rounded-[13px] bg-[#ef4444] text-white font-extrabold text-xs shadow-[0_3px_0_#b91c1c] disabled:opacity-60 cursor-pointer"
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
          className={`fixed inset-0 z-50 ${ui.backdrop} backdrop-blur-sm flex items-end sm:items-center justify-center sm:p-4`}
          onClick={() => setVariantPickerItem(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className={`w-full max-w-[460px] max-h-[80vh] rounded-t-[24px] sm:rounded-[24px] border flex flex-col overflow-hidden ${ui.modalBg} ${ui.border}`}
          >
            <div className={`flex items-center justify-between px-4 py-3.5 border-b ${ui.glass}`}>
              <div>
                <h3 className="text-base font-extrabold">{variantPickerItem.name}</h3>
                <p className={`text-[11px] ${ui.muted}`}>Choose size or variant</p>
              </div>
              <button
                type="button"
                onClick={() => setVariantPickerItem(null)}
                className={`w-[34px] h-[34px] rounded-[11px] border flex items-center justify-center cursor-pointer ${ui.surface} ${ui.border}`}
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
                  className={`w-full flex items-center justify-between px-3.5 py-3 rounded-[14px] border text-[13px] font-extrabold cursor-pointer ${ui.surface} ${ui.border} hover:border-[#f97316]`}
                >
                  <span>{opt.label}</span>
                  <span className="text-[#f97316]">
                    {formatPkr(opt.pricePkr)}
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* MODAL 6: VIEW ORDER & CHECKOUT */}
      {viewOrderModalOpen && (
        <div
          className={`fixed inset-0 z-50 ${ui.backdrop} backdrop-blur-sm flex items-end sm:items-center justify-center sm:p-4`}
          onClick={() => setViewOrderModalOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className={`w-full max-w-[560px] max-h-[92vh] rounded-t-[24px] sm:rounded-[24px] border flex flex-col overflow-hidden ${ui.modalBg} ${ui.border}`}
          >
            <div className={`flex items-center justify-between gap-2 px-4 py-3.5 border-b ${ui.glass}`}>
              <div>
                <h3 className="text-base font-extrabold">Counter Order &amp; Print</h3>
                <p className={`text-[11px] ${ui.muted}`}>
                  Syncs live to Admin • Offline queue auto-syncs hourly / on wake
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setCart([])}
                  className="px-2.5 py-1.5 rounded-[10px] bg-[#ef4444] text-white text-[11px] font-extrabold shadow-[0_2px_0_#b91c1c] cursor-pointer"
                >
                  Clear
                </button>
                <button
                  type="button"
                  onClick={() => setViewOrderModalOpen(false)}
                  className={`w-[34px] h-[34px] rounded-[11px] border flex items-center justify-center cursor-pointer ${ui.surface} ${ui.border}`}
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="p-4 overflow-y-auto flex-1 space-y-3.5">
              {/* Cart Items */}
              <div className="space-y-2">
                {cart.length === 0 ? (
                  <div className={`text-center py-6 text-xs ${ui.muted}`}>Your cart is empty.</div>
                ) : (
                  cart.map((line) => (
                    <div
                      key={line.lineId}
                      className={`flex items-center justify-between gap-2 p-2.5 rounded-[14px] border ${ui.surface} ${ui.border}`}
                    >
                      <div className="min-w-0">
                        <div className="text-[13px] font-extrabold truncate">{line.name}</div>
                        <div className={`text-[11px] ${ui.muted}`}>
                          {formatPkr(line.unitPricePkr)} each ·{' '}
                          <span className="text-[#f97316] font-bold">
                            {formatPkr(line.lineTotalPkr)}
                          </span>
                        </div>
                      </div>
                      <div className={`flex items-center gap-1 p-0.5 rounded-[11px] border shrink-0 ${ui.elevated} ${ui.border}`}>
                        <button
                          type="button"
                          onClick={() => updateCartLineQty(line.lineId, -1)}
                          className="w-[26px] h-[26px] rounded-lg bg-[#f97316] text-white flex items-center justify-center cursor-pointer"
                        >
                          <Minus className="w-3.5 h-3.5" />
                        </button>
                        <span className="min-w-[20px] text-center text-xs font-extrabold">
                          {line.quantity}
                        </span>
                        <button
                          type="button"
                          onClick={() => updateCartLineQty(line.lineId, 1)}
                          className="w-[26px] h-[26px] rounded-lg bg-[#f97316] text-white flex items-center justify-center cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>

              {/* Order Type */}
              <div>
                <div className={`text-[11px] font-bold mb-1.5 ${ui.muted}`}>Order Type</div>
                <div className="grid grid-cols-3 gap-2">
                  {(['dine_in', 'takeaway', 'delivery'] as OrderType[]).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => setOrderType(mode)}
                      className={`py-2 rounded-xl border text-xs font-extrabold cursor-pointer ${
                        orderType === mode
                          ? 'bg-[#f97316] border-[#f97316] text-white'
                          : `${ui.surface} ${ui.border}`
                      }`}
                    >
                      {orderTypeToLabel(mode)}
                    </button>
                  ))}
                </div>
              </div>

              {/* Dine-In Table Pills & Guests */}
              {orderType === 'dine_in' && (
                <>
                  <div>
                    <div className={`text-[11px] font-bold mb-1.5 ${ui.muted}`}>
                      Select Table (Dine-In)
                    </div>
                    <div className="grid grid-cols-5 gap-2">
                      {sortedTables.map((tbl) => {
                        const occupied =
                          tbl.status === 'occupied' || Boolean(getTableActiveOrder(tbl, orders));
                        const selected = selectedTableId === tbl.id;
                        return (
                          <button
                            key={tbl.id}
                            type="button"
                            onClick={() => setSelectedTableId(tbl.id)}
                            className={`flex flex-col items-center py-2 px-1 rounded-xl border text-xs font-extrabold cursor-pointer ${
                              selected
                                ? 'bg-[#f97316] border-[#f97316] text-white'
                                : occupied
                                  ? 'border-[#ef4444]/50 bg-[#ef4444]/15'
                                  : 'border-[#22c55e]/50 bg-[#22c55e]/12'
                            }`}
                          >
                            <span>T{tbl.number}</span>
                            <span
                              className={`text-[10px] ${
                                selected
                                  ? 'text-white'
                                  : occupied
                                    ? 'text-red-400'
                                    : 'text-[#4ade80]'
                              }`}
                            >
                              {occupied ? 'Busy' : 'Free'}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <span className={`text-[11px] font-bold ${ui.muted}`}>Guests</span>
                      <span className="px-2 py-0.5 rounded-full bg-[#f97316]/20 text-[#f97316] text-[11px] font-extrabold">
                        {activeGuestsValue} Guests
                      </span>
                    </div>
                    <div className="grid grid-cols-5 gap-2">
                      {GUEST_PRESETS.map((n) => (
                        <button
                          key={n}
                          type="button"
                          onClick={() => {
                            setCustomGuestMode(false);
                            setGuestCount(n);
                          }}
                          className={`py-2 rounded-xl border text-xs font-extrabold cursor-pointer ${
                            !customGuestMode && guestCount === n
                              ? 'bg-[#f97316] border-[#f97316] text-white'
                              : `${ui.surface} ${ui.border}`
                          }`}
                        >
                          {n}
                        </button>
                      ))}
                      <button
                        type="button"
                        onClick={() => setCustomGuestMode(true)}
                        className={`py-2 rounded-xl border text-xs font-extrabold cursor-pointer ${
                          customGuestMode
                            ? 'bg-[#f97316] border-[#f97316] text-white'
                            : `${ui.surface} ${ui.border}`
                        }`}
                      >
                        More
                      </button>
                    </div>
                    {customGuestMode && (
                      <input
                        type="number"
                        min={1}
                        max={50}
                        value={customGuestInput}
                        onChange={(e) => setCustomGuestInput(e.target.value)}
                        className={`w-full mt-2 px-3 py-2 rounded-xl border text-[13px] outline-none ${ui.input}`}
                      />
                    )}
                  </div>
                </>
              )}

              {/* Takeaway / Delivery Customer Fields */}
              {orderType !== 'dine_in' && (
                <div className="space-y-2">
                  <div className={`text-[11px] font-bold ${ui.muted}`}>Customer Details</div>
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
                      placeholder="Phone (03XX-XXXXXXX) *"
                      className={`w-full px-3 py-2 rounded-xl border text-[13px] outline-none ${ui.input}`}
                    />
                  </div>
                  {orderType === 'delivery' && (
                    <input
                      type="text"
                      value={deliveryAddress}
                      onChange={(e) => setDeliveryAddress(e.target.value)}
                      placeholder="Delivery Address *"
                      className={`w-full px-3 py-2 rounded-xl border text-[13px] outline-none ${ui.input}`}
                    />
                  )}
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setPosPayStatus('unpaid')}
                      className={`py-2 rounded-xl border text-xs font-extrabold cursor-pointer ${
                        posPayStatus === 'unpaid'
                          ? 'bg-[#f97316] border-[#f97316] text-white'
                          : `${ui.surface} ${ui.border}`
                      }`}
                    >
                      COD (Unpaid)
                    </button>
                    <button
                      type="button"
                      onClick={() => setPosPayStatus('paid')}
                      className={`py-2 rounded-xl border text-xs font-extrabold cursor-pointer ${
                        posPayStatus === 'paid'
                          ? 'bg-[#22c55e] border-[#22c55e] text-white'
                          : `${ui.surface} ${ui.border}`
                      }`}
                    >
                      Paid Online
                    </button>
                  </div>
                </div>
              )}

              {/* Kitchen Note */}
              <div>
                <div className={`text-[11px] font-bold mb-1.5 ${ui.muted}`}>Kitchen Note</div>
                <input
                  type="text"
                  value={orderNote}
                  onChange={(e) => setOrderNote(e.target.value)}
                  placeholder="Less spicy, extra naan..."
                  className={`w-full px-3 py-2 rounded-xl border text-[13px] outline-none ${ui.input}`}
                />
              </div>

              {/* Grand Total Banner */}
              <div className={`px-3.5 py-3 rounded-[14px] border border-[#f97316] flex items-center justify-between ${ui.surface}`}>
                <span className="text-[15px] font-extrabold">Grand Total</span>
                <strong className="text-lg font-black text-[#f97316]">
                  {formatPkr(cartTotal)}
                </strong>
              </div>
            </div>

            <div className={`p-3.5 border-t grid grid-cols-2 gap-2 ${ui.glass}`}>
              <button
                type="button"
                disabled={submittingOrder || cart.length === 0}
                onClick={() => void submitCounterOrder('kitchen')}
                className="py-2.5 rounded-[13px] bg-[#eab308] text-slate-950 font-extrabold text-xs shadow-[0_3px_0_#a16207] disabled:opacity-60 cursor-pointer"
              >
                {submittingOrder ? 'Saving...' : 'Kitchen Print'}
              </button>
              <button
                type="button"
                disabled={submittingOrder || cart.length === 0}
                onClick={() => void submitCounterOrder('bill')}
                className="py-2.5 rounded-[13px] bg-[#f97316] text-white font-extrabold text-xs shadow-[0_3px_0_#c2410c] disabled:opacity-60 cursor-pointer"
              >
                {submittingOrder ? 'Saving...' : 'Print Bill'}
              </button>
            </div>
          </div>
        </div>
      )}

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
                riders.map((rider: RiderRecord) => {
                  const isRiderOnline = Boolean(rider.isOnline);
                  return (
                    <div
                      key={rider.id}
                      className={`flex items-center justify-between gap-2 p-3 rounded-2xl border ${ui.surface} ${ui.border}`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 text-sm font-extrabold">
                          <Bike className="w-4 h-4 text-[#f97316]" />
                          <span className="truncate">{rider.name}</span>
                        </div>
                        <div className={`text-[11px] ${ui.muted}`}>
                          {rider.phone} ·{' '}
                          <span className={isRiderOnline ? 'text-[#4ade80]' : 'text-[#eab308]'}>
                            {isRiderOnline ? 'online' : 'offline'}
                          </span>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={async () => {
                          await assignRiderToOrder(assignRiderOrder, rider, {allowReassign: true});
                          setAssignRiderOrder(null);
                        }}
                        className="px-3 py-2 rounded-[11px] bg-[#f97316] text-white text-xs font-extrabold shadow-[0_2px_0_#c2410c] shrink-0 cursor-pointer"
                      >
                        Assign
                      </button>
                    </div>
                  );
                })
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
                  <span className={`text-[11px] block ${ui.muted}`}>Today&apos;s Orders</span>
                  <strong className="text-xl font-black text-[#f97316] block mt-0.5">
                    {todayOrderCount}
                  </strong>
                </div>
                <div className={`p-3 rounded-[14px] border text-center ${ui.surface} ${ui.border}`}>
                  <span className={`text-[11px] block ${ui.muted}`}>Queued Sync</span>
                  <strong className="text-xl font-black text-[#f97316] block mt-0.5">
                    {pendingSyncCount}
                  </strong>
                </div>
              </div>

              <div className={`w-full px-3 py-2.5 rounded-[13px] border text-xs font-bold flex items-center justify-between gap-2 ${ui.surface} ${ui.border}`}>
                <span className="flex items-center gap-1.5">
                  <RefreshCw className={`w-3.5 h-3.5 text-[#22c55e] ${isSyncing ? 'animate-spin' : ''}`} />
                  <span>
                    {!isOnline
                      ? 'Offline Mode — Changes auto-sync on reconnect'
                      : isSyncing
                        ? 'Auto-syncing pending records...'
                        : 'Automatic background sync active'}
                  </span>
                </span>
                <span className="text-[11px] font-extrabold text-[#f97316]">
                  {pendingSyncCount} pending
                </span>
              </div>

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
                    className="px-4 py-2 rounded-[12px] bg-[#f97316] text-white font-extrabold text-xs shadow-[0_2px_0_#c2410c] cursor-pointer"
                  >
                    Save
                  </button>
                </div>
              </div>

              {/* Print Mode */}
              <div>
                <div className={`text-[11px] font-bold mb-1.5 ${ui.muted}`}>
                  RawBT Thermal Printer Mode
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => handleSetPrintMode('rawbt')}
                    className={`py-2 rounded-xl border text-xs font-extrabold cursor-pointer ${
                      printMode === 'rawbt'
                        ? 'bg-[#f97316] border-[#f97316] text-white'
                        : `${ui.surface} ${ui.border}`
                    }`}
                  >
                    RawBT Direct
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSetPrintMode('browser')}
                    className={`py-2 rounded-xl border text-xs font-extrabold cursor-pointer ${
                      printMode === 'browser'
                        ? 'bg-[#f97316] border-[#f97316] text-white'
                        : `${ui.surface} ${ui.border}`
                    }`}
                  >
                    Browser Print
                  </button>
                </div>
                {rawbtStatus && (
                  <p className={`text-[10px] mt-1.5 ${rawbtStatus.rawbtInstalled ? 'text-[#4ade80]' : 'text-[#eab308]'}`}>
                    {rawbtStatus.summary}
                  </p>
                )}
              </div>

              {/* RawBT Transport */}
              <div>
                <div className={`text-[11px] font-bold mb-1.5 ${ui.muted}`}>
                  RawBT Connection Transport
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {(['auto', 'wifi', 'bluetooth'] as RawBtTransportMode[]).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => handleSetTransport(mode)}
                      className={`py-2 rounded-xl border text-xs font-extrabold capitalize cursor-pointer ${
                        rawbtTransport === mode
                          ? 'bg-[#f97316] border-[#f97316] text-white'
                          : `${ui.surface} ${ui.border}`
                      }`}
                    >
                      {mode}
                    </button>
                  ))}
                </div>
              </div>

              {/* Thermal Paper Width */}
              <div>
                <div className={`text-[11px] font-bold mb-1.5 ${ui.muted}`}>
                  Thermal Paper Width
                </div>
                <div className="grid grid-cols-2 gap-2">
                  {(['58mm', '80mm'] as const).map((w) => (
                    <button
                      key={w}
                      type="button"
                      onClick={() => handleSetPaperWidth(w)}
                      className={`py-2 rounded-xl border text-xs font-extrabold cursor-pointer ${
                        paperWidth === w
                          ? 'bg-[#f97316] border-[#f97316] text-white'
                          : `${ui.surface} ${ui.border}`
                      }`}
                    >
                      {w} Roll
                    </button>
                  ))}
                </div>
              </div>

              {/* Appearance Theme */}
              <div>
                <div className={`text-[11px] font-bold mb-1.5 ${ui.muted}`}>
                  Appearance Theme
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setThemeMode('dark')}
                    className={`py-2 rounded-xl border text-xs font-extrabold cursor-pointer ${
                      themeMode === 'dark'
                        ? 'bg-[#f97316] border-[#f97316] text-white'
                        : `${ui.surface} ${ui.border}`
                    }`}
                  >
                    Dark Glass
                  </button>
                  <button
                    type="button"
                    onClick={() => setThemeMode('light')}
                    className={`py-2 rounded-xl border text-xs font-extrabold cursor-pointer ${
                      themeMode === 'light'
                        ? 'bg-[#f97316] border-[#f97316] text-white'
                        : `${ui.surface} ${ui.border}`
                    }`}
                  >
                    Light Glass
                  </button>
                </div>
              </div>

              {/* Actions */}
              <div className="flex flex-col gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setProfileModalOpen(false);
                    setOffersModalOpen(true);
                  }}
                  className={`w-full py-2.5 rounded-[13px] font-extrabold text-xs flex items-center justify-center gap-1.5 cursor-pointer ${ui.neutralBtn}`}
                >
                  <Tag className="w-3.5 h-3.5 text-[#f97316]" />
                  <span>{canManageOffers ? 'Manage Daily Offers' : 'View Daily Offers'}</span>
                </button>

                <button
                  type="button"
                  disabled={testingPrint}
                  onClick={() => void handleRunTestPrint()}
                  className="w-full py-2.5 rounded-[13px] bg-[#eab308] text-slate-950 font-extrabold text-xs shadow-[0_3px_0_#a16207] disabled:opacity-60 cursor-pointer"
                >
                  {testingPrint ? 'Printing Test Slip...' : 'Test RawBT Printer'}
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
                  <div className="p-2.5 rounded-xl bg-[#eab308]/10 border border-[#eab308]/35 text-[11px] text-[#facc15]">
                    Admin / Owner accounts are protected and cannot be deleted from Counter POS.
                  </div>
                ) : !confirmDeleteAccount ? (
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteAccount(true)}
                    className="w-full py-2.5 rounded-[13px] bg-[#ef4444] text-white font-extrabold text-xs shadow-[0_3px_0_#b91c1c] flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Delete Counter Account</span>
                  </button>
                ) : (
                  <div className="p-3 rounded-xl bg-[#ef4444]/15 border border-[#ef4444]/45 space-y-2 text-xs">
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
                        className="py-2 rounded-lg bg-[#ef4444] text-white font-extrabold text-xs cursor-pointer disabled:opacity-60"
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
                className="py-2.5 rounded-[13px] bg-[#ef4444] text-white font-extrabold text-xs shadow-[0_3px_0_#b91c1c] cursor-pointer disabled:opacity-60"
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
                className="py-2.5 rounded-[13px] bg-[#22c55e] text-white font-extrabold text-xs shadow-[0_3px_0_#15803d] cursor-pointer disabled:opacity-60"
              >
                {confirmingHandover ? 'Saving...' : 'Confirm Cash'}
              </button>
            </div>
          </div>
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
                <Sparkles className="w-4 h-4 text-[#f97316]" />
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

      {/* MODAL 11: WHATSAPP ORDER COPY-PASTE IMPORT */}
      <WhatsAppOrderImportModal
        open={whatsappImportOpen}
        onClose={() => setWhatsappImportOpen(false)}
        menuItems={menuItems}
        tables={sortedTables}
        existingOrders={orders}
        defaultDeliveryFeePkr={settings.defaultDeliveryFeePkr || 150}
        isDark={isDark}
        isOnline={isOnline}
        onNotify={pushToast}
        onConfirmCreateOrder={handleConfirmWhatsAppImport}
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
                  ? 'bg-[#7f1d1d] border-[#ef4444] text-white'
                  : toast.type === 'warning'
                    ? 'bg-[#422006] border-[#eab308] text-yellow-200'
                    : 'bg-[#0f172a] border-[#f97316] text-white'
              }`}
            >
              {toast.type === 'success' && <CheckCircle2 className="w-3.5 h-3.5 text-[#4ade80]" />}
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
    </div>
  );
};
