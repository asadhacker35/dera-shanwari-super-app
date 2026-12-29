import React, {useMemo, useState} from 'react';
import {motion} from 'framer-motion';
import {DS_EASE} from './ui';
import {
  AlertTriangle,
  ArrowRight,
  Banknote,
  CheckCircle2,
  ChefHat,
  Clock,
  CreditCard,
  Edit3,
  KeyRound,
  Monitor,
  Plus,
  Printer,
  Radio,
  RefreshCw,
  Store,
  Tag,
  TrendingUp,
  Truck,
  Users,
  UtensilsCrossed,
  Wallet,
  WifiOff,
  X,
} from 'lucide-react';
import {useAdminData} from '../context/AdminDataContext';
import {formatKarachiTime, formatPkr, getKarachiDateKey, toSafeDate} from '../lib/format';
import {
  filterCustomSalesByDate,
  isDrawerCashExpense,
  resolveEffectiveOpeningCashPkr,
  sumCustomSales,
} from '../lib/cashDrawerCalculations';
import {getOfferStatusLabel} from '../lib/offers';
import {resolveCounterBoardStage} from '../lib/orderStateMachine';
import {computeAccurateDailyRevenue} from '../lib/revenueAccuracy';
import {canViewOwnerSales, computeOwnerDashboard} from '../lib/ownerDashboard';
import {generateOperationsPdfReport} from '../lib/reports';
import {isTableCurrentlyOccupied} from '../lib/counterOperations';
import {resolveTableState} from '../lib/tableOperations';
import {TableFloorPlan} from './tables/TableFloorPlan';
import {Table3DRenderer} from './tables/Table3DRenderer';
import {TableCustomizerModal} from './tables/TableCustomizerModal';
import {CustomSaleModal} from './CustomSaleModal';
import type {AdminTab, CustomSaleRecord, DiningTable, OrderRecord} from '../types';

interface DashboardViewProps {
  onNavigate: (tab: AdminTab) => void;
}

