import React, {createContext, useContext, useEffect, useState} from 'react';
import {
  Activity,
  AlertOctagon,
  Archive,
  BarChart3,
  Bell,
  BellRing,
  Bot,
  CheckCircle2,
  ChefHat,
  ClipboardList,
  Clock,
  Crown,
  Download,
  FileText,
  Home,
  KeyRound,
  Languages,
  LayoutDashboard,
  LogOut,
  Menu,
  MessageSquarePlus,
  Monitor,
  Package,
  PanelLeftClose,
  PanelLeftOpen,
  PieChart,
  QrCode,
  RefreshCw,
  Settings,
  Sparkles,
  Store,
  Tag,
  Truck,
  UserCheck,
  Users,
  Utensils,
  Volume2,
  Wallet,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import {ReceiptPrintPreviewModal} from './ReceiptPrintPreviewModal';
import {ReceiptScannerModal} from './ReceiptScannerModal';
import {useAdminData} from '../context/AdminDataContext';
import {usePWAInstall} from '../hooks/usePWA';
import {getKarachiDateKey, safeExternalUrl, t, toSafeDate} from '../lib/format';
import {getOfferStatusLabel} from '../lib/offers';
import {isIncomingNewOrderStatus} from '../lib/orderStateMachine';
import {ThemeToggleButton} from '../lib/theme';
import type {AdminTab, OrderRecord} from '../types';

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
    attendance,
    orders,
    customers,
    dailyOffers,
    pendingPrintPreview,
    closePrintPreview,
    printOrderReceipts,
    executeDirectPrint,
    closeCurrentBusinessDay,
    pushToast,
    incomingWebAlerts,
    dismissIncomingWebAlert,
    notificationPermission,
    enableSystemNotifications,
  } = useAdminData();

  const {isInstallable, isInstalled, isIOS, install} = usePWAInstall();
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [scanReceiptModalOpen, setScanReceiptModalOpen] = useState(false);
  const [showIOSPrompt, setShowIOSPrompt] = useState(false);
  const [closingDayBusy, setClosingDayBusy] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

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
  const pendingWaiterApprovalsCount = waiters.filter((w) => w.status === 'pending').length;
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
        shortLabel: 'Sync failed',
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

  const navGroups: NavGroup[] = [
    {
      labelEn: 'Master Control',
      labelUr: 'ماسٹر کنٹرول',
      items: [
        {id: 'dashboard', en: 'Executive Home', ur: 'ڈیش بورڈ ہوم', icon: <LayoutDashboard className="w-4 h-4 shrink-0" />},
        {
          id: 'counter_monitor',
          en: 'Operations Monitor',
          ur: 'آپریشنز مانیٹر',
          icon: <Monitor className="w-4 h-4 shrink-0" />,
          badge: pendingWaiterOrders.length || undefined,
          urgent: pendingWaiterOrders.length > 0,
        },
        {
          id: 'orders',
          en: 'Orders Inspector',
          ur: 'آرڈرز مانیٹر',
          icon: <ClipboardList className="w-4 h-4 shrink-0" />,
          badge: activeOrdersCount || undefined,
        },
        {
          id: 'offers',
          en: 'Daily Offers',
          ur: 'روزانہ آفرز',
          icon: <Tag className="w-4 h-4 shrink-0" />,
          badge: activeOffersCount || undefined,
        },
        {
          id: 'kds',
          en: 'KDS & Print Logs',
          ur: 'کچن و پرنٹ لاگز',
          icon: <ChefHat className="w-4 h-4 shrink-0" />,
          badge: activeAlarms.length || undefined,
          urgent: activeAlarms.length > 0,
        },
        {
          id: 'whatsapp_bot',
          en: 'WhatsApp Bot',
          ur: 'واٹس ایپ آرڈرز',
          icon: <MessageSquarePlus className="w-4 h-4 shrink-0" />,
        },
      ],
    },
    {
      labelEn: 'Delivery & Fleet',
      labelUr: 'ڈیلیوری',
      items: [
        {
          id: 'riders',
          en: 'Riders & COD',
          ur: 'رائیڈرز و ڈیلیوری',
          icon: <Truck className="w-4 h-4 shrink-0" />,
          badge: openSosCount || undefined,
          urgent: openSosCount > 0,
        },
      ],
    },
    {
      labelEn: 'Access & Operations',
      labelUr: 'انتظام و اجازت',
      items: [
        {
          id: 'access_control',
          en: 'Staff Access Control',
          ur: 'اسٹاف جی میل اجازت',
          icon: <KeyRound className="w-4 h-4 shrink-0" />,
        },
        {
          id: 'customers',
          en: 'Customers',
          ur: 'کسٹمرز',
          icon: <UserCheck className="w-4 h-4 shrink-0" />,
          badge: customers.length || undefined,
        },
        {id: 'menu', en: 'Menu & Categories', ur: 'مینو اور کیٹیگریز', icon: <Utensils className="w-4 h-4 shrink-0" />},
        {id: 'inventory', en: 'Inventory', ur: 'انوینٹری', icon: <Package className="w-4 h-4 shrink-0" />},
        {id: 'finance', en: 'Finance & Cash', ur: 'مالیات و کیش', icon: <Wallet className="w-4 h-4 shrink-0" />},
        {
          id: 'staff',
          en: 'Staff & Attendance',
          ur: 'اسٹاف اور حاضری',
          icon: <Users className="w-4 h-4 shrink-0" />,
          badge: staffPresentToday || undefined,
        },
        {
          id: 'waiters',
          en: 'Waiters',
          ur: 'ویٹر اسٹاف',
          icon: <ChefHat className="w-4 h-4 shrink-0" />,
          badge: pendingWaiterApprovalsCount || undefined,
          urgent: pendingWaiterApprovalsCount > 0,
        },
      ],
    },
    {
      labelEn: 'Reports & Intelligence',
      labelUr: 'کاروباری رپورٹس',
      items: [
        {id: 'reports', en: 'Reports & Profit', ur: 'سیلز اور منافع', icon: <BarChart3 className="w-4 h-4 shrink-0" />},
        {id: 'departments', en: '4-Dept Sales', ur: '4 سیکشن حساب', icon: <PieChart className="w-4 h-4 shrink-0" />},
        {id: 'daily_reports', en: 'Daily Reports', ur: 'روزانہ رپورٹس', icon: <Archive className="w-4 h-4 shrink-0" />},
        {id: 'ai_manager', en: 'AI Manager', ur: 'اے آئی ایجنٹ', icon: <Bot className="w-4 h-4 shrink-0" />},
      ],
    },
    {
      labelEn: 'System',
      labelUr: 'سسٹم',
      items: [
        {id: 'backend_health', en: 'Backend Health', ur: 'بیک اینڈ صحت', icon: <Activity className="w-4 h-4 shrink-0" />},
        {id: 'settings', en: 'Settings', ur: 'ترتیبات', icon: <Settings className="w-4 h-4 shrink-0" />},
      ],
    },
  ];

  const allNavItems = navGroups.flatMap((g) => g.items);
  const currentNav = allNavItems.find((n) => n.id === activeTab) || allNavItems[0];

  // Mobile-first 4-tab bottom navigation: HOME | ORDERS | OFFERS | SETTINGS
  const mobileBottomTabs: {id: AdminTab; en: string; ur: string; icon: React.ReactNode; badge?: number; urgent?: boolean}[] = [
    {id: 'dashboard', en: 'HOME', ur: 'ہوم', icon: <Home className="w-5 h-5" />},
    {
      id: 'orders',
      en: 'ORDERS',
      ur: 'آرڈرز',
      icon: <ClipboardList className="w-5 h-5" />,
      badge: activeOrdersCount || undefined,
      urgent: pendingWaiterOrders.length > 0 || activeOnlineOrderAlerts.length > 0,
    },
    {
      id: 'offers',
      en: 'OFFERS',
      ur: 'آفرز',
      icon: <Tag className="w-5 h-5" />,
      badge: activeOffersCount || undefined,
    },
    {id: 'settings', en: 'SETTINGS', ur: 'ترتیبات', icon: <Settings className="w-5 h-5" />},
  ];

  const renderSidebarContent = (isDrawer = false, collapsed = false) => (
    <div className="flex flex-col h-full bg-white dark:bg-[#0B101B]">
      {/* Brand Header */}
      <div className={`h-14 px-3 border-b border-stone-200 dark:border-slate-800/90 flex items-center ${collapsed ? 'justify-center' : 'justify-between'} gap-2 shrink-0`}>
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
              className="w-8 h-8 rounded-lg object-cover border border-amber-400/50 dark:border-amber-500/40 bg-slate-950 shadow-xs"
            />
            {isOwner && (
              <span
                title="Super Admin / Owner"
                className="absolute -top-1 -end-1 w-3.5 h-3.5 rounded-full bg-amber-500 text-slate-950 flex items-center justify-center shadow-xs"
              >
                <Crown className="w-2.5 h-2.5" />
              </span>
            )}
          </div>
          {!collapsed && (
            <div className="min-w-0">
              <div className="font-bold text-[13px] leading-tight text-slate-900 dark:text-white truncate">
                {settings.name}
              </div>
              <div className="text-[10px] font-semibold uppercase tracking-wider text-amber-700 dark:text-amber-400 truncate">
                {isOwner ? 'Master Control' : adminProfile?.role ? `${adminProfile.role} · Control` : 'Admin Control'}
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
              const isActive = item.id === activeTab || (activeTab === 'pos' && item.id === 'dashboard');
              return (
                <button
                  key={item.id}
                  type="button"
                  title={collapsed ? t(item.en, item.ur, language) : undefined}
                  onClick={() => {
                    onSelectTab(item.id);
                    setMobileNavOpen(false);
                  }}
                  className={`relative w-full h-9 ${collapsed ? 'px-0 justify-center' : 'px-2.5 justify-between'} rounded-lg text-[13px] flex items-center gap-2 transition cursor-pointer ${
                    isActive
                      ? 'bg-amber-50 text-amber-900 font-semibold border border-amber-200/80 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/30'
                      : 'text-slate-700 dark:text-slate-300 font-medium hover:bg-stone-100 dark:hover:bg-slate-800/75 hover:text-slate-950 dark:hover:text-white border border-transparent'
                  }`}
                >
                  <span className={`flex items-center gap-2.5 min-w-0 ${collapsed ? 'justify-center' : ''}`}>
                    <span className={isActive ? 'text-amber-600 dark:text-amber-400' : 'text-slate-500 dark:text-slate-400'}>
                      {item.icon}
                    </span>
                    {!collapsed && <span className="truncate">{t(item.en, item.ur, language)}</span>}
                  </span>
                  {!collapsed && item.badge ? (
                    <span
                      className={`px-1.5 py-0.5 text-[11px] leading-none font-semibold rounded-md tabular-nums shrink-0 ${
                        item.urgent
                          ? 'bg-red-600 text-white'
                          : isActive
                            ? 'bg-amber-200/80 text-amber-900 dark:bg-amber-500/30 dark:text-amber-200'
                            : 'bg-stone-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                      }`}
                    >
                      {item.badge > 99 ? '99+' : item.badge}
                    </span>
                  ) : null}
                  {collapsed && item.badge && item.urgent ? (
                    <span className="absolute top-1.5 end-1.5 w-2 h-2 rounded-full bg-red-600" />
                  ) : null}
                </button>
              );
            })}
          </div>
        ))}
      </nav>

      {/* Compact Footer Utilities */}
      <div className="p-2.5 border-t border-stone-200 dark:border-slate-800 space-y-1.5 bg-stone-50 dark:bg-[#0E1525] shrink-0">
        {!collapsed ? (
          <>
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
      <div className="admin-surface min-h-screen bg-[#F7F6F3] text-slate-900 dark:bg-[#070B14] dark:text-slate-100 flex overflow-x-clip transition-colors duration-200">
        {/* Desktop Sidebar */}
        <aside
          className={`hidden lg:block shrink-0 border-e border-stone-200 dark:border-slate-800/90 sticky top-0 h-screen no-print transition-all duration-200 ${
            sidebarCollapsed ? 'w-16' : 'w-60'
          }`}
        >
          {renderSidebarContent(false, sidebarCollapsed)}
        </aside>

        {/* Mobile Slide-Over Drawer */}
        {mobileNavOpen && (
          <div className="fixed inset-0 z-50 lg:hidden flex no-print">
            <div className="fixed inset-0 bg-slate-950/60 backdrop-blur-[2px]" onClick={() => setMobileNavOpen(false)} />
            <aside className="relative w-68 max-w-[84vw] border-e border-stone-200 dark:border-slate-800 h-full z-10 shadow-2xl overflow-hidden">
              {renderSidebarContent(true, false)}
            </aside>
          </div>
        )}

        {/* Main Content Shell */}
        <div className="flex-1 min-w-0 flex flex-col">
          {/* Executive 3-Zone Header */}
          <header className="sticky top-0 z-30 bg-white/95 dark:bg-[#0B101B]/95 backdrop-blur-md border-b border-stone-200 dark:border-slate-800/90 px-3 sm:px-5 h-14 flex items-center justify-between gap-2 no-print">
            {/* Left: Mobile Drawer Toggle + Page Title + Shift */}
            <div className="flex items-center gap-2.5 min-w-0">
              <button
                type="button"
                onClick={() => setMobileNavOpen(true)}
                className="lg:hidden h-8 px-2.5 rounded-lg bg-stone-50 dark:bg-slate-800 border border-stone-200 dark:border-slate-700 text-slate-800 dark:text-slate-100 hover:bg-stone-100 flex items-center gap-1.5 cursor-pointer shrink-0 font-semibold text-xs"
                aria-label="Open navigation menu"
              >
                <Menu className="w-4 h-4 shrink-0" />
                <span className="hidden xs:inline">Menu</span>
              </button>

              <div className="min-w-0 flex items-center gap-2.5">
                <h1 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white truncate">
                  {currentNav ? t(currentNav.en, currentNav.ur, language) : 'Admin'}
                </h1>
                <button
                  type="button"
                  onClick={() => onSelectTab('finance')}
                  className="hidden md:inline-flex items-center gap-1.5 h-6 px-2 rounded-md bg-amber-50 dark:bg-amber-500/15 border border-amber-200 dark:border-amber-500/30 text-amber-800 dark:text-amber-300 text-[11px] font-semibold tabular-nums whitespace-nowrap shrink-0 cursor-pointer hover:bg-amber-100 dark:hover:bg-amber-500/25 transition"
                  title="Open Cash Shift & Register"
                >
                  <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
                  <span>Shift {shiftDurationText}</span>
                </button>
              </div>
            </div>

            {/* Right: 6-State Sync Pill + Utilities */}
            <div className="flex items-center gap-1.5 shrink-0">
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
                className={`h-8 px-2.5 rounded-lg flex items-center justify-center gap-1.5 border text-[11px] font-semibold shrink-0 cursor-pointer transition tabular-nums ${syncPillMeta.cls}`}
              >
                {syncPillMeta.icon}
                <span className="hidden sm:inline">{syncPillMeta.label}</span>
                <span className="sm:hidden">{syncPillMeta.shortLabel}</span>
              </button>

              {/* System Notifications */}
              <button
                type="button"
                onClick={async () => {
                  unlockAudio();
                  const res = await enableSystemNotifications();
                  if (res === 'unsupported') {
                    pushToast(
                      'info',
                      'Browser pop-up alerts are restricted here; in-app order banners & sound chimes are active.',
                    );
                  }
                }}
                title={
                  notificationPermission === 'granted'
                    ? 'OS Order Pop-Up Alerts Active'
                    : 'Enable OS Order Pop-Up Alerts'
                }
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

              {/* Receipt Scanner */}
              <button
                type="button"
                onClick={() => setScanReceiptModalOpen(true)}
                title="Scan / Lookup Receipt Code"
                className="hidden sm:flex w-8 h-8 rounded-lg bg-white dark:bg-slate-800 border border-stone-200 dark:border-slate-700 hover:bg-stone-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 items-center justify-center transition cursor-pointer shrink-0"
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
                  className="w-8 h-8 rounded-lg bg-amber-50 dark:bg-amber-500/15 border border-amber-300 dark:border-amber-500/40 text-amber-700 dark:text-amber-300 flex items-center justify-center cursor-pointer shrink-0"
                  title="Click once to enable audible kitchen alerts"
                >
                  <Volume2 className="w-3.5 h-3.5" />
                </button>
              )}

              <ThemeToggleButton
                defaultMode="light"
                className="inline-flex items-center justify-center w-8 h-8 rounded-lg border transition cursor-pointer shrink-0 bg-white dark:bg-slate-800 text-slate-700 dark:text-amber-300 border-stone-200 dark:border-slate-700 hover:bg-stone-50 dark:hover:bg-slate-700"
              />

              <button
                type="button"
                onClick={() => setLanguage(language === 'en' ? 'ur' : 'en')}
                title={language === 'en' ? 'Switch to Urdu' : 'Switch to English'}
                className="h-8 px-2 rounded-lg bg-white dark:bg-slate-800 border border-stone-200 dark:border-slate-700 hover:bg-stone-50 dark:hover:bg-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-200 flex items-center justify-center gap-1 whitespace-nowrap cursor-pointer shrink-0"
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

          {/* Active 20-Minute Kitchen Overdue Alarm Banner */}
          {activeAlarms.length > 0 && (
            <div className="bg-red-50 dark:bg-rose-950/90 border-b border-red-200 dark:border-rose-500/40 px-3 sm:px-5 py-2 flex flex-wrap items-center justify-between gap-2 no-print">
              <div className="flex items-center gap-2 text-xs text-red-900 dark:text-rose-100 min-w-0">
                <AlertOctagon className="w-4 h-4 text-red-600 dark:text-rose-400 shrink-0" />
                <div className="min-w-0">
                  <span className="font-bold">Kitchen Overdue ({settings.prepTargetMinutes || 20}m+): </span>
                  <span className="break-words">{activeAlarms.map((o) => o.orderNumber).join(', ')}</span>
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => onSelectTab('kds')}
                  className="h-7 px-2.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold cursor-pointer"
                >
                  Open Kitchen
                </button>
                <button
                  type="button"
                  onClick={() => activeAlarms.forEach((o) => dismissKitchenAlarm(o.id))}
                  className="h-7 px-2.5 rounded-lg bg-white dark:bg-rose-900/60 border border-red-200 dark:border-rose-700 text-red-800 dark:text-rose-200 text-xs font-medium cursor-pointer"
                >
                  Acknowledge
                </button>
              </div>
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
            {children}
          </main>
        </div>

        {/* Fixed Mobile-First 4-Tab Bottom Navigation Bar: HOME | ORDERS | OFFERS | SETTINGS */}
        <nav
          aria-label="Mobile primary navigation"
          className="lg:hidden fixed bottom-0 inset-x-0 z-30 h-16 bg-white/95 dark:bg-[#0B101B]/95 backdrop-blur-md border-t border-stone-200 dark:border-slate-800 grid grid-cols-4 px-1 pb-safe no-print shadow-[0_-4px_16px_rgba(0,0,0,0.06)] dark:shadow-[0_-4px_20px_rgba(0,0,0,0.45)]"
        >
          {mobileBottomTabs.map((item) => {
            const isActive = item.id === activeTab || (activeTab === 'pos' && item.id === 'dashboard');
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                className={`relative flex flex-col items-center justify-center gap-1 text-[10px] font-bold tracking-wide cursor-pointer transition ${
                  isActive
                    ? 'text-amber-700 dark:text-amber-400'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                {isActive && (
                  <span className="absolute top-0 inset-x-4 h-0.5 rounded-b-full bg-amber-600 dark:bg-amber-400" />
                )}
                <span className="relative">
                  {item.icon}
                  {item.badge ? (
                    <span
                      className={`absolute -top-1.5 -end-2.5 px-1 min-w-[16px] h-4 rounded-full text-[9px] font-bold flex items-center justify-center tabular-nums ${
                        item.urgent
                          ? 'bg-red-600 text-white'
                          : 'bg-amber-600 dark:bg-amber-500 text-white dark:text-slate-950'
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
          onPrintReceipt={(ord: OrderRecord) => void printOrderReceipts(ord, 'customer')}
        />

        <ReceiptPrintPreviewModal
          preview={pendingPrintPreview}
          settings={settings}
          onClose={closePrintPreview}
          onConfirmPrint={executeDirectPrint}
        />
      </div>
    </AdminNavigationContext.Provider>
  );
};
