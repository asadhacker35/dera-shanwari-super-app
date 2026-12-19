import React, {useMemo, useState} from 'react';
import {
  Activity,
  Clock,
  Coffee,
  Download,
  FileText,
  Flame,
  PieChart,
  Pizza,
  Scale,
  Utensils,
} from 'lucide-react';
import {useAdminData} from '../context/AdminDataContext';
import {computeCashDrawerSummary, resolveOpeningCashPkr} from '../lib/businessDay';
import {formatKarachiTime, formatPkr, getKarachiDateKey, toSafeDate} from '../lib/format';
import {
  computeCategorySalesReport,
  computeDepartmentSalesBreakdown,
  computeStationLiveQueues,
  computeTablePeriodStats,
  computeTandoorMetrics,
  exportCsvFile,
  generateOperationsPdfReport,
} from '../lib/reports';
import type {FoodDepartment, MenuPrimaryCategory} from '../types';

type DeptPeriod = 'today' | 'yesterday' | 'week' | 'month' | 'all';

const MANDATORY_FOUR_SECTION_ORDER: FoodDepartment[] = [
  'Pakistani Food',
  'Fast Food',
  'Bar Food',
  'Tandoor',
];

const DEPT_STYLE: Record<
  FoodDepartment,
  {
    icon: React.ReactNode;
    border: string;
    bg: string;
    accent: string;
    badge: string;
    examples: string;
  }
> = {
  'Pakistani Food': {
    icon: <Utensils className="w-5 h-5" />,
    border: 'border-cyan-400/35',
    bg: 'bg-cyan-500/10',
    accent: 'text-cyan-300',
    badge: 'bg-cyan-400/15 text-cyan-200 border-cyan-400/30',
    examples: 'Karahi · Handi · BBQ · Biryani · Pulao · Daal',
  },
  'Fast Food': {
    icon: <Pizza className="w-5 h-5" />,
    border: 'border-amber-400/35',
    bg: 'bg-amber-500/10',
    accent: 'text-amber-300',
    badge: 'bg-amber-400/15 text-amber-200 border-amber-400/30',
    examples: 'Pizza · Zinger · Burger · Shawarma · Fries · Rolls',
  },
  'Bar Food': {
    icon: <Coffee className="w-5 h-5" />,
    border: 'border-violet-400/35',
    bg: 'bg-violet-500/10',
    accent: 'text-violet-300',
    badge: 'bg-violet-400/15 text-violet-200 border-violet-400/30',
    examples: 'Cold Drinks · Water · Tea / Chai · Shakes · Raita · Desserts',
  },
  Tandoor: {
    icon: <Flame className="w-5 h-5" />,
    border: 'border-rose-400/35',
    bg: 'bg-rose-500/10',
    accent: 'text-rose-300',
    badge: 'bg-rose-400/15 text-rose-200 border-rose-400/30',
    examples: 'Roti · Plain Naan · Garlic Naan · Roghni Naan · Paratha',
  },
};

