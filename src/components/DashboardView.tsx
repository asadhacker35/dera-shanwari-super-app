import React, {useMemo} from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ChefHat,
  Clock,
  KeyRound,
  Monitor,
  Printer,
  Store,
  TrendingUp,
  Truck,
  Users,
  Wallet,
} from 'lucide-react';
import {useAdminData} from '../context/AdminDataContext';
import {formatKarachiTime, formatPkr, toSafeDate} from '../lib/format';
import {resolveCounterBoardStage} from '../lib/orderStateMachine';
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
    businessCycle,
    settings,
  } = useAdminData();

  const cycleStartMs = useMemo(
    () => toSafeDate(businessCycle.effectiveStartIso)?.getTime() ?? 0,
    [businessCycle.effectiveStartIso],
  );

  const todayOrders = useMemo(
    () => orders.filter((o) => (toSafeDate(o.createdAt)?.getTime() ?? 0) >= cycleStartMs),
    [orders, cycleStartMs],
  );

  const todayExpensesPkr = useMemo(
    () =>
      expenses
        .filter((e) => (toSafeDate(e.createdAt)?.getTime() ?? 0) >= cycleStartMs)
        .reduce((sum, e) => sum + (Number(e.amountPkr) || 0), 0),
    [expenses, cycleStartMs],
  );

  const metrics = useMemo(() => {
    const validOrders = todayOrders.filter((o) => o.status !== 'cancelled');
    const grossSalesPkr = validOrders.reduce((s, o) => s + (Number(o.totalPkr) || 0), 0);

    let cashSalesPkr = 0;
    let onlineSalesPkr = 0;
    const stages = {new: 0, preparing: 0, ready: 0, delivery: 0, completed: 0};

    const counterOrders: OrderRecord[] = [];
    const waiterOrders: OrderRecord[] = [];
    const onlineOrders: OrderRecord[] = [];

    for (const o of todayOrders) {
      const stage = resolveCounterBoardStage(o);
      if (stage !== 'exception') stages[stage] += 1;

      if (o.channel === 'waiter_app') {
        waiterOrders.push(o);
      } else if (o.channel === 'customer_web' || o.channel === 'whatsapp') {
        onlineOrders.push(o);
      } else {
        counterOrders.push(o);
      }

      if (o.status !== 'cancelled') {
        const m = (o.paymentMethod || 'Cash').toLowerCase();
        if (m.includes('cash') || m.includes('cod')) {
          cashSalesPkr += Number(o.totalPkr) || 0;
        } else {
          onlineSalesPkr += Number(o.totalPkr) || 0;
        }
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
    const codPendingPkr = riderAssignments
      .filter((a) => ['with_rider', 'submitted_by_rider', 'disputed'].includes(a.cashHandoverStatus || ''))
      .reduce((s, a) => s + (Number(a.collectedCashPkr ?? a.totalPkr) || 0), 0);

    const occupiedTables = tables.filter((t) => t.status === 'occupied');
    const onlineCounterDevices = deviceSyncStates.filter((d) => d.appRole === 'counter' && d.isOnline).length;
    const onlineWaiterDevices = deviceSyncStates.filter((d) => d.appRole === 'waiter' && d.isOnline).length;
    const onlineRiders = riders.filter((r) => r.isOnline).length;

    return {
      totalCount: todayOrders.length,
      validCount: validOrders.length,
      cancelledCount: todayOrders.length - validOrders.length,
      grossSalesPkr,
      cashSalesPkr,
      onlineSalesPkr,
      netAfterExpensesPkr: grossSalesPkr - todayExpensesPkr,
      stages,
      counterOrders,
      counterManagedCount,
      waiterOrders,
      onlineOrders,
      bumpedCount,
      failedPrints,
      activeDeliveries,
      codPendingPkr,
      occupiedTables,
      onlineCounterDevices,
      onlineWaiterDevices,
      onlineRiders,
    };
  }, [todayOrders, todayExpensesPkr, orders, printJobs, riderAssignments, tables, deviceSyncStates, riders]);

  const activeOrdersByTableId = useMemo(() => {
    const map = new Map<string, OrderRecord>();
    for (const o of orders) {
      if (o.tableId && !['completed', 'cancelled'].includes(o.status)) {
        map.set(o.tableId, o);
      }
    }
    return map;
  }, [orders]);

  return (
    <div className="space-y-4">
      {/* Monitoring Mode Header Strip */}
      <div className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-xl p-4 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="space-y-0.5">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-blue-50 dark:bg-blue-500/15 text-[#2563EB] dark:text-blue-300 text-[11px] font-bold uppercase">
              <Activity className="w-3 h-3" />
              Admin Monitoring Mode
            </span>
            <span className="text-xs font-medium text-[#667085] dark:text-slate-400">
              Business Day: <strong className="text-[#172033] dark:text-white">{businessCycle.cycleLabel}</strong> (Closes {settings.dailyClosingTime || '12:00'})
            </span>
          </div>
          <h2 className="text-base font-bold text-[#172033] dark:text-white">
            Live Restaurant Oversight — Counter, Waiter, Kitchen &amp; Riders
          </h2>
          <p className="text-xs text-[#667085] dark:text-slate-400">
            Routine order taking, kitchen printing, and rider dispatch run exclusively in the Counter &amp; Waiter apps to prevent duplicate orders or conflicts.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => onNavigate('counter_monitor')}
            className="h-8 px-3 rounded-lg bg-[#2563EB] hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition"
          >
            <Monitor className="w-3.5 h-3.5" />
            <span>Counter &amp; Waiter Monitor</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('access_control')}
            className="h-8 px-3 rounded-lg bg-white dark:bg-slate-800 border border-[#E5E7EB] dark:border-slate-700 hover:bg-slate-50 text-[#172033] dark:text-slate-200 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition"
          >
            <KeyRound className="w-3.5 h-3.5 text-[#2563EB]" />
            <span>Staff Gmail Access ({authorizedEmails.filter((e) => e.status === 'active').length})</span>
          </button>
        </div>
      </div>

      {/* Top Financial & Volume KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-xl p-4 shadow-xs">
          <div className="flex items-center justify-between text-xs text-[#667085] dark:text-slate-400">
            <span>Today&apos;s Sales</span>
            <TrendingUp className="w-4 h-4 text-[#16A34A]" />
          </div>
          <div className="text-2xl font-bold font-mono tabular-nums text-[#172033] dark:text-white mt-1">
            {formatPkr(metrics.grossSalesPkr)}
          </div>
          <div className="text-[11px] text-[#667085] dark:text-slate-400 mt-1">
            {metrics.validCount} active/completed · {metrics.cancelledCount} cancelled
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-xl p-4 shadow-xs">
          <div className="flex items-center justify-between text-xs text-[#667085] dark:text-slate-400">
            <span>Cash vs Online</span>
            <Wallet className="w-4 h-4 text-[#2563EB]" />
          </div>
          <div className="text-lg font-bold font-mono tabular-nums text-[#172033] dark:text-white mt-1">
            {formatPkr(metrics.cashSalesPkr)}
          </div>
          <div className="text-[11px] text-[#667085] dark:text-slate-400 mt-1">
            Online / Digital: <strong className="text-[#2563EB] dark:text-blue-400">{formatPkr(metrics.onlineSalesPkr)}</strong>
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-xl p-4 shadow-xs">
          <div className="flex items-center justify-between text-xs text-[#667085] dark:text-slate-400">
            <span>Net After Expenses</span>
            <CheckCircle2 className="w-4 h-4 text-[#16A34A]" />
          </div>
          <div className="text-2xl font-bold font-mono tabular-nums text-[#16A34A] dark:text-emerald-400 mt-1">
            {formatPkr(metrics.netAfterExpensesPkr)}
          </div>
          <div className="text-[11px] text-[#667085] dark:text-slate-400 mt-1">
            Expenses today: {formatPkr(todayExpensesPkr)}
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-xl p-4 shadow-xs">
          <div className="flex items-center justify-between text-xs text-[#667085] dark:text-slate-400">
            <span>Exceptions &amp; COD</span>
            <AlertTriangle className={`w-4 h-4 ${metrics.bumpedCount > 0 || metrics.failedPrints > 0 ? 'text-[#DC2626]' : 'text-[#667085]'}`} />
          </div>
          <div className="text-lg font-bold font-mono tabular-nums text-[#172033] dark:text-white mt-1">
            COD Held: {formatPkr(metrics.codPendingPkr)}
          </div>
          <div className="text-[11px] text-[#667085] dark:text-slate-400 mt-1">
            {metrics.bumpedCount} Bumped · {metrics.failedPrints} Print Errors
          </div>
        </div>
      </div>

      {/* Counter App vs Waiter App vs Online Orders Side-by-Side Monitor */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <button
          type="button"
          onClick={() => onNavigate('counter_monitor')}
          className="text-left bg-white dark:bg-slate-900 border border-blue-200 dark:border-blue-500/30 hover:border-[#2563EB] rounded-xl p-4 shadow-xs transition cursor-pointer space-y-2"
        >
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#2563EB] dark:text-blue-400 uppercase">
              <Monitor className="w-4 h-4" />
              Counter / POS App
            </span>
            <span className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
              {metrics.onlineCounterDevices} device(s) live
            </span>
          </div>
          <div className="flex items-baseline justify-between">
            <div>
              <div className="text-2xl font-bold tabular-nums text-[#172033] dark:text-white">
                {metrics.counterOrders.length}{' '}
                <span className="text-xs font-medium text-[#667085]">POS created</span>
              </div>
              <div className="text-xs text-[#667085] dark:text-slate-400">
                {metrics.counterManagedCount} total orders managed/processed today
              </div>
            </div>
            <div className="text-right font-mono font-bold text-sm text-[#172033] dark:text-white">
              {formatPkr(
                metrics.counterOrders
                  .filter((o) => o.status !== 'cancelled')
                  .reduce((s, o) => s + (Number(o.totalPkr) || 0), 0),
              )}
            </div>
          </div>
          <div className="pt-1 text-[11px] font-semibold text-[#2563EB] inline-flex items-center gap-1">
            <span>Inspect Counter Staff, Orders &amp; Prints</span>
            <ArrowRight className="w-3 h-3" />
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('counter_monitor')}
          className="text-left bg-white dark:bg-slate-900 border border-amber-200 dark:border-amber-500/30 hover:border-[#D97706] rounded-xl p-4 shadow-xs transition cursor-pointer space-y-2"
        >
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#D97706] dark:text-amber-400 uppercase">
              <Users className="w-4 h-4" />
              Waiter App
            </span>
            <span className="text-[11px] font-semibold text-[#667085] dark:text-slate-400">
              {metrics.onlineWaiterDevices} live · {waiters.filter((w) => w.status === 'approved').length} approved
            </span>
          </div>
          <div className="flex items-baseline justify-between">
            <div>
              <div className="text-2xl font-bold tabular-nums text-[#172033] dark:text-white">
                {metrics.waiterOrders.length}{' '}
                <span className="text-xs font-medium text-[#667085]">table orders</span>
              </div>
              <div className="text-xs text-[#667085] dark:text-slate-400">
                {metrics.occupiedTables.length} / {tables.length} tables currently occupied
              </div>
            </div>
            <div className="text-right font-mono font-bold text-sm text-[#172033] dark:text-white">
              {formatPkr(
                metrics.waiterOrders
                  .filter((o) => o.status !== 'cancelled')
                  .reduce((s, o) => s + (Number(o.totalPkr) || 0), 0),
              )}
            </div>
          </div>
          <div className="pt-1 text-[11px] font-semibold text-[#D97706] inline-flex items-center gap-1">
            <span>Inspect Per-Waiter Counts &amp; Tables</span>
            <ArrowRight className="w-3 h-3" />
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('orders')}
          className="text-left bg-white dark:bg-slate-900 border border-emerald-200 dark:border-emerald-500/30 hover:border-[#16A34A] rounded-xl p-4 shadow-xs transition cursor-pointer space-y-2"
        >
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#16A34A] dark:text-emerald-400 uppercase">
              <Store className="w-4 h-4" />
              Customer Web &amp; WhatsApp
            </span>
            <span className="text-[11px] font-semibold text-[#667085] dark:text-slate-400">
              {metrics.onlineRiders} rider(s) online
            </span>
          </div>
          <div className="flex items-baseline justify-between">
            <div>
              <div className="text-2xl font-bold tabular-nums text-[#172033] dark:text-white">
                {metrics.onlineOrders.length}{' '}
                <span className="text-xs font-medium text-[#667085]">online orders</span>
              </div>
              <div className="text-xs text-[#667085] dark:text-slate-400">
                {metrics.activeDeliveries} active rider delivery job(s)
              </div>
            </div>
            <div className="text-right font-mono font-bold text-sm text-[#172033] dark:text-white">
              {formatPkr(
                metrics.onlineOrders
                  .filter((o) => o.status !== 'cancelled')
                  .reduce((s, o) => s + (Number(o.totalPkr) || 0), 0),
              )}
            </div>
          </div>
          <div className="pt-1 text-[11px] font-semibold text-[#16A34A] inline-flex items-center gap-1">
            <span>Inspect All Live Orders</span>
            <ArrowRight className="w-3 h-3" />
          </div>
        </button>
      </div>

      {/* 5-Stage Real-Time Order Pipeline */}
      <div className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-xl p-4 shadow-xs space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-bold text-[#172033] dark:text-white flex items-center gap-1.5">
            <ChefHat className="w-4 h-4 text-[#2563EB]" />
            <span>Live 5-Stage Order Pipeline (Today)</span>
          </h3>
          <button
            type="button"
            onClick={() => onNavigate('orders')}
            className="text-xs font-semibold text-[#2563EB] hover:underline cursor-pointer"
          >
            Open Orders Monitor →
          </button>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
          {[
            {key: 'new', label: '1. NEW', count: metrics.stages.new, cls: 'bg-amber-50 border-amber-200 text-amber-900 dark:bg-amber-500/15 dark:border-amber-500/35 dark:text-amber-200'},
            {key: 'preparing', label: '2. PREPARING', count: metrics.stages.preparing, cls: 'bg-blue-50 border-blue-200 text-blue-900 dark:bg-blue-500/15 dark:border-blue-500/35 dark:text-blue-200'},
            {key: 'ready', label: '3. READY', count: metrics.stages.ready, cls: 'bg-emerald-50 border-emerald-200 text-emerald-900 dark:bg-emerald-500/15 dark:border-emerald-500/35 dark:text-emerald-200'},
            {key: 'delivery', label: '4. DELIVERY', count: metrics.stages.delivery, cls: 'bg-indigo-50 border-indigo-200 text-indigo-900 dark:bg-indigo-500/15 dark:border-indigo-500/35 dark:text-indigo-200'},
            {key: 'completed', label: '5. COMPLETED', count: metrics.stages.completed, cls: 'bg-slate-50 border-slate-200 text-slate-900 dark:bg-slate-800 dark:border-slate-700 dark:text-slate-100'},
          ].map((st) => (
            <button
              key={st.key}
              type="button"
              onClick={() => onNavigate('orders')}
              className={`rounded-xl border p-3 text-left transition hover:opacity-90 cursor-pointer ${st.cls}`}
            >
              <div className="text-[11px] font-bold uppercase tracking-wide opacity-80">{st.label}</div>
              <div className="text-2xl font-bold tabular-nums mt-1">{st.count}</div>
            </button>
          ))}
        </div>
      </div>

      {/* Read-Only Floor & Table Occupancy Monitor + Latest Activity */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-xl p-4 shadow-xs space-y-3">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-sm font-bold text-[#172033] dark:text-white">
                Live Floor &amp; Table Status (Read-Only Monitor)
              </h3>
              <p className="text-[11px] text-[#667085] dark:text-slate-400">
                {metrics.occupiedTables.length} occupied · {tables.length - metrics.occupiedTables.length} free across {floors.length || 1} floor(s)
              </p>
            </div>
            <span className="text-[10px] font-semibold uppercase px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[#667085]">
              Waiter / Counter Controlled
            </span>
          </div>

          {tables.length === 0 ? (
            <div className="text-xs text-[#667085] py-6 text-center">No dining tables configured yet.</div>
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
                        ? 'bg-amber-50/70 dark:bg-amber-500/10 border-amber-300 dark:border-amber-500/40'
                        : 'bg-[#F8FAFC] dark:bg-slate-800/40 border-[#E5E7EB] dark:border-slate-800'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="font-bold text-[#172033] dark:text-white">Table {tbl.number}</span>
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
                      <div className="mt-1.5 space-y-0.5 text-[11px] text-[#344054] dark:text-slate-300">
                        <div className="font-mono font-bold text-[#172033] dark:text-white">
                          {activeOrder ? formatPkr(activeOrder.totalPkr) : 'Active'}
                        </div>
                        <div className="truncate text-[#667085] dark:text-slate-400">
                          {tbl.serverName || activeOrder?.serverName || 'Waiter'} · {tbl.guestCount || activeOrder?.guestCount || 1}g
                        </div>
                      </div>
                    ) : (
                      <div className="mt-1.5 text-[11px] text-[#667085] dark:text-slate-400">
                        {tbl.seats} seats · {tbl.floorName || 'Main Hall'}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="lg:col-span-5 bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-xl p-4 shadow-xs space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-[#172033] dark:text-white flex items-center gap-1.5">
              <Clock className="w-4 h-4 text-[#2563EB]" />
              <span>Latest Orders Stream</span>
            </h3>
            <button
              type="button"
              onClick={() => onNavigate('orders')}
              className="text-xs font-semibold text-[#2563EB] hover:underline cursor-pointer"
            >
              All ({orders.length})
            </button>
          </div>
          {todayOrders.length === 0 ? (
            <div className="text-xs text-[#667085] py-6 text-center">No orders recorded in today&apos;s business cycle yet.</div>
          ) : (
            <div className="divide-y divide-[#E5E7EB] dark:divide-slate-800 max-h-80 overflow-y-auto">
              {todayOrders.slice(0, 12).map((o) => (
                <div key={o.id} className="py-2 flex items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <div className="font-mono font-bold text-[#172033] dark:text-white flex items-center gap-1.5">
                      <span>{o.orderNumber}</span>
                      <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-sans text-[10px] font-semibold uppercase text-[#344054] dark:text-slate-300">
                        {o.status}
                      </span>
                    </div>
                    <div className="text-[11px] text-[#667085] dark:text-slate-400 truncate">
                      {o.channel.replace(/_/g, ' ')} · {o.tableLabel || o.customerName || o.orderType} · {formatKarachiTime(o.createdAt)}
                    </div>
                  </div>
                  <div className="font-mono font-bold text-[#172033] dark:text-white shrink-0">
                    {formatPkr(o.totalPkr)}
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Quick Jump Footer */}
          <div className="pt-2 border-t border-[#E5E7EB] dark:border-slate-800 flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => onNavigate('riders')}
              className="h-7 px-2.5 rounded-lg bg-[#F8FAFC] dark:bg-slate-800 border border-[#E5E7EB] dark:border-slate-700 text-[11px] font-semibold text-[#344054] dark:text-slate-200 inline-flex items-center gap-1 cursor-pointer"
            >
              <Truck className="w-3 h-3 text-[#2563EB]" />
              <span>Riders ({riders.length})</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('kds')}
              className="h-7 px-2.5 rounded-lg bg-[#F8FAFC] dark:bg-slate-800 border border-[#E5E7EB] dark:border-slate-700 text-[11px] font-semibold text-[#344054] dark:text-slate-200 inline-flex items-center gap-1 cursor-pointer"
            >
              <Printer className="w-3 h-3 text-[#2563EB]" />
              <span>Print Logs ({printJobs.length})</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('daily_reports')}
              className="h-7 px-2.5 rounded-lg bg-[#F8FAFC] dark:bg-slate-800 border border-[#E5E7EB] dark:border-slate-700 text-[11px] font-semibold text-[#344054] dark:text-slate-200 inline-flex items-center gap-1 cursor-pointer"
            >
              <span>Daily Archive</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
