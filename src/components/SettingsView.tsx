import React, {useEffect, useMemo, useRef, useState} from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  BarChart3,
  Bell,
  Building2,
  Check,
  ChefHat,
  ChevronRight,
  Copy,
  Crown,
  Download,
  Edit3,
  ExternalLink,
  FileText,
  History,
  Info,
  KeyRound,
  LogOut,
  Monitor,
  Plus,
  Printer,
  QrCode,
  RefreshCw,
  RotateCcw,
  Settings,
  Shield,
  ShieldCheck,
  Tag,
  Trash2,
  Truck,
  Users,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import {useAdminNavigate} from './AdminLayout';
import {AlertSoundPickerModal} from './AlertSoundPickerModal';
import {AdminDevicePairingPanel} from './DevicePairingPanel';
import {useAdminData} from '../context/AdminDataContext';
import {downloadPrintBridgeScript} from '../lib/apiClient';
import {formatKarachiTime, sanitizeId} from '../lib/format';
import {DEFAULT_RECEIPT_TEMPLATE, formatReceiptText, mergeReceiptTemplate, triggerSystemPrintWindow} from '../lib/printer';
import {
  buildTableQrUrl,
  DEFAULT_CUSTOMER_WEB_URL,
  downloadQrPng,
  generateQrDataUrl,
  printTableQrCards,
  type TableQrCardItem,
} from '../lib/qrHelper';
import {Table3DRenderer} from './tables/Table3DRenderer';
import {TableCustomizerModal} from './tables/TableCustomizerModal';
import {clampSeatCount} from './tables/TableSeatLayout';
import type {
  AdminRole,
  AdminTab,
  DiningTable,
  OrderRecord,
  ReceiptSectionKey,
  ReceiptTemplateConfig,
  RestaurantSettings,
} from '../types';

const SECTION_LABELS: Record<ReceiptSectionKey, string> = {
  topBanner: 'Top Banner / Bismillah Line',
  orderMeta: 'Order #, Type, Table & Time',
  customerInfo: 'Customer Name, Phone & Address',
  items: 'Ordered Items & Notes',
  totals: 'Subtotal, Delivery, Discount & Total',
  paymentInfo: 'Payment Method & Status',
  riderInfo: 'Assigned Rider Details',
  bottomNote: 'Post-Total Note, Urdu Greeting & Footer',
};

const SAMPLE_PREVIEW_ORDER: OrderRecord = {
  id: 'sample_preview',
  orderNumber: 'DS-1945-102',
  channel: 'customer_web',
  orderType: 'delivery',
  status: 'preparing',
  tableLabel: 'Table 3',
  guestCount: 4,
  customerName: 'Hamza Khan',
  customerPhone: '03001234567',
  deliveryAddress: 'House 14, Street 6, Gulshan Market',
  deliveryInstructions: 'Call on arrival at gate',
  items: [
    {
      lineId: '1',
      itemId: 'i1',
      name: 'Mutton Shanwari Karahi 1kg',
      unitPricePkr: 3600,
      quantity: 1,
      note: 'Medium spicy',
      lineTotalPkr: 3600,
    },
    {
      lineId: '2',
      itemId: 'i2',
      name: 'Roghni Naan',
      unitPricePkr: 90,
      quantity: 4,
      lineTotalPkr: 360,
    },
  ],
  subtotalPkr: 3960,
  discountPkr: 0,
  taxPkr: 0,
  deliveryFeePkr: 150,
  extraChargesPkr: 0,
  totalPkr: 4110,
  paidPkr: 0,
  paymentMethod: 'Cash',
  paymentStatus: 'unpaid',
  riderName: 'Bilal Ahmad',
  riderPhone: '03119876543',
  notes: 'Send green chutney extra',
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
};

