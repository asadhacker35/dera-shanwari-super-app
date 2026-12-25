import React, {useEffect, useMemo, useState} from 'react';
import {AnimatePresence, motion} from 'framer-motion';
import {DS_EASE, DS_SPRING_SNAPPY} from './ui';
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardList,
  Clock,
  CloudOff,
  CreditCard,
  ExternalLink,
  History,
  Image as ImageIcon,
  MapPin,
  Printer,
  RefreshCw,
  Search,
  ShieldAlert,
  SlidersHorizontal,
  Trash2,
  Truck,
  Wallet,
  X,
  XCircle,
} from 'lucide-react';
import {useAdminData} from '../context/AdminDataContext';
import {formatKarachiTime, formatPkr, getKarachiDateKey} from '../lib/format';
import {isValidLatLng, normalizeGoogleMapsUrl} from '../lib/locationSharing';
import {
  getLocationFreshness,
  resolveCounterBoardStage,
  resolveOrderDisplayStatusLabel,
} from '../lib/orderStateMachine';
import {collection, getDocs, limit, orderBy, query} from 'firebase/firestore';
import {db} from '../firebase';
import {recordOpsError} from '../lib/opsDiagnostics';
import {formatReceiptText, triggerSystemPrintWindow} from '../lib/printer';
import {sanitizeStaffErrorMessage} from '../lib/staffErrorMessages';
import type {
  CounterStageKey,
  OrderChannel,
  OrderEvent,
  OrderRecord,
  OrderStatus,
  OrderType,
  PaymentLedgerEntry,
} from '../types';
import {DeleteOrderPinModal} from './DeleteOrderPinModal';
import {LiveDeliveryMap} from './LiveDeliveryMap';
import {LocationShareControls} from './LocationShareControls';
import {StaffEmptyState, StaffSkeletonRows} from './staff-ui/StaffDesignSystem';

type StageFilter = 'all' | CounterStageKey | 'cancelled';

function getStatusBadgeClass(status: OrderStatus): string {
  switch (status) {
    case 'new':
    case 'pending':
      return 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/40';
    case 'accepted':
      return 'bg-sky-50 text-sky-800 border-sky-200 dark:bg-sky-500/15 dark:text-sky-300 dark:border-sky-500/40';
    case 'preparing':
      return 'bg-blue-50 text-[var(--ds-accent-text)] border-blue-200 dark:bg-blue-500/15 dark:text-blue-300 dark:border-blue-500/40';
    case 'ready':
      return 'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/40';
    case 'dispatched':
      return 'bg-indigo-50 text-indigo-800 border-indigo-200 dark:bg-indigo-500/15 dark:text-indigo-300 dark:border-indigo-500/40';
    case 'delivered':
    case 'completed':
      return 'bg-emerald-100 text-emerald-900 border-emerald-300 dark:bg-emerald-500/20 dark:text-emerald-200 dark:border-emerald-500/40';
    case 'cancelled':
      return 'bg-red-50 text-[var(--ds-danger)] border-red-200 dark:bg-rose-500/15 dark:text-rose-300 dark:border-rose-500/40';
    default:
      return 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700';
  }
}

function formatChannelLabel(channel: string): string {
  if (channel === 'counter_app') return 'Counter App';
  if (channel === 'pos_walkin') return 'Walk-in / POS';
  if (channel === 'customer_web') return 'Customer Web';
  if (channel === 'waiter_app') return 'Waiter App';
  if (channel === 'whatsapp' || channel === 'whatsapp_bot') return 'WhatsApp';
  if (channel === 'phone_call') return 'Phone Call';
  return channel;
}

