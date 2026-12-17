import React, {useMemo, useState} from 'react';
import {Download, Plus, Trash2, Wallet} from 'lucide-react';
import {useAdminData} from '../context/AdminDataContext';
import {formatKarachiTime, formatPkr, getKarachiDateKey} from '../lib/format';
import {exportCsvFile} from '../lib/reports';
import type {CashSession, ExpenseRecord} from '../types';

export const FinanceView: React.FC = () => {
  const {
    user,
    expenses,
    cashSessions,
    customers,
    orders,
    safeSetDoc,
    safeUpdateDoc,
    safeDeleteDoc,
    recordKhataOperation,
    pushToast,
  } = useAdminData();
  const [khataAmountByCust, setKhataAmountByCust] = useState<Record<string, string>>({});
  const [khataBusyId, setKhataBusyId] = useState<string | null>(null);

  const [expCat, setExpCat] = useState('Ingredients / Bazaar');
  const [expTitle, setExpTitle] = useState('');
  const [expAmount, setExpAmount] = useState('');
  const [expSource, setExpSource] = useState('Cash Drawer');
  const [expDate, setExpDate] = useState(() => getKarachiDateKey());
  const [expNotes, setExpNotes] = useState('');

  const [openingCash, setOpeningCash] = useState('0');
  const [actualClosing, setActualClosing] = useState('');
  const [cashNotes, setCashNotes] = useState('');

  const openSession = useMemo(() => cashSessions.find((c) => c.status === 'open') || null, [cashSessions]);

  const todayKey = getKarachiDateKey();
  const todayCashSales = useMemo(
    () =>
      orders
        .filter((o) => o.status !== 'cancelled' && o.paymentMethod === 'Cash' && getKarachiDateKey(o.createdAt ?? '') === todayKey)
        .reduce((s, o) => s + (o.paidPkr || o.totalPkr || 0), 0),
    [orders, todayKey],
  );
  const todayCashExpenses = useMemo(
    () =>
      expenses
        .filter((e) => e.dateKey === todayKey && e.paymentSource === 'Cash Drawer')
        .reduce((s, e) => s + e.amountPkr, 0),
    [expenses, todayKey],
  );

  const totalExpensesPkr = useMemo(
    () => expenses.reduce((s, e) => s + e.amountPkr, 0),
    [expenses],
  );
  const totalKhataPkr = useMemo(
    () => customers.reduce((s, c) => s + (c.khataBalancePkr || 0), 0),
    [customers],
  );

  const handleAddExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    const amt = Number(expAmount);
    if (!expTitle.trim() || !Number.isFinite(amt) || amt <= 0) {
      pushToast('warning', 'Enter expense title and positive PKR amount.');
      return;
    }
    const id = `exp_${Date.now()}`;
    const record: ExpenseRecord = {
      id,
      category: expCat,
      title: expTitle.trim(),
      amountPkr: Math.round(amt),
      paymentSource: expSource,
      dateKey: expDate,
      notes: expNotes.trim() || undefined,
      actorEmail: user?.email || 'admin',
      createdAt: new Date().toISOString(),
    };
    await safeSetDoc('expenses', id, record as unknown as Record<string, unknown>);
    setExpTitle('');
    setExpAmount('');
    setExpNotes('');
    pushToast('success', 'Expense logged.');
  };

  const handleOpenCashDrawer = async () => {
    if (openSession) return;
    const id = `cash_${Date.now()}`;
    const session: CashSession = {
      id,
      openedBy: user?.email || 'admin',
      openingBalancePkr: Math.max(0, Math.round(Number(openingCash) || 0)),
      cashInPkr: 0,
      cashOutPkr: 0,
      status: 'open',
      openedAt: new Date().toISOString(),
    };
    await safeSetDoc('cashSessions', id, session as unknown as Record<string, unknown>);
    pushToast('success', 'Cash drawer session opened.');
  };

  const handleCloseCashDrawer = async () => {
    if (!openSession) return;
    const actual = Number(actualClosing);
    if (!Number.isFinite(actual) || actual < 0) {
      pushToast('warning', 'Enter counted closing cash balance.');
      return;
    }
    const expected = openSession.openingBalancePkr + todayCashSales - todayCashExpenses;
    const diff = actual - expected;
    await safeUpdateDoc('cashSessions', openSession.id, {
      cashInPkr: todayCashSales,
      cashOutPkr: todayCashExpenses,
      actualClosingPkr: Math.round(actual),
      differencePkr: Math.round(diff),
      status: 'closed',
      notes: cashNotes.trim() || undefined,
      closedAt: new Date().toISOString(),
    });
    setActualClosing('');
    setCashNotes('');
    pushToast('success', `Cash drawer closed. Difference: ${formatPkr(diff)}.`);
  };

  const adjustKhata = async (
    customer: {id: string; name: string; phone: string},
    type: 'credit_charge' | 'repayment',
    amountPkr: number,
  ) => {
    const amt = Math.round(Number(amountPkr) || 0);
    if (amt <= 0) {
      pushToast('warning', 'Enter an amount greater than Rs 0.');
      return;
    }
    setKhataBusyId(customer.id);
    try {
      const res = await recordKhataOperation({
        customerId: customer.id,
        customerName: customer.name,
        customerPhone: customer.phone,
        type,
        amountPkr: amt,
        paymentMethod: type === 'repayment' ? 'Cash' : undefined,
        referenceNote: 'Admin Finance View entry',
      });
      if (!res.ok) {
        pushToast('warning', res.message);
        return;
      }
      setKhataAmountByCust((prev) => ({...prev, [customer.id]: ''}));
      pushToast('success', res.message);
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Unable to record Khata transaction.');
    } finally {
      setKhataBusyId(null);
    }
  };

  return (
    <div className="space-y-4">
      {/* Compact Finance KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-xl shadow-xs p-3.5">
          <div className="text-[11px] font-medium text-[#667085] dark:text-slate-400">Today Cash Sales</div>
          <div className="text-lg font-bold font-mono text-[#16A34A] dark:text-emerald-400 tabular-nums mt-0.5">
            {formatPkr(todayCashSales)}
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-xl shadow-xs p-3.5">
          <div className="text-[11px] font-medium text-[#667085] dark:text-slate-400">Today Drawer Expenses</div>
          <div className="text-lg font-bold font-mono text-[#DC2626] dark:text-rose-400 tabular-nums mt-0.5">
            {formatPkr(todayCashExpenses)}
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-xl shadow-xs p-3.5">
          <div className="text-[11px] font-medium text-[#667085] dark:text-slate-400">All Logged Expenses</div>
          <div className="text-lg font-bold font-mono text-[#D97706] dark:text-amber-400 tabular-nums mt-0.5">
            {formatPkr(totalExpensesPkr)}
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-xl shadow-xs p-3.5">
          <div className="text-[11px] font-medium text-[#667085] dark:text-slate-400">Customer Khata Total</div>
          <div className="text-lg font-bold font-mono text-[#2563EB] dark:text-blue-400 tabular-nums mt-0.5">
            {formatPkr(totalKhataPkr)}
          </div>
        </div>
      </div>

      {/* Cash Drawer & Add Expense */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-xl shadow-xs p-4 space-y-3.5">
          <h3 className="text-sm font-bold text-[#172033] dark:text-white flex items-center gap-2">
            <Wallet className="w-4 h-4 text-[#2563EB]" />
            <span>Cash Drawer Reconciliation ({todayKey})</span>
          </h3>
          {!openSession ? (
            <div className="space-y-3 text-xs">
              <p className="text-[#667085] dark:text-slate-400">
                Open a cash drawer session at the start of your shift to track cash in and cash out.
              </p>
              <div className="flex gap-2">
                <input
                  type="number"
                  value={openingCash}
                  onChange={(e) => setOpeningCash(e.target.value)}
                  placeholder="Opening cash PKR"
                  className="flex-1 h-9 px-3 rounded-lg bg-[#F8FAFC] dark:bg-slate-950 border border-[#E5E7EB] dark:border-slate-700 text-[#172033] dark:text-white font-mono"
                />
                <button
                  type="button"
                  onClick={handleOpenCashDrawer}
                  className="h-9 px-4 rounded-lg bg-[#16A34A] hover:bg-emerald-700 text-white font-semibold cursor-pointer transition"
                >
                  Open Drawer
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-3 text-xs">
              <div className="rounded-xl bg-[#F8FAFC] dark:bg-slate-950/60 border border-[#E5E7EB] dark:border-slate-800 p-3 space-y-1.5 tabular-nums">
                <div className="flex justify-between">
                  <span className="text-[#667085] dark:text-slate-400">Opening Balance</span>
                  <span className="font-mono font-semibold text-[#172033] dark:text-white">
                    {formatPkr(openSession.openingBalancePkr)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#667085] dark:text-slate-400">Today Cash Sales (+)</span>
                  <span className="font-mono font-semibold text-[#16A34A] dark:text-emerald-400">
                    {formatPkr(todayCashSales)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#667085] dark:text-slate-400">Cash Drawer Expenses (-)</span>
                  <span className="font-mono font-semibold text-[#DC2626] dark:text-rose-400">
                    {formatPkr(todayCashExpenses)}
                  </span>
                </div>
                <div className="flex justify-between font-bold border-t border-[#E5E7EB] dark:border-slate-800 pt-1.5">
                  <span className="text-[#172033] dark:text-white">Expected Cash in Drawer</span>
                  <span className="font-mono text-[#2563EB] dark:text-blue-400">
                    {formatPkr(openSession.openingBalancePkr + todayCashSales - todayCashExpenses)}
                  </span>
                </div>
              </div>
              <div className="flex gap-2">
                <input
                  type="number"
                  value={actualClosing}
                  onChange={(e) => setActualClosing(e.target.value)}
                  placeholder="Counted closing cash PKR"
                  className="flex-1 h-9 px-3 rounded-lg bg-[#F8FAFC] dark:bg-slate-950 border border-[#E5E7EB] dark:border-slate-700 text-[#172033] dark:text-white font-mono"
                />
                <button
                  type="button"
                  onClick={handleCloseCashDrawer}
                  className="h-9 px-4 rounded-lg bg-[#2563EB] hover:bg-blue-700 text-white font-semibold cursor-pointer transition"
                >
                  Close &amp; Reconcile
                </button>
              </div>
              <input
                type="text"
                value={cashNotes}
                onChange={(e) => setCashNotes(e.target.value)}
                placeholder="Reconciliation notes (optional)"
                className="w-full h-9 px-3 rounded-lg bg-[#F8FAFC] dark:bg-slate-950 border border-[#E5E7EB] dark:border-slate-700 text-[#172033] dark:text-white"
              />
            </div>
          )}
        </div>

        <form
          onSubmit={handleAddExpense}
          className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-xl shadow-xs p-4 space-y-3"
        >
          <h3 className="text-sm font-bold text-[#172033] dark:text-white">Record Operational Expense</h3>
          <div className="grid grid-cols-2 gap-2 text-xs">
            <select
              value={expCat}
              onChange={(e) => setExpCat(e.target.value)}
              className="h-9 px-2.5 rounded-lg bg-[#F8FAFC] dark:bg-slate-950 border border-[#E5E7EB] dark:border-slate-700 text-[#172033] dark:text-white"
            >
              <option>Ingredients / Bazaar</option>
              <option>Gas / Electricity / Fuel</option>
              <option>Staff Advance / Meals</option>
              <option>Packaging &amp; Supplies</option>
              <option>Maintenance &amp; Rent</option>
              <option>Other</option>
            </select>
            <select
              value={expSource}
              onChange={(e) => setExpSource(e.target.value)}
              className="h-9 px-2.5 rounded-lg bg-[#F8FAFC] dark:bg-slate-950 border border-[#E5E7EB] dark:border-slate-700 text-[#172033] dark:text-white"
            >
              <option>Cash Drawer</option>
              <option>Owner Wallet</option>
              <option>Bank / JazzCash / EasyPaisa</option>
            </select>
            <input
              type="text"
              value={expTitle}
              onChange={(e) => setExpTitle(e.target.value)}
              placeholder="Expense description"
              className="h-9 px-3 rounded-lg bg-[#F8FAFC] dark:bg-slate-950 border border-[#E5E7EB] dark:border-slate-700 text-[#172033] dark:text-white"
              required
            />
            <input
              type="number"
              value={expAmount}
              onChange={(e) => setExpAmount(e.target.value)}
              placeholder="Amount PKR"
              className="h-9 px-3 rounded-lg bg-[#F8FAFC] dark:bg-slate-950 border border-[#E5E7EB] dark:border-slate-700 text-[#172033] dark:text-white font-mono"
              required
            />
            <input
              type="date"
              value={expDate}
              onChange={(e) => setExpDate(e.target.value)}
              className="h-9 px-3 rounded-lg bg-[#F8FAFC] dark:bg-slate-950 border border-[#E5E7EB] dark:border-slate-700 text-[#172033] dark:text-white"
            />
            <input
              type="text"
              value={expNotes}
              onChange={(e) => setExpNotes(e.target.value)}
              placeholder="Notes (optional)"
              className="h-9 px-3 rounded-lg bg-[#F8FAFC] dark:bg-slate-950 border border-[#E5E7EB] dark:border-slate-700 text-[#172033] dark:text-white"
            />
          </div>
          <button
            type="submit"
            className="w-full h-9 rounded-lg bg-[#D97706] hover:bg-amber-700 text-white font-semibold text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer transition"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Save Expense</span>
          </button>
        </form>
      </div>

      {/* Expense Ledger */}
      <div className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-xl shadow-xs overflow-hidden">
        <div className="px-4 py-3 border-b border-[#E5E7EB] dark:border-slate-800 flex items-center justify-between">
          <h3 className="text-sm font-bold text-[#172033] dark:text-white">Expenses Ledger ({expenses.length})</h3>
          <button
            type="button"
            onClick={() =>
              exportCsvFile(
                'dera-shanwari-expenses.csv',
                ['Date', 'Category', 'Title', 'AmountPKR', 'Source', 'RecordedBy'],
                expenses.map((e) => [e.dateKey, e.category, e.title, e.amountPkr, e.paymentSource, e.actorEmail || '']),
              )
            }
            className="h-8 px-3 rounded-lg bg-[#F8FAFC] dark:bg-slate-800 border border-[#E5E7EB] dark:border-slate-700 hover:bg-slate-100 text-xs font-semibold text-[#2563EB] dark:text-blue-300 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export CSV</span>
          </button>
        </div>
        {expenses.length === 0 ? (
          <div className="py-10 text-center text-xs text-[#667085] dark:text-slate-400">No expenses recorded yet.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-[11px] font-semibold uppercase tracking-wider text-[#667085] dark:text-slate-400 border-b border-[#E5E7EB] dark:border-slate-800 bg-[#F8FAFC] dark:bg-slate-800/60">
                  <th className="py-2.5 px-4">Date</th>
                  <th className="py-2.5 px-4">Category</th>
                  <th className="py-2.5 px-4">Title</th>
                  <th className="py-2.5 px-4">Source</th>
                  <th className="py-2.5 px-4 text-right">Amount</th>
                  <th className="py-2.5 px-4 text-right">Delete</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5E7EB] dark:divide-slate-800">
                {expenses.map((exp) => (
                  <tr key={exp.id} className="hover:bg-[#F8FAFC] dark:hover:bg-slate-800/40">
                    <td className="py-2.5 px-4 font-mono text-[#667085] dark:text-slate-300">{exp.dateKey}</td>
                    <td className="py-2.5 px-4 text-[#667085] dark:text-slate-300">{exp.category}</td>
                    <td className="py-2.5 px-4 font-semibold text-[#172033] dark:text-white">{exp.title}</td>
                    <td className="py-2.5 px-4 text-[#667085] dark:text-slate-400">{exp.paymentSource}</td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-[#D97706] dark:text-amber-400 font-bold">
                      {formatPkr(exp.amountPkr)}
                    </td>
                    <td className="py-2.5 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => safeDeleteDoc('expenses', exp.id)}
                        className="p-1.5 rounded-md text-[#667085] hover:text-[#DC2626] hover:bg-red-50 dark:hover:bg-rose-500/15 cursor-pointer"
                        title="Delete expense"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Customer Khata & Cash Session History */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-xl shadow-xs p-4 space-y-3">
          <h3 className="text-sm font-bold text-[#172033] dark:text-white">Customer Directory &amp; Khata Ledger</h3>
          {customers.length === 0 ? (
            <p className="text-xs text-[#667085] dark:text-slate-400">
              Customers attached during POS orders appear here automatically.
            </p>
          ) : (
            <div className="space-y-2 max-h-64 overflow-y-auto text-xs">
              {customers.map((c) => {
                const customAmt = Number(khataAmountByCust[c.id] || 0);
                const isBusy = khataBusyId === c.id;
                return (
                  <div
                    key={c.id}
                    className="rounded-lg bg-[#F8FAFC] dark:bg-slate-950/60 border border-[#E5E7EB] dark:border-slate-800 p-3 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <div className="font-bold text-[#172033] dark:text-white">{c.name}</div>
                        <div className="text-[#667085] dark:text-slate-400 font-mono text-[11px]">
                          {c.phone} · Orders: {c.totalOrders}
                          {c.creditLimitPkr ? ` · Limit: ${formatPkr(c.creditLimitPkr)}` : ''}
                        </div>
                      </div>
                      <span className="font-mono font-bold text-[#2563EB] dark:text-blue-400 tabular-nums">
                        {formatPkr(c.khataBalancePkr || 0)}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <input
                        type="number"
                        min={1}
                        value={khataAmountByCust[c.id] || ''}
                        onChange={(e) => setKhataAmountByCust((prev) => ({...prev, [c.id]: e.target.value}))}
                        placeholder="Custom PKR"
                        className="w-24 h-7 px-2 rounded-md bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-700 font-mono text-[11px] text-[#172033] dark:text-white"
                      />
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void adjustKhata(c, 'credit_charge', customAmt > 0 ? customAmt : 500)}
                        className="h-7 px-2 rounded-md bg-amber-50 dark:bg-amber-500/20 border border-amber-200 dark:border-amber-500/40 text-[#B45309] dark:text-amber-200 font-semibold cursor-pointer disabled:opacity-50"
                      >
                        +{customAmt > 0 ? customAmt : 500} Charge
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void adjustKhata(c, 'repayment', customAmt > 0 ? customAmt : 500)}
                        className="h-7 px-2 rounded-md bg-emerald-50 dark:bg-emerald-500/20 border border-emerald-200 dark:border-emerald-500/40 text-[#16A34A] dark:text-emerald-300 font-semibold cursor-pointer disabled:opacity-50"
                      >
                        -{customAmt > 0 ? customAmt : 500} Repay
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 rounded-xl shadow-xs p-4 space-y-3">
          <h3 className="text-sm font-bold text-[#172033] dark:text-white">Closed Cash Reconciliation History</h3>
          <div className="space-y-2 max-h-64 overflow-y-auto text-xs">
            {cashSessions
              .filter((c) => c.status === 'closed')
              .map((cs) => (
                <div
                  key={cs.id}
                  className="rounded-lg bg-[#F8FAFC] dark:bg-slate-950/60 border border-[#E5E7EB] dark:border-slate-800 p-3 flex justify-between"
                >
                  <div>
                    <div className="font-semibold text-[#172033] dark:text-white">{formatKarachiTime(cs.closedAt)}</div>
                    <div className="text-[#667085] dark:text-slate-400 text-[11px]">By {cs.openedBy}</div>
                  </div>
                  <div className="text-right font-mono tabular-nums">
                    <div className="font-semibold text-[#172033] dark:text-white">
                      Counted: {formatPkr(cs.actualClosingPkr || 0)}
                    </div>
                    <div
                      className={
                        (cs.differencePkr || 0) === 0
                          ? 'text-[#16A34A] font-semibold'
                          : 'text-[#D97706] font-semibold'
                      }
                    >
                      Diff: {formatPkr(cs.differencePkr || 0)}
                    </div>
                  </div>
                </div>
              ))}
          </div>
        </div>
      </div>
    </div>
  );
};
