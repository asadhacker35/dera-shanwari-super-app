/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */
import React, {useEffect, useMemo, useState} from 'react';
import {createPortal} from 'react-dom';
import {
  ArrowLeft,
  ArrowLeftRight,
  ArrowRight,
  Check,
  ChefHat,
  Clock,
  Minus,
  Plus,
  Printer,
  Search,
  Trash2,
  Users,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import {useAdminData} from '../context/AdminDataContext';
import {resolveDishDisplayImage, resolveDishFallbackImage} from '../lib/dishAssets';
import {
  formatKarachiTime,
  formatPkr,
  generateOrderNumber,
  sanitizeId,
  toSafeDate,
} from '../lib/format';
import {
  FOOD_DEPARTMENTS,
  getItemStartingPricePkr,
  getSelectableDishOptions,
  resolveFoodDepartment,
  resolveVariantPricePkr,
  type DiningTable,
  type MenuItem,
  type MenuModifierOption,
  type OrderLineItem,
  type OrderRecord,
  type PaymentLedgerEntry,
} from '../types';

export const QuickTableStrip: React.FC = () => {
  const {
    tables,
    orders,
    menuItems,
    settings,
    safeSetDoc,
    safeUpdateDoc,
    printOrderReceipts,
    pushToast,
    user,
  } = useAdminData();

  // Single header icon opens Occupied Tables overview modal first
  const [overviewOpen, setOverviewOpen] = useState(false);
  const [overviewTab, setOverviewTab] = useState<'occupied' | 'all'>('occupied');

  // Selected table workflow
  const [selectedTableId, setSelectedTableId] = useState<string | null>(null);
  const [orderStep, setOrderStep] = useState<'items' | 'guests'>('items');
  const [draftItems, setDraftItems] = useState<OrderLineItem[]>([]);
  const [draftGuests, setDraftGuests] = useState<number>(2);
  const [submittingOrder, setSubmittingOrder] = useState(false);

  // Add-on items modal for occupied table
  const [addOnModalOpen, setAddOnModalOpen] = useState(false);
  const [addOnDraftItems, setAddOnDraftItems] = useState<OrderLineItem[]>([]);

  // Shift / Transfer table state
  const [showTransferPicker, setShowTransferPicker] = useState(false);

  // Shared item browser search/dept + variant selector
  const [quickSearch, setQuickSearch] = useState('');
  const [deptFilter, setDeptFilter] = useState<string>('all');
  const [variantModal, setVariantModal] = useState<{
    item: MenuItem;
    target: 'new' | 'addon';
  } | null>(null);

  // Settle modal state
  const [settleModal, setSettleModal] = useState(false);
  const [settleMethod, setSettleMethod] = useState('Cash');
  const [settleAmount, setSettleAmount] = useState('');
  const [settleTid, setSettleTid] = useState('');
  const [confirmUnpaidClose, setConfirmUnpaidClose] = useState(false);
  const [settlingBill, setSettlingBill] = useState(false);

  // Map active order per table
  const activeOrderMap = useMemo(() => {
    const map = new Map<string, OrderRecord>();
    for (const ord of orders) {
      if (
        ord.tableId &&
        ord.status !== 'completed' &&
        ord.status !== 'cancelled' &&
        ord.status !== 'delivered' &&
        ord.paymentStatus !== 'paid'
      ) {
        if (!map.has(ord.tableId)) map.set(ord.tableId, ord);
      }
    }
    return map;
  }, [orders]);

  const sortedTables = useMemo(
    () => [...tables].sort((a, b) => a.number.localeCompare(b.number, undefined, {numeric: true})),
    [tables],
  );

  const occupiedTables = useMemo(
    () => sortedTables.filter((t) => t.status === 'occupied' || activeOrderMap.has(t.id)),
    [sortedTables, activeOrderMap],
  );

  const freeTables = useMemo(
    () => sortedTables.filter((t) => t.status !== 'occupied' && !activeOrderMap.has(t.id)),
    [sortedTables, activeOrderMap],
  );

  const totalSeatedGuests = useMemo(
    () =>
      occupiedTables.reduce((sum, tb) => {
        const ord = activeOrderMap.get(tb.id);
        return sum + (tb.guestCount || ord?.guestCount || 1);
      }, 0),
    [occupiedTables, activeOrderMap],
  );

  const totalRunningBillPkr = useMemo(
    () =>
      occupiedTables.reduce((sum, tb) => {
        const ord = activeOrderMap.get(tb.id);
        return sum + (ord?.totalPkr || 0);
      }, 0),
    [occupiedTables, activeOrderMap],
  );

  const selectedTable = useMemo(
    () => (selectedTableId ? tables.find((t) => t.id === selectedTableId) || null : null),
    [tables, selectedTableId],
  );

  const activeOrder = selectedTable ? activeOrderMap.get(selectedTable.id) || null : null;

  const filteredMenu = useMemo(() => {
    const q = quickSearch.trim().toLowerCase();
    return menuItems.filter((m) => {
      if (!m.available) return false;
      if (deptFilter !== 'all' && resolveFoodDepartment(m) !== deptFilter) return false;
      if (!q) return true;
      return (
        m.name.toLowerCase().includes(q) ||
        (m.categoryName || '').toLowerCase().includes(q)
      );
    });
  }, [menuItems, quickSearch, deptFilter]);

  const openTableModal = (table: DiningTable) => {
    const existing = activeOrderMap.get(table.id);
    setSelectedTableId(table.id);
    setOverviewOpen(false);
    setOrderStep('items');
    setDraftItems([]);
    setDraftGuests(table.seats || 4);
    setAddOnModalOpen(false);
    setAddOnDraftItems([]);
    setShowTransferPicker(false);
    setQuickSearch('');
    setDeptFilter('all');
    if (existing) {
      setSettleAmount(String(existing.totalPkr));
    }
  };

  const closeAllModals = () => {
    setSelectedTableId(null);
    setAddOnModalOpen(false);
    setShowTransferPicker(false);
    setVariantModal(null);
    setSettleModal(false);
    setDraftItems([]);
    setAddOnDraftItems([]);
  };

  const appendDishToDraft = (
    item: MenuItem,
    variant: MenuModifierOption | null,
    target: 'new' | 'addon',
  ) => {
    const unitPrice = variant ? resolveVariantPricePkr(item.pricePkr, variant) : item.pricePkr;
    const displayName = variant ? `${item.name} (${variant.name})` : item.name;
    const dept = resolveFoodDepartment(item);
    const nowIso = new Date().toISOString();

    const updater = (prev: OrderLineItem[]) => {
      const idx = prev.findIndex((x) => x.itemId === item.id && x.name === displayName);
      if (idx >= 0) {
        const next = [...prev];
        const qty = next[idx].quantity + 1;
        next[idx] = {...next[idx], quantity: qty, lineTotalPkr: qty * unitPrice};
        return next;
      }
      return [
        ...prev,
        {
          lineId: `${item.id}_${sanitizeId(variant?.id || variant?.name || 'base')}_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
          itemId: item.id,
          name: displayName,
          unitPricePkr: unitPrice,
          quantity: 1,
          department: dept,
          lineTotalPkr: unitPrice,
          addedAt: nowIso,
        },
      ];
    };

    if (target === 'new') setDraftItems(updater);
    else setAddOnDraftItems(updater);
  };

  const handleTapMenuDish = (item: MenuItem, target: 'new' | 'addon') => {
    if (item.variants && item.variants.length > 0) {
      setVariantModal({item, target});
      return;
    }
    appendDishToDraft(item, null, target);
  };

  const adjustDraftQty = (lineId: string, delta: number, target: 'new' | 'addon') => {
    const updater = (prev: OrderLineItem[]) =>
      prev
        .map((li) => {
          if (li.lineId !== lineId) return li;
          const nextQty = li.quantity + delta;
          if (nextQty <= 0) return null;
          return {...li, quantity: nextQty, lineTotalPkr: nextQty * li.unitPricePkr};
        })
        .filter(Boolean) as OrderLineItem[];

    if (target === 'new') setDraftItems(updater);
    else setAddOnDraftItems(updater);
  };

  // Directly increment / decrement / remove existing items on an Occupied Table order
  const handleMutateActiveOrderItem = async (lineIndex: number, delta: number | 'remove') => {
    if (!selectedTable || !activeOrder) return;
    const nowIso = new Date().toISOString();
    const nextItems = activeOrder.items
      .map((line, idx) => {
        if (idx !== lineIndex) return line;
        if (delta === 'remove') return null;
        const nextQty = line.quantity + delta;
        if (nextQty <= 0) return null;
        return {...line, quantity: nextQty, lineTotalPkr: nextQty * line.unitPricePkr};
      })
      .filter(Boolean) as OrderLineItem[];

    const newSubtotal = nextItems.reduce((s, li) => s + li.lineTotalPkr, 0);
    const calcTax =
      settings.taxPercent > 0 ? Math.round(newSubtotal * (settings.taxPercent / 100)) : 0;
    const newTotal = Math.max(0, newSubtotal - (activeOrder.discountPkr || 0) + calcTax);

    await safeUpdateDoc('orders', activeOrder.id, {
      items: nextItems,
      subtotalPkr: newSubtotal,
      taxPkr: calcTax,
      totalPkr: newTotal,
      updatedAt: nowIso,
    });
    setSettleAmount(String(newTotal));
  };

  // Shift / Transfer an Occupied Table order to a Free Table
  const handleTransferTable = async (targetTable: DiningTable) => {
    if (!selectedTable || !activeOrder) return;
    const nowIso = new Date().toISOString();
    const guests = selectedTable.guestCount || activeOrder.guestCount || 2;

    await safeUpdateDoc('orders', activeOrder.id, {
      tableId: targetTable.id,
      tableLabel: `Table ${targetTable.number}`,
      updatedAt: nowIso,
    });
    await safeUpdateDoc('tables', selectedTable.id, {
      status: 'free',
      activeOrderId: '',
      guestCount: 0,
      serverName: '',
    });
    await safeUpdateDoc('tables', targetTable.id, {
      status: 'occupied',
      activeOrderId: activeOrder.id,
      guestCount: guests,
    });

    pushToast('success', `Shifted Table ${selectedTable.number} ➔ Table ${targetTable.number}!`);
    setShowTransferPicker(false);
    setSelectedTableId(targetTable.id);
  };

  const handleConfirmNewTableOrder = async () => {
    if (!selectedTable || draftItems.length === 0 || submittingOrder) return;
    setSubmittingOrder(true);
    try {
      const nowIso = new Date().toISOString();
      const orderId = `ord_tbl_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const orderNumber = generateOrderNumber();
      const subtotal = draftItems.reduce((s, i) => s + i.lineTotalPkr, 0);
      const calcTax =
        settings.taxPercent > 0 ? Math.round(subtotal * (settings.taxPercent / 100)) : 0;

      const newOrder: OrderRecord = {
        id: orderId,
        orderNumber,
        channel: 'pos_walkin',
        orderType: 'dine_in',
        status: 'preparing',
        tableId: selectedTable.id,
        tableLabel: `Table ${selectedTable.number}`,
        guestCount: draftGuests,
        items: draftItems,
        subtotalPkr: subtotal,
        discountPkr: 0,
        taxPkr: calcTax,
        deliveryFeePkr: 0,
        extraChargesPkr: 0,
        totalPkr: subtotal + calcTax,
        paidPkr: 0,
        paymentMethod: 'Cash',
        paymentStatus: 'unpaid',
        preparationStartedAt: nowIso,
        preparationTargetMinutes: settings.prepTargetMinutes || 20,
        createdBy: user?.email || 'admin',
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      await safeSetDoc('orders', orderId, newOrder as unknown as Record<string, unknown>);
      await safeUpdateDoc('tables', selectedTable.id, {
        status: 'occupied',
        activeOrderId: orderId,
        guestCount: draftGuests,
      });

      await printOrderReceipts(newOrder, 'kitchen');

      pushToast(
        'success',
        `Table ${selectedTable.number} (${draftGuests} guests) — Preparing & Kitchen Parchi printed!`,
      );
      closeAllModals();
    } finally {
      setSubmittingOrder(false);
    }
  };

  const handleConfirmAddOnItems = async () => {
    if (!selectedTable || !activeOrder || addOnDraftItems.length === 0 || submittingOrder) return;
    setSubmittingOrder(true);
    try {
      const nowIso = new Date().toISOString();
      const batchId = `addon_pos_${Date.now()}`;
      const taggedAddOns: OrderLineItem[] = addOnDraftItems.map((li) => ({
        ...li,
        isAddOn: true,
        source: 'admin_pos',
        batchId,
        addedAt: nowIso,
      }));
      const mergedItems = [...activeOrder.items, ...taggedAddOns];
      const newSubtotal = mergedItems.reduce((s, i) => s + i.lineTotalPkr, 0);
      const calcTax =
        settings.taxPercent > 0 ? Math.round(newSubtotal * (settings.taxPercent / 100)) : 0;
      const newTotal = Math.max(0, newSubtotal - (activeOrder.discountPkr || 0) + calcTax);

      await safeUpdateDoc('orders', activeOrder.id, {
        items: mergedItems,
        subtotalPkr: newSubtotal,
        taxPkr: calcTax,
        totalPkr: newTotal,
        lastAddOnId: batchId,
        lastAddOnAt: nowIso,
        lastAddOnItems: taggedAddOns,
        updatedAt: nowIso,
      });

      void safeSetDoc(`orders/${activeOrder.id}/events`, `evt_${Date.now()}`, {
        action: 'quick_item_added',
        note: `Added ${taggedAddOns.map((i) => `${i.quantity}x ${i.name}`).join(', ')} to Table ${selectedTable.number}`,
        actorEmail: user?.email || 'admin',
        createdAt: nowIso,
      });

      await printOrderReceipts(
        {
          ...activeOrder,
          items: mergedItems,
          subtotalPkr: newSubtotal,
          taxPkr: calcTax,
          totalPkr: newTotal,
          lastAddOnId: batchId,
          lastAddOnAt: nowIso,
          lastAddOnItems: taggedAddOns,
          notes: `ADD-ON ITEMS · Table ${selectedTable.number}`,
        },
        'kitchen_addon',
      );

      pushToast(
        'success',
        `Added ${taggedAddOns.length} item(s) to Table ${selectedTable.number} & opened Added Items Kitchen Ticket!`,
      );
      setAddOnModalOpen(false);
      setAddOnDraftItems([]);
    } finally {
      setSubmittingOrder(false);
    }
  };

  const handleUpdateGuests = async (table: DiningTable, newCount: number) => {
    const clamped = Math.max(1, Math.min(40, newCount));
    await safeUpdateDoc('tables', table.id, {guestCount: clamped});
    if (activeOrder) {
      await safeUpdateDoc('orders', activeOrder.id, {guestCount: clamped});
    }
  };

  const handleSettleBill = async (andPrintBill = false) => {
    if (!selectedTable || !activeOrder || settlingBill) return;
    const prevPaid = Math.max(0, Math.round(activeOrder.paidPkr || 0));
    const billTotal = Math.max(0, Math.round(activeOrder.totalPkr || 0));
    const receivedNow = Math.max(0, Math.round(Number(settleAmount) || 0));
    const totalPaidAfter = prevPaid + receivedNow;
    const unpaidAfter = Math.max(0, billTotal - totalPaidAfter);

    if (unpaidAfter > 0 && !confirmUnpaidClose) {
      pushToast(
        'warning',
        `Unpaid balance of ${formatPkr(unpaidAfter)} remains. Check the confirmation box to close table with unpaid balance.`,
      );
      return;
    }

    setSettlingBill(true);
    try {
      const nowIso = new Date().toISOString();
      const actor = user?.email || 'admin';
      const nextPaymentStatus: OrderRecord['paymentStatus'] =
        unpaidAfter === 0 ? 'paid' : totalPaidAfter > 0 ? 'partial' : 'unpaid';
      const ledgerEntry: PaymentLedgerEntry = {
        id: `settle_${Date.now()}`,
        amountPkr: receivedNow,
        method: settleMethod,
        transactionId: settleTid.trim() || undefined,
        action: 'table_settled',
        receivedBy: actor,
        note:
          unpaidAfter > 0
            ? `Table ${selectedTable.number} closed with unpaid balance ${formatPkr(unpaidAfter)}`
            : `Table ${selectedTable.number} settled in full (${settleMethod})`,
        createdAt: nowIso,
      };
      const nextLedger = [...(activeOrder.paymentLedger || []), ledgerEntry];

      const settledOrder: OrderRecord = {
        ...activeOrder,
        status: 'completed',
        paymentMethod: settleMethod,
        paymentStatus: nextPaymentStatus,
        paymentVerificationStatus: nextPaymentStatus === 'paid' ? 'verified' : activeOrder.paymentVerificationStatus,
        paymentVerifiedBy: nextPaymentStatus === 'paid' ? actor : activeOrder.paymentVerifiedBy,
        paymentVerifiedAt: nextPaymentStatus === 'paid' ? nowIso : activeOrder.paymentVerifiedAt,
        transactionId: settleTid.trim() || activeOrder.transactionId,
        paidPkr: Math.min(billTotal, totalPaidAfter),
        paymentLedger: nextLedger,
        completedAt: nowIso,
        updatedAt: nowIso,
      };

      // Write order settlement first; only free the table AFTER order write succeeds
      await safeUpdateDoc('orders', activeOrder.id, {
        status: 'completed',
        paymentMethod: settleMethod,
        paymentStatus: nextPaymentStatus,
        paymentVerificationStatus: settledOrder.paymentVerificationStatus || 'not_required',
        paymentVerifiedBy: settledOrder.paymentVerifiedBy || actor,
        paymentVerifiedAt: settledOrder.paymentVerifiedAt || nowIso,
        transactionId: settledOrder.transactionId || '',
        paidPkr: settledOrder.paidPkr,
        paymentLedger: nextLedger,
        completedAt: nowIso,
        updatedAt: nowIso,
      });

      await safeSetDoc('publicOrderTracking', activeOrder.id, {
        id: activeOrder.id,
        orderNumber: activeOrder.orderNumber,
        orderType: activeOrder.orderType,
        status: 'completed',
        paymentMethod: settleMethod,
        paymentStatus: nextPaymentStatus,
        paymentVerificationStatus: settledOrder.paymentVerificationStatus || 'verified',
        paidPkr: settledOrder.paidPkr,
        totalPkr: billTotal,
        tableId: selectedTable.id,
        tableLabel: `Table ${selectedTable.number}`,
        guestCount: activeOrder.guestCount,
        updatedAt: nowIso,
      });

      await safeSetDoc(`orders/${activeOrder.id}/events`, `evt_settle_${Date.now()}`, {
        action: 'table_settled',
        note: `Table ${selectedTable.number} settled: received ${formatPkr(receivedNow)} via ${settleMethod}${settleTid.trim() ? ` (TID ${settleTid.trim()})` : ''}${unpaidAfter > 0 ? ` · Unpaid ${formatPkr(unpaidAfter)}` : ''}`,
        actorEmail: actor,
        createdAt: nowIso,
      });

      await safeUpdateDoc('tables', selectedTable.id, {
        status: 'free',
        activeOrderId: '',
        guestCount: 0,
        serverName: '',
        updatedAt: nowIso,
      });

      if (andPrintBill) {
        await printOrderReceipts(settledOrder, 'customer');
      }

      pushToast(
        'success',
        `Table ${selectedTable.number} settled (${formatPkr(receivedNow)} via ${settleMethod}) & Free!`,
      );
      setSettleTid('');
      setConfirmUnpaidClose(false);
      closeAllModals();
    } finally {
      setSettlingBill(false);
    }
  };

  const draftTotalPkr = draftItems.reduce((s, i) => s + i.lineTotalPkr, 0);
  const addOnTotalPkr = addOnDraftItems.reduce((s, i) => s + i.lineTotalPkr, 0);
  const activeGuests = selectedTable
    ? selectedTable.guestCount || activeOrder?.guestCount || 2
    : 2;

  const anyModalOpen = Boolean(
    overviewOpen || selectedTable || variantModal || settleModal,
  );

  // Lock background page scroll while any table modal is open so mobile scroll never sticks or drags behind the modal
  useEffect(() => {
    if (!anyModalOpen) return;
    const prevBodyOverflow = document.body.style.overflow;
    const prevHtmlOverscroll = document.documentElement.style.overscrollBehavior;
    document.body.style.overflow = 'hidden';
    document.documentElement.style.overscrollBehavior = 'contain';
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOverviewOpen(false);
        setSelectedTableId(null);
        setAddOnModalOpen(false);
        setShowTransferPicker(false);
        setVariantModal(null);
        setSettleModal(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevBodyOverflow;
      document.documentElement.style.overscrollBehavior = prevHtmlOverscroll;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [anyModalOpen]);

  return (
    <>
      {/* SINGLE COMPACT HEADER TABLE ICON WITH OCCUPIED COUNT */}
      <button
        type="button"
        onClick={() => {
          setOverviewTab(occupiedTables.length > 0 ? 'occupied' : 'all');
          setOverviewOpen(true);
        }}
        title={`Occupied Tables: ${occupiedTables.length} of ${tables.length} (${totalSeatedGuests} guests · ${formatPkr(totalRunningBillPkr)})`}
        className={`relative h-8 px-2.5 rounded-lg border flex items-center justify-center gap-1.5 transition cursor-pointer shrink-0 text-xs font-semibold ${
          occupiedTables.length > 0
            ? 'bg-red-50 dark:bg-rose-500/20 border-red-200 dark:border-rose-400/50 text-[#DC2626] dark:text-rose-200 hover:bg-red-100'
            : 'bg-white dark:bg-slate-800 border-[#E5E7EB] dark:border-slate-700 text-[#16A34A] dark:text-emerald-300 hover:bg-slate-50'
        }`}
      >
        <UtensilsCrossed className="w-3.5 h-3.5 shrink-0" />
        <span className="font-mono font-bold tabular-nums">{occupiedTables.length}</span>
        <span className="hidden sm:inline text-[11px]">Tables</span>
      </button>

      {/* PORTALED MODALS — wrapped in .admin-surface for Light/Dark ERP token consistency */}
      {typeof document !== 'undefined' &&
        anyModalOpen &&
        createPortal(
          <div className="admin-surface">
            {/* OCCUPIED TABLES STATUS POPUP MODAL */}
            {overviewOpen && (
              <div
                className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/55 backdrop-blur-[2px] overscroll-contain"
                onClick={() => setOverviewOpen(false)}
              >
                <div
                  className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-700 rounded-xl max-w-xl w-full max-h-[85dvh] flex flex-col shadow-2xl overflow-hidden"
                  onClick={(e) => e.stopPropagation()}
                >
                  {/* Header */}
                  <div className="shrink-0 p-4 sm:p-5 border-b border-slate-800 bg-slate-900/95 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <div
                        className={`w-10 h-10 rounded-2xl border flex items-center justify-center shrink-0 ${
                          occupiedTables.length > 0
                            ? 'bg-rose-500/20 border-rose-400/45 text-rose-300'
                            : 'bg-emerald-500/20 border-emerald-400/45 text-emerald-300'
                        }`}
                      >
                        <UtensilsCrossed className="w-5 h-5" />
                      </div>
                      <div className="min-w-0">
                        <h3 className="font-bold text-white text-sm sm:text-base truncate">
                          Occupied Tables Status ({occupiedTables.length} / {tables.length})
                        </h3>
                        <p className="text-xs text-slate-400 tabular-nums truncate">
                          {totalSeatedGuests} Seated Guests · Live Bill{' '}
                          <strong className="text-cyan-300">{formatPkr(totalRunningBillPkr)}</strong>
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setOverviewOpen(false)}
                      aria-label="Close tables modal"
                      className="w-10 h-10 rounded-2xl bg-slate-800 border border-slate-700 text-slate-200 hover:text-white flex items-center justify-center cursor-pointer shrink-0"
                    >
                      <X className="w-5 h-5" />
                    </button>
                  </div>

                  {/* Filter Tabs */}
                  <div className="shrink-0 px-4 pt-3 pb-2 bg-slate-900/50 border-b border-slate-800/80 flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setOverviewTab('occupied')}
                      className={`flex-1 py-2 rounded-xl text-xs font-bold transition cursor-pointer ${
                        overviewTab === 'occupied'
                          ? 'bg-rose-500 text-white shadow-sm'
                          : 'bg-slate-900 border border-slate-700 text-slate-300'
                      }`}
                    >
                      Occupied ({occupiedTables.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setOverviewTab('all')}
                      className={`flex-1 py-2 rounded-xl text-xs font-bold transition cursor-pointer ${
                        overviewTab === 'all'
                          ? 'bg-cyan-400 text-slate-950 shadow-sm'
                          : 'bg-slate-900 border border-slate-700 text-slate-300'
                      }`}
                    >
                      All Tables ({sortedTables.length})
                    </button>
                  </div>

                  {/* Body */}
                  <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain touch-pan-y p-4 space-y-2.5">
              {overviewTab === 'occupied' ? (
                occupiedTables.length === 0 ? (
                  <div className="py-10 text-center space-y-3">
                    <div className="w-12 h-12 rounded-2xl bg-emerald-500/15 border border-emerald-400/35 text-emerald-300 flex items-center justify-center mx-auto">
                      <UtensilsCrossed className="w-6 h-6" />
                    </div>
                    <div className="text-sm font-bold text-white">All Tables Are Currently Free</div>
                    <p className="text-xs text-slate-400">
                      No guests are seated right now. Switch to All Tables or tap any table on Dashboard to start an order.
                    </p>
                    <button
                      type="button"
                      onClick={() => setOverviewTab('all')}
                      className="px-4 py-2 rounded-xl bg-emerald-400 text-slate-950 font-bold text-xs cursor-pointer"
                    >
                      View All {sortedTables.length} Tables
                    </button>
                  </div>
                ) : (
                  occupiedTables.map((tb) => {
                    const ord = activeOrderMap.get(tb.id);
                    const guests = tb.guestCount || ord?.guestCount || 1;
                    const startedMs = ord ? toSafeDate(ord.createdAt)?.getTime() : null;
                    const mins = startedMs ? Math.max(0, Math.floor((Date.now() - startedMs) / 60_000)) : 0;
                    return (
                      <div
                        key={tb.id}
                        onClick={() => openTableModal(tb)}
                        className="rounded-2xl p-3.5 bg-rose-950/45 border border-rose-500/55 hover:border-rose-400 transition cursor-pointer space-y-2.5"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <div className="w-10 h-10 rounded-xl bg-rose-500/25 border border-rose-400/50 text-white font-mono font-extrabold text-sm flex items-center justify-center shrink-0">
                              T{tb.number}
                            </div>
                            <div className="min-w-0">
                              <div className="font-bold text-white text-sm flex items-center gap-2">
                                <span>Table {tb.number}</span>
                                <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-900/90 text-slate-300 font-semibold">
                                  {tb.floorName || 'Hall'}
                                </span>
                              </div>
                              <div className="text-[11px] text-rose-200 flex items-center gap-2.5 mt-0.5 tabular-nums">
                                <span className="inline-flex items-center gap-1">
                                  <Users className="w-3 h-3" />
                                  {guests} Guests
                                </span>
                                {ord && (
                                  <span className="inline-flex items-center gap-1 text-slate-300">
                                    <Clock className="w-3 h-3" />
                                    {mins}m · {ord.items.length} items
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>
                          <div className="text-right shrink-0">
                            <div className="text-[10px] uppercase tracking-wider text-slate-400 font-bold">
                              Total Bill
                            </div>
                            <div className="font-mono font-extrabold text-base text-cyan-300 tabular-nums">
                              {formatPkr(ord?.totalPkr || 0)}
                            </div>
                          </div>
                        </div>

                        <div
                          className="flex items-center gap-1.5 pt-2 border-t border-rose-500/25"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            onClick={() => openTableModal(tb)}
                            className="flex-1 py-2 px-2.5 rounded-xl bg-cyan-400/15 border border-cyan-400/40 text-cyan-200 font-bold text-[11px] cursor-pointer"
                          >
                            Edit Items &amp; Bill
                          </button>
                          {ord && (
                            <button
                              type="button"
                              onClick={() => void printOrderReceipts(ord, 'customer')}
                              className="py-2 px-3 rounded-xl bg-slate-900 border border-slate-700 text-white font-semibold text-[11px] flex items-center gap-1 cursor-pointer"
                            >
                              <Printer className="w-3.5 h-3.5 text-emerald-300" />
                              <span>Print Bill</span>
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })
                )
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                  {sortedTables.map((tb) => {
                    const ord = activeOrderMap.get(tb.id);
                    const isOcc = tb.status === 'occupied' || Boolean(ord);
                    return (
                      <button
                        key={tb.id}
                        type="button"
                        onClick={() => openTableModal(tb)}
                        className={`p-3 rounded-2xl border text-left transition cursor-pointer ${
                          isOcc
                            ? 'bg-rose-950/55 border-rose-500/70 hover:border-rose-400'
                            : 'bg-emerald-950/45 border-emerald-500/60 hover:border-emerald-400'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="font-bold text-white text-sm">Table {tb.number}</span>
                          <span
                            className={`text-[10px] px-1.5 py-0.5 rounded font-bold uppercase ${
                              isOcc ? 'bg-rose-500 text-white' : 'bg-emerald-500 text-slate-950'
                            }`}
                          >
                            {isOcc ? 'Occupied' : 'Free'}
                          </span>
                        </div>
                        <div className="text-[11px] mt-1.5 tabular-nums">
                          {isOcc ? (
                            <span className="font-mono font-bold text-cyan-300">
                              {tb.guestCount || ord?.guestCount || 1}g · {formatPkr(ord?.totalPkr || 0)}
                            </span>
                          ) : (
                            <span className="text-emerald-200/90">
                              {tb.floorName || 'Hall'} · Tap to Order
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
        </div>
      )}

      {/* FREE TABLE: 2-Step Modal (Step 1: Select Items -> Step 2: Select Guests -> Direct Kitchen Parchi Print) */}
      {selectedTable && !activeOrder && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/80 backdrop-blur-xs overscroll-contain"
          onClick={closeAllModals}
        >
          <div
            className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-700 rounded-xl max-w-2xl w-full max-h-[88dvh] flex flex-col shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="shrink-0 p-4 sm:p-5 border-b border-slate-800 flex items-center justify-between bg-slate-900/95 gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 rounded-2xl bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 flex items-center justify-center font-bold text-sm font-mono shrink-0">
                  T{selectedTable.number}
                </div>
                <div className="min-w-0">
                  <h3 className="font-bold text-white text-sm sm:text-base leading-snug">
                    {orderStep === 'items'
                      ? `Table ${selectedTable.number} · Select Dishes`
                      : `Table ${selectedTable.number} · Guests (کتنے بندے)`}
                  </h3>
                  <p className="text-[11px] text-slate-400 leading-snug">
                    {orderStep === 'items'
                      ? 'Tap dishes below, then choose guests'
                      : 'Choose seated guests to preview Kitchen Parchi'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={closeAllModals}
                className="w-9 h-9 rounded-2xl bg-slate-800 border border-slate-700 text-slate-300 hover:text-white flex items-center justify-center cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {orderStep === 'items' ? (
              <>
                <div className="p-3 sm:p-4 border-b border-slate-800 bg-slate-900/50 space-y-2.5">
                  <div className="relative">
                    <Search className="w-4 h-4 text-slate-400 absolute start-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={quickSearch}
                      onChange={(e) => setQuickSearch(e.target.value)}
                      placeholder="Tap to search Karahi, BBQ, Biryani..."
                      className="w-full h-10 bg-slate-950 border border-slate-700 rounded-xl ps-10 pe-3 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-cyan-400"
                    />
                  </div>
                  <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                    <button
                      type="button"
                      onClick={() => setDeptFilter('all')}
                      className={`px-3 py-1.5 rounded-xl text-[11px] font-bold whitespace-nowrap cursor-pointer ${
                        deptFilter === 'all'
                          ? 'bg-cyan-400 text-slate-950'
                          : 'bg-slate-900 border border-slate-700 text-slate-300'
                      }`}
                    >
                      All Items
                    </button>
                    {FOOD_DEPARTMENTS.map((dept) => (
                      <button
                        key={dept}
                        type="button"
                        onClick={() => setDeptFilter(dept)}
                        className={`px-3 py-1.5 rounded-xl text-[11px] font-bold whitespace-nowrap cursor-pointer ${
                          deptFilter === dept
                            ? 'bg-cyan-400 text-slate-950'
                            : 'bg-slate-900 border border-slate-700 text-slate-300'
                        }`}
                      >
                        {dept}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain touch-pan-y p-3 sm:p-4 space-y-4">
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                    {filteredMenu.slice(0, 60).map((item) => {
                      const hasVariants = Boolean(item.variants && item.variants.length > 0);
                      const imgSrc = resolveDishDisplayImage(item);
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => handleTapMenuDish(item, 'new')}
                          className="rounded-2xl bg-slate-900/90 border border-slate-800 hover:border-cyan-400/60 overflow-hidden text-left flex flex-col justify-between transition cursor-pointer"
                        >
                          <div className="relative aspect-[4/3] w-full bg-slate-950 overflow-hidden">
                            <img
                              src={imgSrc}
                              alt={item.name}
                              loading="lazy"
                              referrerPolicy="no-referrer"
                              onError={(e) => {
                                e.currentTarget.src = resolveDishFallbackImage(item);
                              }}
                              className="w-full h-full object-cover"
                            />
                            <span className="absolute bottom-1.5 end-1.5 w-7 h-7 rounded-lg bg-cyan-400 text-slate-950 font-bold flex items-center justify-center shadow">
                              <Plus className="w-4 h-4" />
                            </span>
                          </div>
                          <div className="p-2.5 space-y-0.5">
                            <div className="text-xs font-bold text-white line-clamp-2 leading-snug">
                              {item.name}
                            </div>
                            <div className="text-[11px] font-mono font-bold text-cyan-300 tabular-nums">
                              {hasVariants
                                ? `From ${formatPkr(getItemStartingPricePkr(item))} · ${item.variants!.length}`
                                : formatPkr(item.pricePkr)}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  {draftItems.length > 0 && (
                    <div className="rounded-2xl bg-slate-900/90 border border-cyan-500/30 p-3 space-y-2">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-bold text-cyan-200">
                          Selected Items ({draftItems.reduce((s, i) => s + i.quantity, 0)})
                        </span>
                        <button
                          type="button"
                          onClick={() => setDraftItems([])}
                          className="text-rose-300 hover:text-rose-200 flex items-center gap-1 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Clear</span>
                        </button>
                      </div>
                      <div className="divide-y divide-slate-800/80 max-h-40 overflow-y-auto">
                        {draftItems.map((li) => (
                          <div
                            key={li.lineId}
                            className="py-1.5 flex items-center justify-between gap-2 text-xs"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="font-semibold text-white truncate">{li.name}</div>
                              <div className="text-[11px] text-slate-400 font-mono">
                                {formatPkr(li.unitPricePkr)} × {li.quantity} ={' '}
                                <strong className="text-cyan-300">{formatPkr(li.lineTotalPkr)}</strong>
                              </div>
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                onClick={() => adjustDraftQty(li.lineId, -1, 'new')}
                                className="w-7 h-7 rounded-lg bg-slate-800 text-white flex items-center justify-center cursor-pointer"
                              >
                                <Minus className="w-3.5 h-3.5" />
                              </button>
                              <span className="w-6 text-center font-mono font-bold text-white">
                                {li.quantity}
                              </span>
                              <button
                                type="button"
                                onClick={() => adjustDraftQty(li.lineId, 1, 'new')}
                                className="w-7 h-7 rounded-lg bg-slate-800 text-white flex items-center justify-center cursor-pointer"
                              >
                                <Plus className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                <div className="p-4 border-t border-slate-800 bg-slate-900/90 flex items-center justify-between gap-3">
                  <div>
                    <div className="text-[11px] text-slate-400">Draft Order Total</div>
                    <div className="text-base font-extrabold font-mono text-cyan-300 tabular-nums">
                      {formatPkr(draftTotalPkr)}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={draftItems.length === 0}
                    onClick={() => setOrderStep('guests')}
                    className="h-11 px-5 rounded-2xl bg-cyan-400 hover:bg-cyan-300 text-slate-950 font-extrabold text-xs flex items-center gap-2 cursor-pointer disabled:opacity-40"
                  >
                    <span>Next: Guests (کتنے بندے)</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              </>
            ) : (
              <>
                <div className="p-5 sm:p-6 space-y-5 text-xs flex-1 min-h-0 overflow-y-auto overscroll-contain touch-pan-y">
                  <div className="p-3.5 rounded-2xl bg-slate-900/80 border border-slate-800 flex items-center justify-between">
                    <div>
                      <div className="text-slate-400">Selected Dishes Ready</div>
                      <div className="text-sm font-bold text-white mt-0.5">
                        {draftItems.reduce((s, i) => s + i.quantity, 0)} items · Table {selectedTable.number}
                      </div>
                    </div>
                    <div className="font-mono font-extrabold text-base text-cyan-300 tabular-nums">
                      {formatPkr(draftTotalPkr)}
                    </div>
                  </div>

                  <div className="space-y-3">
                    <label className="text-sm font-bold text-white flex items-center gap-2">
                      <Users className="w-4 h-4 text-emerald-400" />
                      <span>Select Guests at Table (کتنے بندے بیٹھے ہیں)</span>
                    </label>
                    <div className="grid grid-cols-4 gap-2">
                      {[1, 2, 3, 4, 5, 6, 8, 10].map((num) => (
                        <button
                          key={num}
                          type="button"
                          onClick={() => setDraftGuests(num)}
                          className={`py-3 rounded-2xl font-mono font-extrabold text-sm border transition cursor-pointer ${
                            draftGuests === num
                              ? 'bg-emerald-400 text-slate-950 border-emerald-300 shadow-md'
                              : 'bg-slate-900 border-slate-700 text-slate-200 hover:border-emerald-400/50'
                          }`}
                        >
                          {num}
                        </button>
                      ))}
                    </div>

                    <div className="flex items-center justify-between p-3 rounded-2xl bg-slate-900/80 border border-slate-800">
                      <span className="text-slate-300 font-semibold">Custom Guest Count:</span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setDraftGuests((g) => Math.max(1, g - 1))}
                          className="w-9 h-9 rounded-xl bg-slate-800 text-white font-bold flex items-center justify-center cursor-pointer"
                        >
                          <Minus className="w-4 h-4" />
                        </button>
                        <span className="w-10 text-center font-mono font-extrabold text-lg text-white">
                          {draftGuests}
                        </span>
                        <button
                          type="button"
                          onClick={() => setDraftGuests((g) => Math.min(40, g + 1))}
                          className="w-9 h-9 rounded-xl bg-slate-800 text-white font-bold flex items-center justify-center cursor-pointer"
                        >
                          <Plus className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  </div>
                </div>

                <div className="p-4 border-t border-slate-800 bg-slate-900/90 flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setOrderStep('items')}
                    className="h-11 px-4 rounded-2xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold text-xs flex items-center gap-1.5 cursor-pointer"
                  >
                    <ArrowLeft className="w-4 h-4" />
                    <span>Items</span>
                  </button>
                  <button
                    type="button"
                    disabled={submittingOrder}
                    onClick={handleConfirmNewTableOrder}
                    className="flex-1 h-11 px-4 rounded-2xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-extrabold text-xs flex items-center justify-center gap-2 cursor-pointer shadow-lg disabled:opacity-50"
                  >
                    <ChefHat className="w-4 h-4" />
                    <Printer className="w-4 h-4" />
                    <span>
                      {submittingOrder
                        ? 'Printing Kitchen Parchi...'
                        : `Confirm (${draftGuests} Guests) & Print Kitchen`}
                    </span>
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* OCCUPIED TABLE: Full Live Bill, Add/Remove Items, Shift Table, Print Total Bill & Settle */}
      {selectedTable && activeOrder && !addOnModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/80 backdrop-blur-xs overscroll-contain"
          onClick={closeAllModals}
        >
          <div
            className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-700 rounded-xl max-w-lg w-full max-h-[88dvh] flex flex-col shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="shrink-0 p-4 sm:p-5 border-b border-slate-800 flex items-center justify-between bg-slate-900/95 gap-2">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 rounded-2xl bg-rose-500/20 text-rose-300 border border-rose-500/40 flex items-center justify-center font-bold text-base font-mono shrink-0">
                  T{selectedTable.number}
                </div>
                <div className="min-w-0">
                  <h3 className="font-bold text-white text-base flex items-center gap-2">
                    <span>Table {selectedTable.number}</span>
                    <span className="text-[10px] px-2 py-0.5 rounded-full font-bold uppercase bg-rose-500/25 text-rose-300 border border-rose-500/40">
                      {activeOrder.status.toUpperCase()}
                    </span>
                  </h3>
                  <div className="text-xs text-slate-400 truncate">
                    {selectedTable.floorName || 'Hall'} · {activeOrder.orderNumber} ·{' '}
                    {formatKarachiTime(activeOrder.createdAt)}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={closeAllModals}
                className="w-9 h-9 rounded-2xl bg-slate-800 border border-slate-700 text-slate-300 hover:text-white flex items-center justify-center cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain touch-pan-y p-4 sm:p-5 space-y-4 text-xs">
              {/* Prominent Total Bill Banner + Paid vs Remaining + Per-Guest Split */}
              <div className="p-4 rounded-2xl bg-gradient-to-r from-cyan-500/15 to-emerald-500/15 border border-cyan-400/35 space-y-2.5">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <div className="text-[11px] uppercase tracking-wider text-cyan-200 font-bold">
                      Total Current Bill · {activeOrder.paymentMethod} ({activeOrder.paymentStatus})
                    </div>
                    <div className="font-mono font-extrabold text-2xl text-emerald-300 tabular-nums mt-0.5">
                      {formatPkr(activeOrder.totalPkr)}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="text-[11px] text-slate-400">Split / Guest ({activeGuests})</div>
                    <div className="font-mono font-bold text-sm text-white tabular-nums">
                      {formatPkr(Math.ceil(activeOrder.totalPkr / Math.max(1, activeGuests)))}
                    </div>
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-2 pt-2 border-t border-cyan-400/20 text-[11px]">
                  <div>
                    <span className="text-slate-400">Paid:</span>{' '}
                    <strong className="font-mono text-emerald-300 tabular-nums">
                      {formatPkr(activeOrder.paidPkr || 0)}
                    </strong>
                  </div>
                  <div>
                    <span className="text-slate-400">Remaining:</span>{' '}
                    <strong className="font-mono text-amber-300 tabular-nums">
                      {formatPkr(Math.max(0, activeOrder.totalPkr - (activeOrder.paidPkr || 0)))}
                    </strong>
                  </div>
                  <div className="text-right text-slate-400">
                    Updated {formatKarachiTime(activeOrder.updatedAt || activeOrder.createdAt)}
                  </div>
                </div>
              </div>

              {/* Guests + Shift Table Row */}
              <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-2xl bg-slate-900/80 border border-slate-800">
                <div className="flex items-center gap-2 text-slate-300">
                  <Users className="w-4 h-4 text-cyan-400" />
                  <span className="font-semibold">Guests:</span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleUpdateGuests(selectedTable, activeGuests - 1)}
                      className="w-7 h-7 rounded-lg bg-slate-800 text-white font-bold flex items-center justify-center cursor-pointer"
                    >
                      -
                    </button>
                    <span className="font-bold font-mono text-sm text-white px-1.5 tabular-nums">
                      {activeGuests}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleUpdateGuests(selectedTable, activeGuests + 1)}
                      className="w-7 h-7 rounded-lg bg-slate-800 text-white font-bold flex items-center justify-center cursor-pointer"
                    >
                      +
                    </button>
                  </div>
                </div>

                {freeTables.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowTransferPicker((v) => !v)}
                    className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-cyan-200 font-semibold flex items-center gap-1.5 cursor-pointer"
                  >
                    <ArrowLeftRight className="w-3.5 h-3.5" />
                    <span>Shift Table</span>
                  </button>
                )}
              </div>

              {/* Transfer Table Picker */}
              {showTransferPicker && freeTables.length > 0 && (
                <div className="p-3 rounded-2xl bg-slate-900 border border-cyan-400/35 space-y-2">
                  <div className="text-[11px] font-bold text-cyan-200">
                    Move Table {selectedTable.number} order to Free Table:
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {freeTables.map((ft) => (
                      <button
                        key={ft.id}
                        type="button"
                        onClick={() => void handleTransferTable(ft)}
                        className="px-3 py-1.5 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/30 border border-emerald-400/40 text-emerald-200 font-bold cursor-pointer"
                      >
                        Table {ft.number}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Editable Ordered Items List (+ / - / Remove) */}
              <div className="space-y-2">
                <div className="text-[11px] font-bold text-slate-400 uppercase tracking-wider flex items-center justify-between">
                  <span>Ordered Dishes ({activeOrder.items.length}) — Tap +/- or Trash</span>
                  <button
                    type="button"
                    onClick={() => setAddOnModalOpen(true)}
                    className="text-cyan-400 hover:text-cyan-300 font-bold flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add Dishes</span>
                  </button>
                </div>

                <div className="divide-y divide-slate-800/80 bg-slate-900/80 rounded-2xl border border-slate-800 overflow-hidden">
                  {activeOrder.items.length === 0 ? (
                    <div className="p-4 text-center text-slate-400">
                      No items remaining. Add new dishes or settle/free this table.
                    </div>
                  ) : (
                    activeOrder.items.map((line, idx) => (
                      <div
                        key={line.lineId || idx}
                        className="p-2.5 flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="font-semibold text-white flex items-center gap-1.5 flex-wrap">
                            <span className="truncate">{line.name}</span>
                            {line.isAddOn && (
                              <span className="px-1.5 py-0.5 rounded bg-amber-500/20 border border-amber-400/40 text-amber-200 text-[9px] font-bold shrink-0">
                                + ADDED
                                {line.source === 'customer_qr'
                                  ? ' · QR'
                                  : line.source === 'waiter_app'
                                    ? ' · Waiter'
                                    : ''}
                                {line.addedAt ? ` · ${formatKarachiTime(line.addedAt)}` : ''}
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-400 font-mono tabular-nums">
                            {formatPkr(line.unitPricePkr)} × {line.quantity} ={' '}
                            <strong className="text-cyan-300">{formatPkr(line.lineTotalPkr)}</strong>
                          </div>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => void handleMutateActiveOrderItem(idx, -1)}
                            title="Decrease quantity"
                            className="w-7 h-7 rounded-lg bg-slate-800 hover:bg-slate-700 text-white flex items-center justify-center cursor-pointer"
                          >
                            <Minus className="w-3.5 h-3.5" />
                          </button>
                          <span className="w-6 text-center font-mono font-bold text-white tabular-nums">
                            {line.quantity}
                          </span>
                          <button
                            type="button"
                            onClick={() => void handleMutateActiveOrderItem(idx, 1)}
                            title="Increase quantity"
                            className="w-7 h-7 rounded-lg bg-slate-800 hover:bg-slate-700 text-white flex items-center justify-center cursor-pointer"
                          >
                            <Plus className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleMutateActiveOrderItem(idx, 'remove')}
                            title="Remove item from table"
                            className="w-7 h-7 rounded-lg bg-rose-500/20 hover:bg-rose-500/35 border border-rose-500/40 text-rose-300 flex items-center justify-center cursor-pointer ms-0.5"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>

            {/* Footer Actions */}
            <div className="p-4 border-t border-slate-800 bg-slate-900/90 space-y-2">
              {activeOrder.lastAddOnItems && activeOrder.lastAddOnItems.length > 0 && (
                <button
                  type="button"
                  onClick={() => void printOrderReceipts(activeOrder, 'kitchen_addon')}
                  className="w-full h-9 px-3 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-extrabold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <ChefHat className="w-4 h-4" />
                  <span>Print Added Items Ticket Only ({activeOrder.lastAddOnItems.length} item(s))</span>
                </button>
              )}
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => void printOrderReceipts(activeOrder, 'customer')}
                  className="h-10 px-3 rounded-xl bg-cyan-400 hover:bg-cyan-300 text-slate-950 font-extrabold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Printer className="w-4 h-4" />
                  <span>Print Total Bill</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const remaining = Math.max(0, activeOrder.totalPkr - (activeOrder.paidPkr || 0));
                    setSettleAmount(String(remaining));
                    setSettleTid(activeOrder.transactionId || '');
                    setConfirmUnpaidClose(false);
                    setSettleModal(true);
                  }}
                  className="h-10 px-3 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-extrabold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Check className="w-4 h-4" />
                  <span>Settle &amp; Free</span>
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setAddOnModalOpen(true)}
                  className="h-9 px-3 rounded-xl bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-400/40 text-cyan-200 font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Dishes &amp; KOT</span>
                </button>
                <button
                  type="button"
                  onClick={() => void printOrderReceipts(activeOrder, 'kitchen')}
                  className="h-9 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 font-semibold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <ChefHat className="w-3.5 h-3.5" />
                  <span>Print Kitchen</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ADD-ON ITEMS MODAL FOR OCCUPIED TABLE */}
      {selectedTable && activeOrder && addOnModalOpen && (
        <div
          className="fixed inset-0 z-55 flex items-center justify-center p-3 sm:p-4 bg-black/85 backdrop-blur-xs overscroll-contain"
          onClick={() => setAddOnModalOpen(false)}
        >
          <div
            className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-700 rounded-xl max-w-2xl w-full max-h-[86dvh] flex flex-col shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="shrink-0 p-4 border-b border-slate-800 flex items-center justify-between bg-slate-900/95">
              <div>
                <h3 className="font-bold text-white text-base">
                  Add Items to Table {selectedTable.number}
                </h3>
                <p className="text-xs text-slate-400">
                  Select extra dishes — updates Total Bill &amp; prints Kitchen KOT instantly
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAddOnModalOpen(false)}
                className="w-8 h-8 rounded-xl bg-slate-800 text-slate-300 hover:text-white flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="shrink-0 p-3 border-b border-slate-800 bg-slate-900/50 space-y-2">
              <input
                type="text"
                value={quickSearch}
                onChange={(e) => setQuickSearch(e.target.value)}
                placeholder="Tap to search Karahi, Roti, Biryani..."
                className="w-full h-10 bg-slate-950 border border-slate-700 rounded-xl px-3 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-cyan-400"
              />
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain touch-pan-y p-3 space-y-3">
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {filteredMenu.slice(0, 50).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleTapMenuDish(item, 'addon')}
                    className="p-2.5 rounded-xl bg-slate-900/90 hover:bg-slate-800 border border-slate-800 flex items-center justify-between gap-2 text-left transition cursor-pointer"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-white text-xs truncate">{item.name}</div>
                      <div className="text-[10px] text-cyan-300 font-mono">
                        {item.variants?.length
                          ? `From ${formatPkr(getItemStartingPricePkr(item))}`
                          : formatPkr(item.pricePkr)}
                      </div>
                    </div>
                    <Plus className="w-4 h-4 text-cyan-400 shrink-0" />
                  </button>
                ))}
              </div>

              {addOnDraftItems.length > 0 && (
                <div className="rounded-2xl bg-slate-900 border border-cyan-500/30 p-3 space-y-1.5">
                  <div className="text-xs font-bold text-cyan-200">
                    New Items to Append ({addOnDraftItems.reduce((s, i) => s + i.quantity, 0)})
                  </div>
                  {addOnDraftItems.map((li) => (
                    <div key={li.lineId} className="flex items-center justify-between text-xs py-1">
                      <span className="text-white truncate">{li.name}</span>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => adjustDraftQty(li.lineId, -1, 'addon')}
                          className="w-6 h-6 rounded bg-slate-800 text-white cursor-pointer"
                        >
                          -
                        </button>
                        <span className="font-mono font-bold text-white">{li.quantity}</span>
                        <button
                          type="button"
                          onClick={() => adjustDraftQty(li.lineId, 1, 'addon')}
                          className="w-6 h-6 rounded bg-slate-800 text-white cursor-pointer"
                        >
                          +
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="p-4 border-t border-slate-800 bg-slate-900/90 flex items-center justify-between gap-2">
              <div className="font-mono font-bold text-cyan-300 text-sm">
                +{formatPkr(addOnTotalPkr)}
              </div>
              <button
                type="button"
                disabled={addOnDraftItems.length === 0 || submittingOrder}
                onClick={handleConfirmAddOnItems}
                className="h-10 px-5 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-extrabold text-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
              >
                <Printer className="w-4 h-4" />
                <span>Add &amp; Print Kitchen KOT</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* VARIANT / SIZE PICKER MODAL */}
      {variantModal && (
        <div
          className="fixed inset-0 z-60 flex items-center justify-center p-4 bg-black/85 backdrop-blur-sm"
          onClick={() => setVariantModal(null)}
        >
          <div
            className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-700 rounded-xl max-w-md w-full p-5 space-y-3 max-h-[80vh] flex flex-col shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h4 className="font-bold text-white text-sm">{variantModal.item.name}</h4>
                <p className="text-xs text-cyan-300">Select Size / Variant</p>
              </div>
              <button
                type="button"
                onClick={() => setVariantModal(null)}
                className="w-8 h-8 rounded-xl bg-slate-800 text-slate-300 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-2 overflow-y-auto pr-1">
              {getSelectableDishOptions(variantModal.item).map((opt) => (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => {
                    appendDishToDraft(variantModal.item, opt.variant, variantModal.target);
                    setVariantModal(null);
                  }}
                  className="w-full px-4 py-3 rounded-2xl bg-slate-900 hover:bg-cyan-400/15 border border-slate-700 hover:border-cyan-400 flex items-center justify-between text-xs cursor-pointer"
                >
                  <span className="font-bold text-white">{opt.label}</span>
                  <span className="font-mono font-extrabold text-cyan-300 tabular-nums">
                    {formatPkr(opt.pricePkr)}
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* SETTLE BILL MODAL */}
      {settleModal && selectedTable && activeOrder && (() => {
        const prevPaid = Math.max(0, Math.round(activeOrder.paidPkr || 0));
        const billTotal = Math.max(0, Math.round(activeOrder.totalPkr || 0));
        const remainingBefore = Math.max(0, billTotal - prevPaid);
        const receivedNow = Math.max(0, Math.round(Number(settleAmount) || 0));
        const remainingAfter = Math.max(0, remainingBefore - receivedNow);

        return (
          <div
            className="fixed inset-0 z-60 flex items-center justify-center p-4 bg-black/85 backdrop-blur-sm"
            onClick={() => setSettleModal(false)}
          >
            <div
              className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-700 rounded-xl max-w-sm w-full p-5 space-y-4 shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between border-b border-slate-800 pb-3">
                <div>
                  <h3 className="font-bold text-white text-base">Settle Table {selectedTable.number}</h3>
                  <div className="text-[11px] text-slate-400">
                    {activeOrder.orderNumber} · {activeGuests} Guests
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setSettleModal(false)}
                  className="w-8 h-8 rounded-xl bg-slate-800 text-slate-300 hover:text-white flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="space-y-3 text-xs">
                <div className="p-3 rounded-2xl bg-slate-900 border border-slate-800 space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="text-slate-400">Total Bill:</span>
                    <span className="font-mono font-bold text-white tabular-nums">{formatPkr(billTotal)}</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-400">Already Paid:</span>
                    <span className="font-mono font-bold text-emerald-300 tabular-nums">{formatPkr(prevPaid)}</span>
                  </div>
                  <div className="flex items-center justify-between border-t border-slate-800 pt-1">
                    <span className="text-amber-300 font-semibold">Remaining Balance:</span>
                    <span className="font-mono font-extrabold text-base text-emerald-400 tabular-nums">
                      {formatPkr(remainingBefore)}
                    </span>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="text-slate-400 font-semibold">Payment Method</label>
                  <div className="grid grid-cols-3 gap-1.5">
                    {['Cash', 'EasyPaisa', 'JazzCash'].map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setSettleMethod(m)}
                        className={`py-2 rounded-xl text-xs font-bold border cursor-pointer ${
                          settleMethod === m
                            ? 'bg-emerald-400 text-slate-950 border-emerald-300'
                            : 'bg-slate-900 border-slate-700 text-slate-300'
                        }`}
                      >
                        {m}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="text-slate-400 font-semibold">Amount Received Now (PKR)</label>
                  <input
                    type="number"
                    min={0}
                    value={settleAmount}
                    onChange={(e) => setSettleAmount(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl bg-slate-950 border border-slate-700 text-white font-mono text-sm font-bold"
                  />
                </div>

                {(settleMethod === 'EasyPaisa' || settleMethod === 'JazzCash') && (
                  <div className="space-y-1.5">
                    <label className="text-slate-400 font-semibold">Transaction ID / TID (optional)</label>
                    <input
                      type="text"
                      value={settleTid}
                      onChange={(e) => setSettleTid(e.target.value)}
                      placeholder="Enter TID..."
                      className="w-full h-9 px-3 rounded-xl bg-slate-950 border border-slate-700 text-white font-mono text-xs"
                    />
                  </div>
                )}

                {remainingAfter > 0 && (
                  <label className="flex items-start gap-2 p-2.5 rounded-xl bg-rose-500/15 border border-rose-400/40 text-rose-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={confirmUnpaidClose}
                      onChange={(e) => setConfirmUnpaidClose(e.target.checked)}
                      className="mt-0.5 accent-rose-500"
                    />
                    <span className="text-[11px] leading-snug">
                      <strong>Unpaid Balance ({formatPkr(remainingAfter)})</strong> — I confirm closing &amp; freeing Table {selectedTable.number} with an unpaid balance.
                    </span>
                  </label>
                )}
              </div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={settlingBill || (remainingAfter > 0 && !confirmUnpaidClose)}
                  onClick={() => void handleSettleBill(false)}
                  className="h-11 rounded-2xl bg-slate-800 hover:bg-slate-700 text-white font-bold text-xs cursor-pointer disabled:opacity-45"
                >
                  {settlingBill ? 'Saving...' : 'Settle Only'}
                </button>
                <button
                  type="button"
                  disabled={settlingBill || (remainingAfter > 0 && !confirmUnpaidClose)}
                  onClick={() => void handleSettleBill(true)}
                  className="h-11 rounded-2xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-extrabold text-xs flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-45"
                >
                  <Printer className="w-4 h-4" />
                  <span>Settle &amp; Print</span>
                </button>
              </div>
            </div>
          </div>
        );
      })()}
          </div>,
          document.body,
        )}
    </>
  );
};