interface SettingsViewProps {
  onNavigate?: (tab: AdminTab) => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({onNavigate}) => {
  const ctxNavigate = useAdminNavigate();
  const navigateTo = (tab: AdminTab) => {
    if (onNavigate) {
      onNavigate(tab);
    } else if (ctxNavigate) {
      ctxNavigate(tab);
    }
  };

  const {
    user,
    adminProfile,
    assignedRoles,
    isOwner,
    logout,
    isOnline,
    isSyncing,
    pendingSyncCount,
    lastSyncedAt,
    lastSyncError,
    syncHealthState,
    flushSyncQueue,
    authorizedEmails,
    dailyOffers,
    riders,
    waiters,
    staff,
    permissionAuditLogs,
    settings,
    floors,
    tables,
    admins,
    serialPrinterConnected,
    serialPrinterName,
    bridgeOnline,
    connectDirectPrinter,
    disconnectDirectPrinter,
    checkPrintBridgeStatus,
    safeSetDoc,
    safeUpdateDoc,
    safeDeleteDoc,
    seedInitialFloorsAndTables,
    pushToast,
  } = useAdminData();

  const addressInputRef = useRef<HTMLInputElement | null>(null);

  const [activeSubScreen, setActiveSubScreen] = useState<
    'home' | 'profile_form' | 'qr_codes' | 'printer' | 'tables_rbac' | 'system_status' | 'device_pairing'
  >('home');
  const [soundModalOpen, setSoundModalOpen] = useState(false);

  const [form, setForm] = useState<RestaurantSettings>(settings);
  const [tpl, setTpl] = useState<ReceiptTemplateConfig>(() => mergeReceiptTemplate(settings));
  const [previewMode, setPreviewMode] = useState<'customer_receipt' | 'kitchen_ticket'>('customer_receipt');

  const [editProfileOpen, setEditProfileOpen] = useState(false);
  const [profileDisplayName, setProfileDisplayName] = useState(
    adminProfile?.name || user?.displayName || 'Dera Shanwari Admin',
  );
  const [savingProfile, setSavingProfile] = useState(false);
  const [aboutModalOpen, setAboutModalOpen] = useState(false);
  const [retryingSync, setRetryingSync] = useState(false);

  const [newTableNum, setNewTableNum] = useState('');
  const [newTableSeats, setNewTableSeats] = useState('4');
  const [newTableFloor, setNewTableFloor] = useState('hall');
  const [newTableShape, setNewTableShape] = useState<'round' | 'square'>('round');
  const [tableModalState, setTableModalState] = useState<
    {mode: 'create'} | {mode: 'edit'; table: DiningTable} | null
  >(null);

  const [staffUid, setStaffUid] = useState('');
  const [staffEmail, setStaffEmail] = useState('');
  const [staffName, setStaffName] = useState('');
  const [staffRole, setStaffRole] = useState<AdminRole>('cashier');

  const [qrCards, setQrCards] = useState<TableQrCardItem[]>([]);
  const [copiedQrId, setCopiedQrId] = useState<string | null>(null);
  const [customQrLabel, setCustomQrLabel] = useState('');
  const [customQrCard, setCustomQrCard] = useState<TableQrCardItem | null>(null);

  useEffect(() => {
    setForm(settings);
    setTpl(mergeReceiptTemplate(settings));
  }, [settings]);

  useEffect(() => {
    setProfileDisplayName(adminProfile?.name || user?.displayName || 'Dera Shanwari Admin');
  }, [adminProfile?.name, user?.displayName]);

  const adminName = adminProfile?.name || user?.displayName || 'Dera Shanwari Admin';
  const adminEmail = user?.email || adminProfile?.email || 'derashanwariresturantfastfood@gmail.com';
  const adminInitials = useMemo(() => {
    const parts = adminName.trim().split(/\s+/).filter(Boolean);
    if (parts.length === 0) return 'DS';
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
  }, [adminName]);

  const effectiveQrBaseUrl = useMemo(() => {
    const raw = (form.customerWebUrl || '').trim();
    return raw || DEFAULT_CUSTOMER_WEB_URL;
  }, [form.customerWebUrl]);

  const sortedTables = useMemo(
    () =>
      [...tables].sort((a, b) =>
        (a.number || '').localeCompare(b.number || '', undefined, {numeric: true, sensitivity: 'base'}),
      ),
    [tables],
  );

  // Generate crisp client-side QR Data URLs for all configured tables (or fallback 1..12 preview)
  useEffect(() => {
    let cancelled = false;
    const sourceList =
      sortedTables.length > 0
        ? sortedTables.map((t) => ({
            id: t.id,
            number: t.number,
            floorName: t.floorName,
            seats: t.seats,
          }))
        : Array.from({length: 12}, (_, i) => ({
            id: `preview_table_${i + 1}`,
            number: String(i + 1),
            floorName: i < 8 ? 'Main Hall' : 'VIP / Family',
            seats: 4,
          }));

    const buildAll = async () => {
      // K1: QR card signed token ke saath bane taake server table tasdeeq
      // kar sakay. Token na mile to purana card chalega lekin verified nahi.
      let qrTokens: Record<string, string> = {};
      try {
        const idToken = user ? await user.getIdToken().catch(() => null) : null;
        if (idToken) {
          const res = await fetch('/api/admin/tables/qr-tokens', {
            method: 'POST',
            headers: {'Content-Type': 'application/json', Authorization: `Bearer ${idToken}`},
            body: JSON.stringify({tableIds: sourceList.map((item) => item.id)}),
          });
          const data = (await res.json().catch(() => ({}))) as {ok?: boolean; tokens?: Record<string, string>};
          if (res.ok && data.ok && data.tokens) qrTokens = data.tokens;
        }
      } catch {
        qrTokens = {};
      }
      const built = await Promise.all(
        sourceList.map(async (item) => {
          const targetUrl = buildTableQrUrl(effectiveQrBaseUrl, item.number, item.id, qrTokens[item.id]);
          const qrDataUrl = await generateQrDataUrl(targetUrl);
          return {
            ...item,
            targetUrl,
            qrDataUrl,
          };
        }),
      );
      if (!cancelled) {
        setQrCards(built);
      }
    };

    void buildAll();
    return () => {
      cancelled = true;
    };
  }, [sortedTables, effectiveQrBaseUrl, user]);

  // Live Custom Table QR preview generator
  useEffect(() => {
    const trimmed = customQrLabel.trim();
    if (!trimmed) {
      setCustomQrCard(null);
      return;
    }
    let cancelled = false;
    const targetUrl = buildTableQrUrl(effectiveQrBaseUrl, trimmed);
    void generateQrDataUrl(targetUrl).then((qrDataUrl) => {
      if (!cancelled) {
        setCustomQrCard({
          id: `custom_${sanitizeId(trimmed)}`,
          number: trimmed,
          floorName: 'Custom QR',
          targetUrl,
          qrDataUrl,
        });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [customQrLabel, effectiveQrBaseUrl]);

  const previewSettings: RestaurantSettings = useMemo(
    () => ({
      ...form,
      receiptTemplate: tpl,
    }),
    [form, tpl],
  );

  const livePreviewText = useMemo(
    () => formatReceiptText(SAMPLE_PREVIEW_ORDER, previewSettings, previewMode, false),
    [previewSettings, previewMode],
  );

  const handleSaveAdminProfileModal = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = profileDisplayName.trim();
    if (!cleaned) {
      pushToast('warning', 'Please enter your admin display name.');
      return;
    }
    setSavingProfile(true);
    try {
      const targetUid = user?.uid || adminProfile?.uid;
      if (targetUid) {
        await safeSetDoc('admins', targetUid, {
          uid: targetUid,
          email: adminEmail.toLowerCase(),
          name: cleaned,
          role: adminProfile?.role || (isOwner ? 'owner' : 'manager'),
          active: true,
          updatedAt: new Date().toISOString(),
        });
      }
      pushToast('success', 'Admin profile updated.');
      setEditProfileOpen(false);
    } finally {
      setSavingProfile(false);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    await safeSetDoc('restaurantSettings', 'default', {
      ...form,
      taxPercent: Number(form.taxPercent) || 0,
      defaultDeliveryFeePkr: Number(form.defaultDeliveryFeePkr) || 0,
      prepTargetMinutes: Number(form.prepTargetMinutes) || 20,
      dailyClosingTime: (form.dailyClosingTime || '12:00').trim() || '12:00',
      deletePinCode: (form.deletePinCode || '').trim(),
      autoGenerateDailyPdf: form.autoGenerateDailyPdf !== false,
      openingCashPkr: Math.max(0, Number(form.openingCashPkr) || 0),
      customerWebUrl: ((form.customerWebUrl || '').trim() || DEFAULT_CUSTOMER_WEB_URL).slice(0, 500),
      pauseOnlineOrders: Boolean(form.pauseOnlineOrders),
      pauseOnlineOrdersMessage: (form.pauseOnlineOrdersMessage || '').trim().slice(0, 240),
      autoAcceptSeconds: Math.min(300, Math.max(0, Math.round(Number(form.autoAcceptSeconds) || 0))),
      kitchenModeEnabled: Boolean(form.kitchenModeEnabled),
      autoAssignRiderWhenReady: Boolean(form.autoAssignRiderWhenReady),
      minDeliveryOrderPkr: Math.min(50000, Math.max(0, Math.round(Number(form.minDeliveryOrderPkr) || 0))),
      blockedPhones: Array.isArray(form.blockedPhones)
        ? form.blockedPhones.map((p) => String(p).trim()).filter(Boolean)
        : [],
      receiptTemplate: tpl,
      updatedAt: new Date().toISOString(),
    });
    pushToast('success', 'Settings saved.');
  };

  const handleSaveCustomerUrlOnly = async () => {
    const cleanedUrl = ((form.customerWebUrl || '').trim() || DEFAULT_CUSTOMER_WEB_URL).slice(0, 500);
    setForm((prev) => ({...prev, customerWebUrl: cleanedUrl}));
    await safeSetDoc('restaurantSettings', 'default', {
      ...form,
      customerWebUrl: cleanedUrl,
      updatedAt: new Date().toISOString(),
    });
    pushToast('success', `Customer website URL (${cleanedUrl}) saved for all Table QR codes.`);
  };

  const handleCopyQrLink = async (card: TableQrCardItem) => {
    try {
      await navigator.clipboard.writeText(card.targetUrl);
      setCopiedQrId(card.id);
      pushToast('success', `Copied Table ${card.number} link.`);
      setTimeout(() => setCopiedQrId(null), 2200);
    } catch {
      pushToast('info', `Table link: ${card.targetUrl}`);
    }
  };

  const handleAddCustomQrTable = async () => {
    const cleaned = customQrLabel.trim();
    if (!cleaned) return;
    const fl = floors.find((f) => f.id === newTableFloor);
    const id = `table_${sanitizeId(newTableFloor)}_${sanitizeId(cleaned)}`;
    await safeSetDoc('tables', id, {
      id,
      floorId: newTableFloor,
      floorName: fl?.name || 'Hall',
      number: cleaned,
      shape: 'square',
      seats: 4,
      status: 'free',
    });
    setCustomQrLabel('');
    pushToast('success', `Table ${cleaned} added to Tables & QR Codes.`);
  };

  const handleSaveParchiOnly = async () => {
    await safeSetDoc('restaurantSettings', 'default', {
      ...form,
      receiptFooter: tpl.footerText || form.receiptFooter,
      receiptTemplate: tpl,
      updatedAt: new Date().toISOString(),
    });
    pushToast('success', 'Parchi / Receipt layout saved for all future prints.');
  };

  const moveSection = (index: number, dir: -1 | 1) => {
    const nextIdx = index + dir;
    if (nextIdx < 0 || nextIdx >= tpl.sectionOrder.length) return;
    const copy = [...tpl.sectionOrder];
    const [moved] = copy.splice(index, 1);
    copy.splice(nextIdx, 0, moved);
    setTpl({...tpl, sectionOrder: copy});
  };

  const toggleTplBool = (key: keyof ReceiptTemplateConfig) => {
    setTpl((prev) => ({...prev, [key]: !prev[key]}));
  };

  const handleAddTable = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = newTableNum.trim();
    if (!cleaned) return;
    const duplicate = tables.some(
      (t) =>
        (t.floorId || 'hall') === newTableFloor &&
        String(t.number).trim().toLowerCase() === cleaned.toLowerCase(),
    );
    if (duplicate) {
      pushToast('warning', `Table ${cleaned} already exists on this floor.`);
      return;
    }
    const fl = floors.find((f) => f.id === newTableFloor);
    const id = `table_${sanitizeId(newTableFloor)}_${sanitizeId(cleaned)}`;
    await safeSetDoc('tables', id, {
      id,
      floorId: newTableFloor,
      floorName: fl?.name || newTableFloor,
      number: cleaned,
      shape: newTableShape,
      seats: clampSeatCount(Number(newTableSeats) || 4),
      status: 'free',
    });
    setNewTableNum('');
    pushToast('success', `3D Table ${cleaned} (${newTableShape}, ${clampSeatCount(Number(newTableSeats) || 4)} seats) added.`);
  };

  const handleCreateSettingsTable = async (record: DiningTable) => {
    await safeSetDoc('tables', record.id, record as unknown as Record<string, unknown>);
    pushToast('success', `Created 3D Table ${record.number} (${record.seats} seats).`);
    setTableModalState(null);
  };

  const handleEditSettingsTable = async (tableId: string, patch: Partial<DiningTable>) => {
    await safeUpdateDoc('tables', tableId, patch as unknown as Record<string, unknown>);
    pushToast('success', 'Updated 3D table configuration.');
    setTableModalState(null);
  };

  const handleDeleteSettingsTable = async (tableId: string) => {
    const target = tables.find((t) => t.id === tableId);
    if (target && target.status === 'occupied' && target.activeOrderId) {
      throw new Error('Settle or transfer active order before deleting this table.');
    }
    await safeDeleteDoc('tables', tableId);
    pushToast('success', `Deleted ${target ? `Table ${target.number}` : 'table'}.`);
    setTableModalState(null);
  };

  const handleSaveAdminUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOwner || !staffUid.trim() || !staffEmail.trim()) return;
    await safeSetDoc('admins', staffUid.trim(), {
      uid: staffUid.trim(),
      email: staffEmail.trim().toLowerCase(),
      name: staffName.trim() || staffEmail.trim(),
      role: staffRole,
      active: true,
      updatedAt: new Date().toISOString(),
    });
    setStaffUid('');
    setStaffEmail('');
    setStaffName('');
    pushToast('success', 'Staff role saved.');
  };

  const handleRetrySync = async () => {
    if (!isOnline) {
      pushToast('warning', 'Device is currently offline. Sync will retry automatically when online.');
      return;
    }
    setRetryingSync(true);
    try {
      await flushSyncQueue(true);
      pushToast('success', 'Sync queue checked & refreshed.');
    } finally {
      setRetryingSync(false);
    }
  };

  const controlHubItems: {
    id: string;
    label: string;
    sub: string;
    icon: React.ReactNode;
    accent: string;
    onClick: () => void;
  }[] = [
    {
      id: 'staff_mgmt',
      label: 'Staff Management',
      sub: `${staff.length} staff · Attendance`,
      icon: <Users className="w-4 h-4" />,
      accent: 'text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-500/15',
      onClick: () => navigateTo('staff'),
    },
    {
      id: 'gmail_access',
      label: 'Gmail & Role Access',
      sub: `${authorizedEmails.filter((e) => e.status === 'active').length} active Gmail(s)`,
      icon: <KeyRound className="w-4 h-4" />,
      accent: 'text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-500/15',
      onClick: () => navigateTo('access_control'),
    },
    {
      id: 'counter_mgmt',
      label: 'Counter Monitor',
      sub: 'Live POS & queue',
      icon: <Monitor className="w-4 h-4" />,
      accent: 'text-slate-700 dark:text-slate-200 bg-stone-100 dark:bg-slate-800',
      onClick: () => navigateTo('counter_monitor'),
    },
    {
      id: 'waiter_mgmt',
      label: 'Waiters',
      sub: `${waiters.length} account(s)`,
      icon: <ChefHat className="w-4 h-4" />,
      accent: 'text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-500/15',
      onClick: () => navigateTo('waiters'),
    },
    {
      id: 'rider_mgmt',
      label: 'Riders & COD',
      sub: `${riders.length} rider(s)`,
      icon: <Truck className="w-4 h-4" />,
      accent: 'text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-500/15',
      onClick: () => navigateTo('riders'),
    },
    {
      id: 'offers_mgmt',
      label: 'Offers',
      sub: `${dailyOffers.length} offer(s)`,
      icon: <Tag className="w-4 h-4" />,
      accent: 'text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-500/15',
      onClick: () => navigateTo('offers'),
    },
    {
      id: 'reports',
      label: 'Reports & Profit',
      sub: 'Sales & PDF',
      icon: <BarChart3 className="w-4 h-4" />,
      accent: 'text-indigo-600 dark:text-indigo-400 bg-indigo-50 dark:bg-indigo-500/15',
      onClick: () => navigateTo('reports'),
    },
    {
      id: 'activity_logs',
      label: 'Activity Logs',
      sub: `${permissionAuditLogs.length} audit log(s)`,
      icon: <History className="w-4 h-4" />,
      accent: 'text-cyan-600 dark:text-cyan-400 bg-cyan-50 dark:bg-cyan-500/15',
      onClick: () => navigateTo('daily_reports'),
    },
  ];

  const settingsScreensList: {
    id: 'profile_form' | 'qr_codes' | 'printer' | 'tables_rbac' | 'system_status' | 'bell_sounds' | 'device_pairing';
    label: string;
    sub: string;
    icon: React.ReactNode;
    onClick: () => void;
  }[] = [
    {
      id: 'profile_form',
      label: 'Restaurant Profile & Order Flow',
      sub: 'Name, address, fees, EasyPaisa/JazzCash & auto-print',
      icon: <Building2 className="w-4 h-4 text-amber-600 dark:text-amber-400" />,
      onClick: () => setActiveSubScreen('profile_form'),
    },
    {
      id: 'qr_codes',
      label: `Custom Table QR Codes (${tables.length})`,
      sub: 'Generate, download PNG, or print table QR cards',
      icon: <QrCode className="w-4 h-4 text-blue-600 dark:text-blue-400" />,
      onClick: () => setActiveSubScreen('qr_codes'),
    },
    {
      id: 'printer',
      label: 'Parchi & Thermal Printer',
      sub: serialPrinterConnected ? `Connected: ${serialPrinterName}` : 'Receipt designer, USB Serial & POS80 bridge',
      icon: <Printer className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />,
      onClick: () => setActiveSubScreen('printer'),
    },
    {
      id: 'bell_sounds',
      label: 'Order Alert Bell (10 High-Frequency Sounds)',
      sub: 'Choose loud multi-beep alert sound, repeat & volume',
      icon: <Bell className="w-4 h-4 text-red-600 dark:text-rose-400" />,
      onClick: () => setSoundModalOpen(true),
    },
    {
      id: 'tables_rbac',
      label: `Dining Tables & Staff Accounts (${tables.length}T · ${admins.length} Staff)`,
      sub: 'Add/remove dining tables & manage admin roles',
      icon: <ShieldCheck className="w-4 h-4 text-purple-600 dark:text-purple-400" />,
      onClick: () => setActiveSubScreen('tables_rbac'),
    },
    {
      id: 'device_pairing',
      label: 'Counter Device Pairing',
      sub: 'Pairing code, QR, approve or block devices',
      icon: <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />,
      onClick: () => setActiveSubScreen('device_pairing'),
    },
    {
      id: 'system_status',
      label: 'System Status & Cloud Sync',
      sub: isOnline ? `${syncHealthState.label} · ${pendingSyncCount} pending` : 'Offline · Cached locally',
      icon: <Activity className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />,
      onClick: () => setActiveSubScreen('system_status'),
    },
  ];

  const subScreenTitleMap: Record<Exclude<typeof activeSubScreen, 'home'>, string> = {
    profile_form: 'Restaurant Profile & Order Flow',
    qr_codes: 'Custom Table QR Codes',
    printer: 'Parchi & Thermal Printer',
    tables_rbac: 'Dining Tables & Staff RBAC',
    system_status: 'System Status & Cloud Sync',
    device_pairing: 'Counter Device Pairing',
  };

  return (
    <div className="space-y-4">
      {activeSubScreen !== 'home' && (
        <div className="bg-[var(--ds-surface)] border border-[var(--ds-border)] rounded-xl p-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => setActiveSubScreen('home')}
              className="h-9 px-3 rounded-lg bg-[var(--ds-surface-2)] hover:bg-[var(--ds-border)] text-[var(--ds-text)] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer shrink-0"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Settings</span>
            </button>
            <h2 className="text-sm font-bold text-[var(--ds-text)] truncate">
              {subScreenTitleMap[activeSubScreen]}
            </h2>
          </div>
        </div>
      )}

      {/* SETTINGS HOME SCREEN */}
      {activeSubScreen === 'home' && (
        <>
          {/* 1. CRISP HIGH-CONTRAST ADMIN PROFILE CARD */}
          <div className="bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 shadow-xs space-y-3.5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                {user?.photoURL ? (
                  <img
                    src={user.photoURL}
                    alt={adminName}
                    referrerPolicy="no-referrer"
                    className="w-12 h-12 rounded-2xl object-cover border border-amber-400/70 shrink-0"
                  />
                ) : (
                  <div className="w-12 h-12 rounded-2xl bg-amber-500 text-slate-950 font-extrabold text-base flex items-center justify-center shrink-0">
                    {adminInitials}
                  </div>
                )}
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h2 className="text-base font-extrabold text-slate-900 dark:text-white truncate">
                      {adminName}
                    </h2>
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-500/15 text-amber-800 dark:text-amber-300 text-[10px] font-extrabold uppercase tracking-wider shrink-0">
                      <Crown className="w-3 h-3" />
                      {isOwner ? 'Super Admin' : assignedRoles.join(' + ') || adminProfile?.role || 'Admin'}
                    </span>
                  </div>
                  <div className="font-mono text-xs text-slate-600 dark:text-slate-300 truncate mt-0.5">
                    {adminEmail}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                    {form.name} {form.address ? `· ${form.address}` : ''}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setEditProfileOpen(true)}
                  className="h-9 px-3 rounded-xl bg-stone-100 dark:bg-slate-800 hover:bg-stone-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition"
                >
                  <Edit3 className="w-3.5 h-3.5" />
                  <span>Edit</span>
                </button>
                <button
                  type="button"
                  onClick={() => setAboutModalOpen(true)}
                  className="h-9 px-3 rounded-xl bg-stone-100 dark:bg-slate-800 hover:bg-stone-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition"
                >
                  <Info className="w-3.5 h-3.5" />
                  <span>About</span>
                </button>
                <button
                  type="button"
                  onClick={() => void logout()}
                  className="h-9 px-3 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>Logout</span>
                </button>
              </div>
            </div>
          </div>

          {/* 2. DEDICATED SETTINGS SCREENS LIST (No endless vertical scroll!) */}
          <div className="bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 rounded-2xl divide-y divide-stone-200 dark:divide-slate-800 overflow-hidden shadow-xs">
            {settingsScreensList.map((row) => (
              <button
                key={row.id}
                type="button"
                data-testid={`settings-open-${row.id}`}
                onClick={row.onClick}
                className="w-full px-4 py-3.5 hover:bg-stone-50 dark:hover:bg-slate-800/70 flex items-center justify-between gap-3 text-left cursor-pointer transition"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span className="w-9 h-9 rounded-xl bg-stone-100 dark:bg-slate-800 flex items-center justify-center shrink-0">
                    {row.icon}
                  </span>
                  <div className="min-w-0">
                    <div className="text-sm font-bold text-slate-900 dark:text-white truncate">{row.label}</div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 truncate">{row.sub}</div>
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
              </button>
            ))}
          </div>

          {/* 3. MANAGEMENT MODULES HUB */}
          <div className="bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 rounded-2xl p-4 shadow-xs space-y-3">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
              <Settings className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
              <span>Management Modules</span>
            </h3>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2.5">
              {controlHubItems.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={item.onClick}
                  className="text-left p-3 rounded-xl bg-stone-50 dark:bg-slate-800/70 hover:bg-amber-50/70 dark:hover:bg-slate-800 border border-stone-200 dark:border-slate-700 transition cursor-pointer flex items-start gap-2.5"
                >
                  <span className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${item.accent}`}>
                    {item.icon}
                  </span>
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-slate-900 dark:text-white truncate">{item.label}</div>
                    <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate mt-0.5">{item.sub}</div>
                  </div>
                </button>
              ))}
            </div>
          </div>
        </>
      )}

      {/* SUB-SCREEN: SYSTEM STATUS & CLOUD SYNC */}
      {activeSubScreen === 'device_pairing' && (
        <AdminDevicePairingPanel storeName={settings.name || 'Dera Shanwari'} />
      )}

      {activeSubScreen === 'system_status' && (
        <div className="bg-white dark:bg-[#0F1623] border border-stone-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 shadow-xs space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div
                className={`w-9 h-9 rounded-xl flex items-center justify-center ${
                  isOnline
                    ? 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                    : 'bg-amber-50 dark:bg-amber-500/15 text-amber-600 dark:text-amber-400'
                }`}
              >
                {isOnline ? <Wifi className="w-4 h-4" /> : <WifiOff className="w-4 h-4" />}
              </div>
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">System Status &amp; Cloud Sync</h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  {isOnline ? 'Connected to Firebase Firestore' : 'Offline — local IndexedDB cache active'}
                  {lastSyncedAt ? ` · Last synced ${formatKarachiTime(lastSyncedAt)}` : ''}
                </p>
              </div>
            </div>

            <button
              type="button"
              disabled={retryingSync || isSyncing}
              onClick={() => void handleRetrySync()}
              className="h-8 px-3.5 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-amber-500 dark:hover:bg-amber-400 text-white dark:text-slate-950 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 transition"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${retryingSync || isSyncing ? 'animate-spin' : ''}`} />
              <span>{retryingSync || isSyncing ? 'Syncing...' : 'Retry Sync Now'}</span>
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
            <div className="rounded-xl bg-stone-50 dark:bg-slate-900/80 border border-stone-200 dark:border-slate-800 p-3">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Network State</div>
              <div className={`font-bold mt-0.5 ${isOnline ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'}`}>
                {isOnline ? 'Online' : 'Offline'}
              </div>
            </div>
            <div className="rounded-xl bg-stone-50 dark:bg-slate-900/80 border border-stone-200 dark:border-slate-800 p-3">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Sync Health</div>
              <div className="font-bold text-slate-900 dark:text-white mt-0.5">{syncHealthState.label}</div>
            </div>
            <div className="rounded-xl bg-stone-50 dark:bg-slate-900/80 border border-stone-200 dark:border-slate-800 p-3">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Pending Outbox</div>
              <div className="font-bold font-mono tabular-nums text-slate-900 dark:text-white mt-0.5">
                {pendingSyncCount} item(s)
              </div>
            </div>
            <div className="rounded-xl bg-stone-50 dark:bg-slate-900/80 border border-stone-200 dark:border-slate-800 p-3">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Last Sync Error</div>
              <div className={`font-medium truncate mt-0.5 ${lastSyncError ? 'text-red-600 dark:text-rose-400' : 'text-emerald-600 dark:text-emerald-400'}`} title={lastSyncError || 'None'}>
                {lastSyncError || 'None'}
              </div>
            </div>
          </div>

          {lastSyncError && (
            <div className="rounded-xl bg-red-50 dark:bg-rose-950/50 border border-red-200 dark:border-rose-500/40 px-3 py-2 text-xs text-red-800 dark:text-rose-200 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span className="break-words">{lastSyncError}</span>
            </div>
          )}
        </div>
      )}

