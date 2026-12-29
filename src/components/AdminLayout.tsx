import React, {createContext, useContext, useEffect, useMemo, useState, lazy, Suspense} from 'react';
import {AnimatePresence, motion} from 'framer-motion';
import {DS_EASE, DS_SPRING_SNAPPY} from './ui';
import {
  AlertOctagon,
  Bell,
  BellRing,
  CheckCircle2,
  ClipboardList,
  Clock,
  Crown,
  Download,
  FileText,
  Home,
  Languages,
  LayoutGrid,
  LogOut,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  QrCode,
  RefreshCw,
  Settings,
  Sparkles,
  Store,
  Truck,
  Users,
  Utensils,
  Volume2,
  Wallet,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import {AlertSoundPickerModal} from './AlertSoundPickerModal';
import {ReceiptPrintPreviewModal} from './ReceiptPrintPreviewModal';
import {ReceiptScannerModal} from './ReceiptScannerModal';
import {PortalSwitcherModal} from './PortalSwitcherModal';
import {PortalExitButton} from './PortalExitButton';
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
  addNoteToMemory,
  applyPortalUiEditAction,
  computeAdminOrderInsights,
  computeTrainedStockAnalysis,
  findBestMenuItemMatch,
  findBestOrderMatch,
  loadAiTrainingMemory,
  loadPortalUiOverrides,
  loadRuntimeErrors,
  normalizePortalUiOverrides,
  saveAiTrainingMemory,
  savePortalUiOverrides,
  upsertRecipeInMemory,
  type AgentActionPayload,
  type AgentActionResult,
  type AiTrainingMemory,
  type PortalUiOverrides,
} from '../lib/portalAiAgent';
import {useAdminData} from '../context/AdminDataContext';
import {usePWAInstall} from '../hooks/usePWA';
import {getKarachiDateKey, safeExternalUrl, t, toSafeDate} from '../lib/format';
import {getOfferStatusLabel} from '../lib/offers';
import {isIncomingNewOrderStatus} from '../lib/orderStateMachine';
import {ThemeSegmentedControl} from '../design/theme';
import {ThemeToggleButton} from '../lib/theme';
import {
  ADMIN_SECTIONS,
  getAdminSectionDef,
  resolveAdminSection,
  type AdminSectionId,
} from '../lib/adminRoutes';
import type {AdminTab, PortalKey} from '../types';

const AdminNavigationContext = createContext<((tab: AdminTab) => void) | null>(null);

export function useAdminNavigate(): ((tab: AdminTab) => void) | null {
  return useContext(AdminNavigationContext);
}

interface AdminLayoutProps {
  activeTab: AdminTab;
  onSelectTab: (tab: AdminTab) => void;
  onOpenCustomerStorefront?: () => void;
  onOpenRiderApp?: () => void;
  onOpenCounterApp?: () => void;
  onSwitchPortal?: (portal: PortalKey | 'kitchen') => void;
  children: React.ReactNode;
}

interface NavItem {
  id: AdminTab;
  en: string;
  ur: string;
  icon: React.ReactNode;
  badge?: number;
  urgent?: boolean;
}

interface NavGroup {
  labelEn: string;
  labelUr: string;
  items: NavItem[];
}

