import React, {useMemo, useState} from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  BookOpen,
  ChevronDown,
  ChevronRight,
  CreditCard,
  Download,
  ExternalLink,
  Lock,
  MapPin,
  MessageCircle,
  PackageCheck,
  Phone,
  Printer,
  Search,
  ShoppingBag,
  Star,
  Trash2,
  UserCheck,
  Utensils,
  X,
} from 'lucide-react';
import {useAdminData} from '../context/AdminDataContext';
import {
  compareDateDesc,
  formatKarachiTime,
  formatPkr,
  getKarachiDateKey,
  normalizePkPhone,
  toSafeIsoString,
  toWhatsAppNumber,
} from '../lib/format';
import {buildGoogleMapsUrl, normalizeGoogleMapsUrl} from '../lib/locationSharing';
import {resolveOrderDisplayStatusLabel} from '../lib/orderStateMachine';
import {evaluateCustomerCreditLimit} from '../lib/paymentLedger';
import {
  dispatchRawBtTextPrint,
  formatCustomerKhataStatementText,
  getPaperWidthSetting,
} from '../lib/rawbtPrint';
import {downloadCustomerKhataStatementPdf} from '../lib/reports';
import type {CustomerRecord, KhataTransactionType, OrderRecord, OrderReview} from '../types';

interface UnifiedCustomerSummary {
  key: string;
  docId?: string;
  name: string;
  phone: string;
  normalizedPhone: string;
  address: string;
  deliveryInstructions?: string;
  addressLabel?: 'Home' | 'Office' | 'Other';
  lastLat?: number;
  lastLng?: number;
  locationMapUrl?: string;
  locationUpdatedAt?: string;
  websiteLoggedIn: boolean;
  loggedInAt?: string;
  source?: string;
  khataBalancePkr: number;
  creditLimitPkr: number;
  totalCreditGivenPkr: number;
  totalRepaidPkr: number;
  lastKhataAt?: string;
  creditStatus: NonNullable<CustomerRecord['creditStatus']>;
  totalOrdersCount: number;
  totalBuyPkr: number;
  totalItemsQty: number;
  lastOrderAt?: string;
  orders: OrderRecord[];
  itemsBreakdown: {name: string; qty: number; spentPkr: number}[];
  reviewsSubmitted: OrderReview[];
}

type DirectoryFilter = 'all' | 'khata_due' | 'over_limit' | 'web_login' | 'live_gps' | 'repeat' | 'reviewed';
type LedgerPeriodFilter = 'today' | 'month' | 'all';
type CustomersScreen = 'home' | 'list' | 'khata_ledger' | 'reviews' | 'detail';

