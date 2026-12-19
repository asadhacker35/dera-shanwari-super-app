/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */
import React, {useState} from 'react';
import {X, Search, QrCode, AlertCircle, Printer, Phone, MapPin, User, ShoppingBag} from 'lucide-react';
import type {OrderRecord, RestaurantSettings} from '../types';
import {formatKarachiTime, formatPkr} from '../lib/format';

interface ReceiptScannerModalProps {
  isOpen: boolean;
  onClose: () => void;
  orders: OrderRecord[];
  settings: RestaurantSettings;
  onPrintReceipt?: (order: OrderRecord) => void;
}

export const ReceiptScannerModal: React.FC<ReceiptScannerModalProps> = ({
  isOpen,
  onClose,
  orders,
  settings: _settings,
  onPrintReceipt,
}) => {
  const [query, setQuery] = useState('');
  const [scannedOrder, setScannedOrder] = useState<OrderRecord | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  if (!isOpen) return null;

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    const clean = query.trim().toLowerCase();
    if (!clean) {
      setErrorMsg('Please enter an order number or receipt code.');
      return;
    }

    const found = orders.find((o: OrderRecord) => {
      const idStr = String(o?.id || '').toLowerCase();
      const numStr = String(o?.orderNumber || '').toLowerCase();
      return (
        idStr === clean ||
        numStr === clean ||
        numStr.replace(/[^a-z0-9]/g, '').includes(clean.replace(/[^a-z0-9]/g, ''))
      );
    });

    if (found) {
      setScannedOrder(found);
      setErrorMsg(null);
    } else {
      setScannedOrder(null);
      setErrorMsg(`No order found matching "${query}". Please check the receipt code.`);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs no-print">
      <div className="relative w-full max-w-xl bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-700 rounded-xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="px-4 py-3 border-b border-[#E5E7EB] dark:border-slate-800 flex items-center justify-between bg-[#F8FAFC] dark:bg-slate-900">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-blue-50 dark:bg-blue-500/20 border border-blue-200 dark:border-blue-500/35 flex items-center justify-center text-[#2563EB] dark:text-blue-300">
              <QrCode className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-[#172033] dark:text-white">Scan / Lookup Receipt Code</h2>
              <p className="text-[11px] text-[#667085] dark:text-slate-400">Instant order details &amp; tracking lookup</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-lg bg-white dark:bg-slate-800 border border-[#E5E7EB] dark:border-slate-700 text-[#667085] hover:text-[#172033] dark:hover:text-white flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Search Input Bar */}
        <div className="p-3.5 border-b border-[#E5E7EB] dark:border-slate-800 bg-white dark:bg-slate-900">
          <form onSubmit={handleSearch} className="flex items-center gap-2">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-[#667085]" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Enter Order # (e.g. ORD-1001) or scan barcode..."
                className="w-full h-9 bg-[#F8FAFC] dark:bg-slate-950 border border-[#E5E7EB] dark:border-slate-700 rounded-lg pl-8 pr-3 text-xs text-[#172033] dark:text-white placeholder-[#667085] focus:outline-none focus:border-[#2563EB]"
              />
            </div>
            <button
              type="submit"
              className="h-9 px-4 rounded-lg bg-[#2563EB] hover:bg-blue-700 text-white font-semibold text-xs shrink-0 cursor-pointer transition"
            >
              Lookup
            </button>
          </form>
          {errorMsg && (
            <div className="mt-2 px-3 py-2 rounded-lg bg-red-50 dark:bg-rose-500/15 border border-red-200 dark:border-rose-500/30 text-[#DC2626] dark:text-rose-200 text-xs flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}
        </div>

        {/* Result Area */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {scannedOrder ? (
            <div className="space-y-3.5">
              <div className="p-3.5 rounded-xl bg-[#F8FAFC] dark:bg-slate-950/60 border border-[#E5E7EB] dark:border-slate-800 space-y-2.5">
                <div className="flex items-center justify-between">
                  <div className="font-mono text-sm font-bold text-[#172033] dark:text-white flex items-center gap-2">
                    <span>{scannedOrder.orderNumber}</span>
                    <span className="px-2 py-0.5 rounded-md bg-blue-50 dark:bg-blue-500/20 text-[#2563EB] dark:text-blue-200 text-[10px] font-bold uppercase">
                      {scannedOrder.status}
                    </span>
                  </div>
                  <div className="font-mono text-sm font-bold text-[#16A34A] dark:text-emerald-400 tabular-nums">
                    {formatPkr(scannedOrder.totalPkr)}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs text-[#344054] dark:text-slate-300 border-t border-[#E5E7EB] dark:border-slate-800 pt-2.5">
                  <div className="flex items-center gap-2">
                    <User className="w-3.5 h-3.5 text-[#2563EB] shrink-0" />
                    <span className="truncate">{scannedOrder.customerName || 'Walk-in Customer'}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <Phone className="w-3.5 h-3.5 text-[#2563EB] shrink-0" />
                    <span className="font-mono">{scannedOrder.customerPhone || 'No phone'}</span>
                  </div>
                  {scannedOrder.deliveryAddress && (
                    <div className="sm:col-span-2 flex items-start gap-2">
                      <MapPin className="w-3.5 h-3.5 text-[#D97706] shrink-0 mt-0.5" />
                      <span>{scannedOrder.deliveryAddress}</span>
                    </div>
                  )}
                  <div className="flex items-center gap-2">
                    <ShoppingBag className="w-3.5 h-3.5 text-[#2563EB] shrink-0" />
                    <span>{scannedOrder.orderType.toUpperCase()} · {scannedOrder.channel}</span>
                  </div>
                  <div className="text-[#667085] dark:text-slate-400">
                    {formatKarachiTime(scannedOrder.createdAt)}
                  </div>
                </div>
              </div>

              {/* Items List */}
              <div className="space-y-1.5">
                <div className="text-[11px] font-bold text-[#667085] dark:text-slate-400 uppercase tracking-wider">
                  Ordered Items
                </div>
                <div className="rounded-xl bg-[#F8FAFC] dark:bg-slate-950/60 border border-[#E5E7EB] dark:border-slate-800 divide-y divide-[#E5E7EB] dark:divide-slate-800">
                  {scannedOrder.items.map((item, idx) => {
                    const it = item as {quantity: number; name: string; note?: string; lineTotalPkr: number};
                    return (
                      <div key={idx} className="p-2.5 flex items-center justify-between gap-3 text-xs">
                        <div>
                          <div className="font-semibold text-[#172033] dark:text-white">
                            {it.quantity}× {it.name}
                          </div>
                          {it.note && <div className="text-[11px] text-[#667085] dark:text-slate-400">Note: {it.note}</div>}
                        </div>
                        <div className="font-mono font-bold text-[#2563EB] dark:text-blue-400 tabular-nums">
                          {formatPkr(it.lineTotalPkr)}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {onPrintReceipt && (
                <div className="pt-1 flex justify-end">
                  <button
                    type="button"
                    onClick={() => onPrintReceipt(scannedOrder)}
                    className="h-9 px-4 rounded-lg bg-[#16A34A] hover:bg-emerald-700 text-white font-semibold text-xs inline-flex items-center gap-2 cursor-pointer transition"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>Print Receipt / Parchi</span>
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div className="py-10 text-center space-y-2.5">
              <div className="w-10 h-10 rounded-xl bg-[#F5F7FA] dark:bg-slate-800 border border-[#E5E7EB] dark:border-slate-700 flex items-center justify-center text-[#667085] mx-auto">
                <Search className="w-5 h-5" />
              </div>
              <div className="text-sm font-semibold text-[#172033] dark:text-slate-300">
                Scan or enter order receipt number above
              </div>
              <div className="text-xs text-[#667085] dark:text-slate-500 max-w-sm mx-auto">
                Instantly view complete order breakdown, items, customer details, delivery address, and payment status.
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
