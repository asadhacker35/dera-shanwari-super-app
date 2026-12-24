import React, {useEffect, useState} from 'react';
import {Banknote, Plus, Wallet, X} from 'lucide-react';
import {
  CUSTOM_SALE_CATEGORIES,
  CUSTOM_SALE_PAYMENT_METHODS,
  validateCustomSaleInput,
  validateOpeningCashInput,
} from '../lib/cashDrawerCalculations';
import {formatPkr, getKarachiDateKey} from '../lib/format';
import type {CustomSaleCategory, CustomSalePaymentMethod, CustomSaleRecord} from '../types';

const QUICK_AMOUNTS = [500, 1000, 2000, 5000, 10000];

interface CustomSaleModalProps {
  open: boolean;
  defaultDateKey?: string;
  actorEmail: string;
  onClose: () => void;
  onSave: (record: CustomSaleRecord) => Promise<void>;
}

export const CustomSaleModal: React.FC<CustomSaleModalProps> = ({
  open,
  defaultDateKey,
  actorEmail,
  onClose,
  onSave,
}) => {
  const [title, setTitle] = useState('');
  const [amount, setAmount] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<CustomSalePaymentMethod>('Cash');
  const [category, setCategory] = useState<CustomSaleCategory>('Manual Sale');
  const [dateKey, setDateKey] = useState(() => defaultDateKey || getKarachiDateKey());
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setDateKey(defaultDateKey || getKarachiDateKey());
    setError(null);
  }, [open, defaultDateKey]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, saving, onClose]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const check = validateCustomSaleInput(
      {title, amount, paymentMethod, category, dateKey, notes},
      defaultDateKey || getKarachiDateKey(),
    );
    if (!check.ok || !check.sanitized) {
      setError(check.error || 'Please check custom sale details.');
      return;
    }

    setSaving(true);
    setError(null);
    try {
      const id = `csale_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const record: CustomSaleRecord = {
        id,
        title: check.sanitized.title,
        amountPkr: check.sanitized.amountPkr,
        paymentMethod: check.sanitized.paymentMethod,
        category: check.sanitized.category,
        dateKey: check.sanitized.dateKey,
        ...(check.sanitized.notes ? {notes: check.sanitized.notes} : {}),
        actorEmail,
        createdAt: new Date().toISOString(),
      };
      await onSave(record);
      setTitle('');
      setAmount('');
      setNotes('');
      setPaymentMethod('Cash');
      setCategory('Manual Sale');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save custom sale.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Add Custom Sale"
      onClick={() => {
        if (!saving) onClose();
      }}
    >
      <div
        className="w-full max-w-md rounded-2xl bg-[var(--ds-surface)] border border-[var(--ds-border)] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3.5 border-b border-[var(--ds-border)] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-emerald-500/15 flex items-center justify-center shrink-0">
              <Banknote className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-[var(--ds-text)] truncate">Add Custom Sale</h3>
              <p className="text-[11px] text-[var(--ds-muted)] truncate">
                Adds directly to Total Sales and Money Drawer
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Close custom sale dialog"
            disabled={saving}
            onClick={onClose}
            className="w-8 h-8 rounded-lg flex items-center justify-center text-[var(--ds-muted)] hover:bg-[var(--ds-surface-2)] cursor-pointer disabled:opacity-50"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-4 space-y-3.5 text-xs">
          <div className="space-y-1">
            <label htmlFor="custom-sale-title" className="block font-semibold text-[var(--ds-text)]">
              Description / Label
            </label>
            <input
              id="custom-sale-title"
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Opening cash sale, walk-in bulk parcel"
              maxLength={120}
              className="w-full h-10 px-3 rounded-lg bg-[var(--ds-surface-2)] border border-[var(--ds-border)] text-[var(--ds-text)]"
              required
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="custom-sale-amount" className="block font-semibold text-[var(--ds-text)]">
              Amount (PKR)
            </label>
            <input
              id="custom-sale-amount"
              type="number"
              min={1}
              step="1"
              inputMode="numeric"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="Enter PKR amount"
              className="w-full h-11 px-3 rounded-lg bg-[var(--ds-surface-2)] border border-[var(--ds-border)] text-[var(--ds-text)] font-mono text-base font-bold tabular-nums"
              required
            />
            <div className="flex flex-wrap gap-1.5">
              {QUICK_AMOUNTS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setAmount(String((Number(amount) || 0) + preset))}
                  className="h-7 px-2.5 rounded-lg bg-[var(--ds-surface-2)] hover:bg-[var(--ds-border)] border border-[var(--ds-border)] text-[11px] font-mono font-semibold text-[var(--ds-text)] cursor-pointer transition"
                >
                  +{preset.toLocaleString('en-PK')}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div className="space-y-1">
              <label htmlFor="custom-sale-method" className="block font-semibold text-[var(--ds-text)]">
                Payment Method
              </label>
              <select
                id="custom-sale-method"
                value={paymentMethod}
                onChange={(e) => setPaymentMethod(e.target.value as CustomSalePaymentMethod)}
                className="w-full h-10 px-3 rounded-lg bg-[var(--ds-surface-2)] border border-[var(--ds-border)] text-[var(--ds-text)]"
              >
                {CUSTOM_SALE_PAYMENT_METHODS.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <label htmlFor="custom-sale-category" className="block font-semibold text-[var(--ds-text)]">
                Category
              </label>
              <select
                id="custom-sale-category"
                value={category}
                onChange={(e) => setCategory(e.target.value as CustomSaleCategory)}
                className="w-full h-10 px-3 rounded-lg bg-[var(--ds-surface-2)] border border-[var(--ds-border)] text-[var(--ds-text)]"
              >
                {CUSTOM_SALE_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div className="space-y-1">
              <label htmlFor="custom-sale-date" className="block font-semibold text-[var(--ds-text)]">
                Date
              </label>
              <input
                id="custom-sale-date"
                type="date"
                value={dateKey}
                onChange={(e) => setDateKey(e.target.value)}
                className="w-full h-10 px-3 rounded-lg bg-[var(--ds-surface-2)] border border-[var(--ds-border)] text-[var(--ds-text)]"
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="custom-sale-notes" className="block font-semibold text-[var(--ds-text)]">
                Notes (optional)
              </label>
              <input
                id="custom-sale-notes"
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Any remark"
                maxLength={300}
                className="w-full h-10 px-3 rounded-lg bg-[var(--ds-surface-2)] border border-[var(--ds-border)] text-[var(--ds-text)]"
              />
            </div>
          </div>

          <div className="rounded-lg bg-[var(--ds-surface-2)] border border-[var(--ds-border)] px-3 py-2 text-[11px] text-[var(--ds-muted)]">
            {paymentMethod === 'Cash'
              ? 'Cash entry increases both Total Sales and Cash in Drawer.'
              : `${paymentMethod} entry increases Total Sales and Digital Sales (physical drawer cash unchanged).`}
          </div>

          {error && (
            <div
              role="alert"
              className="rounded-lg bg-red-500/10 border border-red-500/30 px-3 py-2 text-[11px] font-semibold text-red-700 dark:text-rose-300"
            >
              {error}
            </div>
          )}

          <div className="flex items-center gap-2 pt-1">
            <button
              type="button"
              disabled={saving}
              onClick={onClose}
              className="flex-1 h-10 rounded-xl bg-[var(--ds-surface-2)] hover:bg-[var(--ds-border)] text-[var(--ds-text)] font-bold cursor-pointer disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="flex-[1.5] h-10 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60 transition"
            >
              <Plus className="w-4 h-4" />
              <span>{saving ? 'Saving...' : 'Save Custom Sale'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

interface OpeningCashModalProps {
  open: boolean;
  currentOpeningCashPkr: number;
  onClose: () => void;
  onSave: (amountPkr: number) => Promise<void>;
}

export const OpeningCashModal: React.FC<OpeningCashModalProps> = ({
  open,
  currentOpeningCashPkr,
  onClose,
  onSave,
}) => {
  const [value, setValue] = useState(String(Math.max(0, Math.round(currentOpeningCashPkr || 0))));
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setValue(String(Math.max(0, Math.round(currentOpeningCashPkr || 0))));
    setError(null);
  }, [open, currentOpeningCashPkr]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, saving, onClose]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const check = validateOpeningCashInput(value);
    if (!check.ok || check.amountPkr === undefined) {
      setError(check.error || 'Enter a valid opening cash amount.');
      return;
    }

    setSaving(true);
    setError(null);
    try {
      await onSave(check.amountPkr);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save opening cash.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Set Opening Cash"
      onClick={() => {
        if (!saving) onClose();
      }}
    >
      <div
        className="w-full max-w-sm rounded-2xl bg-[var(--ds-surface)] border border-[var(--ds-border)] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3.5 border-b border-[var(--ds-border)] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-blue-500/15 flex items-center justify-center shrink-0">
              <Wallet className="w-4 h-4 text-blue-600 dark:text-blue-400" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-[var(--ds-text)] truncate">Set Opening Cash</h3>
              <p className="text-[11px] text-[var(--ds-muted)] truncate">
                Current: {formatPkr(currentOpeningCashPkr)}
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Close opening cash dialog"
            disabled={saving}
            onClick={onClose}
            className="w-8 h-8 rounded-lg flex items-center justify-center text-[var(--ds-muted)] hover:bg-[var(--ds-surface-2)] cursor-pointer disabled:opacity-50"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-4 space-y-3.5 text-xs">
          <p className="text-[var(--ds-muted)] leading-relaxed">
            Set the cash present in the drawer when opening the shop today. This syncs with the active cash session and daily reports.
          </p>
          <div className="space-y-1.5">
            <label htmlFor="opening-cash-input" className="block font-semibold text-[var(--ds-text)]">
              Opening Cash in Drawer (PKR)
            </label>
            <input
              id="opening-cash-input"
              type="number"
              min={0}
              step="1"
              inputMode="numeric"
              value={value}
              onChange={(e) => setValue(e.target.value)}
              placeholder="0"
              className="w-full h-11 px-3 rounded-lg bg-[var(--ds-surface-2)] border border-[var(--ds-border)] text-[var(--ds-text)] font-mono text-base font-bold tabular-nums"
              required
            />
            <div className="flex flex-wrap gap-1.5">
              {[2000, 5000, 10000, 20000, 50000].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setValue(String(preset))}
                  className="h-7 px-2.5 rounded-lg bg-[var(--ds-surface-2)] hover:bg-[var(--ds-border)] border border-[var(--ds-border)] text-[11px] font-mono font-semibold text-[var(--ds-text)] cursor-pointer transition"
                >
                  {preset.toLocaleString('en-PK')}
                </button>
              ))}
            </div>
          </div>

          {error && (
            <div
              role="alert"
              className="rounded-lg bg-red-500/10 border border-red-500/30 px-3 py-2 text-[11px] font-semibold text-red-700 dark:text-rose-300"
            >
              {error}
            </div>
          )}

          <div className="flex items-center gap-2 pt-1">
            <button
              type="button"
              disabled={saving}
              onClick={onClose}
              className="flex-1 h-10 rounded-xl bg-[var(--ds-surface-2)] hover:bg-[var(--ds-border)] text-[var(--ds-text)] font-bold cursor-pointer disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="flex-[1.5] h-10 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold cursor-pointer disabled:opacity-60 transition"
            >
              {saving ? 'Saving...' : 'Save Opening Cash'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
