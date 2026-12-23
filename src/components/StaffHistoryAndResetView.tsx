import React, {useMemo, useState} from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Edit3,
  Receipt,
  RotateCcw,
  ShieldAlert,
  Trash2,
  Truck,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import {useAdminData} from '../context/AdminDataContext';
import {formatKarachiTime, formatPkr} from '../lib/format';
import {
  buildUnifiedHistoryBuckets,
  filterNonOwnerAccountIds,
  LOCKED_OWNER_EMAIL,
} from '../lib/adminResetHelpers';
import {
  deleteAllDeliveriesAndCashInFirestore,
  deleteAllExpensesInFirestore,
  deleteAllNonOwnerAccountsInFirestore,
  deleteAllOrdersAndHistoryInFirestore,
  deleteAllRidersInFirestore,
  deleteOrdersByIds,
  freshStartZeroEverythingInFirestore,
} from '../lib/adminResetActions';
import type {
  CashHandoverStatus,
  OrderRecord,
  OrderStatus,
  RiderAssignment,
  RiderAssignmentStatus,
  RiderRecord,
  WaiterRecord,
} from '../types';

type HistoryTab = 'riders' | 'counter' | 'waiters' | 'reset';

interface StaffHistoryAndResetViewProps {
  initialTab?: HistoryTab;
}

type ConfirmActionKind =
  | 'riders'
  | 'deliveries_cash'
  | 'expenses'
  | 'non_owner_accounts'
  | 'orders'
  | 'counter_orders'
  | 'fresh_start';