      {/* SUB-SCREEN: RESTAURANT SETTINGS (PRESERVED FULL FORM) */}
      {activeSubScreen === 'profile_form' && (
      <form
        id="restaurant-settings-section"
        onSubmit={handleSaveSettings}
        className="glass-panel rounded-2xl p-6 space-y-4"
      >
        <h2 className="text-base font-bold text-white flex items-center gap-2">
          <Settings className="w-4 h-4 text-amber-400" />
          <span>Restaurant Profile, Auto-Print, Delivery &amp; Printer Settings</span>
        </h2>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
          <div>
            <label className="text-slate-400 block mb-1">Restaurant Name</label>
            <input
              type="text"
              value={form.name}
              onChange={(e) => setForm({...form, name: e.target.value})}
              className="w-full px-3 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-white"
            />
          </div>
          <div>
            <label className="text-slate-400 block mb-1">Urdu Brand Name</label>
            <input
              type="text"
              value={form.urduName}
              onChange={(e) => setForm({...form, urduName: e.target.value})}
              className="w-full px-3 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-white"
            />
          </div>
          <div>
            <label className="text-slate-400 block mb-1">Official Restaurant WhatsApp</label>
            <input
              type="tel"
              value={form.officialWhatsApp}
              onChange={(e) => setForm({...form, officialWhatsApp: e.target.value})}
              placeholder="03XXXXXXXXX"
              className="w-full px-3 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-white"
            />
          </div>
          <div>
            <label className="text-slate-400 block mb-1">Restaurant Phone Number (Shown on Parchi)</label>
            <input
              type="tel"
              value={form.phone}
              onChange={(e) => setForm({...form, phone: e.target.value})}
              placeholder="03XXXXXXXXX"
              className="w-full px-3 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-white"
            />
          </div>
          <div>
            <label className="text-slate-400 block mb-1">Address</label>
            <input
              ref={addressInputRef}
              type="text"
              value={form.address}
              onChange={(e) => setForm({...form, address: e.target.value})}
              className="w-full px-3 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-white"
            />
          </div>
          <div>
            <label className="text-slate-400 block mb-1">Opening Hours</label>
            <input
              type="text"
              value={form.openingHours}
              onChange={(e) => setForm({...form, openingHours: e.target.value})}
              placeholder="e.g. 12:00 PM - 2:00 AM"
              className="w-full px-3 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-white"
            />
          </div>
          <div>
            <label className="text-slate-400 block mb-1">Default Delivery Fee (PKR)</label>
            <input
              type="number"
              value={form.defaultDeliveryFeePkr}
              onChange={(e) => setForm({...form, defaultDeliveryFeePkr: Number(e.target.value)})}
              className="w-full px-3 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-white"
            />
          </div>
          <div>
            <label className="text-slate-400 block mb-1">Tax %</label>
            <input
              type="number"
              step="0.1"
              value={form.taxPercent}
              onChange={(e) => setForm({...form, taxPercent: Number(e.target.value)})}
              className="w-full px-3 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-white"
            />
          </div>
          <div>
            <label className="text-slate-400 block mb-1">KDS Timer Target (Minutes)</label>
            <input
              type="number"
              value={form.prepTargetMinutes}
              onChange={(e) => setForm({...form, prepTargetMinutes: Number(e.target.value)})}
              className="w-full px-3 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-white"
            />
          </div>
          <div>
            <label className="text-slate-400 block mb-1">Thermal Paper Width</label>
            <select
              value={form.printerPaperWidth}
              onChange={(e) => setForm({...form, printerPaperWidth: e.target.value as '58mm' | '80mm'})}
              className="w-full px-3 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-white"
            >
              <option value="80mm">80mm (POS80)</option>
              <option value="58mm">58mm</option>
            </select>
          </div>
          <div>
            <label className="text-slate-400 block mb-1">EasyPaisa Number (Customer App)</label>
            <input
              type="tel"
              value={form.easypaisaNumber || ''}
              onChange={(e) => setForm({...form, easypaisaNumber: e.target.value})}
              placeholder="03XXXXXXXXX"
              className="w-full px-3 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-white font-mono"
            />
          </div>
          <div>
            <label className="text-slate-400 block mb-1">EasyPaisa Account Title</label>
            <input
              type="text"
              value={form.easypaisaTitle || ''}
              onChange={(e) => setForm({...form, easypaisaTitle: e.target.value})}
              placeholder="Account holder name"
              className="w-full px-3 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-white"
            />
          </div>
          <div>
            <label className="text-slate-400 block mb-1">JazzCash Number (Customer App)</label>
            <input
              type="tel"
              value={form.jazzcashNumber || ''}
              onChange={(e) => setForm({...form, jazzcashNumber: e.target.value})}
              placeholder="03XXXXXXXXX"
              className="w-full px-3 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-white font-mono"
            />
          </div>
          <div>
            <label className="text-slate-400 block mb-1">JazzCash Account Title</label>
            <input
              type="text"
              value={form.jazzcashTitle || ''}
              onChange={(e) => setForm({...form, jazzcashTitle: e.target.value})}
              placeholder="Account holder name"
              className="w-full px-3 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-white"
            />
          </div>
          <div className="flex items-end">
            <label className="w-full px-3 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-white flex items-center justify-between cursor-pointer">
              <span>Auto-Print Incoming Web Orders (No Accept Needed)</span>
              <input
                type="checkbox"
                checked={form.autoPrintWebOrders !== false}
                onChange={(e) => setForm({...form, autoPrintWebOrders: e.target.checked})}
                className="accent-amber-400 w-4 h-4"
              />
            </label>
          </div>
          <div>
            <label className="text-slate-400 block mb-1">Daily Closing Time (Auto-Reset Dashboard to 0)</label>
            <input
              type="time"
              value={form.dailyClosingTime || '12:00'}
              onChange={(e) => setForm({...form, dailyClosingTime: e.target.value})}
              className="w-full px-3 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-white font-mono"
            />
          </div>
          <div>
            <label className="text-slate-400 block mb-1">Default Opening Cash in Daraj (PKR)</label>
            <input
              type="number"
              min={0}
              value={form.openingCashPkr ?? 0}
              onChange={(e) => setForm({...form, openingCashPkr: Math.max(0, Number(e.target.value) || 0)})}
              className="w-full px-3 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-white font-mono"
            />
          </div>
          <div className="flex items-end">
            <label className="w-full px-3 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-white flex items-center justify-between cursor-pointer">
              <span>Auto-Create Daily PDF Report on Closing Time</span>
              <input
                type="checkbox"
                checked={form.autoGenerateDailyPdf !== false}
                onChange={(e) => setForm({...form, autoGenerateDailyPdf: e.target.checked})}
                className="accent-amber-400 w-4 h-4"
              />
            </label>
          </div>
        </div>

        <details className="rounded-xl border border-slate-800 bg-slate-950/60 px-3.5 py-2.5 text-xs">
          <summary className="cursor-pointer font-semibold text-slate-300 select-none">
            Advanced Printer &amp; Security Controls
          </summary>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-3">
            <div>
              <label className="text-slate-400 block mb-1">Local Thermal Print Bridge URL</label>
              <input
                type="url"
                value={form.localBridgeUrl}
                onChange={(e) => setForm({...form, localBridgeUrl: e.target.value})}
                className="w-full px-3 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-white"
              />
            </div>
            <div>
              <label className="text-slate-400 block mb-1">Optional Extra Confirmation PIN (Super Admin Auth Enforced)</label>
              <input
                type="text"
                inputMode="numeric"
                maxLength={12}
                value={form.deletePinCode ?? ''}
                onChange={(e) => setForm({...form, deletePinCode: e.target.value.replace(/\s+/g, '')})}
                placeholder="Optional (leave blank for Auth-only)"
                className="w-full px-3 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-white font-mono"
              />
            </div>
          </div>
        </details>

        {/* Order Flow Controls */}
        <div className="pt-4 border-t border-slate-800 space-y-3">
          <div>
            <h3 className="text-sm font-bold text-white">Order Flow Controls</h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Control online ordering availability, kitchen display mode, auto-accept, delivery minimum, and blocked numbers.
            </p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
            <label className="px-3 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-white flex items-center justify-between cursor-pointer">
              <span>Pause online orders</span>
              <input
                type="checkbox"
                checked={Boolean(form.pauseOnlineOrders)}
                onChange={(e) => setForm({...form, pauseOnlineOrders: e.target.checked})}
                className="accent-amber-400 w-4 h-4"
              />
            </label>
            <label className="px-3 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-white flex items-center justify-between cursor-pointer">
              <span>Kitchen display mode (/?mode=kitchen)</span>
              <input
                type="checkbox"
                checked={Boolean(form.kitchenModeEnabled)}
                onChange={(e) => setForm({...form, kitchenModeEnabled: e.target.checked})}
                className="accent-amber-400 w-4 h-4"
              />
            </label>
            <label className="px-3 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-white flex items-center justify-between cursor-pointer">
              <span>Auto-assign best rider when ready</span>
              <input
                type="checkbox"
                checked={Boolean(form.autoAssignRiderWhenReady)}
                onChange={(e) => setForm({...form, autoAssignRiderWhenReady: e.target.checked})}
                className="accent-amber-400 w-4 h-4"
              />
            </label>
            <div>
              <label className="text-slate-400 block mb-1">Auto-accept delay (seconds, 0 = manual)</label>
              <input
                type="number"
                min={0}
                max={300}
                value={form.autoAcceptSeconds ?? 0}
                onChange={(e) =>
                  setForm({...form, autoAcceptSeconds: Math.min(300, Math.max(0, Math.round(Number(e.target.value) || 0)))})
                }
                className="w-full px-3 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-white font-mono"
              />
            </div>
            <div>
              <label className="text-slate-400 block mb-1">Minimum delivery order (PKR)</label>
              <input
                type="number"
                min={0}
                max={50000}
                value={form.minDeliveryOrderPkr ?? 0}
                onChange={(e) =>
                  setForm({...form, minDeliveryOrderPkr: Math.min(50000, Math.max(0, Math.round(Number(e.target.value) || 0)))})
                }
                className="w-full px-3 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-white font-mono"
              />
            </div>
            <div>
              <label className="text-slate-400 block mb-1">Pause banner message</label>
              <input
                type="text"
                maxLength={240}
                value={form.pauseOnlineOrdersMessage || ''}
                onChange={(e) => setForm({...form, pauseOnlineOrdersMessage: e.target.value})}
                placeholder="We are temporarily paused. Please try again shortly."
                className="w-full px-3 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-white"
              />
            </div>
            <div className="md:col-span-2">
              <label className="text-slate-400 block mb-1">Blocked phone numbers (comma or newline separated)</label>
              <textarea
                rows={2}
                value={(form.blockedPhones || []).join(', ')}
                onChange={(e) =>
                  setForm({
                    ...form,
                    blockedPhones: e.target.value
                      .split(/[\n,;]+/)
                      .map((p) => p.trim())
                      .filter(Boolean),
                  })
                }
                placeholder="03001234567, 03119876543"
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-white font-mono"
              />
            </div>
          </div>
        </div>

        <button
          type="submit"
          className="px-5 py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer transition"
        >
          <Check className="w-4 h-4" />
          <span>Save All Settings</span>
        </button>
      </form>
      )}

