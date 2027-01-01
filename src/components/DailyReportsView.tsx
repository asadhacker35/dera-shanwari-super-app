import React, {useMemo, useState} from 'react';
import {
  Archive,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Download,
  FileText,
  Printer,
  Search,
  Wallet,
} from 'lucide-react';
import {useAdminData} from '../context/AdminDataContext';
import {computeCashDrawerSummary, resolveOpeningCashPkr} from '../lib/businessDay';
import {formatKarachiTime, formatPkr, toSafeIsoString} from '../lib/format';
import {downloadDailyReportArchivePdf, exportCsvFile} from '../lib/reports';
import type {AdminTab} from '../types';

export const DailyReportsView: React.FC<{onNavigate?: (tab: AdminTab) => void}> = ({onNavigate}) => {
  const {
    settings,
    dailyReports,
    businessCycle,
    orders,
    expenses,
    cashSessions,
    closeCurrentBusinessDay,
    pushToast,
  } = useAdminData();

  const [searchTerm, setSearchTerm] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [closingNow, setClosingNow] = useState(false);

  const liveCycleOrders = useMemo(
    () =>
      orders.filter((o) => {
        const ts = toSafeIsoString(o.createdAt);
        return Boolean(ts) && ts >= businessCycle.effectiveStartIso;
      }),
    [orders, businessCycle.effectiveStartIso],
  );

  const liveCycleExpenses = useMemo(
    () =>
      expenses.filter((e) => {
        const ts = toSafeIsoString(e.createdAt);
        return Boolean(ts) && ts >= businessCycle.effectiveStartIso;
      }),
    [expenses, businessCycle.effectiveStartIso],
  );

  const liveSummary = useMemo(
    () =>
      computeCashDrawerSummary({
        orders: liveCycleOrders,
        expenses: liveCycleExpenses,
        openingCashPkr: resolveOpeningCashPkr(settings, cashSessions),
      }),
    [liveCycleOrders, liveCycleExpenses, settings, cashSessions],
  );

  const filteredReports = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return dailyReports;
    return dailyReports.filter(
      (r) =>
        r.businessDateLabel.toLowerCase().includes(q) ||
        r.cycleKey.toLowerCase().includes(q) ||
        r.closingTimeLabel.toLowerCase().includes(q),
    );
  }, [dailyReports, searchTerm]);

  const handleCloseNow = async () => {
    if (closingNow) return;
    setClosingNow(true);
    try {
      const created = await closeCurrentBusinessDay(true);
      setExpandedId(created.id);
    } finally {
      setClosingNow(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Live Current Cycle + Close & Create Daily PDF Banner */}
      <div className="glass-panel rounded-2xl p-5 space-y-4 border border-cyan-500/25">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1">
            <h2 className="text-base font-bold text-white flex items-center gap-2">
              <Archive className="w-5 h-5 text-cyan-300" />
              <span>Daily Closing Reports Archive (Automatic &amp; Saved History)</span>
            </h2>
            <p className="text-xs text-slate-400">
              Every day at <strong className="text-white">{businessCycle.closingTimeLabel}</strong> (Asia/Karachi), the day&apos;s report is archived here, Daily PDF is automatically created, and Main Dashboard resets to <strong className="text-emerald-300">0 Orders</strong>. Cancelled orders are automatically excluded.
            </p>
          </div>

          <div className="flex flex-wrap gap-2 text-xs">
            {onNavigate && (
              <button
                type="button"
                onClick={() => onNavigate('settings')}
                className="px-3.5 py-2 rounded-xl bg-slate-900 border border-slate-700 hover:border-cyan-400/50 text-slate-200 font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                <Clock className="w-3.5 h-3.5 text-cyan-300" />
                <span>Closing Time: {businessCycle.closingTimeLabel}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => window.print()}
              className="px-3.5 py-2 rounded-xl bg-slate-900 border border-slate-700 hover:border-cyan-400/50 text-white font-semibold flex items-center gap-1.5 cursor-pointer no-print"
            >
              <Printer className="w-4 h-4 text-cyan-300" />
              <span>Print Shift Summary</span>
            </button>
            <button
              type="button"
              disabled={closingNow}
              onClick={handleCloseNow}
              className="px-4 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50 no-print"
            >
              <FileText className="w-4 h-4" />
              <span>{closingNow ? 'Archiving...' : 'Close Current Cycle & Download PDF'}</span>
            </button>
          </div>
        </div>

        {/* Live Unclosed Cycle Snapshot */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs tabular-nums">
          <div className="clay-card rounded-xl p-3">
            <div className="text-slate-400 text-[11px]">Active Cycle Orders</div>
            <div className="text-lg font-bold text-white">{liveSummary.validOrdersCount}</div>
            {liveSummary.cancelledOrdersCount > 0 && (
              <div className="text-[10px] text-amber-300">
                {liveSummary.cancelledOrdersCount} cancelled excluded
              </div>
            )}
          </div>
          <div className="clay-card rounded-xl p-3">
            <div className="text-slate-400 text-[11px]">Total Sales (Cycle)</div>
            <div className="text-lg font-bold text-cyan-300 font-mono">
              {formatPkr(liveSummary.netSalesPkr)}
            </div>
          </div>
          <div className="clay-card rounded-xl p-3">
            <div className="text-slate-400 text-[11px]">Cash Sales / Online</div>
            <div className="text-sm font-bold text-white font-mono">
              {formatPkr(liveSummary.cashSalesPkr)} / {formatPkr(liveSummary.digitalSalesPkr)}
            </div>
          </div>
          <div className="clay-card rounded-xl p-3">
            <div className="text-slate-400 text-[11px]">Cash Out (Daraj Expenses)</div>
            <div className="text-lg font-bold text-rose-300 font-mono">
              {formatPkr(liveSummary.cashOutExpensesPkr)}
            </div>
          </div>
          <div className="rounded-xl p-3 bg-emerald-500/15 border border-emerald-400/35 col-span-2 sm:col-span-1">
            <div className="text-emerald-200 text-[11px] font-semibold">Live Cash in Daraj</div>
            <div className="text-lg font-extrabold text-emerald-300 font-mono">
              {formatPkr(liveSummary.expectedCashInDrawerPkr)}
            </div>
          </div>
        </div>
      </div>

      {/* Search Bar */}
      <div className="glass-panel rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-4 h-4 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Search saved daily reports by date or closing time..."
            className="w-full min-h-[40px] ps-9 pe-3 rounded-xl bg-slate-950 border border-slate-800 text-xs text-white"
          />
        </div>
        <div className="text-xs text-slate-400 tabular-nums">
          Total Saved Daily Reports: <strong className="text-white">{dailyReports.length}</strong>
        </div>
      </div>

      {/* Saved Reports Archive Cards */}
      {filteredReports.length === 0 ? (
        <div className="glass-panel rounded-2xl p-10 text-center space-y-2 text-xs text-slate-400">
          <Calendar className="w-8 h-8 text-slate-500 mx-auto" />
          <p className="text-sm font-semibold text-slate-200">No archived daily closing reports yet.</p>
          <p>
            Reports save automatically whenever closing time ({businessCycle.closingTimeLabel}) passes, or click{' '}
            <strong className="text-amber-300">Close Current Cycle &amp; Download PDF</strong> above to save today&apos;s report right now.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {filteredReports.map((rep) => {
            const isExpanded = expandedId === rep.id;
            return (
              <div key={rep.id} className="glass-panel rounded-2xl p-5 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-sm sm:text-base font-bold text-white">
                        {rep.businessDateLabel}
                      </h3>
                      <span
                        className={`px-2 py-0.5 rounded-md text-[10px] font-bold uppercase ${
                          rep.triggerMode === 'auto_closing'
                            ? 'bg-cyan-500/20 text-cyan-200 border border-cyan-400/30'
                            : 'bg-amber-500/20 text-amber-200 border border-amber-400/30'
                        }`}
                      >
                        {rep.triggerMode === 'auto_closing' ? `Auto Closing (${rep.closingTimeLabel})` : 'Manual Close'}
                      </span>
                      {rep.pdfAutoGenerated && (
                        <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-emerald-500/20 text-emerald-200 border border-emerald-400/30 inline-flex items-center gap-1">
                          <CheckCircle2 className="w-3 h-3" />
                          <span>PDF Ready</span>
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-400">
                      Saved: {formatKarachiTime(rep.createdAt)} · By {rep.actorEmail}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <button
                      type="button"
                      onClick={() => {
                        downloadDailyReportArchivePdf(rep, settings);
                        pushToast('success', `Downloaded Daily PDF (${rep.businessDateLabel}).`);
                      }}
                      className="px-3.5 py-2 rounded-xl bg-cyan-400 hover:bg-cyan-300 text-slate-950 font-bold flex items-center gap-1.5 cursor-pointer"
                    >
                      <FileText className="w-3.5 h-3.5" />
                      <span>Download Daily PDF</span>
                    </button>

                    {rep.ordersSnapshot.length > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          exportCsvFile(
                            `dera-daily-${rep.cycleKey}.csv`,
                            ['OrderNumber', 'Date', 'Type', 'Customer/Table', 'Payment', 'TotalPKR', 'Status'],
                            rep.ordersSnapshot.map((o) => [
                              o.orderNumber,
                              o.createdAt,
                              o.orderType,
                              o.customerName || o.tableLabel || 'Walk-in',
                              o.paymentMethod,
                              o.totalPkr,
                              o.status,
                            ]),
                          )
                        }
                        className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold flex items-center gap-1.5 cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>CSV</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => setExpandedId(isExpanded ? null : rep.id)}
                      className="px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-slate-200 font-semibold flex items-center gap-1 cursor-pointer"
                    >
                      <span>{isExpanded ? 'Hide' : 'Details'}</span>
                      {isExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                </div>

                {/* Key Daily Totals Row */}
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-xs tabular-nums">
                  <div className="clay-card rounded-xl p-3">
                    <div className="text-slate-400 text-[11px]">Valid Orders</div>
                    <div className="font-bold text-white text-sm">{rep.totalOrders}</div>
                    {rep.cancelledOrdersCount > 0 && (
                      <div className="text-[10px] text-amber-300">{rep.cancelledOrdersCount} cancelled excl.</div>
                    )}
                  </div>
                  <div className="clay-card rounded-xl p-3">
                    <div className="text-slate-400 text-[11px]">Total Net Sales</div>
                    <div className="font-bold text-cyan-300 font-mono text-sm">{formatPkr(rep.netSalesPkr)}</div>
                  </div>
                  <div className="clay-card rounded-xl p-3">
                    <div className="text-slate-400 text-[11px]">Cash Sales (+)</div>
                    <div className="font-bold text-emerald-300 font-mono text-sm">{formatPkr(rep.cashSalesPkr)}</div>
                  </div>
                  <div className="clay-card rounded-xl p-3">
                    <div className="text-slate-400 text-[11px]">Online Sales</div>
                    <div className="font-bold text-sky-300 font-mono text-sm">{formatPkr(rep.digitalSalesPkr)}</div>
                  </div>
                  <div className="clay-card rounded-xl p-3">
                    <div className="text-slate-400 text-[11px]">Cash Out (−)</div>
                    <div className="font-bold text-rose-300 font-mono text-sm">
                      {formatPkr(rep.cashOutExpensesPkr)}
                    </div>
                  </div>
                  <div className="rounded-xl p-3 bg-emerald-500/15 border border-emerald-400/35">
                    <div className="text-emerald-200 text-[11px] flex items-center gap-1">
                      <Wallet className="w-3 h-3" />
                      <span>Cash in Daraj</span>
                    </div>
                    <div className="font-extrabold text-emerald-300 font-mono text-sm">
                      {formatPkr(rep.expectedCashInDrawerPkr)}
                    </div>
                  </div>
                </div>

                {/* Expanded Breakdown */}
                {isExpanded && (
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pt-2 border-t border-slate-800/80 text-xs">
                    <div className="clay-card rounded-2xl p-4 space-y-2">
                      <div className="font-bold text-white">Top Dishes Sold ({rep.topDishes.length})</div>
                      {rep.topDishes.length === 0 ? (
                        <p className="text-slate-400">No dishes recorded.</p>
                      ) : (
                        <div className="space-y-1 max-h-48 overflow-y-auto">
                          {rep.topDishes.map((d) => (
                            <div key={d.name} className="flex justify-between text-slate-300 tabular-nums">
                              <span>
                                {d.qty}× {d.name}
                              </span>
                              <span className="font-mono text-cyan-300">{formatPkr(d.revPkr)}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="clay-card rounded-2xl p-4 space-y-2">
                      <div className="font-bold text-white">
                        Table Activity ({rep.tableBreakdown.length}) · Dine-In Guests: {rep.dineInGuests}
                      </div>
                      {rep.tableBreakdown.length === 0 ? (
                        <p className="text-slate-400">No dine-in tables recorded in this cycle.</p>
                      ) : (
                        <div className="space-y-1 max-h-48 overflow-y-auto">
                          {rep.tableBreakdown.map((tb) => (
                            <div key={tb.tableLabel} className="flex justify-between text-slate-300 tabular-nums">
                              <span>
                                {tb.tableLabel} ({tb.floorName}) — {tb.guestsCount}g · {tb.ordersCount} orders
                              </span>
                              <span className="font-mono text-emerald-300">{formatPkr(tb.salesPkr)}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
