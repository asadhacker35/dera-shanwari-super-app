import React, {useEffect, useRef, useState} from 'react';
import {AlertTriangle, Delete, Lock, ShieldAlert, Trash2, X} from 'lucide-react';
import {formatStaffFriendlyError} from '../lib/friendlyError';
import {formatPkr} from '../lib/format';
import type {OrderRecord} from '../types';

interface DeleteOrderPinModalProps {
  order: OrderRecord | null;
  expectedPin: string;
  onClose: () => void;
  onConfirmDelete: (order: OrderRecord, reason: string) => Promise<void>;
}

export const DeleteOrderPinModal: React.FC<DeleteOrderPinModalProps> = ({
  order,
  expectedPin,
  onClose,
  onConfirmDelete,
}) => {
  const [pin, setPin] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (order) {
      setPin('');
      setReason('');
      setError(null);
      setDeleting(false);
      setTimeout(() => inputRef.current?.focus(), 60);
    }
  }, [order]);

  if (!order) return null;

  const targetPin = (expectedPin || '').trim();
  const pinRequired = targetPin.length > 0;
  const isPaidOrCompleted =
    String(order.paymentStatus || '').toLowerCase() === 'paid' ||
    String(order.status || '').toLowerCase() === 'completed' ||
    Number(order.paidPkr || 0) > 0;

  const handleSubmit = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (deleting) return;
    const cleanReason = reason.trim() || 'Deleted by Admin';
    if (pinRequired && pin.trim() !== targetPin) {
      setError('Invalid confirmation PIN. Please enter the correct security PIN.');
      setPin('');
      inputRef.current?.focus();
      return;
    }
    setDeleting(true);
    setError(null);
    try {
      await onConfirmDelete(order, cleanReason);
      onClose();
    } catch (err) {
      setError(
        formatStaffFriendlyError(
          err,
          'Unable to delete order right now. Please check connection and try again.',
        ),
      );
      setDeleting(false);
    }
  };

  const appendDigit = (digit: string) => {
    if (pin.length >= 8) return;
    setError(null);
    setPin((prev) => prev + digit);
  };

  return (
    <div className="fixed inset-0 z-[70] bg-slate-900/55 dark:bg-black/75 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-[var(--ds-surface)] border border-[var(--ds-border)] rounded-xl max-w-sm w-full max-h-[90vh] overflow-y-auto p-5 space-y-4 shadow-2xl">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-lg bg-[var(--ds-danger-bg)] border border-[var(--ds-danger)]/30 flex items-center justify-center text-[var(--ds-danger)] shrink-0">
              <ShieldAlert className="w-4.5 h-4.5" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-[var(--ds-text)]">
                Delete Order Permanently
              </h3>
              <p className="text-xs text-[var(--ds-text-muted)]">
                Permanently removes this order and frees any linked table or rider
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-lg bg-[var(--ds-surface-2)] border border-[var(--ds-border)] text-[var(--ds-text-muted)] hover:text-[var(--ds-text)] flex items-center justify-center cursor-pointer transition-colors"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="rounded-lg bg-[var(--ds-surface-2)] border border-[var(--ds-border)] p-3 space-y-1 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="font-mono font-bold text-[var(--ds-text)]">
              {order.orderNumber}
            </span>
            <span className="px-2 py-0.5 rounded-md bg-[var(--ds-warning-bg)] border border-[var(--ds-warning)]/30 text-[var(--ds-warning)] font-semibold uppercase text-[10px]">
              {order.status}
            </span>
          </div>
          <div className="text-[var(--ds-text-muted)] flex items-center justify-between gap-2">
            <span className="truncate">
              {order.orderType.toUpperCase()}
              {order.tableLabel ? ` · ${order.tableLabel}` : ''}
              {order.customerName ? ` · ${order.customerName}` : ''}
            </span>
            <span className="font-mono font-bold tabular-nums text-[var(--ds-accent-text)] shrink-0">
              {formatPkr(order.totalPkr)}
            </span>
          </div>
        </div>

        {isPaidOrCompleted && (
          <div className="rounded-lg bg-[var(--ds-warning-bg)] border border-[var(--ds-warning)]/35 px-3 py-2 text-xs text-[var(--ds-warning)] flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>
              This order is marked paid/completed. Deleting it will permanently remove it from orders and reports.
            </span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-3">
          <div>
            <label className="text-xs font-semibold text-[var(--ds-text)] block mb-1">
              Deletion Reason (optional)
            </label>
            <input
              type="text"
              value={reason}
              onChange={(e) => {
                setError(null);
                setReason(e.target.value);
              }}
              placeholder="e.g. Duplicate test order / wrong entry"
              className="w-full h-9 px-3 rounded-lg bg-[var(--ds-surface-2)] border border-[var(--ds-border)] text-xs text-[var(--ds-text)] focus:outline-none focus:ring-2 focus:ring-red-500/15"
            />
          </div>

          {pinRequired && (
            <>
              <div>
                <label className="text-xs font-semibold text-[var(--ds-text)] flex items-center gap-1.5 mb-1.5">
                  <Lock className="w-3.5 h-3.5 text-[var(--ds-danger)]" />
                  <span>Enter Confirmation PIN</span>
                </label>
                <input
                  ref={inputRef}
                  type="password"
                  inputMode="numeric"
                  autoComplete="off"
                  value={pin}
                  onChange={(e) => {
                    setError(null);
                    setPin(e.target.value.replace(/\s+/g, ''));
                  }}
                  placeholder="••••"
                  className="w-full h-11 px-3 rounded-lg bg-[var(--ds-surface-2)] border border-[var(--ds-border)] focus:border-[var(--ds-danger)] text-center font-mono text-lg tracking-[0.5em] text-[var(--ds-text)] focus:outline-none focus:ring-2 focus:ring-red-500/15"
                />
              </div>

              {/* Touch-Friendly Compact Keypad */}
              <div className="grid grid-cols-3 gap-1.5">
                {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => appendDigit(d)}
                    className="h-9 rounded-lg bg-[var(--ds-surface-2)] hover:opacity-85 border border-[var(--ds-border)] text-[var(--ds-text)] font-mono font-bold text-sm cursor-pointer transition-colors"
                  >
                    {d}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => {
                    setPin('');
                    setError(null);
                  }}
                  className="h-9 rounded-lg bg-[var(--ds-surface-2)] hover:opacity-85 border border-[var(--ds-border)] text-[var(--ds-text-muted)] text-xs font-semibold cursor-pointer transition-colors"
                >
                  Clear
                </button>
                <button
                  type="button"
                  onClick={() => appendDigit('0')}
                  className="h-9 rounded-lg bg-[var(--ds-surface-2)] hover:opacity-85 border border-[var(--ds-border)] text-[var(--ds-text)] font-mono font-bold text-sm cursor-pointer transition-colors"
                >
                  0
                </button>
                <button
                  type="button"
                  onClick={() => setPin((prev) => prev.slice(0, -1))}
                  className="h-9 rounded-lg bg-[var(--ds-surface-2)] hover:opacity-85 border border-[var(--ds-border)] text-[var(--ds-text-muted)] flex items-center justify-center cursor-pointer transition-colors"
                  aria-label="Backspace"
                >
                  <Delete className="w-4 h-4" />
                </button>
              </div>
            </>
          )}

          {error && (
            <div className="rounded-lg bg-[var(--ds-danger-bg)] border border-[var(--ds-danger)]/35 px-3 py-2 text-xs text-[var(--ds-danger)] flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div className="flex gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 h-9 rounded-lg bg-[var(--ds-surface-2)] hover:opacity-85 border border-[var(--ds-border)] text-[var(--ds-text)] text-xs font-semibold cursor-pointer transition-colors"
            >
              Close
            </button>
            <button
              type="submit"
              disabled={deleting || (pinRequired && pin.length === 0)}
              className="flex-1 h-9 rounded-lg bg-[var(--ds-danger)] hover:opacity-90 text-white text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>{deleting ? 'Deleting...' : 'Delete Order'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
