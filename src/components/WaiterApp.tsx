/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */
import React, {useEffect, useMemo, useRef, useState} from 'react';
import {AnimatePresence, motion} from 'framer-motion';
import {DS_EASE, DS_SPRING_SNAPPY} from './ui';
import {PortalAiChatBot} from './PortalAiChatBot';
import {
  findBestMenuItemMatch,
  findBestOrderMatch,
  findBestTableMatch,
  normalizePortalUiOverrides,
  type AgentActionPayload,
  type AgentActionResult,
} from '../lib/portalAiAgent';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRightLeft,
  Bell,
  CheckCircle2,
  ChefHat,
  ChevronDown,
  ChevronUp,
  ClipboardList,
  Clock,
  Cloud,
  CloudOff,
  Copy,
  Download,
  Edit3,
  ExternalLink,
  Eye,
  History,
  LayoutGrid,
  Lock,
  LogIn,
  LogOut,
  Minus,
  Phone,
  Plus,
  Printer,
  RefreshCw,
  Search,
  Send,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Store,
  Trash2,
  User,
  Users,
  UtensilsCrossed,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import {deleteUser} from 'firebase/auth';
import {
  clearFastSessionMarker,
  readValidFastSessionMarker,
  saveFastSessionMarker,
} from '../lib/fastAuthSession';
import {Skeleton} from '../design';
import {useAdminData} from '../context/AdminDataContext';
import {auth, firebaseConfig} from '../firebase';
import {usePWAInstall} from '../hooks/usePWA';
import {resolveDishDisplayImage, resolveDishFallbackImage} from '../lib/dishAssets';
import {formatKarachiTime, formatPkr} from '../lib/format';
import {generateIdempotentOrderId} from '../lib/offlineOutbox';
import {recordOpsError} from '../lib/opsDiagnostics';
import {resolveOrderDocId} from '../lib/orderDocumentRef';
import {getOrCreateDeviceId} from '../lib/orderStateMachine';
import {computeOrderPaymentSummary} from '../lib/paymentLedger';
import {hasStaffPermission} from '../lib/staffRoles';
import {getTableActiveOrder, isTableCurrentlyOccupied} from '../lib/counterOperations';
import {reportUnauthorizedAccessAttempt} from '../lib/securityAlerts';
import {PortalSyncHistoryModal} from './PortalSyncHistoryModal';
import {AlertSoundPickerModal} from './AlertSoundPickerModal';
import {
  StaffActionButton,
  StaffEmptyState,
  StaffLoadingScreen,
  StaffStatusIndicator,
  mapOrderStatusToTone,
} from './staff-ui/StaffDesignSystem';
import {StaffLoginShell} from './staff-ui/StaffLoginShell';
import {PortalExitButton} from './PortalExitButton';
import {PrinterSetupPanel} from './PrinterSetupPanel';
import {ThemeToggleButton} from '../lib/theme';
import {
  checkServerConnectivity,
  patchSyncHistoryEntry,
  recordSyncHistoryEntry,
  syncOfflineOpsViaServerProxy,
  type BatchSyncOperationInput,
} from '../lib/offlineSyncEngine';
import {
  getAvailableTransferTargets,
  validateTableTransfer,
} from '../lib/tableTransfer';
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
import {
  getItemStartingPricePkr,
  getSelectableDishOptions,
  MENU_PRIMARY_CATEGORIES,
  resolveFoodDepartment,
  resolveMenuClassification,
  resolveVariantPricePkr,
  type DiningTable,
  type MenuItem,
  type MenuModifierOption,
  type MenuPrimaryCategory,
  type OrderLineItem,
  type OrderRecord,
  type PortalKey,
} from '../types';
import {PortalSwitcherModal} from './PortalSwitcherModal';
import {TableFloorPlan} from './tables/TableFloorPlan';
import {Table3DRenderer} from './tables/Table3DRenderer';
import {
  getTableDisplayLabel,
  getTableServingMeta,
  resolveTableServingStatus,
  resolveTableState,
  summarizeTableServingCounts,
  type ResolvedTableState,
} from '../lib/tableOperations';

const WAITER_BUMP_QUEUE_KEY = 'dera_waiter_bump_queue_v1';

function readWaiterBumpQueue(): BatchSyncOperationInput[] {
  try {
    const raw = localStorage.getItem(WAITER_BUMP_QUEUE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as BatchSyncOperationInput[]) : [];
  } catch {
    return [];
  }
}

function writeWaiterBumpQueue(ops: BatchSyncOperationInput[]): void {
  try {
    localStorage.setItem(WAITER_BUMP_QUEUE_KEY, JSON.stringify(ops));
  } catch {
    // ignore storage errors
  }
}


interface WaiterAppProps {
  onBackToAdmin?: () => void;
  onOpenCustomerMenu?: () => void;
  onBackToCustomer?: () => void;
  onSwitchPortal?: (portal: PortalKey | 'kitchen') => void;
  onExploreDemo?: () => void;
  embedded?: boolean;
}

