import React, {useMemo} from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Banknote,
  CheckCircle2,
  ChefHat,
  Clock,
  CreditCard,
  KeyRound,
  Monitor,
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
} from 'lucide-react';
import {useAdminData} from '../context/AdminDataContext';
import {formatKarachiTime, formatPkr, toSafeDate} from '../lib/format';
import {getOfferStatusLabel} from '../lib/offers';
import {resolveCounterBoardStage} from '../lib/orderStateMachine';
import {computeAccurateDailyRevenue} from '../lib/revenueAccuracy';
import type {AdminTab, OrderRecord} from '../types';

interface DashboardViewProps {
  onNavigate: (tab: AdminTab) => void;
}

export const DashboardView: React.FC<DashboardViewProps> = ({onNavigate}) => {
  const {
    orders,
    tables,
    floors,
    waiters,
    riders,
    riderAssignments,
    printJobs,
    expenses,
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
  } = useAdminData();

  const nonDeletedOrders = useMemo(() => orders.filter((o) => !o.deletedAt), [orders]);

  const cycleStartMs = useMemo(
    () => toSafeDate(businessCycle.effectiveStartIso)?.getTime() ?? 0,
    [businessCycle.effectiveStartIso],
  );

  const revenueSummary = useMemo(
    () => computeAccurateDailyRevenue(nonDeletedOrders, businessCycle.effectiveStartIso),
    [nonDeletedOrders, businessCycle.effectiveStartIso],
  );
  const todayOrders = revenueSummary.dailyOrders;
  const visiblePipelineOrders = revenueSummary.visiblePipelineOrders;

  const todayExpensesPkr = useMemo(
    () =>
      expenses
        .filter((e) => (toSafeDate(e.createdAt)?.getTime() ?? 0) >= cycleStartMs)
        .reduce((sum, e) => sum + (Number(e.amountPkr) || 0), 0),
    [expenses, cycleStartMs],
  );

  const metrics = useMemo(() => {
    const nowMs = Date.now();
    const validOrdersCount = revenueSummary.validOrdersCount;
    const grossSalesPkr = revenueSummary.verifiedRevenuePkr;
    const cashSalesPkr = revenueSummary.cashCollectedPkr;
    const onlineSalesPkr = revenueSummary.onlineCollectedPkr;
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

    const occupiedTables = tables.filter((t) => t.status === 'occupied');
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
    orders,
    printJobs,
    riderAssignments,
    tables,
    deviceSyncStates,
    riders,
    dailyOffers,
    cycleStartMs,
  ]);

  const activeOrdersByTableId = useMemo(() => {
    const map = new Map<string, OrderRecord>();
    for (const o of orders) {
      if (o.tableId && !['completed', 'cancelled'].includes(o.status)) {
        map.set(o.tableId, o);
      }
    }
    return map;
  }, [orders]);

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
    (lastSyncError || ordersCacheStatus === 'loading_initial') && nonDeletedOrders.length === 0,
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
              <strong className="font-bold">Supabase Sync Failed — numbers below are NOT confirmed live.</strong>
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

      {/* Master Control Center Header Strip + Restaurant Operational Status */}
      <div className="bg-white dark:bg-[#0F1623] border border-stone-200 dark:border-slate-800 rounded-xl p-4 shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md bg-amber-50 dark:bg-amber-500/15 border border-amber-200 dark:border-amber-500/35 text-amber-800 dark:text-amber-300 text-[11px] font-bold uppercase tracking-wide">
              <Activity className="w-3 h-3" />
              Master Control Center
            </span>
            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md border text-[11px] font-bold ${operationalStatus.tone}`}
            >
              <span className={`w-1.5 h-1.5 rounded-full ${operationalStatus.dot}`} />
              <span>{operationalStatus.label}</span>
            </span>
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Cycle: <strong className="text-slate-900 dark:text-white">{businessCycle.cycleLabel}</strong> (Closes{' '}
              {settings.dailyClosingTime || '12:00'})
            </span>
          </div>
          <h2 className="text-base font-bold text-slate-900 dark:text-white">
            {settings.name} — Live Operations Oversight
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Real-time monitoring across Counter POS, Waiter Tables, Kitchen KDS, Delivery Riders, Daily Offers, and Staff Access.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => onNavigate('counter_monitor')}
            className="h-8 px-3 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-amber-500 dark:hover:bg-amber-400 text-white dark:text-slate-950 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition"
          >
            <Monitor className="w-3.5 h-3.5" />
            <span>Operations Monitor</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('offers')}
            className="h-8 px-3 rounded-lg bg-amber-50 hover:bg-amber-100 dark:bg-amber-500/15 dark:hover:bg-amber-500/25 border border-amber-300 dark:border-amber-500/40 text-amber-900 dark:text-amber-200 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition"
          >
            <Tag className="w-3.5 h-3.5" />
            <span>Daily Offers ({metrics.activeOffersCount})</span>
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
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        {/* Daily Revenue */}
        <div className="bg-white dark:bg-[#0F1623] border border-stone-200 dark:border-slate-800 rounded-xl p-4 shadow-xs">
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
              </>
            )}
          </div>
        </div>

        {/* Cash Collection */}
        <div className="bg-white dark:bg-[#0F1623] border border-stone-200 dark:border-slate-800 rounded-xl p-4 shadow-xs">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Cash Collection</span>
            <Banknote className="w-4 h-4 text-amber-600 dark:text-amber-400" />
          </div>
          <div className="text-xl sm:text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white mt-1">
            {ordersSyncFailedEmpty ? '—' : formatPkr(metrics.cashSalesPkr)}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
            {ordersSyncFailedEmpty ? (
              <span className="text-red-600 dark:text-rose-400 font-semibold">Unavailable (sync failed)</span>
            ) : (
              <>
                Digital: <strong className="text-slate-800 dark:text-slate-200">{formatPkr(metrics.onlineSalesPkr)}</strong> · COD Held {formatPkr(metrics.codPendingPkr)}
              </>
            )}
          </div>
        </div>

        {/* Pending Payments */}
        <button
          type="button"
          onClick={() => onNavigate('orders')}
          className="text-left bg-white dark:bg-[#0F1623] border border-stone-200 dark:border-slate-800 hover:border-amber-400 dark:hover:border-amber-500/50 rounded-xl p-4 shadow-xs transition cursor-pointer"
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
        <div className="bg-white dark:bg-[#0F1623] border border-stone-200 dark:border-slate-800 rounded-xl p-4 shadow-xs">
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
          className="col-span-2 lg:col-span-1 text-left bg-gradient-to-br from-amber-50 to-white dark:from-amber-500/15 dark:to-[#0F1623] border border-amber-200 dark:border-amber-500/35 hover:border-amber-400 rounded-xl p-4 shadow-xs transition cursor-pointer"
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
      <div className="bg-white dark:bg-[#0F1623] border border-stone-200 dark:border-slate-800 rounded-xl p-4 shadow-xs space-y-3">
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
          ].map((st) => (
            <button
              key={st.key}
              type="button"
              onClick={() => onNavigate('orders')}
              className={`rounded-xl border p-3 text-left transition hover:opacity-90 cursor-pointer ${st.cls}`}
            >
              <div className="text-[10px] font-bold uppercase tracking-wider opacity-80">{st.label}</div>
              <div className="text-2xl font-bold tabular-nums mt-1">
                {ordersSyncFailedEmpty ? '—' : st.count}
              </div>
            </button>
          ))}
        </div>
      </div>

      {/* Counter Activity | Waiter Activity | Rider Activity Side-by-Side Monitor */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <button
          type="button"
          onClick={() => onNavigate('counter_monitor')}
          className="text-left bg-white dark:bg-[#0F1623] border border-stone-200 dark:border-slate-800 hover:border-amber-400 dark:hover:border-amber-500/50 rounded-xl p-4 shadow-xs transition cursor-pointer space-y-2"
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
          className="text-left bg-white dark:bg-[#0F1623] border border-stone-200 dark:border-slate-800 hover:border-amber-400 dark:hover:border-amber-500/50 rounded-xl p-4 shadow-xs transition cursor-pointer space-y-2"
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
          className="text-left bg-white dark:bg-[#0F1623] border border-stone-200 dark:border-slate-800 hover:border-emerald-400 dark:hover:border-emerald-500/50 rounded-xl p-4 shadow-xs transition cursor-pointer space-y-2"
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

      {/* Read-Only Floor & Table Occupancy Monitor + Latest Activity */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-7 bg-white dark:bg-[#0F1623] border border-stone-200 dark:border-slate-800 rounded-xl p-4 shadow-xs space-y-3">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Live Floor &amp; Table Status (Read-Only Monitor)
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {metrics.occupiedTables.length} occupied · {tables.length - metrics.occupiedTables.length} free across{' '}
                {floors.length || 1} floor(s)
              </p>
            </div>
            <span className="text-[10px] font-semibold uppercase px-2 py-0.5 rounded bg-stone-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
              Waiter / Counter Controlled
            </span>
          </div>

          {tables.length === 0 ? (
            <div className="text-xs text-slate-500 py-6 text-center">No dining tables configured yet.</div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2">
              {tables.map((tbl) => {
                const activeOrder = activeOrdersByTableId.get(tbl.id);
                const occupied = tbl.status === 'occupied' || Boolean(activeOrder);
                return (
                  <div
                    key={tbl.id}
                    className={`rounded-xl border p-2.5 text-xs ${
                      occupied
                        ? 'bg-amber-50/75 dark:bg-amber-500/10 border-amber-300 dark:border-amber-500/40'
                        : 'bg-stone-50/80 dark:bg-slate-800/40 border-stone-200 dark:border-slate-800'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="font-bold text-slate-900 dark:text-white">Table {tbl.number}</span>
                      <span
                        className={`px-1.5 py-0.5 rounded text-[9px] font-bold uppercase ${
                          occupied
                            ? 'bg-amber-200/80 text-amber-900 dark:bg-amber-500/30 dark:text-amber-200'
                            : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-300'
                        }`}
                      >
                        {occupied ? 'Occupied' : 'Free'}
                      </span>
                    </div>
                    {occupied ? (
                      <div className="mt-1.5 space-y-0.5 text-[11px] text-slate-700 dark:text-slate-300">
                        <div className="font-mono font-bold text-slate-900 dark:text-white">
                          {activeOrder ? formatPkr(activeOrder.totalPkr) : 'Active'}
                        </div>
                        <div className="truncate text-slate-500 dark:text-slate-400">
                          {tbl.serverName || activeOrder?.serverName || 'Waiter'} · {tbl.guestCount || activeOrder?.guestCount || 1}g
                        </div>
                      </div>
                    ) : (
                      <div className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                        {tbl.seats} seats · {tbl.floorName || 'Main Hall'}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="lg:col-span-5 bg-white dark:bg-[#0F1623] border border-stone-200 dark:border-slate-800 rounded-xl p-4 shadow-xs space-y-3">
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
    </div>
  );
};