      {/* SUB-SCREEN: CUSTOM TABLE QR CODE GENERATOR */}
      {activeSubScreen === 'qr_codes' && (
      <div className="glass-panel rounded-2xl p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-white flex items-center gap-2">
              <QrCode className="w-4 h-4 text-amber-400" />
              <span>Custom Table QR Codes (Auto-Detect Menu &amp; Table on Scan)</span>
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Each table gets a unique QR code linking directly to your Customer Website with{' '}
              <code className="text-amber-300 font-mono">?table=...</code> so scanning opens the menu with Dine-In &amp; that exact table selected automatically.
            </p>
          </div>
          <div className="flex flex-wrap gap-2 text-xs">
            {tables.length === 0 && (
              <button
                type="button"
                onClick={seedInitialFloorsAndTables}
                className="px-3 py-2 rounded-xl bg-slate-800 text-amber-200 font-semibold cursor-pointer"
              >
                Create Hall &amp; Floor Tables
              </button>
            )}
            <button
              type="button"
              disabled={qrCards.length === 0}
              onClick={() => printTableQrCards(qrCards, form.name, form.urduName)}
              className="px-4 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer transition"
            >
              <Printer className="w-4 h-4" />
              <span>Print All Table QR Cards ({qrCards.length})</span>
            </button>
          </div>
        </div>

        {/* Customer Website URL Bar + Instant Custom Table QR Builder */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 text-xs">
          <div className="lg:col-span-7 clay-card rounded-2xl p-4 space-y-2.5">
            <label className="text-slate-300 font-semibold block">
              Customer Website URL (Auto-Prefilled for All Table QRs)
            </label>
            <div className="flex flex-wrap gap-2">
              <input
                type="url"
                value={form.customerWebUrl || DEFAULT_CUSTOMER_WEB_URL}
                onChange={(e) => setForm({...form, customerWebUrl: e.target.value})}
                placeholder={DEFAULT_CUSTOMER_WEB_URL}
                className="flex-1 min-w-[220px] px-3 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-white font-mono"
              />
              <button
                type="button"
                onClick={handleSaveCustomerUrlOnly}
                className="px-4 py-2.5 rounded-xl bg-amber-400 text-slate-950 font-bold inline-flex items-center gap-1.5 cursor-pointer shrink-0"
              >
                <Check className="w-4 h-4" />
                <span>Save Website URL</span>
              </button>
              {effectiveQrBaseUrl.replace(/\/+$/, '') !== DEFAULT_CUSTOMER_WEB_URL && (
                <button
                  type="button"
                  onClick={() => setForm({...form, customerWebUrl: DEFAULT_CUSTOMER_WEB_URL})}
                  className="px-3 py-2.5 rounded-xl bg-slate-800 text-amber-200 font-semibold cursor-pointer shrink-0"
                >
                  Use {DEFAULT_CUSTOMER_WEB_URL}
                </button>
              )}
            </div>
            <p className="text-[11px] text-emerald-300 font-mono truncate">
              Live QR Pattern: {buildTableQrUrl(effectiveQrBaseUrl, '1')}
            </p>
          </div>

          <div className="lg:col-span-5 clay-card rounded-2xl p-4 space-y-2">
            <label className="text-slate-300 font-semibold block">
              Instant Custom QR / Add New Table (e.g. 15, VIP-1, Hall-4)
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                value={customQrLabel}
                onChange={(e) => setCustomQrLabel(e.target.value)}
                placeholder="Enter custom Table # or name..."
                className="flex-1 px-3 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-white"
              />
              <button
                type="button"
                disabled={!customQrLabel.trim()}
                onClick={handleAddCustomQrTable}
                className="px-3.5 py-2.5 rounded-xl bg-emerald-500 text-slate-950 font-bold inline-flex items-center gap-1 disabled:opacity-40 cursor-pointer shrink-0"
              >
                <Plus className="w-4 h-4" />
                <span>Add Table</span>
              </button>
            </div>
            {customPreviewOrNote(customQrCard, handleCopyQrLink)}
          </div>
        </div>

        {/* Per-Table QR Cards Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3 text-xs">
          {qrCards.map((card) => (
            <div
              key={card.id}
              className="clay-card rounded-2xl p-3.5 flex flex-col justify-between gap-3 border border-slate-800/90"
            >
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="text-sm font-extrabold text-white">Table {card.number}</div>
                  <div className="text-[11px] text-slate-400">
                    {card.floorName || 'Dining'}
                    {card.seats ? ` · ${card.seats} seats` : ''}
                  </div>
                </div>
                <a
                  href={card.targetUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="p-2 rounded-lg bg-slate-900 border border-slate-700 text-amber-300 hover:border-amber-400"
                  title={`Test Table ${card.number} link`}
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              </div>

              <div className="bg-white rounded-xl p-2.5 flex items-center justify-center">
                <img
                  src={card.qrDataUrl}
                  alt={`Table ${card.number} QR Code`}
                  className="w-36 h-36 object-contain"
                />
              </div>

              <div className="font-mono text-[10px] text-slate-400 truncate" title={card.targetUrl}>
                {card.targetUrl}
              </div>

              <div className="grid grid-cols-3 gap-1.5">
                <button
                  type="button"
                  onClick={() => handleCopyQrLink(card)}
                  className="py-1.5 px-2 rounded-lg bg-slate-900 border border-slate-700 text-slate-200 font-semibold inline-flex items-center justify-center gap-1 cursor-pointer"
                >
                  {copiedQrId === card.id ? (
                    <Check className="w-3 h-3 text-emerald-400" />
                  ) : (
                    <Copy className="w-3 h-3" />
                  )}
                  <span>{copiedQrId === card.id ? 'Copied' : 'Copy'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => downloadQrPng(card.qrDataUrl, card.number)}
                  className="py-1.5 px-2 rounded-lg bg-slate-900 border border-slate-700 text-slate-200 font-semibold inline-flex items-center justify-center gap-1 cursor-pointer"
                >
                  <Download className="w-3 h-3" />
                  <span>PNG</span>
                </button>
                <button
                  type="button"
                  onClick={() => printTableQrCards([card], form.name, form.urduName)}
                  className="py-1.5 px-2 rounded-lg bg-amber-400/15 border border-amber-400/40 text-amber-200 font-semibold inline-flex items-center justify-center gap-1 cursor-pointer"
                >
                  <Printer className="w-3 h-3" />
                  <span>Print</span>
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>
      )}

      {/* SUB-SCREEN: PARCHI / RECEIPT TEMPLATE DESIGNER + THERMAL PRINTER */}
      {activeSubScreen === 'printer' && (
      <div className="space-y-4">
      <div className="glass-panel rounded-2xl p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-white flex items-center gap-2">
              <FileText className="w-4 h-4 text-amber-400" />
              <span>Parchi (Receipt) Layout &amp; Content Editor</span>
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Choose which fields appear on Kitchen &amp; Customer Parchis, edit custom text, and reorder where each section prints.
            </p>
          </div>
          <div className="flex flex-wrap gap-2 text-xs">
            <button
              type="button"
              onClick={() => setTpl(DEFAULT_RECEIPT_TEMPLATE)}
              className="px-3 py-2 rounded-xl bg-slate-800 text-slate-200 font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset Default</span>
            </button>
            <button
              type="button"
              onClick={handleSaveParchiOnly}
              className="px-4 py-2 rounded-xl bg-amber-400 text-slate-950 font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <Check className="w-4 h-4" />
              <span>Save Parchi Layout</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
          {/* Left Editor Controls */}
          <div className="xl:col-span-7 space-y-4">
            {/* Custom Texts */}
            <div className="clay-card rounded-2xl p-4 space-y-3 text-xs">
              <h3 className="font-bold text-white">1. Custom Headings, Phone &amp; Notes</h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="text-slate-400 block mb-1">Header Title (Top)</label>
                  <input
                    type="text"
                    value={tpl.headerTitle}
                    onChange={(e) => setTpl({...tpl, headerTitle: e.target.value})}
                    className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-white"
                  />
                </div>
                <div>
                  <label className="text-slate-400 block mb-1">Header Subtitle / Tagline</label>
                  <input
                    type="text"
                    value={tpl.headerSubtitle}
                    onChange={(e) => setTpl({...tpl, headerSubtitle: e.target.value})}
                    className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-white"
                  />
                </div>
                <div>
                  <label className="text-slate-400 block mb-1">Parchi Phone Override</label>
                  <input
                    type="text"
                    value={tpl.headerPhone}
                    onChange={(e) => setTpl({...tpl, headerPhone: e.target.value})}
                    placeholder={form.phone || 'Uses Restaurant Phone'}
                    className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-white"
                  />
                </div>
                <div>
                  <label className="text-slate-400 block mb-1">Kitchen Parchi Heading</label>
                  <input
                    type="text"
                    value={tpl.kitchenHeaderTitle}
                    onChange={(e) => setTpl({...tpl, kitchenHeaderTitle: e.target.value})}
                    className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-white"
                  />
                </div>
                <div>
                  <label className="text-slate-400 block mb-1">Top Banner Line (Optional)</label>
                  <input
                    type="text"
                    value={tpl.topBannerText}
                    onChange={(e) => setTpl({...tpl, topBannerText: e.target.value})}
                    className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-white"
                  />
                </div>
                <div>
                  <label className="text-slate-400 block mb-1">Pre-Items Note (Above Dishes)</label>
                  <input
                    type="text"
                    value={tpl.preItemsNote}
                    onChange={(e) => setTpl({...tpl, preItemsNote: e.target.value})}
                    placeholder="e.g. Freshly prepared on order"
                    className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-white"
                  />
                </div>
                <div>
                  <label className="text-slate-400 block mb-1">Post-Total Note (Below Total)</label>
                  <input
                    type="text"
                    value={tpl.postTotalNote}
                    onChange={(e) => setTpl({...tpl, postTotalNote: e.target.value})}
                    placeholder="e.g. Home delivery available"
                    className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-white"
                  />
                </div>
                <div>
                  <label className="text-slate-400 block mb-1">Urdu Greeting Line</label>
                  <input
                    type="text"
                    value={tpl.urduGreeting}
                    onChange={(e) => setTpl({...tpl, urduGreeting: e.target.value})}
                    className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-white"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="text-slate-400 block mb-1">Bottom Footer Text</label>
                  <input
                    type="text"
                    value={tpl.footerText}
                    onChange={(e) => setTpl({...tpl, footerText: e.target.value})}
                    className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-white"
                  />
                </div>
              </div>
            </div>

            {/* Feature Toggles */}
            <div className="clay-card rounded-2xl p-4 space-y-3 text-xs">
              <h3 className="font-bold text-white">2. Features to Show / Hide on Parchi</h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                {(
                  [
                    ['printKitchenBeforeCustomer', 'Print Kitchen Parchi First'],
                    ['showBrandHeader', 'Restaurant Name & Header'],
                    ['showAddress', 'Restaurant Address'],
                    ['showPhone', 'Restaurant Phone Number'],
                    ['showOrderNumber', 'Order Number'],
                    ['showOrderType', 'Order Type (Dine/Delivery)'],
                    ['showChannel', 'Source (Web / POS / WA)'],
                    ['showDateTime', 'Exact Date & Time'],
                    ['showTableAndGuests', 'Table # & Guest Count'],
                    ['showCustomerName', 'Customer Name'],
                    ['showCustomerPhone', 'Customer Phone'],
                    ['showCustomerAddress', 'Delivery Address & Note'],
                    ['showItemNotes', 'Dish Cooking Notes'],
                    ['showItemModifiers', 'Dish Modifiers / Add-ons'],
                    ['showItemPricesOnCustomer', 'Prices on Customer Parchi'],
                    ['showItemPricesOnKitchen', 'Prices on Kitchen Parchi'],
                    ['showSubtotalBreakdown', 'Delivery/Discount Breakdown'],
                    ['showPaymentMethod', 'Payment Method & Status'],
                    ['showRiderDetails', 'Assigned Rider Name/Phone'],
                    ['showTopBanner', 'Top Banner Line'],
                    ['showPreItemsNote', 'Pre-Items Note'],
                    ['showPostTotalNote', 'Post-Total Note'],
                    ['showUrduGreeting', 'Urdu Greeting Line'],
                    ['showFooter', 'Bottom Footer Message'],
                  ] as [keyof ReceiptTemplateConfig, string][]
                ).map(([key, label]) => (
                  <label
                    key={key}
                    className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-slate-950 border border-slate-800/80 cursor-pointer"
                  >
                    <span className="text-slate-200">{label}</span>
                    <input
                      type="checkbox"
                      checked={Boolean(tpl[key])}
                      onChange={() => toggleTplBool(key)}
                      className="accent-amber-400 w-4 h-4 shrink-0"
                    />
                  </label>
                ))}
              </div>
            </div>

            {/* Section Placement Order */}
            <div className="clay-card rounded-2xl p-4 space-y-2.5 text-xs">
              <h3 className="font-bold text-white">3. Parchi Section Placement (Top → Bottom Order)</h3>
              <div className="space-y-1.5">
                {tpl.sectionOrder.map((sec, idx) => (
                  <div
                    key={sec}
                    className="flex items-center justify-between px-3 py-2 rounded-xl bg-slate-950 border border-slate-800"
                  >
                    <span className="text-slate-200 font-medium">
                      {idx + 1}. {SECTION_LABELS[sec]}
                    </span>
                    <div className="flex gap-1">
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => moveSection(idx, -1)}
                        className="p-1.5 rounded-lg bg-slate-800 text-slate-200 disabled:opacity-30 cursor-pointer"
                        title="Move Up"
                      >
                        <ArrowUp className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === tpl.sectionOrder.length - 1}
                        onClick={() => moveSection(idx, 1)}
                        className="p-1.5 rounded-lg bg-slate-800 text-slate-200 disabled:opacity-30 cursor-pointer"
                        title="Move Down"
                      >
                        <ArrowDown className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Right Live Thermal Parchi Preview */}
          <div className="xl:col-span-5 clay-card rounded-2xl p-4 space-y-3 xl:sticky xl:top-20">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex gap-1 p-1 rounded-xl bg-slate-950 border border-slate-800 text-xs">
                <button
                  type="button"
                  onClick={() => setPreviewMode('customer_receipt')}
                  className={`px-3 py-1.5 rounded-lg font-bold cursor-pointer ${
                    previewMode === 'customer_receipt' ? 'bg-amber-400 text-slate-950' : 'text-slate-300'
                  }`}
                >
                  Customer Parchi
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewMode('kitchen_ticket')}
                  className={`px-3 py-1.5 rounded-lg font-bold cursor-pointer ${
                    previewMode === 'kitchen_ticket' ? 'bg-amber-400 text-slate-950' : 'text-slate-300'
                  }`}
                >
                  Kitchen Parchi
                </button>
              </div>

              <button
                type="button"
                onClick={() =>
                  triggerSystemPrintWindow(livePreviewText, form.printerPaperWidth, 'Test Parchi Print')
                }
                className="px-3 py-1.5 rounded-xl bg-slate-800 text-amber-200 text-xs font-semibold flex items-center gap-1 cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>Test Print</span>
              </button>
            </div>

            <div className="bg-white text-slate-950 rounded-xl p-4 overflow-x-auto shadow-inner">
              <pre className="font-mono text-[11px] leading-snug whitespace-pre mx-auto w-fit">
                {livePreviewText}
              </pre>
            </div>
          </div>
        </div>
      </div>

      {/* 7. CONNECTED DEVICE DIRECT PRINTER & PRINT BRIDGE GUIDE (Collapsed by default) */}
      <details className="glass-panel rounded-2xl p-4 sm:p-5 text-xs text-slate-300">
        <summary className="cursor-pointer font-bold text-white flex items-center gap-2 select-none">
          <Printer className="w-4 h-4 text-amber-400 shrink-0" />
          <span>Advanced: Local Thermal Print Bridge / USB Serial</span>
        </summary>
        <div className="pt-3 space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            {serialPrinterConnected ? (
              <button
                type="button"
                onClick={disconnectDirectPrinter}
                className="px-3 py-2 rounded-xl bg-emerald-500/20 border border-emerald-400/50 text-emerald-200 font-bold cursor-pointer"
              >
                Connected: {serialPrinterName} (Disconnect)
              </button>
            ) : (
              <button
                type="button"
                onClick={connectDirectPrinter}
                className="px-3 py-2 rounded-xl bg-amber-400 text-slate-950 font-bold cursor-pointer"
              >
                Connect USB / Serial Printer
              </button>
            )}
            <button
              type="button"
              onClick={async () => {
                const ok = await checkPrintBridgeStatus();
                pushToast(ok ? 'success' : 'warning', ok ? 'Local Print Bridge Online.' : 'Local Print Bridge offline.');
              }}
              className={`px-3 py-2 rounded-xl border font-semibold cursor-pointer ${
                bridgeOnline
                  ? 'bg-emerald-500/15 border-emerald-400/40 text-emerald-300'
                  : 'bg-slate-900 border-slate-700 text-slate-300'
              }`}
            >
              Bridge: {bridgeOnline ? 'Online' : 'Check Bridge'}
            </button>
          </div>
          <p className="text-slate-400">
            Connect a USB/Serial thermal printer directly via Chrome/Edge Web Serial (one-time browser pairing click), OR run{' '}
            <button
              type="button"
              onClick={downloadPrintBridgeScript}
              className="text-amber-300 underline cursor-pointer"
            >
              dera-print-bridge.mjs
            </button>{' '}
            on your counter PC (<code className="font-mono text-amber-200">node dera-print-bridge.mjs</code>) for silent background POS80 printing on every incoming customer order. When neither is connected, the browser print dialog opens automatically.
          </p>
        </div>
      </details>
      </div>
      )}

