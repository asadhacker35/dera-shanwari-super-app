import React, {useMemo, useState} from 'react';
import {
  ArrowLeft,
  ChevronRight,
  Download,
  History,
  Plus,
  Receipt,
  Trash2,
  Users,
  Wallet,
} from 'lucide-react';
import {useAdminData} from '../context/AdminDataContext';
import {formatKarachiTime, formatPkr, getKarachiDateKey} from '../lib/format';
import {exportCsvFile} from '../lib/reports';
import type {CashSession, ExpenseRecord} from '../types';

type MoneySubScreen = 'home' | 'cash_drawer' | 'add_expense' | 'expenses_ledger' | 'khata' | 'history';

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

  const [activeScreen, setActiveScreen] = useState<MoneySubScreen>('home');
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
  const closedSessions = useMemo(() => cashSessions.filter((c) => c.status === 'closed'), [cashSessions]);

  const todayKey = getKarachiDateKey();
  const todayCashSales = useMemo(
    () =>
      orders
        .filter(
          (o) =>
            o.status !== 'cancelled' &&
            o.paymentMethod === 'Cash' &&
            getKarachiDateKey(o.createdAt ?? '') === todayKey,
        )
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
  const totalExpensesPkr = useMemo(() => expenses.reduce((s, e) => s + e.amountPkr, 0), [expenses]);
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
    setActiveScreen('expenses_ledger');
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

  const screenTitles: Record<Exclude<MoneySubScreen, 'home'>, string> = {
    cash_drawer: `Cash Drawer (${todayKey})`,
    add_expense: 'Record Operational Expense',
    expenses_ledger: `Expenses Ledger (${expenses.length})`,
    khata: `Customer Khata Ledger (${customers.length})`,
    history: `Closed Cash History (${closedSessions.length})`,
  };

  // --- SUB-SCREENS (Focused, clean, Back button) ---
  if (activeScreen !== 'home') {
    return (
      <div className="space-y-4">
        <div className="bg-[var(--ds-surface)] border border-[var(--ds-border)] rounded-xl p-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => setActiveScreen('home')}
              className="h-9 px-3 rounded-lg bg-[var(--ds-surface-2)] hover:bg-[var(--ds-border)] text-[var(--ds-text)] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer shrink-0"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Money</span>
            </button>
            <h2 className="text-sm font-bold text-[var(--ds-text)] truncate">{screenTitles[activeScreen]}</h2>
          </div>
          {activeScreen === 'expenses_ledger' && (
            <button
              type="button"
              onClick={() =>
                exportCsvFile(
                  'dera-shanwari-expenses.csv',
                  ['Date', 'Category', 'Title', 'AmountPKR', 'Source', 'RecordedBy'],
                  expenses.map((e) => [e.dateKey, e.category, e.title, e.amountPkr, e.paymentSource, e.actorEmail || '']),
                )
              }
              className="h-8 px-3 rounded-lg bg-blue-600 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              <span>CSV</span>
            </button>
          )}
        </div>

        {activeScreen === 'cash_drawer' && (
          <div className="bg-[var(--ds-surface)] border border-[var(--ds-border)] rounded-xl p-4 space-y-3.5">
            {!openSession ? (
              <div className="space-y-3 text-xs">
                <p className="text-[var(--ds-muted)]">
                  Open a cash drawer session at the start of your shift to track cash in and cash out.
                </p>
                <div className="flex gap-2">
                  <input
                    type="number"
                    value={openingCash}
                    onChange={(e) => setOpeningCash(e.target.value)}
                    placeholder="Opening cash PKR"
                    className="flex-1 h-10 px-3 rounded-lg bg-[var(--ds-surface-2)] border border-[var(--ds-border)] text-[var(--ds-text)] font-mono"
                  />
                  <button
                    type="button"
                    onClick={handleOpenCashDrawer}
                    className="h-10 px-4 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold cursor-pointer transition"
                  >
                    Open Drawer
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-3 text-xs">
                <div className="rounded-xl bg-[var(--ds-surface-2)] border border-[var(--ds-border)] p-3.5 space-y-2 tabular-nums">
                  <div className="flex justify-between">
                    <span className="text-[var(--ds-muted)]">Opening Balance</span>
                    <span className="font-mono font-bold text-[var(--ds-text)]">
                      {formatPkr(openSession.openingBalancePkr)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[var(--ds-muted)]">Today Cash Sales (+)</span>
                    <span className="font-mono font-bold text-emerald-600 dark:text-emerald-400">
                      {formatPkr(todayCashSales)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[var(--ds-muted)]">Cash Drawer Expenses (-)</span>
                    <span className="font-mono font-bold text-red-600 dark:text-rose-400">
                      {formatPkr(todayCashExpenses)}
                    </span>
                  </div>
                  <div className="flex justify-between font-bold border-t border-[var(--ds-border)] pt-2">
                    <span className="text-[var(--ds-text)]">Expected Cash in Drawer</span>
                    <span className="font-mono text-blue-600 dark:text-blue-400">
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
                    className="flex-1 h-10 px-3 rounded-lg bg-[var(--ds-surface-2)] border border-[var(--ds-border)] text-[var(--ds-text)] font-mono"
                  />
                  <button
                    type="button"
                    onClick={handleCloseCashDrawer}
                    className="h-10 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-bold cursor-pointer transition"
                  >
                    Close &amp; Reconcile
                  </button>
                </div>
                <input
                  type="text"
                  value={cashNotes}
                  onChange={(e) => setCashNotes(e.target.value)}
                  placeholder="Reconciliation notes (optional)"
                  className="w-full h-10 px-3 rounded-lg bg-[var(--ds-surface-2)] border border-[var(--ds-border)] text-[var(--ds-text)]"
                />
              </div>
            )}
          </div>
        )}

        {activeScreen === 'add_expense' && (
          <form
            onSubmit={handleAddExpense}
            className="bg-[var(--ds-surface)] border border-[var(--ds-border)] rounded-xl p-4 space-y-3"
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
              <select
                value={expCat}
                onChange={(e) => setExpCat(e.target.value)}
                className="h-10 px-3 rounded-lg bg-[var(--ds-surface-2)] border border-[var(--ds-border)] text-[var(--ds-text)]"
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
                className="h-10 px-3 rounded-lg bg-[var(--ds-surface-2)] border border-[var(--ds-border)] text-[var(--ds-text)]"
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
                className="h-10 px-3 rounded-lg bg-[var(--ds-surface-2)] border border-[var(--ds-border)] text-[var(--ds-text)]"
                required
              />
              <input
                type="number"
                value={expAmount}
                onChange={(e) => setExpAmount(e.target.value)}
                placeholder="Amount PKR"
                className="h-10 px-3 rounded-lg bg-[var(--ds-surface-2)] border border-[var(--ds-border)] text-[var(--ds-text)] font-mono"
                required
              />
              <input
                type="date"
                value={expDate}
                onChange={(e) => setExpDate(e.target.value)}
                className="h-10 px-3 rounded-lg bg-[var(--ds-surface-2)] border border-[var(--ds-border)] text-[var(--ds-text)]"
              />
              <input
                type="text"
                value={expNotes}
                onChange={(e) => setExpNotes(e.target.value)}
                placeholder="Notes (optional)"
                className="h-10 px-3 rounded-lg bg-[var(--ds-surface-2)] border border-[var(--ds-border)] text-[var(--ds-text)]"
              />
            </div>
            <button
              type="submit"
              className="w-full h-11 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer transition"
            >
              <Plus className="w-4 h-4" />
              <span>Save Expense</span>
            </button>
          </form>
        )}

        {activeScreen === 'expenses_ledger' && (
          <div className="bg-[var(--ds-surface)] border border-[var(--ds-border)] rounded-xl overflow-hidden">
            {expenses.length === 0 ? (
              <div className="py-10 text-center text-xs text-[var(--ds-muted)]">No expenses recorded yet.</div>
            ) : (
              <div className="divide-y divide-[var(--ds-border)]">
                {expenses.map((exp) => (
                  <div key={exp.id} className="p-3.5 flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <div className="font-bold text-[var(--ds-text)] truncate">{exp.title}</div>
                      <div className="text-[11px] text-[var(--ds-muted)]">
                        {exp.dateKey} · {exp.category} · {exp.paymentSource}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="font-mono font-bold text-amber-600 dark:text-amber-400 tabular-nums">
                        {formatPkr(exp.amountPkr)}
                      </span>
                      <button
                        type="button"
                        onClick={() => safeDeleteDoc('expenses', exp.id)}
                        className="p-1.5 rounded-md text-[var(--ds-muted)] hover:text-red-600 cursor-pointer"
                        title="Delete expense"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {activeScreen === 'khata' && (
          <div className="bg-[var(--ds-surface)] border border-[var(--ds-border)] rounded-xl p-4 space-y-2.5">
            {customers.length === 0 ? (
              <p className="text-xs text-[var(--ds-muted)] py-6 text-center">
                Customers attached during POS orders appear here automatically.
              </p>
            ) : (
              customers.map((c) => {
                const customAmt = Number(khataAmountByCust[c.id] || 0);
                const isBusy = khataBusyId === c.id;
                return (
                  <div
                    key={c.id}
                    className="rounded-xl bg-[var(--ds-surface-2)] border border-[var(--ds-border)] p-3 space-y-2 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-bold text-[var(--ds-text)] truncate">{c.name}</div>
                        <div className="text-[var(--ds-muted)] font-mono text-[11px]">
                          {c.phone} · Orders: {c.totalOrders}
                        </div>
                      </div>
                      <span className="font-mono font-bold text-blue-600 dark:text-blue-400 tabular-nums shrink-0">
                        {formatPkr(c.khataBalancePkr || 0)}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <input
                        type="number"
                        min={1}
                        value={khataAmountByCust[c.id] || ''}
                        onChange={(e) => setKhataAmountByCust((prev) => ({...prev, [c.id]: e.target.value}))}
                        placeholder="PKR"
                        className="w-24 h-8 px-2.5 rounded-lg bg-[var(--ds-surface)] border border-[var(--ds-border)] font-mono text-[11px] text-[var(--ds-text)]"
                      />
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void adjustKhata(c, 'credit_charge', customAmt > 0 ? customAmt : 500)}
                        className="h-8 px-2.5 rounded-lg bg-amber-500/15 text-amber-800 dark:text-amber-300 font-bold cursor-pointer disabled:opacity-50"
                      >
                        +{customAmt > 0 ? customAmt : 500} Charge
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void adjustKhata(c, 'repayment', customAmt > 0 ? customAmt : 500)}
                        className="h-8 px-2.5 rounded-lg bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 font-bold cursor-pointer disabled:opacity-50"
                      >
                        -{customAmt > 0 ? customAmt : 500} Repay
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        )}

        {activeScreen === 'history' && (
          <div className="bg-[var(--ds-surface)] border border-[var(--ds-border)] rounded-xl p-4 space-y-2">
            {closedSessions.length === 0 ? (
              <p className="text-xs text-[var(--ds-muted)] py-6 text-center">No closed cash sessions yet.</p>
            ) : (
              closedSessions.map((cs) => (
                <div
                  key={cs.id}
                  className="rounded-xl bg-[var(--ds-surface-2)] border border-[var(--ds-border)] p-3 flex justify-between text-xs"
                >
                  <div>
                    <div className="font-bold text-[var(--ds-text)]">{formatKarachiTime(cs.closedAt)}</div>
                    <div className="text-[var(--ds-muted)] text-[11px]">By {cs.openedBy}</div>
                  </div>
                  <div className="text-right font-mono tabular-nums">
                    <div className="font-bold text-[var(--ds-text)]">
                      Counted: {formatPkr(cs.actualClosingPkr || 0)}
                    </div>
                    <div className={(cs.differencePkr || 0) === 0 ? 'text-emerald-600 font-bold' : 'text-amber-600 font-bold'}>
                      Diff: {formatPkr(cs.differencePkr || 0)}
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        )}
      </div>
    );
  }

  // --- CLEAN MONEY HOME (4 KPIs + Screen Launchers) ---
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-[var(--ds-surface)] border border-[var(--ds-border)] rounded-xl p-3.5">
          <div className="text-[11px] font-medium text-[var(--ds-muted)]">Today Cash Sales</div>
          <div className="text-lg font-bold font-mono text-emerald-600 dark:text-emerald-400 tabular-nums mt-0.5">
            {formatPkr(todayCashSales)}
          </div>
        </div>
        <div className="bg-[var(--ds-surface)] border border-[var(--ds-border)] rounded-xl p-3.5">
          <div className="text-[11px] font-medium text-[var(--ds-muted)]">Drawer Expenses</div>
          <div className="text-lg font-bold font-mono text-red-600 dark:text-rose-400 tabular-nums mt-0.5">
            {formatPkr(todayCashExpenses)}
          </div>
        </div>
        <div className="bg-[var(--ds-surface)] border border-[var(--ds-border)] rounded-xl p-3.5">
          <div className="text-[11px] font-medium text-[var(--ds-muted)]">Total Expenses</div>
          <div className="text-lg font-bold font-mono text-amber-600 dark:text-amber-400 tabular-nums mt-0.5">
            {formatPkr(totalExpensesPkr)}
          </div>
        </div>
        <div className="bg-[var(--ds-surface)] border border-[var(--ds-border)] rounded-xl p-3.5">
          <div className="text-[11px] font-medium text-[var(--ds-muted)]">Customer Khata</div>
          <div className="text-lg font-bold font-mono text-blue-600 dark:text-blue-400 tabular-nums mt-0.5">
            {formatPkr(totalKhataPkr)}
          </div>
        </div>
      </div>

      {/* Screen Launchers */}
      <div className="bg-[var(--ds-surface)] border border-[var(--ds-border)] rounded-2xl divide-y divide-[var(--ds-border)] overflow-hidden">
        {(
          [
            {
              id: 'cash_drawer' as const,
              title: 'Cash Drawer Reconciliation',
              sub: openSession
                ? `Open · Expected ${formatPkr(openSession.openingBalancePkr + todayCashSales - todayCashExpenses)}`
                : 'Closed · Tap to open shift drawer',
              icon: <Wallet className="w-4 h-4 text-blue-600 dark:text-blue-400" />,
            },
            {
              id: 'add_expense' as const,
              title: 'Record Expense',
              sub: 'Log ingredients, fuel, staff advance, or utilities',
              icon: <Plus className="w-4 h-4 text-amber-600 dark:text-amber-400" />,
            },
            {
              id: 'expenses_ledger' as const,
              title: `Expenses Ledger & CSV (${expenses.length})`,
              sub: `Total logged: ${formatPkr(totalExpensesPkr)}`,
              icon: <Receipt className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />,
            },
            {
              id: 'khata' as const,
              title: `Customer Directory & Khata (${customers.length})`,
              sub: `Outstanding Khata: ${formatPkr(totalKhataPkr)}`,
              icon: <Users className="w-4 h-4 text-purple-600 dark:text-purple-400" />,
            },
            {
              id: 'history' as const,
              title: `Closed Cash History (${closedSessions.length})`,
              sub: 'Review past shift cash counts & differences',
              icon: <History className="w-4 h-4 text-slate-600 dark:text-slate-400" />,
            },
          ] as const
        ).map((item) => (
          <button
            key={item.id}
            type="button"
            data-testid={`money-open-${item.id}`}
            onClick={() => setActiveScreen(item.id)}
            className="w-full px-4 py-3.5 hover:bg-[var(--ds-surface-2)] flex items-center justify-between gap-3 text-left cursor-pointer transition"
          >
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-[var(--ds-surface-2)] flex items-center justify-center shrink-0">
                {item.icon}
              </div>
              <div className="min-w-0">
                <div className="text-sm font-bold text-[var(--ds-text)] truncate">{item.title}</div>
                <div className="text-xs text-[var(--ds-muted)] truncate">{item.sub}</div>
              </div>
            </div>
            <ChevronRight className="w-4 h-4 text-[var(--ds-muted)] shrink-0" />
          </button>
        ))}
      </div>
    </div>
  );
};
