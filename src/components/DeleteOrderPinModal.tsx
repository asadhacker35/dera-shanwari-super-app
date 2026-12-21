import React, {useEffect, useRef, useState} from 'react';
import {AlertTriangle, Delete, Lock, ShieldAlert, Trash2, X} from 'lucide-react';
import {formatStaffFriendlyError} from '../firebase';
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
  const isFinanciallyProtected =
    String(order.paymentStatus || '').toLowerCase() === 'paid' ||
    String(order.status || '').toLowerCase() === 'completed' ||
    Number(order.paidPkr || 0) > 0;

  const handleSubmit = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (deleting) return;
    if (isFinanciallyProtected) {
      setError(
        'Financial record protection: paid or completed orders cannot be deleted/archived. Use audited cancel/refund override instead.',
      );
      return;
    }
    const cleanReason = reason.trim();
    if (cleanReason.length < 3) {
      setError('Please enter a deletion/archive reason (minimum 3 characters).');
      return;
    }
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
          'Unable to archive/delete order right now. Please check connection and try again.',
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
      <div className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-700 rounded-xl max-w-sm w-full p-5 space-y-4 shadow-2xl">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-lg bg-red-50 dark:bg-red-500/15 border border-red-200 dark:border-red-500/30 flex items-center justify-center text-[#DC2626] dark:text-red-400 shrink-0">
              <ShieldAlert className="w-4.5 h-4.5" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-[#172033] dark:text-white">
                Delete / Archive Order
              </h3>
              <p className="text-xs text-[#667085] dark:text-slate-400">
                Audited soft-delete moves order out of Active Orders into Archived History
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-lg bg-[#F5F7FA] dark:bg-slate-800 border border-[#E5E7EB] dark:border-slate-700 text-[#667085] hover:text-[#172033] dark:text-slate-400 dark:hover:text-white flex items-center justify-center cursor-pointer transition-colors"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="rounded-lg bg-[#F5F7FA] dark:bg-slate-800/70 border border-[#E5E7EB] dark:border-slate-700 p-3 space-y-1 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="font-mono font-bold text-[#172033] dark:text-white">
              {order.orderNumber}
            </span>
            <span className="px-2 py-0.5 rounded-md bg-amber-50 dark:bg-amber-500/15 border border-amber-200 dark:border-amber-500/30 text-[#D97706] dark:text-amber-300 font-semibold uppercase text-[10px]">
              {order.status}
            </span>
          </div>
          <div className="text-[#667085] dark:text-slate-300 flex items-center justify-between gap-2">
            <span className="truncate">
              {order.orderType.toUpperCase()}
              {order.tableLabel ? ` · ${order.tableLabel}` : ''}
              {order.customerName ? ` · ${order.customerName}` : ''}
            </span>
            <span className="font-mono font-bold tabular-nums text-[#2563EB] dark:text-blue-400 shrink-0">
              {formatPkr(order.totalPkr)}
            </span>
          </div>
        </div>

        {isFinanciallyProtected && (
          <div className="rounded-lg bg-amber-50 dark:bg-amber-500/15 border border-amber-200 dark:border-amber-500/35 px-3 py-2 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
            <span>
              Paid or completed orders are financially protected and cannot be deleted. Use Cancel / Audited Override to preserve accounting history.
            </span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-3">
          <div>
            <label className="text-xs font-semibold text-[#172033] dark:text-slate-200 block mb-1">
              Deletion / Archive Reason *
            </label>
            <input
              type="text"
              value={reason}
              onChange={(e) => {
                setError(null);
                setReason(e.target.value);
              }}
              placeholder="e.g. Duplicate test order / wrong entry"
              disabled={isFinanciallyProtected}
              className="w-full h-9 px-3 rounded-lg bg-[#F5F7FA] dark:bg-slate-950 border border-[#E5E7EB] dark:border-slate-700 text-xs text-[#172033] dark:text-white focus:outline-none focus:ring-2 focus:ring-red-500/15"
            />
          </div>

          {pinRequired && (
            <>
              <div>
                <label className="text-xs font-semibold text-[#172033] dark:text-slate-200 flex items-center gap-1.5 mb-1.5">
                  <Lock className="w-3.5 h-3.5 text-[#DC2626] dark:text-red-400" />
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
                  className="w-full h-11 px-3 rounded-lg bg-[#F5F7FA] dark:bg-slate-950 border border-[#E5E7EB] dark:border-slate-700 focus:border-[#DC2626] dark:focus:border-red-400 text-center font-mono text-lg tracking-[0.5em] text-[#172033] dark:text-white focus:outline-none focus:ring-2 focus:ring-red-500/15"
                />
              </div>

              {/* Touch-Friendly Compact Keypad */}
              <div className="grid grid-cols-3 gap-1.5">
                {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => appendDigit(d)}
                    className="h-9 rounded-lg bg-[#F5F7FA] hover:bg-slate-200/80 dark:bg-slate-800 dark:hover:bg-slate-700 border border-[#E5E7EB] dark:border-slate-700 text-[#172033] dark:text-white font-mono font-bold text-sm cursor-pointer transition-colors"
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
                  className="h-9 rounded-lg bg-[#F5F7FA] hover:bg-slate-200/80 dark:bg-slate-800 dark:hover:bg-slate-700 border border-[#E5E7EB] dark:border-slate-700 text-[#667085] dark:text-slate-300 text-xs font-semibold cursor-pointer transition-colors"
                >
                  Clear
                </button>
                <button
                  type="button"
                  onClick={() => appendDigit('0')}
                  className="h-9 rounded-lg bg-[#F5F7FA] hover:bg-slate-200/80 dark:bg-slate-800 dark:hover:bg-slate-700 border border-[#E5E7EB] dark:border-slate-700 text-[#172033] dark:text-white font-mono font-bold text-sm cursor-pointer transition-colors"
                >
                  0
                </button>
                <button
                  type="button"
                  onClick={() => setPin((prev) => prev.slice(0, -1))}
                  className="h-9 rounded-lg bg-[#F5F7FA] hover:bg-slate-200/80 dark:bg-slate-800 dark:hover:bg-slate-700 border border-[#E5E7EB] dark:border-slate-700 text-[#667085] dark:text-slate-300 flex items-center justify-center cursor-pointer transition-colors"
                  aria-label="Backspace"
                >
                  <Delete className="w-4 h-4" />
                </button>
              </div>
            </>
          )}

          {error && (
            <div className="rounded-lg bg-red-50 dark:bg-red-500/15 border border-red-200 dark:border-red-500/35 px-3 py-2 text-xs text-[#DC2626] dark:text-red-200 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-[#DC2626] dark:text-red-400 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div className="flex gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 h-9 rounded-lg bg-[#F5F7FA] hover:bg-slate-200/80 dark:bg-slate-800 dark:hover:bg-slate-700 border border-[#E5E7EB] dark:border-slate-700 text-[#172033] dark:text-slate-200 text-xs font-semibold cursor-pointer transition-colors"
            >
              Close
            </button>
            <button
              type="submit"
              disabled={deleting || isFinanciallyProtected || reason.trim().length < 3 || (pinRequired && pin.length === 0)}
              className="flex-1 h-9 rounded-lg bg-[#DC2626] hover:bg-red-700 text-white text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>{deleting ? 'Archiving...' : 'Archive / Delete'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