export const DashboardView: React.FC<DashboardViewProps> = ({onNavigate}) => {
  const {
    user,
    orders,
    tables,
    floors,
    waiters,
    riders,
    riderAssignments,
    printJobs,
    expenses,
    inventoryItems,
    stockMovements,
    attendance,
    menuItems,
    adminProfile,
    cashSessions,
    customSales,
    deviceSyncStates,
    authorizedEmails,
    dailyOffers,
    businessCycle,
    settings,
    isOnline,
    pendingSyncCount,
    lastSyncedAt,
    lastSyncError,
    ordersCacheStatus,
    ordersCacheLastSyncedAt,
    refreshOrdersNow,
    isOwner,
    isAuthorizedAdmin,
    safeSetDoc,
    safeUpdateDoc,
    safeDeleteDoc,
    pushToast,
  } = useAdminData();

  const canManageTables = Boolean(isOwner || isAuthorizedAdmin);
  const [selectedInspectorTableId, setSelectedInspectorTableId] = useState<string | null>(null);
  const [showCustomSaleModal, setShowCustomSaleModal] = useState(false);
  const [mobileSection, setMobileSection] = useState<'hub' | 'money' | 'tables' | 'orders' | 'staff'>('hub');
  const [customizerState, setCustomizerState] = useState<
    {mode: 'create'} | {mode: 'edit'; table: DiningTable} | null
  >(null);

  const nonDeletedOrders = useMemo(() => orders.filter((o) => !o.deletedAt), [orders]);

  const cycleStartMs = useMemo(
    () => toSafeDate(businessCycle.effectiveStartIso)?.getTime() ?? 0,
    [businessCycle.effectiveStartIso],
  );

  const revenueSummary = useMemo(
    () => computeAccurateDailyRevenue(nonDeletedOrders, businessCycle.effectiveStartIso),
    [nonDeletedOrders, businessCycle.effectiveStartIso],
  );
  const ownerSummary = useMemo(
    () =>
      computeOwnerDashboard({
        orders: nonDeletedOrders,
        expenses,
        inventoryItems,
        attendance,
        riderAssignments,
      }),
    [nonDeletedOrders, expenses, inventoryItems, attendance, riderAssignments],
  );
  const showOwnerSales = canViewOwnerSales({
    isOwner,
    isAuthorizedAdmin,
    role: adminProfile?.role,
  });
  const todayOrders = revenueSummary.dailyOrders;
  const visiblePipelineOrders = revenueSummary.visiblePipelineOrders;

  const todayKey = getKarachiDateKey();
  const todayCustomTotals = useMemo(
    () => sumCustomSales(filterCustomSalesByDate(customSales, todayKey)),
    [customSales, todayKey],
  );
  const openingCashPkr = useMemo(
    () => resolveEffectiveOpeningCashPkr(settings, cashSessions),
    [settings, cashSessions],
  );

  const todayExpensesPkr = useMemo(
    () =>
      expenses
        .filter((e) => (toSafeDate(e.createdAt)?.getTime() ?? 0) >= cycleStartMs)
        .reduce((sum, e) => sum + (Number(e.amountPkr) || 0), 0),
    [expenses, cycleStartMs],
  );
  const todayDrawerExpensesPkr = useMemo(
    () =>
      expenses
        .filter((e) => (e.dateKey || getKarachiDateKey(e.createdAt)) === todayKey && isDrawerCashExpense(e))
        .reduce((sum, e) => sum + (Number(e.amountPkr) || 0), 0),
    [expenses, todayKey],
  );

  const metrics = useMemo(() => {
    const nowMs = Date.now();
    const validOrdersCount = revenueSummary.validOrdersCount;
    const grossSalesPkr = revenueSummary.verifiedRevenuePkr + todayCustomTotals.totalPkr;
    const cashSalesPkr = revenueSummary.cashCollectedPkr + todayCustomTotals.cashPkr;
    const onlineSalesPkr = revenueSummary.onlineCollectedPkr + todayCustomTotals.digitalPkr;
    const cashInDrawerPkr = openingCashPkr + cashSalesPkr - todayDrawerExpensesPkr;
    const pendingPaymentsPkr = revenueSummary.pendingUnpaidPkr;
    const pendingPaymentsCount = revenueSummary.pendingUnpaidCount;

    const stages = {new: 0, preparing: 0, ready: 0, delivery: 0, completed: 0};
    let dispatchedCount = 0;

    const counterOrders: OrderRecord[] = [];
    const waiterOrders: OrderRecord[] = [];
    const onlineOrders: OrderRecord[] = [];

    // Pipeline stage counts & channel counts include active non-terminal orders + today's PKT orders
    for (const o of visiblePipelineOrders) {
      const stage = resolveCounterBoardStage(o);
      if (stage !== 'exception') stages[stage] += 1;

      if (o.status === 'dispatched' || stage === 'delivery') {
        dispatchedCount += 1;
      }

      if (o.channel === 'waiter_app') {
        waiterOrders.push(o);
      } else if (o.channel === 'customer_web' || o.channel === 'whatsapp') {
        onlineOrders.push(o);
      } else {
        counterOrders.push(o);
      }
    }

    const counterManagedCount = todayOrders.filter(
      (o) =>
        o.channel === 'counter_app' ||
        o.channel === 'pos_walkin' ||
        o.channel === 'phone_call' ||
        Boolean(o.acceptedBy) ||
        Boolean(o.completedBy),
    ).length;

    const bumpedCount = orders.filter((o) => o.bumpedIncomplete === true).length;
    const failedPrints = printJobs.filter((j) => j.status === 'failed').length;
    const activeDeliveries = riderAssignments.filter((a) =>
      ['assigned', 'accepted', 'arrived_restaurant', 'picked_up', 'arrived_customer'].includes(a.status),
    ).length;
    const completedDeliveriesToday = riderAssignments.filter(
      (a) => a.status === 'delivered' && (toSafeDate(a.updatedAt || a.assignedAt)?.getTime() ?? 0) >= cycleStartMs,
    ).length;
    const codPendingPkr = riderAssignments
      .filter((a) => ['with_rider', 'submitted_by_rider', 'disputed'].includes(a.cashHandoverStatus || ''))
      .reduce((s, a) => s + (Number(a.collectedCashPkr ?? a.totalPkr) || 0), 0);

    const occupiedTables = tables.filter((t) => isTableCurrentlyOccupied(t, orders));
    const onlineCounterDevices = deviceSyncStates.filter((d) => d.appRole === 'counter' && d.isOnline).length;
    const onlineWaiterDevices = deviceSyncStates.filter((d) => d.appRole === 'waiter' && d.isOnline).length;
    const onlineRiders = riders.filter((r) => r.isOnline).length;

    const activeOffersCount = dailyOffers.filter((offer) => {
      const st = getOfferStatusLabel(offer, nowMs);
      return st === 'active';
    }).length;
    const scheduledOffersCount = dailyOffers.filter((offer) => getOfferStatusLabel(offer, nowMs) === 'scheduled').length;

    return {
      totalCount: visiblePipelineOrders.length,
      validCount: validOrdersCount,
      cancelledCount: revenueSummary.cancelledOrdersCount,
      grossSalesPkr,
      cashSalesPkr,
      onlineSalesPkr,
      cashInDrawerPkr,
      pendingPaymentsPkr,
      pendingPaymentsCount,
      netAfterExpensesPkr: grossSalesPkr - todayExpensesPkr,
      stages,
      dispatchedCount,
      counterOrders,
      counterManagedCount,
      waiterOrders,
      onlineOrders,
      bumpedCount,
      failedPrints,
      activeDeliveries,
      completedDeliveriesToday,
      codPendingPkr,
      occupiedTables,
      onlineCounterDevices,
      onlineWaiterDevices,
      onlineRiders,
      activeOffersCount,
      scheduledOffersCount,
    };
  }, [
    todayOrders,
    visiblePipelineOrders,
    todayExpensesPkr,
    todayDrawerExpensesPkr,
    todayCustomTotals,
    openingCashPkr,
    orders,
    printJobs,
    riderAssignments,
    tables,
    deviceSyncStates,
    riders,
    dailyOffers,
    cycleStartMs,
  ]);

  const resolvedTables = useMemo(
    () => tables.map((tbl) => resolveTableState(tbl, orders)),
    [tables, orders],
  );

  const tableStats = useMemo(() => {
    const counts = {free: 0, occupied: 0, reserved: 0, cleaning: 0, orphan: 0};
    for (const st of resolvedTables) {
      counts[st.visualStatus] += 1;
    }
    return counts;
  }, [resolvedTables]);

  const inspectedTableState = useMemo(
    () => resolvedTables.find((st) => st.table.id === selectedInspectorTableId) || null,
    [resolvedTables, selectedInspectorTableId],
  );

  const handleSaveAdminTablePosition = async (
    tableId: string,
    patch: {posX: number; posY: number; rotationDeg?: number},
  ) => {
    if (!canManageTables) return;
    try {
      await safeUpdateDoc('tables', tableId, {
        posX: patch.posX,
        posY: patch.posY,
        ...(typeof patch.rotationDeg === 'number' ? {rotationDeg: patch.rotationDeg} : {}),
      });
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Unable to save table layout position.');
    }
  };

  const handleResetAdminFloorLayout = async (tableIds: string[]) => {
    if (!canManageTables) return;
    const idSet = new Set(tableIds);
    const targets = tables.filter((t) => idSet.has(t.id));
    try {
      for (const tbl of targets) {
        if (tbl.posX !== undefined || tbl.posY !== undefined || tbl.rotationDeg !== undefined) {
          await safeUpdateDoc('tables', tbl.id, {
            posX: null,
            posY: null,
            rotationDeg: 0,
          });
        }
      }
      pushToast('success', '3D hall layout reset to balanced default spacing.');
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Unable to reset floor layout.');
    }
  };

  const handleCreateAdminTable = async (record: DiningTable) => {
    if (!canManageTables) {
      pushToast('warning', 'Only authorized Admin/Owner accounts can create dining tables.');
      return;
    }
    await safeSetDoc('tables', record.id, record as unknown as Record<string, unknown>);
    pushToast('success', `Created 3D Table ${record.number} (${record.seats} seats).`);
    setCustomizerState(null);
  };

  const handleEditAdminTable = async (tableId: string, patch: Partial<DiningTable>) => {
    if (!canManageTables) {
      pushToast('warning', 'Only authorized Admin/Owner accounts can edit dining tables.');
      return;
    }
    await safeUpdateDoc('tables', tableId, patch as unknown as Record<string, unknown>);
    pushToast('success', 'Updated 3D table configuration.');
    setCustomizerState(null);
  };

  const handleDeleteAdminTable = async (tableId: string) => {
    if (!canManageTables) {
      pushToast('warning', 'Only authorized Admin/Owner accounts can delete dining tables.');
      return;
    }
    const target = resolvedTables.find((st) => st.table.id === tableId);
    if (target && (target.visualStatus === 'occupied' || target.activeOrder)) {
      throw new Error('Settle or transfer active order before deleting this table.');
    }
    await safeDeleteDoc('tables', tableId);
    pushToast('success', `Deleted ${target ? `Table ${target.table.number}` : 'table'}.`);
    setCustomizerState(null);
    setSelectedInspectorTableId(null);
  };

  const handleSaveDashboardCustomSale = async (record: CustomSaleRecord) => {
    await safeSetDoc('customSales', record.id, record as unknown as Record<string, unknown>);
    pushToast('success', `Custom sale saved: ${formatPkr(record.amountPkr)} (${record.paymentMethod}).`);
  };

  const operationalStatus = useMemo(() => {
    if (!isOnline) {
      return {
        label: 'Offline · Cached Snapshot',
        tone: 'bg-amber-100 text-amber-900 border-amber-300 dark:bg-amber-500/20 dark:text-amber-200 dark:border-amber-500/40',
        dot: 'bg-amber-500',
      };
    }
    if (lastSyncError) {
      return {
        label: 'Sync Failed · Action Needed',
        tone: 'bg-red-100 text-red-900 border-red-300 dark:bg-rose-500/20 dark:text-rose-200 dark:border-rose-500/45',
        dot: 'bg-red-600 animate-pulse',
      };
    }
    if (metrics.bumpedCount > 0 || metrics.failedPrints > 0) {
      return {
        label: 'Open · Attention Needed',
        tone: 'bg-amber-50 text-amber-900 border-amber-300 dark:bg-amber-500/15 dark:text-amber-200 dark:border-amber-500/40',
        dot: 'bg-amber-500 animate-pulse',
      };
    }
    return {
      label: 'Open · All Systems Live',
      tone: 'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/35',
      dot: 'bg-emerald-500 animate-pulse',
    };
  }, [isOnline, lastSyncError, metrics.bumpedCount, metrics.failedPrints]);

  const ordersSyncFailedEmpty = Boolean(
    (lastSyncError || ordersCacheStatus === 'sync_failed') && nonDeletedOrders.length === 0,
  );
  const tablesSyncFailedEmpty = Boolean(lastSyncError && tables.length === 0);

  const occupancyPct = tables.length > 0 ? Math.round((metrics.occupiedTables.length / tables.length) * 100) : 0;

  return (
    <div className="space-y-4">
      {/* Offline Stale-Data Warning Banner */}
      {!isOnline && (
        <div
          role="alert"
          className="bg-amber-50 dark:bg-amber-950/70 border border-amber-300 dark:border-amber-500/45 rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-2.5 shadow-xs"
        >
          <div className="flex items-start gap-2.5 min-w-0">
            <WifiOff className="w-4 h-4 text-amber-700 dark:text-amber-300 shrink-0 mt-0.5" />
            <div className="text-xs text-amber-950 dark:text-amber-100 leading-snug">
              <strong className="font-bold">
                Offline — displaying cached Admin orders &amp; dashboard snapshot; sensitive actions require internet confirmation.
              </strong>
              <div className="text-[11px] text-amber-800 dark:text-amber-200/80 mt-0.5">
                {ordersCacheLastSyncedAt || lastSyncedAt
                  ? `Last synced: ${formatKarachiTime(ordersCacheLastSyncedAt || lastSyncedAt || '')}`
                  : 'Waiting for cloud connection'}
                {pendingSyncCount > 0 ? ` · ${pendingSyncCount} local change(s) queued for auto-sync` : ''}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Database Sync Failed Diagnostic Banner */}
      {isOnline && lastSyncError && (
        <div
          role="alert"
          className="bg-red-50 dark:bg-rose-950/60 border border-red-300 dark:border-rose-500/45 rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-2.5 shadow-xs"
        >
          <div className="flex items-start gap-2.5 min-w-0">
            <AlertTriangle className="w-4 h-4 text-red-700 dark:text-rose-300 shrink-0 mt-0.5" />
            <div className="text-xs text-red-950 dark:text-rose-100 leading-snug">
              <strong className="font-bold">Database Sync Failed — numbers below are NOT confirmed live.</strong>
              <div className="text-[11px] text-red-800 dark:text-rose-200/90 mt-0.5 break-words">
                {lastSyncError}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void refreshOrdersNow()}
            className="h-8 px-3 rounded-lg bg-red-700 hover:bg-red-800 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer shrink-0 transition"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Retry Sync</span>
          </button>
        </div>
      )}

      {/* Team O Owner Dashboard: sirf Owner/Admin, asal data, data na ho to saaf likha */}
      {showOwnerSales && (
        <section
          data-testid="owner-dashboard"
          className="bg-white dark:bg-[var(--ds-surface)] border border-stone-200 dark:border-slate-800 rounded-2xl p-4 shadow-xs space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">
              Owner Dashboard / <span dir="rtl" lang="ur">مالک ڈیش بورڈ</span>
            </h3>
            <button
              type="button"
              data-testid="owner-pdf-report"
              className="min-h-[44px] px-4 rounded-xl bg-slate-900 dark:bg-amber-500 text-white dark:text-slate-950 text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
              onClick={() =>
                generateOperationsPdfReport({
                  title: 'Owner Daily Report',
                  periodLabel: ownerSummary.todayKey,
                  settings,
                  orders: todayOrders,
                  expenses: expenses.filter(
                    (e) => (e.dateKey || getKarachiDateKey(e.createdAt)) === ownerSummary.todayKey,
                  ),
                  attendance: attendance.filter((a) => a.dateKey === ownerSummary.todayKey),
                  inventory: inventoryItems,
                  movements: stockMovements,
                  estimatedCogsPkr: null,
                  menuItems,
                  fileName: `owner-report-${ownerSummary.todayKey}.pdf`,
                })
              }
            >
              <Printer className="w-4 h-4" /> PDF Report / <span dir="rtl" lang="ur">رپورٹ</span>
            </button>
          </div>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
            <div className="rounded-xl border border-stone-200 dark:border-slate-800 p-3">
              <div className="font-bold text-slate-500">Today Sale / آج کی فروخت</div>
              <div className="text-lg font-extrabold tabular-nums">{formatPkr(ownerSummary.todaySalePkr)}</div>
              <div>{ownerSummary.todayOrders} orders</div>
              <div className="mt-1">
                {ownerSummary.changeVsYesterdayPct === null
                  ? 'Yesterday: No data / کل کا ڈیٹا نہیں ہے'
                  : `Yesterday ${formatPkr(ownerSummary.yesterdaySalePkr)} (${ownerSummary.changeVsYesterdayPct >= 0 ? '+' : ''}${ownerSummary.changeVsYesterdayPct}%)`}
              </div>
            </div>
            <div className="rounded-xl border border-stone-200 dark:border-slate-800 p-3">
              <div className="font-bold text-slate-500">Expenses / خرچہ</div>
              <div className="text-lg font-extrabold tabular-nums">{formatPkr(ownerSummary.todayExpensesPkr)}</div>
              <div>
                Sale minus expenses: {formatPkr(ownerSummary.saleMinusExpensesPkr)}
              </div>
              <div className="mt-1">Cost data missing, this is not profit / لاگت کا ڈیٹا نہیں، یہ منافع نہیں</div>
            </div>
            <div className="rounded-xl border border-stone-200 dark:border-slate-800 p-3">
              <div className="font-bold text-slate-500">Late Orders / دیر والے آرڈر</div>
              <div className="text-lg font-extrabold tabular-nums">
                {ownerSummary.lateHasTargetData ? ownerSummary.lateOrders.length : 'No data / ڈیٹا نہیں ہے'}
              </div>
              {ownerSummary.lateOrders.slice(0, 3).map((o) => (
                <div key={o.orderNumber}>#{o.orderNumber} · {o.lateByMinutes} min late</div>
              ))}
            </div>
            <div className="rounded-xl border border-stone-200 dark:border-slate-800 p-3">
              <div className="font-bold text-slate-500">Staff Attendance / حاضری</div>
              {ownerSummary.attendanceHasData ? (
                <div>
                  Present {ownerSummary.attendanceToday.present} · Late {ownerSummary.attendanceToday.late} ·
                  Half-day {ownerSummary.attendanceToday.halfDay} · Absent {ownerSummary.attendanceToday.absent}
                </div>
              ) : (
                <div>No data / ڈیٹا نہیں ہے</div>
              )}
              <div className="mt-1">
                Repeat customers today:{' '}
                {ownerSummary.repeatHasData ? ownerSummary.repeatCustomersToday : 'No data / ڈیٹا نہیں ہے'}
              </div>
            </div>
          </div>
          <div className="grid md:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
            <div className="rounded-xl border border-stone-200 dark:border-slate-800 p-3">
              <div className="font-bold text-slate-500 mb-1">Hourly Sale (PKT) / گھنٹہ وار فروخت</div>
              {ownerSummary.hourly.length === 0 ? (
                <div>No data / ڈیٹا نہیں ہے</div>
              ) : (
                ownerSummary.hourly.map((h) => (
                  <div key={h.hourPkt} className="flex justify-between tabular-nums">
                    <span>{String(h.hourPkt).padStart(2, '0')}:00</span>
                    <span>{formatPkr(h.collectedPkr)}</span>
                  </div>
                ))
              )}
            </div>
            <div className="rounded-xl border border-stone-200 dark:border-slate-800 p-3">
              <div className="font-bold text-slate-500 mb-1">Top Dishes / زیادہ بکنے والی ڈش</div>
              {ownerSummary.topDishes.length === 0 ? (
                <div>No data / ڈیٹا نہیں ہے</div>
              ) : (
                ownerSummary.topDishes.map((d) => (
                  <div key={d.name} className="flex justify-between gap-2">
                    <span className="truncate">{d.name}</span>
                    <span className="tabular-nums">{d.quantity}x · {formatPkr(d.amountPkr)}</span>
                  </div>
                ))
              )}
            </div>
            <div className="rounded-xl border border-stone-200 dark:border-slate-800 p-3">
              <div className="font-bold text-slate-500 mb-1">Rider Work / رائیڈر کا کام</div>
              {ownerSummary.riderWork.length === 0 ? (
                <div>No data / ڈیٹا نہیں ہے</div>
              ) : (
                ownerSummary.riderWork.slice(0, 5).map((r) => (
                  <div key={r.riderName}>
                    {r.riderName}: {r.deliveredToday} delivered · {r.active} active
                    {r.codHeldPkr > 0 ? ` · COD ${formatPkr(r.codHeldPkr)}` : ''}
                  </div>
                ))
              )}
            </div>
            <div className="rounded-xl border border-stone-200 dark:border-slate-800 p-3">
              <div className="font-bold text-slate-500 mb-1">Low Inventory / کم اسٹاک</div>
              {!ownerSummary.inventoryHasData ? (
                <div>No data / ڈیٹا نہیں ہے</div>
              ) : ownerSummary.lowInventory.length === 0 ? (
                <div>All above minimum / سب حد سے اوپر ہے</div>
              ) : (
                ownerSummary.lowInventory.slice(0, 5).map((i) => (
                  <div key={i.name}>
                    {i.name}: {i.currentStock} / {i.minThreshold} {i.unit}
                  </div>
                ))
              )}
            </div>
          </div>
        </section>
      )}

      {/* Mobile Tap-to-Open Hub (Zero Long Scrolling on Phones!) */}
      <div className="lg:hidden space-y-3" data-testid="admin-mobile-hub">
        <div className="ds-glass-card rounded-2xl p-3.5 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="text-base font-black text-[var(--ds-text)]">Admin Home</div>
            <div className="text-[11px] font-medium text-[var(--ds-text-muted)] truncate">
              {formatPkr(metrics.grossSalesPkr)} sales · {formatPkr(metrics.cashInDrawerPkr)} drawer
            </div>
          </div>
          {canManageTables && (
            <button
              type="button"
              onClick={() => setShowCustomSaleModal(true)}
              className="min-h-[42px] px-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold inline-flex items-center gap-1.5 shrink-0 cursor-pointer shadow-sm active:scale-[0.98]"
            >
              <Plus className="w-4 h-4" />
              <span>Custom Sale</span>
            </button>
          )}
        </div>

        {mobileSection !== 'hub' ? (
          <button
            type="button"
            onClick={() => setMobileSection('hub')}
            className="ds-glass-btn w-full min-h-[46px] px-3.5 rounded-xl text-[var(--ds-text)] text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer active:scale-[0.98]"
          >
            <span>← Back to Admin Home</span>
          </button>
        ) : (
          <div className="grid grid-cols-2 gap-2.5">
            <motion.button
              type="button"
              initial={{opacity: 0, y: 10}}
              animate={{opacity: 1, y: 0}}
              transition={{duration: 0.24, delay: 0.02, ease: DS_EASE}}
              whileTap={{scale: 0.96}}
              onClick={() => setMobileSection('money')}
              className="ds-glass-tile ds-glass-tile-emerald min-h-[112px] p-3.5 rounded-2xl text-left flex flex-col justify-between cursor-pointer"
            >
              <span className="ds-glass-tile-icon w-9 h-9 rounded-xl bg-emerald-600 text-white inline-flex items-center justify-center shadow-xs">
                <Wallet className="w-5 h-5" />
              </span>
              <div>
                <div className="text-sm font-black tracking-tight">Money &amp; Sales</div>
                <div className="text-[11px] font-bold opacity-80 tabular-nums">{formatPkr(metrics.cashInDrawerPkr)} drawer</div>
              </div>
            </motion.button>
            <motion.button
              type="button"
              initial={{opacity: 0, y: 10}}
              animate={{opacity: 1, y: 0}}
              transition={{duration: 0.24, delay: 0.06, ease: DS_EASE}}
              whileTap={{scale: 0.96}}
              onClick={() => setMobileSection('tables')}
              className="ds-glass-tile ds-glass-tile-slate min-h-[112px] p-3.5 rounded-2xl text-left flex flex-col justify-between cursor-pointer"
            >
              <span className="ds-glass-tile-icon w-9 h-9 rounded-xl bg-slate-800 dark:bg-slate-600 text-white inline-flex items-center justify-center shadow-xs">
                <UtensilsCrossed className="w-5 h-5" />
              </span>
              <div>
                <div className="text-sm font-black tracking-tight">Tables Grid</div>
                <div className="text-[11px] font-bold opacity-80 tabular-nums">{tableStats.occupied} occupied · {tableStats.free} free</div>
              </div>
            </motion.button>
            <motion.button
              type="button"
              initial={{opacity: 0, y: 10}}
              animate={{opacity: 1, y: 0}}
              transition={{duration: 0.24, delay: 0.1, ease: DS_EASE}}
              whileTap={{scale: 0.96}}
              onClick={() => setMobileSection('orders')}
              className="ds-glass-tile ds-glass-tile-terracotta min-h-[112px] p-3.5 rounded-2xl text-left flex flex-col justify-between cursor-pointer"
            >
              <span className="ds-glass-tile-icon w-9 h-9 rounded-xl bg-orange-700 text-white inline-flex items-center justify-center shadow-xs">
                <ChefHat className="w-5 h-5" />
              </span>
              <div>
                <div className="text-sm font-black tracking-tight">Orders</div>
                <div className="text-[11px] font-bold opacity-80 tabular-nums">{metrics.totalCount} today · {metrics.stages.ready} ready</div>
              </div>
            </motion.button>
            <motion.button
              type="button"
              initial={{opacity: 0, y: 10}}
              animate={{opacity: 1, y: 0}}
              transition={{duration: 0.24, delay: 0.14, ease: DS_EASE}}
              whileTap={{scale: 0.96}}
              onClick={() => setMobileSection('staff')}
              className="ds-glass-tile ds-glass-tile-cobalt min-h-[112px] p-3.5 rounded-2xl text-left flex flex-col justify-between cursor-pointer"
            >
              <span className="ds-glass-tile-icon w-9 h-9 rounded-xl bg-blue-600 text-white inline-flex items-center justify-center shadow-xs">
                <Users className="w-5 h-5" />
              </span>
              <div>
                <div className="text-sm font-black tracking-tight">Staff &amp; Riders</div>
                <div className="text-[11px] font-bold opacity-80 tabular-nums">{metrics.onlineRiders} riders live</div>
              </div>
            </motion.button>
          </div>
        )}

        {mobileSection === 'hub' && (
          <div className="grid grid-cols-3 gap-2">
            <button
              type="button"
              onClick={() => onNavigate('offers')}
              className="ds-glass-btn min-h-[46px] px-2 rounded-xl border border-[var(--ds-accent)]/35 bg-[var(--ds-accent-soft)] text-[var(--ds-accent-text)] text-xs font-extrabold cursor-pointer active:scale-[0.98]"
            >
              Offers ({metrics.activeOffersCount})
            </button>
            <button
              type="button"
              onClick={() => onNavigate('finance')}
              className="ds-glass-btn min-h-[46px] px-2 rounded-xl text-[var(--ds-text)] text-xs font-extrabold cursor-pointer active:scale-[0.98]"
            >
              Finance
            </button>
            <button
              type="button"
              onClick={() => onNavigate('access_control')}
              className="ds-glass-btn min-h-[46px] px-2 rounded-xl text-[var(--ds-text)] text-xs font-extrabold cursor-pointer active:scale-[0.98]"
            >
              Access
            </button>
          </div>
        )}
      </div>

      {/* Desktop Overview Header Strip */}
      <div className="hidden lg:flex bg-[var(--ds-surface)] border border-[var(--ds-border)] rounded-[var(--ds-radius-card)] p-4 lg:items-center justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2 flex-wrap">
            <h2 className="text-lg font-semibold text-[var(--ds-text)]">
              Overview
            </h2>
            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-lg border text-xs font-medium ${operationalStatus.tone}`}
            >
              <span className={`w-1.5 h-1.5 rounded-full ${operationalStatus.dot}`} />
              <span>{operationalStatus.label}</span>
            </span>
            <span className="text-xs text-[var(--ds-text-muted)]">
              {businessCycle.cycleLabel} · Closes {settings.dailyClosingTime || '12:00'}
            </span>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {canManageTables && (
            <button
              type="button"
              data-testid="dashboard-add-custom-sale-btn"
              onClick={() => setShowCustomSaleModal(true)}
              className="min-h-[36px] px-3 rounded-[var(--ds-radius-control)] bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Custom Sale</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => onNavigate('counter_monitor')}
            className="min-h-[36px] px-3 rounded-[var(--ds-radius-control)] bg-[var(--ds-primary)] text-[var(--ds-primary-text)] text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition"
          >
            <Monitor className="w-3.5 h-3.5" />
            <span>Live view</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('offers')}
            className="min-h-[36px] px-3 rounded-[var(--ds-radius-control)] bg-[var(--ds-surface-elevated)] border border-[var(--ds-border)] text-[var(--ds-text)] text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition"
          >
            <Tag className="w-3.5 h-3.5 text-[var(--ds-accent-text)]" />
            <span>Offers ({metrics.activeOffersCount})</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('access_control')}
            className="h-8 px-3 rounded-lg bg-white dark:bg-slate-800 border border-stone-200 dark:border-slate-700 hover:bg-stone-50 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition"
          >
            <KeyRound className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
            <span>Staff Access ({authorizedEmails.filter((e) => e.status === 'active').length})</span>
          </button>
        </div>
      </div>

      {/* Primary Financial & Business KPIs */}
      <div className={`${mobileSection === 'money' ? 'grid' : 'hidden lg:grid'} grid-cols-2 lg:grid-cols-5 gap-3`}>
        {/* Daily Revenue */}
        <div className="bg-white dark:bg-[var(--ds-surface)] border border-stone-200 dark:border-slate-800 rounded-xl p-4 shadow-xs ds-card-hover">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Daily Revenue</span>
            <TrendingUp className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
          </div>
          <div className="text-xl sm:text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white mt-1">
            {ordersSyncFailedEmpty ? '—' : formatPkr(metrics.grossSalesPkr)}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
            {ordersSyncFailedEmpty ? (
              <span className="text-red-600 dark:text-rose-400 font-semibold">Unavailable (sync failed)</span>
            ) : (
              <>
                Net: <strong className="text-emerald-600 dark:text-emerald-400">{formatPkr(metrics.netAfterExpensesPkr)}</strong> · Exp {formatPkr(todayExpensesPkr)}
                {todayCustomTotals.totalPkr > 0 ? ` · Custom +${formatPkr(todayCustomTotals.totalPkr)}` : ''}
              </>
            )}
          </div>
        </div>

        {/* Cash Collection & Drawer Balance */}
        <button
          type="button"
          onClick={() => onNavigate('finance')}
          className="text-left bg-white dark:bg-[var(--ds-surface)] border border-stone-200 dark:border-slate-800 hover:border-blue-400 dark:hover:border-blue-500/50 rounded-xl p-4 shadow-xs transition cursor-pointer"
        >
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Cash in Drawer</span>
            <Banknote className="w-4 h-4 text-amber-600 dark:text-amber-400" />
          </div>
          <div className="text-xl sm:text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white mt-1">
            {ordersSyncFailedEmpty ? '—' : formatPkr(metrics.cashInDrawerPkr)}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
            {ordersSyncFailedEmpty ? (
              <span className="text-red-600 dark:text-rose-400 font-semibold">Unavailable (sync failed)</span>
            ) : (
              <>
                Open {formatPkr(openingCashPkr)} · Cash {formatPkr(metrics.cashSalesPkr)} · Digital{' '}
                <strong className="text-slate-800 dark:text-slate-200">{formatPkr(metrics.onlineSalesPkr)}</strong>
              </>
            )}
          </div>
        </button>

        {/* Pending Payments */}
        <button
          type="button"
          onClick={() => onNavigate('orders')}
          className="text-left bg-white dark:bg-[var(--ds-surface)] border border-stone-200 dark:border-slate-800 hover:border-amber-400 dark:hover:border-amber-500/50 rounded-xl p-4 shadow-xs transition cursor-pointer"
        >
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Pending Payments</span>
            <CreditCard className={`w-4 h-4 ${metrics.pendingPaymentsPkr > 0 ? 'text-amber-600 dark:text-amber-400' : 'text-emerald-600'}`} />
          </div>
          <div className={`text-xl sm:text-2xl font-bold font-mono tabular-nums mt-1 ${metrics.pendingPaymentsPkr > 0 ? 'text-amber-700 dark:text-amber-300' : 'text-slate-900 dark:text-white'}`}>
            {ordersSyncFailedEmpty ? '—' : formatPkr(metrics.pendingPaymentsPkr)}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
            {ordersSyncFailedEmpty ? (
              <span className="text-red-600 dark:text-rose-400 font-semibold">Sync failed</span>
            ) : (
              `${metrics.pendingPaymentsCount} unpaid/partial order(s)`
            )}
          </div>
        </button>

        {/* Table Occupancy */}
        <div className="bg-white dark:bg-[var(--ds-surface)] border border-stone-200 dark:border-slate-800 rounded-xl p-4 shadow-xs">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Table Occupancy</span>
            <UtensilsCrossed className="w-4 h-4 text-amber-600 dark:text-amber-400" />
          </div>
          <div className="text-xl sm:text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white mt-1">
            {tablesSyncFailedEmpty ? (
              '—'
            ) : (
              <>
                {metrics.occupiedTables.length}
                <span className="text-sm font-semibold text-slate-400"> / {tables.length}</span>
              </>
            )}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
            {tablesSyncFailedEmpty ? (
              <span className="text-red-600 dark:text-rose-400 font-semibold">Tables unavailable</span>
            ) : (
              `${occupancyPct}% occupied · ${Math.max(0, tables.length - metrics.occupiedTables.length)} free`
            )}
          </div>
        </div>

        {/* Active Daily Offers */}
        <button
          type="button"
          onClick={() => onNavigate('offers')}
          className="col-span-2 lg:col-span-1 text-left bg-gradient-to-br from-amber-50 to-white dark:from-amber-500/15 dark:to-[var(--ds-surface)] border border-amber-200 dark:border-amber-500/35 hover:border-amber-400 rounded-xl p-4 shadow-xs transition cursor-pointer"
        >
          <div className="flex items-center justify-between text-xs text-amber-800 dark:text-amber-300 font-semibold">
            <span>Active Daily Offers</span>
            <Tag className="w-4 h-4 text-amber-600 dark:text-amber-400" />
          </div>
          <div className="text-xl sm:text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white mt-1">
            {metrics.activeOffersCount}
            <span className="text-xs font-sans font-medium text-slate-500 dark:text-slate-400 ml-1.5">
              live
            </span>
          </div>
          <div className="text-[11px] text-amber-800/80 dark:text-amber-200/80 mt-1">
            {metrics.scheduledOffersCount} scheduled · {dailyOffers.length} total
          </div>
        </button>
      </div>

      {/* Complete Order Pipeline KPIs: Total | New | Preparing | Ready | Dispatched | Completed | Cancelled */}
      <div className={`${mobileSection === 'orders' ? 'block' : 'hidden lg:block'} bg-white dark:bg-[var(--ds-surface)] border border-stone-200 dark:border-slate-800 rounded-xl p-4 shadow-xs space-y-3`}>
        <div className="flex items-center justify-between flex-wrap gap-2">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
            <ChefHat className="w-4 h-4 text-amber-600 dark:text-amber-400" />
            <span>Live Order Pipeline Breakdown (Today)</span>
          </h3>
          <div className="flex items-center gap-3 text-xs">
            {(metrics.bumpedCount > 0 || metrics.failedPrints > 0) && (
              <span className="inline-flex items-center gap-1 text-red-600 dark:text-rose-400 font-semibold">
                <AlertTriangle className="w-3.5 h-3.5" />
                {metrics.bumpedCount} Bumped · {metrics.failedPrints} Print Errors
              </span>
            )}
            <button
              type="button"
              onClick={() => onNavigate('orders')}
              className="font-semibold text-amber-700 dark:text-amber-400 hover:underline cursor-pointer"
            >
              Inspect All Orders →
            </button>
          </div>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5">
          {[
            {
              key: 'total',
              label: 'TOTAL ORDERS',
              count: metrics.totalCount,
              cls: 'bg-slate-900 text-white border-slate-800 dark:bg-amber-500 dark:text-slate-950 dark:border-amber-400',
            },
            {
              key: 'new',
              label: 'NEW',
              count: metrics.stages.new,
              cls: 'bg-amber-50 border-amber-200 text-amber-900 dark:bg-amber-500/15 dark:border-amber-500/35 dark:text-amber-200',
            },
            {
              key: 'preparing',
              label: 'PREPARING',
              count: metrics.stages.preparing,
              cls: 'bg-blue-50 border-blue-200 text-blue-900 dark:bg-blue-500/15 dark:border-blue-500/35 dark:text-blue-200',
            },
            {
              key: 'ready',
              label: 'READY',
              count: metrics.stages.ready,
              cls: 'bg-emerald-50 border-emerald-200 text-emerald-900 dark:bg-emerald-500/15 dark:border-emerald-500/35 dark:text-emerald-200',
            },
            {
              key: 'dispatched',
              label: 'DISPATCHED',
              count: metrics.dispatchedCount,
              cls: 'bg-indigo-50 border-indigo-200 text-indigo-900 dark:bg-indigo-500/15 dark:border-indigo-500/35 dark:text-indigo-200',
            },
            {
              key: 'completed',
              label: 'COMPLETED',
              count: metrics.stages.completed,
              cls: 'bg-stone-50 border-stone-200 text-slate-900 dark:bg-slate-800 dark:border-slate-700 dark:text-slate-100',
            },
            {
              key: 'cancelled',
              label: 'CANCELLED',
              count: metrics.cancelledCount,
              cls: 'bg-red-50 border-red-200 text-red-900 dark:bg-rose-500/15 dark:border-rose-500/35 dark:text-rose-200',
            },
          ].map((st, idx) => (
            <motion.button
              key={st.key}
              type="button"
              initial={{opacity: 0, y: 8}}
              animate={{opacity: 1, y: 0}}
              transition={{duration: 0.22, delay: idx * 0.03, ease: DS_EASE}}
              whileHover={{y: -2}}
              whileTap={{scale: 0.97}}
              onClick={() => onNavigate('orders')}
              className={`rounded-xl border p-3 text-left transition-shadow hover:shadow-md cursor-pointer ${st.cls}`}
            >
              <div className="text-[10px] font-bold uppercase tracking-wider opacity-80">{st.label}</div>
              <div className="text-2xl font-bold tabular-nums mt-1">
                {ordersSyncFailedEmpty ? '—' : st.count}
              </div>
            </motion.button>
          ))}
        </div>
      </div>

      {/* Counter Activity | Waiter Activity | Rider Activity Side-by-Side Monitor */}
      <div className={`${mobileSection === 'staff' ? 'grid' : 'hidden lg:grid'} grid-cols-1 md:grid-cols-3 gap-3`}>
        <button
          type="button"
          onClick={() => onNavigate('counter_monitor')}
          className="text-left bg-white dark:bg-[var(--ds-surface)] border border-stone-200 dark:border-slate-800 hover:border-amber-400 dark:hover:border-amber-500/50 rounded-xl p-4 shadow-xs transition cursor-pointer space-y-2"
        >
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-900 dark:text-amber-300 uppercase">
              <Monitor className="w-4 h-4 text-amber-600 dark:text-amber-400" />
              Counter Activity
            </span>
            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
              <Radio className="w-3 h-3" />
              {metrics.onlineCounterDevices} live
            </span>
          </div>
          <div className="flex items-baseline justify-between">
            <div>
              <div className="text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
                {metrics.counterOrders.length}{' '}
                <span className="text-xs font-medium text-slate-500 dark:text-slate-400">POS created</span>
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400">
                {metrics.counterManagedCount} total orders processed today
              </div>
            </div>
            <div className="text-right font-mono font-bold text-sm text-slate-900 dark:text-white">
              {formatPkr(
                metrics.counterOrders
                  .filter((o) => o.status !== 'cancelled')
                  .reduce((s, o) => s + (Number(o.totalPkr) || 0), 0),
              )}
            </div>
          </div>
          <div className="pt-1 text-[11px] font-semibold text-amber-700 dark:text-amber-400 inline-flex items-center gap-1">
            <span>Inspect Counter Staff, Orders &amp; Prints</span>
            <ArrowRight className="w-3 h-3" />
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('counter_monitor')}
          className="text-left bg-white dark:bg-[var(--ds-surface)] border border-stone-200 dark:border-slate-800 hover:border-amber-400 dark:hover:border-amber-500/50 rounded-xl p-4 shadow-xs transition cursor-pointer space-y-2"
        >
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 text-xs font-bold text-amber-800 dark:text-amber-300 uppercase">
              <Users className="w-4 h-4 text-amber-600 dark:text-amber-400" />
              Waiter Activity
            </span>
            <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
              {metrics.onlineWaiterDevices} live · {waiters.filter((w) => w.status === 'approved').length} approved
            </span>
          </div>
          <div className="flex items-baseline justify-between">
            <div>
              <div className="text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
                {metrics.waiterOrders.length}{' '}
                <span className="text-xs font-medium text-slate-500 dark:text-slate-400">table orders</span>
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400">
                {metrics.occupiedTables.length} / {tables.length} tables currently occupied
              </div>
            </div>
            <div className="text-right font-mono font-bold text-sm text-slate-900 dark:text-white">
              {formatPkr(
                metrics.waiterOrders
                  .filter((o) => o.status !== 'cancelled')
                  .reduce((s, o) => s + (Number(o.totalPkr) || 0), 0),
              )}
            </div>
          </div>
          <div className="pt-1 text-[11px] font-semibold text-amber-700 dark:text-amber-400 inline-flex items-center gap-1">
            <span>Inspect Per-Waiter Counts &amp; Tables</span>
            <ArrowRight className="w-3 h-3" />
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('riders')}
          className="text-left bg-white dark:bg-[var(--ds-surface)] border border-stone-200 dark:border-slate-800 hover:border-emerald-400 dark:hover:border-emerald-500/50 rounded-xl p-4 shadow-xs transition cursor-pointer space-y-2"
        >
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-700 dark:text-emerald-400 uppercase">
              <Truck className="w-4 h-4" />
              Rider Activity &amp; Online
            </span>
            <span className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
              {metrics.onlineRiders} / {riders.length} online
            </span>
          </div>
          <div className="flex items-baseline justify-between">
            <div>
              <div className="text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
                {metrics.activeDeliveries}{' '}
                <span className="text-xs font-medium text-slate-500 dark:text-slate-400">active jobs</span>
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400">
                {metrics.completedDeliveriesToday} delivered · {metrics.onlineOrders.length} web/WA orders
              </div>
            </div>
            <div className="text-right font-mono font-bold text-sm text-slate-900 dark:text-white">
              {formatPkr(metrics.codPendingPkr)}
              <div className="text-[10px] font-sans font-medium text-slate-500 dark:text-slate-400">COD Held</div>
            </div>
          </div>
          <div className="pt-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 inline-flex items-center gap-1">
            <span>Inspect Riders, GPS &amp; COD Handover</span>
            <ArrowRight className="w-3 h-3" />
          </div>
        </button>
      </div>

      {/* Live Grid Floor & Table Management Monitor */}
      <div
        className={`${mobileSection === 'tables' ? 'block' : 'hidden lg:block'} bg-white dark:bg-[var(--ds-surface)] border border-stone-200 dark:border-slate-800 rounded-2xl p-4 shadow-xs space-y-3`}
        data-testid="admin-3d-floor-section"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <UtensilsCrossed className="w-4 h-4 text-amber-600 dark:text-amber-400" />
              <span>3D Restaurant Floor &amp; Table Monitor</span>
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              {tableStats.free} free · {tableStats.occupied} occupied · {tableStats.reserved} reserved ·{' '}
              {tableStats.cleaning} cleaning
              {tableStats.orphan > 0 ? ` · ${tableStats.orphan} orphan` : ''} across {floors.length || 1} floor(s)
            </p>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            {canManageTables && (
              <button
                type="button"
                onClick={() => setCustomizerState({mode: 'create'})}
                className="min-h-[34px] px-3 rounded-xl bg-slate-900 dark:bg-amber-500 text-white dark:text-slate-950 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer hover:opacity-95 transition"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add 3D Table</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => onNavigate('counter_monitor')}
              className="min-h-[34px] px-3 rounded-xl border border-stone-200 dark:border-slate-700 bg-stone-50 dark:bg-slate-800/70 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-stone-100 dark:hover:bg-slate-800 cursor-pointer transition"
            >
              Counter Monitor →
            </button>
          </div>
        </div>

        <TableFloorPlan
          tables={resolvedTables}
          floors={floors}
          selectedTableId={selectedInspectorTableId}
          onSelectTable={(st) => setSelectedInspectorTableId(st.table.id)}
          defaultViewMode="grid"
          persistKey="admin_tables"
          canEditLayout={canManageTables}
          onSaveTablePosition={handleSaveAdminTablePosition}
          onResetFloorLayout={handleResetAdminFloorLayout}
          showFinancialTotal={true}
          showReservationDetails={true}
          emptySlot={
            <div className="text-xs text-slate-500 py-6 text-center">
              No dining tables configured yet. Add a 3D table or seed floors in Settings.
            </div>
          }
        />
      </div>

      {/* Latest Activity Stream */}
      <div className={`${mobileSection === 'orders' ? 'grid' : 'hidden lg:grid'} grid-cols-1 gap-4`}>
        <div className="bg-white dark:bg-[var(--ds-surface)] border border-stone-200 dark:border-slate-800 rounded-xl p-4 shadow-xs space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
              <Clock className="w-4 h-4 text-amber-600 dark:text-amber-400" />
              <span>Latest Orders Stream</span>
            </h3>
            <button
              type="button"
              onClick={() => onNavigate('orders')}
              className="text-xs font-semibold text-amber-700 dark:text-amber-400 hover:underline cursor-pointer"
            >
              All ({orders.length})
            </button>
          </div>
          {todayOrders.length === 0 ? (
            <div className="text-xs text-slate-500 py-6 text-center">No orders recorded in today&apos;s business cycle yet.</div>
          ) : (
            <div className="divide-y divide-stone-200 dark:divide-slate-800 max-h-80 overflow-y-auto">
              {todayOrders.slice(0, 12).map((o) => (
                <div key={o.id} className="py-2 flex items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <div className="font-mono font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                      <span>{o.orderNumber}</span>
                      <span className="px-1.5 py-0.5 rounded bg-stone-100 dark:bg-slate-800 font-sans text-[10px] font-semibold uppercase text-slate-700 dark:text-slate-300">
                        {o.status}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                      {String(o.channel || 'pos_walkin').replace(/_/g, ' ')} · {o.tableLabel || o.customerName || o.orderType || 'order'} · {formatKarachiTime(o.createdAt)}
                    </div>
                  </div>
                  <div className="font-mono font-bold text-slate-900 dark:text-white shrink-0">
                    {formatPkr(o.totalPkr)}
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Quick Jump Footer */}
          <div className="pt-2 border-t border-stone-200 dark:border-slate-800 flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => onNavigate('offers')}
              className="h-7 px-2.5 rounded-lg bg-amber-50 dark:bg-amber-500/15 border border-amber-200 dark:border-amber-500/35 text-[11px] font-semibold text-amber-800 dark:text-amber-300 inline-flex items-center gap-1 cursor-pointer"
            >
              <Tag className="w-3 h-3" />
              <span>Offers ({metrics.activeOffersCount})</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('riders')}
              className="h-7 px-2.5 rounded-lg bg-stone-50 dark:bg-slate-800 border border-stone-200 dark:border-slate-700 text-[11px] font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1 cursor-pointer"
            >
              <Truck className="w-3 h-3 text-amber-600 dark:text-amber-400" />
              <span>Riders ({riders.length})</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('kds')}
              className="h-7 px-2.5 rounded-lg bg-stone-50 dark:bg-slate-800 border border-stone-200 dark:border-slate-700 text-[11px] font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1 cursor-pointer"
            >
              <Printer className="w-3 h-3 text-amber-600 dark:text-amber-400" />
              <span>Print Logs ({printJobs.length})</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('finance')}
              className="h-7 px-2.5 rounded-lg bg-stone-50 dark:bg-slate-800 border border-stone-200 dark:border-slate-700 text-[11px] font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1 cursor-pointer"
            >
              <Wallet className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
              <span>Finance</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('daily_reports')}
              className="h-7 px-2.5 rounded-lg bg-stone-50 dark:bg-slate-800 border border-stone-200 dark:border-slate-700 text-[11px] font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1 cursor-pointer"
            >
              <CheckCircle2 className="w-3 h-3 text-slate-500" />
              <span>Daily Archive</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('orders')}
              className="h-7 px-2.5 rounded-lg bg-stone-50 dark:bg-slate-800 border border-stone-200 dark:border-slate-700 text-[11px] font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1 cursor-pointer"
            >
              <Store className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
              <span>Online ({metrics.onlineOrders.length})</span>
            </button>
          </div>
        </div>
      </div>

      {/* Admin 3D Table Inspector Modal */}
      {inspectedTableState && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label={`Inspect Table ${inspectedTableState.table.number}`}
          onClick={() => setSelectedInspectorTableId(null)}
        >
          <div
            className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-700 shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-stone-200 dark:border-slate-800 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <h4 className="text-sm font-extrabold text-slate-900 dark:text-white truncate">
                  Table {inspectedTableState.table.number}
                  {inspectedTableState.table.label ? ` · ${inspectedTableState.table.label}` : ''}
                </h4>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  {inspectedTableState.table.floorName || 'Main Hall'} · {inspectedTableState.table.seats} seats ·{' '}
                  {inspectedTableState.table.shape === 'round' ? 'Round' : 'Square'} 3D
                </p>
              </div>
              <button
                type="button"
                aria-label="Close table inspector"
                onClick={() => setSelectedInspectorTableId(null)}
                className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-500 hover:bg-stone-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 space-y-4">
              <div className="rounded-2xl bg-stone-50 dark:bg-slate-950 border border-stone-200 dark:border-slate-800 py-4 flex flex-col items-center justify-center gap-2">
                <Table3DRenderer
                  tableNumberLabel={`T${inspectedTableState.table.number}`}
                  centerSubtext={
                    inspectedTableState.activeOrder
                      ? inspectedTableState.activeOrder.orderNumber
                      : `${inspectedTableState.table.seats} seats`
                  }
                  shape={inspectedTableState.table.shape}
                  seats={inspectedTableState.table.seats}
                  status={inspectedTableState.visualStatus}
                  stageSize={164}
                  rotationDeg={inspectedTableState.table.rotationDeg || 0}
                  isPreview
                />
                <div className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
                  Status: {inspectedTableState.visualStatus}
                </div>
              </div>

              {inspectedTableState.activeOrder ? (
                <div className="rounded-xl border border-rose-200 dark:border-rose-900/60 bg-rose-50/70 dark:bg-rose-950/25 p-3 space-y-1 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-extrabold text-slate-900 dark:text-white">
                      {inspectedTableState.activeOrder.orderNumber}
                    </span>
                    <span className="font-mono font-extrabold text-rose-700 dark:text-rose-300 tabular-nums">
                      {formatPkr(inspectedTableState.activeOrder.totalPkr)}
                    </span>
                  </div>
                  <div className="text-slate-600 dark:text-slate-300">
                    {inspectedTableState.activeOrder.items.length} item(s) ·{' '}
                    {inspectedTableState.activeOrder.guestCount || inspectedTableState.table.guestCount || 1} guest(s) ·{' '}
                    {inspectedTableState.activeOrder.serverName || inspectedTableState.table.serverName || 'Waiter'}
                  </div>
                  {inspectedTableState.elapsedMinutes > 0 && (
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      Elapsed dining time: {inspectedTableState.elapsedMinutes} min
                    </div>
                  )}
                </div>
              ) : inspectedTableState.visualStatus === 'reserved' ? (
                <div className="rounded-xl border border-blue-200 dark:border-blue-900/60 bg-blue-50/70 dark:bg-blue-950/25 p-3 text-xs space-y-0.5">
                  <div className="font-bold text-blue-900 dark:text-blue-200">
                    Reserved
                    {inspectedTableState.table.reservedFor?.guestName
                      ? ` · ${inspectedTableState.table.reservedFor.guestName}`
                      : ''}
                  </div>
                  <div className="text-blue-800/80 dark:text-blue-300/80">
                    Party of {inspectedTableState.table.reservedFor?.partySize || inspectedTableState.table.seats}
                    {inspectedTableState.table.reservedFor?.time
                      ? ` · ${inspectedTableState.table.reservedFor.time}`
                      : ''}
                  </div>
                </div>
              ) : (
                <div className="text-xs text-slate-600 dark:text-slate-300">
                  {inspectedTableState.visualStatus === 'orphan'
                    ? 'Orphan order link detected — open Counter Monitor to safely repair.'
                    : inspectedTableState.visualStatus === 'cleaning'
                      ? 'Table is marked for cleaning before seating the next party.'
                      : 'Table is free and ready for immediate seating.'}
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2 pt-1">
                {canManageTables && (
                  <button
                    type="button"
                    onClick={() => {
                      const target = inspectedTableState.table;
                      setSelectedInspectorTableId(null);
                      setCustomizerState({mode: 'edit', table: target});
                    }}
                    className="flex-1 min-h-[38px] px-3 rounded-xl bg-slate-900 dark:bg-amber-500 text-white dark:text-slate-950 text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                    <span>Edit 3D Table</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setSelectedInspectorTableId(null);
                    onNavigate('orders');
                  }}
                  className="min-h-[38px] px-3 rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  View Orders
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedInspectorTableId(null);
                    onNavigate('counter_monitor');
                  }}
                  className="min-h-[38px] px-3 rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  Counter Monitor
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Create / Edit 3D Table Customizer Modal */}
      {customizerState && (
        <TableCustomizerModal
          open={true}
          mode={customizerState.mode}
          initialTable={customizerState.mode === 'edit' ? customizerState.table : null}
          existingTables={tables}
          floors={floors}
          canDelete={canManageTables}
          isOccupied={
            customizerState.mode === 'edit'
              ? Boolean(
                  resolvedTables.find((st) => st.table.id === customizerState.table.id)
                    ?.visualStatus === 'occupied' ||
                    resolvedTables.find((st) => st.table.id === customizerState.table.id)
                      ?.activeOrder,
                )
              : false
          }
          onClose={() => setCustomizerState(null)}
          onSaveCreate={handleCreateAdminTable}
          onSaveEdit={handleEditAdminTable}
          onDelete={handleDeleteAdminTable}
        />
      )}

      <CustomSaleModal
        open={showCustomSaleModal}
        defaultDateKey={todayKey}
        actorEmail={user?.email || 'admin'}
        onClose={() => setShowCustomSaleModal(false)}
        onSave={handleSaveDashboardCustomSale}
      />
    </div>
  );
};