export const OrdersView: React.FC = () => {
  const {
    user,
    isOwner,
    orders,
    ordersTotalCount,
    hasMoreOrders,
    isLoadingMoreOrders,
    ordersCacheStatus,
    ordersCacheLoadedFromIdb,
    ordersCacheLastSyncedAt,
    lastSyncedAt,
    lastSyncError,
    loadMoreOrders,
    refreshOrdersNow,
    riders,
    riderAssignments,
    printJobs,
    settings,
    safeSetDoc,
    safeUpdateDoc,
    deleteOrderWithCleanup,
    resolveBumpedOrder,
    adminEmergencyOrderOverride,
    runLegacyOrdersMigration,
    pushToast,
  } = useAdminData();

  const [archiveScope, setArchiveScope] = useState<'active' | 'cancelled' | 'archived'>('active');
  const [channelFilter, setChannelFilter] = useState<'all' | OrderChannel>('all');
  const [stageFilter, setStageFilter] = useState<StageFilter>('all');
  const [typeFilter, setTypeFilter] = useState<'all' | OrderType>('all');
  const [dateFilter, setDateFilter] = useState<'all' | 'today' | 'yesterday' | 'last7' | 'custom'>('all');
  const [customDateKey, setCustomDateKey] = useState<string>('');
  const [onlyBumped, setOnlyBumped] = useState(false);
  const [onlyNeedsReview, setOnlyNeedsReview] = useState(false);
  const [migratingLegacy, setMigratingLegacy] = useState(false);
  const [reviewBusy, setReviewBusy] = useState(false);
  const [cancelBusy, setCancelBusy] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [filtersOpen, setFiltersOpen] = useState(false);

  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const selectedOrder = useMemo(
    () => (selectedOrderId ? orders.find((o) => o.id === selectedOrderId) || null : null),
    [orders, selectedOrderId],
  );
  const selectedOrderAssignment = useMemo(
    () =>
      selectedOrder
        ? riderAssignments.find((a) => a.orderId === selectedOrder.id) || null
        : null,
    [riderAssignments, selectedOrder],
  );
  const selectedOrderRider = useMemo(
    () =>
      selectedOrder?.riderId
        ? riders.find((r) => r.id === selectedOrder.riderId) || null
        : null,
    [riders, selectedOrder],
  );
  const selectedOrderPrintJobs = useMemo(
    () => (selectedOrder ? printJobs.filter((j) => j.orderId === selectedOrder.id) : []),
    [printJobs, selectedOrder],
  );

  // Live event timeline for selected order
  const [orderEvents, setOrderEvents] = useState<OrderEvent[]>([]);
  useEffect(() => {
    if (!selectedOrder?.id) {
      setOrderEvents([]);
      return;
    }
    let cancelled = false;
    const orderDocId = selectedOrder.firestoreDocId || selectedOrder.id;
    void getDocs(
      query(
        collection(db, 'orders', orderDocId, 'events'),
        orderBy('createdAt', 'desc'),
        limit(50),
      ),
    )
      .then((snap) => {
        if (cancelled) return;
        const list: OrderEvent[] = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<OrderEvent, 'id'>),
        }));
        setOrderEvents(list);
      })
      .catch((err) => {
        recordOpsError('order_history_load', err);
        if (!cancelled) setOrderEvents([]);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedOrder?.id, selectedOrder?.firestoreDocId, selectedOrder?.updatedAt]);

  const [orderToDelete, setOrderToDelete] = useState<OrderRecord | null>(null);
  const [bumpResolutionNote, setBumpResolutionNote] = useState('');
  const [bumpBusy, setBumpBusy] = useState(false);

  const [proofZoomUrl, setProofZoomUrl] = useState<string | null>(null);
  const [showRejectProofBox, setShowRejectProofBox] = useState(false);
  const [rejectProofReason, setRejectProofReason] = useState('');
  const [paymentBusy, setPaymentBusy] = useState(false);

  // Audited Emergency Override Panel State
  const [showEmergencyOverride, setShowEmergencyOverride] = useState(false);
  const [overrideStatus, setOverrideStatus] = useState<OrderStatus>('completed');
  const [overrideReleaseTable, setOverrideReleaseTable] = useState(false);
  const [overrideReason, setOverrideReason] = useState('');
  const [overrideBusy, setOverrideBusy] = useState(false);

  // Auto-open order if Admin tapped a notification
  useEffect(() => {
    const openById = (orderId: string) => {
      const clean = orderId.trim();
      if (!clean) return;
      const found = orders.find((o) => o.id === clean || o.orderNumber === clean);
      if (found) setSelectedOrderId(found.id);
    };
    try {
      const params = new URLSearchParams(window.location.search);
      const oid = params.get('orderId');
      if (oid && orders.length > 0) {
        openById(oid);
        params.delete('orderId');
        const nextUrl = `${window.location.pathname}${params.toString() ? `?${params.toString()}` : ''}`;
        window.history.replaceState({}, '', nextUrl);
      }
    } catch {
      // ignore
    }
    const onNotifClick = (e: Event) => {
      const custom = e as CustomEvent<{orderId?: string}>;
      if (custom.detail?.orderId) openById(custom.detail.orderId);
    };
    window.addEventListener('dera-notification-order-click', onNotifClick);
    return () => window.removeEventListener('dera-notification-order-click', onNotifClick);
  }, [orders]);

  const scopeCounts = useMemo(() => {
    let active = 0;
    let cancelled = 0;
    let archived = 0;
    for (const o of orders) {
      if (o.deletedAt) {
        archived += 1;
      } else if (o.status === 'cancelled') {
        cancelled += 1;
      } else {
        active += 1;
      }
    }
    return {active, cancelled, archived};
  }, [orders]);

  const scopedOrders = useMemo(() => {
    if (archiveScope === 'archived') return orders.filter((o) => Boolean(o.deletedAt));
    if (archiveScope === 'cancelled') return orders.filter((o) => !o.deletedAt && o.status === 'cancelled');
    return orders.filter((o) => !o.deletedAt);
  }, [orders, archiveScope]);

  const bumpedCount = useMemo(
    () => scopedOrders.filter((o) => o.bumpedIncomplete === true).length,
    [scopedOrders],
  );
  const needsReviewCount = useMemo(
    () => scopedOrders.filter((o) => o.needsAdminReview === true).length,
    [scopedOrders],
  );

  const channelCounts = useMemo(() => {
    const map: Record<string, number> = {
      all: scopedOrders.length,
      counter_app: 0,
      pos_walkin: 0,
      customer_web: 0,
      whatsapp: 0,
      waiter_app: 0,
      phone_call: 0,
    };
    scopedOrders.forEach((o) => {
      if (map[o.channel] !== undefined) map[o.channel] += 1;
    });
    return map;
  }, [scopedOrders]);

  const stageCounts = useMemo(() => {
    const map: Record<StageFilter, number> = {
      all: 0,
      new: 0,
      preparing: 0,
      ready: 0,
      delivery: 0,
      completed: 0,
      cancelled: 0,
    };
    scopedOrders.forEach((o) => {
      if (channelFilter !== 'all' && o.channel !== channelFilter) return;
      if (typeFilter !== 'all' && o.orderType !== typeFilter) return;
      if (onlyBumped && !o.bumpedIncomplete) return;
      if (onlyNeedsReview && !o.needsAdminReview) return;
      map.all += 1;
      if (o.status === 'cancelled') {
        map.cancelled += 1;
      } else {
        const st = resolveCounterBoardStage(o);
        if (st !== 'exception') map[st] += 1;
      }
    });
    return map;
  }, [scopedOrders, channelFilter, typeFilter, onlyBumped, onlyNeedsReview]);

  const filtered = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    const todayKey = getKarachiDateKey();
    const yesterdayKey = getKarachiDateKey(new Date(Date.now() - 86_400_000));
    const sevenDaysAgoKey = getKarachiDateKey(new Date(Date.now() - 6 * 86_400_000));
    return scopedOrders.filter((o) => {
      if (onlyBumped && !o.bumpedIncomplete) return false;
      if (onlyNeedsReview && !o.needsAdminReview) return false;
      if (channelFilter !== 'all' && o.channel !== channelFilter) return false;
      if (typeFilter !== 'all' && o.orderType !== typeFilter) return false;
      if (dateFilter !== 'all') {
        const orderKey = getKarachiDateKey(o.createdAt);
        if (dateFilter === 'today' && orderKey !== todayKey) return false;
        if (dateFilter === 'yesterday' && orderKey !== yesterdayKey) return false;
        if (dateFilter === 'last7' && orderKey < sevenDaysAgoKey) return false;
        if (dateFilter === 'custom' && customDateKey && orderKey !== customDateKey) return false;
      }
      if (stageFilter !== 'all') {
        if (stageFilter === 'cancelled') {
          if (o.status !== 'cancelled') return false;
        } else if (o.status === 'cancelled' || resolveCounterBoardStage(o) !== stageFilter) {
          return false;
        }
      }
      if (!q) return true;
      return (
        o.orderNumber.toLowerCase().includes(q) ||
        (o.customerName || '').toLowerCase().includes(q) ||
        (o.customerPhone || '').toLowerCase().includes(q) ||
        (o.tableLabel || '').toLowerCase().includes(q) ||
        (o.serverName || '').toLowerCase().includes(q) ||
        (o.riderName || '').toLowerCase().includes(q) ||
        o.items.some((i) => i.name.toLowerCase().includes(q))
      );
    });
  }, [scopedOrders, channelFilter, stageFilter, typeFilter, dateFilter, customDateKey, onlyBumped, onlyNeedsReview, searchTerm]);

  const handleVerifyPayment = async (order: OrderRecord, methodOverride?: string) => {
    if (paymentBusy) return;
    setPaymentBusy(true);
    try {
      const nowIso = new Date().toISOString();
      const actor = user?.email || 'admin';
      const remaining = Math.max(0, Math.round((order.totalPkr || 0) - (order.paidPkr || 0)));
      const amountNow = remaining > 0 ? remaining : Math.round(order.totalPkr || 0);
      const ledgerEntry: PaymentLedgerEntry = {
        id: `pay_${Date.now()}`,
        amountPkr: amountNow,
        method: methodOverride || order.paymentMethod || 'Cash',
        transactionId: order.transactionId,
        action:
          order.paymentMethod === 'EasyPaisa' || order.paymentMethod === 'JazzCash'
            ? 'proof_verified'
            : 'payment_received',
        receivedBy: actor,
        note: `Verified & marked Paid by ${actor}`,
        createdAt: nowIso,
      };
      const nextLedger = [...(order.paymentLedger || []), ledgerEntry];
      setShowRejectProofBox(false);
      setRejectProofReason('');
      pushToast('success', `Marked ${order.orderNumber} as Verified & Paid.`);
      await Promise.allSettled([
        safeUpdateDoc('orders', order.id, {
          paymentMethod: methodOverride || order.paymentMethod,
          paymentStatus: 'paid',
          paymentVerificationStatus: 'verified',
          paymentState: 'ONLINE_PAID_VERIFIED',
          paymentVerifiedBy: actor,
          paymentVerifiedAt: nowIso,
          paymentRejectedReason: '',
          paidPkr: Math.round(order.totalPkr || 0),
          paymentLedger: nextLedger,
          updatedAt: nowIso,
        }),
        safeSetDoc('publicOrderTracking', order.id, {
          id: order.id,
          orderNumber: order.orderNumber,
          orderType: order.orderType,
          status: order.status,
          paymentMethod: methodOverride || order.paymentMethod,
          paymentStatus: 'paid',
          paymentVerificationStatus: 'verified',
          paymentRejectedReason: '',
          paidPkr: Math.round(order.totalPkr || 0),
          totalPkr: Math.round(order.totalPkr || 0),
          tableId: order.tableId,
          tableLabel: order.tableLabel,
          guestCount: order.guestCount,
          updatedAt: nowIso,
        }),
        safeSetDoc(`orders/${order.id}/events`, `evt_pay_verify_${Date.now()}`, {
          action: 'payment_verified',
          note: `Verified ${methodOverride || order.paymentMethod} payment of ${formatPkr(order.totalPkr)}`,
          actorEmail: actor,
          createdAt: nowIso,
        }),
      ]);
    } finally {
      setPaymentBusy(false);
    }
  };

  const handleRejectPaymentProof = async (order: OrderRecord) => {
    const reason = rejectProofReason.trim();
    if (!reason) {
      pushToast('warning', 'Please enter a rejection reason before rejecting payment proof.');
      return;
    }
    if (paymentBusy) return;
    setPaymentBusy(true);
    try {
      const nowIso = new Date().toISOString();
      const actor = user?.email || 'admin';
      const ledgerEntry: PaymentLedgerEntry = {
        id: `rej_${Date.now()}`,
        amountPkr: 0,
        method: order.paymentMethod || 'Online',
        transactionId: order.transactionId,
        action: 'proof_rejected',
        receivedBy: actor,
        note: `Proof rejected: ${reason}`,
        createdAt: nowIso,
      };
      setShowRejectProofBox(false);
      setRejectProofReason('');
      pushToast('warning', `Rejected payment proof for ${order.orderNumber}.`);
      await Promise.allSettled([
        safeUpdateDoc('orders', order.id, {
          paymentStatus: 'unpaid',
          paymentVerificationStatus: 'rejected',
          paymentState: 'PAYMENT_ISSUE',
          paymentRejectedReason: reason,
          paidPkr: 0,
          paymentLedger: [...(order.paymentLedger || []), ledgerEntry],
          updatedAt: nowIso,
        }),
        safeSetDoc('publicOrderTracking', order.id, {
          id: order.id,
          orderNumber: order.orderNumber,
          orderType: order.orderType,
          status: order.status,
          paymentMethod: order.paymentMethod,
          paymentStatus: 'unpaid',
          paymentVerificationStatus: 'rejected',
          paymentRejectedReason: reason,
          paidPkr: 0,
          totalPkr: Math.round(order.totalPkr || 0),
          tableId: order.tableId,
          tableLabel: order.tableLabel,
          guestCount: order.guestCount,
          updatedAt: nowIso,
        }),
        safeSetDoc(`orders/${order.id}/events`, `evt_pay_reject_${Date.now()}`, {
          action: 'payment_proof_rejected',
          note: `Rejected ${order.paymentMethod} proof: ${reason}`,
          actorEmail: actor,
          createdAt: nowIso,
        }),
      ]);
    } finally {
      setPaymentBusy(false);
    }
  };

  const handleExecuteEmergencyOverride = async () => {
    if (!selectedOrder) return;
    if (overrideReason.trim().length < 4) {
      pushToast('warning', 'Enter a clear audit reason (min 4 characters) for emergency override.');
      return;
    }
    setOverrideBusy(true);
    try {
      await adminEmergencyOrderOverride(
        selectedOrder,
        {
          status: overrideStatus,
          releaseTable: overrideReleaseTable,
        },
        overrideReason.trim(),
      );
      setOverrideReason('');
      setShowEmergencyOverride(false);
    } finally {
      setOverrideBusy(false);
    }
  };

  return (
    <div className="space-y-3.5">
      {/* Monitoring Notice + Legacy Migration Utility */}
      {/* Persistent Admin Offline Order Cache & Sync Status Bar */}
      <div
        data-testid="admin-orders-cache-bar"
        className={`rounded-xl border px-3.5 py-2.5 text-xs flex flex-wrap items-center justify-between gap-2 ${
          ordersCacheStatus === 'offline'
            ? 'bg-amber-50 dark:bg-amber-950/60 border-amber-300 dark:border-amber-500/40 text-amber-950 dark:text-amber-100'
            : ordersCacheStatus === 'sync_failed'
              ? 'bg-red-50 dark:bg-rose-950/50 border-red-300 dark:border-rose-500/40 text-red-950 dark:text-rose-100'
              : 'bg-slate-50 dark:bg-slate-900/80 border-[var(--ds-border)] dark:border-slate-800 text-[var(--ds-text)] dark:text-slate-200'
        }`}
      >
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          {ordersCacheStatus === 'offline' ? (
            <span className="inline-flex items-center gap-1.5 font-bold text-amber-800 dark:text-amber-200">
              <CloudOff className="w-3.5 h-3.5" />
              <span>Offline — showing cached orders from this device</span>
            </span>
          ) : ordersCacheStatus === 'sync_failed' ? (
            <span className="inline-flex items-center gap-1.5 font-semibold text-red-700 dark:text-rose-300">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              <span>
                Sync paused — showing saved orders ({sanitizeStaffErrorMessage(lastSyncError, 'check connection')})
              </span>
            </span>
          ) : ordersCacheStatus === 'loading_initial' ? (
            <span className="inline-flex items-center gap-1.5 font-semibold text-blue-700 dark:text-blue-300">
              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
              <span>Loading orders...</span>
            </span>
          ) : ordersCacheStatus === 'syncing' || ordersCacheStatus === 'cached' ? (
            <span className="inline-flex items-center gap-1.5 font-semibold text-blue-700 dark:text-blue-300">
              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
              <span>{ordersCacheLoadedFromIdb ? 'Refreshing orders...' : 'Syncing...'}</span>
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-700 dark:text-emerald-300">
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>{orders.filter((o) => !o.deletedAt).length} Orders</span>
            </span>
          )}
          <span className="text-[11px] text-[var(--ds-text-muted)] truncate">
            {ordersCacheLastSyncedAt || lastSyncedAt
              ? `· ${formatKarachiTime(ordersCacheLastSyncedAt || lastSyncedAt || '')}`
              : ''}
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            data-testid="orders-filters-toggle"
            onClick={() => setFiltersOpen((v) => !v)}
            className={`min-h-[40px] px-3 rounded-xl border text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition ${
              filtersOpen ||
              archiveScope !== 'active' ||
              channelFilter !== 'all' ||
              typeFilter !== 'all' ||
              dateFilter !== 'all' ||
              onlyBumped ||
              onlyNeedsReview
                ? 'ds-pill-active bg-[var(--ds-accent)] text-white border-[var(--ds-accent)]'
                : 'ds-glass-btn text-[var(--ds-text)]'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span>Filters</span>
            {(bumpedCount > 0 || needsReviewCount > 0) && (
              <span className="px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-red-600 text-white tabular-nums">
                {bumpedCount + needsReviewCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => void refreshOrdersNow()}
            title="Refresh orders"
            aria-label="Refresh orders"
            className="ds-glass-btn w-10 h-10 rounded-xl text-[var(--ds-text)] flex items-center justify-center cursor-pointer shrink-0 transition"
          >
            <RefreshCw className={`w-4 h-4 ${ordersCacheStatus === 'syncing' ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Compact Search + Single Scrollable Stage Bar (Zomato/Swiggy Partner Style) */}
      <div className="ds-glass-card rounded-2xl p-3 space-y-2.5">
        <div className="relative">
          <Search className="w-4 h-4 text-[var(--ds-text-muted)] absolute start-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Search order #, customer, phone, or table..."
            className="w-full min-h-[44px] ps-10 pe-3.5 rounded-xl bg-[var(--ds-bg)] border border-[var(--ds-border)] text-sm text-[var(--ds-text)] placeholder:text-[var(--ds-text-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--ds-accent)]/30 focus:border-[var(--ds-accent)]"
          />
        </div>

        {/* Clean Single-Row High-Contrast Stage Tabs */}
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
          {(
            [
              {id: 'all', label: 'All'},
              {id: 'new', label: 'New'},
              {id: 'preparing', label: 'Preparing'},
              {id: 'ready', label: 'Ready'},
              {id: 'delivery', label: 'Delivery'},
              {id: 'completed', label: 'Done'},
              {id: 'cancelled', label: 'Cancelled'},
            ] as const
          ).map((st) => {
            const active = stageFilter === st.id;
            return (
              <button
                key={st.id}
                type="button"
                onClick={() => setStageFilter(st.id)}
                className={`relative min-h-[40px] px-3.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 border transition-colors cursor-pointer ${
                  active
                    ? 'ds-pill-active text-white border-[var(--ds-accent)]'
                    : 'ds-glass-btn text-[var(--ds-text)]'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="orders-stage-active"
                    transition={DS_SPRING_SNAPPY}
                    className="absolute inset-0 rounded-[11px] bg-[var(--ds-accent)] shadow-xs"
                    aria-hidden="true"
                  />
                )}
                <span className="relative z-10">{st.label}</span>
                <span className={`relative z-10 tabular-nums text-[11px] font-bold ${active ? 'text-white/95' : 'text-[var(--ds-text-muted)]'}`}>
                  {stageCounts[st.id] || 0}
                </span>
              </button>
            );
          })}
        </div>

        {/* Collapsible Advanced Filters & Tools Drawer */}
        <AnimatePresence initial={false}>
        {filtersOpen && (
          <motion.div
            initial={{opacity: 0, y: -6}}
            animate={{opacity: 1, y: 0}}
            exit={{opacity: 0, y: -4}}
            transition={{duration: 0.2, ease: DS_EASE}}
            className="pt-2.5 border-t border-[var(--ds-border)] dark:border-slate-800 space-y-3"
          >
            {/* Scope: Active / Cancelled / Archived */}
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  {id: 'active', label: 'Active Orders', count: scopeCounts.active + scopeCounts.cancelled},
                  {id: 'cancelled', label: 'Cancelled', count: scopeCounts.cancelled},
                  ...(isOwner
                    ? [{id: 'archived' as const, label: 'Archived / Deleted', count: scopeCounts.archived}]
                    : []),
                ] as const
              ).map((scope) => {
                const active = archiveScope === scope.id;
                return (
                  <button
                    key={scope.id}
                    type="button"
                    onClick={() => {
                      setArchiveScope(scope.id);
                      if (scope.id === 'cancelled') setStageFilter('cancelled');
                      else if (stageFilter === 'cancelled') setStageFilter('all');
                    }}
                    className={`h-8 px-2.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 border transition cursor-pointer ${
                      active
                        ? 'bg-slate-900 text-white border-slate-900 dark:bg-blue-600 dark:border-blue-600'
                        : 'bg-white dark:bg-slate-900 border-[var(--ds-border)] dark:border-slate-700 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    {scope.id === 'archived' && <Archive className="w-3.5 h-3.5" />}
                    <span>{scope.label}</span>
                    <span className="tabular-nums opacity-80">({scope.count})</span>
                  </button>
                );
              })}
            </div>

            {/* Source & Exception Filters */}
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  {id: 'all', label: 'All Sources'},
                  {id: 'counter_app', label: 'Counter'},
                  {id: 'pos_walkin', label: 'POS'},
                  {id: 'waiter_app', label: 'Waiter'},
                  {id: 'customer_web', label: 'Web'},
                  {id: 'whatsapp', label: 'WhatsApp'},
                  {id: 'phone_call', label: 'Phone'},
                ] as const
              ).map((tab) => {
                const active = !onlyBumped && !onlyNeedsReview && channelFilter === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => {
                      setOnlyBumped(false);
                      setOnlyNeedsReview(false);
                      setChannelFilter(tab.id as 'all' | OrderChannel);
                    }}
                    className={`h-7 px-2.5 rounded-md text-[11px] font-semibold inline-flex items-center gap-1 transition cursor-pointer ${
                      active
                        ? 'bg-amber-600 text-white'
                        : 'bg-stone-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    <span>{tab.label}</span>
                    <span className="tabular-nums opacity-80">({channelCounts[tab.id] || 0})</span>
                  </button>
                );
              })}
              <button
                type="button"
                onClick={() => {
                  setOnlyNeedsReview(false);
                  setOnlyBumped((v) => !v);
                }}
                className={`h-7 px-2.5 rounded-md text-[11px] font-semibold inline-flex items-center gap-1 transition cursor-pointer ${
                  onlyBumped
                    ? 'bg-red-600 text-white'
                    : 'bg-red-50 dark:bg-rose-500/15 text-red-700 dark:text-rose-200'
                }`}
              >
                <AlertTriangle className="w-3 h-3" />
                <span>BUMP ({bumpedCount})</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setOnlyBumped(false);
                  setOnlyNeedsReview((v) => !v);
                }}
                className={`h-7 px-2.5 rounded-md text-[11px] font-semibold inline-flex items-center gap-1 transition cursor-pointer ${
                  onlyNeedsReview
                    ? 'bg-amber-600 text-white'
                    : 'bg-amber-50 dark:bg-amber-500/15 text-amber-800 dark:text-amber-200'
                }`}
              >
                <ShieldAlert className="w-3 h-3" />
                <span>Review ({needsReviewCount})</span>
              </button>
            </div>

            {/* Type, Date, and Legacy Tool */}
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={typeFilter}
                onChange={(e) => setTypeFilter(e.target.value as 'all' | OrderType)}
                className="h-8 px-2.5 rounded-lg bg-white dark:bg-slate-950 border border-[var(--ds-border)] dark:border-slate-700 text-xs text-[var(--ds-text)] dark:text-slate-200"
              >
                <option value="all">All Order Types</option>
                <option value="dine_in">Dine-In</option>
                <option value="takeaway">Takeaway</option>
                <option value="delivery">Delivery</option>
              </select>
              <select
                value={dateFilter}
                onChange={(e) => setDateFilter(e.target.value as 'all' | 'today' | 'yesterday' | 'last7' | 'custom')}
                className="h-8 px-2.5 rounded-lg bg-white dark:bg-slate-950 border border-[var(--ds-border)] dark:border-slate-700 text-xs text-[var(--ds-text)] dark:text-slate-200"
              >
                <option value="all">All Dates</option>
                <option value="today">Today (PKT)</option>
                <option value="yesterday">Yesterday (PKT)</option>
                <option value="last7">Last 7 Days (PKT)</option>
                <option value="custom">Pick Date (PKT)</option>
              </select>
              {dateFilter === 'custom' && (
                <input
                  type="date"
                  value={customDateKey}
                  onChange={(e) => setCustomDateKey(e.target.value)}
                  className="h-8 px-2.5 rounded-lg bg-white dark:bg-slate-950 border border-[var(--ds-border)] dark:border-slate-700 text-xs text-[var(--ds-text)] dark:text-slate-200"
                />
              )}
              <button
                type="button"
                disabled={migratingLegacy}
                onClick={async () => {
                  setMigratingLegacy(true);
                  try {
                    await runLegacyOrdersMigration();
                  } catch (err) {
                    pushToast('error', err instanceof Error ? err.message : 'Legacy migration failed.');
                  } finally {
                    setMigratingLegacy(false);
                  }
                }}
                className="h-8 px-3 rounded-lg bg-stone-100 dark:bg-slate-800 border border-[var(--ds-border)] dark:border-slate-700 text-[11px] font-semibold text-slate-700 dark:text-slate-200 cursor-pointer disabled:opacity-50"
              >
                {migratingLegacy ? 'Normalizing...' : 'Normalize Legacy Orders'}
              </button>
            </div>
          </motion.div>
        )}
        </AnimatePresence>
      </div>

      {/* Orders Table & Mobile List */}
      <div className="bg-white dark:bg-slate-900 border border-[var(--ds-border)] dark:border-slate-800 rounded-xl shadow-xs overflow-hidden">
        {ordersCacheStatus === 'loading_initial' && orders.length === 0 ? (
          <div data-testid="admin-orders-loading-skeleton">
            <StaffSkeletonRows rows={5} />
          </div>
        ) : filtered.length === 0 ? (
          <StaffEmptyState
            icon={<ClipboardList className="w-5 h-5" />}
            title={
              archiveScope === 'archived'
                ? 'No archived orders found'
                : 'No orders match these filters'
            }
            description={
              archiveScope === 'archived'
                ? 'Soft-deleted or archived orders will appear here for Owner review.'
                : 'Try clearing the search query or switching to All Stages to view every order.'
            }
          />
        ) : (
          <>
            <div className="md:hidden divide-y divide-[var(--ds-border)] dark:divide-slate-800">
              {filtered.map((o) => (
                <div
                  key={o.id}
                  onClick={() => {
                    setSelectedOrderId(o.id);
                    setShowEmergencyOverride(false);
                  }}
                  className="p-3.5 space-y-2 hover:bg-[var(--ds-surface-2)]/70 active:scale-[0.995] cursor-pointer transition"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-mono text-xs font-bold text-[var(--ds-text)] dark:text-white flex flex-wrap items-center gap-1.5">
                        <span>{o.orderNumber}</span>
                        <span className={`px-1.5 py-0.5 rounded border text-[10px] font-sans font-bold uppercase ${getStatusBadgeClass(o.status)}`}>
                          {resolveOrderDisplayStatusLabel(o)}
                        </span>
                        {o.isServed && (
                          <span className="rounded border border-emerald-300 dark:border-emerald-500/40 bg-emerald-50 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 px-1.5 py-0.5 text-[10px] font-sans font-bold uppercase">
                            SERVED
                          </span>
                        )}
                        {o.bumpedIncomplete && (
                          <span className="rounded bg-red-100 text-[var(--ds-danger)] px-1.5 py-0.5 text-[10px] font-sans font-bold">
                            BUMPED
                          </span>
                        )}
                        {o.needsAdminReview && (
                          <span className="rounded bg-amber-100 text-[var(--ds-warning)] px-1.5 py-0.5 text-[10px] font-sans font-bold">
                            REVIEW
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-[var(--ds-text-muted)] truncate mt-0.5">
                        {formatKarachiTime(o.createdAt)} · {formatChannelLabel(o.channel)} · {String(o.orderType || 'delivery').replace(/_/g, ' ')}
                        {o.tableLabel ? ` · ${o.tableLabel}` : ''}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="font-mono text-sm font-bold text-[var(--ds-text)] dark:text-white tabular-nums">
                        {formatPkr(o.totalPkr)}
                      </div>
                      <div className="text-[10px] font-semibold uppercase text-[var(--ds-text-muted)]">
                        {o.paymentMethod || 'Cash'} · {o.paymentStatus}
                      </div>
                    </div>
                  </div>
                </div>
              ))}
            </div>

            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left text-[11px] font-semibold uppercase tracking-wider text-[var(--ds-text-muted)] dark:text-slate-400 border-b border-[var(--ds-border)] dark:border-slate-800 bg-[var(--ds-surface-2)] dark:bg-slate-800/60">
                    <th className="py-2.5 px-3">Order #</th>
                    <th className="py-2.5 px-3">Customer / Staff</th>
                    <th className="py-2.5 px-3">Source</th>
                    <th className="py-2.5 px-3">Type / Table</th>
                    <th className="py-2.5 px-3">Payment</th>
                    <th className="py-2.5 px-3">Status</th>
                    <th className="py-2.5 px-3">Rider</th>
                    <th className="py-2.5 px-3 text-right">Total</th>
                    <th className="py-2.5 px-3 text-right">Inspect</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--ds-border)] dark:divide-slate-800">
                  {filtered.map((o) => (
                    <tr
                      key={o.id}
                      onClick={() => {
                        setSelectedOrderId(o.id);
                        setShowEmergencyOverride(false);
                      }}
                      className="hover:bg-[var(--ds-surface-2)] dark:hover:bg-slate-800/40 cursor-pointer transition"
                    >
                      <td className="py-2.5 px-3 font-mono text-[var(--ds-text)] dark:text-white">
                        <div className="flex items-center gap-1.5 flex-wrap font-bold">
                          <span>{o.orderNumber}</span>
                          {o.bumpedIncomplete && (
                            <span className="rounded bg-red-100 dark:bg-rose-500/20 text-[var(--ds-danger)] dark:text-rose-200 px-1.5 py-0.5 text-[10px] font-sans font-bold uppercase">
                              BUMPED
                            </span>
                          )}
                          {o.lastPrintStatus === 'failed' && (
                            <span className="rounded bg-rose-100 text-rose-700 px-1.5 py-0.5 text-[10px] font-sans font-semibold">
                              Print Failed
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] font-sans text-[var(--ds-text-muted)]">
                          {formatKarachiTime(o.createdAt)}
                          {o.kitchenPrintCount ? ` · KOT×${o.kitchenPrintCount}` : ''}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-[var(--ds-text)] dark:text-slate-200">
                        <div className="font-medium truncate max-w-[160px]">{o.customerName || o.serverName || 'Walk-in'}</div>
                        <div className="text-[11px] text-[var(--ds-text-muted)] font-mono">{o.customerPhone || o.createdBy || '—'}</div>
                      </td>
                      <td className="py-2.5 px-3">
                        <span className="px-2 py-0.5 rounded-md bg-[var(--ds-surface-2)] dark:bg-slate-800 border border-[var(--ds-border)] dark:border-slate-700 text-[var(--ds-text-muted)] dark:text-slate-300 text-[11px] font-medium whitespace-nowrap">
                          {formatChannelLabel(o.channel)}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-[var(--ds-text-muted)] dark:text-slate-300 whitespace-nowrap">
                        <span className="capitalize font-medium">{String(o.orderType || 'delivery').replace(/_/g, ' ')}</span>
                        {o.tableLabel ? ` · ${o.tableLabel}` : ''}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-bold uppercase ${
                            o.paymentStatus === 'paid'
                              ? 'bg-emerald-50 text-[var(--ds-success)] dark:bg-emerald-500/15 dark:text-emerald-300'
                              : o.paymentVerificationStatus === 'pending_verification'
                                ? 'bg-blue-50 text-[var(--ds-accent-text)] dark:bg-blue-500/15 dark:text-blue-300'
                                : 'bg-amber-50 text-[var(--ds-warning)] dark:bg-amber-500/15 dark:text-amber-300'
                          }`}
                        >
                          {o.paymentMethod || 'Cash'} · {o.paymentStatus}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <div className="flex items-center gap-1 flex-wrap">
                          <span className={`px-2 py-0.5 rounded-md border text-[10px] font-bold uppercase ${getStatusBadgeClass(o.status)}`}>
                            {resolveOrderDisplayStatusLabel(o)}
                          </span>
                          {o.isServed && (
                            <span className="px-1.5 py-0.5 rounded border border-emerald-300 dark:border-emerald-500/40 bg-emerald-50 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 text-[10px] font-bold uppercase">
                              SERVED
                            </span>
                          )}
                          {o.needsAdminReview && (
                            <span className="px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-500/20 text-[var(--ds-warning)] dark:text-amber-200 text-[10px] font-bold uppercase">
                              Review
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-[var(--ds-text-muted)] dark:text-slate-300 whitespace-nowrap">
                        {o.riderName || '—'}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono font-bold text-[var(--ds-text)] dark:text-white tabular-nums whitespace-nowrap">
                        {formatPkr(o.totalPkr)}
                      </td>
                      <td className="py-2.5 px-3 text-right whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedOrderId(o.id);
                              setShowEmergencyOverride(false);
                            }}
                            className="h-7 px-2.5 rounded-lg bg-[var(--ds-accent)] hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer"
                          >
                            Inspect
                          </button>
                          <button
                            type="button"
                            onClick={() => setOrderToDelete(o)}
                            title="Delete Order Permanently"
                            className="w-7 h-7 rounded-lg bg-red-50 dark:bg-rose-500/15 border border-red-200 dark:border-rose-500/40 hover:bg-red-100 text-[var(--ds-danger)] dark:text-rose-300 flex items-center justify-center cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {(hasMoreOrders || ordersTotalCount !== null) && (
              <div className="px-4 py-3 border-t border-[var(--ds-border)] dark:border-slate-800 bg-[var(--ds-surface-2)] dark:bg-slate-900/60 flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--ds-text-muted)] dark:text-slate-400">
                <span>
                  Loaded <strong className="text-[var(--ds-text)] dark:text-white">{orders.length}</strong>
                  {ordersTotalCount !== null ? ` of ${ordersTotalCount}` : ''} orders
                </span>
                {hasMoreOrders && (
                  <button
                    type="button"
                    disabled={isLoadingMoreOrders}
                    onClick={() => void loadMoreOrders()}
                    className="h-8 px-3.5 rounded-lg bg-[var(--ds-text)] text-white dark:bg-blue-600 text-xs font-semibold hover:opacity-90 disabled:opacity-50 cursor-pointer"
                  >
                    {isLoadingMoreOrders ? 'Loading...' : 'Load More Historical Orders'}
                  </button>
                )}
              </div>
            )}
          </>
        )}
      </div>

      {/* Monitoring-First Order Inspector Modal */}
      {selectedOrder && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-4"
          onClick={() => setSelectedOrderId(null)}
        >
          <div
            className="bg-white dark:bg-slate-900 border border-[var(--ds-border)] dark:border-slate-800 rounded-xl shadow-2xl max-w-2xl w-full p-4 sm:p-5 space-y-4 max-h-[88dvh] overflow-y-auto overscroll-contain"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="flex items-start justify-between border-b border-[var(--ds-border)] dark:border-slate-800 pb-3 gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <h3 className="text-base font-bold text-[var(--ds-text)] dark:text-white font-mono">
                    Order #{selectedOrder.orderNumber}
                  </h3>
                  <span className={`px-2 py-0.5 rounded-md border text-[10px] font-bold uppercase ${getStatusBadgeClass(selectedOrder.status)}`}>
                    {resolveOrderDisplayStatusLabel(selectedOrder)}
                  </span>
                  <span className="px-2 py-0.5 rounded-md bg-[var(--ds-surface-2)] dark:bg-slate-800 text-[var(--ds-text-muted)] dark:text-slate-300 text-[11px] font-medium">
                    {formatChannelLabel(selectedOrder.channel)}
                  </span>
                  {selectedOrder.isServed && (
                    <span className="px-2 py-0.5 rounded-md border border-emerald-300 dark:border-emerald-500/40 bg-emerald-50 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 text-[11px] font-bold uppercase">
                      SERVED
                    </span>
                  )}
                </div>
                <p className="text-xs text-[var(--ds-text-muted)] dark:text-slate-400 mt-0.5">
                  {String(selectedOrder.orderType || 'delivery').replace(/_/g, ' ').toUpperCase()}
                  {selectedOrder.tableLabel ? ` · ${selectedOrder.tableLabel}` : ''}
                  {selectedOrder.guestCount ? ` (${selectedOrder.guestCount} guests)` : ''} ·{' '}
                  {formatKarachiTime(selectedOrder.createdAt)}
                  {selectedOrder.isServed && selectedOrder.servedAt
                    ? ` · Served ${formatKarachiTime(selectedOrder.servedAt)}${selectedOrder.servedBy ? ` (${selectedOrder.servedBy})` : ''}`
                    : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedOrderId(null)}
                className="w-8 h-8 rounded-lg border border-[var(--ds-border)] dark:border-slate-700 text-[var(--ds-text-muted)] hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Admin Review Queue Panel (COD Discrepancy / Delivery Failure / Legacy Audit) */}
            {selectedOrder.needsAdminReview && (
              <div className="rounded-xl bg-amber-50 dark:bg-amber-950/50 border border-amber-300 dark:border-amber-500/50 p-3.5 flex flex-wrap items-center justify-between gap-2.5 text-xs">
                <div className="flex items-start gap-2 text-amber-950 dark:text-amber-100">
                  <ShieldAlert className="w-4 h-4 text-[var(--ds-warning)] shrink-0 mt-0.5" />
                  <div className="space-y-0.5">
                    <div className="font-bold uppercase tracking-wide">
                      Flagged for Admin Review
                    </div>
                    <div>
                      {selectedOrder.codCollectionStatus === 'disputed'
                        ? 'COD cash discrepancy reported at Counter handover.'
                        : selectedOrder.incompleteReason === 'delivery_failed'
                          ? `Delivery failed (${selectedOrder.incompleteNote || 'rider reported issue'}).`
                          : 'Historical / legacy COD or settlement record requires Admin audit confirmation.'}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={reviewBusy}
                  onClick={async () => {
                    setReviewBusy(true);
                    try {
                      const nowIso = new Date().toISOString();
                      await safeUpdateDoc('orders', selectedOrder.id, {
                        needsAdminReview: false,
                        updatedAt: nowIso,
                      });
                      await safeSetDoc(`orders/${selectedOrder.id}/events`, `evt_review_${Date.now()}`, {
                        action: 'admin_review_cleared',
                        note: 'Admin reviewed and cleared review flag',
                        actorEmail: user?.email || 'admin',
                        createdAt: nowIso,
                      });
                      pushToast('success', `Cleared Admin Review flag for #${selectedOrder.orderNumber}.`);
                    } finally {
                      setReviewBusy(false);
                    }
                  }}
                  className="h-8 px-3 rounded-lg bg-[var(--ds-warning)] hover:bg-amber-700 text-white font-semibold cursor-pointer disabled:opacity-50 shrink-0"
                >
                  {reviewBusy ? 'Clearing...' : 'Mark Reviewed & Clear Flag'}
                </button>
              </div>
            )}

            {/* BUMP / INCOMPLETE Exception Resolution Panel */}
            {selectedOrder.bumpedIncomplete && (
              <div className="rounded-xl bg-red-50 dark:bg-rose-950/60 border border-red-300 dark:border-rose-500/50 p-3.5 space-y-2.5">
                <div className="flex items-start gap-2 text-xs text-red-900 dark:text-rose-100">
                  <AlertTriangle className="w-4 h-4 text-[var(--ds-danger)] shrink-0 mt-0.5" />
                  <div className="space-y-0.5">
                    <div className="font-bold uppercase tracking-wide">
                      BUMP / INCOMPLETE Exception — Admin Resolution Required
                    </div>
                    <div>
                      Reason: <strong>{(selectedOrder.incompleteReason || 'unspecified').replace(/_/g, ' ')}</strong>
                      {selectedOrder.bumpedBy ? ` · Bumped by ${selectedOrder.bumpedBy}` : ''}
                    </div>
                    {selectedOrder.incompleteNote && <div>Note: {selectedOrder.incompleteNote}</div>}
                  </div>
                </div>
                <input
                  type="text"
                  value={bumpResolutionNote}
                  onChange={(e) => setBumpResolutionNote(e.target.value)}
                  placeholder="Optional admin resolution note (logged to audit trail)..."
                  className="w-full h-8 px-2.5 rounded-lg bg-white dark:bg-slate-900 border border-red-200 dark:border-rose-500/40 text-xs text-[var(--ds-text)] dark:text-white"
                />
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    disabled={bumpBusy}
                    onClick={async () => {
                      setBumpBusy(true);
                      try {
                        await resolveBumpedOrder(selectedOrder, 'reopen_preparing', bumpResolutionNote);
                        setBumpResolutionNote('');
                      } finally {
                        setBumpBusy(false);
                      }
                    }}
                    className="h-8 px-3 rounded-lg bg-[var(--ds-accent)] hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                  >
                    Reopen to Preparing
                  </button>
                  <button
                    type="button"
                    disabled={bumpBusy}
                    onClick={async () => {
                      setBumpBusy(true);
                      try {
                        await resolveBumpedOrder(selectedOrder, 'cancel', bumpResolutionNote);
                        setBumpResolutionNote('');
                      } finally {
                        setBumpBusy(false);
                      }
                    }}
                    className="h-8 px-3 rounded-lg bg-[var(--ds-danger)] hover:bg-red-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                  >
                    Cancel Order
                  </button>
                  <button
                    type="button"
                    disabled={bumpBusy}
                    onClick={async () => {
                      setBumpBusy(true);
                      try {
                        await resolveBumpedOrder(selectedOrder, 'resolve_refunded', bumpResolutionNote);
                        setBumpResolutionNote('');
                      } finally {
                        setBumpBusy(false);
                      }
                    }}
                    className="h-8 px-3 rounded-lg bg-slate-800 hover:bg-slate-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                  >
                    Resolve / Refunded
                  </button>
                </div>
              </div>
            )}

            {/* Operational Separation Summary & Timestamps */}
            <div className="bg-[var(--ds-surface-2)] dark:bg-slate-800/50 border border-[var(--ds-border)] dark:border-slate-700 rounded-xl p-3 space-y-2 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-bold text-[var(--ds-text)] dark:text-white">
                  Operational Lifecycle (Managed in Counter / Waiter / Rider Apps)
                </span>
                <span className="text-[11px] font-mono text-[var(--ds-text-muted)]">
                  State: {selectedOrder.operationalState || selectedOrder.status.toUpperCase()}
                </span>
              </div>
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-[var(--ds-text-muted)] dark:text-slate-400">
                <span>Created: <strong className="text-[var(--ds-text)] dark:text-slate-200">{formatKarachiTime(selectedOrder.createdAt)}</strong></span>
                {selectedOrder.acceptedBy && <span>Accepted by: <strong className="text-[var(--ds-text)] dark:text-slate-200">{selectedOrder.acceptedBy}</strong></span>}
                {selectedOrder.preparationStartedAt && <span>Prep: <strong className="text-[var(--ds-text)] dark:text-slate-200">{formatKarachiTime(selectedOrder.preparationStartedAt)}</strong></span>}
                {selectedOrder.readyAt && <span>Ready: <strong className="text-[var(--ds-text)] dark:text-slate-200">{formatKarachiTime(selectedOrder.readyAt)}</strong></span>}
                {selectedOrder.dispatchedAt && <span>Dispatched: <strong className="text-[var(--ds-text)] dark:text-slate-200">{formatKarachiTime(selectedOrder.dispatchedAt)}</strong></span>}
                {selectedOrder.completedAt && <span>Completed: <strong className="text-[var(--ds-success)]">{formatKarachiTime(selectedOrder.completedAt)}</strong></span>}
              </div>
            </div>

            {/* Order Items Summary */}
            <div className="bg-white dark:bg-slate-900 border border-[var(--ds-border)] dark:border-slate-800 rounded-xl p-3.5 space-y-2">
              <div className="text-xs font-bold text-[var(--ds-text)] dark:text-white">
                Order Items ({selectedOrder.items.length})
              </div>
              {selectedOrder.items.map((li) => (
                <div key={li.lineId} className="flex items-start justify-between gap-2 text-xs text-[var(--ds-text-muted)] dark:text-slate-300">
                  <div className="min-w-0">
                    <span>
                      {li.quantity}x {li.name} {li.note ? `(${li.note})` : ''}
                    </span>
                    {li.isAddOn && (
                      <span className="ms-1.5 px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[10px] font-bold">
                        + ADD-ON
                      </span>
                    )}
                  </div>
                  <span className="font-mono tabular-nums shrink-0 font-semibold">{formatPkr(li.lineTotalPkr)}</span>
                </div>
              ))}
              <div className="border-t border-[var(--ds-border)] dark:border-slate-800 pt-2 flex items-center justify-between gap-3 text-sm font-bold text-[var(--ds-text)] dark:text-white tabular-nums">
                <span className="min-w-0">Total (Delivery {formatPkr(selectedOrder.deliveryFeePkr)}, Discount {formatPkr(selectedOrder.discountPkr || 0)})</span>
                <span className="font-mono whitespace-nowrap shrink-0">{formatPkr(selectedOrder.totalPkr)}</span>
              </div>
            </div>

            {/* Delivery & Rider Info (Read-Only Monitoring) */}
            {selectedOrder.orderType === 'delivery' && (() => {
              const rLat = selectedOrderAssignment?.riderLat ?? selectedOrderRider?.lastLat;
              const rLng = selectedOrderAssignment?.riderLng ?? selectedOrderRider?.lastLng;
              const rUpdatedAt = selectedOrderAssignment?.riderLocationUpdatedAt ?? selectedOrderRider?.lastSeenAt;
              const hasRiderCoords = isValidLatLng(rLat, rLng);
              const hasCustCoords =
                isValidLatLng(selectedOrder.deliveryLat, selectedOrder.deliveryLng) ||
                Boolean(selectedOrder.locationMapUrl);
              const isCompletedOrder = ['delivered', 'completed', 'cancelled'].includes(selectedOrder.status);
              return (
                <div className="bg-[var(--ds-surface-2)] dark:bg-slate-800/50 border border-[var(--ds-border)] dark:border-slate-700 rounded-xl p-3.5 space-y-2.5 text-xs">
                  <div className="font-bold text-[var(--ds-text)] dark:text-white flex items-center gap-1.5">
                    <Truck className="w-4 h-4 text-[var(--ds-accent-text)]" />
                    <span>Delivery &amp; Rider Assignment Monitor</span>
                  </div>
                  <div className="text-[var(--ds-text-muted)] dark:text-slate-300">
                    Customer: <strong>{selectedOrder.customerName || '—'}</strong> · {selectedOrder.customerPhone || '—'}
                  </div>
                  <div className="text-[var(--ds-text-muted)] dark:text-slate-400">
                    Address: {selectedOrder.deliveryAddress || '—'}
                  </div>
                  <div className="text-[var(--ds-text-muted)] dark:text-slate-300">
                    Rider:{' '}
                    <strong>
                      {selectedOrder.riderName
                        ? `${selectedOrder.riderName} (${selectedOrder.riderPhone || ''}) · ${selectedOrderAssignment?.status?.replace(/_/g, ' ').toUpperCase() || 'ASSIGNED'}`
                        : 'Not yet assigned by Counter'}
                    </strong>
                  </div>

                  {hasCustCoords && (
                    <LocationShareControls
                      lat={selectedOrder.deliveryLat}
                      lng={selectedOrder.deliveryLng}
                      mapUrl={
                        normalizeGoogleMapsUrl(
                          selectedOrder.locationMapUrl,
                          selectedOrder.deliveryLat,
                          selectedOrder.deliveryLng,
                        ) || undefined
                      }
                      label="Customer Delivery Pin"
                      orderNumber={selectedOrder.orderNumber}
                      whatsappPhone={selectedOrder.customerPhone}
                      onFeedback={(msg) => pushToast('info', msg)}
                    />
                  )}

                  {selectedOrder.riderName && hasRiderCoords && (
                    <LocationShareControls
                      lat={rLat}
                      lng={rLng}
                      timestamp={rUpdatedAt}
                      label={`Rider Delivery Location (${selectedOrder.riderName})`}
                      orderNumber={selectedOrder.orderNumber}
                      whatsappPhone={selectedOrder.riderPhone}
                      trackingStatus={
                        isCompletedOrder
                          ? 'stopped'
                          : getLocationFreshness(rUpdatedAt).status === 'live'
                            ? 'live_tracking'
                            : 'single_snapshot'
                      }
                      onFeedback={(msg) => pushToast('info', msg)}
                    />
                  )}

                  {(hasCustCoords || hasRiderCoords) && (
                    <LiveDeliveryMap
                      theme="light"
                      heightClass="h-[220px]"
                      riderLat={hasRiderCoords ? rLat : undefined}
                      riderLng={hasRiderCoords ? rLng : undefined}
                      riderName={selectedOrder.riderName}
                      riderLocationUpdatedAt={rUpdatedAt}
                      deliveryLat={selectedOrder.deliveryLat}
                      deliveryLng={selectedOrder.deliveryLng}
                      deliveryLabel={selectedOrder.deliveryAddress || 'Customer Delivery Pin'}
                    />
                  )}
                </div>
              );
            })()}

            {/* Payment & Proof Verification Panel */}
            <div className="bg-[var(--ds-surface-2)] dark:bg-slate-800/60 border border-[var(--ds-border)] dark:border-slate-700 rounded-xl p-3.5 space-y-3 text-xs">
              <div className="flex items-center justify-between gap-2">
                <div className="font-bold text-[var(--ds-text)] dark:text-white flex items-center gap-1.5">
                  <CreditCard className="w-4 h-4 text-[var(--ds-accent-text)]" />
                  <span>Payment: {selectedOrder.paymentMethod || 'Cash'}</span>
                </div>
                <span className="px-2 py-0.5 rounded bg-white dark:bg-slate-900 border border-[var(--ds-border)] dark:border-slate-700 font-bold uppercase text-[10px] whitespace-nowrap shrink-0">
                  {(() => {
                    const methodShort = String(selectedOrder.paymentMethod || 'Cash').toLowerCase().includes('cash on')
                      ? 'COD'
                      : String(selectedOrder.paymentMethod || 'Cash');
                    const verif = selectedOrder.paymentVerificationStatus;
                    if (verif && verif !== 'not_required') {
                      return `${selectedOrder.paymentStatus} · ${verif.replace(/_/g, ' ')}`;
                    }
                    return `${methodShort} · ${selectedOrder.paymentStatus}`;
                  })()}
                </span>
              </div>

              {(selectedOrder.transactionId || selectedOrder.paymentProofDataUrl) && (
                <div className="space-y-2">
                  {selectedOrder.transactionId && (
                    <div>
                      Transaction ID (TID): <strong className="font-mono text-[var(--ds-accent-text)]">{selectedOrder.transactionId}</strong>
                    </div>
                  )}
                  {selectedOrder.paymentProofDataUrl && (
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={() => setProofZoomUrl(selectedOrder.paymentProofDataUrl || null)}
                        className="rounded-lg overflow-hidden border border-[var(--ds-border)] cursor-pointer"
                      >
                        <img
                          src={selectedOrder.paymentProofDataUrl}
                          alt="Payment proof"
                          className="w-20 h-20 object-cover"
                        />
                      </button>
                      <button
                        type="button"
                        onClick={() => setProofZoomUrl(selectedOrder.paymentProofDataUrl || null)}
                        className="h-8 px-3 rounded-lg bg-white dark:bg-slate-900 border border-[var(--ds-border)] dark:border-slate-700 font-semibold text-[var(--ds-accent-text)] cursor-pointer inline-flex items-center gap-1"
                      >
                        <ImageIcon className="w-3.5 h-3.5" />
                        <span>Inspect Full Screenshot</span>
                      </button>
                    </div>
                  )}
                  {selectedOrder.paymentStatus !== 'paid' && (
                    <div className="space-y-2">
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          disabled={paymentBusy}
                          onClick={() => void handleVerifyPayment(selectedOrder)}
                          className="h-8 px-3 rounded-lg bg-[var(--ds-success)] hover:bg-emerald-700 text-white font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Verify &amp; Mark Paid</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setShowRejectProofBox((v) => !v)}
                          className="h-8 px-3 rounded-lg bg-red-50 border border-red-200 text-[var(--ds-danger)] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                          <span>Reject Proof</span>
                        </button>
                      </div>
                      {showRejectProofBox && (
                        <div className="flex gap-2">
                          <input
                            type="text"
                            value={rejectProofReason}
                            onChange={(e) => setRejectProofReason(e.target.value)}
                            placeholder="Reason for rejecting proof..."
                            className="flex-1 h-8 px-2.5 rounded-lg bg-white dark:bg-slate-900 border border-red-200 text-xs"
                          />
                          <button
                            type="button"
                            disabled={paymentBusy}
                            onClick={() => void handleRejectPaymentProof(selectedOrder)}
                            className="h-8 px-3 rounded-lg bg-[var(--ds-danger)] text-white font-semibold cursor-pointer disabled:opacity-50"
                          >
                            Confirm Reject
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {selectedOrderAssignment && (
                <div className="pt-2 border-t border-[var(--ds-border)] dark:border-slate-700 flex items-center justify-between text-[11px]">
                  <span className="inline-flex items-center gap-1 font-semibold">
                    <Wallet className="w-3.5 h-3.5 text-[var(--ds-warning)]" />
                    COD Handover: {(selectedOrderAssignment.cashHandoverStatus || 'not_applicable').replace(/_/g, ' ')}
                  </span>
                  {selectedOrderAssignment.cashConfirmedPkr !== undefined && (
                    <span className="font-mono font-bold text-[var(--ds-success)]">
                      Confirmed {formatPkr(selectedOrderAssignment.cashConfirmedPkr)}
                    </span>
                  )}
                </div>
              )}
            </div>

            {/* Print Job History & Audit Timeline */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="bg-white dark:bg-slate-900 border border-[var(--ds-border)] dark:border-slate-800 rounded-xl p-3 space-y-2">
                <div className="text-xs font-bold text-[var(--ds-text)] dark:text-white flex items-center gap-1.5">
                  <History className="w-3.5 h-3.5 text-[var(--ds-accent-text)]" />
                  <span>Live Order Timeline ({orderEvents.length})</span>
                </div>
                {orderEvents.length === 0 ? (
                  <div className="text-[11px] text-[var(--ds-text-muted)]">No sub-events recorded yet.</div>
                ) : (
                  <div className="space-y-1.5 max-h-44 overflow-y-auto text-[11px]">
                    {orderEvents.map((ev) => (
                      <div key={ev.id} className="border-s-2 border-blue-200 dark:border-blue-500/40 ps-2 py-0.5">
                        <div className="font-semibold text-[var(--ds-text)] dark:text-slate-200 capitalize">
                          {String(ev.action || 'event').replace(/_/g, ' ')}
                          {ev.toStatus ? ` → ${ev.toStatus}` : ''}
                        </div>
                        {ev.note && <div className="text-[var(--ds-text-muted)] dark:text-slate-400">{ev.note}</div>}
                        <div className="text-[10px] text-[var(--ds-text-muted)] flex items-center gap-1">
                          <Clock className="w-2.5 h-2.5" />
                          <span>{formatKarachiTime(ev.createdAt)} · {ev.actorEmail}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="bg-white dark:bg-slate-900 border border-[var(--ds-border)] dark:border-slate-800 rounded-xl p-3 space-y-2">
                <div className="text-xs font-bold text-[var(--ds-text)] dark:text-white flex items-center gap-1.5">
                  <Printer className="w-3.5 h-3.5 text-[var(--ds-accent-text)]" />
                  <span>Print History ({selectedOrderPrintJobs.length})</span>
                </div>
                {selectedOrderPrintJobs.length === 0 ? (
                  <div className="text-[11px] text-[var(--ds-text-muted)]">No print jobs logged for this order.</div>
                ) : (
                  <div className="space-y-1.5 max-h-44 overflow-y-auto text-[11px]">
                    {selectedOrderPrintJobs.map((j) => (
                      <div key={j.id} className="flex items-center justify-between gap-2 border-b border-[var(--ds-border)] dark:border-slate-800 pb-1 last:border-b-0">
                        <div>
                          <div className="font-semibold capitalize">{String(j.jobType || 'receipt').replace(/_/g, ' ')}</div>
                          <div className="text-[10px] text-[var(--ds-text-muted)]">{formatKarachiTime(j.createdAt)}</div>
                        </div>
                        <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold uppercase ${j.status === 'failed' ? 'bg-red-50 text-[var(--ds-danger)]' : 'bg-emerald-50 text-emerald-700'}`}>
                          {j.status}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Narrowly Scoped, Audited Admin Emergency Override */}
            <div className="rounded-xl border border-red-200 dark:border-rose-500/40 bg-red-50/50 dark:bg-rose-950/30 overflow-hidden">
              <button
                type="button"
                onClick={() => setShowEmergencyOverride((v) => !v)}
                className="w-full px-3.5 py-2.5 flex items-center justify-between text-xs font-bold text-[var(--ds-danger)] dark:text-rose-300 cursor-pointer"
              >
                <span className="inline-flex items-center gap-1.5">
                  <ShieldAlert className="w-4 h-4" />
                  <span>Admin Emergency Override (Audited — Use Only for Stuck Orders)</span>
                </span>
                {showEmergencyOverride ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
              </button>
              {showEmergencyOverride && (
                <div className="px-3.5 pb-3.5 pt-1 space-y-2.5 border-t border-red-200 dark:border-rose-500/30 text-xs">
                  <p className="text-[11px] text-red-900 dark:text-rose-200">
                    Every emergency override is permanently logged to the order audit timeline with your Admin Gmail and mandatory reason.
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <select
                      value={overrideStatus}
                      onChange={(e) => setOverrideStatus(e.target.value as OrderStatus)}
                      className="h-8 px-2.5 rounded-lg bg-white dark:bg-slate-900 border border-red-200 dark:border-rose-500/40 text-xs"
                    >
                      <option value="preparing">Force Preparing</option>
                      <option value="ready">Force Ready</option>
                      <option value="dispatched">Force Dispatched</option>
                      <option value="delivered">Force Delivered</option>
                      <option value="completed">Force Completed</option>
                      <option value="cancelled">Force Cancelled</option>
                    </select>
                    {selectedOrder.tableId && (
                      <label className="inline-flex items-center gap-2 text-xs text-red-900 dark:text-rose-200">
                        <input
                          type="checkbox"
                          checked={overrideReleaseTable}
                          onChange={(e) => setOverrideReleaseTable(e.target.checked)}
                        />
                        <span>Also release {selectedOrder.tableLabel || 'Table'}</span>
                      </label>
                    )}
                  </div>
                  <input
                    type="text"
                    value={overrideReason}
                    onChange={(e) => setOverrideReason(e.target.value)}
                    placeholder="Mandatory emergency reason (e.g. Counter tablet power failure / duplicate stuck order) *"
                    className="w-full h-8 px-2.5 rounded-lg bg-white dark:bg-slate-900 border border-red-200 dark:border-rose-500/40 text-xs"
                  />
                  <button
                    type="button"
                    disabled={overrideBusy}
                    onClick={() => void handleExecuteEmergencyOverride()}
                    className="h-8 px-3.5 rounded-lg bg-[var(--ds-danger)] hover:bg-red-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                  >
                    {overrideBusy ? 'Applying Override...' : 'Confirm Audited Emergency Override'}
                  </button>
                </div>
              )}
            </div>

            {/* Archived Audit Notice if order is soft-deleted */}
            {selectedOrder.deletedAt && (
              <div className="rounded-xl bg-slate-100 dark:bg-slate-800/80 border border-slate-300 dark:border-slate-700 p-3 text-xs space-y-1">
                <div className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                  <Archive className="w-3.5 h-3.5 text-rose-500" />
                  <span>Archived / Soft-Deleted Order</span>
                </div>
                <div className="text-[11px] text-slate-600 dark:text-slate-300">
                  Archived at {formatKarachiTime(selectedOrder.deletedAt)} by{' '}
                  <strong>{selectedOrder.deletedBy || 'Admin'}</strong>
                  {selectedOrder.deleteReason ? ` — Reason: ${selectedOrder.deleteReason}` : ''}
                </div>
              </div>
            )}

            {/* Footer Utilities — Separate Cancel Order vs Delete / Archive Order */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--ds-border)] dark:border-slate-800">
              <button
                type="button"
                onClick={() =>
                  triggerSystemPrintWindow(
                    formatReceiptText(selectedOrder, settings, 'duplicate_receipt', true),
                    settings.printerPaperWidth,
                    selectedOrder.orderNumber,
                    selectedOrder.id,
                  )
                }
                className="h-8 px-3 rounded-lg bg-white dark:bg-slate-800 border border-[var(--ds-border)] dark:border-slate-700 text-xs font-semibold text-[var(--ds-text)] dark:text-slate-200 inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>Reprint customer copy</span>
              </button>
              <div className="flex flex-wrap items-center gap-2">
                {!selectedOrder.deletedAt &&
                  selectedOrder.status !== 'cancelled' &&
                  selectedOrder.status !== 'completed' && (
                    <button
                      type="button"
                      disabled={cancelBusy}
                      onClick={async () => {
                        setCancelBusy(true);
                        try {
                          const nowIso = new Date().toISOString();
                          pushToast('success', `Order #${selectedOrder.orderNumber} cancelled.`);
                          await safeUpdateDoc('orders', selectedOrder.id, {
                            status: 'cancelled',
                            cancelReason: `Cancelled by Admin (${user?.email || 'owner'})`,
                            updatedBy: user?.email || 'admin',
                            updatedAt: nowIso,
                          });
                        } catch (err) {
                          pushToast('error', err instanceof Error ? err.message : 'Failed cancelling order.');
                        } finally {
                          setCancelBusy(false);
                        }
                      }}
                      className="h-8 px-3 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <XCircle className="w-3.5 h-3.5" />
                      <span>{cancelBusy ? 'Cancelling...' : 'Cancel Order'}</span>
                    </button>
                  )}
                {isOwner && (
                  <button
                    type="button"
                    onClick={() => setOrderToDelete(selectedOrder)}
                    className="h-8 px-3 rounded-lg bg-[var(--ds-danger)] hover:bg-red-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Delete Order</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {proofZoomUrl && (
        <div
          className="fixed inset-0 z-[60] bg-black/85 flex items-center justify-center p-4"
          onClick={() => setProofZoomUrl(null)}
        >
          <div className="bg-slate-900 border border-slate-700 rounded-2xl max-w-xl w-full p-4 space-y-3" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between">
              <span className="text-sm font-bold text-white">Customer Payment Receipt Screenshot</span>
              <button
                type="button"
                onClick={() => setProofZoomUrl(null)}
                className="p-1.5 rounded-lg bg-slate-800 text-slate-300 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <img
              src={proofZoomUrl}
              alt="Full payment proof"
              className="w-full max-h-[75vh] object-contain rounded-xl bg-slate-950"
            />
          </div>
        </div>
      )}

      <DeleteOrderPinModal
        order={orderToDelete}
        expectedPin={settings.deletePinCode || ''}
        onClose={() => setOrderToDelete(null)}
        onConfirmDelete={async (ord, reason) => {
          await deleteOrderWithCleanup(ord, reason);
          if (selectedOrder?.id === ord.id) {
            setSelectedOrderId(null);
          }
        }}
      />
    </div>
  );
};
