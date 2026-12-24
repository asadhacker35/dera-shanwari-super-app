import React, {useMemo, useState} from 'react';
import {
  ArrowLeft,
  Banknote,
  ChevronRight,
  Download,
  Edit3,
  History,
  Plus,
  Receipt,
  Trash2,
  TrendingUp,
  Users,
  Wallet,
} from 'lucide-react';
import {useAdminData} from '../context/AdminDataContext';
import {
  computeMoneyDrawerBreakdown,
  resolveEffectiveOpeningCashPkr,
} from '../lib/cashDrawerCalculations';
import {formatKarachiTime, formatPkr, getKarachiDateKey} from '../lib/format';
import {exportCsvFile} from '../lib/reports';
import type {CashSession, CustomSaleRecord, ExpenseRecord} from '../types';
import {CustomSaleModal, OpeningCashModal} from './CustomSaleModal';

type MoneySubScreen =
  | 'home'
  | 'cash_drawer'
  | 'custom_sales'
  | 'add_expense'
  | 'expenses_ledger'
  | 'khata'
  | 'history';

export const FinanceView: React.FC = () => {
  const {
    user,
    isOwner,
    settings,
    expenses,
    cashSessions,
    customSales,
    customers,
    orders,
    safeSetDoc,
    safeUpdateDoc,
    safeDeleteDoc,
    setOpeningCashAmount,
    recordKhataOperation,
    pushToast,
  } = useAdminData();

  const todayKey = getKarachiDateKey();
  const [selectedDateKey, setSelectedDateKey] = useState(todayKey);
  const [activeScreen, setActiveScreen] = useState<MoneySubScreen>('home');
  const [showCustomSaleModal, setShowCustomSaleModal] = useState(false);
  const [showOpeningCashModal, setShowOpeningCashModal] = useState(false);
  const [customSalesScope, setCustomSalesScope] = useState<'selected_date' | 'all'>('selected_date');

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

  const effectiveOpeningCashPkr = useMemo(
    () => resolveEffectiveOpeningCashPkr(settings, cashSessions),
    [settings, cashSessions],
  );

  const breakdown = useMemo(
    () =>
      computeMoneyDrawerBreakdown({
        dateKey: selectedDateKey,
        orders,
        customSales,
        expenses,
        openingCashPkr: effectiveOpeningCashPkr,
      }),
    [selectedDateKey, orders, customSales, expenses, effectiveOpeningCashPkr],
  );

  const displayedCustomSales = useMemo(() => {
    if (customSalesScope === 'all') {
      return [...customSales].sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
    }
    return breakdown.dayCustomSales;
  }, [customSalesScope, customSales, breakdown.dayCustomSales]);

  const totalCustomSalesAllPkr = useMemo(
    () => customSales.reduce((s, c) => s + (Number(c.amountPkr) || 0), 0),
    [customSales],
  );
  const totalExpensesPkr = useMemo(() => expenses.reduce((s, e) => s + e.amountPkr, 0), [expenses]);
  const totalKhataPkr = useMemo(
    () => customers.reduce((s, c) => s + (c.khataBalancePkr || 0), 0),
    [customers],
  );

  const handleSaveCustomSale = async (record: CustomSaleRecord) => {
    await safeSetDoc('customSales', record.id, record as unknown as Record<string, unknown>);
    pushToast('success', `Custom sale saved: ${formatPkr(record.amountPkr)} (${record.paymentMethod}).`);
  };

  const handleDeleteCustomSale = async (sale: CustomSaleRecord) => {
    if (!isOwner) {
      pushToast('warning', 'Only the Owner account can delete custom sales entries.');
      return;
    }
    try {
      await safeDeleteDoc('customSales', sale.id);
      pushToast('success', `Deleted custom sale: ${sale.title}.`);
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Unable to delete custom sale.');
    }
  };

  const handleSaveOpeningCash = async (amountPkr: number) => {
    await setOpeningCashAmount(amountPkr);
    pushToast('success', `Opening cash set to ${formatPkr(amountPkr)}.`);
  };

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
    const startBal = Math.max(0, Math.round(Number(openingCash) || 0));
    const session: CashSession = {
      id,
      openedBy: user?.email || 'admin',
      openingBalancePkr: startBal,
      cashInPkr: 0,
      cashOutPkr: 0,
      status: 'open',
      openedAt: new Date().toISOString(),
    };
    await safeSetDoc('cashSessions', id, session as unknown as Record<string, unknown>);
    await safeSetDoc('restaurantSettings', 'default', {
      openingCashPkr: startBal,
      updatedAt: new Date().toISOString(),
    });
    await safeSetDoc('restaurantSettings/default/private', 'config', {
      openingCashPkr: startBal,
      updatedAt: new Date().toISOString(),
    }).catch(() => {});
    pushToast('success', 'Cash drawer session opened.');
  };

  const handleCloseCashDrawer = async () => {
    if (!openSession) return;
    const actual = Number(actualClosing);
    if (!Number.isFinite(actual) || actual < 0) {
      pushToast('warning', 'Enter counted closing cash balance.');
      return;
    }
    const expected = openSession.openingBalancePkr + breakdown.totalCashSalesPkr - breakdown.drawerExpensesPkr;
    const diff = actual - expected;
    await safeUpdateDoc('cashSessions', openSession.id, {
      cashInPkr: breakdown.totalCashSalesPkr,
      cashOutPkr: breakdown.drawerExpensesPkr,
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
    cash_drawer: `Cash Drawer (${selectedDateKey})`,
    custom_sales: `Custom Sales Ledger (${customSalesScope === 'all' ? customSales.length : breakdown.customSalesCount})`,
    add_expense: 'Record Operational Expense',
    expenses_ledger: `Expenses Ledger (${expenses.length})`,
    khata: `Customer Khata Ledger (${customers.length})`,
    history: `Closed Cash History (${closedSessions.length})`,
  };

  const modals = (
    <>
      <CustomSaleModal
        open={showCustomSaleModal}
        defaultDateKey={selectedDateKey}
        actorEmail={user?.email || 'admin'}
        onClose={() => setShowCustomSaleModal(false)}
        onSave={handleSaveCustomSale}
      />
      <OpeningCashModal
        open={showOpeningCashModal}
        currentOpeningCashPkr={effectiveOpeningCashPkr}
        onClose={() => setShowOpeningCashModal(false)}
        onSave={handleSaveOpeningCash}
      />
    </>
  );

  // --- SUB-SCREENS (Focused, clean, Back button) ---
  if (activeScreen !== 'home') {
    return (
      <div className="space-y-4">
        <div className="bg-[var(--ds-surface)] border border-[var(--ds-border)] rounded-xl p-3 flex flex-wrap items-center justify-between gap-2">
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

          <div className="flex items-center gap-2 shrink-0">
            {activeScreen === 'custom_sales' && (
              <>
                <button
                  type="button"
                  onClick={() => setShowCustomSaleModal(true)}
                  className="h-8 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Custom Sale</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    exportCsvFile(
                      'dera-shanwari-custom-sales.csv',
                      ['Date', 'Category', 'Title', 'AmountPKR', 'PaymentMethod', 'Notes', 'RecordedBy'],
                      displayedCustomSales.map((s) => [
                        s.dateKey,
                        s.category,
                        s.title,
                        s.amountPkr,
                        s.paymentMethod,
                        s.notes || '',
                        s.actorEmail || '',
                      ]),
                    )
                  }
                  className="h-8 px-3 rounded-lg bg-blue-600 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>CSV</span>
                </button>
              </>
            )}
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
        </div>

        {activeScreen === 'custom_sales' && (
          <div className="space-y-3">
            <div className="bg-[var(--ds-surface)] border border-[var(--ds-border)] rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-2.5 text-xs">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setCustomSalesScope('selected_date')}
                  className={`h-8 px-3 rounded-lg font-bold cursor-pointer transition ${
                    customSalesScope === 'selected_date'
                      ? 'bg-emerald-600 text-white'
                      : 'bg-[var(--ds-surface-2)] text-[var(--ds-text)] hover:bg-[var(--ds-border)]'
                  }`}
                >
                  {selectedDateKey === todayKey ? `Today (${todayKey})` : selectedDateKey}
                </button>
                <button
                  type="button"
                  onClick={() => setCustomSalesScope('all')}
                  className={`h-8 px-3 rounded-lg font-bold cursor-pointer transition ${
                    customSalesScope === 'all'
                      ? 'bg-emerald-600 text-white'
                      : 'bg-[var(--ds-surface-2)] text-[var(--ds-text)] hover:bg-[var(--ds-border)]'
                  }`}
                >
                  All Dates ({customSales.length})
                </button>
              </div>
              <div className="font-mono font-bold text-emerald-600 dark:text-emerald-400 tabular-nums">
                Total: {formatPkr(displayedCustomSales.reduce((s, c) => s + (Number(c.amountPkr) || 0), 0))}
              </div>
            </div>

            <div className="bg-[var(--ds-surface)] border border-[var(--ds-border)] rounded-xl overflow-hidden">
              {displayedCustomSales.length === 0 ? (
                <div className="py-10 px-4 text-center space-y-2.5 text-xs text-[var(--ds-muted)]">
                  <p>No custom sales recorded for this view yet.</p>
                  <button
                    type="button"
                    onClick={() => setShowCustomSaleModal(true)}
                    className="h-9 px-3.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add Custom Sale</span>
                  </button>
                </div>
              ) : (
                <div className="divide-y divide-[var(--ds-border)]">
                  {displayedCustomSales.map((sale) => (
                    <div key={sale.id} className="p-3.5 flex items-center justify-between gap-2 text-xs">
                      <div className="min-w-0">
                        <div className="font-bold text-[var(--ds-text)] truncate">{sale.title}</div>
                        <div className="text-[11px] text-[var(--ds-muted)] truncate">
                          {sale.dateKey} · {sale.category} · {sale.paymentMethod}
                          {sale.createdAt ? ` · ${formatKarachiTime(sale.createdAt)}` : ''}
                        </div>
                        {sale.notes && (
                          <div className="text-[11px] text-[var(--ds-muted)] truncate mt-0.5">{sale.notes}</div>
                        )}
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="font-mono font-bold text-emerald-600 dark:text-emerald-400 tabular-nums">
                          +{formatPkr(sale.amountPkr)}
                        </span>
                        {isOwner && (
                          <button
                            type="button"
                            onClick={() => void handleDeleteCustomSale(sale)}
                            className="p-1.5 rounded-md text-[var(--ds-muted)] hover:text-red-600 cursor-pointer"
                            aria-label={`Delete custom sale ${sale.title}`}
                            title="Delete custom sale"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {activeScreen === 'cash_drawer' && (
          <div className="bg-[var(--ds-surface)] border border-[var(--ds-border)] rounded-xl p-4 space-y-3.5">
            {!openSession ? (
              <div className="space-y-3 text-xs">
                <p className="text-[var(--ds-muted)]">
                  Open a cash drawer session at the start of your shift to track opening cash, sales, custom sales, and cash out.
                </p>
                <div className="flex gap-2">
                  <input
                    type="number"
                    min={0}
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
                  <div className="flex items-center justify-between">
                    <span className="text-[var(--ds-muted)]">Opening Cash Balance</span>
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-bold text-[var(--ds-text)]">
                        {formatPkr(openSession.openingBalancePkr)}
                      </span>
                      <button
                        type="button"
                        onClick={() => setShowOpeningCashModal(true)}
                        className="text-[11px] font-bold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                      >
                        Edit
                      </button>
                    </div>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[var(--ds-muted)]">Order Cash Sales (+)</span>
                    <span className="font-mono font-bold text-emerald-600 dark:text-emerald-400">
                      {formatPkr(breakdown.orderCashSalesPkr)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[var(--ds-muted)]">Custom Cash Sales (+)</span>
                    <span className="font-mono font-bold text-emerald-600 dark:text-emerald-400">
                      {formatPkr(breakdown.customCashSalesPkr)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[var(--ds-muted)]">Cash Drawer Expenses (-)</span>
                    <span className="font-mono font-bold text-red-600 dark:text-rose-400">
                      {formatPkr(breakdown.drawerExpensesPkr)}
                    </span>
                  </div>
                  <div className="flex justify-between font-bold border-t border-[var(--ds-border)] pt-2">
                    <span className="text-[var(--ds-text)]">Expected Cash in Drawer</span>
                    <span className="font-mono text-blue-600 dark:text-blue-400">
                      {formatPkr(openSession.openingBalancePkr + breakdown.totalCashSalesPkr - breakdown.drawerExpensesPkr)}
                    </span>
                  </div>
                  {breakdown.totalDigitalSalesPkr > 0 && (
                    <div className="flex justify-between text-[11px] text-[var(--ds-muted)] pt-1">
                      <span>Digital Sales (Orders + Custom)</span>
                      <span className="font-mono font-semibold text-[var(--ds-text)]">
                        {formatPkr(breakdown.totalDigitalSalesPkr)}
                      </span>
                    </div>
                  )}
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => setShowCustomSaleModal(true)}
                    className="h-9 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold inline-flex items-center gap-1.5 cursor-pointer transition"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add Custom Sale</span>
                  </button>
                </div>
                <div className="flex gap-2">
                  <input
                    type="number"
                    min={0}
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
                      {isOwner && (
                        <button
                          type="button"
                          onClick={() => safeDeleteDoc('expenses', exp.id)}
                          className="p-1.5 rounded-md text-[var(--ds-muted)] hover:text-red-600 cursor-pointer"
                          title="Delete expense"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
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

        {modals}
      </div>
    );
  }

  // --- CLEAN MONEY HOME (Actions + Drawer/Sales Summary + Screen Launchers) ---
  return (
    <div className="space-y-4">
      {/* Top Action Strip: Add Custom Sale + Set Opening Cash + Date Picker */}
      <div className="bg-[var(--ds-surface)] border border-[var(--ds-border)] rounded-2xl p-3.5 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            data-testid="money-add-custom-sale-btn"
            onClick={() => setShowCustomSaleModal(true)}
            className="h-10 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition shadow-xs"
          >
            <Plus className="w-4 h-4" />
            <span>Add Custom Sale</span>
          </button>
          <button
            type="button"
            data-testid="money-set-opening-cash-btn"
            onClick={() => setShowOpeningCashModal(true)}
            className="h-10 px-3.5 rounded-xl bg-[var(--ds-surface-2)] hover:bg-[var(--ds-border)] border border-[var(--ds-border)] text-[var(--ds-text)] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition"
          >
            <Edit3 className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
            <span>Set Opening Cash</span>
          </button>
        </div>

        <div className="flex items-center gap-2">
          <label htmlFor="money-date-picker" className="text-[11px] font-semibold text-[var(--ds-muted)]">
            Date
          </label>
          <input
            id="money-date-picker"
            type="date"
            value={selectedDateKey}
            onChange={(e) => {
              if (e.target.value) setSelectedDateKey(e.target.value);
            }}
            className="h-9 px-2.5 rounded-lg bg-[var(--ds-surface-2)] border border-[var(--ds-border)] text-xs font-mono text-[var(--ds-text)]"
          />
          {selectedDateKey !== todayKey && (
            <button
              type="button"
              onClick={() => setSelectedDateKey(todayKey)}
              className="h-9 px-2.5 rounded-lg bg-blue-600/10 text-blue-600 dark:text-blue-400 text-[11px] font-bold cursor-pointer"
            >
              Today
            </button>
          )}
        </div>
      </div>

      {/* Primary Drawer & Sales Overview KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div
          data-testid="money-kpi-cash-in-drawer"
          className="bg-gradient-to-br from-blue-600/10 to-[var(--ds-surface)] border border-blue-500/35 rounded-xl p-3.5"
        >
          <div className="flex items-center justify-between text-[11px] font-semibold text-blue-700 dark:text-blue-300">
            <span>Cash in Drawer</span>
            <Wallet className="w-3.5 h-3.5" />
          </div>
          <div className="text-xl font-extrabold font-mono text-[var(--ds-text)] tabular-nums mt-0.5">
            {formatPkr(breakdown.cashInDrawerPkr)}
          </div>
          <div className="text-[10px] text-[var(--ds-muted)] mt-1 tabular-nums">
            Total w/ Digital: <strong className="text-[var(--ds-text)]">{formatPkr(breakdown.totalMoneyAllPkr)}</strong>
          </div>
        </div>

        <div
          data-testid="money-kpi-total-sales"
          className="bg-[var(--ds-surface)] border border-[var(--ds-border)] rounded-xl p-3.5"
        >
          <div className="flex items-center justify-between text-[11px] font-medium text-[var(--ds-muted)]">
            <span>Total Sales</span>
            <TrendingUp className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
          </div>
          <div className="text-xl font-bold font-mono text-emerald-600 dark:text-emerald-400 tabular-nums mt-0.5">
            {formatPkr(breakdown.totalSalesPkr)}
          </div>
          <div className="text-[10px] text-[var(--ds-muted)] mt-1 tabular-nums">
            Orders {formatPkr(breakdown.orderTotalSalesPkr)} + Custom {formatPkr(breakdown.customTotalSalesPkr)}
          </div>
        </div>

        <div
          data-testid="money-kpi-opening-cash"
          className="bg-[var(--ds-surface)] border border-[var(--ds-border)] rounded-xl p-3.5"
        >
          <div className="flex items-center justify-between text-[11px] font-medium text-[var(--ds-muted)]">
            <span>Opening Cash</span>
            <button
              type="button"
              onClick={() => setShowOpeningCashModal(true)}
              className="text-[10px] font-bold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
            >
              Edit
            </button>
          </div>
          <div className="text-xl font-bold font-mono text-[var(--ds-text)] tabular-nums mt-0.5">
            {formatPkr(breakdown.openingCashPkr)}
          </div>
          <div className="text-[10px] text-[var(--ds-muted)] mt-1">
            {openSession ? 'Active shift drawer open' : 'Saved opening float'}
          </div>
        </div>

        <div
          data-testid="money-kpi-custom-sales"
          className="bg-[var(--ds-surface)] border border-[var(--ds-border)] rounded-xl p-3.5"
        >
          <div className="flex items-center justify-between text-[11px] font-medium text-[var(--ds-muted)]">
            <span>Custom Sales</span>
            <Banknote className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
          </div>
          <div className="text-xl font-bold font-mono text-emerald-600 dark:text-emerald-400 tabular-nums mt-0.5">
            {formatPkr(breakdown.customTotalSalesPkr)}
          </div>
          <div className="text-[10px] text-[var(--ds-muted)] mt-1 tabular-nums">
            {breakdown.customSalesCount} entry(s) · Cash {formatPkr(breakdown.customCashSalesPkr)}
          </div>
        </div>
      </div>

      {/* Exact Drawer Calculation Breakdown Strip */}
      <div className="bg-[var(--ds-surface)] border border-[var(--ds-border)] rounded-xl px-4 py-3 text-[11px] tabular-nums flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[var(--ds-muted)]">
          <span>
            Opening <strong className="font-mono text-[var(--ds-text)]">{formatPkr(breakdown.openingCashPkr)}</strong>
          </span>
          <span>+</span>
          <span>
            Cash Orders{' '}
            <strong className="font-mono text-emerald-600 dark:text-emerald-400">
              {formatPkr(breakdown.orderCashSalesPkr)}
            </strong>
          </span>
          <span>+</span>
          <span>
            Cash Custom{' '}
            <strong className="font-mono text-emerald-600 dark:text-emerald-400">
              {formatPkr(breakdown.customCashSalesPkr)}
            </strong>
          </span>
          <span>−</span>
          <span>
            Drawer Exp{' '}
            <strong className="font-mono text-red-600 dark:text-rose-400">
              {formatPkr(breakdown.drawerExpensesPkr)}
            </strong>
          </span>
          <span>=</span>
          <strong className="font-mono text-blue-600 dark:text-blue-400">
            {formatPkr(breakdown.cashInDrawerPkr)}
          </strong>
        </div>
        <div className="text-[var(--ds-muted)]">
          Digital Sales:{' '}
          <strong className="font-mono text-[var(--ds-text)]">{formatPkr(breakdown.totalDigitalSalesPkr)}</strong>
        </div>
      </div>

      {/* Secondary KPIs: Drawer Expenses & Customer Khata */}
      <div className="grid grid-cols-2 lg:grid-cols-3 gap-3">
        <div className="bg-[var(--ds-surface)] border border-[var(--ds-border)] rounded-xl p-3">
          <div className="text-[11px] font-medium text-[var(--ds-muted)]">Drawer Expenses ({selectedDateKey === todayKey ? 'Today' : selectedDateKey})</div>
          <div className="text-base font-bold font-mono text-red-600 dark:text-rose-400 tabular-nums mt-0.5">
            {formatPkr(breakdown.drawerExpensesPkr)}
          </div>
        </div>
        <div className="bg-[var(--ds-surface)] border border-[var(--ds-border)] rounded-xl p-3">
          <div className="text-[11px] font-medium text-[var(--ds-muted)]">All-Time Expenses</div>
          <div className="text-base font-bold font-mono text-amber-600 dark:text-amber-400 tabular-nums mt-0.5">
            {formatPkr(totalExpensesPkr)}
          </div>
        </div>
        <div className="col-span-2 lg:col-span-1 bg-[var(--ds-surface)] border border-[var(--ds-border)] rounded-xl p-3">
          <div className="text-[11px] font-medium text-[var(--ds-muted)]">Customer Khata</div>
          <div className="text-base font-bold font-mono text-blue-600 dark:text-blue-400 tabular-nums mt-0.5">
            {formatPkr(totalKhataPkr)}
          </div>
        </div>
      </div>

      {/* Recent Custom Sales Preview */}
      {breakdown.dayCustomSales.length > 0 && (
        <div className="bg-[var(--ds-surface)] border border-[var(--ds-border)] rounded-2xl overflow-hidden">
          <div className="px-4 py-2.5 border-b border-[var(--ds-border)] flex items-center justify-between gap-2">
            <h3 className="text-xs font-bold text-[var(--ds-text)]">
              Custom Sales ({selectedDateKey === todayKey ? 'Today' : selectedDateKey})
            </h3>
            <button
              type="button"
              onClick={() => {
                setCustomSalesScope('selected_date');
                setActiveScreen('custom_sales');
              }}
              className="text-[11px] font-bold text-emerald-600 dark:text-emerald-400 hover:underline cursor-pointer"
            >
              View All ({breakdown.customSalesCount})
            </button>
          </div>
          <div className="divide-y divide-[var(--ds-border)]">
            {breakdown.dayCustomSales.slice(0, 4).map((sale) => (
              <div key={sale.id} className="px-4 py-2.5 flex items-center justify-between gap-2 text-xs">
                <div className="min-w-0">
                  <div className="font-semibold text-[var(--ds-text)] truncate">{sale.title}</div>
                  <div className="text-[11px] text-[var(--ds-muted)] truncate">
                    {sale.category} · {sale.paymentMethod}
                  </div>
                </div>
                <span className="font-mono font-bold text-emerald-600 dark:text-emerald-400 tabular-nums shrink-0">
                  +{formatPkr(sale.amountPkr)}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Screen Launchers */}
      <div className="bg-[var(--ds-surface)] border border-[var(--ds-border)] rounded-2xl divide-y divide-[var(--ds-border)] overflow-hidden">
        {(
          [
            {
              id: 'custom_sales' as const,
              title: `Custom Sales Ledger (${customSales.length})`,
              sub: `Selected day: ${formatPkr(breakdown.customTotalSalesPkr)} · All-time: ${formatPkr(totalCustomSalesAllPkr)}`,
              icon: <Banknote className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />,
            },
            {
              id: 'cash_drawer' as const,
              title: 'Cash Drawer Reconciliation',
              sub: openSession
                ? `Open · Expected ${formatPkr(openSession.openingBalancePkr + breakdown.totalCashSalesPkr - breakdown.drawerExpensesPkr)}`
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

      {modals}
    </div>
  );
};