export const StaffHistoryAndResetView: React.FC<StaffHistoryAndResetViewProps> = ({
  initialTab = 'riders',
}) => {
  const {
    isOwner,
    orders,
    riders,
    waiters,
    riderAssignments,
    expenses,
    authorizedEmails,
    safeUpdateDoc,
    safeDeleteDoc,
    deleteRiderProfile,
    refreshOrdersNow,
    pushToast,
  } = useAdminData();

  const [activeTab, setActiveTab] = useState<HistoryTab>(initialTab);
  const [expandedRiderId, setExpandedRiderId] = useState<string | null>(null);

  // Edit modals
  const [editingAssignment, setEditingAssignment] = useState<RiderAssignment | null>(null);
  const [assignStatus, setAssignStatus] = useState<RiderAssignmentStatus>('delivered');
  const [assignCod, setAssignCod] = useState('');
  const [assignHandover, setAssignHandover] = useState<CashHandoverStatus>('with_rider');
  const [assignNote, setAssignNote] = useState('');

  const [editingOrder, setEditingOrder] = useState<OrderRecord | null>(null);
  const [orderStatus, setOrderStatus] = useState<OrderStatus>('completed');
  const [orderPayStatus, setOrderPayStatus] = useState<'unpaid' | 'partial' | 'paid' | 'refunded'>('paid');
  const [orderPayMethod, setOrderPayMethod] = useState('Cash');
  const [orderCustomerName, setOrderCustomerName] = useState('');
  const [orderCustomerPhone, setOrderCustomerPhone] = useState('');
  const [orderNote, setOrderNote] = useState('');

  const [editingRider, setEditingRider] = useState<RiderRecord | null>(null);
  const [riderName, setRiderName] = useState('');
  const [riderPhone, setRiderPhone] = useState('');
  const [riderPlate, setRiderPlate] = useState('');

  const [editingWaiter, setEditingWaiter] = useState<WaiterRecord | null>(null);
  const [waiterName, setWaiterName] = useState('');
  const [waiterPhone, setWaiterPhone] = useState('');

  // Confirm reset modal
  const [confirmKind, setConfirmKind] = useState<ConfirmActionKind | null>(null);
  const [confirmText, setConfirmText] = useState('');
  const [confirmChecked, setConfirmChecked] = useState(false);
  const [busyReset, setBusyReset] = useState(false);
  const [savingEdit, setSavingEdit] = useState(false);

  const buckets = useMemo(
    () =>
      buildUnifiedHistoryBuckets({
        orders,
        riders,
        waiters,
        riderAssignments,
      }),
    [orders, riders, waiters, riderAssignments],
  );

  const nonOwnerCount = useMemo(
    () => filterNonOwnerAccountIds(authorizedEmails).length,
    [authorizedEmails],
  );

  const visibleAssignments = useMemo(() => {
    if (!expandedRiderId) return buckets.allAssignments;
    const summary = buckets.riderSummaries.find((s) => s.rider.id === expandedRiderId);
    return summary ? summary.assignments : buckets.allAssignments;
  }, [buckets, expandedRiderId]);

  const openEditAssignment = (a: RiderAssignment) => {
    setEditingAssignment(a);
    setAssignStatus(a.status);
    setAssignCod(String(a.collectedCashPkr ?? a.totalPkr ?? 0));
    setAssignHandover(a.cashHandoverStatus || 'pending_collection');
    setAssignNote(a.failureReason || a.cashHandoverNote || '');
  };

  const handleSaveAssignment = async () => {
    if (!editingAssignment) return;
    setSavingEdit(true);
    try {
      const codNum = Math.max(0, Math.round(Number(assignCod) || 0));
      await safeUpdateDoc('riderAssignments', editingAssignment.id, {
        status: assignStatus,
        collectedCashPkr: codNum,
        cashHandoverStatus: assignHandover,
        failureReason: assignStatus === 'failed' ? assignNote.trim() : editingAssignment.failureReason || '',
        cashHandoverNote: assignNote.trim(),
        updatedAt: new Date().toISOString(),
      });
      pushToast('success', `Updated delivery #${editingAssignment.orderNumber}.`);
      setEditingAssignment(null);
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Failed to update assignment.');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleDeleteAssignment = async (a: RiderAssignment) => {
    try {
      await safeDeleteDoc('riderAssignments', a.id);
      pushToast('success', `Deleted delivery record #${a.orderNumber}.`);
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Failed to delete assignment.');
    }
  };

  const openEditOrder = (ord: OrderRecord) => {
    setEditingOrder(ord);
    setOrderStatus(ord.status);
    setOrderPayStatus(ord.paymentStatus);
    setOrderPayMethod(ord.paymentMethod || 'Cash');
    setOrderCustomerName(ord.customerName || '');
    setOrderCustomerPhone(ord.customerPhone || '');
    setOrderNote(ord.notes || '');
  };

  const handleSaveOrder = async () => {
    if (!editingOrder) return;
    setSavingEdit(true);
    try {
      const docId = editingOrder.firestoreDocId || editingOrder.id;
      await safeUpdateDoc('orders', docId, {
        status: orderStatus,
        paymentStatus: orderPayStatus,
        paymentMethod: orderPayMethod,
        customerName: orderCustomerName.trim(),
        customerPhone: orderCustomerPhone.trim(),
        notes: orderNote.trim(),
        updatedAt: new Date().toISOString(),
      });
      pushToast('success', `Updated order #${editingOrder.orderNumber}.`);
      setEditingOrder(null);
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Failed to update order.');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleDeleteOrder = async (ord: OrderRecord) => {
    try {
      const docId = ord.firestoreDocId || ord.id;
      await safeDeleteDoc('orders', docId);
      await safeDeleteDoc('publicOrderTracking', docId).catch(() => {});
      pushToast('success', `Deleted order #${ord.orderNumber}.`);
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Failed to delete order.');
    }
  };

  const handleSaveRider = async () => {
    if (!editingRider) return;
    setSavingEdit(true);
    try {
      await safeUpdateDoc('riders', editingRider.id, {
        name: riderName.trim() || editingRider.name,
        phone: riderPhone.trim(),
        plateNumber: riderPlate.trim(),
        updatedAt: new Date().toISOString(),
      });
      pushToast('success', `Updated rider ${riderName.trim() || editingRider.name}.`);
      setEditingRider(null);
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Failed to update rider.');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleSaveWaiter = async () => {
    if (!editingWaiter) return;
    setSavingEdit(true);
    try {
      await safeUpdateDoc('waiters', editingWaiter.id, {
        name: waiterName.trim() || editingWaiter.name,
        phone: waiterPhone.trim(),
        updatedAt: new Date().toISOString(),
      });
      pushToast('success', `Updated waiter ${waiterName.trim() || editingWaiter.name}.`);
      setEditingWaiter(null);
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Failed to update waiter.');
    } finally {
      setSavingEdit(false);
    }
  };

  const confirmMeta: Record<ConfirmActionKind, {title: string; detail: string; requireTyped?: boolean}> = {
    riders: {
      title: 'Delete All Riders?',
      detail: `Permanently deletes all ${riders.length} rider profile(s) and device records from Firestore.`,
    },
    deliveries_cash: {
      title: 'Zero Deliveries & Cash Collected?',
      detail: `Permanently deletes all ${riderAssignments.length} delivery assignment(s), SOS alerts, and cash drawer sessions.`,
    },
    expenses: {
      title: 'Zero All Expenses?',
      detail: `Permanently deletes all ${expenses.length} expense record(s) from Firestore.`,
    },
    non_owner_accounts: {
      title: 'Delete All Non-Owner Accounts?',
      detail: `Deletes ${nonOwnerCount} staff Gmail(s), all waiters (${waiters.length}), and all riders (${riders.length}). Protected owner ${LOCKED_OWNER_EMAIL} stays untouched. Anyone who signs back in will require fresh Admin approval.`,
    },
    orders: {
      title: 'Clear All Orders & History?',
      detail: `Permanently deletes all ${orders.length} order(s), tracking records, Khata transactions, and held sales.`,
    },
    counter_orders: {
      title: 'Clear Counter App History?',
      detail: `Permanently deletes ${buckets.counterOrders.length} Counter App order record(s).`,
    },
    fresh_start: {
      title: 'Fresh Start — Zero Everything?',
      detail: `Wipes orders (${orders.length}), deliveries (${riderAssignments.length}), cash sessions, expenses (${expenses.length}), riders (${riders.length}), waiters (${waiters.length}), and non-owner Gmail accounts (${nonOwnerCount}). Menu, tables, restaurant settings, and Super Admin ${LOCKED_OWNER_EMAIL} are strictly preserved.`,
      requireTyped: true,
    },
  };

  const runConfirmedReset = async () => {
    if (!confirmKind || !isOwner) return;
    if (confirmKind === 'fresh_start' && (confirmText.trim().toUpperCase() !== 'RESET' || !confirmChecked)) {
      pushToast('warning', 'Check the confirmation box and type RESET to proceed.');
      return;
    }
    setBusyReset(true);
    try {
      let deletedCount = 0;
      switch (confirmKind) {
        case 'riders':
          deletedCount = (await deleteAllRidersInFirestore()).deletedCount;
          break;
        case 'deliveries_cash':
          deletedCount = (await deleteAllDeliveriesAndCashInFirestore()).deletedCount;
          break;
        case 'expenses':
          deletedCount = (await deleteAllExpensesInFirestore()).deletedCount;
          break;
        case 'non_owner_accounts':
          deletedCount = (await deleteAllNonOwnerAccountsInFirestore()).deletedCount;
          break;
        case 'orders':
          deletedCount = (await deleteAllOrdersAndHistoryInFirestore()).deletedCount;
          break;
        case 'counter_orders':
          deletedCount = await deleteOrdersByIds(
            buckets.counterOrders.map((o) => o.firestoreDocId || o.id),
          );
          break;
        case 'fresh_start':
          deletedCount = (await freshStartZeroEverythingInFirestore()).deletedCount;
          break;
      }
      pushToast('success', `Cleared ${deletedCount} live Firestore record(s). Refreshing view...`);
      setConfirmKind(null);
      setConfirmText('');
      setConfirmChecked(false);
      await refreshOrdersNow().catch(() => {});
      if (confirmKind === 'fresh_start' || confirmKind === 'non_owner_accounts') {
        window.setTimeout(() => window.location.reload(), 900);
      }
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Reset failed — check owner permissions.');
    } finally {
      setBusyReset(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Unified 3+1 Toggle Header */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        {[
          {id: 'riders' as const, label: `Riders (${riders.length})`, icon: <Truck className="w-4 h-4" />},
          {id: 'counter' as const, label: `Counter (${buckets.counterOrders.length})`, icon: <Receipt className="w-4 h-4" />},
          {id: 'waiters' as const, label: `Waiters (${waiters.length})`, icon: <UtensilsCrossed className="w-4 h-4" />},
          ...(isOwner
            ? [{id: 'reset' as const, label: 'Fresh Start', icon: <RotateCcw className="w-4 h-4" />}]
            : []),
        ].map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`h-11 px-3 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition ${
                active
                  ? tab.id === 'reset'
                    ? 'bg-red-600 border-red-600 text-white'
                    : 'bg-slate-900 dark:bg-amber-500 border-slate-900 dark:border-amber-500 text-white dark:text-slate-950'
                  : 'bg-white dark:bg-slate-900 border-stone-200 dark:border-slate-800 text-slate-700 dark:text-slate-200'
              }`}
            >
              {tab.icon}
              <span className="truncate">{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* TAB 1: RIDERS HISTORY & RECORDS */}
      {activeTab === 'riders' && (
        <div className="space-y-3">
          {buckets.riderSummaries.length > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {buckets.riderSummaries.map((s) => {
                const expanded = expandedRiderId === s.rider.id;
                return (
                  <div
                    key={s.rider.id}
                    className={`rounded-2xl border p-3.5 bg-white dark:bg-slate-900 space-y-2.5 ${
                      expanded ? 'border-amber-500' : 'border-stone-200 dark:border-slate-800'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setExpandedRiderId(expanded ? null : s.rider.id)}
                      className="w-full flex items-center justify-between gap-2 text-left cursor-pointer"
                    >
                      <div className="min-w-0">
                        <div className="text-sm font-bold text-slate-900 dark:text-white truncate">{s.rider.name}</div>
                        <div className="text-[11px] text-slate-500 truncate">
                          {s.rider.phone || '—'} {s.rider.plateNumber ? `· ${s.rider.plateNumber}` : ''}
                        </div>
                      </div>
                      {expanded ? <ChevronUp className="w-4 h-4 shrink-0" /> : <ChevronDown className="w-4 h-4 shrink-0" />}
                    </button>
                    <div className="grid grid-cols-3 gap-1.5 text-[11px]">
                      <div className="rounded-lg bg-stone-50 dark:bg-slate-950 p-2">
                        <div className="text-slate-500">Assigned</div>
                        <div className="font-bold tabular-nums">{s.totalAssigned}</div>
                      </div>
                      <div className="rounded-lg bg-emerald-50 dark:bg-emerald-500/10 p-2">
                        <div className="text-emerald-700 dark:text-emerald-300">Delivered</div>
                        <div className="font-bold tabular-nums text-emerald-700 dark:text-emerald-300">{s.delivered}</div>
                      </div>
                      <div className="rounded-lg bg-rose-50 dark:bg-rose-500/10 p-2">
                        <div className="text-rose-700 dark:text-rose-300">Failed</div>
                        <div className="font-bold tabular-nums text-rose-700 dark:text-rose-300">{s.failedOrDeclined}</div>
                      </div>
                    </div>
                    <div className="flex items-center justify-between text-[11px] gap-2">
                      <span className="font-semibold text-emerald-700 dark:text-emerald-300">
                        COD: {formatPkr(s.codCollectedPkr)}
                      </span>
                      <span className="font-semibold text-amber-700 dark:text-amber-300">
                        Pending: {formatPkr(s.codPendingPkr)}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 pt-1">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingRider(s.rider);
                          setRiderName(s.rider.name || '');
                          setRiderPhone(s.rider.phone || '');
                          setRiderPlate(s.rider.plateNumber || '');
                        }}
                        className="h-8 px-2.5 rounded-lg bg-stone-100 dark:bg-slate-800 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        Edit Rider
                      </button>
                      {isOwner && (
                        <button
                          type="button"
                          onClick={() => void deleteRiderProfile(s.rider.id, 'Deleted from Unified History')}
                          className="h-8 px-2.5 rounded-lg bg-red-50 dark:bg-rose-500/15 border border-red-200 dark:border-rose-500/40 text-red-700 dark:text-rose-300 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Delete
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          <div className="bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 rounded-2xl p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-bold uppercase tracking-wide text-slate-600 dark:text-slate-300">
                {expandedRiderId ? 'Filtered Rider Deliveries' : `All Delivery Records (${visibleAssignments.length})`}
              </h3>
              {expandedRiderId && (
                <button
                  type="button"
                  onClick={() => setExpandedRiderId(null)}
                  className="text-xs font-semibold text-amber-600 cursor-pointer"
                >
                  Show All
                </button>
              )}
            </div>
            {visibleAssignments.length === 0 ? (
              <p className="text-xs text-slate-500 py-6 text-center">No delivery records found.</p>
            ) : (
              <div className="space-y-2">
                {visibleAssignments.slice(0, 60).map((a) => (
                  <div
                    key={a.id}
                    className="rounded-xl border border-stone-200 dark:border-slate-800 bg-stone-50/70 dark:bg-slate-950 p-3 flex flex-col gap-2 text-xs"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-mono font-bold text-slate-900 dark:text-white">#{a.orderNumber}</div>
                        <div className="text-[11px] text-slate-500 truncate">{a.riderName} · {a.deliveryAddress}</div>
                      </div>
                      <div className="text-right shrink-0">
                        <div className="font-mono font-bold text-emerald-700 dark:text-emerald-300">
                          {formatPkr(a.collectedCashPkr ?? a.totalPkr)}
                        </div>
                        <div className="text-[10px] uppercase font-bold text-blue-600 dark:text-blue-400">
                          {String(a.status || 'assigned').replace(/_/g, ' ')}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <span className="text-[10px] text-slate-500">
                        {a.assignedAt ? formatKarachiTime(a.assignedAt) : ''}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => openEditAssignment(a)}
                          className="h-7 px-2.5 rounded-lg bg-white dark:bg-slate-800 border border-stone-200 dark:border-slate-700 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Edit3 className="w-3 h-3" />
                          Edit
                        </button>
                        {isOwner && (
                          <button
                            type="button"
                            onClick={() => void handleDeleteAssignment(a)}
                            className="h-7 px-2.5 rounded-lg bg-red-50 dark:bg-rose-500/15 border border-red-200 dark:border-rose-500/40 text-red-700 dark:text-rose-300 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                            Delete
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: COUNTER APP HISTORY */}
      {activeTab === 'counter' && (
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-2.5">
            <div className="rounded-xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3">
              <div className="text-[11px] text-slate-500">Counter Orders</div>
              <div className="text-xl font-bold tabular-nums">{buckets.counterOrders.length}</div>
            </div>
            <div className="rounded-xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3">
              <div className="text-[11px] text-slate-500">Counter Sales</div>
              <div className="text-lg font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-300 truncate">
                {formatPkr(buckets.counterTotalSalesPkr)}
              </div>
            </div>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 rounded-2xl p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <h3 className="text-xs font-bold uppercase tracking-wide text-slate-600 dark:text-slate-300">
                Counter Orders &amp; Cash Records
              </h3>
              {isOwner && buckets.counterOrders.length > 0 && (
                <button
                  type="button"
                  onClick={() => setConfirmKind('counter_orders')}
                  className="h-8 px-3 rounded-lg bg-red-50 dark:bg-rose-500/15 border border-red-200 dark:border-rose-500/40 text-red-700 dark:text-rose-300 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Clear Counter History
                </button>
              )}
            </div>
            {buckets.counterOrders.length === 0 ? (
              <p className="text-xs text-slate-500 py-6 text-center">No Counter orders recorded.</p>
            ) : (
              <div className="space-y-2">
                {buckets.counterOrders.slice(0, 80).map((ord) => (
                  <div
                    key={ord.id}
                    className="rounded-xl border border-stone-200 dark:border-slate-800 bg-stone-50/70 dark:bg-slate-950 p-3 space-y-2 text-xs"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-mono font-bold text-slate-900 dark:text-white">
                          #{ord.orderNumber} · {ord.orderType}
                        </div>
                        <div className="text-[11px] text-slate-500 truncate">
                          {ord.customerName || ord.tableLabel || 'Walk-in'} · {ord.paymentMethod} ({ord.paymentStatus})
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <div className="font-mono font-bold text-emerald-700 dark:text-emerald-300">
                          {formatPkr(ord.totalPkr)}
                        </div>
                        <div className="text-[10px] uppercase font-bold text-slate-500">{ord.status}</div>
                      </div>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10px] text-slate-500">{formatKarachiTime(ord.createdAt)}</span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => openEditOrder(ord)}
                          className="h-7 px-2.5 rounded-lg bg-white dark:bg-slate-800 border border-stone-200 dark:border-slate-700 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Edit3 className="w-3 h-3" />
                          Edit
                        </button>
                        {isOwner && (
                          <button
                            type="button"
                            onClick={() => void handleDeleteOrder(ord)}
                            className="h-7 px-2.5 rounded-lg bg-red-50 dark:bg-rose-500/15 border border-red-200 dark:border-rose-500/40 text-red-700 dark:text-rose-300 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                            Delete
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: WAITERS HISTORY & RECORDS */}
      {activeTab === 'waiters' && (
        <div className="space-y-3">
          {waiters.length > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {waiters.map((w) => {
                const wOrders = buckets.waiterOrders.filter(
                  (o) =>
                    (o.serverName && w.name && o.serverName.toLowerCase() === w.name.toLowerCase()) ||
                    (o.createdBy && w.email && o.createdBy.toLowerCase() === w.email.toLowerCase()),
                );
                const wSales = wOrders.reduce((s, o) => s + Math.max(0, Number(o.totalPkr) || 0), 0);
                return (
                  <div
                    key={w.id}
                    className="rounded-2xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 space-y-2 text-xs"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-sm font-bold truncate">{w.name}</div>
                        <div className="text-[11px] text-slate-500 truncate">{w.email || w.phone || '—'}</div>
                      </div>
                      <div className="text-right shrink-0">
                        <div className="font-mono font-bold text-emerald-700 dark:text-emerald-300">{formatPkr(wSales)}</div>
                        <div className="text-[10px] text-slate-500">{wOrders.length} orders</div>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingWaiter(w);
                          setWaiterName(w.name || '');
                          setWaiterPhone(w.phone || '');
                        }}
                        className="h-7 px-2.5 rounded-lg bg-stone-100 dark:bg-slate-800 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Edit3 className="w-3 h-3" />
                        Edit
                      </button>
                      {isOwner && (
                        <button
                          type="button"
                          onClick={() => void safeDeleteDoc('waiters', w.id)}
                          className="h-7 px-2.5 rounded-lg bg-red-50 dark:bg-rose-500/15 border border-red-200 dark:border-rose-500/40 text-red-700 dark:text-rose-300 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                          Delete
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          <div className="bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 rounded-2xl p-3.5 space-y-2.5">
            <h3 className="text-xs font-bold uppercase tracking-wide text-slate-600 dark:text-slate-300">
              Waiter &amp; Dine-In Orders ({buckets.waiterOrders.length})
            </h3>
            {buckets.waiterOrders.length === 0 ? (
              <p className="text-xs text-slate-500 py-6 text-center">No Waiter orders recorded.</p>
            ) : (
              <div className="space-y-2">
                {buckets.waiterOrders.slice(0, 80).map((ord) => (
                  <div
                    key={ord.id}
                    className="rounded-xl border border-stone-200 dark:border-slate-800 bg-stone-50/70 dark:bg-slate-950 p-3 space-y-2 text-xs"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-mono font-bold">#{ord.orderNumber} · {ord.tableLabel || 'Dine-In'}</div>
                        <div className="text-[11px] text-slate-500 truncate">
                          {ord.serverName || 'Waiter'} · {ord.paymentStatus}
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <div className="font-mono font-bold text-emerald-700 dark:text-emerald-300">{formatPkr(ord.totalPkr)}</div>
                        <div className="text-[10px] uppercase font-bold text-slate-500">{ord.status}</div>
                      </div>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10px] text-slate-500">{formatKarachiTime(ord.createdAt)}</span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => openEditOrder(ord)}
                          className="h-7 px-2.5 rounded-lg bg-white dark:bg-slate-800 border border-stone-200 dark:border-slate-700 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Edit3 className="w-3 h-3" />
                          Edit
                        </button>
                        {isOwner && (
                          <button
                            type="button"
                            onClick={() => void handleDeleteOrder(ord)}
                            className="h-7 px-2.5 rounded-lg bg-red-50 dark:bg-rose-500/15 border border-red-200 dark:border-rose-500/40 text-red-700 dark:text-rose-300 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                            Delete
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 4: OWNER-ONLY FRESH START & RESET */}
      {activeTab === 'reset' && isOwner && (
        <div className="space-y-3">
          <div className="rounded-2xl border border-amber-300 dark:border-amber-500/40 bg-amber-50/70 dark:bg-amber-500/10 p-4 text-xs space-y-1">
            <div className="font-bold text-amber-900 dark:text-amber-200 flex items-center gap-1.5">
              <ShieldAlert className="w-4 h-4 shrink-0" />
              <span>Owner-Only Live Database Reset</span>
            </div>
            <p className="text-amber-800 dark:text-amber-300/90">
              Menu, tables, restaurant settings, and Master Super Admin{' '}
              <strong className="font-mono break-all">{LOCKED_OWNER_EMAIL}</strong> are strictly protected and never deleted.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {[
              {kind: 'riders' as const, label: 'Delete All Riders', count: `${riders.length} riders`},
              {kind: 'deliveries_cash' as const, label: 'Zero Deliveries & Cash', count: `${riderAssignments.length} deliveries`},
              {kind: 'expenses' as const, label: 'Zero All Expenses', count: `${expenses.length} expenses`},
              {kind: 'non_owner_accounts' as const, label: 'Delete Non-Owner Accounts', count: `${nonOwnerCount} Gmail · ${waiters.length} waiters`},
              {kind: 'orders' as const, label: 'Clear All Orders & History', count: `${orders.length} orders`},
            ].map((item) => (
              <button
                key={item.kind}
                type="button"
                onClick={() => setConfirmKind(item.kind)}
                className="rounded-xl border border-red-200 dark:border-rose-500/40 bg-white dark:bg-slate-900 p-3.5 text-left flex items-center justify-between gap-2 hover:bg-red-50/50 dark:hover:bg-rose-950/30 cursor-pointer"
              >
                <div className="min-w-0">
                  <div className="text-xs font-bold text-red-700 dark:text-rose-300">{item.label}</div>
                  <div className="text-[11px] text-slate-500">{item.count}</div>
                </div>
                <Trash2 className="w-4 h-4 text-red-600 shrink-0" />
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => {
              setConfirmText('');
              setConfirmChecked(false);
              setConfirmKind('fresh_start');
            }}
            className="w-full py-3.5 rounded-2xl bg-red-600 hover:bg-red-700 text-white font-extrabold text-sm flex items-center justify-center gap-2 cursor-pointer"
          >
            <AlertTriangle className="w-4 h-4" />
            <span>Fresh Start (Zero Everything)</span>
          </button>
        </div>
      )}

      {/* Edit Assignment Modal */}
      {editingAssignment && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 flex items-center justify-center p-4" onClick={() => setEditingAssignment(null)}>
          <div className="w-full max-w-md rounded-2xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-4 space-y-3 text-xs" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-bold">Edit Delivery #{editingAssignment.orderNumber}</h4>
              <button type="button" onClick={() => setEditingAssignment(null)} className="cursor-pointer"><X className="w-4 h-4" /></button>
            </div>
            <label className="block space-y-1">
              <span className="font-semibold">Status</span>
              <select value={assignStatus} onChange={(e) => setAssignStatus(e.target.value as RiderAssignmentStatus)} className="w-full h-9 px-2.5 rounded-lg border border-stone-300 dark:border-slate-700 bg-transparent">
                {['assigned', 'accepted', 'arrived_restaurant', 'picked_up', 'arrived_customer', 'delivered', 'failed', 'declined', 'cancelled'].map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
            </label>
            <label className="block space-y-1">
              <span className="font-semibold">COD Collected (PKR)</span>
              <input type="number" value={assignCod} onChange={(e) => setAssignCod(e.target.value)} className="w-full h-9 px-3 rounded-lg border border-stone-300 dark:border-slate-700 bg-transparent" />
            </label>
            <label className="block space-y-1">
              <span className="font-semibold">Cash Handover</span>
              <select value={assignHandover} onChange={(e) => setAssignHandover(e.target.value as CashHandoverStatus)} className="w-full h-9 px-2.5 rounded-lg border border-stone-300 dark:border-slate-700 bg-transparent">
                {['not_applicable', 'pending_collection', 'with_rider', 'submitted_by_rider', 'received_at_counter', 'disputed'].map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
            </label>
            <label className="block space-y-1">
              <span className="font-semibold">Note / Failure Reason</span>
              <input type="text" value={assignNote} onChange={(e) => setAssignNote(e.target.value)} className="w-full h-9 px-3 rounded-lg border border-stone-300 dark:border-slate-700 bg-transparent" />
            </label>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setEditingAssignment(null)} className="h-9 px-3 rounded-lg border cursor-pointer">Cancel</button>
              <button type="button" disabled={savingEdit} onClick={() => void handleSaveAssignment()} className="h-9 px-4 rounded-lg bg-amber-500 text-slate-950 font-bold cursor-pointer">Save</button>
            </div>
          </div>
        </div>
      )}

      {/* Edit Order Modal */}
      {editingOrder && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 flex items-center justify-center p-4" onClick={() => setEditingOrder(null)}>
          <div className="w-full max-w-md rounded-2xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-4 space-y-3 text-xs" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-bold">Edit Order #{editingOrder.orderNumber}</h4>
              <button type="button" onClick={() => setEditingOrder(null)} className="cursor-pointer"><X className="w-4 h-4" /></button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <label className="block space-y-1">
                <span className="font-semibold">Status</span>
                <select value={orderStatus} onChange={(e) => setOrderStatus(e.target.value as OrderStatus)} className="w-full h-9 px-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-transparent">
                  {['pending', 'confirmed', 'preparing', 'ready', 'out_for_delivery', 'completed', 'cancelled'].map((s) => (
                    <option key={s} value={s}>{s}</option>
                  ))}
                </select>
              </label>
              <label className="block space-y-1">
                <span className="font-semibold">Payment</span>
                <select value={orderPayStatus} onChange={(e) => setOrderPayStatus(e.target.value as 'unpaid' | 'partial' | 'paid' | 'refunded')} className="w-full h-9 px-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-transparent">
                  {['unpaid', 'partial', 'paid', 'refunded'].map((s) => (
                    <option key={s} value={s}>{s}</option>
                  ))}
                </select>
              </label>
            </div>
            <input type="text" value={orderPayMethod} onChange={(e) => setOrderPayMethod(e.target.value)} placeholder="Payment method" className="w-full h-9 px-3 rounded-lg border border-stone-300 dark:border-slate-700 bg-transparent" />
            <div className="grid grid-cols-2 gap-2">
              <input type="text" value={orderCustomerName} onChange={(e) => setOrderCustomerName(e.target.value)} placeholder="Customer name" className="h-9 px-3 rounded-lg border border-stone-300 dark:border-slate-700 bg-transparent" />
              <input type="text" value={orderCustomerPhone} onChange={(e) => setOrderCustomerPhone(e.target.value)} placeholder="Phone" className="h-9 px-3 rounded-lg border border-stone-300 dark:border-slate-700 bg-transparent" />
            </div>
            <input type="text" value={orderNote} onChange={(e) => setOrderNote(e.target.value)} placeholder="Order note" className="w-full h-9 px-3 rounded-lg border border-stone-300 dark:border-slate-700 bg-transparent" />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setEditingOrder(null)} className="h-9 px-3 rounded-lg border cursor-pointer">Cancel</button>
              <button type="button" disabled={savingEdit} onClick={() => void handleSaveOrder()} className="h-9 px-4 rounded-lg bg-amber-500 text-slate-950 font-bold cursor-pointer">Save</button>
            </div>
          </div>
        </div>
      )}

      {/* Edit Rider Modal */}
      {editingRider && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 flex items-center justify-center p-4" onClick={() => setEditingRider(null)}>
          <div className="w-full max-w-md rounded-2xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-4 space-y-3 text-xs" onClick={(e) => e.stopPropagation()}>
            <h4 className="text-sm font-bold">Edit Rider Profile</h4>
            <input type="text" value={riderName} onChange={(e) => setRiderName(e.target.value)} placeholder="Name" className="w-full h-9 px-3 rounded-lg border border-stone-300 dark:border-slate-700 bg-transparent" />
            <input type="text" value={riderPhone} onChange={(e) => setRiderPhone(e.target.value)} placeholder="Phone" className="w-full h-9 px-3 rounded-lg border border-stone-300 dark:border-slate-700 bg-transparent" />
            <input type="text" value={riderPlate} onChange={(e) => setRiderPlate(e.target.value)} placeholder="Bike Plate Number" className="w-full h-9 px-3 rounded-lg border border-stone-300 dark:border-slate-700 bg-transparent" />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setEditingRider(null)} className="h-9 px-3 rounded-lg border cursor-pointer">Cancel</button>
              <button type="button" disabled={savingEdit} onClick={() => void handleSaveRider()} className="h-9 px-4 rounded-lg bg-amber-500 text-slate-950 font-bold cursor-pointer">Save</button>
            </div>
          </div>
        </div>
      )}

      {/* Edit Waiter Modal */}
      {editingWaiter && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 flex items-center justify-center p-4" onClick={() => setEditingWaiter(null)}>
          <div className="w-full max-w-md rounded-2xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-4 space-y-3 text-xs" onClick={(e) => e.stopPropagation()}>
            <h4 className="text-sm font-bold">Edit Waiter Profile</h4>
            <input type="text" value={waiterName} onChange={(e) => setWaiterName(e.target.value)} placeholder="Name" className="w-full h-9 px-3 rounded-lg border border-stone-300 dark:border-slate-700 bg-transparent" />
            <input type="text" value={waiterPhone} onChange={(e) => setWaiterPhone(e.target.value)} placeholder="Phone" className="w-full h-9 px-3 rounded-lg border border-stone-300 dark:border-slate-700 bg-transparent" />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setEditingWaiter(null)} className="h-9 px-3 rounded-lg border cursor-pointer">Cancel</button>
              <button type="button" disabled={savingEdit} onClick={() => void handleSaveWaiter()} className="h-9 px-4 rounded-lg bg-amber-500 text-slate-950 font-bold cursor-pointer">Save</button>
            </div>
          </div>
        </div>
      )}

      {/* Reset Confirm Modal */}
      {confirmKind && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 flex items-center justify-center p-4" onClick={() => !busyReset && setConfirmKind(null)}>
          <div className="w-full max-w-md rounded-2xl border border-red-300 dark:border-rose-500/50 bg-white dark:bg-slate-900 p-5 space-y-3.5 text-xs" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <h4 className="text-sm font-bold text-slate-900 dark:text-white">{confirmMeta[confirmKind].title}</h4>
                <p className="text-slate-600 dark:text-slate-300">{confirmMeta[confirmKind].detail}</p>
              </div>
            </div>
            {confirmMeta[confirmKind].requireTyped && (
              <div className="space-y-2">
                <label className="flex items-start gap-2 cursor-pointer">
                  <input type="checkbox" checked={confirmChecked} onChange={(e) => setConfirmChecked(e.target.checked)} className="mt-0.5 accent-red-600" />
                  <span>I understand this permanently deletes live Firestore records and keeps only menu, tables, settings, and owner Gmail.</span>
                </label>
                <input
                  type="text"
                  value={confirmText}
                  onChange={(e) => setConfirmText(e.target.value)}
                  placeholder="Type RESET to confirm"
                  className="w-full h-9 px-3 rounded-lg border border-red-300 dark:border-rose-500/50 bg-transparent font-mono font-bold"
                />
              </div>
            )}
            <div className="flex justify-end gap-2">
              <button type="button" disabled={busyReset} onClick={() => setConfirmKind(null)} className="h-9 px-3 rounded-lg border cursor-pointer">Cancel</button>
              <button
                type="button"
                disabled={busyReset || (confirmMeta[confirmKind].requireTyped && (!confirmChecked || confirmText.trim().toUpperCase() !== 'RESET'))}
                onClick={() => void runConfirmedReset()}
                className="h-9 px-4 rounded-lg bg-red-600 hover:bg-red-700 text-white font-bold cursor-pointer disabled:opacity-50"
              >
                {busyReset ? 'Deleting...' : 'Confirm Delete'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