export const CustomersView: React.FC = () => {
  const {
    customers,
    orders,
    reviews,
    khataTransactions,
    settings,
    isAuthorizedAdmin,
    recordKhataOperation,
    updateCustomerCreditLimit,
    deleteCustomerRecord,
    safeSetDoc,
    pushToast,
  } = useAdminData();

  const [screen, setScreen] = useState<CustomersScreen>('home');
  const [searchTerm, setSearchTerm] = useState('');
  const [filterMode, setFilterMode] = useState<DirectoryFilter>('all');
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [ledgerPeriod, setLedgerPeriod] = useState<LedgerPeriodFilter>('all');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [printingStatement, setPrintingStatement] = useState(false);
  const [globalLedgerSearch, setGlobalLedgerSearch] = useState('');

  // Detail accordion toggles (collapsed by default for clean, zero-clutter layout)
  const [openKhataSection, setOpenKhataSection] = useState(false);
  const [openOrdersSection, setOpenOrdersSection] = useState(false);
  const [openItemsSection, setOpenItemsSection] = useState(false);

  // Credit Limit Editor State
  const [limitInput, setLimitInput] = useState('');
  const [editingLimitKey, setEditingLimitKey] = useState<string | null>(null);
  const [savingLimit, setSavingLimit] = useState(false);

  // Customer Deletion Modal State
  const [deletingCustomer, setDeletingCustomer] = useState<UnifiedCustomerSummary | null>(null);
  const [deleteCustomerReason, setDeleteCustomerReason] = useState('');
  const [isDeletingCustomer, setIsDeletingCustomer] = useState(false);

  // Khata Action Modal State (Repayment or Charge)
  const [khataModal, setKhataModal] = useState<{
    customer: UnifiedCustomerSummary;
    type: Extract<KhataTransactionType, 'repayment' | 'credit_charge'>;
  } | null>(null);
  const [khataAmount, setKhataAmount] = useState('');
  const [khataMethod, setKhataMethod] = useState('Cash');
  const [khataNote, setKhataNote] = useState('');
  const [khataPin, setKhataPin] = useState('');
  const [submittingKhata, setSubmittingKhata] = useState(false);

  const reviewByOrderId = useMemo(() => {
    const map = new Map<string, OrderReview>();
    for (const r of reviews) {
      map.set(r.orderId || r.id, r);
    }
    return map;
  }, [reviews]);

  const unifiedCustomers = useMemo(() => {
    const byKey = new Map<
      string,
      {
        key: string;
        doc?: CustomerRecord;
        orders: OrderRecord[];
        fallbackName: string;
        fallbackPhone: string;
        fallbackAddress: string;
        fallbackLat?: number;
        fallbackLng?: number;
        fallbackMapUrl?: string;
        fallbackInstructions?: string;
        fallbackAddressLabel?: 'Home' | 'Office' | 'Other';
      }
    >();

    const resolvePhoneGroupKey = (rawPhone?: string, fallbackId?: string): string => {
      const p = (rawPhone || '').trim();
      if (p && !/^table-/i.test(p)) {
        const norm = normalizePkPhone(p);
        if (norm.length >= 7) return `ph_${norm}`;
      }
      return fallbackId || `anon_${Math.random().toString(36).slice(2, 8)}`;
    };

    for (const c of customers) {
      const key = resolvePhoneGroupKey(c.phone, `doc_${c.id}`);
      const existing = byKey.get(key);
      if (existing) {
        existing.doc = {
          ...existing.doc,
          ...c,
          lastLat: c.lastLat ?? existing.doc?.lastLat,
          lastLng: c.lastLng ?? existing.doc?.lastLng,
          locationMapUrl: c.locationMapUrl || existing.doc?.locationMapUrl,
          websiteLoggedIn: Boolean(c.websiteLoggedIn || existing.doc?.websiteLoggedIn),
          address: c.address || existing.doc?.address,
          name: c.name || existing.doc?.name || 'Customer',
          creditLimitPkr: Math.max(c.creditLimitPkr || 0, existing.doc?.creditLimitPkr || 0),
          khataBalancePkr: c.khataBalancePkr ?? existing.doc?.khataBalancePkr ?? 0,
        };
      } else {
        byKey.set(key, {
          key,
          doc: c,
          orders: [],
          fallbackName: c.name || 'Customer',
          fallbackPhone: c.phone || '',
          fallbackAddress: c.address || '',
          fallbackLat: c.lastLat,
          fallbackLng: c.lastLng,
          fallbackMapUrl: c.locationMapUrl,
          fallbackInstructions: c.deliveryInstructions,
          fallbackAddressLabel: c.addressLabel,
        });
      }
    }

    const asAddressLabel = (val?: string): 'Home' | 'Office' | 'Other' | undefined =>
      val === 'Home' || val === 'Office' || val === 'Other' ? val : undefined;

    for (const o of orders) {
      const rawPhone = (o.customerPhone || '').trim();
      const isTablePlaceholder = !rawPhone || /^table-/i.test(rawPhone);
      if (isTablePlaceholder && (!o.customerName || /guest$/i.test(o.customerName))) {
        continue;
      }
      const key = resolvePhoneGroupKey(rawPhone, `ord_${o.customerId || o.id}`);
      const existing = byKey.get(key);
      if (existing) {
        existing.orders.push(o);
        if (!existing.fallbackName || existing.fallbackName === 'Customer') {
          existing.fallbackName = o.customerName || existing.fallbackName;
        }
        if (!existing.fallbackPhone && rawPhone) existing.fallbackPhone = rawPhone;
        if (!existing.fallbackAddress && o.deliveryAddress) existing.fallbackAddress = o.deliveryAddress;
        if (existing.fallbackLat === undefined && typeof o.deliveryLat === 'number') {
          existing.fallbackLat = o.deliveryLat;
          existing.fallbackLng = o.deliveryLng;
          existing.fallbackMapUrl = o.locationMapUrl;
        }
        if (!existing.fallbackInstructions && o.deliveryInstructions) {
          existing.fallbackInstructions = o.deliveryInstructions;
        }
        if (!existing.fallbackAddressLabel && o.deliveryAddressLabel) {
          existing.fallbackAddressLabel = asAddressLabel(o.deliveryAddressLabel);
        }
      } else {
        byKey.set(key, {
          key,
          orders: [o],
          fallbackName: o.customerName || 'Customer',
          fallbackPhone: rawPhone,
          fallbackAddress: o.deliveryAddress || '',
          fallbackLat: o.deliveryLat,
          fallbackLng: o.deliveryLng,
          fallbackMapUrl: o.locationMapUrl,
          fallbackInstructions: o.deliveryInstructions,
          fallbackAddressLabel: asAddressLabel(o.deliveryAddressLabel),
        });
      }
    }

    const list: UnifiedCustomerSummary[] = [];
    for (const entry of byKey.values()) {
      const sortedOrders = [...entry.orders].sort((a, b) =>
        compareDateDesc(a.createdAt, b.createdAt),
      );
      const nonCancelled = sortedOrders.filter((o) => o.status !== 'cancelled');
      const totalBuyPkr = nonCancelled.reduce((s, o) => s + (o.totalPkr || 0), 0);

      const itemMap = new Map<string, {name: string; qty: number; spentPkr: number}>();
      let totalItemsQty = 0;
      const custReviews: OrderReview[] = [];
      for (const ord of nonCancelled) {
        for (const li of ord.items || []) {
          const itemKey = (li.name || 'Item').trim();
          const prev = itemMap.get(itemKey) || {name: itemKey, qty: 0, spentPkr: 0};
          prev.qty += li.quantity || 1;
          prev.spentPkr += li.lineTotalPkr || 0;
          itemMap.set(itemKey, prev);
          totalItemsQty += li.quantity || 1;
        }
        const rev = reviewByOrderId.get(ord.id);
        if (rev) custReviews.push(rev);
      }
      for (const ord of sortedOrders) {
        if (ord.status === 'cancelled') {
          const rev = reviewByOrderId.get(ord.id);
          if (rev && !custReviews.some((r) => r.id === rev.id)) custReviews.push(rev);
        }
      }

      const itemsBreakdown = Array.from(itemMap.values()).sort(
        (a, b) => b.qty - a.qty || b.spentPkr - a.spentPkr,
      );
      const doc = entry.doc;
      const phone = doc?.phone || entry.fallbackPhone || '—';
      const normalizedPhone = phone && !/^table-/i.test(phone) ? normalizePkPhone(phone) : '';
      const lastLat = doc?.lastLat ?? entry.fallbackLat;
      const lastLng = doc?.lastLng ?? entry.fallbackLng;
      const locationMapUrl =
        normalizeGoogleMapsUrl(doc?.locationMapUrl || entry.fallbackMapUrl, lastLat, lastLng) ||
        undefined;
      const latestOrdAt = sortedOrders[0]?.createdAt;
      const lastOrderAt =
        doc?.lastOrderAt && latestOrdAt
          ? doc.lastOrderAt > latestOrdAt
            ? doc.lastOrderAt
            : latestOrdAt
          : doc?.lastOrderAt || latestOrdAt;

      const khataBalancePkr = Math.max(0, Math.round(Number(doc?.khataBalancePkr) || 0));
      const creditLimitPkr = Math.max(0, Math.round(Number(doc?.creditLimitPkr) || 0));
      const computedStatus: NonNullable<CustomerRecord['creditStatus']> =
        doc?.creditStatus === 'suspended'
          ? 'suspended'
          : creditLimitPkr > 0 && khataBalancePkr > creditLimitPkr
            ? 'over_limit'
            : creditLimitPkr > 0 && khataBalancePkr >= creditLimitPkr * 0.8
              ? 'near_limit'
              : 'good';

      list.push({
        key: entry.key,
        docId: doc?.id,
        name: doc?.name || entry.fallbackName || 'Customer',
        phone,
        normalizedPhone,
        address: doc?.address || entry.fallbackAddress || '',
        deliveryInstructions: doc?.deliveryInstructions || entry.fallbackInstructions,
        addressLabel: doc?.addressLabel || entry.fallbackAddressLabel,
        lastLat,
        lastLng,
        locationMapUrl,
        locationUpdatedAt: doc?.locationUpdatedAt,
        websiteLoggedIn: Boolean(
          doc?.websiteLoggedIn ||
            doc?.source === 'customer_web' ||
            sortedOrders.some((o) => o.channel === 'customer_web'),
        ),
        loggedInAt: doc?.loggedInAt,
        source: doc?.source,
        khataBalancePkr,
        creditLimitPkr,
        totalCreditGivenPkr: Math.max(0, Math.round(Number(doc?.totalCreditGivenPkr) || 0)),
        totalRepaidPkr: Math.max(0, Math.round(Number(doc?.totalRepaidPkr) || 0)),
        lastKhataAt: doc?.lastKhataAt,
        creditStatus: computedStatus,
        totalOrdersCount: Math.max(nonCancelled.length, doc?.totalOrders || 0),
        totalBuyPkr,
        totalItemsQty,
        lastOrderAt,
        orders: sortedOrders,
        itemsBreakdown,
        reviewsSubmitted: custReviews,
      });
    }

    return list.sort((a, b) => {
      const dtCmp = compareDateDesc(a.lastOrderAt || a.loggedInAt, b.lastOrderAt || b.loggedInAt);
      if (dtCmp !== 0) return dtCmp;
      return b.totalBuyPkr - a.totalBuyPkr;
    });
  }, [customers, orders, reviewByOrderId]);

  const filteredCustomers = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return unifiedCustomers.filter((c) => {
      if (filterMode === 'khata_due' && c.khataBalancePkr <= 0) return false;
      if (
        filterMode === 'over_limit' &&
        c.creditStatus !== 'over_limit' &&
        c.creditStatus !== 'suspended'
      )
        return false;
      if (filterMode === 'web_login' && !c.websiteLoggedIn) return false;
      if (filterMode === 'live_gps' && (c.lastLat === undefined || c.lastLng === undefined))
        return false;
      if (filterMode === 'repeat' && c.totalOrdersCount < 2) return false;
      if (filterMode === 'reviewed' && c.reviewsSubmitted.length === 0) return false;
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        c.phone.toLowerCase().includes(q) ||
        c.normalizedPhone.includes(q) ||
        c.address.toLowerCase().includes(q) ||
        c.itemsBreakdown.some((i) => i.name.toLowerCase().includes(q))
      );
    });
  }, [unifiedCustomers, searchTerm, filterMode]);

  const activeCustomer = useMemo(
    () => unifiedCustomers.find((c) => c.key === selectedKey) || null,
    [unifiedCustomers, selectedKey],
  );

  const todayKey = getKarachiDateKey();
  const monthKey = todayKey.slice(0, 7);

  const activeCustomerTransactions = useMemo(() => {
    if (!activeCustomer) return [];
    return khataTransactions
      .filter((tx) => {
        const matchDoc = activeCustomer.docId && tx.customerId === activeCustomer.docId;
        const matchNorm =
          activeCustomer.normalizedPhone &&
          normalizePkPhone(tx.customerPhone || '') === activeCustomer.normalizedPhone;
        if (!matchDoc && !matchNorm) return false;
        const txDate = tx.dateKey || toSafeIsoString(tx.createdAt).slice(0, 10);
        if (fromDate && txDate && txDate < fromDate) return false;
        if (toDate && txDate && txDate > toDate) return false;
        if (!fromDate && !toDate) {
          if (ledgerPeriod === 'today') return tx.dateKey === todayKey;
          if (ledgerPeriod === 'month') return tx.monthKey === monthKey;
        }
        return true;
      })
      .sort((a, b) => compareDateDesc(a.createdAt, b.createdAt));
  }, [activeCustomer, khataTransactions, ledgerPeriod, todayKey, monthKey, fromDate, toDate]);

  const globalFilteredTransactions = useMemo(() => {
    const q = globalLedgerSearch.trim().toLowerCase();
    return khataTransactions
      .filter((tx) => {
        if (ledgerPeriod === 'today' && tx.dateKey !== todayKey) return false;
        if (ledgerPeriod === 'month' && tx.monthKey !== monthKey) return false;
        if (!q) return true;
        return (
          (tx.customerName || '').toLowerCase().includes(q) ||
          (tx.customerPhone || '').toLowerCase().includes(q) ||
          (tx.orderNumber || '').toLowerCase().includes(q) ||
          (tx.referenceNote || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => compareDateDesc(a.createdAt, b.createdAt));
  }, [khataTransactions, ledgerPeriod, globalLedgerSearch, todayKey, monthKey]);

  const stats = useMemo(() => {
    const totalSales = unifiedCustomers.reduce((s, c) => s + c.totalBuyPkr, 0);
    const totalKhataDue = unifiedCustomers.reduce((s, c) => s + c.khataBalancePkr, 0);
    return {
      totalCustomers: unifiedCustomers.length,
      totalSales,
      totalKhataDue,
      reviewsCount: reviews.length,
    };
  }, [unifiedCustomers, reviews]);

  const resolveCustomerDocId = (cust: UnifiedCustomerSummary) => {
    if (cust.docId) return cust.docId;
    if (cust.normalizedPhone) return `cust_${cust.normalizedPhone}`;
    return `cust_${cust.key.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
  };

  const handleOpenCustomerDetail = (key: string) => {
    setSelectedKey(key);
    setOpenKhataSection(false);
    setOpenOrdersSection(false);
    setOpenItemsSection(false);
    setEditingLimitKey(null);
    setScreen('detail');
  };

  const handleSaveCreditLimit = async (
    cust: UnifiedCustomerSummary,
    newLimitPkr: number,
    nextStatus?: CustomerRecord['creditStatus'],
  ) => {
    if (!isAuthorizedAdmin) {
      pushToast('warning', 'Only Owner/Admin accounts may change customer credit limits.');
      return;
    }
    setSavingLimit(true);
    try {
      const targetId = resolveCustomerDocId(cust);
      if (!cust.docId) {
        await safeSetDoc('customers', targetId, {
          id: targetId,
          phone: cust.phone !== '—' ? cust.phone : cust.normalizedPhone || 'Unknown',
          name: cust.name || 'Customer',
          address: cust.address || '',
          totalOrders: cust.totalOrdersCount || 0,
          khataBalancePkr: cust.khataBalancePkr || 0,
          creditLimitPkr: Math.max(0, Math.round(newLimitPkr)),
          totalCreditGivenPkr: cust.totalCreditGivenPkr || 0,
          totalRepaidPkr: cust.totalRepaidPkr || 0,
          creditStatus: nextStatus || 'good',
          source: 'admin',
          updatedAt: new Date().toISOString(),
        });
        pushToast('success', `Customer profile & credit limit saved (Rs ${newLimitPkr.toLocaleString()}).`);
      } else {
        await updateCustomerCreditLimit({
          customerId: targetId,
          creditLimitPkr: newLimitPkr,
          creditStatus: nextStatus,
        });
      }
      setEditingLimitKey(null);
      setLimitInput('');
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Unable to save credit limit.');
    } finally {
      setSavingLimit(false);
    }
  };

  const handleSubmitKhataModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!khataModal) return;
    const amt = Math.round(Number(khataAmount) || 0);
    if (amt <= 0) {
      pushToast('warning', 'Enter an amount greater than Rs 0.');
      return;
    }
    setSubmittingKhata(true);
    try {
      const targetId = resolveCustomerDocId(khataModal.customer);
      const res = await recordKhataOperation({
        customerId: targetId,
        customerName: khataModal.customer.name,
        customerPhone: khataModal.customer.phone,
        type: khataModal.type,
        amountPkr: amt,
        paymentMethod: khataModal.type === 'repayment' ? khataMethod : undefined,
        referenceNote: khataNote.trim() || undefined,
        adminPin: khataPin.trim() || undefined,
      });
      if (!res.ok) {
        pushToast('warning', res.message);
        return;
      }
      pushToast('success', res.message);
      setKhataModal(null);
      setKhataAmount('');
      setKhataNote('');
      setKhataPin('');
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Khata operation failed.');
    } finally {
      setSubmittingKhata(false);
    }
  };

  const modalCreditEval = useMemo(() => {
    if (!khataModal || khataModal.type !== 'credit_charge') return null;
    const amt = Math.max(0, Math.round(Number(khataAmount) || 0));
    return evaluateCustomerCreditLimit({
      creditLimitPkr: khataModal.customer.creditLimitPkr,
      currentBalancePkr: khataModal.customer.khataBalancePkr,
      requestedCreditPkr: amt,
      isIdentifiedCustomer: Boolean(
        khataModal.customer.name && khataModal.customer.phone && khataModal.customer.phone !== '—',
      ),
      isSuspended: khataModal.customer.creditStatus === 'suspended',
    });
  }, [khataModal, khataAmount]);

  const BackBar = ({label, onBack}: {label: string; onBack: () => void}) => (
    <button
      type="button"
      onClick={onBack}
      className="inline-flex items-center gap-1.5 h-9 px-3 rounded-xl bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 text-xs font-semibold text-[#172033] dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer shadow-xs"
    >
      <ArrowLeft className="w-4 h-4" />
      <span>{label}</span>
    </button>
  );

  return (
    <div className="space-y-4">
      {/* HOME HUB: Compact KPIs + 3 Clean Settings-Style Buttons */}
      {screen === 'home' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <div className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-xl shadow-xs p-3.5 space-y-1">
              <div className="text-[11px] font-medium text-[#667085] dark:text-slate-400 flex items-center gap-1.5">
                <UserCheck className="w-3.5 h-3.5 text-[#2563EB]" />
                <span>Customers</span>
              </div>
              <div className="text-xl font-bold text-[#172033] dark:text-white tabular-nums">
                {stats.totalCustomers}
              </div>
            </div>
            <div className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-xl shadow-xs p-3.5 space-y-1">
              <div className="text-[11px] font-medium text-[#667085] dark:text-slate-400 flex items-center gap-1.5">
                <BookOpen className="w-3.5 h-3.5 text-[#DC2626]" />
                <span>Khata Due</span>
              </div>
              <div className="text-lg font-bold font-mono text-[#DC2626] dark:text-rose-400 tabular-nums">
                {formatPkr(stats.totalKhataDue)}
              </div>
            </div>
            <div className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-xl shadow-xs p-3.5 space-y-1">
              <div className="text-[11px] font-medium text-[#667085] dark:text-slate-400 flex items-center gap-1.5">
                <ShoppingBag className="w-3.5 h-3.5 text-[#16A34A]" />
                <span>Total Sales</span>
              </div>
              <div className="text-lg font-bold font-mono text-[#172033] dark:text-white tabular-nums">
                {formatPkr(stats.totalSales)}
              </div>
            </div>
            <div className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-xl shadow-xs p-3.5 space-y-1">
              <div className="text-[11px] font-medium text-[#667085] dark:text-slate-400 flex items-center gap-1.5">
                <Star className="w-3.5 h-3.5 text-[#D97706] fill-[#D97706]" />
                <span>Reviews</span>
              </div>
              <div className="text-xl font-bold text-[#D97706] dark:text-amber-400 tabular-nums">
                {stats.reviewsCount}
              </div>
            </div>
          </div>

          <div className="space-y-2.5">
            <button
              type="button"
              onClick={() => setScreen('list')}
              className="w-full text-left bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 hover:border-[#2563EB]/50 rounded-2xl shadow-xs p-4 flex items-center justify-between gap-3 transition cursor-pointer"
            >
              <div className="flex items-center gap-3.5 min-w-0">
                <div className="w-11 h-11 rounded-xl bg-blue-50 dark:bg-blue-500/15 text-[#2563EB] dark:text-blue-400 flex items-center justify-center shrink-0">
                  <UserCheck className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-bold text-[#172033] dark:text-white">Customer List</div>
                  <div className="text-xs text-[#667085] dark:text-slate-400 truncate">
                    {unifiedCustomers.length} customers · Khata, orders &amp; pinned location
                  </div>
                </div>
              </div>
              <ChevronRight className="w-5 h-5 text-[#98A2B3] shrink-0" />
            </button>

            <button
              type="button"
              onClick={() => setScreen('khata_ledger')}
              className="w-full text-left bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 hover:border-[#DC2626]/50 rounded-2xl shadow-xs p-4 flex items-center justify-between gap-3 transition cursor-pointer"
            >
              <div className="flex items-center gap-3.5 min-w-0">
                <div className="w-11 h-11 rounded-xl bg-rose-50 dark:bg-rose-500/15 text-[#DC2626] dark:text-rose-400 flex items-center justify-center shrink-0">
                  <BookOpen className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-bold text-[#172033] dark:text-white">Global Khata Ledger</div>
                  <div className="text-xs text-[#667085] dark:text-slate-400 truncate">
                    {khataTransactions.length} transaction(s) · Daily, monthly &amp; all-time
                  </div>
                </div>
              </div>
              <ChevronRight className="w-5 h-5 text-[#98A2B3] shrink-0" />
            </button>

            <button
              type="button"
              onClick={() => setScreen('reviews')}
              className="w-full text-left bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 hover:border-[#D97706]/50 rounded-2xl shadow-xs p-4 flex items-center justify-between gap-3 transition cursor-pointer"
            >
              <div className="flex items-center gap-3.5 min-w-0">
                <div className="w-11 h-11 rounded-xl bg-amber-50 dark:bg-amber-500/15 text-[#D97706] dark:text-amber-400 flex items-center justify-center shrink-0">
                  <Star className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-bold text-[#172033] dark:text-white">Food &amp; Rider Reviews</div>
                  <div className="text-xs text-[#667085] dark:text-slate-400 truncate">
                    {reviews.length} review(s) · Dish &amp; delivery ratings
                  </div>
                </div>
              </div>
              <ChevronRight className="w-5 h-5 text-[#98A2B3] shrink-0" />
            </button>
          </div>
        </div>
      )}

      {/* CUSTOMER LIST SCREEN */}
      {screen === 'list' && (
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <BackBar label="Customers" onBack={() => setScreen('home')} />
            <span className="text-xs font-semibold text-[#667085] dark:text-slate-400 tabular-nums">
              {filteredCustomers.length} shown
            </span>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-2xl shadow-xs p-3.5 space-y-3">
            <div className="relative">
              <Search className="w-4 h-4 text-[#667085] absolute start-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search name, phone, address, or dish..."
                className="w-full h-10 ps-9 pe-3 rounded-xl bg-[#F8FAFC] dark:bg-slate-950 border border-[#E5E7EB] dark:border-slate-700 text-xs text-[#172033] dark:text-white"
              />
            </div>

            <div className="flex flex-wrap gap-1.5 text-[11px]">
              {(
                [
                  {id: 'all', label: 'All'},
                  {id: 'khata_due', label: 'Khata Due'},
                  {id: 'over_limit', label: 'Over Limit'},
                  {id: 'web_login', label: 'Web Login'},
                  {id: 'live_gps', label: 'Pinned GPS'},
                  {id: 'repeat', label: 'Repeat'},
                  {id: 'reviewed', label: 'Reviewed'},
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setFilterMode(f.id)}
                  className={`h-7 px-2.5 rounded-lg font-semibold border cursor-pointer transition ${
                    filterMode === f.id
                      ? 'bg-[#2563EB] text-white border-[#2563EB]'
                      : 'bg-[#F8FAFC] dark:bg-slate-800 border-[#E5E7EB] dark:border-slate-700 text-[#344054] dark:text-slate-300'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>

            {filteredCustomers.length === 0 ? (
              <p className="text-xs text-[#667085] dark:text-slate-400 py-10 text-center">
                No matching customers found.
              </p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                {filteredCustomers.map((c) => {
                  const hasGps = typeof c.lastLat === 'number' && typeof c.lastLng === 'number';
                  return (
                    <button
                      key={c.key}
                      type="button"
                      onClick={() => handleOpenCustomerDetail(c.key)}
                      className="w-full text-left rounded-xl p-3.5 bg-[#F8FAFC] dark:bg-slate-950/70 border border-[#E5E7EB] dark:border-slate-800 hover:border-[#2563EB]/60 transition cursor-pointer space-y-1.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-sm font-bold text-[#172033] dark:text-white truncate">
                            {c.name}
                          </div>
                          <div className="text-[11px] font-mono text-[#2563EB] dark:text-blue-400">
                            {c.phone}
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <div className="text-right">
                            <div className="text-xs font-bold font-mono text-[#16A34A] dark:text-emerald-400 tabular-nums">
                              {formatPkr(c.totalBuyPkr)}
                            </div>
                            <div className="text-[10px] text-[#667085] dark:text-slate-400 tabular-nums">
                              {c.totalOrdersCount} order(s)
                            </div>
                          </div>
                          <ChevronRight className="w-4 h-4 text-[#98A2B3]" />
                        </div>
                      </div>

                      {c.address && (
                        <div className="text-[11px] text-[#667085] dark:text-slate-400 truncate">
                          {c.address}
                        </div>
                      )}

                      <div className="flex flex-wrap items-center gap-1 pt-0.5">
                        {c.khataBalancePkr > 0 && (
                          <span className="px-1.5 py-0.5 rounded bg-rose-50 dark:bg-rose-500/20 text-[#DC2626] dark:text-rose-300 text-[10px] font-bold font-mono">
                            Khata: {formatPkr(c.khataBalancePkr)}
                          </span>
                        )}
                        {c.creditStatus === 'over_limit' && (
                          <span className="px-1.5 py-0.5 rounded bg-red-600 text-white text-[10px] font-bold">
                            Over Limit
                          </span>
                        )}
                        {hasGps && (
                          <span className="px-1.5 py-0.5 rounded bg-blue-50 dark:bg-blue-500/15 text-[#2563EB] dark:text-blue-200 text-[10px] font-semibold inline-flex items-center gap-0.5">
                            <MapPin className="w-2.5 h-2.5" />
                            <span>Pin Saved</span>
                          </span>
                        )}
                        {c.reviewsSubmitted.length > 0 && (
                          <span className="px-1.5 py-0.5 rounded bg-amber-50 dark:bg-amber-500/15 text-[#D97706] dark:text-amber-200 text-[10px] font-semibold">
                            ★ {c.reviewsSubmitted.length}
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* CUSTOMER DETAIL SCREEN (Zero Embedded Maps + Collapsible Sections) */}
      {screen === 'detail' && activeCustomer && (
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <BackBar label="Customer List" onBack={() => setScreen('list')} />
            <button
              type="button"
              onClick={() => {
                setDeletingCustomer(activeCustomer);
                setDeleteCustomerReason('');
              }}
              className="h-9 px-3 rounded-xl bg-rose-50 dark:bg-rose-500/15 border border-rose-200 dark:border-rose-500/30 text-[#DC2626] dark:text-rose-300 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Delete</span>
            </button>
          </div>

          {/* Profile Header Card */}
          <div className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-2xl shadow-xs p-4 space-y-3.5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-1 min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-base font-bold text-[#172033] dark:text-white">
                    {activeCustomer.name}
                  </h2>
                  {activeCustomer.websiteLoggedIn && (
                    <span className="px-2 py-0.5 rounded-md bg-emerald-50 dark:bg-emerald-500/20 text-[#16A34A] dark:text-emerald-300 text-[10px] font-bold">
                      Web Account
                    </span>
                  )}
                  {activeCustomer.addressLabel && (
                    <span className="px-2 py-0.5 rounded bg-[#F5F7FA] dark:bg-slate-800 border border-[#E5E7EB] dark:border-slate-700 text-[#344054] dark:text-slate-300 text-[10px] font-semibold">
                      {activeCustomer.addressLabel}
                    </span>
                  )}
                </div>
                <div className="text-xs font-mono font-semibold text-[#2563EB] dark:text-blue-400">
                  {activeCustomer.phone}
                </div>
                {activeCustomer.address && (
                  <div className="text-xs text-[#344054] dark:text-slate-300 break-words">
                    {activeCustomer.address}
                  </div>
                )}
                {activeCustomer.deliveryInstructions && (
                  <div className="text-[11px] text-[#667085] dark:text-slate-400">
                    Note: {activeCustomer.deliveryInstructions}
                  </div>
                )}
              </div>

              {activeCustomer.normalizedPhone && (
                <div className="flex items-center gap-2 shrink-0 text-xs">
                  <a
                    href={`tel:${activeCustomer.normalizedPhone}`}
                    className="h-9 px-3 rounded-xl bg-[#F8FAFC] dark:bg-slate-800 border border-[#E5E7EB] dark:border-slate-700 text-[#172033] dark:text-white font-semibold inline-flex items-center gap-1.5"
                  >
                    <Phone className="w-3.5 h-3.5 text-[#2563EB]" />
                    <span>Call</span>
                  </a>
                  <a
                    href={`https://wa.me/${toWhatsAppNumber(activeCustomer.normalizedPhone)}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="h-9 px-3 rounded-xl bg-[#16A34A] hover:bg-emerald-700 text-white font-semibold inline-flex items-center gap-1.5"
                  >
                    <MessageCircle className="w-3.5 h-3.5" />
                    <span>WhatsApp</span>
                  </a>
                </div>
              )}
            </div>

            {/* 4 Compact Stats */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
              <div className="rounded-xl bg-[#F8FAFC] dark:bg-slate-950/70 border border-[#E5E7EB] dark:border-slate-800 p-2.5">
                <div className="text-[10px] text-[#667085] dark:text-slate-400">Orders</div>
                <div className="text-base font-bold text-[#172033] dark:text-white tabular-nums">
                  {activeCustomer.totalOrdersCount}
                </div>
              </div>
              <div className="rounded-xl bg-[#F8FAFC] dark:bg-slate-950/70 border border-[#E5E7EB] dark:border-slate-800 p-2.5">
                <div className="text-[10px] text-[#667085] dark:text-slate-400">Total Spend</div>
                <div className="text-sm font-bold font-mono text-[#16A34A] dark:text-emerald-400 tabular-nums">
                  {formatPkr(activeCustomer.totalBuyPkr)}
                </div>
              </div>
              <div className="rounded-xl bg-[#F8FAFC] dark:bg-slate-950/70 border border-[#E5E7EB] dark:border-slate-800 p-2.5">
                <div className="text-[10px] text-[#667085] dark:text-slate-400">Items Bought</div>
                <div className="text-base font-bold text-[#2563EB] dark:text-blue-400 tabular-nums">
                  {activeCustomer.totalItemsQty}
                </div>
              </div>
              <div className="rounded-xl bg-[#F8FAFC] dark:bg-slate-950/70 border border-[#E5E7EB] dark:border-slate-800 p-2.5">
                <div className="text-[10px] text-[#667085] dark:text-slate-400">Khata Due</div>
                <div className="text-sm font-bold font-mono text-[#DC2626] dark:text-rose-400 tabular-nums">
                  {formatPkr(activeCustomer.khataBalancePkr)}
                </div>
              </div>
            </div>
          </div>

          {/* Pinned Location Card — Direct Google Maps Link ONLY (No Embedded Map / No iframe) */}
          <div className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-2xl shadow-xs p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex items-start gap-2.5 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-blue-50 dark:bg-blue-500/15 text-[#2563EB] dark:text-blue-400 flex items-center justify-center shrink-0">
                <MapPin className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <div className="font-bold text-[#172033] dark:text-white">Pinned Location</div>
                {typeof activeCustomer.lastLat === 'number' &&
                typeof activeCustomer.lastLng === 'number' ? (
                  <div className="text-[11px] text-[#667085] dark:text-slate-400 font-mono">
                    {activeCustomer.lastLat.toFixed(5)}, {activeCustomer.lastLng.toFixed(5)}
                    {activeCustomer.locationUpdatedAt
                      ? ` · ${formatKarachiTime(activeCustomer.locationUpdatedAt)}`
                      : ''}
                  </div>
                ) : (
                  <div className="text-[11px] text-[#667085] dark:text-slate-400">
                    No GPS pin saved yet.
                  </div>
                )}
              </div>
            </div>
            {typeof activeCustomer.lastLat === 'number' &&
              typeof activeCustomer.lastLng === 'number' && (
                <a
                  href={
                    normalizeGoogleMapsUrl(
                      activeCustomer.locationMapUrl,
                      activeCustomer.lastLat,
                      activeCustomer.lastLng,
                    ) || buildGoogleMapsUrl(activeCustomer.lastLat, activeCustomer.lastLng)
                  }
                  target="_blank"
                  rel="noopener noreferrer"
                  className="h-9 px-3.5 rounded-xl bg-[#2563EB] hover:bg-blue-700 text-white font-semibold inline-flex items-center gap-1.5 shrink-0"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>Open in Google Maps</span>
                </a>
              )}
          </div>

          {/* Collapsible Section 1: Khata & Credit Statement */}
          <div className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-2xl shadow-xs overflow-hidden text-xs">
            <button
              type="button"
              onClick={() => setOpenKhataSection((v) => !v)}
              className="w-full p-4 flex items-center justify-between gap-3 text-left cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/40"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-rose-50 dark:bg-rose-500/15 text-[#DC2626] dark:text-rose-400 flex items-center justify-center shrink-0">
                  <CreditCard className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-bold text-[#172033] dark:text-white flex items-center gap-2 flex-wrap">
                    <span>Khata &amp; Credit Statement</span>
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                        activeCustomer.creditStatus === 'suspended' ||
                        activeCustomer.creditStatus === 'over_limit'
                          ? 'bg-rose-100 dark:bg-rose-500/20 text-[#DC2626] dark:text-rose-300'
                          : activeCustomer.creditStatus === 'near_limit'
                            ? 'bg-amber-100 dark:bg-amber-500/20 text-[#D97706] dark:text-amber-300'
                            : 'bg-emerald-100 dark:bg-emerald-500/20 text-[#16A34A] dark:text-emerald-300'
                      }`}
                    >
                      {String(activeCustomer.creditStatus || 'good').replace(/_/g, ' ')}
                    </span>
                  </div>
                  <div className="text-[11px] text-[#667085] dark:text-slate-400 font-mono">
                    Due {formatPkr(activeCustomer.khataBalancePkr)} · Limit{' '}
                    {formatPkr(activeCustomer.creditLimitPkr)}
                  </div>
                </div>
              </div>
              <ChevronDown
                className={`w-4 h-4 text-[#667085] transition-transform shrink-0 ${openKhataSection ? 'rotate-180' : ''}`}
              />
            </button>

            {openKhataSection && (
              <div className="px-4 pb-4 pt-2 border-t border-[#E5E7EB] dark:border-slate-800 space-y-3">
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setKhataModal({customer: activeCustomer, type: 'repayment'});
                      setKhataAmount(
                        activeCustomer.khataBalancePkr > 0
                          ? String(activeCustomer.khataBalancePkr)
                          : '',
                      );
                      setKhataMethod('Cash');
                      setKhataNote('');
                      setKhataPin('');
                    }}
                    className="h-8 px-3 rounded-lg bg-[#16A34A] hover:bg-emerald-700 text-white font-semibold cursor-pointer"
                  >
                    Record Repayment
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setKhataModal({customer: activeCustomer, type: 'credit_charge'});
                      setKhataAmount('');
                      setKhataNote('');
                      setKhataPin('');
                    }}
                    className="h-8 px-3 rounded-lg bg-amber-500 hover:bg-amber-600 text-slate-950 font-semibold cursor-pointer"
                  >
                    + Add Charge
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      downloadCustomerKhataStatementPdf({
                        customer: {
                          name: activeCustomer.name,
                          phone: activeCustomer.phone,
                          khataBalancePkr: activeCustomer.khataBalancePkr,
                          creditLimitPkr: activeCustomer.creditLimitPkr,
                          totalCreditGivenPkr: activeCustomer.totalCreditGivenPkr,
                          totalRepaidPkr: activeCustomer.totalRepaidPkr,
                          creditStatus: activeCustomer.creditStatus,
                        },
                        transactions: activeCustomerTransactions,
                        settings,
                        filterLabel:
                          fromDate || toDate
                            ? `${fromDate || 'Start'} to ${toDate || 'Today'}`
                            : ledgerPeriod === 'today'
                              ? `Daily (${todayKey})`
                              : ledgerPeriod === 'month'
                                ? `Monthly (${monthKey})`
                                : 'All Time',
                      });
                      pushToast('success', 'Customer Khata Statement PDF downloaded.');
                    }}
                    className="h-8 px-3 rounded-lg bg-[#F8FAFC] dark:bg-slate-800 border border-[#E5E7EB] dark:border-slate-700 text-[#2563EB] dark:text-blue-300 font-semibold inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>PDF</span>
                  </button>
                  <button
                    type="button"
                    disabled={printingStatement}
                    onClick={async () => {
                      setPrintingStatement(true);
                      try {
                        const width = getPaperWidthSetting();
                        const text = formatCustomerKhataStatementText({
                          customer: {
                            id: resolveCustomerDocId(activeCustomer),
                            name: activeCustomer.name,
                            phone: activeCustomer.phone,
                            address: activeCustomer.address,
                            totalOrders: activeCustomer.totalOrdersCount,
                            khataBalancePkr: activeCustomer.khataBalancePkr,
                            creditLimitPkr: activeCustomer.creditLimitPkr,
                            totalCreditGivenPkr: activeCustomer.totalCreditGivenPkr,
                            totalRepaidPkr: activeCustomer.totalRepaidPkr,
                            creditStatus: activeCustomer.creditStatus,
                          },
                          transactions: activeCustomerTransactions,
                          settings,
                          paperWidth: width,
                          fromDate: fromDate || undefined,
                          toDate: toDate || undefined,
                        });
                        const res = await dispatchRawBtTextPrint({
                          plainText: text,
                          paperWidth: width,
                          title: `Khata-${activeCustomer.name}`,
                          settings,
                        });
                        pushToast(res.ok ? 'success' : 'error', res.message);
                      } finally {
                        setPrintingStatement(false);
                      }
                    }}
                    className="h-8 px-3 rounded-lg bg-[#172033] dark:bg-blue-600 text-white font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>{printingStatement ? 'Printing...' : 'RawBT'}</span>
                  </button>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  <div className="rounded-lg bg-[#F8FAFC] dark:bg-slate-950 border border-[#E5E7EB] dark:border-slate-800 p-2">
                    <div className="text-[10px] text-[#667085] dark:text-slate-400">Remaining</div>
                    <div className="font-mono font-bold text-[#16A34A] dark:text-emerald-400 tabular-nums">
                      {formatPkr(Math.max(0, activeCustomer.creditLimitPkr - activeCustomer.khataBalancePkr))}
                    </div>
                  </div>
                  <div className="rounded-lg bg-[#F8FAFC] dark:bg-slate-950 border border-[#E5E7EB] dark:border-slate-800 p-2">
                    <div className="text-[10px] text-[#667085] dark:text-slate-400">Total Given</div>
                    <div className="font-mono font-semibold text-[#172033] dark:text-slate-200 tabular-nums">
                      {formatPkr(activeCustomer.totalCreditGivenPkr)}
                    </div>
                  </div>
                  <div className="rounded-lg bg-[#F8FAFC] dark:bg-slate-950 border border-[#E5E7EB] dark:border-slate-800 p-2">
                    <div className="text-[10px] text-[#667085] dark:text-slate-400">Total Repaid</div>
                    <div className="font-mono font-semibold text-[#2563EB] dark:text-blue-400 tabular-nums">
                      {formatPkr(activeCustomer.totalRepaidPkr)}
                    </div>
                  </div>
                  <div className="rounded-lg bg-[#F8FAFC] dark:bg-slate-950 border border-[#E5E7EB] dark:border-slate-800 p-2">
                    <div className="text-[10px] text-[#667085] dark:text-slate-400">Limit</div>
                    <div className="font-mono font-bold text-[#172033] dark:text-white tabular-nums">
                      {formatPkr(activeCustomer.creditLimitPkr)}
                    </div>
                  </div>
                </div>

                {isAuthorizedAdmin && (
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#E5E7EB] dark:border-slate-800">
                    {editingLimitKey === activeCustomer.key ? (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <input
                          type="number"
                          min={0}
                          value={limitInput}
                          onChange={(e) => setLimitInput(e.target.value)}
                          placeholder="New limit PKR"
                          className="w-36 h-8 px-2.5 rounded-lg bg-[#F8FAFC] dark:bg-slate-950 border border-[#E5E7EB] dark:border-slate-700 font-mono text-xs text-[#172033] dark:text-white"
                        />
                        <button
                          type="button"
                          disabled={savingLimit}
                          onClick={() =>
                            void handleSaveCreditLimit(
                              activeCustomer,
                              Math.max(0, Math.round(Number(limitInput) || 0)),
                              activeCustomer.creditStatus === 'suspended' ? 'suspended' : 'good',
                            )
                          }
                          className="h-8 px-3 rounded-lg bg-[#2563EB] text-white font-semibold cursor-pointer disabled:opacity-50"
                        >
                          {savingLimit ? 'Saving...' : 'Save'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingLimitKey(null)}
                          className="h-8 px-2.5 rounded-lg border border-[#E5E7EB] dark:border-slate-700 text-[#667085] cursor-pointer"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setEditingLimitKey(activeCustomer.key);
                          setLimitInput(String(activeCustomer.creditLimitPkr || 0));
                        }}
                        className="h-8 px-3 rounded-lg bg-[#F8FAFC] dark:bg-slate-800 border border-[#E5E7EB] dark:border-slate-700 text-[#172033] dark:text-slate-200 font-semibold cursor-pointer"
                      >
                        Edit Credit Limit
                      </button>
                    )}

                    <button
                      type="button"
                      disabled={savingLimit}
                      onClick={() =>
                        void handleSaveCreditLimit(
                          activeCustomer,
                          activeCustomer.creditLimitPkr,
                          activeCustomer.creditStatus === 'suspended' ? 'good' : 'suspended',
                        )
                      }
                      className={`h-8 px-3 rounded-lg font-semibold cursor-pointer border ${
                        activeCustomer.creditStatus === 'suspended'
                          ? 'bg-emerald-50 dark:bg-emerald-500/20 border-emerald-200 dark:border-emerald-500/40 text-[#16A34A] dark:text-emerald-300'
                          : 'bg-rose-50 dark:bg-rose-500/20 border-rose-200 dark:border-rose-500/40 text-[#DC2626] dark:text-rose-300'
                      }`}
                    >
                      {activeCustomer.creditStatus === 'suspended' ? 'Activate Credit' : 'Suspend Credit'}
                    </button>
                  </div>
                )}

                <div className="space-y-2 pt-2 border-t border-[#E5E7EB] dark:border-slate-800">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-[#344054] dark:text-slate-200">
                      Transactions ({activeCustomerTransactions.length})
                    </span>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <input
                        type="date"
                        value={fromDate}
                        onChange={(e) => setFromDate(e.target.value)}
                        className="h-7 px-1.5 rounded bg-[#F8FAFC] dark:bg-slate-950 border border-[#E5E7EB] dark:border-slate-800 text-[10px]"
                      />
                      <span className="text-[10px] text-[#667085]">to</span>
                      <input
                        type="date"
                        value={toDate}
                        onChange={(e) => setToDate(e.target.value)}
                        className="h-7 px-1.5 rounded bg-[#F8FAFC] dark:bg-slate-950 border border-[#E5E7EB] dark:border-slate-800 text-[10px]"
                      />
                      <div className="inline-flex p-0.5 rounded-lg bg-[#F8FAFC] dark:bg-slate-950 border border-[#E5E7EB] dark:border-slate-800 text-[10px]">
                        {(
                          [
                            {id: 'today', label: 'Daily'},
                            {id: 'month', label: 'Monthly'},
                            {id: 'all', label: 'All'},
                          ] as const
                        ).map((p) => (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() => {
                              setFromDate('');
                              setToDate('');
                              setLedgerPeriod(p.id);
                            }}
                            className={`h-6 px-2 rounded font-semibold cursor-pointer ${
                              !fromDate && !toDate && ledgerPeriod === p.id
                                ? 'bg-[#2563EB] text-white'
                                : 'text-[#667085] dark:text-slate-400'
                            }`}
                          >
                            {p.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  {activeCustomerTransactions.length === 0 ? (
                    <p className="text-[11px] text-[#667085] dark:text-slate-400 py-2">
                      No Khata entries for this period.
                    </p>
                  ) : (
                    <div className="space-y-1.5 max-h-64 overflow-y-auto">
                      {activeCustomerTransactions.map((tx) => (
                        <div
                          key={tx.id}
                          className="rounded-lg bg-[#F8FAFC] dark:bg-slate-950 border border-[#E5E7EB] dark:border-slate-800 px-3 py-2 flex items-center justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <div className="font-semibold text-[#172033] dark:text-white flex items-center gap-1.5 flex-wrap">
                              <span className="uppercase text-[10px] px-1.5 py-0.5 rounded bg-slate-200/70 dark:bg-slate-800">
                                {String(tx.type || 'credit_charge').replace(/_/g, ' ')}
                              </span>
                              {tx.orderNumber && (
                                <span className="font-mono text-[#2563EB]">#{tx.orderNumber}</span>
                              )}
                            </div>
                            <div className="text-[10px] text-[#667085] dark:text-slate-400 truncate">
                              {formatKarachiTime(tx.createdAt)} · By {tx.createdBy}
                              {tx.referenceNote ? ` · ${tx.referenceNote}` : ''}
                            </div>
                          </div>
                          <div className="text-right shrink-0 font-mono tabular-nums">
                            <div
                              className={`font-bold ${
                                tx.signedDeltaPkr <= 0
                                  ? 'text-[#16A34A] dark:text-emerald-400'
                                  : 'text-[#DC2626] dark:text-rose-400'
                              }`}
                            >
                              {tx.signedDeltaPkr > 0
                                ? `+${formatPkr(tx.amountPkr)}`
                                : `-${formatPkr(tx.amountPkr)}`}
                            </div>
                            <div className="text-[10px] text-[#667085] dark:text-slate-400">
                              Bal: {formatPkr(tx.balanceAfterPkr)}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Collapsible Section 2: Order History */}
          <div className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-2xl shadow-xs overflow-hidden text-xs">
            <button
              type="button"
              onClick={() => setOpenOrdersSection((v) => !v)}
              className="w-full p-4 flex items-center justify-between gap-3 text-left cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/40"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-blue-50 dark:bg-blue-500/15 text-[#2563EB] dark:text-blue-400 flex items-center justify-center shrink-0">
                  <PackageCheck className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-bold text-[#172033] dark:text-white">
                    Order History ({activeCustomer.orders.length})
                  </div>
                  <div className="text-[11px] text-[#667085] dark:text-slate-400">
                    Past orders, payment methods &amp; reviews
                  </div>
                </div>
              </div>
              <ChevronDown
                className={`w-4 h-4 text-[#667085] transition-transform shrink-0 ${openOrdersSection ? 'rotate-180' : ''}`}
              />
            </button>

            {openOrdersSection && (
              <div className="px-4 pb-4 pt-2 border-t border-[#E5E7EB] dark:border-slate-800 space-y-2">
                {activeCustomer.orders.length === 0 ? (
                  <p className="text-[#667085] dark:text-slate-400 py-3">
                    No orders placed yet.
                  </p>
                ) : (
                  activeCustomer.orders.map((ord) => {
                    const rev = reviewByOrderId.get(ord.id);
                    return (
                      <div
                        key={ord.id}
                        className="rounded-xl bg-[#F8FAFC] dark:bg-slate-950 border border-[#E5E7EB] dark:border-slate-800 p-3 space-y-1.5"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-mono font-bold text-[#172033] dark:text-white">
                              #{ord.orderNumber}
                            </span>
                            <span className="px-1.5 py-0.5 rounded bg-blue-50 dark:bg-blue-500/15 text-[#2563EB] dark:text-blue-200 text-[10px] font-bold uppercase">
                              {resolveOrderDisplayStatusLabel(ord)}
                            </span>
                          </div>
                          <div className="font-mono font-bold text-[#16A34A] dark:text-emerald-400 tabular-nums">
                            {formatPkr(ord.totalPkr)}
                          </div>
                        </div>
                        <div className="text-[11px] text-[#667085] dark:text-slate-400">
                          {formatKarachiTime(ord.createdAt)} · {ord.orderType} · {ord.paymentMethod}
                        </div>
                        <div className="text-[#344054] dark:text-slate-200">
                          {(ord.items || []).map((li) => `${li.quantity}× ${li.name}`).join(', ')}
                        </div>
                        {rev && (
                          <div className="rounded-lg bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 px-2.5 py-1.5 text-[11px] text-[#D97706] dark:text-amber-200">
                            Food: {'★'.repeat(rev.itemRating)} ({rev.itemRating}/5)
                            {rev.riderRating ? ` · Rider: ${rev.riderRating}/5` : ''}
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            )}
          </div>

          {/* Collapsible Section 3: Items Purchased */}
          <div className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-2xl shadow-xs overflow-hidden text-xs">
            <button
              type="button"
              onClick={() => setOpenItemsSection((v) => !v)}
              className="w-full p-4 flex items-center justify-between gap-3 text-left cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/40"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-emerald-50 dark:bg-emerald-500/15 text-[#16A34A] dark:text-emerald-400 flex items-center justify-center shrink-0">
                  <Utensils className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-bold text-[#172033] dark:text-white">
                    Items Purchased ({activeCustomer.itemsBreakdown.length})
                  </div>
                  <div className="text-[11px] text-[#667085] dark:text-slate-400">
                    Favorite dishes &amp; quantities ordered
                  </div>
                </div>
              </div>
              <ChevronDown
                className={`w-4 h-4 text-[#667085] transition-transform shrink-0 ${openItemsSection ? 'rotate-180' : ''}`}
              />
            </button>

            {openItemsSection && (
              <div className="px-4 pb-4 pt-2 border-t border-[#E5E7EB] dark:border-slate-800">
                {activeCustomer.itemsBreakdown.length === 0 ? (
                  <p className="text-[#667085] dark:text-slate-400 py-3">
                    No item purchases recorded yet.
                  </p>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {activeCustomer.itemsBreakdown.map((item) => (
                      <div
                        key={item.name}
                        className="rounded-xl bg-[#F8FAFC] dark:bg-slate-950 border border-[#E5E7EB] dark:border-slate-800 px-3 py-2 flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <div className="font-semibold text-[#172033] dark:text-white truncate">
                            {item.name}
                          </div>
                          <div className="text-[11px] text-[#2563EB] dark:text-blue-400 tabular-nums">
                            {item.qty}× bought
                          </div>
                        </div>
                        <div className="font-mono font-bold text-[#16A34A] dark:text-emerald-400 tabular-nums shrink-0">
                          {formatPkr(item.spentPkr)}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* GLOBAL KHATA LEDGER SCREEN */}
      {screen === 'khata_ledger' && (
        <div className="space-y-3">
          <BackBar label="Customers" onBack={() => setScreen('home')} />

          <div className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-2xl shadow-xs p-4 space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <h3 className="text-sm font-bold text-[#172033] dark:text-white flex items-center gap-2">
                <BookOpen className="w-4 h-4 text-[#DC2626]" />
                <span>Global Khata Ledger</span>
              </h3>
              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex p-0.5 rounded-lg bg-[#F8FAFC] dark:bg-slate-950 border border-[#E5E7EB] dark:border-slate-800 text-[11px]">
                  {(
                    [
                      {id: 'today', label: 'Today'},
                      {id: 'month', label: 'Month'},
                      {id: 'all', label: 'All Time'},
                    ] as const
                  ).map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => setLedgerPeriod(p.id)}
                      className={`h-7 px-2.5 rounded-md font-semibold cursor-pointer ${
                        ledgerPeriod === p.id
                          ? 'bg-[#2563EB] text-white'
                          : 'text-[#667085] dark:text-slate-300'
                      }`}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-[#667085] absolute start-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={globalLedgerSearch}
                    onChange={(e) => setGlobalLedgerSearch(e.target.value)}
                    placeholder="Search customer or order #..."
                    className="h-8 ps-8 pe-3 rounded-lg bg-[#F8FAFC] dark:bg-slate-950 border border-[#E5E7EB] dark:border-slate-700 text-xs text-[#172033] dark:text-white"
                  />
                </div>
              </div>
            </div>

            {globalFilteredTransactions.length === 0 ? (
              <p className="text-xs text-[#667085] dark:text-slate-400 py-10 text-center">
                No Khata ledger transactions recorded for this period.
              </p>
            ) : (
              <>
                {/* Mobile Cards */}
                <div className="md:hidden space-y-2 text-xs">
                  {globalFilteredTransactions.map((tx) => (
                    <div
                      key={tx.id}
                      className="rounded-xl bg-[#F8FAFC] dark:bg-slate-950 border border-[#E5E7EB] dark:border-slate-800 p-3 space-y-1.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-bold text-[#172033] dark:text-white truncate">
                            {tx.customerName}
                          </div>
                          <div className="text-[11px] font-mono text-[#667085] dark:text-slate-400">
                            {tx.customerPhone}
                          </div>
                        </div>
                        <div
                          className={`font-mono font-bold tabular-nums shrink-0 ${
                            tx.signedDeltaPkr <= 0
                              ? 'text-[#16A34A] dark:text-emerald-400'
                              : 'text-[#DC2626] dark:text-rose-400'
                          }`}
                        >
                          {tx.signedDeltaPkr > 0
                            ? `+${formatPkr(tx.amountPkr)}`
                            : `-${formatPkr(tx.amountPkr)}`}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] text-[#667085] dark:text-slate-400">
                        <span className="uppercase font-semibold">
                          {String(tx.type || 'credit_charge').replace(/_/g, ' ')}
                        </span>
                        <span className="font-mono">
                          {formatPkr(tx.balanceBeforePkr)} → {formatPkr(tx.balanceAfterPkr)}
                        </span>
                      </div>
                      <div className="text-[10px] text-[#667085] dark:text-slate-400">
                        {formatKarachiTime(tx.createdAt)} · {tx.createdBy}
                      </div>
                    </div>
                  ))}
                </div>

                {/* Desktop Table */}
                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="text-left text-[11px] font-semibold uppercase tracking-wider text-[#667085] dark:text-slate-400 border-b border-[#E5E7EB] dark:border-slate-800 bg-[#F8FAFC] dark:bg-slate-800/60">
                        <th className="py-2.5 px-3">Date / Time</th>
                        <th className="py-2.5 px-3">Customer</th>
                        <th className="py-2.5 px-3">Type</th>
                        <th className="py-2.5 px-3">Ref / Order</th>
                        <th className="py-2.5 px-3 text-right">Amount</th>
                        <th className="py-2.5 px-3 text-right">Before → After</th>
                        <th className="py-2.5 px-3">Staff</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E5E7EB] dark:divide-slate-800">
                      {globalFilteredTransactions.map((tx) => (
                        <tr key={tx.id} className="hover:bg-[#F8FAFC] dark:hover:bg-slate-800/40">
                          <td className="py-2 px-3 font-mono text-[11px] text-[#667085] dark:text-slate-400 whitespace-nowrap">
                            {formatKarachiTime(tx.createdAt)}
                          </td>
                          <td className="py-2 px-3">
                            <div className="font-semibold text-[#172033] dark:text-white">
                              {tx.customerName}
                            </div>
                            <div className="text-[11px] font-mono text-[#667085] dark:text-slate-400">
                              {tx.customerPhone}
                            </div>
                          </td>
                          <td className="py-2 px-3">
                            <span
                              className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                                tx.type === 'repayment'
                                  ? 'bg-emerald-50 dark:bg-emerald-500/20 text-[#16A34A] dark:text-emerald-300'
                                  : tx.type === 'credit_charge'
                                    ? 'bg-rose-50 dark:bg-rose-500/20 text-[#DC2626] dark:text-rose-300'
                                    : 'bg-amber-50 dark:bg-amber-500/20 text-[#D97706] dark:text-amber-300'
                              }`}
                            >
                              {String(tx.type || 'credit_charge').replace(/_/g, ' ')}
                            </span>
                          </td>
                          <td className="py-2 px-3 text-[#344054] dark:text-slate-300">
                            {tx.orderNumber ? `#${tx.orderNumber} ` : ''}
                            {tx.paymentMethod ? `(${tx.paymentMethod}) ` : ''}
                            {tx.referenceNote || '—'}
                          </td>
                          <td
                            className={`py-2 px-3 text-right font-mono font-bold tabular-nums ${
                              tx.signedDeltaPkr <= 0
                                ? 'text-[#16A34A] dark:text-emerald-400'
                                : 'text-[#DC2626] dark:text-rose-400'
                            }`}
                          >
                            {tx.signedDeltaPkr > 0
                              ? `+${formatPkr(tx.amountPkr)}`
                              : `-${formatPkr(tx.amountPkr)}`}
                          </td>
                          <td className="py-2 px-3 text-right font-mono text-[11px] text-[#667085] dark:text-slate-300 tabular-nums whitespace-nowrap">
                            {formatPkr(tx.balanceBeforePkr)} → {formatPkr(tx.balanceAfterPkr)}
                          </td>
                          <td className="py-2 px-3 text-[11px] text-[#667085] dark:text-slate-400">
                            {tx.createdBy}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* REVIEWS SCREEN */}
      {screen === 'reviews' && (
        <div className="space-y-3">
          <BackBar label="Customers" onBack={() => setScreen('home')} />

          <div className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-2xl shadow-xs p-4 space-y-4">
            <h3 className="text-sm font-bold text-[#172033] dark:text-white flex items-center gap-2">
              <Star className="w-4 h-4 text-[#D97706] fill-[#D97706]" />
              <span>Food &amp; Rider Reviews</span>
            </h3>
            {reviews.length === 0 ? (
              <p className="text-xs text-[#667085] dark:text-slate-400 py-10 text-center">
                No reviews submitted yet.
              </p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                {reviews.map((rev) => (
                  <div
                    key={rev.id}
                    className="rounded-xl bg-[#F8FAFC] dark:bg-slate-950/60 border border-[#E5E7EB] dark:border-slate-800 p-3.5 space-y-2.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="font-bold text-[#172033] dark:text-white text-sm flex items-center gap-2">
                          <span>{rev.customerName || 'Customer'}</span>
                          <span className="font-mono text-xs text-[#2563EB]">
                            #{rev.orderNumber}
                          </span>
                        </div>
                        <div className="text-[11px] text-[#667085] dark:text-slate-400">
                          {formatKarachiTime(rev.createdAt)}
                        </div>
                      </div>
                      {rev.viaWhatsApp && (
                        <span className="px-2 py-0.5 rounded-md bg-emerald-50 dark:bg-emerald-500/20 text-[#16A34A] dark:text-emerald-300 text-[10px] font-bold">
                          WhatsApp
                        </span>
                      )}
                    </div>

                    <div className="rounded-lg bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 p-2.5 space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[#344054] dark:text-slate-300 font-semibold">
                          Food Rating
                        </span>
                        <span className="text-[#D97706] font-bold">
                          {'★'.repeat(rev.itemRating)}
                          {'☆'.repeat(Math.max(0, 5 - rev.itemRating))} ({rev.itemRating}/5)
                        </span>
                      </div>
                      <div className="text-[11px] text-[#667085] dark:text-slate-400">
                        {(rev.itemNames || []).join(', ')}
                      </div>
                      {rev.itemComment && (
                        <p className="text-[#172033] dark:text-slate-200 pt-1">{rev.itemComment}</p>
                      )}
                    </div>

                    {typeof rev.riderRating === 'number' && rev.riderRating > 0 && (
                      <div className="rounded-lg bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 p-2.5 space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[#2563EB] font-semibold">
                            Rider{rev.riderName ? `: ${rev.riderName}` : ''}
                          </span>
                          <span className="text-[#D97706] font-bold">
                            {'★'.repeat(rev.riderRating)}
                            {'☆'.repeat(Math.max(0, 5 - rev.riderRating))} ({rev.riderRating}/5)
                          </span>
                        </div>
                        {rev.riderTags && rev.riderTags.length > 0 && (
                          <div className="flex flex-wrap gap-1">
                            {rev.riderTags.map((tg) => (
                              <span
                                key={tg}
                                className="px-2 py-0.5 rounded bg-blue-50 dark:bg-blue-500/15 text-[#2563EB] dark:text-blue-200 text-[10px] font-medium"
                              >
                                {tg}
                              </span>
                            ))}
                          </div>
                        )}
                        {rev.riderComment && (
                          <p className="text-[#172033] dark:text-slate-200 pt-1">
                            {rev.riderComment}
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Khata Repayment / Credit Charge Modal */}
      {khataModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={(e) => void handleSubmitKhataModal(e)}
            className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-700 rounded-2xl shadow-2xl max-w-md w-full p-5 space-y-3.5 text-xs"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-[#172033] dark:text-white">
                  {khataModal.type === 'repayment'
                    ? 'Record Khata Repayment'
                    : 'Add Khata Credit Charge'}
                </h3>
                <p className="text-[11px] text-[#667085] dark:text-slate-400 mt-0.5">
                  {khataModal.customer.name} ({khataModal.customer.phone}) · Current Due:{' '}
                  <strong className="text-[#DC2626]">
                    {formatPkr(khataModal.customer.khataBalancePkr)}
                  </strong>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setKhataModal(null)}
                className="p-1 rounded-lg text-[#667085] hover:text-[#172033] dark:hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2.5">
              <div>
                <label className="block text-[11px] font-semibold text-[#667085] dark:text-slate-400 mb-1">
                  Amount (PKR)
                </label>
                <input
                  type="number"
                  min={1}
                  value={khataAmount}
                  onChange={(e) => setKhataAmount(e.target.value)}
                  placeholder="Enter amount PKR"
                  className="w-full h-9 px-3 rounded-lg bg-[#F8FAFC] dark:bg-slate-950 border border-[#E5E7EB] dark:border-slate-700 font-mono text-[#172033] dark:text-white"
                  required
                />
              </div>

              {khataModal.type === 'repayment' && (
                <div>
                  <label className="block text-[11px] font-semibold text-[#667085] dark:text-slate-400 mb-1">
                    Payment Method
                  </label>
                  <select
                    value={khataMethod}
                    onChange={(e) => setKhataMethod(e.target.value)}
                    className="w-full h-9 px-2.5 rounded-lg bg-[#F8FAFC] dark:bg-slate-950 border border-[#E5E7EB] dark:border-slate-700 text-[#172033] dark:text-white"
                  >
                    <option value="Cash">Cash</option>
                    <option value="EasyPaisa">EasyPaisa</option>
                    <option value="JazzCash">JazzCash</option>
                    <option value="Bank Transfer">Bank Transfer</option>
                    <option value="Card">Card</option>
                  </select>
                </div>
              )}

              <div>
                <label className="block text-[11px] font-semibold text-[#667085] dark:text-slate-400 mb-1">
                  Reference / Note
                </label>
                <input
                  type="text"
                  value={khataNote}
                  onChange={(e) => setKhataNote(e.target.value)}
                  placeholder="Receipt ref, collector name, or note"
                  className="w-full h-9 px-3 rounded-lg bg-[#F8FAFC] dark:bg-slate-950 border border-[#E5E7EB] dark:border-slate-700 text-[#172033] dark:text-white"
                />
              </div>

              {modalCreditEval?.requiresAdminOverride && (
                <div className="rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/40 p-3 space-y-2">
                  <div className="flex items-start gap-2 text-[#B45309] dark:text-amber-200">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span className="leading-snug">{modalCreditEval.reason}</span>
                  </div>
                  <div className="relative">
                    <Lock className="w-3.5 h-3.5 text-[#D97706] absolute start-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="password"
                      value={khataPin}
                      onChange={(e) => setKhataPin(e.target.value)}
                      placeholder="Owner/Admin PIN Override required"
                      className="w-full h-9 ps-8 pe-3 rounded-lg bg-white dark:bg-slate-950 border border-amber-300 dark:border-amber-500/40 font-mono text-[#172033] dark:text-white"
                    />
                  </div>
                </div>
              )}
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setKhataModal(null)}
                className="h-9 px-3.5 rounded-lg bg-[#F8FAFC] dark:bg-slate-800 border border-[#E5E7EB] dark:border-slate-700 text-[#344054] dark:text-slate-200 font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submittingKhata}
                className="h-9 px-4 rounded-lg bg-[#2563EB] hover:bg-blue-700 text-white font-semibold cursor-pointer disabled:opacity-50"
              >
                {submittingKhata
                  ? 'Saving...'
                  : khataModal.type === 'repayment'
                    ? 'Save Repayment'
                    : 'Record Khata Charge'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Delete Customer Confirmation Modal */}
      {deletingCustomer && (
        <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-rose-200 dark:border-rose-500/40 rounded-2xl p-5 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-extrabold text-[#DC2626] dark:text-rose-300 flex items-center gap-2">
                <Trash2 className="w-5 h-5" />
                <span>Delete Customer Record</span>
              </h3>
              <button
                type="button"
                onClick={() => setDeletingCustomer(null)}
                className="w-8 h-8 rounded-lg bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-slate-500 hover:text-slate-700 dark:text-slate-400 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-[#667085] dark:text-slate-300 leading-relaxed">
              Are you sure you want to permanently delete customer{' '}
              <strong className="text-[#172033] dark:text-white">{deletingCustomer.name}</strong> (
              {deletingCustomer.phone})? This removes the profile from Firestore and records an
              audit log entry.
            </p>
            <div>
              <label className="text-[11px] font-semibold text-[#667085] dark:text-slate-400 block mb-1">
                Reason for Deletion (Optional)
              </label>
              <input
                type="text"
                value={deleteCustomerReason}
                onChange={(e) => setDeleteCustomerReason(e.target.value)}
                placeholder="e.g. Requested account closure, invalid number"
                className="w-full h-9 px-3 rounded-xl bg-[#F8FAFC] dark:bg-slate-950 border border-[#E5E7EB] dark:border-slate-700 text-xs text-[#172033] dark:text-white"
              />
            </div>
            <div className="grid grid-cols-2 gap-2 pt-1">
              <button
                type="button"
                onClick={() => setDeletingCustomer(null)}
                className="h-10 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-bold text-xs cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isDeletingCustomer}
                onClick={async () => {
                  setIsDeletingCustomer(true);
                  try {
                    const targetDocId =
                      deletingCustomer.docId || resolveCustomerDocId(deletingCustomer);
                    await deleteCustomerRecord(targetDocId, deleteCustomerReason);
                    setDeletingCustomer(null);
                    setSelectedKey(null);
                    setScreen('list');
                  } finally {
                    setIsDeletingCustomer(false);
                  }
                }}
                className="h-10 rounded-xl bg-[#DC2626] hover:bg-red-700 text-white font-extrabold text-xs cursor-pointer disabled:opacity-50"
              >
                {isDeletingCustomer ? 'Deleting...' : 'Permanently Delete'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
