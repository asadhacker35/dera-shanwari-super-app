import React, {useMemo, useState} from 'react';
import {
  BarChart3,
  Download,
  FileText,
  Utensils,
} from 'lucide-react';
import {useAdminData} from '../context/AdminDataContext';
import {computeCashDrawerSummary, resolveOpeningCashPkr} from '../lib/businessDay';
import {formatPkr, getKarachiDateKey} from '../lib/format';
import {
  computeDepartmentSalesBreakdown,
  computeTablePeriodStats,
  exportCsvFile,
  generateOperationsPdfReport,
} from '../lib/reports';

export const ReportsView: React.FC = () => {
  const {orders, expenses, attendance, inventoryItems, stockMovements, menuItems, tables, settings, cashSessions} = useAdminData();
  const [period, setPeriod] = useState<'daily' | 'weekly' | 'monthly'>('daily');

  const todayKey = getKarachiDateKey();
  const cutoffKey = useMemo(() => {
    const now = new Date();
    const days = period === 'daily' ? 0 : period === 'weekly' ? 6 : 29;
    return getKarachiDateKey(new Date(now.getTime() - days * 86_400_000));
  }, [period]);

  const periodOrders = useMemo(
    () =>
      orders.filter((o) => {
        const dk = getKarachiDateKey(o.createdAt ?? '');
        return Boolean(dk) && dk >= cutoffKey && dk <= todayKey;
      }),
    [orders, cutoffKey, todayKey],
  );

  const periodExpenses = useMemo(
    () => expenses.filter((e) => e.dateKey >= cutoffKey && e.dateKey <= todayKey),
    [expenses, cutoffKey, todayKey],
  );

  const periodAttendance = useMemo(
    () => attendance.filter((a) => a.dateKey >= cutoffKey && a.dateKey <= todayKey),
    [attendance, cutoffKey, todayKey],
  );

  const tableStats = useMemo(
    () => computeTablePeriodStats(tables, orders, cutoffKey, todayKey),
    [tables, orders, cutoffKey, todayKey],
  );

  const estimatedCogsPkr = useMemo(() => {
    const valid = periodOrders.filter((o) => o.status !== 'cancelled');
    if (valid.length === 0) return null;
    const costMap = new Map(menuItems.map((m) => [m.id, m.costPricePkr]));
    let total = 0;
    for (const o of valid) {
      for (const li of o.items) {
        const c = costMap.get(li.itemId);
        if (typeof c !== 'number') return null;
        total += c * li.quantity;
      }
    }
    return total;
  }, [periodOrders, menuItems]);

  const channelSummary = useMemo(() => {
    const valid = periodOrders.filter((o) => o.status !== 'cancelled');
    return (['pos_walkin', 'whatsapp', 'customer_web', 'phone_call'] as const).map((ch) => {
      const list = valid.filter((o) => o.channel === ch);
      return {
        channel: ch,
        label:
          ch === 'pos_walkin'
            ? 'POS / Walk-in'
            : ch === 'customer_web'
              ? 'Customer App'
              : ch === 'whatsapp'
                ? 'WhatsApp'
                : 'Phone Call',
        count: list.length,
        totalPkr: list.reduce((s, o) => s + o.totalPkr, 0),
      };
    });
  }, [periodOrders]);

  const reportMetrics = useMemo(() => {
    const valid = periodOrders.filter((o) => o.status !== 'cancelled');
    const totalSalesPkr = valid.reduce((s, o) => s + (o.totalPkr || 0), 0);
    const totalExpensesPkr = periodExpenses.reduce((s, e) => s + (e.amountPkr || 0), 0);
    const netProfitPkr = totalSalesPkr - totalExpensesPkr - (estimatedCogsPkr ?? 0);

    // Payment method breakdown
    const payMap = new Map<string, {method: string; count: number; totalPkr: number}>();
    valid.forEach((o) => {
      const m = o.paymentMethod || 'Cash';
      const cur = payMap.get(m) || {method: m, count: 0, totalPkr: 0};
      cur.count += 1;
      cur.totalPkr += o.totalPkr || 0;
      payMap.set(m, cur);
    });
    const paymentBreakdown = Array.from(payMap.values()).sort((a, b) => b.totalPkr - a.totalPkr);

    // Popular items
    const itemMap = new Map<string, {name: string; qty: number; revenuePkr: number}>();
    valid.forEach((o) => {
      (o.items || []).forEach((li) => {
        const key = (li.name || 'Item').trim();
        const cur = itemMap.get(key) || {name: key, qty: 0, revenuePkr: 0};
        cur.qty += li.quantity || 1;
        cur.revenuePkr += li.lineTotalPkr || 0;
        itemMap.set(key, cur);
      });
    });
    const topItems = Array.from(itemMap.values())
      .sort((a, b) => b.qty - a.qty || b.revenuePkr - a.revenuePkr)
      .slice(0, 6);

    // Sales vs Expenses trend buckets
    const bucketDays = period === 'daily' ? 1 : period === 'weekly' ? 7 : 14;
    const trend: {label: string; salesPkr: number; expensesPkr: number}[] = [];
    if (period === 'daily') {
      const labels = ['00-04', '04-08', '08-12', '12-16', '16-20', '20-24'];
      const salesB = [0, 0, 0, 0, 0, 0];
      valid.forEach((o) => {
        const dt = new Date(o.createdAt || '');
        if (!Number.isNaN(dt.getTime())) {
          const hr = Number(
            dt.toLocaleString('en-GB', {timeZone: 'Asia/Karachi', hour: '2-digit', hour12: false}),
          );
          const idx = Math.min(5, Math.max(0, Math.floor((Number.isFinite(hr) ? hr : 0) / 4)));
          salesB[idx] += o.totalPkr || 0;
        }
      });
      labels.forEach((lbl, i) => trend.push({label: lbl, salesPkr: salesB[i], expensesPkr: 0}));
    } else {
      const nowMs = Date.now();
      for (let i = bucketDays - 1; i >= 0; i--) {
        const dk = getKarachiDateKey(new Date(nowMs - i * 86_400_000));
        const daySales = valid
          .filter((o) => getKarachiDateKey(o.createdAt ?? '') === dk)
          .reduce((s, o) => s + (o.totalPkr || 0), 0);
        const dayExp = periodExpenses
          .filter((e) => e.dateKey === dk)
          .reduce((s, e) => s + (e.amountPkr || 0), 0);
        trend.push({label: dk.slice(5), salesPkr: daySales, expensesPkr: dayExp});
      }
    }
    const maxTrend = Math.max(1, ...trend.map((t) => Math.max(t.salesPkr, t.expensesPkr)));

    // Staff attendance counts
    const presentCount = periodAttendance.filter((a) => a.status === 'present' || a.status === 'late').length;
    const halfDayCount = periodAttendance.filter((a) => a.status === 'half_day').length;
    const absentCount = periodAttendance.filter((a) => a.status === 'absent').length;

    return {
      validCount: valid.length,
      totalSalesPkr,
      totalExpensesPkr,
      netProfitPkr,
      paymentBreakdown,
      topItems,
      trend,
      maxTrend,
      presentCount,
      halfDayCount,
      absentCount,
    };
  }, [periodOrders, periodExpenses, periodAttendance, estimatedCogsPkr, period]);

  const handleDownloadPdf = () => {
    const cashDrawer = computeCashDrawerSummary({
      orders: periodOrders,
      expenses: periodExpenses,
      openingCashPkr: resolveOpeningCashPkr(settings, cashSessions),
    });
    generateOperationsPdfReport({
      title: `${period.toUpperCase()} OPERATIONS REPORT`,
      periodLabel: period === 'daily' ? todayKey : `${cutoffKey} to ${todayKey}`,
      settings,
      orders: periodOrders,
      expenses: periodExpenses,
      attendance: periodAttendance,
      inventory: inventoryItems,
      movements: stockMovements,
      estimatedCogsPkr,
      menuItems,
      tableStats,
      cashDrawer,
    });
  };

  return (
    <div className="space-y-4">
      {/* Compact Period & Export Bar */}
      <div className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-xl shadow-xs p-3 flex flex-wrap items-center justify-between gap-2.5">
        <div className="inline-flex items-center gap-1 p-1 bg-[#F5F7FA] dark:bg-slate-950 rounded-lg border border-[#E5E7EB] dark:border-slate-800">
          {(['daily', 'weekly', 'monthly'] as const).map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => setPeriod(p)}
              className={`h-7 px-3.5 rounded-md text-xs font-semibold capitalize cursor-pointer transition ${
                period === p
                  ? 'bg-[#2563EB] text-white'
                  : 'text-[#667085] dark:text-slate-300 hover:text-[#172033]'
              }`}
            >
              {p}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() =>
              exportCsvFile(
                `dera-orders-${period}.csv`,
                ['OrderNumber', 'Date', 'Channel', 'Type', 'Table', 'Guests', 'Status', 'SubtotalPKR', 'DiscountPKR', 'DeliveryFeePKR', 'TotalPKR', 'Payment'],
                periodOrders.map((o) => [
                  o.orderNumber,
                  o.createdAt,
                  o.channel,
                  o.orderType,
                  o.tableLabel || '',
                  o.guestCount || '',
                  o.status,
                  o.subtotalPkr,
                  o.discountPkr,
                  o.deliveryFeePkr,
                  o.totalPkr,
                  o.paymentMethod,
                ]),
              )
            }
            className="h-8 px-3 rounded-lg bg-[#F8FAFC] dark:bg-slate-800 border border-[#E5E7EB] dark:border-slate-700 hover:bg-slate-100 text-xs font-semibold text-[#344054] dark:text-slate-100 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export CSV</span>
          </button>

          <button
            type="button"
            onClick={handleDownloadPdf}
            className="h-8 px-3.5 rounded-lg bg-[#2563EB] hover:bg-blue-700 text-white font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer transition"
          >
            <FileText className="w-3.5 h-3.5" />
            <span>Download {period.toUpperCase()} PDF</span>
          </button>
        </div>
      </div>

      {/* Top Financial KPI Summary */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-xl shadow-xs p-3.5">
          <div className="text-[11px] font-medium text-[#667085] dark:text-slate-400">Net Sales ({reportMetrics.validCount} orders)</div>
          <div className="text-lg font-bold font-mono text-[#172033] dark:text-white tabular-nums mt-0.5">
            {formatPkr(reportMetrics.totalSalesPkr)}
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-xl shadow-xs p-3.5">
          <div className="text-[11px] font-medium text-[#667085] dark:text-slate-400">Expenses ({periodExpenses.length})</div>
          <div className="text-lg font-bold font-mono text-[#D97706] dark:text-amber-400 tabular-nums mt-0.5">
            {formatPkr(reportMetrics.totalExpensesPkr)}
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-xl shadow-xs p-3.5">
          <div className="text-[11px] font-medium text-[#667085] dark:text-slate-400">Operating Balance</div>
          <div
            className={`text-lg font-bold font-mono tabular-nums mt-0.5 ${
              reportMetrics.netProfitPkr >= 0
                ? 'text-[#16A34A] dark:text-emerald-400'
                : 'text-[#DC2626] dark:text-rose-400'
            }`}
          >
            {formatPkr(reportMetrics.netProfitPkr)}
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-xl shadow-xs p-3.5">
          <div className="text-[11px] font-medium text-[#667085] dark:text-slate-400">Attendance (P / H / A)</div>
          <div className="text-lg font-bold font-mono text-[#2563EB] dark:text-blue-400 tabular-nums mt-0.5">
            {reportMetrics.presentCount} / {reportMetrics.halfDayCount} / {reportMetrics.absentCount}
          </div>
        </div>
      </div>

      {/* Real Firebase Sales vs Expenses Trend + Payment & Top Dishes */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-xl shadow-xs p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-[#172033] dark:text-white flex items-center gap-1.5">
              <BarChart3 className="w-4 h-4 text-[#2563EB]" />
              <span>{period === 'daily' ? 'Today Sales by 4-Hour Window' : 'Sales vs Expenses Trend'}</span>
            </h3>
            <div className="flex items-center gap-3 text-[11px] text-[#667085]">
              <span className="inline-flex items-center gap-1">
                <span className="w-2.5 h-2.5 rounded-xs bg-[#2563EB]" /> Sales
              </span>
              {period !== 'daily' && (
                <span className="inline-flex items-center gap-1">
                  <span className="w-2.5 h-2.5 rounded-xs bg-[#D97706]" /> Expenses
                </span>
              )}
            </div>
          </div>
          <div className="flex items-end gap-1.5 h-44 pt-4">
            {reportMetrics.trend.map((pt) => {
              const sH = Math.max(pt.salesPkr > 0 ? 6 : 2, Math.round((pt.salesPkr / reportMetrics.maxTrend) * 100));
              const eH = Math.max(pt.expensesPkr > 0 ? 6 : 0, Math.round((pt.expensesPkr / reportMetrics.maxTrend) * 100));
              return (
                <div key={pt.label} className="flex-1 min-w-0 flex flex-col items-center gap-1 h-full justify-end">
                  <div className="w-full flex items-end justify-center gap-0.5 h-32">
                    <div
                      title={`Sales: ${formatPkr(pt.salesPkr)}`}
                      style={{height: `${sH}%`}}
                      className="flex-1 max-w-[18px] rounded-t bg-[#2563EB] transition-all"
                    />
                    {period !== 'daily' && (
                      <div
                        title={`Expenses: ${formatPkr(pt.expensesPkr)}`}
                        style={{height: `${eH}%`}}
                        className="flex-1 max-w-[14px] rounded-t bg-[#D97706] transition-all"
                      />
                    )}
                  </div>
                  <span className="text-[10px] font-mono text-[#667085] dark:text-slate-400 truncate max-w-full">
                    {pt.label}
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        <div className="lg:col-span-5 bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-xl shadow-xs p-4 space-y-4">
          <div className="space-y-2">
            <h3 className="text-sm font-bold text-[#172033] dark:text-white">Payment Methods</h3>
            {reportMetrics.paymentBreakdown.length === 0 ? (
              <p className="text-xs text-[#667085]">No orders in selected period.</p>
            ) : (
              <div className="space-y-1.5 text-xs">
                {reportMetrics.paymentBreakdown.map((pm) => {
                  const pct = reportMetrics.totalSalesPkr > 0 ? Math.round((pm.totalPkr / reportMetrics.totalSalesPkr) * 100) : 0;
                  return (
                    <div key={pm.method} className="space-y-0.5">
                      <div className="flex justify-between">
                        <span className="font-medium text-[#172033] dark:text-slate-200">
                          {pm.method} ({pm.count})
                        </span>
                        <span className="font-mono font-bold text-[#172033] dark:text-white tabular-nums">
                          {formatPkr(pm.totalPkr)} ({pct}%)
                        </span>
                      </div>
                      <div className="h-1.5 rounded-full bg-[#F5F7FA] dark:bg-slate-800 overflow-hidden">
                        <div className="h-full bg-[#2563EB] rounded-full" style={{width: `${pct}%`}} />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="border-t border-[#E5E7EB] dark:border-slate-800 pt-3 space-y-1.5">
            <h4 className="text-xs font-bold uppercase tracking-wider text-[#667085] dark:text-slate-400">
              Top Selling Dishes
            </h4>
            {reportMetrics.topItems.length === 0 ? (
              <p className="text-xs text-[#667085]">No item sales yet.</p>
            ) : (
              <div className="divide-y divide-[#E5E7EB] dark:divide-slate-800 text-xs">
                {reportMetrics.topItems.map((it) => (
                  <div key={it.name} className="py-1.5 flex items-center justify-between gap-2">
                    <span className="font-medium text-[#172033] dark:text-slate-200 truncate">{it.name}</span>
                    <span className="font-mono text-[11px] text-[#667085] dark:text-slate-400 shrink-0 tabular-nums">
                      {it.qty}× · <strong className="text-[#16A34A] dark:text-emerald-400">{formatPkr(it.revenuePkr)}</strong>
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Order Channels Summary */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {channelSummary.map((c) => (
          <div
            key={c.channel}
            className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-xl shadow-xs p-3.5 space-y-0.5"
          >
            <div className="text-xs text-[#667085] dark:text-slate-400 font-medium">{c.label}</div>
            <div className="text-base font-bold font-mono text-[#172033] dark:text-white tabular-nums">
              {formatPkr(c.totalPkr)}
            </div>
            <div className="text-xs text-[#2563EB] dark:text-blue-400 font-semibold tabular-nums">
              {c.count} order(s)
            </div>
          </div>
        ))}
      </div>

      {/* Table-Wise Guests, Orders & Sales Record */}
      <div className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-xl shadow-xs p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-[#172033] dark:text-white flex items-center gap-2">
            <Utensils className="w-4 h-4 text-[#2563EB]" />
            <span>
              Table-Wise Guests &amp; Sales ({period === 'daily' ? todayKey : `${cutoffKey} → ${todayKey}`})
            </span>
          </h3>
          <span className="text-xs text-[#667085] dark:text-slate-400 tabular-nums">
            Total Guests: {tableStats.reduce((s, t) => s + t.guestsCount, 0)} · Table Orders:{' '}
            {tableStats.reduce((s, t) => s + t.ordersCount, 0)}
          </span>
        </div>

        {tableStats.length === 0 ? (
          <p className="text-xs text-[#667085] dark:text-slate-400 py-4 text-center">No dining tables configured yet.</p>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5 text-xs">
            {tableStats.map((tb) => (
              <div
                key={tb.tableId}
                className="rounded-lg bg-[#F8FAFC] dark:bg-slate-950/60 border border-[#E5E7EB] dark:border-slate-800 p-2.5 space-y-0.5"
              >
                <div className="flex items-center justify-between">
                  <span className="font-bold text-[#172033] dark:text-white">{tb.tableLabel}</span>
                  <span className="text-[10px] text-[#667085] dark:text-slate-400">{tb.floorName}</span>
                </div>
                <div className="text-[#2563EB] dark:text-blue-400 font-mono font-bold tabular-nums">
                  {formatPkr(tb.salesPkr)}
                </div>
                <div className="text-[11px] text-[#667085] dark:text-slate-300 tabular-nums">
                  {tb.guestsCount} guests · {tb.ordersCount} orders
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Profit & Formula Transparency */}
      <div className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-xl shadow-xs p-4 space-y-1.5 text-xs text-[#344054] dark:text-slate-300">
        <div className="font-bold text-[#172033] dark:text-white flex items-center gap-2">
          <BarChart3 className="w-4 h-4 text-[#2563EB]" />
          <span>Profit &amp; Formula Transparency (Asia/Karachi)</span>
        </div>
        <p>
          <strong>Gross Item Sales:</strong> Sum of line subtotals excluding cancelled orders ={' '}
          <span className="font-mono font-bold text-[#172033] dark:text-white">
            {formatPkr(periodOrders.filter((o) => o.status !== 'cancelled').reduce((s, o) => s + o.subtotalPkr, 0))}
          </span>
        </p>
        <p>
          <strong>Expenses ({periodExpenses.length} entries):</strong>{' '}
          <span className="font-mono font-bold text-[#D97706] dark:text-amber-300">
            {formatPkr(periodExpenses.reduce((s, e) => s + e.amountPkr, 0))}
          </span>
        </p>
        <p className="text-[#667085] dark:text-slate-400">
          {estimatedCogsPkr === null
            ? 'Profit Note: One or more sold dishes do not have a cost price configured in Menu Management. Sales are never mislabeled as profit.'
            : `Known COGS: ${formatPkr(estimatedCogsPkr)} · Net Profit = Net Sales - Expenses - Known COGS.`}
        </p>
      </div>
    </div>
  );
};

export {AiAgentView as AiManagerView} from './AiAgentView';