export const DepartmentSalesView: React.FC = () => {
  const {
    orders,
    menuItems,
    expenses,
    attendance,
    inventoryItems,
    stockMovements,
    tables,
    settings,
    cashSessions,
    businessCycle,
    pushToast,
  } = useAdminData();

  const [period, setPeriod] = useState<DeptPeriod>('today');
  const [selectedDept, setSelectedDept] = useState<'all' | FoodDepartment>('all');
  const [flourGramsPerBread, setFlourGramsPerBread] = useState<number>(110);

  const todayKey = getKarachiDateKey();
  const weekCutoffKey = useMemo(
    () => getKarachiDateKey(new Date(Date.now() - 6 * 86_400_000)),
    [],
  );
  const monthCutoffKey = useMemo(
    () => getKarachiDateKey(new Date(Date.now() - 29 * 86_400_000)),
    [],
  );

  const filteredOrders = useMemo(() => {
    const startMs = toSafeDate(businessCycle.effectiveStartIso)?.getTime() ?? 0;
    const prevStartMs = toSafeDate(businessCycle.prevCycleStartIso)?.getTime() ?? 0;
    const prevEndMs = toSafeDate(businessCycle.prevCycleEndIso)?.getTime() ?? 0;

    return orders.filter((o) => {
      if (o.status === 'cancelled') return false;
      const ms = toSafeDate(o.createdAt)?.getTime() ?? 0;
      const dk = getKarachiDateKey(o.createdAt ?? '');
      if (period === 'today') return ms >= startMs;
      if (period === 'yesterday') return ms >= prevStartMs && ms < prevEndMs;
      if (period === 'week') return Boolean(dk) && dk >= weekCutoffKey && dk <= todayKey;
      if (period === 'month') return Boolean(dk) && dk >= monthCutoffKey && dk <= todayKey;
      return true;
    });
  }, [orders, period, businessCycle, weekCutoffKey, monthCutoffKey, todayKey]);

  const deptSummaries = useMemo(() => {
    const raw = computeDepartmentSalesBreakdown(filteredOrders, menuItems);
    const byDept = new Map(raw.map((d) => [d.department, d]));
    return MANDATORY_FOUR_SECTION_ORDER.map((dept) => byDept.get(dept)!).filter(Boolean);
  }, [filteredOrders, menuItems]);

  const categoryReport = useMemo(
    () => computeCategorySalesReport(filteredOrders, menuItems),
    [filteredOrders, menuItems],
  );

  const tandoorMetrics = useMemo(
    () => computeTandoorMetrics(filteredOrders, menuItems, flourGramsPerBread),
    [filteredOrders, menuItems, flourGramsPerBread],
  );

  const liveStationQueues = useMemo(
    () => computeStationLiveQueues(orders, menuItems),
    [orders, menuItems],
  );

  const totalLiveTickets = useMemo(
    () =>
      MANDATORY_FOUR_SECTION_ORDER.reduce(
        (sum, dept) => sum + (liveStationQueues[dept]?.length || 0),
        0,
      ),
    [liveStationQueues],
  );

  const grandTotalPkr = useMemo(
    () => deptSummaries.reduce((s, d) => s + d.totalSalesPkr, 0),
    [deptSummaries],
  );
  const grandTotalQty = useMemo(
    () => deptSummaries.reduce((s, d) => s + d.totalQty, 0),
    [deptSummaries],
  );

  const periodLabel =
    period === 'today'
      ? `Today (${businessCycle.cycleLabel})`
      : period === 'yesterday'
        ? `Yesterday (${businessCycle.prevCycleLabel})`
        : period === 'week'
          ? `${weekCutoffKey} to ${todayKey}`
          : period === 'month'
            ? `${monthCutoffKey} to ${todayKey}`
            : 'All Time';

  const handleDownloadEveningPdf = () => {
    const startKey =
      period === 'week' ? weekCutoffKey : period === 'month' ? monthCutoffKey : todayKey;
    const periodExpenses = expenses.filter((e) => {
      if (period === 'all') return true;
      return e.dateKey >= startKey && e.dateKey <= todayKey;
    });
    const periodAttendance = attendance.filter((a) => {
      if (period === 'all') return true;
      return a.dateKey >= startKey && a.dateKey <= todayKey;
    });
    const tableStats = computeTablePeriodStats(tables, filteredOrders, '2000-01-01', '2099-12-31');
    const cashDrawer = computeCashDrawerSummary({
      orders: filteredOrders,
      expenses: periodExpenses,
      openingCashPkr: resolveOpeningCashPkr(settings, cashSessions),
    });

    generateOperationsPdfReport({
      title: '4-DEPARTMENT EVENING & CLOSING SALES REPORT',
      periodLabel,
      settings,
      orders: filteredOrders,
      expenses: periodExpenses,
      attendance: periodAttendance,
      inventory: inventoryItems,
      movements: stockMovements,
      estimatedCogsPkr: null,
      menuItems,
      tableStats,
      cashDrawer,
      fileName: `dera-shanwari-departments-${period}-${todayKey}.pdf`,
    });
    pushToast('success', 'Evening 4-Department Sales PDF downloaded!');
  };

  const handleExportCsv = () => {
    const rows: (string | number)[][] = [];
    for (const c of categoryReport.categories) {
      if (c.items.length === 0) {
        rows.push([c.category, c.category === 'Pakistani Food' ? 'All Subcategories' : '', 'No items sold', 0, 0]);
      } else {
        for (const item of c.items) {
          const isKarahi =
            c.category === 'Pakistani Food' &&
            categoryReport.karahiBreakdown.items.some((k) => k.name === item.name);
          rows.push([c.category, isKarahi ? 'Karahi' : '', item.name, item.qty, item.revPkr]);
        }
      }
    }
    exportCsvFile(
      `dera-shanwari-5-categories-${period}-${todayKey}.csv`,
      ['PrimaryCategory', 'Subcategory', 'ItemName', 'QuantitySold', 'TotalSalesPKR'],
      rows,
    );
    pushToast('success', '5-Category & Karahi Sales CSV exported!');
  };

  const visibleDepartments =
    selectedDept === 'all'
      ? deptSummaries
      : deptSummaries.filter((d) => d.department === selectedDept);

  return (
    <div className="space-y-4 sm:space-y-5">
      {/* Header & Period Controls */}
      <div className="glass-panel rounded-2xl p-4 space-y-3 overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="min-w-0">
            <h2 className="text-base font-extrabold text-white flex items-center gap-2">
              <PieChart className="w-5 h-5 text-cyan-300 shrink-0" />
              <span className="truncate">4 Food Sections, Live Station Routing &amp; Tandoor</span>
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Pakistani Food · Fast Food · Bar Food · Tandoor — {periodLabel}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleExportCsv}
              className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-100 font-bold text-xs flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>CSV</span>
            </button>
            <button
              type="button"
              onClick={handleDownloadEveningPdf}
              className="px-3.5 py-2 rounded-xl bg-cyan-400 hover:bg-cyan-300 text-slate-950 font-extrabold text-xs flex items-center gap-1.5 cursor-pointer shadow-md"
            >
              <FileText className="w-3.5 h-3.5" />
              <span>Evening PDF</span>
            </button>
          </div>
        </div>

        {/* Scrollable Period Filter Strip */}
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
          {(
            [
              {id: 'today', label: 'Today (Cycle)'},
              {id: 'yesterday', label: 'Yesterday'},
              {id: 'week', label: '7 Days'},
              {id: 'month', label: 'Month'},
              {id: 'all', label: 'All Time'},
            ] as const
          ).map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => setPeriod(p.id)}
              className={`px-3.5 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap shrink-0 cursor-pointer transition ${
                period === p.id
                  ? 'bg-cyan-400 text-slate-950'
                  : 'bg-slate-900/90 text-slate-300 border border-slate-800 hover:border-slate-700'
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>

        {/* Grand Summary Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-1">
          <div className="rounded-xl bg-slate-950/80 border border-slate-800 px-3 py-2.5">
            <div className="text-[11px] text-slate-400">Combined 4-Section Sales</div>
            <div className="text-base sm:text-lg font-extrabold font-mono text-cyan-300 tabular-nums">
              {formatPkr(grandTotalPkr)}
            </div>
          </div>
          <div className="rounded-xl bg-slate-950/80 border border-slate-800 px-3 py-2.5">
            <div className="text-[11px] text-slate-400">Total Items Sold</div>
            <div className="text-base sm:text-lg font-extrabold text-white tabular-nums">
              {grandTotalQty} pcs
            </div>
          </div>
          <div className="rounded-xl bg-slate-950/80 border border-slate-800 px-3 py-2.5">
            <div className="text-[11px] text-slate-400">Valid Orders Counted</div>
            <div className="text-base sm:text-lg font-extrabold text-emerald-300 tabular-nums">
              {filteredOrders.length} orders
            </div>
          </div>
          <div className="rounded-xl bg-slate-950/80 border border-slate-800 px-3 py-2.5">
            <div className="text-[11px] text-slate-400">Active Station Tickets</div>
            <div className="text-base sm:text-lg font-extrabold text-rose-300 tabular-nums">
              {totalLiveTickets} live
            </div>
          </div>
        </div>
      </div>

      {/* Four Mandatory Food Section Interactive Cards: Pakistani Food, Fast Food, Bar Food, Tandoor */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {deptSummaries.map((d) => {
          const style = DEPT_STYLE[d.department];
          const isSelected = selectedDept === d.department;
          const liveCount = liveStationQueues[d.department]?.length || 0;
          return (
            <button
              key={d.department}
              type="button"
              onClick={() =>
                setSelectedDept((prev) => (prev === d.department ? 'all' : d.department))
              }
              className={`text-left rounded-2xl p-3.5 sm:p-4 border transition cursor-pointer overflow-hidden flex flex-col justify-between gap-2.5 ${
                isSelected
                  ? `${style.bg} ${style.border} ring-2 ring-cyan-400/60`
                  : `glass-panel ${style.border} hover:bg-slate-900/90`
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className={`w-9 h-9 rounded-xl ${style.bg} ${style.accent} flex items-center justify-center shrink-0`}>
                  {style.icon}
                </div>
                <div className="flex items-center gap-1.5">
                  {liveCount > 0 && (
                    <span className="px-2 py-0.5 rounded-lg bg-emerald-500/20 border border-emerald-400/40 text-emerald-200 text-[10px] font-extrabold tabular-nums">
                      {liveCount} Live
                    </span>
                  )}
                  <span className={`px-2 py-0.5 rounded-lg border text-[10px] font-extrabold tabular-nums ${style.badge}`}>
                    {d.sharePercent}%
                  </span>
                </div>
              </div>

              <div className="min-w-0">
                <div className="text-xs sm:text-sm font-extrabold text-white truncate">
                  {d.department}
                </div>
                <div className={`text-[11px] font-semibold ${style.accent}`}>{d.urduLabel}</div>
              </div>

              <div className="space-y-0.5">
                <div className="text-base sm:text-xl font-extrabold font-mono text-white tabular-nums truncate">
                  {formatPkr(d.totalSalesPkr)}
                </div>
                <div className="text-[11px] text-slate-400 tabular-nums">
                  {d.totalQty} pcs · {d.ordersCount} order(s)
                </div>
              </div>
            </button>
          );
        })}
      </div>

      {/* Upgraded Live Tandoor Operations Panel (Roti/Naan Counter, Rate, Atta/Flour Estimation & Live Queue) */}
      {(selectedDept === 'all' || selectedDept === 'Tandoor') && (
        <div className="glass-panel rounded-2xl p-4 border border-rose-500/35 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="w-10 h-10 rounded-xl bg-rose-500/15 border border-rose-400/35 text-rose-300 flex items-center justify-center shrink-0">
                <Flame className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm sm:text-base font-extrabold text-white">
                  Tandoor Live Counter · Roti / Naan &amp; Atta (Flour) Tracker
                </h3>
                <p className="text-[11px] text-slate-400">
                  Automatic bread count, average rate calculation, flour usage estimation &amp; live oven queue
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1.5 text-[11px]">
              <Scale className="w-3.5 h-3.5 text-rose-300" />
              <span className="text-slate-400 font-semibold">Flour / Bread:</span>
              {[100, 110, 120, 130].map((g) => (
                <button
                  key={g}
                  type="button"
                  onClick={() => setFlourGramsPerBread(g)}
                  className={`px-2 py-1 rounded-lg font-bold cursor-pointer transition ${
                    flourGramsPerBread === g
                      ? 'bg-rose-500 text-white'
                      : 'bg-slate-900 border border-slate-800 text-slate-300 hover:border-rose-400/50'
                  }`}
                >
                  {g}g
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <div className="rounded-xl bg-rose-500/10 border border-rose-400/30 p-3">
              <div className="text-[11px] text-rose-200 font-semibold">Total Roti / Naan</div>
              <div className="text-xl font-extrabold text-white tabular-nums mt-0.5">
                {tandoorMetrics.totalPieces} pcs
              </div>
              <div className="text-[10px] text-slate-300 mt-1 tabular-nums">
                Roti: {tandoorMetrics.rotiCount} · Naan: {tandoorMetrics.naanCount}
                {tandoorMetrics.parathaCount > 0 ? ` · Paratha: ${tandoorMetrics.parathaCount}` : ''}
              </div>
            </div>

            <div className="rounded-xl bg-slate-950/80 border border-slate-800 p-3">
              <div className="text-[11px] text-slate-400 font-semibold">Tandoor Revenue &amp; Rate</div>
              <div className="text-xl font-extrabold font-mono text-rose-300 tabular-nums mt-0.5">
                {formatPkr(tandoorMetrics.totalSalesPkr)}
              </div>
              <div className="text-[10px] text-slate-300 mt-1 tabular-nums">
                Avg Rate: {formatPkr(tandoorMetrics.avgRatePkr)} / pc
              </div>
            </div>

            <div className="rounded-xl bg-amber-500/10 border border-amber-400/30 p-3">
              <div className="text-[11px] text-amber-200 font-semibold">Estimated Flour / Atta</div>
              <div className="text-xl font-extrabold font-mono text-white tabular-nums mt-0.5">
                {tandoorMetrics.estimatedFlourKg.toFixed(2)} kg
              </div>
              <div className="text-[10px] text-amber-200/80 mt-1 tabular-nums">
                ~{tandoorMetrics.estimated20KgBags.toFixed(2)} bags (20 kg) @ {tandoorMetrics.gramsPerPiece}g/pc
              </div>
            </div>

            <div className="rounded-xl bg-emerald-500/10 border border-emerald-400/30 p-3">
              <div className="text-[11px] text-emerald-200 font-semibold">Live Tandoor Queue</div>
              <div className="text-xl font-extrabold text-white tabular-nums mt-0.5">
                {tandoorMetrics.activeQueue.length} order(s)
              </div>
              <div className="text-[10px] text-emerald-200/80 mt-1 tabular-nums">
                {tandoorMetrics.activeQueue.reduce((s, q) => s + q.totalPieces, 0)} active bread(s) in oven
              </div>
            </div>
          </div>

          {tandoorMetrics.activeQueue.length > 0 && (
            <div className="space-y-2">
              <div className="text-[11px] font-bold text-rose-200 flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5" />
                <span>Incoming Live Tandoor Queue (Website · Counter · Waiter)</span>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {tandoorMetrics.activeQueue.slice(0, 9).map((ticket) => (
                  <div
                    key={ticket.orderId}
                    className="rounded-xl bg-slate-950/90 border border-rose-400/30 p-3 space-y-1.5 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono font-extrabold text-white">#{ticket.orderNumber}</span>
                      <span className="px-2 py-0.5 rounded-md bg-rose-500/20 text-rose-200 text-[10px] font-bold uppercase">
                        {String(ticket.status || 'pending').replace(/_/g, ' ')}
                      </span>
                    </div>
                    <div className="text-[10px] text-slate-400 flex items-center justify-between gap-2">
                      <span>
                        {ticket.source} · {ticket.tableLabel || String(ticket.orderType || 'dine_in').replace(/_/g, ' ')}
                      </span>
                      <span>{formatKarachiTime(ticket.createdAt)}</span>
                    </div>
                    <div className="pt-1 border-t border-slate-800 space-y-0.5">
                      {ticket.items.map((it, idx) => (
                        <div key={`${ticket.orderId}-${idx}`} className="flex items-center justify-between text-slate-200">
                          <span className="truncate font-semibold">{it.name}</span>
                          <span className="font-mono font-extrabold text-rose-300 shrink-0">×{it.quantity}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Automatic 4-Section Live Order Routing Monitor (Website + Counter + Waiter -> 4 Sections) */}
      <div className="glass-panel rounded-2xl p-4 space-y-3 border border-cyan-500/25">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-extrabold text-white flex items-center gap-2">
              <Activity className="w-4 h-4 text-emerald-400" />
              <span>Automatic 4-Section Live Order Routing</span>
            </h3>
            <p className="text-[11px] text-slate-400">
              Every active order from Customer Website, Counter POS, and Waiter App is automatically routed to its food station.
            </p>
          </div>
          <span className="px-2.5 py-1 rounded-lg bg-emerald-500/15 border border-emerald-400/30 text-emerald-200 text-[11px] font-bold tabular-nums">
            {totalLiveTickets} Active Station Ticket(s)
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
          {MANDATORY_FOUR_SECTION_ORDER.map((dept) => {
            const style = DEPT_STYLE[dept];
            const tickets = liveStationQueues[dept] || [];
            return (
              <div
                key={`live-${dept}`}
                className={`rounded-xl border ${style.border} bg-slate-950/70 overflow-hidden flex flex-col`}
              >
                <div className={`px-3 py-2 ${style.bg} border-b border-slate-800 flex items-center justify-between`}>
                  <span className="text-xs font-extrabold text-white flex items-center gap-1.5">
                    <span className={style.accent}>{style.icon}</span>
                    <span>{dept}</span>
                  </span>
                  <span className="text-[10px] font-bold text-slate-200 tabular-nums">
                    {tickets.length} live
                  </span>
                </div>
                <div className="p-2.5 space-y-2 max-h-56 overflow-y-auto">
                  {tickets.length === 0 ? (
                    <div className="py-4 text-center text-[11px] text-slate-500">
                      No active {dept} tickets right now.
                    </div>
                  ) : (
                    tickets.slice(0, 6).map((tk) => (
                      <div
                        key={`${dept}-${tk.orderId}`}
                        className="rounded-lg bg-slate-900/90 border border-slate-800 p-2 text-[11px] space-y-1"
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="font-mono font-bold text-white">#{tk.orderNumber}</span>
                          <span className="text-[10px] font-semibold text-cyan-300 truncate">
                            {tk.source}
                          </span>
                        </div>
                        <div className="text-[10px] text-slate-400">
                          {tk.tableLabel || String(tk.orderType || 'dine_in').replace(/_/g, ' ')} · {tk.totalPieces} pc(s)
                        </div>
                        <div className="text-slate-200 truncate">
                          {tk.items.map((i) => `${i.quantity}× ${i.name}`).join(', ')}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* 5-Category Report Strip (Fast Food · Tandoor · Bar Food · BBQ · Pakistani Food / Karahi) */}
      <div className="glass-panel rounded-2xl p-4 space-y-3 border border-red-500/25">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-extrabold text-white">
              5-Category Sales Breakdown (with Pakistani Food &gt; Karahi)
            </h3>
            <p className="text-[11px] text-slate-400">
              Fast Food · Tandoor · Bar Food · BBQ · Pakistani Food (Karahi subcategory highlighted)
            </p>
          </div>
          <div className="px-3 py-1.5 rounded-xl bg-amber-500/15 border border-amber-400/35 text-xs">
            <span className="text-amber-200 font-bold">Pakistani Food &gt; Karahi: </span>
            <span className="font-mono font-extrabold text-white">
              {formatPkr(categoryReport.karahiBreakdown.totalSalesPkr)}
            </span>
            <span className="text-slate-300 ml-1.5">
              ({categoryReport.karahiBreakdown.totalQty} pcs · {categoryReport.karahiBreakdown.shareOfPakistaniPercent}% of Pakistani Food)
            </span>
          </div>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-5 gap-2.5">
          {categoryReport.categories.map((cat) => {
            const catTone: Record<MenuPrimaryCategory, string> = {
              'Fast Food': 'border-amber-400/35 bg-amber-500/10 text-amber-300',
              Tandoor: 'border-rose-400/35 bg-rose-500/10 text-rose-300',
              'Bar Food': 'border-violet-400/35 bg-violet-500/10 text-violet-300',
              BBQ: 'border-orange-400/35 bg-orange-500/10 text-orange-300',
              'Pakistani Food': 'border-emerald-400/35 bg-emerald-500/10 text-emerald-300',
            };
            return (
              <div
                key={cat.category}
                className={`rounded-xl border p-3 space-y-1 ${catTone[cat.category]}`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="text-xs font-extrabold text-white truncate">{cat.category}</span>
                  <span className="text-[10px] font-mono font-bold">{cat.sharePercent}%</span>
                </div>
                <div className="text-base font-extrabold font-mono text-white tabular-nums">
                  {formatPkr(cat.totalSalesPkr)}
                </div>
                <div className="text-[10px] text-slate-300 tabular-nums">
                  {cat.totalQty} pcs · {cat.ordersCount} order(s)
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Filter Indicator when a single department is focused */}
      {selectedDept !== 'all' && (
        <div className="flex items-center justify-between px-3.5 py-2 rounded-xl bg-cyan-500/10 border border-cyan-400/30 text-xs text-cyan-200">
          <span>
            Showing <strong>{selectedDept}</strong> itemized record only.
          </span>
          <button
            type="button"
            onClick={() => setSelectedDept('all')}
            className="px-2.5 py-1 rounded-lg bg-cyan-400 text-slate-950 font-bold text-[11px] cursor-pointer"
          >
            Show All 4 Sections
          </button>
        </div>
      )}

      {/* Detailed Separate Item-by-Item Record for Each of the 4 Departments */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {visibleDepartments.map((dept) => {
          const style = DEPT_STYLE[dept.department];
          return (
            <div
              key={dept.department}
              className={`glass-panel rounded-2xl border ${style.border} overflow-hidden flex flex-col`}
            >
              <div className={`px-4 py-3 border-b border-slate-800/80 ${style.bg} flex items-center justify-between gap-2`}>
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className={style.accent}>{style.icon}</span>
                  <div className="min-w-0">
                    <div className="text-sm font-extrabold text-white truncate">
                      {dept.department} · {dept.urduLabel}
                    </div>
                    <div className="text-[10px] text-slate-300 truncate">{style.examples}</div>
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <div className="text-sm font-extrabold font-mono text-white tabular-nums">
                    {formatPkr(dept.totalSalesPkr)}
                  </div>
                  <div className="text-[10px] text-slate-300 tabular-nums">{dept.totalQty} pcs sold</div>
                </div>
              </div>

              <div className="p-3.5 flex-1">
                {dept.items.length === 0 ? (
                  <div className="py-6 text-center text-xs text-slate-400">
                    No {dept.department} items sold in this period yet.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-800/70">
                    {dept.items.map((item) => (
                      <div
                        key={item.name}
                        className="py-2 flex items-center justify-between gap-3 text-xs"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="font-semibold text-slate-100 truncate">{item.name}</div>
                        </div>
                        <div className="flex items-center gap-3 shrink-0 tabular-nums">
                          <span className="px-2 py-0.5 rounded-lg bg-slate-900 border border-slate-800 text-slate-200 font-bold text-[11px]">
                            {item.qty} pcs
                          </span>
                          <span className={`font-mono font-bold ${style.accent} min-w-[74px] text-right`}>
                            {formatPkr(item.revPkr)}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