export const WaiterApp: React.FC<WaiterAppProps> = ({
  embedded = false,
  onOpenCustomerMenu,
  onBackToCustomer,
  onSwitchPortal,
  onExploreDemo,
}) => {
  const {
    authReady,
    user,
    adminProfile,
    currentAuthRecord,
    waiterProfile,
    waiterProfileLoaded,
    isApprovedWaiter,
    isAuthorizedAdmin,
    menuItems,
    floors,
    tables,
    orders,
    printJobs,
    settings,
    isOnline,
    isSyncing,
    pendingSyncCount,
    lastSyncError,
    syncHealthState,
    flushSyncQueue,
    reportDeviceSyncHeartbeat,
    authError,
    signInWithGoogle,
    signInWithGoogleRedirect,
    submitWaiterProfileUpdate,
    logout,
    safeSetDoc,
    safeUpdateDoc,
    refreshOrdersNow,
    markDineInOrderServed,
    pushToast,
    toasts,
    dismissToast,
  } = useAdminData();

  const canReleaseOccupiedTables = Boolean(isAuthorizedAdmin);

  const waiterSyncBadge = useMemo(() => {
    if (!isOnline || syncHealthState.state === 'offline') {
      return {
        label: pendingSyncCount > 0 ? `Offline (${pendingSyncCount})` : 'Offline',
        cls: 'bg-rose-500/15 text-rose-300 border-rose-500/40',
      };
    }
    if (isSyncing || syncHealthState.state === 'syncing') {
      return {
        label: pendingSyncCount > 0 ? `Syncing (${pendingSyncCount})...` : 'Syncing...',
        cls: 'bg-amber-500/15 text-amber-300 border-amber-400/40',
      };
    }
    if (lastSyncError || syncHealthState.state === 'sync_failed') {
      return {
        label: pendingSyncCount > 0 ? `Sync Failed (${pendingSyncCount})` : 'Sync Failed',
        cls: 'bg-rose-500/20 text-rose-200 border-rose-500/50',
      };
    }
    if (pendingSyncCount > 0 || syncHealthState.state === 'pending_sync') {
      return {
        label: `Sync Pending (${pendingSyncCount})`,
        cls: 'bg-amber-500/15 text-amber-300 border-amber-400/40',
      };
    }
    if (syncHealthState.state === 'synced') {
      return {
        label: 'Synced',
        cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-400/40',
      };
    }
    return {
      label: 'Online',
      cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-400/40',
    };
  }, [isOnline, isSyncing, lastSyncError, pendingSyncCount, syncHealthState.state]);

  const [syncHistoryOpen, setSyncHistoryOpen] = useState(false);
  const [pendingBumpCount, setPendingBumpCount] = useState<number>(() => readWaiterBumpQueue().length);
  const [soundPickerOpen, setSoundPickerOpen] = useState<boolean>(false);
  const [portalSwitcherOpen, setPortalSwitcherOpen] = useState<boolean>(false);

  const flushWaiterBumpQueue = React.useCallback(async () => {
    const queue = readWaiterBumpQueue();
    setPendingBumpCount(queue.length);
    if (queue.length === 0 || !isOnline || !auth.currentUser) return;
    const conn = await checkServerConnectivity();
    if (!conn.online) return;
    try {
      const idToken = await auth.currentUser.getIdToken();
      const results = await syncOfflineOpsViaServerProxy({
        idToken,
        deviceId: getOrCreateDeviceId(),
        portal: 'waiter',
        operations: queue,
      });
      const remaining: BatchSyncOperationInput[] = [];
      for (const op of queue) {
        const res = results.find((r) => r.eventId === op.eventId);
        if (!res) {
          remaining.push(op);
          continue;
        }
        if (res.status === 'applied' || res.status === 'duplicate_skipped') {
          await patchSyncHistoryEntry(op.orderId, {
            bumpSyncStatus: 'synced',
            syncStatus: 'synced_to_admin',
            failureReason: undefined,
          });
        } else if (res.status === 'conflict') {
          await patchSyncHistoryEntry(op.orderId, {
            bumpSyncStatus: 'conflict',
            syncStatus: 'conflict',
            failureReason: res.error || 'Server conflict on Bump',
          });
        } else {
          remaining.push(op);
          await patchSyncHistoryEntry(op.orderId, {
            bumpSyncStatus: 'failed',
            syncStatus: 'sync_failed',
            failureReason: res.error || 'Bump sync failed',
          });
        }
      }
      writeWaiterBumpQueue(remaining);
      setPendingBumpCount(remaining.length);
      if (remaining.length < queue.length) {
        void refreshOrdersNow();
      }
    } catch {
      // Keep queued bumps durable for next automatic retry
    }
  }, [isOnline, refreshOrdersNow]);

  useEffect(() => {
    if (isOnline && user && pendingBumpCount > 0) {
      void flushWaiterBumpQueue();
    }
  }, [flushWaiterBumpQueue, isOnline, pendingBumpCount, user]);

  const handleBumpWaiterOrder = async (ord: OrderRecord) => {
    const nowIso = new Date().toISOString();
    const opId = `bump_${ord.id}_${Date.now()}`;
    const bumpOp: BatchSyncOperationInput = {
      eventId: opId,
      idempotencyKey: `bump_${ord.id}_${ord.orderRevision || ord.revision || 1}`,
      operationType: 'bump_order',
      orderId: ord.id,
      expectedRevision: ord.revision || ord.orderRevision || 1,
      clientUpdatedAt: nowIso,
      payload: {
        orderId: ord.id,
        tableId: ord.tableId,
        note: 'Bumped by Waiter App',
      },
    };
    const nextQueue = [...readWaiterBumpQueue().filter((x) => x.orderId !== ord.id), bumpOp];
    writeWaiterBumpQueue(nextQueue);
    setPendingBumpCount(nextQueue.length);

    await recordSyncHistoryEntry({
      eventId: ord.id,
      localRecordId: ord.id,
      serverRecordId: ord.id,
      orderNumber: ord.orderNumber,
      portal: 'waiter',
      operationType: 'bump_order',
      source: 'waiter',
      tableLabel: ord.tableLabel,
      deviceId: getOrCreateDeviceId(),
      syncStatus: isOnline ? 'syncing' : 'waiting_for_internet',
      printStatus: 'not_applicable',
      bumpSyncStatus: 'waiting',
      retryCount: 0,
      createdAt: nowIso,
    });

    if (!isOnline) {
      pushToast('info', `Bump saved offline for #${ord.orderNumber} — will sync automatically when internet returns.`);
      return;
    }
    await flushWaiterBumpQueue();
    pushToast('success', `Bump synced for #${ord.orderNumber}.`);
  };

  const handleReleaseOccupiedTable = async (table: DiningTable) => {
    if (!canReleaseOccupiedTables) {
      pushToast('warning', 'Only Counter/Admin can release occupied tables.');
      return;
    }
    try {
      await safeUpdateDoc('tables', table.id, {
        status: 'free',
        activeOrderId: '',
        guestCount: 0,
        occupiedSince: '',
        serverName: '',
        updatedAt: new Date().toISOString(),
      });
      pushToast('success', `Table ${table.number} released and marked available.`);
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Failed to release table.');
    }
  };

  const {isInstallable, isInstalled, isIOS, install} = usePWAInstall();
  const [showIOSInstall, setShowIOSInstall] = useState(false);
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [domainCopied, setDomainCopied] = useState(false);
  const [reqName, setReqName] = useState('');
  const [reqPhone, setReqPhone] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileModalOpen, setProfileModalOpen] = useState(false);
  const [confirmDeleteAccount, setConfirmDeleteAccount] = useState(false);
  const [deletingAccount, setDeletingAccount] = useState(false);

  const currentHostname = typeof window !== 'undefined' ? window.location.hostname : '';
  const firebaseAuthSettingsUrl = `https://console.firebase.google.com/project/${firebaseConfig.projectId}/authentication/settings`;

  const handleWaiterSignIn = async () => {
    setIsSigningIn(true);
    try {
      await signInWithGoogle();
    } finally {
      setIsSigningIn(false);
    }
  };

  const handleCopyHost = async () => {
    if (!currentHostname) return;
    try {
      await navigator.clipboard.writeText(currentHostname);
      setDomainCopied(true);
      pushToast('success', `Copied "${currentHostname}" — paste it into Firebase Authorized Domains.`);
      setTimeout(() => setDomainCopied(false), 3000);
    } catch {
      pushToast('info', `Domain to add: ${currentHostname}`);
    }
  };

  const [activeView, setActiveView] = useState<'menu' | 'tables' | 'orders' | 'ai_chat'>('menu');
  const [waiterName, setWaiterName] = useState<string>(() => {
    try {
      return localStorage.getItem('dera_waiter_name_v1') || 'Waiter';
    } catch {
      return 'Waiter';
    }
  });
  const [editingWaiter, setEditingWaiter] = useState(false);
  const [selectedTableNumber, setSelectedTableNumber] = useState<string>('1');
  const [guestCount, setGuestCount] = useState<number>(4);
  const [customGuestInput, setCustomGuestInput] = useState<string>('');
  const [selectedDept, setSelectedDept] = useState<'All' | MenuPrimaryCategory | 'Karahi'>('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [paperWidth, setPaperWidth] = useState<'58mm' | '80mm'>(() => getPaperWidthSetting());
  const [previewModal, setPreviewModal] = useState<{
    order: OrderRecord;
    tab: 'kot' | 'bill';
  } | null>(null);
  const [printerModalOpen, setPrinterModalOpen] = useState(false);
  const [transferModalOpen, setTransferModalOpen] = useState(false);
  const [transferTargetId, setTransferTargetId] = useState('');
  const [transferNote, setTransferNote] = useState('');
  const [transferringTable, setTransferringTable] = useState(false);
  const [rawbtStatus, setRawbtStatus] = useState<RawBtAvailabilityStatus | null>(null);
  const [rawbtTransport, setRawbtTransport] = useState<RawBtTransportMode>(() =>
    getRawBtTransportSetting(),
  );

  // Sync waiter display name & pending request form from approved/pending profile
  useEffect(() => {
    const resolvedName = waiterProfile?.name || user?.displayName || '';
    if (resolvedName) {
      setWaiterName(resolvedName);
      setReqName((prev) => prev || resolvedName);
    }
    if (waiterProfile?.phone) {
      setReqPhone((prev) => prev || waiterProfile.phone || '');
    }
  }, [waiterProfile?.name, waiterProfile?.phone, user?.displayName]);

  // Device sync freshness heartbeat for Admin Oversight
  useEffect(() => {
    if (!isApprovedWaiter) return;
    void reportDeviceSyncHeartbeat('waiter', pendingSyncCount);
    const interval = window.setInterval(() => {
      void reportDeviceSyncHeartbeat('waiter', pendingSyncCount);
    }, 45_000);
    return () => window.clearInterval(interval);
  }, [isApprovedWaiter, pendingSyncCount, reportDeviceSyncHeartbeat]);

  // Report suspended/denied Waiter entry attempts directly to Admin Security Alerts
  useEffect(() => {
    if (!authReady || !user || !user.emailVerified || !user.email) return;
    if (isApprovedWaiter || waiterProfile?.status !== 'suspended') return;
    void reportUnauthorizedAccessAttempt({
      user,
      portal: 'waiter',
      reason: `Suspended Gmail (${user.email}) attempted to enter the Waiter Portal.`,
      source: 'waiter_login_gate',
    });
  }, [authReady, user, isApprovedWaiter, waiterProfile?.status]);

  const handleSaveWaiterDetails = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reqName.trim()) {
      pushToast('warning', 'Please enter your name.');
      return;
    }
    setSavingProfile(true);
    try {
      await submitWaiterProfileUpdate(reqName, reqPhone);
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Unable to save waiter details.');
    } finally {
      setSavingProfile(false);
    }
  };

  // Cart / Tray state
  const [cart, setCart] = useState<OrderLineItem[]>([]);
  const [spiceLevel, setSpiceLevel] = useState<'Normal' | 'Medium' | 'Spicy'>('Medium');
  const [tableNote, setTableNote] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [busyOrderId, setBusyOrderId] = useState<string | null>(null);
  const [orderSentSuccess, setOrderSentSuccess] = useState<{
    orderNumber: string;
    table: string;
    guests: number;
    total: number;
    isRound: boolean;
    printedLocally: boolean;
  } | null>(null);

  // Modals & sheets
  const [variantModalItem, setVariantModalItem] = useState<MenuItem | null>(null);
  const [trayExpanded, setTrayExpanded] = useState(false);
  const [waiterTableFilter, setWaiterTableFilter] = useState<
    'all' | 'occupied' | 'not_served' | 'ready_to_serve' | 'served' | 'free' | 'reserved'
  >('all');
  const [inspectedTableId, setInspectedTableId] = useState<string | null>(null);

  // True when offline OR cloud auth token is temporarily absent while using cached approved offline session
  const isLocalOfflineMode = !isOnline || !user || !user.emailVerified;

  const openPrinterModal = async () => {
    setPrinterModalOpen(true);
    const st = await checkRawBtAvailability();
    setRawbtStatus(st);
  };

  // Merge configured tables + ensure at least Tables 1..15 are selectable
  const selectableTables = useMemo(() => {
    const byNum = new Map<string, DiningTable>();
    for (const t of tables) {
      byNum.set(String(t.number), t);
    }
    const list: DiningTable[] = [];
    for (let i = 1; i <= 15; i++) {
      const num = String(i);
      const existing = byNum.get(num);
      if (existing) {
        list.push(existing);
        byNum.delete(num);
      } else {
        list.push({
          id: `table_${num}`,
          floorId: i <= 6 ? 'hall' : 'second_floor',
          floorName: i <= 6 ? 'Hall' : '2nd Floor',
          number: num,
          shape: 'square',
          seats: 4,
          status: 'free',
        });
      }
    }
    for (const extra of byNum.values()) {
      list.push(extra);
    }
    return list;
  }, [tables]);

  const activeTable = useMemo(
    () => selectableTables.find((t) => String(t.number) === String(selectedTableNumber)) || selectableTables[0],
    [selectableTables, selectedTableNumber],
  );

  const activeRunningOrder = useMemo(() => {
    if (!activeTable) return null;
    const matched = getTableActiveOrder(activeTable, orders);
    if (!matched || matched.paymentStatus === 'paid') return null;
    return matched;
  }, [orders, activeTable]);

  const availableTransferTargets = useMemo(
    () => getAvailableTransferTargets(selectableTables, orders, activeTable),
    [selectableTables, orders, activeTable],
  );

  const openTransferModal = () => {
    if (!activeRunningOrder || !activeTable) {
      pushToast('warning', 'Select an occupied table with an active order to transfer.');
      return;
    }
    setTransferTargetId(availableTransferTargets[0]?.id || '');
    setTransferNote('');
    setTransferModalOpen(true);
  };

  const handleConfirmTransferTable = async () => {
    if (transferringTable) return;
    const targetTable = selectableTables.find((t) => t.id === transferTargetId) || null;
    const check = validateTableTransfer({
      order: activeRunningOrder,
      sourceTable: activeTable,
      targetTable,
      orders,
    });
    if (!check.allowed || !activeRunningOrder || !activeTable || !targetTable) {
      pushToast('warning', check.reason || 'Choose a valid destination table.');
      return;
    }
    if (!isOnline || !user?.emailVerified) {
      pushToast(
        'warning',
        'Table transfer requires an active internet connection so both tables stay synchronized.',
      );
      return;
    }

    setTransferringTable(true);
    try {
      const orderDocId = resolveOrderDocId(activeRunningOrder);
      const nowIso = new Date().toISOString();
      await safeUpdateDoc('orders', orderDocId, {
        tableId: targetTable.id,
        tableLabel: targetTable.label || `Table ${targetTable.number}`,
        updatedBy: (user?.email || '').trim().toLowerCase() || waiterName,
        updatedAt: nowIso,
      });
      await safeUpdateDoc('tables', targetTable.id, {
        status: 'occupied',
        activeOrderId: orderDocId,
        guestCount: activeTable.guestCount || activeRunningOrder.guestCount || guestCount || 2,
        serverName: waiterName,
        occupiedSince: activeTable.occupiedSince || nowIso,
        updatedAt: nowIso,
      });
      await safeUpdateDoc('tables', activeTable.id, {
        status: 'free',
        activeOrderId: '',
        guestCount: 0,
        serverName: '',
        occupiedSince: '',
        updatedAt: nowIso,
      });

      const fromLabel = activeTable.label || `Table ${activeTable.number}`;
      const toLabel = targetTable.label || `Table ${targetTable.number}`;
      setSelectedTableNumber(String(targetTable.number));
      setTransferModalOpen(false);
      setTransferTargetId('');
      setTransferNote('');
      pushToast(
        'success',
        `Order #${activeRunningOrder.orderNumber} transferred from ${fromLabel} to ${toLabel}.`,
      );
    } catch (err) {
      recordOpsError('waiter_table_transfer', err);
      pushToast('error', err instanceof Error ? err.message : 'Unable to transfer table.');
    } finally {
      setTransferringTable(false);
    }
  };

  // Active dine-in table orders ONLY (Waiter app has zero completed history or accounting)
  const activeDineInOrders = useMemo(
    () =>
      orders.filter(
        (o) =>
          (o.channel === 'waiter_app' || o.orderType === 'dine_in') &&
          o.status !== 'completed' &&
          o.status !== 'cancelled' &&
          !o.bumpedIncomplete,
      ),
    [orders],
  );

  const printedOrderIds = useMemo(() => {
    const set = new Set<string>();
    for (const pj of printJobs) {
      if (pj.orderId) set.add(pj.orderId);
    }
    return set;
  }, [printJobs]);

  const resolvedWaiterTables = useMemo(
    () => selectableTables.map((tb) => resolveTableState(tb, orders)),
    [selectableTables, orders],
  );

  const waiterTableSummary = useMemo(
    () => summarizeTableServingCounts(resolvedWaiterTables),
    [resolvedWaiterTables],
  );

  const occupiedCount = waiterTableSummary.occupied;
  const reservedCount = waiterTableSummary.reserved;

  const filteredWaiterTables = useMemo(() => {
    if (waiterTableFilter === 'all') return resolvedWaiterTables;
    return resolvedWaiterTables.filter((st) => {
      if (waiterTableFilter === 'occupied') return st.visualStatus === 'occupied';
      if (waiterTableFilter === 'free') return st.visualStatus === 'free';
      if (waiterTableFilter === 'reserved') return st.visualStatus === 'reserved';
      return resolveTableServingStatus(st) === waiterTableFilter;
    });
  }, [resolvedWaiterTables, waiterTableFilter]);

  const inspectedTableState = useMemo<ResolvedTableState | null>(
    () =>
      inspectedTableId
        ? resolvedWaiterTables.find((st) => st.table.id === inspectedTableId) || null
        : null,
    [inspectedTableId, resolvedWaiterTables],
  );

  const visibleItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return menuItems.filter((item) => {
      if (item.available === false) return false;
      const cls = resolveMenuClassification(item);
      if (selectedDept === 'Karahi') {
        if (cls.primaryCategory !== 'Pakistani Food' || cls.subcategory !== 'Karahi') return false;
      } else if (selectedDept !== 'All' && cls.primaryCategory !== selectedDept) {
        return false;
      }
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        (item.urduName || '').toLowerCase().includes(q) ||
        (item.categoryName || '').toLowerCase().includes(q) ||
        cls.primaryCategory.toLowerCase().includes(q) ||
        (cls.subcategory || '').toLowerCase().includes(q)
      );
    });
  }, [menuItems, selectedDept, searchQuery]);

  const cartTotalPkr = useMemo(
    () => cart.reduce((sum, item) => sum + item.lineTotalPkr, 0),
    [cart],
  );

  const totalLines = useMemo(
    () => cart.reduce((sum, item) => sum + item.quantity, 0),
    [cart],
  );

  const handleSelectTable = (table: DiningTable) => {
    setSelectedTableNumber(String(table.number));
    if (table.guestCount && table.guestCount > 0) {
      setGuestCount(table.guestCount);
    }
    setOrderSentSuccess(null);
  };

  const handleAddItem = (item: MenuItem, variant?: MenuModifierOption) => {
    const unitPrice = variant ? resolveVariantPricePkr(item.pricePkr, variant) : item.pricePkr;
    const variantSuffix = variant ? ` (${variant.name})` : '';
    const lineId = `${item.id}_${variant ? variant.name : 'std'}`;
    const dept = resolveFoodDepartment(item);

    setCart((prev) => {
      const existing = prev.find((li) => li.lineId === lineId);
      if (existing) {
        return prev.map((li) =>
          li.lineId === lineId
            ? {
                ...li,
                quantity: li.quantity + 1,
                lineTotalPkr: (li.quantity + 1) * li.unitPricePkr,
              }
            : li,
        );
      }
      return [
        ...prev,
        {
          lineId,
          itemId: item.id,
          name: `${item.name}${variantSuffix}`,
          unitPricePkr: unitPrice,
          quantity: 1,
          department: dept,
          lineTotalPkr: unitPrice,
          addedAt: new Date().toISOString(),
        },
      ];
    });

    setVariantModalItem(null);
  };

  const updateQuantity = (lineId: string, delta: number) => {
    setCart((prev) =>
      prev
        .map((li) => {
          if (li.lineId !== lineId) return li;
          const nextQty = li.quantity + delta;
          if (nextQty <= 0) return null;
          return {
            ...li,
            quantity: nextQty,
            lineTotalPkr: nextQty * li.unitPricePkr,
          };
        })
        .filter((li): li is OrderLineItem => li !== null),
    );
  };

  const handleDirectPrintOrder = async (
    order: OrderRecord,
    explicitReprint = false,
    jobType: 'kitchen_ticket' | 'customer_receipt' = 'kitchen_ticket',
  ) => {
    setBusyOrderId(order.id);
    try {
      const actor = (user?.email || '').trim().toLowerCase() || waiterName || 'waiter';
      const isBill = jobType === 'customer_receipt';
      const res = await dispatchRawBtPrint({
        order,
        settings,
        jobType,
        paperWidth,
        requestedByRole: 'waiter',
        requestedByUserId: user?.uid,
        requestedByEmail: actor,
        requestedByName: waiterName.trim() || 'Waiter',
        deviceId: getOrCreateDeviceId(),
        explicitReprint,
      });

      if (res.duplicateBlocked) {
        pushToast(
          'info',
          `${isBill ? 'Table bill' : 'Kitchen ticket'} already printed for #${order.orderNumber} (rev ${res.job.orderRevision || 1}). Tap Reprint to print again.`,
        );
        return;
      }

      void safeSetDoc('printJobs', res.job.id, res.job as unknown as Record<string, unknown>);
      void patchSyncHistoryEntry(order.id, {
        printStatus: res.ok ? 'printed_locally' : 'print_failed',
        failureReason: res.ok ? undefined : res.message,
      });

      if (res.ok) {
        pushToast(
          'success',
          isLocalOfflineMode
            ? `${isBill ? 'Table Bill' : 'Kitchen Ticket'} ${res.honestStatus === 'sent_to_rawbt' ? 'sent to RawBT' : 'printed'} offline (#${order.orderNumber}) — saved locally & queued for sync.`
            : `${isBill ? 'Table Bill' : 'Kitchen Ticket'} ${res.honestStatus === 'sent_to_rawbt' ? 'sent to RawBT' : 'printed'} (#${order.orderNumber}).`,
        );
      } else {
        pushToast('error', res.message || `${isBill ? 'Bill' : 'Kitchen'} print failed.`);
      }
    } catch (err) {
      void patchSyncHistoryEntry(order.id, {
        printStatus: 'print_failed',
        failureReason: err instanceof Error ? err.message : 'Print failed',
      });
      pushToast('error', err instanceof Error ? err.message : 'Print failed.');
    } finally {
      setBusyOrderId(null);
    }
  };

  const handleSendOrderToAdmin = async () => {
    if (cart.length === 0) {
      pushToast('warning', 'Please add at least one item before sending order.');
      return;
    }
    if (isSubmitting) return;

    setIsSubmitting(true);
    try {
      const nowIso = new Date().toISOString();
      const targetTable: DiningTable = activeTable || {
        id: `table_${selectedTableNumber}`,
        number: selectedTableNumber,
        floorId: 'hall',
        floorName: 'Hall',
        shape: 'square',
        seats: Math.max(4, guestCount),
        status: 'occupied',
      };

      const tableLabel = `Table ${targetTable.number}`;
      const cleanWaiter = waiterName.trim() || 'Waiter';
      const safeSeats = Math.min(40, Math.max(1, targetTable.seats || guestCount || 4));
      const nextStatus: OrderRecord['status'] = isLocalOfflineMode ? 'preparing' : 'pending';

      const occupyTableImmediately = async (orderId: string): Promise<boolean> => {
        const occupiedTableDoc: DiningTable = {
          id: targetTable.id,
          floorId: targetTable.floorId || 'hall',
          floorName: targetTable.floorName || 'Hall',
          number: String(targetTable.number),
          shape: targetTable.shape || 'square',
          seats: safeSeats,
          status: 'occupied',
          activeOrderId: orderId,
          guestCount,
          serverName: cleanWaiter,
        };

        await safeSetDoc('tables', targetTable.id, {
          ...(occupiedTableDoc as unknown as Record<string, unknown>),
          updatedAt: nowIso,
        });
        return true;
      };

      const verifiedActorEmail = (user?.email || '').trim().toLowerCase();

      if (activeRunningOrder) {
        const roundItems: OrderLineItem[] = cart.map((c, idx) => ({
          ...c,
          lineId: `${c.lineId}_r${Date.now()}_${idx}`,
          isAddOn: true,
          addedAt: nowIso,
          source: 'waiter',
        }));
        const addOnId = `addon_${Date.now()}`;
        const buildRoundPatch = (base: OrderRecord) => {
          const nextRevision = (base.orderRevision || 1) + 1;
          const updatedItems = [...(base.items || []), ...roundItems];
          const newSubtotal = updatedItems.reduce((s, i) => s + i.lineTotalPkr, 0);
          const newTotal = Math.max(
            0,
            newSubtotal -
              (base.discountPkr || 0) +
              (base.taxPkr || 0) +
              (base.extraChargesPkr || 0),
          );
          const paySummary = computeOrderPaymentSummary({
            ...base,
            totalPkr: newTotal,
          });
          const roundNote = tableNote.trim()
            ? `${base.notes ? `${base.notes} | ` : ''}[Round · Spice: ${spiceLevel}] ${tableNote.trim()}`
            : base.notes || `[Spice: ${spiceLevel}]`;
          return {
            nextRevision,
            updatedItems,
            newSubtotal,
            newTotal,
            paySummary,
            roundNote,
            preservedStatus: base.status,
          };
        };

        const localCalc = buildRoundPatch(activeRunningOrder);
        const finalOrderDoc: OrderRecord = {
          ...activeRunningOrder,
          items: localCalc.updatedItems,
          lastAddOnId: addOnId,
          lastAddOnItems: roundItems,
          lastAddOnAt: nowIso,
          subtotalPkr: localCalc.newSubtotal,
          totalPkr: localCalc.newTotal,
          paidPkr: localCalc.paySummary.totalValidPaidPkr,
          remainingBalancePkr: localCalc.paySummary.remainingBalancePkr,
          paymentStatus: localCalc.paySummary.legacyPaymentStatus,
          paymentStateNormalized: localCalc.paySummary.paymentStatusNormalized,
          guestCount,
          serverName: cleanWaiter,
          tableId: targetTable.id,
          tableLabel,
          notes: localCalc.roundNote,
          channel: activeRunningOrder.channel || 'waiter_app',
          orderSource: activeRunningOrder.orderSource || 'WAITER_ORDER',
          operationalMode: 'LOCAL_HUMAN',
          status: localCalc.preservedStatus,
          orderRevision: localCalc.nextRevision,
          offlinePriceSnapshot: isLocalOfflineMode,
          updatedBy: verifiedActorEmail || cleanWaiter,
          updatedAt: nowIso,
        };

        // 0ms instant confirmation, UI reset, and KOT print
        setCart([]);
        setTableNote('');
        setTrayExpanded(false);
        setOrderSentSuccess({
          orderNumber: finalOrderDoc.orderNumber,
          table: tableLabel,
          guests: guestCount,
          total: finalOrderDoc.totalPkr,
          isRound: true,
          printedLocally: isLocalOfflineMode,
        });
        void handleDirectPrintOrder(finalOrderDoc, false, 'kitchen_ticket');

        void Promise.allSettled([
          recordSyncHistoryEntry({
            eventId: activeRunningOrder.id,
            localRecordId: activeRunningOrder.id,
            serverRecordId: activeRunningOrder.id,
            orderNumber: activeRunningOrder.orderNumber,
            portal: 'waiter',
            operationType: 'table_add_items',
            source: 'waiter',
            tableLabel,
            deviceId: getOrCreateDeviceId(),
            syncStatus: isLocalOfflineMode ? 'waiting_for_internet' : 'syncing',
            printStatus: 'not_printed',
            bumpSyncStatus: 'none',
            retryCount: 0,
            createdAt: nowIso,
          }),
          occupyTableImmediately(activeRunningOrder.id),
          safeSetDoc(
            'orders',
            activeRunningOrder.id,
            finalOrderDoc as unknown as Record<string, unknown>,
            {awaitCloud: false},
          ).then(() => {
            if (!isLocalOfflineMode) {
              void patchSyncHistoryEntry(activeRunningOrder.id, {
                serverRecordId: activeRunningOrder.id,
                syncStatus: 'synced_to_admin',
              });
            }
          }),
          verifiedActorEmail
            ? safeSetDoc(`orders/${activeRunningOrder.id}/events`, `evt_${Date.now()}`, {
                action: isLocalOfflineMode ? 'waiter_items_added_offline' : 'waiter_items_added',
                note: `Waiter ${cleanWaiter} added ${roundItems.length} round item(s) for ${guestCount} guests at ${tableLabel} (kept ${finalOrderDoc.status})`,
                actorEmail: verifiedActorEmail,
                createdAt: nowIso,
              })
            : Promise.resolve(),
        ]);
      } else {
        const orderId = generateIdempotentOrderId('wtr');
        const orderNumber = `DS-${Date.now().toString().slice(-4)}-${orderId.slice(-3).toUpperCase()}`;

        const baseNewOrder: OrderRecord = {
          id: orderId,
          firestoreDocId: orderId,
          orderNumber,
          idempotencyKey: orderId,
          channel: 'waiter_app',
          orderSource: 'WAITER_ORDER',
          operationalMode: 'LOCAL_HUMAN',
          orderType: 'dine_in',
          status: nextStatus,
          operationalState: isLocalOfflineMode ? 'PREPARING' : 'NEW',
          paymentState: 'UNPAID',
          orderRevision: 1,
          tableId: targetTable.id,
          tableLabel,
          guestCount,
          serverName: cleanWaiter,
          items: cart,
          subtotalPkr: cartTotalPkr,
          discountPkr: 0,
          taxPkr: 0,
          deliveryFeePkr: 0,
          extraChargesPkr: 0,
          totalPkr: cartTotalPkr,
          paidPkr: 0,
          paymentMethod: 'Cash',
          paymentStatus: 'unpaid',
          notes: tableNote.trim() ? `[Spice: ${spiceLevel}] ${tableNote.trim()}` : `[Spice: ${spiceLevel}]`,
          preparationStartedAt: nowIso,
          preparationTargetMinutes: settings.prepTargetMinutes || 20,
          offlinePriceSnapshot: isLocalOfflineMode,
          createdByUid: user?.uid,
          createdByRole: 'waiter',
          createdDeviceId: getOrCreateDeviceId(),
          createdBy: verifiedActorEmail || cleanWaiter,
          updatedBy: verifiedActorEmail || cleanWaiter,
          createdAt: nowIso,
          updatedAt: nowIso,
        };

        // 0ms instant confirmation, UI reset, and KOT print
        setCart([]);
        setTableNote('');
        setTrayExpanded(false);
        setOrderSentSuccess({
          orderNumber,
          table: tableLabel,
          guests: guestCount,
          total: cartTotalPkr,
          isRound: false,
          printedLocally: isLocalOfflineMode,
        });
        void handleDirectPrintOrder(baseNewOrder, false, 'kitchen_ticket');

        void Promise.allSettled([
          recordSyncHistoryEntry({
            eventId: orderId,
            localRecordId: orderId,
            orderNumber,
            portal: 'waiter',
            operationType: 'table_open',
            source: 'waiter',
            tableLabel,
            deviceId: getOrCreateDeviceId(),
            syncStatus: isLocalOfflineMode || !isOnline ? 'waiting_for_internet' : 'syncing',
            printStatus: 'not_printed',
            bumpSyncStatus: 'none',
            retryCount: 0,
            createdAt: nowIso,
          }),
          occupyTableImmediately(orderId),
          safeSetDoc('orders', orderId, baseNewOrder as unknown as Record<string, unknown>, {
            awaitCloud: false,
          }).then(() => {
            if (!isLocalOfflineMode && isOnline) {
              void patchSyncHistoryEntry(orderId, {
                serverRecordId: orderId,
                orderNumber,
                syncStatus: 'synced_to_admin',
              });
            }
          }),
          verifiedActorEmail
            ? safeSetDoc(`orders/${orderId}/events`, `evt_${Date.now()}`, {
                action: isLocalOfflineMode ? 'waiter_order_created_offline' : 'waiter_order_created',
                note: `Order taken by ${cleanWaiter} for ${guestCount} guests at ${tableLabel}${isLocalOfflineMode ? ' (Offline)' : ''}`,
                actorEmail: verifiedActorEmail,
                createdAt: nowIso,
              })
            : Promise.resolve(),
        ]);
      }
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Failed to send order.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const getDeptIcon = (dept: string) => {
    switch (dept) {
      case 'Pakistani Food':
        return '🇵🇰';
      case 'Karahi':
        return '🍲';
      case 'BBQ':
        return '🔥';
      case 'Tandoor':
        return '🫓';
      case 'Bar Food':
        return '🥤';
      case 'Fast Food':
        return '🍔';
      default:
        return '🍽️';
    }
  };

  // ------------------------------------------------------------------
  // Standalone Waiter Access Gate: Google Sign-In + Admin Approval Only
  // Autonomous Waiter AI Action Executor (strictly respects canReleaseOccupiedTables)
  const waiterAiSubmitPendingRef = useRef(false);
  const [waiterAiSubmitTick, setWaiterAiSubmitTick] = useState(0);

  useEffect(() => {
    if (!waiterAiSubmitPendingRef.current) return;
    if (cart.length === 0) {
      waiterAiSubmitPendingRef.current = false;
      return;
    }
    waiterAiSubmitPendingRef.current = false;
    void handleSendOrderToAdmin();
  }, [waiterAiSubmitTick, cart.length]);

  const handleWaiterAiActions = async (
    actions: AgentActionPayload[],
  ): Promise<AgentActionResult[]> => {
    const results: AgentActionResult[] = [];
    for (const act of actions) {
      if (act.type === 'navigate') {
        const t = (act.target || '').toLowerCase();
        if (t === 'tables') {
          setActiveView('tables');
          results.push({type: act.type, ok: true, summary: 'Opened Tables'});
        } else if (t === 'orders') {
          setActiveView('orders');
          results.push({type: act.type, ok: true, summary: 'Opened Orders'});
        } else {
          setActiveView('menu');
          results.push({type: act.type, ok: true, summary: 'Opened Menu'});
        }
        continue;
      }

      if (act.type === 'search_menu' && act.query) {
        setSearchQuery(act.query);
        setActiveView('menu');
        results.push({type: act.type, ok: true, summary: `Searched "${act.query}"`});
        continue;
      }

      if (act.type === 'add_to_cart' && act.itemName) {
        const matched = findBestMenuItemMatch(act.itemName, menuItems);
        if (matched) {
          const qty = Math.max(1, act.quantity || 1);
          for (let i = 0; i < qty; i++) {
            handleAddItem(matched);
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
          const line = cart.find((l) => l.itemId === matched.id);
          if (line) {
            updateQuantity(line.lineId, -(act.quantity || line.quantity));
            results.push({type: act.type, ok: true, summary: `Removed ${matched.name}`});
          }
        }
        continue;
      }

      if (act.type === 'clear_cart') {
        setCart([]);
        results.push({type: act.type, ok: true, summary: 'Cleared tray'});
        continue;
      }

      if (act.type === 'set_order_details') {
        if (act.tableNumber) {
          const tbl = findBestTableMatch(act.tableNumber, tables);
          if (tbl) {
            handleSelectTable(tbl);
          } else {
            setSelectedTableNumber(String(act.tableNumber));
          }
        }
        if (act.guestCount) setGuestCount(act.guestCount);
        results.push({
          type: act.type,
          ok: true,
          summary: `Selected Table ${act.tableNumber || selectedTableNumber}`,
        });
        continue;
      }

      if (act.type === 'place_order') {
        waiterAiSubmitPendingRef.current = true;
        setWaiterAiSubmitTick((n) => n + 1);
        results.push({type: act.type, ok: true, summary: 'Sending table order & Kitchen KOT'});
        continue;
      }

      if (act.type === 'kitchen_print') {
        const matched = findBestOrderMatch(act.orderRef || selectedTableNumber, orders);
        if (matched) {
          await handleDirectPrintOrder(matched, true, 'kitchen_ticket');
          results.push({type: act.type, ok: true, summary: `Printed KOT for #${matched.orderNumber}`});
        } else if (cart.length > 0) {
          waiterAiSubmitPendingRef.current = true;
          setWaiterAiSubmitTick((n) => n + 1);
          results.push({type: act.type, ok: true, summary: 'Sending order & printing KOT'});
        } else {
          results.push({type: act.type, ok: false, summary: 'No active table order to print'});
        }
        continue;
      }

      if (act.type === 'mark_table_served') {
        const matched = findBestOrderMatch(act.orderRef || act.tableNumber || selectedTableNumber, orders);
        if (matched) {
          await markDineInOrderServed(matched);
          results.push({
            type: act.type,
            ok: true,
            summary: `Marked ${matched.tableLabel || `#${matched.orderNumber}`} served`,
          });
        } else {
          results.push({type: act.type, ok: false, summary: 'Active table order not found'});
        }
      }
    }
    return results;
  };

  // (Approved waiters stay unlocked offline via cached session)
  // ------------------------------------------------------------------
  const hasWaiterAccess = embedded || isApprovedWaiter || isAuthorizedAdmin;
  const fastWaiterOk =
    typeof window !== 'undefined' &&
    Boolean(user && readValidFastSessionMarker('waiter', user.uid));

  useEffect(() => {
    if (embedded || !authReady) return;
    if (hasWaiterAccess && user?.email) {
      saveFastSessionMarker({
        uid: user.uid,
        email: user.email,
        role: isAuthorizedAdmin ? 'owner' : 'waiter',
        portal: 'waiter',
      });
    } else if (!hasWaiterAccess) {
      clearFastSessionMarker('waiter');
    }
  }, [embedded, authReady, hasWaiterAccess, user?.uid, user?.email, isAuthorizedAdmin]);

  if (!embedded && !hasWaiterAccess) {
    // 1. Instant skeleton shell for returning approved Waiters
    if (!authReady && fastWaiterOk) {
      return (
        <div className="min-h-screen bg-[var(--ds-bg)] p-4 space-y-4">
          <Skeleton className="h-14 w-full rounded-xl" />
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            <Skeleton className="h-24 w-full rounded-xl" />
            <Skeleton className="h-24 w-full rounded-xl" />
            <Skeleton className="h-24 w-full rounded-xl" />
          </div>
        </div>
      );
    }
    if (!authReady) {
      return <StaffLoadingScreen label="Checking Waiter access..." />;
    }

    // 2. Signed in with Google — check Pending vs Suspended vs Loading
    if (user && user.emailVerified) {
      if (!waiterProfileLoaded) {
        return <StaffLoadingScreen label="Verifying Waiter approval..." />;
      }

      const isSuspended = waiterProfile?.status === 'suspended';

      return (
        <div className="min-h-screen bg-[var(--ds-surface)] text-slate-100 flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-3xl bg-[var(--ds-surface)] border border-slate-800 shadow-2xl p-5 sm:p-6 space-y-5">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                {user.photoURL ? (
                  <img
                    src={user.photoURL}
                    alt={user.displayName || 'Waiter'}
                    referrerPolicy="no-referrer"
                    className="w-12 h-12 rounded-2xl object-cover border border-[var(--ds-accent)]/40 shrink-0"
                  />
                ) : (
                  <div className="w-12 h-12 rounded-2xl bg-[var(--ds-accent-soft)] border border-[var(--ds-accent)]/40 text-[var(--ds-accent-text)] flex items-center justify-center font-extrabold text-lg shrink-0">
                    {(user.displayName || user.email || 'W')[0].toUpperCase()}
                  </div>
                )}
                <div className="min-w-0">
                  <div className="text-sm font-extrabold text-white truncate">
                    {waiterProfile?.name || user.displayName || 'Waiter Account'}
                  </div>
                  <div className="text-xs text-slate-400 truncate">{user.email}</div>
                </div>
              </div>
              <span
                className={`px-2.5 py-1 rounded-xl text-[11px] font-extrabold border shrink-0 flex items-center gap-1 ${
                  isSuspended
                    ? 'bg-rose-500/15 text-rose-300 border-rose-500/40'
                    : 'bg-amber-500/15 text-amber-300 border-amber-400/40'
                }`}
              >
                {isSuspended ? <ShieldAlert className="w-3.5 h-3.5" /> : <Clock className="w-3.5 h-3.5" />}
                <span>{isSuspended ? 'Suspended' : 'Pending'}</span>
              </span>
            </div>

            {isSuspended ? (
              <div className="rounded-2xl bg-rose-500/10 border border-rose-500/35 p-4 space-y-2">
                <div className="text-sm font-extrabold text-rose-200">Waiter Access Suspended</div>
                <p className="text-xs text-rose-100/85 leading-relaxed">
                  Your waiter account has been suspended by Dera Shanwari Admin. Contact the restaurant
                  manager to restore access.
                </p>
              </div>
            ) : (
              <>
                <div className="rounded-2xl bg-amber-500/10 border border-amber-400/35 p-4 space-y-2">
                  <div className="flex items-center gap-2 text-sm font-extrabold text-amber-200">
                    <span className="w-2.5 h-2.5 rounded-full bg-amber-400 animate-pulse shrink-0" />
                    <span>Approval Request Sent to Admin</span>
                  </div>
                  <p className="text-xs text-slate-300 leading-relaxed">
                    Your access request is now live in the Admin Portal under{' '}
                    <strong className="text-white">Waiter Staff</strong>. Only Admin-approved waiters can
                    enter this terminal. This screen will unlock automatically as soon as Admin approves you.
                  </p>
                </div>

                <form onSubmit={(e) => void handleSaveWaiterDetails(e)} className="space-y-3">
                  <div className="text-xs font-bold text-slate-300">
                    Optional: Add your Name &amp; Phone so Admin can recognize you fast
                  </div>
                  <div className="relative">
                    <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={reqName}
                      onChange={(e) => setReqName(e.target.value)}
                      placeholder="Full Name (e.g. Ali Hassan)"
                      className="w-full h-11 pl-10 pr-3 rounded-xl bg-slate-900 border border-slate-700 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-[var(--ds-accent)]"
                    />
                  </div>
                  <div className="relative">
                    <Phone className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="tel"
                      value={reqPhone}
                      onChange={(e) => setReqPhone(e.target.value)}
                      placeholder="Phone Number (e.g. 0300-1234567)"
                      className="w-full h-11 pl-10 pr-3 rounded-xl bg-slate-900 border border-slate-700 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-[var(--ds-accent)]"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={savingProfile || !isOnline}
                    className="w-full h-11 rounded-xl bg-[var(--ds-accent)] hover:opacity-90 text-[var(--ds-accent-ink)] font-extrabold text-sm flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                  >
                    {savingProfile ? (
                      <RefreshCw className="w-4 h-4 animate-spin" />
                    ) : (
                      <CheckCircle2 className="w-4 h-4" />
                    )}
                    <span>{savingProfile ? 'Saving...' : 'Save Waiter Details'}</span>
                  </button>
                </form>
              </>
            )}

            {authError && (
              <div className="rounded-2xl bg-rose-500/12 border border-rose-500/40 p-3 text-xs text-rose-100">
                {authError}
              </div>
            )}

            <button
              type="button"
              onClick={() => void logout()}
              className="w-full h-11 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 font-bold text-xs flex items-center justify-center gap-2 cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
              <span>Sign Out / Switch Google Account</span>
            </button>
          </div>
        </div>
      );
    }

    // 3. Not Signed In — Unified Enterprise Sign-In Shell + Explore Demo
    const waiterExtraAlerts = (
      <div className="space-y-2.5">
        {!isOnline && (
          <div className="rounded-lg bg-amber-50 dark:bg-amber-950/35 border border-amber-200 dark:border-amber-500/40 p-3 text-xs text-amber-900 dark:text-amber-100 flex items-center gap-2">
            <WifiOff className="w-4 h-4 text-amber-600 dark:text-amber-300 shrink-0" />
            <span>Connect to internet once to sign in and receive Admin approval.</span>
          </div>
        )}

        {authError && (
          <div className="rounded-lg bg-red-50 dark:bg-red-950/35 border border-red-200 dark:border-red-500/40 p-3.5 text-xs text-red-800 dark:text-red-100 space-y-2.5">
            <div className="flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-red-600 dark:text-red-300 shrink-0 mt-0.5" />
              <div className="min-w-0 flex-1 leading-relaxed break-words">
                <div className="font-semibold text-red-900 dark:text-red-200 mb-0.5">
                  Sign-In Attention Required
                </div>
                <div>{authError}</div>
              </div>
            </div>
            {currentHostname && (
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void handleCopyHost()}
                  className="h-8 px-3 rounded-lg bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-white font-semibold flex items-center gap-1.5 cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5 text-[var(--ds-accent-text)]" />
                  <span>{domainCopied ? 'Copied!' : `Copy "${currentHostname}"`}</span>
                </button>
                <a
                  href={firebaseAuthSettingsUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="h-8 px-3 rounded-lg bg-red-600 text-white font-semibold flex items-center gap-1.5"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>Firebase Authorized Domains</span>
                </a>
              </div>
            )}
          </div>
        )}
      </div>
    );

    const waiterSecondaryActions =
      !isInstalled && (isInstallable || isIOS) ? (
        <StaffActionButton
          variant="secondary"
          size="sm"
          fullWidth
          onClick={() => {
            if (isInstallable) {
              void install();
            } else {
              setShowIOSInstall(true);
            }
          }}
        >
          <Download className="w-3.5 h-3.5" />
          <span>Install Waiter App on Phone</span>
        </StaffActionButton>
      ) : undefined;

    return (
      <StaffLoginShell
        portal="waiter"
        title="Dera Shanwari Waiter"
        logoSrc="./branding/waiter/waiter-logo.svg"
        logoFallbackSrc="./branding/waiter/waiter-icon-192.png"
        signInLabel={isSigningIn ? 'Signing in...' : 'Sign in with Google'}
        signInDisabled={!isOnline}
        signInLoading={isSigningIn}
        onSignIn={() => void handleWaiterSignIn()}
        onRedirectSignIn={() => void signInWithGoogleRedirect()}
        onExploreDemo={onExploreDemo}
        demoLabel="Try demo"
        onBackToCustomer={onBackToCustomer || onOpenCustomerMenu}
        extraAlerts={waiterExtraAlerts}
      />
    );
  }

  return (
    <div
      className={`staff-portal-root w-full max-w-full min-w-0 overflow-x-clip flex flex-col font-sans text-[var(--ds-text)] ${
        embedded ? 'pb-28' : 'min-h-screen ds-glass-canvas pb-28'
      }`}
    >
      {/* Standalone Compact Top Bar (Hidden when embedded inside AdminLayout to avoid double sticky headers) */}
      {!embedded && (
        <header className="sticky top-0 z-30 w-full ds-glass-header border-b px-3 sm:px-5 h-14 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <PortalExitButton onClick={onBackToCustomer || onOpenCustomerMenu} compact />
            <img
              src="./branding/waiter/waiter-logo.svg"
              alt="Dera Waiter"
              onError={(e) => {
                const target = e.currentTarget;
                if (!target.dataset.fallbackUsed) {
                  target.dataset.fallbackUsed = '1';
                  target.src = './branding/waiter/waiter-icon-192.png';
                }
              }}
              className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl object-cover border border-[var(--ds-border)] bg-[var(--ds-surface)] shrink-0"
            />
            <div className="min-w-0">
              <div className="font-bold text-sm text-[var(--ds-text)] truncate leading-tight">
                {settings.name || 'Dera Shanwari'}
              </div>
              <div className="text-[11px] text-[var(--ds-accent-text)] font-semibold truncate leading-tight">
                {waiterName} · T{selectedTableNumber} ({guestCount}g)
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
            <button
              type="button"
              data-testid="waiter-bell-sound-btn"
              onClick={() => setSoundPickerOpen(true)}
              className="w-8 h-8 sm:w-9 sm:h-9 rounded-lg bg-[var(--ds-surface-elevated)] border border-[var(--ds-border)] text-[var(--ds-accent-text)] hover:border-[var(--ds-accent)] flex items-center justify-center shrink-0 cursor-pointer"
              title="Custom Order Notification Sound (10 Bells)"
              aria-label="Notification sound settings"
            >
              <Bell className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            </button>
            <ThemeToggleButton
              defaultMode="dark"
              className="inline-flex items-center justify-center w-8 h-8 sm:w-9 sm:h-9 rounded-lg border border-[var(--ds-border)] bg-[var(--ds-surface-elevated)] text-[var(--ds-text)] hover:border-[var(--ds-accent)] cursor-pointer shrink-0 transition-colors"
            />
            {!isInstalled && (isInstallable || isIOS) && (
              <button
                type="button"
                onClick={() => {
                  if (isInstallable) {
                    void install();
                  } else {
                    setShowIOSInstall(true);
                  }
                }}
                className="hidden sm:flex h-8 sm:h-9 px-2.5 rounded-lg bg-[var(--ds-accent-soft)] border border-[var(--ds-accent)]/40 text-[var(--ds-accent-text)] text-[11px] font-semibold items-center gap-1 cursor-pointer shrink-0"
                title="Install Waiter App for instant offline launch"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Install</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => void openPrinterModal()}
              className="hidden min-[400px]:flex h-8 sm:h-9 px-2 sm:px-2.5 rounded-lg bg-[var(--ds-surface-elevated)] border border-[var(--ds-border)] text-[var(--ds-text)] hover:border-[var(--ds-accent)] text-[11px] font-semibold items-center gap-1 cursor-pointer shrink-0"
              title="RawBT Printer Settings & Test Print"
              aria-label="Printer settings"
            >
              <Settings2 className="w-3.5 h-3.5 text-[var(--ds-accent-text)]" />
              <span className="hidden sm:inline">{paperWidth}</span>
            </button>
            <button
              type="button"
              data-testid="waiter-sync-history-btn"
              onClick={() => setSyncHistoryOpen(true)}
              className={`hidden sm:flex h-8 sm:h-9 px-2 sm:px-2.5 rounded-lg border items-center justify-center gap-1 shrink-0 text-[11px] font-semibold cursor-pointer ${waiterSyncBadge.cls}`}
              title={lastSyncError || `${waiterSyncBadge.label} — View Waiter Sync & Print History`}
              aria-label="Sync and print history"
            >
              {isSyncing ? (
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
              ) : isOnline ? (
                <History className="w-3.5 h-3.5" />
              ) : (
                <WifiOff className="w-3.5 h-3.5" />
              )}
              <span className="hidden md:inline">
                {pendingSyncCount + pendingBumpCount > 0
                  ? `${waiterSyncBadge.label}`
                  : 'Sync History'}
              </span>
            </button>
            {(onSwitchPortal || onBackToCustomer || onOpenCustomerMenu) && (
              <button
                type="button"
                data-testid="waiter-switch-app-btn"
                onClick={() => setPortalSwitcherOpen(true)}
                className="w-8 h-8 sm:w-9 sm:h-9 rounded-lg bg-[var(--ds-surface-elevated)] border border-[var(--ds-border)] text-[var(--ds-text)] hover:border-[var(--ds-accent)] flex items-center justify-center shrink-0 cursor-pointer"
                title="Customer Menu & Switch App"
                aria-label="Customer Menu & Switch App"
              >
                <LayoutGrid className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-[var(--ds-accent-text)]" />
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setConfirmDeleteAccount(false);
                setProfileModalOpen(true);
              }}
              className="h-8 sm:h-9 px-2 sm:px-2.5 rounded-lg bg-[var(--ds-surface-elevated)] border border-[var(--ds-border)] text-[var(--ds-text)] hover:border-[var(--ds-accent)] text-[11px] font-semibold flex items-center gap-1 shrink-0 cursor-pointer"
              title="Waiter Profile & Account"
              aria-label="Waiter Profile and Account"
            >
              <User className="w-3.5 h-3.5 text-[var(--ds-accent-text)]" />
              <span className="hidden sm:inline">Profile</span>
            </button>
            <button
              type="button"
              onClick={() => void logout()}
              className="hidden min-[360px]:flex w-8 h-8 sm:w-9 sm:h-9 rounded-lg bg-[var(--ds-surface-elevated)] border border-[var(--ds-border)] text-[var(--ds-text-muted)] hover:text-[var(--ds-danger)] items-center justify-center shrink-0 cursor-pointer"
              title="Sign Out"
              aria-label="Sign out"
            >
              <LogOut className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            </button>
          </div>
        </header>
      )}

      {/* Main Responsive Content */}
      <main
        className={`w-full max-w-7xl min-w-0 mx-auto space-y-3 ${
          embedded ? 'pt-0.5' : 'px-3 sm:px-5 pt-3 pb-24'
        }`}
      >
        {/* Top Mode Switcher: Menu, Tables, Orders, AI Chat */}
        <div
          className="w-full min-w-0 grid grid-cols-4 gap-1.5 p-1 rounded-2xl bg-[var(--ds-surface)] border border-[var(--ds-border)] shadow-xs"
          role="tablist"
          aria-label="Waiter workspace views"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeView === 'menu'}
            data-testid="waiter-tab-menu"
            onClick={() => setActiveView('menu')}
            className={`min-h-[44px] px-2 rounded-xl text-xs font-extrabold flex items-center justify-center gap-1.5 transition cursor-pointer whitespace-nowrap active:scale-[0.98] ${
              activeView === 'menu'
                ? 'bg-[var(--ds-accent)] text-[var(--ds-accent-ink)] shadow-xs'
                : 'text-[var(--ds-text)] hover:bg-[var(--ds-surface-2)]'
            }`}
          >
            <UtensilsCrossed className="w-4 h-4 shrink-0" />
            <span>Menu</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeView === 'tables'}
            data-testid="waiter-tab-tables"
            onClick={() => setActiveView('tables')}
            className={`min-h-[44px] px-2 rounded-xl text-xs font-extrabold flex items-center justify-center gap-1.5 transition cursor-pointer whitespace-nowrap active:scale-[0.98] ${
              activeView === 'tables'
                ? 'bg-[var(--ds-accent)] text-[var(--ds-accent-ink)] shadow-xs'
                : 'text-[var(--ds-text)] hover:bg-[var(--ds-surface-2)]'
            }`}
          >
            <LayoutGrid className="w-4 h-4 shrink-0" />
            <span className="truncate">
              Tables ({occupiedCount}/{selectableTables.length})
            </span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeView === 'orders'}
            data-testid="waiter-tab-orders"
            onClick={() => setActiveView('orders')}
            className={`min-h-[44px] px-2 rounded-xl text-xs font-extrabold flex items-center justify-center gap-1.5 transition cursor-pointer whitespace-nowrap active:scale-[0.98] ${
              activeView === 'orders'
                ? 'bg-[var(--ds-accent)] text-[var(--ds-accent-ink)] shadow-xs'
                : 'text-[var(--ds-text)] hover:bg-[var(--ds-surface-2)]'
            }`}
          >
            <ClipboardList className="w-4 h-4 shrink-0" />
            <span className="truncate">Orders ({activeDineInOrders.length})</span>
            {pendingSyncCount > 0 && (
              <span
                className={`px-1.5 py-0.5 rounded-md text-[10px] font-mono font-extrabold ${
                  activeView === 'orders'
                    ? 'bg-slate-950 text-amber-300'
                    : 'bg-amber-400 text-slate-950'
                }`}
              >
                {pendingSyncCount}
              </span>
            )}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeView === 'ai_chat'}
            data-testid="waiter-tab-ai-chat"
            onClick={() => setActiveView('ai_chat')}
            className={`min-h-[44px] px-2 rounded-xl text-xs font-extrabold flex items-center justify-center gap-1.5 transition cursor-pointer whitespace-nowrap active:scale-[0.98] ${
              activeView === 'ai_chat'
                ? 'bg-[var(--ds-accent)] text-[var(--ds-accent-ink)] shadow-xs'
                : 'text-[var(--ds-text)] hover:bg-[var(--ds-surface-2)]'
            }`}
          >
            <Sparkles className="w-4 h-4 shrink-0" />
            <span>AI Chat</span>
          </button>
        </div>

        {/* Offline / Auto-Sync Status Strip (Shown when offline, syncing, or records queued) */}
        {(!isOnline || pendingSyncCount > 0 || isSyncing) && (
          <div
            className={`w-full min-w-0 px-3 py-2.5 rounded-2xl border flex items-center justify-between gap-2 text-xs ${
              !isOnline
                ? 'bg-amber-50 dark:bg-amber-500/12 border-amber-400/50 text-amber-950 dark:text-amber-100'
                : 'bg-[var(--ds-accent-soft)] border-[var(--ds-accent)]/40 text-[var(--ds-text)]'
            }`}
          >
            <div className="flex items-center gap-2 min-w-0">
              {!isOnline ? (
                <CloudOff className="w-4 h-4 text-amber-300 shrink-0" />
              ) : isSyncing ? (
                <RefreshCw className="w-4 h-4 text-[var(--ds-accent-text)] animate-spin shrink-0" />
              ) : (
                <Cloud className="w-4 h-4 text-[var(--ds-accent-text)] shrink-0" />
              )}
              <div className="min-w-0 leading-snug">
                {!isOnline ? (
                  <span>
                    <strong className="text-amber-200">Offline Mode:</strong> Print kitchen tickets locally.{' '}
                    {pendingSyncCount > 0
                      ? `${pendingSyncCount} table order(s) pending sync to Counter.`
                      : 'All orders auto-sync to Counter when network returns.'}
                  </span>
                ) : !user || !user.emailVerified ? (
                  <span>
                    <strong className="text-[var(--ds-accent-text)]">{pendingSyncCount} offline record(s) ready</strong> — Sign in once to auto-upload to Counter.
                  </span>
                ) : (
                  <span>
                    <strong className="text-[var(--ds-accent-text)]">Syncing to Counter:</strong> {pendingSyncCount} queued record(s)...
                  </span>
                )}
              </div>
            </div>
            {isOnline && user && user.emailVerified && pendingSyncCount > 0 && (
              <button
                type="button"
                onClick={() => void flushSyncQueue()}
                className="h-8 px-3 rounded-xl bg-[var(--ds-accent)] text-[var(--ds-accent-ink)] text-[11px] font-extrabold shrink-0 cursor-pointer"
              >
                Retry Sync
              </button>
            )}
            {isOnline && (!user || !user.emailVerified) && (
              <button
                type="button"
                disabled={isSigningIn}
                onClick={() => void handleWaiterSignIn()}
                className="h-8 px-3 rounded-xl bg-[var(--ds-accent)] text-[var(--ds-accent-ink)] text-[11px] font-extrabold shrink-0 cursor-pointer disabled:opacity-60"
              >
                {isSigningIn ? 'Signing...' : 'Sign In'}
              </button>
            )}
          </div>
        )}

        {/* Visible Google Sign-In Error & Firebase Domain Fix Guide (Never fails silently!) */}
        {authError && (!user || !user.emailVerified) && (
          <div className="w-full min-w-0 p-3 rounded-2xl bg-rose-500/12 border border-rose-500/40 text-rose-100 space-y-2.5 text-xs">
            <div className="flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-rose-300 shrink-0 mt-0.5" />
              <div className="min-w-0 flex-1 leading-relaxed break-words">
                <div className="font-bold text-rose-200 mb-0.5">Sign-In Attention Required</div>
                <div>{authError}</div>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {currentHostname && (
                <button
                  type="button"
                  onClick={() => void handleCopyHost()}
                  className="h-9 px-3 rounded-xl bg-slate-900 border border-rose-400/40 text-white text-[11px] font-bold flex items-center gap-1.5 cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5 text-[var(--ds-accent-text)]" />
                  <span>{domainCopied ? 'Copied!' : `Copy ${currentHostname}`}</span>
                </button>
              )}
              <a
                href={firebaseAuthSettingsUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="h-9 px-3 rounded-xl bg-[var(--ds-accent)] text-[var(--ds-accent-ink)] text-[11px] font-extrabold flex items-center gap-1.5"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>Add Domain in Firebase</span>
              </a>
              <button
                type="button"
                onClick={() => void signInWithGoogleRedirect()}
                className="h-9 px-3 rounded-xl bg-amber-400/20 border border-amber-400/45 text-amber-200 text-[11px] font-bold cursor-pointer"
              >
                Try Redirect Login
              </button>
            </div>
          </div>
        )}

        {activeView === 'tables' ? (
          /* ===================== DEDICATED 3D TABLES SECTION ===================== */
          <div className="w-full min-w-0 space-y-3" data-testid="waiter-dedicated-tables-view">
            {/* Live Floor Summary KPIs: Guests, Served, Ready, Not Served, Free */}
            <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
              <div className="rounded-xl border border-[var(--ds-border)] bg-[var(--ds-surface)] px-2.5 py-2 text-center">
                <div className="text-base font-black tabular-nums text-rose-600 dark:text-rose-400">
                  {waiterTableSummary.occupied}
                </div>
                <div className="text-[10px] font-bold text-[var(--ds-text-muted)]">Occupied</div>
              </div>
              <div className="rounded-xl border border-[var(--ds-border)] bg-[var(--ds-surface)] px-2.5 py-2 text-center">
                <div className="text-base font-black tabular-nums text-[var(--ds-text)]">
                  {waiterTableSummary.seatedGuests}
                </div>
                <div className="text-[10px] font-bold text-[var(--ds-text-muted)]">Guests</div>
              </div>
              <div className="rounded-xl border border-emerald-500/35 bg-emerald-50/70 dark:bg-emerald-950/25 px-2.5 py-2 text-center">
                <div className="text-base font-black tabular-nums text-emerald-700 dark:text-emerald-300">
                  {waiterTableSummary.served}
                </div>
                <div className="text-[10px] font-bold text-emerald-800 dark:text-emerald-300">Served</div>
              </div>
              <div className="rounded-xl border border-amber-500/40 bg-amber-50/70 dark:bg-amber-950/25 px-2.5 py-2 text-center">
                <div className="text-base font-black tabular-nums text-amber-700 dark:text-amber-300">
                  {waiterTableSummary.readyToServe}
                </div>
                <div className="text-[10px] font-bold text-amber-800 dark:text-amber-300">Ready</div>
              </div>
              <div className="rounded-xl border border-rose-400/40 bg-rose-50/70 dark:bg-rose-950/25 px-2.5 py-2 text-center">
                <div className="text-base font-black tabular-nums text-rose-700 dark:text-rose-300">
                  {waiterTableSummary.notServed}
                </div>
                <div className="text-[10px] font-bold text-rose-800 dark:text-rose-300">Not Served</div>
              </div>
              <div className="rounded-xl border border-[var(--ds-border)] bg-[var(--ds-surface)] px-2.5 py-2 text-center">
                <div className="text-base font-black tabular-nums text-emerald-600 dark:text-emerald-400">
                  {waiterTableSummary.free}
                </div>
                <div className="text-[10px] font-bold text-[var(--ds-text-muted)]">Free</div>
              </div>
            </div>

            {/* Serving Status Filter Chips */}
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
              {([
                ['all', `All (${waiterTableSummary.total})`],
                ['occupied', `Occupied (${waiterTableSummary.occupied})`],
                ['not_served', `Not Served (${waiterTableSummary.notServed})`],
                ['ready_to_serve', `Ready to Serve (${waiterTableSummary.readyToServe})`],
                ['served', `Served (${waiterTableSummary.served})`],
                ['free', `Free (${waiterTableSummary.free})`],
                ['reserved', `Reserved (${waiterTableSummary.reserved})`],
              ] as const).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setWaiterTableFilter(key)}
                  className={`min-h-[32px] px-2.5 py-1 rounded-lg text-[11px] font-bold border transition cursor-pointer whitespace-nowrap shrink-0 ${
                    waiterTableFilter === key
                      ? 'bg-[var(--ds-primary)] text-[var(--ds-primary-text)] border-[var(--ds-primary)]'
                      : 'bg-[var(--ds-surface)] text-[var(--ds-text-muted)] border-[var(--ds-border)] hover:text-[var(--ds-text)]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {/* Full Interactive 3D Restaurant Floor View (Role-safe: no financials, no layout edit, no delete) */}
            <section className="rounded-2xl bg-[var(--ds-surface)]/95 border border-[var(--ds-border)] p-3 space-y-2.5 shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div>
                  <h2 className="text-sm font-extrabold text-[var(--ds-text)]">
                    Dining Room 3D View
                  </h2>
                  <p className="text-[11px] text-[var(--ds-text-muted)]">
                    Tap any table to see seated guests, food status, mark served, or open menu.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveView('menu')}
                  className="h-8 px-3 rounded-lg bg-[var(--ds-accent)] text-[var(--ds-accent-ink)] text-[11px] font-extrabold cursor-pointer whitespace-nowrap"
                >
                  ← Back to Menu
                </button>
              </div>

              <TableFloorPlan
                tables={filteredWaiterTables}
                floors={floors}
                selectedTableId={activeTable?.id || null}
                onSelectTable={(st) => setInspectedTableId(st.table.id)}
                defaultViewMode="grid"
                compact={false}
                canEditLayout={false}
                showFinancialTotal={false}
                showReservationDetails={false}
              />
            </section>
          </div>
        ) : activeView === 'orders' ? (
          /* ===================== ACTIVE TABLE ORDERS ONLY (NO COMPLETE/TABLE-FREE, NO HISTORY) ===================== */
          <div className="w-full min-w-0 space-y-4">
            <div className="rounded-2xl bg-amber-50 dark:bg-amber-500/15 border border-amber-300 dark:border-amber-500/35 px-3.5 py-2.5 text-xs text-amber-950 dark:text-amber-100">
              <strong className="text-amber-950 dark:text-white">Table Ordering Role:</strong> Waiters add items and
              print Kitchen Tickets. Only <strong className="text-amber-950 dark:text-white">Counter App</strong> can
              settle bills and free occupied tables.
            </div>

            <section className="space-y-2.5">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-extrabold text-[var(--ds-text)]">
                  Active Table Orders ({activeDineInOrders.length})
                </h2>
                <span className="text-[11px] text-[var(--ds-text-muted)]">Live sync with Counter &amp; Kitchen</span>
              </div>

              {activeDineInOrders.length === 0 ? (
                <div className="rounded-xl bg-[var(--ds-surface)] border border-[var(--ds-border)]">
                  <StaffEmptyState
                    icon={<UtensilsCrossed className="w-5 h-5" />}
                    title="No active table orders right now"
                    description="Start a new dine-in order from the Menu tab. Active orders sync automatically with Counter and Kitchen."
                    action={
                      <StaffActionButton
                        variant="primary"
                        onClick={() => setActiveView('menu')}
                      >
                        <Plus className="w-4 h-4" />
                        <span>Take Table Order</span>
                      </StaffActionButton>
                    }
                  />
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                  {activeDineInOrders.map((ord) => {
                    const isBusy = busyOrderId === ord.id;
                    const tableNum = (ord.tableLabel || '').replace(/^Table\s*/i, '').trim() || '1';
                    const isPrinted = printedOrderIds.has(ord.id) || (ord.kitchenPrintCount || 0) > 0;
                    const isReadyToServe =
                      (ord.status === 'preparing' || ord.status === 'ready') && !ord.isServed;

                    return (
                      <div
                        key={ord.id}
                        className={`min-w-0 rounded-xl p-4 space-y-3 border transition-colors ${
                          ord.status === 'ready' && !ord.isServed
                            ? 'bg-emerald-50/80 dark:bg-emerald-950/30 border-emerald-500/60'
                            : 'bg-[var(--ds-surface)] border-[var(--ds-border)]'
                        }`}
                      >
                        {isReadyToServe && (
                          <div className="rounded-lg bg-emerald-100/80 dark:bg-emerald-500/15 border border-emerald-500/40 px-3 py-2 flex items-center justify-between gap-2 text-xs font-semibold text-emerald-950 dark:text-emerald-200">
                            <span className="flex items-center gap-1.5">
                              <ChefHat className="w-4 h-4 text-emerald-700 dark:text-emerald-300 shrink-0" />
                              <span>
                                {ord.status === 'ready'
                                  ? 'Food ready — serve to table'
                                  : 'Preparing — mark served once delivered'}
                              </span>
                            </span>
                            <button
                              type="button"
                              onClick={() => void markDineInOrderServed(ord)}
                              className="min-h-[36px] px-3 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer transition-colors shrink-0"
                            >
                              Mark Served
                            </button>
                          </div>
                        )}
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex items-center gap-2.5 flex-wrap">
                              <span className="text-sm font-bold text-[var(--ds-text)] tracking-tight">
                                {ord.tableLabel || 'Dine-In'}
                              </span>
                              <StaffStatusIndicator
                                label={ord.isServed ? 'Served' : ord.status}
                                tone={ord.isServed ? 'success' : mapOrderStatusToTone(ord.status)}
                              />
                              <span className="text-[11px] text-[var(--ds-text-muted)] tabular-nums">
                                {[
                                  ord.guestCount ? `${ord.guestCount} guests` : null,
                                  ord.pendingSync ? 'Pending sync' : 'Synced',
                                ]
                                  .filter(Boolean)
                                  .join(' · ')}
                              </span>
                            </div>
                            <div className="text-[11px] text-[var(--ds-text-muted)] mt-0.5 font-mono">
                              #{ord.orderNumber} · {formatKarachiTime(ord.createdAt)}
                              {isPrinted ? ' · KOT Sent' : ''}
                            </div>
                          </div>
                          <div className="text-right shrink-0">
                            <div className="font-mono font-extrabold text-sm text-[var(--ds-accent-text)] tabular-nums">
                              {ord.items.reduce((s, li) => s + li.quantity, 0)} items
                            </div>
                            <div className="text-[10px] text-[var(--ds-text-muted)]">{ord.items.length} line(s)</div>
                          </div>
                        </div>

                        {/* Items summary (operational only — no financial ledger totals) */}
                        <div className="rounded-xl bg-slate-50 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-800/80 p-2.5 space-y-1 text-xs">
                          {ord.items.map((li, idx) => (
                            <div key={`${li.lineId}_${idx}`} className="flex items-center justify-between gap-2">
                              <span className="text-slate-800 dark:text-slate-200 truncate">
                                <strong className="text-[var(--ds-accent-text)]">{li.quantity}×</strong> {li.name}
                              </span>
                              <span className="text-[10px] text-slate-500 dark:text-slate-400 shrink-0 uppercase">
                                {li.isAddOn ? 'Add-on' : 'Kitchen'}
                              </span>
                            </div>
                          ))}
                        </div>

                        {/* Waiter Actions ONLY: Print KOT + Bump + Preview + Add Items */}
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleDirectPrintOrder(ord, isPrinted)}
                            className="h-10 px-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-white text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50"
                          >
                            <Printer className="w-3.5 h-3.5 text-[var(--ds-accent-text)] shrink-0" />
                            <span>{isPrinted ? 'Reprint KOT' : 'Print KOT'}</span>
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleBumpWaiterOrder(ord)}
                            className="h-10 px-2 rounded-xl bg-emerald-50 dark:bg-emerald-500/20 hover:bg-emerald-100 dark:hover:bg-emerald-500/30 border border-emerald-500/40 text-emerald-800 dark:text-emerald-200 text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                            <span>Bump</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setPreviewModal({order: ord, tab: 'kot'})}
                            className="h-10 px-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-sky-200 text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5 shrink-0" />
                            <span>Preview</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedTableNumber(tableNum);
                              if (ord.guestCount) setGuestCount(ord.guestCount);
                              setActiveView('menu');
                            }}
                            className="h-10 px-2 rounded-xl bg-[var(--ds-accent)] hover:bg-[var(--ds-accent)] text-white text-[11px] font-extrabold flex items-center justify-center gap-1 cursor-pointer"
                          >
                            <Plus className="w-3.5 h-3.5 shrink-0" />
                            <span>Add Items</span>
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </div>
        ) : (
          /* ===================== MENU & TABLE ORDERING VIEW ===================== */
          <>
            {/* Compact Table, Guests & Waiter Control Card (100% fits 320px+ screens) */}
            <section className="w-full min-w-0 rounded-2xl bg-[var(--ds-surface)]/95 border border-[var(--ds-border)] p-3 space-y-2.5 shadow-sm">
              {/* Row 1: Table Summary + Guest Counter + Waiter Badge */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="text-sm font-extrabold text-[var(--ds-text)] whitespace-nowrap">
                        Table {selectedTableNumber}
                      </span>
                      <span
                        className={`text-[10px] font-bold px-2 py-0.5 rounded-md border whitespace-nowrap ${
                          isTableCurrentlyOccupied(activeTable, orders)
                            ? 'bg-rose-50 dark:bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/40'
                            : 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/40'
                        }`}
                      >
                        {isTableCurrentlyOccupied(activeTable, orders) ? 'Occupied' : 'Free'}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setEditingWaiter((prev) => !prev)}
                      className="text-[11px] text-[var(--ds-text-muted)] hover:text-[var(--ds-accent-text)] flex items-center gap-1 mt-0.5 cursor-pointer"
                    >
                      <span className="truncate max-w-[140px]">{waiterName}</span>
                      <Edit3 className="w-3 h-3 shrink-0" />
                    </button>
                  </div>
                </div>

                {/* 1-6 + Custom Guest Count Quick Selector */}
                <div className="flex flex-wrap items-center gap-1.5 bg-slate-100 dark:bg-slate-900/95 border border-slate-300 dark:border-slate-700/80 rounded-xl px-2 py-1 shrink-0">
                  <Users className="w-3.5 h-3.5 text-[var(--ds-accent-text)] shrink-0" />
                  {[1, 2, 3, 4, 5, 6].map((n) => (
                    <button
                      key={n}
                      type="button"
                      onClick={() => {
                        setGuestCount(n);
                        setCustomGuestInput('');
                      }}
                      className={`w-7 h-7 rounded-lg text-xs font-extrabold cursor-pointer transition ${
                        guestCount === n && !customGuestInput
                          ? 'bg-[var(--ds-primary)] text-[var(--ds-primary-text)]'
                          : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white border border-slate-200 dark:border-transparent'
                      }`}
                    >
                      {n}
                    </button>
                  ))}
                  <input
                    type="number"
                    min={1}
                    max={40}
                    value={customGuestInput}
                    onChange={(e) => {
                      const val = e.target.value;
                      setCustomGuestInput(val);
                      const parsed = Math.max(1, Math.min(40, Math.round(Number(val) || 0)));
                      if (val) setGuestCount(parsed);
                    }}
                    placeholder="Custom"
                    aria-label="Custom guest count"
                    className="w-16 h-7 rounded-lg bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 px-1.5 text-[11px] font-bold text-slate-900 dark:text-white text-center placeholder:text-slate-400"
                  />
                </div>
              </div>

              {/* Optional inline Waiter Name editor */}
              {editingWaiter && (
                <div className="flex items-center gap-2 pt-0.5">
                  <input
                    type="text"
                    value={waiterName}
                    onChange={(e) => {
                      setWaiterName(e.target.value);
                      try {
                        localStorage.setItem('dera_waiter_name_v1', e.target.value);
                      } catch {
                        // ignore storage errors
                      }
                    }}
                    placeholder="Enter waiter name..."
                    className="flex-1 min-w-0 h-10 px-3 text-xs rounded-xl bg-white dark:bg-slate-900 border border-[var(--ds-border)] text-slate-900 dark:text-white placeholder-slate-400 focus:outline-none focus:border-[var(--ds-accent)]"
                  />
                  <button
                    type="button"
                    onClick={() => setEditingWaiter(false)}
                    className="h-10 px-3 rounded-xl bg-[var(--ds-primary)] text-[var(--ds-primary-text)] text-xs font-bold shrink-0 cursor-pointer"
                  >
                    Done
                  </button>
                </div>
              )}

              {/* Compact 1-Row Quick Table Strip — full 3D view lives in the dedicated Tables tab */}
              <div className="space-y-1.5" data-testid="waiter-quick-table-strip">
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="font-bold text-slate-700 dark:text-slate-200 truncate">
                    Quick Table Select ·{' '}
                    <span className="text-rose-600 dark:text-rose-400">{occupiedCount} Occupied</span>
                    {waiterTableSummary.seatedGuests > 0 ? (
                      <span className="text-[var(--ds-text-muted)]"> · {waiterTableSummary.seatedGuests}g</span>
                    ) : null}
                  </span>
                  <button
                    type="button"
                    data-testid="waiter-open-tables-btn"
                    onClick={() => setActiveView('tables')}
                    className="h-7 px-2.5 rounded-lg bg-[var(--ds-accent-soft)] border border-[var(--ds-accent)]/40 text-[var(--ds-accent-text)] font-extrabold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <LayoutGrid className="w-3 h-3" />
                    <span>All Tables →</span>
                  </button>
                </div>

                <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
                  {resolvedWaiterTables.map((st) => {
                    const isSelected = String(st.table.number) === String(selectedTableNumber);
                    const isBusy = st.visualStatus === 'occupied';
                    const isReserved = st.visualStatus === 'reserved';
                    const serving = resolveTableServingStatus(st);
                    const guests = st.activeOrder?.guestCount || st.table.guestCount || 0;
                    const servingMark =
                      serving === 'served'
                        ? '✓'
                        : serving === 'ready_to_serve'
                          ? '!'
                          : serving === 'not_served'
                            ? '…'
                            : '';

                    return (
                      <button
                        key={st.table.id}
                        type="button"
                        onClick={() => handleSelectTable(st.table)}
                        className={`h-9 px-2.5 rounded-xl border text-[11px] font-bold inline-flex items-center gap-1.5 shrink-0 cursor-pointer transition whitespace-nowrap ${
                          isSelected
                            ? 'bg-[var(--ds-primary)] text-[var(--ds-primary-text)] border-[var(--ds-primary)] shadow-xs'
                            : isBusy
                              ? serving === 'served'
                                ? 'bg-emerald-50 dark:bg-emerald-950/35 border-emerald-400/60 text-emerald-800 dark:text-emerald-200'
                                : serving === 'ready_to_serve'
                                  ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-500/60 text-amber-900 dark:text-amber-200'
                                  : 'bg-rose-50 dark:bg-rose-950/35 border-rose-400/55 text-rose-800 dark:text-rose-200'
                              : isReserved
                                ? 'bg-sky-50 dark:bg-sky-950/35 border-sky-400/50 text-sky-800 dark:text-sky-200'
                                : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-emerald-400'
                        }`}
                      >
                        <span
                          className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                            isSelected
                              ? 'bg-amber-300'
                              : isBusy
                                ? serving === 'served'
                                  ? 'bg-emerald-500'
                                  : serving === 'ready_to_serve'
                                    ? 'bg-amber-500'
                                    : 'bg-rose-500'
                                : isReserved
                                  ? 'bg-sky-500'
                                  : 'bg-emerald-500'
                          }`}
                        />
                        <span>T{st.table.number}</span>
                        {isBusy && (
                          <span className="text-[10px] font-mono opacity-90">
                            {guests || st.table.seats}g{servingMark ? ` ${servingMark}` : ''}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Active Running Tab Card with Instant Print, Read-Only Bill Preview & Mark Served */}
              {activeRunningOrder && (
                <div
                  className={`p-2.5 rounded-xl border space-y-2 text-xs ${
                    activeRunningOrder.status === 'ready' && !activeRunningOrder.isServed
                      ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-500/60'
                      : 'bg-rose-50 dark:bg-rose-500/12 border-rose-400/50 dark:border-rose-500/35'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-bold text-[var(--ds-text)] truncate">
                        Active Tab ·{' '}
                        <span className="font-mono text-[var(--ds-accent-text)]">{activeRunningOrder.orderNumber}</span>
                      </div>
                      <div className="text-[11px] text-slate-600 dark:text-slate-300 truncate">
                        {activeRunningOrder.items.length} items ·{' '}
                        <span
                          className={`uppercase font-bold ${
                            activeRunningOrder.status === 'ready'
                              ? 'text-emerald-700 dark:text-emerald-300'
                              : 'text-amber-700 dark:text-amber-300'
                          }`}
                        >
                          {activeRunningOrder.status}
                        </span>
                        {activeRunningOrder.isServed ? ' · Served ✓' : ''}
                        {activeRunningOrder.pendingSync ? ' · Offline Queue' : ''}
                      </div>
                    </div>
                    <div className="font-mono font-extrabold text-[var(--ds-accent-text)] text-xs shrink-0 uppercase">
                      {activeRunningOrder.items.reduce((s, li) => s + li.quantity, 0)} items
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      disabled={busyOrderId === activeRunningOrder.id}
                      onClick={() => void handleDirectPrintOrder(activeRunningOrder, true)}
                      className="h-9 px-3 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-100 text-[11px] font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <Printer className="w-3.5 h-3.5 text-[var(--ds-accent-text)] shrink-0" />
                      <span>Reprint KOT</span>
                    </button>
                    <button
                      type="button"
                      disabled={busyOrderId === activeRunningOrder.id}
                      onClick={() => void handleDirectPrintOrder(activeRunningOrder, true, 'customer_receipt')}
                      className="h-9 px-3 rounded-lg bg-slate-900 hover:bg-slate-800 border border-emerald-500/40 text-emerald-200 text-[11px] font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <Printer className="w-3.5 h-3.5 text-emerald-300 shrink-0" />
                      <span>Print Bill</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setPreviewModal({order: activeRunningOrder, tab: 'bill'})}
                      className="h-9 px-3 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-sky-200 text-[11px] font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Eye className="w-3.5 h-3.5 shrink-0" />
                      <span>View Bill</span>
                    </button>
                    <button
                      type="button"
                      disabled={transferringTable || !activeTable}
                      onClick={openTransferModal}
                      className="h-9 px-3 rounded-lg bg-slate-900 hover:bg-slate-800 border border-amber-500/45 text-amber-200 text-[11px] font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                      aria-label={`Transfer order ${activeRunningOrder.orderNumber} to another table`}
                    >
                      <ArrowRightLeft className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                      <span>Transfer Table</span>
                    </button>
                    {(activeRunningOrder.status === 'preparing' || activeRunningOrder.status === 'ready') &&
                      !activeRunningOrder.isServed && (
                        <button
                          type="button"
                          onClick={() => void markDineInOrderServed(activeRunningOrder)}
                          className="h-9 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-extrabold flex items-center justify-center gap-1 cursor-pointer"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                          <span>Mark Served</span>
                        </button>
                      )}
                    {canReleaseOccupiedTables && activeTable ? (
                      <button
                        type="button"
                        onClick={() => void handleReleaseOccupiedTable(activeTable)}
                        className="h-9 px-3 rounded-lg bg-rose-100 dark:bg-rose-500/20 hover:bg-rose-200 dark:hover:bg-rose-500/30 border border-rose-500/40 text-rose-800 dark:text-rose-200 text-[11px] font-bold flex items-center justify-center gap-1 ms-auto cursor-pointer"
                        title="Release occupied table"
                      >
                        <UtensilsCrossed className="w-3.5 h-3.5 shrink-0" />
                        <span>Release Table</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled
                        title="Only Counter/Admin can release occupied tables"
                        className="h-9 px-2.5 rounded-lg bg-slate-100 dark:bg-slate-900/70 border border-slate-300 dark:border-slate-700/80 text-slate-600 dark:text-slate-400 text-[11px] font-medium flex items-center gap-1 ms-auto cursor-not-allowed opacity-85"
                      >
                        <Lock className="w-3 h-3 shrink-0" />
                        <span>Only Counter/Admin can release</span>
                      </button>
                    )}
                  </div>
                </div>
              )}
            </section>

            {/* Order Sent & Auto-Print Confirmation Banner */}
            {orderSentSuccess && (
              <div className="w-full min-w-0 p-3 rounded-2xl bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-500/45 text-emerald-950 dark:text-emerald-100 flex items-start sm:items-center justify-between gap-2.5">
                <div className="flex items-start gap-2.5 min-w-0">
                  <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                  <div className="min-w-0">
                    <div className="font-bold text-xs sm:text-sm text-emerald-950 dark:text-white break-words">
                      {orderSentSuccess.isRound ? 'Round Added' : 'Order Saved'} ·{' '}
                      <span className="font-mono text-emerald-700 dark:text-emerald-300">{orderSentSuccess.orderNumber}</span>
                    </div>
                    <div className="text-[11px] text-emerald-800 dark:text-emerald-200 flex items-center gap-1 flex-wrap mt-0.5">
                      <span>
                        {orderSentSuccess.table} ({orderSentSuccess.guests} Guests) Occupied
                      </span>
                      <span>·</span>
                      <span className="inline-flex items-center gap-1 font-semibold text-emerald-950 dark:text-white">
                        <Printer className="w-3 h-3" />
                        {orderSentSuccess.printedLocally
                          ? 'Printed Offline (Auto-syncs to Admin)'
                          : 'Auto-Printing at Admin'}
                      </span>
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setOrderSentSuccess(null)}
                  className="p-1.5 rounded-lg bg-emerald-200/70 dark:bg-emerald-500/20 hover:bg-emerald-200 dark:hover:bg-emerald-500/30 text-emerald-900 dark:text-emerald-200 shrink-0 cursor-pointer"
                  aria-label="Dismiss"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}

            {/* 5 Primary Food Categories + Karahi Subcategory Filter Strip */}
            <div className="w-full min-w-0 flex items-center gap-2 overflow-x-auto no-scrollbar py-0.5">
              <button
                type="button"
                onClick={() => setSelectedDept('All')}
                className={`h-10 px-3.5 rounded-xl text-xs font-bold whitespace-nowrap flex items-center gap-1.5 transition cursor-pointer shrink-0 ${
                  selectedDept === 'All'
                    ? 'bg-[var(--ds-primary)] text-[var(--ds-primary-text)] shadow-sm font-extrabold'
                    : 'bg-[var(--ds-surface)] text-slate-700 dark:text-slate-300 border border-[var(--ds-border)] hover:border-slate-400 dark:hover:border-slate-600'
                }`}
              >
                <span>🍽️</span>
                <span>All Menu</span>
              </button>

              {MENU_PRIMARY_CATEGORIES.map((dept) => {
                const isSel = selectedDept === dept;
                return (
                  <button
                    key={dept}
                    type="button"
                    onClick={() => setSelectedDept(dept)}
                    className={`h-10 px-3.5 rounded-xl text-xs font-bold whitespace-nowrap flex items-center gap-1.5 transition cursor-pointer shrink-0 ${
                      isSel
                        ? 'bg-[var(--ds-primary)] text-[var(--ds-primary-text)] shadow-sm font-extrabold'
                        : 'bg-[var(--ds-surface)] text-slate-700 dark:text-slate-300 border border-[var(--ds-border)] hover:border-slate-400 dark:hover:border-slate-600'
                    }`}
                  >
                    <span>{getDeptIcon(dept)}</span>
                    <span>{dept}</span>
                  </button>
                );
              })}

              <button
                type="button"
                onClick={() => setSelectedDept('Karahi')}
                className={`h-10 px-3.5 rounded-xl text-xs font-bold whitespace-nowrap flex items-center gap-1.5 transition cursor-pointer shrink-0 ${
                  selectedDept === 'Karahi'
                    ? 'bg-amber-400 text-slate-950 shadow-sm font-extrabold'
                    : 'bg-[var(--ds-surface)] text-amber-800 dark:text-amber-300 border border-amber-500/45 hover:border-amber-500'
                }`}
              >
                <span>🍲</span>
                <span>Karahi</span>
              </button>
            </div>

            {/* Search Input (Never auto-focuses; clear button when populated) */}
            <div className="relative w-full min-w-0">
              <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search Karahi, BBQ, Biryani, Naan, Drinks..."
                className="w-full h-11 bg-[var(--ds-surface)] border border-[var(--ds-border)] rounded-2xl pl-10 pr-10 text-sm text-[var(--ds-text)] placeholder-slate-400 focus:outline-none focus:border-[var(--ds-accent)]"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 w-7 h-7 rounded-lg bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white flex items-center justify-center cursor-pointer"
                  aria-label="Clear search"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {/* Universal Mobile-Compatible Dish Cards Grid */}
            {visibleItems.length === 0 ? (
              <div className="w-full rounded-2xl bg-[var(--ds-surface)] border border-[var(--ds-border)] p-8 text-center space-y-2">
                <div className="text-sm font-bold text-[var(--ds-text)]">No dishes match your search</div>
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setSelectedDept('All');
                  }}
                  className="px-4 h-9 rounded-xl bg-[var(--ds-primary)] text-[var(--ds-primary-text)] text-xs font-bold cursor-pointer"
                >
                  Show All Menu
                </button>
              </div>
            ) : (
              <div className="w-full min-w-0 grid grid-cols-1 min-[340px]:grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-2.5 sm:gap-3.5">
                {visibleItems.map((item) => {
                  const startingPrice = getItemStartingPricePkr(item);
                  const selectableOptions = getSelectableDishOptions(item);
                  const hasVariants = selectableOptions.length > 0;
                  const dept = resolveFoodDepartment(item);
                  const matchingLines = cart.filter((li) => li.itemId === item.id);
                  const totalItemQty = matchingLines.reduce((sum, li) => sum + li.quantity, 0);
                  const singleCartLine = !hasVariants ? matchingLines[0] : undefined;
                  const imgUrl = resolveDishDisplayImage(item);
                  const fallbackImg = resolveDishFallbackImage(item);

                  return (
                    <div
                      key={item.id}
                      className={`min-w-0 w-full overflow-hidden rounded-2xl bg-[var(--ds-surface)] border transition-all flex flex-col ${
                        totalItemQty > 0
                          ? 'border-[var(--ds-accent)] shadow-sm'
                          : 'border-[var(--ds-border)] hover:border-[var(--ds-accent)]/60'
                      }`}
                    >
                      {/* Dish Image */}
                      <div className="relative w-full h-28 sm:h-36 bg-slate-900 overflow-hidden shrink-0">
                        <img
                          src={imgUrl}
                          alt={item.name}
                          referrerPolicy="no-referrer"
                          loading="lazy"
                          onError={(e) => {
                            const target = e.currentTarget;
                            if (target.src !== fallbackImg) target.src = fallbackImg;
                          }}
                          className="w-full h-full object-cover"
                        />
                        <div className="absolute top-1.5 left-1.5 max-w-[75%] px-2 py-0.5 rounded-lg bg-[var(--ds-primary)]/90 text-[10px] font-bold text-[var(--ds-primary-text)] border border-[var(--ds-border)] truncate">
                          {getDeptIcon(dept)} {dept}
                        </div>
                        {totalItemQty > 0 && (
                          <div className="absolute top-1.5 right-1.5 min-w-[24px] h-6 px-1.5 rounded-lg bg-[var(--ds-accent)] text-[var(--ds-accent-ink)] text-xs font-extrabold font-mono flex items-center justify-center shadow">
                            {totalItemQty}
                          </div>
                        )}
                      </div>

                      {/* Card Body + Full-Width Add Control */}
                      <div className="p-2.5 flex-1 flex flex-col justify-between gap-2 min-w-0">
                        <div className="min-w-0">
                          <h3 className="font-bold text-xs sm:text-sm text-[var(--ds-text)] line-clamp-2 leading-snug">
                            {item.name}
                          </h3>
                          {item.urduName && (
                            <div className="text-[11px] text-[var(--ds-text-muted)] font-urdu truncate mt-0.5">
                              {item.urduName}
                            </div>
                          )}
                          <div className="text-xs sm:text-sm font-extrabold text-[var(--ds-accent-text)] font-mono tabular-nums whitespace-nowrap mt-1">
                            {hasVariants ? `From ${formatPkr(startingPrice)}` : formatPkr(item.pricePkr)}
                          </div>
                        </div>

                        {/* Full-width action button — guaranteed visible on every screen */}
                        <div className="w-full pt-1">
                          {singleCartLine ? (
                            <div className="w-full h-10 rounded-xl bg-[var(--ds-accent-soft)] border border-[var(--ds-accent)]/50 px-1.5 flex items-center justify-between gap-1">
                              <button
                                type="button"
                                aria-label={`Remove one ${item.name}`}
                                onClick={() => updateQuantity(singleCartLine.lineId, -1)}
                                className="w-8 h-8 rounded-lg bg-slate-800 text-white hover:bg-slate-700 flex items-center justify-center cursor-pointer shrink-0"
                              >
                                <Minus className="w-3.5 h-3.5" />
                              </button>
                              <span className="font-mono font-extrabold text-sm text-[var(--ds-text)] tabular-nums">
                                {singleCartLine.quantity}
                              </span>
                              <button
                                type="button"
                                aria-label={`Add one ${item.name}`}
                                onClick={() => updateQuantity(singleCartLine.lineId, 1)}
                                className="w-8 h-8 rounded-lg bg-[var(--ds-accent)] text-[var(--ds-accent-ink)] hover:opacity-90 flex items-center justify-center cursor-pointer shrink-0"
                              >
                                <Plus className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                if (hasVariants) {
                                  setVariantModalItem(item);
                                } else {
                                  handleAddItem(item);
                                }
                              }}
                              className="w-full h-10 px-2.5 rounded-xl bg-[var(--ds-accent)] hover:opacity-90 active:scale-[0.98] text-[var(--ds-accent-ink)] font-extrabold text-xs flex items-center justify-center gap-1 cursor-pointer shadow-sm transition"
                            >
                              <Plus className="w-3.5 h-3.5 shrink-0" />
                              <span className="truncate">
                                {hasVariants
                                  ? totalItemQty > 0
                                    ? `Add More (${totalItemQty})`
                                    : 'Select Size'
                                  : 'Add'}
                              </span>
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </>
        )}

        {/* VIEW 4: DEDICATED FULL-SCREEN WAITER AI CHAT BOARD */}
        {activeView === 'ai_chat' && (
          <PortalAiChatBot
            portal="waiter"
            mode="board"
            boardClassName={embedded ? 'h-[600px]' : 'h-[calc(100dvh-215px)] min-h-[450px]'}
            boardSummaryBar={
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="px-2.5 py-1 rounded-lg bg-[var(--ds-accent-soft)] text-[var(--ds-accent-text)] font-extrabold">
                    Table {selectedTableNumber} · {guestCount} Guests
                  </span>
                  <span className="px-2 py-1 rounded-lg bg-[var(--ds-surface)] border border-[var(--ds-border)] font-bold">
                    Tray: {totalLines} items ({formatPkr(cartTotalPkr)})
                  </span>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {cart.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setCart([])}
                      className="px-2 py-1 rounded-lg border border-rose-500/40 text-rose-600 dark:text-rose-400 font-bold text-[11px] cursor-pointer"
                    >
                      Clear Tray
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setActiveView('menu')}
                    className="px-2.5 py-1 rounded-lg bg-[var(--ds-surface)] border border-[var(--ds-border)] font-bold text-[11px] cursor-pointer"
                  >
                    Menu
                  </button>
                </div>
              </div>
            }
            onExecuteActions={handleWaiterAiActions}
            portalUiOverrides={normalizePortalUiOverrides(settings?.portalUiOverrides)}
            context={{
              selectedTableNumber,
              guestCount,
              activeView,
              trayCount: cart.reduce((s, li) => s + li.quantity, 0),
              menuCatalog: menuItems
                .filter((m) => m.available !== false)
                .slice(0, 120)
                .map((m) => ({name: m.name, pkr: m.pricePkr})),
              tablesSummary: tables.slice(0, 30).map((t) => ({
                number: t.number,
                label: t.label,
                status: t.status,
              })),
            }}
          />
        )}
      </main>

      {/* Compact Sticky Bottom Order Tray Bar (Shown on Menu tab when cart has items) */}
      <AnimatePresence>
      {activeView === 'menu' && cart.length > 0 && (
        <motion.div
          initial={{opacity: 0, y: 24}}
          animate={{opacity: 1, y: 0}}
          exit={{opacity: 0, y: 20}}
          transition={DS_SPRING_SNAPPY}
          className={`fixed ${embedded ? 'bottom-0' : 'bottom-16'} inset-x-0 z-40 bg-[var(--ds-surface)]/98 backdrop-blur-lg border-t border-[var(--ds-border)] shadow-2xl`}
        >
          {/* Expandable Tray Sheet */}
          <AnimatePresence initial={false}>
          {trayExpanded && (
            <motion.div
              initial={{opacity: 0, y: 10}}
              animate={{opacity: 1, y: 0}}
              exit={{opacity: 0, y: 6}}
              transition={{duration: 0.18, ease: DS_EASE}}
              className="max-w-7xl mx-auto px-3 sm:px-5 pt-3 pb-2 border-b border-[var(--ds-border)] space-y-3 max-h-[55vh] overflow-y-auto"
            >
              <div className="flex items-center justify-between">
                <div className="text-xs font-bold text-[var(--ds-text)]">
                  Table {selectedTableNumber} · {guestCount} Guests ({totalLines} items)
                </div>
                <button
                  type="button"
                  onClick={() => setCart([])}
                  className="text-[11px] font-semibold text-rose-600 dark:text-rose-400 hover:text-rose-500 cursor-pointer"
                >
                  Clear Tray
                </button>
              </div>

              <div className="divide-y divide-slate-200 dark:divide-slate-800/80 bg-slate-50 dark:bg-slate-900/70 rounded-xl border border-[var(--ds-border)]">
                {cart.map((line) => (
                  <div
                    key={line.lineId}
                    className="p-2.5 flex items-center justify-between gap-2 text-xs min-w-0"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="font-semibold text-[var(--ds-text)] truncate">{line.name}</div>
                      <div className="text-[11px] text-[var(--ds-text-muted)] tabular-nums">
                        {formatPkr(line.unitPricePkr)} × {line.quantity} ={' '}
                        <span className="text-[var(--ds-accent-text)] font-bold">{formatPkr(line.lineTotalPkr)}</span>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <div className="flex items-center gap-1 bg-slate-200/80 dark:bg-slate-800 p-1 rounded-lg">
                        <button
                          type="button"
                          onClick={() => updateQuantity(line.lineId, -1)}
                          className="w-7 h-7 rounded-md bg-slate-700 text-white font-bold flex items-center justify-center cursor-pointer"
                        >
                          <Minus className="w-3 h-3" />
                        </button>
                        <span className="font-mono font-bold px-1.5 text-[var(--ds-text)] tabular-nums">
                          {line.quantity}
                        </span>
                        <button
                          type="button"
                          onClick={() => updateQuantity(line.lineId, 1)}
                          className="w-7 h-7 rounded-md bg-[var(--ds-primary)] text-[var(--ds-primary-text)] font-bold flex items-center justify-center cursor-pointer"
                        >
                          <Plus className="w-3 h-3" />
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={() => updateQuantity(line.lineId, -line.quantity)}
                        className="w-7 h-7 rounded-lg text-slate-500 dark:text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 flex items-center justify-center cursor-pointer"
                        aria-label={`Remove ${line.name}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              {/* Spice & Kitchen Note */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs pb-1">
                <div>
                  <label className="text-[var(--ds-text-muted)] font-semibold mb-1 block">Spice Level:</label>
                  <div className="grid grid-cols-3 gap-1.5">
                    {(['Normal', 'Medium', 'Spicy'] as const).map((sp) => (
                      <button
                        key={sp}
                        type="button"
                        onClick={() => setSpiceLevel(sp)}
                        className={`h-9 rounded-xl font-bold border transition cursor-pointer ${
                          spiceLevel === sp
                            ? 'bg-[var(--ds-primary)] text-[var(--ds-primary-text)] border-[var(--ds-primary)]'
                            : 'bg-slate-100 dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-[var(--ds-border)]'
                        }`}
                      >
                        {sp}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="text-[var(--ds-text-muted)] font-semibold mb-1 block">Kitchen Note:</label>
                  <input
                    type="text"
                    value={tableNote}
                    onChange={(e) => setTableNote(e.target.value)}
                    placeholder="e.g. Less oil, spicy, salad on side"
                    className="w-full h-9 bg-white dark:bg-slate-900 border border-[var(--ds-border)] rounded-xl px-3 text-[var(--ds-text)] placeholder-slate-400 focus:outline-none focus:border-[var(--ds-accent)]"
                  />
                </div>
              </div>
            </motion.div>
          )}
          </AnimatePresence>

          {/* Always-Visible Compact Action Bar */}
          <div className="max-w-7xl mx-auto px-3 sm:px-5 py-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))] flex items-center justify-between gap-2.5">
            <button
              type="button"
              onClick={() => setTrayExpanded((prev) => !prev)}
              className="flex items-center gap-2.5 min-w-0 text-left cursor-pointer"
            >
              <motion.div
                key={totalLines}
                initial={{scale: 0.78}}
                animate={{scale: 1}}
                transition={DS_SPRING_SNAPPY}
                className="w-10 h-10 rounded-xl bg-[var(--ds-primary)] text-[var(--ds-primary-text)] flex items-center justify-center font-extrabold font-mono text-sm shrink-0 tabular-nums"
              >
                {totalLines}
              </motion.div>
              <div className="min-w-0">
                <div className="font-bold text-xs text-[var(--ds-text)] flex items-center gap-1 truncate">
                  <span>
                    T{selectedTableNumber} · {guestCount}g
                  </span>
                  {trayExpanded ? (
                    <ChevronDown className="w-3.5 h-3.5 text-[var(--ds-accent-text)] shrink-0" />
                  ) : (
                    <ChevronUp className="w-3.5 h-3.5 text-[var(--ds-accent-text)] shrink-0" />
                  )}
                </div>
                <div className="font-mono font-extrabold text-sm text-[var(--ds-accent-text)] tabular-nums whitespace-nowrap">
                  {formatPkr(cartTotalPkr)}
                </div>
              </div>
            </button>

            <button
              type="button"
              disabled={isSubmitting}
              onClick={handleSendOrderToAdmin}
              className="h-11 px-4 sm:px-6 rounded-xl bg-[var(--ds-accent)] hover:opacity-90 text-[var(--ds-accent-ink)] font-extrabold text-xs sm:text-sm flex items-center justify-center gap-1.5 cursor-pointer shadow-lg disabled:opacity-50 shrink-0 whitespace-nowrap"
            >
              {isSubmitting ? (
                <RefreshCw className="w-4 h-4 animate-spin" />
              ) : isLocalOfflineMode ? (
                <Printer className="w-4 h-4" />
              ) : (
                <Send className="w-4 h-4" />
              )}
              <span>
                {isLocalOfflineMode
                  ? activeRunningOrder
                    ? 'Print Round (Offline)'
                    : 'Save & Print (Offline)'
                  : activeRunningOrder
                    ? 'Add Round & Print'
                    : 'Send & Print'}
              </span>
            </button>
          </div>
        </motion.div>
      )}
      </AnimatePresence>

      {/* Waiter Table Details Sheet (from Dedicated Tables Tab — Role-safe: no financials, no delete) */}
      {inspectedTableState && (() => {
        const ord = inspectedTableState.activeOrder;
        const serving = resolveTableServingStatus(inspectedTableState);
        const servingMeta = getTableServingMeta(serving);
        const seatedGuests = ord?.guestCount || inspectedTableState.table.guestCount || 0;
        const canMarkServed =
          Boolean(ord) &&
          (ord?.status === 'preparing' || ord?.status === 'ready') &&
          !ord?.isServed;

        return (
          <div
            className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/75 backdrop-blur-sm"
            onClick={() => setInspectedTableId(null)}
            data-testid="waiter-table-detail-modal"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md rounded-t-3xl sm:rounded-2xl bg-[var(--ds-surface)] border border-[var(--ds-border)] p-4 space-y-3.5 shadow-2xl max-h-[88vh] overflow-y-auto"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <h3 className="text-base font-extrabold text-[var(--ds-text)]">
                    {getTableDisplayLabel(inspectedTableState.table)}
                  </h3>
                  <p className="text-xs text-[var(--ds-text-muted)]">
                    {inspectedTableState.table.floorName || 'Hall'} · {inspectedTableState.table.seats || 4} seats ·{' '}
                    {inspectedTableState.table.shape === 'round' ? 'Round' : 'Square'}
                  </p>
                </div>
                <button
                  type="button"
                  aria-label="Close table details"
                  onClick={() => setInspectedTableId(null)}
                  className="w-9 h-9 rounded-xl bg-slate-100 dark:bg-slate-800 flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="t3d-hall-surface rounded-2xl p-3 flex flex-col items-center justify-center gap-2">
                <Table3DRenderer
                  tableId={`waiter-modal-${inspectedTableState.table.id}`}
                  shape={inspectedTableState.table.shape}
                  seats={inspectedTableState.table.seats || 4}
                  status={inspectedTableState.visualStatus}
                  tableNumberLabel={`T${inspectedTableState.table.number}`}
                  centerSubtext={
                    inspectedTableState.visualStatus === 'occupied'
                      ? `${seatedGuests || inspectedTableState.table.seats || 4}g`
                      : `${inspectedTableState.table.seats || 4}s`
                  }
                  stageSize={148}
                  rotationDeg={inspectedTableState.table.rotationDeg || 0}
                  isPreview
                />
                <div className="flex flex-wrap items-center justify-center gap-2 text-xs">
                  <span className="inline-flex items-center gap-1 rounded-lg bg-white/90 dark:bg-slate-900/90 border border-stone-200 dark:border-slate-700 px-2.5 py-1 font-bold text-slate-800 dark:text-slate-100">
                    <Users className="w-3.5 h-3.5" />
                    {inspectedTableState.visualStatus === 'occupied'
                      ? `${seatedGuests || 1} customer(s) seated`
                      : inspectedTableState.visualStatus === 'reserved'
                        ? 'Reserved'
                        : 'Free — ready to seat'}
                  </span>
                  {serving !== 'none' && (
                    <span className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 font-bold ${servingMeta.badgeCls}`}>
                      {serving === 'served' ? (
                        <CheckCircle2 className="w-3.5 h-3.5" />
                      ) : (
                        <Clock className="w-3.5 h-3.5" />
                      )}
                      {servingMeta.label}
                    </span>
                  )}
                </div>
              </div>

              {ord && (
                <div className="rounded-xl border border-[var(--ds-border)] bg-slate-50 dark:bg-slate-900/70 p-3 space-y-2 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-bold text-[var(--ds-accent-text)]">
                      Order #{ord.orderNumber}
                    </span>
                    <span className="font-bold uppercase text-[10px] text-[var(--ds-text-muted)]">
                      {ord.isServed ? 'Food Delivered' : ord.status}
                    </span>
                  </div>
                  <div className="space-y-1 max-h-36 overflow-y-auto">
                    {ord.items.map((li, idx) => (
                      <div key={`${li.lineId}_${idx}`} className="flex items-center justify-between gap-2">
                        <span className="text-slate-800 dark:text-slate-200 truncate">
                          <strong>{li.quantity}×</strong> {li.name}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {canMarkServed && ord && (
                  <button
                    type="button"
                    onClick={() => void markDineInOrderServed(ord)}
                    className="h-11 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer sm:col-span-2"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    <span>Mark Food Served (Reached Table)</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    handleSelectTable(inspectedTableState.table);
                    setInspectedTableId(null);
                    setActiveView('menu');
                  }}
                  className="h-11 px-3 rounded-xl bg-[var(--ds-accent)] text-[var(--ds-accent-ink)] text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <UtensilsCrossed className="w-4 h-4" />
                  <span>{ord ? 'Add Items on Menu' : 'Select & Open Menu'}</span>
                </button>

                {ord ? (
                  <button
                    type="button"
                    disabled={busyOrderId === ord.id}
                    onClick={() => void handleDirectPrintOrder(ord, true)}
                    className="h-11 px-3 rounded-xl bg-slate-900 border border-slate-700 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <Printer className="w-4 h-4 text-[var(--ds-accent-text)]" />
                    <span>Print KOT</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setInspectedTableId(null)}
                    className="h-11 px-3 rounded-xl border border-[var(--ds-border)] bg-[var(--ds-surface-elevated)] text-xs font-bold cursor-pointer"
                  >
                    Close
                  </button>
                )}

                {ord && (
                  <button
                    type="button"
                    onClick={() => {
                      handleSelectTable(inspectedTableState.table);
                      setInspectedTableId(null);
                      openTransferModal();
                    }}
                    className="h-10 px-3 rounded-xl border border-amber-500/45 bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-200 text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer sm:col-span-2"
                  >
                    <ArrowRightLeft className="w-3.5 h-3.5" />
                    <span>Transfer to Another Table</span>
                  </button>
                )}
              </div>

              <div className="flex items-center gap-1.5 text-[11px] text-[var(--ds-text-muted)] pt-1 border-t border-[var(--ds-border)]">
                <Lock className="w-3.5 h-3.5 shrink-0" />
                <span>Adding/deleting tables and freeing bills is restricted to Counter/Admin.</span>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Portion / Variant Selector Modal */}
      {variantModalItem && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/80 backdrop-blur-sm">
          <div className="bg-[var(--ds-surface)] border-t sm:border border-[var(--ds-border)] rounded-t-3xl sm:rounded-3xl max-w-md w-full p-5 space-y-4 shadow-2xl max-h-[85vh] overflow-y-auto">
            <div className="flex items-center justify-between gap-3 border-b border-[var(--ds-border)] pb-3">
              <div className="min-w-0">
                <h3 className="font-bold text-[var(--ds-text)] text-base truncate">{variantModalItem.name}</h3>
                <p className="text-xs text-[var(--ds-text-muted)]">Choose portion size / variant</p>
              </div>
              <button
                type="button"
                onClick={() => setVariantModalItem(null)}
                className="w-9 h-9 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white flex items-center justify-center shrink-0 cursor-pointer"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2 pb-2">
              {getSelectableDishOptions(variantModalItem).map((opt) => {
                const vObj: MenuModifierOption = opt.variant || {
                  id: opt.key,
                  name: opt.label,
                  priceDeltaPkr: 0,
                  pricePkr: opt.pricePkr,
                };
                const lineId = `${variantModalItem.id}_${opt.label}`;
                const existing = cart.find((li) => li.lineId === lineId);
                return (
                  <button
                    key={opt.key}
                    type="button"
                    onClick={() => handleAddItem(variantModalItem, vObj)}
                    className="w-full min-h-[48px] px-4 py-3 rounded-2xl bg-slate-50 dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 border border-[var(--ds-border)] hover:border-[var(--ds-accent)]/60 flex items-center justify-between gap-3 cursor-pointer transition"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="text-[var(--ds-text)] text-sm font-bold truncate">{opt.label}</span>
                      {existing && (
                        <span className="px-2 py-0.5 rounded-md bg-[var(--ds-primary)] text-[var(--ds-primary-text)] text-[11px] font-extrabold font-mono shrink-0">
                          ×{existing.quantity}
                        </span>
                      )}
                    </div>
                    <span className="font-mono font-bold text-[var(--ds-accent-text)] text-sm shrink-0 tabular-nums">
                      {formatPkr(opt.pricePkr)}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Waiter Profile & Delete Account Modal */}
      {profileModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
          onClick={() => setProfileModalOpen(false)}
        >
          <div
            className="bg-[var(--ds-surface)] border border-[var(--ds-border)] rounded-2xl max-w-sm w-full p-5 space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3 border-b border-[var(--ds-border)] pb-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-[var(--ds-accent-soft)] border border-[var(--ds-accent)]/35 text-[var(--ds-accent-text)] flex items-center justify-center shrink-0">
                  <User className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm font-extrabold text-[var(--ds-text)] truncate">Waiter Profile</h3>
                  <p className="text-[11px] text-[var(--ds-text-muted)] truncate">
                    {user?.email || waiterProfile?.email || 'Waiter Account'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setProfileModalOpen(false)}
                className="w-8 h-8 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white flex items-center justify-center cursor-pointer"
                aria-label="Close profile"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="rounded-xl bg-slate-50 dark:bg-slate-900/90 border border-[var(--ds-border)] p-3 space-y-1.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[var(--ds-text-muted)]">Name</span>
                <span className="font-bold text-[var(--ds-text)] truncate">{waiterProfile?.name || waiterName}</span>
              </div>
              {waiterProfile?.phone && (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[var(--ds-text-muted)]">Phone</span>
                  <span className="font-mono font-semibold text-[var(--ds-text)]">{waiterProfile.phone}</span>
                </div>
              )}
              <div className="flex items-center justify-between gap-2">
                <span className="text-[var(--ds-text-muted)]">Status</span>
                <span className="px-2 py-0.5 rounded-md bg-emerald-100 dark:bg-emerald-500/20 text-emerald-800 dark:text-emerald-300 font-bold text-[10px] uppercase">
                  {waiterProfile?.status || (isAuthorizedAdmin ? 'admin' : 'approved')}
                </span>
              </div>
            </div>

            {(onSwitchPortal || onBackToCustomer || onOpenCustomerMenu) && (
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  data-testid="waiter-back-to-menu-btn"
                  onClick={() => {
                    setProfileModalOpen(false);
                    if (onSwitchPortal) onSwitchPortal('customer');
                    else (onBackToCustomer || onOpenCustomerMenu)?.();
                  }}
                  className="h-10 px-2.5 rounded-xl bg-[var(--ds-accent-soft)] border border-[var(--ds-accent)]/45 text-[var(--ds-text)] font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Store className="w-4 h-4 text-[var(--ds-accent-text)] shrink-0" />
                  <span className="truncate">Customer Menu</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setProfileModalOpen(false);
                    setPortalSwitcherOpen(true);
                  }}
                  className="h-10 px-2.5 rounded-xl bg-[var(--ds-surface-elevated)] border border-[var(--ds-border)] text-[var(--ds-text)] font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <LayoutGrid className="w-4 h-4 text-[var(--ds-accent-text)] shrink-0" />
                  <span className="truncate">Switch App</span>
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={() => {
                setProfileModalOpen(false);
                void logout();
              }}
              className="w-full h-10 rounded-xl bg-slate-800 hover:bg-slate-700 text-white font-bold text-xs flex items-center justify-center gap-2 cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
              <span>Sign Out</span>
            </button>

            <div className="pt-2 border-t border-[var(--ds-border)]">
              {isAuthorizedAdmin ? (
                <div className="p-2.5 rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-400/40 text-[11px] text-amber-900 dark:text-amber-200 leading-relaxed">
                  Admin / Owner accounts are protected and cannot be deleted from Waiter App.
                </div>
              ) : !confirmDeleteAccount ? (
                <button
                  type="button"
                  onClick={() => setConfirmDeleteAccount(true)}
                  className="w-full h-10 rounded-xl bg-rose-50 dark:bg-rose-500/15 border border-rose-500/40 hover:bg-rose-100 dark:hover:bg-rose-500/25 text-rose-700 dark:text-rose-300 font-bold text-xs flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                  <span>Delete Waiter Account</span>
                </button>
              ) : (
                <div className="rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-500/50 p-3 space-y-2.5 text-xs">
                  <div className="font-bold text-rose-900 dark:text-rose-200">Permanently Delete Waiter Account?</div>
                  <p className="text-[11px] text-rose-800 dark:text-rose-300/85 leading-relaxed">
                    This permanently deletes your waiter profile from Firestore, clears local Waiter data on this device, and signs you out.
                  </p>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      disabled={deletingAccount}
                      onClick={() => setConfirmDeleteAccount(false)}
                      className="h-9 rounded-lg bg-slate-200 dark:bg-slate-800 text-slate-800 dark:text-slate-300 font-bold text-xs cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={deletingAccount}
                      onClick={async () => {
                        setDeletingAccount(true);
                        try {
                          if (auth.currentUser) {
                            await deleteUser(auth.currentUser).catch(() => {});
                          }
                          try {
                            localStorage.removeItem('dera_waiter_name_v1');
                            localStorage.removeItem('dera_waiter_offline_orders_v1');
                          } catch {}
                          await logout().catch(() => {});
                          setConfirmDeleteAccount(false);
                          setProfileModalOpen(false);
                          pushToast('success', 'Waiter account permanently deleted.');
                        } catch (err) {
                          pushToast(
                            'error',
                            `Failed to delete waiter account: ${err instanceof Error ? err.message : String(err)}`,
                          );
                        } finally {
                          setDeletingAccount(false);
                        }
                      }}
                      className="h-9 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-extrabold text-xs cursor-pointer disabled:opacity-60"
                    >
                      {deletingAccount ? 'Deleting...' : 'Confirm Delete'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
      {/* iOS Safari Add to Home Screen Guide */}
      {showIOSInstall && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <div className="bg-[var(--ds-surface)] border border-[var(--ds-border)] rounded-2xl max-w-sm w-full p-5 space-y-3 shadow-2xl">
            <h3 className="text-base font-bold text-[var(--ds-text)]">Install Waiter App on iPhone / iPad</h3>
            <p className="text-xs text-[var(--ds-text-muted)] leading-relaxed">
              1. Tap the <strong>Share</strong> icon in Safari.
              <br />
              2. Scroll down and tap <strong>Add to Home Screen</strong>.
              <br />
              3. Open anytime — works instantly even without internet!
            </p>
            <button
              type="button"
              onClick={() => setShowIOSInstall(false)}
              className="w-full h-10 rounded-xl bg-[var(--ds-primary)] text-[var(--ds-primary-text)] font-extrabold text-xs cursor-pointer"
            >
              Got It
            </button>
          </div>
        </div>
      )}

      {/* KOT & Read-Only Active Bill Preview Modal */}
      {previewModal && (() => {
        const ord = previewModal.order;
        const text =
          previewModal.tab === 'kot'
            ? formatThermalKitchenTicket(ord, paperWidth, {isReprint: (ord.kitchenPrintCount || 0) > 0})
            : formatThermalCustomerReceipt(
                ord,
                {...settings, printerPaperWidth: paperWidth},
                {isReprint: (ord.customerPrintCount || 0) > 0},
              );
        return (
          <div className="fixed inset-0 z-50 bg-black/80 flex items-end sm:items-center justify-center p-3">
            <div className="w-full max-w-md bg-[var(--ds-surface)] border border-[var(--ds-border)] rounded-2xl p-4 space-y-3 shadow-2xl max-h-[88vh] flex flex-col">
              <div className="flex items-center justify-between gap-2 border-b border-[var(--ds-border)] pb-2">
                <div className="min-w-0">
                  <h3 className="text-sm font-extrabold text-[var(--ds-text)] truncate">
                    {ord.tableLabel || 'Table'} · #{ord.orderNumber}
                  </h3>
                  <p className="text-[11px] text-[var(--ds-text-muted)]">
                    Read-only Bill &amp; KOT Preview ({paperWidth})
                  </p>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      const next = paperWidth === '80mm' ? '58mm' : '80mm';
                      setPaperWidth(next);
                      setPaperWidthSetting(next);
                      pushToast('info', `Printer width set to ${next}`);
                    }}
                    className="h-8 px-2.5 rounded-lg bg-slate-100 dark:bg-slate-800 border border-[var(--ds-border)] text-[11px] font-bold text-[var(--ds-text)] hover:border-[var(--ds-accent)] cursor-pointer"
                    title="Switch thermal paper width (58mm / 80mm)"
                  >
                    {paperWidth}
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreviewModal(null)}
                    className="w-8 h-8 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 flex items-center justify-center cursor-pointer"
                    aria-label="Close preview"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-1.5 text-xs">
                <button
                  type="button"
                  onClick={() => setPreviewModal({order: ord, tab: 'kot'})}
                  className={`h-9 rounded-xl font-bold border cursor-pointer ${
                    previewModal.tab === 'kot'
                      ? 'bg-[var(--ds-primary)] text-[var(--ds-primary-text)] border-[var(--ds-primary)]'
                      : 'bg-slate-100 dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-[var(--ds-border)]'
                  }`}
                >
                  Kitchen Ticket (KOT)
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewModal({order: ord, tab: 'bill'})}
                  className={`h-9 rounded-xl font-bold border cursor-pointer ${
                    previewModal.tab === 'bill'
                      ? 'bg-[var(--ds-primary)] text-[var(--ds-primary-text)] border-[var(--ds-primary)]'
                      : 'bg-slate-100 dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-[var(--ds-border)]'
                  }`}
                >
                  Active Bill (Read-Only)
                </button>
              </div>
              <pre className="flex-1 overflow-auto rounded-xl bg-slate-950 border border-slate-800 p-3 font-mono text-[11px] text-slate-100 whitespace-pre leading-snug">
                {text}
              </pre>
              <button
                type="button"
                disabled={busyOrderId === ord.id}
                onClick={() => {
                  const isBillTab = previewModal.tab === 'bill';
                  void handleDirectPrintOrder(
                    ord,
                    true,
                    isBillTab ? 'customer_receipt' : 'kitchen_ticket',
                  );
                }}
                className="w-full h-11 rounded-xl bg-[var(--ds-accent)] hover:opacity-90 disabled:opacity-50 text-[var(--ds-accent-ink)] font-extrabold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Printer className="w-4 h-4" />
                <span>
                  {previewModal.tab === 'bill'
                    ? 'Print Table Bill via RawBT'
                    : 'Print Kitchen Ticket via RawBT'}
                </span>
              </button>
            </div>
          </div>
        );
      })()}

      {/* Waiter RawBT Printer Settings Modal */}
      {printerModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/80 flex items-end sm:items-center justify-center p-3">
          <div className="w-full max-w-md max-h-[90vh] overflow-y-auto bg-[var(--ds-surface)] border border-[var(--ds-border)] rounded-2xl p-4 space-y-3 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-extrabold text-[var(--ds-text)]">Waiter Printer Setup</h3>
              <button
                type="button"
                aria-label="Close printer setup"
                onClick={() => setPrinterModalOpen(false)}
                className="w-8 h-8 rounded-lg bg-[var(--ds-surface-elevated)] text-[var(--ds-text-muted)] hover:text-[var(--ds-text)] flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <PrinterSetupPanel
              settings={settings}
              appLabel="Dera Waiter Terminal"
              rawbtStatus={rawbtStatus}
              paperWidth={paperWidth}
              onPaperWidthChange={(w) => setPaperWidth(w)}
              rawbtTransport={rawbtTransport}
              onRawbtTransportChange={(m) => setRawbtTransport(m)}
              onToast={(type, msg) => pushToast(type, msg)}
            />
          </div>
        </div>
      )}

      {/* Transfer Active Order Between Dining Tables Modal */}
      {transferModalOpen && activeRunningOrder && activeTable && (
        <div
          className="fixed inset-0 z-50 bg-black/80 flex items-end sm:items-center justify-center p-3"
          role="dialog"
          aria-modal="true"
          aria-labelledby="waiter-transfer-modal-title"
        >
          <div className="w-full max-w-md bg-[var(--ds-surface)] border border-amber-500/40 rounded-2xl p-4 space-y-3.5 shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-amber-50 dark:bg-amber-500/15 border border-amber-400/45 flex items-center justify-center text-amber-700 dark:text-amber-300 shrink-0">
                  <ArrowRightLeft className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <h3 id="waiter-transfer-modal-title" className="text-sm font-extrabold text-[var(--ds-text)]">
                    Transfer Active Order
                  </h3>
                  <p className="text-[11px] text-[var(--ds-text-muted)] truncate">
                    #{activeRunningOrder.orderNumber} · Table {activeTable.number} ·{' '}
                    {activeRunningOrder.items.length} item line(s)
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setTransferModalOpen(false)}
                className="w-8 h-8 rounded-lg bg-slate-100 dark:bg-slate-900 border border-[var(--ds-border)] text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white flex items-center justify-center cursor-pointer shrink-0"
                aria-label="Close transfer table modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {!isOnline && (
              <div className="rounded-xl bg-rose-50 dark:bg-rose-500/15 border border-rose-500/40 px-3 py-2 text-xs text-rose-900 dark:text-rose-100 flex items-center gap-2">
                <WifiOff className="w-4 h-4 text-rose-600 dark:text-rose-300 shrink-0" />
                <span>Internet connection required so both tables update atomically.</span>
              </div>
            )}

            <div className="space-y-2">
              <label className="text-xs font-bold text-[var(--ds-text)] block">
                Select Free Destination Table ({availableTransferTargets.length} available)
              </label>
              {availableTransferTargets.length === 0 ? (
                <div className="rounded-xl bg-slate-50 dark:bg-slate-950 border border-[var(--ds-border)] p-4 text-center text-xs text-[var(--ds-text-muted)]">
                  All other dining tables are currently occupied. Free a table at Counter first.
                </div>
              ) : (
                <div className="grid grid-cols-3 sm:grid-cols-4 gap-2 max-h-56 overflow-y-auto pr-1">
                  {availableTransferTargets.map((tbl) => {
                    const selected = transferTargetId === tbl.id;
                    return (
                      <button
                        key={tbl.id}
                        type="button"
                        onClick={() => setTransferTargetId(tbl.id)}
                        className={`rounded-xl border px-2 py-2.5 text-center transition cursor-pointer ${
                          selected
                            ? 'bg-amber-400 border-amber-500 text-slate-950 font-extrabold shadow'
                            : 'bg-slate-50 dark:bg-slate-950 border-[var(--ds-border)] text-[var(--ds-text)] hover:border-amber-500/60'
                        }`}
                      >
                        <div className="text-xs font-extrabold">T{tbl.number}</div>
                        <div
                          className={`text-[10px] truncate ${
                            selected ? 'text-slate-900' : 'text-[var(--ds-text-muted)]'
                          }`}
                        >
                          {tbl.floorName || 'Hall'}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="space-y-1">
              <label
                htmlFor="waiter-transfer-note"
                className="text-xs font-bold text-[var(--ds-text)] block"
              >
                Transfer Reason (Optional)
              </label>
              <input
                id="waiter-transfer-note"
                type="text"
                maxLength={140}
                value={transferNote}
                onChange={(e) => setTransferNote(e.target.value)}
                placeholder="e.g. Guests moved to family hall / AC table"
                className="w-full h-10 px-3 rounded-xl bg-white dark:bg-slate-950 border border-[var(--ds-border)] focus:border-amber-500 text-xs text-[var(--ds-text)] placeholder:text-slate-400 focus:outline-none"
              />
            </div>

            <div className="flex gap-2 pt-1">
              <button
                type="button"
                onClick={() => setTransferModalOpen(false)}
                className="flex-1 h-10 rounded-xl bg-slate-100 dark:bg-slate-900 hover:bg-slate-200 dark:hover:bg-slate-800 border border-[var(--ds-border)] text-slate-800 dark:text-slate-200 text-xs font-bold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={
                  transferringTable ||
                  !transferTargetId ||
                  availableTransferTargets.length === 0 ||
                  !isOnline
                }
                onClick={() => void handleConfirmTransferTable()}
                className="flex-1 h-10 rounded-xl bg-amber-400 hover:bg-amber-300 disabled:opacity-50 text-slate-950 text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <ArrowRightLeft className="w-3.5 h-3.5" />
                <span>{transferringTable ? 'Transferring...' : 'Confirm Transfer'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Standalone Toast Overlay (Ensures offline/print/sign-in messages are always visible on Waiter phone) */}
      {!embedded && toasts.length > 0 && (
        <div className="fixed top-16 inset-x-3 sm:inset-x-auto sm:right-4 z-50 space-y-2 sm:max-w-sm sm:w-full pointer-events-none">
          {toasts.map((toast) => (
            <div
              key={toast.id}
              className={`pointer-events-auto rounded-2xl px-3.5 py-2.5 text-xs font-semibold flex items-center justify-between gap-2.5 border shadow-xl backdrop-blur-md ${
                toast.type === 'error'
                  ? 'bg-rose-950/95 border-rose-500/60 text-rose-100'
                  : toast.type === 'warning'
                    ? 'bg-amber-950/95 border-amber-500/60 text-amber-100'
                    : toast.type === 'success'
                      ? 'bg-emerald-950/95 border-emerald-500/60 text-emerald-100'
                      : 'bg-[var(--ds-surface-elevated)] border-[var(--ds-accent)]/50 text-[var(--ds-text)]'
              }`}
            >
              <span className="min-w-0 break-words">{toast.text}</span>
              <button
                type="button"
                onClick={() => dismissToast(toast.id)}
                className="text-slate-300 hover:text-white shrink-0 cursor-pointer"
                aria-label="Dismiss notification"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          ))}
        </div>
      )}
      {/* Waiter Sync, Print & Bump History Modal */}
      <PortalSyncHistoryModal
        open={syncHistoryOpen}
        onClose={() => setSyncHistoryOpen(false)}
        portal="waiter"
        title="Waiter Sync, Print & Bump History"
        onRetryPrint={(entry) => {
          const matchedOrder = orders.find(
            (o) =>
              o.id === entry.localRecordId ||
              o.id === entry.serverRecordId ||
              o.orderNumber === entry.orderNumber,
          );
          if (matchedOrder) {
            void handleDirectPrintOrder(matchedOrder, true, 'kitchen_ticket');
          } else {
            pushToast('warning', 'Order record is not loaded locally for reprint.');
          }
        }}
      />
      {/* Custom 10-Sound Waiter Order Alert Picker */}
      <AlertSoundPickerModal
        portal="waiter"
        open={soundPickerOpen}
        onClose={() => setSoundPickerOpen(false)}
      />

      <PortalSwitcherModal
        open={portalSwitcherOpen}
        currentPortal="waiter"
        onClose={() => setPortalSwitcherOpen(false)}
        onSelectPortal={(portal) => {
          if (onSwitchPortal) onSwitchPortal(portal);
          else if (portal === 'customer') (onBackToCustomer || onOpenCustomerMenu)?.();
        }}
      />

      {/* Fixed Bottom Navigation Bar for Standalone Waiter App: MENU | TABLES | ORDERS | AI CHAT */}
      {!embedded && (
        <nav
          aria-label="Waiter bottom navigation"
          className="fixed bottom-0 inset-x-0 z-40 h-16 bg-[var(--ds-surface)] border-t border-[var(--ds-border)] shadow-[0_-4px_14px_rgba(0,0,0,0.08)] grid grid-cols-4 px-1 pb-safe no-print"
          style={{paddingBottom: 'env(safe-area-inset-bottom, 0px)'}}
        >
          <button
            type="button"
            onClick={() => setActiveView('menu')}
            className={`relative flex flex-col items-center justify-center gap-1 text-[10px] font-extrabold tracking-wider cursor-pointer transition ${
              activeView === 'menu' ? 'text-[var(--ds-accent-text)]' : 'text-[var(--ds-text-muted)]'
            }`}
          >
            {activeView === 'menu' && (
              <span className="absolute top-0 inset-x-4 h-[3px] rounded-b-full bg-[var(--ds-accent)]" />
            )}
            <UtensilsCrossed className="w-5 h-5" />
            <span>MENU</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveView('tables')}
            className={`relative flex flex-col items-center justify-center gap-1 text-[10px] font-extrabold tracking-wider cursor-pointer transition ${
              activeView === 'tables' ? 'text-[var(--ds-accent-text)]' : 'text-[var(--ds-text-muted)]'
            }`}
          >
            {activeView === 'tables' && (
              <span className="absolute top-0 inset-x-4 h-[3px] rounded-b-full bg-[var(--ds-accent)]" />
            )}
            <span className="relative">
              <LayoutGrid className="w-5 h-5" />
              {occupiedCount > 0 && (
                <span className="absolute -top-1.5 -end-2.5 min-w-[16px] h-4 px-1 rounded-full bg-[var(--ds-accent)] text-[var(--ds-accent-ink)] text-[9px] font-black flex items-center justify-center tabular-nums">
                  {occupiedCount}
                </span>
              )}
            </span>
            <span>TABLES</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveView('orders')}
            className={`relative flex flex-col items-center justify-center gap-1 text-[10px] font-extrabold tracking-wider cursor-pointer transition ${
              activeView === 'orders' ? 'text-[var(--ds-accent-text)]' : 'text-[var(--ds-text-muted)]'
            }`}
          >
            {activeView === 'orders' && (
              <span className="absolute top-0 inset-x-4 h-[3px] rounded-b-full bg-[var(--ds-accent)]" />
            )}
            <span className="relative">
              <ClipboardList className="w-5 h-5" />
              {activeDineInOrders.length > 0 && (
                <span className="absolute -top-1.5 -end-2.5 min-w-[16px] h-4 px-1 rounded-full bg-amber-500 text-slate-950 text-[9px] font-black flex items-center justify-center tabular-nums">
                  {activeDineInOrders.length}
                </span>
              )}
            </span>
            <span>ORDERS</span>
          </button>

          <button
            type="button"
            data-testid="waiter-nav-ai-chat"
            onClick={() => setActiveView('ai_chat')}
            className={`relative flex flex-col items-center justify-center gap-1 text-[10px] font-extrabold tracking-wider cursor-pointer transition ${
              activeView === 'ai_chat' ? 'text-[var(--ds-accent-text)]' : 'text-[var(--ds-text-muted)]'
            }`}
          >
            {activeView === 'ai_chat' && (
              <span className="absolute top-0 inset-x-4 h-[3px] rounded-b-full bg-[var(--ds-accent)]" />
            )}
            <Sparkles className="w-5 h-5" />
            <span>AI CHAT</span>
          </button>
        </nav>
      )}
    </div>
  );
};