      {/* SUB-SCREEN: TABLE & FLOOR CONFIG + STAFF RBAC */}
      {activeSubScreen === 'tables_rbac' && (
      <div id="security-rbac-section" className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="glass-panel rounded-2xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-white">3D Dining Tables ({tables.length})</h3>
              <p className="text-[11px] text-slate-400">
                Customize round or square 3D shapes and exact chair counts (1–40 seats).
              </p>
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                onClick={() => setTableModalState({mode: 'create'})}
                className="px-3 py-1.5 rounded-lg bg-amber-400 text-slate-950 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>3D Designer</span>
              </button>
              <button
                type="button"
                onClick={seedInitialFloorsAndTables}
                className="px-3 py-1.5 rounded-lg bg-slate-800 text-xs text-amber-200 cursor-pointer"
              >
                Seed Hall &amp; 2nd Floor
              </button>
            </div>
          </div>

          <form onSubmit={handleAddTable} className="space-y-3 text-xs">
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
              <select
                value={newTableFloor}
                onChange={(e) => setNewTableFloor(e.target.value)}
                aria-label="Table floor"
                className="px-2 py-2 rounded-xl bg-slate-950 border border-slate-800 text-white"
              >
                {(floors.length ? floors : [{id: 'hall', name: 'Hall'}, {id: 'second_floor', name: '2nd Floor'}]).map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
              </select>
              <input
                type="text"
                value={newTableNum}
                onChange={(e) => setNewTableNum(e.target.value)}
                placeholder="Table #"
                aria-label="Table number"
                className="px-2 py-2 rounded-xl bg-slate-950 border border-slate-800 text-white"
                required
              />
              <select
                value={newTableShape}
                onChange={(e) => setNewTableShape(e.target.value as 'round' | 'square')}
                aria-label="Table shape"
                className="px-2 py-2 rounded-xl bg-slate-950 border border-slate-800 text-white"
              >
                <option value="round">Round 3D</option>
                <option value="square">Square 3D</option>
              </select>
              <input
                type="number"
                min={1}
                max={40}
                value={newTableSeats}
                onChange={(e) => setNewTableSeats(e.target.value)}
                placeholder="Seats"
                aria-label="Seat count"
                className="px-2 py-2 rounded-xl bg-slate-950 border border-slate-800 text-white"
              />
              <button
                type="submit"
                aria-label="Quick add 3D table"
                className="px-3 py-2 rounded-xl bg-amber-400 text-slate-950 font-bold cursor-pointer inline-flex items-center justify-center gap-1 col-span-2 sm:col-span-1"
              >
                <Plus className="w-4 h-4" />
                <span>Add</span>
              </button>
            </div>

            <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-3 flex items-center justify-between gap-3">
              <div className="space-y-0.5">
                <div className="text-[11px] font-bold text-white">Live 3D Preview</div>
                <div className="text-[10px] text-slate-400">
                  Table {newTableNum.trim() || 'New'} · {newTableShape === 'round' ? 'Round' : 'Square'} ·{' '}
                  {clampSeatCount(Number(newTableSeats) || 4)} exact chairs
                </div>
              </div>
              <Table3DRenderer
                tableNumberLabel={`T${newTableNum.trim() || 'NEW'}`}
                shape={newTableShape}
                seats={clampSeatCount(Number(newTableSeats) || 4)}
                status="free"
                stageSize={96}
                isPreview
              />
            </div>
          </form>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-h-80 overflow-y-auto text-xs pr-0.5">
            {sortedTables.map((t) => (
              <div key={t.id} className="clay-card rounded-xl p-2.5 flex items-center justify-between gap-2.5">
                <div className="flex items-center gap-2.5 min-w-0">
                  <Table3DRenderer
                    tableNumberLabel={`T${t.number}`}
                    shape={t.shape}
                    seats={t.seats}
                    status={t.status === 'occupied' ? 'occupied' : t.status === 'reserved' ? 'reserved' : 'free'}
                    stageSize={68}
                    rotationDeg={t.rotationDeg || 0}
                  />
                  <div className="min-w-0">
                    <div className="font-bold text-white truncate">
                      Table {t.number}
                      {t.label ? ` · ${t.label}` : ''}
                    </div>
                    <div className="text-[11px] text-slate-400 truncate">
                      {t.floorName || 'Main Hall'} · {t.seats} chairs · {t.shape === 'round' ? 'Round' : 'Square'}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    aria-label={`Edit 3D Table ${t.number}`}
                    onClick={() => setTableModalState({mode: 'edit', table: t})}
                    className="p-1.5 rounded-lg bg-slate-800 text-amber-300 hover:bg-slate-700 cursor-pointer"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label={`Delete Table ${t.number}`}
                    onClick={() => safeDeleteDoc('tables', t.id)}
                    className="p-1.5 rounded-lg bg-slate-800 text-slate-400 hover:text-rose-400 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>

          {tableModalState && (
            <TableCustomizerModal
              open={true}
              mode={tableModalState.mode}
              initialTable={tableModalState.mode === 'edit' ? tableModalState.table : null}
              existingTables={tables}
              floors={floors}
              canDelete={true}
              isOccupied={
                tableModalState.mode === 'edit'
                  ? Boolean(
                      tableModalState.table.status === 'occupied' &&
                        tableModalState.table.activeOrderId,
                    )
                  : false
              }
              onClose={() => setTableModalState(null)}
              onSaveCreate={handleCreateSettingsTable}
              onSaveEdit={handleEditSettingsTable}
              onDelete={handleDeleteSettingsTable}
            />
          )}
        </div>

        <div className="glass-panel rounded-2xl p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <Shield className="w-4 h-4 text-amber-400" />
              <span>Admin &amp; Staff RBAC Accounts ({admins.length})</span>
            </h3>
            <button
              type="button"
              onClick={() => navigateTo('access_control')}
              className="px-2.5 py-1 rounded-lg bg-amber-400/15 border border-amber-400/40 text-amber-200 text-[11px] font-semibold cursor-pointer"
            >
              Open Gmail RBAC →
            </button>
          </div>
          {isOwner && (
            <form onSubmit={handleSaveAdminUser} className="grid grid-cols-2 gap-2 text-xs">
              <input
                type="text"
                value={staffUid}
                onChange={(e) => setStaffUid(e.target.value)}
                placeholder="Firebase Auth UID"
                className="px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-white"
                required
              />
              <input
                type="email"
                value={staffEmail}
                onChange={(e) => setStaffEmail(e.target.value)}
                placeholder="Google Email"
                className="px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-white"
                required
              />
              <input
                type="text"
                value={staffName}
                onChange={(e) => setStaffName(e.target.value)}
                placeholder="Display Name"
                className="px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-white"
              />
              <select
                value={staffRole}
                onChange={(e) => setStaffRole(e.target.value as AdminRole)}
                className="px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-white"
              >
                <option value="manager">Manager</option>
                <option value="cashier">Cashier</option>
                <option value="waiter">Waiter</option>
                <option value="kitchen">Kitchen</option>
                <option value="accountant">Accountant</option>
              </select>
              <button
                type="submit"
                className="col-span-2 py-2 rounded-xl bg-amber-400 text-slate-950 font-bold cursor-pointer"
              >
                Grant Role
              </button>
            </form>
          )}
          <div className="space-y-1.5 max-h-48 overflow-y-auto text-xs">
            {admins.map((a) => (
              <div key={a.uid} className="clay-card rounded-xl p-2.5 flex items-center justify-between">
                <div>
                  <div className="font-semibold text-white">{a.email}</div>
                  <div className="text-slate-400 capitalize">{a.role}</div>
                </div>
                <span className={a.active ? 'text-emerald-400 font-semibold' : 'text-rose-400'}>
                  {a.active ? 'Active' : 'Disabled'}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>
      )}

      <AlertSoundPickerModal
        portal="admin"
        open={soundModalOpen}
        onClose={() => setSoundModalOpen(false)}
      />

      {/* Edit Admin Profile Modal */}
      {editProfileOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-[2px] flex items-center justify-center p-4"
          onClick={() => setEditProfileOpen(false)}
        >
          <form
            onSubmit={handleSaveAdminProfileModal}
            onClick={(e) => e.stopPropagation()}
            className="bg-white dark:bg-[#0F1623] border border-stone-200 dark:border-slate-800 rounded-2xl shadow-xl max-w-md w-full p-5 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Edit3 className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                <span>Edit Admin Profile</span>
              </h3>
              <button
                type="button"
                onClick={() => setEditProfileOpen(false)}
                className="w-7 h-7 rounded-lg hover:bg-stone-100 dark:hover:bg-slate-800 text-slate-500 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Admin Display Name *
                </label>
                <input
                  type="text"
                  required
                  value={profileDisplayName}
                  onChange={(e) => setProfileDisplayName(e.target.value)}
                  className="w-full h-9 px-3 rounded-lg bg-white dark:bg-slate-950 border border-stone-200 dark:border-slate-700 text-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Linked Google Account (Read-Only)
                </label>
                <input
                  type="email"
                  disabled
                  value={adminEmail}
                  className="w-full h-9 px-3 rounded-lg bg-stone-100 dark:bg-slate-900 border border-stone-200 dark:border-slate-800 text-slate-500 font-mono"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditProfileOpen(false)}
                className="h-8 px-3 rounded-lg border border-stone-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-300 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingProfile}
                className="h-8 px-4 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-amber-500 dark:hover:bg-amber-400 text-white dark:text-slate-950 text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                {savingProfile ? 'Saving...' : 'Save Profile'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* About Dera Shanwari Modal */}
      {aboutModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-[2px] flex items-center justify-center p-4"
          onClick={() => setAboutModalOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white dark:bg-[#0F1623] border border-amber-300/60 dark:border-amber-500/40 rounded-2xl shadow-xl max-w-md w-full p-5 space-y-3.5"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
                <Crown className="w-4 h-4 text-amber-500" />
                <span>About {form.name}</span>
              </h3>
              <button
                type="button"
                onClick={() => setAboutModalOpen(false)}
                className="w-7 h-7 rounded-lg hover:bg-stone-100 dark:hover:bg-slate-800 text-slate-500 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="text-xs text-slate-600 dark:text-slate-300 space-y-2 leading-relaxed">
              <p>
                <strong>{form.name}</strong> ({form.urduName}) — {form.descriptor || 'Restaurant and Fast Food'}.
              </p>
              <p>
                Unified restaurant platform powering Customer Ordering, Admin Portal, Counter POS &amp; Printing, Waiter Dine-In, and Rider Delivery with real-time Firebase sync and offline support.
              </p>
              {form.address && (
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  <strong>Address:</strong> {form.address}
                </p>
              )}
              {form.phone && (
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  <strong>Contact:</strong> {form.phone}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={() => setAboutModalOpen(false)}
              className="w-full h-9 rounded-xl bg-slate-900 dark:bg-amber-500 text-white dark:text-slate-950 text-xs font-bold cursor-pointer"
            >
              Close
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

function customPreviewOrNote(
  customQrCard: TableQrCardItem | null,
  onCopy: (card: TableQrCardItem) => void,
) {
  if (!customQrCard) {
    return (
      <p className="text-[11px] text-slate-400">
        Type any table number or VIP hall name above to preview, download PNG, or add it directly to your QR list.
      </p>
    );
  }
  return (
    <div className="flex items-center justify-between gap-2 bg-slate-950 border border-slate-800 rounded-xl p-2">
      <div className="flex items-center gap-2 min-w-0">
        <img
          src={customQrCard.qrDataUrl}
          alt={`Custom Table ${customQrCard.number} QR`}
          className="w-10 h-10 rounded bg-white p-0.5 shrink-0"
        />
        <div className="min-w-0">
          <div className="font-bold text-white truncate">Table {customQrCard.number}</div>
          <div className="font-mono text-[10px] text-amber-300 truncate">{customQrCard.targetUrl}</div>
        </div>
      </div>
      <div className="flex gap-1 shrink-0">
        <button
          type="button"
          onClick={() => onCopy(customQrCard)}
          className="p-1.5 rounded-lg bg-slate-800 text-slate-200 cursor-pointer"
          title="Copy link"
        >
          <Copy className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={() => downloadQrPng(customQrCard.qrDataUrl, customQrCard.number)}
          className="p-1.5 rounded-lg bg-slate-800 text-amber-300 cursor-pointer"
          title="Download QR PNG"
        >
          <Download className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
}