export const AdminLayout: React.FC<AdminLayoutProps> = ({
  activeTab,
  onSelectTab,
  onOpenCustomerStorefront,
  onOpenRiderApp,
  onOpenCounterApp,
  onSwitchPortal,
  children,
}) => {
  const {
    user,
    adminProfile,
    isOwner,
    signInWithGoogle,
    logout,
    language,
    setLanguage,
    settings,
    isOnline,
    isSyncing,
    pendingSyncCount,
    lastSyncedAt,
    lastSyncError,
    syncHealthState,
    flushSyncQueue,
    shiftStartedAt,
    overdueKitchenOrders,
    dismissedAlarmIds,
    dismissKitchenAlarm,
    audioUnlocked,
    unlockAudio,
    playAlertSound,
    toasts,
    dismissToast,
    riderSOS,
    waiters,
    riders,
    authorizedEmails,
    notifications,
    attendance,
    orders,
    menuItems,
    inventoryItems,
    dailyOffers,
    safeSetDoc,
    safeUpdateDoc,
    transitionOrderStage,
    printOrderReceipts,
    pendingPrintPreview,
    closePrintPreview,
    executeDirectPrint,
    closeCurrentBusinessDay,
    pushToast,
    incomingWebAlerts,
    dismissIncomingWebAlert,
    notificationPermission,
    enableSystemNotifications,
  } = useAdminData();

  // Admin AI Brain (Trainable Stock & Recipes) + Live 5-Portal UI Editor State
  const [aiTrainingMemory, setAiTrainingMemory] = useState<AiTrainingMemory>(() =>
    loadAiTrainingMemory(),
  );
  const [portalUiOverrides, setPortalUiOverrides] = useState<PortalUiOverrides>(() =>
    loadPortalUiOverrides(),
  );

  useEffect(() => {
    if (settings.aiTrainingMemory && typeof settings.aiTrainingMemory === 'object') {
      const remote = settings.aiTrainingMemory as Partial<AiTrainingMemory>;
      if (Array.isArray(remote.recipes) || Array.isArray(remote.notes)) {
        const merged = saveAiTrainingMemory({
          recipes: Array.isArray(remote.recipes) ? remote.recipes : aiTrainingMemory.recipes,
          notes: Array.isArray(remote.notes) ? remote.notes : aiTrainingMemory.notes,
        });
        setAiTrainingMemory(merged);
      }
    }
  }, [settings.aiTrainingMemory]);

  useEffect(() => {
    if (settings.portalUiOverrides && typeof settings.portalUiOverrides === 'object') {
      const normalized = savePortalUiOverrides(normalizePortalUiOverrides(settings.portalUiOverrides));
      setPortalUiOverrides(normalized);
    }
  }, [settings.portalUiOverrides]);

  const persistTrainingMemory = (next: AiTrainingMemory) => {
    const saved = saveAiTrainingMemory(next);
    setAiTrainingMemory(saved);
    void safeUpdateDoc('restaurantSettings', 'default', {
      aiTrainingMemory: saved,
      updatedAt: new Date().toISOString(),
    }).catch(() => {});
  };

  const persistPortalUiOverrides = (next: PortalUiOverrides) => {
    const saved = savePortalUiOverrides(next);
    setPortalUiOverrides(saved);
    void safeUpdateDoc('restaurantSettings', 'default', {
      portalUiOverrides: saved,
      updatedAt: new Date().toISOString(),
    }).catch(() => {});
    pushToast('success', 'Live UI update saved & synced across portals!');
  };

  const [nowMs, setNowMs] = useState(() => Date.now());
  const [aiChatBoardOpen, setAiChatBoardOpen] = useState(false);

  const adminOrderInsights = useMemo(
    () => computeAdminOrderInsights(orders, settings.prepTargetMinutes || 20, nowMs),
    [orders, settings.prepTargetMinutes, nowMs],
  );

  const trainedStockAnalysis = useMemo(
    () => computeTrainedStockAnalysis(orders, inventoryItems, aiTrainingMemory.recipes, nowMs),
    [orders, inventoryItems, aiTrainingMemory.recipes, nowMs],
  );

  const handleAdminAiActions = async (
    actions: AgentActionPayload[],
  ): Promise<AgentActionResult[]> => {
    const results: AgentActionResult[] = [];
    let latestMemory = aiTrainingMemory;
    let latestOverrides = portalUiOverrides;

    for (const act of actions) {
      if (act.type === 'navigate' && act.target) {
        const rawTarget = act.target.toLowerCase().trim();
        const aliasMap: Record<string, AdminTab> = {
          tables: 'pos',
          expenses: 'finance',
          logs: 'backend_health',
          health: 'backend_health',
          ai: 'ai_manager',
          kitchen: 'kds',
        };
        const t = (aliasMap[rawTarget] || rawTarget) as AdminTab;
        const validTabs: AdminTab[] = [
          'dashboard',
          'counter_monitor',
          'access_control',
          'departments',
          'pos',
          'orders',
          'offers',
          'waiter',
          'whatsapp_bot',
          'kds',
          'menu',
          'inventory',
          'finance',
          'staff',
          'waiters',
          'riders',
          'customers',
          'reports',
          'daily_reports',
          'ai_manager',
          'backend_health',
          'settings',
        ];
        if (validTabs.includes(t)) {
          setAiChatBoardOpen(false);
          onSelectTab(t);
          results.push({type: act.type, ok: true, summary: `Opened ${t}`});
        }
        continue;
      }

      if (act.type === 'verify_payment') {
        const matched = findBestOrderMatch(act.orderRef, orders);
        if (!matched) {
          results.push({type: act.type, ok: false, summary: 'Order not found'});
          continue;
        }
        const docId = matched.firestoreDocId || matched.id;
        const nowIso = new Date().toISOString();
        await safeUpdateDoc('orders', docId, {
          paymentStatus: 'paid',
          paymentStateNormalized: 'PAID',
          paymentVerificationStatus: 'verified',
          paymentVerifiedBy: user?.email || 'admin-ai',
          paymentVerifiedAt: nowIso,
          paidPkr: matched.totalPkr,
          remainingBalancePkr: 0,
          ...(act.transactionId ? {transactionId: act.transactionId} : {}),
          updatedAt: nowIso,
        });
        void safeSetDoc('publicOrderTracking', docId, {
          id: docId,
          orderNumber: matched.orderNumber,
          orderType: matched.orderType,
          status: matched.status,
          paymentMethod: matched.paymentMethod,
          paymentStatus: 'paid',
          paymentVerificationStatus: 'verified',
          paidPkr: matched.totalPkr,
          totalPkr: matched.totalPkr,
          updatedAt: nowIso,
        }).catch(() => {});
        results.push({
          type: act.type,
          ok: true,
          summary: `Verified payment for #${matched.orderNumber}`,
        });
        continue;
      }

      if (act.type === 'update_order_status') {
        const matched = findBestOrderMatch(act.orderRef, orders);
        if (!matched) {
          results.push({type: act.type, ok: false, summary: 'Order not found'});
          continue;
        }
        const st = (act.status || '').toLowerCase();
        if (st.includes('cancel')) {
          const docId = matched.firestoreDocId || matched.id;
          await safeUpdateDoc('orders', docId, {
            status: 'cancelled',
            updatedAt: new Date().toISOString(),
          });
          results.push({
            type: act.type,
            ok: true,
            summary: `#${matched.orderNumber} → CANCELLED`,
          });
          continue;
        }
        const targetStage =
          st.includes('prep') || st.includes('accept')
            ? 'PREPARING'
            : st.includes('ready')
              ? 'READY'
              : 'COMPLETED';
        const res = await transitionOrderStage(matched, targetStage);
        results.push({
          type: act.type,
          ok: res.ok,
          summary: res.ok ? `#${matched.orderNumber} → ${targetStage}` : res.message || 'Status update failed',
        });
        continue;
      }

      if (act.type === 'mark_table_served') {
        const matched = findBestOrderMatch(act.orderRef || act.tableNumber, orders);
        if (matched) {
          const docId = matched.firestoreDocId || matched.id;
          const nowIso = new Date().toISOString();
          await safeUpdateDoc('orders', docId, {
            isServed: true,
            servedAt: nowIso,
            servedBy: user?.email || 'admin-ai',
            updatedAt: nowIso,
          });
          results.push({
            type: act.type,
            ok: true,
            summary: `Marked ${matched.tableLabel || `#${matched.orderNumber}`} served`,
          });
        }
        continue;
      }

      if (act.type === 'update_menu_item' && act.itemName) {
        const matched = findBestMenuItemMatch(act.itemName, menuItems);
        if (!matched) {
          results.push({type: act.type, ok: false, summary: `Dish "${act.itemName}" not found`});
          continue;
        }
        const patch: Record<string, unknown> = {updatedAt: new Date().toISOString()};
        if (typeof act.pricePkr === 'number' && act.pricePkr >= 0) patch.pricePkr = act.pricePkr;
        if (typeof act.available === 'boolean') patch.available = act.available;
        await safeUpdateDoc('menuItems', matched.id, patch);
        results.push({type: act.type, ok: true, summary: `Updated ${matched.name}`});
        continue;
      }

      if (act.type === 'upsert_inventory_item' && act.stockName) {
        const existing = inventoryItems.find(
          (i) => i.name.trim().toLowerCase() === act.stockName!.trim().toLowerCase(),
        );
        const nowIso = new Date().toISOString();
        const itemId = existing?.id || `inv_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`;
        await safeSetDoc('inventoryItems', itemId, {
          id: itemId,
          name: existing?.name || act.stockName.trim(),
          category: existing?.category || 'Kitchen Stock',
          unit: act.stockUnit || existing?.unit || 'kg',
          currentStock:
            typeof act.stockQuantity === 'number' ? act.stockQuantity : existing?.currentStock ?? 0,
          minThreshold:
            typeof act.minThreshold === 'number' ? act.minThreshold : existing?.minThreshold ?? 2,
          costPerUnitPkr: existing?.costPerUnitPkr ?? 0,
          updatedAt: nowIso,
        });
        results.push({
          type: act.type,
          ok: true,
          summary: `Stock saved: ${act.stockName} (${act.stockQuantity ?? 0} ${act.stockUnit || existing?.unit || 'kg'})`,
        });
        continue;
      }

      if (act.type === 'save_recipe_rule' && act.recipeDishName && act.ingredients?.length) {
        latestMemory = upsertRecipeInMemory(latestMemory, act.recipeDishName, act.ingredients);
        persistTrainingMemory(latestMemory);
        results.push({
          type: act.type,
          ok: true,
          summary: `Trained recipe for ${act.recipeDishName} (${act.ingredients.length} ingredients)`,
        });
        continue;
      }

      if (act.type === 'save_training_note' && act.note) {
        latestMemory = addNoteToMemory(latestMemory, act.note);
        persistTrainingMemory(latestMemory);
        results.push({type: act.type, ok: true, summary: 'Saved rule to AI Brain'});
        continue;
      }

      if (act.type === 'edit_portal_ui') {
        const res = applyPortalUiEditAction(latestOverrides, act);
        if (res.ok) {
          latestOverrides = res.next;
          persistPortalUiOverrides(latestOverrides);
        }
        results.push({type: act.type, ok: res.ok, summary: res.summary});
        continue;
      }

      if (act.type === 'kitchen_print') {
        const matched = findBestOrderMatch(act.orderRef, orders);
        if (matched && printOrderReceipts) {
          void printOrderReceipts(matched, act.slipType === 'bill' ? 'customer' : 'kitchen');
          results.push({
            type: act.type,
            ok: true,
            summary: `Opened print for #${matched.orderNumber}`,
          });
        }
      }
    }
    return results;
  };

  const {isInstallable, isInstalled, isIOS, install} = usePWAInstall();
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [scanReceiptModalOpen, setScanReceiptModalOpen] = useState(false);
  const [showIOSPrompt, setShowIOSPrompt] = useState(false);
  const [closingDayBusy, setClosingDayBusy] = useState(false);

  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  const shiftDurationText = (() => {
    const startMs = toSafeDate(shiftStartedAt)?.getTime() ?? nowMs;
    const diffMin = Math.max(0, Math.floor((nowMs - startMs) / 60_000));
    const hrs = Math.floor(diffMin / 60);
    const mins = diffMin % 60;
    return `${hrs}h ${String(mins).padStart(2, '0')}m`;
  })();

  const todayKey = getKarachiDateKey();
  const staffPresentToday = attendance.filter((a) => a.dateKey === todayKey && a.status !== 'absent').length;
  const activeOrdersCount = orders.filter(
    (o) => !['completed', 'delivered', 'cancelled'].includes(o.status),
  ).length;
  const activeOffersCount = dailyOffers.filter((offer) => {
    const st = getOfferStatusLabel(offer, nowMs);
    return st === 'active' || st === 'scheduled';
  }).length;
  const pendingWaiterOrders = orders.filter(
    (o) => o.channel === 'waiter_app' && isIncomingNewOrderStatus(o.status),
  );
  const bumpedIncompleteOrders = orders.filter((o) => o.bumpedIncomplete === true);
  const [dismissedPendingWebIds, setDismissedPendingWebIds] = useState<string[]>([]);
  const [soundPickerOpen, setSoundPickerOpen] = useState(false);
  const [portalSwitcherOpen, setPortalSwitcherOpen] = useState(false);
  const activeOnlineOrderAlerts = (() => {
    const byId = new Map<string, (typeof orders)[number]>();
    for (const o of incomingWebAlerts) {
      if (o.status !== 'cancelled') byId.set(o.id, o);
    }
    for (const o of orders) {
      if (
        (o.channel === 'customer_web' || o.channel === 'whatsapp') &&
        isIncomingNewOrderStatus(o.status) &&
        !dismissedPendingWebIds.includes(o.id)
      ) {
        byId.set(o.id, o);
      }
    }
    return Array.from(byId.values()).slice(0, 6);
  })();
  const openSosCount = riderSOS.filter((s) => s.status === 'open').length;
  // Chaaron apps ki pending darkhwast Admin badge mein nazar aaye.
  const pendingApprovalsCount = (() => {
    const keys = new Set<string>();
    for (const entry of authorizedEmails) {
      if (entry.status === 'pending') keys.add((entry.email || entry.id).toLowerCase());
    }
    for (const w of waiters) {
      if (w.status === 'pending') keys.add((w.email || w.id).toLowerCase());
    }
    for (const r of riders) {
      if (r.status === 'pending') keys.add((r.email || r.id).toLowerCase());
    }
    return keys.size;
  })();
  const unreadStaffApprovalNotifications = notifications.filter(
    (n) => n.type === 'staff_approval_request' && !n.read,
  ).length;
  const pendingWaiterApprovalsCount = Math.max(
    pendingApprovalsCount,
    unreadStaffApprovalNotifications,
  );
  const activeAlarms = overdueKitchenOrders.filter((o) => !dismissedAlarmIds.includes(o.id));
  const logoSrc = safeExternalUrl(settings.logoUrl);

  // 6-State Sync Pill: Online / Offline / Sync pending / Syncing / Synced / Sync failed
  const syncPillMeta = (() => {
    if (!isOnline || syncHealthState.state === 'offline') {
      return {
        label: pendingSyncCount > 0 ? `Offline (${pendingSyncCount})` : 'Offline',
        shortLabel: 'Offline',
        title: 'Offline — displaying cached data; pending actions will sync on reconnect',
        cls: 'bg-amber-50 hover:bg-amber-100 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-300 dark:border-amber-500/40',
        icon: <WifiOff className="w-3.5 h-3.5 shrink-0" />,
      };
    }
    if (!user) {
      return {
        label: 'Online · Sign In',
        shortLabel: 'Online',
        title: 'Device is Online — Click to Sign in with Google to enable live cloud sync',
        cls: 'bg-amber-50 hover:bg-amber-100 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-300 dark:border-amber-500/40',
        icon: <Wifi className="w-3.5 h-3.5 shrink-0" />,
      };
    }
    if (syncHealthState.state === 'sync_failed' || Boolean(lastSyncError)) {
      return {
        label: pendingSyncCount > 0 ? `Sync failed (${pendingSyncCount})` : 'Sync failed',
        shortLabel: 'Failed',
        title: `Sync failed${lastSyncError ? `: ${lastSyncError}` : ''} — Click to retry`,
        cls: 'bg-red-50 hover:bg-red-100 dark:bg-rose-500/15 text-red-700 dark:text-rose-300 border-red-300 dark:border-rose-500/40',
        icon: <AlertOctagon className="w-3.5 h-3.5 shrink-0" />,
      };
    }
    if (isSyncing || syncHealthState.state === 'syncing') {
      return {
        label: pendingSyncCount > 0 ? `Syncing (${pendingSyncCount})` : 'Syncing',
        shortLabel: 'Syncing',
        title: 'Syncing queued updates with Firebase...',
        cls: 'bg-amber-50 hover:bg-amber-100 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-300 dark:border-amber-500/40',
        icon: <RefreshCw className="w-3.5 h-3.5 shrink-0 animate-spin" />,
      };
    }
    if (pendingSyncCount > 0 || syncHealthState.state === 'pending_sync') {
      return {
        label: `Sync pending (${pendingSyncCount})`,
        shortLabel: `Pending (${pendingSyncCount})`,
        title: `${pendingSyncCount} item(s) waiting to sync — Click to sync now`,
        cls: 'bg-amber-50 hover:bg-amber-100 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-300 dark:border-amber-500/40',
        icon: <Clock className="w-3.5 h-3.5 shrink-0" />,
      };
    }
    if (lastSyncedAt) {
      return {
        label: 'Synced',
        shortLabel: 'Synced',
        title: 'Online & Synced with Firebase — Click to force refresh sync',
        cls: 'bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-500/35',
        icon: <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />,
      };
    }
    return {
      label: 'Online',
      shortLabel: 'Online',
      title: 'Online — Connected to Dera Shanwari Cloud',
      cls: 'bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-500/35',
      icon: <Wifi className="w-3.5 h-3.5 shrink-0" />,
    };
  })();

  const sectionIcons: Record<AdminSectionId, React.ReactNode> = {
    home: <Home className="w-4 h-4 shrink-0" />,
    orders: <ClipboardList className="w-4 h-4 shrink-0" />,
    menu: <Utensils className="w-4 h-4 shrink-0" />,
    staff: <Users className="w-4 h-4 shrink-0" />,
    money: <Wallet className="w-4 h-4 shrink-0" />,
    settings: <Settings className="w-4 h-4 shrink-0" />,
  };

  const sectionBadges: Partial<Record<AdminSectionId, {count: number; urgent?: boolean}>> = {
    orders: {
      count: activeOrdersCount + activeAlarms.length,
      urgent: pendingWaiterOrders.length > 0 || activeAlarms.length > 0,
    },
    menu: {count: activeOffersCount},
    staff: {
      count: openSosCount + pendingWaiterApprovalsCount,
      urgent: openSosCount > 0 || pendingWaiterApprovalsCount > 0,
    },
  };

  const activeSectionId = resolveAdminSection(activeTab);
  const activeSectionDef = getAdminSectionDef(activeSectionId);

  const navGroups: NavGroup[] = [
    {
      labelEn: 'Admin',
      labelUr: 'ایڈمن',
      items: ADMIN_SECTIONS.map((sec) => {
        const badgeInfo = sectionBadges[sec.id];
        return {
          id: sec.defaultTab,
          en: sec.label,
          ur: sec.label,
          icon: sectionIcons[sec.id],
          badge: badgeInfo && badgeInfo.count > 0 ? badgeInfo.count : undefined,
          urgent: badgeInfo?.urgent,
        };
      }),
    },
  ];

  const allNavItems = navGroups.flatMap((g) => g.items);
  const currentNav =
    allNavItems.find((n) => resolveAdminSection(n.id) === activeSectionId) || allNavItems[0];

  // Clean 5-tab mobile bottom nav: Home | Orders | Menu | Money | Settings
  const mobileBottomTabs: {id: AdminTab; en: string; ur: string; icon: React.ReactNode; badge?: number; urgent?: boolean}[] = [
    {id: 'dashboard', en: 'Home', ur: 'ہوم', icon: <Home className="w-5 h-5" />},
    {
      id: 'orders',
      en: 'Orders',
      ur: 'آرڈرز',
      icon: <ClipboardList className="w-5 h-5" />,
      badge: activeOrdersCount || undefined,
      urgent: pendingWaiterOrders.length > 0 || activeOnlineOrderAlerts.length > 0,
    },
    {
      id: 'menu',
      en: 'Menu',
      ur: 'مینو',
      icon: <Utensils className="w-5 h-5" />,
      badge: activeOffersCount || undefined,
    },
    {id: 'finance', en: 'Money', ur: 'حساب', icon: <Wallet className="w-5 h-5" />},
    {id: 'settings', en: 'Settings', ur: 'ترتیبات', icon: <Settings className="w-5 h-5" />},
  ];

  const renderSidebarContent = (isDrawer = false, collapsed = false) => (
    <div className="flex flex-col h-full bg-[var(--ds-surface)]">
      {/* Brand Header */}
      <div className={`h-14 px-3 border-b border-[var(--ds-border)] flex items-center ${collapsed ? 'justify-center' : 'justify-between'} gap-2 shrink-0`}>
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="relative shrink-0">
            <img
              src={logoSrc || './branding/admin/admin-logo.svg'}
              alt="Dera Shanwari Admin"
              referrerPolicy="no-referrer"
              onError={(e) => {
                const target = e.currentTarget;
                if (!target.dataset.fallbackUsed) {
                  target.dataset.fallbackUsed = '1';
                  target.src = './branding/admin/admin-icon-192.png';
                }
              }}
              className="w-8 h-8 rounded-lg object-cover border border-[var(--ds-border)] bg-[var(--ds-primary)]"
            />
            {isOwner && (
              <span
                title="Super Admin / Owner"
                className="absolute -top-1 -end-1 w-3.5 h-3.5 rounded-full bg-[var(--ds-accent)] text-[var(--ds-accent-ink)] flex items-center justify-center"
              >
                <Crown className="w-2.5 h-2.5" />
              </span>
            )}
          </div>
          {!collapsed && (
            <div className="min-w-0">
              <div className="font-bold text-[13px] leading-tight text-[var(--ds-text)] truncate">
                {settings.name}
              </div>
              <div className="text-xs text-[var(--ds-accent-text)] truncate">
                {isOwner ? 'Admin' : adminProfile?.role || 'Staff'}
              </div>
            </div>
          )}
        </div>

        {isDrawer && (
          <button
            type="button"
            onClick={() => setMobileNavOpen(false)}
            aria-label="Close navigation"
            className="w-8 h-8 rounded-lg border border-stone-200 dark:border-slate-700 text-slate-500 dark:text-slate-300 hover:bg-stone-100 dark:hover:bg-slate-800 flex items-center justify-center shrink-0 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        )}

        {!isDrawer && !collapsed && (
          <button
            type="button"
            onClick={() => setSidebarCollapsed(true)}
            title="Collapse sidebar"
            className="w-7 h-7 rounded-md text-slate-500 dark:text-slate-400 hover:bg-stone-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white flex items-center justify-center shrink-0 cursor-pointer"
          >
            <PanelLeftClose className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* Expand button when collapsed */}
      {!isDrawer && collapsed && (
        <div className="px-2 pt-2 flex justify-center">
          <button
            type="button"
            onClick={() => setSidebarCollapsed(false)}
            title="Expand sidebar"
            className="w-9 h-8 rounded-lg text-slate-500 dark:text-slate-400 hover:bg-stone-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white flex items-center justify-center cursor-pointer"
          >
            <PanelLeftOpen className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Grouped Navigation */}
      <nav className="flex-1 overflow-y-auto px-2.5 py-3 space-y-4">
        {navGroups.map((group) => (
          <div key={group.labelEn} className="space-y-0.5">
            {!collapsed && (
              <div className="px-2.5 pb-1 text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                {t(group.labelEn, group.labelUr, language)}
              </div>
            )}
            {group.items.map((item) => {
              const isActive = !aiChatBoardOpen && resolveAdminSection(item.id) === activeSectionId;
              return (
                <button
                  key={item.id}
                  type="button"
                  title={collapsed ? t(item.en, item.ur, language) : undefined}
                  onClick={() => {
                    setAiChatBoardOpen(false);
                    onSelectTab(item.id);
                    setMobileNavOpen(false);
                  }}
                  className={`relative w-full h-10 ${collapsed ? 'px-0 justify-center' : 'px-2.5 justify-between'} rounded-xl text-[13px] flex items-center gap-2 transition-colors cursor-pointer ${
                    isActive
                      ? 'text-[var(--ds-primary-text)] font-semibold border border-transparent'
                      : 'text-[var(--ds-text-muted)] font-medium hover:bg-[var(--ds-surface-2)] hover:text-[var(--ds-text)] border border-transparent'
                  }`}
                >
                  {isActive && (
                    <motion.span
                      layoutId={isDrawer ? 'admin-drawer-active' : 'admin-sidebar-active'}
                      transition={DS_SPRING_SNAPPY}
                      className="absolute inset-0 rounded-xl bg-[var(--ds-primary)] shadow-xs"
                      aria-hidden="true"
                    />
                  )}
                  <span className={`relative z-10 flex items-center gap-2.5 min-w-0 ${collapsed ? 'justify-center' : ''}`}>
                    <span className={isActive ? 'text-[var(--ds-accent)]' : 'text-[var(--ds-text-muted)]'}>
                      {item.icon}
                    </span>
                    {!collapsed && <span className="truncate">{t(item.en, item.ur, language)}</span>}
                  </span>
                  {!collapsed && item.badge ? (
                    <span
                      className={`px-1.5 py-0.5 text-[11px] leading-none font-semibold rounded-md tabular-nums shrink-0 ${
                        item.urgent
                          ? 'bg-[var(--ds-danger)] text-white'
                          : isActive
                            ? 'bg-[var(--ds-accent)] text-[var(--ds-accent-ink)]'
                            : 'bg-[var(--ds-surface-2)] text-[var(--ds-text-muted)]'
                      }`}
                    >
                      {item.badge > 99 ? '99+' : item.badge}
                    </span>
                  ) : null}
                  {collapsed && item.badge && item.urgent ? (
                    <span className="absolute top-1.5 end-1.5 w-2 h-2 rounded-full bg-[var(--ds-danger)]" />
                  ) : null}
                </button>
              );
            })}
            {/* Dedicated Full-Screen AI Chat Board Nav Button */}
            <button
              type="button"
              data-testid="admin-sidebar-ai-chat"
              title={collapsed ? 'AI Chat Board' : undefined}
              onClick={() => {
                setAiChatBoardOpen(true);
                setMobileNavOpen(false);
              }}
              className={`relative w-full h-10 ${collapsed ? 'px-0 justify-center' : 'px-2.5 justify-between'} rounded-xl text-[13px] flex items-center gap-2 transition-colors cursor-pointer ${
                aiChatBoardOpen
                  ? 'text-[var(--ds-primary-text)] font-semibold border border-transparent'
                  : 'text-[var(--ds-text-muted)] font-medium hover:bg-[var(--ds-surface-2)] hover:text-[var(--ds-text)] border border-transparent'
              }`}
            >
              {aiChatBoardOpen && (
                <motion.span
                  layoutId={isDrawer ? 'admin-drawer-active' : 'admin-sidebar-active'}
                  transition={DS_SPRING_SNAPPY}
                  className="absolute inset-0 rounded-xl bg-[var(--ds-primary)] shadow-xs"
                  aria-hidden="true"
                />
              )}
              <span className={`relative z-10 flex items-center gap-2.5 min-w-0 ${collapsed ? 'justify-center' : ''}`}>
                <span className={aiChatBoardOpen ? 'text-[var(--ds-accent)]' : 'text-[var(--ds-accent-text)]'}>
                  <Sparkles className="w-4 h-4 shrink-0" />
                </span>
                {!collapsed && <span className="truncate">{t('AI Chat Board', 'اے آئی چیٹ بورڈ', language)}</span>}
              </span>
            </button>
          </div>
        ))}
      </nav>

      {/* Compact Footer Utilities */}
      <div className="p-2.5 border-t border-[var(--ds-border)] space-y-2 bg-[var(--ds-surface-2)] shrink-0">
        {!collapsed ? (
          <>
            <ThemeSegmentedControl className="w-full" />
            <button
              type="button"
              disabled={closingDayBusy}
              onClick={async () => {
                if (closingDayBusy) return;
                setClosingDayBusy(true);
                try {
                  await closeCurrentBusinessDay(true);
                  setMobileNavOpen(false);
                } finally {
                  setClosingDayBusy(false);
                }
              }}
              className="w-full h-8 px-2.5 rounded-lg bg-amber-50 hover:bg-amber-100 dark:bg-amber-500/15 dark:hover:bg-amber-500/25 border border-amber-300 dark:border-amber-500/40 text-amber-900 dark:text-amber-200 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 transition"
            >
              <FileText className="w-3.5 h-3.5 shrink-0" />
              <span>{closingDayBusy ? 'Closing Day...' : 'Close Day & Reset'}</span>
            </button>

            <div className="grid grid-cols-2 gap-1.5">
              {onOpenCounterApp && (
                <button
                  type="button"
                  onClick={() => {
                    setMobileNavOpen(false);
                    onOpenCounterApp();
                  }}
                  className="col-span-2 h-8 px-2 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-amber-500 dark:hover:bg-amber-400 text-white dark:text-slate-950 text-[11px] font-bold flex items-center justify-center gap-1.5 cursor-pointer transition"
                >
                  <ClipboardList className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">Open Counter App (POS)</span>
                </button>
              )}
              {onOpenRiderApp && (
                <button
                  type="button"
                  onClick={() => {
                    setMobileNavOpen(false);
                    onOpenRiderApp();
                  }}
                  className="h-8 px-2 rounded-lg bg-white dark:bg-slate-800 hover:bg-stone-50 dark:hover:bg-slate-700 border border-stone-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 text-[11px] font-semibold flex items-center justify-center gap-1 cursor-pointer transition"
                >
                  <Truck className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                  <span className="truncate">Rider App</span>
                </button>
              )}
              {onOpenCustomerStorefront && (
                <button
                  type="button"
                  onClick={() => {
                    setMobileNavOpen(false);
                    onOpenCustomerStorefront();
                  }}
                  className="h-8 px-2 rounded-lg bg-white dark:bg-slate-800 hover:bg-stone-50 dark:hover:bg-slate-700 border border-stone-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 text-[11px] font-semibold flex items-center justify-center gap-1 cursor-pointer transition"
                >
                  <Store className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <span className="truncate">Customer</span>
                </button>
              )}
              {(onSwitchPortal || onOpenCustomerStorefront || onOpenCounterApp || onOpenRiderApp) && (
                <button
                  type="button"
                  data-testid="admin-switch-app-btn"
                  onClick={() => {
                    setMobileNavOpen(false);
                    setPortalSwitcherOpen(true);
                  }}
                  className="col-span-2 h-8 px-2 rounded-lg bg-white dark:bg-slate-800 hover:bg-stone-50 dark:hover:bg-slate-700 border border-stone-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 text-[11px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition"
                >
                  <LayoutGrid className="w-3.5 h-3.5 text-[var(--ds-accent-text)] shrink-0" />
                  <span className="truncate">Switch App (All Portals)</span>
                </button>
              )}
            </div>

            {!isInstalled && isInstallable && (
              <button
                type="button"
                onClick={install}
                className="w-full h-8 px-2.5 rounded-lg bg-amber-50 dark:bg-amber-500/15 hover:bg-amber-100 border border-amber-200 dark:border-amber-500/30 text-amber-800 dark:text-amber-300 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition"
              >
                <Download className="w-3.5 h-3.5 shrink-0" />
                <span>Install Admin App</span>
              </button>
            )}
            {!isInstalled && !isInstallable && isIOS && (
              <button
                type="button"
                onClick={() => setShowIOSPrompt(true)}
                className="w-full h-8 px-2.5 rounded-lg border border-stone-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 shrink-0" />
                <span>Install on iOS</span>
              </button>
            )}

            <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-800/90 border border-stone-200 dark:border-slate-700 text-xs">
              <span className="truncate text-slate-600 dark:text-slate-300 font-medium">
                {user?.email || adminProfile?.email || 'Super Admin'}
              </span>
              <button
                type="button"
                onClick={logout}
                title="Sign out"
                className="w-7 h-7 rounded-md hover:bg-red-50 dark:hover:bg-rose-500/20 text-slate-500 dark:text-slate-300 hover:text-red-600 dark:hover:text-rose-300 flex items-center justify-center cursor-pointer shrink-0 transition"
              >
                <LogOut className="w-3.5 h-3.5" />
              </button>
            </div>
          </>
        ) : (
          <div className="flex flex-col items-center gap-1.5">
            <button
              type="button"
              onClick={logout}
              title="Sign out"
              className="w-9 h-8 rounded-lg hover:bg-red-50 dark:hover:bg-rose-500/20 text-slate-500 dark:text-slate-300 hover:text-red-600 flex items-center justify-center cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        )}
      </div>
    </div>
  );

  return (
    <AdminNavigationContext.Provider value={onSelectTab}>
      <div className="admin-surface staff-portal-root min-h-screen bg-[var(--ds-bg)] text-[var(--ds-text)] flex overflow-x-clip transition-colors duration-200">
        {/* Desktop Sidebar */}
        <aside
          className={`hidden lg:block shrink-0 border-e border-[var(--ds-border)] sticky top-0 h-screen no-print transition-all duration-200 ${
            sidebarCollapsed ? 'w-16' : 'w-60'
          }`}
        >
          {renderSidebarContent(false, sidebarCollapsed)}
        </aside>

        {/* Mobile Slide-Over Drawer */}
        <AnimatePresence>
          {mobileNavOpen && (
            <div className="fixed inset-0 z-50 lg:hidden flex no-print">
              <motion.div
                initial={{opacity: 0}}
                animate={{opacity: 1}}
                exit={{opacity: 0}}
                transition={{duration: 0.18}}
                className="fixed inset-0 bg-slate-950/60 backdrop-blur-[2px]"
                onClick={() => setMobileNavOpen(false)}
              />
              <motion.aside
                initial={{x: '-100%'}}
                animate={{x: 0}}
                exit={{x: '-100%'}}
                transition={{duration: 0.26, ease: DS_EASE}}
                className="relative w-68 max-w-[84vw] border-e border-slate-200 dark:border-slate-800 h-full z-10 shadow-2xl overflow-hidden"
              >
                {renderSidebarContent(true, false)}
              </motion.aside>
            </div>
          )}
        </AnimatePresence>

        {/* Main Content Shell */}
        <div className="flex-1 min-w-0 flex flex-col">
          {/* Executive 3-Zone Glassmorphic Header */}
          <header className="sticky top-0 z-30 ds-glass-header border-b px-2.5 sm:px-5 min-h-14 py-1.5 flex flex-wrap items-center justify-between gap-1.5 sm:gap-2 no-print">
            {/* Left: Top-Left Exit Button + Mobile Drawer Toggle + Page Title + Shift */}
            <div className="flex items-center gap-1.5 sm:gap-2 min-w-0 flex-1 overflow-hidden">
              <PortalExitButton onClick={onOpenCustomerStorefront} compact />
              <button
                type="button"
                onClick={() => setMobileNavOpen(true)}
                className="lg:hidden ds-glass-btn w-9 h-9 sm:w-auto sm:px-2.5 rounded-xl text-[var(--ds-text)] flex items-center justify-center gap-1.5 cursor-pointer shrink-0 font-semibold text-xs"
                aria-label="Open navigation menu"
              >
                <Menu className="w-4 h-4 shrink-0" />
                <span className="hidden sm:inline">Menu</span>
              </button>

              <div className="min-w-0 flex items-center gap-2.5 overflow-hidden">
                <h1 className="hidden sm:block text-sm sm:text-base font-bold text-[var(--ds-text)] truncate min-w-0">
                  {currentNav ? t(currentNav.en, currentNav.ur, language) : 'Admin'}
                </h1>
                <button
                  type="button"
                  onClick={() => onSelectTab('finance')}
                  className="hidden md:inline-flex items-center gap-1.5 h-6 px-2 rounded-md bg-[var(--ds-surface-2)] border border-[var(--ds-border)] text-[var(--ds-text-muted)] text-[11px] font-semibold tabular-nums whitespace-nowrap shrink-0 cursor-pointer hover:text-[var(--ds-text)] transition"
                  title="Open Cash Shift & Register"
                >
                  <span>Shift {shiftDurationText}</span>
                </button>
              </div>
            </div>

            {/* Right: 6-State Sync Pill + Utilities */}
            <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => {
                  if (!isOnline) {
                    pushToast('warning', 'Device is offline. Monitoring will resume when internet returns.');
                  } else if (!user) {
                    void signInWithGoogle();
                  } else {
                    void flushSyncQueue(true);
                  }
                }}
                title={syncPillMeta.title}
                className={`h-8 max-w-[92px] sm:max-w-none px-2 sm:px-2.5 rounded-lg flex items-center justify-center gap-1 sm:gap-1.5 border text-[11px] font-semibold shrink-0 cursor-pointer transition tabular-nums truncate ${syncPillMeta.cls}`}
              >
                {syncPillMeta.icon}
                <span className="hidden sm:inline truncate">{syncPillMeta.label}</span>
                <span className="sm:hidden truncate">{syncPillMeta.shortLabel}</span>
              </button>

              {/* Custom Alert Bell & System Notifications */}
              <button
                type="button"
                data-testid="admin-bell-sound-btn"
                onClick={() => {
                  unlockAudio();
                  setSoundPickerOpen(true);
                  if (notificationPermission !== 'granted') {
                    void enableSystemNotifications();
                  }
                }}
                title="Custom Order Notification Sounds & Alerts"
                aria-label="Custom Order Notification Sounds & Alerts"
                className={`relative w-8 h-8 rounded-lg border flex items-center justify-center transition cursor-pointer shrink-0 ${
                  notificationPermission === 'granted'
                    ? 'bg-emerald-50 dark:bg-emerald-500/15 border-emerald-200 dark:border-emerald-500/40 text-emerald-700 dark:text-emerald-300'
                    : 'bg-amber-50 dark:bg-amber-500/15 border-amber-300 dark:border-amber-500/40 text-amber-700 dark:text-amber-300 hover:bg-amber-100'
                }`}
              >
                {notificationPermission === 'granted' ? (
                  <BellRing className="w-3.5 h-3.5" />
                ) : (
                  <Bell className="w-3.5 h-3.5" />
                )}
              </button>

              {/* Quick Riders Management Button (visible md+, accessible via bottom/drawer nav on mobile) */}
              <button
                type="button"
                data-testid="admin-header-riders-btn"
                onClick={() => onSelectTab('riders')}
                title="Manage Riders (Approve, Edit, Rename, Delete)"
                className={`hidden md:inline-flex h-8 px-2.5 rounded-lg border text-xs font-semibold items-center gap-1.5 transition cursor-pointer shrink-0 whitespace-nowrap ${
                  activeTab === 'riders'
                    ? 'bg-[var(--ds-primary)] border-[var(--ds-primary)] text-[var(--ds-primary-text)]'
                    : 'ds-glass-btn text-[var(--ds-text)] hover:border-[var(--ds-accent)]'
                }`}
              >
                <Truck className="w-3.5 h-3.5 shrink-0" />
                <span>Riders</span>
              </button>

              {/* Receipt Scanner */}
              <button
                type="button"
                onClick={() => setScanReceiptModalOpen(true)}
                title="Scan / Lookup Receipt Code"
                aria-label="Scan or Lookup Receipt Code"
                className="hidden sm:flex ds-glass-btn w-8 h-8 rounded-lg text-[var(--ds-text)] items-center justify-center transition cursor-pointer shrink-0"
              >
                <QrCode className="w-3.5 h-3.5" />
              </button>

              {!audioUnlocked && (
                <button
                  type="button"
                  onClick={() => {
                    unlockAudio();
                    playAlertSound('new_order');
                  }}
                  className="hidden md:flex w-8 h-8 rounded-lg bg-amber-50 dark:bg-amber-500/15 border border-amber-300 dark:border-amber-500/40 text-amber-700 dark:text-amber-300 items-center justify-center cursor-pointer shrink-0"
                  title="Click once to enable audible kitchen alerts"
                  aria-label="Enable audible kitchen alerts"
                >
                  <Volume2 className="w-3.5 h-3.5" />
                </button>
              )}

              <ThemeToggleButton
                defaultMode="light"
                className="ds-glass-btn inline-flex items-center justify-center w-8 h-8 rounded-lg transition cursor-pointer shrink-0 text-[var(--ds-text)] dark:text-amber-300"
              />

              <button
                type="button"
                onClick={() => setLanguage(language === 'en' ? 'ur' : 'en')}
                title={language === 'en' ? 'Switch to Urdu' : 'Switch to English'}
                aria-label={language === 'en' ? 'Switch to Urdu' : 'Switch to English'}
                className="ds-glass-btn h-8 px-2 rounded-lg text-xs font-semibold text-[var(--ds-text)] flex items-center justify-center gap-1 whitespace-nowrap cursor-pointer shrink-0"
              >
                <Languages className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                <span className="hidden sm:inline">{language === 'en' ? 'اردو' : 'EN'}</span>
              </button>
            </div>
          </header>

          {/* Offline / Disconnected Cloud Sync Info Bar */}
          {(!isOnline || !user) && (
            <div className="bg-amber-50 dark:bg-amber-500/15 border-b border-amber-200 dark:border-amber-500/35 px-3 sm:px-5 py-2 flex flex-wrap items-center justify-between gap-2 text-xs no-print">
              <div className="flex items-center gap-2 text-amber-900 dark:text-amber-100 min-w-0">
                {!isOnline ? (
                  <WifiOff className="w-4 h-4 text-amber-600 dark:text-amber-300 shrink-0" />
                ) : (
                  <RefreshCw className="w-4 h-4 text-amber-600 dark:text-amber-300 shrink-0" />
                )}
                <span className="font-medium leading-snug">
                  {!isOnline
                    ? `Offline Mode${pendingSyncCount > 0 ? ` · ${pendingSyncCount} item(s) queued locally — auto-syncs on reconnect` : ' · Displaying cached snapshot — sensitive actions require internet confirmation'}`
                    : `Live Order Sync Paused — Sign in with your verified Super Admin Google account to receive live Customer & Waiter orders${pendingSyncCount > 0 ? ` and sync ${pendingSyncCount} queued item(s)` : ''}.`}
                </span>
              </div>
              {isOnline && !user && (
                <button
                  type="button"
                  onClick={signInWithGoogle}
                  className="h-7 px-3 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-semibold text-xs cursor-pointer shrink-0"
                >
                  Sign In with Google
                </button>
              )}
            </div>
          )}

          {/* Compact Kitchen Overdue Alert Strip */}
          {activeAlarms.length > 0 && (
            <div className="bg-red-50 dark:bg-rose-950/90 border-b border-red-200 dark:border-rose-500/40 px-3 sm:px-5 py-1.5 flex items-center justify-between gap-2 no-print">
              <div className="flex items-center gap-1.5 text-xs text-red-900 dark:text-rose-100 min-w-0">
                <AlertOctagon className="w-3.5 h-3.5 text-red-600 dark:text-rose-400 shrink-0" />
                <span className="font-bold truncate">
                  Delayed ({settings.prepTargetMinutes || 20}m+): {activeAlarms.map((o) => o.orderNumber).join(', ')}
                </span>
              </div>
              <button
                type="button"
                onClick={() => activeAlarms.forEach((o) => dismissKitchenAlarm(o.id))}
                className="h-6 px-2 rounded-md bg-white dark:bg-rose-900/60 border border-red-200 dark:border-rose-700 text-red-800 dark:text-rose-200 text-[11px] font-semibold cursor-pointer shrink-0"
              >
                Dismiss
              </button>
            </div>
          )}

          {/* Read-Only Monitoring Alert: Pending Waiter Orders Awaiting Counter */}
          {pendingWaiterOrders.length > 0 && (
            <div className="bg-amber-50 dark:bg-amber-950/90 border-b border-amber-200 dark:border-amber-500/40 px-3 sm:px-5 py-2 flex flex-wrap items-center justify-between gap-2 no-print">
              <div className="flex items-center gap-2 text-xs text-amber-900 dark:text-amber-100 min-w-0">
                <Sparkles className="w-4 h-4 text-amber-600 dark:text-amber-300 shrink-0" />
                <div className="min-w-0">
                  <span className="font-bold">
                    {pendingWaiterOrders.length} Waiter Order{pendingWaiterOrders.length > 1 ? 's' : ''} Waiting at Counter:{' '}
                  </span>
                  <span className="break-words">
                    {pendingWaiterOrders
                      .map((o) => `${o.orderNumber} (${o.tableLabel || 'Dine-In'}, Rs ${o.totalPkr})`)
                      .join(' · ')}
                  </span>
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => onSelectTab('counter_monitor')}
                  className="h-7 px-2.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold cursor-pointer"
                >
                  Monitor Waiters
                </button>
                <button
                  type="button"
                  onClick={() => onSelectTab('orders')}
                  className="h-7 px-2.5 rounded-lg bg-white dark:bg-slate-900 border border-amber-300 dark:border-amber-500/40 text-amber-900 dark:text-amber-200 text-xs font-semibold cursor-pointer"
                >
                  Inspect Orders
                </button>
              </div>
            </div>
          )}

          {/* Read-Only Monitoring Alert: Incoming Customer Online Orders */}
          {activeOnlineOrderAlerts.length > 0 && (
            <div className="bg-emerald-50 dark:bg-emerald-950/95 border-b border-emerald-200 dark:border-emerald-500/50 px-3 sm:px-5 py-2 flex flex-wrap items-center justify-between gap-2 no-print">
              <div className="flex items-center gap-2 text-xs text-emerald-900 dark:text-emerald-100 min-w-0">
                <Store className="w-4 h-4 text-emerald-600 dark:text-emerald-300 shrink-0" />
                <div className="min-w-0">
                  <span className="font-bold">New Online Order in Counter Queue ({activeOnlineOrderAlerts.length}): </span>
                  <span className="break-words font-medium">
                    {activeOnlineOrderAlerts
                      .map(
                        (o) =>
                          `${o.orderNumber} · ${o.tableLabel ? `${o.tableLabel}${o.guestCount ? ` (${o.guestCount}g)` : ''}` : o.customerName || 'Customer'} · Rs ${o.totalPkr}`,
                      )
                      .join(' | ')}
                  </span>
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => onSelectTab('orders')}
                  className="h-7 px-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer"
                >
                  Inspect in Orders
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const ids = activeOnlineOrderAlerts.map((o) => o.id);
                    ids.forEach((id) => dismissIncomingWebAlert(id));
                    setDismissedPendingWebIds((prev) => Array.from(new Set([...prev, ...ids])));
                  }}
                  className="w-7 h-7 rounded-lg bg-white dark:bg-slate-900 border border-emerald-200 dark:border-slate-700 text-emerald-700 dark:text-emerald-200 flex items-center justify-center cursor-pointer"
                  title="Dismiss banner"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}

          {/* BUMP / INCOMPLETE Counter Exception Alert Banner */}
          {bumpedIncompleteOrders.length > 0 && (
            <div className="bg-red-50 dark:bg-rose-950/90 border-b border-red-200 dark:border-rose-500/50 px-3 sm:px-5 py-2 flex flex-wrap items-center justify-between gap-2 no-print">
              <div className="flex items-center gap-2 text-xs text-red-900 dark:text-rose-100 min-w-0">
                <AlertOctagon className="w-4 h-4 text-red-600 dark:text-rose-300 shrink-0" />
                <div className="min-w-0">
                  <span className="font-bold">
                    {bumpedIncompleteOrders.length} BUMP / INCOMPLETE Exception{bumpedIncompleteOrders.length > 1 ? 's' : ''} Pending Admin Review:{' '}
                  </span>
                  <span className="break-words font-medium">
                    {bumpedIncompleteOrders
                      .slice(0, 4)
                      .map((o) => `${o.orderNumber} (${(o.incompleteReason || 'exception').replace(/_/g, ' ')})`)
                      .join(' · ')}
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => onSelectTab('orders')}
                className="h-7 px-3 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold cursor-pointer shrink-0"
              >
                Review &amp; Resolve
              </button>
            </div>
          )}

          {/* Main Workspace Canvas */}
          <main className="flex-1 min-w-0 overflow-x-clip px-3 pt-3.5 pb-24 sm:px-5 sm:pt-4 lg:p-5 max-w-[1600px] w-full mx-auto space-y-4">
            {activeSectionDef.subTabs.length > 1 && (
              <div
                role="tablist"
                aria-label={`${activeSectionDef.label} views`}
                className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1 border-b border-[var(--ds-border)]"
              >
                {activeSectionDef.subTabs.map((sub) => {
                  const subActive =
                    activeTab === sub.id || (activeTab === 'pos' && sub.id === 'dashboard');
                  return (
                    <button
                      key={sub.id}
                      type="button"
                      role="tab"
                      aria-selected={subActive}
                      onClick={() => onSelectTab(sub.id)}
                      className={`relative min-h-[40px] px-3.5 rounded-xl text-xs font-bold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                        subActive
                          ? 'ds-pill-active text-white'
                          : 'ds-glass-btn text-[var(--ds-text-muted)] hover:text-[var(--ds-text)]'
                      }`}
                    >
                      {subActive && (
                        <motion.span
                          layoutId="admin-subtab-active"
                          transition={DS_SPRING_SNAPPY}
                          className="absolute inset-0 rounded-xl bg-[var(--ds-accent)] shadow-sm"
                          aria-hidden="true"
                        />
                      )}
                      <span className="relative z-10">{sub.label}</span>
                    </button>
                  );
                })}
              </div>
            )}
            {aiChatBoardOpen ? (
              <PortalAiChatBot
                portal="admin"
                mode="board"
                language={language}
                boardClassName="h-[calc(100dvh-156px)] lg:h-[calc(100dvh-116px)] min-h-[480px]"
                boardSummaryBar={
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="px-2.5 py-1 rounded-lg bg-[var(--ds-accent-soft)] text-[var(--ds-accent-text)] font-extrabold tabular-nums">
                        Today: {adminOrderInsights.todayTotalOrders} Orders
                      </span>
                      <span className="px-2 py-1 rounded-lg bg-[var(--ds-surface)] border border-[var(--ds-border)] font-bold tabular-nums">
                        Late: {adminOrderInsights.lateOrders.length}
                      </span>
                      <span className="px-2 py-1 rounded-lg bg-[var(--ds-surface)] border border-[var(--ds-border)] font-bold tabular-nums">
                        Recipes: {aiTrainingMemory.recipes.length}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setAiChatBoardOpen(false)}
                      className="px-2.5 py-1 rounded-lg bg-[var(--ds-surface)] border border-[var(--ds-border)] font-bold text-[11px] cursor-pointer"
                    >
                      Dashboard
                    </button>
                  </div>
                }
                onExecuteActions={handleAdminAiActions}
                portalUiOverrides={portalUiOverrides}
                adminControls={{
                  trainingMemory: aiTrainingMemory,
                  onDeleteRecipe: (id) =>
                    persistTrainingMemory({
                      ...aiTrainingMemory,
                      recipes: aiTrainingMemory.recipes.filter((r) => r.id !== id),
                    }),
                  onDeleteNote: (id) =>
                    persistTrainingMemory({
                      ...aiTrainingMemory,
                      notes: aiTrainingMemory.notes.filter((n) => n.id !== id),
                    }),
                  portalUiOverrides,
                  onSavePortalUiOverrides: persistPortalUiOverrides,
                }}
                context={{
                  restaurant: settings.name,
                  activeOrders: activeOrdersCount,
                  delayedKitchenOrders: activeAlarms.length,
                  pendingWaiterOrders: pendingWaiterOrders.length,
                  incomingOnlineOrders: activeOnlineOrderAlerts.length,
                  bumpedExceptions: bumpedIncompleteOrders.length,
                  activeOffers: activeOffersCount,
                  staffPresentToday,
                  openRiderSOS: openSosCount,
                  pendingWaiterApprovals: pendingWaiterApprovalsCount,
                  online: isOnline,
                  pendingSyncCount,
                  currentSection: activeTab,
                  orderInsights: adminOrderInsights,
                  trainedStockAnalysis,
                  trainingMemory: aiTrainingMemory,
                  inventorySummary: inventoryItems.slice(0, 35).map((i) => ({
                    name: i.name,
                    stock: i.currentStock,
                    unit: i.unit,
                    min: i.minThreshold,
                  })),
                  portalUiOverrides,
                  watchdogErrorsCount: loadRuntimeErrors().length,
                  recentOrders: orders
                    .filter((o) => !o.deletedAt)
                    .slice(0, 15)
                    .map((o) => ({
                      orderNumber: o.orderNumber,
                      channel: o.channel,
                      status: o.status,
                      totalPkr: o.totalPkr,
                      paymentStatus: o.paymentStatus,
                      paymentVerificationStatus: o.paymentVerificationStatus || null,
                      customer: o.customerName || o.tableLabel || null,
                    })),
                }}
              />
            ) : (
              <AnimatePresence mode="wait" initial={false}>
                <motion.div
                  key={activeTab}
                  initial={{opacity: 0, y: 8}}
                  animate={{opacity: 1, y: 0}}
                  exit={{opacity: 0, y: -4}}
                  transition={{duration: 0.2, ease: DS_EASE}}
                >
                  {children}
                </motion.div>
              </AnimatePresence>
            )}
          </main>
        </div>

        {/* Fixed Mobile-First 6-Tab Bottom Navigation Bar: Home | Orders | AI Chat | Menu | Money | Settings */}
        <nav
          aria-label="Mobile primary navigation"
          className="lg:hidden fixed bottom-0 inset-x-0 z-30 h-16 bg-[var(--ds-surface)] border-t border-[var(--ds-border)] shadow-[0_-2px_10px_rgba(0,0,0,0.06)] grid grid-cols-6 px-0.5 pb-safe no-print"
        >
          {mobileBottomTabs.slice(0, 2).map((item) => {
            const isActive = !aiChatBoardOpen && resolveAdminSection(item.id) === activeSectionId;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setAiChatBoardOpen(false);
                  onSelectTab(item.id);
                }}
                className={`relative flex flex-col items-center justify-center gap-1 text-[10px] font-bold cursor-pointer transition ${
                  isActive
                    ? 'text-orange-700 dark:text-orange-400'
                    : 'text-[var(--ds-text-muted)] hover:text-[var(--ds-text)]'
                }`}
              >
                {isActive && (
                  <motion.span
                    layoutId="admin-mobile-nav-active"
                    transition={DS_SPRING_SNAPPY}
                    className="absolute top-0 inset-x-3 h-[3px] rounded-b-full bg-orange-700 dark:bg-orange-500"
                  />
                )}
                <span className="relative">
                  {item.icon}
                  {item.badge ? (
                    <span
                      className={`absolute -top-1.5 -end-2.5 px-1 min-w-[16px] h-4 rounded-full text-[9px] font-bold flex items-center justify-center tabular-nums ${
                        item.urgent
                          ? 'bg-[var(--ds-danger)] text-white'
                          : 'bg-[var(--ds-primary)] text-[var(--ds-primary-text)]'
                      }`}
                    >
                      {item.badge > 99 ? '99+' : item.badge}
                    </span>
                  ) : null}
                </span>
                <span className="truncate max-w-full">{t(item.en, item.ur, language)}</span>
              </button>
            );
          })}

          {/* Dedicated AI Chat Board Tab */}
          <button
            type="button"
            data-testid="admin-nav-ai-chat"
            onClick={() => setAiChatBoardOpen(true)}
            className={`relative flex flex-col items-center justify-center gap-1 text-[10px] font-bold cursor-pointer transition ${
              aiChatBoardOpen
                ? 'text-orange-700 dark:text-orange-400'
                : 'text-[var(--ds-text-muted)] hover:text-[var(--ds-text)]'
            }`}
          >
            {aiChatBoardOpen && (
              <motion.span
                layoutId="admin-mobile-nav-active"
                transition={DS_SPRING_SNAPPY}
                className="absolute top-0 inset-x-3 h-[3px] rounded-b-full bg-orange-700 dark:bg-orange-500"
              />
            )}
            <Sparkles className="w-5 h-5" />
            <span className="truncate max-w-full">{t('AI Chat', 'اے آئی', language)}</span>
          </button>

          {mobileBottomTabs.slice(2).map((item) => {
            const isActive = !aiChatBoardOpen && resolveAdminSection(item.id) === activeSectionId;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setAiChatBoardOpen(false);
                  onSelectTab(item.id);
                }}
                className={`relative flex flex-col items-center justify-center gap-1 text-[10px] font-bold cursor-pointer transition ${
                  isActive
                    ? 'text-orange-700 dark:text-orange-400'
                    : 'text-[var(--ds-text-muted)] hover:text-[var(--ds-text)]'
                }`}
              >
                {isActive && (
                  <motion.span
                    layoutId="admin-mobile-nav-active"
                    transition={DS_SPRING_SNAPPY}
                    className="absolute top-0 inset-x-3 h-[3px] rounded-b-full bg-orange-700 dark:bg-orange-500"
                  />
                )}
                <span className="relative">
                  {item.icon}
                  {item.badge ? (
                    <span
                      className={`absolute -top-1.5 -end-2.5 px-1 min-w-[16px] h-4 rounded-full text-[9px] font-bold flex items-center justify-center tabular-nums ${
                        item.urgent
                          ? 'bg-[var(--ds-danger)] text-white'
                          : 'bg-[var(--ds-primary)] text-[var(--ds-primary-text)]'
                      }`}
                    >
                      {item.badge > 99 ? '99+' : item.badge}
                    </span>
                  ) : null}
                </span>
                <span className="truncate max-w-full">{t(item.en, item.ur, language)}</span>
              </button>
            );
          })}
        </nav>

        {/* Toast Notifications */}
        {toasts.length > 0 && (
          <div className="fixed top-16 sm:top-auto sm:bottom-4 inset-x-3 sm:inset-x-auto sm:end-4 z-40 space-y-2 sm:max-w-sm sm:w-full no-print">
            {toasts.map((toast) => (
              <div
                key={toast.id}
                className={`bg-white dark:bg-slate-900 shadow-lg rounded-xl px-3.5 py-2.5 text-xs font-medium flex items-center justify-between gap-2.5 border ${
                  toast.type === 'error'
                    ? 'border-red-300 dark:border-rose-500/50 text-red-800 dark:text-rose-100'
                    : toast.type === 'warning'
                      ? 'border-amber-300 dark:border-amber-500/50 text-amber-800 dark:text-amber-100'
                      : toast.type === 'success'
                        ? 'border-emerald-300 dark:border-emerald-500/50 text-emerald-800 dark:text-emerald-100'
                        : 'border-amber-200 dark:border-amber-500/40 text-slate-900 dark:text-slate-100'
                }`}
              >
                <span className="min-w-0 break-words">{toast.text}</span>
                <button
                  type="button"
                  onClick={() => dismissToast(toast.id)}
                  className="text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white shrink-0 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}

        {showIOSPrompt && (
          <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-[2px] flex items-center justify-center p-4">
            <div className="bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 rounded-xl shadow-xl max-w-sm w-full p-5 space-y-3.5">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">Install on iPhone / iPad</h3>
              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                1. Tap the <strong>Share</strong> button in Safari.
                <br />
                2. Scroll down and select <strong>Add to Home Screen</strong>.
              </p>
              <button
                type="button"
                onClick={() => setShowIOSPrompt(false)}
                className="w-full h-9 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-semibold text-xs cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        )}

        <ReceiptScannerModal
          isOpen={scanReceiptModalOpen}
          onClose={() => setScanReceiptModalOpen(false)}
          orders={orders}
          settings={settings}
        />

        <ReceiptPrintPreviewModal
          preview={pendingPrintPreview}
          settings={settings}
          onClose={closePrintPreview}
          onConfirmPrint={executeDirectPrint}
        />

        <AlertSoundPickerModal
          portal="admin"
          open={soundPickerOpen}
          onClose={() => setSoundPickerOpen(false)}
        />

        <PortalSwitcherModal
          open={portalSwitcherOpen}
          currentPortal="admin"
          onClose={() => setPortalSwitcherOpen(false)}
          onSelectPortal={(portal) => {
            if (onSwitchPortal) onSwitchPortal(portal);
            else if (portal === 'customer' && onOpenCustomerStorefront) onOpenCustomerStorefront();
            else if (portal === 'counter' && onOpenCounterApp) onOpenCounterApp();
            else if (portal === 'rider' && onOpenRiderApp) onOpenRiderApp();
          }}
        />
      </div>
    </AdminNavigationContext.Provider>
  );
};
