import React, {useEffect, useMemo, useState} from 'react';
import {ChefHat, FileText, Printer, Receipt, X} from 'lucide-react';
import {createOfflineQrSvgDataUri, formatReceiptText} from '../lib/printer';
import {formatPkr} from '../lib/format';
import type {OrderRecord, RestaurantSettings} from '../types';

export type PrintPreviewMode = 'both' | 'kitchen' | 'customer' | 'kitchen_addon';

export interface PrintPreviewRequest {
  order: OrderRecord;
  mode: PrintPreviewMode;
}

interface ReceiptPrintPreviewModalProps {
  preview: PrintPreviewRequest | null;
  settings: RestaurantSettings;
  onClose: () => void;
  onConfirmPrint: (order: OrderRecord, mode: PrintPreviewMode) => Promise<boolean>;
}

export const ReceiptPrintPreviewModal: React.FC<ReceiptPrintPreviewModalProps> = ({
  preview,
  settings,
  onClose,
  onConfirmPrint,
}) => {
  const [selectedMode, setSelectedMode] = useState<PrintPreviewMode>('both');
  const [printing, setPrinting] = useState(false);

  useEffect(() => {
    if (preview) {
      setSelectedMode(preview.mode);
      setPrinting(false);
    }
  }, [preview]);

  const hasAddOnItems = Boolean(preview?.order.lastAddOnItems && preview.order.lastAddOnItems.length > 0);

  const kitchenText = useMemo(() => {
    if (!preview) return '';
    return formatReceiptText(preview.order, settings, 'kitchen_ticket', false);
  }, [preview, settings]);

  const kitchenAddOnText = useMemo(() => {
    if (!preview) return '';
    return formatReceiptText(preview.order, settings, 'kitchen_addon_ticket', false);
  }, [preview, settings]);

  const customerText = useMemo(() => {
    if (!preview) return '';
    return formatReceiptText(preview.order, settings, 'customer_receipt', false);
  }, [preview, settings]);

  const qrDataUri = useMemo(() => {
    if (!preview) return '';
    const baseUrl = (settings.customerWebUrl || 'https://derashanwariss.cc.cd').replace(/\/$/, '');
    return createOfflineQrSvgDataUri(`${baseUrl}/order/${preview.order.id}`);
  }, [preview, settings.customerWebUrl]);

  if (!preview) return null;

  const {order} = preview;
  const paperMaxW = settings.printerPaperWidth === '58mm' ? 'max-w-[270px]' : 'max-w-[340px]';

  const handlePrint = async () => {
    if (printing) return;
    setPrinting(true);
    try {
      await onConfirmPrint(order, selectedMode);
      onClose();
    } finally {
      setPrinting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[70] bg-slate-950/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 no-print"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-lg max-h-[94dvh] bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-700 rounded-t-2xl sm:rounded-xl flex flex-col overflow-hidden shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 py-3 border-b border-[#E5E7EB] dark:border-slate-800 flex items-center justify-between gap-2 bg-[#F8FAFC] dark:bg-slate-900 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-blue-50 dark:bg-blue-500/15 border border-blue-200 dark:border-blue-500/35 text-[#2563EB] dark:text-blue-300 flex items-center justify-center shrink-0">
              <Receipt className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-[#172033] dark:text-white truncate">
                Print Preview · {order.orderNumber}
              </h3>
              <p className="text-[11px] text-[#667085] dark:text-slate-400 truncate">
                {order.tableLabel ? `${order.tableLabel}${order.guestCount ? ` · ${order.guestCount}G` : ''}` : order.orderType.toUpperCase()} · {formatPkr(order.totalPkr)} · {settings.printerPaperWidth}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close print preview"
            className="w-8 h-8 rounded-lg bg-white dark:bg-slate-800 border border-[#E5E7EB] dark:border-slate-700 text-[#667085] hover:text-[#172033] dark:hover:text-white flex items-center justify-center cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Mode Switcher */}
        <div className="px-4 py-2 border-b border-[#E5E7EB] dark:border-slate-800 bg-white dark:bg-slate-900 shrink-0">
          <div
            className={`grid ${hasAddOnItems || selectedMode === 'kitchen_addon' ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-3'} gap-1 p-1 rounded-lg bg-[#F5F7FA] dark:bg-slate-950 border border-[#E5E7EB] dark:border-slate-800`}
          >
            {(hasAddOnItems || selectedMode === 'kitchen_addon') && (
              <button
                type="button"
                onClick={() => setSelectedMode('kitchen_addon')}
                className={`h-8 px-2 rounded-md text-[11px] font-semibold inline-flex items-center justify-center gap-1 transition cursor-pointer ${
                  selectedMode === 'kitchen_addon'
                    ? 'bg-[#D97706] text-white'
                    : 'text-[#D97706] hover:bg-white/60 dark:hover:bg-slate-800'
                }`}
              >
                <ChefHat className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">Added Items</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setSelectedMode('kitchen')}
              className={`h-8 px-2 rounded-md text-[11px] font-semibold inline-flex items-center justify-center gap-1 transition cursor-pointer ${
                selectedMode === 'kitchen'
                  ? 'bg-[#2563EB] text-white'
                  : 'text-[#344054] dark:text-slate-300 hover:bg-white dark:hover:bg-slate-800'
              }`}
            >
              <ChefHat className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">Full Kitchen</span>
            </button>
            <button
              type="button"
              onClick={() => setSelectedMode('customer')}
              className={`h-8 px-2 rounded-md text-[11px] font-semibold inline-flex items-center justify-center gap-1 transition cursor-pointer ${
                selectedMode === 'customer'
                  ? 'bg-[#2563EB] text-white'
                  : 'text-[#344054] dark:text-slate-300 hover:bg-white dark:hover:bg-slate-800'
              }`}
            >
              <FileText className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">Customer Bill</span>
            </button>
            <button
              type="button"
              onClick={() => setSelectedMode('both')}
              className={`h-8 px-2 rounded-md text-[11px] font-semibold inline-flex items-center justify-center gap-1 transition cursor-pointer ${
                selectedMode === 'both'
                  ? 'bg-[#2563EB] text-white'
                  : 'text-[#344054] dark:text-slate-300 hover:bg-white dark:hover:bg-slate-800'
              }`}
            >
              <Printer className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">Both</span>
            </button>
          </div>
        </div>

        {/* Thermal Paper Preview Body */}
        <div className="flex-1 overflow-y-auto p-4 bg-[#F5F7FA] dark:bg-slate-950/80 space-y-4">
          {selectedMode === 'kitchen_addon' && (
            <div className={`${paperMaxW} mx-auto`}>
              <div className="text-[10px] font-bold uppercase tracking-wider text-[#D97706] mb-1.5 text-center">
                ADDED ITEMS Kitchen Ticket Only ({settings.printerPaperWidth})
              </div>
              <div className="bg-white text-slate-950 rounded-xl p-3.5 shadow-sm border-2 border-dashed border-amber-400 overflow-x-auto">
                <pre className="font-mono text-[11px] leading-[1.35] whitespace-pre-wrap break-words text-left m-0">
                  {kitchenAddOnText}
                </pre>
              </div>
            </div>
          )}

          {(selectedMode === 'kitchen' || selectedMode === 'both') && (
            <div className={`${paperMaxW} mx-auto`}>
              <div className="text-[10px] font-bold uppercase tracking-wider text-[#2563EB] mb-1.5 text-center">
                Kitchen Parchi Preview ({settings.printerPaperWidth})
              </div>
              <div className="bg-white text-slate-950 rounded-xl p-3.5 shadow-sm border-2 border-dashed border-slate-300 overflow-x-auto">
                <pre className="font-mono text-[11px] leading-[1.35] whitespace-pre-wrap break-words text-left m-0">
                  {kitchenText}
                </pre>
              </div>
            </div>
          )}

          {(selectedMode === 'customer' || selectedMode === 'both') && (
            <div className={`${paperMaxW} mx-auto`}>
              <div className="text-[10px] font-bold uppercase tracking-wider text-[#16A34A] mb-1.5 text-center">
                Customer Bill &amp; QR Preview ({settings.printerPaperWidth})
              </div>
              <div className="bg-white text-slate-950 rounded-xl p-3.5 shadow-sm border-2 border-dashed border-slate-300 overflow-x-auto">
                <pre className="font-mono text-[11px] leading-[1.35] whitespace-pre-wrap break-words text-left m-0">
                  {customerText}
                </pre>
                {qrDataUri && (
                  <div className="mt-3 pt-2.5 border-t border-dashed border-slate-300 flex flex-col items-center">
                    <img
                      src={qrDataUri}
                      alt={`QR Code for ${order.orderNumber}`}
                      className="w-28 h-28 object-contain"
                    />
                    <span className="mt-1 text-[10px] font-mono text-slate-700 text-center">
                      Scan to View Full Order Details
                    </span>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="px-4 py-3 border-t border-[#E5E7EB] dark:border-slate-800 bg-[#F8FAFC] dark:bg-slate-900 grid grid-cols-3 gap-2 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="h-9 rounded-lg bg-white dark:bg-slate-800 border border-[#E5E7EB] dark:border-slate-700 hover:bg-slate-100 text-[#344054] dark:text-slate-200 font-semibold text-xs cursor-pointer"
          >
            Close
          </button>
          <button
            type="button"
            disabled={printing}
            onClick={() => void handlePrint()}
            className="col-span-2 h-9 px-4 rounded-lg bg-[#2563EB] hover:bg-blue-700 text-white font-semibold text-xs inline-flex items-center justify-center gap-2 shadow-xs cursor-pointer disabled:opacity-50 transition"
          >
            <Printer className="w-4 h-4 shrink-0" />
            <span>{printing ? 'Printing...' : 'Print Now (پرنٹ کریں)'}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
